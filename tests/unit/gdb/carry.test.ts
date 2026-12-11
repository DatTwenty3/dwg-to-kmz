import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { carriedEntries, carryFiles, updateQgs, type CarriedGdb } from '@/lib/gdb/carry';
import { collectGdbs, type GdbCatalog, type GdbEntry } from '@/lib/gdb';

const file = (path: string, s = 'x'): GdbEntry => ({ path, read: async () => new TextEncoder().encode(s) });
const catalog = (name: string, rows: [number, string][]): GdbCatalog => ({
  datasets: [],
  tables: [],
  classes: [
    {
      name, path: '', dataset: null, alias: name, shapeType: 'esriGeometryPolygon', geom: 'A', srName: null, wkt: '', extent: null, rowCount: rows.length,
      fields: [{ name: 'OBJECTID', type: 'objectid' }, { name: 'phanLoai', type: 'string' }] as never,
      rows: function* () {
        for (const [OBJECTID, phanLoai] of rows) yield { OBJECTID, phanLoai };
      },
    },
  ],
});
const CLS = 'ChucNangSuDungDat_A';
const qgs = (gdb = 'QuyHoach.gdb', cls = CLS) =>
  `<qgis><layer-tree-layer id="a" source="./${gdb}|layername=${cls}"/><projectlayers>` +
  `<maplayer><datasource>./Plan.gpkg|layername=cad_duong</datasource><renderer-v2 type="RuleRenderer"/></maplayer>` +
  `<maplayer type="vector"><datasource>./${gdb}|layername=${cls}</datasource><renderer-v2 type="categorizedSymbol" attr="phanLoai">` +
  `<categories><category value="Lúa" symbol="0" label="Lúa"/><category symbol="1" value="Vườn &amp; cây" label="Vườn"/><category value="" symbol="2" label="(chưa)"/></categories>` +
  `\n<symbols><symbol name="0"/></symbols></renderer-v2><labeling><text-style fieldName="tenDoiTuong" isExpression="0"/></labeling></maplayer></projectlayers></qgis>`;

describe('files carried into the normalised HoSoGIS', () => {
  it('keeps what lies next to the geodatabases, not their files, junk or nested zips', () => {
    const entries = ['QuyHoach.gdb/a00000001.gdbtable', 'QuyHoach.gdb/x.lock', 'P.qgz', 'P.gpkg', 'doc/Thuyet minh.docx', 'Thumbs.db', 'HoSoGIS.zip', 'P.qgz~'].map((p) => file(`Xa A/${p}`));
    entries.push(file('khac/ngoai.txt'));
    expect(carriedEntries(entries, collectGdbs(entries).gdbs).map((e) => e.path)).toEqual(['HoSoGIS/P.qgz', 'HoSoGIS/P.gpkg', 'HoSoGIS/doc/Thuyet minh.docx']);
  });

  it('keeps files dropped beside bare .gdb folders, and none from inside a lone .gdb', () => {
    const entries = ['QuyHoach.gdb/a00000001.gdbtable', 'QuyHoach.gdb/a1.gdbtablx', 'P.qgz'].map((p) => file(p));
    expect(carriedEntries(entries, collectGdbs(entries).gdbs).map((e) => e.path)).toEqual(['HoSoGIS/P.qgz']);
  });

  const gdb = (to = 'QuyHoach', from = 'QuyHoach.gdb', cls = CLS): CarriedGdb => ({
    from,
    to,
    before: catalog(cls, [[1, 'Lúa'], [2, 'Vườn & cây'], [3, 'Vườn & cây']]),
    after: catalog(CLS, [[1, 'Lúa'], [2, 'Đất trồng trọt khác'], [3, 'Đất trồng trọt khác'], [4, 'Đất giao thông']]),
  });

  it('the categories follow the new labels; the added road land gets a symbol; a default name is not a label', () => {
    const x = updateQgs(qgs(), [gdb()]);
    const cats = [...x.matchAll(/<category [^>]*value="([^"]*)"/g)].map((m) => m[1]);
    expect(cats).toEqual(['Lúa', 'Đất trồng trọt khác', '', 'Đất giao thông']);
    expect(x).toContain('<category symbol="1" value="Đất trồng trọt khác" label="Đất trồng trọt khác"/>');
    expect(x).toContain('symbol="ledat_road"');
    expect(x).toContain('name="ledat_road"');
    expect(x).toContain('isExpression="1"');
    // A second normalisation changes nothing.
    const g = gdb();
    expect(updateQgs(x, [{ ...g, before: g.after }])).toBe(x);
  });

  it('follows a renamed geodatabase and class, in the layer tree too', () => {
    const x = updateQgs(qgs('quy hoach.gdb', 'chucnangsudungdat_A'), [gdb('QuyHoach', 'quy hoach.gdb', 'chucnangsudungdat_A')]);
    expect(x.match(/\.\/QuyHoach\.gdb\|layername=ChucNangSuDungDat_A/g)).toHaveLength(2);
    expect(x).not.toContain('quy hoach.gdb');
    expect(x).toContain('./Plan.gpkg|layername=cad_duong');
  });

  it('a damaged .qgz is kept as it is, with a note', async () => {
    const z = new JSZip();
    z.file('P.qgs', qgs());
    const ok = await z.generateAsync({ type: 'uint8array' });
    const r = await carryFiles([{ path: 'HoSoGIS/P.qgz', read: async () => ok }, file('HoSoGIS/Q.qgz', 'hỏng')], [gdb()]);
    expect(r.files.map((f) => f.path)).toEqual(['HoSoGIS/P.qgz', 'HoSoGIS/Q.qgz']);
    expect(await (await JSZip.loadAsync(r.files[0].bytes)).file('P.qgs')!.async('string')).toContain('Đất trồng trọt khác');
    expect(new TextDecoder().decode(r.files[1].bytes)).toBe('hỏng');
    expect(r.notes[1]).toContain('Q.qgz: giữ nguyên bản gốc');
  });
});
