// Topology of the features written to HoSoGIS — what ArcGIS "Check Geometry" / "Validate Topology" checks, made right before
// writing (measured on An Phú Tân with scripts/gdb-topology.py):
//   - every geometry: consecutive vertices closer than the XY tolerance of the TT16 template (1 mm) merged; polygons made valid
//     (self-intersections, rings touching themselves → split by polygon-clipping);
//   - everything lies inside the planning boundary: lines and polygons are clipped to it (a road drawn on past the boundary
//     keeps the name read from its whole length);
//   - polygons of one class do not overlap: where two overlap, the smaller wins and is cut out of the bigger (a patch of land use
//     drawn over a bigger parcel, a surveyed outline over a hatch, slivers where two hatches trace each other);
//   - no gaps: small or thin holes between the polygons of one class (hatches that do not quite meet) go to the neighbour sharing
//     the longest edge with them; real empty places (≥ 1000 m², or ≥ 50 m² and wider than 2 m) stay;
//   - lines of one class and the same phanLoai do not lie on each other: the shorter loses the stretch it shares with the longer
//     (lines of different phanLoai sharing an edge — a road edge that is a river bank — are both right and stay);
//   - line ends stop on the line they meet: an end within 1 m of another line of the class is snapped onto it, an end running
//     less than 1 m past a line it crosses is cut back to it.
import polygonClipping from 'polygon-clipping';
import type { Vec2 } from '@/lib/cad/types';
import type { GisFeature } from './features';
import { multiArea } from './overlap';
import { TT16_XY } from '@/lib/gdb/tt16Schema';

type Pt = number[];
type Ring = Pt[];
type Poly = Ring[];
type Multi = Poly[];
type Line = Pt[];

/** XY tolerance of the TT16 template (tt16Schema TT16_XY). */
export const XY_TOLERANCE = 0.001;
const SLIVER_M2 = 1;
const GAP_SMALL_M2 = 50;
const GAP_MAX_M2 = 1000;
const GAP_THIN_M = 2;
export const SNAP_M = 1;
/** An end this close to another line is on it. */
const ON_LINE_M = 0.01;
/** Two lines closer than this, running the same way, lie on each other. */
const LINE_TOL = 0.05;
const MIN_PIECE_M = 1;
/** Bigger classes are left as they are for the slow steps (the browser would hang). */
const MAX_CUT = 60_000;
const MAX_UNION = 40_000;
const MAX_LINES = 80_000;

export interface TopologyClass {
  cls: string;
  geom: 'A' | 'L' | 'P';
  features: GisFeature[];
}

// ---------------------------------------------------------------- small geometry

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function ringArea(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]);
  return Math.abs(s) / 2;
}
const polyArea = (p: Poly) => p.reduce((t, r, k) => t + (k === 0 ? ringArea(r) : -ringArea(r)), 0);
const ringLength = (r: Ring) => r.reduce((t, p, i) => (i ? t + dist(r[i - 1], p) : 0), 0);
const lineLength = (l: Line) => ringLength(l);

type Box = [number, number, number, number];
const overlaps = (a: Box, b: Box, pad: number) => a[0] <= b[2] + pad && b[0] <= a[2] + pad && a[1] <= b[3] + pad && b[1] <= a[3] + pad;
function boxOf(points: Iterable<Pt>): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
const multiBox = (m: Multi) => boxOf(m.flatMap((p) => p[0]));
const linesBox = (ls: Line[]) => boxOf(ls.flat());
const boxesMeet = (a: Box, b: Box, pad = 0) => a[0] <= b[2] + pad && a[2] >= b[0] - pad && a[1] <= b[3] + pad && a[3] >= b[1] - pad;

/** Point to segment: distance and the parameter of the nearest point. */
function toSegment(p: Pt, a: Pt, b: Pt): { d: number; t: number; at: Pt } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  const at = [a[0] + t * dx, a[1] + t * dy];
  return { d: dist(p, at), t, at };
}

/** Proper crossing of two segments: parameter along the first, or null. */
function crossing(a: Pt, b: Pt, c: Pt, d: Pt): number | null {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = c[0] - a[0];
  const qy = c[1] - a[1];
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? t : null;
}

/** Vertices closer than the tolerance merged; null when nothing of a line is left. */
function cleanLine(l: Line): Line | null {
  const out: Line = [];
  for (const p of l) if (!out.length || dist(out[out.length - 1], p) >= XY_TOLERANCE) out.push(p);
  return out.length >= 2 ? out : null;
}
function cleanRing(r: Ring, tol = XY_TOLERANCE): Ring | null {
  const open = r.length > 1 && dist(r[0], r[r.length - 1]) < tol ? r.slice(0, -1) : r.slice();
  const out: Ring = [];
  for (const p of open) if (!out.length || dist(out[out.length - 1], p) >= tol) out.push(p);
  while (out.length > 1 && dist(out[0], out[out.length - 1]) < tol) out.pop();
  if (out.length < 3) return null;
  out.push(out[0].slice());
  return ringArea(out) > 1e-6 ? out : null;
}
function cleanMulti(m: Multi, tol = XY_TOLERANCE): Multi {
  const out: Multi = [];
  for (const p of m) {
    const shell = cleanRing(p[0], tol);
    if (!shell) continue;
    out.push([shell, ...p.slice(1).map((r) => cleanRing(r, tol)).filter((r): r is Ring => !!r)]);
  }
  return out;
}

/**
 * Zero-width spikes out of a ring: a vertex whose neighbours lie within `tol` of each other (out and straight back), or
 * whose two edges leave in the same direction with less than `tol` between them (a needle). After rounding to the
 * storage grid such a needle crosses itself (Long Hiệp: a 2 mm excursion and back, 0,2 mm apart); GEOS MakeValid
 * cannot help as its repair is rounded again on writing. The area given up is below tol × the needle's length.
 */
function despike(r: Ring, tol = XY_TOLERANCE): Ring {
  const pts: Pt[] = r.length > 1 && dist(r[0], r[r.length - 1]) === 0 ? r.slice(0, -1) : r.slice();
  let i = 0;
  let seen = 0;
  // Walk round the ring until a whole turn passes with nothing removed.
  while (pts.length > 3 && seen < pts.length) {
    const n = pts.length;
    const k = i % n;
    const a = pts[(k + n - 1) % n];
    const b = pts[k];
    const c = pts[(k + 1) % n];
    const ux = a[0] - b[0];
    const uy = a[1] - b[1];
    const vx = c[0] - b[0];
    const vy = c[1] - b[1];
    if (dist(a, c) < tol) {
      // a → b → c ≈ a: drop b and c.
      const j = (k + 1) % n;
      pts.splice(Math.max(k, j), 1);
      pts.splice(Math.min(k, j), 1);
    } else if (ux * vx + uy * vy > 0 && Math.abs(ux * vy - uy * vx) / Math.max(Math.hypot(ux, uy), Math.hypot(vx, vy)) < tol) {
      pts.splice(k, 1);
    } else {
      i = k + 1;
      seen++;
      continue;
    }
    // Something went: look again from the vertex before.
    i = Math.max(0, k - 1);
    seen = 0;
  }
  return [...pts, pts[0].slice() as Pt];
}
const despikeMulti = (m: Multi): Multi => m.map((p) => p.map((r) => despike(r)));

/** Coordinates on the grid the geodatabase stores (origin + 1/XYScale, TT16_XY), as GDAL will round them when writing. */
const grid = (v: number, origin: number) => origin + Math.round((v - origin) * TT16_XY.xyScale) / TT16_XY.xyScale;
const onGrid = (m: Multi): Multi => m.map((p) => p.map((r) => r.map(([x, y]) => [grid(x, TT16_XY.xOrigin), grid(y, TT16_XY.yOrigin)])));

/**
 * Valid as written: the polygon on the storage grid, made valid again (the rounding can make a thin spike cross itself), and
 * once more on the grid. Only exact repeats are dropped here — merging close vertices is what made spikes cross.
 */
function validOnGrid(m: Multi): Multi {
  let cur = onGrid(despikeMulti(m));
  for (let pass = 0; pass < 2; pass++) {
    try {
      const v = cleanMulti(despikeMulti(onGrid(polygonClipping.union(cur as never) as Multi)), 0.5 / TT16_XY.xyScale);
      if (!v.length) return cur;
      cur = v;
    } catch {
      return cur;
    }
  }
  return cur;
}

/** Valid polygons (self-intersections split, rings touching themselves separated); null when polygon-clipping gives up. */
function valid(m: Multi): Multi | null {
  try {
    return cleanMulti(polygonClipping.union(m as never) as Multi);
  } catch {
    return null;
  }
}

/** Parts smaller than a sliver dropped (unless every part is that small: a tiny object as drawn). */
function withoutSlivers(m: Multi): Multi {
  const big = m.filter((p) => polyArea(p) >= SLIVER_M2);
  return big.length ? big : m;
}

// ---------------------------------------------------------------- segment index

interface Seg {
  a: Pt;
  b: Pt;
  owner: number;
  part: number;
  k: number;
}

class SegIndex {
  private cells = new Map<string, Seg[]>();
  /** Segments over too many cells (a stray far-away vertex): looked at by every query. */
  private wide: Seg[] = [];
  constructor(private size: number) {}
  private key = (i: number, j: number) => `${i},${j}`;
  add(s: Seg) {
    const [x0, y0, x1, y1] = boxOf([s.a, s.b]);
    const cells = (Math.floor(x1 / this.size) - Math.floor(x0 / this.size) + 1) * (Math.floor(y1 / this.size) - Math.floor(y0 / this.size) + 1);
    if (!(cells <= 4096)) {
      if (Number.isFinite(x0 + y0 + x1 + y1)) this.wide.push(s);
      return;
    }
    for (let i = Math.floor(x0 / this.size); i <= Math.floor(x1 / this.size); i++)
      for (let j = Math.floor(y0 / this.size); j <= Math.floor(y1 / this.size); j++) {
        const k = this.key(i, j);
        (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(s);
      }
  }
  near(box: Box, pad: number): Seg[] {
    const out = new Set<Seg>(this.wide.filter((s) => overlaps(boxOf([s.a, s.b]), box, pad)));
    const cells = (Math.floor((box[2] + pad) / this.size) - Math.floor((box[0] - pad) / this.size) + 1) * (Math.floor((box[3] + pad) / this.size) - Math.floor((box[1] - pad) / this.size) + 1);
    if (!(cells <= this.cells.size)) {
      // A query wider than the cells in use: the cells themselves are fewer.
      if (Number.isFinite(cells) || Number.isFinite(box[0] + box[2]))
        for (const list of this.cells.values()) for (const s of list) if (overlaps(boxOf([s.a, s.b]), box, pad)) out.add(s);
      return [...out];
    }
    for (let i = Math.floor((box[0] - pad) / this.size); i <= Math.floor((box[2] + pad) / this.size); i++)
      for (let j = Math.floor((box[1] - pad) / this.size); j <= Math.floor((box[3] + pad) / this.size); j++)
        for (const s of this.cells.get(this.key(i, j)) ?? []) out.add(s);
    return [...out];
  }
}

const cellFor = (box: Box, n: number) => Math.max(10, Math.max(box[2] - box[0], box[3] - box[1]) / Math.max(1, Math.sqrt(n)));

// ---------------------------------------------------------------- the boundary

class Area {
  readonly box: Box;
  private index: SegIndex;
  private rings: Ring[];
  constructor(readonly multi: Multi) {
    this.rings = multi.flat();
    this.box = multiBox(multi);
    const n = this.rings.reduce((t, r) => t + r.length, 0);
    this.index = new SegIndex(cellFor(this.box, n));
    this.rings.forEach((r, part) => r.forEach((p, k) => k && this.index.add({ a: r[k - 1], b: p, owner: 0, part, k })));
  }
  contains(p: Pt): boolean {
    let inside = false;
    for (const r of this.rings)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xi, yi] = r[i];
        const [xj, yj] = r[j];
        if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
      }
    return inside;
  }
  onEdge(p: Pt, tol: number): boolean {
    return this.index.near([p[0], p[1], p[0], p[1]], tol).some((s) => toSegment(p, s.a, s.b).d <= tol);
  }
  crossings(a: Pt, b: Pt): number[] {
    const ts: number[] = [];
    for (const s of this.index.near(boxOf([a, b]), 0)) {
      const t = crossing(a, b, s.a, s.b);
      if (t != null) ts.push(t);
    }
    return ts.sort((x, y) => x - y);
  }
  /** Where a segment meets the edge: its crossings and the boundary's vertices it passes within 1 cm of. Between two
   *  of them the segment is wholly inside, on the edge or outside — and so is any piece of it. */
  splits(a: Pt, b: Pt): number[] {
    const ts = this.crossings(a, b);
    for (const s of this.index.near(boxOf([a, b]), ON_LINE_M))
      for (const v of [s.a, s.b]) {
        const r = toSegment(v, a, b);
        if (r.d <= ON_LINE_M && r.t > 0 && r.t < 1) ts.push(r.t);
      }
    return ts.sort((x, y) => x - y);
  }
  keeps = (p: Pt) => this.contains(p) || this.onEdge(p, 0.01);
}

/** The parts of the lines inside the area (on its edge counts as inside). */
function clipLines(lines: Line[], area: Area): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    let cur: Line | null = null;
    for (let k = 1; k < l.length; k++) {
      const a = l[k - 1];
      const b = l[k];
      const ts = [0, ...area.splits(a, b), 1];
      for (let i = 1; i < ts.length; i++) {
        const p0 = [a[0] + (b[0] - a[0]) * ts[i - 1], a[1] + (b[1] - a[1]) * ts[i - 1]];
        const p1 = [a[0] + (b[0] - a[0]) * ts[i], a[1] + (b[1] - a[1]) * ts[i]];
        const mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
        if (area.keeps(mid)) {
          if (!cur) out.push((cur = [p0]));
          cur.push(p1);
        } else cur = null;
      }
    }
  }
  return out.map(cleanLine).filter((l): l is Line => !!l);
}

/** The same region as the area: area within 1 % and the same extent within 1 % of its size. */
function isBoundaryCopy(m: Multi, area: Area): boolean {
  const a = multiArea(m);
  const b = multiArea(area.multi);
  if (!b || Math.abs(a - b) > 0.01 * b) return false;
  const mb = multiBox(m);
  const size = Math.max(area.box[2] - area.box[0], area.box[3] - area.box[1]);
  return mb.every((v, k) => Math.abs(v - area.box[k]) <= 0.01 * size);
}

function polygonInside(m: Multi, area: Area): boolean {
  for (const p of m)
    for (const r of p) {
      for (const v of r) if (!area.keeps(v)) return false;
      for (let k = 1; k < r.length; k++) if (area.crossings(r[k - 1], r[k]).length) return false;
    }
  return true;
}

// ---------------------------------------------------------------- polygons

const geomOf = (f: GisFeature) => (f.geometry as { coordinates: Multi }).coordinates;
const linesOf = (f: GisFeature) => (f.geometry as { coordinates: Line[] }).coordinates;

type Op = 'union' | 'difference' | 'intersection';
const run = (op: Op, a: Multi, rest: Multi[]): Multi => (polygonClipping[op] as (...g: never[]) => Multi)(a as never, ...(rest as never[]));

/** One polygon-clipping call, and once more on the storage grid when it fails (it gives up on nearly coincident edges). */
function attempt(op: Op, a: Multi, rest: Multi[]): Multi | null {
  try {
    return run(op, a, rest);
  } catch {
    try {
      return run(op, onGrid(a), rest.map(onGrid));
    } catch {
      return null;
    }
  }
}

/** a minus all of `rest`; when that fails, a few at a time and then one by one, skipping only what cannot be done. */
function difference(a: Multi, rest: Multi[]): { m: Multi; failed: number } {
  const all = attempt('difference', a, rest);
  if (all) return { m: all, failed: 0 };
  let cur = a;
  let failed = 0;
  for (let k = 0; k < rest.length; k += 50) {
    const chunk = rest.slice(k, k + 50);
    const r = attempt('difference', cur, chunk);
    if (r) {
      cur = r;
      continue;
    }
    for (const one of chunk) {
      const r1 = attempt('difference', cur, [one]);
      if (r1) cur = r1;
      else failed++;
    }
  }
  return { m: cur, failed };
}

/** Union of many; when the one sweep fails, by halves. null when even that fails. */
function union(list: Multi[]): Multi | null {
  if (!list.length) return [];
  if (list.length === 1) return attempt('union', list[0], []);
  const all = attempt('union', list[0], list.slice(1));
  if (all) return all;
  const mid = list.length >> 1;
  const l = union(list.slice(0, mid));
  const r = union(list.slice(mid));
  return l && r ? attempt('union', l, [r]) : null;
}

/** Overlaps resolved: from the smallest polygon up, each is cut by the (final) smaller ones it overlaps. */
function cutOverlaps(features: GisFeature[]): { features: GisFeature[]; cut: number; dropped: number; failed: number } {
  const items = features.map((f, i) => ({ i, m: geomOf(f), area: multiArea(geomOf(f)), box: multiBox(geomOf(f)) }));
  const order = items.slice().sort((a, b) => a.area - b.area || a.i - b.i);
  const index = new SegIndex(cellFor(boxOf(items.flatMap((t) => [[t.box[0], t.box[1]], [t.box[2], t.box[3]]])), items.length));
  const final = new Map<number, (typeof items)[number]>();
  let cut = 0;
  let dropped = 0;
  let failed = 0;
  const gone = new Set<number>();
  for (const it of order) {
    const others = new Set<number>();
    for (const s of index.near(it.box, 0)) others.add(s.owner);
    const subtract = [...others].map((o) => final.get(o)!).filter((o) => o && boxesMeet(o.box, it.box) && o.area > 0);
    if (subtract.length) {
      const d = difference(it.m, subtract.map((o) => o.m));
      failed += d.failed;
      const rest = cleanMulti(d.m);
      const a = multiArea(rest);
      if (a < SLIVER_M2 && it.area >= SLIVER_M2) {
        gone.add(it.i);
        dropped++;
        continue;
      }
      if (Math.abs(a - it.area) > 1e-4) {
        if (Math.abs(a - it.area) > GAP_ROUNDING_M2) cut++;
        it.m = withoutSlivers(rest);
        it.area = multiArea(it.m);
        it.box = multiBox(it.m);
      }
    }
    final.set(it.i, it);
    // The box goes in the index as its diagonal: enough to find it by box.
    index.add({ a: [it.box[0], it.box[1]], b: [it.box[2], it.box[3]], owner: it.i, part: 0, k: 0 });
    index.add({ a: [it.box[0], it.box[3]], b: [it.box[2], it.box[1]], owner: it.i, part: 0, k: 1 });
  }
  const out: GisFeature[] = [];
  features.forEach((f, i) => {
    if (gone.has(i)) return;
    const it = final.get(i)!;
    out.push(it.m === geomOf(f) ? f : { ...f, geometry: { type: 'MultiPolygon', coordinates: it.m } });
  });
  return { features: out, cut, dropped, failed };
}

/** A hole worth reporting: more than the rounding of the storage grid leaves (0,01 m², or under 1 mm wide on average). */
const GAP_ROUNDING_M2 = 0.01;
const realGap = (hole: Ring) => {
  const a = ringArea(hole);
  return a > GAP_ROUNDING_M2 && (2 * a) / ringLength(hole) >= XY_TOLERANCE;
};

const isGap = (hole: Ring) => {
  const a = ringArea(hole);
  if (a >= GAP_MAX_M2) return false;
  return a < GAP_SMALL_M2 || (2 * a) / ringLength(hole) < GAP_THIN_M;
};

/** Holes of the union that are gaps go to the polygon sharing the longest edge with them. */
function fillGaps(features: GisFeature[]): { features: GisFeature[]; filled: number; failed: boolean } {
  const whole = union(features.map(geomOf));
  if (!whole) return { features, filled: 0, failed: true };
  const holes = whole.flatMap((p) => p.slice(1)).filter(isGap);
  if (!holes.length) return { features, filled: 0, failed: false };
  const geoms = features.map(geomOf);
  const boxes = geoms.map(multiBox);
  const take = new Map<number, Ring[]>();
  for (const hole of holes) {
    const hb = boxOf(hole);
    let best = -1;
    let bestLen = 0;
    geoms.forEach((m, i) => {
      if (!boxesMeet(boxes[i], hb, 0.01)) return;
      const rings = m.flat();
      let shared = 0;
      for (let k = 1; k < hole.length; k++) {
        const mid = [(hole[k - 1][0] + hole[k][0]) / 2, (hole[k - 1][1] + hole[k][1]) / 2];
        if (rings.some((r) => r.some((_, j) => j > 0 && toSegment(mid, r[j - 1], r[j]).d <= 0.01))) shared += dist(hole[k - 1], hole[k]);
      }
      if (shared > bestLen) {
        bestLen = shared;
        best = i;
      }
    });
    if (best >= 0) (take.get(best) ?? take.set(best, []).get(best)!).push(hole);
  }
  let filled = 0;
  const out = features.map((f, i) => {
    const hs = take.get(i);
    if (!hs) return f;
    const u = attempt('union', geomOf(f), hs.map((h) => [[h]]));
    const m = u ? cleanMulti(u) : [];
    if (!m.length) return f;
    filled += hs.filter(realGap).length;
    return { ...f, geometry: { type: 'MultiPolygon' as const, coordinates: m } };
  });
  return { features: out, filled, failed: false };
}

// ---------------------------------------------------------------- lines

/** Intervals [t0, t1] of segment a→b that lie on segment c→d (same way, within LINE_TOL). */
function sharedInterval(a: Pt, b: Pt, c: Pt, d: Pt): [number, number] | null {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const l2 = ux * ux + uy * uy;
  if (!l2) return null;
  const len = Math.sqrt(l2);
  const off = (p: Pt) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux) / len;
  if (off(c) > LINE_TOL || off(d) > LINE_TOL) return null;
  const t = (p: Pt) => ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / l2;
  const t0 = Math.max(0, Math.min(t(c), t(d)));
  const t1 = Math.min(1, Math.max(t(c), t(d)));
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}

/** The parts of a line not lying on the segments given. */
function uncovered(lines: Line[], others: (box: Box) => Seg[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    let cur: Line | null = null;
    for (let k = 1; k < l.length; k++) {
      const a = l[k - 1];
      const b = l[k];
      const covered = others(boxOf([a, b]))
        .map((s) => sharedInterval(a, b, s.a, s.b))
        .filter((v): v is [number, number] => !!v)
        .sort((x, y) => x[0] - y[0]);
      const free: [number, number][] = [];
      let t = 0;
      for (const [t0, t1] of covered) {
        if (t0 > t) free.push([t, t0]);
        t = Math.max(t, t1);
      }
      if (t < 1) free.push([t, 1]);
      const at = (s: number) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
      for (const [s0, s1] of free) {
        if (s0 > 0 || !cur) out.push((cur = [at(s0)]));
        cur.push(at(s1));
        if (s1 < 1) cur = null;
      }
      if (!free.length) cur = null;
    }
  }
  return out.map(cleanLine).filter((l): l is Line => !!l && lineLength(l) >= MIN_PIECE_M);
}

/** Lines of the same phanLoai lying on each other: the longest keeps the shared stretch, the others lose it. */
function dedupeLines(features: GisFeature[]): { features: GisFeature[]; trimmed: number; dropped: number } {
  const len = features.map((f) => linesOf(f).reduce((t, l) => t + lineLength(l), 0));
  const box = linesBox(features.flatMap(linesOf));
  const indexes = new Map<string, SegIndex>();
  const order = features.map((_, i) => i).sort((a, b) => len[b] - len[a] || a - b);
  const result = new Map<number, Line[]>();
  let trimmed = 0;
  let dropped = 0;
  for (const i of order) {
    const f = features[i];
    const key = f.phanLoai ?? '';
    let idx = indexes.get(key);
    if (!idx) indexes.set(key, (idx = new SegIndex(cellFor(box, features.length * 4))));
    const lines = linesOf(f);
    const rest = uncovered(lines, (b) => idx!.near(b, LINE_TOL));
    const before = len[i];
    const after = rest.reduce((t, l) => t + lineLength(l), 0);
    if (!rest.length) {
      dropped++;
      continue;
    }
    // Less than LINE_TOL in common is a line meeting another at a shallow angle, not a duplicate (snapEnds lets ends
    // run along the line met by up to 1 cm: the two steps must not undo each other).
    const kept = before - after > LINE_TOL ? rest : lines;
    if (kept !== lines) trimmed++;
    result.set(i, kept);
    kept.forEach((l, part) => l.forEach((p, k) => k && idx!.add({ a: l[k - 1], b: p, owner: i, part, k })));
  }
  const out: GisFeature[] = [];
  features.forEach((f, i) => {
    const ls = result.get(i);
    if (!ls) return;
    out.push(ls === linesOf(f) ? f : { ...f, geometry: { type: 'MultiLineString', coordinates: ls } });
  });
  return { features: out, trimmed, dropped };
}

/** Line ends stopping short of (≤ 1 m) or running just past a line of the class are put on it. */
function snapEnds(features: GisFeature[], area: Area | null = null): { features: GisFeature[]; snapped: number; cutBack: number } {
  // Ends are not moved out of the planning area (the next clip would take them back: the steps would undo each other).
  const keeps = (p: Pt) => !area || area.keeps(p);
  const lines = features.map((f) => linesOf(f).map((l) => l.map((p) => p.slice())));
  const all = lines.flat();
  if (!all.length) return { features, snapped: 0, cutBack: 0 };
  const index = new SegIndex(cellFor(linesBox(all), all.reduce((t, l) => t + l.length, 0) / 4));
  lines.forEach((ls, owner) => ls.forEach((l, part) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part, k }))));
  let snapped = 0;
  let cutBack = 0;
  const own = (s: Seg, owner: number, part: number, k: number) => s.owner === owner && s.part === part && Math.abs(s.k - k) <= 1;
  lines.forEach((ls, owner) =>
    ls.forEach((l, part) => {
      // A closed line (its ends within 1 cm: a ring closed to 1 mm can open to 1 mm once rounded on writing) has no ends.
      if (l.length < 2 || dist(l[0], l[l.length - 1]) <= ON_LINE_M) return;
      // A short line is not cut back: it could lose most of itself (the 2 m bars of a "+" symbol cross at their middle —
      // cut from both ends they vanish, and are put back on every run).
      const long = lineLength(l) >= 10 * SNAP_M;
      for (const atStart of [true, false]) {
        const end = () => (atStart ? l[0] : l[l.length - 1]);
        let e = end();
        const box: Box = [e[0], e[1], e[0], e[1]];
        const segs = index.near(box, SNAP_M);
        // Already on another line?
        const others = segs.filter((s) => !(s.owner === owner && s.part === part));
        // (within 1 cm, as gdb-topology.py / QGIS count a dangle: two lines ending side by side a few mm apart would
        // otherwise pull each other sideways on every run)
        if (others.some((s) => toSegment(e, s.a, s.b).d <= ON_LINE_M)) continue;
        // Overshoot: the last metre of the line crosses another line → cut back to the crossing.
        let walked = 0;
        let cutAt: { k: number; p: Pt } | null = null;
        for (let j = 0; long && j < l.length - 1 && walked < SNAP_M && !cutAt; j++) {
          const a = atStart ? l[j] : l[l.length - 1 - j];
          const b = atStart ? l[j + 1] : l[l.length - 2 - j];
          let best: number | null = null;
          for (const s of index.near(boxOf([a, b]), ON_LINE_M)) {
            if (own(s, owner, part, atStart ? j + 1 : l.length - 1 - j)) continue;
            // Crossing the other line, or met by its end (a T: the other line ends on this one, which runs on past it).
            const other = !(s.owner === owner && s.part === part);
            // Its own line coming back through a vertex (within 1 mm: a dense curve's next vertices are further) is a
            // crossing too — found by the crossing test or not depending on the last digit, so not left to it.
            const touch = other ? ON_LINE_M : XY_TOLERANCE;
            const ts = [crossing(a, b, s.a, s.b), ...[s.a, s.b].map((v) => toSegment(v, a, b)).filter((r) => r.d <= touch).map((r) => r.t)];
            for (const t of ts) {
              // A crossing at the end itself is the end lying on the line (its own body, for a loop): nothing to cut.
              const at = walked + (t ?? 0) * dist(a, b);
              if (t != null && at > ON_LINE_M && at <= SNAP_M && (best == null || t < best)) best = t;
            }
          }
          if (best != null) {
            const p = [a[0] + (b[0] - a[0]) * best, a[1] + (b[1] - a[1]) * best];
            if (keeps(p)) cutAt = { k: j, p };
          }
          walked += dist(a, b);
        }
        if (cutAt) {
          if (atStart) l.splice(0, cutAt.k + 1, cutAt.p);
          else l.splice(l.length - 1 - cutAt.k, cutAt.k + 1, cutAt.p);
          cutBack++;
          continue;
        }
        // Undershoot: the nearest line within 1 m (its vertex when that is barely further).
        e = end();
        let near: { d: number; at: Pt; s: Seg } | null = null;
        for (const s of others) {
          const r = toSegment(e, s.a, s.b);
          if (r.d <= SNAP_M && (!near || r.d < near.d)) near = { d: r.d, at: r.at, s };
        }
        if (!near) continue;
        // A short line is not moved onto another short line by a large part of its length: the 2 m strokes of a symbol
        // (the chevrons along a power line, 0,8 m apart) would be bent onto the next stroke, not an end stopping short.
        if (!long && near.d > 0.2 * lineLength(l) && lineLength(lines[near.s.owner][near.s.part]) < 10 * SNAP_M) continue;
        // The last metre already crossing another line is an overshoot (left as it is when the line is too short to
        // cut), not an end stopping short: a line ending at the centre of a small circle is a symbol, not a dangle.
        {
          let w = 0;
          let past = false;
          for (let j = 0; j < l.length - 1 && w < SNAP_M && !past; j++) {
            const a = atStart ? l[j] : l[l.length - 1 - j];
            const b = atStart ? l[j + 1] : l[l.length - 2 - j];
            // (or touched at a vertex of the other line: rounded on writing, a crossing can become a touch and back)
            past = others.some((s) => {
              const ts = [crossing(a, b, s.a, s.b), ...[s.a, s.b].map((v) => toSegment(v, a, b)).filter((r) => r.d <= ON_LINE_M).map((r) => r.t)];
              return ts.some((t) => t != null && w + t * dist(a, b) <= SNAP_M);
            });
            w += dist(a, b);
          }
          if (past) continue;
        }
        // A vertex of the line met (its end, a corner) when it is barely further than the nearest point.
        let target = near.at;
        let vd = Infinity;
        for (const s of others)
          for (const v of [s.a, s.b]) {
            const d = dist(e, v);
            if (d <= SNAP_M && d <= near.d + 0.1 && d < vd) {
              vd = d;
              target = v;
            }
          }
        const prev = atStart ? l[1] : l[l.length - 2];
        // The new last segment must not run along the line met (it would put back what dedupeLines took off: the two
        // steps would undo each other on every run): the nearest point instead of the vertex, else no snap.
        const along = (p: Pt) => others.some((s) => {
          const iv = sharedInterval(prev, p, s.a, s.b);
          return !!iv && (iv[1] - iv[0]) * dist(prev, p) > 0.01;
        });
        if (along(target)) {
          // Two lines ending side by side (each end near the other's last stretch): pulled onto each other's segment they
          // would creep towards each other a few mm on every run. Left as they are.
          const o = lines[near.s.owner][near.s.part];
          const oEnds = [o[0], o[o.length - 1]];
          if ((near.s.k === 1 || near.s.k === o.length - 1) && oEnds.some((v) => dist(v, e) <= SNAP_M)) continue;
          target = near.at;
        }
        if (along(target) || !keeps(target)) continue;
        // Beside a line running the same way (within 10°) is not an end stopping short of it: two lines side by side
        // a few cm apart would each be pulled sideways onto the other, a little more on every run.
        if (target === near.at) {
          const ux = e[0] - prev[0];
          const uy = e[1] - prev[1];
          const vx = near.s.b[0] - near.s.a[0];
          const vy = near.s.b[1] - near.s.a[1];
          const sin = Math.abs(ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
          if (sin < 0.17) continue;
        }
        if (dist(prev, target) < XY_TOLERANCE) continue;
        // A point back on the line's own last segment is a cut (the line already crosses there), not an end stopping
        // short: left to the overshoot rule, which does not cut short lines.
        if (toSegment(target, prev, e).d <= ON_LINE_M) continue;
        // Another line ending on the last segment (a T, this line running on past it): moving the end swings that segment
        // off the other line's end, which is pulled back on the next run, and so on. Left as it is.
        const carries = index.near(boxOf([prev, e]), ON_LINE_M).some((s) => {
          if (s.owner === owner && s.part === part) return false;
          const o = lines[s.owner][s.part];
          const v = s.k === 1 ? o[0] : s.k === o.length - 1 ? o[o.length - 1] : null;
          return !!v && dist(v, e) > ON_LINE_M && toSegment(v, prev, e).d <= ON_LINE_M;
        });
        if (carries) continue;
        // Moved in place: the index sees the new position, so the end of the line met, looked at later, finds itself on
        // this one instead of jumping back to where this end was (two ends 0,5 m apart would trade places).
        const moved = atStart ? l[0] : l[l.length - 1];
        moved[0] = target[0];
        moved[1] = target[1];
        snapped++;
      }
    }),
  );
  return {
    features: features.map((f, i) => {
      const ls = lines[i].map(cleanLine).filter((l): l is Line => !!l);
      return ls.length ? { ...f, geometry: { type: 'MultiLineString', coordinates: ls } } : f;
    }),
    snapped,
    cutBack,
  };
}

// ---------------------------------------------------------------- the whole

export interface TopologyStats {
  invalid: number;
  clipped: number;
  outside: number;
  overlapsCut: number;
  overlapsDropped: number;
  gaps: number;
  linesTrimmed: number;
  linesDropped: number;
  snapped: number;
  cutBack: number;
  /** Polygons of other classes that are the planning boundary itself (its outline drawn on a land-use layer). */
  boundaryCopies: number;
  /** polygon-clipping calls that failed even on the grid and piece by piece: the polygons concerned are left as they were. */
  failed: number;
  /** Classes whose gaps could not be looked for. */
  gapsSkipped: string[];
}

const BOUNDARY_CLASSES = /^RanhGioiQuyHoach_/;
/** Classes whose features are administrative regions or their limits: the boundary may well be one of them. */
const TERRITORY_CLASSES = /diaphan|hanhchinh|diagioi|ranhgioi/i;

/** The planning area: the biggest polygon written as RanhGioiQuyHoach_A, else the detected boundary. */
export function planningArea(classes: readonly TopologyClass[], boundary: Vec2[] | null): Multi | null {
  let best: Multi | null = null;
  let area = 0;
  for (const c of classes)
    if (c.cls === 'RanhGioiQuyHoach_A')
      for (const f of c.features) {
        const a = multiArea(geomOf(f));
        if (a > area) {
          area = a;
          best = geomOf(f);
        }
      }
  if (best) return best;
  if (!boundary || boundary.length < 3) return null;
  const r = cleanRing(boundary.map(([x, y]) => [x, y]));
  return r ? [[r]] : null;
}

/** Makes the classes right as written above (in place); returns what was done. `area0` (if given) is the planning area. */
export function fixTopology(classes: TopologyClass[], boundary: Vec2[] | null, area0?: Multi | null): TopologyStats {
  const st: TopologyStats = { invalid: 0, clipped: 0, outside: 0, overlapsCut: 0, overlapsDropped: 0, gaps: 0, linesTrimmed: 0, linesDropped: 0, snapped: 0, cutBack: 0, boundaryCopies: 0, failed: 0, gapsSkipped: [] };
  // `area0`: the planning area as a whole (parts, holes) — the one the check after writing measures with.
  const ranh = area0 !== undefined ? area0 : planningArea(classes, boundary);
  const area = ranh ? new Area(ranh) : null;
  for (const c of classes) {
    const isRanh = BOUNDARY_CLASSES.test(c.cls);
    if (c.geom === 'A') {
      let fs: GisFeature[] = [];
      for (const f of c.features) {
        // Made valid from the drawn rings (a bow-tie's two lobes cancel out in the plain area of its ring).
        let m = cleanMulti(geomOf(f));
        const v = valid(geomOf(f));
        if (v && v.length && (v.length !== m.length || Math.abs(multiArea(v) - multiArea(m)) > 1e-6 * Math.max(1, multiArea(m)))) st.invalid++;
        if (v && v.length) m = v;
        // The planning boundary drawn on a land-use layer (Long Hiệp HienTrang: a 6 515,8 ha "Đất trồng lúa" that is the
        // boundary to 0,04 ha) is not a parcel: every other polygon would lie on it. A territory (DiaPhan_A, a commune's
        // administrative area) is that region by nature: cut to the boundary like the rest, not dropped.
        if (area && !isRanh && !TERRITORY_CLASSES.test(c.cls) && isBoundaryCopy(m, area)) {
          st.boundaryCopies++;
          continue;
        }
        if (area && !isRanh && !polygonInside(m, area)) {
          const r = attempt('intersection', m, [area.multi]);
          if (!r) st.failed++;
          else {
            const inside = cleanMulti(r);
            if (multiArea(inside) < SLIVER_M2 && multiArea(m) >= SLIVER_M2) {
              st.outside++;
              continue;
            }
            if (multiArea(m) - multiArea(inside) > GAP_ROUNDING_M2) st.clipped++;
            m = withoutSlivers(inside);
          }
        }
        if (m.length) fs.push(m === geomOf(f) ? f : { ...f, geometry: { type: 'MultiPolygon', coordinates: m } });
      }
      // Until nothing changes (a filled gap can overlap a neighbour a little): the check after writing measures with the
      // same rules and must find nothing left.
      for (let round = 0; round < 3 && !isRanh; round++) {
        let changed = 0;
        if (fs.length > 1 && fs.length <= MAX_CUT) {
          const r = cutOverlaps(fs);
          fs = r.features;
          st.overlapsCut += r.cut;
          st.overlapsDropped += r.dropped;
          st.failed += r.failed;
          changed += r.cut + r.dropped;
        }
        if (fs.length && fs.length <= MAX_UNION) {
          const r = fillGaps(fs);
          fs = r.features;
          st.gaps += r.filled;
          changed += r.filled;
          if (r.failed && !st.gapsSkipped.includes(c.cls)) st.gapsSkipped.push(c.cls);
        }
        if (!changed) break;
      }
      const onGridAll = (list: GisFeature[]) => list.map((f) => ({ ...f, geometry: { type: 'MultiPolygon' as const, coordinates: validOnGrid(geomOf(f)) } }));
      fs = onGridAll(fs);
      // On the grid a hairline crack can close and leave a gap that was open to the outside before: once more.
      if (!isRanh && fs.length && fs.length <= MAX_UNION) {
        const r = fillGaps(fs);
        if (r.filled) {
          st.gaps += r.filled;
          fs = r.features.map((f, k) => (f === fs[k] ? f : onGridAll([f])[0]));
        }
      }
      c.features = fs;
    } else if (c.geom === 'L') {
      let fs: GisFeature[] = [];
      for (const f of c.features) {
        let ls = linesOf(f).map(cleanLine).filter((l): l is Line => !!l);
        if (area && !isRanh) {
          const before = ls.reduce((t, l) => t + lineLength(l), 0);
          const inside = clipLines(ls, area);
          const after = inside.reduce((t, l) => t + lineLength(l), 0);
          if (after < MIN_PIECE_M && before >= MIN_PIECE_M) {
            st.outside++;
            continue;
          }
          if (before - after > 0.01) st.clipped++;
          ls = inside;
        }
        if (ls.length) fs.push({ ...f, geometry: { type: 'MultiLineString', coordinates: ls } });
      }
      // Until nothing changes (a snapped end can make a line lie on another): the check after writing measures with
      // the same two steps and must find nothing left.
      for (let round = 0; round < 6 && fs.length > 1 && fs.length <= MAX_LINES; round++) {
        const d = dedupeLines(fs);
        fs = d.features;
        st.linesTrimmed += d.trimmed;
        st.linesDropped += d.dropped;
        const s = snapEnds(fs, isRanh ? null : area);
        fs = s.features;
        st.snapped += s.snapped;
        st.cutBack += s.cutBack;
        if (!d.trimmed && !d.dropped && !s.snapped && !s.cutBack) break;
      }
      c.features = fs;
    } else if (c.geom === 'P' && area && !isRanh) {
      const before = c.features.length;
      c.features = c.features.filter((f) => f.geometry.type !== 'Point' || area.keeps(f.geometry.coordinates));
      st.outside += before - c.features.length;
    }
  }
  return st;
}

/** One line per kind of change, for the export notes. */
export function topologyNotes(s: TopologyStats): string[] {
  const n: string[] = [];
  if (s.boundaryCopies) n.push(`Bỏ ${s.boundaryCopies} vùng trùng ranh quy hoạch (đường ranh vẽ trên layer đất / lớp khác, không phải một thửa)`);
  if (s.failed) n.push(`${s.failed} phép cắt/khoét không tính được (đường biên quá sát nhau) — các vùng đó giữ nguyên, kiểm tra bằng scripts/gdb-topology.py`);
  if (s.gapsSkipped.length) n.push(`Không tìm được khe hở của ${s.gapsSkipped.join(', ')} (phép hợp vùng không tính được)`);
  if (s.invalid) n.push(`Sửa ${s.invalid} vùng tự cắt / vòng tự chạm thành vùng hợp lệ`);
  if (s.clipped || s.outside) n.push(`Cắt theo ranh quy hoạch: ${s.clipped} đối tượng vắt qua ranh bị cắt, ${s.outside} đối tượng nằm ngoài ranh bị bỏ`);
  if (s.overlapsCut || s.overlapsDropped)
    n.push(`Khoét ${s.overlapsCut} vùng bị vùng nhỏ hơn chồng lên (vùng nhỏ giữ nguyên)${s.overlapsDropped ? `, bỏ ${s.overlapsDropped} vùng bị che hoàn toàn` : ''}`);
  if (s.gaps) n.push(`Lấp ${s.gaps} khe hở nhỏ giữa các vùng (gộp vào vùng chung cạnh dài nhất)`);
  if (s.linesTrimmed || s.linesDropped) n.push(`Bỏ đoạn trùng giữa các đường cùng loại: ${s.linesTrimmed} đường cắt bớt, ${s.linesDropped} đường trùng hoàn toàn bị bỏ`);
  if (s.snapped || s.cutBack) n.push(`Nối đầu đường: ${s.snapped} đầu hụt (≤ ${SNAP_M} m) kéo tới đường gặp, ${s.cutBack} đầu thừa cắt về điểm giao`);
  return n;
}

// ---------------------------------------------------------------- the check after writing

/** What is still wrong in one class, measured on the features as written (after the storage grid's rounding). */
export interface TopologyAudit {
  cls: string;
  /** Pairs of areas of the class overlapping by more than 1 m², and their total overlap. */
  overlaps: number;
  overlapM2: number;
  /** Gaps between the areas that the fix fills (< 50 m², or < 2 m wide), larger than the rounding (0,01 m²). */
  gaps: number;
  /** Features beyond the planning boundary (by > 1 m², 1 m of line, or a point). */
  outside: number;
  /** Lines of the same kind lying on each other. */
  duplicateLines: number;
  /** Line ends ≤ 1 m short of / past another line of the class. */
  shortEnds: number;
  /** The union of the class could not be computed: overlaps and gaps not checked. */
  failed: boolean;
}

const OVERLAP_M2 = 1;

/** Pairs of areas overlapping by more than 1 m² (only looked for when the class' areas add up to more than its union). */
/**
 * Whether two areas may overlap (cheap, before computing the intersection): a vertex of one well inside the other, or
 * edges crossing away from their ends. Parcels sharing edges and corners — nearly every pair of neighbours — do not.
 */
function mayOverlap(a: { m: Multi; area: () => Area }, b: { m: Multi; area: () => Area }): boolean {
  const ba = b.area();
  for (const p of a.m)
    for (const r of p)
      for (let k = 1; k < r.length; k++) {
        const len = dist(r[k - 1], r[k]);
        if (ba.crossings(r[k - 1], r[k]).some((t) => t * len > 0.01 && (1 - t) * len > 0.01)) return true;
      }
  // No edges crossing: one lies inside the other, or they only touch — one vertex off the other's edges tells which.
  const inside = (x: typeof a, ya: Area) => {
    for (const p of x.m) for (const r of p) for (const v of r) if (!ya.onEdge(v, 0.01)) return ya.contains(v);
    return false;
  };
  return inside(a, ba) || inside(b, a.area());
}

function overlapPairs(fs: GisFeature[]): { pairs: number; m2: number } {
  const items = fs.map((f) => {
    const m = geomOf(f);
    let area: Area | null = null;
    return { m, box: multiBox(m), area: () => (area ??= new Area(m)) };
  });
  const index = new SegIndex(cellFor(boxOf(items.flatMap((t) => [[t.box[0], t.box[1]], [t.box[2], t.box[3]]])), items.length));
  let pairs = 0;
  let m2 = 0;
  items.forEach((it, i) => {
    const seen = new Set<number>();
    for (const s of index.near(it.box, 0)) {
      if (seen.has(s.owner)) continue;
      seen.add(s.owner);
      const o = items[s.owner];
      if (!boxesMeet(o.box, it.box) || !mayOverlap(it, o)) continue;
      const r = attempt('intersection', it.m, [o.m]);
      const a = r ? multiArea(r) : 0;
      if (a > OVERLAP_M2) {
        pairs++;
        m2 += a;
      }
    }
    index.add({ a: [it.box[0], it.box[1]], b: [it.box[2], it.box[3]], owner: i, part: 0, k: 0 });
    index.add({ a: [it.box[0], it.box[3]], b: [it.box[2], it.box[1]], owner: i, part: 0, k: 1 });
  });
  return { pairs, m2 };
}

/**
 * The check after writing: the same rules as `fixTopology`, counted instead of applied, on the features read back from
 * the geodatabase. Classes with nothing to report are left out. `boundary`: the planning area of the whole HoSoGIS
 * (QuyHoach's) — it wins over the classes' own RanhGioiQuyHoach_A, as in the fix of "Chuẩn hóa TT16": a HienTrang
 * boundary drawn a little differently would otherwise call the lines along it outside.
 */
export function auditTopology(classes: readonly TopologyClass[], boundary: Multi | null = null, onClass?: (cls: string, ms: number) => void): TopologyAudit[] {
  const ranh = boundary ?? planningArea(classes, null);
  const area = ranh ? new Area(ranh) : null;
  const out: TopologyAudit[] = [];
  for (const c of classes) {
    if (!c.features.length) continue;
    const t0 = Date.now();
    const isRanh = BOUNDARY_CLASSES.test(c.cls);
    const a: TopologyAudit = { cls: c.cls, overlaps: 0, overlapM2: 0, gaps: 0, outside: 0, duplicateLines: 0, shortEnds: 0, failed: false };
    if (c.geom === 'A') {
      const fs = c.features.filter((f) => f.geometry.type === 'MultiPolygon');
      if (area && !isRanh)
        for (const f of fs) {
          const m = geomOf(f);
          if (polygonInside(m, area)) continue;
          // A piece beyond the boundary, not the hairlines left along it by the storage grid's rounding (0,05 mm wide
          // along a 60 km boundary is several m² in all).
          const d = attempt('difference', m, [area.multi]);
          if (d && d.some((p) => polyArea(p) > OVERLAP_M2 && (2 * polyArea(p)) / ringLength(p[0]) >= XY_TOLERANCE)) a.outside++;
        }
      if (!isRanh && fs.length && fs.length <= MAX_UNION) {
        const whole = union(fs.map(geomOf));
        const excess = whole ? fs.reduce((t, f) => t + multiArea(geomOf(f)), 0) - multiArea(whole) : Infinity;
        // (when the union cannot be computed the overlaps are still looked for pair by pair; only the gaps go unchecked)
        if (excess > OVERLAP_M2 && fs.length <= MAX_CUT) {
          const p = overlapPairs(fs);
          a.overlaps = p.pairs;
          a.overlapM2 = p.m2;
        }
        if (!whole) a.failed = true;
        else a.gaps = whole.flatMap((p) => p.slice(1)).filter((h) => realGap(h) && isGap(h)).length;
      }
    } else if (c.geom === 'L') {
      const fs = c.features.filter((f) => f.geometry.type === 'MultiLineString');
      if (area && !isRanh)
        for (const f of fs) {
          const ls = linesOf(f);
          const before = ls.reduce((t, l) => t + lineLength(l), 0);
          const after = clipLines(ls, area).reduce((t, l) => t + lineLength(l), 0);
          if (before - after > MIN_PIECE_M) a.outside++;
        }
      if (fs.length > 1 && fs.length <= MAX_LINES) {
        const d = dedupeLines(fs);
        a.duplicateLines = d.trimmed + d.dropped;
        const s = snapEnds(d.features, isRanh ? null : area);
        a.shortEnds = s.snapped + s.cutBack;
      }
    } else if (c.geom === 'P' && area && !isRanh) {
      a.outside = c.features.filter((f) => f.geometry.type === 'Point' && !area.keeps(f.geometry.coordinates)).length;
    }
    onClass?.(c.cls, Date.now() - t0);
    if (a.overlaps || a.gaps || a.outside || a.duplicateLines || a.shortEnds || a.failed) out.push(a);
  }
  return out;
}

const n = (v: number) => v.toLocaleString('vi-VN');

/** One note per geodatabase for the check after writing. */
export function auditNote(db: string, found: TopologyAudit[]): string {
  if (!found.length) return `${db}: kiểm topology sau khi ghi — không còn vùng chồng nhau, khe hở nhỏ, đối tượng ra ngoài ranh, đường trùng hay đầu đường hụt ≤ ${SNAP_M} m`;
  const parts = found.map((a) => {
    const what = [
      a.failed && 'không kiểm được khe hở (phép hợp vùng không tính được)',
      a.overlaps && `${n(a.overlaps)} cặp vùng chồng nhau (${n(Math.round(a.overlapM2))} m²)`,
      a.gaps && `${n(a.gaps)} khe hở nhỏ`,
      a.outside && `${n(a.outside)} đối tượng ra ngoài ranh`,
      a.duplicateLines && `${n(a.duplicateLines)} đường trùng nhau`,
      a.shortEnds && `${n(a.shortEnds)} đầu đường hụt/thừa ≤ ${SNAP_M} m`,
    ].filter(Boolean);
    return `${a.cls}: ${what.join(', ')}`;
  });
  return `${db}: kiểm topology sau khi ghi còn — ${parts.join('; ')}`;
}
