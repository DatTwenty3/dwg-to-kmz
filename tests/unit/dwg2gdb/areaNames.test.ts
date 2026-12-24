// The text that names a parcel (survey of 24/12/2026: BK-01, DG-01): texts and land uses met in the real dossiers.
import { describe, expect, it } from 'vitest';
import { areaName } from '@/lib/dwg2gdb/areaNames';
import { buildFeatures, rowKey } from '@/lib/dwg2gdb';
import { dwgToSource } from '@/lib/cad/dwg';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';

const name = (t: string, land: string | null) => areaName(t, land)?.name ?? null;

describe('texts that name a parcel', () => {
  it.each([
    ['TRƯỜNG TIỂU HỌC LONG HIỆP A', 'Đất giáo dục', 'TRƯỜNG TIỂU HỌC LONG HIỆP A'],
    ['TRƯỜNG MẦM NON SƠN CA', 'Đất công cộng', 'TRƯỜNG MẦM NON SƠN CA'],
    ['NHÀ VĂN HÓA ẤP 8 MR 0.013HA', 'Đất công cộng', 'NHÀ VĂN HÓA ẤP 8'],
    ['NVH ẤP CHÒM CHUỐI\nMở rộng 0,02 ha', 'Đất công cộng', 'NVH ẤP CHÒM CHUỐI'],
    ['TRƯỜNG THCS AN PHÚ TÂN MR 0,29 HA (PHÂN HIỆU)', 'Đất giáo dục', 'TRƯỜNG THCS AN PHÚ TÂN'],
    ['TRƯỜNG TH PHƯỚC HƯNG (Điểm trường)', 'Đất công cộng', 'TRƯỜNG TH PHƯỚC HƯNG (Điểm trường)'],
    ['CỤM CÔNG NGHIỆP AN PHÚ TÂN QUY MÔ 20 HA', 'Đất công nghiệp, tiểu thủ công nghiệp', 'CỤM CÔNG NGHIỆP AN PHÚ TÂN'],
    ['HỒ NƯỚC NGỌT ĐÔN CHÂU QUY MÔ 73 HA', 'Đất sông, ngòi, kênh, rạch, suối, mặt nước', 'HỒ NƯỚC NGỌT ĐÔN CHÂU'],
    ['Sông Tân Định', 'Đất sông, ngòi, kênh, rạch, suối, mặt nước', 'Sông Tân Định'],
    ['CHÙA PHƯỚC HOA', 'Đất tôn giáo, tín ngưỡng', 'CHÙA PHƯỚC HOA'],
    ['HƯNG GIÁO TỰ', 'Đất công cộng', 'HƯNG GIÁO TỰ'],
    ['UBND XÃ TẬP SƠN', 'Đất cơ quan, trụ sở', 'UBND XÃ TẬP SƠN'],
    ['K3-CT94', 'Nhóm nhà ở', 'K3-CT94'],
    ['KHU DÂN CƯ TRUNG TÂM XÃ', 'Đất ở', 'KHU DÂN CƯ TRUNG TÂM XÃ'],
    ['VÙNG SẢN XUẤT NÔNG NGHIỆP (TRỒNG LÚA)', 'Đất trồng lúa', 'VÙNG SẢN XUẤT NÔNG NGHIỆP (TRỒNG LÚA)'],
    ['ĐẠI DƯƠNG PETRO', 'Đất công cộng', 'ĐẠI DƯƠNG PETRO'],
    ['CHỢ', 'Đất công cộng', 'CHỢ'],
  ])('%s on %s', (t, land, n) => expect(name(t, land)).toBe(n));

  it('names of other things do not', () => {
    const bad: [string, string][] = [
      ['đường', 'Đất ở'], ['ĐƯỜNG TỈNH 915', 'Đất trồng lúa'], ['Đường bê tông', 'Đất trồng lúa'], ['Đ. LÝ TỰ TRỌNG', 'Nhóm nhà ở'], ['Cầu An Bình', 'Đất công cộng'],
      ['12,7 KV', 'Đất ở'], ['22 KV', 'Đất ở'], ['Ø100', 'Đất công cộng'], ['RUỘNG LÚA', 'Đất trồng lúa'], ['dừa', 'Đất nông nghiệp khác'], ['AO TÔM', 'Đất nuôi trồng thủy sản'],
      ['ẤP AN BÌNH', 'Đất trồng cây lâu năm'], ['P. TÂN AN', 'Nhóm nhà ở'], ['kênh Úc Sự', 'Đất trồng cây hàng năm khác'], ['kênh thuỷ lợi', 'Đất sông, ngòi, kênh, rạch, suối, mặt nước'],
      ['TRƯỜNG TH ĐÔN CHÂU B', 'Đất trồng lúa'], ['CHÙA LONG AN', 'Đất ở'], ['NVH', 'Đất ở'], ['dal2', 'Đất công cộng'], ['ĐẤT TRỐNG', 'Đất trồng lúa'], ['CT33', 'Đất trồng cây hàng năm khác'],
      ['KHU VỰC PHÁT TRIỂN THƯƠNG MẠI DỊCH VỤ', 'Đất trồng lúa'], ['0.71', 'Đất ở'], ['M-L300-D1000', 'Đất ở'], ['L.250-D1200', 'Đất ở'], ['MIỆNG XẢ D1200', 'Đất công cộng'],
    ];
    for (const [t, land] of bad) expect(name(t, land), `${t} / ${land}`).toBeNull();
  });
  it('a cadastral code and a description go to ghiChu', () => {
    expect(areaName('CLN', 'Đất ở')).toEqual({ name: null, note: 'CLN' });
    expect(areaName('ĐẤT CÔNG CỘNG DỰ TRỮ', 'Đất công cộng')).toEqual({ name: null, note: 'ĐẤT CÔNG CỘNG DỰ TRỮ' });
    expect(areaName('CHỢ LENG\nMở rộng 0,1 ha', 'Đất công cộng')).toMatchObject({ name: 'CHỢ LENG', note: 'CHỢ LENG Mở rộng 0,1 ha' });
  });
});

const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const hatch = (layer: string, ...rings: Vec2[][]): CadEntity => ({ kind: 'polygon', layer, color: '#ffff00', fillOpacity: 0.5, rings });
const text = (t: string, x: number, y: number, more: Partial<Extract<CadEntity, { kind: 'text' }>> = {}): CadEntity => ({ kind: 'text', layer: 'TEN', color: '#000000', text: t, position: [x, y], height: 3, rotation: 0, hAlign: 'left', vAlign: 'baseline', ...more });
const drawing = (id: string, entities: CadEntity[], role: 'qh-sdd' | 'qh-ktcq' | 'ht-sdd' = 'qh-sdd') => {
  const doc: CadDocument = { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1000, 1000]], warnings: [] };
  return { id, name: `${id}.dwg`, doc, inside: new Uint8Array(entities.length).fill(1), color: { role, section: null } };
};
const LAND = 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A';
const map = (...rows: [string, string, string][]) => new Map(rows.map(([d, layer, phanLoai]) => [rowKey(d, layer, 'A'), { target: LAND as never, phanLoai }]));
const build = (ds: ReturnType<typeof drawing>[], m: ReturnType<typeof map>) =>
  buildFeatures(ds, m as never, { boundary: null, sourceInGhiChu: false }).classes.find((c) => c.cls === 'ChucNangSuDungDat_A')!.features.map((f) => [f.phanLoai, f.tenDoiTuong, (f.geometry.coordinates as number[][][][])[0][0][0][0]] as const);

describe('names of the areas built', () => {
  it('the text of the host names the hatch of the xref; the text of the existing map does not', () => {
    const names = build(
      [drawing('x', [hatch('GD', box(0, 0, 50, 50)), hatch('GD', box(100, 0, 150, 50))]), drawing('h', [text('TRƯỜNG THCS TẬP SƠN', 10, 20)], 'qh-ktcq'), drawing('c', [text('TRƯỜNG CŨ LONG HIỆP', 110, 20)], 'ht-sdd')],
      map(['x', 'GD', 'Đất giáo dục']),
    );
    expect(names.map((n) => n[1])).toEqual(['TRƯỜNG THCS TẬP SƠN', null]);
  });
  it('a hatch of several patches: each patch has the name standing in it, the others none; a river keeps its name', () => {
    const d = drawing('a', [
      hatch('CC', box(0, 0, 50, 50), box(100, 0, 150, 50), box(200, 0, 250, 50)),
      hatch('SONG', box(0, 200, 90, 250), box(110, 200, 200, 250)),
      text('CHỢ LENG', 10, 20),
      text('BƯU ĐIỆN TẬP SƠN', 110, 20),
      text('SÔNG TÂN ĐỊNH', 10, 220),
    ]);
    const names = build([d], map(['a', 'CC', 'Đất công cộng'], ['a', 'SONG', 'Đất sông, ngòi, kênh, rạch, suối, mặt nước']));
    const at = (land: string, x: number) => names.find((n) => n[0] === land && Math.floor(n[2] / 100) === Math.floor(x / 100))?.[1];
    expect([at('Đất công cộng', 0), at('Đất công cộng', 100), at('Đất công cộng', 200)]).toEqual(['CHỢ LENG', 'BƯU ĐIỆN TẬP SƠN', null]);
    expect(names.filter((n) => /sông/.test(n[0] ?? '')).map((n) => n[1])).toEqual(['SÔNG TÂN ĐỊNH', 'SÔNG TÂN ĐỊNH']);
  });
  it('a leader names the parcel its arrow points at, not the field its text stands on', () => {
    const lead = text('CHỢ LENG', 300, 300, { anchors: [[20, 20]] });
    const d = drawing('a', [hatch('CC', box(0, 0, 50, 50)), hatch('CC', box(280, 280, 400, 400)), lead]);
    const names = build([d], map(['a', 'CC', 'Đất công cộng']));
    expect(names.map((n) => n[1])).toEqual(['CHỢ LENG', null]);
    // The same drawing after cleaning: the arrow is a line on KYHIEU_Duongdan.
    const clean = drawing('a', [hatch('CC', box(0, 0, 50, 50)), hatch('CC', box(280, 280, 400, 400)), text('CHỢ LENG', 300, 300), { kind: 'polyline', layer: 'KYHIEU_Duongdan', color: '#808080', points: [[20, 20], [290, 298], [298, 298]], closed: false }]);
    expect(build([clean], map(['a', 'CC', 'Đất công cộng'])).map((n) => n[1])).toEqual(['CHỢ LENG', null]);
  });
});

describe('MULTILEADER of a DWG', () => {
  it('gives its text with the arrow heads, and the arrow as a line', () => {
    const e = {
      type: 'MULTILEADER', handle: 'A1', layer: 'text', colorIndex: 256, ownerBlockRecordSoftId: 1, hasMText: true, textContent: 'CHỢ LENG\\PMở rộng', textHeight: 10, textAnchor: { x: 100, y: 200 }, textDirection: { x: 1, y: 0 }, textAttachmentPoint: 3,
      leaderSections: [{ lastLeaderLinePoint: { x: 90, y: 195 }, lastLeaderLinePointSet: true, doglegVector: { x: 1, y: 0 }, doglegLength: 8, leaderLines: [{ vertices: [{ x: 10, y: 20 }] }] }],
    };
    const db = { entities: [e], tables: { LAYER: { entries: [] }, BLOCK_RECORD: { entries: [{ name: '*Model_Space', handle: 1, entities: [] }] }, STYLE: { entries: [] }, LTYPE: { entries: [] } }, header: { INSUNITS: 6 } };
    const out = dwgToSource(db as never, { errorCode: 0, codepage: undefined, version: 'AC1032' }).entities as unknown as Record<string, unknown>[];
    expect(out[0]).toMatchObject({ type: 'polyline', leader: true, closed: false });
    expect((out[0].vertices as { x: number; y: number }[]).map((v) => [v.x, v.y])).toEqual([[10, 20], [90, 195], [98, 195]]);
    expect(out[1]).toMatchObject({ type: 'text', isMText: true, position: [100, 200], anchors: [[10, 20]], hAlign: 'right', vAlign: 'top' });
  });
});
