// Boundary markers ("mốc giới") proposed from the planning boundary, for a dossier whose drawings have none: MocGioi.gdb
// is one of the four databases and otherwise always comes out empty. Where offices put them, measured on two real
// dossiers: 98 % stand on the boundary, at the vertices where it turns — the boundary simplified within 10 m has 328 and
// 269 vertices, the offices placed 340 and 248. Proposed only: where a marker stands is the planner's decision.
import type { ClassData, GisFeature } from './features';
import { planningArea } from './topology';

type Pt = number[];
/** How far the line from marker to marker may leave the boundary. */
export const MARKER_TOLERANCE_M = 10;
const DATASET = 'MocGioiQuyHoach';

/** Positions of the vertices kept by Douglas–Peucker between i and j (both kept, not listed). */
function turning(l: Pt[], from: number, to: number, tol: number): number[] {
  const out: number[] = [];
  const stack = [[from, to]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [a, c] = [l[i], l[j]];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    let worst = tol;
    let at = -1;
    for (let k = i + 1; k < j; k++) {
      const [dx, dy] = [l[k][0] - a[0], l[k][1] - a[1]];
      const t = len ? Math.max(0, Math.min(1, (dx * (c[0] - a[0]) + dy * (c[1] - a[1])) / (len * len))) : 0;
      const d = Math.hypot(dx - t * (c[0] - a[0]), dy - t * (c[1] - a[1]));
      if (d > worst) [worst, at] = [d, k];
    }
    if (at >= 0) {
      out.push(at);
      stack.push([i, at], [at, j]);
    }
  }
  return out;
}

/** The marker points of a closed ring, clockwise from its northernmost vertex. */
export function markerPoints(ring: Pt[], tol = MARKER_TOLERANCE_M): Pt[] {
  let open = ring.slice();
  const [a, b] = [open[0], open[open.length - 1]];
  if (open.length > 1 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3) open.pop();
  if (open.length < 3) return open;
  let twice = 0;
  open.forEach((p, i) => {
    const q = open[(i + 1) % open.length];
    twice += (p[0] - open[0][0]) * (q[1] - open[0][1]) - (q[0] - open[0][0]) * (p[1] - open[0][1]);
  });
  if (twice > 0) open.reverse();
  const north = open.reduce((m, p, i) => (p[1] > open[m][1] ? i : m), 0);
  open = [...open.slice(north), ...open.slice(0, north)];
  const l = [...open, open[0]];
  // The ring is cut at the vertex farthest from the start: both are corners of its outline.
  const far = open.reduce((m, p, i) => (Math.hypot(p[0] - l[0][0], p[1] - l[0][1]) > Math.hypot(open[m][0] - l[0][0], open[m][1] - l[0][1]) ? i : m), 0);
  const keep = [0, far, ...turning(l, 0, far, tol), ...turning(l, far, l.length - 1, tol)];
  return [...new Set(keep)].sort((x, y) => x - y).map((i) => l[i]);
}

/** MocGioiQuyHoach_P / _L from the planning boundary; none when the drawings already have marker points or no boundary. */
export function proposedMarkers(classes: readonly ClassData[]): ClassData[] {
  if (classes.some((c) => c.cls === 'MocGioiQuyHoach_P' && c.features.length)) return [];
  const area = planningArea(classes, null);
  if (!area) return [];
  const note = 'Mốc dự kiến, app đặt tại chỗ ranh quy hoạch đổi hướng — cần xem lại';
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const points = area.flatMap((p) => markerPoints(p[0]));
  const mk = (cls: string, geom: 'P' | 'L', phanLoai: string, features: GisFeature[]): ClassData => ({
    target: `MocGioi/${DATASET}/${cls}`,
    db: 'MocGioi',
    dataset: DATASET,
    cls,
    geom,
    features,
    styles: [{ phanLoai, color: '#dc2626', hatch: null, count: features.length }],
  });
  const kindP = 'Điểm mốc giới quy hoạch';
  const kindL = 'Tuyến mốc giới quy hoạch';
  return [
    // X = Bắc, Y = Đông, as survey tables write them.
    mk('MocGioiQuyHoach_P', 'P', kindP, points.map((p, i) => ({ geometry: { type: 'Point', coordinates: [p[0], p[1]] }, tenDoiTuong: `M${i + 1}`, phanLoai: kindP, ghiChu: note, attrs: { toaDoX: r3(p[1]), toaDoY: r3(p[0]) } }))),
    ...(classes.some((c) => c.cls === 'MocGioiQuyHoach_L' && c.features.length)
      ? []
      : [mk('MocGioiQuyHoach_L', 'L', kindL, [{ geometry: { type: 'MultiLineString', coordinates: area.map((p) => p[0].map((v) => [v[0], v[1]])) }, tenDoiTuong: kindL, phanLoai: kindL, ghiChu: note }])]),
  ];
}
