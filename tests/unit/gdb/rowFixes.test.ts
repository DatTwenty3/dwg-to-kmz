// What Chuẩn hóa TT16 fills or corrects in the rows from the data itself (rowFixes.ts).
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { gdbEntriesFromZip } from '@/lib/gdb';
import { derivedFields, fixCodes, landByName, landNotes } from '@/lib/gdb/rowFixes';
import { domainLabel } from '@/lib/gdb/tt16Schema';

const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const lot = (phanLoai: string, tenDoiTuong: string | null, ring: number[][]): GisFeature => ({ tenDoiTuong, phanLoai, ghiChu: null, geometry: { type: 'MultiPolygon', coordinates: [[ring]] } });

describe('template fields the data answers', () => {
  const road = (name: string): GisFeature => ({ tenDoiTuong: name, phanLoai: 'Đường tỉnh', ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [300, 400]]] } });
  it('a road: name, rank, length, stage', () => {
    const r = derivedFields('QuyHoach', 'MangLuoiGiaoThongDuongBo_L', 'L', road('ĐƯỜNG TỈNH 915'), { phanLoai: 'Đường tỉnh' }, 'Đường tỉnh (QH dài hạn)');
    expect(r).toMatchObject({ tenDuong: 'Đường tỉnh 915', chieuDai: 500 });
    expect(domainLabel('QuyHoach', 'LoaiDuongBo', String(r.loaiDuong))).toMatch(/tỉnh/i);
    expect(domainLabel('QuyHoach', 'TrangThaiQuyHoach', String(r.trangThaiQuyHoach))).toBe('Dài hạn');
  });
  it('a value already there stays, nothing is made up', () => {
    const r = derivedFields('QuyHoach', 'MangLuoiGiaoThongDuongBo_L', 'L', road('Tim đường'), { chieuDai: 12, loaiDuong: '1' }, 'Đường tỉnh');
    expect(r).not.toHaveProperty('chieuDai');
    expect(r).not.toHaveProperty('loaiDuong');
    expect(r).not.toHaveProperty('tenDuong');
    expect(r).not.toHaveProperty('trangThaiQuyHoach');
  });
  it('a height from its own digits', () => {
    const p: GisFeature = { tenDoiTuong: '2,75', phanLoai: 'Điểm độ cao', ghiChu: null, geometry: { type: 'Point', coordinates: [0, 0] } };
    expect(derivedFields('NenDiaHinh', 'DiemDoCao_P', 'P', p, {}, '')).toMatchObject({ caoDo: 2.75 });
  });
});

describe('coded values', () => {
  it('a label becomes its code, an unknown value stays and is told', () => {
    const row = { trangThaiQuyHoach: 'Dài hạn', loaiDuong: 'xyz' };
    const r = fixCodes('QuyHoach', 'MangLuoiGiaoThongDuongBo_L', row);
    expect(domainLabel('QuyHoach', 'TrangThaiQuyHoach', String(r.set.trangThaiQuyHoach))).toBe('Dài hạn');
    expect(r.unknown).toEqual(['loaiDuong "xyz"']);
  });
});

describe('the name of a facility on a parcel it cannot stand on', () => {
  it('between land for public buildings the land use follows the name', () => {
    const clinic = lot('Đất giáo dục', 'TRẠM Y TẾ', box(0, 0, 60, 60));
    const [x] = landByName([clinic, lot('Đất ở', null, box(60, 0, 200, 200))], [], 7);
    expect(x).toMatchObject({ kind: 'health', from: 'Đất giáo dục', to: 'Đất công cộng', unname: false });
    expect(landNotes([x], () => 5)[0]).toMatch(/OBJECTID 5 "TRẠM Y TẾ": Đất giáo dục → Đất công cộng/);
  });
  it('a rice field beside the school keeps its land use and loses the name', () => {
    const field = lot('Đất trồng lúa', 'TRƯỜNG TIỂU HỌC A', box(0, 0, 100, 100));
    const [x] = landByName([field, lot('Đất công cộng', null, box(100, 0, 150, 50))], [], 7);
    expect(x).toMatchObject({ to: null, unname: true });
  });
  it('with no parcel of its own the facility is only told', () => {
    const [x] = landByName([lot('Đất ở', 'TRƯỜNG TIỂU HỌC A', box(0, 0, 400, 400))], [], 7);
    expect(x).toMatchObject({ to: null, unname: false });
    expect(landNotes([x], () => 1)[0]).toMatch(/chưa có lô đất riêng/);
  });
  it('a named point: told only when no fitting parcel is near', () => {
    const homes = lot('Đất ở', null, box(0, 0, 400, 400));
    const at = { name: 'TRƯỜNG TIỂU HỌC A', at: [380, 200] };
    expect(landByName([homes], [at], 7)).toHaveLength(1);
    expect(landByName([homes, lot('Đất công cộng', null, box(420, 180, 470, 230))], [at], 7)).toEqual([]);
  });
});

describe('archives in an archive', () => {
  it('an inner zip holding a geodatabase is opened, other zips stay files', async () => {
    const flat = await new JSZip().file('a00000001.gdbtable', 'x').generateAsync({ type: 'uint8array' });
    const folder = await new JSZip().file('QuyHoach.gdb/a00000001.gdbtable', 'x').generateAsync({ type: 'uint8array' });
    const other = await new JSZip().file('readme.txt', 'x').generateAsync({ type: 'uint8array' });
    const all = await new JSZip().file('HoSoGIS/MocGioi.gdb.zip', flat).file('HoSoGIS/qh.zip', folder).file('HoSoGIS/tl.zip', other).generateAsync({ type: 'uint8array' });
    expect((await gdbEntriesFromZip(all, 'x.zip')).map((e) => e.path).sort()).toEqual(['HoSoGIS/MocGioi.gdb/a00000001.gdbtable', 'HoSoGIS/QuyHoach.gdb/a00000001.gdbtable', 'HoSoGIS/tl.zip']);
  });
});
