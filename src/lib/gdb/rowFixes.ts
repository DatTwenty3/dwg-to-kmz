// What Chuẩn hóa TT16 can fill or correct in the rows of an uploaded geodatabase from the data itself: the fields of the
// Bộ Xây dựng template that phanLoai, tenDoiTuong and the geometry already answer (another office's HoSoGIS often carries
// the six required fields only, so every other field came out empty), coded values written as their label, and the
// name of a school, a market, an office on a parcel it cannot stand on. Nothing is guessed: a value the data does
// not give stays empty, a value already there stays. Pure (no DOM, no GDAL).
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { bounds, multiArea } from '@/lib/dwg2gdb/overlap';
import { FACILITY_LABEL, facilityOf, landUsesFor, type FacilityKind } from '@/lib/dwg2gdb/misfit';
import { facilityFits } from '@/lib/dwg2gdb/areaNames';
import { catalogCheck, muc8Name, setValue, splitStage } from '@/lib/dwg2gdb/infraNames';
import { templateAttributes } from '@/lib/dwg2gdb/plan';
import { parseBridgeText, parseRoadText, roadFields, type RoadRank } from '@/lib/dwg2gdb/roads';
import { LAND_USE_M1 } from '@/lib/dwg2gdb/suggest';
import { appendixName, landUseOfAppendixName } from '@/lib/dwg2gdb/tt16Symbols';
import { toSegment } from '@/lib/dwg2gdb/topology';
import { pointInRing } from '@/lib/dwg2gdb/geometry';
import type { GdbValue } from './filegdb';
import type { GeomCode } from './tt16';
import { domainCode, schemaClass, TT16_SCHEMA } from './tt16Schema';

type Row = Record<string, GdbValue>;
const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

/** The planning stage a label carries → the label of TrangThaiQuyHoach. */
const STAGE_LABEL = { ht: 'Hiện trạng', qh: 'Quy hoạch', dd: 'Ngắn hạn', dh: 'Dài hạn' } as const;

const ROAD_RANK: Record<string, RoadRank> = { 'Đường cao tốc': 'caoToc', 'Quốc lộ': 'quocLo', 'Đường tỉnh': 'tinh', 'Đường huyện': 'huyen' };

/**
 * The template fields of a class the row leaves empty that its phanLoai, its name and its geometry answer. `was` = the
 * phanLoai as uploaded (its stage: "Đất ở (QH đợt đầu)"), `f` = the feature as fixed.
 */
export function derivedFields(db: string, cls: string, geom: GeomCode, f: GisFeature, row: Row, was: string): Row {
  const spec = schemaClass(db, cls);
  if (!spec) return {};
  const names = new Map(Object.keys(row).map((k) => [k.toLowerCase(), k]));
  const empty = (field: string, old?: string) => [field, old].every((n) => !n || blank(row[names.get(n.toLowerCase()) ?? '']));
  const name = f.tenDoiTuong?.trim() ?? '';
  const known: Record<string, string | number | null> = { ...templateAttributes({ db, cls, geom }, f) };
  const add = (o: Record<string, string | number | null>) => {
    for (const [k, v] of Object.entries(o)) if (v !== null && known[k] === undefined) known[k] = v;
  };
  for (const [k, v] of Object.entries(muc8Name(cls, splitStage(was).label || (f.phanLoai ?? ''), name ? { tenDoiTuong: name } : {})?.set ?? {})) add({ [k]: setValue(db, v) });
  const { stage } = splitStage(was);
  if (stage) add({ trangThaiQuyHoach: domainCode(db, 'TrangThaiQuyHoach', STAGE_LABEL[stage]) });
  if (cls === 'MangLuoiGiaoThongDuongBo_L') {
    const r = name ? parseRoadText(name) : null;
    // "Đường huyện" alone is the kind of road, not its name.
    const own = r?.name && r.name.toLowerCase() !== (f.phanLoai ?? '').toLowerCase() ? r.name : null;
    add(roadFields(db, { ...r, name: own, rank: r?.rank ?? ROAD_RANK[f.phanLoai ?? ''] ?? null }));
  }
  if (/^CongTrinhGiaoThong_/.test(cls)) {
    const b = name ? parseBridgeText(name) : null;
    if (b) add({ loaiHinhGiaoThong: domainCode(db, 'LoaiHinhGiaoThong', 'Đường bộ'), loaiCongTrinh: domainCode(db, 'CongTrinhGiaoThong', 'Cầu'), tenCongTrinh: b.name });
  }
  if (cls === 'DiemDoCao_P' && /^[+-]?\d{1,4}([.,]\d+)?$/.test(name)) add({ caoDo: Number(name.replace(',', '.')) });
  if (cls === 'RanhGioiQuyHoach_A' && f.geometry.type === 'MultiPolygon') add({ dienTichQH: Math.round(multiArea(f.geometry.coordinates) / 100) / 100 });
  const out: Row = {};
  for (const fd of spec.fields) {
    const v = known[fd.name];
    if (v === undefined || v === null || v === '' || !empty(fd.name, fd.formerly)) continue;
    out[fd.name] = fd.type === 'string' ? String(v).slice(0, fd.length ?? 255) : v;
  }
  return out;
}

/** Coded values written as their label ("Đường tỉnh"), with a leading zero or as "2.0" → the code. Values that are neither stay (`unknown`). */
export function fixCodes(db: string, cls: string, row: Row): { set: Row; unknown: string[] } {
  const set: Row = {};
  const unknown: string[] = [];
  const names = new Map(Object.keys(row).map((k) => [k.toLowerCase(), k]));
  for (const f of schemaClass(db, cls)?.fields ?? []) {
    const key = names.get(f.name.toLowerCase());
    const values = f.domain ? TT16_SCHEMA.domains[db]?.[f.domain]?.values : undefined;
    if (!key || !values?.length || blank(row[key])) continue;
    const v = String(row[key]).trim();
    if (values.some(([c]) => c.trim() === v)) continue;
    const code = values.find(([c]) => /^\d+(\.0+)?$/.test(v) && Number(c) === Number(v))?.[0] ?? domainCode(db, f.domain!, v);
    if (code !== null && code !== undefined) set[key] = typeof row[key] === 'number' ? Number(code) : code;
    else unknown.push(`${f.name} "${v}"`);
  }
  return { set, unknown };
}

// ---------------------------------------------------------------- the land use of a parcel and the name in it

/** A parcel for public buildings up to this size is the facility's named in it. */
const LOT_MAX_M2 = 20_000;
/** A parcel the facility can stand on this near: that one is its own, the name was written over the neighbour. */
const NEAR_M = 100;
/** Land for public buildings: one kind drawn with the colour of another ("TRẠM Y TẾ" on "Đất giáo dục"). */
const PUBLIC = /giáo dục|trường|y tế|công cộng|văn hóa|cơ quan|trụ sở|thương mại|dịch vụ/i;

export interface LandFix {
  f: GisFeature;
  name: string;
  kind: FacilityKind;
  from: string;
  /** The land use to write; null: the land use stays. */
  to: string | null;
  /** The name is not the parcel's (its own parcel lies beside): tenDoiTuong says the land use again, the name goes to ghiChu. */
  unname: boolean;
  m2: number;
}

/**
 * The parcels of ChucNangSuDungDat_A holding the name of a facility that cannot stand on their land use, by their own
 * tenDoiTuong or by a named point of the same geodatabase in them. Looked at on five dossiers: on rice, homes and water
 * the land use is right and the name is the neighbour's (62 of 66), so the land use only changes between the uses for
 * public buildings; the rest is unnamed when the right parcel is beside, else only told. `section` = the Mục of the legend.
 */
export function landByName(parcels: GisFeature[], points: { name: string; at: number[] }[], section: number | null): LandFix[] {
  const areas = parcels.flatMap((f) => (f.geometry.type === 'MultiPolygon' && f.phanLoai ? [{ f, m: f.geometry.coordinates, box: bounds(f.geometry.coordinates), land: landUseOfAppendixName(f.phanLoai) ?? f.phanLoai }] : []));
  type Area = (typeof areas)[number];
  const holds = (a: Area, [x, y]: number[]) =>
    x >= a.box[0] && x <= a.box[2] && y >= a.box[1] && y <= a.box[3] && a.m.some((g) => pointInRing([x, y], g[0] as [number, number][]) && !g.slice(1).some((h) => pointInRing([x, y], h as [number, number][])));
  const reaches = (a: Area, pts: number[][]) =>
    pts.some(
      ([x, y]) =>
        x >= a.box[0] - NEAR_M && x <= a.box[2] + NEAR_M && y >= a.box[1] - NEAR_M && y <= a.box[3] + NEAR_M &&
        a.m.some((g) => g[0].some((q, k) => toSegment([x, y], q, g[0][(k + 1) % g[0].length]).d <= NEAR_M)),
    );
  const near = (a: Area, b: Area) =>
    a.box[0] <= b.box[2] + NEAR_M && b.box[0] <= a.box[2] + NEAR_M && a.box[1] <= b.box[3] + NEAR_M && b.box[1] <= a.box[3] + NEAR_M && (reaches(b, a.m.flatMap((g) => g[0])) || reaches(a, b.m.flatMap((g) => g[0])));
  const found = new Map<Area, { name: string; kind: FacilityKind; at: number[] | null }[]>();
  for (const a of areas) {
    const kind = facilityOf(a.f.tenDoiTuong ?? '');
    if (kind) found.set(a, [{ name: a.f.tenDoiTuong!.replace(/\s+/g, ' ').trim(), kind, at: null }]);
  }
  for (const p of points) {
    const kind = facilityOf(p.name);
    const a = kind && areas.find((x) => holds(x, p.at));
    if (kind && a) found.set(a, [...(found.get(a) ?? []), { name: p.name.replace(/\s+/g, ' ').trim(), kind, at: p.at }]);
  }
  const out: LandFix[] = [];
  for (const [a, list] of found) {
    if (list.some((x) => facilityFits(x.kind, a.land))) continue;
    const { name, kind, at } = list[0];
    const m2 = multiArea(a.m);
    const fix = { f: a.f, name, kind, from: a.f.phanLoai!, to: null, unname: false, m2 };
    if (PUBLIC.test(a.land) && m2 <= LOT_MAX_M2 && list.every((x) => x.kind === kind)) {
      const land = landUsesFor(kind)[0];
      const to = section ? (appendixName(section, land) ?? appendixName(section, 'Đất công cộng') ?? land) : land;
      if (to !== a.f.phanLoai && catalogCheck('ChucNangSuDungDat_A', to, section).ok) {
        out.push({ ...fix, to });
        continue;
      }
    }
    const beside = areas.some((b) => b !== a && facilityFits(kind, b.land) && (at ? reaches(b, [at]) || holds(b, at) : near(a, b)));
    // A point standing over the neighbour is where labels are written: nothing to say.
    if (at && beside) continue;
    out.push({ ...fix, unname: beside });
  }
  return out;
}

/** The ChucNangSuDungDatM1 code of a phanLoai, for a parcel whose land use was changed. */
export function landCode(db: string, phanLoai: string): string | null {
  const land = landUseOfAppendixName(phanLoai) ?? phanLoai;
  return domainCode(db, 'ChucNangSuDungDatM1', LAND_USE_M1[land] ?? land);
}

const MAX_TOLD = 10;
/** The notes for the parcels changed and the ones only told. */
export function landNotes(fixes: readonly LandFix[], idOf: (f: GisFeature) => unknown): string[] {
  const one = (x: LandFix) => `OBJECTID ${idOf(x.f) ?? '?'} "${x.name}"`;
  const list = (l: readonly LandFix[], say: (x: LandFix) => string) => l.slice(0, MAX_TOLD).map(say).join('; ') + (l.length > MAX_TOLD ? `; và ${l.length - MAX_TOLD} lô khác` : '');
  const say = (l: LandFix[], text: string, of: (x: LandFix) => string) => (l.length ? [`${text}: ${list(l, of)}`] : []);
  return [
    ...say(fixes.filter((x) => x.to), `Đổi loại đất của ${fixes.filter((x) => x.to).length} lô theo tên công trình ghi ở lô — nên xem lại`, (x) => `${one(x)}: ${x.from} → ${x.to}`),
    ...say(fixes.filter((x) => x.unname), `Bỏ tên công trình khỏi ${fixes.filter((x) => x.unname).length} lô không phải đất của công trình đó (cạnh đó có lô đất phù hợp; tên cũ chuyển sang ghiChu) — nên xem lại`, (x) => `${one(x)} ở ${x.from}`),
    ...say(fixes.filter((x) => !x.to && !x.unname), `${fixes.filter((x) => !x.to && !x.unname).length} công trình chưa có lô đất riêng, không tự đổi loại đất — xem lại`, (x) => `${one(x)} (${FACILITY_LABEL[x.kind].toLowerCase()}) trong ${x.from}, ${(x.m2 / 1e4).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} ha`),
  ];
}
