// Topology of geodatabases read here (no GDAL), with the rules `fixTopology` applies while exporting:
//   - the check after writing (`auditGdbs`): what is left is what QGIS' "Topology Checker" / gdb-topology.py would find;
//   - the check of an uploaded HoSoGIS (/kiem-tra, `applyTopologyAudit` adds the findings to the report);
//   - the fix of "Chuẩn hóa TT16" (`fixSourceTopology`): the classes whose shapes change are handed to GDAL as GeoJSON
//     (same attributes, same OBJECTID) instead of the uploaded table.
// Pure (no DOM): runs in the workers and in Node.
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { catalogCheck, landSectionOf, OWN_LABELS, setValue, splitStage } from '@/lib/dwg2gdb/infraNames';
import { defaultTenDoiTuong } from '@/lib/dwg2gdb/plan';
import { ROAD_LAND_NOTE } from '@/lib/dwg2gdb/roadLand';
import { repairVietnamese } from '@/lib/text/repair';
import { auditNote, auditTopology, manualText, coincidentAreas, difference, fixTopology, planningArea, topologyNotes, twinGroups, type SpotKind, type TopologyAudit, type TopologyClass } from '@/lib/dwg2gdb/topology';
import { createPointTransformer } from '@/lib/geo/transform';
import { readCatalog, type GdbCatalog, type GdbClass, type GdbSource } from './catalog';
import type { ClassReport, Issue, Status, SubmissionReport } from './check';
import type { GdbValue } from './filegdb';
import { landSums, type LandSums } from './landBalance';
import { sameSr } from './normalize';
import { PLACE_CLASS, PLACE_FIELD, PLACE_FIELD_OLD } from './planPlace';
import { derivedFields, fixCodes, landByName, landCode, landNotes } from './rowFixes';
import { decodeShape, groupRings, ringArea } from './shape';
import { crsFromWkt } from './toCad';
import { schemaClass } from './tt16Schema';

const text = (v: unknown) => (v == null || v === '' ? null : String(v));

/** A feature read from a table, with its row (attributes, OBJECTID) along for writing it back. */
type RowFeature = GisFeature & { row?: Record<string, GdbValue>; declaredArea?: number | null; oid?: number; /** phanLoai as uploaded (its stage). */ was?: string; /** The row shared by the pieces of one uploaded feature. */ of?: Record<string, GdbValue> };
/** WKT of the class (places are given in WGS84). */
const wktOf = new WeakMap<TopologyClass, string>();

/**
 * The attribute fixes of Chuẩn hóa TT16 for one row (null = nothing to fix): font encoding errors of every text field
 * → Unicode; phanLoai → the name of its symbol in Phụ lục I (`catalogCheck`), the old label to ghiChu when empty, what
 * it said to the template fields when empty (domain codes of the geodatabase).
 */
function fixAttributes(meta: GdbClass, row: Record<string, GdbValue> | undefined, db: string, landSection: number | null) {
  if (!row) return null;
  const out = { ...row };
  let font = false;
  for (const f of meta.fields) {
    const v = out[f.name];
    if (f.type !== 'string' || typeof v !== 'string') continue;
    const u = repairVietnamese(v);
    if (u !== v) {
      out[f.name] = u;
      font = true;
    }
  }
  const field = (name: string) => meta.fields.find((fd) => fd.name.toLowerCase() === name.toLowerCase());
  const kind = field('phanLoai');
  let renamed = false;
  let filled = false;
  if (kind && kind.type === 'string') {
    const old = String(out[kind.name] ?? '').trim();
    const to = catalogCheck(meta.name, old, landSection);
    if (!to.ok && to.to) {
      out[kind.name] = to.to.phanLoai;
      renamed = true;
      const note = field('ghiChu');
      const said = note ? String(out[note.name] ?? '').trim() : '';
      if (note && note.type === 'string' && !said && !OWN_LABELS.has(old)) out[note.name] = old.slice(0, note.length || 250);
      // A stage the class has no field for is not lost with the label.
      const { stage } = splitStage(old);
      if (note && said && (stage === 'dd' || stage === 'dh') && !schemaClass(db, meta.name)?.fields.some((x) => x.name === 'trangThaiQuyHoach'))
        out[note.name] = `${said} · ${stage === 'dd' ? 'QH đợt đầu' : 'QH dài hạn'}`.slice(0, note.length || 250);
    }
    // The template fields the name stands for (loaiCongTrinhKT of a building…), also when the name was already right.
    for (const [name, v] of Object.entries(to.to?.set ?? {})) {
      const fd = field(name);
      if (!fd || (out[fd.name] !== null && out[fd.name] !== undefined && String(out[fd.name]).trim() !== '')) continue;
      const value = setValue(db, v);
      if (value === null || value === undefined) continue;
      out[fd.name] = fd.type === 'string' ? String(value).slice(0, fd.length || 255) : Number(value);
      filled = true;
    }
  }
  // A number of the template kept as text ("2,75", "2.75m"): GDAL would read 2 and 0 from it.
  const unread: string[] = [];
  for (const f of schemaClass(db, meta.name)?.fields ?? []) {
    if (f.type === 'string' || f.type === 'datetime') continue;
    for (const name of [f.name, f.formerly]) {
      const fd = name ? field(name) : undefined;
      const v = fd?.type === 'string' ? String(out[fd.name] ?? '').trim() : '';
      if (!fd || !v) continue;
      const n = numberText(v);
      if (n === null) unread.push(`${fd.name} "${v}"`);
      if (n === out[fd.name]) continue;
      out[fd.name] = n;
      filled = true;
    }
  }
  if (!font && !renamed && !filled) return null;
  const p = kind ? out[kind.name] : null;
  return { row: out, phanLoai: typeof p === 'string' && p.trim() ? p.trim() : null, font, renamed, unread };
}

/** "2,75", "+2.75 m" → "2.75"; null when it is not one number. */
function numberText(v: string): string | null {
  if (/^[+-]?\d+(\.\d+)?$/.test(v)) return v;
  const m = /^([+-]?\d+(?:[.,]\d+)?)\s*m?$/i.exec(v);
  return m ? String(Number(m[1].replace(',', '.'))) : null;
}

/** The boundary's empty diaDiem: the old field's value (diaDiemQH), else the place the user entered (null = nothing to fill). */
function fillPlace(meta: GdbClass, row: Record<string, GdbValue> | undefined, place: string | null | undefined): Record<string, GdbValue> | null {
  if (!row || meta.name.toLowerCase() !== PLACE_CLASS.toLowerCase()) return null;
  const field = (n: string) => meta.fields.find((f) => f.type === 'string' && f.name.toLowerCase() === n.toLowerCase());
  const own = field(PLACE_FIELD);
  const old = field(PLACE_FIELD_OLD);
  const to = own ?? old;
  const value = (f: typeof own) => (f ? String(row[f.name] ?? '').trim() : '');
  if (!to || value(to)) return null;
  const v = value(old) || place?.trim();
  return v ? { ...row, [to.name]: v.slice(0, to.length || 250) } : null;
}

/** phanLoai of a row (font repaired), '' when the class has none. */
function labelOf(meta: GdbClass, row: Record<string, GdbValue> | undefined): string {
  const field = meta.fields.find((f) => f.name.toLowerCase() === 'phanloai' && f.type === 'string')?.name;
  const v = field && row ? row[field] : null;
  return typeof v === 'string' ? repairVietnamese(v).trim() : '';
}

/** dienTich written ≠ the area of the shape (beyond 1 m² and 0,5 %): hosoquyhoach.gis.vn "Sai lệch diện tích". */
const areaDiffers = (declared: number, actual: number) => Math.abs(declared - actual) > Math.max(1, 0.005 * actual);
const lineLen = (ls: number[][][]) => ls.reduce((t, l) => t + l.reduce((u, p, k) => (k ? u + Math.hypot(p[0] - l[k - 1][0], p[1] - l[k - 1][1]) : 0), 0), 0);

const sizeOf = (g: GisFeature['geometry']) => (g.type === 'MultiPolygon' ? multiArea(g.coordinates) : g.type === 'MultiLineString' ? lineLen(g.coordinates) : 0);

/** Features of a class the reader could not take over as they are (told in the notes, never silently). */
interface ReadLoss {
  /** OBJECTIDs of the rows without geometry. */
  empty: number[];
  /** The highest OBJECTID of the table, whatever became of its row. */
  last: number;
  /** The shape could not be read. */
  bad: number;
  /** Curves drawn as chords, or an area more than 0,5 % off the Shape_Area ArcGIS wrote. */
  off: number;
}

function classFeatures(cls: GdbClass, keepRow: boolean, loss?: ReadLoss): TopologyClass | null {
  const gField = cls.fields.find((f) => f.type === 'geometry');
  if (cls.error || !cls.geom || !gField?.geom || !cls.features) return null;
  const features: RowFeature[] = [];
  const oidName = cls.fields.find((f) => f.type === 'objectid')?.name;
  const shapeArea = cls.fields.find((f) => /^shape_area$/i.test(f.name))?.name;
  for (const { row, shape } of cls.features()) {
    const oid = oidName && typeof row[oidName] === 'number' ? (row[oidName] as number) : 0;
    if (loss) loss.last = Math.max(loss.last, oid);
    if (!shape) {
      loss?.empty.push(oid);
      continue;
    }
    let s;
    try {
      s = decodeShape(shape, gField.geom);
    } catch {
      if (loss) loss.bad++;
      continue;
    }
    if (!s) {
      loss?.empty.push(oid);
      continue;
    }
    if (loss && s.type !== 'point') {
      const written = shapeArea && s.type === 'polygon' ? Number(row[shapeArea]) : 0;
      if (s.curved || (written > 0 && areaDiffers(written, Math.abs(s.parts.reduce((t, r) => t + ringArea(r), 0))))) loss.off++;
    }
    const geometry: GisFeature['geometry'] | null =
      s.type === 'point'
        ? s.points.length
          ? { type: 'Point', coordinates: s.points[0] }
          : null
        : s.type === 'line'
          ? { type: 'MultiLineString', coordinates: s.parts.filter((p) => p.length > 1) }
          : { type: 'MultiPolygon', coordinates: groupRings(s.parts) };
    if (!geometry) continue;
    const areaField = cls.geom === 'A' ? cls.fields.find((f) => f.name.toLowerCase() === 'dientich') : undefined;
    const declared = areaField ? row[areaField.name] : undefined;
    features.push({
      geometry,
      tenDoiTuong: text(row.tenDoiTuong),
      phanLoai: text(row.phanLoai),
      ghiChu: null,
      oid,
      ...(keepRow ? { row } : {}),
      ...(areaField ? { declaredArea: typeof declared === 'number' ? declared : null } : {}),
    });
  }
  const c: TopologyClass = { cls: cls.name, geom: cls.geom, features };
  wktOf.set(c, cls.wkt);
  return c;
}

/** The places of the findings as the page needs them: OBJECTIDs, lng/lat. */
function locateSpots(a: TopologyAudit, c: TopologyClass | undefined) {
  if (!a.spots || !c) return;
  const proj4 = crsFromWkt(wktOf.get(c) ?? '');
  const to = proj4 ? createPointTransformer({ proj4, swapXY: false, unitScale: 1 }) : null;
  for (const list of Object.values(a.spots))
    for (const s of list) {
      s.f = s.f.map((i) => (c.features[i] as RowFeature).oid ?? 0).filter((id) => id > 0);
      const at = s.at && to ? to(s.at[0], s.at[1]) : null;
      if (at) s.at = at;
      else delete s.at;
    }
}

/** The classes of one geodatabase as features (areas, lines, points) with their phanLoai. */
export async function readTopologyClasses(g: GdbSource): Promise<TopologyClass[]> {
  return (await readCatalog(g)).classes.map((c) => classFeatures(c, false)).filter((c): c is TopologyClass => !!c);
}

/** The biggest polygon of the planning boundary among the geodatabases (QuyHoach first). */
function boundaryOf(read: { db: string; classes: TopologyClass[] }[]) {
  const holder = [...read].sort((a, b) => Number(b.db === 'QuyHoach') - Number(a.db === 'QuyHoach')).find((r) => planningArea(r.classes, null));
  return holder ? planningArea(holder.classes, null) : null;
}

const noFindings = (cls: string): TopologyAudit => ({ cls, overlaps: 0, overlapM2: 0, gaps: 0, outside: 0, duplicateLines: 0, shortEnds: 0, crossings: 0, slivers: 0, multipart: 0, jags: 0, failed: false });

type Multi = number[][][][];
/** m² that belong to only one of two boundaries; null when it cannot be computed. */
function boundaryDiff(a: Multi, b: Multi): number | null {
  const x = difference(a, [b]);
  const y = difference(b, [a]);
  return x.failed || y.failed ? null : multiArea(x.m) + multiArea(y.m);
}
/** Differing by more than this (m², and share of the area) the two boundaries are not the same. */
const BOUNDARY_M2 = 100;
const otherPlan = (diff: number, area: number) => diff > 0.5 * area;

/**
 * The geodatabases of a HoSoGIS measured one by one; the planning boundary (RanhGioiQuyHoach_A, QuyHoach first) also
 * bounds the geodatabases that do not hold it. One note per geodatabase.
 */
export async function auditGdbs(gdbs: GdbSource[]): Promise<{ db: string; dir: string; found: TopologyAudit[]; note: string; ms: number; land: LandSums | null }[]> {
  const read: { db: string; dir: string; parent: string; classes: TopologyClass[] }[] = [];
  for (const g of gdbs) {
    // A geodatabase that cannot be read says so in the report; the others are still measured.
    try {
      read.push({ db: g.name.replace(/\.gdb$/i, ''), dir: g.dir, parent: g.parent, classes: await readTopologyClasses(g) });
    } catch {
      continue;
    }
  }
  const isPlan = (r: { db: string }) => r.db.toLowerCase() === 'quyhoach';
  const plans = read.filter(isPlan);
  return read
    .filter((r) => r.classes.some((c) => c.features.length))
    .map((r) => {
      const t0 = Date.now();
      // Two dossiers opened together (before and after a fix, two communes) are measured each with its own boundary: the
      // geodatabases of the same folder; one QuyHoach alone serves them all.
      // (Two QuyHoach in one folder: neither is the other's, and nothing says whose the rest is.)
      const beside = plans.filter((x) => x.parent === r.parent);
      const mates = plans.length < 2 ? read : read.filter((x) => x === r || (x.parent === r.parent && (!isPlan(x) || (!isPlan(r) && beside.length === 1))));
      const ranh = boundaryOf(mates);
      const qh = isPlan(r) ? r : mates.filter(isPlan).length === 1 ? mates.find(isPlan) : undefined;
      const qhRanh = qh ? planningArea(qh.classes, null) : null;
      // hosoquyhoach.gis.vn "Lệch ranh QH - HT": both geodatabases bound the same plan. Measured with its own boundary
      // when that is another plan's altogether (the wrong commune's geodatabase uploaded).
      const own = r !== qh ? planningArea(r.classes, null) : null;
      const diff = own && qhRanh ? boundaryDiff(own, qhRanh) : null;
      const found = auditTopology(r.classes, own && diff !== null && otherPlan(diff, multiArea(own)) ? own : ranh);
      if (diff !== null && diff > BOUNDARY_M2) {
        let a = found.find((x) => x.cls === 'RanhGioiQuyHoach_A');
        if (!a) found.push((a = noFindings('RanhGioiQuyHoach_A')));
        a.boundaryDiffM2 = diff;
      }
      for (const c of r.classes) {
        if (c.geom !== 'A') continue;
        const wrong = (c.features as RowFeature[]).flatMap((f, i) =>
          typeof f.declaredArea === 'number' && f.geometry.type === 'MultiPolygon' && areaDiffers(f.declaredArea, multiArea(f.geometry.coordinates)) ? [i] : [],
        );
        if (!wrong.length) continue;
        let a = found.find((x) => x.cls === c.cls);
        if (!a) found.push((a = noFindings(c.cls)));
        a.areaMismatch = wrong.length;
        (a.spots ??= {}).areaMismatch = wrong.slice(0, 200).map((i) => ({ f: [i] }));
      }
      for (const a of found) locateSpots(a, r.classes.find((c) => c.cls === a.cls));
      const parcels = r.classes.find((c) => /^ChucNangSuDungDat_A$/i.test(c.cls))?.features;
      const lot = found.find((a) => /^ChucNangSuDungDat_A$/i.test(a.cls));
      const land = parcels?.length ? landSums(parcels, ranh ? multiArea(ranh) : null, !ranh || lot?.failed || lot?.unchecked ? null : (lot?.uncoveredM2 ?? 0)) : null;
      return { db: r.db, dir: r.dir, found, note: auditNote(r.db, found), ms: Date.now() - t0, land };
    });
}

// ---------------------------------------------------------------- the check of an uploaded HoSoGIS (/kiem-tra)

const nf = (n: number) => n.toLocaleString('vi-VN');

/** The findings of one class as issues of the report (warnings: the shapes are drawn, but not clean). */
export function topologyIssues(a: TopologyAudit): Issue[] {
  const hint =
    'Topology như ArcGIS/QGIS và hosoquyhoach.gis.vn kiểm tra: vùng cùng lớp không chồng nhau (từ 0,05 m²), lô đất không đè lên vùng mặt đường, không khe hở nhỏ (< 50 m² hoặc hẹp < 2 m), không vùng mảnh (rộng < 1 m) / mảnh vụn < 0,5 m², mỗi đối tượng một đa giác, đối tượng nằm trong ranh quy hoạch, đường cùng loại không trùng, đầu đường không hụt/thừa ≤ 1 m (lưới hạ tầng ≤ 2 m), tim đường cắt nhau phải tách nút, không đỉnh trùng < 1 cm / răng cưa 1–5 cm, dienTich khớp diện tích hình học. Nút "Chuẩn hóa TT16" tự sửa.';
  const at = (k: SpotKind): Pick<Issue, 'places'> => (a.spots?.[k]?.length ? { places: a.spots[k]!.map((s) => ({ ids: s.f, ...(s.at ? { at: [s.at[0], s.at[1]] as [number, number] } : {}), ...(s.size ? { size: s.size } : {}) })) } : {});
  const w = (t: string, k?: SpotKind): Issue => ({ level: 'warn', text: t, hint, ...(k ? at(k) : {}) });
  return [
    a.boundaryDiffM2
      ? {
          level: 'error' as const,
          text: `Ranh không trùng ranh của QuyHoach.gdb — lệch ${nf(Math.round(a.boundaryDiffM2 / 100) / 100)} ha`,
          hint: 'RanhGioiQuyHoach_A của HienTrang và QuyHoach phải là cùng một ranh. Lệch gần hết diện tích thường là nạp nhầm geodatabase của xã khác.',
        }
      : null,
    a.areaMismatch ? { level: 'error' as const, text: `Topology: ${nf(a.areaMismatch)} vùng có dienTich khác diện tích hình học`, hint, ...at('areaMismatch') } : null,
    a.landOverRoad ? { level: 'error' as const, text: `Topology: ${nf(a.landOverRoad)} lô đất đè lên mặt đường (MangLuoiGiaoThong…_A)`, hint, ...at('landOverRoad') } : null,
    a.overlaps ? w(`Topology: ${nf(a.overlaps)} cặp vùng chồng nhau (${nf(Math.round(a.overlapM2 * 100) / 100)} m²)`, 'overlaps') : null,
    a.gaps ? w(`Topology: ${nf(a.gaps)} khe hở nhỏ giữa các vùng`, 'gaps') : null,
    a.slivers ? w(`Topology: ${nf(a.slivers)} vùng mảnh / mảnh vụn < 0,5 m²`, 'slivers') : null,
    a.multipart ? w(`Topology: ${nf(a.multipart)} đa giác nhiều mảnh`, 'multipart') : null,
    a.outside ? w(`Topology: ${nf(a.outside)} đối tượng ra ngoài ranh quy hoạch`, 'outside') : null,
    a.duplicateLines ? w(`Topology: ${nf(a.duplicateLines)} đường trùng nhau`, 'duplicateLines') : null,
    a.shortEnds ? w(`Topology: ${nf(a.shortEnds)} đầu đường hụt/thừa`, 'shortEnds') : null,
    a.crossings ? w(`Topology: ${nf(a.crossings)} chỗ tim đường cắt nhau chưa tách nút`, 'crossings') : null,
    a.jags ? w(`Topology: ${nf(a.jags)} đỉnh trùng / răng cưa`, 'jags') : null,
    a.left
      ? {
          level: 'warn' as const,
          code: 'topology' as const,
          text: `Cần xem tay: ${manualText(a.left)}`,
          ...at('left'),
          hint: 'Cổng hosoquyhoach.gis.vn liệt kê các chỗ này; "Chuẩn hóa TT16" không tự sửa vì sửa máy sẽ làm hỏng hình (góc chung của hai lô, nét của ký hiệu). Đầu đường hở trên nhiều nét ngắn thường là ký hiệu bị ghép nhầm vào lớp đường.',
        }
      : null,
    a.uncoveredM2
      ? {
          level: 'warn' as const,
          text: `Đất chưa phủ kín ranh quy hoạch: ${nf(Math.round(a.uncoveredM2 / 100) / 100)} ha chưa có vùng sử dụng đất${a.openPlaces ? ` (${nf(a.openPlaces)} chỗ > 100 m², lớn nhất trước)` : ''}`,
          ...at('uncovered'),
          hint: 'Phần trong ranh không có vùng ChucNangSuDungDat_A nào (thường là đất giao thông, mặt nước chưa tô trên bản vẽ). "Chuẩn hóa TT16" tự thêm đất giao thông khi có tim đường và chỉ giới đường đỏ; phần còn lại (kênh rạch, đất chưa rõ loại) cần bổ sung vùng đất bằng tay.',
        }
      : null,
    a.unchecked ? w(`Topology: lớp có ${nf(a.unchecked)} đối tượng, quá lớn nên chưa kiểm hết (chồng nhau, khe hở, đường trùng, đầu đường)`) : null,
    a.failed ? { level: 'info' as const, text: 'Topology: không tính được phép hợp vùng của lớp (chưa kiểm khe hở)', hint } : null,
  ]
    .filter((i): i is Issue => !!i)
    .map((i) => ({ ...i, code: 'topology' as const }));
}

const RANK: Record<Status, number> = { ok: 0, absent: 0, missing: 1, extra: 1, warn: 2, error: 3 };
const worse = (a: Status, b: Status): Status => (RANK[b] > RANK[a] ? b : a);

/**
 * The topology findings added to a report (in place, returned): issues on the classes, their status and their group's,
 * and the warning counts. `results` = auditGdbs of the same files.
 */
export function applyTopologyAudit(report: SubmissionReport, results: { db: string; dir?: string; found: TopologyAudit[] }[]): SubmissionReport {
  for (const g of report.gdbs) {
    // By folder: two geodatabases can carry the same name.
    const r = results.find((x) => x.dir === g.dir) ?? results.find((x) => x.dir === undefined && x.db.toLowerCase() === g.fileName.replace(/\.gdb$/i, '').toLowerCase());
    if (!r) continue;
    const byName = (c: ClassReport) => r.found.find((a) => a.cls === (c.actualName ?? c.name));
    const apply = (c: ClassReport) => {
      const a = byName(c);
      if (!a) return null;
      const issues = topologyIssues(a).filter((i) => !c.issues.some((x) => x.text === i.text));
      if (!issues.length) return null;
      c.issues.push(...issues);
      const level = issues.some((i) => i.level === 'error') ? 'error' : issues.some((i) => i.level === 'warn') ? 'warn' : null;
      if (level) c.status = worse(c.status, level);
      g.counts.warnings += issues.filter((i) => i.level === 'warn').length;
      g.counts.errors += issues.filter((i) => i.level === 'error').length;
      return level;
    };
    for (const d of g.datasets) {
      const levels = d.classes.map(apply);
      if (levels.includes('error')) d.status = worse(d.status, 'error');
      else if (levels.includes('warn')) d.status = worse(d.status, 'warn');
    }
    g.rootClasses.forEach(apply);
  }
  return report;
}

// ---------------------------------------------------------------- the fix of "Chuẩn hóa TT16"

/** FileGDB date (days since 1899-12-30) → ISO text GDAL reads back as a date. */
const isoDate = (days: number) => new Date(Date.UTC(1899, 11, 30) + days * 86_400_000).toISOString().slice(0, 19);

export interface FixedLayer {
  /** Source key (`s<i>`) and class it replaces. */
  source: string;
  cls: string;
  /** File name (`t<k>.geojson`); its dataset key without the extension. */
  fileName: string;
  json: string;
  features: number;
}

export interface SourceTopologyFix {
  layers: FixedLayer[];
  /** Source key → lower-case class name → dataset key of the GeoJSON to read instead ('' = no feature left). */
  overrides: Map<string, Map<string, string>>;
  /** Source key → lower-case class name → template fields the GeoJSON has and the uploaded table does not. */
  added: Map<string, Map<string, string[]>>;
  notes: string[];
}

/** The vertices of a shape on the storage grid (0,1 mm), in any order: an area turned round or started at another
 *  vertex by the fix is the same shape. */
function shapeKey(g: GisFeature['geometry']): string {
  const nums = JSON.stringify(g.coordinates).match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? [];
  const pts = new Set<string>();
  for (let k = 0; k + 1 < nums.length; k += 2) pts.add(`${Math.round(Number(nums[k]) * 1e4)},${Math.round(Number(nums[k + 1]) * 1e4)}`);
  return [...pts].sort().join(' ');
}
const sameShape = (a: GisFeature['geometry'], b: GisFeature['geometry']) => a === b || JSON.stringify(a) === JSON.stringify(b) || shapeKey(a) === shapeKey(b);

/** Two land uses of one class covering the same regions: the user says which stays, once for the two kinds. */
export interface TwinConflict {
  /** twinKey. */
  key: string;
  db: string;
  cls: string;
  /** The two phanLoai, the one the fixed rule keeps first. */
  kinds: [string, string];
  /** Places (a parcel written twice counts once). */
  regions: number;
  m2: number;
}
export const twinKey = (db: string, cls: string, a: string, b: string) => JSON.stringify([db, cls.toLowerCase(), ...[a, b].sort()]);

/** The conflicts of the uploaded geodatabases, with the phanLoai the normalisation writes (Phụ lục I names). */
export async function findTwinConflicts(gdbs: { db: string; catalog: GdbCatalog }[]): Promise<TwinConflict[]> {
  const read = gdbs.map(({ db, catalog }) => ({
    db,
    classes: catalog.classes.filter((c) => c.geom === 'A').flatMap((c) => {
      const tc = classFeatures(c, true);
      return tc ? [{ meta: c, tc }] : [];
    }),
  }));
  const landSection = landSectionOf(
    read.flatMap((r) => r.classes.filter((c) => c.meta.name === 'ChucNangSuDungDat_A').flatMap((c) => c.tc.features.map((f) => labelOf(c.meta, (f as RowFeature).row)))),
  );
  const out: TwinConflict[] = [];
  for (const r of read)
    for (const c of r.classes) {
      for (const f of c.tc.features as RowFeature[]) f.phanLoai = fixAttributes(c.meta, f.row, r.db, landSection)?.phanLoai ?? f.phanLoai;
      for (const g of twinGroups(coincidentAreas(c.tc.features).map((t) => ({ ...t, cls: c.meta.name }))))
        out.push({ key: twinKey(r.db, g.cls, g.keep, g.drop), db: r.db, cls: g.cls, kinds: [g.keep, g.drop], regions: g.regions, m2: g.m2 });
    }
  return out.sort((a, b) => b.m2 - a.m2);
}

/**
 * The topology of the uploaded geodatabases fixed with the export's rules (`fixTopology`), the planning boundary of
 * QuyHoach bounding them all. Classes on another projection than the boundary are left as they are (they are
 * reprojected when written). Only the classes whose features change come back, as GeoJSON with every attribute.
 */
export function fixSourceTopology(
  sources: { key: string; name: string; database: string | null; catalog: GdbCatalog }[],
  o: { diaDiem?: string | null; /** Which class is being fixed: (label, done, total). */ onClass?: (label: string, done: number, total: number) => void; /** Which land use stays where two cover one region (twinKey → phanLoai). */ keep?: Record<string, string> } = {},
): SourceTopologyFix {
  const read = sources.map((s) => {
    const classes = s.catalog.classes
      .map((c) => {
        const loss: ReadLoss = { empty: [], last: 0, bad: 0, off: 0 };
        return { meta: c, tc: classFeatures(c, true, loss), loss };
      })
      .filter((x): x is { meta: GdbClass; tc: TopologyClass; loss: ReadLoss } => !!x.tc);
    return { src: s, db: s.database ?? s.name.replace(/\.gdb$/i, ''), classes };
  });
  const ranh = boundaryOf(read.map((r) => ({ db: r.db, classes: r.classes.map((c) => c.tc) })));
  const ranhWkt =
    read.flatMap((r) => r.classes).find((c) => c.meta.name === 'RanhGioiQuyHoach_A' && c.tc.features.length)?.meta.wkt ?? null;
  const layers: FixedLayer[] = [];
  const overrides = new Map<string, Map<string, string>>();
  const added = new Map<string, Map<string, string[]>>();
  const notes: string[] = [];
  let named = 0;
  let renamed = 0;
  let repaired = 0;
  let located = 0;
  let unread: string[] = [];
  let recoded = 0;
  let badCodes: string[] = [];
  // The Mục of the land-use legend the uploaded land classes speak (no drawing colours here): a vote over their labels.
  const landSection = landSectionOf(
    read.flatMap((r) => r.classes.filter((c) => c.meta.name === 'ChucNangSuDungDat_A').flatMap((c) => c.tc.features.map((f) => labelOf(c.meta, (f as RowFeature).row)))),
  );
  const allClasses = read.reduce((t, r) => t + r.classes.length, 0);
  let doneClasses = 0;
  for (const r of read) {
    const usable = r.classes.filter((c) => !ranhWkt || !c.meta.wkt || sameSr(c.meta.wkt, ranhWkt));
    if (!usable.some((c) => c.tc.features.length)) continue;
    // Attributes first (font errors, phanLoai as Phụ lục I): the topology rules compare phanLoai — two lines of one
    // network drawn over each other are a duplicate only once they carry the same name.
    // By row, not by feature: fixTopology may hand back a copy of a feature (an area put on the grid), its row along.
    const touched = new Set<RowFeature['row']>();
    for (const c of usable) {
      for (const f of c.tc.features as RowFeature[]) {
        f.was = labelOf(c.meta, f.row);
        const placed = fillPlace(c.meta, f.row, o.diaDiem);
        if (placed) {
          f.row = placed;
          touched.add(f.row);
          located++;
        }
        if (f.row) {
          const codes = fixCodes(r.db, c.meta.name, f.row);
          if (Object.keys(codes.set).length) {
            f.row = { ...f.row, ...codes.set };
            touched.add(f.row);
            recoded++;
          }
          badCodes.push(...codes.unknown.map((t) => `${c.meta.name}.${t}`));
        }
        const fix = fixAttributes(c.meta, f.row, r.db, landSection);
        if (!fix) continue;
        f.row = fix.row;
        f.phanLoai = fix.phanLoai;
        touched.add(f.row);
        if (fix.font) repaired++;
        if (fix.renamed) renamed++;
        unread.push(...fix.unread.map((t) => `${c.meta.name}.${t}`));
      }
    }
    // A small parcel with the name of a school, a market, an office… and the land use of something else.
    const lots = usable.filter((c) => c.meta.name === 'ChucNangSuDungDat_A');
    const points = usable.flatMap((c) => c.tc.features.flatMap((f) => (f.geometry.type === 'Point' && f.tenDoiTuong ? [{ name: repairVietnamese(f.tenDoiTuong), at: f.geometry.coordinates }] : [])));
    for (const c of lots) {
      const fixes = landByName(c.tc.features, points, landSection);
      const kindField = c.meta.fields.find((f) => f.name.toLowerCase() === 'phanloai' && f.type === 'string');
      const codeField = c.meta.fields.find((f) => f.name.toLowerCase() === 'chucnangsudungdatmuc1')?.name;
      const noteField = c.meta.fields.find((f) => f.name.toLowerCase() === 'ghichu' && f.type === 'string');
      const nameField = c.meta.fields.find((f) => f.name.toLowerCase() === 'tendoituong' && f.type === 'string')?.name;
      for (const x of fixes) {
        const f = x.f as RowFeature;
        if ((!x.to && !x.unname) || !f.row || !kindField) continue;
        const row = { ...f.row };
        if (x.unname) {
          const said = defaultTenDoiTuong({ db: r.db, cls: c.meta.name }, f);
          if (nameField) row[nameField] = said;
          if (noteField) row[noteField.name] = [String(row[noteField.name] ?? '').trim(), `tên cũ: ${x.name}`].filter(Boolean).join(' · ').slice(0, noteField.length || 250);
          f.row = row;
          f.tenDoiTuong = said;
          touched.add(row);
          continue;
        }
        row[kindField.name] = x.to;
        if (noteField) row[noteField.name] = [String(row[noteField.name] ?? '').trim(), `loại đất cũ: ${x.from}`].filter(Boolean).join(' · ').slice(0, noteField.length || 250);
        if (codeField) row[codeField] = landCode(r.db, x.to!);
        f.row = row;
        f.phanLoai = x.to;
        touched.add(row);
      }
      const oid = c.meta.fields.find((f) => f.type === 'objectid')?.name;
      for (const t of landNotes(kindField ? fixes : [], (f) => (oid ? (f as RowFeature).row?.[oid] : null))) notes.push(`${r.db}: ${t}`);
    }
    // Another plan's boundary altogether (the wrong commune's geodatabase): clipping to QuyHoach's would empty it.
    const own = planningArea(
      usable.map((c) => c.tc),
      null,
    );
    const diff = own && ranh && own !== ranh ? boundaryDiff(own, ranh) : null;
    const foreign = !!own && diff !== null && otherPlan(diff, multiArea(own));
    if (foreign) notes.push(`${r.db}: ranh quy hoạch không trùng QuyHoach.gdb (có thể là geodatabase của xã khác) — giữ theo ranh riêng, hãy kiểm tra lại file`);
    const filled: string[] = [];
    const before = new Map(usable.map((c) => [c.tc, c.tc.features.slice() as RowFeature[]]));
    // One object written on two rows, every attribute alike (only its own identifiers differ).
    let doubled = 0;
    for (const c of usable) {
      if (c.tc.geom !== 'P') continue;
      const own = new Set(c.meta.fields.filter((f) => f.type === 'objectid' || f.type === 'globalid' || /^(madoituong|globalid)$/i.test(f.name)).map((f) => f.name));
      const seen = new Set<string>();
      c.tc.features = c.tc.features.filter((f) => {
        if (f.geometry.type !== 'Point') return true;
        const row = (f as RowFeature).row ?? {};
        const key = JSON.stringify([f.geometry.coordinates.map((v) => Math.round(v * 1000)), Object.keys(row).filter((k) => !own.has(k)).map((k) => row[k])]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      doubled += before.get(c.tc)!.length - c.tc.features.length;
    }
    if (doubled) notes.push(`${r.db}: bỏ ${doubled} điểm ghi trùng (cùng vị trí, cùng thuộc tính)`);
    // The planning area of QuyHoach for every geodatabase, as the check after writing measures them.
    const stats = fixTopology(
      usable.map((c) => c.tc),
      null,
      foreign ? own : ranh,
      (cls, a, b) => o.keep?.[twinKey(r.db, cls, a, b)] ?? null,
      (cls, k) => o.onClass?.(`${r.db} / ${cls}`, doneClasses + k, allClasses),
    );
    doneClasses += usable.length;
    for (const c of usable) {
      const was = before.get(c.tc)!;
      const now = c.tc.features as RowFeature[];
      const oid = c.meta.fields.find((f) => f.type === 'objectid')?.name;
      // Road land added by the fix: a row of its own, the codes of the template filled as the export does.
      for (const f of now) {
        if (f.row || f.ghiChu !== ROAD_LAND_NOTE) continue;
        const attrs: Record<string, GdbValue> = { phanLoai: f.phanLoai, ghiChu: f.ghiChu };
        const row: Record<string, GdbValue> = {};
        for (const fd of c.meta.fields) row[fd.name] = attrs[Object.keys(attrs).find((k) => k.toLowerCase() === fd.name.toLowerCase()) ?? ''] ?? null;
        f.row = row;
      }
      // The template fields the data answers, for the rows that leave them empty (after the topology: lengths as cut).
      const extra = new Set<string>();
      const have = new Set(c.meta.fields.map((f) => f.name.toLowerCase()));
      let filledRows = 0;
      now.forEach((f, k) => {
        if (!f.row) return;
        const set = derivedFields(r.db, c.meta.name, c.tc.geom, f, f.row, f.was ?? '');
        const keys = Object.keys(set);
        if (!keys.length) return;
        for (const n of keys) if (!have.has(n.toLowerCase())) extra.add(n);
        const names = new Map(Object.keys(f.row).map((x) => [x.toLowerCase(), x]));
        const row = { ...f.row };
        for (const n of keys) row[names.get(n.toLowerCase()) ?? n] = set[n];
        // (a copy: two pieces of one parcel share their row)
        now[k] = { ...f, row, of: f.row };
        touched.add(row);
        filledRows++;
      });
      if (filledRows) filled.push(`${c.meta.name} (${filledRows.toLocaleString('vi-VN')})`);
      // tenDoiTuong is required (hosoquyhoach.gis.vn): an empty one gets the name of what the feature is.
      const nameField = c.meta.fields.find((f) => f.name.toLowerCase() === 'tendoituong' && f.type === 'string')?.name;
      const kindField = c.meta.fields.find((f) => f.name.toLowerCase() === 'phanloai' && f.type === 'string')?.name;
      const unnamed = (f: RowFeature) => !!nameField && !!f.row && !String(f.row[nameField] ?? '').trim();
      const changed = was.length !== now.length || now.some((f, k) => !sameShape(f.geometry, was[k]?.geometry) || unnamed(f) || touched.has(f.row));
      // A table with broken rows is never handed to GDAL: written from the rows that could be read.
      if (!changed && !c.meta.badRows?.size) continue;
      // The class is written from what was read here, not copied from the table.
      if (c.loss.empty.length)
        notes.push(`${r.db}: ${c.meta.name} — bỏ ${c.loss.empty.length} dòng không có hình học (OBJECTID ${c.loss.empty.slice(0, 10).join(', ')}${c.loss.empty.length > 10 ? '…' : ''})`);
      if (c.loss.bad) notes.push(`${r.db}: ${c.meta.name} — ${c.loss.bad} đối tượng không đọc được hình học nên không có trong bản chuẩn hóa, lấy lại từ file gốc`);
      if (c.loss.off) notes.push(`${r.db}: ${c.meta.name} — ${c.loss.off} đối tượng có đường cong đọc chưa đúng hình, đối chiếu lại với file gốc`);
      const keep = c.meta.fields.filter((f) => f.type !== 'objectid' && f.type !== 'geometry' && !/^shape_(length|area)$/i.test(f.name));
      // A feature split by the fix (separate polygons, a road cut at a crossing) keeps its OBJECTID on its first piece;
      // the other pieces get new ones after the class's last.
      const used = new Set<GdbValue>();
      if (extra.size) {
        if (!added.has(r.src.key)) added.set(r.src.key, new Map());
        added.get(r.src.key)!.set(c.meta.name.toLowerCase(), [...extra]);
      }
      let next = c.loss.last;
      // The people of a parcel cut in two are counted once: with its biggest piece.
      const danSo = keep.find((f) => f.name.toLowerCase() === 'danso')?.name;
      const sharedRow = (f: RowFeature) => f.of ?? f.row;
      const biggest = new Map<RowFeature['row'], RowFeature>();
      if (danSo)
        for (const f of now) {
          const b = biggest.get(sharedRow(f));
          if (!b || sizeOf(f.geometry) > sizeOf(b.geometry)) biggest.set(sharedRow(f), f);
        }
      const features = now
        .filter((f) => f.row)
        .map((f) => {
          const props: Record<string, GdbValue> = {};
          for (const fd of keep) {
            const v = f.row![fd.name] ?? null;
            props[fd.name] = v !== null && (fd.type === 'datetime' || fd.type === 'date') && typeof v === 'number' ? isoDate(v) : v;
            if (fd.name === danSo && biggest.get(sharedRow(f)) !== f) props[fd.name] = null;
            // The measures follow the shape as fixed.
            const n = fd.name.toLowerCase();
            if (n === 'dientich' && f.geometry.type === 'MultiPolygon') props[fd.name] = Math.round(multiArea(f.geometry.coordinates) * 1000) / 1000;
            if (n === 'chieudai' && f.geometry.type === 'MultiLineString') props[fd.name] = Math.round(lineLen(f.geometry.coordinates) * 100) / 100;
          }
          for (const n of extra) props[n] = f.row![n] ?? null;
          if (nameField && unnamed(f)) {
            const kind = kindField ? props[kindField] : null;
            props[nameField] = defaultTenDoiTuong({ db: r.db, cls: c.meta.name }, { phanLoai: typeof kind === 'string' ? kind : null });
            named++;
          }
          let id = oid ? f.row![oid] : undefined;
          if (oid) {
            if (id == null || used.has(id)) id = ++next;
            used.add(id);
          }
          return { type: 'Feature', id, properties: props, geometry: f.geometry };
        });
      if (!overrides.has(r.src.key)) overrides.set(r.src.key, new Map());
      // A class left without features: written empty (a GeoJSON without features has no fields for GDAL to read).
      if (!features.length) {
        overrides.get(r.src.key)!.set(c.meta.name.toLowerCase(), '');
        continue;
      }
      const fileName = `t${layers.length}.geojson`;
      layers.push({ source: r.src.key, cls: c.meta.name, fileName, json: JSON.stringify({ type: 'FeatureCollection', name: c.meta.name, features }), features: features.length });
      overrides.get(r.src.key)!.set(c.meta.name.toLowerCase(), fileName.replace(/\.geojson$/, ''));
    }
    const idNames = [...new Set(usable.flatMap((c) => c.meta.fields.filter((f) => f.type === 'objectid').map((f) => f.name)))];
    const idOf = (f: GisFeature) => idNames.map((n) => (f as RowFeature).row?.[n]).find((v) => v != null);
    for (const n of topologyNotes(stats, idOf)) notes.push(`${r.db}: ${n}`);
    if (named) notes.push(`${r.db}: điền tenDoiTuong cho ${named} đối tượng chưa có tên (theo phanLoai / tên lớp)`);
    if (renamed) notes.push(`${r.db}: đổi phanLoai của ${renamed} đối tượng sang tên ký hiệu Phụ lục I (nhãn cũ chuyển sang ghiChu)`);
    if (filled.length) notes.push(`${r.db}: điền các trường của mẫu suy ra được từ dữ liệu (chiều dài, mã chức năng sử dụng đất, loại / cấp đường, loại công trình, giai đoạn quy hoạch…): ${filled.join(', ')}`);
    if (recoded) notes.push(`${r.db}: đổi giá trị ghi bằng chữ sang mã danh mục của mẫu ở ${recoded} đối tượng`);
    if (badCodes.length) notes.push(`${r.db}: ${badCodes.length} giá trị ngoài danh mục của mẫu, giữ nguyên — xem lại: ${[...new Set(badCodes)].slice(0, 5).join('; ')}`);
    recoded = 0;
    badCodes = [];
    if (repaired) notes.push(`${r.db}: sửa lỗi bảng mã font (TCVN3/VNI) ở ${repaired} đối tượng`);
    if (unread.length) notes.push(`${r.db}: ${unread.length} giá trị chữ ở trường số không đọc được thành số, để trống (vd. ${unread.slice(0, 3).join('; ')})`);
    unread = [];
    named = 0;
    renamed = 0;
    if (located) notes.push(`${r.db}: điền diaDiem (địa điểm quy hoạch) cho ${located} ranh quy hoạch`);
    repaired = 0;
    located = 0;
    const skipped = r.classes.length - usable.length;
    if (skipped) notes.push(`${r.db}: ${skipped} lớp khác hệ tọa độ với ranh quy hoạch — chưa sửa topology`);
  }
  return { layers, overrides, added, notes };
}
