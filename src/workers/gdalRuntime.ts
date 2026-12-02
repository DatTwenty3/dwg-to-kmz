/// <reference lib="webworker" />
// GDAL (gdal3.js, ~40 MB wasm/data served from /gdal/, loaded on first use) for the workers that write File
// Geodatabases ("Chuẩn hóa TT16", "Bóc tách DWG → TT16"). Initialised once per worker: initialising again in
// the same worker breaks its virtual file system. Outputs stay in /output across runs, hence a prefix per run.
//
// gdal3.js assigns the global `onmessage` when it is evaluated inside a worker (its own worker protocol): a
// worker importing this module must install its own handler after the imports.
import initGdalJs from 'gdal3.js';
import JSZip from 'jszip';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { collectGdbs, readCatalog, type GdbEntry } from '@/lib/gdb';
import { areaLayers, invalidAreas, invalidAreasNote, schemaKey } from '@/lib/gdb/normalize';
import { auditGdbs } from '@/lib/gdb/topologyCheck';
import { buildSchemaGpkg } from '@/lib/gdb/schemaGpkg';

export type Gdal = Awaited<ReturnType<typeof initGdalJs>>;

let gdalPromise: Promise<Gdal> | null = null;
export const gdalErrors: string[] = [];

/** The error is the browser running out of memory (a WASM memory that cannot be allocated or grown). */
export const isOutOfMemory = (e: unknown) =>
  e instanceof RangeError || /out of memory|cannot allocate|cannot enlarge memory|memory access out of bounds/i.test(e instanceof Error ? e.message : String(e));

export const OUT_OF_MEMORY_MESSAGE =
  'Máy không đủ bộ nhớ để ghi geodatabase (GDAL cần khoảng 0,5–1 GB trống). Hãy đóng các tab và ứng dụng khác, bỏ chọn bớt bản vẽ hoặc tắt "bản vẽ tổng hợp" ở bước Xuất rồi thử lại — hoặc dùng máy có RAM từ 8 GB.';

const startGdal = () =>
  initGdalJs({
    path: '/gdal',
    useWorker: false,
    logHandler: () => {},
    errorHandler: (m: string) => {
      gdalErrors.push(m);
      if (gdalErrors.length > 50) gdalErrors.shift();
    },
  });

/**
 * GDAL, started once per worker. A failed start is not kept (the next try may succeed once memory is free), and an
 * out-of-memory start is tried once more after a pause so the garbage collector can give memory back first.
 */
export function gdal(): Promise<Gdal> {
  gdalPromise ??= (async () => {
    try {
      return await startGdal();
    } catch (e) {
      if (!isOutOfMemory(e)) throw e;
      await new Promise((r) => setTimeout(r, 1500));
      try {
        return await startGdal();
      } catch (e2) {
        throw isOutOfMemory(e2) ? new Error(OUT_OF_MEMORY_MESSAGE) : e2;
      }
    }
  })().catch((e) => {
    gdalPromise = null;
    throw e;
  });
  return gdalPromise;
}

let run = 0;
/** A fresh output prefix ("run3_"). */
export const nextPrefix = (tag = '') => `run${++run}${tag}_`;

/** The error of a failed step with the last GDAL messages. */
export function gdalFailure(e: unknown): Error {
  if (isOutOfMemory(e)) return new Error(OUT_OF_MEMORY_MESSAGE);
  const detail = gdalErrors.slice(-3).join(' | ');
  return new Error(`${e instanceof Error ? e.message : String(e)}${detail ? ` (GDAL: ${detail})` : ''}`);
}

/** Opens files (an array of File works at runtime; the typings only list FileList / string[]). */
export async function openAll(Gdal: Gdal, files: File[], vfs: string[] = []) {
  const opened = await Gdal.open(files as unknown as FileList, [], vfs);
  if (opened.errors.length) throw new Error(`GDAL không mở được dữ liệu: ${opened.errors.join('; ')}`);
  return opened;
}

/** Files written under /output/<prefix>… as entries renamed `rename(relative path without prefix)`. */
export async function outputEntries(Gdal: Gdal, prefix: string, rename: (rel: string) => string): Promise<(GdbEntry & { bytes: Uint8Array })[]> {
  const out: (GdbEntry & { bytes: Uint8Array })[] = [];
  for (const f of await Gdal.getOutputFiles()) {
    const rel = f.path.replace(/^\/output\//, '');
    if (!rel.startsWith(prefix)) continue;
    const bytes = await Gdal.getFileBytes(f.path);
    out.push({ path: rename(rel.slice(prefix.length)), read: async () => bytes, bytes });
  }
  return out;
}

/** A GeoJSON layer as a stored zip (`<name>.geojson.zip`): opened with the geodatabases through /vsizip/ in one `open`. */
export async function geojsonZipFile(fileName: string, json: string): Promise<File> {
  const zip = new JSZip();
  zip.file(fileName, json);
  return new File([await zip.generateAsync({ type: 'blob', compression: 'STORE' })], `${fileName}.zip`);
}

/** A stored zip of one geodatabase folder (GDAL reads it through /vsizip/). */
export async function gdbZipFile(key: string, name: string, files: Map<string, GdbEntry>): Promise<File> {
  const zip = new JSZip();
  for (const [file, e] of files) zip.file(`${name}/${file}`, await e.read());
  return new File([await zip.generateAsync({ type: 'blob', compression: 'STORE' })], `${key}.gdb.zip`);
}

/**
 * The check after writing: every written geodatabase is opened again, its areas tested with GEOS (as QGIS / ArcGIS
 * would) and its topology measured with the rules of the export (`auditGdbs`). Notes per geodatabase; a check that
 * cannot run says so instead of failing the export.
 */
export async function checkWrittenGeometry(Gdal: Gdal, entries: GdbEntry[]): Promise<string[]> {
  const notes: string[] = [];
  const { gdbs } = collectGdbs(entries);
  for (let i = 0; i < gdbs.length; i++) {
    const g = gdbs[i];
    const db = g.name.replace(/\.gdb$/i, '');
    try {
      const layers = areaLayers((await readCatalog(g)).classes);
      if (!layers.length) continue;
      const opened = await openAll(Gdal, [await gdbZipFile(`chk${i}`, g.name, g.files)], ['vsizip']);
      try {
        notes.push(invalidAreasNote(db, await invalidAreas(Gdal, opened.datasets[0], layers)));
      } finally {
        for (const d of opened.datasets) await Gdal.close(d).catch(() => {});
      }
    } catch (e) {
      notes.push(`${db}: không kiểm lại được hình học sau khi ghi (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  // Topology (overlaps, gaps, beyond the boundary, duplicate lines, ends short of a line), read back without GDAL.
  try {
    for (const r of await auditGdbs(gdbs)) notes.push(r.note);
  } catch (e) {
    notes.push(`Không kiểm lại được topology sau khi ghi (${e instanceof Error ? e.message : String(e)})`);
  }
  return notes;
}

/** HoSoGIS.zip from output entries. */
export async function zipEntries(entries: { path: string; bytes: Uint8Array }[]): Promise<Blob> {
  const out = new JSZip();
  for (const e of entries) out.file(e.path, e.bytes);
  return out.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

let sqlPromise: Promise<SqlJsStatic> | null = null;

/**
 * The schema GeoPackages of the template geodatabases a plan creates (schemaGpkg.ts), as stored zips named
 * `<schemaKey(db)>.gpkg.zip` so they open with the source zips in the same GDAL `open` (one call: each call
 * unmounts the previous inputs).
 */
export async function schemaFiles(dbs: string[]): Promise<File[]> {
  if (!dbs.length) return [];
  const SQL = await (sqlPromise ??= initSqlJs({ locateFile: (f: string) => `/sqljs/${f}` }));
  const files: File[] = [];
  for (const db of dbs) {
    const zip = new JSZip();
    zip.file(`${schemaKey(db)}.gpkg`, buildSchemaGpkg(SQL, db));
    files.push(new File([await zip.generateAsync({ type: 'blob', compression: 'STORE' })], `${schemaKey(db)}.gpkg.zip`));
  }
  return files;
}

/** Dataset key of an opened file: "s0.gdb.zip" → "s0", "tt16schemaHienTrang.gpkg.zip" → "tt16schemaHienTrang". */
export const datasetKey = (path: string) => path.replace(/^.*\//, '').replace(/\.(gdb|gpkg|geojson)\.zip$/i, '');
