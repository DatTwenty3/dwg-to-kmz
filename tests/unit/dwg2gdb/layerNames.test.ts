/**
 * Layer names → class, one line per name: the official infrastructure layers of Thông tư 16 (Mục 8) and names of real
 * drawings that were once read wrongly because a short word was found inside a longer one ("ống" in "giao thông").
 */
import { describe, expect, it } from 'vitest';
import { suggest, type GeomKind, type LayerFacts, type RoleId } from '@/lib/dwg2gdb';

const is = (role: RoleId, layer: string, kind: GeomKind, facts: LayerFacts = {}) => {
  const s = suggest(role, layer, kind, facts);
  return s.target ? s.target.split('/').pop()! : s.unknown ? '?' : '-';
};

describe('layers named as in Mục 8', () => {
  const names: [string, GeomKind, string][] = [
    ['CD_Tuyen', 'L', 'MangLuoiPhanPhoiDien_L'],
    ['CD_Tram', 'P', 'CongTrinhCapDien_P'],
    ['CD_Chieusang', 'L', 'MangLuoiChieuSang_L'],
    ['CN_Tuyen', 'L', 'MangLuoiCapNuoc_L'],
    ['CN_Tram', 'P', 'CongtrinhCapNuocPCCC_P'],
    ['CN_Congtrinh', 'P', 'CongtrinhCapNuocPCCC_P'],
    ['TN_Tuyen', 'L', 'MangLuoiThoatNuocMua_L'],
    ['TN_Tuyen', 'P', 'CongTrinhCBKT_P'],
    ['TN_Tram', 'P', 'CongTrinhTNTvaVSMT_P'],
    ['TLL_Tuyen', 'L', 'MangLuoiCapThongTin_L'],
    ['TLL_Tram', 'P', 'CongTrinhThongTin_P'],
    ['CTR_Tram', 'P', 'CongTrinhTNTvaVSMT_P'],
    ['NT_Tram', 'P', 'CongTrinhTNTvaVSMT_P'],
    ['NLK_Tuyen', 'L', 'MangLuoiNangLuong_L'],
    ['NLK_Tram', 'P', 'CongTrinhNangLuong_P'],
    ['CBKT_Tuyen', 'L', 'MangLuoiThoatNuocMua_L'],
    ['CBKT_Thietkeduongmuc', 'L', 'DongMucThietKe_L'],
    ['CBKT_Thietke', 'L', 'PhanLuuThoatNuocMua_L'],
    ['GT_Duongquoclo', 'L', 'MangLuoiGiaoThongDuongBo_L'],
    ['GT_Timduong', 'L', 'MangLuoiGiaoThongDuongBo_L'],
    ['GT_Duongsat', 'L', 'MangLuoiGiaoThongDuongSat_L'],
    ['GT_Duongthuy', 'L', 'MangLuoiGiaoThongDuongThuy_L'],
    ['GT_Heduong', 'L', 'ChiGioiDuongDo_L'],
    ['GT_Chigioi', 'L', 'ChiGioiDuongDo_L'],
    ['GT_Tuynen', 'L', 'CongTrinhGiaoThong_L'],
    ['TH_Capdien', 'L', 'MangLuoiPhanPhoiDien_L'],
    ['TH_Capnuoc', 'L', 'MangLuoiCapNuoc_L'],
    ['TH_Thoatnuoc', 'L', 'MangLuoiThoatNuocMua_L'],
    ['TH_Ttl', 'L', 'MangLuoiCapThongTin_L'],
  ];
  // The stage in front and the kind of map the layer is drawn on change nothing.
  const prefixes = ['HTKT_', 'HT_HTKT_', 'QHDD_HTKT_', 'QHDH_HTKT_'];
  const roles: RoleId[] = ['ht-htkt', 'ht-sdd', 'qh-sdd', 'qh-ktcq', 'qh-gt', 'qh-dien', 'qh-nuoc', 'qh-tn', 'qh-ttll'];
  it.each(names)('HTKT_%s (%s) → %s', (name, kind, cls) => {
    for (const p of prefixes) for (const role of roles) expect(`${role} ${p}${name}: ${is(role, p + name, kind)}`).toBe(`${role} ${p}${name}: ${cls}`);
  });
  it('the works layer of a cleaned water map holds works, whatever they were drawn as', () => {
    expect(is('qh-nuoc', 'HTKT_CN_Congtrinh', 'A')).toBe('CongtrinhCapNuocPCCC_P');
    expect(is('qh-nuoc', 'HTKT_CN_Congtrinh', 'P')).toBe('CongtrinhCapNuocPCCC_P');
  });
  it('a shape with no class is asked for, never dropped in silence', () => {
    expect(is('qh-dien', 'HTKT_MT_Vungonhiem', 'A')).toBe('?');
    expect(is('qh-sdd', 'QHDD_HTKT_GT_Thietke', 'P')).toBe('?');
  });
});

describe('short words inside longer ones', () => {
  it.each<[RoleId, string, GeomKind, string]>([
    ['ht-htkt', 'Cống giao thông (C)', 'L', 'MangLuoiThoatNuocMua_L'],
    ['ht-htkt', 'Cầu giao thông', 'L', 'CongTrinhGiaoThong_L'],
    ['ht-htkt', 'GA_CONG(THOATNUOC)', 'L', 'MangLuoiThoatNuocMua_L'],
    ['ht-htkt', 'MUONG_AO', 'L', '-'],
    ['ht-htkt', 'RANHGIOI KHAO SAT', 'L', '-'],
    ['ht-htkt', 'Ranh giới phủ bề mặt', 'L', '-'],
    ['ht-htkt', 'Ranh giới', 'L', '?'],
    ['ht-htkt', 'KHU VUC', 'L', '?'],
    ['ht-sdd', 'Đường bờ nước', 'L', '-'],
    ['ht-sdd', 'DHGIS_ANNO_DIAHINH', 'L', '-'],
    ['qh-sdd', 'NKIEU-KT-NET BAO LO DAT', 'L', '-'],
    ['qh-nuoc', 'GIAO THONG', 'L', '-'],
    ['qh-nuoc', 'ong cap 3', 'L', 'MangLuoiCapNuoc_L'],
    ['qh-nuoc', 'CAPNUOC', 'L', 'MangLuoiCapNuoc_L'],
    ['qh-dien', 'DIEN TICH', 'L', '?'],
    ['qh-dien', 'dien-22kV', 'L', 'MangLuoiPhanPhoiDien_L'],
    ['qh-tn', 'RACH SAU AU', 'L', '-'],
    ['qh-tn', 'Rãnh thoát nước', 'L', 'MangLuoiThoatNuocMua_L'],
    ['qh-tn', 'D800', 'L', 'MangLuoiThoatNuocMua_L'],
    ['qh-tn', 'WASTE WATER PIPE', 'L', 'MangLuoiThoatNuocThai_L'],
  ])('%s · %s %s → %s', (role, layer, kind, cls) => expect(is(role, layer, kind)).toBe(cls));

  it('a culvert is a drain, to be confirmed, also under the prefix of the roads', () => {
    for (const l of ['Cống giao thông (C)', 'HTKT_GT_Conggiaothongc', 'CONG QUA DUONG'])
      expect(suggest('ht-sdd', l, 'L')).toMatchObject({ target: expect.stringContaining('MangLuoiThoatNuocMua_L'), phanLoai: 'Cống qua đường', review: true });
  });
  it('pipes with no name of their own follow the title of the map', () => {
    expect(is('qh-tn', 'D800', 'L', { wasteMap: true })).toBe('MangLuoiThoatNuocThai_L');
    expect(is('qh-tn', 'CONG NUOC MUA', 'L', { wasteMap: true })).toBe('MangLuoiThoatNuocMua_L');
  });
  it('a layer named after two networks is taken for the first and flagged', () => {
    expect(suggest('ht-htkt', 'CAP DIEN - CAP NUOC', 'L')).toMatchObject({ review: true });
    expect(suggest('ht-htkt', 'CAP NUOC', 'L').review).toBeFalsy();
  });
});

describe('housing: land on a planning map, buildings in the survey', () => {
  it.each(['Đất ở liền kề', 'Nhà ở liền kề', 'NHA O XA HOI', 'BIET THU', 'CHUNG CU', 'QHDD_DAT_DD_Nhomnhao'])('%s is residential land', (layer) => {
    expect(suggest('qh-sdd', layer, 'A')).toMatchObject({ target: expect.stringContaining('ChucNangSuDungDat_A'), phanLoai: 'Đất ở' });
  });
  it('terrace lots stay land however small they are', () => {
    expect(is('qh-sdd', 'Nhà ở liền kề', 'A', { shapes: 900, medianArea: 80 })).toBe('ChucNangSuDungDat_A');
  });
  it('a bare "NHA" is a building, to be confirmed on a planning map', () => {
    expect(suggest('qh-sdd', 'NHA', 'A')).toMatchObject({ target: expect.stringContaining('CongTrinh_A'), review: true });
    expect(suggest('ht-sdd', 'NHA_T', 'A').review).toBeFalsy();
    expect(is('qh-sdd', 'LOP CAP NHAT', 'A')).toBe('?');
  });
  it('thousands of house-sized outlines of the survey are houses, whatever the layer says', () => {
    expect(suggest('ht-sdd', 'HT_DAT_DD_Nhomnhao', 'L', { closedShare: 1, shapes: 22342, medianArea: 54 })).toMatchObject({ target: expect.stringContaining('CongTrinh_A'), review: true });
    expect(is('ht-sdd', 'HT_DAT_DD_Nhomnhao', 'A', { shapes: 400, medianArea: 300 })).toBe('ChucNangSuDungDat_A');
  });
});
