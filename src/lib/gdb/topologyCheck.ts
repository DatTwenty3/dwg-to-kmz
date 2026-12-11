// Topology of geodatabases read here (no GDAL), with the rules `fixTopology` applies while exporting:
//   - the check after writing (`auditGdbs`): what is left is what QGIS' "Topology Checker" / gdb-topology.py would find;
//   - the check of an uploaded HoSoGIS (/kiem-tra, `applyTopologyAudit` adds the findings to the report);
//   - the fix of "Chuẩn hóa TT16" (`fixSourceTopology`): the classes whose shapes change are handed to GDAL as GeoJSON
//     (same attributes, same OBJECTID) instead of the uploaded table.
// Pure (no DOM): runs in the workers and in Node.
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { catalogCheck, landSectionOf, OWN_LABELS, setValue } from '@/lib/dwg2gdb/infraNames';
import { defaultTenDoiTuong } from '@/lib/dwg2gdb/plan';
import { repairVietnamese } from '@/lib/text/repair';
import { auditNote, auditTopology, fixTopology, planningArea, topologyNotes, type TopologyAudit, type TopologyClass } from '@/lib/dwg2gdb/topology';
import { readCatalog, type GdbCatalog, type GdbClass, type GdbSource } from './catalog';
import type { ClassReport, Issue, Status, SubmissionReport } from './check';
import type { GdbValue } from './filegdb';
import { sameSr } from './normalize';
import { PLACE_CLASS, PLACE_FIELD, PLACE_FIELD_OLD } from './planPlace';
import { decodeShape, groupRings } from './shape';

const text = (v: unknown) => (v == null || v === '' ? null : String(v));

/** A feature read from a table, with its row (attributes, OBJECTID) along for writing it back. */
type RowFeature = GisFeature & { row?: Record<string, GdbValue>; declaredArea?: number | null };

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
      if (note && note.type === 'string' && !String(out[note.name] ?? '').trim() && !OWN_LABELS.has(old)) out[note.name] = old.slice(0, note.length || 250);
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
  if (!font && !renamed && !filled) return null;
  const p = kind ? out[kind.name] : null;
  return { row: out, phanLoai: typeof p === 'string' && p.trim() ? p.trim() : null, font, renamed };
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

function classFeatures(cls: GdbClass, keepRow: boolean): TopologyClass | null {
  const gField = cls.fields.find((f) => f.type === 'geometry');
  if (cls.error || !cls.geom || !gField?.geom || !cls.features) return null;
  const features: RowFeature[] = [];
  for (const { row, shape } of cls.features()) {
    if (!shape) continue;
    let s;
    try {
      s = decodeShape(shape, gField.geom);
    } catch {
      continue;
    }
    if (!s) continue;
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
      ...(keepRow ? { row } : {}),
      ...(areaField ? { declaredArea: typeof declared === 'number' ? declared : null } : {}),
    });
  }
  return { cls: cls.name, geom: cls.geom, features };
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

/**
 * The geodatabases of a HoSoGIS measured one by one; the planning boundary (RanhGioiQuyHoach_A, QuyHoach first) also
 * bounds the geodatabases that do not hold it. One note per geodatabase.
 */
export async function auditGdbs(gdbs: GdbSource[]): Promise<{ db: string; found: TopologyAudit[]; note: string; ms: number }[]> {
  const read = [];
  for (const g of gdbs) read.push({ db: g.name.replace(/\.gdb$/i, ''), classes: await readTopologyClasses(g) });
  const ranh = boundaryOf(read);
  return read
    .filter((r) => r.classes.some((c) => c.features.length))
    .map((r) => {
      const t0 = Date.now();
      const found = auditTopology(r.classes, ranh);
      for (const c of r.classes) {
        if (c.geom !== 'A') continue;
        const n = (c.features as RowFeature[]).filter(
          (f) => typeof f.declaredArea === 'number' && f.geometry.type === 'MultiPolygon' && areaDiffers(f.declaredArea, multiArea(f.geometry.coordinates)),
        ).length;
        if (!n) continue;
        let a = found.find((x) => x.cls === c.cls);
        if (!a) found.push((a = { cls: c.cls, overlaps: 0, overlapM2: 0, gaps: 0, outside: 0, duplicateLines: 0, shortEnds: 0, crossings: 0, slivers: 0, multipart: 0, jags: 0, failed: false }));
        a.areaMismatch = n;
      }
      return { db: r.db, found, note: auditNote(r.db, found), ms: Date.now() - t0 };
    });
}

// ---------------------------------------------------------------- the check of an uploaded HoSoGIS (/kiem-tra)

const nf = (n: number) => n.toLocaleString('vi-VN');

/** The findings of one class as issues of the report (warnings: the shapes are drawn, but not clean). */
export function topologyIssues(a: TopologyAudit): Issue[] {
  const hint =
    'Topology như ArcGIS/QGIS và hosoquyhoach.gis.vn kiểm tra: vùng cùng lớp không chồng nhau (từ 0,05 m²), lô đất không đè lên vùng mặt đường, không khe hở nhỏ (< 50 m² hoặc hẹp < 2 m), không vùng mảnh (rộng < 1 m) / mảnh vụn < 0,5 m², mỗi đối tượng một đa giác, đối tượng nằm trong ranh quy hoạch, đường cùng loại không trùng, đầu đường không hụt/thừa ≤ 1 m (lưới hạ tầng ≤ 2 m), tim đường cắt nhau phải tách nút, không đỉnh trùng < 1 cm / răng cưa 1–5 cm, dienTich khớp diện tích hình học. Nút "Chuẩn hóa TT16" tự sửa.';
  const w = (t: string): Issue => ({ level: 'warn', text: t, hint });
  return [
    a.areaMismatch ? { level: 'error' as const, text: `Topology: ${nf(a.areaMismatch)} vùng có dienTich khác diện tích hình học`, hint } : null,
    a.landOverRoad ? { level: 'error' as const, text: `Topology: ${nf(a.landOverRoad)} lô đất đè lên mặt đường (MangLuoiGiaoThong…_A)`, hint } : null,
    a.overlaps ? w(`Topology: ${nf(a.overlaps)} cặp vùng chồng nhau (${nf(Math.round(a.overlapM2 * 100) / 100)} m²)`) : null,
    a.gaps ? w(`Topology: ${nf(a.gaps)} khe hở nhỏ giữa các vùng`) : null,
    a.slivers ? w(`Topology: ${nf(a.slivers)} vùng mảnh / mảnh vụn < 0,5 m²`) : null,
    a.multipart ? w(`Topology: ${nf(a.multipart)} đa giác nhiều mảnh`) : null,
    a.outside ? w(`Topology: ${nf(a.outside)} đối tượng ra ngoài ranh quy hoạch`) : null,
    a.duplicateLines ? w(`Topology: ${nf(a.duplicateLines)} đường trùng nhau`) : null,
    a.shortEnds ? w(`Topology: ${nf(a.shortEnds)} đầu đường hụt/thừa`) : null,
    a.crossings ? w(`Topology: ${nf(a.crossings)} chỗ tim đường cắt nhau chưa tách nút`) : null,
    a.jags ? w(`Topology: ${nf(a.jags)} đỉnh trùng / răng cưa`) : null,
    a.uncoveredM2
      ? {
          level: 'info' as const,
          text: `Đất chưa phủ kín ranh quy hoạch: ${nf(Math.round(a.uncoveredM2 / 100) / 100)} ha chưa có vùng sử dụng đất`,
          hint: 'Phần trong ranh không có vùng ChucNangSuDungDat_A nào (thường là đất giao thông, mặt nước chưa tô trên bản vẽ). Không tự sửa được — bổ sung vùng đất cho phần còn thiếu để cân bằng đất khớp diện tích ranh.',
        }
      : null,
    a.failed ? { level: 'info' as const, text: 'Topology: không tính được phép hợp vùng của lớp (chưa kiểm khe hở)', hint } : null,
  ].filter((i): i is Issue => !!i);
}

const RANK: Record<Status, number> = { ok: 0, absent: 0, missing: 1, extra: 1, warn: 2, error: 3 };
const worse = (a: Status, b: Status): Status => (RANK[b] > RANK[a] ? b : a);

/**
 * The topology findings added to a report (in place, returned): issues on the classes, their status and their group's,
 * and the warning counts. `results` = auditGdbs of the same files.
 */
export function applyTopologyAudit(report: SubmissionReport, results: { db: string; found: TopologyAudit[] }[]): SubmissionReport {
  for (const g of report.gdbs) {
    const r = results.find((x) => x.db.toLowerCase() === g.fileName.replace(/\.gdb$/i, '').toLowerCase());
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

/**
 * The topology of the uploaded geodatabases fixed with the export's rules (`fixTopology`), the planning boundary of
 * QuyHoach bounding them all. Classes on another projection than the boundary are left as they are (they are
 * reprojected when written). Only the classes whose features change come back, as GeoJSON with every attribute.
 */
export function fixSourceTopology(
  sources: { key: string; name: string; database: string | null; catalog: GdbCatalog }[],
  o: { diaDiem?: string | null } = {},
): SourceTopologyFix {
  const read = sources.map((s) => {
    const classes = s.catalog.classes.map((c) => ({ meta: c, tc: classFeatures(c, true) })).filter((x): x is { meta: GdbClass; tc: TopologyClass } => !!x.tc);
    return { src: s, db: s.database ?? s.name.replace(/\.gdb$/i, ''), classes };
  });
  const ranh = boundaryOf(read.map((r) => ({ db: r.db, classes: r.classes.map((c) => c.tc) })));
  const ranhWkt =
    read.flatMap((r) => r.classes).find((c) => c.meta.name === 'RanhGioiQuyHoach_A' && c.tc.features.length)?.meta.wkt ?? null;
  const layers: FixedLayer[] = [];
  const overrides = new Map<string, Map<string, string>>();
  const notes: string[] = [];
  let named = 0;
  let renamed = 0;
  let repaired = 0;
  let located = 0;
  // The Mục of the land-use legend the uploaded land classes speak (no drawing colours here): a vote over their labels.
  const landSection = landSectionOf(
    read.flatMap((r) => r.classes.filter((c) => c.meta.name === 'ChucNangSuDungDat_A').flatMap((c) => c.tc.features.map((f) => labelOf(c.meta, (f as RowFeature).row)))),
  );
  for (const r of read) {
    const usable = r.classes.filter((c) => !ranhWkt || !c.meta.wkt || sameSr(c.meta.wkt, ranhWkt));
    if (!usable.some((c) => c.tc.features.length)) continue;
    // Attributes first (font errors, phanLoai as Phụ lục I): the topology rules compare phanLoai — two lines of one
    // network drawn over each other are a duplicate only once they carry the same name.
    // By row, not by feature: fixTopology may hand back a copy of a feature (an area put on the grid), its row along.
    const touched = new Set<RowFeature['row']>();
    for (const c of usable) {
      for (const f of c.tc.features as RowFeature[]) {
        const placed = fillPlace(c.meta, f.row, o.diaDiem);
        if (placed) {
          f.row = placed;
          touched.add(f.row);
          located++;
        }
        const fix = fixAttributes(c.meta, f.row, r.db, landSection);
        if (!fix) continue;
        f.row = fix.row;
        f.phanLoai = fix.phanLoai;
        touched.add(f.row);
        if (fix.font) repaired++;
        if (fix.renamed) renamed++;
      }
    }
    const before = new Map(usable.map((c) => [c.tc, c.tc.features.slice() as RowFeature[]]));
    // The planning area of QuyHoach for every geodatabase, as the check after writing measures them.
    const stats = fixTopology(
      usable.map((c) => c.tc),
      null,
      ranh,
    );
    for (const c of usable) {
      const was = before.get(c.tc)!;
      const now = c.tc.features as RowFeature[];
      const oid = c.meta.fields.find((f) => f.type === 'objectid')?.name;
      // tenDoiTuong is required (hosoquyhoach.gis.vn): an empty one gets the name of what the feature is.
      const nameField = c.meta.fields.find((f) => f.name.toLowerCase() === 'tendoituong' && f.type === 'string')?.name;
      const kindField = c.meta.fields.find((f) => f.name.toLowerCase() === 'phanloai' && f.type === 'string')?.name;
      const unnamed = (f: RowFeature) => !!nameField && !!f.row && !String(f.row[nameField] ?? '').trim();
      const changed = was.length !== now.length || now.some((f, k) => !sameShape(f.geometry, was[k]?.geometry) || unnamed(f) || touched.has(f.row));
      if (!changed) continue;
      const keep = c.meta.fields.filter((f) => f.type !== 'objectid' && f.type !== 'geometry' && !/^shape_(length|area)$/i.test(f.name));
      // A feature split by the fix (separate polygons, a road cut at a crossing) keeps its OBJECTID on its first piece;
      // the other pieces get new ones after the class's last.
      const used = new Set<GdbValue>();
      let next = was.reduce((m, f) => Math.max(m, oid && typeof f.row?.[oid] === 'number' ? (f.row[oid] as number) : 0), 0);
      const features = now
        .filter((f) => f.row)
        .map((f) => {
          const props: Record<string, GdbValue> = {};
          for (const fd of keep) {
            const v = f.row![fd.name] ?? null;
            props[fd.name] = v !== null && (fd.type === 'datetime' || fd.type === 'date') && typeof v === 'number' ? isoDate(v) : v;
            // The measures follow the shape as fixed.
            const n = fd.name.toLowerCase();
            if (n === 'dientich' && f.geometry.type === 'MultiPolygon') props[fd.name] = Math.round(multiArea(f.geometry.coordinates) * 1000) / 1000;
            if (n === 'chieudai' && f.geometry.type === 'MultiLineString') props[fd.name] = Math.round(lineLen(f.geometry.coordinates) * 100) / 100;
          }
          if (nameField && unnamed(f)) {
            const kind = kindField ? props[kindField] : null;
            props[nameField] = defaultTenDoiTuong({ db: r.db, cls: c.meta.name }, { phanLoai: typeof kind === 'string' ? kind : null });
            named++;
          }
          let id = oid ? f.row![oid] : undefined;
          if (oid) {
            if (used.has(id ?? null)) id = ++next;
            used.add(id ?? null);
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
    for (const n of topologyNotes(stats)) notes.push(`${r.db}: ${n}`);
    if (named) notes.push(`${r.db}: điền tenDoiTuong cho ${named} đối tượng chưa có tên (theo phanLoai / tên lớp)`);
    if (renamed) notes.push(`${r.db}: đổi phanLoai của ${renamed} đối tượng sang tên ký hiệu Phụ lục I (nhãn cũ chuyển sang ghiChu)`);
    if (repaired) notes.push(`${r.db}: sửa lỗi bảng mã font (TCVN3/VNI) ở ${repaired} đối tượng`);
    named = 0;
    renamed = 0;
    if (located) notes.push(`${r.db}: điền diaDiem (địa điểm quy hoạch) cho ${located} ranh quy hoạch`);
    repaired = 0;
    located = 0;
    const skipped = r.classes.length - usable.length;
    if (skipped) notes.push(`${r.db}: ${skipped} lớp khác hệ tọa độ với ranh quy hoạch — chưa sửa topology`);
  }
  return { layers, overrides, notes };
}
