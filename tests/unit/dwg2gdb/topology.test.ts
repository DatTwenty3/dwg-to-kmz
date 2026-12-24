import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@/lib/cad/types';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { auditTopology, coincidentAreas, fixable, fixTopology, topologyNotes, twinGroups, type TopologyClass } from '@/lib/dwg2gdb/topology';

const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const area = (phanLoai: string, ...rings: number[][][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiPolygon', coordinates: [rings] } });
const line = (phanLoai: string, ...pts: number[][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [pts] } });
const point = (x: number, y: number): GisFeature => ({ tenDoiTuong: null, phanLoai: 'x', ghiChu: null, geometry: { type: 'Point', coordinates: [x, y] } });
const A = (features: GisFeature[]): TopologyClass => ({ cls: 'ChucNangSuDungDat_A', geom: 'A', features });
const L = (features: GisFeature[]): TopologyClass => ({ cls: 'NenDiaHinh_L', geom: 'L', features });
/** A network (roads): ends ≤ 2 m, crossings split. */
const N = (features: GisFeature[]): TopologyClass => ({ cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features });
const polys = (f: GisFeature) => (f.geometry as { coordinates: number[][][][] }).coordinates;
const lines = (f: GisFeature) => (f.geometry as { coordinates: number[][][] }).coordinates;
const len = (f: GisFeature) => lines(f).reduce((t, l) => t + l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0), 0);
const BIG: Vec2[] = [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]];

describe('topology of the written features', () => {
  it('a bow-tie becomes two valid triangles', () => {
    const c = A([area('Đất ở', [[0, 0], [20, 20], [20, 0], [0, 20], [0, 0]])]);
    const s = fixTopology([c], null);
    expect(s.invalid).toBe(1);
    // two separate polygons: one feature each
    expect(c.features).toHaveLength(2);
    expect(multiArea(polys(c.features[0])) + multiArea(polys(c.features[1]))).toBeCloseTo(200, 3);
  });

  it('a smaller parcel of another land use drawn over a bigger one is cut out of it', () => {
    const c = A([area('Đất trồng cây hàng năm khác', box(0, 0, 100, 100)), area('Đất ở', box(40, 40, 60, 60))]);
    const s = fixTopology([c], null);
    expect(s.overlapsCut).toBe(1);
    const big = c.features.find((f) => f.phanLoai !== 'Đất ở')!;
    const small = c.features.find((f) => f.phanLoai === 'Đất ở')!;
    expect(multiArea(polys(big))).toBeCloseTo(10_000 - 400, 3);
    expect(multiArea(polys(small))).toBeCloseTo(400, 3);
  });

  it('a polygon covered all over by smaller ones goes', () => {
    const c = A([area('Đất ở', box(0, 0, 10, 10)), area('Đất lúa', box(0, 0, 5, 10)), area('Đất lúa', box(5, 0, 10, 10))]);
    const s = fixTopology([c], null);
    expect(s.overlapsDropped).toBe(1);
    expect(c.features.map((f) => f.phanLoai)).toEqual(['Đất lúa', 'Đất lúa']);
  });

  it('a thin gap between two parcels goes to the neighbour; a real empty place stays', () => {
    // A frame around two parcels that do not quite meet (0,1 m strip), and a 40 × 40 m pond left empty.
    const c = A([
      area('Khác', box(-10, -10, 120, 20), box(0, 0, 110, 10)),
      area('Đất ở', box(0, 0, 10, 10)),
      area('Đất lúa', box(10.1, 0, 20, 10)),
      area('Đất lúa', box(60, 0, 110, 10)),
    ]);
    const s = fixTopology([c], null);
    expect(s.gaps).toBe(1);
    const total = c.features.reduce((t, f) => t + multiArea(polys(f)), 0);
    expect(total).toBeCloseTo(130 * 30 - 40 * 10, 3);
  });

  it('a small hole inside one parcel (a slip in the hatch) is filled', () => {
    const c = A([area('Đất ở', box(0, 0, 50, 50), box(10, 10, 12, 12))]);
    fixTopology([c], null);
    expect(multiArea(polys(c.features[0]))).toBeCloseTo(2500, 3);
  });

  it('lines and polygons are clipped to the planning boundary; points outside go', () => {
    const ranh: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const roads = L([line('Đường', [-50, 50], [150, 50]), line('Đường', [200, 0], [300, 0]), line('Đường', [0, 10], [0, 90])]);
    const land = A([area('Đất ở', box(80, 80, 120, 120))]);
    const pts: TopologyClass = { cls: 'CongTrinhCapDien_P', geom: 'P', features: [point(50, 50), point(150, 50)] };
    const s = fixTopology([roads, land, pts], ranh);
    expect(roads.features).toHaveLength(2);
    expect(len(roads.features[0])).toBeCloseTo(100, 6);
    expect(len(roads.features[1])).toBeCloseTo(80, 6); // on the boundary itself: kept
    expect(multiArea(polys(land.features[0]))).toBeCloseTo(400, 3);
    expect(pts.features).toHaveLength(1);
    expect(s.outside).toBe(2);
  });

  it('a line lying on a longer line of the same kind loses the shared stretch; other kinds keep theirs', () => {
    const c = L([
      line('Tim đường', [0, 0], [100, 0]),
      line('Tim đường', [20, 0.01], [50, 0.01]), // all on the longer one
      line('Tim đường', [80, 0], [130, 0]), // shares 20 m
      line('Mép đường', [0, 0], [100, 0]), // same place, another kind
    ]);
    const s = fixTopology([c], BIG);
    expect(s.linesDropped).toBe(1);
    expect(s.linesTrimmed).toBe(1);
    expect(c.features).toHaveLength(3);
    const trimmed = c.features.find((f) => lines(f)[0][0][0] >= 99)!;
    expect(len(trimmed)).toBeCloseTo(30, 6);
    expect(c.features.filter((f) => f.phanLoai === 'Mép đường')).toHaveLength(1);
  });

  it('an end stopping short of a line is put on it; an end running just past is cut back', () => {
    const c = L([
      line('Đường', [0, 0], [100, 0]),
      line('Đường', [50, 50], [50, 0.6]), // 0,6 m short
      line('Đường', [70, 50], [70, -0.4]), // 0,4 m past
      line('Đường', [90, 50], [90, 5]), // a real dead end
    ]);
    const s = fixTopology([c], BIG);
    expect(s.snapped).toBe(1);
    expect(s.cutBack).toBe(1);
    const end = (i: number) => lines(c.features[i])[0].at(-1)!;
    expect(end(1)[1]).toBeCloseTo(0, 9);
    expect(end(2)[1]).toBeCloseTo(0, 9);
    expect(end(3)[1]).toBe(5);
  });

  it('two ends stopping 0,5 m from each other meet (they do not trade places)', () => {
    const c = L([line('Đường dây', [0, 0], [50, 0]), line('Đường dây', [50.5, 0], [100, 0])]);
    const s = fixTopology([c], BIG);
    expect(s.snapped + s.joined).toBe(1);
    expect(lines(c.features[0])[0].at(-1)).toEqual(lines(c.features[1])[0][0]);
  });

  it('a short line stopping short of another is put on it too', () => {
    const c = L([line('Đường', [0, 0], [100, 0]), line('Đường', [50, 1.5], [50, 0.5])]);
    fixTopology([c], BIG);
    expect(lines(c.features[1])[0].at(-1)![1]).toBeCloseTo(0, 9);
  });

  it('the strokes of a symbol are not bent onto each other', () => {
    // chevrons along a power line: 2 m strokes 0,8 m apart
    const c = L([line('Đường dây', [0, 0], [2, 0]), line('Đường dây', [2.8, -1], [2.8, 1])]);
    fixTopology([c], BIG);
    expect(lines(c.features[0])[0].at(-1)).toEqual([2, 0]);
  });

  it('a network end 1,5 m short of its network is connected (2 m for networks, 1 m elsewhere)', () => {
    const make = () => [line('Ống', [0, 0], [100, 0]), line('Ống', [50, 50], [50, 1.5])];
    const net = N(make());
    fixTopology([net], BIG);
    expect(lines(net.features[1])[0].at(-1)![1]).toBeCloseTo(0, 9);
    const other = L(make());
    fixTopology([other], BIG);
    expect(lines(other.features[1])[0].at(-1)![1]).toBe(1.5);
  });

  it('two pieces of one pipe overlapping side by side a few cm apart are joined end to end', () => {
    // Bình Phú cấp nước 126/127: the first runs 7,5 m past where the second starts, 8 cm beside it.
    const c = N([line('Ống', [0, 0], [107.5, 0]), line('Ống', [100, 0.08], [200, 0.08]), line('Ống', [0, 500], [10, 500])]);
    const s = fixTopology([c], BIG);
    expect(s.joined).toBe(1);
    const a = lines(c.features[0])[0];
    const b = lines(c.features[1])[0];
    expect(a.at(-1)).toEqual(b[0]);
    expect(a.at(-1)![0]).toBeCloseTo(100, 6);
    expect(auditTopology([c], [[box(-1000, -1000, 1000, 1000)]]).filter(fixable)).toEqual([]);
  });

  it('road centre lines crossing are split at the crossing', () => {
    const c = N([line('Đường', [0, 0], [100, 0]), line('Đường', [50, -50], [50, 50])]);
    expect(auditTopology([c], [[box(-1000, -1000, 1000, 1000)]])[0].crossings).toBe(1);
    const s = fixTopology([c], BIG);
    expect(s.crossingsSplit).toBe(2);
    expect(c.features).toHaveLength(4);
    for (const f of c.features) expect(lines(f)[0].some((p) => p[0] === 50 && p[1] === 0)).toBe(true);
    expect(auditTopology([c], [[box(-1000, -1000, 1000, 1000)]]).filter(fixable)).toEqual([]);
  });

  it('a sliver goes to the neighbour sharing its longest edge; a lone crumb under 0,5 m² is dropped', () => {
    const c = A([
      area('Đất ở', box(0, 0, 100, 100)),
      area('Đất lúa', box(100, 0, 200, 100)),
      area('Đất ở', box(200, 0, 200.2, 60)), // 20 cm × 60 m strip against the second
      area('Đất ở', box(400, 400, 400.5, 400.5)), // 0,25 m² alone
    ]);
    const s = fixTopology([c], null);
    expect(s.slivers).toBe(2);
    expect(c.features).toHaveLength(2);
    expect(multiArea(polys(c.features[1]))).toBeCloseTo(10012, 3);
  });

  it('a feature of separate polygons becomes one feature per polygon, the biggest first', () => {
    const f = area('Đất ở', box(0, 0, 10, 10));
    (f.geometry as { coordinates: number[][][][] }).coordinates.push([box(50, 50, 70, 70)]);
    const c = A([f]);
    expect(auditTopology([c])[0].multipart).toBe(1);
    const s = fixTopology([c], null);
    expect(s.partsSplit).toBe(1);
    expect(c.features.map((x) => multiArea(polys(x)))).toEqual([400, 100]);
  });

  it('a ring touching itself at a vertex is split before writing, as GEOS would (Đôn Châu: a 0,3 m² loop)', () => {
    // One ring: a 20 × 20 square and a 6 × 6 square hanging off its corner (20, 20), drawn as one ring through it.
    const f = area('Đất ở', [[0, 0], [20, 0], [20, 20], [26, 20], [26, 26], [20, 26], [20, 20], [0, 20], [0, 0]]);
    const c = A([f]);
    fixTopology([c], null);
    expect(c.features.map((x) => multiArea(polys(x)))).toEqual([400, 36]);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });

  it('a road split at its crossings keeps every piece, however short', () => {
    // Three roads crossing near one another: a piece of 0,6 m between two crossings is no duplicate (snapping on lines
    // 2,5 m apart would join them).
    const c: TopologyClass = { cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features: [
      { tenDoiTuong: null, phanLoai: 'Tim đường', ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [100, 0]]] } },
      { tenDoiTuong: null, phanLoai: 'Tim đường', ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [[[50, -50], [50, 50]]] } },
      { tenDoiTuong: null, phanLoai: 'Tim đường', ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [[[50.6, -50], [50.6, 50]]] } },
    ] };
    const total = (fs: GisFeature[]) => fs.reduce((t, f) => t + (f.geometry as { coordinates: number[][][] }).coordinates.reduce((u, l) => u + l.reduce((v, p, i) => (i ? v + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : v), 0), 0), 0);
    fixTopology([c], null);
    expect(c.features).toHaveLength(7);
    expect(total(c.features)).toBeCloseTo(300, 2);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });

  it('vertices under 1 cm apart and 3 cm jags go, on both sides of a shared edge; a junction stays', () => {
    // Two parcels sharing the edge x = 100 that has a vertex 5 mm off at y = 50 next to one 3 cm further (a jag), and a
    // vertex doubled 4 mm apart on the outer edge of the first.
    const left = area('Đất ở', [[0, 0], [100, 0], [100, 50], [100.003, 50.03], [100, 100], [0, 100], [0, 50.004], [0, 50], [0, 0]]);
    const right = area('Đất lúa', [[100, 0], [200, 0], [200, 100], [100, 100], [100.003, 50.03], [100, 50], [100, 0]]);
    const c = A([left, right]);
    expect(auditTopology([c])[0].jags).toBeGreaterThan(0);
    const s = fixTopology([c], null);
    expect(s.jags).toBeGreaterThanOrEqual(2);
    const n = (f: GisFeature) => polys(f)[0][0].length;
    expect(n(c.features[0])).toBeLessThan(9);
    // both lost the same vertex: no gap, no overlap
    expect(multiArea(polys(c.features[0])) + multiArea(polys(c.features[1]))).toBeCloseTo(20000, 2);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });

  it('polygons come out on the storage grid of the geodatabase', () => {
    const c = A([area('Đất ở', box(557189.08512345, 1089417.42698765, 557289.1, 1089517.4))]);
    fixTopology([c], null);
    for (const [x, y] of polys(c.features[0])[0][0]) {
      expect(Math.abs((x + 5122600) * 10000 - Math.round((x + 5122600) * 10000))).toBeLessThan(1e-3);
      expect(Math.abs((y + 10001100) * 10000 - Math.round((y + 10001100) * 10000))).toBeLessThan(1e-3);
    }
  });

  it('a line running 0,7 m past where another ends on it (a T) is cut back; a ring open by 1 mm has no ends', () => {
    const c = L([
      line('Bờ', [0, 0], [100, 0]),
      line('Bờ', [50, 50], [50, 0]), // ends on the first
      line('Bờ', [0, 20], [100.7, 20]), // runs 0,7 m past the T made by…
      line('Bờ', [100, 60], [100, 20]), // …this one ending on it
      line('Bờ', [200, 0], [210, 0], [210, 10], [200, 10], [200, 0.001]), // closed to 1 mm
      line('Bờ', [200.5, -0.5], [200.5, -50]), // 0,5 m from that ring's "ends"
    ]);
    const s = fixTopology([c], BIG);
    expect(s.cutBack).toBe(1);
    expect(lines(c.features[2])[0].at(-1)![0]).toBeCloseTo(100, 9);
    expect(lines(c.features[4])[0][0]).toEqual([200, 0]);
  });

  it('a line drawn back over itself has the tail before its own vertex cut, whatever the last digit', () => {
    // A bridge outline (Đôn Châu): starts 0,58 m before a vertex it comes back to later, then runs over itself.
    for (const noise of [0, 4e-10, -4e-10]) {
      const v: number[] = [597349.645 + noise, 1072190.887 - noise];
      const l = line('Cầu', [597349.165, 1072191.219], v, [597368.44, 1072199.407], [597369.696, 1072196.638], [597350.9, 1072188.118], [597349.645, 1072190.887], [597368.44, 1072199.407]);
      const c = L([l, line('Cầu', [597000, 1072000], [597000, 1071900])]);
      const s = fixTopology([c], null);
      expect(s.cutBack).toBe(1);
      expect(auditTopology([c])).toEqual([]);
    }
  });

  it('a short line ending at the centre of a small circle (a pin symbol) is left as it is', () => {
    const circle = Array.from({ length: 13 }, (_, k) => [0.6 * Math.cos(((k + 0.5) / 12) * 2 * Math.PI), 0.6 * Math.sin(((k + 0.5) / 12) * 2 * Math.PI)]);
    const c = L([line('Bờ', ...circle), line('Bờ', [0, 5.3], [0, 0])]);
    const s = fixTopology([c], null);
    expect(s.snapped + s.cutBack).toBe(0);
    expect(auditTopology([c])).toEqual([]);
  });

  it('the 2 m bars of a "+" symbol are not cut back to nothing', () => {
    const c = L([line('Bờ', [0, 1], [2, 1]), line('Bờ', [1, 0], [1, 2])]);
    const s = fixTopology([c], BIG);
    expect(s.cutBack + s.snapped).toBe(0);
    expect(auditTopology([c])).toEqual([]);
  });

  it('an end whose last segment carries the end of another line (a T) is not swung onto a third line', () => {
    // b ends on a; a runs 3 m past the junction and stops 0,6 m beside b: pulling a's end onto b would move the
    // segment b ends on, and the two would chase each other on every run.
    const a = line('Điện', [0, 0], [900, 330]);
    const bStart: number[] = [3, 1.1];
    const b = line('Điện', bStart, [-900, -535]);
    const c = L([a, b]);
    fixTopology([c], BIG);
    expect(auditTopology([c])).toEqual([]);
  });

  it('a 2 mm needle out and back (it would cross itself once rounded on writing) is taken off', () => {
    // Long Hiệp QuyHoach OBJECTID 231: …→ 591333.2068 → 591333.2090 (2 mm out) → 591333.2066 (0,2 mm from where it left) →…
    const x = 591333.2068;
    const y = 1074144.2378;
    const ring = [[x - 10, y - 10], [x, y], [x + 0.0022, y + 0.0022], [x - 0.0002, y - 0.0002], [x + 10, y - 10], [x, y - 20], [x - 10, y - 10]];
    const c = A([area('Đất ở', ring)]);
    fixTopology([c], null);
    const out = polys(c.features[0]);
    expect(out).toHaveLength(1);
    expect(out[0][0].length).toBeLessThanOrEqual(5); // the 3 needle vertices are now (at most) one
    expect(multiArea(out)).toBeCloseTo(200, 2);
  });

  it('two lines ending side by side 2 cm apart are left as they are (not pulled onto each other on every run)', () => {
    const c = L([line('Bờ', [0, 0], [100, 0]), line('Bờ', [98, 0.02], [200, 0.02])]);
    fixTopology([c], BIG);
    const again = fixTopology([c], BIG);
    expect(again.snapped + again.cutBack + again.linesTrimmed + again.linesDropped).toBe(0);
  });

  it('once fixed, the check after writing finds nothing left', () => {
    const ranh: Vec2[] = [[0, 0], [500, 0], [500, 500], [0, 500]];
    const land = A([
      area('Đất ở', box(10, 10, 110, 110)),
      area('Đất lúa', box(100, 10, 210, 110)),
      area('Đất lúa', box(210.4, 10, 300, 110)),
      area('Đất ở', box(10, 109.7, 300, 200)),
      area('Đất lúa', box(450, 450, 600, 600)),
      area('Đất ở', box(50, 50, 60, 60)),
    ]);
    const roads = L([
      line('Đường', [0, 300], [500, 300]),
      line('Đường', [100, 300], [200, 300]),
      line('Đường', [250, 450], [250, 300.6]),
      line('Đường', [350, 450], [350, 299.5]),
      line('Đường', [400, 400], [600, 400]),
    ]);
    fixTopology([land, roads], ranh);
    expect(auditTopology([land, roads], [[[...ranh.map((p) => [...p]), [...ranh[0]]]]]).filter(fixable)).toEqual([]);
  });

  it('the planning boundary drawn on a land-use layer is not a parcel', () => {
    const ranh: Vec2[] = [[0, 0], [2000, 0], [2000, 2000], [0, 2000]];
    const c = A([area('Đất trồng lúa', box(0.2, 0, 2000, 1999.9)), area('Đất ở', box(100, 100, 200, 200))]);
    const s = fixTopology([c], ranh);
    expect(s.boundaryCopies).toBe(1);
    expect(c.features.map((f) => f.phanLoai)).toEqual(['Đất ở']);
  });

  it('a detailed plan of one parcel keeps that parcel although it is the boundary', () => {
    const ranh: Vec2[] = [[0, 0], [700, 0], [700, 700], [0, 700]];
    const c = A([area('Đất công nghiệp', box(0, 0, 700, 700)), area('Đất cây xanh', box(100, 100, 150, 150))]);
    const s = fixTopology([c], ranh);
    expect(s.boundaryCopies).toBe(0);
    expect(Object.fromEntries(c.features.map((f) => [f.phanLoai, multiArea(polys(f))]))).toEqual({ 'Đất công nghiệp': 490_000 - 2500, 'Đất cây xanh': 2500 });
  });

  it('two planning zones both count, a boundary written twice is one', () => {
    const R = (...features: GisFeature[]): TopologyClass => ({ cls: 'RanhGioiQuyHoach_A', geom: 'A', features });
    const ranh = R(area('Ranh', box(0, 0, 1000, 1000)), area('Ranh', box(0, 0, 1000, 1000.0001)), area('Ranh', box(3000, 0, 3900, 1000)));
    const c = A([area('Đất ở', box(100, 100, 200, 200)), area('Đất công nghiệp', box(3100, 100, 3800, 900)), area('Đất ở', box(2000, 0, 2100, 100))]);
    const s = fixTopology([ranh, c], null);
    expect(ranh.features).toHaveLength(2);
    expect(s).toMatchObject({ boundaryTwice: 1, outside: 1 });
    expect(c.features.map((f) => f.phanLoai)).toEqual(['Đất ở', 'Đất công nghiệp']);
    expect(topologyNotes(s).join()).toMatch(/Bỏ 1 dòng ranh quy hoạch ghi trùng/);
  });

  it('a land-use class emptied by the fix is told', () => {
    const c = A([area('Đất ở', box(5000, 0, 5100, 100))]);
    expect(topologyNotes(fixTopology([c], BIG)).join()).toMatch(/ChucNangSuDungDat_A: không còn đối tượng nào/);
  });

  it('a line loses its edges under 5 cm, corners too, but not a node another line uses', () => {
    const c = L([line('Đường', [0, 0], [10, 0], [10, 0.03], [20, 5]), line('Khác', [100, 0], [110, 0], [110, 0.03], [120, 5]), line('Khác nữa', [110, 0], [110, -20])]);
    expect(auditTopology([{ ...c }], null)[0].jags).toBeGreaterThan(0);
    fixTopology([c], null);
    expect(lines(c.features[0])[0]).toHaveLength(3);
    expect(lines(c.features[1])[0]).toEqual([[100, 0], [110, 0], [120, 5]]);
    expect(auditTopology([c], null).filter((a) => a.jags || a.left)).toEqual([]);
  });

  it('two network lines ending 2 cm beside each other settle in one run (An Trường: a stub added and dropped on every run)', () => {
    const c: TopologyClass = { cls: 'MangLuoiCapNuoc_L', geom: 'L', features: [line('Ống', [182.5356, 349.6062], [104.7886, 179.0692], [-1.8444, -3.0108]), line('Ống', [-0.0605, 0.0354], [-0.0824, 0.0482], [-91.2134, -158.1328], [-250.9784, -435.9748])] };
    fixTopology([c], null);
    const again = fixTopology([c], null);
    expect(again).toMatchObject({ jags: 0, snapped: 0, cutBack: 0 });
    expect(auditTopology([c], null).filter(fixable)).toEqual([]);
  });

  it('the open land is listed place by place, the biggest first', () => {
    const land = A([area('Đất ở', box(0, 0, 400, 1000)), area('Đất ở', box(430, 0, 900, 1000)), area('Đất ở', box(900, 0, 1000, 300))]);
    const a = auditTopology([land], [[box(0, 0, 1000, 1000)]]).find((x) => x.uncoveredM2)!;
    expect(a).toMatchObject({ uncoveredM2: 100_000, openPlaces: 2 });
    expect(a.spots!.uncovered!.map((p) => p.at)).toEqual([[950, 650], [415, 500]]);
  });

  it('vertices closer than 1 mm are merged', () => {
    const c = L([line('Đường', [0, 0], [10, 0], [10.0004, 0], [20, 0])]);
    fixTopology([c], null);
    expect(lines(c.features[0])[0]).toHaveLength(3);
  });

  // hosoquyhoach.gis.vn rules met by Bình Phú (12/2026)
  it('a parcel meeting two neighbours at a T gets the junction as a vertex: no sliver of overlap once rounded', () => {
    // A's right edge has no vertex where B and C meet (10,0003; 5): rounded on writing, A and B overlap by a hair.
    const c = A([area('Đất ở', box(0, 0, 10, 10)), area('Đất lúa', box(10.0003, 0, 20, 5.0002)), area('Đất lúa', box(10.0003, 5.0002, 20, 10))]);
    fixTopology([c], null);
    const a = polys(c.features.find((f) => f.phanLoai === 'Đất ở')!)[0][0];
    expect(a.some((p) => Math.abs(p[0] - 10) < 0.001 && Math.abs(p[1] - 5) < 0.001)).toBe(true);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });

  it('a pipe stopping 2,4 cm short, with a branch ending on its last stretch, is extended (not swung off the branch)', () => {
    const W = (features: GisFeature[]): TopologyClass => ({ cls: 'MangLuoiCapNuoc_L', geom: 'L', features });
    const c = W([line('Ống', [0, 0], [100, 0]), line('Ống', [90, 30], [90, 0]), line('Ống', [100.024, -50], [100.024, 50])]);
    fixTopology([c], BIG);
    const a = lines(c.features[0])[0];
    expect(Math.abs(a.at(-1)![0] - 100.024)).toBeLessThan(0.002);
    expect(lines(c.features[1])[0].at(-1)).toEqual([90, 0]);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });

  it('a short pipe running 0,3 m past the main is cut back; the same stroke of a non-network is left', () => {
    const W = (features: GisFeature[]): TopologyClass => ({ cls: 'MangLuoiCapNuoc_L', geom: 'L', features });
    const c = W([line('Ống', [0, 0], [100, 0]), line('Ống', [50, 5], [50, -0.3])]);
    fixTopology([c], BIG);
    expect(lines(c.features[1])[0].at(-1)![1]).toBeCloseTo(0, 6);
    const d = L([line('Bờ', [0, 0], [100, 0]), line('Bờ', [50, 5], [50, -0.3])]);
    fixTopology([d], BIG);
    expect(lines(d.features[1])[0].at(-1)![1]).toBeCloseTo(-0.3, 6);
  });

  it('a road crossing another at an inner vertex of that other road is split there', () => {
    const c = N([line('Tim đường', [0, 0], [100, 0]), line('Tim đường', [50, -50], [50, 0], [55, 50])]);
    fixTopology([c], null);
    // the first road is split at the vertex; the second, passing through its own vertex, is met there by two ends
    expect(c.features).toHaveLength(3);
    expect(c.features.filter((f) => lines(f)[0].some((p) => p[0] === 50 && p[1] === 0))).toHaveLength(3);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });

  it('a parcel lying on the road surface is cut along it; the road is not filled back as a gap', () => {
    const ranh: Vec2[] = [[-100, -100], [200, -100], [200, 200], [-100, 200]];
    const road: TopologyClass = { cls: 'MangLuoiGiaoThongDuongBo_A', geom: 'A', features: [area('Mặt đường', box(40, -10, 60, 110))] };
    const land = A([area('Đất ở', box(0, 0, 100, 100))]);
    const R = [[[...ranh.map((p) => [...p]), [...ranh[0]]]]];
    expect(auditTopology([road, land], R).find((x) => x.cls === land.cls)?.landOverRoad).toBe(1);
    const s = fixTopology([road, land], ranh);
    expect(s.landRoadCut).toBe(1);
    // The two sides, one feature each, and the road itself as road land (its whole surface, 20 × 120 m).
    expect(land.features.map((f) => [f.phanLoai, Math.round(multiArea(polys(f)))])).toEqual([['Đất ở', 4000], ['Đất ở', 4000], ['Đất giao thông', 2400]]);
    expect(auditTopology([road, land], R).filter(fixable)).toEqual([]);
  });

  it('a road surface that is a parcel of another use over again goes, the parcel stays (Long Hiệp: commercial areas on layer "DUONG NHUA")', () => {
    const ranh: Vec2[] = [[-100, -100], [300, -100], [300, 300], [-100, 300]];
    const road: TopologyClass = { cls: 'MangLuoiGiaoThongDuongBo_A', geom: 'A', features: [area('Lòng đường', box(0, 0, 100, 100)), area('Lòng đường', box(120, 0, 140, 100))] };
    const land = A([area('Đất xây dựng các chức năng khác', box(0, 0, 100, 101)), area('Đất giao thông', box(120, 0, 140, 100))]);
    const s = fixTopology([road, land], ranh);
    expect(s.roadCopies).toBe(1);
    // The parcel is whole; road land stays under the road surface.
    expect(land.features.map((f) => [f.phanLoai, Math.round(multiArea(polys(f)))])).toEqual([['Đất xây dựng các chức năng khác', 10100], ['Đất giao thông', 2000]]);
    expect(road.features.map((f) => Math.round(multiArea(polys(f))))).toEqual([2000]);
  });

  it('the road between two red lines the drawing leaves unhatched becomes road land; a canal beside it does not (Đôn Châu)', () => {
    const ranh: Vec2[] = [[0, 0], [400, 0], [400, 200], [0, 200]];
    // Parcels to y = 80 and from y = 160: the road is y 80…100 (red lines), the canal y 100…160.
    const land = A([area('Đất ở', box(0, 0, 400, 80)), area('Đất trồng lúa', box(0, 160, 400, 200))]);
    const L = (cls: string, features: GisFeature[]): TopologyClass => ({ cls, geom: 'L', features });
    const centre = L('MangLuoiGiaoThongDuongBo_L', [line('Tim đường', [0, 90], [400, 90])]);
    const red = L('ChiGioiDuongDo_L', [line('Chỉ giới', [0, 80], [400, 80]), line('Chỉ giới', [0, 100], [400, 100])]);
    const s = fixTopology([land, centre, red], ranh);
    expect(s.roadLandM2).toBeCloseTo(8000, 0);
    const added = land.features.filter((f) => f.phanLoai === 'Đất giao thông');
    expect(added.map((f) => Math.round(multiArea(polys(f))))).toEqual([8000]);
    // Once: nothing is added the second time. Without red lines nothing is.
    expect(fixTopology([land, centre, red], ranh).roadLand).toBe(0);
    const bare = A([area('Đất ở', box(0, 0, 400, 80))]);
    expect(fixTopology([bare, centre], ranh).roadLand).toBe(0);
  });

  describe('one region with two land uses', () => {
    const twin = (extra: object = {}) => [area('Đất ở', box(0, 0, 100, 100)), { ...area('Đất nghĩa trang', box(0, 0, 100, 100)), ...extra }, area('Đất ở', box(200, 0, 400, 100))];
    const sums = (c: TopologyClass) => Object.fromEntries([...new Set(c.features.map((f) => f.phanLoai))].sort().map((k) => [k, Math.round(c.features.filter((f) => f.phanLoai === k).reduce((t, f) => t + multiArea(polys(f)), 0))]));

    it('the rarer kind stays whatever the row order, and the note says which went', () => {
      for (const fs of [twin(), twin().reverse()]) {
        const c = A(fs);
        const s = fixTopology([c], BIG);
        expect(sums(c)).toEqual({ 'Đất nghĩa trang': 10000, 'Đất ở': 20000 });
        expect(topologyNotes(s).join(' | ')).toContain('1 chỗ có hai vùng trùng khít khác loại (1 ha) — giữ "Đất nghĩa trang", bỏ "Đất ở"');
      }
    });

    it("the user's choice comes first, a hatch before an outline, road land last", () => {
      const chosen = A(twin());
      fixTopology([chosen], BIG, undefined, (cls, a, b) => (cls === 'ChucNangSuDungDat_A' && [a, b].includes('Đất nghĩa trang') ? 'Đất ở' : null));
      expect(sums(chosen)).toEqual({ 'Đất ở': 30000 });
      const drawn = A([{ ...area('Đất ở', box(0, 0, 100, 100)), evidence: 1 }, { ...area('Đất nghĩa trang', box(0, 0, 100, 100)), evidence: 0 }]);
      fixTopology([drawn], BIG);
      expect(sums(drawn)).toEqual({ 'Đất ở': 10000 });
      const road = A([area('Đất ở', box(0, 0, 100, 100)), area('Đất giao thông', box(0, 0, 100, 100)), area('Đất ở', box(200, 0, 400, 100))]);
      fixTopology([road], BIG);
      expect(sums(road)).toEqual({ 'Đất ở': 30000 });
    });

    it('nearly the same outline (≥ 95 %) counts, a smaller parcel inside a bigger one does not', () => {
      expect(coincidentAreas([area('a', box(0, 0, 100, 100)), area('b', box(0, 0, 100, 97))])).toHaveLength(1);
      expect(coincidentAreas([area('a', box(0, 0, 100, 100)), area('b', box(0, 0, 100, 90))])).toHaveLength(0);
      expect(coincidentAreas([area('a', box(0, 0, 100, 100)), area('a', box(0, 0, 100, 100))])).toHaveLength(0);
    });

    it('a parcel written twice is one place; the dropped twin is one more source of the kept one', () => {
      const c = A([{ ...area('Đất ở', box(0, 0, 100, 100)), refs: [[['f1', 1]]] }, { ...area('Đất công cộng', box(0, 0, 100, 100)), refs: [[['f1', 2]]] }, area('Đất công cộng', box(0, 0, 100, 100)), area('Đất ở', box(200, 0, 500, 100))]);
      const s = fixTopology([c], BIG);
      expect(twinGroups(s.twins)).toMatchObject([{ keep: 'Đất công cộng', drop: 'Đất ở', regions: 1, m2: 10000 }]);
      expect(sums(c)).toEqual({ 'Đất công cộng': 10000, 'Đất ở': 30000 });
      expect(c.features.find((f) => f.phanLoai === 'Đất công cộng')!.refs).toEqual([[['f1', 2]], [['f1', 1]]]);
    });
  });

  it("a class of the office's own keeps its many-part features whole; one of the template is one feature per polygon", () => {
    const tree = (): GisFeature => ({ ...area('Cây', box(0, 0, 2, 2)), geometry: { type: 'MultiPolygon', coordinates: [[box(0, 0, 2, 2)], [box(3, 0, 5, 2)]] } });
    const own: TopologyClass = { cls: 'PhuBeMat_A', geom: 'A', features: [tree()] };
    expect(fixTopology([own], null).partsSplit).toBe(0);
    expect(own.features).toHaveLength(1);
    expect(auditTopology([own]).filter(fixable)).toEqual([]);
    const land = A([tree()]);
    fixTopology([land], null);
    expect(land.features).toHaveLength(2);
  });

  it('an area without polygons is dropped, not a crash', () => {
    const c = A([{ ...area('Đất ở', box(0, 0, 1, 1)), geometry: { type: 'MultiPolygon', coordinates: [] } }, area('Đất ở', box(0, 0, 50, 50))]);
    fixTopology([c], BIG);
    expect(c.features).toHaveLength(1);
  });

  it('a pipe ending 0,49 m beside another it runs along is joined to it by a stub (Bình Phú QuyHoach cấp nước 27/9)', () => {
    const W = (features: GisFeature[]): TopologyClass => ({ cls: 'MangLuoiCapNuoc_L', geom: 'L', features });
    const c = W([line('Ống', [0, 0], [0, 100]), line('Ống', [0.49, 3.4], [2, -300])]);
    fixTopology([c], BIG);
    const e = lines(c.features[1])[0][0];
    expect(Math.abs(e[0])).toBeLessThan(0.01);
    expect(fixTopology([c], BIG).snapped).toBe(0);
  });

  it('two holes merged to touch at two vertices cut off a piece of the polygon: it becomes a feature of its own (Long Hiệp)', () => {
    // L-shaped holes 3 mm apart at two corners: once their vertices are merged, the 11 × 11 m square between them is
    // cut off from the rest — GEOS would split it into a second part on writing.
    const h1 = [[30, 30], [30, 42], [31, 42], [31, 31], [42, 31], [42, 30], [30, 30]];
    const h2 = [[42.003, 31], [42, 42], [31, 42.003], [31, 43], [43, 43], [43, 31], [42.003, 31]];
    const c = A([area('Kênh', box(0, 0, 100, 100), h1, h2), area('Đất ở', h1), area('Đất ở', h2)]);
    fixTopology([c], null);
    expect(c.features.every((f) => polys(f).length === 1)).toBe(true);
    // the canal, the two houses, and the square cut off (121 m², no sliver: kept as a feature of its own)
    expect(c.features).toHaveLength(4);
    expect(c.features.reduce((t, f) => t + multiArea(polys(f)), 0)).toBeCloseTo(10_000, 1);
    expect(auditTopology([c]).filter(fixable)).toEqual([]);
  });
});
