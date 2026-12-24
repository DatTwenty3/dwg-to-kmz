// HATCH boundary loops → closed rings, grouped into polygons (outer ring + holes) by nesting depth.
import type { Vec2 } from '../types';
import type { SrcEdge, SrcLoop } from './source';
import { arcPoints, ccwSweep, ellipsePoints, expandBulges, splinePoints } from './tessellate';

function pushUnique(out: Vec2[], p: Vec2) {
  const last = out[out.length - 1];
  if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) return;
  out.push(p);
}

function edgePoints(e: SrcEdge): Vec2[] {
  switch (e.type) {
    case 'line':
      return [e.a, e.b];
    case 'arc': {
      const sweep = ccwSweep(e.start, e.end);
      // Clockwise edges store negated angles.
      return e.ccw ? arcPoints(e.center, e.radius, e.start, sweep) : arcPoints(e.center, e.radius, -e.start, -sweep);
    }
    case 'ellipse':
      return ellipsePoints(e.center, e.majorAxis, e.ratio, e.start, e.end, e.ccw);
    case 'spline':
      return splinePoints(e);
  }
}

/** Tessellate one loop into a ring (no repeated closing point). */
export function loopToRing(loop: SrcLoop): Vec2[] {
  let pts: Vec2[];
  if (loop.kind === 'poly') {
    pts = expandBulges(loop.vertices, true);
  } else {
    pts = [];
    for (const e of loop.edges) for (const p of edgePoints(e)) pushUnique(pts, p);
  }
  if (pts.length > 1) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) pts.pop();
  }
  return pts;
}

/** Edges further apart than this (drawing units) do not belong to the same piece of the boundary. */
const EDGE_JOIN = 0.01;

const near = (a: Vec2, b: Vec2, tol: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;

/**
 * Rings of one boundary loop. A loop AutoCAD marks "not closed" (path flag 32) lists the edges of many separate pieces one after
 * the other (a road network: 4.010 edges, 68 jumps of up to 11 km); drawn as one ring every jump becomes a spike across the map.
 * Such a loop is cut at the jumps, pieces that meet end to end are joined again, and a piece that still does not close is left
 * out unless its ends are close compared with its length. A loop without jumps is returned as it is.
 */
export function loopToRings(loop: SrcLoop): { rings: Vec2[][]; open: number } {
  if (loop.kind === 'poly') return { rings: [loopToRing(loop)], open: 0 };
  let pieces: Vec2[][] = [];
  let cur: Vec2[] = [];
  for (const e of loop.edges) {
    const pts = edgePoints(e);
    if (pts.length === 0) continue;
    const last = cur[cur.length - 1];
    if (last && !near(last, pts[0], EDGE_JOIN)) {
      pieces.push(cur);
      cur = [];
    }
    for (const p of pts) pushUnique(cur, p);
  }
  if (cur.length > 0) pieces.push(cur);
  // One piece, or edges that merely leave small gaps between them: the loop is one ring, as it always was.
  if (pieces.length <= 1) return { rings: [loopToRing(loop)], open: 0 };
  const length = pieces.reduce((s, p) => s + pathLength(p), 0);
  let jump = 0;
  for (let i = 0; i < pieces.length; i++) {
    const a = pieces[i][pieces[i].length - 1];
    const b = pieces[(i + 1) % pieces.length][0];
    jump = Math.max(jump, Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  if (jump <= length * 0.01) return { rings: [loopToRing(loop)], open: 0 };

  const rings: Vec2[][] = [];
  const isClosed = (p: Vec2[]) => p.length >= 4 && near(p[0], p[p.length - 1], EDGE_JOIN);
  const take = (p: Vec2[]) => rings.push(p.slice(0, -1));
  pieces = pieces.filter((p) => (isClosed(p) ? (take(p), false) : p.length >= 2));
  let open = 0;
  while (pieces.length > 0) {
    let chain = pieces.pop()!;
    for (let grown = true; grown && !isClosed(chain); ) {
      grown = false;
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const end = chain[chain.length - 1];
        const next = near(end, p[0], EDGE_JOIN) ? p : near(end, p[p.length - 1], EDGE_JOIN) ? [...p].reverse() : null;
        if (next) chain = [...chain, ...next.slice(1)];
        else if (near(chain[0], p[p.length - 1], EDGE_JOIN)) chain = [...p, ...chain.slice(1)];
        else if (near(chain[0], p[0], EDGE_JOIN)) chain = [...[...p].reverse(), ...chain.slice(1)];
        else continue;
        pieces.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (isClosed(chain)) take(chain);
    else if (chain.length >= 3 && near(chain[0], chain[chain.length - 1], pathLength(chain) * 0.02)) rings.push(chain);
    else open++;
  }
  return { rings, open };
}

function pathLength(p: Vec2[]): number {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return s;
}

export function ringArea(r: Vec2[]): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return s / 2;
}

export function pointInRing(x: number, y: number, r: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0];
    const yi = r[i][1];
    const xj = r[j][0];
    const yj = r[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface RingInfo {
  ring: Vec2[];
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Group rings into polygons using even–odd nesting: a ring nested in an even number of rings is an
 * outer boundary, otherwise a hole of its smallest container. Returns [outer, ...holes] arrays.
 */
export function nestRings(rings: Vec2[][]): Vec2[][][] {
  const infos: RingInfo[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of ring) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    }
    infos.push({ ring, area: Math.abs(ringArea(ring)), minX, minY, maxX, maxY });
  }
  if (infos.length === 0) return [];
  if (infos.length === 1) return [[infos[0].ring]];
  // Largest first, so containers precede contained rings.
  infos.sort((a, b) => b.area - a.area);
  const parent = new Array<number>(infos.length).fill(-1);
  const depth = new Array<number>(infos.length).fill(0);
  for (let i = 1; i < infos.length; i++) {
    const r = infos[i];
    // Test point: midpoint of the first edge (less likely to sit exactly on a shared vertex).
    const tx = (r.ring[0][0] + r.ring[1][0]) / 2;
    const ty = (r.ring[0][1] + r.ring[1][1]) / 2;
    // Smallest container = last matching among larger rings.
    for (let j = i - 1; j >= 0; j--) {
      const c = infos[j];
      if (c.area <= r.area) continue;
      if (r.minX < c.minX || r.maxX > c.maxX || r.minY < c.minY || r.maxY > c.maxY) continue;
      if (pointInRing(tx, ty, c.ring)) {
        parent[i] = j;
        depth[i] = depth[j] + 1;
        break;
      }
    }
  }
  const polys = new Map<number, Vec2[][]>();
  const order: number[] = [];
  for (let i = 0; i < infos.length; i++) {
    if (depth[i] % 2 === 0) {
      polys.set(i, [infos[i].ring]);
      order.push(i);
    }
  }
  for (let i = 0; i < infos.length; i++) {
    if (depth[i] % 2 === 1) polys.get(parent[i])?.push(infos[i].ring);
  }
  return order.map((i) => polys.get(i)!);
}
