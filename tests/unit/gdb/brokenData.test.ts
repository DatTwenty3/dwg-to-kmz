// What /kiem-tra must say about data that is broken or incomplete, and what Chuẩn hóa TT16 must not lose silently
// (survey of 24/12/2026: GDB-08, GDB-09, GDB-10, TOPO-10, DT-02).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_HOSOGIS } from '../fixtures';
import { collectGdbs, readCatalog, runCheck, type ClassReport, type GdbEntry, type GdbReport } from '@/lib/gdb';
import type { GdbClass } from '@/lib/gdb/catalog';
import { cellProblem } from '@/lib/gdb/check';
import { noteLevel, sortNotes } from '@/lib/gdb/noteLevel';
import { planNormalization } from '@/lib/gdb/normalize';
import { applyTopologyAudit, auditGdbs, fixSourceTopology } from '@/lib/gdb/topologyCheck';
import { parseMaHoSo, parseMaThongTin } from '@/lib/gdb/tt16';

const walk = (dir: string, root: string): GdbEntry[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, root) : n.endsWith('.lock') ? [] : [{ path: relative(root, p).replace(/\\/g, '/'), read: async () => new Uint8Array(readFileSync(p)) }];
  });
const classesOf = (g: GdbReport) => [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses];
const byName = (g: GdbReport, name: string): ClassReport => classesOf(g).find((c) => (c.actualName ?? c.name) === name)!;

describe('codes', () => {
  it('a province that does not exist makes the code wrong, and the message says so', () => {
    expect(parseMaHoSo('86QHC1000001')).not.toBeNull();
    expect(parseMaHoSo('99QHC1000001')).toBeNull();
    expect(parseMaThongTin('992611000001')).toBeNull();
    const ctx = { oid: 1, ma: '', className: 'ChucNangSuDungDat_A' };
    expect(cellProblem('maHoSoQH', '99QHC1000001', ctx)).toBe('Không có tỉnh nào mang mã 99');
    expect(cellProblem('maHoSoQH', '86QH1', ctx)).toBe('Sai mẫu mã hồ sơ');
  });
});

describe('notes of an export', () => {
  it('what is left to do comes first', () => {
    const notes = [
      'Hợp 433 vùng cùng loại chồng lên nhau thành 142 vùng',
      'QuyHoach: kiểm topology sau khi ghi — không còn vùng chồng nhau, khe hở nhỏ',
      'QuyHoach: kiểm lại hình học sau khi ghi — mọi vùng hợp lệ',
      'Bỏ 7 đường hở ghép vào lớp vùng nhưng không khép kín được thành vùng',
      'QuyHoach: kiểm topology sau khi ghi còn — ChucNangSuDungDat_A: 3 khe hở nhỏ',
      'Không tìm được khe hở của CongTrinh_A (phép hợp vùng không tính được)',
    ];
    expect(sortNotes(notes).map((n) => [notes.indexOf(n.text), n.level])).toEqual([[4, 'bad'], [5, 'bad'], [3, 'look'], [0, 'done'], [1, 'done'], [2, 'done']]);
    expect(noteLevel('NenDiaHinh: không kiểm lại được hình học sau khi ghi (x)')).toBe('bad');
  });
});

/** A class held in memory: square shapes are not encoded, `shape` null = a row without geometry. */
const memoryClass = (rows: Record<string, string | number | null>[], real: GdbClass, shapes: (Uint8Array | null)[]): GdbClass => ({
  ...real,
  rowCount: rows.length,
  rows: function* () { yield* rows; },
  features: function* () { for (let i = 0; i < rows.length; i++) yield { row: rows[i], shape: shapes[i] }; },
});

describe.skipIf(!existsSync(FIXTURE_HOSOGIS))('real tables, Nhị Long', () => {
  const root = join(FIXTURE_HOSOGIS, '..');
  const entries = () => walk(join(FIXTURE_HOSOGIS, readdirSync(FIXTURE_HOSOGIS).find((n) => /^quyhoach.*\.gdb$/i.test(n))!), root);
  /** The physical table of a class. */
  const tableOf = async (all: GdbEntry[], cls: string) => {
    const g = collectGdbs(all).gdbs[0];
    const system = [...(await import('@/lib/gdb')).readTable(await g.files.get('a00000001.gdbtable')!.read(), await g.files.get('a00000001.gdbtablx')!.read()).rows()];
    return `a${Number(system.find((r) => r.Name === cls)!.ID).toString(16).padStart(8, '0')}`;
  };

  it('one broken row: the class says so, the others keep their report, and the normalisation asks first', async () => {
    const all = entries();
    const base = await tableOf(all, 'ChucNangSuDungDat_A');
    const broken = all.map((e) =>
      e.path.endsWith(`${base}.gdbtablx`)
        ? { ...e, read: async () => { const b = (await e.read()).slice(); b.set([0xf0, 0xff, 0xff, 0x7f], 16 + 5 * 100); return b; } }
        : e,
    );
    const [ok, bad] = [await runCheck(all), await runCheck(broken)];
    const n = classesOf(ok.gdbs[0]).filter((c) => c.rowCount).length;
    expect(classesOf(bad.gdbs[0]).filter((c) => c.rowCount)).toHaveLength(n);
    const land = byName(bad.gdbs[0], 'ChucNangSuDungDat_A');
    expect(land.issues[0]).toMatchObject({ level: 'error', text: expect.stringMatching(/^1\/\d+ dòng không đọc được/) });
    expect(land.unreadable).toMatchObject({ rows: 1, partly: true });
    const g = collectGdbs(broken).gdbs[0];
    const source = { key: 's0', name: 'QuyHoach.gdb', database: 'QuyHoach', catalog: await readCatalog(g) };
    const fix = fixSourceTopology([source]);
    expect(fix.layers.map((l) => l.cls)).toContain('ChucNangSuDungDat_A'); // never copied from the broken table
    const plan = planNormalization([{ ...source, topology: fix.overrides.get('s0') }], { maHoSoQH: '86QHC1000001', maThongTinQH: '862611000001', createMissingDatabases: false } as never);
    expect(plan.unreadable).toEqual([expect.objectContaining({ cls: 'ChucNangSuDungDat_A', rows: 1, partly: true })]);
  }, 120_000);

  it('rows without a shape and values outside the list are told; the rewritten class names them', async () => {
    const rep = (await runCheck(entries())).gdbs[0];
    expect(byName(rep, 'CongTrinhGiaoThong_L').issues.map((i) => i.text)).toContain('28 đối tượng không có hình');
    const g = collectGdbs(entries()).gdbs[0];
    const fix = fixSourceTopology([{ key: 's0', name: g.name, database: 'QuyHoach', catalog: await readCatalog(g) }]);
    expect(fix.notes.join(' | ')).toMatch(/CongTrinhGiaoThong_L — bỏ 28 dòng không có hình học \(OBJECTID \d+, /);
  }, 120_000);

  it('a chosen province that the codes contradict is one error, not one per row', async () => {
    const rep = (await runCheck(entries(), undefined, { provinceCode: '92' })).gdbs[0];
    const said = rep.issues.filter((i) => /bạn chọn Cần Thơ/.test(i.text));
    const codes = rep.maHoSo.concat(rep.maThongTin).some(([v]) => parseMaHoSo(v) || parseMaThongTin(v));
    expect(said).toHaveLength(codes ? 1 : 0);
  }, 60_000);

  it('danSo stays on one piece of a parcel cut in two, and new OBJECTIDs start after every row of the table', async () => {
    const g = collectGdbs(entries()).gdbs[0];
    const cat = await readCatalog(g);
    const real = cat.classes.find((c) => c.name === 'ChucNangSuDungDat_A')!;
    // Two real parcels given as one row: their shapes joined would need an encoder, so the multipart row of the table is used.
    const rows = [...real.features!()];
    const oid = real.fields.find((f) => f.type === 'objectid')!.name;
    const cls = memoryClass(rows.map(({ row }) => ({ ...row, danSo: 10 })).concat([{ [oid]: 90_000, danSo: 3 }]), { ...real, fields: real.fields.some((f) => /^danso$/i.test(f.name)) ? real.fields : [...real.fields, { name: 'danSo', alias: '', type: 'int32', length: 4, nullable: true }] }, [...rows.map((r) => r.shape), null]);
    const fix = fixSourceTopology([{ key: 's0', name: g.name, database: 'QuyHoach', catalog: { ...cat, classes: [cls] } }]);
    const out = JSON.parse(fix.layers[0].json).features as { id: number; properties: Record<string, number | null> }[];
    const people = out.reduce((t, f) => t + (f.properties.danSo ?? 0), 0);
    const ids = out.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const fresh = out.filter((f) => f.id > rows.length);
    expect(fresh.length).toBeGreaterThan(0);
    for (const f of fresh) expect(f.id).toBeGreaterThan(90_000);
    expect(people).toBeLessThanOrEqual(10 * rows.length);
    expect(out.filter((f) => f.properties.danSo === null).length).toBeGreaterThanOrEqual(fresh.length);
  }, 120_000);
});

const HAM_GIANG = 'gdb/GIS_HAMGIANG_VINHLONG';
const plansIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => (!statSync(join(dir, n)).isDirectory() ? [] : /^quyhoach.*\.gdb$/i.test(n) ? [join(dir, n)] : /\.gdb$/i.test(n) ? [] : plansIn(join(dir, n)))) : []);
describe.skipIf(!existsSync(FIXTURE_HOSOGIS) || !plansIn(HAM_GIANG).length)('two dossiers opened together', () => {
  it('each QuyHoach.gdb gets its own topology', async () => {
    const nl = plansIn(FIXTURE_HOSOGIS)[0];
    const hg = plansIn(HAM_GIANG)[0];
    // One light class pair is enough: the drains and the boundary tables are read whatever the size of the land.
    const all = [...walk(nl, join(nl, '..')).map((e) => ({ ...e, path: `NL/${e.path}` })), ...walk(hg, join(hg, '..')).map((e) => ({ ...e, path: `HG/${e.path}` }))];
    const found = await auditGdbs(collectGdbs(all).gdbs);
    expect(found.map((f) => f.dir.split('/')[0]).sort()).toEqual(['HG', 'NL']);
    const report = applyTopologyAudit(await runCheck(all), found);
    const overlaps = report.gdbs.map((g) => classesOf(g).flatMap((c) => c.issues.map((i) => /(\S+) cặp vùng chồng nhau/.exec(i.text)?.[1] ?? '')).filter(Boolean).join());
    expect(overlaps[0]).not.toBe(overlaps[1]);
    const alone = applyTopologyAudit(await runCheck(all.filter((e) => e.path.startsWith('NL/'))), await auditGdbs(collectGdbs(all.filter((e) => e.path.startsWith('NL/'))).gdbs));
    const nlTogether = report.gdbs.find((g) => g.dir.startsWith('NL/'))!;
    expect(nlTogether.counts).toEqual(alone.gdbs[0].counts);
  }, 300_000);
});
