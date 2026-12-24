// Pipe sizes and road widths written along the lines (survey of 24/12/2026: BK-02): notes as the real dossiers write them.
import { describe, expect, it } from 'vitest';
import { buildFeatures, rowKey } from '@/lib/dwg2gdb';
import { parsePipeNote } from '@/lib/dwg2gdb/pipeNotes';
import { parseRoadText } from '@/lib/dwg2gdb/roads';
import type { CadDocument, CadEntity } from '@/lib/cad/types';

describe('notes along a pipe', () => {
  it.each([
    ['Ø225L.1312m', 225, 1312, null], ['Ø90L=652m', 90, 652, null], ['D100-L701', 100, 701, null], ['L453, D800', 800, 453, null], ['L.180D800-i=0,05%', 800, 180, 0.05],
    ['L.1190-D800-i=0,05%', 800, 1190, 0.05], ['D600-i=0,05%', 600, null, 0.05], ['Ø180', 180, null, null], ['ỐNG CẤP NƯỚC Ø125', 125, null, null], ['CỐNG BTCT Ø1000', 1000, null, null], ['D700-L5.827m', 700, 5827, null],
  ])('%s', (t, diameter, length, slope) => expect(parsePipeNote(t)).toEqual({ diameter, length, slope }));
  it('is not about a pipe', () => {
    for (const t of ['ĐƯỜNG D10', 'D10', 'MIỆNG XẢ D1000', 'KHU DÂN CƯ 12', 'L=200m', 'THỬA 140', 'Ø5']) expect(parsePipeNote(t), t).toBeNull();
  });
});

describe('width of a road', () => {
  it.each([
    ['ĐƯỜNG N5 (LỘ GIỚI: 20m)', 'Đường N5', '20'], ['ĐƯỜNG TỈNH 914C (LG: 42M)', 'Đường tỉnh 914C', '42'], ['ĐƯỜNG HUYỆN 21 (LG 29m)', 'Đường huyện 21', '29'],
    ['ĐƯỜNG LIÊN ẤP - LG16M', 'Đường Liên Ấp', '16'], ['lộ giới: 14.75 m', null, '14,75'], ['ĐƯỜNG ĐA2 (42M)', 'Đường ĐA2', '42'],
  ])('%s', (t, name, width) => expect(parseRoadText(t)).toMatchObject({ name, width }));
  it('names without a width are as before', () => {
    expect(parseRoadText('ĐƯỜNG HL12 (ĐƯỜNG NHỰA)')).toEqual({ name: 'Đường HL12', rank: null, surface: 'Nhựa' });
    expect(parseRoadText('BƯU ĐIỆN NẰM TRONG LỘ GIỚI')).toBeNull();
  });
});

const line = (layer: string, ...points: [number, number][]): CadEntity => ({ kind: 'polyline', layer, color: '#0000ff', points, closed: false });
const text = (t: string, x: number, y: number, rotation = 0): CadEntity => ({ kind: 'text', layer: 'GHI CHU', color: '#000000', text: t, position: [x, y], height: 5, rotation, hAlign: 'left', vAlign: 'baseline' });
const map = (id: string, role: 'qh-tn' | 'qh-nuoc' | 'qh-gt', entities: CadEntity[]) => {
  const doc: CadDocument = { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1000, 1000]], warnings: [] };
  return { id, name: `${id}.dwg`, doc, inside: new Uint8Array(entities.length).fill(1), color: { role, section: null } };
};
const RAIN = 'QuyHoach/QuyHoachChuanBiKyThuat/MangLuoiThoatNuocMua_L';

describe('sizes written into the geodatabase', () => {
  it('each note belongs to the nearest pipe running its way, on its own map; pieces that go on share it; two sizes stay open', () => {
    const rain = map('r', 'qh-tn', [
      line('ONG', [0, 0], [200, 0]), // 200 m, D800
      line('ONG', [200, 0], [300, 0]), // goes on from it
      line('ONG', [0, 12], [300, 12]), // beside it: D600
      line('ONG', [0, 300], [500, 300]), // D400 then D600
      line('ONG', [0, 600], [500, 600]), // the note is of a crossing pipe
      line('ONG', [0, 800], [500, 800]), // stated 300 m
      text('L200, D800', 80, -4), text('L300, D600', 80, 15), text('D400-i=0,1%', 50, 304), text('D600-i=0,2%', 400, 304), text('L90, D1000', 200, 603, 90), text('L.300-D500-i=0,05%', 200, 803),
    ]);
    const waste = map('w', 'qh-tn', [text('L200, D300', 80, 1)]);
    const r = buildFeatures([rain, waste], new Map([[rowKey('r', 'ONG', 'L'), { target: RAIN as never, phanLoai: 'Ống' }]]), { boundary: null, sourceInGhiChu: false, topology: false });
    const f = r.classes.find((c) => c.cls === 'MangLuoiThoatNuocMua_L')!.features;
    expect(f.map((x) => x.attrs?.duongKinh ?? null)).toEqual(['800', '800', '600', null, null, '500']);
    expect(f[5].attrs?.doDoc).toBe(0.05);
    expect(f[3].ghiChu).toContain('D400, D600');
    expect(f[5].ghiChu).toContain('300 m');
    expect(r.notes.join(' | ')).toMatch(/đường kính cho 4 tuyến.*1 tuyến ống, cống có nhiều cỡ.*1 tuyến ống, cống dài hơn/);
  });
  it('loGioi of a road', () => {
    const d = map('g', 'qh-gt', [line('TIM DUONG', [0, 0], [300, 0]), text('ĐƯỜNG N5 (LỘ GIỚI: 20m)', 100, 3)]);
    const r = buildFeatures([d], new Map([[rowKey('g', 'TIM DUONG', 'L'), { target: 'QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_L' as never, phanLoai: 'Tim đường' }]]), { boundary: null, sourceInGhiChu: false });
    expect(r.classes[0].features[0]).toMatchObject({ tenDoiTuong: 'Đường N5', attrs: { tenDuong: 'Đường N5', loGioi: '20' } });
  });
});
