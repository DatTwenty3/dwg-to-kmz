// Esri File Geodatabase shape blobs ("compressed" extended shape buffer, as read by GDAL's OpenFileGDB driver).
//   varuint geometry type (low byte = shape type, high bits = has Z / M / curves for the "general" types);
//   point:  varuint x, y  → (v - 1) / xyScale + origin  (0 = empty);
//   multi*: varuint nPoints, [nParts], [nCurves], 4 varuint bbox, (nParts-1) varuint part sizes,
//           then signed varint deltas of x/y (scaled), then Z / M arrays, then curve segments: varuint index of the
//           vertex the segment starts at, varuint type (1 circular arc, 4 Bézier, 5 elliptic arc), doubles, flag bits.
// Pure, no DOM — returns map coordinates in the class's own coordinate system.
import type { GeomParams } from './filegdb';

export type Shape = (
  | { type: 'point'; points: [number, number][] }
  | { type: 'line'; parts: [number, number][][] }
  | { type: 'polygon'; parts: [number, number][][] }
) & {
  /** The shape has curve segments that could not be read (drawn as straight chords). */
  curved?: boolean;
};

/** Curves are drawn with this chord error at most (m, the unit of the VN-2000 classes)… */
const CHORD_ERROR = 0.01;
/** …a full circle with at least 12 sides… */
const MAX_STEP = Math.PI / 6;
/** …and at least 8 where the sides get shorter than this (edges < 5 cm are cleaned up as jags). */
const MIN_SIDE = 0.1;

interface Curve {
  /** Index of the vertex the segment starts at (over all parts). */
  at: number;
  type: 1 | 4 | 5;
  v: number[];
  bits: number;
}

class Reader {
  p = 0;
  constructor(readonly b: Uint8Array) {}
  varuint(): number {
    let x = 0;
    let shift = 0;
    for (;;) {
      if (this.p >= this.b.length) throw new Error('shape truncated');
      const v = this.b[this.p++];
      x += (v & 0x7f) * 2 ** shift;
      if (!(v & 0x80)) return x;
      shift += 7;
    }
  }
  /** Signed varint: first byte = continuation bit, sign bit (0x40), 6 value bits; then 7 bits per byte. */
  varint(): number {
    if (this.p >= this.b.length) throw new Error('shape truncated');
    let v = this.b[this.p++];
    const neg = (v & 0x40) !== 0;
    let x = v & 0x3f;
    let shift = 6;
    while (v & 0x80) {
      if (this.p >= this.b.length) throw new Error('shape truncated');
      v = this.b[this.p++];
      x += (v & 0x7f) * 2 ** shift;
      shift += 7;
    }
    return neg ? -x : x;
  }
  f64(): number {
    if (this.p + 8 > this.b.length) throw new Error('shape truncated');
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.p, 8).getFloat64(0, true);
    this.p += 8;
    return v;
  }
  u32(): number {
    if (this.p + 4 > this.b.length) throw new Error('shape truncated');
    const v = new DataView(this.b.buffer, this.b.byteOffset + this.p, 4).getUint32(0, true);
    this.p += 4;
    return v;
  }
}

/** The curve segments at the end of the blob; null when they do not fill it exactly (another layout before them). */
function readCurves(r: Reader, count: number, nPoints: number): Curve[] | null {
  const out: Curve[] = [];
  try {
    for (let k = 0; k < count; k++) {
      const at = r.varuint();
      const type = r.varuint();
      if (at >= nPoints || (type !== 1 && type !== 4 && type !== 5)) return null;
      const v = Array.from({ length: type === 1 ? 2 : type === 4 ? 4 : 5 }, () => r.f64());
      const bits = type === 4 ? 0 : r.u32();
      if (v.some((x) => !Number.isFinite(x))) return null;
      out.push({ at, type, v, bits });
    }
  } catch {
    return null;
  }
  return r.p === r.b.length ? out : null;
}

type P = [number, number];

/** How many sides an arc of `sweep` radians on radius `rad` gets (the same from either end: neighbours share it). */
function sides(sweep: number, rad: number): number {
  const byError = rad > CHORD_ERROR ? 2 * Math.acos(1 - CHORD_ERROR / rad) : Math.PI;
  const step = Math.min(Math.PI / 4, Math.max(Math.min(byError, MAX_STEP), MIN_SIDE / Math.max(rad, 1e-9)));
  const n = Math.ceil(Math.abs(sweep) / step - 1e-6);
  return n < 2 ? 1 : Math.max(4, n);
}

/**
 * How much further out the vertices between the two ends go so that the polygon has the area of the arc: vertices on
 * the arc itself always lose some (a 0,503 m² circle came out as 0,498 m², a "mảnh vụn"), and dienTich would differ
 * from what ArcGIS measured. (n−2)k² + 2k = nθ/sin θ; k − 1 ≈ θ²/6, within the chord error.
 */
function areaScale(sweep: number, n: number): number {
  const t = Math.abs(sweep) / n;
  const c = (n * t) / Math.sin(t);
  return n > 2 ? (Math.sqrt(1 + (n - 2) * c) - 1) / (n - 2) : c / 2;
}

/** Signed sweep from angle a0 to a1 in the given direction; equal angles = the whole turn when `full`. */
function sweepOf(a0: number, a1: number, ccw: boolean, full: boolean): number {
  if (full) return ccw ? 2 * Math.PI : -2 * Math.PI;
  let d = (a1 - a0) % (2 * Math.PI);
  if (ccw && d < 0) d += 2 * Math.PI;
  if (!ccw && d > 0) d -= 2 * Math.PI;
  return d;
}

/** The vertices strictly between a and b along the curve ([] = a straight segment). */
function flatten(c: Curve, a: P, b: P): P[] {
  const out: P[] = [];
  const closed = a[0] === b[0] && a[1] === b[1];
  if (c.type === 1) {
    // bits: 0x1 empty, 0x8 counter-clockwise, 0x20 line, 0x40 point, 0x80 defined by a point on the arc.
    if (c.bits & 0x41 || (c.bits & 0x20 && !(c.bits & 0x80))) return out;
    let [cx, cy] = c.v;
    let ccw = (c.bits & 0x8) !== 0;
    if (c.bits & 0x80) {
      const [ix, iy] = c.v;
      if (closed) [cx, cy] = [(a[0] + ix) / 2, (a[1] + iy) / 2];
      else {
        // Circle through a, i, b (relative to a: the coordinates are ~10⁶).
        const [ux, uy, wx, wy] = [ix - a[0], iy - a[1], b[0] - a[0], b[1] - a[1]];
        const den = 2 * (ux * wy - uy * wx);
        if (Math.abs(den) < 1e-9) return out;
        const [u2, w2] = [ux * ux + uy * uy, wx * wx + wy * wy];
        [cx, cy] = [a[0] + (wy * u2 - uy * w2) / den, a[1] + (ux * w2 - wx * u2) / den];
        ccw = den > 0;
      }
    }
    const a0 = Math.atan2(a[1] - cy, a[0] - cx);
    const r0 = Math.hypot(a[0] - cx, a[1] - cy);
    // Both ends are on the storage grid, not exactly on the circle: the radius goes from one to the other.
    const r1 = Math.hypot(b[0] - cx, b[1] - cy);
    const sweep = sweepOf(a0, Math.atan2(b[1] - cy, b[0] - cx), ccw, closed);
    const n = sides(sweep, Math.max(r0, r1));
    const scale = areaScale(sweep, n);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const rad = (r0 + (r1 - r0) * t) * scale;
      out.push([cx + rad * Math.cos(a0 + sweep * t), cy + rad * Math.sin(a0 + sweep * t)]);
    }
    return out;
  }
  if (c.type === 4) {
    const [x1, y1, x2, y2] = c.v;
    // Chord error of n equal steps ≤ (√3/18·|…|) — bounded by the second differences of the control polygon.
    const d = Math.max(Math.hypot(a[0] - 2 * x1 + x2, a[1] - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + b[0], y1 - 2 * y2 + b[1]));
    const len = Math.hypot(x1 - a[0], y1 - a[1]) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(b[0] - x2, b[1] - y2);
    const n = Math.max(1, Math.min(Math.ceil(Math.sqrt((0.75 * d) / CHORD_ERROR) - 1e-6), Math.ceil(len / MIN_SIDE)));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      out.push([w[0] * a[0] + w[1] * x1 + w[2] * x2 + w[3] * b[0], w[0] * a[1] + w[1] * y1 + w[2] * y2 + w[3] * b[1]]);
    }
    return out;
  }
  // Elliptic arc: centre, rotation, semi-major axis, minor/major ratio. bits: 0x1 empty, 0x40 line, 0x80 point,
  // 0x200 / 0x400 centre given by an end point, 0x800 counter-clockwise.
  const [cx, cy, rot, major, ratio] = c.v;
  if (c.bits & 0x6c1 || !(major > 0) || !(ratio > 0)) return out;
  const [cos, sin] = [Math.cos(rot), Math.sin(rot)];
  const minor = major * ratio;
  const param = (p: P) => {
    const [dx, dy] = [p[0] - cx, p[1] - cy];
    return Math.atan2((-dx * sin + dy * cos) / minor, (dx * cos + dy * sin) / major);
  };
  const a0 = param(a);
  const sweep = sweepOf(a0, param(b), (c.bits & 0x800) !== 0, closed);
  const n = sides(sweep, major);
  const scale = areaScale(sweep, n);
  for (let k = 1; k < n; k++) {
    const t = a0 + (sweep * k) / n;
    const [x, y] = [major * scale * Math.cos(t), minor * scale * Math.sin(t)];
    out.push([cx + x * cos - y * sin, cy + x * sin + y * cos]);
  }
  return out;
}

const POINT = new Set([1, 9, 11, 21, 52]);
const MULTIPOINT = new Set([8, 18, 20, 28, 53]);
const LINE = new Set([3, 10, 13, 23, 50]);
const POLYGON = new Set([5, 15, 19, 25, 51]);
const HAS_Z = new Set([9, 10, 11, 13, 15, 18, 19, 20]);
const HAS_M = new Set([11, 13, 15, 18, 21, 23, 25, 28]);

/** True when a row has no shape: no blob, or one without a point (told apart without decoding the vertices). */
export function isEmptyShape(blob: Uint8Array | null): boolean {
  if (!blob?.length) return true;
  try {
    const r = new Reader(blob);
    const base = r.varuint() & 0xff;
    if (POINT.has(base)) return r.varuint() === 0 && r.varuint() === 0;
    return (MULTIPOINT.has(base) || LINE.has(base) || POLYGON.has(base)) && r.varuint() === 0;
  } catch {
    return false; // broken, not empty
  }
}

/** Decodes one shape blob; null for empty / unsupported (multipatch) shapes. */
export function decodeShape(blob: Uint8Array, g: GeomParams): Shape | null {
  const r = new Reader(blob);
  const full = r.varuint();
  const base = full & 0xff;
  const general = base >= 50;
  const hasCurves = general && full >= 0x20000000 && Math.floor(full / 0x20000000) % 2 === 1;
  // Z/M presence is a property of the field for the general types; legacy types carry it in the type code.
  const hasZ = general ? g.hasZ : HAS_Z.has(base);
  const hasM = general ? g.hasM : HAS_M.has(base);
  const sx = (v: number) => v / g.xyScale + g.xOrigin;
  const sy = (v: number) => v / g.xyScale + g.yOrigin;

  if (POINT.has(base)) {
    const x = r.varuint();
    const y = r.varuint();
    if (x === 0 && y === 0) return null;
    return { type: 'point', points: [[sx(x - 1), sy(y - 1)]] };
  }
  const isMulti = MULTIPOINT.has(base);
  if (!isMulti && !LINE.has(base) && !POLYGON.has(base)) return null; // multipatch etc.

  const nPoints = r.varuint();
  if (nPoints === 0) return null;
  const nParts = isMulti ? 1 : r.varuint();
  const nCurves = !isMulti && hasCurves ? r.varuint() : 0;
  for (let k = 0; k < 4; k++) r.varuint(); // bbox
  const sizes: number[] = [];
  let used = 0;
  for (let k = 0; k < nParts - 1; k++) {
    const n = r.varuint();
    sizes.push(n);
    used += n;
  }
  sizes.push(nPoints - used);

  let dx = 0;
  let dy = 0;
  const parts: [number, number][][] = [];
  for (const n of sizes) {
    const part: [number, number][] = [];
    for (let k = 0; k < n; k++) {
      dx += r.varint();
      dy += r.varint();
      part.push([sx(dx), sy(dy)]);
    }
    parts.push(part);
  }
  if (isMulti) return { type: 'point', points: parts[0] };
  const type = LINE.has(base) ? 'line' : 'polygon';
  if (!nCurves) return { type, parts };

  // Z and M are not needed, but the curves come after them. An absent M array is a single byte 66 (or nothing): the
  // layout is right when the curves end where the blob ends.
  const xyEnd = r.p;
  const skip = (n: number) => {
    for (let k = 0; k < n; k++) r.varint();
  };
  let curves: Curve[] | null = null;
  for (const [z, m] of [
    [hasZ, hasM ? 'array' : 'none'],
    [hasZ, 'absent'],
    [hasZ, 'none'],
    [false, 'none'],
  ] as const) {
    r.p = xyEnd;
    try {
      if (z) skip(nPoints);
      if (m === 'array') skip(nPoints);
      if (m === 'absent') r.p++;
    } catch {
      continue;
    }
    if ((curves = readCurves(r, nCurves, nPoints))) break;
  }
  if (!curves) return { type, parts, curved: true };
  const at = new Map(curves.map((c) => [c.at, c]));
  let first = 0;
  const flat = parts.map((part) => {
    const q: P[] = [];
    part.forEach((p, k) => {
      q.push(p);
      const c = at.get(first + k);
      if (c && k + 1 < part.length) for (const x of flatten(c, p, part[k + 1])) q.push(x);
    });
    first += part.length;
    return q;
  });
  return { type, parts: flat };
}

/** Shoelace area (positive = counter-clockwise in a y-up system). */
export function ringArea(ring: [number, number][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return a / 2;
}

/**
 * Esri polygons store outer rings clockwise and holes counter-clockwise: group them into [outer, ...holes].
 * A hole is attached to the smallest preceding outer ring that contains its first vertex (falls back to the last).
 */
export function groupRings(parts: [number, number][][]): [number, number][][][] {
  const polys: [number, number][][][] = [];
  for (const ring of parts) {
    if (ring.length < 3) continue;
    if (ringArea(ring) <= 0 || polys.length === 0) {
      polys.push([ring]);
      continue;
    }
    const [px, py] = ring[0];
    const host =
      [...polys]
        .reverse()
        .find((poly) => insideRing(poly[0], px, py)) ?? polys[polys.length - 1];
    host.push(ring);
  }
  return polys;
}

function insideRing(ring: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
