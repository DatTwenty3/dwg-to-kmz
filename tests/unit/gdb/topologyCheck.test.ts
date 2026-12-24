// The topology check after writing. TOPO_GDB=<thư mục HoSoGIS> also measures a written HoSoGIS and prints the notes.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { auditNote, auditTopology, fixable, type TopologyClass } from '@/lib/dwg2gdb/topology';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { collectGdbs, readCatalog, runCheck, type GdbEntry } from '@/lib/gdb';
import { applyTopologyAudit, auditGdbs, findTwinConflicts, fixSourceTopology } from '@/lib/gdb/topologyCheck';
import { FIXTURE_HOSOGIS } from '../fixtures';

const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const area = (phanLoai: string, ...rings: number[][][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiPolygon', coordinates: [rings] } });
const line = (phanLoai: string, ...pts: number[][]): GisFeature => ({ tenDoiTuong: null, phanLoai, ghiChu: null, geometry: { type: 'MultiLineString', coordinates: [pts] } });
const ranh = (): TopologyClass => ({ cls: 'RanhGioiQuyHoach_A', geom: 'A', features: [area('Ranh', box(0, 0, 1000, 1000))] });

describe('topology check after writing', () => {
  it('a clean class has nothing to report', () => {
    const land: TopologyClass = { cls: 'ChucNangSuDungDat_A', geom: 'A', features: [area('Đất ở', box(0, 0, 100, 100)), area('Đất lúa', box(100, 0, 200, 100))] };
    const roads: TopologyClass = { cls: 'MangLuoiGiaoThongDuongBo_L', geom: 'L', features: [line('Đường', [0, 50], [200, 50]), line('Đường', [100, 50], [100, 300])] };
    const found = auditTopology([ranh(), land, roads]);
    expect(found.filter(fixable)).toEqual([]);
    expect(auditNote('QuyHoach', found)).toMatch(/không còn vùng chồng nhau/);
  });

  it('finds what the fix would have changed', () => {
    const land: TopologyClass = {
      cls: 'ChucNangSuDungDat_A',
      geom: 'A',
      features: [
        area('Đất ở', box(0, 0, 100, 100)),
        area('Đất lúa', box(90, 0, 200, 100)), // 10 × 100 m over the first
        area('Đất lúa', box(300, 300, 400, 400), box(350, 350, 351, 351)), // a 1 m² slip in the hatch
        area('Đất lúa', box(950, 950, 1100, 1100)), // beyond the boundary
      ],
    };
    const roads: TopologyClass = {
      cls: 'MangLuoiGiaoThongDuongBo_L',
      geom: 'L',
      features: [line('Đường', [0, 500], [500, 500]), line('Đường', [100, 500], [200, 500]), line('Đường', [300, 800], [300, 500.6])],
    };
    const found = auditTopology([ranh(), land, roads]);
    const a = found.find((f) => f.cls === 'ChucNangSuDungDat_A')!;
    expect(a.overlaps).toBe(1);
    expect(a.overlapM2).toBeCloseTo(1000, 3);
    expect(a.gaps).toBe(1);
    expect(a.outside).toBe(1);
    const l = found.find((f) => f.cls === 'MangLuoiGiaoThongDuongBo_L')!;
    expect(l.duplicateLines).toBe(1);
    expect(l.shortEnds).toBe(1);
    expect(auditNote('QuyHoach', found)).toMatch(/ChucNangSuDungDat_A: 1 cặp vùng chồng nhau \(1\.000 m²\), 1 khe hở nhỏ, 1 đối tượng ra ngoài ranh; MangLuoiGiaoThongDuongBo_L: 1 đường trùng nhau, 1 đầu đường hụt/);
  });

  it('the boundary of another geodatabase bounds this one', () => {
    const land: TopologyClass = { cls: 'DiemDoCao_P', geom: 'P', features: [{ tenDoiTuong: null, phanLoai: null, ghiChu: null, geometry: { type: 'Point', coordinates: [2000, 2000] } }] };
    expect(auditTopology([land], [[box(0, 0, 1000, 1000)]])[0].outside).toBe(1);
    expect(auditTopology([land], null)).toEqual([]);
  });
});

function walk(dir: string, root: string, out: GdbEntry[] = []): GdbEntry[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, root, out);
    else if (!n.endsWith('.lock')) out.push({ path: relative(root, p).replace(/\\/g, '/'), read: async () => readFileSync(p) });
  }
  return out;
}

const DIR = process.env.TOPO_GDB ?? '';
describe.skipIf(!DIR || !existsSync(DIR))('a written HoSoGIS', () => {
  it('is measured', async () => {
    const t0 = Date.now();
    const r = await auditGdbs(collectGdbs(walk(DIR, join(DIR, '..'))).gdbs);
    const report = [...r.map((x) => `${x.note} [${x.ms} ms]`), `${Date.now() - t0} ms`].join('\n');
    console.log(report);
    if (process.env.TOPO_OUT) writeFileSync(process.env.TOPO_OUT, report);
    expect(r.length).toBeGreaterThan(0);
  }, 600_000);
});

describe.skipIf(!existsSync(FIXTURE_HOSOGIS))('the check of an uploaded HoSoGIS (/kiem-tra)', () => {
  it('adds the topology findings to the report as warnings of the classes', async () => {
    const entries = walk(FIXTURE_HOSOGIS, join(FIXTURE_HOSOGIS, '..'));
    const report = await runCheck(entries);
    const before = report.gdbs.map((g) => g.counts.warnings);
    const found = await auditGdbs(collectGdbs(entries).gdbs);
    applyTopologyAudit(report, found);
    // twice: a re-check with another province applies the same findings again, not twice
    applyTopologyAudit(report, found);
    let added = 0;
    report.gdbs.forEach((g, i) => {
      const classes = [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses];
      const topo = classes.flatMap((c) => c.issues.filter((x) => x.code === 'topology' && x.level === 'warn').map(() => c));
      expect(g.counts.warnings - before[i]).toBe(topo.length);
      for (const c of topo) expect(['warn', 'error']).toContain(c.status);
      added += topo.length;
    });
    // every counted finding can be walked to: an OBJECTID of the class, or a point in Việt Nam
    for (const g of report.gdbs)
      for (const c of [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses])
        for (const x of c.issues.filter((i) => /^(Topology: \d|Cần xem tay)/.test(i.text) && !/quá lớn/.test(i.text))) {
          expect(x.places?.length, `${c.name}: ${x.text}`).toBeGreaterThan(0);
          for (const p of x.places!) {
            expect(p.ids.length || p.at).toBeTruthy();
            if (p.at) expect(p.at[0] > 102 && p.at[0] < 110 && p.at[1] > 8 && p.at[1] < 24).toBe(true);
          }
        }
    // the drawings of a real dossier are not clean (the fix is the normalisation's)
    const total = found.reduce((t, r) => t + r.found.filter((a) => a.overlaps || a.gaps || a.outside || a.duplicateLines || a.shortEnds).length, 0);
    expect(added).toBeGreaterThan(0);
    expect(added).toBeGreaterThanOrEqual(total);
  }, 600_000);
});

// Nhị Long: cemeteries and public land stood under parcels "Đất ở" of the same outline, and the row order decided.
describe.skipIf(!existsSync(FIXTURE_HOSOGIS))('one region with two land uses, Nhị Long', () => {
  const walk = (dir: string, root: string): GdbEntry[] =>
    readdirSync(dir).flatMap((n) => {
      const f = join(dir, n);
      return statSync(f).isDirectory() ? walk(f, root) : [{ path: relative(root, f).replace(/\\/g, '/'), read: async () => readFileSync(f) }];
    });
  const cemetery = 'Đất nghĩa trang, nghĩa địa (Hiện trạng)';
  const homes = 'Đất ở (Hiện trạng)';

  it('the row order does not matter, the conflicts are listed once per pair of kinds, and the choice is followed', async () => {
    const g = collectGdbs(walk(FIXTURE_HOSOGIS, join(FIXTURE_HOSOGIS, '..'))).gdbs.find((x) => /^hientrang/i.test(x.name))!;
    const cat = await readCatalog(g);
    const land = cat.classes.find((c) => c.name === 'ChucNangSuDungDat_A')!;
    const catalog = (reversed: boolean) => ({ ...cat, classes: [reversed ? { ...land, features: () => [...land.features!()].reverse()[Symbol.iterator]() as ReturnType<NonNullable<typeof land.features>> } : land] });
    const ha = (reversed: boolean, keep?: Record<string, string>) => {
      const fix = fixSourceTopology([{ key: 's0', name: g.name, database: 'HienTrang', catalog: catalog(reversed) }], { keep });
      const by: Record<string, number> = {};
      for (const f of JSON.parse(fix.layers[0].json).features) by[f.properties.phanLoai] = (by[f.properties.phanLoai] ?? 0) + multiArea(f.geometry.coordinates) / 1e4;
      return { by, notes: fix.notes.join(' | ') };
    };
    const conflicts = await findTwinConflicts([{ db: 'HienTrang', catalog: catalog(false) }]);
    const c = conflicts.find((x) => x.kinds.includes(cemetery))!;
    expect(c).toMatchObject({ db: 'HienTrang', cls: 'ChucNangSuDungDat_A', kinds: [cemetery, homes], regions: 1 });
    expect(new Set(conflicts.map((x) => x.key)).size).toBe(conflicts.length);

    const a = ha(false);
    const b = ha(true);
    for (const k of Object.keys(a.by)) expect(b.by[k], k).toBeCloseTo(a.by[k], 1);
    expect(a.by[cemetery]).toBeCloseTo(4.26, 1);
    expect(a.notes).toMatch(/giữ "Đất nghĩa trang, nghĩa địa \(Hiện trạng\)", bỏ "Đất ở \(Hiện trạng\)" \(OBJECTID giữ\/bỏ: \d+\/\d+/);
    const chosen = ha(false, { [c.key]: homes });
    expect(chosen.by[cemetery]).toBeCloseTo(4.26 - 2.26, 1);
  }, 60_000);
});
