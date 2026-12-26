// libredwg-web (WASM) loader + raw read. Works in a Web Worker (URL base) and in Node (directory path).
// The package is imported dynamically so the DXF path / main bundle never pulls in the WASM glue.
import type { DwgDatabase, LibreDwgEx } from '@mlightcad/libredwg-web';

/** DWG_ERR_CRITICAL in LibreDWG: codes below are recoverable warnings. */
export const DWG_ERR_CRITICAL = 128;

const instances = new Map<string, Promise<LibreDwgEx>>();

/** Initialise the WASM module once per base URL / directory. */
export function loadLibreDwg(wasmBaseUrl: string): Promise<LibreDwgEx> {
  const base = wasmBaseUrl.replace(/[\\/]+$/, '');
  let p = instances.get(base);
  if (!p) {
    p = import('@mlightcad/libredwg-web').then((m) => m.LibreDwg.create(base));
    // Do not cache failures (e.g. transient fetch error) — allow a retry.
    p.catch(() => instances.delete(base));
    instances.set(base, p);
  }
  return p;
}

/**
 * Drops the cached WASM instances. A WebAssembly memory never shrinks while something references it, and reading
 * big drawings grows LibreDWG's to hundreds of MB: once a folder is read the instance is only dead weight, and
 * on weak machines that memory is what a later step (GDAL, 512 MB at start) cannot find.
 */
export function releaseLibreDwg(): void {
  instances.clear();
}

/** A trap of the WebAssembly module itself (not a LibreDWG error code): the instance is no longer trustworthy. */
export function isWasmTrap(e: unknown): boolean {
  if (typeof WebAssembly !== 'undefined' && e instanceof WebAssembly.RuntimeError) return true;
  return /null function|signature mismatch|out of bounds|unreachable|memory access|Aborted|stack overflow/i.test(String((e as Error)?.message ?? e));
}

export interface DwgReadResult {
  db: DwgDatabase;
  /** LibreDWG error bitmask (0 = clean). */
  errorCode: number;
  /** Dwg_Code_Page enum value. */
  codepage: number | undefined;
  /** Version tag, e.g. 'AC1021'. */
  version: string | undefined;
}

const isModel = (name: unknown) => /^\*model_space$/i.test(String(name));
const isPaper = (name: unknown) => /^\*paper_space/i.test(String(name));

/**
 * LibreDWG sometimes cannot decode the *Model_Space block record (error 64, VALUEOUTOFBOUNDS) although it decoded every
 * entity: the drawing then converts to nothing, silently (hồ sơ Nhị Trường, Vinh Kim: xrefs of 84.687 and 57.271
 * entities, the planning boundary among them, read as 0). Convert once more with the paper space record standing in for
 * the lost one, which makes the library hand it every entity without an owner, and keep those that say "model space".
 */
function recoverModelSpace(lib: LibreDwgEx, ptr: number, db: DwgDatabase): void {
  const records = db.tables.BLOCK_RECORD.entries;
  if (records.some((r) => isModel(r.name))) return;
  const standIn = records.find((r) => isPaper(r.name));
  if (!standIn) return;
  const MODEL_SPACE = 2; // Dwg_Object_Entity.entmode
  const patched = Object.create(lib) as LibreDwgEx;
  let used = false;
  patched.dwg_entity_block_header_get_block = (item) => {
    const block = lib.dwg_entity_block_header_get_block(item);
    if (used || !isPaper(block.name)) return block;
    used = true;
    return { ...block, name: '*Model_Space' };
  };
  // Entities of blocks, attributes, vertices (entmode ≠ 2) are not model space content: hide them from the search.
  patched.dwg_object_get_supertype = (obj) => {
    const type = lib.dwg_object_get_supertype(obj);
    if ((type as number) !== 0) return type;
    const entity = lib.dwg_object_to_entity(obj);
    return entity && lib.dwg_object_entity_get_entmode(entity) === MODEL_SPACE ? type : (1 as typeof type);
  };
  const again = lib.convert.call(patched, ptr) as DwgDatabase;
  const found = again.tables.BLOCK_RECORD.entries.find((r) => isModel(r.name));
  if (!found) return;
  const paper = new Set(standIn.entities.map((e) => e.handle));
  const entities = found.entities.filter((e) => !paper.has(e.handle));
  if (!entities.length) return;
  records.push({ ...found, handle: '', entities });
  for (const e of entities) db.entities.push(e);
}

let fileCounter = 0;

interface RawReadResult {
  error: number;
  data: number;
}

/** Read + convert a DWG buffer; frees the native Dwg_Data before returning. */
export function readDwg(lib: LibreDwgEx, data: ArrayBuffer): DwgReadResult {
  const fileName = `/in_${++fileCounter}.dwg`;
  let errorCode = 0;
  let ptr: number | undefined;
  const fs = lib.FS;
  try {
    fs.writeFile(fileName, new Uint8Array(data));
    const res = lib.dwg_read_file(fileName) as RawReadResult;
    errorCode = Number(res?.error ?? 0);
    ptr = res?.data;
  } finally {
    try {
      if (fs.analyzePath(fileName, false).exists) fs.unlink(fileName);
    } catch {
      /* ignore */
    }
  }
  if (errorCode >= DWG_ERR_CRITICAL || !ptr) {
    if (ptr) {
      try {
        lib.dwg_free(ptr);
      } catch {
        /* ignore */
      }
    }
    throw new Error(
      `Không đọc được file DWG (mã lỗi LibreDWG ${errorCode}). File có thể hỏng hoặc phiên bản DWG chưa được hỗ trợ.`,
    );
  }
  try {
    let codepage: number | undefined;
    try {
      codepage = lib.dwg_get_codepage(ptr);
    } catch {
      codepage = undefined;
    }
    let version: string | undefined;
    try {
      version = lib.dwg_get_version_type(ptr)?.hdr;
    } catch {
      version = undefined;
    }
    const db = lib.convert(ptr);
    recoverModelSpace(lib, ptr, db);
    return { db, errorCode, codepage, version };
  } finally {
    lib.dwg_free(ptr);
  }
}
