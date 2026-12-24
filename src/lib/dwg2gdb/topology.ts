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
import polygonClipping from '../vendor/polygonClipping';
import type { Vec2 } from '@/lib/cad/types';
import type { GisFeature } from './features';
import { interiorPoint } from './geometry';
import { multiArea } from './overlap';
import { isRoadLand, missingRoadLand, ROAD_LAND, ROAD_LAND_NOTE } from './roadLand';
import { TT16_SCHEMA, TT16_XY } from '@/lib/gdb/tt16Schema';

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
/** Networks (roads, power, water, drainage, telecom) are checked further: an end ≤ 2 m from a line of the network is
 *  a broken connection (hosoquyhoach.gis.vn "Hở mạng hạ tầng" up to 1,91 m). */
export const NETWORK_SNAP_M = 2;
const NETWORK_CLASSES = /^MangLuoi/i;
/** The snapping distance of a class. */
export const snapTolerance = (cls: string) => (NETWORK_CLASSES.test(cls) ? NETWORK_SNAP_M : SNAP_M);
/** Lines shorter than this are not cut back (a symbol's strokes), nor bent far onto another short line. */
const LONG_LINE_M = 10;
/** An end this close to another line is on it. */
const ON_LINE_M = 0.01;
/** Two lines closer than this, running the same way, lie on each other. */
const LINE_TOL = 0.05;
const MIN_PIECE_M = 1;
/** A line shorter than LONG_LINE_M is cut back only when the overshoot is this small a part of it. */
const SHORT_CUT = 0.2;
/** Bigger classes are left as they are for the slow steps (the browser would hang). */
const MAX_CUT = 60_000;
const MAX_UNION = 40_000;
const MAX_LINES = 80_000;

export interface TopologyClass {
  /** Geodatabase, when the list mixes several (the export): parcels only meet the roads of their own. */
  db?: string;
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
export const polyArea = (p: Poly) => p.reduce((t, r, k) => t + (k === 0 ? ringArea(r) : -ringArea(r)), 0);
export const ringLength = (r: Ring) => r.reduce((t, p, i) => (i ? t + dist(r[i - 1], p) : 0), 0);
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
export function toSegment(p: Pt, a: Pt, b: Pt): { d: number; t: number; at: Pt } {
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
function despike(r: Ring, tol = XY_TOLERANCE, nodes?: Set<string>): Ring {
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
    } else if (toSegment(b, a, c).d < tol / 2 && !nodes?.has(vkey(b))) {
      // Straight through within half a millimetre: on the storage grid such a vertex can fold the ring onto itself
      // (Bình Phú: a 0,36 mm hairline triangle split off as a part of its own by MakeValid when written). A node shared
      // with another feature stays: dropped on one side only, the two would round apart (an overlap of 0,05 m² along
      // a 300 m edge).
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
const despikeMulti = (m: Multi, nodes?: Set<string>): Multi => m.map((p) => p.map((r) => despike(r, XY_TOLERANCE, nodes)));

/** Coordinates on the grid the geodatabase stores (origin + 1/XYScale, TT16_XY), as GDAL will round them when writing. */
const grid = (v: number, origin: number) => origin + Math.round((v - origin) * TT16_XY.xyScale) / TT16_XY.xyScale;
const onGrid = (m: Multi): Multi => m.map((p) => p.map((r) => r.map(([x, y]) => [grid(x, TT16_XY.xOrigin), grid(y, TT16_XY.yOrigin)])));

/** Even-odd ray test. */
function pointInRing(p: Pt, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Signed area (counter-clockwise positive). */
function signedArea(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]);
  return s / 2;
}

/** A ring touching itself at a vertex cut into its loops (each closed). */
function ringLoops(r: Ring): Ring[] {
  const pts = r.length > 1 && dist(r[0], r[r.length - 1]) === 0 ? r.slice(0, -1) : r.slice();
  const key = (p: Pt) => `${p[0]},${p[1]}`;
  const stack: Pt[] = [];
  const at = new Map<string, number>();
  const loops: Ring[] = [];
  for (const p of pts) {
    const k = key(p);
    const i = at.get(k);
    if (i === undefined) {
      at.set(k, stack.length);
      stack.push(p);
      continue;
    }
    // Back at a vertex already passed: the stretch since is a loop of its own.
    const loop = stack.splice(i + 1);
    for (const q of loop) at.delete(key(q));
    if (loop.length >= 2) loops.push([p, ...loop, p.slice()]);
  }
  if (stack.length >= 3) loops.push([...stack, stack[0].slice()]);
  return loops;
}

/**
 * Rings touching themselves at a vertex (polygon-clipping keeps them as one ring; after the rounding to the storage grid
 * two vertices can become one) split the way GEOS sees them: a loop turning the same way as the shell is a part of its
 * own, one turning the other way a hole. Otherwise GDAL's MakeValid splits them on writing — a part of 0,3 m² that the
 * check after writing finds as a sliver and a multi-part feature (Đôn Châu).
 */
function splitTouching(m: Multi): Multi {
  const out: Multi = [];
  for (const p of m) {
    const loops = ringLoops(p[0]);
    const holeLoops = p.slice(1).flatMap(ringLoops);
    if (loops.length <= 1 && holeLoops.length === p.length - 1) {
      out.push(p);
      continue;
    }
    const sign = Math.sign(signedArea(p[0])) || 1;
    const shells = loops.filter((l) => Math.sign(signedArea(l)) === sign).sort((a, b) => ringArea(b) - ringArea(a));
    const holes = [...loops.filter((l) => Math.sign(signedArea(l)) !== sign), ...holeLoops];
    if (!shells.length) continue;
    const parts: Poly[] = shells.map((r) => [r]);
    for (const h of holes) {
      const c = h[0];
      const host = parts.find((q) => pointInRing(c, q[0])) ?? parts[0];
      host.push(h);
    }
    out.push(...parts);
  }
  return out;
}

/**
 * Valid as written: the polygon on the storage grid, made valid again (the rounding can make a thin spike cross itself), and
 * once more on the grid. Only exact repeats are dropped here — merging close vertices is what made spikes cross.
 */
function validOnGrid(m: Multi, nodes?: Set<string>): Multi {
  let cur = onGrid(despikeMulti(m, nodes));
  for (let pass = 0; pass < 2; pass++) {
    try {
      const v = cleanMulti(despikeMulti(onGrid(polygonClipping.union(cur as never) as Multi), nodes), 0.5 / TT16_XY.xyScale);
      if (!v.length) break;
      cur = v;
    } catch {
      break;
    }
  }
  // A hairline left by the rounding (≤ 0,01 m², or under 1 mm wide on average: a few vertices along a shared edge) is no land: dropped, part or whole
  // feature (a "vùng quá nhỏ" for the checkers, and a part of its own that would make the feature multi-part).
  return splitTouching(cur).filter((p) => {
    const a = polyArea(p);
    return a > GAP_ROUNDING_M2 && (2 * a) / p.reduce((t, r) => t + ringLength(r), 0) >= XY_TOLERANCE;
  });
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

/** Grid cell → map key. A number, not "i,j": looking up cells is what the fix does most (two far-apart cells sharing a
 *  key would only add candidates, every use checks the distance itself). */
const cellKey = (i: number, j: number) => i * 67_108_864 + j;

/** A ring cut to a box (Sutherland–Hodgman): its coordinates inside stay as they are. */
function ringInBox(r: Ring, [x0, y0, x1, y1]: Box): Ring {
  let pts = r.slice(0, -1);
  for (const [axis, at, sign] of [
    [0, x0, 1],
    [0, x1, -1],
    [1, y0, 1],
    [1, y1, -1],
  ] as const) {
    const inside = (p: Pt) => (p[axis] - at) * sign >= 0;
    const out: Ring = [];
    pts.forEach((b, k) => {
      const a = pts[(k + pts.length - 1) % pts.length];
      if (inside(a) !== inside(b)) {
        const t = (at - a[axis]) / (b[axis] - a[axis]);
        const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        q[axis] = at;
        out.push(q);
      }
      if (inside(b)) out.push(b);
    });
    pts = out;
    if (pts.length < 3) return [];
  }
  return [...pts, pts[0]];
}

/** The part of the polygons in a box, their coordinates inside unchanged (parts joined along the box's edge are the
 *  clipping's to sort out: make the result valid, or clip it to something inside the box). */
export const cutToBox = (m: Multi, box: Box): Multi =>
  m
    .map((p) => p.map((r) => ringInBox(r, box)))
    .filter((p) => p[0].length)
    .map((p) => p.filter((r) => r.length));

/** From this size on a trial union is made with the part of the polygons round the ring only. */
const LOCAL_FROM = 400;

/**
 * Whether `piece` becomes one with a polygon of `m` (their union has no more parts than `m`). Asked for every gap and
 * sliver: with road land — one polygon of 20 000 vertices — the union of the whole took minutes, so a big `m` is cut to
 * the surroundings of the piece first (1 m round it; the coordinates there do not change).
 */
function joinsInto(m: Multi, piece: Poly): boolean {
  let base = m;
  if (m.reduce((t, p) => t + p.reduce((u, r) => u + r.length, 0), 0) > LOCAL_FROM) {
    const b = boxOf(piece[0]);
    const win: Box = [b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1];
    const v = attempt('union', cutToBox(m, win), []);
    if (v) base = cleanMulti(v);
  }
  const u = attempt('union', base, [[piece]]);
  return !!u && cleanMulti(u).length <= base.length;
}

export class SegIndex {
  private cells = new Map<number, Seg[]>();
  /** Segments over too many cells (a stray far-away vertex): looked at by every query. */
  private wide: Seg[] = [];
  constructor(private size: number) {}
  private key = cellKey;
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
  /** No edge within 1 cm of the box. */
  clear = (b: Box) => !this.index.near(b, 0.01).some((s) => overlaps(boxOf([s.a, s.b]), b, 0.01));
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
  if (!m.length) return true;
  // No edge of the area anywhere near: the whole polygon is on one side of it.
  if (area.clear(multiBox(m))) return area.contains(m[0][0][0]);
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
export function attempt(op: Op, a: Multi, rest: Multi[]): Multi | null {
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
export function difference(a: Multi, rest: Multi[]): { m: Multi; failed: number } {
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
export function union(list: Multi[]): Multi | null {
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
/** Two areas of different phanLoai are the same region drawn twice from this share of the bigger one in common. */
const TWIN_SHARE = 0.95;

/** One region of a class drawn twice with two different phanLoai. */
export interface TwinPair {
  keep: GisFeature;
  drop: GisFeature;
  m2: number;
}
/** Which of two phanLoai of one class stays where both cover the same region; null = the fixed rule decides. */
export type TwinChoice = (cls: string, a: string, b: string) => string | null;

const kindOf = (f: GisFeature) => f.phanLoai ?? '';

/**
 * Regions drawn twice with two phanLoai (Nhị Long: 38 parcels both "Đất công cộng" and "Đất ở"). "The smaller one wins"
 * says nothing there — it was the row order. What stays: the user's choice for the two kinds, else a rule of its own:
 * the better evidence (a hatch over an outline), a kind over none, any land over road land (a road is no parcel:
 * roadCopies), the kind covering less of the class (a cemetery over the housing around it), then the name.
 * Returns the pairs and, per feature, the features cut before it (`cutOverlaps`): the kept one takes the region.
 */
export function coincidentAreas(features: GisFeature[], choose?: (a: string, b: string) => string | null): TwinPair[] {
  const total = new Map<string, number>();
  const items = features.map((f, i) => {
    const m = geomOf(f);
    const area = multiArea(m);
    total.set(kindOf(f), (total.get(kindOf(f)) ?? 0) + area);
    return { f, i, m, area, box: multiBox(m) };
  });
  if (total.size < 2) return [];
  items.sort((a, b) => a.area - b.area);
  const boxShare = (p: number[], q: number[]) => {
    const w = Math.min(p[2], q[2]) - Math.max(p[0], q[0]);
    const h = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
    return w <= 0 || h <= 0 ? 0 : (w * h) / Math.max((p[2] - p[0]) * (p[3] - p[1]), (q[2] - q[0]) * (q[3] - q[1]));
  };
  const out: TwinPair[] = [];
  for (let x = 0; x < items.length; x++) {
    const a = items[x];
    if (a.area < SLIVER_M2) continue;
    for (let y = x + 1; y < items.length && a.area >= TWIN_SHARE * items[y].area; y++) {
      const b = items[y];
      if (kindOf(a.f) === kindOf(b.f)) continue;
      const near = boxShare(a.box, b.box);
      if (near < 0.8) continue;
      const r = attempt('intersection', a.m, [b.m]);
      // (Edges too close together to clip are the edges of twins: the boxes tell.)
      const m2 = r ? multiArea(r) : near > 0.98 ? a.area : 0;
      if (m2 < TWIN_SHARE * b.area) continue;
      const first = prefers(a.f, b.f, total, choose);
      out.push({ keep: first ? a.f : b.f, drop: first ? b.f : a.f, m2 });
    }
  }
  return out;
}

/** Whether kind a stays over kind b (see coincidentAreas). */
function prefers(fa: GisFeature, fb: GisFeature, total: Map<string, number>, choose?: (a: string, b: string) => string | null): boolean {
  const [a, b] = [kindOf(fa), kindOf(fb)];
  const chosen = choose?.(a, b);
  if (chosen === a || chosen === b) return chosen === a;
  if ((fa.evidence ?? 0) !== (fb.evidence ?? 0)) return (fa.evidence ?? 0) > (fb.evidence ?? 0);
  if (!a || !b) return !!a;
  if (isRoadLand(a) !== isRoadLand(b)) return isRoadLand(b);
  const d = total.get(a)! - total.get(b)!;
  return Math.abs(d) > 1 ? d < 0 : a < b;
}

/** Processing order of cutOverlaps: smaller first, but of twins the one kept (chains of twins: the one losing least first). */
function cutOrder<T extends { i: number; area: number; box: number[] }>(items: T[], features: GisFeature[], twins: readonly TwinPair[]): T[] {
  const order = items.slice().sort((a, b) => a.area - b.area || a.box[0] - b.box[0] || a.box[1] - b.box[1] || (kindOf(features[a.i]) < kindOf(features[b.i]) ? -1 : kindOf(features[a.i]) > kindOf(features[b.i]) ? 1 : a.i - b.i));
  if (!twins.length) return order;
  const at = new Map(features.map((f, i) => [f, i]));
  const group = new Map<number, number>();
  const root = (i: number): number => {
    const p = group.get(i) ?? i;
    return p === i ? i : root(p);
  };
  const lost = new Map<number, number>();
  for (const t of twins) {
    const [k, d] = [at.get(t.keep), at.get(t.drop)];
    if (k === undefined || d === undefined) continue;
    group.set(root(k), root(d));
    lost.set(k, lost.get(k) ?? 0);
    lost.set(d, (lost.get(d) ?? 0) + 1);
  }
  // The members of a group trade places among themselves: the others keep theirs.
  const places = new Map<number, number[]>();
  order.forEach((t, p) => lost.has(t.i) && places.set(root(t.i), [...(places.get(root(t.i)) ?? []), p]));
  const out = order.slice();
  for (const ps of places.values()) {
    const members = ps.map((p) => order[p]).sort((a, b) => lost.get(a.i)! - lost.get(b.i)! || a.area - b.area);
    ps.forEach((p, n) => (out[p] = members[n]));
  }
  return out;
}

/** A region inside another (a hamlet in its commune): both are true, unlike two parcels on the same ground. */
const nestedRegions = (cls: string, a: { m: Multi; area: number }, b: { m: Multi; area: number }): boolean => {
  if (!TERRITORY_CLASSES.test(cls)) return false;
  const x = attempt('intersection', a.m, [b.m]);
  return !!x && multiArea(x) >= 0.95 * Math.min(a.area, b.area);
};

function cutOverlaps(features: GisFeature[], only?: Set<number>, twins: readonly TwinPair[] = [], cls = ''): { features: GisFeature[]; cut: number; dropped: number; failed: number } {
  const items = features.map((f, i) => ({ i, m: geomOf(f), area: multiArea(geomOf(f)), box: multiBox(geomOf(f)) }));
  const order = cutOrder(items, features, twins);
  const index = new SegIndex(cellFor(boxOf(items.flatMap((t) => [[t.box[0], t.box[1]], [t.box[2], t.box[3]]])), items.length));
  const final = new Map<number, (typeof items)[number]>();
  let cut = 0;
  let dropped = 0;
  let failed = 0;
  const gone = new Set<number>();
  for (const it of order) {
    const others = new Set<number>();
    for (const s of index.near(it.box, 0)) others.add(s.owner);
    // (`only`: the features just moved — a pair of two others is as it was)
    const subtract = [...others].map((o) => final.get(o)!).filter((o) => o && boxesMeet(o.box, it.box) && o.area > 0 && (!only || only.has(it.i) || only.has(o.i)) && !nestedRegions(cls, it, o));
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

/** Buildings and road surfaces do not cover the ground: a yard, an alley, a traffic island between them is no gap. */
const OBJECT_AREAS = /^(CongTrinh|MangLuoiGiaoThong)\w*_A$/i;
const OBJECT_GAP_M = 0.3;
const isGap = (hole: Ring, cls = '') => {
  const a = ringArea(hole);
  if (a >= GAP_MAX_M2) return false;
  if (OBJECT_AREAS.test(cls)) return a < TINY_M2 || (2 * a) / ringLength(hole) < OBJECT_GAP_M;
  return a < GAP_SMALL_M2 || (2 * a) / ringLength(hole) < GAP_THIN_M;
};

/** A hole of the land use lying (half of it or more) under the road surfaces: the road cut out of the parcels, not a gap. */
function underRoad(hole: Ring, roads: Multi[]): boolean {
  if (!roads.length) return false;
  const hb = boxOf(hole);
  const near = roads.filter((m) => boxesMeet(multiBox(m), hb));
  if (!near.length) return false;
  const r = attempt('intersection', [[hole]], near);
  return !!r && multiArea(r) >= 0.5 * ringArea(hole);
}

/** A road surface that is a land-use parcel over again (the same outline, ≥ 90 %) though the parcel is no road land: one
 *  hatch read twice, as land by its colour and as a road by a misnamed layer (Long Hiệp: the commercial areas, 84 ha, on
 *  layer "DUONG NHUA"). The colour is right, so the parcel stays and the road surface goes. */
function roadCopies(roads: GisFeature[], land: GisFeature[]): Set<GisFeature> {
  const out = new Set<GisFeature>();
  const parcels = land.filter((f) => f.geometry.type === 'MultiPolygon' && f.phanLoai && !isRoadLand(f.phanLoai)).map((f) => ({ m: geomOf(f), a: multiArea(geomOf(f)), b: multiBox(geomOf(f)) }));
  for (const f of roads) {
    if (f.geometry.type !== 'MultiPolygon') continue;
    const m = geomOf(f);
    const a = multiArea(m);
    const b = multiBox(m);
    for (const p of parcels) {
      if (Math.min(a, p.a) < 0.9 * Math.max(a, p.a) || !boxesMeet(p.b, b)) continue;
      const x = attempt('intersection', m, [p.m]);
      if (x && multiArea(x) >= 0.9 * Math.max(a, p.a)) {
        out.add(f);
        break;
      }
    }
  }
  return out;
}

/** Land use cut where it lies on the road surfaces (hosoquyhoach.gis.vn "Lô đất đè giao thông": a parcel is cut along the
 *  red line). Road land stays: it is the road ("Thiếu vùng giao thông" when it is missing). Returns the parcels and how many were cut. */
function cutByRoads(features: GisFeature[], roads: Multi[], onCut: (f: GisFeature) => void = () => {}): { features: GisFeature[]; cut: number; dropped: number; failed: number } {
  if (!roads.length) return { features, cut: 0, dropped: 0, failed: 0 };
  const rb = roads.map(multiBox);
  let cut = 0;
  let dropped = 0;
  let failed = 0;
  const out: GisFeature[] = [];
  for (const f of features) {
    if (isRoadLand(f.phanLoai)) {
      out.push(f);
      continue;
    }
    const m = geomOf(f);
    const b = multiBox(m);
    const near = roads.filter((_, k) => boxesMeet(rb[k], b));
    if (!near.length) {
      out.push(f);
      continue;
    }
    const d = difference(m, near);
    failed += d.failed;
    const rest = cleanMulti(d.m);
    const before = multiArea(m);
    const after = multiArea(rest);
    if (before - after <= ROAD_OVERLAP_M2) {
      out.push(f);
      continue;
    }
    onCut(f);
    if (after < SLIVER_M2) {
      dropped++;
      continue;
    }
    cut++;
    out.push({ ...f, geometry: { type: 'MultiPolygon', coordinates: withoutSlivers(rest) } });
  }
  return { features: out, cut, dropped, failed };
}

/** Holes of the union that are gaps go to the polygon sharing the longest edge with them. */
function fillGaps(features: GisFeature[], keepOut: Multi[] = [], cls = ''): { features: GisFeature[]; filled: number; failed: boolean } {
  const whole = union(features.map(geomOf));
  if (!whole) return { features, filled: 0, failed: true };
  const holes = whole.flatMap((p) => p.slice(1)).filter((h) => isGap(h, cls) && !underRoad(h, keepOut));
  if (!holes.length) return { features, filled: 0, failed: false };
  const geoms = features.map(geomOf);
  const edges = holes.length ? edgeIndex(geoms) : null!;
  const take = new Map<number, Ring[]>();
  for (const hole of holes) {
    const cands = [...sharedWith(hole, edges)].map(([i, shared]) => ({ i, shared }));
    cands.sort((a, b) => b.shared - a.shared || a.i - b.i);
    // The neighbour sharing the longest edge — among those the gap really joins: lying a hair off an edge without a
    // vertex there it would come out as a part of its own (Đôn Châu: a 0,29 m² triangle, split off again on writing).
    const joins = (i: number) => joinsInto(geoms[i], [hole]);
    const best = cands.find((c) => joins(c.i))?.i ?? cands[0]?.i ?? -1;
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

// ---------------------------------------------------------------- slivers, parts, vertices

/** A piece of a cut or a hairline strip: under 0,5 m², or thin (< 1 m wide on average) and long (4πA/P² < 0,05) — the
 *  thresholds of hosoquyhoach.gis.vn's "Vùng quá nhỏ" / "Vùng mảnh (Sliver)". */
const TINY_M2 = 0.5;
const SLIVER_WIDTH_M = 1;
const SLIVER_COMPACTNESS = 0.05;
export function isSliver(p: Poly): boolean {
  const a = polyArea(p);
  if (a < TINY_M2) return true;
  const per = p.reduce((t, r) => t + ringLength(r), 0);
  return per > 0 && (2 * a) / per < SLIVER_WIDTH_M && (4 * Math.PI * a) / (per * per) < SLIVER_COMPACTNESS;
}

/** Every edge of the features' polygons, by feature (owner) and polygon (part). */
function edgeIndex(geoms: Multi[]): SegIndex {
  const rings = geoms.flatMap((m) => m.flat());
  const index = new SegIndex(cellFor(linesBox(rings), rings.reduce((t, r) => t + r.length, 0) / 4));
  geoms.forEach((m, owner) => m.forEach((p, part) => p.forEach((r) => r.forEach((q, k) => k && index.add({ a: r[k - 1], b: q, owner, part, k })))));
  return index;
}

/** For each feature with an edge along the ring (within 1 cm of the middle of the ring's edges): the length in common. */
function sharedWith(ring: Ring, edges: SegIndex, self?: { owner: number; part: number }): Map<number, number> {
  const out = new Map<number, number>();
  for (let k = 1; k < ring.length; k++) {
    const mid = [(ring[k - 1][0] + ring[k][0]) / 2, (ring[k - 1][1] + ring[k][1]) / 2];
    const at = new Set<number>();
    for (const s of edges.near([mid[0], mid[1], mid[0], mid[1]], 0.01))
      if (!at.has(s.owner) && !(self && s.owner === self.owner && s.part === self.part) && toSegment(mid, s.a, s.b).d <= 0.01) at.add(s.owner);
    for (const i of at) out.set(i, (out.get(i) ?? 0) + dist(ring[k - 1], ring[k]));
  }
  return out;
}

/** The slivers of a class and the feature each would go to (the one sharing the longest edge), -1 when none touches. */
function sliverTargets(features: GisFeature[]): { owner: number; part: number; to: number }[] {
  const geoms = features.map(geomOf);
  let edges: SegIndex | null = null;
  const out: { owner: number; part: number; to: number }[] = [];
  geoms.forEach((m, owner) =>
    m.forEach((p, part) => {
      if (!isSliver(p)) return;
      let to = -1;
      let best = 0;
      // Another feature, or another part of its own (not the sliver itself).
      for (const [i, l] of [...sharedWith(p[0], (edges ??= edgeIndex(geoms)), { owner, part })].sort((x, y) => x[0] - y[0]))
        if (l > best) {
          best = l;
          to = i;
        }
      // Only a neighbour it really joins (the union one piece more, not one part more): a strip touching at a point or
      // a hair away would come back as a part of its own, split off again — the steps must not undo each other.
      if (to >= 0 && !joinsInto(to === owner ? m.filter((_, q) => q !== part) : geoms[to], p)) to = -1;
      out.push({ owner, part, to });
    }),
  );
  return out;
}

/** Slivers merged into the neighbour sharing the longest edge; those touching nothing dropped when under 0,5 m². */
function absorbSlivers(features: GisFeature[]): { features: GisFeature[]; merged: number; dropped: number } {
  const targets = sliverTargets(features);
  if (!targets.length) return { features, merged: 0, dropped: 0 };
  const geoms = features.map((f) => geomOf(f).slice());
  const remove = new Map<number, Set<number>>();
  let dropped = 0;
  const moves: { owner: number; part: number; to: number }[] = [];
  for (const t of targets) {
    if (t.to < 0 && polyArea(geoms[t.owner][t.part]) >= TINY_M2) continue;
    (remove.get(t.owner) ?? remove.set(t.owner, new Set()).get(t.owner)!).add(t.part);
    if (t.to < 0) dropped++;
    else moves.push(t);
  }
  // The neighbour can be a sliver that is itself on its way out (two strips side by side, each the other's longest
  // edge): both used to vanish (Hàm Giang: 2 143 m² of road surface). The strip then goes where its neighbour goes; when
  // that leads round in a circle, the biggest of the circle stays and takes the others.
  const gone = (i: number) => (remove.get(i)?.size ?? 0) >= geoms[i].length;
  const next = new Map<number, number>();
  for (const t of moves) if (gone(t.owner) && (!next.has(t.owner) || polyArea(geoms[t.owner][t.part]) > polyArea(geoms[t.owner][next.get(t.owner)!]))) next.set(t.owner, t.part);
  const toOf = new Map(moves.map((t) => [`${t.owner}:${t.part}`, t.to]));
  const root = (i: number): number => {
    const path: number[] = [];
    while (gone(i) && next.has(i)) {
      const at = path.indexOf(i);
      if (at >= 0) {
        const stay = path.slice(at).reduce((a, b) => (multiArea(geoms[b]) > multiArea(geoms[a]) ? b : a));
        remove.delete(stay);
        return stay;
      }
      path.push(i);
      i = toOf.get(`${i}:${next.get(i)}`)!;
    }
    return i;
  };
  const add = new Map<number, { owner: number; part: number }[]>();
  for (const t of moves) {
    const to = root(t.to);
    if (!remove.get(t.owner)?.has(t.part) || to === t.owner || gone(to)) continue;
    (add.get(to) ?? add.set(to, []).get(to)!).push(t);
  }
  // Only what is really taken over leaves its owner: a union that cannot be computed gives the pieces back.
  let merged = 0;
  const taken = new Map<number, Set<number>>();
  for (const t of targets) if (t.to < 0 && remove.get(t.owner)?.has(t.part)) (taken.get(t.owner) ?? taken.set(t.owner, new Set()).get(t.owner)!).add(t.part);
  const grown = new Map<number, Multi>();
  for (const [to, plus] of add) {
    // (A piece of `to` that goes elsewhere is taken out below, when it has found its place.)
    const own = geoms[to].filter((_, q) => !remove.get(to)?.has(q));
    const u = own.length ? attempt('union', own, plus.map((t) => [geoms[t.owner][t.part]])) : null;
    if (!u) continue;
    grown.set(to, cleanMulti(u));
    merged += plus.length;
    for (const t of plus) (taken.get(t.owner) ?? taken.set(t.owner, new Set()).get(t.owner)!).add(t.part);
  }
  const out: GisFeature[] = [];
  features.forEach((f, i) => {
    const rm = taken.get(i);
    const big = grown.get(i);
    if (!rm && !big) return void out.push(f);
    // Pieces marked to leave but not taken by anyone stay with their owner.
    const m = big ? [...big, ...geoms[i].filter((_, q) => remove.get(i)?.has(q) && !rm?.has(q))] : geoms[i].filter((_, q) => !rm!.has(q));
    if (m.length) out.push({ ...f, geometry: { type: 'MultiPolygon', coordinates: m } });
  });
  return { features: out, merged, dropped };
}

/** A feature of separate polygons split into one feature per polygon (hosoquyhoach.gis.vn "Đa giác nhiều mảnh"). */
function explodeParts(features: GisFeature[]): { features: GisFeature[]; split: number } {
  let split = 0;
  const out: GisFeature[] = [];
  for (const f of features) {
    const m = geomOf(f);
    if (m.length < 2) {
      out.push(f);
      continue;
    }
    split += m.length - 1;
    // The biggest part first: it keeps the feature's identity (its OBJECTID when the class is rewritten).
    for (const p of m.slice().sort((a, b) => polyArea(b) - polyArea(a))) out.push({ ...f, geometry: { type: 'MultiPolygon', coordinates: [p] } });
  }
  return { features: out, split };
}

/** Consecutive vertices < 1 cm apart, and edges of 1–5 cm (a jag) whose vertex lies within 5 mm of the line past it. */
const DUP_VERTEX_M = 0.01;
const SHORT_EDGE_M = 0.05;
const JAG_DEVIATION_M = 0.005;
const JAG_MARGIN_M = 2 / TT16_XY.xyScale;
const vkey = (p: Pt) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;

/**
 * Holes touching each other at vertices can close round a piece of the polygon (Long Hiệp HienTrang: three houses in a
 * canal leave a 0,5 m² triangle of canal between them): its interior is then in two pieces, which GEOS's MakeValid
 * splits on writing. Rebuilt as the shell minus its holes, the piece comes out as a part of its own (split off, then
 * given to a neighbour as a sliver). Returns the features and how many were rebuilt.
 */
function separateIslands(features: GisFeature[]): { features: GisFeature[]; rebuilt: number } {
  let rebuilt = 0;
  const out = features.map((f) => {
    const m = geomOf(f);
    if (!m.some((p) => p.length > 2)) return f;
    let touching = false;
    for (const p of m) {
      if (p.length < 3) continue;
      const seen = new Map<string, number>();
      p.slice(1).forEach((h, k) => {
        for (const v of h.slice(1)) {
          const o = seen.get(vkey(v));
          if (o !== undefined && o !== k) touching = true;
          seen.set(vkey(v), k);
        }
      });
      if (touching) break;
    }
    if (!touching) return f;
    const n: Multi = [];
    for (const p of m) {
      const t = p.length > 2 ? retrace(p) : null;
      if (!t) n.push(p);
      else n.push(...t);
    }
    if (n.length <= m.length) return f;
    rebuilt++;
    return { ...f, geometry: { type: 'MultiPolygon' as const, coordinates: n } };
  });
  return { features: out, rebuilt };
}

/**
 * The faces of a polygon whose rings touch at vertices, traced edge by edge with the interior on the left (at a vertex
 * with several ways on, the first clockwise from the way back): each closed walk is a shell (counter-clockwise) or a
 * hole, given to the smallest shell around it. Null when the rings do not form clean faces (shared edges).
 */
function retrace(p: Ring[]): Multi | null {
  const signed = (r: Ring) => {
    let a = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[0][0]) * (r[i][1] - r[0][1]) - (r[i][0] - r[0][0]) * (r[j][1] - r[0][1]);
    return a / 2;
  };
  type Edge = { a: Pt; b: Pt; used: boolean };
  const out = new Map<string, Edge[]>();
  p.forEach((r0, k) => {
    const open = r0.slice(0, dist(r0[0], r0[r0.length - 1]) <= 0 ? -1 : undefined);
    const ccw = signed(r0) > 0;
    const r = (k === 0) === ccw ? open : open.slice().reverse();
    r.forEach((v, i) => {
      const e = { a: v, b: r[(i + 1) % r.length], used: false };
      const key = vkey(v);
      (out.get(key) ?? out.set(key, []).get(key)!).push(e);
    });
  });
  const rings: Ring[] = [];
  for (const list of out.values())
    for (const start of list) {
      if (start.used) continue;
      const ring: Ring = [start.a];
      let e = start;
      start.used = true;
      for (let guard = 0; ; guard++) {
        if (guard > 1_000_000) return null;
        ring.push(e.b);
        const back = Math.atan2(e.a[1] - e.b[1], e.a[0] - e.b[0]);
        let next: Edge | null = null;
        let best = Infinity;
        for (const c of out.get(vkey(e.b)) ?? []) {
          if (c.used && c !== start) continue;
          let d = back - Math.atan2(c.b[1] - c.a[1], c.b[0] - c.a[0]);
          while (d <= 0) d += 2 * Math.PI;
          while (d > 2 * Math.PI) d -= 2 * Math.PI;
          if (d < best) {
            best = d;
            next = c;
          }
        }
        if (!next) return null;
        if (next === start) break;
        next.used = true;
        e = next;
      }
      if (ring.length >= 4) rings.push(ring);
    }
  const shells = rings.filter((r) => signed(r) > 0).map((r) => [r] as Ring[]);
  const holes = rings.filter((r) => signed(r) < 0);
  if (!shells.length) return null;
  for (const h of holes) {
    const mid: Pt = [(h[0][0] + h[1][0]) / 2, (h[0][1] + h[1][1]) / 2];
    const host = shells.filter((s) => pointInRing(mid, s[0])).sort((x, y) => signed(x[0]) - signed(y[0]))[0];
    if (!host) return null;
    host.push(h);
  }
  return shells;
}

/** Vertices used by two features or more (the nodes of their shared boundaries). */
function sharedVertices(features: GisFeature[]): Set<string> {
  const first = new Map<string, number>();
  const out = new Set<string>();
  features.forEach((f, i) => {
    for (const p of geomOf(f)) for (const r of p) for (const v of r) {
      const k = vkey(v);
      const o = first.get(k);
      if (o === undefined) first.set(k, i);
      else if (o !== i) out.add(k);
    }
  });
  return out;
}

/**
 * The vertices that can go: an interior vertex next to an edge under 1 cm, or under 5 cm when it lies within 5 mm of
 * the line between its neighbours — and only where every feature using it has the same two neighbours (the shared
 * boundary of two areas loses the same vertex on both sides; a junction or another line's end stays). Of two
 * neighbouring candidates only one goes per pass (the smaller key), on every feature alike.
 * `lines`: of a line any vertex on an edge under 5 cm goes, corners too (it moves by less than 5 cm and no neighbour
 * shares the edge; hosoquyhoach.gis.vn "Cạnh gãy quá ngắn").
 */
function removableVertices(paths: { pts: Pt[]; closed: boolean }[], margin = 0, lines = false): Set<string> {
  const sig = new Map<string, string | null>();
  const cand = new Map<string, [string, string]>();
  const note = (k: string, s: string) => {
    const was = sig.get(k);
    if (was === undefined) sig.set(k, s);
    else if (was !== s) sig.set(k, null);
  };
  for (const { pts, closed } of paths) {
    const n = closed ? pts.length - 1 : pts.length;
    if (n < (closed ? 4 : 3)) {
      for (const p of pts) sig.set(vkey(p), null);
      continue;
    }
    for (let i = 0; i < n; i++) {
      const v = pts[i];
      const k = vkey(v);
      if (!closed && (i === 0 || i === n - 1)) {
        sig.set(k, null);
        continue;
      }
      const a = pts[(i - 1 + n) % n];
      const b = pts[(i + 1) % n];
      const ka = vkey(a);
      const kb = vkey(b);
      note(k, ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`);
      const e = Math.min(dist(a, v), dist(v, b));
      if (e < DUP_VERTEX_M + margin || (e < SHORT_EDGE_M + margin && (lines || toSegment(v, a, b).d <= JAG_DEVIATION_M + margin))) cand.set(k, [ka, kb]);
    }
  }
  const live = [...cand].filter(([k]) => sig.get(k));
  // A vertex lying on another path's edge (within 1 mm) is a node of that edge: dropped, it would open a gap that the
  // gap filling puts back (Đôn Châu: a vertex 9 mm from the next, on the edge of the neighbouring building).
  let onEdge: (v: Pt, k: string) => boolean = () => false;
  if (live.length) {
    const all = paths.map((x) => x.pts);
    const index = new SegIndex(cellFor(linesBox(all), all.reduce((t, l) => t + l.length, 0) / 4));
    all.forEach((l, owner) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part: 0, k })));
    onEdge = (v, k) => index.near([v[0], v[1], v[0], v[1]], XY_TOLERANCE).some((x) => vkey(x.a) !== k && vkey(x.b) !== k && toSegment(v, x.a, x.b).d <= XY_TOLERANCE);
  }
  const at = new Map<string, Pt>();
  for (const { pts } of paths) for (const p of pts) at.set(vkey(p), p);
  const out = new Set<string>();
  for (const [k, [ka, kb]] of live) {
    if ((cand.has(ka) && sig.get(ka) && ka < k) || (cand.has(kb) && sig.get(kb) && kb < k)) continue;
    if (onEdge(at.get(k)!, k)) continue;
    out.add(k);
  }
  return out;
}

/** Dropping the vertices found by removableVertices, until none is left (≤ 50 passes: a curve drawn with a vertex every
 *  2 cm loses one of two per pass). Returns how many went. */
function dropJags(features: GisFeature[], kind: 'A' | 'L'): { features: GisFeature[]; removed: number } {
  let fs = features;
  let removed = 0;
  for (let pass = 0; pass < 50; pass++) {
    const paths =
      kind === 'A'
        ? fs.flatMap((f) => geomOf(f).flatMap((p) => p.map((r) => ({ pts: r, closed: true }))))
        : fs.flatMap((f) => linesOf(f).map((l) => ({ pts: l, closed: false })));
    // A little wider than the check (2 grid steps): an edge of 1,00 cm can be 0,99 cm once rounded on writing.
    const gone = removableVertices(paths, JAG_MARGIN_M, kind === 'L');
    if (!gone.size) break;
    let n = 0;
    const strip = (pts: Pt[], closed: boolean) => {
      const keep: Pt[] = [];
      pts.forEach((p, i) => {
        const end = i === 0 || i === pts.length - 1;
        if ((!closed && end) || !gone.has(vkey(p))) keep.push(p);
        else if (!(closed && i === pts.length - 1)) n++;
      });
      if (closed && keep.length && vkey(keep[0]) !== vkey(keep[keep.length - 1])) keep.push(keep[0].slice());
      return keep;
    };
    fs = fs.map((f) => {
      if (kind === 'A') {
        const m = geomOf(f)
          .map((p) => p.map((r) => strip(r, true)).filter((r) => r.length >= 4))
          .filter((p) => p.length);
        return { ...f, geometry: { type: 'MultiPolygon' as const, coordinates: m } };
      }
      return { ...f, geometry: { type: 'MultiLineString' as const, coordinates: linesOf(f).map((l) => strip(l, false)) } };
    });
    removed += n;
    if (!n) break;
  }
  return { features: fs, removed };
}

/**
 * The areas of a class integrated (ArcGIS "Integrate"): vertices within `tol` of each other made one — greedily, the first
 * met stays, so the vertices kept are more than `tol` apart and none moves further than `tol` — and every vertex lying
 * within `tol` of another ring's edge put into that edge. Two parcels sharing a boundary then share its vertices: rounded
 * to the storage grid they move alike (a vertex of one lying on the other's edge, rounded alone, leaves an overlap or a
 * gap of 0,1 m² along a long edge — hosoquyhoach.gis.vn "Chồng lấn vùng"), and no edge is left under `tol`
 * ("Đỉnh trùng liên tiếp" < 1 cm, "Cạnh gãy quá ngắn" 1–5 cm). Returns how many vertices moved or were put in.
 */
function integrateAreas(features: GisFeature[], tol: number): { features: GisFeature[]; changed: number } {
  const geoms = features.map(geomOf);
  const cell = tol * 2;
  const cells = new Map<number, Pt[]>();
  const rep = new Map<string, Pt>();
  const exact = (p: Pt) => `${p[0]},${p[1]}`;
  let changed = 0;
  // 1. one vertex for every cluster
  for (const m of geoms)
    for (const p of m)
      for (const r of p)
        for (let i = 0; i < r.length - 1; i++) {
          const v = r[i];
          const k = exact(v);
          if (rep.has(k)) continue;
          let best: Pt | null = null;
          let bd = Infinity;
          const cx = Math.floor(v[0] / cell);
          const cy = Math.floor(v[1] / cell);
          for (let dx = -1; dx <= 1; dx++)
            for (let dy = -1; dy <= 1; dy++)
              for (const q of cells.get(cellKey(cx + dx, cy + dy)) ?? []) {
                const d = dist(q, v);
                if (d <= tol && d < bd) {
                  bd = d;
                  best = q;
                }
              }
          if (best) {
            rep.set(k, best);
            continue;
          }
          rep.set(k, v);
          const key = cellKey(cx, cy);
          (cells.get(key) ?? cells.set(key, []).get(key)!).push(v);
        }
  const touched = new Set<number>();
  const snapRing = (r: Ring, owner: number): Ring => {
    const out: Ring = [];
    for (let i = 0; i < r.length - 1; i++) {
      const q = rep.get(exact(r[i])) ?? r[i];
      if (q !== r[i] && dist(q, r[i]) > 0) {
        changed++;
        touched.add(owner);
      }
      if (!out.length || out[out.length - 1] !== q) out.push(q);
    }
    while (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
    return out.length >= 3 ? [...out, out[0]] : [];
  };
  let snapped = geoms.map((m, owner) => m.map((p) => p.map((r) => snapRing(r, owner)).filter((r) => r.length)).filter((p) => p.length && p[0].length));
  // 2. vertices lying on another ring's edge put into it
  const rings = snapped.flatMap((m, owner) => m.flatMap((p, part) => p.map((r, ri) => ({ r, owner, id: `${owner}:${part}:${ri}` }))));
  const all = rings.map((x) => x.r);
  if (all.length) {
    // Cells of about three edges: with 10 m ones every vertex of a surveyed tree (0,2 m edges) meets a whole grove.
    const n = all.reduce((t, l) => t + l.length - 1, 0);
    const edge = all.reduce((t, l) => t + ringLength(l), 0) / Math.max(1, n);
    const coarse = cellFor(linesBox(all), n / 4);
    let size = Math.min(coarse, Math.max(1, 3 * edge));
    // Larger again while the long edges of the class would fill too many cells.
    const span = (p: Pt, q: Pt, c: number) => (Math.abs(q[0] - p[0]) / c + 1) * (Math.abs(q[1] - p[1]) / c + 1);
    const filled = (c: number) => all.reduce((t, l) => t + l.reduce((u, p, k) => u + (k ? span(l[k - 1], p, c) : 0), 0), 0);
    while (size < coarse && filled(size) > 6 * n) size = Math.min(coarse, size * 2);
    const index = new SegIndex(size);
    rings.forEach((x, ri) => x.r.forEach((p, k) => k && index.add({ a: x.r[k - 1], b: p, owner: ri, part: 0, k })));
    const insert = new Map<number, Map<number, { t: number; v: Pt }[]>>();
    const seen = new Set<Pt>();
    rings.forEach((x, ri) =>
      x.r.forEach((v) => {
        if (seen.has(v)) return;
        seen.add(v);
        for (const s of index.near([v[0], v[1], v[0], v[1]], tol)) {
          if (s.owner === ri || s.a === v || s.b === v) continue;
          const t = toSegment(v, s.a, s.b);
          if (t.d > tol || t.t <= 0 || t.t >= 1) continue;
          const byRing = insert.get(s.owner) ?? insert.set(s.owner, new Map()).get(s.owner)!;
          const list = byRing.get(s.k) ?? byRing.set(s.k, []).get(s.k)!;
          if (!list.some((y) => y.v === v)) list.push({ t: t.t, v });
        }
      }),
    );
    if (insert.size) {
      const fixed = new Map<string, Ring>();
      insert.forEach((byEdge, ri) => {
        const r = rings[ri].r;
        const out: Ring = [r[0]];
        for (let k = 1; k < r.length; k++) {
          for (const y of (byEdge.get(k) ?? []).sort((a, b) => a.t - b.t)) {
            if (out[out.length - 1] !== y.v) out.push(y.v);
            changed++;
          }
          out.push(r[k]);
        }
        fixed.set(rings[ri].id, out);
        touched.add(rings[ri].owner);
      });
      snapped = snapped.map((m, owner) => m.map((p, part) => p.map((r, ri) => fixed.get(`${owner}:${part}:${ri}`) ?? r)));
    }
  }
  if (!changed) return { features, changed: 0 };
  return {
    changed,
    features: features.map((f, i) => {
      if (!touched.has(i)) return f;
      const m = snapped[i];
      // Copies of the shared points: later steps change coordinates of their own.
      const copy = m.map((p) => p.map((r) => r.map((q) => q.slice())));
      const v = valid(copy);
      return { ...f, geometry: { type: 'MultiPolygon' as const, coordinates: v ?? copy } };
    }),
  };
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
function uncovered(lines: Line[], others: (box: Box) => Seg[], minPiece = MIN_PIECE_M): Line[] {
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
  return out.map(cleanLine).filter((l): l is Line => !!l && lineLength(l) >= minPiece);
}

/** Lines of the same phanLoai lying on each other: the longest keeps the shared stretch, the others lose it. */
/** `from`: the position in `features` of each line kept; `onCut`: called with those cut or dropped. */
function dedupeLines(features: GisFeature[], onCut: (i: number) => void = () => {}): { features: GisFeature[]; from: number[]; trimmed: number; dropped: number } {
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
    const near = (b: Box) => idx!.near(b, LINE_TOL);
    const before = len[i];
    // What is really covered, measured on every free stretch however short: a piece under 1 m (a road split at its
    // crossings) lying on nothing is not a duplicate.
    const after = uncovered(lines, near, 0).reduce((t, l) => t + lineLength(l), 0);
    const rest = before - after > LINE_TOL ? uncovered(lines, near) : lines;
    if (rest !== lines) onCut(i);
    if (!rest.length) {
      dropped++;
      continue;
    }
    // Less than LINE_TOL in common is a line meeting another at a shallow angle, not a duplicate (snapEnds lets ends
    // run along the line met by up to 1 cm: the two steps must not undo each other).
    const kept = rest;
    if (kept !== lines) trimmed++;
    result.set(i, kept);
    kept.forEach((l, part) => l.forEach((p, k) => k && idx!.add({ a: l[k - 1], b: p, owner: i, part, k })));
  }
  const out: GisFeature[] = [];
  const from: number[] = [];
  features.forEach((f, i) => {
    const ls = result.get(i);
    if (!ls) return;
    from.push(i);
    out.push(ls === linesOf(f) ? f : { ...f, geometry: { type: 'MultiLineString', coordinates: ls } });
  });
  return { features: out, from, trimmed, dropped };
}

/** Line ends stopping short of (≤ `tol`: 1 m, 2 m for the networks) or running just past a line of the class are put on it. */
function snapEnds(features: GisFeature[], area: Area | null = null, tol = SNAP_M): { features: GisFeature[]; snapped: number; cutBack: number } {
  // Ends are not moved out of the planning area (the next clip would take them back: the steps would undo each other).
  const keeps = (p: Pt) => !area || area.keeps(p);
  // A network (roads, pipes, cables) must be connected: where moving an end is refused (it would swing or fold a line) the
  // end is extended to the line met instead (hosoquyhoach.gis.vn "Hở mạng hạ tầng").
  const network = tol > SNAP_M;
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
      const long = lineLength(l) >= LONG_LINE_M;
      for (const atStart of [true, false]) {
        const end = () => (atStart ? l[0] : l[l.length - 1]);
        let e = end();
        const box: Box = [e[0], e[1], e[0], e[1]];
        const segs = index.near(box, tol);
        // Already on another line?
        const others = segs.filter((s) => !(s.owner === owner && s.part === part));
        // (within 1 cm, as gdb-topology.py / QGIS count a dangle: two lines ending side by side a few mm apart would
        // otherwise pull each other sideways on every run)
        if (others.some((s) => toSegment(e, s.a, s.b).d <= ON_LINE_M)) continue;
        // Overshoot: the last metre of the line crosses another line → cut back to the crossing.
        let walked = 0;
        let cutAt: { k: number; p: Pt } | null = null;
        for (let j = 0; j < l.length - 1 && walked < tol && !cutAt; j++) {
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
              // (a short line only by a small part of it: the 2 m bars of a "+" cross at their middle)
              if (t != null && at > ON_LINE_M && at <= tol && (long || (network && at <= SHORT_CUT * lineLength(l))) && (best == null || t < best)) best = t;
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
          if (r.d <= tol && (!near || r.d < near.d)) near = { d: r.d, at: r.at, s };
        }
        if (!near) continue;
        // A short line is not moved onto another short line by a large part of its length: the 2 m strokes of a symbol
        // (the chevrons along a power line, 0,8 m apart) would be bent onto the next stroke, not an end stopping short.
        if (!long && near.d > 0.2 * lineLength(l) && lineLength(lines[near.s.owner][near.s.part]) < LONG_LINE_M) continue;
        // Nor by more than half its length: a short line lying all of it within reach of another (a 1 m tick 1,5 m off a
        // road) would be folded onto it from both ends.
        let stubOnly = false;
        if (near.d > 0.5 * lineLength(l)) {
          if (!network) continue;
          stubOnly = true;
        }
        // The last metre already crossing another line is an overshoot (left as it is when the line is too short to
        // cut), not an end stopping short: a line ending at the centre of a small circle is a symbol, not a dangle.
        {
          let w = 0;
          let past = false;
          for (let j = 0; j < l.length - 1 && w < tol && !past; j++) {
            const a = atStart ? l[j] : l[l.length - 1 - j];
            const b = atStart ? l[j + 1] : l[l.length - 2 - j];
            // (or touched at a vertex of the other line: rounded on writing, a crossing can become a touch and back)
            past = others.some((s) => {
              const ts = [crossing(a, b, s.a, s.b), ...[s.a, s.b].map((v) => toSegment(v, a, b)).filter((r) => r.d <= ON_LINE_M).map((r) => r.t)];
              return ts.some((t) => t != null && w + t * dist(a, b) <= tol);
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
            if (d <= tol && d <= near.d + 0.1 && d < vd) {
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
          if ((near.s.k === 1 || near.s.k === o.length - 1) && oEnds.some((v) => dist(v, e) <= tol)) continue;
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
          if (sin < 0.17) {
            // (a network end running alongside a pipe/cable it should join, 0,5–1 m off: extended to it by a stub)
            if (!network) continue;
            stubOnly = true;
          }
        }
        if (dist(prev, target) < XY_TOLERANCE) continue;
        // The free end of a line running alongside (two parallel roads 0,6 m apart, ending level): not an end stopping
        // short of it — joined end to end by joinSideBySide when they meet head on, otherwise two lines.
        {
          const o = lines[near.s.owner][near.s.part];
          const k = dist(o[0], target) <= ON_LINE_M ? 1 : dist(o[o.length - 1], target) <= ON_LINE_M ? o.length - 2 : -1;
          if (k >= 0) {
            const q = k === 1 ? o[0] : o[o.length - 1];
            const ux = e[0] - prev[0], uy = e[1] - prev[1];
            const vx = q[0] - o[k][0], vy = q[1] - o[k][1];
            // (same way: side by side; head on — collinear ends facing each other — they meet)
            if (ux * vx + uy * vy > 0 && Math.abs(ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1) < 0.17) continue;
          }
        }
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
        // Moved in place: the index sees the new position, so the end of the line met, looked at later, finds itself on
        // this one instead of jumping back to where this end was (two ends 0,5 m apart would trade places).
        // When another line ends on the last segment (a T, this line running on past it), moving the end would swing that
        // segment off the other line's end — pulled back on the next run, and so on: the line is extended instead (a
        // short stub from its end to the line met, the "Extend" of ArcGIS/QGIS).
        // (A stub under 5 cm is dropped as a jag, the end with it, and put back: the line would creep on every round. The
        // end itself is moved then; one that another line hangs on is left where it is.)
        const tiny = dist(e, target) < SHORT_EDGE_M + JAG_MARGIN_M;
        if (carries && tiny) continue;
        if (carries || (stubOnly && !tiny)) {
          if (atStart) l.unshift(target.slice());
          else l.push(target.slice());
          snapped++;
          continue;
        }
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

/** The nearest point of a line to p: distance, segment (1-based end vertex) and the point. */
function nearestOn(l: Line, p: Pt): { d: number; k: number; at: Pt } {
  let best = { d: Infinity, k: 1, at: l[0] };
  for (let k = 1; k < l.length; k++) {
    const r = toSegment(p, l[k - 1], l[k]);
    if (r.d < best.d) best = { d: r.d, k, at: r.at };
  }
  return best;
}

/**
 * Two lines whose ends run side by side (each end within `tol` of the other line, the two running the same way): the
 * same pipe drawn in two pieces that overlap a few metres a few cm apart (Bình Phú cấp nước 126/127: 7,5 m side by
 * side 8–13 cm apart). Joined end to end: the first is cut where the end of the second lies beside it, and that end is
 * put there. snapEnds leaves such ends alone (pulled sideways onto each other they would creep on every run).
 */
const MAX_SIDE_OVERLAP_M = 15;
/** Pipes and cables of two kinds never become one line; a "Tim đường" does run on into a "Đường tỉnh". */
const KIND_NETWORK = /^MangLuoi(?!GiaoThong)/i;
function joinSideBySide(features: GisFeature[], tol: number, sameKind = false): { features: GisFeature[]; joined: number } {
  const lines = features.map((f) => linesOf(f).map((l) => l.map((p) => p.slice())));
  const all = lines.flat();
  if (all.length < 2) return { features, joined: 0 };
  const index = new SegIndex(cellFor(linesBox(all), all.reduce((t, l) => t + l.length, 0) / 4));
  lines.forEach((ls, owner) => ls.forEach((l, part) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part, k }))));
  const done = new Set<string>();
  let joined = 0;
  const sinOf = (a: Pt, b: Pt, c: Pt, d: Pt) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - c[0], vy = d[1] - c[1];
    return Math.abs(ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
  };
  lines.forEach((ls, owner) =>
    ls.forEach((l, part) => {
      for (const atStart of [true, false]) {
        // A closed line (ends within 1 cm) has no ends.
        if (l.length < 2 || done.has(`${owner}:${part}:${atStart}`) || dist(l[0], l[l.length - 1]) <= ON_LINE_M) continue;
        const e = atStart ? l[0] : l[l.length - 1];
        const prev = atStart ? l[1] : l[l.length - 2];
        const near = index.near([e[0], e[1], e[0], e[1]], tol).filter((s) => !(s.owner === owner && s.part === part));
        // Already joined to something.
        if (near.some((s) => toSegment(e, s.a, s.b).d <= ON_LINE_M)) continue;
        let best: { o: number; q: number; fStart: boolean; P: Pt; k: number; d: number } | null = null;
        for (const s of near) {
          if (toSegment(e, s.a, s.b).d > tol || sinOf(prev, e, s.a, s.b) >= 0.17) continue;
          const m = lines[s.owner][s.part];
          if (m.length < 2 || dist(m[0], m[m.length - 1]) <= ON_LINE_M) continue;
          if (sameKind && features[owner].phanLoai !== features[s.owner].phanLoai) continue;
          for (const fStart of [true, false]) {
            if (done.has(`${s.owner}:${s.part}:${fStart}`)) continue;
            const f = fStart ? m[0] : m[m.length - 1];
            // The other end beside this line, behind this end, not already on a line.
            const r = nearestOn(l, f);
            if (r.d > tol || r.d <= ON_LINE_M) continue;
            if (index.near([f[0], f[1], f[0], f[1]], ON_LINE_M).some((x) => !(x.owner === s.owner && x.part === s.part) && toSegment(f, x.a, x.b).d <= ON_LINE_M)) continue;
            // Running the same way there (not a crossing near the end).
            const fn = fStart ? m[1] : m[m.length - 2];
            if (sinOf(l[r.k - 1], l[r.k], f, fn) >= 0.17) continue;
            // End to end: the two ends point opposite ways (this one on, the other back) and the other end lies behind
            // this one, along this line. Two lines side by side the whole way (both ends level) are two lines.
            if ((e[0] - prev[0]) * (f[0] - fn[0]) + (e[1] - prev[1]) * (f[1] - fn[1]) >= 0) continue;
            if (dist(r.at, e) <= ON_LINE_M) continue;
            // An overlap is a slip of a few metres (at most 7 m on the real dossiers); two pipes beside each other for
            // hundreds of metres are two pipes, and joining them would cut that length off one.
            const over = atStart ? lineLength([...l.slice(0, r.k), r.at]) : lineLength([r.at, ...l.slice(r.k)]);
            if (over > MAX_SIDE_OVERLAP_M || over > 0.5 * Math.min(lineLength(l), lineLength(m))) continue;
            if (!best || r.d < best.d) best = { o: s.owner, q: s.part, fStart, P: r.at, k: r.k, d: r.d };
          }
        }
        if (!best) continue;
        // Cut this line at P (the part beyond P lies beside the other line), put the other end on P.
        const P = best.P;
        let rest: Line;
        if (atStart) rest = [P, ...l.slice(best.k)];
        else rest = [...l.slice(0, best.k), P];
        const cleaned = cleanLine(rest);
        if (!cleaned || lineLength(cleaned) < MIN_PIECE_M) continue;
        l.splice(0, l.length, ...cleaned);
        const m = lines[best.o][best.q];
        const f = best.fStart ? m[0] : m[m.length - 1];
        f[0] = P[0];
        f[1] = P[1];
        done.add(`${owner}:${part}:${atStart}`);
        done.add(`${best.o}:${best.q}:${best.fStart}`);
        joined++;
      }
    }),
  );
  if (!joined) return { features, joined };
  return {
    features: features.map((f, i) => {
      const ls = lines[i].map(cleanLine).filter((x): x is Line => !!x);
      return ls.length ? { ...f, geometry: { type: 'MultiLineString', coordinates: ls } } : f;
    }),
    joined,
  };
}

/** Road centre lines are split where they cross (Planarize): a junction is a node of both. */
const PLANAR_CLASSES = /^MangLuoiGiaoThong/i;

/** The crossings of the lines of a class away from their vertices (> 1 cm): where `planarize` would split them. */
function lineCrossings(features: GisFeature[]): Map<number, { part: number; k: number; t: number; p: Pt }[]> {
  const lines = features.map(linesOf);
  const all = lines.flat();
  const out = new Map<number, { part: number; k: number; t: number; p: Pt }[]>();
  if (all.length < 2) return out;
  const index = new SegIndex(cellFor(linesBox(all), all.reduce((t, l) => t + l.length, 0) / 4));
  lines.forEach((ls, owner) => ls.forEach((l, part) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part, k }))));
  lines.forEach((ls, owner) =>
    ls.forEach((l, part) => {
      for (let k = 1; k < l.length; k++) {
        const a = l[k - 1];
        const b = l[k];
        for (const s of index.near(boxOf([a, b]), 0)) {
          if (s.owner === owner && s.part === part) continue;
          const t = crossing(a, b, s.a, s.b);
          if (t == null) continue;
          const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          // At a vertex of this line (within 1 cm) it is a node of it already; at an end of the other a T (the other
          // line stops there). Through an inner vertex of the other line it is a crossing still to split on this one
          // (hosoquyhoach.gis.vn "Tim đường chưa cắt nút": Bình Phú 13 × 54).
          const o = lines[s.owner][s.part];
          if ([a, b, o[0], o[o.length - 1]].some((v) => dist(v, p) <= ON_LINE_M)) continue;
          (out.get(owner) ?? out.set(owner, []).get(owner)!).push({ part, k, t, p });
        }
      }
    }),
  );
  return out;
}

/** Lines split at their crossings with other lines of the class; each piece a feature of its own. */
function planarize(features: GisFeature[]): { features: GisFeature[]; split: number } {
  const cuts = lineCrossings(features);
  if (!cuts.size) return { features, split: 0 };
  let split = 0;
  const out: GisFeature[] = [];
  features.forEach((f, i) => {
    const cs = cuts.get(i);
    if (!cs) return void out.push(f);
    const pieces: Line[] = [];
    linesOf(f).forEach((l, part) => {
      const here = cs.filter((c) => c.part === part).sort((a, b) => a.k - b.k || a.t - b.t);
      let cur: Line = [l[0]];
      let ci = 0;
      for (let k = 1; k < l.length; k++) {
        while (ci < here.length && here[ci].k === k) {
          cur.push(here[ci].p);
          pieces.push(cur);
          cur = [here[ci].p];
          ci++;
        }
        cur.push(l[k]);
      }
      pieces.push(cur);
    });
    const kept = pieces.map((x) => cleanLine(x)).filter((x): x is Line => !!x && lineLength(x) > ON_LINE_M);
    split += kept.length - linesOf(f).length;
    for (const x of kept) out.push({ ...f, geometry: { type: 'MultiLineString', coordinates: [x] } });
  });
  return { features: out, split };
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
  /** Classes too big for the slow steps: left as they were. */
  tooBig: { cls: string; count: number }[];
  /** Classes whose gaps could not be looked for. */
  gapsSkipped: string[];
  /** Line ends running side by side joined end to end. */
  joined: number;
  /** Road pieces made by splitting the centre lines where they cross. */
  crossingsSplit: number;
  /** Slivers / pieces under 0,5 m² merged into a neighbour (or dropped). */
  slivers: number;
  /** Features of separate polygons split into one feature per polygon (new features). */
  partsSplit: number;
  /** Vertices < 1 cm apart / jags of 1–5 cm removed. */
  jags: number;
  /** Land-use parcels cut where they lay on a road surface (and those wholly under one, dropped). */
  landRoadCut: number;
  landRoadDropped: number;
  /** Road surfaces removed: the same polygon as a parcel that is no road land (roadCopies). */
  roadCopies: number;
  /** Road land the drawing leaves unhatched, added to the land use: polygons, m², geodatabases it could not be computed for. */
  roadLand: number;
  roadLandM2: number;
  /** Geodatabases whose road land could not (all) be computed; m2 = the gaps left open for it, null = all of it. */
  roadLandFailed: { db?: string; m2: number | null }[];
  /** Regions drawn twice with two different phanLoai: which stayed (coincidentAreas). */
  twins: (TwinPair & { cls: string })[];
  /** Rows of RanhGioiQuyHoach_* dropped: the same region as another row. */
  boundaryTwice: number;
  /** Land-use classes that had features and have none left. */
  emptied: { cls: string; count: number }[];
}

const BOUNDARY_CLASSES = /^RanhGioiQuyHoach_/;
/** A detailed plan drawn as one parcel is no bigger than this (a commune's boundary drawn on a land layer is thousands of ha). */
const ONE_LOT_MAX_M2 = 1_000_000;
const LAND_USE_CLASS = /^ChucNangSuDungDat_A$/i;
/** The road surfaces: land use is cut where it lies on them. */
const ROAD_AREA_CLASS = /^MangLuoiGiaoThong\w*_A$/i;
/** Land over a road surface by more than this is a "Lô đất đè giao thông". */
const ROAD_OVERLAP_M2 = 1;
/** Classes whose features are administrative regions or their limits: the boundary may well be one of them. */
const TERRITORY_CLASSES = /diaphan|hanhchinh|diagioi|ranhgioi/i;
const TEMPLATE_CLASSES = new Set(Object.values(TT16_SCHEMA.databases).flatMap((ds) => ds.flatMap((d) => d.classes.map((c) => c.name.toLowerCase()))));
/** One feature per polygon, for the classes of the template (what the checker looks at). A class of the office's own
 *  keeps its features whole: a surveyed tree drawn as four circles (Hàm Giang PhuBeMat_A, 32 670 features) is one. */
const splitsParts = (cls: string) => !TERRITORY_CLASSES.test(cls) && TEMPLATE_CLASSES.has(cls.toLowerCase());

/** The same region to 0,1 % (area and every side of the box): a boundary written twice. */
function sameRegion(a: Multi, b: Multi): boolean {
  const [x, y] = [multiArea(a), multiArea(b)];
  if (!x || Math.abs(x - y) > 0.001 * x) return false;
  const [p, q] = [multiBox(a), multiBox(b)];
  const size = Math.max(p[2] - p[0], p[3] - p[1]);
  return p.every((v, k) => Math.abs(v - q[k]) <= 0.001 * size);
}

/** The planning area: every region written as RanhGioiQuyHoach_A (a plan of two separate zones has two), else the detected boundary. */
export function planningArea(classes: readonly TopologyClass[], boundary: Vec2[] | null): Multi | null {
  const all = classes
    .filter((c) => c.cls === 'RanhGioiQuyHoach_A')
    .flatMap((c) => c.features.map(geomOf))
    .filter((m) => multiArea(m) > 0)
    .sort((a, b) => multiArea(b) - multiArea(a));
  const parts: Multi[] = [];
  for (const m of all) if (!parts.some((p) => sameRegion(p, m))) parts.push(m);
  if (parts.length) return parts.length === 1 ? parts[0] : (union(parts) ?? parts[0]);
  if (!boundary || boundary.length < 3) return null;
  const r = cleanRing(boundary.map(([x, y]) => [x, y]));
  return r ? [[r]] : null;
}

/** Makes the classes right as written above (in place); returns what was done. `area0` (if given) is the planning area. */
export function fixTopology(classes: TopologyClass[], boundary: Vec2[] | null, area0?: Multi | null, choose?: TwinChoice, onClass?: (cls: string, done: number, total: number) => void): TopologyStats {
  const st: TopologyStats = { invalid: 0, clipped: 0, outside: 0, overlapsCut: 0, overlapsDropped: 0, gaps: 0, linesTrimmed: 0, linesDropped: 0, snapped: 0, cutBack: 0, boundaryCopies: 0, failed: 0, tooBig: [], gapsSkipped: [], joined: 0, crossingsSplit: 0, slivers: 0, partsSplit: 0, jags: 0, landRoadCut: 0, landRoadDropped: 0, roadCopies: 0, roadLand: 0, roadLandM2: 0, roadLandFailed: [], twins: [], boundaryTwice: 0, emptied: [] };
  // `area0`: the planning area as a whole (parts, holes) — the one the check after writing measures with.
  const ranh = area0 !== undefined ? area0 : planningArea(classes, boundary);
  const area = ranh ? new Area(ranh) : null;
  // The road surfaces first: the land use is cut by them as they are written.
  for (const c of classes) {
      if (!ROAD_AREA_CLASS.test(c.cls)) continue;
      const land = classes.filter((x) => x.db === c.db && LAND_USE_CLASS.test(x.cls)).flatMap((x) => x.features);
      const copies = roadCopies(c.features, land);
      st.roadCopies += copies.size;
      if (copies.size) c.features = c.features.filter((f) => !copies.has(f));
    }
  const order = classes.slice().sort((a, b) => Number(ROAD_AREA_CLASS.test(b.cls)) - Number(ROAD_AREA_CLASS.test(a.cls)));
  for (const [at, c] of order.entries()) {
    onClass?.(c.cls, at, order.length);
    const isRanh = BOUNDARY_CLASSES.test(c.cls);
    const had = c.features.length;
    if (c.features.length > (c.geom === 'A' ? MAX_UNION : c.geom === 'L' ? MAX_LINES : Infinity)) st.tooBig.push({ cls: c.cls, count: c.features.length });
    if (c.geom === 'A') {
      let fs: GisFeature[] = [];
      // One boundary written on several rows (Nhị Long 2, Hàm Giang 3) is one region: the first row stays.
      if (isRanh) {
        const one: GisFeature[] = [];
        for (const f of c.features) if (!one.some((x) => kindOf(x) === kindOf(f) && sameRegion(geomOf(x), geomOf(f)))) one.push(f);
        st.boundaryTwice += c.features.length - one.length;
        c.features = one;
      }
      // A detailed plan of one parcel: the parcel IS the boundary. Kept when next to nothing else is drawn in it.
      const onlyLot =
        !!area && LAND_USE_CLASS.test(c.cls) && multiArea(area.multi) <= ONE_LOT_MAX_M2 &&
        c.features.reduce((t, f) => t + (isBoundaryCopy(geomOf(f), area) ? 0 : multiArea(geomOf(f))), 0) < 0.5 * multiArea(area.multi);
      for (const f of c.features) {
        // Made valid from the drawn rings (a bow-tie's two lobes cancel out in the plain area of its ring).
        let m = cleanMulti(geomOf(f));
        const v = valid(geomOf(f));
        if (v && v.length && (v.length !== m.length || Math.abs(multiArea(v) - multiArea(m)) > 1e-6 * Math.max(1, multiArea(m)))) st.invalid++;
        if (v && v.length) m = v;
        // The planning boundary drawn on a land-use layer (Long Hiệp HienTrang: a 6 515,8 ha "Đất trồng lúa" that is the
        // boundary to 0,04 ha) is not a parcel: every other polygon would lie on it. A territory (DiaPhan_A, a commune's
        // administrative area) is that region by nature: cut to the boundary like the rest, not dropped.
        if (area && !isRanh && !onlyLot && !TERRITORY_CLASSES.test(c.cls) && isBoundaryCopy(m, area)) {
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
      // Land use off the road surfaces; the holes left there are no gaps to fill.
      const roads = LAND_USE_CLASS.test(c.cls) ? classes.filter((x) => x.db === c.db && ROAD_AREA_CLASS.test(x.cls)).flatMap((x) => x.features.filter((f) => f.geometry.type === 'MultiPolygon').map(geomOf)) : [];
      if (roads.length) {
        const r = cutByRoads(fs, roads);
        fs = r.features;
        st.landRoadCut += r.cut;
        st.landRoadDropped += r.dropped;
        st.failed += r.failed;
      }
      // The roads the drawing leaves unhatched are land too (roadLand.ts).
      if (area && fs.length && fs.length <= MAX_UNION && LAND_USE_CLASS.test(c.cls)) {
        const lines = (cls: RegExp) => classes.filter((x) => x.db === c.db && cls.test(x.cls)).flatMap((x) => x.features.filter((f) => f.geometry.type === 'MultiLineString').flatMap(linesOf));
        // Water and farm land kept in classes of their own (Hàm Giang) are no road either.
        const others = classes.filter((x) => x.db === c.db && /^(MatNuoc|PhanVungSDDkhac)_A$/i.test(x.cls)).flatMap((x) => x.features.filter((f) => f.geometry.type === 'MultiPolygon').map(geomOf));
        const r = missingRoadLand(fs.map(geomOf), area.multi, roads, lines(/^MangLuoiGiaoThongDuongBo_L$/i), lines(/^ChiGioiDuongDo_L$/i), others);
        const m = r.m;
        if (r.lostM2 > GAP_MAX_M2) st.roadLandFailed.push({ db: c.db, m2: r.lostM2 });
        if (m.length) {
          const name = fs.find((f) => isRoadLand(f.phanLoai))?.phanLoai ?? ROAD_LAND;
          for (const p of m) fs.push({ geometry: { type: 'MultiPolygon', coordinates: [p] }, tenDoiTuong: null, phanLoai: name, landUse: ROAD_LAND, ghiChu: ROAD_LAND_NOTE });
          st.roadLand += m.length;
          st.roadLandM2 += multiArea(m);
        }
      }
      // Until nothing changes (a filled gap can overlap a neighbour a little): the check after writing measures with the
      // same rules and must find nothing left.
      for (let round = 0; round < 3 && !isRanh; round++) {
        let changed = 0;
        if (fs.length > 1 && fs.length <= MAX_CUT) {
          // (In the first round only: what is kept has cut the other away.)
          const twins = round ? [] : coincidentAreas(fs, choose && ((a, b) => choose(c.cls, a, b)));
          for (const t of twins) st.twins.push({ ...t, cls: c.cls });
          const r = cutOverlaps(fs, undefined, twins, c.cls);
          fs = r.features;
          // A twin gone altogether is one more source of the one kept: removed on the map, it does not come up in its place.
          if (twins.length) {
            const left = new Set(fs.map((f) => f.refs));
            for (const t of twins) if (t.drop.refs && t.keep.refs && t.drop.refs !== t.keep.refs && !left.has(t.drop.refs)) t.keep.refs.push(...t.drop.refs);
          }
          st.overlapsCut += r.cut;
          st.overlapsDropped += r.dropped;
          st.failed += r.failed;
          changed += r.cut + r.dropped;
        }
        if (fs.length && fs.length <= MAX_UNION) {
          const r = fillGaps(fs, roads, c.cls);
          fs = r.features;
          st.gaps += r.filled;
          changed += r.filled;
          if (r.failed && !st.gapsSkipped.includes(c.cls)) st.gapsSkipped.push(c.cls);
        }
        if (!changed) break;
      }
      // The vertices shared by two features (after integrateAreas: their boundaries' nodes) are kept by both.
      let nodes = new Set<string>();
      const onGridAll = (list: GisFeature[]) => list.map((f) => ({ ...f, geometry: { type: 'MultiPolygon' as const, coordinates: validOnGrid(geomOf(f), nodes) } }));
      // Slivers, parts, jags, the grid, gaps: each can leave work for another (a merged sliver joins two parts, the grid
      // closes a crack into a gap, a filled gap is a sliver) — until nothing changes, ≤ 4 rounds.
      for (let round = 0; round < 4; round++) {
        let changed = 0;
        if (!isRanh) {
          const sv = absorbSlivers(fs);
          fs = sv.features;
          st.slivers += sv.merged + sv.dropped;
          changed += sv.merged + sv.dropped;
          if (splitsParts(c.cls)) {
            const ex = explodeParts(fs);
            fs = ex.features;
            st.partsSplit += ex.split;
            changed += ex.split;
          }
        }
        const ig = integrateAreas(fs, SHORT_EDGE_M + JAG_MARGIN_M);
        st.jags += ig.changed;
        changed += ig.changed;
        const moved = new Set<number>();
        ig.features.forEach((f, k) => f !== fs[k] && moved.add(k));
        // A vertex moved up to 5 cm can step over the planning boundary (Long Hiệp: 1 parcel by > 1 m²): clipped again.
        if (area && !isRanh)
          for (const k of moved) {
            const m = geomOf(ig.features[k]);
            if (polygonInside(m, area)) continue;
            const r = attempt('intersection', m, [area.multi]);
            if (r) ig.features[k] = { ...ig.features[k], geometry: { type: 'MultiPolygon', coordinates: withoutSlivers(cleanMulti(r)) } };
          }
        if (ig.changed && !isRanh && ig.features.length > 1 && ig.features.length <= MAX_CUT) {
          // Vertices moved up to 5 cm can make two parcels overlap a little: cut again, the moved ones only.
          const r = cutOverlaps(ig.features, moved, [], c.cls);
          fs = r.features;
          st.overlapsCut += r.cut;
          st.failed += r.failed;
          changed += r.cut + r.dropped;
        } else fs = ig.features;
        fs = fs.filter((f) => geomOf(f).length);
        const j = dropJags(fs, 'A');
        fs = j.features;
        st.jags += j.removed;
        changed += j.removed;
        nodes = sharedVertices(fs);
        if (round === 0 || changed) {
          fs = onGridAll(fs).filter((f) => geomOf(f).length);
          // The grid can split a ring touching itself into parts: another round explodes them.
          if (!isRanh && splitsParts(c.cls)) changed += fs.filter((f) => geomOf(f).length > 1).length;
        }
        // On the grid a hairline crack can close and leave a gap that was open to the outside before.
        if (!isRanh && fs.length && fs.length <= MAX_UNION) {
          const r = fillGaps(fs, roads, c.cls);
          if (r.filled) {
            st.gaps += r.filled;
            changed += r.filled;
            fs = r.features.map((f, k) => (f === fs[k] ? f : onGridAll([f])[0])).filter((f) => geomOf(f).length);
          }
        }
        if (!changed) break;
      }
      // The last round's integrate/clip can leave a sliver piece or a second part (Long Hiệp HienTrang: a 0,5 m² sliver
      // off a canal): taken by the neighbour / split off once more, without moving any vertex again.
      if (!isRanh) {
        let tail = fs;
        const split = () => {
          if (!splitsParts(c.cls)) return;
          const ex = explodeParts(tail);
          st.partsSplit += ex.split;
          tail = ex.features;
        };
        tail = separateIslands(tail).features;
        split();
        // Strips merged one after the other can still be a strip (Hàm Giang: a net of ditches, 700 → 4 978 m² in five
        // rounds): until nothing merges any more.
        for (let round = 0; round < 12; round++) {
          const sv = absorbSlivers(tail);
          if (!sv.merged && !sv.dropped) break;
          st.slivers += sv.merged + sv.dropped;
          tail = sv.features;
          split();
        }
        if (tail !== fs) {
          const kept = new Set(fs);
          fs = tail.map((f) => (kept.has(f) ? f : onGridAll([f])[0])).filter((f) => geomOf(f).length);
        }
      }
      c.features = fs;
    } else if (c.geom === 'L') {
      const tol = snapTolerance(c.cls);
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
      for (let round = 0; round < 8 && fs.length > 1 && fs.length <= MAX_LINES; round++) {
        // Jags first: dropping a vertex moves the line by up to 5 mm, which can make a crossing away from the vertices
        // left (split below) — after the split there must be nothing for either step to do.
        const j = dropJags(fs, 'L');
        fs = j.features;
        st.jags += j.removed;
        const d = dedupeLines(fs);
        fs = d.features;
        st.linesTrimmed += d.trimmed;
        st.linesDropped += d.dropped;
        const jn = joinSideBySide(fs, tol, KIND_NETWORK.test(c.cls));
        fs = jn.features;
        st.joined += jn.joined;
        const s = snapEnds(fs, isRanh ? null : area, tol);
        fs = s.features;
        st.snapped += s.snapped;
        st.cutBack += s.cutBack;
        // Road centre lines split at their crossings (a node of the network), inside the loop: a snapped end can make
        // a new crossing, a split can leave a piece lying on another.
        let split = 0;
        if (PLANAR_CLASSES.test(c.cls)) {
          const pl = planarize(fs);
          fs = pl.features;
          split = pl.split;
          st.crossingsSplit += split;
        }
        if (!j.removed && !d.trimmed && !d.dropped && !jn.joined && !s.snapped && !s.cutBack && !split) break;
      }
      if (fs.length <= 1 || fs.length > MAX_LINES) {
        const j = dropJags(fs, 'L');
        fs = j.features;
        st.jags += j.removed;
      }
      c.features = fs;
    } else if (c.geom === 'P' && area && !isRanh) {
      const before = c.features.length;
      c.features = c.features.filter((f) => f.geometry.type !== 'Point' || area.keeps(f.geometry.coordinates));
      st.outside += before - c.features.length;
    }
    if (had && !c.features.length && LAND_USE_CLASS.test(c.cls)) st.emptied.push({ cls: c.cls, count: had });
  }
  return st;
}

/** Twins by class and pair of kinds, the biggest areas first. `regions` / `m2`: places, counted once where one of the two is
 *  in the table twice (Nhị Long: every parcel of a kind written two times). */
export function twinGroups<T extends TwinPair & { cls: string }>(twins: readonly T[]): { cls: string; keep: string; drop: string; regions: number; m2: number; pairs: T[] }[] {
  const by = new Map<string, { cls: string; keep: string; drop: string; regions: number; m2: number; pairs: T[] }>();
  for (const t of twins) {
    const [keep, drop] = [kindOf(t.keep), kindOf(t.drop)];
    const k = JSON.stringify([t.cls, keep, drop]);
    const g = by.get(k) ?? { cls: t.cls, keep, drop, regions: 0, m2: 0, pairs: [] };
    g.pairs.push(t);
    by.set(k, g);
  }
  for (const g of by.values()) {
    const once = (side: 'keep' | 'drop') => {
      const m = new Map<GisFeature, number>();
      for (const p of g.pairs) m.set(p[side], Math.max(m.get(p[side]) ?? 0, p.m2));
      return { n: m.size, m2: [...m.values()].reduce((t, v) => t + v, 0) };
    };
    const [k, d] = [once('keep'), once('drop')];
    g.regions = Math.min(k.n, d.n);
    g.m2 = Math.min(k.m2, d.m2);
  }
  return [...by.values()].sort((a, b) => b.m2 - a.m2);
}

const kindName = (k: string) => (k ? `"${k}"` : 'vùng chưa ghi phanLoai');
/** `idOf`: the OBJECTID of a feature, when it has one. */
export function twinNotes(twins: readonly (TwinPair & { cls: string })[], idOf?: (f: GisFeature) => unknown): string[] {
  // Every pair worth a look has its line; the small ones (a big survey has dozens) share one.
  const groups = twinGroups(twins);
  const own = groups.filter((g, i) => i < 8 && (g.m2 >= 1e4 || i < 3));
  const rest = groups.slice(own.length);
  const lines = own.map((g) => {
    const ids = idOf ? g.pairs.map((p) => [idOf(p.keep), idOf(p.drop)]).filter(([a, b]) => a != null && b != null) : [];
    const ha = (g.m2 / 1e4).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
    return `${g.cls}: ${g.regions} chỗ có hai vùng trùng khít khác loại (${ha} ha) — giữ ${kindName(g.keep)}, bỏ ${kindName(g.drop)}${ids.length ? ` (OBJECTID giữ/bỏ: ${ids.slice(0, 5).map(([a, b]) => `${a}/${b}`).join(', ')}${ids.length > 5 ? '…' : ''})` : ''}`;
  });
  if (rest.length)
    lines.push(
      `… và ${rest.reduce((t, g) => t + g.regions, 0)} chỗ trùng khít khác loại nhỏ hơn (${(rest.reduce((t, g) => t + g.m2, 0) / 1e4).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha, ${rest.length} cặp loại)`,
    );
  return lines;
}

/** One line per kind of change, for the export notes. */
export function topologyNotes(s: TopologyStats, idOf?: (f: GisFeature) => unknown): string[] {
  const n: string[] = [];
  if (s.boundaryCopies) n.push(`Bỏ ${s.boundaryCopies} vùng trùng ranh quy hoạch (đường ranh vẽ trên layer đất / lớp khác, không phải một thửa)`);
  if (s.boundaryTwice) n.push(`Bỏ ${s.boundaryTwice} dòng ranh quy hoạch ghi trùng (cùng một ranh)`);
  for (const e of s.emptied) n.push(`${e.cls}: không còn đối tượng nào sau khi sửa (trước có ${e.count.toLocaleString('vi-VN')}) — xem lại ranh quy hoạch của hồ sơ`);
  if (s.failed) n.push(`${s.failed} phép cắt/khoét không tính được (đường biên quá sát nhau) — các vùng đó giữ nguyên, kiểm tra bằng scripts/gdb-topology.py`);
  for (const b of s.tooBig) n.push(`${b.cls}: ${b.count.toLocaleString('vi-VN')} đối tượng, quá lớn nên CHƯA sửa chồng nhau / khe hở / đường trùng — kiểm tra lớp này bằng ArcGIS hoặc QGIS`);
  if (s.gapsSkipped.length) n.push(`Không tìm được khe hở của ${s.gapsSkipped.join(', ')} (phép hợp vùng không tính được)`);
  if (s.invalid) n.push(`Sửa ${s.invalid} vùng tự cắt / vòng tự chạm thành vùng hợp lệ`);
  if (s.clipped || s.outside) n.push(`Cắt theo ranh quy hoạch: ${s.clipped} đối tượng vắt qua ranh bị cắt, ${s.outside} đối tượng nằm ngoài ranh bị bỏ`);
  if (s.overlapsCut || s.overlapsDropped)
    n.push(`Khoét ${s.overlapsCut} vùng bị vùng nhỏ hơn chồng lên (vùng nhỏ giữ nguyên)${s.overlapsDropped ? `, bỏ ${s.overlapsDropped} vùng bị che hoàn toàn` : ''}`);
  n.push(...twinNotes(s.twins, idOf));
  if (s.gaps) n.push(`Lấp ${s.gaps} khe hở nhỏ giữa các vùng (gộp vào vùng chung cạnh dài nhất)`);
  if (s.linesTrimmed || s.linesDropped) n.push(`Bỏ đoạn trùng giữa các đường cùng loại: ${s.linesTrimmed} đường cắt bớt, ${s.linesDropped} đường trùng hoàn toàn bị bỏ`);
  if (s.snapped || s.cutBack) n.push(`Nối đầu đường: ${s.snapped} đầu hụt (≤ ${SNAP_M} m, lưới hạ tầng ≤ ${NETWORK_SNAP_M} m) kéo tới đường gặp, ${s.cutBack} đầu thừa cắt về điểm giao`);
  if (s.joined) n.push(`Nối ${s.joined} cặp đầu đường vẽ chồng song song (cùng một tuyến vẽ hai đoạn gối nhau)`);
  if (s.crossingsSplit) n.push(`Tách nút giao: tim đường cắt nhau được chia tại điểm giao (+${s.crossingsSplit} đoạn)`);
  if (s.slivers) n.push(`Gộp ${s.slivers} vùng mảnh / mảnh vụn < 0,5 m² vào lô liền kề`);
  if (s.partsSplit) n.push(`Tách đa giác nhiều mảnh: +${s.partsSplit} đối tượng (mỗi mảnh rời một đối tượng)`);
  if (s.jags) n.push(`Gộp / bỏ ${s.jags} đỉnh trùng (< 1 cm) / cạnh ngắn (1–5 cm), chèn đỉnh chung vào biên lô liền kề`);
  if (s.roadCopies) n.push(`Bỏ ${s.roadCopies} vùng mặt đường trùng khít lô đất không phải đất giao thông (layer đặt nhầm tên) — giữ lô đất`);
  if (s.roadLand) n.push(`Thêm ${(s.roadLandM2 / 1e4).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ha "${ROAD_LAND}" vào ChucNangSuDungDat_A cho phần lòng đường bản vẽ không tô (theo mặt đường, tim đường và chỉ giới đường đỏ) — nên xem lại trên bản đồ`);
  for (const f of s.roadLandFailed)
    n.push(`${f.db ? `${f.db}: ` : ''}${f.m2 === null ? 'Không tính được phần đất giao thông chưa tô' : `Còn khoảng ${(f.m2 / 1e4).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ha khe hở không tính được có phải đất giao thông không`} (hình học quá phức tạp) — bổ sung bằng tay`);
  if (s.landRoadCut || s.landRoadDropped)
    n.push(`Khoét ${s.landRoadCut} lô đất đè lên vùng mặt đường (MangLuoiGiaoThongDuongBo_A)${s.landRoadDropped ? `, bỏ ${s.landRoadDropped} lô nằm trọn dưới mặt đường` : ''}`);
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
  /** Line ends ≤ 1 m (networks 2 m) short of / past another line of the class, or running side by side. */
  shortEnds: number;
  /** Road centre lines crossing without a node. */
  crossings: number;
  /** Slivers and pieces under 0,5 m² that a neighbour would take. */
  slivers: number;
  /** Features made of separate polygons. */
  multipart: number;
  /** Vertices < 1 cm apart / jags of 1–5 cm. */
  jags: number;
  /** Land use only: parcels lying on the road surfaces (MangLuoiGiaoThong*_A) by more than 1 m² (hosoquyhoach.gis.vn
   *  "Lô đất đè giao thông", an error there). */
  landOverRoad?: number;
  /** Land use (ChucNangSuDungDat_A) only: the part of the planning area no polygon covers, m². Not a topology fault the
   *  fix can mend (the drawing leaves land unhatched: roads, water) — reported, not counted as left to fix. */
  uncoveredM2?: number;
  /** The separate places of it over 100 m² (spots 'uncovered', the biggest first). */
  openPlaces?: number;
  /** Features whose dienTich differs from their geometry's area (set by the reader of the geodatabase). */
  areaMismatch?: number;
  /** RanhGioiQuyHoach_A only: m² by which it differs from the boundary of QuyHoach.gdb (set by auditGdbs). */
  boundaryDiffM2?: number;
  /** The union of the class could not be computed: overlaps and gaps not checked. */
  failed: boolean;
  /** What hosoquyhoach.gis.vn still lists although the fix leaves it on purpose: to be looked at by hand. */
  left?: ManualFindings;
  /** Too many features for the check: how many (overlaps, gaps, duplicates and ends not looked at). */
  unchecked?: number;
  /** Where the findings are, per kind (the first MAX_SPOTS of each). */
  spots?: Partial<Record<SpotKind, Spot[]>>;
}

export type SpotKind = 'overlaps' | 'gaps' | 'outside' | 'duplicateLines' | 'shortEnds' | 'crossings' | 'slivers' | 'multipart' | 'jags' | 'landOverRoad' | 'areaMismatch' | 'uncovered' | 'left';
/** One place: the features (positions in the class' `features`; auditGdbs turns them into OBJECTIDs) and the point
 *  (metres of the class; auditGdbs: lng/lat). */
export interface Spot {
  f: number[];
  at?: Pt;
  /** Metres across, for a place without features (open land): how far to zoom. */
  size?: number;
}
const MAX_SPOTS = 200;
const OPEN_PLACE_M2 = 100;

/**
 * Measured as hosoquyhoach.gis.vn does, without the exceptions the fix makes to protect shapes (a corner shared by two
 * parcels, the strokes of a symbol): so "clean" is never said of a class the portal will still list.
 */
export interface ManualFindings {
  /** Features with two vertices < 1 cm apart, or a broken corner with an edge under 5 cm. */
  shortEdges: number;
  /** Thin strips / pieces under 0,5 m² with no neighbour to join. */
  slivers: number;
  /** Networks: free ends 1 cm – 2 m from another line; `strokes` of them on lines under 10 m (a symbol, most often). */
  openEnds: number;
  strokes: number;
  /** Of them, ends of a line running along the other one: the two edges of a road (An Trường: 77 of 78), not a gap. */
  edges: number;
}
const CORNER_COS = Math.cos((20 * Math.PI) / 180);
const STROKE_M = 10;

/** An edge under 1 cm, or under 5 cm with a corner (> 20°) at one end — a finely drawn curve has none. */
function hasShortEdge(pts: Pt[], closed: boolean): boolean {
  const m = closed ? pts.length - 1 : pts.length;
  const at = (i: number): Pt | null => (closed ? pts[(i + m) % m] : (pts[i] ?? null));
  const corner = (a: Pt | null, b: Pt | null, c: Pt | null) => {
    if (!a || !b || !c) return false;
    const u = [b[0] - a[0], b[1] - a[1]];
    const v = [c[0] - b[0], c[1] - b[1]];
    const l = Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]);
    return l > 0 && (u[0] * v[0] + u[1] * v[1]) / l < CORNER_COS;
  };
  for (let i = 0; i < (closed ? m : m - 1); i++) {
    const [a, b] = [at(i)!, at(i + 1)!];
    const e = dist(a, b);
    if (e >= SHORT_EDGE_M) continue;
    if (e < DUP_VERTEX_M || corner(at(i - 1), a, b) || corner(a, b, at(i + 2))) return true;
  }
  return false;
}

function manualFindings(c: TopologyClass, a: TopologyAudit, spot: (f: GisFeature, at?: Pt) => void = () => {}): ManualFindings | undefined {
  const r: ManualFindings = { shortEdges: 0, slivers: 0, openEnds: 0, strokes: 0, edges: 0 };
  if (c.geom === 'A') {
    for (const f of c.features) {
      if (f.geometry.type !== 'MultiPolygon') continue;
      const m = geomOf(f);
      const short = m.some((p) => p.some((ring) => hasShortEdge(ring, true)));
      if (short) r.shortEdges++;
      const thin = BOUNDARY_CLASSES.test(c.cls) ? 0 : m.filter(isSliver).length;
      r.slivers += thin;
      if (short || thin) spot(f);
    }
    r.slivers = Math.max(0, r.slivers - a.slivers);
  } else if (c.geom === 'L') {
    const lines = c.features.map((f) => (f.geometry.type === 'MultiLineString' ? linesOf(f) : []));
    lines.forEach((ls, i) => {
      if (!ls.some((l) => hasShortEdge(l, false))) return;
      r.shortEdges++;
      spot(c.features[i]);
    });
    const all = lines.flat();
    const from = lines.flatMap((ls, i) => ls.map(() => i));
    if (NETWORK_CLASSES.test(c.cls) && all.length > 1 && all.length <= MAX_LINES) {
      const index = new SegIndex(cellFor(linesBox(all), all.reduce((t, l) => t + l.length, 0) / 4));
      all.forEach((l, owner) => l.forEach((p, k) => k && index.add({ a: l[k - 1], b: p, owner, part: 0, k })));
      all.forEach((l, owner) => {
        if (l.length < 2 || dist(l[0], l[l.length - 1]) <= ON_LINE_M) return;
        for (const [p, q] of [[l[0], l[1]], [l[l.length - 1], l[l.length - 2]]]) {
          let near = Infinity;
          let beside = false;
          for (const s of index.near([p[0], p[1], p[0], p[1]], NETWORK_SNAP_M)) {
            if (s.owner === owner) continue;
            const { d } = toSegment(p, s.a, s.b);
            if (d >= near) continue;
            near = d;
            const [ux, uy, vx, vy] = [p[0] - q[0], p[1] - q[1], s.b[0] - s.a[0], s.b[1] - s.a[1]];
            beside = Math.abs(ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1) < 0.17;
          }
          if (near <= ON_LINE_M || near > NETWORK_SNAP_M) continue;
          r.openEnds++;
          spot(c.features[from[owner]], p);
          if (lineLength(l) < STROKE_M) r.strokes++;
          else if (beside) r.edges++;
        }
      });
      const fixed = Math.min(r.openEnds, a.shortEnds);
      r.openEnds -= fixed;
      r.strokes = Math.min(r.strokes, r.openEnds);
      r.edges = Math.min(r.edges, r.openEnds - r.strokes);
    }
  }
  return r.shortEdges || r.slivers || r.openEnds ? r : undefined;
}

export function manualText(m: ManualFindings): string {
  return [
    m.openEnds && `${n(m.openEnds)} đầu đường hở ≤ 2 m${m.strokes >= 0.5 * m.openEnds ? ` (${n(m.strokes)} ở nét ngắn < ${STROKE_M} m — có thể là ký hiệu ghép nhầm vào lớp này, xem lại bảng ghép)` : m.edges >= 0.5 * m.openEnds ? ` (${n(m.edges)} ở hai nét chạy song song — thường là hai mép đường, không phải tim đường)` : ''}`,
    m.slivers && `${n(m.slivers)} dải mảnh đứng riêng`,
    m.shortEdges && `${n(m.shortEdges)} đối tượng có cạnh < 5 cm hoặc đỉnh trùng`,
  ]
    .filter(Boolean)
    .join(', ');
}

const OVERLAP_M2 = 1;
/** Overlaps the check after writing reports: hosoquyhoach.gis.vn lists same-class overlaps from ~0,1 m² (the fix leaves
 *  none above the storage grid's rounding, ~0,01 m²). */
const AUDIT_OVERLAP_M2 = 0.05;
const SMALL_OVERLAP_M2 = 100;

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

function overlapPairs(fs: GisFeature[], cls: string, onPair: (a: number, b: number, at?: Pt) => void = () => {}): { pairs: number; m2: number } {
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
      if (a > AUDIT_OVERLAP_M2 && !nestedRegions(cls, { m: it.m, area: multiArea(it.m) }, { m: o.m, area: multiArea(o.m) })) {
        pairs++;
        m2 += a;
        // The point only for a small overlap: a big one is seen from the smaller area.
        onPair(i, s.owner, a < SMALL_OVERLAP_M2 ? r![0][0][0] : undefined);
      }
    }
    index.add({ a: [it.box[0], it.box[1]], b: [it.box[2], it.box[3]], owner: i, part: 0, k: 0 });
    index.add({ a: [it.box[0], it.box[3]], b: [it.box[2], it.box[1]], owner: i, part: 0, k: 1 });
  });
  return { pairs, m2 };
}

/** Each removable vertex once, with a feature it belongs to. */
function jagSpots(fs: GisFeature[], keys: Set<string>, paths: (f: GisFeature) => Line[], onSpot: (f: GisFeature, at: Pt) => void) {
  if (!keys.size) return;
  const left = new Set(keys);
  for (const f of fs) for (const l of paths(f)) for (const p of l) if (left.delete(vkey(p))) onSpot(f, p);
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
  const roads = classes.filter((x) => ROAD_AREA_CLASS.test(x.cls)).flatMap((x) => x.features.filter((f) => f.geometry.type === 'MultiPolygon').map(geomOf));
  const out: TopologyAudit[] = [];
  for (const c of classes) {
    if (!c.features.length) continue;
    const t0 = Date.now();
    const isRanh = BOUNDARY_CLASSES.test(c.cls);
    const a: TopologyAudit = { cls: c.cls, overlaps: 0, overlapM2: 0, gaps: 0, outside: 0, duplicateLines: 0, shortEnds: 0, crossings: 0, slivers: 0, multipart: 0, jags: 0, failed: false };
    const position = new Map(c.features.map((f, i) => [f, i]));
    const spot = (kind: SpotKind, fs: GisFeature[], at?: Pt) => {
      const list = ((a.spots ??= {})[kind] ??= []);
      if (list.length < MAX_SPOTS) list.push({ f: fs.map((f) => position.get(f)).filter((i): i is number => i !== undefined), ...(at ? { at } : {}) });
    };
    if (c.geom === 'A') {
      const fs = c.features.filter((f) => f.geometry.type === 'MultiPolygon');
      if (area && !isRanh)
        for (const f of fs) {
          const m = geomOf(f);
          if (polygonInside(m, area)) continue;
          // A piece beyond the boundary, not the hairlines left along it by the storage grid's rounding (0,05 mm wide
          // along a 60 km boundary is several m² in all).
          const d = attempt('difference', m, [area.multi]);
          if (d && d.some((p) => polyArea(p) > OVERLAP_M2 && (2 * polyArea(p)) / ringLength(p[0]) >= XY_TOLERANCE)) {
            a.outside++;
            spot('outside', [f]);
          }
        }
      if (!isRanh && fs.length && fs.length <= MAX_UNION) {
        const whole = union(fs.map(geomOf));
        const excess = whole ? fs.reduce((t, f) => t + multiArea(geomOf(f)), 0) - multiArea(whole) : Infinity;
        // (when the union cannot be computed the overlaps are still looked for pair by pair; only the gaps go unchecked)
        if (excess > AUDIT_OVERLAP_M2 && fs.length <= MAX_CUT) {
          const p = overlapPairs(fs, c.cls, (i, k, at) => spot('overlaps', [fs[i], fs[k]], at));
          a.overlaps = p.pairs;
          a.overlapM2 = p.m2;
        }
        if (!whole) a.failed = true;
        else {
          const holes = whole.flatMap((p) => p.slice(1)).filter((h) => realGap(h) && isGap(h, c.cls) && !(LAND_USE_CLASS.test(c.cls) && underRoad(h, roads)));
          a.gaps = holes.length;
          for (const h of holes) spot('gaps', [], h[0]);
        }
        if (whole && ranh && LAND_USE_CLASS.test(c.cls)) {
          const u = multiArea(ranh) - multiArea(whole);
          if (u > GAP_MAX_M2) {
            a.uncoveredM2 = u;
            // Each open place, the biggest first (the portal lists them one by one).
            const open = attempt('difference', ranh, [whole])?.filter((p) => !isSliver(p) && polyArea(p) > OPEN_PLACE_M2) ?? [];
            a.openPlaces = open.length;
            for (const p of open.sort((x, y) => polyArea(y) - polyArea(x)).slice(0, MAX_SPOTS)) {
              spot('uncovered', [], interiorPoint(p[0] as Vec2[]));
              const b = boxOf(p[0]);
              a.spots!.uncovered!.at(-1)!.size = Math.round(Math.max(b[2] - b[0], b[3] - b[1]));
            }
          }
        }
      }
      if (!isRanh) {
        const thin = sliverTargets(fs).filter((t) => t.to >= 0 || polyArea(geomOf(fs[t.owner])[t.part]) < TINY_M2);
        a.slivers = thin.length;
        for (const t of thin) spot('slivers', [fs[t.owner]], geomOf(fs[t.owner])[t.part][0][0]);
        if (LAND_USE_CLASS.test(c.cls) && roads.length) {
          const r = cutByRoads(fs, roads, (f) => spot('landOverRoad', [f]));
          a.landOverRoad = r.cut + r.dropped;
        }
        if (splitsParts(c.cls))
          for (const f of fs)
            if (geomOf(f).length > 1) {
              a.multipart++;
              spot('multipart', [f]);
            }
      }
      const jags = removableVertices(fs.flatMap((f) => geomOf(f).flatMap((p) => p.map((r) => ({ pts: r, closed: true })))));
      a.jags = jags.size;
      jagSpots(fs, jags, (f) => geomOf(f).flat(), (f, at) => spot('jags', [f], at));
    } else if (c.geom === 'L') {
      const fs = c.features.filter((f) => f.geometry.type === 'MultiLineString');
      if (area && !isRanh)
        for (const f of fs) {
          const ls = linesOf(f);
          const before = ls.reduce((t, l) => t + lineLength(l), 0);
          const after = clipLines(ls, area).reduce((t, l) => t + lineLength(l), 0);
          if (before - after > MIN_PIECE_M) {
            a.outside++;
            spot('outside', [f]);
          }
        }
      if (fs.length > 1 && fs.length <= MAX_LINES) {
        const tol = snapTolerance(c.cls);
        const d = dedupeLines(fs, (i) => spot('duplicateLines', [fs[i]]));
        a.duplicateLines = d.trimmed + d.dropped;
        const jn = joinSideBySide(d.features, tol, KIND_NETWORK.test(c.cls));
        const s = snapEnds(jn.features, isRanh ? null : area, tol);
        // The ends these two steps moved, where they are now.
        s.features.forEach((f, i) => {
          const [was, now] = [linesOf(d.features[i]), linesOf(f)];
          if (f === d.features[i] || was.length !== now.length) return;
          was.forEach((l, k) => {
            for (const j of [0, -1]) if (dist(l.at(j)!, now[k].at(j)!) > 1e-6) spot('shortEnds', [fs[d.from[i]]], l.at(j)!);
          });
        });
        a.shortEnds = jn.joined * 2 + s.snapped + s.cutBack;
        if (PLANAR_CLASSES.test(c.cls)) {
          const seen = new Set<string>();
          for (const [i, v] of lineCrossings(fs))
            for (const x of v) {
              const k = `${Math.round(x.p[0] / 0.05)},${Math.round(x.p[1] / 0.05)}`;
              if (seen.has(k)) continue;
              seen.add(k);
              spot('crossings', [fs[i]], x.p);
            }
          a.crossings = seen.size;
        }
      }
      const jags = removableVertices(fs.flatMap((f) => linesOf(f).map((l) => ({ pts: l, closed: false }))), 0, true);
      a.jags = jags.size;
      jagSpots(fs, jags, linesOf, (f, at) => spot('jags', [f], at));
    } else if (c.geom === 'P' && area && !isRanh) {
      for (const f of c.features)
        if (f.geometry.type === 'Point' && !area.keeps(f.geometry.coordinates)) {
          a.outside++;
          spot('outside', [f]);
        }
    }
    onClass?.(c.cls, Date.now() - t0);
    if (c.features.length > (c.geom === 'A' ? MAX_UNION : c.geom === 'L' ? MAX_LINES : Infinity)) a.unchecked = c.features.length;
    a.left = manualFindings(c, a, (f, at) => spot('left', [f], at));
    if (fixable(a) || a.left || a.uncoveredM2 || a.unchecked) out.push(a);
  }
  return out;
}

const n = (v: number) => v.toLocaleString('vi-VN');

/** One note per geodatabase for the check after writing. */
/** Something the fix (or the normalisation, for dienTich) mends is left; the uncovered land is reported apart. */
export const fixable = (a: TopologyAudit) =>
  !!(a.overlaps || a.gaps || a.outside || a.duplicateLines || a.shortEnds || a.crossings || a.slivers || a.multipart || a.jags || a.landOverRoad || a.areaMismatch || a.failed);

export function auditNote(db: string, all: TopologyAudit[]): string {
  const found = all.filter(fixable);
  const big = all.filter((a) => a.unchecked);
  const skipped = big.length ? ` CHƯA kiểm hết vì lớp quá lớn: ${big.map((a) => `${a.cls} (${n(a.unchecked!)} đối tượng)`).join(', ')}.` : '';
  const left = all.filter((a) => a.left);
  const byHand = left.length ? ` Cần xem tay (cổng hosoquyhoach.gis.vn có thể vẫn báo): ${left.map((a) => `${a.cls} ${manualText(a.left!)}`).join('; ')}.` : '';
  if (!found.length && (big.length || byHand)) return `${db}: kiểm topology sau khi ghi — các lớp đã kiểm không còn lỗi tự sửa được.${skipped}${byHand}`;
  if (!found.length) return `${db}: kiểm topology sau khi ghi — không còn vùng chồng nhau, khe hở nhỏ, vùng mảnh, đa giác nhiều mảnh, đối tượng ra ngoài ranh, đường trùng, đầu đường hụt/thừa, nút giao chưa tách, đỉnh trùng / răng cưa, lô đất đè mặt đường hay dienTich sai`;
  const parts = found.map((a) => {
    const what = [
      a.failed && 'không kiểm được khe hở (phép hợp vùng không tính được)',
      a.overlaps && `${n(a.overlaps)} cặp vùng chồng nhau (${n(Math.round(a.overlapM2 * 100) / 100)} m²)`,
      a.landOverRoad && `${n(a.landOverRoad)} lô đất đè lên mặt đường`,
      a.gaps && `${n(a.gaps)} khe hở nhỏ`,
      a.outside && `${n(a.outside)} đối tượng ra ngoài ranh`,
      a.duplicateLines && `${n(a.duplicateLines)} đường trùng nhau`,
      a.shortEnds && `${n(a.shortEnds)} đầu đường hụt/thừa`,
      a.crossings && `${n(a.crossings)} chỗ tim đường cắt nhau chưa tách nút`,
      a.slivers && `${n(a.slivers)} vùng mảnh / mảnh vụn`,
      a.multipart && `${n(a.multipart)} đa giác nhiều mảnh`,
      a.jags && `${n(a.jags)} đỉnh trùng / răng cưa`,
      a.areaMismatch && `${n(a.areaMismatch)} vùng có dienTich khác diện tích hình học`,
    ].filter(Boolean);
    return `${a.cls}: ${what.join(', ')}`;
  });
  return `${db}: kiểm topology sau khi ghi còn — ${parts.join('; ')}${skipped || byHand ? `.${skipped}${byHand}` : ''}`;
}
