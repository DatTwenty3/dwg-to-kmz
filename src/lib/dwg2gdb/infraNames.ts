// phanLoai of the infrastructure classes as the names of Phụ lục I, Mục 8 (Thông tư 16/2025/TT-BXD, "Quy định về thể
// hiện ký hiệu trong các bản vẽ hạ tầng kỹ thuật", read from the Thông tư PDF pages 96–108). hosoquyhoach.gis.vn checks
// phanLoai against that legend: "Đường dây 22 kV", "Trạm biến áp", "Hố ga thoát nước mưa" and raw layer names
// ("GT cau cong HT", "0 HUONG LO") are reported. Mục 8 names the line networks in full in its "TỔNG HỢP ĐƯỜNG DÂY,
// ĐƯỜNG ỐNG" table ("Tuyến điện nổi", "Đường ống cấp nước", "Cống ngầm thoát nước mưa"…) and the roads by rank
// ("Quốc lộ", "Đường tỉnh"…, "Tim đường"). What the old label said that the name drops (voltage, surface) goes to the
// fields of the template made for it (dienThe, capDienThe, loaiChatLieuTraiMat…), and the old label to ghiChu.
import { domainCode, domainLabels } from '@/lib/gdb/tt16Schema';
import type { CategoryStyle, ClassData, GisFeature } from './features';
import { cadastralLandUse, compactName, landUseOf } from './suggest';
import { appendixName, landUseOfAppendixName, symbolsOfSection, WIDER_SYMBOL } from './tt16Symbols';

/** Every name the rules below write (the Mục 8 legend entries used). */
export const MUC8_NAMES = [
  'Tuyến điện nổi',
  'Tuyến điện ngầm',
  'Trạm 500KV',
  'Trạm 220KV',
  'Trạm 110KV',
  'Trạm trung thế',
  'Trạm hạ thế',
  'Đường ống cấp nước',
  'Cống ngầm thoát nước mưa',
  'Cống ngầm thoát nước thải',
  'Cống ngầm có áp',
  'Mương có nắp đan',
  'Mương hở',
  'Tuyến thông tin nổi',
  'Tuyến thông tin ngầm',
  'Đường cao tốc',
  'Quốc lộ',
  'Đường tỉnh',
  'Đường huyện',
  'Tim đường',
  'Lòng đường',
  'Hè đường',
  'Chỉ giới đường đỏ',
  'Chỉ giới xây dựng',
  'Cầu bê tông',
  'Giếng thu',
  'Đường điện chiếu sáng',
] as const;

/**
 * Names of classes Phụ lục I gives no symbol of their own, taken from the domain of the template made for them (the
 * "chú giải chuẩn" hosoquyhoach.gis.vn checks): CongTrinh_A by CongTrinhKienTruc ("Nhà, công trình" was reported for
 * every building of Bình Phú), the lights by CongTrinhChieuSang (Mục 8 draws "Đèn một phía" / "Đèn hai phía").
 */
export const BUILDING_NAMES = [
  'Công trình xây dựng',
  'Công trình cấp 1',
  'Công trình cấp 2',
  'Công trình cấp 3',
  'Công trình cấp 4',
  'Nhà tạm',
  'Nhà kiên cố',
  'Nhà bán kiên cố',
  'Khác',
] as const;
export const LIGHT_NAMES = ['Đèn một phía', 'Đèn hai phía', 'Đèn ba phía', 'Đèn chiếu sáng kết hợp', 'Tủ điện chiếu sáng', 'Đèn điện chiếu sáng'] as const;

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

export interface Renamed {
  phanLoai: string;
  /** Template fields to fill when the feature has no value yet (labels of their domain, or plain values). */
  set?: Record<string, { domain?: string | string[]; value: string | number }>;
}

/** The code of `value` in the first of `domain` the geodatabase has (HienTrang and QuyHoach name some domains apart). */
export function setValue(db: string, v: { domain?: string | string[]; value: string | number }): string | number | null {
  if (!v.domain) return v.value;
  for (const d of Array.isArray(v.domain) ? v.domain : [v.domain]) {
    const c = domainCode(db, d, String(v.value));
    if (c !== null) return c;
  }
  return null;
}

/** A building's kind as a label of CongTrinhKienTruc (a stated kind wins, any other building is "Công trình xây dựng"). */
export function buildingName(label: string): (typeof BUILDING_NAMES)[number] {
  const t = fold(label).trim();
  const own = BUILDING_NAMES.find((n) => fold(n) === t);
  if (own) return own;
  if (/ban ?kien ?co|(?<![a-z])bkc(?![a-z])/.test(t)) return 'Nhà bán kiên cố';
  if (/kien ?co|(?<![a-z])kc(?![a-z])/.test(t)) return 'Nhà kiên cố';
  if (/nha ?tam(?![a-z])|^(tam|nhat)$/.test(t)) return 'Nhà tạm';
  const grade = /cap ?(iv|i{1,3}|[1-4])(?![a-z0-9])/.exec(t)?.[1];
  if (grade) return `Công trình cấp ${{ i: 1, ii: 2, iii: 3, iv: 4 }[grade] ?? grade}` as (typeof BUILDING_NAMES)[number];
  return 'Công trình xây dựng';
}

function lightName(label: string): (typeof LIGHT_NAMES)[number] {
  const t = fold(label);
  const own = LIGHT_NAMES.find((n) => fold(n) === t.trim());
  if (own) return own;
  if (/tu ?dien/.test(t)) return 'Tủ điện chiếu sáng';
  if (/ket hop/.test(t)) return 'Đèn chiếu sáng kết hợp';
  if (/ba phia/.test(t)) return 'Đèn ba phía';
  if (/hai phia/.test(t)) return 'Đèn hai phía';
  if (/mot phia/.test(t)) return 'Đèn một phía';
  return 'Đèn điện chiếu sáng';
}

/**
 * Point/area works whose phanLoai the app used to write in its own words ("Công trình cấp nước", "Hố ga thoát nước thải",
 * "Trạm BTS"…): named by a label of the domain of their loaiCongTrinh. A label of the domain is kept; other labels are
 * told by their words, else the class's general entry.
 */
const DOMAIN_NAMED: Record<string, { domain: string; rules: [RegExp, string][]; fallback: string }> = {
  CongtrinhCapNuocPCCC_P: {
    domain: 'LoaiCongTrinhCapNuocPCCC',
    rules: [
      [/cuu hoa|pccc|tru ?hoa/, 'Trụ cứu hỏa'],
      [/nha may/, 'Nhà máy nước'],
      [/tang ap/, 'Trạm bơm tăng áp'],
      [/tram bom/, 'Trạm bơm'],
      [/dai nuoc|thap nuoc|be chua|(?<![a-z])be(?![a-z])/, 'Đài nước, bể chứa nước'],
      [/gieng/, 'Giếng nước'],
      [/(?<![a-z])van(?![a-z])/, 'Van'],
    ],
    fallback: 'Trạm cấp nước',
  },
  CongTrinhTNTvaVSMT_P: {
    domain: 'CongTrinhTNTVSMTNghiaTrang',
    rules: [
      [/ho ga/, 'Hố ga'],
      [/gieng tham/, 'Giếng thăm'],
      [/xu ly nuoc thai|xlnt/, 'Trạm xử lý nước thải'],
      [/tram bom/, 'Trạm bơm'],
      [/mieng xa|cua xa/, 'Miệng xả'],
      [/rac|ctr|chat thai ran/, 'Điểm tập trung chất thải rắn'],
    ],
    fallback: '',
  },
  CongTrinhThongTin_P: {
    domain: 'CongTrinhThongTinLienLac',
    rules: [
      [/bts|thu phat|phat song|(?<![a-z])cot(?![a-z])|anten|angten/, 'Trạm thu phát sóng'],
      [/buu dien|buu cuc/, 'Bưu điện, bưu cục'],
      [/tong dai/, 'Tổng đài bưu điện'],
      [/tu cap/, 'Tủ cáp phân phối'],
      [/be cap|ho ga/, 'Hố ga, bể cáp'],
    ],
    fallback: 'Trạm thông tin',
  },
};
// Vinh Kim: the anchors on HTKT_GT_Bencang ("BẾN THỦY NỘI ĐỊA"). No fallback: what the label does not say stays as drawn.
DOMAIN_NAMED.CongTrinhGiaoThong_P = {
  domain: 'CongTrinhGiaoThong',
  rules: [
    [/ben (tau )?(thuy|thuyen)|benthuy/, 'Bến thuyền'],
    [/ben pha/, 'Bến phà'],
    [/ben xe/, 'Bến xe khách, bus liên vùng, quốc tế'],
    [/bai (do |dau )?xe/, 'Bãi đỗ xe'],
    [/xang dau|cay xang/, 'Trạm bán xăng dầu'],
  ],
  fallback: '',
};
DOMAIN_NAMED.CongTrinhGiaoThong_A = DOMAIN_NAMED.CongTrinhGiaoThong_P;
DOMAIN_NAMED.CongtrinhCapNuocPCCC_A = DOMAIN_NAMED.CongtrinhCapNuocPCCC_P;
DOMAIN_NAMED.CongTrinhThongTin_A = DOMAIN_NAMED.CongTrinhThongTin_P;

function domainNamed(cls: string, label: string): Renamed | null {
  const d = DOMAIN_NAMED[cls];
  if (!d) return null;
  const t = fold(label).trim();
  const labels = domainLabels(d.domain);
  const name = labels.find((n) => fold(n) === t) ?? d.rules.find(([re]) => re.test(t))?.[1] ?? d.fallback;
  if (!name) return null;
  return { phanLoai: name, set: { loaiCongTrinh: { domain: d.domain, value: name } } };
}

/**
 * TenDonViHanhChinh_P: the names of Phụ lục I, Mục 1 "TÊN ĐỊA DANH" (layer BV_Ten_Diadanh) — hosoquyhoach.gis.vn reported
 * "Ấp". The unit word the drawing used ("Ấp", "Xã") goes to ghiChu; huyện has no entry since 2025 and keeps its label.
 */
export const PLACE_NAMES = ['Tên quốc gia', 'Tên tỉnh', 'Tên thành phố trực thuộc TW', 'Tên xã, phường, đặc khu', 'Tên thôn, xóm, ấp, bản'] as const;

function placeName(label: string, name = ''): Renamed | null {
  let t = fold(label).trim();
  // A label that is not a unit word (a mapped text layer: "Tên đơn vị hành chính"): the first word of the name says it.
  if (!PLACE_NAMES.some((n) => fold(n) === t) && !/^(ap|khom|thon|xom|ban|to dan pho|khu pho|lang|buon|phum|soc|xa|phuong|thi tran|dac khu|tinh)$/.test(t)) {
    const n = fold(name).trim();
    const m = /^(to dan pho|khu pho|thi tran|dac khu|ap|khom|thon|xom|ban|xa|phuong|tinh)(?![a-z])/.exec(n) ?? (/^x\./.test(n) ? ['xa', 'xa'] : /^p\./.test(n) ? ['phuong', 'phuong'] : null);
    if (m) t = m[1];
  }
  const own = PLACE_NAMES.find((n) => fold(n) === t);
  const level = (name: string) => (name === 'Tên xã, phường, đặc khu' ? 'Cấp xã' : name === 'Tên tỉnh' || name === 'Tên thành phố trực thuộc TW' ? 'Cấp tỉnh' : null);
  const named = (name: (typeof PLACE_NAMES)[number]): Renamed => {
    const l = level(name);
    return { phanLoai: name, set: l ? { loaiTenDVHC: { domain: 'LoaiTenDVHC', value: l } } : undefined };
  };
  if (own) return named(own);
  if (/^(ap|khom|thon|xom|ban|to dan pho|khu pho|lang|buon|phum|soc)$/.test(t)) return named('Tên thôn, xóm, ấp, bản');
  if (/^(xa|phuong|thi tran|dac khu)$/.test(t)) return named('Tên xã, phường, đặc khu');
  if (/^thanh pho truc thuoc (tw|trung uong)$/.test(t)) return named('Tên thành phố trực thuộc TW');
  if (/^tinh$/.test(t)) return named('Tên tỉnh');
  if (/^(quoc gia|nuoc)$/.test(t)) return named('Tên quốc gia');
  return null;
}

function kv(label: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)\s*kv/.exec(fold(label));
  return m ? Number(m[1].replace(',', '.')) : null;
}

const surface = (label: string): string | null => {
  const t = fold(label);
  if (/be ?tong|betong/.test(t)) return 'Bê tông';
  if (/nhua/.test(t)) return 'Nhựa';
  if (/\bda\b|soi/.test(t)) return 'Đá, sỏi';
  if (/mon|\bdat\b/.test(t)) return 'Đất';
  return null;
};

const ROAD_RANK: [RegExp, string][] = [
  [/cao toc/, 'Đường cao tốc'],
  [/quoc lo|\bql\b/, 'Quốc lộ'],
  [/duong tinh|tinh lo|\bdt\b/, 'Đường tỉnh'],
  [/duong huyen|huong lo|\bdh\b|\bhl\b/, 'Đường huyện'],
];

/** The Mục 8 name of a feature of `cls` labelled `label` (null = the class has no rule: phanLoai stays). */
export function muc8Name(cls: string, label: string, attrs: Record<string, string | number> = {}): Renamed | null {
  const t = fold(label);
  const underground = /ngam|chim/.test(t);
  switch (cls) {
    case 'MangLuoiPhanPhoiDien_L': {
      const v = kv(label);
      const set: Renamed['set'] = {
        loaiDuongDay: { domain: 'LoaiDuongDayCD', value: underground ? 'Tuyến ngầm' : 'Tuyến nổi' },
        viTri: { domain: 'ViTri', value: underground ? 'Ngầm' : 'Nổi' },
      };
      if (v !== null) {
        set.dienThe = { value: v };
        set.capDienThe = { domain: 'CapDienThe', value: v >= 110 ? 'Cao thế' : v >= 1 ? 'Trung thế' : 'Hạ thế' };
      }
      return { phanLoai: underground ? 'Tuyến điện ngầm' : 'Tuyến điện nổi', set };
    }
    case 'CongTrinhCapDien_P': {
      const v = kv(label);
      const name =
        v !== null && v >= 500 ? 'Trạm 500KV' : v !== null && v >= 220 ? 'Trạm 220KV' : v !== null && v >= 110 ? 'Trạm 110KV' : /trung the/.test(t) ? 'Trạm trung thế' : /tram|bien ap|mba/.test(t) ? 'Trạm hạ thế' : null;
      if (!name) return null;
      return { phanLoai: name, set: { loaiCongTrinh: { domain: 'CongTrinhCapDien', value: name } } };
    }
    case 'MangLuoiCapNuoc_L':
      return { phanLoai: 'Đường ống cấp nước' };
    case 'MangLuoiThoatNuocMua_L':
      if (/nap dan/.test(t)) return { phanLoai: 'Mương có nắp đan', set: { loaiCongThoatNuoc: { domain: 'LoaiCongThoatNuocMua', value: 'Mương nắp đan' } } };
      if (/muong/.test(t)) return { phanLoai: 'Mương hở', set: { loaiCongThoatNuoc: { domain: 'LoaiCongThoatNuocMua', value: 'Mương hở' } } };
      if (/cong (qua duong|giao thong)/.test(t)) return { phanLoai: 'Cống ngầm thoát nước mưa', set: { loaiCongThoatNuoc: { domain: 'LoaiCongThoatNuocMua', value: 'Cống qua đường' } } };
      return { phanLoai: 'Cống ngầm thoát nước mưa' };
    case 'MangLuoiThoatNuocThai_L':
      return { phanLoai: /co ap|ap luc/.test(t) ? 'Cống ngầm có áp' : 'Cống ngầm thoát nước thải' };
    case 'MangLuoiCapThongTin_L':
      return {
        phanLoai: underground ? 'Tuyến thông tin ngầm' : 'Tuyến thông tin nổi',
        set: underground ? { loaiDuongDay: { domain: 'LoaiDuongDayTTLL', value: 'Tuyến cáp chìm' }, viTri: { domain: 'ViTri', value: 'Ngầm' } } : undefined,
      };
    case 'MangLuoiGiaoThongDuongBo_L': {
      if (/^long duong/.test(t.trim())) return { phanLoai: 'Lòng đường' };
      if (/^he duong|via he/.test(t.trim())) return { phanLoai: 'Hè đường' };
      const name = String(attrs.tenDuong ?? '');
      const rank = ROAD_RANK.find(([re]) => re.test(fold(name)) || re.test(t))?.[1] ?? 'Tim đường';
      const s = surface(label);
      return { phanLoai: rank, set: s ? { loaiChatLieuTraiMat: { domain: 'LoaiChatLieuTraiMat', value: s } } : undefined };
    }
    case 'MangLuoiGiaoThongDuongBo_A':
    case 'BoViaDaiPhanCach_L':
      return { phanLoai: 'Lòng đường' };
    case 'ChiGioiDuongDo_L':
      return { phanLoai: 'Chỉ giới đường đỏ' };
    case 'ChiGioiXayDung_L':
      return { phanLoai: 'Chỉ giới xây dựng' };
    case 'CongTrinhGiaoThong_L':
      // The only bridge of Mục 8; a bridge of another stated material keeps its label.
      if (/sat|thep|\bgo\b|khi|treo/.test(t)) return null;
      if (!/cau|cong/.test(t)) return null;
      return { phanLoai: 'Cầu bê tông', set: { loaiCongTrinh: { domain: 'CongTrinhGiaoThong', value: 'Cầu' } } };
    case 'CongTrinh_A': {
      const name = buildingName(label);
      return { phanLoai: name, set: { loaiCongTrinhKT: { domain: 'CongTrinhKienTruc', value: name } } };
    }
    case 'CongTrinhChieuSang_P': {
      const name = lightName(label);
      return { phanLoai: name, set: { loaiCongTrinh: { domain: ['CongTrinhChieuSang', 'CongTrinhCS'], value: name } } };
    }
    case 'MangLuoiChieuSang_L':
      return {
        phanLoai: 'Đường điện chiếu sáng',
        set: { loaiDuongDay: { domain: 'LoaiDuongDayCS', value: 'Tuyến điện chiếu sáng' }, viTri: { domain: 'ViTri', value: underground ? 'Ngầm' : 'Nổi' } },
      };
    case 'CongtrinhCapNuocPCCC_P':
    case 'CongtrinhCapNuocPCCC_A':
    case 'CongTrinhTNTvaVSMT_P':
    case 'CongTrinhThongTin_P':
    case 'CongTrinhThongTin_A':
    case 'CongTrinhGiaoThong_P':
    case 'CongTrinhGiaoThong_A':
      return domainNamed(cls, label);
    case 'TenDonViHanhChinh_P':
      return placeName(label, String(attrs.tenDoiTuong ?? ''));
    case 'CongTrinhCBKT_P':
      if (/mieng xa|cua xa/.test(t)) return { phanLoai: 'Miệng xả', set: { loaiCongTrinh: { domain: 'CongTrinhChuanBiKyThuat', value: 'Miệng xả' } } };
      if (/cong qua duong/.test(t)) return { phanLoai: 'Cống qua đường', set: { loaiCongTrinh: { domain: 'CongTrinhChuanBiKyThuat', value: 'Cống qua đường' } } };
      if (!/ho ga|gieng thu/.test(t)) return null;
      return { phanLoai: 'Giếng thu', set: { loaiCongTrinh: { domain: 'CongTrinhChuanBiKyThuat', value: 'Giếng thu' } } };
    default:
      return null;
  }
}

/**
 * Renames phanLoai of the infrastructure classes to Mục 8 (in place, features and QGIS categories). Done last in
 * buildFeatures, like the land-use names. Returns the number of features renamed.
 */
export function infraNames(classes: ClassData[]): number {
  let renamed = 0;
  for (const c of classes) {
    const to = new Map<string, string>();
    for (const f of c.features) {
      const label = f.phanLoai ?? '';
      const r = muc8Name(c.cls, label, f.tenDoiTuong ? { ...f.attrs, tenDoiTuong: f.tenDoiTuong } : f.attrs);
      if (!r) continue;
      // The template fields the name stands for, also when the label already is the name (loaiCongTrinhKT…).
      applySet(c.db, f, r);
      if (r.phanLoai === label) continue;
      if (label && !f.ghiChu && !OWN_LABELS.has(label)) f.ghiChu = label;
      f.phanLoai = r.phanLoai;
      to.set(label, r.phanLoai);
      renamed++;
    }
    if (to.size) c.styles = renameStyles(c.styles, to);
  }
  return renamed;
}

/** Labels the app itself used to write (old saved layer maps): renamed without keeping them in ghiChu. */
export const OWN_LABELS: ReadonlySet<string> = new Set(['Nhà, công trình', 'Đèn chiếu sáng', 'Chiếu sáng', 'Công trình cấp nước', 'Hố ga thoát nước thải', 'Trạm BTS', 'Bưu điện', 'Công trình thông tin']);

export function applySet(db: string, f: GisFeature, r: Renamed) {
  for (const [field, v] of Object.entries(r.set ?? {})) {
    if (f.attrs?.[field] !== undefined) continue;
    const value = setValue(db, v);
    if (value === null || value === undefined) continue;
    f.attrs = { ...f.attrs, [field]: value };
  }
}

/** QGIS categories after a rename: labels that became one name are one category (the most used look). */
export function renameStyles(styles: CategoryStyle[], to: Map<string, string>): CategoryStyle[] {
  const merged = new Map<string, CategoryStyle>();
  for (const s of styles) {
    const p = (s.phanLoai !== null && to.get(s.phanLoai)) || s.phanLoai;
    const key = p ?? '';
    const old = merged.get(key);
    if (!old) merged.set(key, { ...s, phanLoai: p });
    else {
      const [most, other] = s.count > old.count ? [s, old] : [old, s];
      // The symbol (SVG hatch) of whichever has one: a label Phụ lục I does not draw joins one it does.
      const symbol = most.symbol ?? other.symbol;
      merged.set(key, { ...most, ...(symbol ? { symbol } : {}), phanLoai: p, count: s.count + old.count });
    }
  }
  return [...merged.values()];
}

/**
 * Land-use labels no Mục names like this that hosoquyhoach.gis.vn accepts all the same (Ngũ Lạc, 12/2026: all of them
 * present, none reported — only "Đất trồng cây lâu năm" was).
 */
const ACCEPTED_LAND: ReadonlySet<string> = new Set([
  'Đất giao thông',
  'Đất cây xanh chuyên dụng',
  'Đất cây xanh sử dụng công cộng',
  'Đất hỗn hợp',
  'Đất cơ quan, trụ sở',
  'Đất giáo dục',
  'Đất y tế',
  'Đất di tích, danh thắng',
]);

/**
 * "Đất ở (QH đợt đầu)" → the name and the planning stage. The offices that draw with the three stages of the legend
 * write them behind every phanLoai (Nhị Long, Hàm Giang: all classes); the template keeps the stage in trangThaiQuyHoach
 * and hosoquyhoach.gis.vn's legend has the names alone.
 */
export function splitStage(value: string): { label: string; stage: 'ht' | 'qh' | 'dd' | 'dh' | null } {
  const m = /^([^]*\S)\s*[([]\s*([^()[\]]+?)\s*[)\]]\s*$/.exec(value.trim());
  const t = m ? fold(m[2]) : '';
  const stage = /^(hien trang|hien huu|ht)$/.test(t)
    ? 'ht'
    : /^(quy hoach|qh)$/.test(t)
      ? 'qh'
      : /^((quy hoach|qh) )?(giai doan )?(dot dau|ngan han)$/.test(t)
        ? 'dd'
        : /^((quy hoach|qh) )?(giai doan )?dai han$/.test(t)
          ? 'dh'
          : null;
  return stage ? { label: m![1], stage } : { label: value.trim(), stage: null };
}

/** The land use a label says in other words than the legend ("ONT", "Đất ở nông thôn", "đất trồng lúa nước"), null when it does not start as one. */
function landUseWords(label: string): string | null {
  const c = compactName(label);
  return cadastralLandUse(c) ?? (/^dat/.test(c) ? landUseOf(c) : null);
}

/**
 * phanLoai against the legend of Phụ lục I, as /kiem-tra reports it and Chuẩn hóa TT16 fixes it. `ok` = the class has
 * no rule or the value is a legend name (`to` then only for its template fields); otherwise `to` is the name to write (null = no name can be told from the
 * value: a land use the Mục has no symbol for, or no Mục known). `landSection` = the Mục of the land-use legend.
 */
export function catalogCheck(cls: string, value: string, landSection: number | null): { ok: boolean; to: Renamed | null } {
  const { label: v, stage } = splitStage(value);
  if (!v) return { ok: true, to: null };
  // The name alone, its stage off: right only when the value was already written so.
  if (stage) {
    const r = catalogCheck(cls, v, landSection);
    return { ok: false, to: r.to ?? (r.ok ? { phanLoai: v } : null) };
  }
  if (cls === 'ChucNangSuDungDat_A') {
    if (landUseOfAppendixName(v)) return { ok: true, to: null };
    const own = landSection ? appendixName(landSection, v) : null;
    if (!own && ACCEPTED_LAND.has(v)) return { ok: true, to: null };
    const words = own ? null : landUseWords(v);
    const name = own ?? (words && ((landSection && appendixName(landSection, words)) || (ACCEPTED_LAND.has(words) || landUseOfAppendixName(words) ? words : null)));
    return { ok: false, to: name ? { phanLoai: name } : null };
  }
  const r = muc8Name(cls, v);
  if (!r) return { ok: true, to: null };
  // ok: `to` still carries the template fields the name stands for (filled by Chuẩn hóa TT16 when empty).
  return r.phanLoai === v ? { ok: true, to: r } : { ok: false, to: r };
}

/** The Mục whose land-use legend names most of these labels (Chuẩn hóa TT16 of a geodatabase: no drawing, no colours). */
export function landSectionOf(labels: Iterable<string>): number | null {
  const all = [...labels].map((l) => splitStage(l).label);
  const votes = new Map<number, number>();
  // A label only drawn by a wider symbol (cây lâu năm in Mục 7) says nothing of the Mục, unless there is nothing else.
  for (const wider of [false, true]) {
    if (votes.size) break;
    for (const l of all) {
      if ((l in WIDER_SYMBOL) !== wider) continue;
      for (const s of [7, 6, 5, 4, 3, 2]) if (appendixName(s, l) || symbolsOfSection(s).some((x) => x.name === l)) votes.set(s, (votes.get(s) ?? 0) + 1);
    }
  }
  let best: number | null = null;
  for (const [s, n] of votes) if (best === null || n > votes.get(best)!) best = s;
  return best;
}
