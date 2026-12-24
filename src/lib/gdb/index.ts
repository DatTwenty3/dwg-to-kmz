import JSZip from 'jszip';
import { collectGdbs, readCatalog, type GdbEntry } from './catalog';
import { checkGdb, checkSubmission, type CheckOptions, type GdbReport, type SubmissionReport } from './check';

export * from './catalog';
export * from './check';
export { readTable, tableFileName, GdbFormatError, type GdbField, type GdbFieldType, type GdbValue } from './filegdb';
export * from './tt16';

/** Files inside a .zip (folders flattened to paths). */
export async function entriesFromZip(data: ArrayBuffer | Uint8Array, prefix = ''): Promise<GdbEntry[]> {
  const zip = await JSZip.loadAsync(data);
  const out: GdbEntry[] = [];
  zip.forEach((path, f) => {
    if (!f.dir) out.push({ path: prefix + path, read: () => f.async('uint8array') });
  });
  return out;
}

/**
 * Entries of a .zip holding geodatabases. A zip made from *inside* a .gdb folder has the tables at its root —
 * then the zip's own name (minus .zip) becomes the folder name.
 */
export async function gdbEntriesFromZip(data: ArrayBuffer | Uint8Array, zipName: string): Promise<GdbEntry[]> {
  const inner = await entriesFromZip(data);
  const flat = inner.some((e) => e.path.toLowerCase() === 'a00000001.gdbtable');
  if (!flat) return withInnerZips(inner);
  const base = zipName.replace(/\.zip$/i, '') || 'geodatabase.gdb';
  return inner.map((e) => ({ ...e, path: `${base}/${e.path}` }));
}

/** Zips in a zip are opened one level deep, this many and this big (compressed) at most. */
const INNER_ZIPS = 12;
const INNER_ZIP_BYTES = 300_000_000;

/** "HoSoGIS.zip" holding "MocGioi.gdb.zip": the inner archives that hold a geodatabase take the place of the .zip entry. */
async function withInnerZips(entries: GdbEntry[]): Promise<GdbEntry[]> {
  const zips = entries.filter((e) => /\.zip$/i.test(e.path)).slice(0, INNER_ZIPS);
  let left = INNER_ZIP_BYTES;
  const opened = new Map<GdbEntry, GdbEntry[]>();
  for (const z of zips) {
    try {
      const bytes = await z.read();
      if ((left -= bytes.length) < 0) break;
      const cut = z.path.lastIndexOf('/') + 1;
      const files = await entriesFromZip(bytes);
      const at = files.find((f) => /(^|\/)a00000001\.gdbtable$/i.test(f.path));
      if (!at) continue;
      const base = at.path.includes('/') ? z.path.slice(0, cut) : `${z.path.replace(/\.zip$/i, '')}/`;
      opened.set(
        z,
        files.map((f) => ({ ...f, path: base + f.path })),
      );
    } catch {
      /* not a zip after all: left as the file it is */
    }
  }
  return opened.size ? entries.flatMap((e) => opened.get(e) ?? [e]) : entries;
}

/**
 * The files the user picked, .zip archives expanded. Two archives holding the same paths (two dossiers, each with its
 * QuyHoach.gdb) are kept apart by the name of the archive instead of one overwriting the other.
 */
export async function pickedEntries(files: readonly { path: string; file: { arrayBuffer(): Promise<ArrayBuffer> } }[]): Promise<{ entries: GdbEntry[]; zipCount: number }> {
  const entries: GdbEntry[] = [];
  const taken = new Set<string>();
  let zipCount = 0;
  for (const { path, file } of files) {
    let add: GdbEntry[] = [{ path, read: async () => new Uint8Array(await file.arrayBuffer()) }];
    if (/\.zip$/i.test(path)) {
      zipCount++;
      add = await gdbEntriesFromZip(await file.arrayBuffer(), path);
      if (add.some((e) => taken.has(e.path.toLowerCase()))) {
        const base = path.replace(/\.zip$/i, '');
        add = add.map((e) => ({ ...e, path: `${base} (${zipCount})/${e.path}` }));
      }
    }
    for (const e of add) {
      entries.push(e);
      taken.add(e.path.toLowerCase());
    }
  }
  return { entries, zipCount };
}

/** Checks every geodatabase found in the entries. `onProgress` gets (done, total, current name). */
export async function runCheck(
  entries: GdbEntry[],
  onProgress?: (done: number, total: number, name: string) => void,
  opts: CheckOptions = {},
): Promise<SubmissionReport> {
  const { gdbs, others } = collectGdbs(entries);
  const reports: GdbReport[] = [];
  for (let i = 0; i < gdbs.length; i++) {
    const g = gdbs[i];
    onProgress?.(i, gdbs.length, g.name);
    try {
      reports.push(checkGdb(g, await readCatalog(g), opts));
    } catch (e) {
      reports.push({
        fileName: g.name,
        dir: g.dir,
        database: null,
        databaseTitle: null,
        nameStatus: 'error',
        datasets: [],
        rootClasses: [],
        issues: [{ level: 'error', text: `Không đọc được geodatabase: ${e instanceof Error ? e.message : String(e)}` }],
        counts: { datasets: { expected: 0, present: 0 }, classes: { reference: 0, present: 0, extra: 0 }, errors: 1, warnings: 0 },
        maHoSo: [],
        maThongTin: [],
        srNames: [],
        sr: null,
        crs: null,
        province: null,
      });
    }
  }
  onProgress?.(gdbs.length, gdbs.length, '');
  return checkSubmission(reports, gdbs, others);
}
