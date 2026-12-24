// Road land the drawing leaves unhatched. A planning map colours the parcels and leaves the roads white, so
// ChucNangSuDungDat_A has gaps along every road (Đôn Châu: 401 ha, 91 % of the centre lines run in a gap) and
// hosoquyhoach.gis.vn reports "Khe hở chưa phủ đất" / "Thiếu vùng giao thông": road land has to be a polygon too.
// What the drawing does say is taken: the road surfaces (MangLuoiGiaoThongDuongBo_A), and the strip round each centre
// line out to the red line (ChiGioiDuongDo_L) or the parcel edge. The rest of a gap (canals, corridors) is left open:
// nothing says what land it is.
import { bounds, multiArea } from './overlap';
import { attempt, cutToBox, difference, isSliver, polyArea, ringLength, SegIndex, toSegment, union } from './topology';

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
  // No red line at all: as symmetrical as with one, or an uncoloured canal beside the road would be road land.
  if (l && r && l.d + r.d <= NO_RED_WIDTH_M) {
    const m = Math.min(l.d, r.d);
    const most = Math.max(m * 1.25, m + 2);
    return [Math.min(l.d, most), Math.min(r.d, most)];
  }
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

/** Tiles are not cut smaller than this: what cannot be computed there is given up (and told). */
const MIN_TILE_M = 20;

/**
 * a ∩ b a polygon at a time, a polygon that fails cut in four until the bad spot is alone. One pair of nearly
 * coincident edges makes the clipping of everything fail (An Phú Tân: 249 ha of road land lost to one vertex).
 */
export function intersectPieces(a: Multi, b: Multi): { m: Multi; lostM2: number } {
  const boxes = b.map((p) => bounds([p]));
  const out: Multi = [];
  let lostM2 = 0;
  const one = (p: Pt[][]) => {
    const [x0, y0, x1, y1] = bounds([p]);
    // Only what lies round the polygon (b is one network of 30 000 vertices): 1 m more, its cut edge stays outside.
    const near = cutToBox(b.filter((_, k) => boxes[k][0] <= x1 && boxes[k][2] >= x0 && boxes[k][1] <= y1 && boxes[k][3] >= y0), [x0 - 1, y0 - 1, x1 + 1, y1 + 1]);
    if (!near.length) return;
    const r = attempt('intersection', [p], [near]);
    if (r) return void out.push(...r);
    if (Math.max(x1 - x0, y1 - y0) <= MIN_TILE_M) return void (lostM2 += polyArea(p));
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    for (const [u0, v0, u1, v1] of [
      [x0, y0, mx, my],
      [mx, y0, x1, my],
      [x0, my, mx, y1],
      [mx, my, x1, y1],
    ]) {
      const tile = [[[[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]]];
      const q = attempt('intersection', [p], [tile]);
      if (!q) lostM2 += polyArea(p) / 4;
      else q.forEach(one);
    }
  };
  a.forEach(one);
  return { m: out, lostM2 };
}

/** Polygons cut at tile edges made one again: all at once, else by halves, so a spot that fails leaves one seam only. */
function joinTiles(polys: Multi): Multi {
  if (polys.length < 2) return polys;
  const all = union(polys.map((p) => [p]));
  if (all) return all;
  if (polys.length === 2) return polys;
  const [x0, y0, x1, y1] = bounds(polys);
  const axis = x1 - x0 >= y1 - y0 ? 0 : 1;
  const mid = (p: Pt[][]) => {
    const b = bounds([p]);
    return b[axis] + b[axis + 2];
  };
  const list = polys.slice().sort((p, q) => mid(p) - mid(q));
  const half = list.length >> 1;
  const a = joinTiles(list.slice(0, half));
  const b = joinTiles(list.slice(half));
  const both = attempt('union', a, [b]);
  if (both) return both;
  // The two halves cannot be joined as wholes: polygon by polygon, those that touch.
  const out = a.slice();
  for (const p of b) {
    const box = bounds([p]);
    const touch = out.filter((q) => {
      const c = bounds([q]);
      return c[0] <= box[2] && c[2] >= box[0] && c[1] <= box[3] && c[3] >= box[1];
    });
    const j = touch.length ? attempt('union', [p], touch.map((q) => [q])) : null;
    if (!j) {
      out.push(p);
      continue;
    }
    for (const q of touch) out.splice(out.indexOf(q), 1);
    out.push(...j);
  }
  return out;
}

/** Tiles of this size are tried first: small enough to clip fast, so a failing one costs little. */
const TILE_M = 600;

/**
 * a − rest (or a ∩ rest) tile by tile, for what cannot be clipped in one go (An Trường: one pair of nearly coincident
 * edges, no road land at all): a tile that fails is cut in four until the bad spot is alone.
 */
export function byTiles(op: 'difference' | 'intersection', a: Multi, rest: Multi[]): { m: Multi; lostM2: number } {
  const parts = rest.flat();
  const [X0, Y0, X1, Y1] = bounds(a);
  const nx = Math.max(1, Math.ceil((X1 - X0) / TILE_M));
  const ny = Math.max(1, Math.ceil((Y1 - Y0) / TILE_M));
  // Which polygons reach which tile (the box of a road network covers them all: its cut tells).
  const cells = new Map<number, number[]>();
  const cell = (v: number, from: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor((v - from) / TILE_M)));
  parts.forEach((p, k) => {
    const b = bounds([p]);
    for (let i = cell(b[0] - 1, X0, nx); i <= cell(b[2] + 1, X0, nx); i++) for (let j = cell(b[1] - 1, Y0, ny); j <= cell(b[3] + 1, Y0, ny); j++) cells.set(i * ny + j, [...(cells.get(i * ny + j) ?? []), k]);
  });
  const out: Multi = [];
  let lostM2 = 0;
  const one = (from: Multi, near: Multi[], [x0, y0, x1, y1]: [number, number, number, number]) => {
    const here = cutToBox(from, [x0, y0, x1, y1]);
    if (!here.length) return;
    // (1 m more: its cut edge stays outside)
    const rs = near.map((p) => cutToBox(p, [x0 - 1, y0 - 1, x1 + 1, y1 + 1])).filter((p) => p.length);
    if (!rs.length) return void (op === 'difference' && out.push(...here));
    const u = union(rs);
    const r = u ? attempt(op, here, [u]) : null;
    if (r) return void out.push(...r);
    if (Math.max(x1 - x0, y1 - y0) <= MIN_TILE_M) return void (lostM2 += multiArea(here));
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    one(here, rs, [x0, y0, mx, my]);
    one(here, rs, [mx, y0, x1, my]);
    one(here, rs, [x0, my, mx, y1]);
    one(here, rs, [mx, my, x1, y1]);
  };
  for (let i = 0; i < nx; i++) {
    const strip = cutToBox(a, [X0 + i * TILE_M, Y0, Math.min(X1, X0 + (i + 1) * TILE_M), Y1]);
    for (let j = 0; j < ny; j++)
      one(strip, (cells.get(i * ny + j) ?? []).map((k) => [parts[k]]), [X0 + i * TILE_M, Y0 + j * TILE_M, Math.min(X1, X0 + (i + 1) * TILE_M), Math.min(Y1, Y0 + (j + 1) * TILE_M)]);
  }
  return { m: joinTiles(out), lostM2 };
}

/**
 * The road land missing from the land use: the part of the planning area no parcel covers that the drawing shows to be
 * road. `surfaces` = road surface polygons, `centre` = road centre lines, `red` = red lines (no strips without any).
 * `others` = land the plan keeps in other classes (water): never road.
 * `lostM2` = the part of the gaps that could not be computed.
 */
export function missingRoadLand(parcels: Multi[], ranh: Multi, surfaces: Multi[], centre: Line[], red: Line[], others: Multi[] = []): { m: Multi; lostM2: number } {
  const none = { m: [], lostM2: 0 };
  if (!surfaces.length && (!red.length || !centre.length)) return none;
  const whole = union(parcels);
  const g = difference(ranh, whole ? [whole] : parcels);
  const open = g.failed ? byTiles('difference', ranh, parcels) : { m: g.m, lostM2: 0 };
  const gap = open.m.filter((p) => !isSliver(p));
  if (!gap.length) return open.lostM2 ? { m: [], lostM2: open.lostM2 } : none;
  const road: Multi[] = surfaces.slice();
  if (red.length) {
    const index = new SegIndex(REACH_M);
    const put = (l: Line, owner: number) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part: 0, k }));
    gap.forEach((p) => p.forEach((r) => put(r, 0)));
    red.forEach((l) => put(l, 1));
    for (const l of centre) {
      const s = strips(l, index);
      const u = union(s);
      road.push(...(u ? (u.length ? [u] : []) : s));
    }
  }
  // (Strips that cannot be made one, An Trường: clipped tile by tile.)
  const all = union(road);
  if (all && !all.length) return none;
  const once = all && attempt('intersection', gap, [all]);
  const found = once ? { m: once, lostM2: 0 } : all ? intersectPieces(gap, all) : byTiles('intersection', gap, road);
  found.lostM2 += open.lostM2;
  // The tiles of a polygon cut in four are one again.
  const joined = once ? once : joinTiles(found.m);
  const inside = joined.filter((p) => !isSliver(p));
  if (!inside.length) return { m: [], lostM2: found.lostM2 };
  const l0 = difference(gap, [inside]);
  const left = l0.failed ? byTiles('difference', gap, [inside]) : l0;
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
  let out = corners.length ? joinTiles([...inside, ...corners]) : inside;
  if (others.length) {
    const boxes = others.map((m) => bounds(m));
    out = out.flatMap((p) => {
      const b = bounds([p]);
      const near = others.filter((_, k) => boxes[k][0] < b[2] && boxes[k][2] > b[0] && boxes[k][1] < b[3] && boxes[k][3] > b[1]);
      return near.length ? difference([p], near).m.filter((q) => !isSliver(q)) : [p];
    });
  }
  return { m: multiArea(out) > 1 ? out : [], lostM2: found.lostM2 };
}
