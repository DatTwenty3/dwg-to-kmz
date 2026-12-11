// What a HoSoGIS folder holds besides its geodatabases (the project .qgz / .aprx…, the CAD drawing .gpkg, documents),
// carried into the normalised HoSoGIS.zip. A QGIS project colours the classes by phanLoai, and normalising renames
// phanLoai (catalogue names) and adds road land: without following it, those features lose their symbol. So the
// project's categories are rewritten to the labels of the new geodatabases, and its sources to their names.
import JSZip from 'jszip';
import type { GdbCatalog, GdbEntry, GdbSource } from './catalog';
import { fixClassName } from './normalize';
import { ROAD_LAND } from '../dwg2gdb/roadLand';

/** A geodatabase before and after normalising. */
export interface CarriedGdb {
  /** Folder name as uploaded ("QuyHoach.gdb"). */
  from: string;
  /** Output geodatabase without .gdb. */
  to: string;
  before: GdbCatalog;
  after: GdbCatalog;
}

const JUNK = /(^|\/)(__macosx\/|\.|~\$|thumbs\.db$|desktop\.ini$)|\.(zip|lock|qgz~|qgs~|gpkg-wal|gpkg-shm)$/i;
const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '');

/**
 * The files to carry: those in the folder of the geodatabases (kept in their subfolders), placed under HoSoGIS/.
 * A nested .zip is left out (usually an earlier HoSoGIS.zip), like system files. Two files of the same name: the first.
 */
export function carriedEntries(entries: GdbEntry[], gdbs: GdbSource[]): GdbEntry[] {
  const parents = [...new Set(gdbs.map((g) => g.parent))].sort((a, b) => b.length - a.length);
  const inGdb = (p: string) => gdbs.some((g) => (g.dir ? p.startsWith(g.dir + '/') : !p.includes('/')));
  const out = new Map<string, GdbEntry>();
  for (const e of entries) {
    const p = norm(e.path);
    if (inGdb(p) || JUNK.test(p)) continue;
    const parent = parents.find((d) => !d || p.startsWith(d + '/'));
    if (parent === undefined) continue;
    const path = `HoSoGIS/${parent ? p.slice(parent.length + 1) : p}`;
    if (!out.has(path)) out.set(path, { path, read: e.read });
  }
  return [...out.values()];
}

const unesc = (s: string) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, k: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[k]!);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unesc(m[1]) : null;
};
const setAttr = (tag: string, name: string, v: string) => tag.replace(new RegExp(`(\\s${name}=")[^"]*"`), (_, a: string) => `${a}${esc(v)}"`);

/** OBJECTID → phanLoai of a class; null without those fields. */
function labels(cat: GdbCatalog, cls: string): Map<number, string> | null {
  const c = cat.classes.find((x) => x.name.toLowerCase() === cls.toLowerCase());
  const oid = c?.fields.find((f) => f.type === 'objectid')?.name;
  const kind = c?.fields.find((f) => f.name.toLowerCase() === 'phanloai')?.name;
  if (!c || c.error || !oid || !kind) return null;
  const out = new Map<number, string>();
  for (const r of c.rows()) out.set(r[oid] as number, typeof r[kind] === 'string' ? (r[kind] as string) : '');
  return out;
}

const ROAD_SYMBOL = (name: string) =>
  `<symbol type="fill" name="${name}" alpha="1" clip_to_extent="1" force_rhr="0"><layer class="SimpleFill" enabled="1" locked="0" pass="0"><Option type="Map">` +
  [['color', '200,200,200,255'], ['style', 'solid'], ['outline_color', '150,150,150,255'], ['outline_style', 'solid'], ['outline_width', '0.1'], ['outline_width_unit', 'MM']]
    .map(([k, v]) => `<Option name="${k}" type="QString" value="${v}"/>`)
    .join('') +
  `</Option></layer></symbol>`;

/**
 * The categories of one "categorizedSymbol by phanLoai" renderer for the new labels: a category whose label is gone
 * takes the new label of its features (same symbol) or goes away; a label still without one shares the symbol of what
 * its features were; road land the normalisation added gets a grey fill.
 */
function recategorise(layer: string, before: Map<number, string>, after: Map<number, string>): string {
  const cats = /<categories>([\s\S]*?)<\/categories>/.exec(layer);
  const tags = cats ? [...cats[1].matchAll(/<category\b[^>]*?(?:\/>|>\s*<\/category>)/g)].map((m) => m[0]) : [];
  if (!cats || !tags.length || !after.size) return layer;
  // new label → old labels of the same features, most common first
  const from = new Map<string, Map<string, number>>();
  for (const [id, v] of after) {
    if (!from.has(v)) from.set(v, new Map());
    const o = before.get(id);
    if (o !== undefined) from.get(v)!.set(o, (from.get(v)!.get(o) ?? 0) + 1);
  }
  const byValue = new Map(tags.map((t) => [attr(t, 'value') ?? '', t]));
  /** Labels without a category → the category their features had. */
  const missing = new Map<string, string | null>();
  for (const [v, olds] of from) {
    if (!v || byValue.has(v)) continue;
    missing.set(v, [...olds].sort((a, b) => b[1] - a[1]).find(([o]) => byValue.has(o))?.[0] ?? null);
  }
  const relabel = (t: string, v: string) => setAttr(setAttr(t, 'value', v), 'label', v);
  const out: string[] = [];
  let symbols = '';
  for (const t of tags) {
    const v = attr(t, 'value') ?? '';
    const heirs = [...missing].filter(([, o]) => o === v).map(([n]) => n);
    if (!v || from.has(v)) out.push(t);
    for (const n of heirs) out.push(relabel(t, n));
    // (a category nothing refers to any more is dropped)
  }
  for (const [n, o] of missing) {
    if (o !== null) continue;
    const road = n === ROAD_LAND;
    if (road) symbols = ROAD_SYMBOL('ledat_road');
    out.push(setAttr(relabel(tags[0], n), 'symbol', road ? 'ledat_road' : (attr(tags[0], 'symbol') ?? '0')));
  }
  let res = layer.slice(0, cats.index) + `<categories>${out.join('')}</categories>` + layer.slice(cats.index + cats[0].length);
  if (symbols) res = res.replace(/(<\/categories>\s*<symbols>)/, (m) => m + symbols);
  return res;
}

/** The .qgs XML following the normalisation. */
export function updateQgs(xml: string, gdbs: CarriedGdb[]): string {
  const renames = new Map<string, string>();
  const find = (gdb: string) => gdbs.find((g) => g.from.toLowerCase() === gdb.toLowerCase());
  const out = xml.replace(/<maplayer\b[\s\S]*?<\/maplayer>/g, (layer) => {
    const src = /<datasource>(?:[^<]*[\\/])?([^\\/<|]+\.gdb)\|layername=([^|<]+)/i.exec(layer);
    const g = src && find(unesc(src[1]));
    if (!src || !g) return layer;
    const cls = unesc(src[2]);
    const old = g.before.classes.find((c) => c.name.toLowerCase() === cls.toLowerCase());
    const wanted = [cls, fixClassName(cls, old?.geom ?? null)].map((n) => n.toLowerCase());
    const now = g.after.classes.find((c) => wanted.includes(c.name.toLowerCase()));
    if (!now) return layer;
    const a = `${src[1]}|layername=${src[2]}`;
    const b = `${esc(g.to)}.gdb|layername=${esc(now.name)}`;
    if (a !== b) renames.set(a, b);
    let res = layer;
    if (/<renderer-v2\b[^>]*type="categorizedSymbol"/.test(layer) && /<renderer-v2\b[^>]*\sattr="(?:&quot;)?phanLoai(?:&quot;)?"/i.test(layer)) {
      const before = labels(g.before, cls);
      const after = labels(g.after, now.name);
      if (before && after) res = recategorise(res, before, after);
    }
    // A feature the drawing does not name now carries its phanLoai as tenDoiTuong: not a label.
    return res.replace(/<text-style\b[^>]*>/g, (t) =>
      attr(t, 'fieldName') === 'tenDoiTuong' && attr(t, 'isExpression') === '0'
        ? setAttr(setAttr(t, 'fieldName', 'if("tenDoiTuong" = "phanLoai", NULL, "tenDoiTuong")'), 'isExpression', '1')
        : t,
    );
  });
  // Also named by the layer tree and the print layout; the class name ends at | " or <.
  let text = out;
  for (const [a, b] of renames) text = text.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=[|"<])', 'g'), () => b);
  return text;
}

async function updateQgz(bytes: Uint8Array, gdbs: CarriedGdb[]): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const qgs = Object.keys(zip.files).filter((n) => /\.qgs$/i.test(n));
  if (!qgs.length) throw new Error('không có tệp .qgs bên trong');
  for (const n of qgs) zip.file(n, updateQgs(await zip.files[n].async('string'), gdbs));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** The carried files with their bytes (QGIS projects updated) and notes for the user. A file that cannot be read is noted, not fatal. */
export async function carryFiles(files: GdbEntry[], gdbs: CarriedGdb[]): Promise<{ files: { path: string; bytes: Uint8Array }[]; notes: string[] }> {
  const out: { path: string; bytes: Uint8Array }[] = [];
  const notes: string[] = [];
  const kept: string[] = [];
  for (const f of files) {
    const name = f.path.slice('HoSoGIS/'.length);
    let bytes: Uint8Array;
    try {
      bytes = await f.read();
    } catch (e) {
      notes.push(`Không giữ lại được ${name}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    try {
      if (/\.qgz$/i.test(name)) bytes = await updateQgz(bytes, gdbs);
      else if (/\.qgs$/i.test(name)) bytes = new TextEncoder().encode(updateQgs(new TextDecoder().decode(bytes), gdbs));
      kept.push(name);
    } catch (e) {
      notes.push(`${name}: giữ nguyên bản gốc, chưa cập nhật được ký hiệu (${e instanceof Error ? e.message : String(e)})`);
    }
    out.push({ path: f.path, bytes });
  }
  if (kept.length) {
    const more = kept.length > 8 ? ` và ${kept.length - 8} tệp khác` : '';
    notes.unshift(`Giữ lại trong HoSoGIS.zip: ${kept.slice(0, 8).join(', ')}${more}${kept.some((n) => /\.qg[sz]$/i.test(n)) ? ' (tệp QGIS đã cập nhật theo dữ liệu mới)' : ''}`);
  }
  return { files: out, notes };
}
