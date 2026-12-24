// Pieces on road layers OUTSIDE the planning area that belong to no road. The roads leaving the commune, their arrows and
// signs are kept with the map; the samples of the legend (Tập Sơn: a few strokes in the sheet's legend column) and the arrows
// left on a map that draws no roads (Lưu Nghiệp Anh, QH10) are not part of it.
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import { compactName } from './suggest';

export const ROADISH_LAYER = /htktgt|giaothong|duongtinh|quoclo|timduong|duongkhuvuc|heduong/;

/** A piece belongs to what it is this close to, piece by piece. */
const REACH_M = 300;
/** A group of outside pieces reaching this far is a road of its own (a motorway passing beside the commune); a legend column is smaller. */
const ROAD_M = 1000;

type Box = readonly [number, number, number, number];

/** The outside entities (inside the margin `around`) to leave out; what stands beside the planning boundary itself stays. */
export function looseRoadPieces(drawings: readonly { doc: CadDocument; inside: Uint8Array }[], around: Box | null, boundary: readonly Vec2[] | null = null): Set<CadEntity> {
  const out = new Set<CadEntity>();
  if (!around) return out;
  // groups: 0 = the roads inside the area, then one per outside entity, joined through a grid
  const own: { e: CadEntity; box: [number, number, number, number] }[] = [];
  const root = [0];
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  const grid = new Map<string, { p: Vec2; id: number }[]>();
  const put = (pts: readonly Vec2[], id: number) => {
    const at = (p: Vec2) => {
      const [cx, cy] = [Math.floor(p[0] / REACH_M), Math.floor(p[1] / REACH_M)];
      for (let x = cx - 1; x <= cx + 1; x++)
        for (let y = cy - 1; y <= cy + 1; y++)
          for (const q of grid.get(`${x},${y}`) ?? []) {
            if (Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) > REACH_M) continue;
            const [a, b] = [find(q.id), find(id)];
            if (a !== b) root[Math.max(a, b)] = Math.min(a, b);
          }
      const key = `${cx},${cy}`;
      const cell = grid.get(key) ?? grid.set(key, []).get(key)!;
      // one point per group and ~30 m is enough
      if (!cell.some((q) => q.id === id && Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) < REACH_M / 10)) cell.push({ p, id });
    };
    pts.forEach((p, k) => {
      const a = pts[k - 1];
      const n = a ? Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / (REACH_M / 3)) : 1;
      for (let i = 1; i < n; i++) at([a[0] + ((p[0] - a[0]) * i) / n, a[1] + ((p[1] - a[1]) * i) / n]);
      at(p);
    });
  };
  const near = (p: Vec2) => p[0] >= around[0] && p[1] >= around[1] && p[0] <= around[2] && p[1] <= around[3];
  if (boundary?.length) put([...boundary, boundary[0]], 0);
  const waiting: { pts: readonly Vec2[]; e: CadEntity }[] = [];
  for (const d of drawings)
    d.doc.entities.forEach((e, i) => {
      if ((e.kind !== 'polyline' && e.kind !== 'polygon') || !ROADISH_LAYER.test(compactName(e.layer))) return;
      const pts = e.kind === 'polyline' ? e.points : (e.rings[0] ?? []);
      if (d.inside[i]) {
        if (e.kind === 'polyline') put(pts, 0);
      } else if (pts.some(near)) waiting.push({ pts, e });
    });
  for (const { pts, e } of waiting) {
    const id = root.length;
    root.push(id);
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of pts) {
      b[0] = Math.min(b[0], p[0]);
      b[1] = Math.min(b[1], p[1]);
      b[2] = Math.max(b[2], p[0]);
      b[3] = Math.max(b[3], p[1]);
    }
    own.push({ e, box: b });
    put(pts, id);
  }
  const extent = new Map<number, [number, number, number, number]>();
  own.forEach(({ box: b }, k) => {
    const t = extent.get(find(k + 1));
    extent.set(find(k + 1), t ? [Math.min(t[0], b[0]), Math.min(t[1], b[1]), Math.max(t[2], b[2]), Math.max(t[3], b[3])] : b);
  });
  own.forEach((o, k) => {
    const r = find(k + 1);
    const t = extent.get(r)!;
    if (r !== 0 && Math.hypot(t[2] - t[0], t[3] - t[1]) < ROAD_M) out.add(o.e);
  });
  return out;
}
