import { describe, expect, it } from 'vitest';
import { appendixNames, type ClassData } from '@/lib/dwg2gdb/features';
import { classGeoJson, defaultTenDoiTuong, templateAttributes } from '@/lib/dwg2gdb/plan';
import { appendixName, landUseOfAppendixName } from '@/lib/dwg2gdb/tt16Symbols';
import { compactName, landUseOf } from '@/lib/dwg2gdb/suggest';
import { infraNames, muc8Name, MUC8_NAMES } from '@/lib/dwg2gdb/infraNames';

// hosoquyhoach.gis.vn (Bình Phú, 12/2026): tenDoiTuong is a required field (an empty one is an error), and phanLoai
// of a land-use area must be a symbol name of Phụ lục I.
const square = { type: 'MultiPolygon' as const, coordinates: [[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]] };
const land = (phanLoai: string): ClassData['features'][number] => ({ geometry: square, tenDoiTuong: null, phanLoai, ghiChu: null });

describe('tenDoiTuong of a feature the drawing does not name', () => {
  it('is its phanLoai, the plan unit for the boundary, otherwise the class alias', () => {
    expect(defaultTenDoiTuong({ db: 'QuyHoach', cls: 'MangLuoiPhanPhoiDien_L' }, { phanLoai: 'Đường dây 22 kV' })).toBe('Đường dây 22 kV');
    expect(defaultTenDoiTuong({ db: 'QuyHoach', cls: 'RanhGioiQuyHoach_A' }, { phanLoai: 'Ranh giới lập quy hoạch' }, 'XÃ BÌNH PHÚ')).toBe(
      'Ranh giới quy hoạch xã Bình Phú',
    );
    expect(defaultTenDoiTuong({ db: 'QuyHoach', cls: 'RanhGioiQuyHoach_A' }, { phanLoai: null }, 'THỊ TRẤN CÀNG LONG')).toBe(
      'Ranh giới quy hoạch thị trấn Càng Long',
    );
    expect(defaultTenDoiTuong({ db: 'QuyHoach', cls: 'CongTrinh_A' }, { phanLoai: null })).toBe('Quy hoạch công trình dạng vùng');
  });

  it('is written into the GeoJSON; a name from the drawing is kept', () => {
    const c: ClassData = {
      target: 'QuyHoach/QuyHoachCapDien/MangLuoiPhanPhoiDien_L' as ClassData['target'],
      db: 'QuyHoach',
      dataset: 'QuyHoachCapDien',
      cls: 'MangLuoiPhanPhoiDien_L',
      geom: 'L',
      features: [
        { geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [5, 0]]] }, tenDoiTuong: null, phanLoai: 'Đường dây 22 kV', ghiChu: null },
        { geometry: { type: 'MultiLineString', coordinates: [[[0, 1], [5, 1]]] }, tenDoiTuong: 'Tuyến 471', phanLoai: 'Đường dây 22 kV', ghiChu: null },
      ],
      styles: [],
    };
    const names = JSON.parse(classGeoJson(c)).features.map((f: { properties: { tenDoiTuong: string } }) => f.properties.tenDoiTuong);
    expect(names).toEqual(['Đường dây 22 kV', 'Tuyến 471']);
  });
});

describe('phanLoai of land use = the symbol name of Phụ lục I', () => {
  it('names the symbol of the Mục and finds the label back', () => {
    expect(appendixName(7, 'Đất trồng cây hàng năm khác')).toBe('Đất trồng trọt khác');
    expect(appendixName(7, 'Đất xử lý chất thải')).toBe('Đất xử lý chất thải rắn');
    expect(landUseOfAppendixName('Đất trồng trọt khác')).toBe('Đất trồng cây hàng năm khác');
    // Mục 7 has no symbol for perennial crops: they are drawn as its wider "Đất trồng trọt khác"; other Mục have none.
    expect(appendixName(7, 'Đất trồng cây lâu năm')).toBe('Đất trồng trọt khác');
    expect(appendixName(2, 'Đất trồng cây lâu năm')).toBeNull();
    expect(appendixName(7, 'Đất văn hóa')).toBe('Đất công cộng');
    expect(landUseOf(compactName('DAT_XD_ONT'))).toBe('Đất ở');
    expect(appendixName(7, 'Đất trồng cây lâu năm (không có trong Phụ lục)')).toBeNull();
  });

  it('renames the areas and their QGIS categories, keeping the land-use domain code', () => {
    const c: ClassData = {
      target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A' as ClassData['target'],
      db: 'QuyHoach',
      dataset: 'QuyHoachSuDungDat',
      cls: 'ChucNangSuDungDat_A',
      geom: 'A',
      features: [land('Đất trồng cây hàng năm khác'), land('Đất công nghiệp, tiểu thủ công nghiệp'), land('Đất giao thông')],
      styles: [
        { phanLoai: 'Đất trồng cây hàng năm khác', color: '#00ff00', hatch: null, symbol: { section: 7, aci: 94, layer: null, name: 'Đất trồng trọt khác' }, count: 1 },
        { phanLoai: 'Đất công nghiệp, tiểu thủ công nghiệp', color: '#ff00ff', hatch: null, symbol: { section: 7, aci: 192, layer: null, name: 'Đất công nghiệp, tiểu thủ công nghiệp và làng nghề' }, count: 1 },
        { phanLoai: 'Đất giao thông', color: '#ffffff', hatch: null, count: 1 },
      ],
    };
    const before = templateAttributes(c, { ...land('Đất trồng cây hàng năm khác') });
    expect(appendixNames([c])).toBe(2);
    expect(c.features.map((f) => f.phanLoai)).toEqual(['Đất trồng trọt khác', 'Đất công nghiệp, tiểu thủ công nghiệp và làng nghề', 'Đất giao thông']);
    expect(c.styles.map((s) => s.phanLoai).sort()).toEqual(['Đất công nghiệp, tiểu thủ công nghiệp và làng nghề', 'Đất giao thông', 'Đất trồng trọt khác']);
    expect(templateAttributes(c, c.features[0])).toEqual(before);
    expect(before.chucNangSuDungDatMuc1).toBeTruthy();
    // Even when the label is only known from the name (a stage-1 GeoJSON read back).
    expect(templateAttributes(c, { ...c.features[0], landUse: undefined })).toEqual(before);
  });
});

describe('phanLoai of infrastructure = the names of Phụ lục I, Mục 8', () => {
  it('names a network by Mục 8 and keeps what the old label said in the template fields', () => {
    expect(muc8Name('MangLuoiPhanPhoiDien_L', 'Đường dây 22 kV')).toMatchObject({ phanLoai: 'Tuyến điện nổi', set: { dienThe: { value: 22 }, capDienThe: { value: 'Trung thế' } } });
    expect(muc8Name('MangLuoiPhanPhoiDien_L', 'Cáp ngầm 22kV')?.phanLoai).toBe('Tuyến điện ngầm');
    expect(muc8Name('CongTrinhCapDien_P', 'Trạm biến áp')?.phanLoai).toBe('Trạm hạ thế');
    expect(muc8Name('CongTrinhCapDien_P', 'Trạm 110 kV')?.phanLoai).toBe('Trạm 110KV');
    expect(muc8Name('MangLuoiThoatNuocMua_L', 'Tuyến thoát nước mưa')?.phanLoai).toBe('Cống ngầm thoát nước mưa');
    expect(muc8Name('MangLuoiThoatNuocMua_L', 'Mương nắp đan')?.phanLoai).toBe('Mương có nắp đan');
    expect(muc8Name('MangLuoiCapThongTin_L', 'Tuyến cáp thông tin')?.phanLoai).toBe('Tuyến thông tin nổi');
    expect(muc8Name('CongTrinhCBKT_P', 'Hố ga thoát nước mưa')?.phanLoai).toBe('Giếng thu');
    expect(muc8Name('CongTrinhCBKT_P', 'Miệng xả')).toMatchObject({ phanLoai: 'Miệng xả', set: { loaiCongTrinh: { value: 'Miệng xả' } } });
  });

  it('replaces raw layer names of roads and bridges', () => {
    expect(muc8Name('MangLuoiGiaoThongDuongBo_L', 'HATCH GIAOTHONG chinh')?.phanLoai).toBe('Tim đường');
    expect(muc8Name('MangLuoiGiaoThongDuongBo_L', '0 HUONG LO')?.phanLoai).toBe('Đường huyện');
    expect(muc8Name('MangLuoiGiaoThongDuongBo_L', 'Đường nhựa', { tenDuong: 'Đường tỉnh 914B' })).toMatchObject({ phanLoai: 'Đường tỉnh', set: { loaiChatLieuTraiMat: { value: 'Nhựa' } } });
    expect(muc8Name('MangLuoiGiaoThongDuongBo_L', 'Lòng đường')?.phanLoai).toBe('Lòng đường');
    expect(muc8Name('CongTrinhGiaoThong_L', 'GT cau cong HT')?.phanLoai).toBe('Cầu bê tông');
    expect(muc8Name('CongTrinhGiaoThong_L', 'Cầu sắt')).toBeNull();
    expect(muc8Name('CongtrinhCapNuocPCCC_P', 'Trụ cứu hỏa')?.phanLoai).toBe('Trụ cứu hỏa');
    expect(muc8Name('CongtrinhCapNuocPCCC_P', 'Công trình cấp nước')?.phanLoai).toBe('Trạm cấp nước');
    expect(muc8Name('CongTrinhTNTvaVSMT_P', 'Hố ga thoát nước thải')).toMatchObject({ phanLoai: 'Hố ga', set: { loaiCongTrinh: { value: 'Hố ga' } } });
    expect(muc8Name('CongTrinhThongTin_P', 'Trạm BTS')?.phanLoai).toBe('Trạm thu phát sóng');
    expect(muc8Name('CongTrinhTNTvaVSMT_P', 'Nhà vệ sinh công cộng')?.phanLoai).toBe('Nhà vệ sinh công cộng');
  });

  it('buildings and lights take the names of their template domain (CongTrinhKienTruc, CongTrinhChieuSang)', () => {
    expect(muc8Name('CongTrinh_A', 'Nhà, công trình')).toMatchObject({ phanLoai: 'Công trình xây dựng', set: { loaiCongTrinhKT: { value: 'Công trình xây dựng' } } });
    expect(muc8Name('CongTrinh_A', 'NHA_BKC')?.phanLoai).toBe('Nhà bán kiên cố');
    expect(muc8Name('CongTrinh_A', 'Nhà kiên cố')?.phanLoai).toBe('Nhà kiên cố');
    expect(muc8Name('CongTrinh_A', 'nha tam')?.phanLoai).toBe('Nhà tạm');
    expect(muc8Name('CongTrinh_A', 'Công trình cấp III')?.phanLoai).toBe('Công trình cấp 3');
    // "trung tâm" is not a temporary house
    expect(muc8Name('CongTrinh_A', 'Trung tâm văn hóa')?.phanLoai).toBe('Công trình xây dựng');
    expect(muc8Name('CongTrinhChieuSang_P', 'Đèn chiếu sáng')?.phanLoai).toBe('Đèn điện chiếu sáng');
    expect(muc8Name('CongTrinhChieuSang_P', 'Đèn hai phía')?.phanLoai).toBe('Đèn hai phía');
    expect(muc8Name('MangLuoiChieuSang_L', 'Chiếu sáng')?.phanLoai).toBe('Đường điện chiếu sáng');
  });

  it('administrative unit names take the TÊN ĐỊA DANH entries of Phụ lục I, Mục 1', () => {
    expect(muc8Name('TenDonViHanhChinh_P', 'Ấp')).toMatchObject({ phanLoai: 'Tên thôn, xóm, ấp, bản' });
    expect(muc8Name('TenDonViHanhChinh_P', 'Khóm')?.phanLoai).toBe('Tên thôn, xóm, ấp, bản');
    expect(muc8Name('TenDonViHanhChinh_P', 'Xã')).toMatchObject({ phanLoai: 'Tên xã, phường, đặc khu', set: { loaiTenDVHC: { value: 'Cấp xã' } } });
    expect(muc8Name('TenDonViHanhChinh_P', 'Phường')?.phanLoai).toBe('Tên xã, phường, đặc khu');
    expect(muc8Name('TenDonViHanhChinh_P', 'Tên thôn, xóm, ấp, bản')?.phanLoai).toBe('Tên thôn, xóm, ấp, bản');
    expect(muc8Name('TenDonViHanhChinh_P', 'Huyện')).toBeNull();
    // A text layer mapped to the class: the name itself tells the level.
    expect(muc8Name('TenDonViHanhChinh_P', 'Tên đơn vị hành chính', { tenDoiTuong: 'ẤP LONG TRƯỜNG' })?.phanLoai).toBe('Tên thôn, xóm, ấp, bản');
    expect(muc8Name('TenDonViHanhChinh_P', 'Tên đơn vị hành chính', { tenDoiTuong: 'X. BÌNH PHÚ' })?.phanLoai).toBe('Tên xã, phường, đặc khu');
  });

  it('a building already named right still gets loaiCongTrinhKT; the old label the app wrote is not kept in ghiChu', () => {
    const c: ClassData = {
      target: 'QuyHoach/QuyHoachKhongGianKienTrucCanhQuan/CongTrinh_A' as ClassData['target'],
      db: 'QuyHoach',
      dataset: 'QuyHoachKhongGianKienTrucCanhQuan',
      cls: 'CongTrinh_A',
      geom: 'A',
      features: [
        { geometry: { type: 'MultiPolygon', coordinates: [[[[0, 0], [5, 0], [5, 5], [0, 0]]]] }, tenDoiTuong: null, phanLoai: 'Nhà, công trình', ghiChu: null },
        { geometry: { type: 'MultiPolygon', coordinates: [[[[9, 0], [15, 0], [15, 5], [9, 0]]]] }, tenDoiTuong: null, phanLoai: 'Nhà kiên cố', ghiChu: null },
      ],
      styles: [
        { phanLoai: 'Nhà, công trình', color: '#ff0000', hatch: null, count: 1 },
        { phanLoai: 'Nhà kiên cố', color: '#ff0000', hatch: null, count: 1 },
      ],
    };
    expect(infraNames([c])).toBe(1);
    expect(c.features.map((f) => [f.phanLoai, f.ghiChu, f.attrs?.loaiCongTrinhKT])).toEqual([
      ['Công trình xây dựng', null, '1'],
      ['Nhà kiên cố', null, '7'],
    ]);
    expect(c.styles.map((s) => s.phanLoai).sort()).toEqual(['Công trình xây dựng', 'Nhà kiên cố']);
  });

  it('renames features and categories, filling the domain codes and moving the old label to ghiChu', () => {
    const c: ClassData = {
      target: 'QuyHoach/QuyHoachCapDien/MangLuoiPhanPhoiDien_L' as ClassData['target'],
      db: 'QuyHoach',
      dataset: 'QuyHoachCapDien',
      cls: 'MangLuoiPhanPhoiDien_L',
      geom: 'L',
      features: [
        { geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [5, 0]]] }, tenDoiTuong: null, phanLoai: 'Đường dây 22 kV', ghiChu: null },
        { geometry: { type: 'MultiLineString', coordinates: [[[0, 1], [5, 1]]] }, tenDoiTuong: null, phanLoai: 'Đường dây 110 kV', ghiChu: null },
      ],
      styles: [
        { phanLoai: 'Đường dây 22 kV', color: '#ff0000', hatch: null, count: 1 },
        { phanLoai: 'Đường dây 110 kV', color: '#ff0000', hatch: null, count: 1 },
      ],
    };
    expect(infraNames([c])).toBe(2);
    expect(c.features.map((f) => [f.phanLoai, f.ghiChu, f.attrs?.dienThe, f.attrs?.capDienThe])).toEqual([
      ['Tuyến điện nổi', 'Đường dây 22 kV', 22, '2'],
      ['Tuyến điện nổi', 'Đường dây 110 kV', 110, '1'],
    ]);
    expect(c.styles).toHaveLength(1);
    expect(c.styles[0]).toMatchObject({ phanLoai: 'Tuyến điện nổi', count: 2 });
    for (const n of new Set(c.features.map((f) => f.phanLoai))) expect(MUC8_NAMES).toContain(n);
  });
});
