// Topology of geodatabases read here (no GDAL), with the rules `fixTopology` applies while exporting:
//   - the check after writing (`auditGdbs`): what is left is what QGIS' "Topology Checker" / gdb-topology.py would find;
//   - the check of an uploaded HoSoGIS (/kiem-tra, `applyTopologyAudit` adds the findings to the report);
//   - the fix of "Chuẩn hóa TT16" (`fixSourceTopology`): the classes whose shapes change are handed to GDAL as GeoJSON
//     (same attributes, same OBJECTID) instead of the uploaded table.
// Pure (no DOM): runs in the workers and in Node.
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { auditNote, auditTopology, fixTopology, planningArea, topologyNotes, type TopologyAudit, type TopologyClass } from '@/lib/dwg2gdb/topology';
import { readCatalog, type GdbCatalog, type GdbClass, type GdbSource } from './catalog';
import type { ClassReport, Issue, Status, SubmissionReport } from './check';
import type { GdbValue } from './filegdb';
import { sameSr } from './normalize';
import { decodeShape, groupRings } from './shape';

const text = (v: unknown) => (v == null || v === '' ? null : String(v));

/** A feature read from a table, with its row (attributes, OBJECTID) along for writing it back. */
type RowFeature = GisFeature & { row?: Record<string, GdbValue> };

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
    if (geometry) features.push({ geometry, tenDoiTuong: text(row.tenDoiTuong), phanLoai: text(row.phanLoai), ghiChu: null, ...(keepRow ? { row } : {}) });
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
      return { db: r.db, found, note: auditNote(r.db, found), ms: Date.now() - t0 };
    });
}

// ---------------------------------------------------------------- the check of an uploaded HoSoGIS (/kiem-tra)

const nf = (n: number) => n.toLocaleString('vi-VN');

/** The findings of one class as issues of the report (warnings: the shapes are drawn, but not clean). */
export function topologyIssues(a: TopologyAudit): Issue[] {
  const hint = 'Topology như ArcGIS/QGIS kiểm tra: vùng cùng lớp không chồng nhau, không có khe hở nhỏ (< 50 m² hoặc hẹp < 2 m), đối tượng nằm trong ranh quy hoạch, đường cùng loại không trùng nhau, đầu đường không hụt/thừa ≤ 1 m. Nút "Chuẩn hóa TT16" tự sửa.';
  const w = (t: string): Issue => ({ level: 'warn', text: t, hint });
  return [
    a.overlaps ? w(`Topology: ${nf(a.overlaps)} cặp vùng chồng nhau (${nf(Math.round(a.overlapM2))} m²)`) : null,
    a.gaps ? w(`Topology: ${nf(a.gaps)} khe hở nhỏ giữa các vùng`) : null,
    a.outside ? w(`Topology: ${nf(a.outside)} đối tượng ra ngoài ranh quy hoạch`) : null,
    a.duplicateLines ? w(`Topology: ${nf(a.duplicateLines)} đường trùng nhau`) : null,
    a.shortEnds ? w(`Topology: ${nf(a.shortEnds)} đầu đường hụt/thừa ≤ 1 m`) : null,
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
      if (!a) return false;
      const issues = topologyIssues(a).filter((i) => !c.issues.some((x) => x.text === i.text));
      if (!issues.length) return false;
      c.issues.push(...issues);
      if (issues.some((i) => i.level === 'warn')) c.status = worse(c.status, 'warn');
      g.counts.warnings += issues.filter((i) => i.level === 'warn').length;
      return true;
    };
    for (const d of g.datasets) if (d.classes.map(apply).some(Boolean)) d.status = worse(d.status, 'warn');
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
export function fixSourceTopology(sources: { key: string; name: string; database: string | null; catalog: GdbCatalog }[]): SourceTopologyFix {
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
  for (const r of read) {
    const usable = r.classes.filter((c) => !ranhWkt || !c.meta.wkt || sameSr(c.meta.wkt, ranhWkt));
    if (!usable.some((c) => c.tc.features.length)) continue;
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
      const changed = was.length !== now.length || now.some((f, k) => !sameShape(f.geometry, was[k]?.geometry));
      if (!changed) continue;
      const oid = c.meta.fields.find((f) => f.type === 'objectid')?.name;
      const keep = c.meta.fields.filter((f) => f.type !== 'objectid' && f.type !== 'geometry' && !/^shape_(length|area)$/i.test(f.name));
      const features = now
        .filter((f) => f.row)
        .map((f) => {
          const props: Record<string, GdbValue> = {};
          for (const fd of keep) {
            const v = f.row![fd.name] ?? null;
            props[fd.name] = v !== null && (fd.type === 'datetime' || fd.type === 'date') && typeof v === 'number' ? isoDate(v) : v;
          }
          return { type: 'Feature', id: oid ? f.row![oid] : undefined, properties: props, geometry: f.geometry };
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
    const skipped = r.classes.length - usable.length;
    if (skipped) notes.push(`${r.db}: ${skipped} lớp khác hệ tọa độ với ranh quy hoạch — chưa sửa topology`);
  }
  return { layers, overrides, notes };
}
