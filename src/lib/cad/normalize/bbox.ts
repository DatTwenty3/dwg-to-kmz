// Robust bounding box: ignores stray far-away points (bad header extents, paper-space leftovers…).
import type { CadEntity, Vec2 } from '../types';

class NumBuf {
  data = new Float64Array(1024);
  length = 0;
  push(v: number) {
    if (this.length === this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
  sorted(): Float64Array {
    return this.data.slice(0, this.length).sort();
  }
}

/** Visit every coordinate of an entity. */
export function forEachPoint(e: CadEntity, fn: (x: number, y: number) => void): void {
  switch (e.kind) {
    case 'polyline':
      for (const p of e.points) fn(p[0], p[1]);
      break;
    case 'polygon':
      for (const r of e.rings) for (const p of r) fn(p[0], p[1]);
      break;
    case 'text':
    case 'point':
      fn(e.position[0], e.position[1]);
      break;
    case 'table':
      fn(e.origin[0], e.origin[1]);
      break;
  }
}

/**
 * Bounding box from the 1st–99th percentile of all coordinates (per axis), widened outward through
 * densely packed values; isolated far-away points (gap > 2 % of the span or beyond half the span)
 * are treated as outliers. Fewer than 1000 coordinates → plain min/max.
 */
export function robustBBox(entities: CadEntity[]): [Vec2, Vec2] {
  const xs = new NumBuf();
  const ys = new NumBuf();
  for (const e of entities) {
    forEachPoint(e, (x, y) => {
      if (Number.isFinite(x) && Number.isFinite(y)) {
        xs.push(x);
        ys.push(y);
      }
    });
  }
  if (xs.length === 0) return [[0, 0], [0, 0]];
  const sx = xs.sorted();
  const sy = ys.sorted();
  const range = (s: Float64Array): [number, number] => {
    const n = s.length;
    // Small drawings: no statistics, plain extent.
    if (n < 1000) return [s[0], s[n - 1]];
    const i1 = Math.floor((n - 1) * 0.01);
    const i99 = Math.ceil((n - 1) * 0.99);
    const p1 = s[i1];
    const p99 = s[i99];
    const span = p99 - p1;
    if (!(span > 0)) return [p1, p99];
    // Grow outward from the percentile range through densely packed values only: stop at the
    // first gap wider than 2 % of the span, and never go beyond a fence of half the span.
    const maxGap = span * 0.02;
    const fenceLo = p1 - span * 0.5;
    const fenceHi = p99 + span * 0.5;
    let lo = i1;
    while (lo > 0 && s[lo - 1] >= fenceLo && s[lo] - s[lo - 1] <= maxGap) lo--;
    let hi = i99;
    while (hi < n - 1 && s[hi + 1] <= fenceHi && s[hi + 1] - s[hi] <= maxGap) hi++;
    return [s[lo], s[hi]];
  };
  const [x0, x1] = range(sx);
  const [y0, y1] = range(sy);
  return [
    [x0, y0],
    [x1, y1],
  ];
}

/** Beyond this no drawing unit gives a real place (a Northing in millimetres is about 1.1e9): the vertex is garbage. */
const MAX_COORDINATE = 1e10;

/** True when a vertex of the entity is garbage; its other vertices are not to be trusted either. */
export function hasBrokenCoordinates(e: CadEntity): boolean {
  let bad = false;
  forEachPoint(e, (x, y) => {
    if (!(Math.abs(x) <= MAX_COORDINATE && Math.abs(y) <= MAX_COORDINATE)) bad = true;
  });
  return bad;
}

/** Share of the entities the main group must hold before the rest is taken for leftovers. */
const MAIN_SHARE = 0.75;
/** The extent only changes when the leftovers make it this much bigger. */
const MIN_SHRINK = 3;

/**
 * Extent of a CAD drawing. A sketch forgotten near the origin or a copy pasted 90 km away is no part of it: when one
 * group of neighbouring entities holds nearly everything, the extent is that group's and `far` counts the others.
 * The group is found on a grid sized by the spread of the drawing itself, so any unit works.
 */
export function mainExtent(entities: CadEntity[]): { bbox: [Vec2, Vec2]; far: number } {
  const all = robustBBox(entities);
  const n = entities.length;
  if (n < 100) return { bbox: all, far: 0 };
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  entities.forEach((e, i) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    forEachPoint(e, (x, y) => {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    });
    cx[i] = (x0 + x1) / 2;
    cy[i] = (y0 + y1) / 2;
  });
  const mx = cx.slice().sort()[n >> 1];
  const my = cy.slice().sort()[n >> 1];
  const reach = cx.map((x, i) => Math.max(Math.abs(x - mx), Math.abs(cy[i] - my))).sort()[Math.floor(n * 0.75)];
  if (!(reach > 0)) return { bbox: all, far: 0 };
  // Cells half the reach wide; the group grows over touching cells and one empty cell between.
  const cell = reach / 2;
  const cells = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor((cx[i] - mx) / cell)}:${Math.floor((cy[i] - my) / cell)}`;
    const c = cells.get(k);
    if (c) c.push(i);
    else cells.set(k, [i]);
  }
  let start = '';
  for (const [k, v] of cells) if (!start || v.length > cells.get(start)!.length) start = k;
  const seen = new Set([start]);
  const queue = [start];
  const main: number[] = [];
  while (queue.length) {
    const k = queue.pop()!;
    for (const i of cells.get(k)!) main.push(i);
    const [a, b] = k.split(':').map(Number);
    for (let dx = -2; dx <= 2; dx++)
      for (let dy = -2; dy <= 2; dy++) {
        const next = `${a + dx}:${b + dy}`;
        if (!seen.has(next) && cells.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
  }
  if (main.length === n || main.length < MAIN_SHARE * n) return { bbox: all, far: 0 };
  const bbox = robustBBox(main.map((i) => entities[i]));
  const size = ([[x0, y0], [x1, y1]]: [Vec2, Vec2]) => Math.max(x1 - x0, y1 - y0);
  return size(all) >= MIN_SHRINK * size(bbox) ? { bbox, far: n - main.length } : { bbox: all, far: 0 };
}
