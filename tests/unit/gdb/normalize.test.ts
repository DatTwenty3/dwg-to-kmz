import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { collectGdbs, readCatalog, runCheck, type GdbEntry } from '@/lib/gdb';
import { carriedEntries, carryFiles } from '@/lib/gdb/carry';
import { fixGdalOutput } from '@/lib/gdb/gdalFix';
import { areaLayers, executePlan, fixClassName, invalidAreas, invalidAreasNote, pascalName, planNormalization, schemaKey, type NormalizeSource } from '@/lib/gdb/normalize';
import { domainCode, tt16Wkt } from '@/lib/gdb/tt16Schema';
import { buildSchemaGpkg } from '@/lib/gdb/schemaGpkg';
import { TT16_SCHEMA } from '@/lib/gdb/tt16Schema';
import { auditGdbs, fixSourceTopology } from '@/lib/gdb/topologyCheck';
import { landUseOfAppendixName } from '@/lib/dwg2gdb/tt16Symbols';
import { placeFromReport } from '@/lib/gdb/planPlace';
import { readTable } from '@/lib/gdb';
import { headerRowCount } from '@/lib/gdb/filegdb';
import { unreadableText } from '@/lib/gdb/unreadable';
import initSqlJs from 'sql.js';
import { FIXTURE_HAMGIANG, FIXTURE_HOSOGIS } from '../fixtures';

function walk(dir: string, root: string, out: GdbEntry[] = []): GdbEntry[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, root, out);
    else if (!n.endsWith('.zip') && !n.endsWith('.lock')) out.push({ path: relative(root, p).replace(/\\/g, '/'), read: async () => readFileSync(p) });
  }
  return out;
}

describe('names', () => {
  it('fixes class / group names to the rule', () => {
    expect(pascalName('cây xanh đô thị')).toBe('CayXanhDoThi');
    expect(fixClassName('Cây_xanh_P', 'P')).toBe('CayXanh_P');
    expect(fixClassName('RanhGioiHanhChinh_L', 'L')).toBe('RanhGioiHanhChinh_L');
    expect(fixClassName('DuongBo', 'L')).toBe('DuongBo_L');
    expect(fixClassName('TramBom_A', 'P')).toBe('TramBom_P');
  });
});

describe('missing databases', () => {
  it('creates the missing databases on the template frame, NenDiaHinh with its 4 classes', () => {
    const cls = { name: 'ChucNangSuDungDat_A', path: '', dataset: 'HienTrangSuDungDat', alias: '', shapeType: 'esriGeometryPolygon', geom: 'A' as const, srName: null, wkt: '', extent: null, fields: [{ name: 'Shape', alias: '', type: 'geometry' as const, length: 0, nullable: true }], rowCount: 1, rows: function* () {} };
    const src = { key: 's0', name: 'HienTrang.gdb', database: 'HienTrang', catalog: { datasets: ['HienTrangSuDungDat'], classes: [cls], tables: [] } };
    const plan = planNormalization([src], { maHoSoQH: '86QHC1000001', maThongTinQH: '862611000001', createMissingDatabases: true });
    expect(plan.outputs).toEqual(['HienTrang', 'QuyHoach', 'NenDiaHinh', 'MocGioi']);
    expect(plan.schemas).toEqual(['HienTrang', 'QuyHoach', 'NenDiaHinh', 'MocGioi']);
    const nen = plan.steps.filter((s) => s.out === 'NenDiaHinh');
    expect(nen.map((s) => s.label)).toEqual(['NenDiaHinh / DiemDoCao_P', 'NenDiaHinh / DuongDongMuc_L', 'NenDiaHinh / GhiChu_P', 'NenDiaHinh / NenDiaHinh_L']);
    expect(nen.every((s) => s.features === 0 && s.source === schemaKey('NenDiaHinh'))).toBe(true);
    expect(plan.notes.some((n) => /NenDiaHinh.gdb theo mẫu của Bộ Xây dựng \(1 nhóm, 4 lớp/.test(n))).toBe(true);
    // The uploaded class: created from the template, then its feature appended with the template fields.
    const ht = plan.steps.filter((s) => s.out === 'HienTrang' && s.label === 'HienTrangSuDungDat / ChucNangSuDungDat_A');
    expect(ht.map((s) => s.source)).toEqual([schemaKey('HienTrang'), 's0']);
    expect(ht[0].args).toContain('LAYER_ALIAS=Chức năng sử dụng đất');
    expect(ht[1].args).toContain('-append');
    expect(ht[1].args).toContain('-makevalid'); // areas go through GEOS MakeValid when written
    expect(ht[1].args.join(' ')).toMatch(/'1' AS character\(50\)\) AS trangThaiQuyHoach/);
    expect(planNormalization([src], { maHoSoQH: '86QHC1000001', maThongTinQH: '862611000001', createMissingDatabases: false }).outputs).toEqual(['HienTrang']);
  });
});

describe('a class whose table cannot be read', () => {
  const cls = (name: string, more: object) => ({ name, path: '', dataset: 'QuyHoachSuDungDat', alias: '', shapeType: 'esriGeometryPolygon', geom: 'A' as const, srName: null, wkt: '', extent: null, fields: [], rowCount: 0, rows: function* () {}, ...more });

  it('is left out and named with its features, not replaced by an empty class; plain tables are told', () => {
    const src = { key: 's0', name: 'QuyHoach.gdb', database: 'QuyHoach', catalog: { datasets: ['QuyHoachSuDungDat'], classes: [cls('ChucNangSuDungDat_A', { error: 'Bảng dạng 64-bit (ArcGIS Pro 3.2+) chưa hỗ trợ', errorRows: 622 })], tables: [{ name: 'ThuyetMinh', dataset: null }] } };
    const p = planNormalization([src], { maHoSoQH: '86QHC1000001', maThongTinQH: '862611000001', createMissingDatabases: false });
    expect(p.steps.some((s) => s.args.includes('ChucNangSuDungDat_A'))).toBe(false);
    expect(p.unreadable.map(unreadableText)).toEqual(['QuyHoach / ChucNangSuDungDat_A (622 đối tượng): Bảng dạng 64-bit (ArcGIS Pro 3.2+) chưa hỗ trợ']);
    expect(p.notes.join(' | ')).toMatch(/1 bảng không có hình học .*ThuyetMinh/);
  });

  it('the header alone tells how many rows a 64-bit or a cut-off table holds', () => {
    const v4 = new DataView(new ArrayBuffer(2000));
    v4.setUint32(0, 4, true);
    v4.setBigUint64(16, BigInt(622), true);
    expect(headerRowCount(v4.buffer)).toBe(622);
    expect(() => readTable(v4.buffer, new ArrayBuffer(16))).toThrow(expect.objectContaining({ rowCount: 622, message: expect.stringMatching(/64-bit/) }));
    const cut = new DataView(new ArrayBuffer(100));
    cut.setUint32(0, 3, true);
    cut.setUint32(4, 12, true);
    cut.setBigUint64(32, BigInt(5000), true);
    expect(() => readTable(cut.buffer, new ArrayBuffer(16))).toThrow(expect.objectContaining({ rowCount: 12, message: expect.stringMatching(/cắt cụt/) }));
  });
});

describe('elevations under the older field name (doCao, the template of the two sample dossiers)', () => {
  type Row = Record<string, string | number | null>;
  const spot = (rows: Row[], types: Record<string, 'float64' | 'string'>) => ({
    name: 'DiemDoCao_P', path: '\\NenDiaHinh\\DiemDoCao_P', dataset: 'NenDiaHinh', alias: '', shapeType: 'esriGeometryPoint', geom: 'P' as const, srName: null, wkt: '', extent: null,
    fields: Object.entries(types).map(([name, type]) => ({ name, alias: '', type, length: type === 'string' ? 50 : 0, nullable: true })),
    rowCount: rows.length,
    rows: function* () { yield* rows; },
  });
  const plan = (rows: Row[], types: Record<string, 'float64' | 'string'>) => {
    const p = planNormalization([{ key: 's0', name: 'NenDiaHinh.gdb', database: 'NenDiaHinh', catalog: { datasets: ['NenDiaHinh'], classes: [spot(rows, types)], tables: [] } }], { maHoSoQH: '86QHC1000001', maThongTinQH: '862611000001', createMissingDatabases: false });
    return { sql: p.steps.find((s) => s.source === 's0')!.args.join(' '), notes: p.notes.join(' | ') };
  };

  it('doCao fills caoDo, also when an empty caoDo stands beside it; a filled caoDo wins', () => {
    expect(plan([{ doCao: 1.5 }], { doCao: 'float64' }).sql).toMatch(/"?doCao"? AS caoDo/);
    expect(plan([{ doCao: 1.5, caoDo: null }], { doCao: 'float64', caoDo: 'float64' }).sql).toMatch(/"?doCao"? AS caoDo/);
    expect(plan([{ doCao: 1.5, caoDo: 2 }], { doCao: 'float64', caoDo: 'float64' }).sql).toMatch(/"?caoDo"? AS caoDo/);
  });

  it('a dropped field that held data is named, an empty one is not', () => {
    const { notes } = plan([{ caoDo: 1, huongChu: '45', rong: null }], { caoDo: 'float64', huongChu: 'string', rong: 'string' });
    expect(notes).toMatch(/Trường dư có dữ liệu đã bỏ: NenDiaHinh\/DiemDoCao_P\.huongChu \(1 giá trị\)/);
    expect(notes).not.toContain('.rong');
  });
});

const OPTS = { maHoSoQH: process.env.NORM_MAHOSO ?? '86QHC1000001', maThongTinQH: process.env.NORM_MATHONGTIN ?? '862511000001', createMissingDatabases: true };

// One GDAL for the whole file, like the browser worker (gdal3.js keeps global state); each run writes to its own
// output prefix in the shared output folder.
// (GDAL_WORK: another folder, for parts of this file run at the same time in several processes.)
const WORK = process.env.GDAL_WORK ?? 'node_modules/.cache/gdal-normalize';
const errs: string[] = [];
type Gdal = { open: (p: string[], o: string[], v: string[]) => Promise<{ errors: string[]; datasets: { path: string }[] }> } & Parameters<typeof executePlan>[0];
let gdalPromise: Promise<Gdal> | null = null;
const gdal = () =>
  (gdalPromise ??= (async () => {
    rmSync(WORK, { recursive: true, force: true });
    mkdirSync(`${WORK}/out`, { recursive: true });
    // @ts-expect-error — gdal3.js ships no types for its Node entry.
    const { default: initGdalJs } = await import('gdal3.js/node.js');
    return initGdalJs({ path: 'node_modules/gdal3.js/dist/package', dest: `${WORK}/out`, logHandler: () => {}, errorHandler: (m: string) => errs.push(m) });
  })());

async function normalizeFixture(dir: string, tag: string, place?: string) {
  const entries = walk(dir, join(dir, '..'));
  const before = await runCheck(entries, undefined, { provinceCode: '86' });
  const { gdbs } = collectGdbs(entries);
  const Gdal = await gdal();
  const work = `${WORK}/${tag}`;
  mkdirSync(`${work}/in`, { recursive: true });
  const sources: NormalizeSource[] = [];
  const paths: string[] = [];
  for (let i = 0; i < gdbs.length; i++) {
    const g = gdbs[i];
    const zip = new JSZip();
    for (const [, e] of g.files) zip.file(`${g.name}/${e.path.slice(e.path.lastIndexOf('/') + 1)}`, await e.read());
    const key = `s${i}_${g.name.replace(/\.gdb$/i, '')}`;
    writeFileSync(`${work}/in/${key}.gdb.zip`, await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    paths.push(`${work}/in/${key}.gdb.zip`);
    sources.push({ key, name: g.name, database: before.gdbs.find((r) => r.dir === g.dir)?.database ?? null, catalog: await readCatalog(g) });
  }
  // Topology fixed first, as the worker does: changed classes are read from GeoJSON (zipped, opened with the rest).
  const t1 = Date.now();
  const diaDiem = place ?? placeFromReport(before, '86') ?? 'Xã thử nghiệm, tỉnh Vĩnh Long';
  const topo = fixSourceTopology(sources, { diaDiem });
  const topoMs = Date.now() - t1;
  for (const s of sources) {
    s.topology = topo.overrides.get(s.key);
    s.added = topo.added.get(s.key);
  }
  for (const l of topo.layers) {
    const z = new JSZip();
    z.file(l.fileName, l.json);
    writeFileSync(`${work}/in/${l.fileName}.zip`, await z.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    paths.push(`${work}/in/${l.fileName}.zip`);
  }
  const plan = planNormalization(sources, { ...OPTS, diaDiem });
  const SQL = await initSqlJs();
  for (const db of plan.schemas) {
    const zip = new JSZip();
    zip.file(`${schemaKey(db)}.gpkg`, buildSchemaGpkg(SQL, db));
    writeFileSync(`${work}/in/${schemaKey(db)}.gpkg.zip`, await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    paths.push(`${work}/in/${schemaKey(db)}.gpkg.zip`);
  }
  const opened = await Gdal.open(paths, [], ['vsizip']);
  expect(opened.errors).toEqual([]);
  const datasets = new Map<string, unknown>(opened.datasets.map((d: { path: string }) => [d.path.replace(/^.*\//, '').replace(/\.(gdb|gpkg|geojson)\.zip$/, ''), d]));
  const t0 = Date.now();
  try {
    await executePlan(Gdal, datasets, plan, `${tag}_`);
  } catch (e) {
    throw new Error(`${(e as Error).message}\nGDAL: ${errs.slice(-4).join(' | ')}`);
  }
  const ms = Date.now() - t0;
  const raw = walk(`${WORK}/out`, `${WORK}/out`).filter((e) => e.path.startsWith(`${tag}_`));
  const outEntries = fixGdalOutput(await Promise.all(raw.map(async (e) => ({ path: e.path.replace(`${tag}_`, 'HoSoGIS/'), bytes: new Uint8Array(await e.read()) }))));
  // The folder's other files (.qgz, .gpkg…), as the worker does.
  const written = new Map(await Promise.all(collectGdbs(outEntries).gdbs.map(async (g) => [g.name, await readCatalog(g)] as const)));
  const carried = await carryFiles(
    carriedEntries(entries, gdbs),
    sources.flatMap((s) => {
      const to = plan.outputOf?.[s.key];
      const cat = written.get(`${to}.gdb`);
      return to && cat ? [{ from: s.name, to, before: s.catalog, after: cat }] : [];
    }),
  );
  const all = [...outEntries, ...carried.files.map((f) => ({ ...f, read: async () => f.bytes }))];
  const after = await runCheck(all, undefined, { provinceCode: '86' });
  const audit = await auditGdbs(collectGdbs(outEntries).gdbs);
  return { before, after, plan, ms, errs, outEntries, all, carried, topo, topoMs, audit, sources };
}

describe('geometry after writing', () => {
  it('an invalid area (a bow-tie) is made valid by the normalisation, and the check reads it back', async () => {
    const Gdal = (await gdal()) as Gdal & { ogrinfo: (d: unknown, o: string[]) => Promise<unknown>; close: (d: unknown) => Promise<void> };
    const work = `${WORK}/bowtie`;
    mkdirSync(`${work}/in`, { recursive: true });
    const x = 580000;
    const y = 1100000;
    const geojson = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { phanLoai: 'Đất ở' }, geometry: { type: 'MultiPolygon', coordinates: [[[[x, y], [x + 20, y + 20], [x + 20, y], [x, y + 20], [x, y]]]] } },
        { type: 'Feature', properties: { phanLoai: 'Đất lúa' }, geometry: { type: 'MultiPolygon', coordinates: [[[[x + 50, y], [x + 70, y], [x + 70, y + 20], [x + 50, y + 20], [x + 50, y]]]] } },
      ],
    };
    writeFileSync(`${work}/in/ChucNangSuDungDat_A.geojson`, JSON.stringify(geojson));
    const src = await Gdal.open([`${work}/in/ChucNangSuDungDat_A.geojson`], [], []);
    await Gdal.ogr2ogr(src.datasets[0], ['-f', 'OpenFileGDB', '-a_srs', tt16Wkt(105.5, 3), '-nlt', 'MULTIPOLYGON', '-nln', 'ChucNangSuDungDat_A', '-lco', 'FEATURE_DATASET=HienTrangSuDungDat'], 'bowtie1_HienTrang');
    const stage1 = walk(`${WORK}/out/bowtie1_HienTrang.gdb`, `${WORK}/out`).map((e) => ({ ...e, path: e.path.replace('bowtie1_', '') }));
    const g = collectGdbs(stage1).gdbs[0];
    const catalog = await readCatalog(g);
    expect(areaLayers(catalog.classes)).toEqual(['ChucNangSuDungDat_A']);
    const before = await Gdal.open([`${WORK}/out/bowtie1_HienTrang.gdb`], [], []);
    const bad = await invalidAreas(Gdal, before.datasets[0], ['ChucNangSuDungDat_A']);
    expect(bad.map((b) => b.count)).toEqual([1]);
    expect(invalidAreasNote('HienTrang', bad)).toMatch(/còn 1 vùng không hợp lệ ở ChucNangSuDungDat_A \(OBJECTID 1;/);

    const zip = new JSZip();
    for (const [, e] of g.files) zip.file(`HienTrang.gdb/${e.path.slice(e.path.lastIndexOf('/') + 1)}`, await e.read());
    writeFileSync(`${work}/in/s0.gdb.zip`, await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    const plan = planNormalization([{ key: 's0', name: 'HienTrang.gdb', database: 'HienTrang', catalog }], { ...OPTS, createMissingDatabases: false });
    const SQL = await initSqlJs();
    const schema = new JSZip();
    schema.file(`${schemaKey('HienTrang')}.gpkg`, buildSchemaGpkg(SQL, 'HienTrang'));
    writeFileSync(`${work}/in/${schemaKey('HienTrang')}.gpkg.zip`, await schema.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    const opened = await Gdal.open([`${work}/in/s0.gdb.zip`, `${work}/in/${schemaKey('HienTrang')}.gpkg.zip`], [], ['vsizip']);
    await executePlan(Gdal, new Map<string, unknown>(opened.datasets.map((d) => [d.path.replace(/^.*\//, '').replace(/\.(gdb|gpkg)\.zip$/, ''), d])), plan, 'bowtie2_');
    const after = await Gdal.open([`${WORK}/out/bowtie2_HienTrang.gdb`], [], []);
    const left = await invalidAreas(Gdal, after.datasets[0], ['ChucNangSuDungDat_A']);
    expect(left).toEqual([]);
    expect(invalidAreasNote('HienTrang', left)).toBe('HienTrang: kiểm lại hình học sau khi ghi — mọi vùng hợp lệ');
    const n = (await Gdal.ogrinfo(after.datasets[0], ['-ro', '-dialect', 'SQLite', '-sql', 'SELECT count(*) AS n, sum(ST_Area(Shape)) AS a FROM ChucNangSuDungDat_A', '-features'])) as {
      layers: { features: { properties: { n: number; a: number } }[] }[];
    };
    expect(n.layers[0].features[0].properties.n).toBe(2);
    expect(n.layers[0].features[0].properties.a).toBeCloseTo(200 + 400, 3);
  }, 120_000);
});

describe('topology fixed by the normalisation', () => {
  it('overlapping areas, a line past its crossing and a line beyond the boundary are fixed; attributes and OBJECTID kept', async () => {
    const Gdal = (await gdal()) as Gdal & { close: (d: unknown) => Promise<void> };
    const work = `${WORK}/topo`;
    mkdirSync(`${work}/in`, { recursive: true });
    const x = 580000;
    const y = 1100000;
    const sq = (x0: number, y0: number, x1: number, y1: number) => [[[[x + x0, y + y0], [x + x1, y + y0], [x + x1, y + y1], [x + x0, y + y1], [x + x0, y + y0]]]];
    const layer = (name: string, dataset: string, nlt: string, features: object[]) => {
      writeFileSync(`${work}/in/${name}.geojson`, JSON.stringify({ type: 'FeatureCollection', name, features }));
      return { name, dataset, nlt };
    };
    const layers = [
      layer('RanhGioiQuyHoach_A', 'ViTriRanhGioi', 'MULTIPOLYGON', [{ type: 'Feature', properties: { phanLoai: 'Ranh', diaDiemQH: '', ngayQDQH: '2025-03-04T00:00:00' }, geometry: { type: 'MultiPolygon', coordinates: sq(0, 0, 500, 500) } }]),
      layer('ChucNangSuDungDat_A', 'QuyHoachSuDungDat', 'MULTIPOLYGON', [
        { type: 'Feature', properties: { phanLoai: 'Đất ở', tenDoiTuong: 'Lô A', danSo: 120 }, geometry: { type: 'MultiPolygon', coordinates: sq(10, 10, 110, 110) } },
        { type: 'Feature', properties: { phanLoai: 'Đất ở', tenDoiTuong: 'NHÀ PHƯƠNG THẠNHÏ', danSo: 80 }, geometry: { type: 'MultiPolygon', coordinates: sq(100, 10, 200, 110) } },
      ]),
      layer('MangLuoiGiaoThongDuongBo_L', 'QuyHoachGiaoThong', 'MULTILINESTRING', [
        { type: 'Feature', properties: { phanLoai: 'Đường', tenDoiTuong: 'Đường 1', ghiChu: '' }, geometry: { type: 'MultiLineString', coordinates: [[[x + 0, y + 300], [x + 400, y + 300]]] } },
        { type: 'Feature', properties: { phanLoai: 'Đường', tenDoiTuong: 'Đường 2', ghiChu: '' }, geometry: { type: 'MultiLineString', coordinates: [[[x + 200, y + 200], [x + 200, y + 300.6]]] } },
        { type: 'Feature', properties: { phanLoai: 'Đường', tenDoiTuong: '', ghiChu: '' }, geometry: { type: 'MultiLineString', coordinates: [[[x + 450, y + 400], [x + 650, y + 400]]] } },
      ]),
    ];
    for (const l of layers) {
      const src = await Gdal.open([`${work}/in/${l.name}.geojson`], [], []);
      const first = l === layers[0];
      await Gdal.ogr2ogr(src.datasets[0], ['-f', 'OpenFileGDB', ...(first ? [] : ['-update']), '-a_srs', tt16Wkt(105.5, 3), '-nlt', l.nlt, '-nln', l.name, '-lco', `FEATURE_DATASET=${l.dataset}`], 'topo1_QuyHoach');
    }
    const stage1 = walk(`${WORK}/out/topo1_QuyHoach.gdb`, `${WORK}/out`).map((e) => ({ ...e, path: e.path.replace('topo1_', '') }));
    const g = collectGdbs(stage1).gdbs[0];
    const sources: NormalizeSource[] = [{ key: 's0', name: 'QuyHoach.gdb', database: 'QuyHoach', catalog: await readCatalog(g) }];
    expect((await auditGdbs([g])).map((r) => r.note)).toEqual([expect.stringMatching(/ChucNangSuDungDat_A: 1 cặp vùng chồng nhau.*MangLuoiGiaoThongDuongBo_L: 1 đối tượng ra ngoài ranh, 1 đầu đường/)]);

    // The boundary is rewritten for its empty diaDiem (read under its old name).
    const topo = fixSourceTopology(sources, { diaDiem: 'Xã Ngũ Lạc, tỉnh Vĩnh Long' });
    expect(topo.layers.map((l) => l.cls).sort()).toEqual(['ChucNangSuDungDat_A', 'MangLuoiGiaoThongDuongBo_L', 'RanhGioiQuyHoach_A']);
    expect(topo.notes.join(' | ')).toMatch(/điền diaDiem .* cho 1 ranh/);
    expect(topo.notes.join(' | ')).toMatch(/Khoét 1 vùng/);
    // Attributes as hosoquyhoach.gis.vn checks them: the empty name, the font error, phanLoai outside Phụ lục I.
    expect(topo.notes.join(' | ')).toMatch(/điền tenDoiTuong cho 1 .*đổi phanLoai của 3 .*sửa lỗi bảng mã font .* 1 đối tượng/);
    const paths = [`${work}/in/s0.gdb.zip`];
    const zip = new JSZip();
    for (const [, e] of g.files) zip.file(`QuyHoach.gdb/${e.path.slice(e.path.lastIndexOf('/') + 1)}`, await e.read());
    writeFileSync(paths[0], await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    for (const l of topo.layers) {
      const z = new JSZip();
      z.file(l.fileName, l.json);
      writeFileSync(`${work}/in/${l.fileName}.zip`, await z.generateAsync({ type: 'uint8array', compression: 'STORE' }));
      paths.push(`${work}/in/${l.fileName}.zip`);
    }
    sources[0].topology = topo.overrides.get('s0');
    sources[0].added = topo.added.get('s0');
    const plan = planNormalization(sources, { ...OPTS, createMissingDatabases: false });
    expect(plan.steps.filter((s) => /^t[0-9]+$/.test(s.source)).map((s) => s.label).sort()).toEqual(['QuyHoachGiaoThong / MangLuoiGiaoThongDuongBo_L', 'QuyHoachSuDungDat / ChucNangSuDungDat_A', 'ViTriRanhGioi / RanhGioiQuyHoach_A']);
    const SQL = await initSqlJs();
    const schema = new JSZip();
    schema.file(`${schemaKey('QuyHoach')}.gpkg`, buildSchemaGpkg(SQL, 'QuyHoach'));
    writeFileSync(`${work}/in/${schemaKey('QuyHoach')}.gpkg.zip`, await schema.generateAsync({ type: 'uint8array', compression: 'STORE' }));
    paths.push(`${work}/in/${schemaKey('QuyHoach')}.gpkg.zip`);
    const opened = await Gdal.open(paths, [], ['vsizip']);
    expect(opened.errors).toEqual([]);
    const key = (p: string) => p.replace(/^.*\//, '').replace(/\.(gdb|gpkg|geojson)\.zip$/, '');
    await executePlan(Gdal, new Map<string, unknown>(opened.datasets.map((d) => [key(d.path), d])), plan, 'topo2_');

    const out = walk(`${WORK}/out/topo2_QuyHoach.gdb`, `${WORK}/out`).map((e) => ({ ...e, path: e.path.replace('topo2_', '') }));
    const og = collectGdbs(out).gdbs[0];
    expect((await auditGdbs([og]))[0].note).toMatch(/không còn vùng chồng nhau/);
    const cat = await readCatalog(og);
    const land = [...cat.classes.find((c) => c.name === 'ChucNangSuDungDat_A')!.rows()];
    expect(land.map((r) => [r.OBJECTID, r.tenDoiTuong, r.danSo, r.maDoiTuong])).toEqual([
      [1, 'Lô A', 120, '86QHC1000001-ChucNangSuDungDat_A-1'],
      [2, 'NHÀ PHƯƠNG THẠNH', 80, '86QHC1000001-ChucNangSuDungDat_A-2'],
    ]);
    const roads = [...cat.classes.find((c) => c.name === 'MangLuoiGiaoThongDuongBo_L')!.rows()];
    // Đường 3 runs 150 m past the boundary: cut to its 50 m inside.
    expect(roads.map((r) => [r.OBJECTID, r.tenDoiTuong, Math.round(Number(r.Shape_Length))])).toEqual([[1, 'Đường 1', 400], [2, 'Đường 2', 100], [3, 'Tim đường', 50]]);
    expect(roads.map((r) => [r.phanLoai, r.ghiChu])).toEqual([['Tim đường', 'Đường'], ['Tim đường', 'Đường'], ['Tim đường', 'Đường']]);
    expect(land.every((r) => landUseOfAppendixName(String(r.phanLoai)))).toBe(true);
    const ranh = [...cat.classes.find((c) => c.name === 'RanhGioiQuyHoach_A')!.rows()];
    expect(ranh).toHaveLength(1);
    expect(ranh[0].diaDiem).toBe('Xã Ngũ Lạc, tỉnh Vĩnh Long');
    expect(ranh[0]).not.toHaveProperty('diaDiemQH');
    expect(Object.keys(land[0])).toContain('kyHieuOQH');
    // Fields the uploaded tables do not have, derived from the data and written by GDAL.
    expect(land.map((r) => r.chucNangSuDungDatMuc1)).toEqual([domainCode('QuyHoach', 'ChucNangSuDungDatM1', 'Đất ở'), domainCode('QuyHoach', 'ChucNangSuDungDatM1', 'Đất ở')]);
    expect(land.every((r) => r.chucNangSuDungDatMuc1)).toBe(true);
    expect(roads.map((r) => Math.round(Number(r.chieuDai)))).toEqual([400, 100, 50]);
    expect(ranh[0].dienTichQH).toBeCloseTo(25, 1);
  }, 120_000);
});

/** Every template class is in the output with the template's fields (order, type, alias, domain), alias, group and shape type. */
async function expectTemplate(entries: GdbEntry[]) {
  for (const g of collectGdbs(entries).gdbs) {
    const db = g.name.replace(/\.gdb$/i, '');
    const cat = await readCatalog(g);
    const items = readTable(await g.files.get('a00000004.gdbtable')!.read(), await g.files.get('a00000004.gdbtablx')!.read());
    const defs = new Map([...items.rows()].map((r) => [String(r.Path ?? ''), String(r.Definition ?? '')]));
    for (const ds of TT16_SCHEMA.databases[db] ?? [])
      for (const spec of ds.classes) {
        const c = cat.classes.find((x) => x.name === spec.name);
        expect(c, `${db} ${spec.name}`).toBeDefined();
        expect(c!.dataset).toBe(ds.name);
        expect(c!.shapeType).toBe({ A: 'esriGeometryPolygon', L: 'esriGeometryPolyline', P: 'esriGeometryPoint' }[spec.geom]);
        const fields = c!.fields.filter((f) => f.type !== 'objectid' && f.type !== 'geometry' && !/^shape_(length|area)$/i.test(f.name));
        expect(fields.map((f) => `${f.name}|${f.alias}|${f.type}|${f.type === 'string' ? f.length : ''}`), `${db} ${spec.name}`).toEqual(
          spec.fields.map((f) => `${f.name}|${f.alias}|${f.type}|${f.type === 'string' ? f.length : ''}`),
        );
        const def = defs.get(c!.path) ?? '';
        expect(def, `${db} ${spec.name} alias`).toContain(`<AliasName>${spec.alias}</AliasName>`);
        for (const f of spec.fields.filter((x) => x.domain)) expect(def, `${spec.name}.${f.name}`).toMatch(new RegExp(`<Name>${f.name}</Name>(?:(?!</GPFieldInfoEx>)[\\s\\S])*<DomainName>${f.domain}</DomainName>`));
        expect(def).not.toContain('esriGeometryLine<');
      }
  }
}

for (const [tag, dir] of [
  ['nhilong', FIXTURE_HOSOGIS],
  ['hamgiang', FIXTURE_HAMGIANG],
] as const) {
  describe.skipIf(!existsSync(dir))(`Chuẩn hóa TT16 — ${tag}`, () => {
    it('rebuilds every geodatabase to the circular, geometry untouched', async () => {
      const { before, after, plan, ms, errs, outEntries, topo, topoMs, audit, sources } = await normalizeFixture(dir, tag);
      const sourcesOf = (db: string | null) => sources.filter((s) => s.database === db).map((s) => s.key);
      console.log(`${tag}: ${plan.steps.length} steps in ${ms} ms, topology ${topoMs} ms`, plan.notes, topo.notes, audit.map((a) => a.note), errs.slice(-3));
      // Topology: nothing left for the check after writing. A class whose union cannot be computed (Hàm Giang's
      // PhanVungSDDkhac_A, 15k polygons) has its gaps unchecked, said so — and nothing else found.
      for (const a of audit) {
        for (const f of a.found) expect([f.overlaps, f.gaps, f.outside, f.duplicateLines, f.shortEnds], `${a.db} ${f.cls}`).toEqual([0, 0, 0, 0, 0]);
        expect(a.note, a.db).toMatch(/kiểm topology sau khi ghi (— không còn|— các lớp đã kiểm không còn lỗi tự sửa được|còn — [A-Za-z_]+: không kiểm được khe hở)/);
      }
      expect(after.gdbs.map((g) => g.fileName).sort()).toEqual(['HienTrang.gdb', 'MocGioi.gdb', 'NenDiaHinh.gdb', 'QuyHoach.gdb']);
      for (const g of after.gdbs) {
        // Every required group is there, every class has exactly the 6 fields, codes valid.
        expect(g.counts.datasets.present).toBe(g.counts.datasets.expected);
        for (const c of [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses]) {
          expect(c.status, `${g.fileName} ${c.name}: ${JSON.stringify(c.issues)} ${JSON.stringify(c.fields.flatMap((f) => f.issues))}`).not.toBe('error');
          expect(c.extraFields).toEqual([]);
        }
        // Same number of features per class as before, but those the topology fix took out (outside the boundary,
        // covered by smaller areas).
        const src = before.gdbs.find((b) => b.database === g.database);
        if (src)
          for (const c of src.datasets.flatMap((d) => d.classes).concat(src.rootClasses)) {
            if (c.rowCount === null || c.status === 'absent') continue;
            const out = [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses].find((x) => (x.actualName ?? x.name).toLowerCase() === (c.actualName ?? c.name).toLowerCase());
            const fixed = topo.layers.find((l) => l.cls.toLowerCase() === (c.actualName ?? c.name).toLowerCase() && sourcesOf(g.database).includes(l.source));
            const emptied = sources.some((s) => sourcesOf(g.database).includes(s.key) && s.topology?.get((c.actualName ?? c.name).toLowerCase()) === '');
            expect(out?.rowCount, `${g.fileName} ${c.name}`).toBe(fixed ? fixed.features : emptied ? 0 : c.rowCount);
          }
      }
      // Every group (empty ones created by the normalisation included) has the "đúng hệ tọa độ" verdict.
      for (const g of after.gdbs) {
        expect(g.crs?.status, g.fileName).toBe('ok');
        for (const d of g.datasets) if (d.actualName) expect(d.crs?.status, `${g.fileName} ${d.name}`).toBe('ok');
      }
      // Elevations: every spot height / contour written has the value it had (read under doCao, the older name).
      let heights = 0;
      for (const g of collectGdbs(outEntries).gdbs) {
        const out = await readCatalog(g);
        for (const s of sources.filter((x) => `${x.database}.gdb` === g.name))
          for (const c of s.catalog.classes) {
            if (!c.fields.some((f) => f.name === 'doCao')) continue;
            const was = new Map([...c.rows()].map((r) => [r.OBJECTID, r.doCao]));
            for (const r of out.classes.find((x) => x.name === c.name)?.rows() ?? []) {
              const v = was.get(r.OBJECTID);
              if (v === null || v === undefined || String(v).trim() === '') continue;
              heights++;
              if (Math.abs(Number(r.caoDo) - Number(String(v).replace(',', '.'))) > 1e-6) throw new Error(`${g.name} ${c.name} ${r.OBJECTID}: ${v} → ${r.caoDo}`);
            }
          }
      }
      expect(heights).toBeGreaterThan(1000);
      expect(after.maHoSo.map(([v]) => v)).toEqual([OPTS.maHoSoQH]);
      expect(after.maThongTin.map(([v]) => v)).toEqual([OPTS.maThongTinQH]);
      await expectTemplate(outEntries);
    }, 900_000);
  });
}

// Chuẩn hóa một HoSoGIS bất kỳ từ dòng lệnh, như nút "Chuẩn hóa TT16":
//   NORM_DIR=<thư mục HoSoGIS> NORM_OUT=<thư mục ghi> NORM_PLACE="Xã …, tỉnh …" npx vitest run tests/unit/gdb/normalize.test.ts -t "NORM_DIR"
const NORM_DIR = process.env.NORM_DIR;
describe.skipIf(!NORM_DIR || !existsSync(NORM_DIR))('Chuẩn hóa TT16 — NORM_DIR', () => {
  it('normalises the folder and audits what was written', async () => {
    const { after, audit, topo, topoMs, ms, all, carried } = await normalizeFixture(NORM_DIR!, 'normdir', process.env.NORM_PLACE);
    const out = process.env.NORM_OUT;
    if (out) {
      for (const e of all) {
        const p = join(out, e.path);
        mkdirSync(join(p, '..'), { recursive: true });
        writeFileSync(p, e.bytes);
      }
    }
    const report = {
      topoMs,
      ms,
      carried: carried.notes,
      folder: after.issues,
      topoNotes: topo.notes,
      check: after.gdbs.map((g) => ({ name: g.database, errors: g.counts.errors, warnings: g.counts.warnings,
        details: [...g.issues, ...g.datasets.flatMap((d) => [...d.issues, ...d.classes.flatMap((c) => [...c.issues, ...c.fields.flatMap((f) => f.issues)].map((x) => ({ ...x, text: `${c.name}: ${x.text}` })))]), ...g.rootClasses.flatMap((c) => [...c.issues, ...c.fields.flatMap((f) => f.issues)].map((x) => ({ ...x, text: `${c.name}: ${x.text}` })))]
          .filter((x) => x.level !== 'info')
          .map((x) => `${x.level} ${x.text} ${x.example ?? ''}`),
      })),
      audit: audit.map((a) => ({ db: a.db, note: a.note, found: a.found })),
    };
    if (out) writeFileSync(join(out, 'CHUANHOA_BAOCAO.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2).slice(0, 20000));
  }, 1_800_000);
});
