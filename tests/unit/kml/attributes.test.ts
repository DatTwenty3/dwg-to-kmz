// Names, descriptions and ExtendedData of placemarks (survey of 24/12/2026: DG-04, DG-09).
import { describe, expect, it } from 'vitest';
import { findText } from '@/lib/cad/find';
import type { CadDocument } from '@/lib/cad/types';
import { toKml } from '@/lib/export/kml';
import { parseKmlString } from '@/lib/kml';

const kml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><name>Tuyen</name>${body}</Folder></Document></kml>`;
const LINE = '<LineString><coordinates>105.7,10 105.8,10.1</coordinates></LineString>';
const AREA = '<Polygon><outerBoundaryIs><LinearRing><coordinates>105.7,10 105.8,10 105.8,10.1 105.7,10</coordinates></LinearRing></outerBoundaryIs></Polygon>';

describe('reading', () => {
  it('a line and an area keep what the placemark says about them, as plain text', () => {
    const d = parseKmlString(kml(`
      <Placemark><name>Tuyến số 5</name><description><![CDATA[<b>Dài</b> 1,2 km<br/>Nhựa<script>alert(1)</script>]]></description>${LINE}</Placemark>
      <Placemark><name>Lô A</name><ExtendedData><Data name="Chu"><value>Bà &lt;i&gt;An&lt;/i&gt;</value></Data><Data name="Trong"><value></value></Data><SchemaData schemaUrl="#s"><SimpleData name="DT">120</SimpleData></SchemaData></ExtendedData><MultiGeometry>${AREA}${LINE}</MultiGeometry></Placemark>
      <Placemark>${LINE}</Placemark>`));
    expect(d.entities[0].attrs).toEqual([['Tên', 'Tuyến số 5'], ['Mô tả', 'Dài 1,2 km\nNhựa']]);
    const lot = [['Tên', 'Lô A'], ['Chu', 'Bà An'], ['DT', '120']];
    expect(d.entities.slice(1, 3).map((e) => e.attrs)).toEqual([lot, lot]);
    expect(d.entities[3].attrs).toBeUndefined();
    expect(findText('tuyen so 5', [{ name: 'a.kml', doc: d }])[0]).toMatchObject({ text: 'Tuyến số 5' });
  });
  it('a file with thousands of fields or a giant value is cut', () => {
    const many = Array.from({ length: 500 }, (_, i) => `<Data name="f${i}"><value>${'x'.repeat(3000)}</value></Data>`).join('');
    const a = parseKmlString(kml(`<Placemark><ExtendedData>${many}</ExtendedData>${LINE}</Placemark>`)).entities[0].attrs!;
    expect(a.length).toBeLessThanOrEqual(62);
    expect(Math.max(...a.map(([, v]) => v.length))).toBeLessThanOrEqual(1000);
  });
});

describe('writing', () => {
  const attrs: [string, string][] = [['OBJECTID', '7'], ['tenDoiTuong', 'Trường tiểu học "A" & B'], ['phanLoai', 'Đất giáo dục'], ['ghiChu', ''], ['Shape_Area', '12']];
  const doc: CadDocument = {
    units: 'm', crs: null, warnings: [], bbox: [[105, 10], [106, 11]], layers: [{ name: 'DAT', color: '#ff0000', visible: true }],
    entities: [
      { kind: 'polygon', layer: 'DAT', color: '#ff0000', fillOpacity: 0.4, rings: [[[105.7, 10], [105.8, 10], [105.8, 10.1]]], attrs },
      { kind: 'point', layer: 'DAT', color: '#ff0000', position: [105.7, 10], attrs },
      { kind: 'polyline', layer: 'DAT', color: '#ff0000', points: [[105.7, 10], [105.8, 10]], closed: false },
    ],
  };
  const opts = { name: 'x', textAsLabels: true, tableAsHtml: true };
  it('name and attributes go out and come back; a point gets no label', () => {
    const out = toKml(doc, opts);
    expect(out).toContain('<name>Trường tiểu học &quot;A&quot; &amp; B</name>');
    expect(out).not.toContain('Shape_Area');
    const back = parseKmlString(out);
    const want = [['tenDoiTuong', 'Trường tiểu học "A" & B'], ['phanLoai', 'Đất giáo dục']];
    expect(back.entities.map((e) => [e.kind, e.attrs])).toEqual([['polygon', want], ['point', want], ['polyline', undefined]]);
  });
  it('can be left out', () => {
    const out = toKml(doc, { ...opts, attributes: false });
    expect(out).not.toContain('Data');
    expect(out).not.toContain('Trường');
  });
});
