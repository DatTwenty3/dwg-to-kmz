// What fixTopology must never lose or hide (survey of 24/12/2026: TOPO-02, TOPO-03, TOPO-07).
import { describe, expect, it } from 'vitest';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { auditNote, auditTopology, manualText, fixTopology, topologyNotes, type TopologyClass } from '@/lib/dwg2gdb/topology';

const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const area = (phanLoai: string, ...rings: number[][][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiPolygon', coordinates: [rings] } });
const line = (phanLoai: string, ...pts: number[][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [pts] } });
const total = (c: TopologyClass) => c.features.reduce((t, f) => t + multiArea((f.geometry as { coordinates: number[][][][] }).coordinates), 0);
const len = (c: TopologyClass) =>
  c.features.reduce((t, f) => t + (f.geometry as { coordinates: number[][][] }).coordinates.reduce((u, l) => u + l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0), 0), 0);

describe('strips side by side', () => {
  it('two thin strips, each the longest neighbour of the other, do not both vanish', () => {
    const c: TopologyClass = { cls: 'MangLuoiGiaoThongDuongBo_A', geom: 'A', features: [area('Lòng đường', box(0, 0, 100, 0.4)), area('Lòng đường', box(0, 0.4, 100, 0.9))] };
    fixTopology([c], null);
    expect(total(c)).toBeCloseTo(90, 2);
  });
  it('a chain of strips next to a parcel all end in the parcel', () => {
    const c: TopologyClass = {
      cls: 'ChucNangSuDungDat_A',
      geom: 'A',
      features: [area('Đất ở', box(0, 0, 100, 50)), area('Đất lúa', box(0, 50, 100, 50.3)), area('Đất màu', box(0, 50.3, 100, 50.7)), area('Đất vườn', box(0, 50.7, 100, 51.2))],
    };
    fixTopology([c], null);
    expect(total(c)).toBeCloseTo(5120, 1);
  });
});

describe('ends drawn side by side', () => {
  const water = (...features: GisFeature[]): TopologyClass => ({ cls: 'MangLuoiCapNuoc_L', geom: 'L', features });
  it('an overlap of a few metres is one line drawn in two pieces', () => {
    const c = water(line('Ống', [0, 0], [100, 0]), line('Ống', [93, 0.1], [200, 0.1]));
    fixTopology([c], null);
    expect(len(c)).toBeCloseTo(200, 0);
  });
  it('two pipes beside each other for 300 m stay two pipes', () => {
    const c = water(line('Ống', [0, 0], [500, 0]), line('Ống', [200, 0.4], [900, 0.4]));
    fixTopology([c], null);
    expect(len(c)).toBeGreaterThan(1190);
  });
  it('pipes of two kinds are not joined into one; a road goes on into a road of another name', () => {
    const c = water(line('Ống D100', [0, 0], [100, 0]), line('Ống D200', [95, 0.4], [200, 0.4]));
    fixTopology([c], null);
    expect(len(c)).toBeGreaterThan(203);
    const r: TopologyClass = { cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features: [line('Tim đường', [0, 0], [100, 0]), line('Đường tỉnh', [95, 0.4], [200, 0.4])] };
    fixTopology([r], null);
    expect(len(r)).toBeLessThan(203);
  });
});

describe('a class too big for the slow steps', () => {
  // 80 001 short lines on a grid, none touching: nothing to fix, but nothing was looked at either.
  const big: TopologyClass = { cls: 'NenDiaHinh_L', geom: 'L', features: Array.from({ length: 80_001 }, (_, i) => line('Bờ', [(i % 300) * 10, Math.floor(i / 300) * 10], [(i % 300) * 10 + 5, Math.floor(i / 300) * 10])) };
  it('is named in the notes of the fix and of the check, never called clean', () => {
    const s = fixTopology([big], null);
    expect(topologyNotes(s).join(' | ')).toMatch(/NenDiaHinh_L: 80\.001 đối tượng, quá lớn nên CHƯA sửa/);
    const found = auditTopology([big], null);
    expect(found).toEqual([expect.objectContaining({ cls: 'NenDiaHinh_L', unchecked: 80_001 })]);
    expect(auditNote('NenDiaHinh', found)).toMatch(/CHƯA kiểm hết.*NenDiaHinh_L \(80\.001 đối tượng\)/);
  }, 60_000);
});

describe('what does not cover the ground', () => {
  it('the yard of a house and the alley between two stay; a gap of the land use is still filled', () => {
    const houses = (): GisFeature[] => [area('Nhà', box(0, 0, 14, 14), box(4, 4, 10, 10)), area('Nhà', box(20, 0, 30, 40)), area('Nhà', box(31.5, 0, 40, 40)), area('Nhà', box(20, 40, 40, 45)), area('Nhà', box(20, -5, 40, 0))];
    const b: TopologyClass = { cls: 'CongTrinh_A', geom: 'A', features: houses() };
    const before = total(b);
    fixTopology([b], null);
    expect(total(b)).toBeCloseTo(before, 3);
    expect(auditTopology([b], null)).toEqual([]);
    const l: TopologyClass = { cls: 'ChucNangSuDungDat_A', geom: 'A', features: houses() };
    fixTopology([l], null);
    expect(total(l)).toBeCloseTo(before + 36 + 60, 1);
  });
  it('a commune drawn with its hamlets keeps its own region', () => {
    const c: TopologyClass = { cls: 'DiaPhan_A', geom: 'A', features: [area('Xã', box(0, 0, 1000, 1000)), area('Ấp', box(0, 0, 500, 1000)), area('Ấp', box(500, 0, 1000, 1000))] };
    fixTopology([c], null);
    expect(c.features).toHaveLength(3);
    expect(total(c)).toBeCloseTo(2e6, 0);
    expect(auditTopology([c], null)).toEqual([]);
  });
});

describe('what the portal lists though the fix leaves it', () => {
  it('the two edges of a road are named as such', () => {
    const [a] = auditTopology([{ cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features: [line('Tim đường', [0, 0], [100, 0]), line('Tim đường', [0.2, 1.4], [100.3, 1.4])] }], null);
    expect(a.left).toMatchObject({ openEnds: 4, edges: 4 });
    expect(manualText(a.left!)).toMatch(/hai mép đường/);
  });
  it('open ends of short strokes are counted apart and named', () => {
    // Two parallel dashes of a pole symbol, 0,6 m apart: joining them would make a line that is not there.
    const strokes = Array.from({ length: 5 }, (_, i) => [line('Tim đường', [i * 50, 60], [i * 50 + 3, 60]), line('Tim đường', [i * 50, 60.6], [i * 50 + 3, 60.6])]).flat();
    const [a] = auditTopology([{ cls: 'MangLuoiPhanPhoiDien_L', geom: 'L', features: [line('Dây', [-10, 0], [300, 0]), ...strokes] }], null);
    expect(a.left).toMatchObject({ openEnds: 20, strokes: 20 });
    const note = auditNote('QuyHoach', [a]);
    expect(note).toMatch(/Cần xem tay .*20 đầu đường hở ≤ 2 m \(20 ở nét ngắn/);
    expect(note).not.toMatch(/không còn vùng chồng nhau/);
  });
  it('one crossing is counted once, also where three lines meet', () => {
    const x = (...features: GisFeature[]) => auditTopology([{ cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features }], null)[0]?.crossings;
    expect(x(line('a', [0, 0], [100, 0]), line('b', [50, -50], [50, 50]))).toBe(1);
    expect(x(line('a', [0, 0], [100, 0]), line('b', [50, -50], [50, 50]), line('c', [0, -50], [100, 50]))).toBe(1);
  });
});
