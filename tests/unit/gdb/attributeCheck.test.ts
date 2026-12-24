// What hosoquyhoach.gis.vn reports on attribute values and /kiem-tra now reports too (Chuẩn hóa TT16 fixes them):
// tenDoiTuong empty, phanLoai outside the legend of Phụ lục I, font encoding errors.
import { describe, expect, it } from 'vitest';
import { catalogCheck, landSectionOf, splitStage } from '@/lib/dwg2gdb/infraNames';
import { cellProblem } from '@/lib/gdb/check';
import { hasFontError, repairVietnamese } from '@/lib/text/repair';

describe('font encoding errors in stored values', () => {
  it('a VNI tone typed after a consonant is dropped when the syllable has one', () => {
    expect(repairVietnamese('NHÀ LÒNG CHƠ PHƯƠNG THẠNHÏ')).toBe('NHÀ LÒNG CHƠ PHƯƠNG THẠNH');
    expect(hasFontError('NHÀ LÒNG CHƠ PHƯƠNG THẠNHÏ')).toBe(true);
  });
  it('a whole value left in VNI is decoded', () => {
    expect(repairVietnamese('ÑAÁT TRÖÔØNG MAÀM NON')).toBe('ĐẤT TRƯỜNG MẦM NON');
  });
  it('Vietnamese and symbols already in Unicode are not touched', () => {
    for (const v of ['CHÙA', 'VÕ VĂN KIỆT', 'Ø140 L=1400m', 'Đất ở', 'Road 12', '', 'Café'])
      expect(hasFontError(v), v).toBe(false);
  });
});

describe('phanLoai against Phụ lục I', () => {
  it('land use: a symbol name of any Mục is fine; another label is renamed with the Mục of the dossier', () => {
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất trồng trọt khác', null).ok).toBe(true);
    const r = catalogCheck('ChucNangSuDungDat_A', 'HATCH dat o', 7);
    expect(r.ok).toBe(false);
  });
  it('infrastructure: the Mục 8 name is fine, other labels get it', () => {
    expect(catalogCheck('MangLuoiPhanPhoiDien_L', 'Tuyến điện nổi', null).ok).toBe(true);
    expect(catalogCheck('MangLuoiPhanPhoiDien_L', 'Đường dây 22 kV', null).to?.phanLoai).toBe('Tuyến điện nổi');
    expect(catalogCheck('MangLuoiGiaoThongDuongBo_L', 'Quốc lộ', null).ok).toBe(true);
    expect(catalogCheck('MangLuoiGiaoThongDuongBo_L', '0 HUONG LO', null).to?.phanLoai).toBe('Đường huyện');
    expect(catalogCheck('CongTrinhCapDien_P', 'Trạm 110KV', null).ok).toBe(true);
    expect(catalogCheck('CongTrinh_A', 'Nhà, công trình', null)).toMatchObject({ ok: false, to: { phanLoai: 'Công trình xây dựng' } });
    expect(catalogCheck('CongTrinh_A', 'Nhà bán kiên cố', null).ok).toBe(true);
    expect(catalogCheck('TenDonViHanhChinh_P', 'Ấp', null).to?.phanLoai).toBe('Tên thôn, xóm, ấp, bản');
    // A class without a rule keeps any label.
    expect(catalogCheck('RanhGioiQuyHoach_A', 'Ranh', null).ok).toBe(true);
  });
  it('a planning stage written behind the name comes off, any class', () => {
    expect(splitStage('Đất ở (QH đợt đầu)')).toEqual({ label: 'Đất ở', stage: 'dd' });
    expect(splitStage('Tuyến điện nổi (QH dài hạn)').stage).toBe('dh');
    expect(splitStage('Đất ở (Hiện trạng)').stage).toBe('ht');
    expect(splitStage('Đất ở (đô thị)')).toEqual({ label: 'Đất ở (đô thị)', stage: null });
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất trồng trọt khác (Hiện trạng)', 7)).toEqual({ ok: false, to: { phanLoai: 'Đất trồng trọt khác' } });
    expect(catalogCheck('RanhGioiQuyHoach_A', 'Ranh giới lập quy hoạch (Quy hoạch)', null).to?.phanLoai).toBe('Ranh giới lập quy hoạch');
    expect(landSectionOf(['Đất trồng trọt khác (Hiện trạng)', 'Đất xử lý chất thải rắn (Hiện trạng)'])).toBe(7);
  });
  it('land named in other words, or by its cadastral code', () => {
    expect(catalogCheck('ChucNangSuDungDat_A', 'ONT', 7).to?.phanLoai).toBe('Đất ở');
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất ở nông thôn', 7).to?.phanLoai).toBe('Đất ở');
    expect(catalogCheck('ChucNangSuDungDat_A', 'Level 30', 7)).toEqual({ ok: false, to: null });
  });
  it('the Mục of land-use labels is voted', () => {
    expect(landSectionOf(['Đất trồng trọt khác', 'Đất xử lý chất thải rắn'])).toBe(7);
  });
});

describe('cells marked red on /kiem-tra', () => {
  const ctx = { oid: 1, ma: '', className: 'MangLuoiPhanPhoiDien_L' };
  it('empty name, font error, phanLoai outside the legend', () => {
    expect(cellProblem('tenDoiTuong', '', ctx)).toBe('Chưa nhập');
    expect(cellProblem('tenDoiTuong', 'PHƯƠNG THẠNHÏ', ctx)).toMatch(/font.*PHƯƠNG THẠNH"/);
    expect(cellProblem('phanLoai', 'Đường dây 22 kV', ctx)).toMatch(/Phụ lục I/);
    expect(cellProblem('phanLoai', 'Tuyến điện nổi', ctx)).toBeNull();
  });
});
