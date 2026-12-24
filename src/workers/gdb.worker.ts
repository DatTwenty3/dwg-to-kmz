/// <reference lib="webworker" />
// Thông tư 16 checker off the main thread: reads the picked files lazily (only the catalog and feature-class
// tables are opened), expands .zip archives, checks every geodatabase found. The entries are kept so the same
// data can be re-checked with another province (for the KTT check) without picking the files again.
// After the report, the geometries are decoded and sent as a WGS84 document for the map next to the report.
import type { CadDocument } from '@/lib/cad/types';
import { pickedEntries, runCheck, type GdbEntry, type SubmissionReport } from '@/lib/gdb';
import { collectGdbs, readCatalog } from '@/lib/gdb/catalog';
import { gdbToCad } from '@/lib/gdb/toCad';
import { applyTopologyAudit, auditGdbs, findTwinConflicts, type TwinConflict } from '@/lib/gdb/topologyCheck';
import { WGS84_PROJ4 } from '@/lib/geo/crs';
import { transformDocument } from '@/lib/geo/transform';

declare const self: DedicatedWorkerGlobalScope;

export type GdbAudit = Awaited<ReturnType<typeof auditGdbs>>;
type PickedFiles = { path: string; file: File }[];
export type GdbWorkerRequest =
  | { type: 'check'; files: PickedFiles; provinceCode?: string | null }
  | { type: 'recheck'; provinceCode: string | null }
  /** For a second worker: only the topology, up to 40 s on a big HoSoGIS, during which the first one stays free. */
  | { type: 'audit'; files: PickedFiles; /** Folder of each geodatabase → its database in the report. */ databases: Record<string, string | null> }
  /** What the second worker found, for the report kept in the first one. */
  | { type: 'audited'; found: GdbAudit };
export type GdbWorkerResponse =
  | { type: 'progress'; done: number; total: number; name: string }
  | { type: 'done'; report: SubmissionReport; zipCount: number }
  | { type: 'map'; doc: CadDocument | null; error?: string }
  | { type: 'audit'; found: GdbAudit | null; error?: string }
  /** The report again with the topology findings. */
  | { type: 'topology'; report: SubmissionReport | null; checked: string[] }
  /** Regions with two land uses, for the choice in "Chuẩn hóa TT16" (after the topology). */
  | { type: 'twins'; conflicts: TwinConflict[] }
  | { type: 'error'; message: string };

const post = (m: GdbWorkerResponse) => self.postMessage(m);

let entries: GdbEntry[] = [];
let zipCount = 0;
/** Topology findings of the files picked (they do not depend on the province). */
let topology: GdbAudit | null = null;
/** The last report sent: a re-check with another province can come while the topology is measured. */
let latest: SubmissionReport | null = null;

async function audit(files: PickedFiles, databases: Record<string, string | null>) {
  try {
    const gdbs = collectGdbs((await pickedEntries(files)).entries).gdbs;
    post({ type: 'audit', found: await auditGdbs(gdbs) });
    const conflicts: TwinConflict[] = [];
    try {
      const named = [];
      for (const g of gdbs) named.push({ db: databases[g.dir] ?? g.name.replace(/\.gdb$/i, ''), catalog: await readCatalog(g) });
      conflicts.push(...(await findTwinConflicts(named)));
    } catch {
      // The normalisation reads the files again and says what is wrong; without the list its fixed rule decides.
    }
    post({ type: 'twins', conflicts });
  } catch (e) {
    post({ type: 'audit', found: null, error: e instanceof Error ? e.message : String(e) });
  }
}

self.onmessage = async (ev: MessageEvent<GdbWorkerRequest>) => {
  const req = ev.data;
  if (req.type === 'audit') return audit(req.files, req.databases);
  if (req.type === 'audited') {
    topology = req.found;
    post({ type: 'topology', report: latest && applyTopologyAudit(latest, topology), checked: topology.map((t) => t.dir) });
    return;
  }
  try {
    if (req.type === 'check') {
      topology = null;
      ({ entries, zipCount } = await pickedEntries(req.files));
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
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
