// What the normalisation did to the data, in numbers: objects per class and area per land use, before → after. The checks
// after writing only see what is there; land that went missing shows here alone.
import type { GdbCatalog, GdbClass } from './catalog';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { union } from '@/lib/dwg2gdb/topology';
import { decodeShape, groupRings } from './shape';

export interface ClassChange {
  db: string;
  cls: string;
  before: number;
  after: number;
  /** ha (areas) or km (lines), a shape written twice counted once. null for points. */
  sizeBefore: number | null;
  sizeAfter: number | null;
}
export interface LandChange {
  db: string;
  /** ha of ground covered (parcels of one kind lying on each other counted once). */
  /** phanLoai after; the old label when it differs. */
  kind: string;
  was: string | null;
  before: number;
  after: number;
}
export interface Comparison {
  classes: ClassChange[];
  land: LandChange[];
}

const MAX_COVER = 6000;
const LAND = 'ChucNangSuDungDat_A';

const signed = (r: [number, number][]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]);
  return a / 2;
};

/** The size ArcGIS wrote is taken before ours: a shape read wrongly must not vouch for itself. */
function measureRow(c: GdbClass, row: Record<string, unknown>, shape: Uint8Array | null): { size: number; box: number[] | null; parts?: [number, number][][] } {
  let size = 0;
  for (const [k, v] of Object.entries(row)) if (/^shape_(area|length|leng)$/i.test(k) && typeof v === 'number' && v > 0 && /area/i.test(k) === (c.geom === 'A')) size = v;
  const g = c.fields.find((f) => f.geom)?.geom;
  if (!shape || !g) return { size, box: null };
  try {
    const s = decodeShape(shape, g);
    if (!s || s.type === 'point') return { size, box: null };
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const l of s.parts)
      for (const [x, y] of l) {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
    // Outer rings run clockwise, holes the other way: the signed sum is the area.
    if (!size)
      size =
        s.type === 'polygon'
          ? Math.abs(s.parts.reduce((t, r) => t + signed(r), 0))
          : s.parts.reduce((t, l) => t + l.reduce((u, p, i) => (i ? u + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0), 0);
    return { size, box, parts: s.parts };
  } catch {
    return { size, box: null }; // a row that cannot be read is told elsewhere
  }
}

interface Measured {
  n: number;
  size: number;
  rows: Map<unknown, { kind: string; size: number; parts?: [number, number][][] }>;
}
function measure(c: GdbClass, keepShapes = false): Measured {
  const oid = c.fields.find((f) => f.type === 'objectid')?.name;
  const kindField = c.fields.find((f) => f.name.toLowerCase() === 'phanloai')?.name;
  const m: Measured = { n: 0, size: 0, rows: new Map() };
  const features = c.features;
  if (!features) return m;
  // Many files hold every parcel twice, the copy drawn a little differently (arcs, one vertex more): it is no land.
  const seen = new Map<string, { size: number; box: number[] }[]>();
  let k = 0;
  for (const { row, shape } of features()) {
    const kind = kindField ? String(row[kindField] ?? '') : '';
    m.n++;
    let size = 0;
    let parts: [number, number][][] | undefined;
    if (c.geom !== 'P') {
      const r = measureRow(c, row, shape);
      size = r.size;
      if (r.box) {
        const box = r.box;
        const cell = (x: number, y: number) => `${kind}|${x}|${y}`;
        const [cx, cy] = [Math.floor((box[0] + box[2]) / 20), Math.floor((box[1] + box[3]) / 20)];
        const near = [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => seen.get(cell(cx + i, cy + j)) ?? []));
        if (near.some((o) => Math.abs(o.size - size) <= 0.01 * size && o.box.every((v, i) => Math.abs(v - box[i]) <= 1))) size = 0;
        else {
          if (keepShapes) parts = r.parts;
          const at = cell(cx, cy);
          (seen.get(at) ?? seen.set(at, []).get(at)!).push({ size, box });
        }
      }
    }
    m.size += size;
    m.rows.set(oid ? row[oid] : `#${k++}`, { kind, size, parts });
  }
  return m;
}

/** `pairs`: every source geodatabase with what was made of it. Only what changed is listed. */
export function compareGdbs(pairs: readonly { db: string; before: GdbCatalog; after: GdbCatalog }[]): Comparison {
  const out: Comparison = { classes: [], land: [] };
  for (const { db, before, after } of pairs) {
    const now = new Map(after.classes.map((c) => [c.name.toLowerCase(), c]));
    for (const c of before.classes) {
      const to = now.get(c.name.toLowerCase());
      if (!to || !c.rowCount) continue;
      const isLand = c.name.toLowerCase() === LAND.toLowerCase();
      const [a, b] = [measure(c, isLand), measure(to)];
      const unit = c.geom === 'A' ? 1e4 : 1e3;
      const sized = c.geom === 'A' || c.geom === 'L';
      const moved = sized && Math.abs(a.size - b.size) > Math.max(0.005 * a.size, 0.01 * unit);
      if (a.n !== b.n || moved) out.classes.push({ db, cls: to.name, before: a.n, after: b.n, sizeBefore: sized ? a.size / unit : null, sizeAfter: sized ? b.size / unit : null });
      if (!isLand) continue;
      // The labels are renamed to the symbols of Phụ lục I: an old label is what most of its rows are called now.
      const votes = new Map<string, Map<string, number>>();
      for (const [id, r] of a.rows) {
        const n = b.rows.get(id);
        if (!n) continue;
        const v = votes.get(r.kind) ?? votes.set(r.kind, new Map()).get(r.kind)!;
        v.set(n.kind, (v.get(n.kind) ?? 0) + r.size);
      }
      const kinds = new Set([...b.rows.values()].map((r) => r.kind));
      const nameNow = (k: string) => kinds.has(k) ? k : [...(votes.get(k) ?? [])].sort((x, y) => y[1] - x[1])[0]?.[0] ?? k;
      const sums = new Map<string, { before: number; after: number; was: Set<string>; shapes: number[][][][][]; unseen: boolean }>();
      const at = (k: string) => sums.get(k) ?? sums.set(k, { before: 0, after: 0, was: new Set(), shapes: [], unseen: false }).get(k)!;
      for (const r of a.rows.values()) {
        const s = at(nameNow(r.kind));
        s.before += r.size;
        if (r.parts) s.shapes.push(groupRings(r.parts));
        else if (r.size) s.unseen = true;
        if (nameNow(r.kind) !== r.kind) s.was.add(r.kind);
      }
      for (const r of b.rows.values()) at(r.kind).after += r.size;
      for (const s of sums.values()) {
        // Only where the sum says something went: the union of a whole class takes seconds.
        if (s.unseen || s.before - s.after <= 0.005 * s.before || s.shapes.length > MAX_COVER) continue;
        const cover = union(s.shapes);
        if (cover) s.before = Math.min(s.before, multiArea(cover));
      }
      for (const [kind, s] of [...sums].sort((x, y) => y[1].before - x[1].before))
        if (Math.abs(s.after - s.before) > Math.max(0.005 * s.before, 100)) out.land.push({ db, kind, was: [...s.was].join(', ') || null, before: s.before / 1e4, after: s.after / 1e4 });
    }
  }
  out.classes.sort((x, y) => Math.abs(y.after - y.before) - Math.abs(x.after - x.before));
  return out;
}
