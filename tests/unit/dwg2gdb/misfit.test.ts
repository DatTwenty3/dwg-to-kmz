// "Lô nghi sai loại": parcels with the name of a school, a market, an office… whose land use says something else.
import { describe, expect, it } from 'vitest';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import { facilityOf, facilitySites, landUsesFor, misfits, type FacilitySites, type SiteArea } from '@/lib/dwg2gdb/misfit';

const box = (x: number, y: number, w: number, h: number): Vec2[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const area = (layer: string, ring: Vec2[]): CadEntity => ({ kind: 'polygon', layer, color: '#ff0000', fillOpacity: 0.5, rings: [ring] });
const text = (t: string, x: number, y: number, layer = 'TEXT'): CadEntity => ({ kind: 'text', layer, color: '#000000', text: t, position: [x, y], height: 5, rotation: 0, hAlign: 'center', vAlign: 'middle' });
const doc = (entities: CadEntity[]): CadDocument => ({ units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1, 1]], warnings: [] });

const LAND = 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A';
/** Layers are named after their land use here; `ht:` layers go to HienTrang. */
const run = (drawings: Record<string, CadEntity[]>, planArea = 0) => {
  const items = Object.entries(drawings).map(([id, es]) => ({ id, doc: doc(es), inside: new Uint8Array(es.length).fill(1) }));
  const sites = facilitySites(items);
  const entry = (a: SiteArea) => {
    const layer = a.row.split('\u0001')[1];
    return layer === 'nha' ? { target: 'QuyHoach/QuyHoachKienTruc/CongTrinh_A', phanLoai: 'Nhà' } : { target: a.drawing.startsWith('ht') ? LAND.replace('QuyHoach/', 'HienTrang/') : LAND, phanLoai: layer };
  };
  return { sites, found: misfits(sites, entry, (id) => (id.startsWith('ht') ? 'HienTrang' : id === 'off' ? null : 'QuyHoach'), planArea) };
};

describe('names of facilities', () => {
  it.each([
    ['TRƯỜNG THCS A AN TRƯỜNG', 'school'],
    ['Trường MN Ánh Dương', 'school'],
    ['trg TH Trường Thọ A', 'school'],
    ['TRẠM Y TẾ (CS2)', 'health'],
    ['UBND XÃ LONG HIỆP', 'office'],
    ['CÔNG AN XÃ', 'office'],
    ['NVH ẤP 9', 'culture'],
    ['CHỢ XÃ QH MỚI 0,71 ha', 'market'],
    ['CHÙA PHÁP VÕ', 'faith'],
    ['ĐÌNH TÂN AN CUNG', 'faith'],
    ['NGHĨA ĐỊA XÃ NGỌC BIÊN', 'cemetery'],
  ])('%s → %s', (t, kind) => expect(facilityOf(t)).toBe(kind));
  it.each(['TRƯỜNG LONG HÒA', 'ẤP CHỢ', 'ĐƯỜNG VÀO TRƯỜNG HỌC', 'CHO THUÊ ĐẤT', 'ĐẾN XÃ TÂN AN', 'ĐỊNH HƯỚNG', 'CẦU CHÙA', 'NHÀ VĂN HÓA ẤP BA CỤM (Dự kiến đất ở)', 'Nhà văn hóa ấp (cũ)', 'TRƯỜNG TIỂU HỌC THANH BÌNH CŨ'])('%s is no facility to look for', (t) =>
    expect(facilityOf(t)).toBeNull(),
  );
});

describe('misfits', () => {
  it('a health station on a parcel of education land', () => {
    const { found } = run({ qh: [area('Đất giáo dục', box(0, 0, 60, 60)), text('TRẠM Y TẾ', 30, 30)] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: 'TRẠM Y TẾ', kind: 'health', landUse: 'Đất giáo dục', db: 'QuyHoach', big: false, target: LAND, copies: [['qh', 0]] });
  });

  it('a school on its own parcel, or on public land, is right', () => {
    expect(run({ qh: [area('Đất giáo dục', box(0, 0, 60, 60)), text('TRƯỜNG THCS A', 30, 30)] }).found).toEqual([]);
    expect(run({ qh: [area('Đất công cộng', box(0, 0, 60, 60)), text('TRƯỜNG THCS A', 30, 30)] }).found).toEqual([]);
  });

  it('a name written over the homes beside its parcel is right', () => {
    const es = [area('Đất ở', box(0, 0, 400, 400)), area('Đất giáo dục', box(400, 180, 60, 60)), text('TRƯỜNG THCS A', 370, 200)];
    expect(run({ qh: es }).found).toEqual([]);
  });

  it('points at the small public parcel beside the name, not at the homes under it', () => {
    const { found } = run({ qh: [area('Đất ở', box(0, 0, 400, 400)), area('Đất giáo dục', box(400, 190, 20, 20)), text('NHÀ VĂN HÓA ẤP 8', 370, 200)] });
    expect(found.map((f) => [f.index, f.big])).toEqual([[1, false]]);
  });

  it('leaves the parcel of a school to the school', () => {
    const es = [area('Đất ở', box(0, 0, 400, 400)), area('Đất giáo dục', box(400, 180, 60, 60)), text('TRƯỜNG THCS A', 430, 210), text('NHÀ VĂN HÓA ẤP 8', 370, 200)];
    expect(run({ qh: es }).found.map((f) => [f.index, f.text, f.big])).toEqual([[0, 'NHÀ VĂN HÓA ẤP 8', true]]);
  });

  it('a stadium on its own ground does not claim the culture house next to it', () => {
    const es = [area('Đất ở', box(0, 0, 400, 400)), area('Đất giáo dục', box(400, 190, 20, 20)), area('Đất cây xanh, thể dục thể thao', box(425, 150, 100, 100)), text('NHÀ VĂN HÓA ẤP 8', 370, 200), text('SÂN VẬN ĐỘNG', 450, 200)];
    expect(run({ qh: es }).found.map((f) => [f.index, f.text])).toEqual([[1, 'NHÀ VĂN HÓA ẤP 8']]);
  });

  it('a market in the rice land has no parcel of its own', () => {
    const { found } = run({ qh: [area('Đất trồng lúa', box(0, 0, 500, 500)), text('CHỢ XÃ', 250, 250)] });
    expect(found).toMatchObject([{ big: true, landUse: 'Đất trồng lúa', kind: 'market' }]);
  });

  it('the background of the whole planning area is no parcel', () => {
    expect(run({ qh: [area('Đất trồng lúa', box(0, 0, 500, 500)), text('CHỢ XÃ', 250, 250)] }, 250_000).found).toEqual([]);
  });

  it('copies of the parcel on the other maps come with it, the name is told once', () => {
    const es = () => [area('Đất ở', box(0, 0, 60, 60)), text('TRẠM Y TẾ', 30, 30)];
    const { found } = run({ qh1: es(), qh2: es(), off: es() });
    expect(found).toHaveLength(1);
    expect(found[0].copies).toEqual([['qh1', 0], ['qh2', 0]]);
  });

  it('a name of the survey says nothing about the planned land use', () => {
    const { found } = run({ ht: [text('TRƯỜNG TIỂU HỌC B', 30, 30)], qh: [area('Đất ở', box(0, 0, 60, 60))] });
    expect(found).toEqual([]);
    expect(run({ ht: [text('TRƯỜNG TIỂU HỌC B', 30, 30), area('Đất ở', box(0, 0, 60, 60))] }).found[0].db).toBe('HienTrang');
  });

  it('buildings are not parcels', () => {
    expect(run({ qh: [area('nha', box(0, 0, 60, 60)), text('CHỢ XÃ', 30, 30)] }).found).toEqual([]);
  });

  it('another land use takes the parcel off the list', () => {
    const { sites } = run({ qh: [area('Đất giáo dục', box(0, 0, 60, 60)), text('TRẠM Y TẾ', 30, 30)] });
    const as = (phanLoai: string) => misfits(sites as FacilitySites, () => ({ target: LAND, phanLoai }), () => 'QuyHoach').length;
    expect(as('Đất giáo dục')).toBe(1);
    for (const l of landUsesFor('health')) expect(as(l), l).toBe(0);
  });
});
