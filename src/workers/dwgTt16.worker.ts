/// <reference lib="webworker" />
// "Bóc tách DWG → CSDL TT16" off the main thread: reads the drawings of a planning folder (DWG via libredwg-web,
// DXF) with their xrefs, analyses them (src/lib/dwg2gdb), previews one drawing on the map, and exports HoSoGIS.zip:
// features → GeoJSON → GDAL stage 1 → "Chuẩn hóa TT16" → check. Nothing leaves the browser.
import { proposedMarkers } from '@/lib/dwg2gdb/markers';
import { tt16Wkt } from '@/lib/gdb/tt16Schema';
import { parseDwg, parseDxf } from '@/lib/cad';
import { releaseLibreDwg } from '@/lib/cad/dwg';
import type { CadDocument, CadEntity, CrsOptions, Vec2 } from '@/lib/cad/types';
import {
  analysisRows,
  analyzeDrawings,
  BOUNDARY_LAYER,
  colorContexts,
  previewHandle,
  buildFeatures,
  coverageReport,
  outputDatabases,
  outputView,
  type ClassData,
  type SourceRef,
  drawingTexts,
  facilitySites,
  guessesInProvince,
  loadFolder,
  buildQgs,
  cadLayerData,
  cadOutputView,
  cadSource,
  cadSourceDocument,
  CAD_EDIT_PREFIX,
  CAD_VIEW,
  cleanProjectName,
  planCadGpkg,
  planStage1,
  findPlanTitle,
  planUnitFromTitle,
  projectNameFromTexts,
  provinceFromTexts,
  summaryDocument,

  type CoverageReport,
  type DbName,
  type DrawingInfo,
  type FacilitySites,
  type FolderFile,
  type LayerRow,
  type MappingEntry,
  type ReassignEntry,
  type ParsedDrawing,
  type RoleId,
} from '@/lib/dwg2gdb';
import { toDxf } from '@/lib/export/dxf';
import JSZip from 'jszip';
import { collectGdbs, readCatalog, runCheck, type SubmissionReport } from '@/lib/gdb';
import { executePlan, planNormalization, type NormalizeSource } from '@/lib/gdb/normalize';
import { locateVn2000, type Vn2000Guess } from '@/lib/geo/search';
import { transformDocument } from '@/lib/geo/transform';
import { fixGdalOutput } from '@/lib/gdb/gdalFix';
import { loadSvgLibrary } from '@/lib/dwg2gdb/qgisSvg';
import { checkWrittenGeometry, datasetKey, gdal, gdalFailure, gdbZipFile, nextPrefix, openAll, outputEntries, schemaFiles, zipEntries } from './gdalRuntime';

declare const self: DedicatedWorkerGlobalScope;

export type DwgTt16Request =
  /** `run` = how many folders the page has opened: part of the drawings' ids, so nothing kept for an earlier dossier
   *  (removed objects, Đổi lớp, the preview asked for) can match a drawing of this one. */
  | { type: 'load'; run: number; files: { path: string; file: File }[] }
  | { type: 'preview'; drawingId: string; crs: CrsOptions; layers: string[] | null }
  /** Read the hatch colours against another Mục of Phụ lục I (null: colours off): the rows are made again. */
  | { type: 'section'; section: number | null }
  /** What one geodatabase will get with this mapping ("Biên tập"), in WGS84. */
  | { type: 'output'; db: string; drawings: string[]; mapping: [string, MappingEntry][]; crs: CrsOptions; projectTitle: string | null; roles: Record<string, RoleId>; dbs: Record<string, DbName>; reassign: [string, ReassignEntry][]; tag?: string }
  /** Which CAD objects inside the planning area do not reach the geodatabases with this mapping. */
  | { type: 'coverage'; drawings: string[]; mapping: [string, MappingEntry][]; roles: Record<string, RoleId>; dbs: Record<string, DbName>; reassign: [string, ReassignEntry][]; projectTitle: string | null; excluded: Record<string, number[]> }
  | {
      type: 'export';
      drawings: string[];
      mapping: [string, MappingEntry][];
      lon0: number;
      zone: 3 | 6;
      place: string | null;
      maHoSoQH: string;
      maThongTinQH: string;
      /** "Địa điểm quy hoạch" (diaDiem of the planning boundary). */
      diaDiem: string;
      createMissing: boolean;
      sourceInGhiChu: boolean;
      /** Propose the boundary markers of MocGioi.gdb (markers.ts). */
      markers: boolean;
      provinceCode: string | null;
      /** Planning title for the QGIS project. */
      projectTitle: string | null;
      /** Also write the summary drawing (DXF): the mapped CAD objects + texts, by TT16 class / phanLoai. */
      dxf: boolean;
      /** Map kind of each drawing as set by the user (prefix HT / QH of the texts' layers). */
      roles: Record<string, RoleId>;
      /** Geodatabase the user chose for a drawing instead of the one its map kind feeds (prefix HT / QH of the CAD layers). */
      dbs: Record<string, DbName>;
      /** Objects the user sent to another class one by one ("Đổi lớp" in Biên tập). */
      reassign: [string, ReassignEntry][];
      /** Add the QGIS project <projectName>.qgz (tệp tổng hợp) to HoSoGIS. */
      qgz: boolean;
      /** With the .qgz: the CAD drawing (lines with their widths, symbols, texts) as <projectName>.gpkg + a group "Bản vẽ CAD". */
      cad: boolean;
      projectName: string;
      /** Objects the user removed on the map (drawing id → entity indexes): left out of every output. */
      excluded: Record<string, number[]>;
    };

/** What was being done when it failed: each has its own waiting sign on the page. */
type During = 'load' | 'section' | 'preview' | 'output' | 'coverage' | 'export';
export type DwgTt16Response =
  | { type: 'progress'; stage: string; done: number; total: number }
  | {
      type: 'loaded';
      drawings: DrawingInfo[];
      rows: LayerRow[];
      /** Mục of Phụ lục I the hatch colours are read against, and why. */
      section: number | null;
      sectionWhy: string;
      /** Names of schools, markets, offices… and the areas round them (list "Lô nghi sai loại"). */
      facilities: FacilitySites;
      boundary: Vec2[] | null;
      boundaryArea: number;
      unused: FolderFile[];
      missingXrefs: string[];
      failed: string[];
      /** VN-2000 KTTs that place the planning area inside the province using them (named province first). */
      guesses: Vn2000Guess[];
      /** Current province named in the title blocks ("TỈNH VĨNH LONG"), if any. */
      provinceId: string | null;
      /** Project name from the title blocks ("QHC_XaLongHiep"), if found. */
      projectName: string | null;
      /** Planning title ("QUY HOẠCH CHUNG XÃ LONG HIỆP…"), if found. */
      projectTitle: string | null;
      ms: number;
    }
  | { type: 'preview'; drawingId: string; doc: CadDocument; truncated: boolean }
  | { type: 'rows'; rows: LayerRow[]; section: number | null; sectionWhy: string; facilities: FacilitySites }
  | { type: 'output'; db: string; doc: CadDocument; refs: SourceRef[][][]; dbs: { db: string; count: number }[]; /** Echo of the request's tag: tells the page which state of its edits this view was made for. */ tag?: string }
  | { type: 'coverage'; report: CoverageReport; /** What each class will get (after duplicates and the user's reassignments). */ classes: { target: string; count: number }[] }
  | {
      type: 'done';
      zip: Blob;
      fileName: string;
      /** Summary drawing (DXF, UTF-8), when asked. */
      dxf: { blob: Blob; fileName: string; layers: number; entities: number } | null;
      notes: string[];
      report: SubmissionReport;
      classes: { target: string; count: number }[];
      ms: number;
    }
  | { type: 'error'; during: During; message: string };

const post = (m: DwgTt16Response) => self.postMessage(m);

let parsed: ParsedDrawing[] = [];
let analysis: ReturnType<typeof analyzeDrawings> | null = null;

/** The row keys of the areas follow the colour groups, so this is made again with the rows. */
function facilities(): FacilitySites {
  const colors = colorContexts(analysis!);
  return facilitySites(parsed.map((p) => ({ id: p.id, doc: p.doc, inside: analysis!.inside.get(p.id)!, color: colors.get(p.id) })));
}

async function load(files: { path: string; file: File }[], run: number) {
  const t0 = performance.now();
  const wasmBaseUrl = `${self.location.origin}/wasm`;
  const input = files.map(({ path, file }, i) => ({
    id: `f${run}-${i}`,
    name: path.replace(/^.*\//, ''),
    path,
    size: file.size,
    read: () => file.arrayBuffer(),
  }));
  parsed = [];
  analysis = null;
  const folder = await loadFolder(
    input,
    (f, data) => (/\.dxf$/i.test(f.name) ? parseDxf(data, { wasmBaseUrl }) : parseDwg(data, { wasmBaseUrl })),
    (done, total, name) => post({ type: 'progress', stage: name ? `Đọc ${name}` : 'Đã đọc xong', done, total }),
  );
  // The drawings are read: free the DWG reader's memory for the GDAL step (see releaseLibreDwg).
  releaseLibreDwg();
  if (!folder.drawings.length)
    throw new Error(folder.failed.length ? `Không đọc được bản vẽ nào. ${folder.failed.join(' · ')}` : 'Không có bản vẽ DWG/DXF nào trong thư mục.');
  post({ type: 'progress', stage: 'Phân tích layer và ranh quy hoạch', done: 0, total: 1 });
  parsed = folder.drawings;
  analysis = analyzeDrawings(parsed);
  const b = analysis.boundary;
  let guesses: Vn2000Guess[] = [];
  const at: Vec2 | null = b
    ? [(Math.min(...b.ring.map((p) => p[0])) + Math.max(...b.ring.map((p) => p[0]))) / 2, (Math.min(...b.ring.map((p) => p[1])) + Math.max(...b.ring.map((p) => p[1]))) / 2]
    : (() => {
        const d = analysis!.drawings.find((x) => x.included) ?? analysis!.drawings[0];
        return d ? [(d.bbox[0][0] + d.bbox[1][0]) / 2, (d.bbox[0][1] + d.bbox[1][1]) / 2] : null;
      })();
  // The province named in the main drawings' title blocks settles which KTT fits.
  // Title-block files nobody references come after the maps: only used when the maps say nothing (hồ sơ Bình Phú).
  const mainTexts = [...parsed.filter((p) => !p.owner).flatMap((p) => drawingTexts(p.doc)), ...folder.frameTexts];
  const province = provinceFromTexts(mainTexts);
  const projectTitle = findPlanTitle(mainTexts);
  if (at) guesses = guessesInProvince(locateVn2000(at[1], at[0]), province, mainTexts);
  post({
    type: 'loaded',
    drawings: analysis.drawings,
    rows: analysis.rows,
    section: analysis.section,
    sectionWhy: analysis.sectionWhy,
    facilities: facilities(),
    boundary: b?.ring ?? null,
    boundaryArea: b?.area ?? 0,
    unused: folder.unused,
    missingXrefs: folder.missingXrefs,
    failed: folder.failed,
    guesses,
    provinceId: province?.id ?? null,
    projectName: projectNameFromTexts(mainTexts),
    projectTitle,
    ms: performance.now() - t0,
  });
}

/** Drawings this big are previewed with the requested layers only. */
const PREVIEW_LIMIT = 200_000;

function preview(drawingId: string, crs: CrsOptions, layers: string[] | null) {
  const p = parsed.find((d) => d.id === drawingId);
  const flags = analysis?.inside.get(drawingId);
  if (!p || !flags) throw new Error('Bản vẽ không còn trong bộ nhớ — hãy mở lại thư mục.');
  let inside = 0;
  for (const f of flags) inside += f;
  const keep = layers && inside > PREVIEW_LIMIT ? new Set(layers) : null;
  // handle = e<index in the drawing>: the page excludes objects by it (previewHandle / previewIndex).
  const entities: CadEntity[] = [];
  p.doc.entities.forEach((e, i) => {
    if (flags[i] && (!keep || keep.has(e.layer))) entities.push({ ...e, handle: previewHandle(i) });
  });
  const ring = analysis!.boundary?.ring;
  if (ring) entities.push({ kind: 'polyline', layer: BOUNDARY_LAYER, color: '#ef4444', points: ring, closed: true, width: 0 });
  const used = new Set(entities.map((e) => e.layer));
  const doc: CadDocument = {
    ...p.doc,
    entities,
    layers: [...p.doc.layers.filter((l) => used.has(l.name)), ...(ring ? [{ name: BOUNDARY_LAYER, color: '#ef4444', visible: true, style: { width: 2.5 } }] : [])],
    xrefs: undefined,
  };
  post({ type: 'preview', drawingId, doc: transformDocument(doc, crs), truncated: !!keep });
}

/** Another Mục: the rows split by colour group are made again, what was built for the edit view is dropped. */
function changeSection(section: number | null) {
  if (!analysis) throw new Error('Chưa đọc thư mục bản vẽ.');
  analysis = { ...analysis, section, sectionWhy: section === null ? 'Không dùng màu' : 'Bạn đã chọn' };
  analysis.rows = analysisRows(parsed, analysis);
  outputCache = null;
  post({ type: 'rows', rows: analysis.rows, section, sectionWhy: analysis.sectionWhy, facilities: facilities() });
}

/** Last features built for the edit view, reused while only the geodatabase shown changes. */
let outputCache: { key: string; classes: ClassData[] } | null = null;

function output(req: Extract<DwgTt16Request, { type: 'output' }>) {
  if (!analysis) throw new Error('Chưa đọc thư mục bản vẽ.');
  const key = JSON.stringify([req.drawings, req.mapping, req.projectTitle, req.reassign]);
  if (outputCache?.key !== key) {
    const ids = new Set(req.drawings);
    const colors = colorContexts(analysis);
    // Every object inside the boundary, the removed ones too: the page draws those as ghosts (featureKept).
    const built = buildFeatures(
      parsed.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: p.name, doc: p.doc, inside: analysis!.inside.get(p.id)!, color: colors.get(p.id) })),
      new Map(req.mapping),
      { boundary: analysis.boundary?.ring ?? null, sourceInGhiChu: false, planUnit: planUnitFromTitle(req.projectTitle), reassign: new Map(req.reassign) },
    );
    outputCache = { key, classes: built.classes };
  }
  // The CAD drawing of the QGIS project is one more "geodatabase" of the edit view; its count is known once it was built.
  const dbs = (cadCount: number) => [...outputDatabases(outputCache!.classes), { db: CAD_VIEW, count: cadCount }];
  if (req.db === CAD_VIEW) {
    const ids = new Set(req.drawings);
    const colors = colorContexts(analysis);
    const src = cadSource(
      parsed.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: p.name, doc: p.doc, inside: analysis!.inside.get(p.id)!, color: colors.get(p.id), role: req.roles[p.id] ?? 'other', db: req.dbs[p.id] })),
      new Map(req.mapping),
      analysis.boundary?.ring ?? null,
      new Map(req.reassign),
    );
    const { doc, refs } = cadOutputView(src);
    cadCount = doc.entities.length;
    post({ type: 'output', db: req.db, doc: transformDocument(doc, req.crs), refs, dbs: dbs(cadCount), tag: req.tag });
    return;
  }
  const { doc, refs } = outputView(outputCache.classes, req.db);
  post({ type: 'output', db: req.db, doc: transformDocument(doc, req.crs), refs, dbs: dbs(cadCount), tag: req.tag });
}

function coverage(req: Extract<DwgTt16Request, { type: 'coverage' }>) {
  if (!analysis) throw new Error('Chưa đọc thư mục bản vẽ.');
  const ids = new Set(req.drawings);
  const colors = colorContexts(analysis);
  const inputs = parsed
    .filter((p) => ids.has(p.id))
    .map((p) => {
      const flags = analysis!.inside.get(p.id)!.slice();
      for (const i of req.excluded[p.id] ?? []) if (i >= 0 && i < flags.length) flags[i] = 0;
      return { id: p.id, name: p.name, doc: p.doc, inside: flags, color: colors.get(p.id), role: req.roles[p.id] ?? ('other' as RoleId) };
    });
  const mapping = new Map(req.mapping);
  const reassign = new Map(req.reassign);
  const built = buildFeatures(inputs, mapping, { boundary: analysis.boundary?.ring ?? null, sourceInGhiChu: false, planUnit: planUnitFromTitle(req.projectTitle), reassign });
  post({ type: 'coverage', report: coverageReport(inputs, mapping, built.classes, reassign), classes: built.classes.map((c) => ({ target: c.target, count: c.features.length })) });
}

/** Number of objects of the CAD view the last time it was built (-1: not yet). */
let cadCount = -1;

async function exportHoSoGis(req: Extract<DwgTt16Request, { type: 'export' }>) {
  const t0 = performance.now();
  if (!analysis) throw new Error('Chưa đọc thư mục bản vẽ.');
  post({ type: 'progress', stage: 'Bóc tách đối tượng', done: 0, total: 1 });
  const ids = new Set(req.drawings);
  const colors = colorContexts(analysis);
  /** Inside-the-boundary flags without the objects removed on the map. */
  const insideOf = (id: string) => {
    const flags = analysis!.inside.get(id)!;
    const out = req.excluded[id];
    if (!out?.length) return flags;
    const copy = flags.slice();
    for (const i of out) if (i >= 0 && i < copy.length) copy[i] = 0;
    return copy;
  };
  const built = buildFeatures(
    parsed.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: p.name, doc: p.doc, inside: insideOf(p.id), color: colors.get(p.id) })),
    new Map(req.mapping),
    { boundary: analysis.boundary?.ring ?? null, sourceInGhiChu: req.sourceInGhiChu, planUnit: planUnitFromTitle(req.projectTitle), reassign: new Map(req.reassign) },
  );
  if (!built.classes.length) throw new Error('Chưa có layer nào được ghép vào lớp dữ liệu.');
  if (req.markers) {
    const moc = proposedMarkers(built.classes);
    built.classes.push(...moc);
    built.notes.push(
      moc.length
        ? `MocGioi: ${moc[0].features.length.toLocaleString('vi-VN')} mốc giới dự kiến tại chỗ ranh quy hoạch đổi hướng — nên xem lại trước khi nộp`
        : 'MocGioi: không tạo mốc dự kiến (bản vẽ đã có mốc giới, hoặc chưa có ranh quy hoạch)',
    );
  }

  // Summary drawing: the same objects as drawn in CAD (hatch patterns, colours, widths) + the texts.
  let dxf: Extract<DwgTt16Response, { type: 'done' }>['dxf'] = null;
  const wantCad = req.qgz && req.cad;
  const used = () =>
    parsed
      .filter((p) => ids.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, doc: p.doc, inside: insideOf(p.id), color: colors.get(p.id), role: req.roles[p.id] ?? 'other', db: req.dbs[p.id], removed: new Set(req.excluded[p.id] ?? []) }));
  const doc = req.dxf ? summaryDocument(used(), new Map(req.mapping), { boundary: analysis.boundary?.ring ?? null, texts: true, reassign: new Map(req.reassign) }) : null;
  if (doc) {
    post({ type: 'progress', stage: 'Ghi bản vẽ tổng hợp (.dxf)', done: 0, total: 1 });
    const text = toDxf(doc, { units: 'm', layers: doc.layers.map((l) => l.name) });
    dxf = { blob: new Blob([text], { type: 'application/dxf' }), fileName: 'BanVeTongHop.dxf', layers: doc.layers.length, entities: doc.entities.length };
  }

  // What the map's "Biên tập" view cached is not needed while writing: more room for GDAL.
  outputCache = null;
  post({ type: 'progress', stage: 'Tải thư viện GDAL (lần đầu khoảng 40 MB)', done: 0, total: 1 });
  const Gdal = await gdal();

  // Stage 1: GeoJSON → <CSDL>.gdb with the classes that have data.
  const s1 = planStage1(built.classes, tt16Wkt(req.lon0, req.zone), { planUnit: planUnitFromTitle(req.projectTitle), provinceCode: req.provinceCode, diaDiem: req.diaDiem, title: req.projectTitle });
  const o1 = await openAll(
    Gdal,
    s1.inputs.map((i) => new File([i.json], i.fileName, { type: 'application/geo+json' })),
  );
  const p1 = nextPrefix('a');
  try {
    await executePlan(Gdal, new Map(o1.datasets.map((d) => [d.path.replace(/^.*\//, '').replace(/\.geojson$/i, ''), d])), s1, p1, (done, total, label) =>
      post({ type: 'progress', stage: label ? `Ghi ${label}` : 'Hoàn tất ghi', done, total }),
    );
  } catch (e) {
    throw gdalFailure(e);
  } finally {
    for (const d of o1.datasets) await Gdal.close(d).catch(() => {});
  }

  // Stage 2: "Chuẩn hóa TT16" — every required group / class, the 6 fields, codes, maDoiTuong, missing databases.
  post({ type: 'progress', stage: 'Chuẩn hóa theo Thông tư 16', done: 0, total: 1 });
  const stage1 = await outputEntries(Gdal, p1, (rel) => rel);
  const { gdbs } = collectGdbs(stage1);
  const zips: File[] = [];
  const sources: NormalizeSource[] = [];
  for (let i = 0; i < gdbs.length; i++) {
    zips.push(await gdbZipFile(`s${i}`, gdbs[i].name, gdbs[i].files));
    sources.push({ key: `s${i}`, name: gdbs[i].name, database: gdbs[i].name.replace(/\.gdb$/i, ''), catalog: await readCatalog(gdbs[i]) });
  }
  const plan = planNormalization(sources, { maHoSoQH: req.maHoSoQH, maThongTinQH: req.maThongTinQH, diaDiem: req.diaDiem, createMissingDatabases: req.createMissing });
  const o2 = await openAll(Gdal, [...zips, ...(await schemaFiles(plan.schemas))], ['vsizip']);
  const p2 = nextPrefix('b');
  try {
    await executePlan(Gdal, new Map(o2.datasets.map((d) => [datasetKey(d.path), d])), plan, p2, (done, total, label) =>
      post({ type: 'progress', stage: label ? `Chuẩn hóa ${label}` : 'Hoàn tất', done, total }),
    );
  } catch (e) {
    throw gdalFailure(e);
  } finally {
    for (const d of o2.datasets) await Gdal.close(d).catch(() => {});
  }

  post({ type: 'progress', stage: 'Đóng gói và kiểm tra HoSoGIS', done: 0, total: 1 });
  const out: { path: string; bytes: Uint8Array; read: () => Promise<Uint8Array> }[] = fixGdalOutput(await outputEntries(Gdal, p2, (rel) => `HoSoGIS/${rel}`));
  post({ type: 'progress', stage: 'Kiểm lại hình học và topology sau khi ghi', done: 0, total: 1 });
  const geometryNotes = await checkWrittenGeometry(Gdal, out);
  // "Bản vẽ CAD": the summary drawing as <projectName>.gpkg (the project draws it like AutoCAD). Not needed for the geodatabases,
  // so a failure only leaves it out.
  let cad: { counts: Record<'lines' | 'areas' | 'texts' | 'points', number>; patternColors: string[] } | undefined;
  let cadNote = '';
  let cadThinned = '';
  const cadFile = cleanProjectName(req.projectName);
  if (wantCad) {
    post({ type: 'progress', stage: `Ghi bản vẽ CAD (${cadFile}.gpkg)`, done: 0, total: 1 });
    // The CAD drawing has its own list of removed objects (Biên tập → "Bản vẽ CAD"), apart from the geodatabases'.
    const rawInside = used().map((u) => ({ ...u, inside: analysis!.inside.get(u.id)!, removed: new Set(req.excluded[`${CAD_EDIT_PREFIX}${u.id}`] ?? []) }));
    const data = cadLayerData(cadSourceDocument(rawInside, new Map(req.mapping), analysis.boundary?.ring ?? null, new Map(req.reassign)));
    const plan = planCadGpkg(data, tt16Wkt(req.lon0, req.zone), cadFile);
    if (plan.steps.length) {
      const pc = nextPrefix('c');
      try {
        const oc = await openAll(
          Gdal,
          plan.inputs.map((i) => new File([i.json], i.fileName, { type: 'application/geo+json' })),
        );
        try {
          await executePlan(Gdal, new Map(oc.datasets.map((d) => [d.path.replace(/^.*\//, '').replace(/\.geojson$/i, ''), d])), plan, pc, (done, total, label) =>
            post({ type: 'progress', stage: label ? `Ghi ${label}` : 'Hoàn tất ghi bản vẽ CAD', done, total }),
          );
        } finally {
          for (const d of oc.datasets) await Gdal.close(d).catch(() => {});
        }
        const gp = (await outputEntries(Gdal, pc, (rel) => `HoSoGIS/${rel}`)).filter((e) => /\.gpkg$/i.test(e.path));
        if (gp.length) {
          out.push(...gp);
          cad = { counts: data.counts, patternColors: data.patternColors };
          cadThinned = data.thinned.map((t) => `${t.layer} (${t.dropped.toLocaleString('vi-VN')})`).join(', ');
          cadNote = `Bản vẽ CAD trong .qgz: ${data.counts.lines.toLocaleString('vi-VN')} đường, ${data.counts.areas.toLocaleString('vi-VN')} vùng, ${data.counts.texts.toLocaleString('vi-VN')} chữ (tệp ${cadFile}.gpkg cạnh các geodatabase)${cadThinned ? `; bỏ bớt các nét ký hiệu nhỏ nhất của: ${cadThinned}` : ''}`;
        }
      } catch (e) {
        cadNote = `Không ghi được ${cadFile}.gpkg (${gdalFailure(e).message}) — tệp .qgz không có nhóm Bản vẽ CAD`;
      }
    }
  }
  // Tệp tổng hợp: QGIS project next to the geodatabases.
  let qgzName: string | null = null;
  let svgCount = 0;
  if (req.qgz) {
    const name = cleanProjectName(req.projectName);
    const ring = analysis.boundary?.ring;
    const pts = ring ?? built.classes.flatMap((c) => c.features.slice(0, 200).flatMap((f) => (f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.flat() : f.geometry.coordinates.flat(2))));
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    const pad = 200;
    // SVG symbols of Phụ lục I for the hatches / points, embedded in the project (none found: the plain symbols).
    const svg = await loadSvgLibrary(built.classes, self.location.origin);
    svgCount = svg?.files.size ?? 0;
    const qgs = buildQgs({
      name,
      cad,
      svg: svg ?? undefined,
      title: req.projectTitle || name,
      classes: built.classes,
      lon0: req.lon0,
      zone: req.zone,
      extent: [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad],
    });
    const z = new JSZip();
    z.file(`${name}.qgs`, qgs);
    const bytes = await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    qgzName = `${name}.qgz`;
    out.push({ path: `HoSoGIS/${qgzName}`, bytes, read: async () => bytes });
  }
  const zip = await zipEntries(out);
  const report = await runCheck(out, undefined, { provinceCode: req.provinceCode });
  post({
    type: 'done',
    zip,
    fileName: 'HoSoGIS.zip',
    dxf,
    notes: [...built.notes, ...plan.notes, ...geometryNotes, ...(cadNote ? [cadNote] : []), ...(qgzName
        ? [
            `Tạo tệp tổng hợp ${qgzName} (QGIS): các lớp tô màu theo phân loại như bản vẽ, nhãn theo tên đối tượng${svgCount ? `, nhúng ${svgCount} ký hiệu SVG của Thông tư 16` : ''}`,
          ]
        : [])],
    report,
    classes: built.classes.map((c) => ({ target: c.target, count: c.features.length })),
    ms: performance.now() - t0,
  });
}

self.onmessage = (ev: MessageEvent<DwgTt16Request>) => {
  const m = ev.data;
  const fail = (during: During) => (e: unknown) =>
    post({ type: 'error', during, message: e instanceof Error ? e.message : String(e) });
  if (m.type === 'load') load(m.files, m.run).catch(fail('load'));
  else if (m.type === 'preview') {
    try {
      preview(m.drawingId, m.crs, m.layers);
    } catch (e) {
      fail('preview')(e);
    }
  } else if (m.type === 'section') {
    try {
      changeSection(m.section);
    } catch (e) {
      fail('section')(e);
    }
  } else if (m.type === 'output') {
    try {
      output(m);
    } catch (e) {
      fail('output')(e);
    }
  } else if (m.type === 'coverage') {
    try {
      coverage(m);
    } catch (e) {
      fail('coverage')(e);
    }
  } else exportHoSoGis(m).catch(fail('export'));
};
