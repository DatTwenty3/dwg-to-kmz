// Road land the drawing leaves unhatched. A planning map colours the parcels and leaves the roads white, so
// ChucNangSuDungDat_A has gaps along every road (Đôn Châu: 401 ha, 91 % of the centre lines run in a gap) and
// hosoquyhoach.gis.vn reports "Khe hở chưa phủ đất" / "Thiếu vùng giao thông": road land has to be a polygon too.
// What the drawing does say is taken: the road surfaces (MangLuoiGiaoThongDuongBo_A), and the strip round each centre
// line out to the red line (ChiGioiDuongDo_L) or the parcel edge. The rest of a gap (canals, corridors) is left open:
// nothing says what land it is.
import { multiArea } from './overlap';
import { attempt, difference, isSliver, polyArea, ringLength, SegIndex, toSegment, union } from './topology';

type Pt = number[];
type Line = Pt[];
type Multi = Pt[][][];

export const ROAD_LAND = 'Đất giao thông';
export const ROAD_LAND_NOTE = 'Suy ra từ mặt đường, tim đường và chỉ giới đường đỏ (bản vẽ không tô)';
/** phanLoai of land that is the road: it may lie under the road surface. */
export const isRoadLand = (phanLoai: string | null | undefined) => /giao thông|lòng đường/i.test(phanLoai ?? '');

/** A road's edge is looked for this far from its centre line (the widest, a motorway's red lines, are ~60 m apart). */
const REACH_M = 40;
const STEP_M = 20;
/** An edge not found (a junction) is taken from the nearest one found along the same line, up to this far. */
const CARRY_M = 60;
/** With no red line on either side: parcel to parcel no wider than a local road. */
const NO_RED_WIDTH_M = 30;
/** What is left of a gap beside the road (junction corners) goes with it up to this size. */
const CORNER_M2 = 500;

interface Hit {
  d: number;
  red: boolean;
}

/** Where a ray from `p` (unit direction) first meets a segment, 0 … REACH_M. */
function firstHit(p: Pt, dir: Pt, index: SegIndex): Hit | null {
  const q = [p[0] + dir[0] * REACH_M, p[1] + dir[1] * REACH_M];
  let best: Hit | null = null;
  for (const s of index.near([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], 0)) {
    const sx = s.b[0] - s.a[0];
    const sy = s.b[1] - s.a[1];
    const den = dir[0] * sy - dir[1] * sx;
    if (Math.abs(den) < 1e-9) continue;
    const ex = s.a[0] - p[0];
    const ey = s.a[1] - p[1];
    const d = (ex * sy - ey * sx) / den;
    const u = (ex * dir[1] - ey * dir[0]) / den;
    if (d < 0 || d > REACH_M || u < 0 || u > 1) continue;
    if (!best || d < best.d - 0.05 || (d < best.d + 0.05 && s.owner === 1 && !best.red)) best = { d, red: s.owner === 1 };
  }
  return best;
}

/** Half widths of the road at a sample, null where the drawing does not show the edge. */
function halfWidths(l: Hit | null, r: Hit | null): [number | null, number | null] {
  if (l?.red && r?.red) return [l.d, r.d];
  // One red line: a parcel edge on the other side counts as far as a road symmetrical about its centre line goes.
  if (l?.red) return [l.d, r ? Math.min(r.d, Math.max(l.d * 1.25, l.d + 2)) : l.d];
  if (r?.red) return [l ? Math.min(l.d, Math.max(r.d * 1.25, r.d + 2)) : r.d, r.d];
  if (l && r && l.d + r.d <= NO_RED_WIDTH_M) return [l.d, r.d];
  return [null, null];
}

/** The strips of one centre line. */
function strips(line: Line, index: SegIndex): Multi[] {
  const at: { p: Pt; n: Pt; s: number; w: [number | null, number | null]; seg: number }[] = [];
  let s0 = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1];
    const b = line[k];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.05) continue;
    const n = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    const steps = Math.max(1, Math.ceil(len / STEP_M));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      at.push({ p, n, s: s0 + len * t, seg: k, w: halfWidths(firstHit(p, n, index), firstHit(p, [-n[0], -n[1]], index)) });
    }
    s0 += len;
  }
  const known = at.filter((x) => x.w[0] !== null);
  const width = (x: (typeof at)[number]): [number, number] | null => {
    if (x.w[0] !== null) return x.w as [number, number];
    let best: (typeof at)[number] | null = null;
    for (const k of known) if (Math.abs(k.s - x.s) <= CARRY_M && (!best || Math.abs(k.s - x.s) < Math.abs(best.s - x.s))) best = k;
    return best ? (best.w as [number, number]) : null;
  };
  const out: Multi[] = [];
  for (let k = 1; k < at.length; k++) {
    if (at[k].seg !== at[k - 1].seg) continue;
    const u = width(at[k - 1]);
    const v = width(at[k]);
    if (!u || !v || u[0] + u[1] + v[0] + v[1] < 0.5) continue;
    const e = (x: (typeof at)[number], d: number) => [x.p[0] + x.n[0] * d, x.p[1] + x.n[1] * d];
    const r = [e(at[k - 1], u[0]), e(at[k - 1], -u[1]), e(at[k], -v[1]), e(at[k], v[0])];
    out.push([[[...r, r[0]]]]);
  }
  return out;
}

/**
 * The road land missing from the land use: the part of the planning area no parcel covers that the drawing shows to be
 * road. `surfaces` = road surface polygons, `centre` = road centre lines, `red` = red lines (no strips without any).
 * Null when the geometry cannot be computed.
 */
export function missingRoadLand(parcels: Multi[], ranh: Multi, surfaces: Multi[], centre: Line[], red: Line[]): Multi | null {
  if (!surfaces.length && (!red.length || !centre.length)) return [];
  const whole = union(parcels);
  if (!whole) return null;
  const g = difference(ranh, [whole]);
  if (g.failed) return null;
  const gap = g.m.filter((p) => !isSliver(p));
  if (!gap.length) return [];
  let road: Multi[] = surfaces;
  if (red.length) {
    const index = new SegIndex(REACH_M);
    const put = (l: Line, owner: number) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part: 0, k }));
    gap.forEach((p) => p.forEach((r) => put(r, 0)));
    red.forEach((l) => put(l, 1));
    for (const l of centre) {
      const u = union(strips(l, index));
      if (u?.length) road = road === surfaces ? [...surfaces, u] : (road.push(u), road);
    }
  }
  const all = union(road);
  if (!all?.length) return all;
  const found = attempt('intersection', gap, [all]);
  if (!found) return null;
  const inside = found.filter((p) => !isSliver(p));
  if (!inside.length) return [];
  const left = difference(gap, [inside]);
  // Corners of junctions and bends, small and mostly bordered by the road.
  const edges = new SegIndex(REACH_M);
  inside.forEach((p) => p.forEach((r) => r.forEach((x, k) => k && edges.add({ a: r[k - 1], b: x, owner: 0, part: 0, k }))));
  const corners = left.m.filter((p) => {
    if (polyArea(p) > CORNER_M2) return false;
    const r = p[0];
    let shared = 0;
    for (let k = 1; k < r.length; k++) {
      const mid = [(r[k - 1][0] + r[k][0]) / 2, (r[k - 1][1] + r[k][1]) / 2];
      if (edges.near([mid[0], mid[1], mid[0], mid[1]], 0.02).some((s) => toSegment(mid, s.a, s.b).d <= 0.02)) shared += Math.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]);
    }
    return shared >= 0.4 * ringLength(r);
  });
  const out = union([inside, ...corners.map((p) => [p])]) ?? inside;
  return multiArea(out) > 1 ? out : [];
}
