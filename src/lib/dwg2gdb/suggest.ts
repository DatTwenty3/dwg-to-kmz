// Built-in suggestions "CAD layer → TT16 feature class" for planning drawings. Layer names of Vietnamese
// planning offices follow loose habits (DAT_XD_Khudancu, QHDD_DAT_NN_Tronglua, HTKT_CD_Tuyen 22 kV, GT-MCN…):
// the name is folded (no accents, lower case, no separators) and matched against ordered rules that depend on
// the map the layer comes from (its role) and on the geometry kind. Anything not recognised stays unmapped —
// the user decides in the mapping table, and a saved template (template.ts) wins over these rules.
import { foldText, foldVietnamese } from '@/lib/geo/provinces';
import { repairVietnamese } from '@/lib/text/repair';
import { roleById, type RoleId } from './roles';
import { roadPhanLoai } from './roads';
import { TT16_SYMBOLS } from './tt16Symbols';

/** Geometry kinds of a layer row: vùng (hatch/solid), đường (polyline), điểm (point), chữ (text). */
export type GeomKind = 'A' | 'L' | 'P' | 'T';

/** "QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_L" */
export type TargetPath = string;

export const targetPath = (db: string, dataset: string, cls: string): TargetPath => `${db}/${dataset}/${cls}`;
export function parseTarget(t: TargetPath): { db: string; dataset: string; cls: string } | null {
  const [db, dataset, cls] = t.split('/');
  return db && dataset && cls ? { db, dataset, cls } : null;
}

export interface Suggestion {
  target: TargetPath | null;
  phanLoai: string;
  /** Why (shown as a tooltip), e.g. "nền sử dụng đất — đã lấy từ bản đồ sử dụng đất". */
  reason: string;
  /** No rule applied: the user should decide (a layer left out on purpose has `unknown` false). */
  unknown?: boolean;
  /** A class is chosen on geometry alone, against what the layer name says: worth a look. */
  review?: boolean;
}

export interface LayerFacts {
  /** L rows made of the long wide lines (inventory.WIDE_LINE) drawn on a layer named like an annotation layer. */
  wideLine?: boolean;
  /** Closed polylines / all polylines of the row (L rows). */
  closedShare?: number;
  /** The same layer also has hatches (A row) in this drawing. */
  layerHasPolygons?: boolean;
  /** Share of texts that are numbers ("2,18", "+1.5") — elevations (T rows). */
  numericShare?: number;
  /** Hatches / closed outlines of the row, and the median of their areas in m². */
  shapes?: number;
  medianArea?: number;
  /** The drawing is a map of the waste water network ("BẢN ĐỒ THOÁT NƯỚC THẢI"): pipes whose layer does not say are waste. */
  wasteMap?: boolean;
}

type Theme = 'sdd' | 'ktcq' | 'tkdt' | 'gt' | 'cg' | 'cbkt' | 'tnt' | 'nuoc' | 'dien' | 'ttll' | 'nl' | 'mt' | 'ranh' | 'dh' | 'moc';

const DATASET: Record<Theme, [string, string]> = {
  sdd: ['HienTrangSuDungDat', 'QuyHoachSuDungDat'],
  ktcq: ['HienTrangKhongGianKienTrucCanhQuan', 'QuyHoachKhongGianKienTrucCanhQuan'],
  tkdt: ['HienTrangKhongGianKienTrucCanhQuan', 'ThietkeDoThi'],
  gt: ['HienTrangGiaoThong', 'QuyHoachGiaoThong'],
  cg: ['HienTrangCGDD_CGXDHanhLangHTKT', 'QuyHoachCGDD_CGXDHanhLangHTKT'],
  cbkt: ['HienTrangChuanBiKyThuat', 'QuyHoachChuanBiKyThuat'],
  tnt: ['HienTrangThoatNuocThaiVSMT', 'QuyHoachThoatNuocThaiVSMT'],
  nuoc: ['HienTrangCapNuoc', 'QuyHoachCapNuoc'],
  dien: ['HienTrangCapDien', 'QuyHoachCapDien'],
  ttll: ['HienTrangThongTinLienLac', 'QuyHoachThongTinLienLac'],
  nl: ['HienTrangNangLuong', 'QuyHoachNangLuong'],
  mt: ['DanhGiaHienTrangMoiTruong', 'GiaiPhapBaoVeMoiTruong'],
  ranh: ['ViTriRanhGioi', 'ViTriRanhGioi'],
  // One database each: the dataset is the same whichever side is asked.
  dh: ['NenDiaHinh', 'NenDiaHinh'],
  moc: ['MocGioiQuyHoach', 'MocGioiQuyHoach'],
};

/** Datasets that pair with `dataset` in the other database (HienTrangGiaoThong ↔ QuyHoachGiaoThong), best first. */
export function counterpartDatasets(dataset: string, db: string): string[] {
  const out: string[] = [];
  if (db !== 'HienTrang' && db !== 'QuyHoach') return out;
  for (const pair of Object.values(DATASET)) if (pair.includes(dataset)) out.push(pair[db === 'HienTrang' ? 0 : 1]);
  return [...new Set(out)];
}

/** Folded layer name without separators: "HTKT_CD_Tuyen 22 kV" → "htktcdtuyen22kv". */
export const compactName = (s: string) => foldVietnamese(readable(s)).replace(/ /g, '');

/** A layer named in an old font ("ÑAÁT TROÀNG LUÙA", TCVN3) read as Vietnamese — for matching only: the name itself is the layer's key. */
const READABLE = new Map<string, string>();
function readable(s: string): string {
  if (!/[\u0080-\u00ff]/.test(s)) return s;
  let r = READABLE.get(s);
  if (r === undefined) {
    if (READABLE.size > 20_000) READABLE.clear();
    READABLE.set(s, (r = repairVietnamese(s)));
  }
  return r;
}

/**
 * A layer name for the infrastructure rules: `c` = compactName (offices write "CAPNUOC" as often as "CAP NUOC", so the
 * long words are looked for there), `w` = the same letters with the words kept apart — short words are only looked for
 * whole, or "ống" is found in "giao thông" and "rãnh" in "ranh giới" — and `s` = as written, in lower case (accents tell
 * "rãnh" from "ranh").
 */
interface LayerName {
  c: string;
  w: string;
  s: string;
}
const layerName = (raw: string): LayerName => {
  const s = readable(raw);
  return { c: compactName(raw), w: foldText(s), s: s.normalize('NFC').toLowerCase() };
};

/** Land use categories (QCVN 01:2021/BXD wording) recognised in layer names. Order matters. */
export const LAND_USE: [RegExp, string][] = [
  [/chuasudung/, 'Đất chưa sử dụng'],
  [/khudancu|dato\b|^dato|datodothi|olangxom|onongthon|onongthon|datonongthon|ontdato|xdont$|taidinhcu|\bont\b|nhao(?!ng)|lienke|bietthu|chungcu|dato$/, 'Đất ở'],
  [/tronglua|ruonglua|datlua|lua$/, 'Đất trồng lúa'],
  [/cayhangnam|hangnam|trongtrotkhac/, 'Đất trồng cây hàng năm khác'],
  [/caylaunam|launam|vuon/, 'Đất trồng cây lâu năm'],
  [/thuysan|nuoitrong/, 'Đất nuôi trồng thủy sản'],
  [/rungphongho/, 'Đất rừng phòng hộ'],
  [/rungdacdung/, 'Đất rừng đặc dụng'],
  [/rungsanxuat|rung$/, 'Đất rừng sản xuất'],
  [/lammuoi|muoi$/, 'Đất làm muối'],
  [/nongnghiepkhac/, 'Đất nông nghiệp khác'],
  [/quocphong|anninh|quansu/, 'Đất quốc phòng, an ninh'],
  [/hanhchinh|truso|coquan/, 'Đất cơ quan, trụ sở'],
  [/giaoduc|daotao|maugiao|nhatre|mamnon|tieuhoc|trunghoc|truonghoc|thcs|thpt/, 'Đất giáo dục'],
  [/yte|tramyte|benhvien/, 'Đất y tế'],
  [/vanhoa|nhavanhoa/, 'Đất văn hóa'],
  [/cayxanhcachly|cachly/, 'Đất cây xanh cách ly'],
  [/tdtt|thethao|theduc/, 'Đất cây xanh, thể dục thể thao'],
  [/cayxanh|congvien|cx$/, 'Đất cây xanh sử dụng công cộng'],
  [/congcong|ctcc/, 'Đất công cộng'],
  [/tongiao|tinnguong|chua$|(^|dat|khu|ngoi|hatch|dinhva|qhdd|qhdh|ht)dinh$|dinhchua|dinhden|dinhlang|nhatho/, 'Đất tôn giáo, tín ngưỡng'],
  [/ditich/, 'Đất di tích, danh thắng'],
  [/nghiatrang|nghiadia|nhatangle/, 'Đất nghĩa trang, nhà tang lễ'],
  [/chatthai|xulyrac|bairac|xuly/, 'Đất xử lý chất thải'],
  [/congnghiep|cumcn|khucn|ttcn|tieuthucong/, 'Đất công nghiệp, tiểu thủ công nghiệp'],
  [/khoangsan|vatlieu|vlxd/, 'Đất khoáng sản, vật liệu xây dựng'],
  [/phucvusanxuat|hatangsanxuat|hatangphucvu/, 'Đất hạ tầng phục vụ sản xuất'],
  [/dulich/, 'Đất du lịch'],
  [/thuongmai|dichvu|tmdv|cho$|datcho/, 'Đất thương mại, dịch vụ'],
  [/baitam/, 'Đất bãi tắm'],
  [/htkt|hatangkythuat|daumoi|hatang$/, 'Đất hạ tầng kỹ thuật'],
  [/matnuoc|songrach|song|(?<!t)rach|kenh|muong|(^|dat|ho|nuoc|qhdd|qhdh|ht)ao$|aoho(?!i)|thuyloi|(^|dat|ven|long|qhdd|qhdh|ht)ho$|hodieuhoa|hocanhquan|honuoc/, 'Đất sông, ngòi, kênh, rạch, suối, mặt nước'],
  [/giaothong|duongnhua|duongbetong|(?<!nha|binh|dinh)duong(?!lao|sinh|binh)|bendo|baido/, 'Đất giao thông'],
  [/chucnangkhac|khac$/, 'Đất chức năng khác'],
];

/**
 * Labels only the TT16 colour table (tt16Symbols.ts) uses — no layer-name rule gives them, so layer suggestions are
 * unchanged. LAND_USE_M1 below turns them into ChucNangSuDungDatM1 values.
 */
export const COLOR_ONLY_LAND_USE = ['Đất hỗn hợp', 'Đất cây xanh sử dụng hạn chế', 'Đất cây xanh chuyên dụng', 'Đất sản xuất nông nghiệp'];
/** Every land use label a mapping row can carry (rules + colour table). */
export const LAND_USE_LABELS: ReadonlySet<string> = new Set([...LAND_USE.map(([, l]) => l), ...COLOR_ONLY_LAND_USE]);

/** Land use labels of suggest.ts (QCVN 01:2021) worded differently from the ChucNangSuDungDatM1 values. */
export const LAND_USE_M1: Record<string, string> = {
  'Đất bãi tắm': 'Đất xây dựng các chức năng khác',
  'Đất chức năng khác': 'Đất xây dựng các chức năng khác',
  'Đất du lịch': 'Đất xây dựng các chức năng khác',
  'Đất cây xanh cách ly': 'Đất cây xanh, thể dục thể thao',
  'Đất cây xanh sử dụng công cộng': 'Đất cây xanh, thể dục thể thao',
  'Đất giáo dục': 'Đất công cộng',
  'Đất y tế': 'Đất công cộng',
  'Đất văn hóa': 'Đất công cộng',
  'Đất thương mại, dịch vụ': 'Đất công cộng',
  'Đất cơ quan, trụ sở': 'Đất công cộng',
  'Đất công nghiệp, tiểu thủ công nghiệp': 'Đất công nghiệp, tiểu thủ công nghiệp và làng nghề',
  'Đất di tích, danh thắng': 'Đất tôn giáo, danh lam di tích, đình đền',
  'Đất tôn giáo, tín ngưỡng': 'Đất tôn giáo, danh lam di tích, đình đền',
  'Đất giao thông': 'Giao thông',
  'Đất hạ tầng kỹ thuật': 'Đất hạ tầng kỹ thuật khác',
  'Đất khoáng sản, vật liệu xây dựng': 'Đất khoáng sản và sản xuất vật liệu xây dựng',
  'Đất nghĩa trang, nhà tang lễ': 'Đất nghĩa trang, nghĩa địa',
  'Đất sông, ngòi, kênh, rạch, suối, mặt nước': 'Đất sông ngòi, kênh rạch, mặt nước chuyên dùng',
  'Đất trồng cây hàng năm khác': 'Đất trồng trọt khác',
  'Đất trồng cây lâu năm': 'Đất trồng trọt khác',
  'Đất xử lý chất thải': 'Đất xử lý chất thải rắn',
  // Only given by the TT16 colour table (tt16Symbols.ts).
  'Đất hỗn hợp': 'Hỗn hợp (Đơn vị ở và dịch vụ công cộng đô thị)',
  'Đất cây xanh sử dụng hạn chế': 'Cây xanh sử dụng hạn chế',
  'Đất cây xanh chuyên dụng': 'Cây xanh chuyên dụng',
  'Đất sản xuất nông nghiệp': 'Sản xuất nông nghiệp',
};

/** Two labels that end in the same ChucNangSuDungDatM1 value ("Đất giáo dục" / "Đất công cộng"): no real disagreement. */
export const sameLandUse = (a: string, b: string) => (LAND_USE_M1[a] ?? a) === (LAND_USE_M1[b] ?? b);

/**
 * Land use of a layer named as Thông tư 16 names its land-use layers (`DAT_<nhóm>_<Tên>`: DAT_NNK_Honuoc, DAT_KXD_Dancunongthon…,
 * with the office's prefix QHDD_ / QHDH_ / HT_ …): the name after the group is looked up in the table of Phụ lục I, so
 * the layer gets the land use of its symbol whatever its colour or the Mục in use. The names after the group never
 * point to two land uses.
 */
const TAIL_LAND_USE = new Map<string, string>();
const GROUP_TOKENS = new Set<string>();
for (const x of TT16_SYMBOLS) {
  const parts = x.layer?.split('_') ?? [];
  if (x.kind !== 'A' || !x.landUse || parts[0] !== 'DAT' || parts.length < 3) continue;
  GROUP_TOKENS.add(parts[1].toLowerCase());
  TAIL_LAND_USE.set(compactName(parts.slice(2).join('')), x.landUse);
}
const TT16_LAYER = new RegExp(`^(?:qhdd|qhdh|hkqh|qh|ht|hk|ntm)?dat(${[...GROUP_TOKENS].sort((a, b) => b.length - a.length).join('|')})(.+)$`);

export function tt16LandUse(compact: string): string | null {
  const m = TT16_LAYER.exec(compact);
  return (m && TAIL_LAND_USE.get(m[2])) || null;
}

/** Land use of a layer name: the Thông tư 16 layer names first, then the words of QCVN 01:2021. */
export const layerLandUse = (compact: string): string | null => tt16LandUse(compact) ?? cadastralLandUse(compact) ?? landUseOf(compact);

/** The codes of the cadastral map ("CLN", "DAT_NTS", "QH-ONT"): only when the code is all the name says. */
const CADASTRAL: [string, string][] = [
  ['lua|luc|luk|lun', 'Đất trồng lúa'],
  ['hnk|bhk|nhk', 'Đất trồng cây hàng năm khác'],
  ['cln|lnc|lnq|lnk', 'Đất trồng cây lâu năm'],
  ['rsx|rsn|rst', 'Đất rừng sản xuất'],
  ['rph', 'Đất rừng phòng hộ'],
  ['rdd', 'Đất rừng đặc dụng'],
  ['nts|tsl|tsn', 'Đất nuôi trồng thủy sản'],
  ['lmu', 'Đất làm muối'],
  ['nkh', 'Đất nông nghiệp khác'],
  ['ont|odt', 'Đất ở'],
  ['tsc|dts', 'Đất cơ quan, trụ sở'],
  ['cqp', 'Đất quốc phòng, an ninh'],
  ['dvh', 'Đất văn hóa'],
  ['dyt', 'Đất y tế'],
  ['dgd', 'Đất giáo dục'],
  ['dtt', 'Đất cây xanh, thể dục thể thao'],
  ['dkv', 'Đất cây xanh sử dụng công cộng'],
  ['dsh|dxh|dkh|dng|dsk', 'Đất công cộng'],
  ['skk|skn|skt|skc', 'Đất công nghiệp, tiểu thủ công nghiệp'],
  ['sks|skx', 'Đất khoáng sản, vật liệu xây dựng'],
  ['tmd|dch', 'Đất thương mại, dịch vụ'],
  ['dgt', 'Đất giao thông'],
  ['dnl|dbv|dct', 'Đất hạ tầng kỹ thuật'],
  ['dra', 'Đất xử lý chất thải'],
  ['ddt|ddl', 'Đất di tích, danh thắng'],
  ['ntd', 'Đất nghĩa trang, nhà tang lễ'],
  ['dtl|mnc', 'Đất sông, ngòi, kênh, rạch, suối, mặt nước'],
  ['bcs|dcs|ncs|csd', 'Đất chưa sử dụng'],
];
const CADASTRAL_NAME = new RegExp(`^(?:qhdd|qhdh|hkqh|qh|ht|hk|ntm|hatch|loai)?(?:dat)?(?:(?:nn|pnn|kxd|xd|dd)(?=\\w{3}$))?(${CADASTRAL.map(([c]) => c).join('|')})$`);
/** Codes that are also words ("SON", "TON", "CAN"): with "đất" in front only. */
const CADASTRAL_WORDS: Record<string, string> = { datson: 'Đất sông, ngòi, kênh, rạch, suối, mặt nước', datton: 'Đất tôn giáo, tín ngưỡng', dattin: 'Đất tôn giáo, tín ngưỡng', datcan: 'Đất quốc phòng, an ninh' };
export function cadastralLandUse(compact: string): string | null {
  const code = CADASTRAL_NAME.exec(compact)?.[1];
  if (code) return CADASTRAL.find(([c]) => c.split('|').includes(code))![1];
  return CADASTRAL_WORDS[compact.replace(/^(qhdd|qhdh|qh|ht)/, '')] ?? null;
}

export function landUseOf(compact: string): string | null {
  for (const [re, label] of LAND_USE) if (re.test(compact)) return label;
  return null;
}

/** Readable label from a layer name: "HTKT_CD_Tuyen 22 kV" → "Tuyến 22 kV"-ish fallback ("CD Tuyen 22 kV"). */
export function prettyLayer(name: string): string {
  return name
    .replace(/^(HTKT|QHDD|QHDH|HT|QH|HK-QH|NTM|BV|KH)[-_ ]+/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
}

const kv = (c: string) => /(\d{2,3})kv/.exec(c)?.[1] ?? (/(500|220|110|35|22)$/.exec(c)?.[1] || null);

/** Layers with no meaning of their own: what is drawn on them is told by its colour or shape alone. */
export const isNeutralLayer = (compact: string) => /^(\d{1,3}|defpoints|text\w*|layer\d*|level\d*)$/.test(compact);

/** Layers that never carry GIS data: annotation, dimensions, frames, legend, viewports. */
const NEVER =
  /^(0|1|2|3|defpoints|ve|vp|viewport|layer\d*|text\w*|dim\w*|kichthuoc|khung\w*|bv(khung|ten|chugiai|tenchugiai|khungten|khungbanve)\w*|\w*chugiai\w*|\w*ghichu\w*|\w*kyhieu\w*|gchu|hkqhgchu|\w*text|\w*dim|tenkenh\w*|ten\w*|\w*mattcat\w*|mcat|kh ?mc|mcduong|\w*tieude\w*|\w*hoagio\w*|\w*thuoc(tyle)?\w*|\w*tyle\w*|\w*logo\w*)$/;

/** A layer name that says "no data" (annotation, frames, dimensions…), whatever is drawn on it. */
export const isAnnotationLayer = (compact: string) => NEVER.test(compact) || compact === '';

/**
 * Layer names of the planning boundary: "BV_Rg_Lapquyhoach", "Ranh giới quy hoạch", "RANH QH", "RANH THIET KE", "PVNC"…
 * — not the boundary of a neighbouring or already approved plan.
 */
export const PLAN_BOUNDARY_LAYER =
  /^(?!kyhieu)(?!.*(?:daduyet|pheduyet|lancan|giapranh|tiepgiap|duan(?:dien|nangluong))).*(?:rglap|ranh\w*lap|lapquyhoach|ranh(?:gioi)?(?:quyhoach|qh|nghiencuu|nc$|thietke|duan|khudat|doan)|rgqh|rgnc|phamvi(?:nghiencuu|quyhoach|qh|lap)|pvnc|pvqh)/;
const BOUNDARY_ADMIN = /rgcapcoso|rgcap(xa|huyen|tinh)|ranh(gioi)?(xa(?!y)|phuong|thitran|huyen|tinh(?!khong)|hanhchinh)|diagioi|rg(xa|huyen|tinh|hc)\b|ranhap(?!luc)|rgap(?!luc)/;
/** Lines of a survey or of the parcels that hold the word "ranh" but are no boundary a class is made for. */
const PARCEL_EDGE = /ranh(gioi)?(lo|thua|dat|nha|phubemat|thucvat|khaosat|nuocmat|chu|canh)|ranhddc|netbao/;
/** Land use colours repeated under infrastructure maps (already taken from the land use map). */
const LAND_USE_BACKGROUND = /^(qhdd|qhdh|ht|hkqh|ntm|hkqhntm)?dat|^ntm/;
/** The edge of the water (survey): "Đường bờ nước", "Đường mép nước", "Mặt nước". */
const WATER_EDGE = /(bo|mep|mat)(nuoc|song|kenh|rach|ho)(?!ng)/;

/** Classes per kind for a theme, by keyword. Returns [class, phanLoai] or null. */
type Pick = {
  theme: Theme;
  cls: string;
  phanLoai: string;
  /** The name leaves something open: what to look at (the row is flagged). */
  review?: string;
} | null;

/** Contour lines, spot heights (NenDiaHinh) and boundary markers (MocGioi). */
function terrainOrMarker(c: string, kind: GeomKind, facts: LayerFacts, role: RoleId): Pick {
  if (/mocgioi|cammoc|mocranh/.test(c) || role === 'moc') {
    if (kind === 'T') return null;
    return { theme: 'moc', cls: kind === 'A' ? 'MocGioiQuyHoach_A' : kind === 'L' ? 'MocGioiQuyHoach_L' : 'MocGioiQuyHoach_P', phanLoai: 'Mốc giới quy hoạch' };
  }
  if (/dongmuc|contour|^dmuc|duongmuc/.test(c)) return kind === 'L' ? { theme: 'dh', cls: 'DuongDongMuc_L', phanLoai: 'Đường đồng mức' } : null;
  if (/diemdocao|diemcaodo|ddcao|^spot|spotheight/.test(c)) return kind === 'P' || kind === 'T' ? { theme: 'dh', cls: 'DiemDoCao_P', phanLoai: 'Điểm độ cao' } : null;
  return null;
}

function roads({ c, w }: LayerName, kind: GeomKind, p: string): Pick {
  // "Đường điện / đường ống / đường dây …" are utility lines, not roads (they only share the word "đường"); nor is the
  // edge of a river ("Đường bờ nước").
  if (/duong(day)?dien|duongday|duongong|duongnuoc|duongcap|duongthoat|duongtruyen|netbao/.test(c) || WATER_EDGE.test(c)) return null;
  // Layers of a cleaned drawing (HTKT_CD_… power, HTKT_CN_… water, HTKT_TN_… drainage, HTKT_TTLL_… telecom) are no roads.
  if (/^htkt(cd|cn|tn|ttll)/.test(c)) return null;
  if (
    !/duong|giaothong|htktgt|^gt|gt$|quoclo|tinhlo|huyenlo|^(ql|dt|dh|hl|tl)\d|dtinh|nhua|betong|cau$|^cau|caucong|ben(xe|cang|do|pha|bai|thuy)|baido|timduong|timtuyen|bovia|vihe|viahe|logioi|chigioi/.test(c) &&
    !/(^| )(tim|hem|ngo|ql|ben|mcn)( |$)|(^| )lo( \d+)?$/.test(w)
  )
    return null;
  if (/duongsat/.test(c)) return kind === 'L' ? { theme: 'gt', cls: 'MangLuoiGiaoThongDuongSat_L', phanLoai: 'Đường sắt' } : null;
  if (/duongthuy/.test(c)) return kind === 'L' ? { theme: 'gt', cls: 'MangLuoiGiaoThongDuongThuy_L', phanLoai: 'Đường thủy' } : null;
  // "Hè đường": the thin lines on both sides of a road (the road reserve, drawn blue like the lộ giới lines of other
  // drawings), around the wide polyline that is the carriageway — the red lines, not the axis.
  if (/heduong/.test(c)) return kind === 'L' ? { theme: 'cg', cls: 'ChiGioiDuongDo_L', phanLoai: 'Chỉ giới đường đỏ' } : null;
  if (/logioi|chigioiduongdo|cgdd|duongdo/.test(c)) return kind === 'L' ? { theme: 'cg', cls: 'ChiGioiDuongDo_L', phanLoai: 'Chỉ giới đường đỏ' } : null;
  if (/chigioixaydung|cgxd/.test(c)) return kind === 'L' ? { theme: 'cg', cls: 'ChiGioiXayDung_L', phanLoai: 'Chỉ giới xây dựng' } : null;
  // "Chỉ giới" alone (HTKT_GT_Chigioi of Thông tư 16 holds both kinds): the red line is the usual one.
  if (/chigioi/.test(c)) return kind === 'L' ? { theme: 'cg', cls: 'ChiGioiDuongDo_L', phanLoai: 'Chỉ giới đường đỏ', review: 'chỉ giới đường đỏ hay chỉ giới xây dựng' } : null;
  if (kind === 'A') {
    if (/ben|baido|cau|nut/.test(c)) return { theme: 'gt', cls: 'CongTrinhGiaoThong_A', phanLoai: roadPhanLoai(c) ?? p };
    return { theme: 'gt', cls: 'MangLuoiGiaoThongDuongBo_A', phanLoai: roadPhanLoai(c) ?? p };
  }
  if (kind === 'P') return /cau|cong|ben|tram|baido/.test(c) ? { theme: 'gt', cls: 'CongTrinhGiaoThong_P', phanLoai: p } : null;
  if (kind !== 'L') return null;
  const label = roadPhanLoai(c) ?? p;
  if (/mep|bovia|leduong|vihe|viahe|phancach|mcn/.test(c)) return { theme: 'gt', cls: 'BoViaDaiPhanCach_L', phanLoai: p };
  if (/huongdi/.test(c)) return { theme: 'gt', cls: 'HuongDi_L', phanLoai: p };
  if (/^cau|cau$|caucong|congtrinh|htktgtcau|htktgttuynen/.test(c)) return { theme: 'gt', cls: 'CongTrinhGiaoThong_L', phanLoai: label };
  return { theme: 'gt', cls: 'MangLuoiGiaoThongDuongBo_L', phanLoai: label };
}

function power({ c, w }: LayerName, kind: GeomKind): Pick {
  // "Bưu điện" is telecom, "diện tích" a label, "KV" = khu vực unless a number stands before it.
  if (!/(?<!buu|dai)dien(?!tich|hinh|giai|dan|bien)|\d{2,3}kv|^ee|^e$|^e\d|cdtuyen|trungthe|hathe|caothe|tba|bienap|chieusang|denduong|dencaoap|^den$|^htktcd/.test(c) && !/(^| )tuyen \d{2,3}( |$)/.test(w)) return null;
  const v = kv(c);
  if (/chieusang|denduong|dencaoap|^den$/.test(c)) return kind === 'L' ? { theme: 'dien', cls: 'MangLuoiChieuSang_L', phanLoai: 'Đường điện chiếu sáng' } : kind === 'T' ? null : { theme: 'dien', cls: 'CongTrinhChieuSang_P', phanLoai: 'Đèn điện chiếu sáng' };
  if (/tba|bienap|tram/.test(c)) {
    if (kind === 'A' || kind === 'P') return { theme: 'dien', cls: 'CongTrinhCapDien_P', phanLoai: v ? `Trạm biến áp ${v} kV` : 'Trạm biến áp' };
    return null; // outline of the symbol
  }
  if (kind === 'L') return { theme: 'dien', cls: 'MangLuoiPhanPhoiDien_L', phanLoai: v ? `Đường dây ${v} kV` : /trungthe/.test(c) ? 'Đường dây trung thế' : /hathe/.test(c) ? 'Đường dây hạ thế' : 'Đường dây điện' };
  return null;
}

/** A culvert under a road: a value of the drainage class ("Cống qua đường"), neither a bridge nor a water pipe. */
const CULVERT = /conggiaothong|congquaduong|congduong/;

function water({ c, w }: LayerName, kind: GeomKind, p: string): Pick {
  if (/thoat|nuoc(thai|mua)/.test(c) || WATER_EDGE.test(c)) return null;
  if (
    !/capnuoc|^cn(?!tt|ghiep)|(?<!c)ongnuoc|(duong|tuyen)ong|ongcap|nuocsach|nhamaynuoc|tramnuoc|pccc|cuuhoa|tru(cuu)?hoa|daunoi|thapnuoc|(^|duong|tuyen|mangluoi|hethong|qh|ht)nuoc$/.test(c) &&
    !/(^| )(ong|hong)( |$)/.test(w)
  )
    return null;
  if (/pccc|cuuhoa|truhoa|hongcuuhoa/.test(c)) return kind === 'L' ? null : { theme: 'nuoc', cls: 'CongtrinhCapNuocPCCC_P', phanLoai: 'Trụ cứu hỏa' };
  if (/daunoi/.test(c)) return kind === 'L' ? null : { theme: 'nuoc', cls: 'DiemDauNoi_P', phanLoai: 'Điểm đấu nối' };
  if (/nhamay|tram|thap|be$|xuly/.test(c)) return kind === 'A' ? { theme: 'nuoc', cls: 'CongtrinhCapNuocPCCC_A', phanLoai: 'Trạm cấp nước' } : kind === 'P' ? { theme: 'nuoc', cls: 'CongtrinhCapNuocPCCC_P', phanLoai: 'Trạm cấp nước' } : null;
  if (/phanvung/.test(c)) return kind === 'A' ? { theme: 'nuoc', cls: 'PhanVungCapNuoc_A', phanLoai: p } : null;
  return kind === 'L' ? { theme: 'nuoc', cls: 'MangLuoiCapNuoc_L', phanLoai: 'Đường ống cấp nước' } : null;
}

/**
 * A manhole drawn only as small closed outlines (no hatch of the same layer, no point): the outline is all there is of the
 * symbol, so each closed outline is a point (Đôn Châu: GA_CONG(THOATNUOC), 24 squares). With a hatch the hatch is the data.
 */
const outlineOnlySymbol = (c: string, facts: LayerFacts) => /hoga|giengthu|gietthu|ganuoc|gacong/.test(c) && !facts.layerHasPolygons && (facts.closedShare ?? 0) >= 0.5;

/** A ditch ("rãnh thoát nước"): without accents "RANH" is a boundary, unless the rest of the name says water or concrete. */
const isDitch = ({ c, s }: LayerName) => /rãnh/.test(s) || /ranh(thoat|nuocmua|nuocthai|btct|be?tong|xay|bien|doc|tamgiac|hop|b\d)/.test(c);
const isRubbish = ({ c, w }: LayerName) => /chatthai|bairac|xulyrac|racthai|(thu|thugom|gom|diem|tram)rac(?!h)/.test(c) || /(^| )(rac|ctr)( |$)/.test(w);

function drainage(n: LayerName, kind: GeomKind, p: string, defaultMua: boolean): Pick {
  const { c, w } = n;
  if (CULVERT.test(c) || WATER_EDGE.test(c)) return null;
  const thai = /nuocthai|tnt|xulynuocthai|htxl|tramxl|nhamayxl|wastewater|sewer/.test(c);
  const mua = /nuocmua|tnm|mua$|stormwater|rainwater/.test(c);
  const rubbish = isRubbish(n);
  // "MUONG_AO" is the bank of a pond drawn by the survey, not a drain.
  if (
    !thai && !mua && !rubbish && !isDitch(n) && !/thoatnuoc|^tn(?!mt)|cong(thoat|tron|hop|ngam|bt)|(?<!kenh)muong(?!ao)|luuvuc|phanluu|huongthoat|xuly(?!nen)|hoga|miengxa|cuaxa/.test(c) &&
    !/(^| )(cong d ?\d+|d\d{3,4})( |$)/.test(w)
  )
    return null;
  if (/miengxa|cuaxa/.test(c)) return kind === 'L' || kind === 'T' ? null : thai ? { theme: 'tnt', cls: 'CongTrinhTNTvaVSMT_P', phanLoai: 'Miệng xả' } : { theme: 'cbkt', cls: 'CongTrinhCBKT_P', phanLoai: 'Miệng xả' };
  if (/hoga|giengthu|gietthu|ganuoc/.test(c) || (/gacong/.test(c) && kind === 'P')) {
    if (kind === 'L' || kind === 'T') return null;
    return thai ? { theme: 'tnt', cls: 'CongTrinhTNTvaVSMT_P', phanLoai: 'Hố ga' } : { theme: 'cbkt', cls: 'CongTrinhCBKT_P', phanLoai: 'Hố ga thoát nước mưa' };
  }
  if (/luuvuc/.test(c)) return kind === 'A' ? { theme: 'cbkt', cls: 'PhanVungLuuVuc_A', phanLoai: p } : null;
  if (rubbish) return kind === 'L' || kind === 'T' ? null : { theme: 'tnt', cls: kind === 'A' ? 'CongTrinhTNTvaVSMT_A' : 'CongTrinhTNTvaVSMT_P', phanLoai: 'Khu xử lý chất thải rắn' };
  if (/xuly|tram|nhamay|htxl/.test(c)) return kind === 'L' || kind === 'T' ? null : { theme: 'tnt', cls: kind === 'A' ? 'CongTrinhTNTvaVSMT_A' : 'CongTrinhTNTvaVSMT_P', phanLoai: 'Trạm xử lý nước thải' };
  if (kind !== 'L') return null;
  if (/huong/.test(c)) return thai ? { theme: 'tnt', cls: 'HuongThoatNuocThai_L', phanLoai: p } : { theme: 'cbkt', cls: 'HuongThoatNuocMua_L', phanLoai: p };
  if (/phanluu/.test(c)) return thai ? { theme: 'tnt', cls: 'PhanLuuThoatNuocThai_L', phanLoai: p } : { theme: 'cbkt', cls: 'PhanLuuThoatNuocMua_L', phanLoai: p };
  if (thai || (!mua && !defaultMua)) return { theme: 'tnt', cls: 'MangLuoiThoatNuocThai_L', phanLoai: 'Tuyến thoát nước thải' };
  return { theme: 'cbkt', cls: 'MangLuoiThoatNuocMua_L', phanLoai: 'Tuyến thoát nước mưa' };
}

function telecom({ c }: LayerName, kind: GeomKind): Pick {
  if (!/ttll|thongtin|vienthong|capquang|cap(tt|thongtin)|bts|buudien|tongdai|tramthu|cotang|cot(tt|anten)|internet/.test(c)) return null;
  if (/bts|buudien|tongdai|tram|cot|congtrinh/.test(c)) return kind === 'L' || kind === 'T' ? null : { theme: 'ttll', cls: kind === 'A' ? 'CongTrinhThongTin_A' : 'CongTrinhThongTin_P', phanLoai: /bts|cot/.test(c) ? 'Trạm thu phát sóng' : /buudien/.test(c) ? 'Bưu điện, bưu cục' : 'Trạm thông tin' };
  return kind === 'L' ? { theme: 'ttll', cls: 'MangLuoiCapThongTin_L', phanLoai: 'Tuyến cáp thông tin' } : null;
}

function boundary(c: string, kind: GeomKind, facts: LayerFacts): Pick {
  // "RANH DU AN", "RANH KHU DAT": the boundary of the plan when it is one outline, else the projects / lots inside it.
  const several = /ranh(gioi)?(duan|khudat|doan)/.test(c) && (facts.shapes ?? 0) > 3;
  if (PLAN_BOUNDARY_LAYER.test(c) && !several) {
    if (kind === 'A' || (kind === 'L' && (facts.closedShare ?? 0) > 0)) return { theme: 'ranh', cls: 'RanhGioiQuyHoach_A', phanLoai: 'Ranh giới lập quy hoạch' };
    return null;
  }
  if (BOUNDARY_ADMIN.test(c)) {
    if (kind === 'L' || kind === 'A') return { theme: 'ranh', cls: 'RanhGioiHanhChinh_L', phanLoai: /capcoso|capxa/.test(c) ? 'Ranh giới xã' : /ranhap|rgap|^ap|ap$/.test(c) ? 'Ranh giới ấp' : /huyen/.test(c) ? 'Ranh giới huyện' : /tinh/.test(c) ? 'Ranh giới tỉnh' : 'Ranh giới xã' };
    if (kind === 'T') return { theme: 'ranh', cls: 'TenDonViHanhChinh_P', phanLoai: 'Tên đơn vị hành chính' };
  }
  return null;
}

/**
 * The infrastructure layers of Thông tư 16 (Phụ lục I, Mục 8): `HTKT_<mạng>_<Tên>`, with the stage in front in the
 * official library (HT_ hiện trạng, QHDD_ đợt đầu, QHDH_ dài hạn). The network is written in the name, so it is never guessed.
 */
const TT16_NETWORK = /^(?:(?:ht|qhdd|qhdh|qh) )?htkt (cd|cn|tn|ttll|tll|gt|cbkt|ctr|nt|nlk|th|mt)( .*|)$/;
/** The same written without separators ("HTKTCD_Tuyen") for the networks whose letters start no other word. */
const TT16_NETWORK_GLUED = /^(?:ht|qhdd|qhdh|qh)?htkt(cd|cn|tn|ttll|tll|gt)(.*)$/;
const NETWORK_NAME: Record<string, string> = {
  cd: 'cấp điện', cn: 'cấp nước', tn: 'thoát nước', ttll: 'thông tin liên lạc', tll: 'thông tin liên lạc', gt: 'giao thông', cbkt: 'chuẩn bị kỹ thuật', ctr: 'chất thải rắn', nt: 'nghĩa trang', nlk: 'năng lượng khác', th: 'tổng hợp đường dây, đường ống', mt: 'môi trường',
};

function networkLayer(network: string, rest: string, n: LayerName, kind: GeomKind, p: string, facts: LayerFacts): Pick {
  const as = (c: string): LayerName => ({ c, w: n.w.replace(/^(ht|qhdd|qhdh|qh) (?=htkt)/, ''), s: n.s });
  const symbol = kind === 'L' && outlineOnlySymbol(rest, facts) ? 'P' : kind;
  // The prefix is taken off for drainage: "htkttn…" holds the letters "tnt" that mean "thoát nước thải" in its rules.
  const drain = (name: string) => drainage(as(name), symbol, p, !facts.wasteMap) ?? drainage(as(`thoatnuoc${name}`), symbol, p, !facts.wasteMap);
  const energy = (): Pick =>
    kind === 'L' ? { theme: 'nl', cls: 'MangLuoiNangLuong_L', phanLoai: p } : kind === 'T' ? null : { theme: 'nl', cls: kind === 'A' ? 'CongTrinhNangLuong_A' : 'CongTrinhNangLuong_P', phanLoai: p };
  switch (network) {
    case 'cd':
      return power(as(`htktcd${rest}`), kind) ?? (kind === 'A' || kind === 'P' ? { theme: 'dien', cls: 'CongTrinhCapDien_P', phanLoai: 'Trạm biến áp', review: 'trạm biến áp hay công trình điện khác' } : null);
    case 'cn':
      return water(as(`cn${rest}`), kind, p) ?? (kind === 'A' || kind === 'P' ? { theme: 'nuoc', cls: 'CongtrinhCapNuocPCCC_P', phanLoai: 'Trạm cấp nước', review: 'công trình cấp nước loại gì' } : null);
    case 'tn':
      return (
        drain(rest) ??
        (kind === 'A' || kind === 'P'
          ? /thai/.test(rest) || (facts.wasteMap && !/mua/.test(rest))
            ? { theme: 'tnt', cls: 'CongTrinhTNTvaVSMT_P', phanLoai: 'Hố ga', review: 'công trình thoát nước thải loại gì' }
            : { theme: 'cbkt', cls: 'CongTrinhCBKT_P', phanLoai: 'Hố ga thoát nước mưa', review: 'công trình thoát nước mưa loại gì' }
          : null)
      );
    case 'ttll':
    case 'tll':
      return telecom(as(`ttll${rest}`), kind);
    case 'gt':
      return roads(as(`htktgt${rest}`), kind, p);
    case 'ctr':
      return kind === 'A' || kind === 'P' ? { theme: 'tnt', cls: kind === 'A' ? 'CongTrinhTNTvaVSMT_A' : 'CongTrinhTNTvaVSMT_P', phanLoai: 'Khu xử lý chất thải rắn' } : null;
    case 'nt':
      return kind === 'A' || kind === 'P' ? { theme: 'tnt', cls: kind === 'A' ? 'CongTrinhTNTvaVSMT_A' : 'CongTrinhTNTvaVSMT_P', phanLoai: 'Nghĩa trang' } : null;
    case 'mt':
      return null;
    case 'nlk':
      return energy();
    case 'cbkt':
      if (/duongmuc/.test(rest)) return kind === 'L' ? { theme: 'cbkt', cls: 'DongMucThietKe_L', phanLoai: 'Đường đồng mức thiết kế' } : null;
      if (/^thietke/.test(rest)) return kind === 'L' ? { theme: 'cbkt', cls: 'PhanLuuThoatNuocMua_L', phanLoai: 'Đường phân lưu' } : kind === 'A' ? { theme: 'cbkt', cls: 'PhanVungSanNen_A', phanLoai: p, review: 'khu vực tôn nền, hạ nền hay nạo vét' } : null;
      if (/^(tuyen|tram)/.test(rest) && kind === 'P') return { theme: 'cbkt', cls: 'CongTrinhCBKT_P', phanLoai: /^tuyen/.test(rest) ? 'Miệng xả' : p, ...(/^tram/.test(rest) ? { review: 'trạm bơm tiêu, giếng thu hay cống qua đường' } : {}) };
      return kind === 'L' ? { theme: 'cbkt', cls: 'MangLuoiThoatNuocMua_L', phanLoai: 'Tuyến thoát nước mưa', review: 'layer này của Thông tư 16 gồm cả cống, mương, kè, đê' } : null;
    default: {
      // HTKT_TH_…: the lines of the "tổng hợp đường dây, đường ống" map.
      if (kind !== 'L') return null;
      if (/^capdien/.test(rest)) return power(as('htktcdtuyen'), kind);
      if (/^capnuoc/.test(rest)) return water(as('cntuyen'), kind, p);
      if (/^thoatnuoc/.test(rest)) return drain(rest);
      if (/^tt/.test(rest)) return telecom(as('ttlltuyen'), kind);
      return /^nlk/.test(rest) ? energy() : null;
    }
  }
}

const BUILDING_WORDS = /nhaxay|nhatol|nhatam|nhakienco|bankienco|bkc|kientruc|congtrinh/;
/** "NHA_T", "KS-NHA", "CONGTRINHCU" — not "CAP NHAT", "CHI NHANH", nor a land use that only starts with "nhà". */
const isBuildingName = ({ c, w }: LayerName) => (BUILDING_WORDS.test(c) || /(^| )nha(?!t\b|nh|n\b|ng|p\b)/.test(w)) && !/nhavanhoa|nhatho|nhatang|nhamay/.test(c);
const buildingLabel = (c: string) => (/bkc|bankienco/.test(c) ? 'Nhà bán kiên cố' : /kc|kienco/.test(c) ? 'Nhà kiên cố' : 'Công trình xây dựng');
/**
 * Many house-sized shapes on a map of the existing state are the buildings themselves, whatever the layer or the colour
 * says of the land (An Trường: HT_DAT_DD_Nhomnhao, 22 342 outlines of 54 m²; An Phú Tân: 6 283 fills of 56 m² on layer 0).
 * Never used on a planning map: the lots of a terrace are as small as that.
 */
export const houseSized = (f: LayerFacts) => (f.shapes ?? 0) >= 30 && (f.medianArea ?? Infinity) <= 400;

const SDD_ROLES = new Set<RoleId>(['ht-sdd', 'qh-sdd']);

/**
 * Suggestion for one row (drawing role × layer × geometry kind). `target: null` = leave out
 * (with the reason), or "chưa nhận ra" when no rule applies.
 */
export function suggest(roleId: RoleId, layer: string, kind: GeomKind, facts: LayerFacts = {}): Suggestion {
  const role = roleById(roleId);
  const none = (reason: string): Suggestion => ({ target: null, phanLoai: '', reason });
  const unknown = (reason: string): Suggestion => ({ target: null, phanLoai: '', reason, unknown: true });
  if (!role.db) return none('Bản vẽ không dùng để tạo dữ liệu');
  const n = layerName(layer);
  const c = n.c;
  const p = prettyLayer(layer);
  const hien = role.db === 'HienTrang';
  const at = (x: NonNullable<Pick>, why: string): Suggestion => {
    // Ranh giới is written to QuyHoach (and copied to HienTrang when it has none — see features.ts).
    const db = x.theme === 'ranh' ? 'QuyHoach' : x.theme === 'dh' ? 'NenDiaHinh' : x.theme === 'moc' ? 'MocGioi' : role.db!;
    return { target: targetPath(db, DATASET[x.theme][db === 'HienTrang' ? 0 : 1], x.cls), phanLoai: x.phanLoai, reason: x.review ? `${why} — xem lại: ${x.review}` : why, ...(x.review ? { review: true } : {}) };
  };

  // Boundaries: kept only from the drawing whose role is "ranh" or from any map when it is the planning area
  // (one feature, de-duplicated when exporting).
  const b = boundary(c, kind, facts);
  if (b) return at(b, 'Tên layer là ranh giới');
  // On a terrain map the numbers are the spot heights, whatever their layer is called ("TEXT", "GHI CHU").
  if (role.id === 'nen' && kind === 'T' && (facts.numericShare ?? 0) >= 0.7) return at({ theme: 'dh', cls: 'DiemDoCao_P', phanLoai: 'Điểm độ cao' }, 'Số cao độ trên bản đồ địa hình');
  // A long, wide line on a layer called "TEXT" (Đôn Châu: the dashed route 914C, 10 km, drawn 15 m wide) is a road
  // whatever the layer says — the width is the carriageway. Contradicting the name, so it is flagged for a look.
  if (facts.wideLine && kind === 'L')
    return { ...at({ theme: 'gt', cls: 'MangLuoiGiaoThongDuongBo_L', phanLoai: 'Tim đường' }, `Nét rộng và dài như một tuyến đường (layer "${layer}" đặt tên như lớp chữ/ký hiệu) — kiểm tra lại`), review: true };
  if (NEVER.test(c) || c === '') return none('Chữ, ký hiệu, khung, kích thước — không phải dữ liệu GIS');
  if (/tuongrao|hangrao/.test(c)) return none('Tường rào — không có lớp tương ứng');
  // Terrain and boundary markers have their own databases, whatever the map they are drawn on.
  if (CULVERT.test(c) && kind !== 'T')
    return at({ theme: 'cbkt', cls: kind === 'L' ? 'MangLuoiThoatNuocMua_L' : 'CongTrinhCBKT_P', phanLoai: 'Cống qua đường', review: 'cống qua đường ghi vào lớp thoát nước' }, 'Tên layer là cống qua đường');
  const network = TT16_NETWORK.exec(n.w) ?? TT16_NETWORK_GLUED.exec(c);
  const dm = network ? null : terrainOrMarker(c, kind, facts, roleId);
  if (dm) return at(dm, dm.cls.startsWith('Moc') ? 'Mốc giới quy hoạch' : 'Nền địa hình');
  // The outline of a symbol that also has its point / hatch (a manhole, a transformer station): the point is the data.
  if (kind === 'L' && /hoga|giengthu|gietthu|dientram|tramdien|^tba|bienap/.test(c) && !outlineOnlySymbol(c, facts)) return none('Nét viền ký hiệu (hố ga, trạm điện…) — đối tượng lấy từ điểm / hatch');
  if (/^(nen)?giaithua$/.test(c)) return none('Nền giải thửa (địa chính) — không thuộc đồ án');
  // Layers of a cleaned drawing (cleanCad.ts): the outline of the parcels and the footprints of buildings.
  // The survey base of a cleaned drawing (NEN_Diahinh_*: ground edges, water edges, graves, spot points and heights) is the
  // terrain database NenDiaHinh.gdb: heights and spot points → DiemDoCao_P (caoDo read from the number), the rest → NenDiaHinh_L.
  if (/^nendiahinh/.test(c)) {
    if (kind === 'T') return (facts.numericShare ?? 0) >= 0.7 ? at({ theme: 'dh', cls: 'DiemDoCao_P', phanLoai: 'Điểm độ cao' }, 'Số cao độ của nền địa hình (bản vẽ đã chuẩn hóa)') : none('Chữ — dùng làm tên đối tượng');
    if (kind === 'P') return at({ theme: 'dh', cls: 'DiemDoCao_P', phanLoai: /caodo/.test(c) ? 'Điểm độ cao' : 'Điểm đo' }, 'Điểm đo của nền địa hình (bản vẽ đã chuẩn hóa)');
    const label = /bodat/.test(c) ? 'Bờ đất' : /songho|kenh|rach|muongao/.test(c) ? 'Mép sông, hồ' : /moma/.test(c) ? 'Mồ mả' : /thucvat/.test(c) ? 'Ranh thực vật' : /cotdien/.test(c) ? 'Cột điện' : /mocgps/.test(c) ? 'Mốc GPS' : /tuyendo/.test(c) ? 'Tuyến đo' : /ranhkhaosat/.test(c) ? 'Ranh khảo sát' : 'Chi tiết địa hình';
    return at({ theme: 'dh', cls: 'NenDiaHinh_L', phanLoai: label }, 'Nền địa hình (bản vẽ đã chuẩn hóa)');
  }
  if (/^nenhientrang/.test(c)) return none('Nền hiện trạng của bản vẽ đã chuẩn hóa — dữ liệu nằm ở bản đồ hiện trạng');
  if (/^nengiaithua/.test(c)) return none('Nền giải thửa của bản vẽ đã chuẩn hóa — không thuộc đồ án');
  if (/^bvvienthua/.test(c)) return none('Viền thửa/lô của bản vẽ đã chuẩn hóa — vùng đã lấy từ hatch');
  if (/^ktcq(nha|congtrinh)/.test(c) && (kind === 'A' || (kind === 'L' && (facts.closedShare ?? 0) >= 0.5)))
    return at({ theme: 'ktcq', cls: 'CongTrinh_A', phanLoai: /bankienco|bkc/.test(c) ? 'Nhà bán kiên cố' : /kienco/.test(c) ? 'Nhà kiên cố' : /tam/.test(c) ? 'Nhà tạm' : 'Công trình xây dựng' }, 'Nhà / công trình (layer KTCQ_… của bản vẽ đã chuẩn hóa)');
  if (/nenbetong|kebetong/.test(c)) return none('Sân / nền / kè bê tông (hình khép kín nhỏ) — không phải đường');

  // The edges of the safety corridor of a power line, a canal… ("Hành lang an toàn đường điện 110 kV") are no line of that network.
  if (/hanhlang(antoan|baove|luoidien|dien|tuyendien)/.test(c) && kind === 'L')
    return at({ theme: 'cg', cls: 'HanhLangAnToan_L', phanLoai: 'Hành lang an toàn' }, 'Hành lang an toàn (theo tên layer)');

  // The network written in the name (Thông tư 16 and the cleaned drawings: HTKT_<CD|CN|TN|TTLL>_…) wins over the words in the
  // rest of the name ("Duongday" is a power line, not a road) and over the kind of map the layer is drawn on.
  if (network && kind !== 'T') {
    const rest = network[2].replace(/ /g, '');
    const net = networkLayer(network[1], rest, n, kind, p, facts);
    if (!net && WATER_EDGE.test(c)) return none('Bờ nước, mép nước khảo sát — nền địa hình');
    if (net) return at(net, `Layer ${layer} đặt tên theo Thông tư 16 — ${NETWORK_NAME[network[1]]}`);
    if (kind === 'L' && /tram|hoga|congtrinh|buudien|cot|tru/.test(rest)) return none('Nét viền ký hiệu công trình hạ tầng — đối tượng lấy từ điểm / hatch');
    return unknown(`Layer hạ tầng (${NETWORK_NAME[network[1]]}) — chưa có lớp cho kiểu hình này, hãy chọn`);
  }

  if (kind === 'T') {
    if ((facts.numericShare ?? 0) >= 0.7 && /nen|caodo|cdtk|cdht|ks|khaosat|dodac|^\d|giaithua|hientrang|thietke/.test(c))
      return at({ theme: 'cbkt', cls: 'CaoDoNen_P', phanLoai: hien ? 'Cao độ hiện trạng' : 'Cao độ thiết kế' }, 'Chữ số cao độ');
    return none('Chữ — dùng làm tên đối tượng (tenDoiTuong) của vùng chứa nó');
  }

  if (SDD_ROLES.has(roleId)) {
    // Outlines of a land-use layer named as in Phụ lục I (QHDD_DAT_KXD_Dancunongthon…) with no hatch on it are the only
    // trace of those parcels: their pieces are chained into areas (the existing-state copies "HT_…" stay out).
    const outlineOnly = kind === 'L' && !facts.layerHasPolygons && !!tt16LandUse(c) && !/^ht/.test(c);
    if (kind === 'A' || outlineOnly || (kind === 'L' && !facts.layerHasPolygons && (facts.closedShare ?? 0) >= 0.8)) {
      const lu = layerLandUse(c);
      // Small shapes of the survey are houses, also on a layer named after residential land — but a hatch on a layer
      // named "DAT_…" is the land it says.
      if (hien && lu === 'Đất ở' && houseSized(facts) && (kind === 'L' || !/dat/.test(c)))
        return { ...at({ theme: 'ktcq', cls: 'CongTrinh_A', phanLoai: 'Công trình xây dựng' }, `Tên layer là đất ở nhưng ${facts.shapes} hình có cỡ một căn nhà (trung vị ${Math.round(facts.medianArea!)} m²)`), review: true };
      // "Nhà ở liền kề", "Nhóm nhà ở" are residential land, not buildings: the names of Thông tư 16 and "nhà ở" come first.
      if (!tt16LandUse(c) && lu !== 'Đất ở' && !/^(qhdd|qhdh|ht|hkqh|qh)?dat/.test(c) && isBuildingName(n))
        return { ...at({ theme: 'ktcq', cls: 'CongTrinh_A', phanLoai: buildingLabel(c) }, 'Nhà / công trình'), ...(hien ? {} : { review: true }) };
      if (/phankhu/.test(c) && !hien) return at({ theme: 'sdd', cls: 'PhanKhuQuyHoach_A', phanLoai: p }, 'Phân khu');
      if (lu) return at({ theme: 'sdd', cls: 'ChucNangSuDungDat_A', phanLoai: lu }, 'Loại đất nhận ra từ tên layer');
      if (/^(qhdd|qhdh|ht|hkqh)?dat|^ntm/.test(c)) return at({ theme: 'sdd', cls: 'ChucNangSuDungDat_A', phanLoai: p }, 'Layer đất (DAT_…)');
      return unknown('Chưa nhận ra loại đất — hãy chọn lớp');
    }
    if (kind === 'L') {
      const r = roads(n, kind, p);
      if (r && r.theme === 'cg') return at(r, 'Lộ giới / chỉ giới');
      if (r && /tim/.test(c)) return at(r, 'Tim đường');
      // A dossier whose only map is the land-use one (Đôn Châu) draws its roads and bridges on it as open lines
      // (HTKT_GT_Heduong, HTKT_GT_Duongkhuvuc, CAU…): those are the road network, not the outline of a parcel.
      if (r && (r.cls === 'MangLuoiGiaoThongDuongBo_L' || r.cls === 'CongTrinhGiaoThong_L') && !tt16LandUse(c) && !facts.layerHasPolygons && (facts.closedShare ?? 0) < 0.5)
        return at(r, 'Đường / cầu vẽ bằng nét hở trên bản đồ sử dụng đất');
      return none('Đường viền thửa/lô — vùng đã lấy từ hatch');
    }
    return none('Điểm khảo sát / ký hiệu');
  }

  if (LAND_USE_BACKGROUND.test(c)) return none('Nền sử dụng đất — đã lấy từ bản đồ sử dụng đất');

  if (PARCEL_EDGE.test(c)) return none('Ranh thửa / ranh khảo sát — không phải dữ liệu của lớp nào');
  const drain = (nn: LayerName, k: GeomKind, pp: string) => drainage(nn, k === 'L' && outlineOnlySymbol(c, facts) ? 'P' : k, pp, !facts.wasteMap);
  const tries: Partial<Record<RoleId, ((n: LayerName, k: GeomKind, p: string) => Pick)[]>> = {
    'qh-gt': [roads],
    'qh-dien': [power],
    'qh-nuoc': [water],
    'qh-tn': [drain],
    'qh-ttll': [telecom],
    // Roads last: "đường" is in the name of most lines.
    'ht-htkt': [telecom, drain, water, power, roads],
  };
  if (roleId === 'ht-htkt' && isBuildingName(n)) {
    if (kind === 'A' || (kind === 'L' && (facts.closedShare ?? 0) >= 0.5)) return at({ theme: 'ktcq', cls: 'CongTrinh_A', phanLoai: /tam|^nhat$/.test(c) ? 'Nhà tạm' : buildingLabel(c) }, 'Nhà / công trình');
    return none('Ký hiệu / chữ của nhà');
  }
  const found = (tries[roleId] ?? []).map((t) => t(n, kind, p)).filter((x): x is NonNullable<Pick> => !!x);
  if (found.length) {
    // Two networks in one name ("CAP DIEN - CAP NUOC"): the first is taken, for the user to confirm.
    const other = found.slice(1).find((x) => x.theme !== found[0].theme && x.theme !== 'gt' && x.theme !== 'cg');
    const s = at(found[0], 'Tên layer khớp chuyên đề của bản vẽ');
    return other ? { ...s, review: true, reason: `${s.reason}; tên cũng nói tới ${other.phanLoai}` } : s;
  }
  if (roleId === 'qh-ktcq') {
    if (/diemnhan|cuango|bieu ?tuong/.test(c) && kind !== 'L') return at({ theme: 'tkdt', cls: 'DiemNhanChinh_P', phanLoai: p }, 'Điểm nhấn');
    if (/truc|tuyen|canhquan|khonggian|huongphattrien/.test(c)) {
      if (kind === 'L') return at({ theme: 'ktcq', cls: 'KhongGianKTCQ_L', phanLoai: p }, 'Trục / tuyến không gian');
      if (kind === 'A') return at({ theme: 'ktcq', cls: 'KhongGianKTCQ_A', phanLoai: p }, 'Vùng không gian');
    }
    if (/vung|khuvuc|phankhu/.test(c) && kind === 'A') return at({ theme: 'ktcq', cls: 'KhongGianKTCQ_A', phanLoai: p }, 'Vùng không gian');
  }
  if (roleId === 'qh-cbkt' && kind === 'A' && /sannen|phanvung/.test(c)) return at({ theme: 'cbkt', cls: 'PhanVungSanNen_A', phanLoai: p }, 'San nền');
  if (roleId === 'qh-mt') {
    if (/quantrac/.test(c) && kind !== 'L') return at({ theme: 'mt', cls: 'DiemQuanTrac_P', phanLoai: p }, 'Điểm quan trắc');
  }
  if ((kind === 'A' || kind === 'L') && layerLandUse(c)) return none('Nền sử dụng đất — đã lấy từ bản đồ sử dụng đất');
  if (WATER_EDGE.test(c)) return none('Bờ nước, mép nước khảo sát — nền địa hình');
  if (/sodo|ghepmanh|luoito?a?do|^level/.test(c)) return none('Sơ đồ ghép mảnh / lưới — không phải dữ liệu GIS');
  return unknown('Chưa nhận ra — hãy chọn lớp nếu layer có dữ liệu');
}
