import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@/lib/cad/types';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { auditTopology, fixTopology, type TopologyClass } from '@/lib/dwg2gdb/topology';

const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const area = (phanLoai: string, ...rings: number[][][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiPolygon', coordinates: [rings] } });
const line = (phanLoai: string, ...pts: number[][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [pts] } });
const point = (x: number, y: number): GisFeature => ({ tenDoiTuong: null, phanLoai: 'x', ghiChu: null, geometry: { type: 'Point', coordinates: [x, y] } });
const A = (features: GisFeature[]): TopologyClass => ({ cls: 'ChucNangSuDungDat_A', geom: 'A', features });
const L = (features: GisFeature[]): TopologyClass => ({ cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features });
const polys = (f: GisFeature) => (f.geometry as { coordinates: number[][][][] }).coordinates;
const lines = (f: GisFeature) => (f.geometry as { coordinates: number[][][] }).coordinates;
const len = (f: GisFeature) => lines(f).reduce((t, l) => t + l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0), 0);
const BIG: Vec2[] = [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000]];

describe('topology of the written features', () => {
  it('a bow-tie becomes two valid triangles', () => {
    const c = A([area('Đất ở', [[0, 0], [20, 20], [20, 0], [0, 20], [0, 0]])]);
    const s = fixTopology([c], null);
    expect(s.invalid).toBe(1);
    expect(polys(c.features[0])).toHaveLength(2);
    expect(multiArea(polys(c.features[0]))).toBeCloseTo(200, 3);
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
    expect(s.snapped).toBe(1);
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
    expect(auditTopology([land, roads], [[[...ranh.map((p) => [...p]), [...ranh[0]]]]])).toEqual([]);
  });

  it('the planning boundary drawn on a land-use layer is not a parcel', () => {
    const ranh: Vec2[] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
    const c = A([area('Đất trồng lúa', box(0.2, 0, 1000, 999.9)), area('Đất ở', box(100, 100, 200, 200))]);
    const s = fixTopology([c], ranh);
    expect(s.boundaryCopies).toBe(1);
    expect(c.features.map((f) => f.phanLoai)).toEqual(['Đất ở']);
  });

  it('vertices closer than 1 mm are merged', () => {
    const c = L([line('Đường', [0, 0], [10, 0], [10.0004, 0], [20, 0])]);
    fixTopology([c], null);
    expect(lines(c.features[0])[0]).toHaveLength(3);
  });
});
