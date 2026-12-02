// phanLoai of the infrastructure classes as the names of Phụ lục I, Mục 8 (Thông tư 16/2025/TT-BXD, "Quy định về thể
// hiện ký hiệu trong các bản vẽ hạ tầng kỹ thuật", read from the Thông tư PDF pages 96–108). hosoquyhoach.gis.vn checks
// phanLoai against that legend: "Đường dây 22 kV", "Trạm biến áp", "Hố ga thoát nước mưa" and raw layer names
// ("GT cau cong HT", "0 HUONG LO") are reported. Mục 8 names the line networks in full in its "TỔNG HỢP ĐƯỜNG DÂY,
// ĐƯỜNG ỐNG" table ("Tuyến điện nổi", "Đường ống cấp nước", "Cống ngầm thoát nước mưa"…) and the roads by rank
// ("Quốc lộ", "Đường tỉnh"…, "Tim đường"). What the old label said that the name drops (voltage, surface) goes to the
// fields of the template made for it (dienThe, capDienThe, loaiChatLieuTraiMat…), and the old label to ghiChu.
import { domainCode } from '@/lib/gdb/tt16Schema';
import type { CategoryStyle, ClassData, GisFeature } from './features';
import { appendixName, landUseOfAppendixName, symbolsOfSection } from './tt16Symbols';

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
] as const;

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

export interface Renamed {
  phanLoai: string;
  /** Template fields to fill when the feature has no value yet (labels of their domain, or plain values). */
  set?: Record<string, { domain?: string; value: string | number }>;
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
    case 'CongTrinhCBKT_P':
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
      const r = muc8Name(c.cls, label, f.attrs);
      if (!r || r.phanLoai === label) continue;
      applySet(c.db, f, r);
      if (label && !f.ghiChu) f.ghiChu = label;
      f.phanLoai = r.phanLoai;
      to.set(label, r.phanLoai);
      renamed++;
    }
    if (to.size) c.styles = renameStyles(c.styles, to);
  }
  return renamed;
}

export function applySet(db: string, f: GisFeature, r: Renamed) {
  for (const [field, v] of Object.entries(r.set ?? {})) {
    if (f.attrs?.[field] !== undefined) continue;
    const value = v.domain ? domainCode(db, v.domain, String(v.value)) : v.value;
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
    else if (s.count > old.count) merged.set(key, { ...s, phanLoai: p, count: s.count + old.count });
    else old.count += s.count;
  }
  return [...merged.values()];
}

/**
 * phanLoai against the legend of Phụ lục I, as /kiem-tra reports it and Chuẩn hóa TT16 fixes it. `ok` = the class has
 * no rule or the value is a legend name; otherwise `to` is the name to write (null = no name can be told from the
 * value: a land use the Mục has no symbol for, or no Mục known). `landSection` = the Mục of the land-use legend.
 */
export function catalogCheck(cls: string, value: string, landSection: number | null): { ok: boolean; to: Renamed | null } {
  const v = value.trim();
  if (!v) return { ok: true, to: null };
  if (cls === 'ChucNangSuDungDat_A') {
    if (landUseOfAppendixName(v)) return { ok: true, to: null };
    const name = landSection ? appendixName(landSection, v) : null;
    return { ok: false, to: name ? { phanLoai: name } : null };
  }
  const r = muc8Name(cls, v);
  if (!r) return { ok: true, to: null };
  return r.phanLoai === v ? { ok: true, to: null } : { ok: false, to: r };
}

/** The Mục whose land-use legend names most of these labels (Chuẩn hóa TT16 of a geodatabase: no drawing, no colours). */
export function landSectionOf(labels: Iterable<string>): number | null {
  const votes = new Map<number, number>();
  for (const l of labels) {
    for (const s of [7, 6, 5, 4, 3, 2]) {
      if (appendixName(s, l.trim()) || symbolsOfSection(s).some((x) => x.name === l.trim())) votes.set(s, (votes.get(s) ?? 0) + 1);
    }
  }
  let best: number | null = null;
  for (const [s, n] of votes) if (best === null || n > votes.get(best)!) best = s;
  return best;
}
