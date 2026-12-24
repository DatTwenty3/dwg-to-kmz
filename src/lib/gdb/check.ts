// Checks geodatabases against Thông tư 16/2025/TT-BXD (see tt16.ts). Output is plain data (worker → UI).
import type { GdbClass, GdbCatalog, GdbSource } from './catalog';
import { assessCrs, unionExtent, type CrsCheck } from './crs';
import { schemaClass, TT16_SCHEMA, type Tt16SchemaClass } from './tt16Schema';
import { isEmptyShape } from './shape';
import { brokenRowsText } from './unreadable';
import { PLACE_CLASS, PLACE_FIELD } from './planPlace';
import { catalogCheck } from '@/lib/dwg2gdb/infraNames';
import { hasFontError, repairVietnamese } from '@/lib/text/repair';
import {
  CLASS_NAME_RE,
  DATASET_NAME_RE,
  parseMaHoSo,
  parseMaThongTin,
  PROVINCE_CODES,
  TT16_DATABASES,
  TT16_FIELDS,
  TT16_PROJECT_EXT,
  type GeomCode,
  type Tt16Field,
  type Tt16Database,
} from './tt16';

export type Level = 'error' | 'warn' | 'info';
export interface Issue {
  level: Level;
  /** Short statement (one line in the UI). */
  text: string;
  /** Field the issue is about (class-level issues such as "trường dư"). */
  field?: string;
  /** A sample offending value. */
  example?: string;
  /** Longer explanation / the rule (tooltip, report notes). */
  hint?: string;
  /** What kind of problem it is, for the places that count or label them (never by searching the text). */
  code?: 'topology' | 'type' | 'length' | 'case';
  /** Where: the features (OBJECTID) and, when it is a spot of them, the point [lng, lat]. At most MAX_PLACES. */
  places?: IssuePlace[];
}
export interface IssuePlace {
  ids: number[];
  at?: [number, number];
  /** Metres across the place (open land), for the zoom. */
  size?: number;
}
/** Places kept per issue (the text has the full count). */
const MAX_PLACES = 200;

/** The rules behind the code checks, shown as hints and in the report notes. */
export const RULE_HINT = {
  maHoSoQH: 'maHoSoQH = <mã tỉnh 2 số><QHC|QPK|QCT><x 1 số><xx 2 số><xxxx 4 số>, vd. 04QHC0010001 (Thông tư 16/2025/TT-BXD, Phụ lục II, Phần 3 mục 4).',
  maThongTinQH:
    'maThongTinQH = 12 chữ số <mã tỉnh 2><năm trình duyệt 2><cấp độ 1–4><loại QH 1–5><điều chỉnh 0–2><5 số>, vd. 012511012345 (NĐ 111/2024/NĐ-CP, Điều 4 TT 24/2025/TT-BXD).',
  maDoiTuong: 'maDoiTuong = <maHoSoQH>-<Tên lớp>-<ObjectID>; maHoSoQH sai thì maDoiTuong cũng sai.',
  extra: 'Ngoài các trường của lớp trong mẫu cấu trúc dữ liệu của Bộ Xây dựng (6 trường quy định maThongTinQH, maHoSoQH, maDoiTuong, tenDoiTuong, phanLoai, ghiChu + các trường riêng của lớp) — không tính OBJECTID, Shape, Shape_Length, Shape_Area.',
  tenDoiTuong: 'tenDoiTuong là trường bắt buộc (bộ kiểm tra hồ sơ quy hoạch báo lỗi khi để trống). Nút "Chuẩn hóa TT16" điền tên mặc định theo phanLoai (hoặc tên lớp) cho đối tượng chưa có tên.',
  diaDiem:
    'diaDiem (địa điểm quy hoạch, vd. "Xã Ngũ Lạc, tỉnh Vĩnh Long") là trường bắt buộc của RanhGioiQuyHoach_A; mẫu cũ đặt tên là diaDiemQH. Nút "Chuẩn hóa TT16" đổi tên trường và điền địa điểm bạn nhập.',
  phanLoai:
    'phanLoai phải là tên ký hiệu trong Phụ lục I của Thông tư 16: loại đất theo bảng ký hiệu của Mục (2–7) của đồ án, hạ tầng theo Mục 8 ("Tuyến điện nổi", "Đường ống cấp nước", "Quốc lộ", "Tim đường"…). Nút "Chuẩn hóa TT16" đổi sang tên ký hiệu khi nhận ra được (nhãn cũ chuyển sang ghiChu).',
  font: 'Chữ còn lỗi bảng mã font (TCVN3/ABC hoặc VNI chưa chuyển sang Unicode, hay dấu thanh gõ thừa kiểu VNI như "THẠNHÏ"). Nút "Chuẩn hóa TT16" chuyển sang Unicode dựng sẵn.',
  template: 'Mẫu cấu trúc dữ liệu HoSoGIS của Bộ Xây dựng (CTDL_QuyHoachDTNT_TT16): mỗi lớp có 6 trường quy định và các trường riêng (tên, kiểu, độ dài, danh mục giá trị). Nút "Chuẩn hóa TT16" dựng lại đúng mẫu.',
};

/**
 * ok      — có, đúng
 * warn    — có, cần xem lại (khác chữ hoa, sai nhóm, độ dài khác…)
 * error   — có nhưng sai (sai tên, sai kiểu hình học, thiếu trường…)
 * missing — bắt buộc mà không có
 * absent  — lớp tham khảo chưa có (không bắt buộc)
 * extra   — bổ sung ngoài danh mục, đúng nguyên tắc đặt tên
 */
export type Status = 'ok' | 'warn' | 'error' | 'missing' | 'absent' | 'extra';

export interface FieldReport {
  name: string;
  alias: string;
  status: Status;
  /** Độ dài quy định (TEXT). */
  length: number;
  /** Tên/kiểu/độ dài thực tế. */
  actual: { name: string; type: string; length: number } | null;
  /** Số đối tượng có giá trị / tổng số. */
  filled: number | null;
  issues: Issue[];
}

export interface ClassReport {
  name: string;
  alias: string;
  status: Status;
  /** Có trong danh mục tham khảo của Thông tư (false = lớp bổ sung). */
  inReference: boolean;
  /** Tên thực tế (khi khác chữ hoa) hoặc tên lớp bổ sung. */
  actualName: string | null;
  /** Nhóm thực tế chứa lớp (null = ngoài nhóm). */
  actualDataset: string | null;
  expectedGeom: GeomCode | null;
  actualGeom: GeomCode | null;
  rowCount: number | null;
  /** The table could not be read: why, and how many features it says it holds (null = unknown). */
  unreadable?: { reason: string; rows: number | null; /** Only these rows of the class. */ partly?: boolean };
  srName: string | null;
  sr: SrInfo | null;
  fields: FieldReport[];
  /** Trường dư: ngoài 6 trường thuộc tính tối thiểu (trừ OBJECTID, Shape, Shape_Length/Area). */
  extraFields: string[];
  /** Vài trăm dòng đầu để xem bảng thuộc tính. */
  sample: Sample | null;
  issues: Issue[];
}

export interface SampleColumn {
  name: string;
  type: string;
  length: number;
}
export interface Sample {
  columns: SampleColumn[];
  rows: (string | number | null)[][];
  /** Tổng số đối tượng (rows chỉ là phần đầu). */
  total: number;
}

export interface SrInfo {
  name: string;
  vn2000: boolean;
  /** Kinh tuyến trục (độ) với lưới TM. */
  lon0: number | null;
  /** 3 (k=0.9999) hoặc 6 (k=0.9996) — null khi không xác định. */
  zone: 3 | 6 | null;
}

const SAMPLE_ROWS = 300;

/** Name / central meridian / zone width of a WKT. */
export function parseSr(wkt: string | null | undefined): SrInfo | null {
  if (!wkt) return null;
  const name = /^(?:PROJCS|GEOGCS)\["([^"]+)"/.exec(wkt)?.[1] ?? '';
  const param = (p: string) => {
    const m = new RegExp(`PARAMETER\\["${p}",\\s*([-\\d.eE]+)\\]`, 'i').exec(wkt);
    return m ? Number(m[1]) : null;
  };
  const lon0 = /^PROJCS/.test(wkt) ? param('Central_Meridian') : null;
  const k = param('Scale_Factor');
  const zone = k === null ? null : Math.abs(k - 0.9999) < 1e-6 ? 3 : Math.abs(k - 0.9996) < 1e-6 ? 6 : null;
  return { name, vn2000: /vn[_-]?2000|vietnam[_ ]?2000/i.test(wkt), lon0, zone };
}

/** "99" of "99QHC1000001" when it is a two-digit code of no province; '' otherwise. */
const unknownProvince = (code: string) => {
  const p = /^\d{2}/.exec(code)?.[0];
  return p && !PROVINCE_CODES[p] ? p : '';
};
const wrongCode = (code: string, otherwise: string) => (unknownProvince(code) ? `Không có tỉnh nào mang mã ${unknownProvince(code)}` : otherwise);

/** Why a cell value breaks Thông tư 16 (null = fine). `ma` = maHoSoQH of the same row. */
export function cellProblem(field: string, value: unknown, ctx: { oid: unknown; ma: string; className: string }): string | null {
  const f = field.toLowerCase();
  const v = value === null || value === undefined ? '' : String(value).trim();
  if (f === 'mahosoqh') return !v ? 'Chưa nhập' : parseMaHoSo(v) ? null : wrongCode(v, 'Sai mẫu mã hồ sơ');
  if (f === 'mathongtinqh') return !v ? 'Chưa nhập' : parseMaThongTin(v) ? null : wrongCode(v, 'Sai mẫu mã thông tin quy hoạch (12 chữ số)');
  if (f === 'tendoituong' && !v) return 'Chưa nhập';
  if (f === PLACE_FIELD.toLowerCase() && !v && ctx.className.toLowerCase() === PLACE_CLASS.toLowerCase()) return 'Chưa nhập';
  if (v && typeof value === 'string' && hasFontError(value)) return `Lỗi bảng mã font — đúng là "${repairVietnamese(value)}"`;
  if (f === 'phanloai' && v && !catalogCheck(ctx.className, v, null).ok) return 'Không theo tên ký hiệu Phụ lục I';
  if (f === 'madoituong') {
    if (!v) return null;
    const m = /^(.*)-(.+)-0*(\d+)$/.exec(v);
    if (!m || m[2].toLowerCase() !== ctx.className.toLowerCase() || Number(m[3]) !== Number(ctx.oid))
      return `Không theo mẫu <maHoSoQH>-${ctx.className}-<ObjectID>`;
    if (!parseMaHoSo(m[1])) return 'Phần mã hồ sơ sai mẫu (maHoSoQH sai nên maDoiTuong không đúng)';
    if (ctx.ma && m[1] !== ctx.ma) return 'Phần mã hồ sơ khác maHoSoQH của đối tượng';
  }
  return null;
}

export interface DatasetReport {
  name: string;
  title: string;
  status: Status;
  /** Nhóm có trong Phụ lục II, Phần 2 (false = nhóm bổ sung). */
  inReference: boolean;
  actualName: string | null;
  /** Hệ tọa độ của Feature Dataset (null = không có / chưa xác định). */
  sr: SrInfo | null;
  /** Hệ tọa độ có đúng với vị trí dữ liệu không (null = nhóm chưa có). */
  crs: CrsCheck | null;
  classes: ClassReport[];
  issues: Issue[];
}

export interface Counts {
  datasets: { expected: number; present: number };
  classes: { reference: number; present: number; extra: number };
  errors: number;
  warnings: number;
}

export interface GdbReport {
  fileName: string;
  dir: string;
  /** CSDL đối chiếu (HienTrang…) — theo tên, hoặc đoán theo nội dung khi tên sai. */
  database: string | null;
  databaseTitle: string | null;
  nameStatus: Status;
  datasets: DatasetReport[];
  /** Lớp nằm ngoài mọi nhóm dữ liệu. */
  rootClasses: ClassReport[];
  issues: Issue[];
  counts: Counts;
  /** Giá trị maHoSoQH gặp được → số đối tượng. */
  maHoSo: [string, number][];
  /** Giá trị maThongTinQH gặp được → số đối tượng. */
  maThongTin: [string, number][];
  srNames: string[];
  /** Hệ tọa độ chủ đạo của geodatabase (của nhiều lớp nhất). */
  sr: SrInfo | null;
  /** Hệ tọa độ chung của geodatabase, đối chiếu với vị trí dữ liệu (hoặc kế thừa — xem `inheritCrs`). */
  crs: CrsCheck | null;
  /** Tỉnh dùng để đối chiếu KTT: từ mã hồ sơ / mã thông tin, hoặc người dùng chọn; null = chưa biết. */
  province: { code: string; source: 'maHoSoQH' | 'maThongTinQH' | 'user' } | null;
}

export interface SubmissionReport {
  gdbs: GdbReport[];
  /** CSDL chính chưa có trong lần tải lên. */
  missingDatabases: { name: string; title: string }[];
  /** Thư mục HoSoGIS (khi tải cả thư mục) — tên + tệp tổng hợp. */
  folder: { name: string; nameOk: boolean; projectFiles: string[] } | null;
  issues: Issue[];
  maHoSo: [string, number][];
  maThongTin: [string, number][];
}

/** Spellings printed in the circular itself that break the capitalisation rule — accepted without a note. */
const TT_LITERAL = new Set(['thietkedothi', 'congtrinhcapnuocpccc_p', 'congtrinhcapnuocpccc_a', 'danhgiahientrangdatxaydung']);
const literalOk = (actual: string, expected: string) =>
  actual === expected || (TT_LITERAL.has(expected.toLowerCase()) && actual.toLowerCase() === expected.toLowerCase());

const SYSTEM_FIELDS = new Set(['objectid', 'shape', 'shape_length', 'shape_area', 'globalid', 'fid', 'oid', 'st_area(shape)', 'st_length(shape)']);

const GEOM_LABEL: Record<GeomCode, string> = { A: 'vùng', P: 'điểm', L: 'đường' };

const hasDiacritics = (s: string) => /[^\x00-\x7f]/.test(s);

function nameRuleIssues(name: string, kind: 'dataset' | 'class'): Issue[] {
  const out: Issue[] = [];
  if (hasDiacritics(name)) out.push({ level: 'error', text: 'Tên có dấu/ký tự ngoài ASCII — phải viết tiếng Việt không dấu' });
  if (/\s/.test(name)) out.push({ level: 'error', text: 'Tên có khoảng trắng — các từ phải viết liền' });
  if (kind === 'class' && !/_[APL]$/.test(name)) out.push({ level: 'error', text: 'Thiếu hậu tố kiểu dữ liệu _A (vùng), _P (điểm) hoặc _L (đường)' });
  const re = kind === 'class' ? CLASS_NAME_RE : DATASET_NAME_RE;
  if (!out.length && !re.test(name)) out.push({ level: 'error', text: 'Mỗi từ phải viết hoa chữ cái đầu, viết liền (vd. HienTrangSuDungDat)' });
  return out;
}

/** A group shows the worst state of its classes (a correctly named group with broken classes is not "ok"). */
function withChildren(own: Status, classes: ClassReport[]): Status {
  if (own === 'missing' || own === 'error') return own;
  if (classes.some((c) => c.status === 'error' || c.status === 'missing')) return 'error';
  if (own === 'ok' && classes.some((c) => c.status === 'warn')) return 'warn';
  return own;
}


interface ValueStats {
  maHoSo: Map<string, number>;
  maThongTin: Map<string, number>;
}

/** Field + value checks for one class. */
function checkClass(cls: GdbClass, stats: ValueStats, template: Tt16SchemaClass | null, db: string | null): { fields: FieldReport[]; extraFields: string[]; issues: Issue[]; sample: Sample | null } {
  const issues: Issue[] = [];
  if (cls.error) {
    issues.push({ level: 'error', text: `Không đọc được bảng${cls.errorRows ? ` (${cls.errorRows.toLocaleString('vi-VN')} đối tượng)` : ''}: ${cls.error}` });
    return { fields: [], extraFields: [], issues, sample: null };
  }
  const columns: SampleColumn[] = cls.fields.map((f) => ({ name: f.name, type: f.type, length: f.length }));
  const sampleRows: (string | number | null)[][] = [];
  const geomLabel = cls.geom === 'A' ? 'Polygon' : cls.geom === 'L' ? 'Polyline' : cls.geom === 'P' ? 'Point' : cls.shapeType.replace('esriGeometry', '');
  const byLower = new Map(cls.fields.map((f) => [f.name.toLowerCase(), f]));
  // The 6 required fields, with the length of the template class when it differs (phanLoai 50 in TenDonViHanhChinh_P).
  const tplField = new Map((template?.fields ?? []).map((f) => [f.name.toLowerCase(), f]));
  // A template class without one of them (HuongDi_L has no phanLoai) does not ask for it.
  const wanted: { spec: Tt16Field; field: (typeof cls.fields)[number] | null; old?: string }[] = [
    ...TT16_FIELDS.filter((f) => !template || tplField.has(f.name.toLowerCase())).map((f) => ({ spec: { ...f, length: tplField.get(f.name.toLowerCase())?.length ?? f.length }, field: byLower.get(f.name.toLowerCase()) ?? null })),
    // Fields the template asks for in this class only (diaDiem of the planning boundary); `old` = its name in the older template.
    ...(template?.fields ?? [])
      .filter((f) => f.required)
      .map((f) => ({
        spec: { name: f.name, alias: f.alias, length: f.length ?? 250, valueRequired: true },
        field: byLower.get(f.name.toLowerCase()) ?? null,
        old: f.formerly ? byLower.get(f.formerly.toLowerCase())?.name : undefined,
      })),
  ];

  // One pass over the rows for every value check.
  const filled = new Map<string, number>();
  let badMaHoSo = 0;
  let badMaHoSoSample = '';
  let badMaDoiTuong = 0;
  let badMaDoiTuongReason = '';
  let badMaThongTin = 0;
  let badMaThongTinSample = '';
  let badMaDoiTuongSample = '';
  let total = 0;
  // The OBJECTIDs behind each finding, by the key of its issue.
  const oidField = cls.fields.find((f) => f.type === 'objectid')?.name;
  const seenIn = new Map<string, IssuePlace[]>();
  const note = (key: string, row: Record<string, unknown>) => {
    const id = oidField ? Number(row[oidField]) : NaN;
    if (!(id > 0)) return;
    const list = seenIn.get(key);
    if (!list) seenIn.set(key, [{ ids: [id] }]);
    else if (list.length < MAX_PLACES) list.push({ ids: [id] });
  };
  const at = (key: string): Pick<Issue, 'places'> => (seenIn.has(key) ? { places: seenIn.get(key) } : {});
  // Font encoding errors in any text field; phanLoai outside the legend of Phụ lục I.
  const fontErr = new Map<string, { n: number; sample: string }>();
  const textFields = cls.fields.filter((f) => f.type === 'string');
  const fPhanLoai = wanted.find((w) => w.spec.name === 'phanLoai')?.field ?? null;
  let badPhanLoai = 0;
  const badPhanLoaiValues = new Map<string, number>();
  const fMaHoSo = wanted.find((w) => w.spec.name === 'maHoSoQH')?.field ?? null;
  const fMaDoiTuong = wanted.find((w) => w.spec.name === 'maDoiTuong')?.field ?? null;
  // Values of the coded fields (loaiDuong, chucNangSuDungDatMuc1…): a code of the list of this geodatabase, or its label.
  const coded = (db ? (template?.fields ?? []) : []).flatMap((f) => {
    const values = f.domain ? TT16_SCHEMA.domains[db!]?.[f.domain]?.values : undefined;
    const field = byLower.get(f.name.toLowerCase());
    if (!values?.length || !field || field.type === 'geometry') return [];
    const ok = new Set(values.flatMap(([code, label]) => [code.trim(), label.normalize('NFC').trim()]));
    return [{ name: field.name, ok, numeric: new Set(values.map(([code]) => Number(code)).filter(Number.isFinite)), bad: 0, sample: new Map<string, number>() }];
  });
  let noShape = 0;
  const withShapes = cls.fields.some((f) => f.type === 'geometry') && cls.features;
  const each = function* () {
    if (withShapes)
      for (const { row, shape } of cls.features!()) {
        if (isEmptyShape(shape)) {
          noShape++;
          note('noShape', row);
        }
        yield row;
      }
    else yield* cls.rows();
  };
  for (const row of each()) {
    total++;
    for (const f of coded) {
      const v = row[f.name];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      if (typeof v === 'number' ? f.numeric.has(v) || f.ok.has(String(v)) : f.ok.has(v.normalize('NFC').trim())) continue;
      f.bad++;
      note(`coded:${f.name}`, row);
      f.sample.set(String(v), (f.sample.get(String(v)) ?? 0) + 1);
    }
    if (sampleRows.length < SAMPLE_ROWS)
      sampleRows.push(
        cls.fields.map((f) => {
          if (f.type === 'geometry') return geomLabel;
          const v = row[f.name];
          return typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : (v ?? null);
        }),
      );
    for (const w of wanted) {
      if (!w.field) continue;
      const v = row[w.field.name];
      if (v !== null && v !== undefined && String(v).trim() !== '') filled.set(w.spec.name, (filled.get(w.spec.name) ?? 0) + 1);
      else if (w.spec.valueRequired || w.spec.name === 'maDoiTuong') note(`empty:${w.spec.name}`, row);
    }
    for (const f of textFields) {
      const v = row[f.name];
      if (typeof v !== 'string' || !hasFontError(v)) continue;
      const e = fontErr.get(f.name) ?? { n: 0, sample: v };
      e.n++;
      note(`font:${f.name}`, row);
      fontErr.set(f.name, e);
    }
    if (fPhanLoai) {
      const v = String(row[fPhanLoai.name] ?? '').trim();
      if (v && !catalogCheck(cls.name, v, null).ok) {
        badPhanLoai++;
        note('phanLoai', row);
        badPhanLoaiValues.set(v, (badPhanLoaiValues.get(v) ?? 0) + 1);
      }
    }
    const ma = fMaHoSo ? String(row[fMaHoSo.name] ?? '').trim() : '';
    if (fMaHoSo && ma) {
      stats.maHoSo.set(ma, (stats.maHoSo.get(ma) ?? 0) + 1);
      if (!parseMaHoSo(ma)) {
        badMaHoSo++;
        note('maHoSoQH', row);
        badMaHoSoSample ||= ma;
      }
    }
    const fMaThongTin = wanted.find((w) => w.spec.name === 'maThongTinQH')?.field ?? null;
    const mtt = fMaThongTin ? String(row[fMaThongTin.name] ?? '').trim() : '';
    if (mtt) {
      stats.maThongTin.set(mtt, (stats.maThongTin.get(mtt) ?? 0) + 1);
      if (!parseMaThongTin(mtt)) {
        badMaThongTin++;
        note('maThongTinQH', row);
        badMaThongTinSample ||= mtt;
      }
    }
    if (fMaDoiTuong) {
      const v = row[fMaDoiTuong.name];
      const problem = cellProblem('maDoiTuong', v, { oid: Object.values(row)[0], ma, className: cls.name });
      if (problem) {
        badMaDoiTuong++;
        note('maDoiTuong', row);
        if (!badMaDoiTuongSample) {
          badMaDoiTuongSample = String(v);
          badMaDoiTuongReason = problem;
        }
      }
    }
  }

  const fields: FieldReport[] = wanted.map(({ spec, field, old }) => {
    const fi: Issue[] = [];
    if (!field) {
      return { name: spec.name, alias: spec.alias, length: spec.length, status: 'missing', actual: null, filled: null, issues: [{ level: 'error', text: old ? `Thiếu trường bắt buộc — đang dùng tên cũ "${old}"` : `Thiếu trường bắt buộc (TEXT ${spec.length})`, hint: spec.name === PLACE_FIELD ? RULE_HINT.diaDiem : undefined }] };
    }
    if (field.name !== spec.name) fi.push({ level: 'warn', text: `Sai chữ hoa/thường — đúng là "${spec.name}"` });
    if (field.type !== 'string') fi.push({ level: 'error', code: 'type', text: `Kiểu ${field.type} — phải là TEXT (String)` });
    else if (field.length < spec.length) fi.push({ level: 'error', text: `Độ dài ${field.length} — quy định ${spec.length}` });
    else if (field.length > spec.length) fi.push({ level: 'warn', text: `Độ dài ${field.length} — quy định ${spec.length}` });
    const n = filled.get(spec.name) ?? 0;
    const of = (k: number) => `${k.toLocaleString('vi-VN')}/${total.toLocaleString('vi-VN')} đối tượng`;
    if (spec.valueRequired && total > 0 && n < total)
      fi.push({ level: 'error', text: `Chưa nhập — ${of(total - n)}`, ...at(`empty:${spec.name}`), hint: spec.name === 'tenDoiTuong' ? RULE_HINT.tenDoiTuong : spec.name === PLACE_FIELD ? RULE_HINT.diaDiem : undefined });
    // (the circular names maDoiTuong among the fields but does not say it may not be empty: a warning)
    if (spec.name === 'maDoiTuong' && total > 0 && n < total)
      fi.push({ level: 'warn', text: `Chưa nhập — ${of(total - n)}`, ...at('empty:maDoiTuong'), hint: `${RULE_HINT.maDoiTuong} "Chuẩn hóa TT16" tự điền.` });
    if (spec.name === 'phanLoai' && badPhanLoai) {
      const top = [...badPhanLoaiValues].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v]) => v);
      fi.push({ level: 'warn', text: `Không theo tên ký hiệu Phụ lục I — ${of(badPhanLoai)}`, ...at('phanLoai'), example: top.join('; '), hint: RULE_HINT.phanLoai });
    }
    if (spec.name === 'maThongTinQH' && badMaThongTin)
      fi.push({ level: 'error', text: `${wrongCode(badMaThongTinSample, 'Sai mẫu mã thông tin quy hoạch')} — ${of(badMaThongTin)}`, ...at('maThongTinQH'), example: badMaThongTinSample, hint: RULE_HINT.maThongTinQH });
    if (spec.name === 'maHoSoQH' && badMaHoSo)
      fi.push({ level: 'error', text: `${wrongCode(badMaHoSoSample, 'Sai mẫu mã hồ sơ')} — ${of(badMaHoSo)}`, ...at('maHoSoQH'), example: badMaHoSoSample, hint: RULE_HINT.maHoSoQH });
    if (spec.name === 'maDoiTuong' && badMaDoiTuong)
      fi.push({
        level: 'error',
        text: `${/maHoSoQH sai/.test(badMaDoiTuongReason) ? 'Sai vì maHoSoQH sai' : badMaDoiTuongReason} — ${of(badMaDoiTuong)}`,
        ...at('maDoiTuong'),
        example: badMaDoiTuongSample,
        hint: RULE_HINT.maDoiTuong,
      });
    const worst = fi.some((i) => i.level === 'error') ? 'error' : fi.some((i) => i.level === 'warn') ? 'warn' : 'ok';
    return {
      name: spec.name,
      alias: spec.alias,
      length: spec.length,
      status: worst,
      actual: { name: field.name, type: field.type, length: field.length },
      filled: n,
      issues: fi,
    };
  });

  const required = new Set([...TT16_FIELDS, ...wanted.map((w) => w.spec)].map((f) => f.name.toLowerCase()));
  // Fields of the class present under their older name only (doCao for caoDo): one warning, neither missing nor extra.
  const renamed = (template?.fields ?? []).flatMap((f) => {
    const old = !f.required && f.formerly && !byLower.has(f.name.toLowerCase()) ? byLower.get(f.formerly.toLowerCase()) : undefined;
    return old ? [{ name: f.name, old: old.name }] : [];
  });
  const oldNames = new Set([...wanted.flatMap((w) => (!w.field && w.old ? [w.old.toLowerCase()] : [])), ...renamed.map((r) => r.old.toLowerCase())]);
  const extraFields = cls.fields
    .filter((f) => f.type !== 'objectid' && f.type !== 'geometry' && !required.has(f.name.toLowerCase()) && !tplField.has(f.name.toLowerCase()) && !oldNames.has(f.name.toLowerCase()) && !SYSTEM_FIELDS.has(f.name.toLowerCase()))
    .map((f) => f.name);
  // Reference classes may legitimately be empty (Chuẩn hóa TT16 creates them so): a note, not a warning.
  if (cls.rowCount === 0) issues.push({ level: 'info', text: 'Lớp rỗng (0 đối tượng)' });
  // The class-specific fields of the template: missing ones listed once, type / length compared.
  const own = (template?.fields ?? []).filter((f) => !required.has(f.name.toLowerCase()));
  for (const r of renamed)
    issues.push({ level: 'warn', field: r.old, text: `Trường "${r.old}" là tên cũ — đúng là "${r.name}" (Chuẩn hóa TT16 tự chuyển)`, hint: RULE_HINT.template });
  const missing = own.filter((f) => !byLower.has(f.name.toLowerCase()) && !renamed.some((r) => r.name === f.name)).map((f) => f.name);
  if (missing.length)
    issues.push({ level: 'warn', text: `Thiếu ${missing.length} trường theo mẫu Bộ Xây dựng`, example: missing.join(', '), hint: RULE_HINT.template });
  const typeName: Record<string, string> = { string: 'TEXT', float32: 'Float', float64: 'Double', int16: 'Short', int32: 'Long', datetime: 'Date' };
  for (const t of own) {
    const f = byLower.get(t.name.toLowerCase());
    if (!f) continue;
    const want = `${typeName[t.type]}${t.type === 'string' ? ` ${t.length}` : ''}`;
    if (f.name !== t.name) issues.push({ level: 'warn', field: f.name, text: `Sai chữ hoa/thường — đúng là "${t.name}"`, hint: RULE_HINT.template });
    if (f.type !== t.type || (t.type === 'string' && f.length !== (t.length ?? f.length)))
      issues.push({ level: 'warn', field: f.name, text: `Kiểu ${typeName[f.type] ?? f.type}${f.type === 'string' ? ` ${f.length}` : ''} — mẫu là ${want}`, hint: RULE_HINT.template });
  }
  for (const f of coded)
    if (f.bad)
      issues.push({
        level: 'warn',
        field: f.name,
        text: `Giá trị ngoài danh mục của mẫu — ${f.bad.toLocaleString('vi-VN')} đối tượng`,
        ...at(`coded:${f.name}`),
        example: [...f.sample].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([v]) => v).join('; '),
        hint: RULE_HINT.template,
      });
  const bad = cls.badRows?.size ?? 0;
  if (bad)
    issues.unshift({
      level: 'error',
      text: `${bad.toLocaleString('vi-VN')}/${cls.rowCount.toLocaleString('vi-VN')} dòng không đọc được — chép lại thư mục .gdb`,
      hint: 'Tệp có thể đã chép dở hoặc hỏng. Các dòng này không được kiểm tra, không hiện trên bản đồ và không có trong bản chuẩn hóa.',
    });
  if (noShape) issues.push({ level: 'warn', text: `${noShape.toLocaleString('vi-VN')} đối tượng không có hình`, ...at('noShape'), hint: 'Dòng thuộc tính không kèm hình học: không hiện trên bản đồ. "Chuẩn hóa TT16" bỏ các dòng này và ghi rõ OBJECTID.' });
  for (const [field, e] of fontErr)
    issues.push({ level: 'error', field, text: `Lỗi bảng mã font (TCVN3/VNI) — ${e.n.toLocaleString('vi-VN')} giá trị`, ...at(`font:${field}`), example: e.sample, hint: RULE_HINT.font });
  for (const f of extraFields) issues.push({ level: 'warn', field: f, text: 'Trường dư — ngoài các trường của mẫu', hint: RULE_HINT.extra });
  return { fields, extraFields, issues, sample: { columns, rows: sampleRows, total } };
}

function classReport(
  cls: GdbClass,
  stats: ValueStats,
  /** TT16 database the class is in (its template class gives the expected fields). */
  db: string | null,
  expected: { name: string; alias: string; dataset: string | null } | null,
  /** The database has no list in the circular (NenDiaHinh): a class named by the rule is simply "Đạt". */
  free = false,
): ClassReport {
  const r = checkClass(cls, stats, db ? schemaClass(db, expected?.name ?? cls.name) : null, db);
  const issues = [...r.issues];
  const suffix = (/_([APL])$/.exec(cls.name)?.[1] as GeomCode | undefined) ?? null;
  let base: Status = 'ok';
  if (expected) {
    if (!literalOk(cls.name, expected.name)) issues.unshift({ level: 'warn', text: `Tên khác chữ hoa/thường — đúng là "${expected.name}"` });
    if (expected.dataset && cls.dataset?.toLowerCase() !== expected.dataset.toLowerCase())
      issues.unshift({
        level: 'warn',
        text: cls.dataset ? `Đang nằm trong nhóm "${cls.dataset}" — đúng ra thuộc nhóm "${expected.dataset}"` : `Nằm ngoài nhóm dữ liệu — đúng ra thuộc nhóm "${expected.dataset}"`,
      });
  } else {
    base = free ? 'ok' : 'extra';
    const rule = nameRuleIssues(cls.name, 'class');
    if (rule.length) issues.unshift(...rule);
    else if (!free) issues.unshift({ level: 'info', text: 'Lớp bổ sung ngoài danh mục tham khảo — tên đúng nguyên tắc' });
    if (!cls.dataset) issues.unshift({ level: 'warn', text: 'Nằm ngoài nhóm dữ liệu (Feature Dataset)' });
  }
  if (suffix && cls.geom && suffix !== cls.geom)
    issues.unshift({ level: 'error', text: `Hậu tố _${suffix} (${GEOM_LABEL[suffix]}) nhưng dữ liệu là ${GEOM_LABEL[cls.geom]}` });
  const status: Status = issues.some((i) => i.level === 'error') ? 'error' : issues.some((i) => i.level === 'warn') ? (base === 'extra' ? 'extra' : 'warn') : base;
  const fieldsWorst = r.fields.some((f) => f.status === 'error' || f.status === 'missing') ? 'error' : r.fields.some((f) => f.status === 'warn') ? 'warn' : null;
  return {
    name: expected?.name ?? cls.name,
    alias: expected?.alias ?? cls.alias,
    inReference: !!expected,
    status: fieldsWorst === 'error' ? 'error' : fieldsWorst === 'warn' && status === 'ok' ? 'warn' : status,
    actualName: expected && cls.name !== expected.name ? cls.name : expected ? null : cls.name,
    actualDataset: cls.dataset,
    expectedGeom: (/_([APL])$/.exec(expected?.name ?? cls.name)?.[1] as GeomCode | undefined) ?? null,
    actualGeom: cls.geom,
    rowCount: cls.error ? null : cls.rowCount,
    ...(cls.error
      ? { unreadable: { reason: cls.error, rows: cls.errorRows ?? null } }
      : cls.badRows?.size
        ? { unreadable: { reason: brokenRowsText(cls), rows: cls.badRows.size, partly: true } }
        : {}),
    srName: cls.srName,
    sr: parseSr(cls.wkt),
    fields: r.fields,
    extraFields: r.extraFields,
    sample: r.sample,
    issues,
  };
}

/** The database a geodatabase is meant to be: by file name, else by matching dataset names. */
function pickDatabase(fileName: string, cat: GdbCatalog): { db: Tt16Database | null; byName: 'exact' | 'case' | 'none' } {
  const base = fileName.replace(/\.gdb$/i, '');
  const exact = TT16_DATABASES.find((d) => d.name === base);
  if (exact && /\.gdb$/.test(fileName)) return { db: exact, byName: 'exact' };
  const ci = TT16_DATABASES.find((d) => d.name.toLowerCase() === base.toLowerCase());
  if (ci) return { db: ci, byName: 'case' };
  const have = new Set(cat.datasets.map((s) => s.toLowerCase()));
  let best: Tt16Database | null = null;
  let bestScore = 0;
  for (const d of TT16_DATABASES) {
    const score = d.datasets.filter((s) => have.has(s.name.toLowerCase())).length;
    if (score > bestScore) [best, bestScore] = [d, score];
  }
  return { db: best, byName: 'none' };
}

export interface CheckOptions {
  /** 2-digit province code chosen by the user — overrides the one read from maHoSoQH / maThongTinQH. */
  provinceCode?: string | null;
}

export function checkGdb(src: Pick<GdbSource, 'name' | 'dir'>, cat: GdbCatalog, opts: CheckOptions = {}): GdbReport {
  const issues: Issue[] = [];
  const stats: ValueStats = { maHoSo: new Map(), maThongTin: new Map() };
  const { db, byName } = pickDatabase(src.name, cat);
  const names = TT16_DATABASES.map((d) => d.name + '.gdb').join(', ');
  let nameStatus: Status = 'ok';
  // The name is believed, but the groups inside can tell of a file named after another database.
  if (db && byName !== 'none') {
    const have = new Set(cat.datasets.map((s) => s.toLowerCase()));
    const score = (d: Tt16Database) => d.datasets.filter((s) => have.has(s.name.toLowerCase())).length;
    const like = TT16_DATABASES.filter((d) => d !== db).sort((a, b) => score(b) - score(a))[0];
    if (score(like) >= 4 && score(like) >= 3 * Math.max(1, score(db)))
      issues.push({ level: 'error', text: `Nội dung giống ${like.name}.gdb (${score(like)}/${like.datasets.length} nhóm) — có thể đặt nhầm tên file` });
  }
  if (byName === 'case') {
    nameStatus = 'warn';
    issues.push({ level: 'warn', text: `Tên "${src.name}" khác chữ hoa/thường hoặc đuôi — đúng là "${db!.name}.gdb"` });
  } else if (byName === 'none') {
    nameStatus = 'error';
    issues.push({
      level: 'error',
      text: `Tên "${src.name}" không đúng — phải là một trong: ${names}.${db ? ` Đã đối chiếu theo nội dung như ${db.name}.gdb.` : ''}`,
    });
  }

  const classesLeft = new Map(cat.classes.map((c) => [c.name.toLowerCase(), c]));
  const datasetsLeft = new Map(cat.datasets.map((d) => [d.toLowerCase(), d]));
  const datasets: DatasetReport[] = [];
  // A reference class misplaced in another group is reported under its own group, not as an extra.
  const referenceNames = new Set((db?.datasets ?? []).flatMap((d) => d.classes.map((c) => c.name.toLowerCase())));

  for (const ds of db?.datasets ?? []) {
    const actual = datasetsLeft.get(ds.name.toLowerCase()) ?? null;
    if (actual) datasetsLeft.delete(ds.name.toLowerCase());
    const dIssues: Issue[] = [];
    let status: Status = actual ? 'ok' : 'missing';
    if (!actual) dIssues.push({ level: 'error', text: 'Thiếu nhóm dữ liệu bắt buộc', hint: 'Phụ lục II, Phần 2 — mỗi CSDL phải có đủ các nhóm dữ liệu chuyên đề.' });
    else if (!literalOk(actual, ds.name)) {
      status = 'warn';
      dIssues.push({ level: 'warn', text: `Tên khác chữ hoa/thường — đúng là "${ds.name}"` });
    }
    const classes: ClassReport[] = ds.classes.map((spec) => {
      const cls = classesLeft.get(spec.name.toLowerCase());
      if (!cls)
        return {
          name: spec.name,
          alias: spec.alias,
          status: 'absent',
          inReference: true,
          actualName: null,
          actualDataset: null,
          expectedGeom: (/_([APL])$/.exec(spec.name)?.[1] as GeomCode) ?? null,
          actualGeom: null,
          rowCount: null,
          srName: null,
          sr: null,
          fields: [],
          extraFields: [],
          sample: null,
          issues: [],
        };
      classesLeft.delete(spec.name.toLowerCase());
      return classReport(cls, stats, db?.name ?? null, { ...spec, dataset: ds.name });
    });
    // Extra classes the user put inside this dataset.
    for (const cls of [...classesLeft.values()]) {
      if (actual && cls.dataset?.toLowerCase() === actual.toLowerCase() && !referenceNames.has(cls.name.toLowerCase())) {
        classesLeft.delete(cls.name.toLowerCase());
        classes.push(classReport(cls, stats, db?.name ?? null, null));
      }
    }
    if (actual && !classes.some((c) => c.status !== 'absent')) {
      dIssues.push({ level: 'warn', text: 'Nhóm chưa có lớp dữ liệu nào' });
      if (status === 'ok') status = 'warn';
    }
    status = withChildren(status, classes);
    datasets.push({ name: ds.name, title: ds.title, status, inReference: true, actualName: actual, sr: actual ? parseSr(cat.datasetWkts?.[actual]) : null, crs: null, classes, issues: dIssues });
  }

  // Datasets outside the list (all of them for NenDiaHinh / unknown databases).
  // NenDiaHinh has no list in the circular: its groups/classes are judged by the naming rule only ("Đạt"),
  // not shown as "Bổ sung" (which means "outside the list" for the databases that have one).
  const free = !!db && db.datasets.length === 0;
  for (const actual of datasetsLeft.values()) {
    const rule = nameRuleIssues(actual, 'dataset');
    const classes = [...classesLeft.values()].filter((c) => c.dataset?.toLowerCase() === actual.toLowerCase());
    for (const c of classes) classesLeft.delete(c.name.toLowerCase());
    const dIssues: Issue[] = rule.length
      ? rule
      : free
        ? []
        : [{ level: 'info', text: db ? 'Nhóm bổ sung ngoài danh mục — tên đúng nguyên tắc' : 'Tên đúng nguyên tắc đặt tên nhóm dữ liệu' }];
    const reports = classes.map((c) => classReport(c, stats, db?.name ?? null, null, free));
    datasets.push({
      name: actual,
      title: '',
      status: rule.length ? 'error' : withChildren(free ? 'ok' : 'extra', reports),
      inReference: false,
      actualName: actual,
      sr: parseSr(cat.datasetWkts?.[actual]),
      crs: null,
      classes: reports,
      issues: dIssues,
    });
  }

  const rootClasses = [...classesLeft.values()].map((c) => classReport(c, stats, db?.name ?? null, null, free));

  // ---- Coordinate system vs. where the data actually is (no province choice needed) ----
  const validCode = (vals: Map<string, number>, parse: (v: string) => { province: string } | null) =>
    [...vals.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => parse(v)?.province).find(Boolean) ?? null;
  const fromHoSo = validCode(stats.maHoSo, parseMaHoSo);
  const fromThongTin = fromHoSo ? null : validCode(stats.maThongTin, parseMaThongTin);
  const province: GdbReport['province'] = opts.provinceCode
    ? { code: opts.provinceCode, source: 'user' }
    : fromHoSo
      ? { code: fromHoSo, source: 'maHoSoQH' }
      : fromThongTin
        ? { code: fromThongTin, source: 'maThongTinQH' }
        : null;
  const provinceCode = province?.code ?? null;
  // Said once for the geodatabase, not for each of its thousands of codes.
  const inCodes = fromHoSo ?? fromThongTin;
  if (opts.provinceCode && inCodes && inCodes !== opts.provinceCode)
    issues.push({
      level: 'error',
      text: `Mã tỉnh trong ${fromHoSo ? 'mã hồ sơ' : 'mã thông tin'} là ${inCodes} (${PROVINCE_CODES[inCodes]}) — bạn chọn ${PROVINCE_CODES[opts.provinceCode] ?? opts.provinceCode} (${opts.provinceCode})`,
      hint: RULE_HINT.maHoSoQH,
    });
  const sameSr = (a: SrInfo | null, b: SrInfo | null) => !!a && !!b && a.lon0 === b.lon0 && a.zone === b.zone && a.vn2000 === b.vn2000;
  const crsIssue = (c: CrsCheck): Issue | null =>
    c.status === 'ok' ? null : { level: c.status === 'error' ? 'error' : 'warn', text: `Hệ tọa độ: ${c.text}`, hint: c.detail };
  const srCount = new Map<string, { sr: SrInfo; n: number }>();
  for (const c of cat.classes) {
    const sr = parseSr(c.wkt);
    if (!sr) continue;
    const k = `${sr.name}|${sr.lon0}|${sr.zone}`;
    srCount.set(k, { sr, n: (srCount.get(k)?.n ?? 0) + 1 });
  }
  const mainSr = [...srCount.values()].sort((a, b) => b.n - a.n)[0]?.sr ?? null;
  const gdbExtent = unionExtent(cat.classes.map((c) => c.extent));
  // No data at all (e.g. a geodatabase created empty by Chuẩn hóa TT16): the verdict may be inherited from another
  // geodatabase of the submission with the same coordinate system (checkSubmission).
  const gdbCrs = gdbExtent ? assessCrs(mainSr, gdbExtent, provinceCode) : null;
  // Reported once for the geodatabase; a group repeats it only when its coordinate system differs.
  const gdbCrsIssue = gdbCrs ? crsIssue(gdbCrs) : null;
  if (gdbCrsIssue) issues.push(gdbCrsIssue);
  for (const d of datasets) {
    if (!d.actualName) {
      d.crs = null;
      continue;
    }
    const members = cat.classes.filter((c) => c.dataset?.toLowerCase() === d.actualName!.toLowerCase());
    const sr = d.sr ?? parseSr(members.find((m) => m.wkt)?.wkt);
    const extent = unionExtent(members.map((m) => m.extent));
    if (!extent) {
      // A group without data (e.g. created empty by Chuẩn hóa TT16) in the same coordinate system as the data
      // checked above shares its verdict; in another one it is flagged (it cannot be placed).
      d.crs = gdbCrs && sameSr(sr, mainSr) ? inheritCrs(gdbCrs, 'cùng hệ tọa độ với dữ liệu của geodatabase') : null;
      if (sr && mainSr && !sameSr(sr, mainSr)) {
        d.issues.unshift({ level: 'warn', text: 'Hệ tọa độ của nhóm khác hệ tọa độ của geodatabase' });
        if (d.status === 'ok') d.status = 'warn';
      }
      continue;
    }
    d.crs = assessCrs(sr, extent, provinceCode);
    const issue = sameSr(sr, mainSr) && d.crs.status === gdbCrs?.status ? null : crsIssue(d.crs);
    if (issue) {
      d.issues.unshift(issue);
      if (issue.level === 'error' && d.status !== 'missing') d.status = 'error';
      else if (d.status === 'ok') d.status = 'warn';
    }
    // A class inside the group must use the group's coordinate system.
    for (const r of d.classes) {
      if (r.sr && sr && !sameSr(r.sr, sr)) {
        r.issues.unshift({ level: 'warn', text: 'Hệ tọa độ của lớp khác hệ tọa độ của nhóm dữ liệu' });
        if (r.status === 'ok') r.status = 'warn';
      }
    }
  }
  for (const r of rootClasses) {
    const src = cat.classes.find((c) => c.name.toLowerCase() === (r.actualName ?? r.name).toLowerCase());
    const issue = src ? crsIssue(assessCrs(r.sr, src.extent, provinceCode)) : null;
    if (issue) {
      r.issues.unshift(issue);
      if (issue.level === 'error') r.status = 'error';
    }
  }

  const all = [...datasets.flatMap((d) => d.classes), ...rootClasses];
  const countIssues = (lvl: Level) =>
    issues.filter((i) => i.level === lvl).length +
    datasets.reduce((t, d) => t + d.issues.filter((i) => i.level === lvl).length, 0) +
    all.reduce((t, c) => t + c.issues.filter((i) => i.level === lvl).length + c.fields.reduce((u, f) => u + f.issues.filter((i) => i.level === lvl).length, 0), 0);

  if (cat.classes.length === 0) issues.push({ level: 'error', text: 'Geodatabase không có lớp dữ liệu (Feature Class) nào' });
  const srNames = [...new Set(cat.classes.map((c) => c.srName).filter((s): s is string => !!s))];
  if (srNames.length > 1) issues.push({ level: 'warn', text: `Các lớp dùng nhiều hệ tọa độ khác nhau: ${srNames.join(', ')}` });

  const referenceTotal = db?.datasets.reduce((t, d) => t + d.classes.length, 0) ?? 0;
  return {
    fileName: src.name,
    dir: src.dir,
    database: db?.name ?? null,
    databaseTitle: db?.title ?? null,
    nameStatus,
    datasets,
    rootClasses,
    issues,
    counts: {
      datasets: { expected: db?.datasets.length ?? 0, present: datasets.filter((d) => d.inReference && d.status !== 'missing').length },
      classes: {
        reference: referenceTotal,
        present: all.filter((c) => c.inReference && c.status !== 'absent').length,
        extra: all.filter((c) => !c.inReference).length,
      },
      errors: countIssues('error'),
      warnings: countIssues('warn'),
    },
    maHoSo: [...stats.maHoSo.entries()].sort((a, b) => b[1] - a[1]),
    maThongTin: [...stats.maThongTin.entries()].sort((a, b) => b[1] - a[1]),
    srNames,
    sr: mainSr,
    crs: gdbCrs,
    province,
  };
}

/** Whole submission: several geodatabases, possibly inside a HoSoGIS folder. */
/** A verdict reused for something without data of its own (same coordinate system as checked data). */
function inheritCrs(from: CrsCheck, why: string): CrsCheck {
  return { ...from, text: `${from.text} — ${why}` };
}

const sameSrInfo = (a: SrInfo | null, b: SrInfo | null) => !!a && !!b && a.lon0 === b.lon0 && a.zone === b.zone && a.vn2000 === b.vn2000;

export function checkSubmission(reports: GdbReport[], gdbs: Pick<GdbSource, 'parent'>[], others: string[]): SubmissionReport {
  // Geodatabases without data take the verdict of another one in the same coordinate system.
  for (const g of reports) {
    if (g.crs || !g.sr) continue;
    const donor = reports.find((r) => r !== g && r.crs && sameSrInfo(r.sr, g.sr) && r.datasets.some((d) => d.crs));
    if (!donor?.crs) continue;
    g.crs = inheritCrs(donor.crs, `cùng hệ tọa độ với ${donor.fileName}`);
    for (const d of g.datasets) if (d.actualName && !d.crs && (!d.sr || sameSrInfo(d.sr, g.sr))) d.crs = g.crs;
  }
  const issues: Issue[] = [];
  const present = new Set(reports.map((r) => r.database).filter(Boolean));
  const missingDatabases = TT16_DATABASES.filter((d) => !present.has(d.name)).map((d) => ({ name: d.name, title: d.title }));
  const dup = TT16_DATABASES.filter((d) => reports.filter((r) => r.database === d.name).length > 1);
  for (const d of dup) issues.push({ level: 'warn', text: `Có nhiều geodatabase cùng là ${d.name} — kiểm tra lại có trùng hồ sơ không` });

  // A common parent folder = the user picked the whole HoSoGIS folder (or the CSDL_<tên> folder above it).
  const parents = [...new Set(gdbs.map((g) => g.parent))];
  let folder: SubmissionReport['folder'] = null;
  if (parents.length === 1 && parents[0]) {
    const p = parents[0];
    const name = p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p;
    const projectFiles = others
      .filter((o) => o.startsWith(p + '/') && !o.slice(p.length + 1).includes('/'))
      .map((o) => o.slice(p.length + 1))
      .filter((f) => TT16_PROJECT_EXT.includes(f.split('.').pop()?.toLowerCase() ?? ''));
    folder = { name, nameOk: name === 'HoSoGIS', projectFiles };
    if (!folder.nameOk) issues.push({ level: 'warn', text: `Thư mục chứa geodatabase tên "${name}" — theo Thông tư phải là "HoSoGIS"` });
    if (!projectFiles.length)
      issues.push({ level: 'error', text: `Thiếu tệp tổng hợp <Tên ĐAQH> (${TT16_PROJECT_EXT.map((e) => '*.' + e).join(', ')}) trong thư mục ${name}` });
    for (const m of missingDatabases) issues.push({ level: 'error', text: `Thiếu ${m.name}.gdb (${m.title})` });
  }

  const ma = new Map<string, number>();
  for (const r of reports) for (const [k, n] of r.maHoSo) ma.set(k, (ma.get(k) ?? 0) + n);
  const maHoSo = [...ma.entries()].sort((a, b) => b[1] - a[1]);
  if (maHoSo.length > 1)
    issues.push({
      level: 'warn',
      text: `maHoSoQH không thống nhất giữa các lớp: ${maHoSo
        .slice(0, 5)
        .map(([k, n]) => `"${k}" (${n.toLocaleString('vi-VN')})`)
        .join(', ')}${maHoSo.length > 5 ? '…' : ''}`,
    });
  const mt = new Map<string, number>();
  for (const r of reports) for (const [k, n] of r.maThongTin) mt.set(k, (mt.get(k) ?? 0) + n);
  const maThongTin = [...mt.entries()].sort((a, b) => b[1] - a[1]);
  if (maThongTin.length > 1)
    issues.push({
      level: 'warn',
      text: `maThongTinQH không thống nhất giữa các lớp: ${maThongTin
        .slice(0, 5)
        .map(([k, n]) => `"${k}" (${n.toLocaleString('vi-VN')})`)
        .join(', ')}${maThongTin.length > 5 ? '…' : ''}`,
    });
  // Both codes start with the province code — they must agree.
  const pHoSo = maHoSo.length === 1 ? parseMaHoSo(maHoSo[0][0]) : null;
  const pThongTin = maThongTin.length === 1 ? parseMaThongTin(maThongTin[0][0]) : null;
  if (pHoSo && pThongTin && pHoSo.province !== pThongTin.province)
    issues.push({ level: 'warn', text: `Mã tỉnh trong maHoSoQH (${pHoSo.province}) khác mã tỉnh trong maThongTinQH (${pThongTin.province})` });
  return { gdbs: reports, missingDatabases, folder, issues, maHoSo, maThongTin };
}
