/// <reference lib="webworker" />
// Thông tư 16 checker off the main thread: reads the picked files lazily (only the catalog and feature-class
// tables are opened), expands .zip archives, checks every geodatabase found. The entries are kept so the same
// data can be re-checked with another province (for the KTT check) without picking the files again.
// After the report, the geometries are decoded and sent as a WGS84 document for the map next to the report.
import type { CadDocument } from '@/lib/cad/types';
import { gdbEntriesFromZip, runCheck, type GdbEntry, type SubmissionReport } from '@/lib/gdb';
import { collectGdbs, readCatalog } from '@/lib/gdb/catalog';
import { gdbToCad } from '@/lib/gdb/toCad';
import { applyTopologyAudit, auditGdbs, findTwinConflicts, type TwinConflict } from '@/lib/gdb/topologyCheck';
import { WGS84_PROJ4 } from '@/lib/geo/crs';
import { transformDocument } from '@/lib/geo/transform';

declare const self: DedicatedWorkerGlobalScope;

export type GdbWorkerRequest = { type: 'check'; files: { path: string; file: File }[]; provinceCode?: string | null } | { type: 'recheck'; provinceCode: string | null };
export type GdbWorkerResponse =
  | { type: 'progress'; done: number; total: number; name: string }
  | { type: 'done'; report: SubmissionReport; zipCount: number }
  | { type: 'map'; doc: CadDocument | null; error?: string }
  /** The report again with the topology findings (measured after the map: it takes a few seconds on a big HoSoGIS). */
  | { type: 'topology'; report: SubmissionReport | null; checked: string[]; error?: string }
  /** Regions with two land uses, for the choice in "Chuẩn hóa TT16" (after the topology). */
  | { type: 'twins'; conflicts: TwinConflict[] }
  | { type: 'error'; message: string };

const post = (m: GdbWorkerResponse) => self.postMessage(m);

let entries: GdbEntry[] = [];
let zipCount = 0;
/** Topology findings of the files picked (they do not depend on the province). */
let topology: Awaited<ReturnType<typeof auditGdbs>> | null = null;
/** The last report sent: a re-check with another province can come while the topology is measured. */
let latest: SubmissionReport | null = null;

self.onmessage = async (ev: MessageEvent<GdbWorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.type === 'check') {
      entries = [];
      zipCount = 0;
      topology = null;
      for (const { path, file } of req.files) {
        if (/\.zip$/i.test(path)) {
          zipCount++;
          entries.push(...(await gdbEntriesFromZip(await file.arrayBuffer(), path)));
        } else {
          entries.push({ path, read: async () => new Uint8Array(await file.arrayBuffer()) });
        }
      }
    }
    const report = await runCheck(entries, (done, total, name) => post({ type: 'progress', done, total, name }), {
      provinceCode: req.provinceCode ?? null,
    });
    if (topology) applyTopologyAudit(report, topology);
    latest = report;
    post({ type: 'done', report, zipCount });
    // The map only depends on the files, not on the province: built once per upload.
    if (req.type === 'check' && report.gdbs.length) {
      try {
        const raw = await gdbToCad(entries);
        const doc = raw.crs && raw.crs !== WGS84_PROJ4 ? transformDocument(raw, { proj4: raw.crs, swapXY: false, unitScale: 1 }) : raw;
        post({ type: 'map', doc });
      } catch (e) {
        post({ type: 'map', doc: null, error: e instanceof Error ? e.message : String(e) });
      }
      try {
        const mine = entries;
        const found = await auditGdbs(collectGdbs(mine).gdbs);
        if (mine !== entries) return; // other files picked meanwhile
        topology = found;
        post({ type: 'topology', report: latest && applyTopologyAudit(latest, found), checked: found.map((t) => t.db) });
      } catch (e) {
        post({ type: 'topology', report: null, checked: [], error: e instanceof Error ? e.message : String(e) });
      }
      const conflicts: TwinConflict[] = [];
      try {
        const db = new Map(report.gdbs.map((g) => [g.dir, g.database]));
        const gdbs = [];
        for (const g of collectGdbs(entries).gdbs) gdbs.push({ db: db.get(g.dir) ?? g.name.replace(/\.gdb$/i, ''), catalog: await readCatalog(g) });
        conflicts.push(...(await findTwinConflicts(gdbs)));
      } catch {
        // The normalisation reads the files again and says what is wrong; without the list its fixed rule decides.
      }
      post({ type: 'twins', conflicts });
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
