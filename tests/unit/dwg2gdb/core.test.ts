// "Bóc tách DWG → TT16" on small synthetic drawings (no data files needed).
import { TT16_SCHEMA, tt16Wkt } from '@/lib/gdb/tt16Schema';
import { templateAttributes } from '@/lib/dwg2gdb/plan';
import { LAND_USE, tt16LandUse } from '@/lib/dwg2gdb/suggest';
import { describe, expect, it } from 'vitest';
import { locateVn2000 } from '@/lib/geo/search';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import {
  analyzeDrawings,
  buildFeatures,
  colorContexts,
  emptyTemplate,
  findBoundary,
  guessRole,
  guessesInProvince,
  initialMapping,
  defaultExcludedBoxes,
  insideFlags,
  landUseOf,
  compactName,
  previewHandle,
  featureKept,
  outputDatabases,
  outputView,
  previewIndex,
  sweepSelect,
  conversionNote,
  layerRows,
  rowFeatureCount,
  mergeTemplate,
  planStage1,
  provinceFromTexts,
  readTemplate,
  resolveXref,
  rowKey,
  suggest,
  TemplateError,
  templateDecisions,

  xrefNameRole,
  type MappingEntry,
} from '@/lib/dwg2gdb';
import { findSuspectBoxes } from '@/lib/dwg2gdb/suspectBox';
import { chainRings, isClosedLine, nearlyClosedOutline, ringArea, ringsToPolygons } from '@/lib/dwg2gdb/geometry';
import { parseSr } from '@/lib/gdb/check';

const X0 = 590_000;
const Y0 = 1_070_000;
const sq = (x: number, y: number, s: number): Vec2[] => [
  [x, y],
  [x + s, y],
  [x + s, y + s],
  [x, y + s],
];
const doc = (entities: CadEntity[]): CadDocument => ({
  units: 'm',
  crs: null,
  layers: [...new Set(entities.map((e) => e.layer))].map((name) => ({ name, color: '#888888', visible: true })),
  entities,
  bbox: [
    [X0, Y0],
    [X0 + 5000, Y0 + 5000],
  ],
  warnings: [],
});
const poly = (layer: string, ring: Vec2[], color = '#00ff00'): CadEntity => ({ kind: 'polygon', layer, color, rings: [ring], fillOpacity: 0.5 });
const line = (layer: string, points: Vec2[], closed = false): CadEntity => ({ kind: 'polyline', layer, color: '#ff0000', points, closed });
const text = (layer: string, t: string, at: Vec2, height = 5): CadEntity => ({
  kind: 'text',
  layer,
  color: '#000000',
  text: t,
  position: at,
  height,
  rotation: 0,
  hAlign: 'center',
  vAlign: 'middle',
});

/** A land use map: boundary 4 × 4 km, two parcels with a label, a legend swatch outside the boundary. */
const sdd = doc([
  line('BV_Rg_Lapquyhoach', sq(X0, Y0, 4000), true),
  poly('DAT_XD_Khudancu', sq(X0 + 100, Y0 + 100, 200), '#7f7f3f'), // số 57 = đất ở
  poly('DAT_NN_Tronglua', sq(X0 + 1000, Y0 + 1000, 500)),
  text('G-CHU', 'KHU DÂN CƯ LONG HIỆP', [X0 + 200, Y0 + 200], 8),
  text('G-CHU', 'nhỏ', [X0 + 150, Y0 + 150], 2),
  text('TEXT', 'BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT ĐẾN NĂM 2050', [X0 + 6000, Y0], 30),
  text('TEXT', 'XÃ LONG HIỆP, TỈNH VĨNH LONG', [X0 + 6000, Y0 + 100], 20),
  poly('DAT_XD_Khudancu', sq(X0 + 6000, Y0 + 500, 10), '#7f7f3f'), // legend, outside
  line('long duong', [
    [X0 + 50, Y0 + 2000],
    [X0 + 3900, Y0 + 2000],
  ]),
]);

describe('roles', () => {
  it('reads the map kind from the title, then the file name', () => {
    expect(guessRole('a.dwg', ['BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT ĐẾN NĂM 2050'])).toEqual({ role: 'qh-sdd', title: 'BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT ĐẾN NĂM 2050', year: 2050 });
    expect(guessRole('x.dwg', ['BẢN ĐỒ HIỆN TRẠNG ĐIỀU KIỆN TỰ NHIÊN, HIỆN TRẠNG PHÂN BỐ DÂN CƯ VÀ SỬ DỤNG ĐẤT'])).toMatchObject({ role: 'ht-sdd' });
    expect(guessRole('x.dwg', ['BẢN ĐỒ HIỆN TRẠNG HỆ THỐNG HẠ TẦNG KỸ THUẬT'])).toMatchObject({ role: 'ht-htkt' });
    expect(guessRole('QH_08 Ban do cap dien.dwg', [])).toMatchObject({ role: 'qh-dien' });
    expect(guessRole('QH_11 Ban do dinh huong quy hoach thoat nuoc.dwg', [])).toMatchObject({ role: 'qh-tn' });
    expect(guessRole('Xr_nen giao GIao thong.dwg', [])).toMatchObject({ role: 'xref' });
    expect(guessRole('khung fix a0.dwg', [])).toMatchObject({ role: 'xref' });
    expect(xrefNameRole('Xr_nen giao GIao thong.dwg')).toBe('qh-gt');
    expect(xrefNameRole('Xr_Nen Hien Trang.dwg')).toBe('ht-sdd');
    // "XRED_…" (xref đỏ) is an xref too, also when what follows names a map kind of its own (Đôn Châu: XRED_GIAO THONG)
    expect(guessRole('XRED_GIAO THONG.dwg', [])).toMatchObject({ role: 'xref' });
    expect(guessRole('xred HTHTKT.dwg', [])).toMatchObject({ role: 'xref' });
    expect(xrefNameRole('XRED_GIAO THONG.dwg')).toBe('qh-gt');
  });

  it('reads office shorthand in file names (hồ sơ Bình Phú: no "BẢN ĐỒ …" title anywhere)', () => {
    expect(guessRole('HT SDD.dwg', [])).toMatchObject({ role: 'ht-sdd' });
    expect(guessRole('HT HTKT.dwg', [])).toMatchObject({ role: 'ht-htkt' });
    expect(guessRole('QH SDD 2050.dwg', [])).toEqual({ role: 'qh-sdd', title: null, year: 2050 });
    expect(guessRole('QH SDD 2030.dwg', [])).toMatchObject({ role: 'qh-sdd', year: 2030 });
    expect(guessRole('QH CAPDIEN.dwg', [])).toMatchObject({ role: 'qh-dien' });
    expect(guessRole('QH CAPNUOC.dwg', [])).toMatchObject({ role: 'qh-nuoc' });
    expect(guessRole('QH GIAOTHONG.dwg', [])).toMatchObject({ role: 'qh-gt' });
    expect(guessRole('QH DHPTKG.dwg', [])).toMatchObject({ role: 'qh-ktcq' });
    expect(guessRole('QH01-SODOVITRI.dwg', [])).toMatchObject({ role: 'vitri' });
    // Base drawings are not maps.
    expect(guessRole('nen sdd.dwg', [])).toMatchObject({ role: 'other' });
    expect(guessRole('Nen day thua.dwg', [])).toMatchObject({ role: 'other' });
    expect(guessRole('XREF - KHUNG TEN BINH PHU.dwg', [])).toMatchObject({ role: 'xref' });
  });

  it('reads the title block over inset maps, the last year of a period, glued file names (Ngũ Lạc, Hàm Giang)', () => {
    // Inset maps on the sheet have longer "BẢN ĐỒ …" titles than the map itself.
    const ht = ['BẢN ĐỒ HIỆN TRẠNG ', 'BẢN ĐỒ KHÔNG ẢNH XÃ NGŨ LẠC', 'BẢN ĐỒ RANH ẤP XÃ NGŨ LẠC', 'TÊN CÔNG TRÌNH: QUY HOẠCH CHUNG XÃ NGŨ LẠC\nTÊN BẢN VẼ: BẢN ĐỒ HIỆN TRẠNG \n'];
    expect(guessRole('3.BD HIENTRANG QHC xa Ngu Lac.dwg', ht)).toMatchObject({ role: 'ht-sdd', title: 'BẢN ĐỒ HIỆN TRẠNG' });
    expect(guessRole('x.dwg', ['BẢN ĐỒ HIỆN TRẠNG', 'BẢN ĐỒ KHÔNG ẢNH XÃ NGŨ LẠC'])).toMatchObject({ role: 'ht-sdd' });
    expect(guessRole('12.dwg', ['BẢN ĐỒ SỬ DỤNG ĐẤT QUY HOẠCH - GIAI ĐOẠN TỪ NĂM 2040 - 2050 '])).toMatchObject({ role: 'qh-sdd', year: 2050 });
    expect(guessRole('10.dwg', ['BẢN ĐỒ SỬ DỤNG ĐẤT QUY HOẠCH - GIAI ĐOẠN 2026 - 2030'])).toMatchObject({ year: 2030 });
    expect(guessRole('9.13.BDSDĐ-GD 2040-2050.L2.dwg', [])).toMatchObject({ role: 'qh-sdd', year: 2050 });
    expect(guessRole('2.HIENTRANGHAMGIANG.dwg', [])).toMatchObject({ role: 'ht-sdd' });
    expect(guessRole('6.BĐINHHUONG-GIAOTHONG.dwg', [])).toMatchObject({ role: 'qh-gt' });
    expect(guessRole('9.BD DINHHUONG - THONGTINLL.dwg', [])).toMatchObject({ role: 'qh-ttll' });
    expect(guessRole('8.TTLIENLACHAMGIANG.dwg', [])).toMatchObject({ role: 'qh-ttll' });
  });

  it('finds the province of the dossier in the title block', () => {
    expect(provinceFromTexts(['QUY HOẠCH CHUNG XÃ LONG HIỆP, TỈNH VĨNH LONG ĐẾN NĂM 2050', 'TỈNH VĨNH LONG'])?.name).toBe('Vĩnh Long');
    expect(provinceFromTexts(['không có tên tỉnh'])).toBeNull();
    const guesses = [
      { lng: 0, lat: 0, lon0: 105, province: 'Hậu Giang' },
      { lng: 0, lat: 0, lon0: 105.5, province: 'Trà Vinh' },
    ];
    expect(guessesInProvince(guesses, provinceFromTexts(['TỈNH VĨNH LONG'])).map((g) => g.lon0)).toEqual([105.5]);
  });
  it('two former units of a merged province both fit: the KTT of the merged province first (Vinh Kim)', () => {
    const at = locateVn2000(1_088_500, 602_500); // Trà Vinh with 105°30', the sea off Bến Tre with 105°45'
    expect(new Set(at.map((g) => g.lon0)).size).toBeGreaterThan(1);
    expect(guessesInProvince(at, provinceFromTexts(['TỈNH VĨNH LONG']))[0].lon0).toBe(105.5);
    // no province in the drawings: what they mention
    expect(guessesInProvince(at, null, ['QL.53 ĐI P.TRÀ VINH'])[0].lon0).toBe(105.5);
    expect(guessesInProvince(at, null, ['ĐI BẾN TRE'])[0].lon0).toBe(105.75);
  });
});

describe('suggestions', () => {
  it('maps land use, infrastructure and boundaries by layer name', () => {
    expect(suggest('qh-sdd', 'DAT_XD_Khudancu', 'A')).toMatchObject({ target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất ở' });
    expect(suggest('ht-sdd', 'HK-QH-OLangXom', 'A')).toMatchObject({ target: 'HienTrang/HienTrangSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất ở' });
    expect(suggest('qh-sdd', 'LOGIOI_LINE', 'L').target).toBe('QuyHoach/QuyHoachCGDD_CGXDHanhLangHTKT/ChiGioiDuongDo_L');
    // layers of a cleaned drawing name their network (HTKT_<CD|CN|TN|TTLL|GT>_…): whatever the map they are drawn on
    expect(suggest('ht-sdd', 'HTKT_CD_Duongday', 'L', { closedShare: 0 }).target).toBe('HienTrang/HienTrangCapDien/MangLuoiPhanPhoiDien_L'); // "duong" in it, yet no road
    expect(suggest('qh-sdd', 'HTKT_CD_Duongday110kV', 'L', { closedShare: 0 })).toMatchObject({ target: 'QuyHoach/QuyHoachCapDien/MangLuoiPhanPhoiDien_L', phanLoai: 'Đường dây 110 kV' });
    expect(suggest('qh-tn', 'HTKT_TN_Tuyen_Nuocmua', 'L')).toMatchObject({ target: 'QuyHoach/QuyHoachChuanBiKyThuat/MangLuoiThoatNuocMua_L' }); // "htkttn" holds "tnt", which is not "nước thải"
    expect(suggest('ht-sdd', 'HTKT_GT_Cau_Betong', 'L', { closedShare: 1 })).toMatchObject({ target: 'HienTrang/HienTrangGiaoThong/CongTrinhGiaoThong_L', phanLoai: 'Cầu bê tông' }); // closed outline of a bridge, not a parcel
    // the survey base kept by a cleaned drawing is the terrain database, on whatever map it is drawn
    expect(suggest('ht-sdd', 'NEN_Diahinh_Bodat', 'L')).toMatchObject({ target: 'NenDiaHinh/NenDiaHinh/NenDiaHinh_L', phanLoai: 'Bờ đất' });
    // a manhole drawn only as closed outlines is a point; with a hatch of its own layer the hatch is the data
    expect(suggest('ht-htkt', 'HTKT_TN_Hoga_Nuocmua', 'L', { closedShare: 1 }).target).toBe('HienTrang/HienTrangChuanBiKyThuat/CongTrinhCBKT_P');
    expect(suggest('ht-htkt', 'HTKT_TN_Hoga_Nuocmua', 'L', { closedShare: 1, layerHasPolygons: true }).target).toBeNull();
    expect(suggest('qh-tn', 'HTKT_TN_Miengxa_Nuocmua', 'P')).toMatchObject({ target: 'QuyHoach/QuyHoachChuanBiKyThuat/CongTrinhCBKT_P', phanLoai: 'Miệng xả' });
    expect(suggest('qh-tn', 'HTKT_TN_Miengxa_Nuocthai', 'P').target).toMatch(/CongTrinhTNTvaVSMT_P$/);
    expect(suggest('qh-tn', 'NEN_Hientrang_Caubetong', 'L').target).toBeNull();
    expect(suggest('ht-sdd', 'NEN_Diahinh_Muongao', 'L')).toMatchObject({ target: 'NenDiaHinh/NenDiaHinh/NenDiaHinh_L', phanLoai: 'Mép sông, hồ' });
    expect(suggest('qh-sdd', 'NEN_Diahinh_Caodo', 'T', { numericShare: 1 })).toMatchObject({ target: 'NenDiaHinh/NenDiaHinh/DiemDoCao_P', phanLoai: 'Điểm độ cao' });
    expect(suggest('ht-sdd', 'NEN_Diahinh_Diem', 'P').target).toBe('NenDiaHinh/NenDiaHinh/DiemDoCao_P');
    expect(suggest('ht-sdd', 'NEN_Giaithua', 'L').target).toBeNull(); // the cadastral base stays in the CAD drawing only
    expect(suggest('qh-sdd', 'HTKT_GT_Giaothong', 'A')).toMatchObject({ target: 'QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_A', phanLoai: 'Mặt đường quy hoạch' });
    expect(suggest('qh-dien', 'HTKT_CD_Tuyen 22 kV', 'L')).toMatchObject({ target: 'QuyHoach/QuyHoachCapDien/MangLuoiPhanPhoiDien_L', phanLoai: 'Đường dây 22 kV' });
    expect(suggest('qh-dien', 'dien tram', 'A').target).toBe('QuyHoach/QuyHoachCapDien/CongTrinhCapDien_P');
    // Layers named as Thông tư 16 names them get the land use of their symbol (Phụ lục I), prefixes and Mục aside.
    expect(suggest('qh-sdd', 'DAT_NNK_Honuoc', 'A')).toMatchObject({ target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất sông, ngòi, kênh, rạch, suối, mặt nước' });
    expect(suggest('qh-sdd', 'DAT KXD Dancunongthon', 'A')).toMatchObject({ target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất ở' });
    expect(suggest('qh-sdd', 'QHDD_DAT_NNK_Honuoc', 'A').phanLoai).toBe('Đất sông, ngòi, kênh, rạch, suối, mặt nước');
    expect(suggest('ht-sdd', 'HT_DAT_KXD_Dancunongthon', 'A')).toMatchObject({ target: 'HienTrang/HienTrangSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất ở' });
    expect(tt16LandUse('datnnkhonuoc')).toBe('Đất sông, ngòi, kênh, rạch, suối, mặt nước');
    expect(tt16LandUse('datkxdkhudancu')).toBeNull(); // not a Thông tư name: the words of QCVN take over
    // "DUONG DIEN" is a power line, not a road: it only shares the word "đường".
    expect(suggest('qh-gt', 'DUONG DIEN', 'L').target).toBeNull(); // left for the user, not filed under traffic
    expect(suggest('qh-dien', 'DUONG DIEN', 'L')).toMatchObject({ target: 'QuyHoach/QuyHoachCapDien/MangLuoiPhanPhoiDien_L' });
    expect(suggest('ht-htkt', 'DUONG DAY DIEN', 'L').target).toMatch(/CapDien\/MangLuoiPhanPhoiDien_L$/);
    expect(suggest('qh-gt', 'DUONG NHUA', 'L').target).toMatch(/MangLuoiGiaoThongDuongBo_L$/);
    expect(suggest('qh-nuoc', 'CAPNUOC', 'L').target).toBe('QuyHoach/QuyHoachCapNuoc/MangLuoiCapNuoc_L');
    expect(suggest('qh-tn', 'THOAT NUOC MUA', 'L').target).toBe('QuyHoach/QuyHoachChuanBiKyThuat/MangLuoiThoatNuocMua_L');
    expect(suggest('qh-tn', 'HT_Nuoc mua_Ho ga', 'A')).toMatchObject({ target: 'QuyHoach/QuyHoachChuanBiKyThuat/CongTrinhCBKT_P', phanLoai: 'Hố ga thoát nước mưa' });
    expect(suggest('qh-tn', 'HT_Nuoc mua_Ho ga', 'L').target).toBeNull();
    expect(suggest('qh-gt', 'BV_Rg_Lapquyhoach', 'L', { closedShare: 1 }).target).toBe('QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A');
    expect(suggest('ht-htkt', 'CAODO', 'T', { numericShare: 1 }).target).toBe('HienTrang/HienTrangChuanBiKyThuat/CaoDoNen_P');
  });

  it('leaves annotation and repeated land use out, flags unknown layers', () => {
    for (const l of ['0', 'TEXT', 'G-CHU', 'KYHIEU', 'BV_Khungten', 'kichthuoc', 'Defpoints']) expect(suggest('qh-sdd', l, 'L').target, l).toBeNull();
    const bg = suggest('qh-gt', 'QHDD_DAT_XD_Congnghiep', 'A');
    expect(bg.target).toBeNull();
    expect(bg.unknown).toBeFalsy();
    expect(suggest('qh-gt', 'GIAO DUC_ TIEU HOC', 'A').unknown).toBeFalsy();
    expect(suggest('ht-sdd', 'layer hatch', 'A').unknown).toBe(true);
    expect(suggest('xref', 'DAT_XD_Khudancu', 'A').target).toBeNull();
  });

  it('knows the usual land use words', () => {
    expect(landUseOf(compactName('QHDD_DAT_XD_Cayxanhtheducthethao'))).toBe('Đất cây xanh, thể dục thể thao');
    expect(landUseOf(compactName('DATCHUASU DUNG'))).toBe('Đất chưa sử dụng');
    expect(landUseOf(compactName('MUONG_AO'))).toBe('Đất sông, ngòi, kênh, rạch, suối, mặt nước');
    expect(landUseOf(compactName('21-HaTang'))).toBe('Đất hạ tầng kỹ thuật');
  });
});

describe('boundary, inventory and features', () => {
  it('keeps what is inside the planning boundary', () => {
    const b = findBoundary(sdd)!;
    expect(b.area).toBe(16e6);
    const flags = insideFlags(sdd, b.ring);
    expect([...flags]).toEqual([1, 1, 1, 1, 1, 0, 0, 0, 1]);
  });

  it('builds land use areas with their labels, the boundary for both databases, nothing from the legend', () => {
    const parsed = [{ id: 'd1', name: 'QH06.dwg', path: 'QH06.dwg', doc: sdd }];
    const a = analyzeDrawings(parsed);
    expect(a.drawings[0]).toMatchObject({ role: 'qh-sdd', year: 2050, included: true });
    const m = initialMapping(a, null);
    // The hatch colour (số 57) makes its own row inside the layer.
    expect(a.section).toBe(7);
    expect(m.get(rowKey('d1', 'DAT_XD_Khudancu', 'A', 'c7f7f3f'))).toMatchObject({ target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A', source: 'auto' });
    const built = buildFeatures([{ id: 'd1', name: 'QH06.dwg', doc: sdd, inside: a.inside.get('d1')!, color: colorContexts(a).get('d1') }], m, { boundary: a.boundary!.ring, sourceInGhiChu: true });
    const cls = (t: string) => built.classes.find((c) => c.target === t);
    const lu = cls('QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A')!;
    expect(lu.features).toHaveLength(2);
    expect(lu.features[0]).toMatchObject({ tenDoiTuong: 'KHU DÂN CƯ LONG HIỆP', phanLoai: 'Đất ở', ghiChu: 'Nguồn: QH06.dwg · DAT_XD_Khudancu' });
    expect(lu.features[0].geometry.type).toBe('MultiPolygon');
    expect(cls('QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A')!.features).toHaveLength(1);
    expect(cls('QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A')!.features[0].tenDoiTuong).toBeNull();
    expect(cls('HienTrang/ViTriRanhGioi/RanhGioiQuyHoach_A')).toBeUndefined(); // no existing-state data
  });

  it('converts geometry kinds and merges duplicates', () => {
    const d = doc([
      poly('tram', sq(X0, Y0, 4)),
      poly('tram', sq(X0 + 0.2, Y0 + 0.2, 3.5)), // same symbol, second hatch
      line('ong', [
        [X0, Y0],
        [X0 + 100, Y0],
      ]),
      line('ong', [
        [X0, Y0],
        [X0 + 100, Y0],
      ]), // drawn twice
      line('vung', sq(X0, Y0, 50), true),
      line('vung', [
        [X0, Y0],
        [X0 + 5, Y0 + 5],
      ]), // open: cannot become an area
    ]);
    const inside = new Uint8Array(d.entities.length).fill(1);
    const m = new Map<string, MappingEntry>([
      [rowKey('a', 'tram', 'A'), { target: 'QuyHoach/QuyHoachCapDien/CongTrinhCapDien_P', phanLoai: 'Trạm biến áp' }],
      [rowKey('a', 'ong', 'L'), { target: 'QuyHoach/QuyHoachCapNuoc/MangLuoiCapNuoc_L', phanLoai: '' }],
      [rowKey('a', 'vung', 'L'), { target: 'QuyHoach/QuyHoachCapNuoc/PhanVungCapNuoc_A', phanLoai: '' }],
    ]);
    const built = buildFeatures([{ id: 'a', name: 'a.dwg', doc: d, inside }], m, { boundary: null, sourceInGhiChu: false });
    const n = (t: string) => built.classes.find((c) => c.target === t)?.features.length;
    expect(n('QuyHoach/QuyHoachCapDien/CongTrinhCapDien_P')).toBe(1);
    expect(n('QuyHoach/QuyHoachCapNuoc/MangLuoiCapNuoc_L')).toBe(1);
    expect(n('QuyHoach/QuyHoachCapNuoc/PhanVungCapNuoc_A')).toBe(1);
    expect(built.notes.join(' ')).toMatch(/1 đường hở/);
    expect(built.notes.join(' ')).toMatch(/2 đối tượng trùng/);
  });

  it('turns hatch rings into polygons with holes', () => {
    const polys = ringsToPolygons([sq(0, 0, 10), sq(2, 2, 2), sq(20, 20, 5)]);
    expect(polys).toHaveLength(2);
    expect(polys[0]).toHaveLength(2);
  });
});

describe('templates', () => {
  it('saves decisions, reapplies them and ignores bad input', () => {
    const a = analyzeDrawings([{ id: 'd1', name: 'QH06.dwg', path: 'QH06.dwg', doc: sdd }]);
    const m = initialMapping(a, null);
    m.set(rowKey('d1', 'long duong', 'L'), { target: 'QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_L', phanLoai: 'Đường trục', source: 'manual', reason: '' });
    const t = mergeTemplate(emptyTemplate(), templateDecisions(a.drawings, a.rows, m));
    const back = readTemplate(JSON.parse(JSON.stringify(t)));
    expect(back.rules.some((r) => r.layer === 'longduong' && r.phanLoai === 'Đường trục')).toBe(true);
    const again = initialMapping(a, back);
    expect(again.get(rowKey('d1', 'long duong', 'L'))).toMatchObject({ target: 'QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_L', source: 'template' });
    expect(() => readTemplate({ format: 'x' })).toThrow(TemplateError);
    const cleaned = readTemplate({ format: 'ledat-gis-layer-map', version: 1, rules: [{ role: 'qh-sdd', layer: 'a', kind: 'A', target: 'QuyHoach/Bad/Cls_A' }, { role: 'qh-sdd', layer: 'b', kind: 'T', target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A' }] });
    expect(cleaned.rules).toEqual([]);
  });
});

describe('xrefs and writing', () => {
  it('resolves an xref in the host folder first, copies of the same file once', () => {
    const files = [
      { id: '1', name: 'Xr_Mat nuoc.dwg', path: '3/Xr_Mat nuoc.dwg', size: 10 },
      { id: '2', name: 'Xr_Mat nuoc.dwg', path: '4/Xr_Mat nuoc.dwg', size: 10 },
      { id: '3', name: 'Xr_Nen Hien Trang.dwg', path: '2/Xr_Nen Hien Trang.dwg', size: 5 },
      { id: '4', name: 'Xr_Nen Hien Trang.dwg', path: '4/Xr_Nen Hien Trang.dwg', size: 6 },
    ];
    expect(resolveXref('Xr_Mat nuoc', '4/QH07.dwg', files)?.id).toBe('1');
    expect(resolveXref('Xr_Nen Hien Trang', '4/QH07.dwg', files)?.id).toBe('4');
    expect(resolveXref('Không có', '4/QH07.dwg', files)).toBeNull();
  });

  it('writes the coordinate system the check recognises', () => {
    const sr = parseSr(tt16Wkt(105.5, 3));
    expect(sr).toMatchObject({ name: 'VN-2000_TM-3_105-30', vn2000: true, lon0: 105.5, zone: 3 });
    const plan = planStage1(
      [
        { target: 'QuyHoach/A/B_A', db: 'QuyHoach', dataset: 'A', cls: 'B_A', geom: 'A', features: [], styles: [] },
        { target: 'QuyHoach/A/C_L', db: 'QuyHoach', dataset: 'A', cls: 'C_L', geom: 'L', features: [], styles: [] },
      ],
      'WKT',
    );
    expect(plan.steps[0].args).not.toContain('-update');
    expect(plan.steps[1].args).toContain('-update');
    expect(plan.steps[1].args).toEqual(expect.arrayContaining(['-nln', 'C_L', '-nlt', 'MULTILINESTRING', 'FEATURE_DATASET=A']));
  });
});

describe('summary drawing (DXF)', () => {
  it('keeps hatch patterns, colours and texts, layers by class and phanLoai', async () => {
    const { summaryDocument } = await import('@/lib/dwg2gdb');
    const { toDxf } = await import('@/lib/export/dxf');
    const { parseHatchPattern } = await import('@/lib/cad/dxf/entities');
    const hatch = { angle: 0, scale: 8, double: false, type: 1, lines: [{ angle: 90, base: [0, 0] as Vec2, offset: [-5.6569, 5.6569] as Vec2, dashes: [1.5, -9.8137] }] };
    const d = doc([
      { kind: 'polygon', layer: 'DAT_NN_Tronglua', color: '#33cc33', rings: [sq(X0, Y0, 50)], fillOpacity: 0.35, pattern: 'GRASS', hatch },
      text('G-CHU', 'ĐẤT TRỒNG LÚA', [X0 + 25, Y0 + 25]),
    ]);
    const inside = new Uint8Array(d.entities.length).fill(1);
    const m = new Map<string, MappingEntry>([[rowKey('a', 'DAT_NN_Tronglua', 'A'), { target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất trồng lúa' }]]);
    const s = summaryDocument([{ id: 'a', name: 'a.dwg', doc: d, inside, role: 'qh-sdd' }], m, { boundary: null, texts: true });
    expect(s.layers.map((l) => l.name)).toEqual(['QH_Chu_G-CHU', 'QH_ChucNangSuDungDat_A_Đất trồng lúa']);
    const dxf = toDxf(s, { units: 'm', layers: s.layers.map((l) => l.name) });
    expect(dxf).toMatch(/\n2\nGRASS\n70\n0\n/);
    expect(dxf).toContain('ĐẤT TRỒNG LÚA');
    // Read back: the pattern lines survive.
    const lines = dxf.split('\n');
    const start = lines.indexOf('HATCH');
    const groups: { code: number; value: string }[] = [];
    for (let i = start + 1; i + 1 < lines.length && lines[i] !== '0'; i += 2) groups.push({ code: Number(lines[i]), value: lines[i + 1] });
    const back = parseHatchPattern(groups);
    expect(back).toMatchObject({ scale: 8, lines: [{ angle: 90, offset: [-5.6569, 5.6569], dashes: [1.5, -9.8137] }] });
  });
});

describe('QGIS project name', () => {
  it('comes from the title block and stays a clean file name', async () => {
    const { cleanProjectName, projectNameFromTexts } = await import('@/lib/dwg2gdb');
    expect(projectNameFromTexts(['QUY HOẠCH CHUNG XÃ LONG HIỆP, TỈNH VĨNH LONG ĐẾN NĂM 2050'])).toBe('QHC_XaLongHiep');
    expect(projectNameFromTexts(['QUY HOẠCH PHÂN KHU PHƯỜNG NINH KIỀU THÀNH PHỐ CẦN THƠ'])).toBe('QPK_PhuongNinhKieu');
    expect(cleanProjectName('QHC_XaLongHiep')).toBe('QHC_XaLongHiep');
    expect(cleanProjectName('qhc xã long hiệp')).toBe('QhcXaLongHiep');
    expect(cleanProjectName('  ')).toBe('DoAnQuyHoach');
  });
});

describe('administrative unit names', () => {
  it('recognises unit labels by their text, not their layer', async () => {
    const { adminName } = await import('@/lib/dwg2gdb');
    expect(adminName('ẤP TRÀ SẤT')).toEqual({ name: 'ẤP TRÀ SẤT', kind: 'Ấp' });
    expect(adminName('X. HÀM GIANG')).toEqual({ name: 'X. HÀM GIANG', kind: 'Xã' });
    expect(adminName('Xã Trà Cú')).toEqual({ name: 'Xã Trà Cú', kind: 'Xã' });
    expect(adminName('KHÓM 3')).toEqual({ name: 'KHÓM 3', kind: 'Khóm' });
    expect(adminName('ẤP 12B')).toEqual({ name: 'ẤP 12B', kind: 'Ấp' });
    expect(adminName('XÓM CHÙA')?.kind).toBe('Xóm');
    expect(adminName('BẢN MƯỜNG')?.kind).toBe('Bản'); for (const t of ['TT. PHÁT DIỆM', 'TT. VĂN ĐIỂN', 'TT. TRÀ CÚ']) expect(adminName(t)?.kind, t).toBe('Thị trấn');
    for (const t of ['ẤP', 'P. 7', 'KHÓM 1234', 'BẢN ĐỒ VỊ TRÍ', 'BẢN VẼ SỐ 5', 'LÀNG NGHỀ GỐM', 'KHÓM 3 VÀ KHÓM 4', 'TT. DƯỠNG SINH', 'TT. VĂN HÓA XÃ']) expect(adminName(t), t).toBeNull();
    expect(adminName('XÃ NHỊ TRƯỜNG VÀ\nXÃ TẬP SƠN')).toBeNull();
    expect(adminName('HƯỚNG ĐI\nXÃ NHỊ TRƯỜNG')).toBeNull();
    expect(adminName('ÁP LỰC NƯỚC')).toBeNull();
    expect(adminName('XÃ LONG HIỆP, TỈNH VĨNH LONG')).toBeNull();
  });

  it('adds one point per name into TenDonViHanhChinh_P', () => {
    const d = doc([text('TEXT', 'ẤP TRÀ SẤT', [X0 + 10, Y0 + 10], 5), text('G-CHU', 'ẤP TRÀ SẤT', [X0 + 900, Y0 + 900], 9), text('G-CHU', 'ẤP CHỢ', [X0 + 50, Y0 + 50])]);
    const built = buildFeatures([{ id: 'a', name: 'a.dwg', doc: d, inside: new Uint8Array(3).fill(1) }], new Map(), { boundary: null, sourceInGhiChu: false });
    const c = built.classes.find((x) => x.cls === 'TenDonViHanhChinh_P')!;
    // phanLoai = the TÊN ĐỊA DANH entry of Phụ lục I, Mục 1; the unit word stays in ghiChu.
    expect(c.features.map((f) => [f.tenDoiTuong, f.phanLoai, f.ghiChu, f.geometry.type === 'Point' ? f.geometry.coordinates : null])).toEqual([
      ['ẤP TRÀ SẤT', 'Tên thôn, xóm, ấp, bản', 'Ấp', [X0 + 900, Y0 + 900]],
      ['ẤP CHỢ', 'Tên thôn, xóm, ấp, bản', 'Ấp', [X0 + 50, Y0 + 50]],
    ]);
  });
});

describe('plan unit', () => {
  it('reads the commune / ward of the plan from its title', async () => {
    const { planUnitFromTitle } = await import('@/lib/dwg2gdb');
    expect(planUnitFromTitle('QUY HOẠCH CHUNG XÃ LONG HIỆP, TỈNH VĨNH LONG ĐẾN NĂM 2050')).toBe('XÃ LONG HIỆP');
    expect(planUnitFromTitle('Quy hoạch phân khu phường Ninh Kiều thành phố Cần Thơ')).toBe('PHƯỜNG NINH KIỀU');
    expect(planUnitFromTitle('BẢN ĐỒ GIAO THÔNG')).toBeNull();
  });
});

it('plan unit survives line breaks in the title', async () => {
  const { planUnitFromTitle } = await import('@/lib/dwg2gdb');
  expect(planUnitFromTitle('QUY HOẠCH CHUNG\nXÃ   LONG HIỆP, TỈNH VĨNH LONG')).toBe('XÃ LONG HIỆP');
});

describe('template attributes', () => {
  const pt = { type: 'Point' as const, coordinates: [0, 0] };
  it('codes every land use label of the suggestions in ChucNangSuDungDatM1', () => {
    for (const [, label] of LAND_USE) {
      const a = templateAttributes({ db: 'QuyHoach', cls: 'ChucNangSuDungDat_A', geom: 'A' }, { geometry: pt, tenDoiTuong: null, phanLoai: label, ghiChu: null });
      expect(a.chucNangSuDungDatMuc1, label).toMatch(/^\d+$/);
    }
    expect(templateAttributes({ db: 'HienTrang', cls: 'ChucNangSuDungDat_A', geom: 'A' }, { geometry: pt, tenDoiTuong: null, phanLoai: 'Đất ở', ghiChu: null })).toEqual({ chucNangSuDungDatMuc1: '52' });
  });
  it('fills loaiTenDVHC and chieuDai', () => {
    expect(templateAttributes({ db: 'QuyHoach', cls: 'TenDonViHanhChinh_P', geom: 'P' }, { geometry: pt, tenDoiTuong: 'Long Hiệp', phanLoai: 'Xã', ghiChu: null })).toEqual({ loaiTenDVHC: '3' });
    expect(templateAttributes({ db: 'QuyHoach', cls: 'TenDonViHanhChinh_P', geom: 'P' }, { geometry: pt, tenDoiTuong: 'Ấp 1', phanLoai: 'Ấp', ghiChu: null })).toEqual({});
    const line = { type: 'MultiLineString' as const, coordinates: [[[0, 0], [3, 4], [3, 10]]] };
    const cls = TT16_SCHEMA.databases.QuyHoach.flatMap((d) => d.classes).find((c) => c.geom === 'L' && c.fields.some((f) => f.name === 'chieuDai'))!;
    expect(templateAttributes({ db: 'QuyHoach', cls: cls.name, geom: 'L' }, { geometry: line, tenDoiTuong: null, phanLoai: null, ghiChu: null }).chieuDai).toBe(11);
  });
});

describe('lines written to an area class (đường → vùng)', () => {
  const ranh = 'QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A';
  // A 200 m square boundary drawn as 4 LINE-like pieces (one reversed), a polyline whose last vertex is back on
  // the first but without the closed flag, and a dangling open line.
  const pieces: CadEntity[] = [
    line('ranh', [[X0, Y0], [X0 + 200, Y0]]),
    line('ranh', [[X0 + 200, Y0], [X0 + 200, Y0 + 200]]),
    line('ranh', [[X0, Y0 + 200], [X0 + 200, Y0 + 200.004]]), // reversed, ends meet within the snap tolerance
    line('ranh', [[X0, Y0 + 200], [X0, Y0]]),
    line('ranh', [...sq(X0 + 500, Y0, 100), [X0 + 500, Y0]]), // closed by its vertices, flag off
    line('ranh', [[X0 + 900, Y0], [X0 + 950, Y0 + 30]]), // open: no area
  ];

  it('chains pieces into rings and treats a vertex-closed polyline as closed', () => {
    expect(isClosedLine([...sq(0, 0, 10), [0, 0]], false)).toBe(true);
    expect(isClosedLine([[0, 0], [10, 0], [10, 10]], false)).toBe(false);
    const { rings, used } = chainRings(pieces.slice(0, 4).map((e) => (e as Extract<CadEntity, { kind: 'polyline' }>).points));
    expect(rings).toHaveLength(1);
    expect(used).toBe(4);
    expect(Math.round(ringArea(rings[0]))).toBe(40000);
  });

  it('counts the areas a row gives and warns about what is dropped', () => {
    const rows = layerRows('a', doc(pieces), new Uint8Array(pieces.length).fill(1));
    const r = rows.find((x) => x.layer === 'ranh' && x.kind === 'L')!;
    expect(r).toMatchObject({ count: 6, closed: 1, chained: 1, openLeft: 1 });
    expect(rowFeatureCount(r, 'A')).toBe(2);
    const note = conversionNote(r, 'A')!;
    expect(note.text).toMatch(/2 vùng \(1 vùng nối từ các đoạn hở\)/);
    expect(note.warn).toMatch(/1 đường hở/);
    expect(conversionNote({ ...r, closed: 0, chained: 0, openLeft: 3 }, 'A')!.warn).toMatch(/không tạo được vùng nào/);
    expect(conversionNote(r, 'L')).toBeNull();
    expect(conversionNote({ ...r, kind: 'T' }, 'P')!.text).toMatch(/tenDoiTuong/);
  });

  it('builds the areas, the boundary included', () => {
    const d = doc(pieces);
    const built = buildFeatures([{ id: 'a', name: 'a.dwg', doc: d, inside: new Uint8Array(pieces.length).fill(1) }], new Map([[rowKey('a', 'ranh', 'L'), { target: ranh, phanLoai: 'Ranh giới lập quy hoạch' }]]), {
      boundary: null,
      sourceInGhiChu: false,
    });
    expect(built.classes.find((c) => c.target === ranh)?.features).toHaveLength(2);
    expect(built.notes.join(' ')).toMatch(/Nối 1 vùng từ các đoạn/);
    expect(built.notes.join(' ')).toMatch(/Bỏ qua 1 đường hở/);
    // The planning boundary is found even when drawn in pieces.
    const b = findBoundary(doc(pieces.slice(0, 4).map((e) => ({ ...e, layer: 'BV_Rg_Lapquyhoach' }))));
    expect(Math.round(b!.area)).toBe(40000);
  });
});

describe('the same outline read from two maps', () => {
  it('is one feature even when one copy has an extra (collinear) vertex', () => {
    const target = 'QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A';
    const a: CadEntity = { kind: 'polygon', layer: 'R', color: '#ff0000', fillOpacity: 0.5, rings: [[[0, 0], [100, 0], [100, 100], [0, 100]]] };
    const b: CadEntity = { kind: 'polygon', layer: 'R', color: '#ff0000', fillOpacity: 0.5, rings: [[[0, 0], [50, 0], [100, 0], [100, 100], [0, 100]]] };
    const m = new Map([[rowKey('a', 'R', 'A'), { target, phanLoai: 'Ranh giới lập quy hoạch' }], [rowKey('b', 'R', 'A'), { target, phanLoai: 'Ranh giới lập quy hoạch' }]]);
    const one = (id: string, e: CadEntity) => ({ id, name: `${id}.dwg`, doc: doc([e]), inside: new Uint8Array(1).fill(1) });
    const built = buildFeatures([one('a', a), one('b', b)], m, { boundary: null, sourceInGhiChu: false });
    expect(built.classes.find((c) => c.target === target)?.features).toHaveLength(1);
  });
});

describe('rectangle drawn round a label (nghi khung nhãn tên)', () => {
  const hatch = (ring: Vec2[]): CadEntity => ({ kind: 'polygon', layer: 'QHDD_DAT_XD_Dato', color: '#ffcc00', fillOpacity: 0.5, rings: [ring] });
  const text: CadEntity = { kind: 'text', layer: 'TEXT', color: '#000000', text: 'TRƯỜNG TH ĐÔN XUÂN A', position: [152, 162], height: 8, rotation: 0, hAlign: 'left', vAlign: 'top', box: { w: 105, h: 20 } };
  const entities = [hatch([[0, 0], [400, 0], [400, 300], [0, 300]]), hatch([[149, 138], [259, 138], [259, 164], [149, 164]]), text];
  const rows = layerRows('a', doc(entities), new Uint8Array(entities.length).fill(1));
  const row = rows.find((r) => r.layer === 'QHDD_DAT_XD_Dato' && r.kind === 'A')!;
  it('is counted in the row of its layer, with the index and the label it frames', () => {
    expect(row.count).toBe(2);
    expect(row.labelBoxes).toBe(1);
    expect(row.labelBoxIndexes).toEqual([1]);
    expect(row.labelBoxSamples).toEqual(['TRƯỜNG TH ĐÔN XUÂN A']);
  });
  it('marks a land-use row for review with the reason (the mapping itself is unchanged)', () => {
    const m = initialMapping({ drawings: [{ id: 'a', role: 'qh-sdd' }], rows } as never, null).get(row.key)!;
    expect(m.target).toMatch(/ChucNangSuDungDat_A$/);
    expect(m.review).toBe(true);
    expect(m.reason).toContain('MTEXT');
  });
  it('does not mark a row without such boxes', () => {
    const plain = layerRows('a', doc([entities[0]]), new Uint8Array(1).fill(1)).find((r) => r.kind === 'A')!;
    expect(plain.labelBoxes).toBeUndefined();
  });
});

describe('suspect label boxes are put in their layer row (suggested, not left out)', () => {
  const hatch3 = (ring: Vec2[]): CadEntity => ({ kind: 'polygon', layer: 'QHDD_DAT_XD_Dato', color: '#ffcc00', fillOpacity: 0.5, rings: [ring] });
  const label: CadEntity = { kind: 'text', layer: 'TEXT', color: '#000000', text: 'TRƯỜNG TH ĐÔN XUÂN A', position: [205, 152], height: 8, rotation: 0, hAlign: 'center', vAlign: 'middle' };
  const entities = [hatch3([[0, 0], [400, 0], [400, 300], [0, 300]]), hatch3([[150, 140], [260, 140], [260, 164], [150, 164]]), label];
  const flags = new Uint8Array(entities.length).fill(1);
  it('lists the suspect of the row with its text, rule and size, and leaves the exact boundaries out of it', () => {
    const rows = layerRows('a', doc(entities), flags, undefined, undefined, findSuspectBoxes({ entities }, flags));
    const row = rows.find((r) => r.layer === 'QHDD_DAT_XD_Dato' && r.kind === 'A')!;
    expect(row.suspects).toHaveLength(1);
    expect(row.suspects![0]).toMatchObject({ i: 1, text: 'TRƯỜNG TH ĐÔN XUÂN A', why: 'fit' });
    expect(row.labelBoxes).toBeUndefined(); // nothing is an exact MTEXT boundary here
  });
  it('a row without suspects has none', () => {
    const rows = layerRows('a', doc([entities[0]]), new Uint8Array(1).fill(1));
    expect(rows.find((r) => r.kind === 'A')!.suspects).toBeUndefined();
  });
});

describe('rectangles round labels are left out by default', () => {
  const hatch2 = (ring: Vec2[]): CadEntity => ({ kind: 'polygon', layer: 'QHDD_DAT_XD_Dato', color: '#ffcc00', fillOpacity: 0.5, rings: [ring] });
  const label: CadEntity = { kind: 'text', layer: 'TEXT', color: '#000000', text: 'TRƯỜNG TH ĐÔN XUÂN A', position: [152, 162], height: 8, rotation: 0, hAlign: 'left', vAlign: 'top', box: { w: 105, h: 20 } };
  const entities = [hatch2([[0, 0], [400, 0], [400, 300], [0, 300]]), hatch2([[149, 138], [259, 138], [259, 164], [149, 164]]), label];
  const rows = layerRows('a', doc(entities), new Uint8Array(entities.length).fill(1));
  const row = rows.find((r) => r.layer === 'QHDD_DAT_XD_Dato' && r.kind === 'A')!;
  const mapping = () => initialMapping({ drawings: [{ id: 'a', role: 'qh-sdd' }], rows } as never, null);
  it('lists the box (drawing id → entity indexes) of a land-use row', () => {
    const ex = defaultExcludedBoxes(rows, mapping());
    expect([...(ex.get('a') ?? [])]).toEqual([1]);
  });
  it('leaves a row the user mapped by hand, and a row that is not land use, alone', () => {
    const m = mapping();
    m.set(row.key, { ...m.get(row.key)!, source: 'manual' });
    expect(defaultExcludedBoxes(rows, m).size).toBe(0);
    const other = mapping();
    other.set(row.key, { ...other.get(row.key)!, target: 'QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_L' });
    expect(defaultExcludedBoxes(rows, other).size).toBe(0);
  });
});

describe('the planning boundary drawn as an open line (gap < 2 %)', () => {
  // a 400 × 400 square with 40 vertices per side, the last stretch (a 3 m gap) left out: one open polyline
  const pts: [number, number][] = [];
  for (let k = 0; k <= 40; k++) pts.push([k * 10, 0]);
  for (let k = 1; k <= 40; k++) pts.push([400, k * 10]);
  for (let k = 1; k <= 40; k++) pts.push([400 - k * 10, 400]);
  for (let k = 1; k <= 39; k++) pts.push([0, 400 - k * 10]);
  const ranhLine: CadEntity = { kind: 'polyline', layer: 'BV_Rg_Lapquyhoach', color: '#ff0000', points: pts, closed: false, width: 5 };
  const target = 'QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A';
  it('is told apart from a plain open line, counted as closed in its row and written as the area', () => {
    expect(nearlyClosedOutline(pts)).toBe(true);
    expect(nearlyClosedOutline(pts.slice(0, 80))).toBe(false); // two sides of the square only
    const d = doc([ranhLine]);
    const row = layerRows('a', d, new Uint8Array(1).fill(1)).find((r) => r.layer === 'BV_Rg_Lapquyhoach')!;
    expect(row.closed).toBe(1);
    const built = buildFeatures([{ id: 'a', name: 'a.dwg', doc: d, inside: new Uint8Array(1).fill(1) }], new Map([[rowKey('a', 'BV_Rg_Lapquyhoach', 'L'), { target, phanLoai: 'Ranh giới lập quy hoạch' }]]), { boundary: null, sourceInGhiChu: false });
    expect(built.classes.find((c) => c.target === target)?.features).toHaveLength(1);
  });
});

describe('sweep selection (Biên tập)', () => {
  const tag = (e: CadEntity, i: number): CadEntity => ({ ...e, handle: previewHandle(i) });
  const d = doc(
    [
      poly('dat', sq(0, 0, 10)), // wholly inside the sweep
      poly('dat', sq(15, 0, 10)), // straddles the sweep edge (x = 20)
      line('duong', [[1, 1], [5, 5]]), // inside, but its layer is not mapped
      text('dat', 'ĐẤT LÚA', [50, 50]), // outside
    ].map(tag),
  );
  const sweep: Vec2[] = [[-1, -1], [20, -1], [20, 20], [-1, 20]];
  it('selects mapped objects wholly inside, or touching', () => {
    expect(previewIndex(previewHandle(7))).toBe(7);
    expect(previewIndex('2A3F')).toBeNull();
    expect(sweepSelect(d, sweep, new Set(['dat']), false)).toEqual([0]);
    expect(sweepSelect(d, sweep, new Set(['dat']), true)).toEqual([0, 1]);
    expect(sweepSelect(d, sweep, new Set(['dat', 'duong']), false)).toEqual([0, 2]);
    // A sweep drawn inside a big patch catches it in "touch" mode.
    expect(sweepSelect(d, [[2, 2], [4, 2], [4, 4]], new Set(['dat']), true)).toEqual([0]);
  });
  it('crossing catches objects passing through the box or around it (AutoCAD crossing)', () => {
    const d2 = doc(
      [
        line('duong', [[-50, 5], [50, 5]]), // passes through the box, no vertex inside
        line('lo', [...sq(-50, -50, 100), [-50, -50]]), // closed by its vertices, the box inside it
        line('lo', [[100, 100], [120, 120]]), // far away
      ].map(tag),
    );
    const box: Vec2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const all = new Set(['duong', 'lo']);
    expect(sweepSelect(d2, box, all, false)).toEqual([]);
    expect(sweepSelect(d2, box, all, true)).toEqual([0, 1]);
  });
});

describe('edit view: what the geodatabases get', () => {
  const ranh = 'QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A';
  const dat = 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A';
  // Drawing a: a lot (hatch) + a boundary in 2 pieces; drawing b: the same lot again (duplicate).
  const a = doc([
    poly('dat', sq(X0, Y0, 50)),
    line('ranh', [[X0 - 10, Y0 - 10], [X0 + 100, Y0 - 10], [X0 + 100, Y0 + 100]]),
    line('ranh', [[X0 + 100, Y0 + 100], [X0 - 10, Y0 + 100], [X0 - 10, Y0 - 10]]),
  ]);
  const b = doc([poly('dat', sq(X0, Y0, 50))]);
  const m = new Map<string, MappingEntry>([
    [rowKey('a', 'dat', 'A'), { target: dat, phanLoai: 'Đất ở' }],
    [rowKey('b', 'dat', 'A'), { target: dat, phanLoai: 'Đất ở' }],
    [rowKey('a', 'ranh', 'L'), { target: ranh, phanLoai: '' }],
  ]);
  const built = buildFeatures(
    [
      { id: 'a', name: 'a.dwg', doc: a, inside: new Uint8Array(3).fill(1) },
      { id: 'b', name: 'b.dwg', doc: b, inside: new Uint8Array(1).fill(1) },
    ],
    m,
    { boundary: null, sourceInGhiChu: false },
  );

  it('remembers the CAD objects of every feature (duplicates as alternatives, chained pieces together)', () => {
    const lot = built.classes.find((c) => c.target === dat)!.features;
    expect(lot).toHaveLength(1);
    expect(lot[0].refs).toEqual([[['a', 0]], [['b', 0]]]);
    const outline = built.classes.find((c) => c.target === ranh)!.features;
    expect(outline[0].refs).toEqual([[['a', 1], ['a', 2]]]);
  });

  it('builds one view per geodatabase and tells which features are still written', () => {
    expect(outputDatabases(built.classes)).toEqual([{ db: 'QuyHoach', count: 2 }]);
    const v = outputView(built.classes, 'QuyHoach');
    expect(v.doc.layers.map((l) => l.name)).toEqual(['QuyHoachSuDungDat / ChucNangSuDungDat_A', 'ViTriRanhGioi / RanhGioiQuyHoach_A']);
    expect(v.doc.entities.every((e) => previewIndex(e.handle) !== null)).toBe(true);
    const lotRefs = v.refs[previewIndex(v.doc.entities[0].handle)!];
    // Left out in one drawing only: the duplicate of the other one is still written.
    expect(featureKept(lotRefs, new Map([['a', new Set([0])]]))).toBe(true);
    expect(featureKept(lotRefs, new Map([['a', new Set([0])], ['b', new Set([0])]]))).toBe(false);
    // One piece of a chained outline left out: the outline is gone.
    expect(featureKept([[['a', 1], ['a', 2]]], new Map([['a', new Set([2])]]))).toBe(false);
  });
});

it('the label of a neighbouring commune is no unit of the plan', async () => {
  const { buildFeatures } = await import('@/lib/dwg2gdb');
  const text = (t: string, x: number, y: number) => ({ kind: 'text' as const, layer: 'TEXT', color: '#000000', text: t, position: [x, y] as [number, number], height: 20, rotation: 0, hAlign: 'left' as const, vAlign: 'baseline' as const });
  const ring: [number, number][] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]];
  const doc = { units: 'm', crs: null, layers: [], bbox: [[0, 0], [1000, 1000]] as [[number, number], [number, number]], warnings: [], entities: [text('ẤP MAI HƯƠNG', 300, 300), text('ẤP THÔN RÔN', 300, 600), text('THÔN RÔN', 300, 560), text('XÃ MỸ LONG', 990, 500)] };
  const run = (planUnit: string | null) => {
    const r = buildFeatures([{ id: 'a', name: 'a', doc, inside: [true, true, true, true] }] as never, new Map(), { boundary: ring, sourceInGhiChu: false, planUnit });
    return { names: r.classes.find((c) => c.target.endsWith('TenDonViHanhChinh_P'))!.features.map((f) => f.tenDoiTuong), notes: r.notes.join(' ') };
  };
  const plan = run('XÃ VINH KIM');
  expect(plan.names).toEqual(['ẤP MAI HƯƠNG', 'ẤP THÔN RÔN', 'XÃ VINH KIM']);
  expect(plan.notes).toContain('XÃ MỸ LONG');
  expect(run(null).names).toContain('XÃ MỸ LONG');
});
