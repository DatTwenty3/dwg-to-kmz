/// <reference lib="webworker" />
// "Chuẩn hóa TT16" off the main thread: GDAL (gdalRuntime.ts) rebuilds the uploaded geodatabases following the
// plan of src/lib/gdb/normalize.ts, then the result is zipped as HoSoGIS.zip (HoSoGIS/<CSDL>.gdb/… + the folder's other files) and checked
// again. Nothing leaves the browser.
import { collectGdbs, pickedEntries, readCatalog, runCheck, type GdbCatalog, type SubmissionReport } from '@/lib/gdb';
import { executePlan, planNormalization, type NormalizeOptions, type NormalizeSource } from '@/lib/gdb/normalize';
import type { UnreadableClass } from '@/lib/gdb/unreadable';
import { carriedEntries, carryFiles } from '@/lib/gdb/carry';
import { compareGdbs, type Comparison } from '@/lib/gdb/compare';
import { fixGdalOutput } from '@/lib/gdb/gdalFix';
import { fixSourceTopology } from '@/lib/gdb/topologyCheck';
import { checkWrittenGeometry, datasetKey, gdal, gdalFailure, gdbZipFile, geojsonZipFile, nextPrefix, openAll, outputEntries, schemaFiles, zipEntries } from './gdalRuntime';

declare const self: DedicatedWorkerGlobalScope;

export type NormalizeRequest = {
  files: { path: string; file: File }[];
  options: NormalizeOptions;
  /** Geodatabase folder (report `dir`) → TT16 database found by the check. */
  databases: Record<string, string | null>;
  /** Which land use stays where two cover one region (twinKey → phanLoai). */
  keep: Record<string, string>;
  /** Province code for the check of the result. */
  provinceCode: string | null;
};
export type NormalizeResponse =
  | { type: 'progress'; stage: string; done: number; total: number }
  | { type: 'done'; zip: Blob; fileName: string; notes: string[]; /** Classes of the upload that are not in the result. */ unreadable: UnreadableClass[]; report: SubmissionReport; /** What changed, counted against the upload. */ changes: Comparison | null; outputs: string[]; ms: number }
  | { type: 'error'; message: string };

const post = (m: NormalizeResponse) => self.postMessage(m);

async function normalize(req: NormalizeRequest) {
  const t0 = performance.now();
  // 1. Files → geodatabase folders.
  const { entries } = await pickedEntries(req.files);
  const { gdbs } = collectGdbs(entries);
  if (!gdbs.length) throw new Error('Không có geodatabase nào để chuẩn hóa.');

  // 2. One stored zip per geodatabase (GDAL reads it through /vsizip/) + its catalog for the plan.
  post({ type: 'progress', stage: 'Chuẩn bị dữ liệu', done: 0, total: 1 });
  const zips: File[] = [];
  const sources: NormalizeSource[] = [];
  for (let i = 0; i < gdbs.length; i++) {
    const g = gdbs[i];
    zips.push(await gdbZipFile(`s${i}`, g.name, g.files));
    sources.push({ key: `s${i}`, name: g.name, database: req.databases[g.dir] ?? null, catalog: await readCatalog(g) });
  }
  // Topology fixed with the export's rules before writing: the classes whose shapes change are read from GeoJSON.
  post({ type: 'progress', stage: 'Rà soát và sửa topology', done: 0, total: 1 });
  const topo = fixSourceTopology(sources, { diaDiem: req.options.diaDiem, keep: req.keep, onClass: (label, done, total) => post({ type: 'progress', stage: `Sửa topology ${label}`, done, total }) });
  for (const s of sources) {
    s.topology = topo.overrides.get(s.key);
    s.added = topo.added.get(s.key);
  }
  const topoFiles = await Promise.all(topo.layers.map((l) => geojsonZipFile(l.fileName, l.json)));
  const plan = planNormalization(sources, req.options);

  // 3. GDAL.
  post({ type: 'progress', stage: 'Tải thư viện GDAL (lần đầu khoảng 40 MB)', done: 0, total: 1 });
  const Gdal = await gdal();
  const opened = await openAll(Gdal, [...zips, ...topoFiles, ...(await schemaFiles(plan.schemas))], ['vsizip']);
  const datasets = new Map(opened.datasets.map((d) => [datasetKey(d.path), d]));
  const prefix = nextPrefix();
  try {
    await executePlan(Gdal, datasets, plan, prefix, (done, total, label) =>
      post({ type: 'progress', stage: label ? `Ghi ${label}` : 'Hoàn tất ghi', done, total }),
    );
  } catch (e) {
    throw gdalFailure(e);
  } finally {
    for (const d of opened.datasets) await Gdal.close(d).catch(() => {});
  }

  // 4. Collect /output/<prefix><CSDL>.gdb/* → HoSoGIS/<CSDL>.gdb/*, zip, check with the same rules.
  post({ type: 'progress', stage: 'Đóng gói kết quả', done: 0, total: 1 });
  const outEntries = fixGdalOutput(await outputEntries(Gdal, prefix, (rel) => `HoSoGIS/${rel}`));
  post({ type: 'progress', stage: 'Kiểm lại hình học và topology sau khi ghi', done: 0, total: 1 });
  const geometryNotes = await checkWrittenGeometry(Gdal, outEntries);
  // The other files of the folder (.qgz, .gpkg, …) go along, the QGIS project following the new data.
  const written = new Map<string, GdbCatalog>();
  for (const g of collectGdbs(outEntries).gdbs) written.set(g.name, await readCatalog(g));
  const carried = await carryFiles(
    carriedEntries(entries, gdbs),
    sources.flatMap((s) => {
      const to = plan.outputOf?.[s.key];
      const after = written.get(`${to}.gdb`);
      return to && after ? [{ from: s.name, to, before: s.catalog, after }] : [];
    }),
  );
  // Objects and areas before → after: against the files uploaded, by the area ArcGIS wrote.
  let changes: Comparison | null = null;
  try {
    changes = compareGdbs(
      sources.flatMap((s) => {
        const to = plan.outputOf?.[s.key];
        const after = to && written.get(`${to}.gdb`);
        return after ? [{ db: to, before: s.catalog, after }] : [];
      }),
    );
  } catch {
    /* the table is a help, never a reason to lose the result */
  }
  const all = [...outEntries, ...carried.files.map((f) => ({ ...f, read: async () => f.bytes }))];
  const zip = await zipEntries(all);
  post({ type: 'progress', stage: 'Kiểm tra lại bản chuẩn hóa', done: 0, total: 1 });
  const report = await runCheck(all, undefined, { provinceCode: req.provinceCode });
  post({ type: 'done', zip, fileName: 'HoSoGIS.zip', notes: [...carried.notes, ...plan.notes, ...topo.notes, ...geometryNotes], unreadable: plan.unreadable, report, changes, outputs: plan.outputs, ms: performance.now() - t0 });
}

self.onmessage = (ev: MessageEvent<NormalizeRequest>) => {
  normalize(ev.data).catch((e) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
};
