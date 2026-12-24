// Which TT16 database / feature dataset a drawing of a "lấy ý kiến" folder feeds, recognised from its title
// ("BẢN ĐỒ ĐỊNH HƯỚNG QUY HOẠCH CẤP ĐIỆN", "BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT ĐẾN NĂM 2050") and its file name
// (QH07…, Xr_Nen…). Xrefs, location sketches and title blocks are recognised so they can be left out.
import { foldVietnamese } from '@/lib/geo/provinces';

export type RoleId =
  | 'ht-sdd'
  | 'ht-htkt'
  | 'ranh'
  | 'qh-sdd'
  | 'qh-ktcq'
  | 'qh-gt'
  | 'qh-dien'
  | 'qh-ttll'
  | 'qh-nuoc'
  | 'qh-tn'
  | 'qh-cbkt'
  | 'qh-mt'
  | 'nen'
  | 'moc'
  | 'vitri'
  | 'xref'
  | 'other';

/** The four databases of Thông tư 16. */
export type DbName = 'HienTrang' | 'QuyHoach' | 'NenDiaHinh' | 'MocGioi';

export interface DrawingRole {
  id: RoleId;
  label: string;
  /** TT16 database the drawing feeds (null = nothing by default). */
  db: DbName | null;
  /** Feature dataset suggested for layers that only say "a line on this map". */
  dataset: string | null;
}

export const ROLES: DrawingRole[] = [
  { id: 'ht-sdd', label: 'Hiện trạng sử dụng đất', db: 'HienTrang', dataset: 'HienTrangSuDungDat' },
  { id: 'ht-htkt', label: 'Hiện trạng hạ tầng kỹ thuật', db: 'HienTrang', dataset: 'HienTrangGiaoThong' },
  { id: 'ranh', label: 'Ranh giới', db: 'QuyHoach', dataset: 'ViTriRanhGioi' },
  { id: 'qh-sdd', label: 'Quy hoạch sử dụng đất', db: 'QuyHoach', dataset: 'QuyHoachSuDungDat' },
  { id: 'qh-ktcq', label: 'Phát triển không gian, kiến trúc cảnh quan', db: 'QuyHoach', dataset: 'QuyHoachKhongGianKienTrucCanhQuan' },
  { id: 'qh-gt', label: 'Quy hoạch giao thông', db: 'QuyHoach', dataset: 'QuyHoachGiaoThong' },
  { id: 'qh-dien', label: 'Quy hoạch cấp điện', db: 'QuyHoach', dataset: 'QuyHoachCapDien' },
  { id: 'qh-ttll', label: 'Quy hoạch thông tin liên lạc', db: 'QuyHoach', dataset: 'QuyHoachThongTinLienLac' },
  { id: 'qh-nuoc', label: 'Quy hoạch cấp nước', db: 'QuyHoach', dataset: 'QuyHoachCapNuoc' },
  { id: 'qh-tn', label: 'Quy hoạch thoát nước', db: 'QuyHoach', dataset: 'QuyHoachChuanBiKyThuat' },
  { id: 'qh-cbkt', label: 'Quy hoạch chuẩn bị kỹ thuật', db: 'QuyHoach', dataset: 'QuyHoachChuanBiKyThuat' },
  { id: 'qh-mt', label: 'Môi trường', db: 'QuyHoach', dataset: 'GiaiPhapBaoVeMoiTruong' },
  { id: 'nen', label: 'Nền địa hình (đường đồng mức, điểm độ cao)', db: 'NenDiaHinh', dataset: 'NenDiaHinh' },
  { id: 'moc', label: 'Mốc giới quy hoạch', db: 'MocGioi', dataset: 'MocGioiQuyHoach' },
  { id: 'vitri', label: 'Sơ đồ vị trí (không dùng)', db: null, dataset: null },
  { id: 'xref', label: 'Xref / nền tham chiếu (không dùng)', db: null, dataset: null },
  { id: 'other', label: 'Khác (không dùng)', db: null, dataset: null },
];

export const roleById = (id: RoleId) => ROLES.find((r) => r.id === id) ?? ROLES[ROLES.length - 1];

export interface RoleGuess {
  role: RoleId;
  /** Title found in the drawing ("BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT ĐẾN NĂM 2050"), if any. */
  title: string | null;
  /** Target year of the map (2030, 2050), if the title says so. */
  year: number | null;
}

/** Ordered: the first rule matching the folded title (or file name) wins. */
const RULES: [RegExp, RoleId][] = [
  [/so do vi tri|lien he vung|vi tri .* trong/, 'vitri'],
  [/nen dia hinh|khao sat dia hinh|do dac dia hinh|ban do dia hinh|duong dong muc/, 'nen'],
  [/moc gioi|cam moc/, 'moc'],
  [/hien trang.*su dung dat|su dung dat.*hien trang|danh gia hien trang/, 'ht-sdd'],
  [/hien trang .*(ha tang|ky thuat|giao thong|cap dien|cap nuoc|thoat nuoc)|ha tang ky thuat hien trang/, 'ht-htkt'],
  [/hien trang|danh gia hien trang/, 'ht-sdd'],
  [/su dung dat/, 'qh-sdd'],
  [/ranh gioi|pham vi ranh/, 'ranh'],
  [/phat trien khong gian|to chuc khong gian|kien truc canh quan|co cau|dinh huong phat trien/, 'qh-ktcq'],
  [/giao thong/, 'qh-gt'],
  [/cap dien|chieu sang|nang luong/, 'qh-dien'],
  [/thong tin lien lac|vien thong|buu chinh/, 'qh-ttll'],
  [/cap nuoc/, 'qh-nuoc'],
  [/thoat nuoc|nuoc thai/, 'qh-tn'],
  [/chuan bi ky thuat|san nen|cao do nen/, 'qh-cbkt'],
  [/moi truong|chat thai ran|nghia trang/, 'qh-mt'],
];

/**
 * A title that [guessRole] reads back as this kind of map: written into a cleaned drawing whose own title is missing or
 * says something else, so the drawing keeps its kind when the web app opens it.
 */
export const CANONICAL_TITLE: Partial<Record<RoleId, string>> = {
  'ht-sdd': 'BẢN ĐỒ HIỆN TRẠNG SỬ DỤNG ĐẤT',
  'ht-htkt': 'BẢN ĐỒ HIỆN TRẠNG HẠ TẦNG KỸ THUẬT',
  ranh: 'BẢN ĐỒ RANH GIỚI',
  'qh-sdd': 'BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT',
  'qh-ktcq': 'BẢN ĐỒ ĐỊNH HƯỚNG PHÁT TRIỂN KHÔNG GIAN',
  'qh-gt': 'BẢN ĐỒ QUY HOẠCH GIAO THÔNG',
  'qh-dien': 'BẢN ĐỒ QUY HOẠCH CẤP ĐIỆN',
  'qh-ttll': 'BẢN ĐỒ QUY HOẠCH THÔNG TIN LIÊN LẠC',
  'qh-nuoc': 'BẢN ĐỒ QUY HOẠCH CẤP NƯỚC',
  'qh-tn': 'BẢN ĐỒ QUY HOẠCH THOÁT NƯỚC',
  'qh-cbkt': 'BẢN ĐỒ QUY HOẠCH CHUẨN BỊ KỸ THUẬT',
  'qh-mt': 'BẢN ĐỒ QUY HOẠCH MÔI TRƯỜNG',
  nen: 'BẢN ĐỒ NỀN ĐỊA HÌNH',
  moc: 'BẢN ĐỒ MỐC GIỚI QUY HOẠCH',
};

/** Title of a map: the text starting with "BẢN ĐỒ" / "SƠ ĐỒ" (the drawing number line is not a title). */
export function findTitle(texts: string[]): string | null {
  // The title block names the map ("TÊN BẢN VẼ: BẢN ĐỒ HIỆN TRẠNG"): it wins over inset maps drawn on the same sheet
  // ("BẢN ĐỒ KHÔNG ẢNH XÃ …", "BẢN ĐỒ RANH ẤP …" — Ngũ Lạc).
  for (const t of texts) {
    for (const line of t.split(/\r?\n|\\P/)) {
      const m = /^\s*t[eê]n b[aả]n v[eẽ]\s*:\s*(.+)$/i.exec(line.normalize('NFC'));
      const one = m?.[1].replace(/\s+/g, ' ').trim();
      if (one && /^(ban do|so do)\b/.test(foldVietnamese(one)) && one.length <= 140) return one;
    }
  }
  let best: string | null = null;
  let bestKind = false;
  for (const t of texts) {
    const one = t.replace(/\s+/g, ' ').trim();
    const f = foldVietnamese(one);
    if (!/^(ban do|so do)\b/.test(f) || one.length > 140) continue;
    // A title that names a kind of map beats one that does not (an inset "BẢN ĐỒ KHÔNG ẢNH" is longer than
    // "BẢN ĐỒ HIỆN TRẠNG"); then prefer the longest (the one with "ĐẾN NĂM 2050").
    const kind = RULES.some(([re]) => re.test(f));
    if (!best || (kind && !bestKind) || (kind === bestKind && one.length > best.length)) {
      best = one;
      bestKind = kind;
    }
  }
  return best;
}

/** Target year of a map: the last year of the period it names ("GIAI ĐOẠN TỪ NĂM 2040 - 2050" → 2050). */
function yearOf(folded: string): number | null {
  if (!/\b(nam|giai doan|gd)\s*(tu\s*)?(nam\s*)?20\d\d/.test(folded)) return null;
  const ys = [...folded.matchAll(/(?<!\d)(20[2-9]\d)(?!\d)/g)].map((m) => Number(m[1]));
  return ys.length ? Math.max(...ys) : null;
}

/**
 * Office shorthand in file names → words the rules read: "HT SDD" → hiện trạng sử dụng đất, "QH CAPDIEN" → quy hoạch
 * cấp điện, "QH DHPTKG" → định hướng phát triển không gian (hồ sơ Bình Phú: no drawing has a "BẢN ĐỒ …" title).
 * Only whole tokens; "HT" only as the first one. A base file ("nen sdd", "Nen day thua") is not a map.
 */
const ABBREV: Record<string, string> = {
  sdd: 'su dung dat',
  htkt: 'ha tang ky thuat',
  qh: 'quy hoach',
  dhptkg: 'dinh huong phat trien khong gian',
  dhpt: 'dinh huong phat trien',
  ktcq: 'kien truc canh quan',
  capdien: 'cap dien',
  capnuoc: 'cap nuoc',
  giaothong: 'giao thong',
  thoatnuoc: 'thoat nuoc',
  chieusang: 'chieu sang',
  cbkt: 'chuan bi ky thuat',
  ttll: 'thong tin lien lac',
  sodovitri: 'so do vi tri',
  landuse: 'su dung dat',
};
/** Two letters that name a network only right after "QH" / "HT" ("QH-GT", "HT CN", "QH07 CD"): alone they can be anything. */
const AFTER_KIND: Record<string, string> = {
  gt: 'giao thong',
  cd: 'cap dien',
  cn: 'cap nuoc',
  tn: 'thoat nuoc',
  tnm: 'thoat nuoc mua',
  tnt: 'thoat nuoc thai',
  cgdd: 'giao thong chi gioi duong do',
};

/** Words offices glue together in file names ("2.HIENTRANGHAMGIANG", "6.BĐINHHUONG-GIAOTHONG"). */
const GLUED: [RegExp, string][] = [
  [/bdsdd/g, ' ban do su dung dat '],
  // "QHSDD", "HTSDD-2025", "QHCD": the kind and the theme in one word.
  [/(^|[^a-z])(qh|ht)(sdd|htkt|gt|cd|cn|tnm|tnt|tn|ttll|cgdd|cbkt)(?![a-z])/g, '$1$2 $3 '],
  [/sudungdat/g, ' su dung dat '],
  [/hatangkythuat/g, ' ha tang ky thuat '],
  [/hientrang/g, ' hien trang '],
  [/dinhhuong/g, ' dinh huong '],
  [/khonggian/g, ' khong gian '],
  [/giaothong/g, ' giao thong '],
  [/capnuoc/g, ' cap nuoc '],
  [/capdien/g, ' cap dien '],
  [/thoatnuoc/g, ' thoat nuoc '],
  [/thongtinll|thongtinlienlac|ttlienlac/g, ' thong tin lien lac '],
  [/sodovitri/g, ' so do vi tri '],
];

export function expandFileName(folded: string): string {
  if (/^nen\b(?! dia hinh)/.test(folded)) return folded;
  for (const [re, to] of GLUED) folded = folded.replace(re, to);
  const tokens = folded.split(/[^a-z0-9]+/).filter(Boolean);
  return tokens
    .map((t, i) => {
      if (t === 'ht' && (i === 0 || /^(sdd|htkt|gt|cd|cn|tnm|tnt|tn|ttll|cgdd)$/.test(tokens[i + 1] ?? ''))) return 'hien trang';
      if (/^(qh|ht)\d*$/.test(tokens[i - 1] ?? '') && AFTER_KIND[t]) return AFTER_KIND[t];
      return ABBREV[t] ?? t;
    })
    .join(' ');
}

export function guessRole(fileName: string, texts: string[]): RoleGuess {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.(dwg|dxf)$/i, '');
  const raw = foldVietnamese(base);
  const fname = /^(xr|xref|xred)\b|^x ?r /.test(raw) ? raw : expandFileName(raw);
  const title = findTitle(texts);
  const year = (() => {
    const fromTitle = title ? yearOf(foldVietnamese(title)) : null;
    if (fromTitle !== null) return fromTitle;
    const fromName = yearOf(fname);
    if (fromName !== null) return fromName;
    const m = title ? null : /\b(20[2-9]\d)$/.exec(fname);
    return m ? Number(m[1]) : null;
  })();
  // Xref / frame files are named so by habit; their content has no title.
  if (/^(xr|xref|xred)\b|^x ?r /.test(fname) || /^khung\b|khung ten|khung fix/.test(fname)) return { role: 'xref', title, year };
  const kindOf = (src: string) => RULES.find(([re]) => re.test(src))?.[1] ?? null;
  const role = (title && kindOf(foldVietnamese(title))) || kindOf(fname);
  if (role) return { role, title, year };
  // "BẢN VẼ QUY HOẠCH SỬ DỤNG ĐẤT", "TỔNG MẶT BẰNG SỬ DỤNG ĐẤT": only when neither the title nor the name says, and only
  // the words a theme is known by ("BẢN VẼ: QH-05", "MẶT BẰNG TẦNG 1" name nothing).
  const other = findOtherTitle(texts);
  if (other) return { role: kindOf(foldVietnamese(other))!, title: title ?? other, year: year ?? yearOf(foldVietnamese(other)) };
  return { role: 'other', title, year };
}

function findOtherTitle(texts: string[]): string | null {
  let best: string | null = null;
  for (const t of texts) {
    const one = t.replace(/\s+/g, ' ').trim();
    const f = foldVietnamese(one);
    if (one.length > 140 || !/^(ban ve|(quy hoach )?(tong )?mat bang|quy hoach (?!chung|phan khu|chi tiet))\b/.test(f) || !RULES.some(([re]) => re.test(f))) continue;
    if (!best || one.length > best.length) best = one;
  }
  return best;
}
