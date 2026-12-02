import { describe, expect, it } from 'vitest';
import { appendixNames, type ClassData } from '@/lib/dwg2gdb/features';
import { classGeoJson, defaultTenDoiTuong, templateAttributes } from '@/lib/dwg2gdb/plan';
import { appendixName, landUseOfAppendixName } from '@/lib/dwg2gdb/tt16Symbols';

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
