// cleanCad.ts on small synthetic drawings: layers named as Phụ lục I names them, junk dropped, the rest kept.
import { describe, expect, it } from 'vitest';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import { addTitleBlock, boundaryLineSample, isLeaderLine, isSheetFrameOnBoundaryLayer, CANONICAL_TITLE, cleanDocument, guessRole, landUseSymbol, pascalAscii, rowKey } from '@/lib/dwg2gdb';
import type { CleanOverride } from '@/lib/dwg2gdb/cleanCad';
import { looseRoadPieces } from '@/lib/dwg2gdb/looseRoads';

describe('landUseSymbol', () => {
  it('a commune plan (Mục 7) takes the colour of its Mục and the layer name of the Mục that names it with that colour', () => {
    expect(landUseSymbol('Đất ở', 7)).toMatchObject({ layer: 'DAT_KXD_Dancunongthon', aci: 57 });
    expect(landUseSymbol('Đất sông, ngòi, kênh, rạch, suối, mặt nước', 7)).toMatchObject({ layer: 'DAT_NNK_Songsuoi', aci: 152 });
    expect(landUseSymbol('Đất trồng lúa', 7)).toMatchObject({ layer: 'DAT_NNK_Tronglua', aci: 3 });
  });
  it('writes a layer of its own where no Mục names one', () => {
    expect(pascalAscii('Đất sông, kênh')).toBe('Datsongkenh');
  });
});

describe('cleanDocument', () => {
  const sq = (x: number): CadEntity => ({ kind: 'polygon', layer: 'HT_DAT_NN_Tronglua', color: '#00ff00', fillOpacity: 0.4, rings: [[[x, 0], [x + 10, 0], [x + 10, 10], [x, 10]]] });
  const line = (layer: string): CadEntity => ({ kind: 'polyline', layer, color: '#ffffff', points: [[0, 5], [100, 5]], closed: false });
  const doc = (entities: CadEntity[]): CadDocument => ({ units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [100, 100]], warnings: [] });
  const mapping = new Map([
    [rowKey('a', 'HT_DAT_NN_Tronglua', 'A', 'c00ff00'), { target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A', phanLoai: 'Đất trồng lúa' }],
    [rowKey('a', 'Nen giai thua', 'L'), { target: null, phanLoai: '', reason: 'Nền giải thửa' }],
  ]);
  it('keeps the hatch on the Phụ lục I layer and colour, drops the cadastral base and what is outside the area', () => {
    const d = doc([sq(0), line('Nen giai thua'), sq(500)]);
    const r = cleanDocument([{ id: 'a', name: 'a.dwg', doc: d, inside: Uint8Array.from([1, 1, 0]), role: 'qh-sdd', color: { role: 'qh-sdd', section: 7, hexCounts: new Map() } as never }], mapping, null);
    expect(r.doc.entities).toHaveLength(1);
    expect(r.doc.entities[0]).toMatchObject({ kind: 'polygon', layer: 'DAT_NNK_Tronglua', color: '#00ff00' });
    expect(r.totals).toMatchObject({ read: 3, kept: 1, outside: 1 });
    expect(r.lines.find((l) => l.from.endsWith('Nen giai thua'))).toMatchObject({ to: null, dropped: 1 });
  });

  it('the outline of a land-use layer that has no hatch keeps the land-use layer; with a hatch it is only the parcel edge', () => {
    const target = 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A';
    const ring = (layer: string, x: number): CadEntity => ({ kind: 'polyline', layer, color: '#6600cc', points: [[x, 0], [x + 50, 0], [x + 50, 50], [x, 50]], closed: true });
    const m = new Map([
      [rowKey('a', 'QHDD_DAT_KXD_Congnghiep', 'L'), { target, phanLoai: 'Đất công nghiệp, tiểu thủ công nghiệp' }],
      [rowKey('a', 'HT_DAT_NN_Tronglua', 'L'), { target, phanLoai: 'Đất trồng lúa' }],
      [rowKey('a', 'HT_DAT_NN_Tronglua', 'A', 'c00ff00'), { target, phanLoai: 'Đất trồng lúa' }],
    ]);
    const d = doc([ring('QHDD_DAT_KXD_Congnghiep', 0), ring('HT_DAT_NN_Tronglua', 100), sq(100)]);
    const r = cleanDocument([{ id: 'a', name: 'a.dwg', doc: d, inside: Uint8Array.from([1, 1, 1]), role: 'qh-sdd', color: { role: 'qh-sdd', section: 7, hexCounts: new Map() } as never }], m, null);
    expect(r.doc.entities.map((e) => e.layer).sort()).toEqual(['BV_Vienthua', 'DAT_NNK_Tronglua', 'QHDD_DAT_KXD_Congnghiep']);
  });
});

describe('boundary of an MTEXT inside a land-use hatch', () => {
  const target = 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A';
  const hatch = (ring: [number, number][]): CadEntity => ({ kind: 'polygon', layer: 'QHDD_DAT_XD_Dato', color: '#ffcc00', fillOpacity: 0.5, rings: [ring] });
  const parcel = hatch([[0, 0], [400, 0], [400, 300], [0, 300]]);
  // the text block: x 150…220, y 140…166 (top-left anchor); the boundary adds AutoCAD's margin
  const box = hatch([[147.5, 135.5], [222.5, 135.5], [222.5, 168], [147.5, 168]]);
  const label: CadEntity = { kind: 'text', layer: 'TEXT', color: '#000000', text: 'TRƯỜNG TH ĐÔN XUÂN A', position: [150, 166], height: 8, rotation: 0, hAlign: 'left', vAlign: 'top', box: { w: 70, h: 26 } };
  const mapping = new Map([[rowKey('a', 'QHDD_DAT_XD_Dato', 'A', 'cffcc00'), { target, phanLoai: 'Đất ở' }], [rowKey('a', 'QHDD_DAT_XD_Dato', 'A'), { target, phanLoai: 'Đất ở' }]]);
  const run = (entities: CadEntity[]) => cleanDocument([{ id: 'a', name: 'a.dwg', doc: { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [400, 300]], warnings: [] }, inside: new Uint8Array(entities.length).fill(1), role: 'qh-sdd', color: { role: 'qh-sdd', section: 7, hexCounts: new Map() } as never }], mapping, null);

  it('moves the boundary to KHUNG_Nhan_Ten with the reason, and keeps the parcel and the label', () => {
    const r = run([parcel, box, label]);
    expect(r.doc.entities.filter((e) => e.layer === 'KHUNG_Nhan_Ten')).toHaveLength(1);
    expect(r.doc.entities.filter((e) => e.kind === 'polygon' && e.layer !== 'KHUNG_Nhan_Ten')).toHaveLength(1);
    expect(r.doc.entities.some((e) => e.kind === 'text' && e.text === 'TRƯỜNG TH ĐÔN XUÂN A')).toBe(true);
    expect(r.lines.find((l) => l.to === 'KHUNG_Nhan_Ten')).toMatchObject({ kept: 1, look: true });
    expect(r.lines.find((l) => l.to === 'KHUNG_Nhan_Ten')!.why).toContain('MTEXT');
  });
  it('leaves a rectangle that is not the boundary of any MTEXT alone (a text without a block size frames nothing)', () => {
    const plain: CadEntity = { ...label, box: undefined };
    delete (plain as { box?: unknown }).box;
    expect(run([parcel, box, plain]).doc.entities.some((e) => e.layer === 'KHUNG_Nhan_Ten')).toBe(false);
    expect(run([box]).doc.entities.some((e) => e.layer === 'KHUNG_Nhan_Ten')).toBe(false);
  });
  it('leaves a house or a bridge drawn as a rectangle with its name inside (not a land-use row)', () => {
    const house: CadEntity = { ...box, layer: 'NHA_BKC', color: '#aa5500' };
    const m = new Map([...mapping, [rowKey('a', 'NHA_BKC', 'A'), { target: 'HienTrang/CongTrinh/CongTrinh_A', phanLoai: 'Công trình xây dựng' }], [rowKey('a', 'NHA_BKC', 'A', 'caa5500'), { target: 'HienTrang/CongTrinh/CongTrinh_A', phanLoai: 'Công trình xây dựng' }]]);
    const entities = [parcel, house, label];
    const r = cleanDocument([{ id: 'a', name: 'a.dwg', doc: { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [400, 300]], warnings: [] }, inside: new Uint8Array(3).fill(1), role: 'qh-sdd', color: { role: 'qh-sdd', section: 7, hexCounts: new Map() } as never }], m, null);
    expect(r.doc.entities.some((e) => e.layer === 'KHUNG_Nhan_Ten')).toBe(false);
  });
});

describe('title block', () => {
  it('every standard title reads back as its own kind of map', () => {
    for (const [role, title] of Object.entries(CANONICAL_TITLE)) expect(guessRole('x.dxf', [title!]).role, title).toBe(role);
  });
  it('keeps the original title when it reads back as the same kind, else writes the standard one; the plan title is kept', () => {
    const doc = (): CadDocument => ({ units: 'm', crs: null, layers: [], entities: [], bbox: [[0, 0], [1600, 1000]], warnings: [] });
    const a = doc();
    expect(addTitleBlock(a, 'qh-dien', ['BẢN ĐỒ ĐỊNH HƯỚNG QUY HOẠCH CẤP ĐIỆN ĐẾN NĂM 2050', 'QUY HOẠCH CHUNG XÃ LONG HIỆP, TỈNH VĨNH LONG', 'ghi chú'])).toEqual(['BẢN ĐỒ ĐỊNH HƯỚNG QUY HOẠCH CẤP ĐIỆN ĐẾN NĂM 2050', 'QUY HOẠCH CHUNG XÃ LONG HIỆP, TỈNH VĨNH LONG']);
    expect(a.entities.every((e) => e.layer === 'BV_Ten_Banve' && e.kind === 'text')).toBe(true);
    const b = doc();
    expect(addTitleBlock(b, 'qh-sdd', ['BẢN ĐỒ ĐỊNH HƯỚNG PHÁT TRIỂN KHÔNG GIAN'])).toEqual(['BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT']);
    // the plan title and the province come from another sheet of the folder when this one has none (Nhị Trường)
    expect(addTitleBlock(doc(), 'qh-sdd', [], ['QUY HOẠCH CHUNG XÃ NHỊ TRƯỜNG', 'TỈNH VĨNH LONG'])).toEqual(['BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT', 'QUY HOẠCH CHUNG XÃ NHỊ TRƯỜNG', 'TỈNH VĨNH LONG']);
  });
});

describe('decisions (overrides)', () => {
  const line = (layer: string, y = 5): CadEntity => ({ kind: 'polyline', layer, color: '#ffffff', points: [[0, y], [100, y]], closed: false });
  const doc = (entities: CadEntity[]): CadDocument => ({ units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [100, 100]], warnings: [] });
  const input = (d: CadDocument) => ({ id: 'a', name: 'QH08 cap dien.dwg', doc: d, inside: new Uint8Array(d.entities.length).fill(1), role: 'qh-dien' as const });

  it('a decision wins over the built-in rules: keep under a chosen layer, drop, by layer name / regex / drawing', () => {
    const d = doc([line('DD-LA', 5), line('GHI CHU', 6), line('cay_khao_sat_1', 7), line('cay_khao_sat_2', 8)]);
    const r = cleanDocument([input(d)], new Map(), null, [
      { layer: 'dd la', action: 'keep', to: 'HTKT_CD_Duongday22kV', why: 'đường dây 22 kV' },
      { layer: '/^cay_khao_sat/i', action: 'drop', why: 'cây khảo sát' },
      { drawing: 'QH99', layer: 'GHI CHU', action: 'drop' }, // another drawing: not applied here
    ]);
    expect(r.doc.entities.map((e) => e.layer)).toEqual(['HTKT_CD_Duongday22kV']); // GHI CHU: no rule keeps it, nothing says it is content
    expect(r.lines.find((l) => l.from.endsWith('cay_khao_sat_1'))).toMatchObject({ to: null, why: 'cây khảo sát' });
  });

  it('a decision can pick entities of one colour out of a layer that holds several things (Hàm Giang: BO_DAT)', () => {
    const coloured = (color: string, y: number): CadEntity => ({ ...line('BO_DAT', y), color });
    const d = doc([coloured('#ff00ff', 5), coloured('#c0c0c0', 6), coloured('#FF0000', 7)]);
    const r = cleanDocument([input(d)], new Map(), null, [
      { layer: 'BO_DAT', kind: 'polyline', ifColor: '#ff00ff', action: 'keep', to: 'NEN_Diahinh_Songho' },
      { layer: 'BO_DAT', kind: 'polyline', ifColor: '#ff0000', action: 'keep', to: 'NEN_Diahinh_Ranhkhaosat' },
      { layer: 'BO_DAT', kind: 'polyline', action: 'drop' },
    ]);
    expect(r.doc.entities.map((e) => [e.layer, e.color])).toEqual([['NEN_Diahinh_Songho', '#ff00ff'], ['NEN_Diahinh_Ranhkhaosat', '#FF0000']]);
  });

  it('a leader line from a place out to a label box beyond the area is dropped (Hàm Giang 3.1: BV_Rg_caphuyen, layer 0)', () => {
    const ring: Vec2[] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]];
    const line = (layer: string, points: Vec2[], width = 0): CadEntity => ({ kind: 'polyline', layer, color: '#ffffff', points, closed: false, width });
    expect(isLeaderLine(line('BV_Rg_caphuyen', [[500, 800], [500, 1600], [800, 1600]]), ring)).toBe(true);
    expect(isLeaderLine(line('0', [[200, 500], [-600, 500]]), ring)).toBe(true);
    expect(isLeaderLine(line('0', [[200, 500], [700, 500]]), ring)).toBe(false); // both ends inside: a line of the drawing
    expect(isLeaderLine(line('0', [[200, 500], [-600, 900]]), ring)).toBe(false); // slanting: not a leader
    // On a boundary layer: a slanting leg then a long square one, both ends inside (Hàm Giang 3.SDD).
    expect(isLeaderLine(line('BV_Rg_caphuyen', [[100, 100], [300, 300], [300, 800]]), ring)).toBe(true);
    expect(isLeaderLine(line('BV_Rg_caphuyen', [[100, 100], [300, 300], [600, 250], [900, 420]]), ring)).toBe(false); // a real boundary piece
    expect(isLeaderLine(line('HTKT_CN_Ongcapnuoc', [[500, 800], [500, 1600]]), ring)).toBe(false); // a pipe leaving the area
    expect(isLeaderLine(line('0', [[500, 800], [500, 1600]], 12), ring)).toBe(false); // wide: a road
    const d = doc([line('BV_Rg_caphuyen', [[500, 800], [500, 1600], [800, 1600]])]);
    expect(cleanDocument([input(d)], new Map(), ring, []).doc.entities.filter((e) => e.layer !== 'BV_Rg_lapquyhoach' && e.layer !== 'BV_Ten_Banve')).toEqual([]);
  });

  it('a rectangle square to the sheet on a boundary layer is the frame of a table, not a boundary (Hàm Giang: BV_Rg_capxa)', () => {
    const rect = (layer: string, w: number): CadEntity => ({ kind: 'polyline', layer, color: '#990000', points: [[0, 0], [w, 0], [w, 2000], [0, 2000], [0, 0]], closed: false });
    expect(isSheetFrameOnBoundaryLayer(rect('BV_Rg_capxa', 1750))).toBe(true);
    expect(isSheetFrameOnBoundaryLayer(rect('RANH AP', 1750))).toBe(true);
    const askew: CadEntity = { kind: 'polyline', layer: 'BV_Rg_capxa', color: '#990000', closed: true, points: [[576785, 1066688], [578536, 1066688], [578535, 1064553], [576785, 1064553]] };
    expect(isSheetFrameOnBoundaryLayer(askew)).toBe(true); // one side 1 m askew over 2,1 km (the real frame)
    expect(isSheetFrameOnBoundaryLayer(rect('BV_Rg_capxa', 40))).toBe(false); // too small: a symbol
    expect(isSheetFrameOnBoundaryLayer(rect('KHUNG', 1750))).toBe(false); // not a boundary layer
    expect(isSheetFrameOnBoundaryLayer(rect('HTKT_GT_Timduong', 431), true)).toBe(true); // outside the area: a legend sample (Hàm Giang 3.1)
    const skew: CadEntity = { kind: 'polyline', layer: 'BV_Rg_capxa', color: '#990000', points: [[0, 0], [1500, 300], [1200, 2000], [-300, 1700]], closed: true };
    expect(isSheetFrameOnBoundaryLayer(skew)).toBe(false); // a real boundary is never square to the sheet
    const d = doc([rect('BV_Rg_capxa', 1750)]);
    expect(cleanDocument([input(d)], new Map(), null, []).doc.entities).toEqual([]);
  });

  it('a decision sending survey labels to the base keeps the road names out of it (Hàm Giang: "QL53 (ĐƯỜNG NHỰA)" in BO_DAT)', () => {
    const text = (t: string, y: number): CadEntity => ({ kind: 'text', layer: 'BO_DAT', color: '#c0c0c0', text: t, position: [10, y], height: 2.5, rotation: 0, hAlign: 'left', vAlign: 'baseline' });
    const d = doc([text('QL53 (ĐƯỜNG NHỰA)', 10), text('ĐT914 (ĐƯỜNG NHỰA)', 20), text('RUỘNG LÚA', 30), text('DT: 7,52 Km2', 40)]);
    const r = cleanDocument([input(d)], new Map(), null, [{ layer: 'BO_DAT', kind: 'text', action: 'keep', to: 'NEN_Diahinh_Ghichu' }]);
    expect(r.doc.entities.map((e) => e.layer)).toEqual(['NEN_Diahinh_Ghichu', 'NEN_Diahinh_Ghichu', 'HTKT_GT_Tenduong', 'HTKT_GT_Tenduong']);
  });

  it('a map without a boundary of its own draws the shared one with the folder\'s boundary line (Ngũ Lạc: scale 50 → 265 dots instead of 2.477)', () => {
    const ring: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const def = { elements: [{ length: 1 }, { length: -1, text: 'l', textScale: 1 }] };
    const office: CadEntity = { kind: 'polyline', layer: 'QH_Ranh giới huyện', color: '#ff0000', points: Array.from({ length: 12 }, (_, i) => [i * 8, 0] as Vec2), closed: false, width: 0.5, lineType: 'QH_Ranh giới lập quy hoạch', lineScale: 3 };
    const sample = boundaryLineSample([{ ...doc([office]), lineTypes: { 'QH_Ranh giới lập quy hoạch': def } }]);
    expect(sample).toMatchObject({ lineScale: 3, width: 0.5 });
    const r = cleanDocument([input(doc([line('X', 5)]))], new Map(), ring, [], { boundarySample: sample });
    expect(r.doc.entities.find((e) => e.layer === 'BV_Rg_lapquyhoach')).toMatchObject({ lineScale: 3, width: 0.5, lineType: 'QH_Ranh giới lập quy hoạch' });
    expect(r.doc.lineTypes?.['QH_Ranh giới lập quy hoạch']).toEqual(def);
    // without the folder's sample: the old fallback (no line type defined in this map → plain line)
    expect(cleanDocument([input(doc([line('X', 5)]))], new Map(), ring).doc.entities.find((e) => e.layer === 'BV_Rg_lapquyhoach')).not.toHaveProperty('lineScale');
  });

  it('a power line named by its voltage goes to the 22 kV layer and keeps its line type', () => {
    const e = { ...(line('EE-22') as Extract<CadEntity, { kind: 'polyline' }>), lineType: 'TH-D.22', lineScale: 1 };
    const d: CadDocument = { ...doc([e]), lineTypes: { 'TH-D.22': { elements: [{ length: 5 }, { length: -5, text: '22kV', textScale: 2 }] } } };
    const r = cleanDocument([input(d)], new Map(), null);
    expect(r.doc.entities[0]).toMatchObject({ layer: 'HTKT_CD_Duongday22kV', lineType: 'TH-D.22' });
    expect(r.doc.lineTypes?.['TH-D.22']).toBeDefined();
  });

  it('a power line whose layer names no voltage takes it from the text in its line type (Đôn Châu: EK22-11, E110-11)', () => {
    const mk = (layer: string, lt: string, y: number): CadEntity => ({ ...(line(layer) as Extract<CadEntity, { kind: 'polyline' }>), points: [[0, y], [100, y]], lineType: lt, lineScale: 1 });
    const d: CadDocument = {
      ...doc([mk('EK22-11', 'DUYEN4.1', 10), mk('E110-11', 'DUYEN3-1', 20), mk('EC22HH', 'EC22C', 30)]),
      lineTypes: {
        'DUYEN4.1': { elements: [{ length: 7 }, { length: -1, text: '22KV', textScale: 2 }] },
        'DUYEN3-1': { elements: [{ length: 9 }, { length: -1, text: '110KV', textScale: 2 }] },
        'EC22C': { elements: [{ length: 15 }, { length: -1, text: '22KV', textScale: 2 }] },
      },
    };
    // the rows the web app could not place (nothing in their names says "điện" + a voltage) are read by the kind of map
    const unknown = new Map(['EK22-11', 'E110-11', 'EC22HH'].map((l) => [rowKey('a', l, 'L'), { target: '', phanLoai: '', unknown: true }] as const));
    const r = cleanDocument([{ ...input(d), role: 'qh-dien' as const }], unknown as never, null);
    expect(r.doc.entities.map((e) => e.layer)).toEqual(['HTKT_CD_Duongday22kV', 'HTKT_CD_Duongday110kV', 'HTKT_CD_Duongday22kV']);
  });

  it('a route number written big on layer "0" is a sign and stays; small numbers and other texts on layer "0" are junk', () => {
    const t = (txt: string, h: number): CadEntity => ({ kind: 'text', layer: '0', color: '#ffffff', text: txt, position: [50, 50], height: h, rotation: 0, hAlign: 'center', vAlign: 'middle' });
    const d = doc([t('914B', 60), t('915', 2), t('hello', 60)]);
    const r = cleanDocument([input(d)], new Map(), null);
    expect(r.doc.entities.map((e) => [e.kind === 'text' ? e.text : '', e.layer])).toEqual([['914B', 'HTKT_GT_Kyhieutuyen']]);
  });

  it('a closed line drawn with the line type "Ranh giới lập quy hoạch" is the planning boundary, whatever its layer is called', () => {
    const ring: CadEntity = { kind: 'polyline', layer: 'Ranh giới huyện', color: '#ff0000', points: [[0, 0], [100, 0], [100, 100], [0, 100]], closed: true, lineType: 'QH_Ranh giới lập quy hoạch', lineScale: 50 };
    const d: CadDocument = { ...doc([ring]), lineTypes: { 'QH_Ranh giới lập quy hoạch': { elements: [{ length: 1, text: 'l', textScale: 1.5 }, { length: 2.5 }] } } };
    const r = cleanDocument([{ ...input(d), role: 'qh-sdd' as const }], new Map(), [[0, 0], [100, 0], [100, 100], [0, 100]]);
    expect(r.doc.entities.filter((e) => e.layer === 'BV_Rg_lapquyhoach')).toHaveLength(1); // once: no second copy added for the boundary
    expect(r.doc.entities.some((e) => e.layer === 'BV_Rg_capcoso')).toBe(false);
    expect(r.doc.entities[0]).toMatchObject({ lineType: 'QH_Ranh giới lập quy hoạch', lineScale: 50 });
  });
});

describe('looseRoadPieces', () => {
  const pl = (layer: string, ...points: Vec2[]): CadEntity => ({ kind: 'polyline', layer, color: '#ffffff', points, closed: false });
  const at = (entities: CadEntity[], inside: number[]) => looseRoadPieces([{ doc: { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1, 1]], warnings: [] }, inside: Uint8Array.from(inside) }], [-3000, -3000, 9000, 9000]);
  const road = pl('HTKT_GT_Duongtinh', [0, 0], [5500, 0]);
  it('keeps the arrow at the end of a road and a road passing beside the area, not a legend sample', () => {
    const arrow = pl('D-QuocLo', [5600, -50], [5650, 0], [5600, 50]);
    const sample = pl('HTKT_GT_Nongthon', [8000, 6000], [8200, 6000]);
    const motorway = pl('HTKT_GT_Quyhoach', [0, 8000], [4000, 8000]);
    expect([...at([road, arrow, sample, motorway], [1, 0, 0, 0])]).toEqual([sample]);
  });
  it('an arrow left on a map without roads goes; other layers are never touched', () => {
    const arrow = pl('D-QuocLo', [5600, -50], [5650, 0], [5600, 50]);
    expect([...at([arrow, pl('CAPNUOC', [8000, 0], [8010, 0])], [0, 0])]).toEqual([arrow]);
  });
});

describe('decisions: size, width, one point per symbol; survey xref as base', () => {
  const pl = (layer: string, width: number, ...points: Vec2[]): CadEntity => ({ kind: 'polyline', layer, color: '#ff0000', width, points, closed: false });
  const run = (entities: CadEntity[], overrides: CleanOverride[], extra: object = {}, role: 'qh-dien' | 'qh-sdd' = 'qh-dien') =>
    cleanDocument([{ id: 'a', name: 'QH07.dwg', doc: { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1, 1]], warnings: [] }, inside: new Uint8Array(entities.length).fill(1), role, ...extra }], new Map(), null, overrides);
  it('small pieces of a layer become a symbol with one point each group, the long line of the same layer is left to the next rule', () => {
    const r = run([pl('VE', 0, [0, 0], [20, 0]), pl('VE', 0, [20, 1], [0, 15]), pl('VE', 0, [500, 0], [520, 0]), pl('VE', 0, [0, 0], [9000, 0])], [
      { layer: 'VE', action: 'keep', to: 'KYHIEU_Congtrinh_Trambienap', maxSize: 120, point: 'HTKT_CD_Trambienap', why: 'trạm' },
      { layer: 'VE', action: 'drop', why: 'khung' },
    ]);
    expect(r.doc.entities.filter((e) => e.layer === 'KYHIEU_Congtrinh_Trambienap')).toHaveLength(3);
    expect(r.doc.entities.filter((e) => e.kind === 'point' && e.layer === 'HTKT_CD_Trambienap')).toHaveLength(2);
    expect(r.lines.find((l) => l.why === 'khung')).toMatchObject({ dropped: 1 });
  });
  it('the width tells the two edges of a road from its centre line', () => {
    const r = run([pl('NT', 0, [0, 0], [900, 0]), pl('NT', 22, [0, 9], [900, 9])], [
      { layer: 'NT', action: 'keep', to: 'HTKT_GT_Heduong', maxWidth: 0, why: 'mép' },
      { layer: 'NT', action: 'keep', to: 'HTKT_GT_Timduong', minWidth: 4, why: 'tim' },
    ]);
    expect(r.doc.entities.map((e) => e.layer)).toEqual(['HTKT_GT_Heduong', 'HTKT_GT_Timduong']);
  });
  it('a survey xref under a planning map is its base, not planning data', () => {
    const r = run([pl('CAU BE TONG', 0, [0, 0], [9, 0])], [{ layer: 'CAU BE TONG', action: 'keep', to: 'HTKT_GT_Cau', why: 'cầu' }], { asBase: true }, 'qh-sdd');
    expect(r.doc.entities[0].layer).toBe('NEN_Hientrang_Caubetong');
  });
});

describe('symbols, road names and sign frames (Long Hiệp)', () => {
  const doc = (entities: CadEntity[]): CadDocument => ({ units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1000, 1000]], warnings: [] });
  const ring: [number, number][] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
  const road = (layer: string, x0: number, x1: number): CadEntity => ({ kind: 'polyline', layer, color: '#ffffff', points: [[x0, 500], [x1, 500]], closed: false });
  const text = (t: string, x: number, y: number, rotation: number, layer = 'TEXT'): CadEntity => ({ kind: 'text', layer, color: '#ffffff', text: t, position: [x, y], height: 5, rotation, hAlign: 'left', vAlign: 'baseline' });
  const roadMap = new Map([[rowKey('a', 'HTKT_GT_Duongtinh', 'L'), { target: 'QuyHoach/QuyHoachGiaoThong/MangLuoiGiaoThongDuongBo_L', phanLoai: 'Đường tỉnh' }]]);
  const input = (d: CadDocument, inside: number[], role: 'qh-gt' | 'qh-ttll' = 'qh-gt') => ({ id: 'a', name: 'QH.dwg', doc: d, inside: Uint8Array.from(inside), role });

  it('keeps the name of a road that leaves the area when it runs along the kept road, not a label that stands alone or across', () => {
    const d = doc([road('HTKT_GT_Duongtinh', 900, 1090), text('CAO TỐC TRÀ VINH - HỒNG NGỰ', 1010, 508, 0), text('HƯỚNG ĐI XÃ NHỊ TRƯỜNG', 1010, 560, 0), text('ĐƯỜNG NGANG', 1010, 508, 90)]);
    const r = cleanDocument([input(d, [1, 0, 0, 0])], roadMap, ring);
    const names = r.doc.entities.filter((e) => e.kind === 'text').map((e) => (e as { text: string }).text);
    expect(names).toEqual(['CAO TỐC TRÀ VINH - HỒNG NGỰ']);
    expect(r.doc.entities.find((e) => e.kind === 'text')).toMatchObject({ layer: 'HTKT_GT_Tenduong' });
  });

  it('keeps the outline of a transformer station symbol (its hatch is the data) on a layer of pictograms', () => {
    const outline: CadEntity = { kind: 'polyline', layer: 'dien tram', color: '#ff0000', points: [[10, 10], [20, 10], [20, 20], [10, 20]], closed: true };
    const m = new Map([[rowKey('a', 'dien tram', 'L'), { target: null, phanLoai: '', reason: 'Nét viền ký hiệu (hố ga, trạm điện…) — đối tượng lấy từ điểm / hatch' }]]);
    const r = cleanDocument([input(doc([outline]), [1])], m, ring);
    expect(r.doc.entities.map((e) => e.layer).filter((l) => l !== 'BV_Rg_lapquyhoach')).toEqual(['KYHIEU_Congtrinh_Trambienap']);
  });

  it('a pictogram left on an AUDIT layer is content: drawn as it was, one point for the whole symbol', () => {
    const sq = (x: number): CadEntity[] => [
      { kind: 'polygon', layer: 'AUDIT_D_0412', color: '#00cc99', fillOpacity: 0.4, rings: [[[x, 100], [x + 10, 100], [x + 10, 110], [x, 110]]] },
      { kind: 'polyline', layer: 'AUDIT_D_0412', color: '#00cc99', points: [[x, 100], [x + 10, 110]], closed: false },
    ];
    const d = doc([...sq(100), ...sq(300)]);
    const r = cleanDocument([input(d, [1, 1, 1, 1], 'qh-ttll')], new Map(), ring);
    expect(r.doc.entities.filter((e) => e.layer === 'KYHIEU_Congtrinh_TTLL')).toHaveLength(4);
    const points = r.doc.entities.filter((e) => e.kind === 'point');
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ layer: 'HTKT_TTLL_Congtrinh', position: [105, 105] });
  });

  it('a fire hydrant drawn as a dozen small red lines (An Phú Tân "trucchay") gives one point per symbol, the lines stay', () => {
    const piece = (cx: number, cy: number, k: number): CadEntity => ({ kind: 'polyline', layer: 'trucchay', color: '#ff0000', points: [[cx - 4 + k, cy - 4], [cx + 4 - k, cy + 4]], closed: false });
    const symbol = (cx: number, cy: number): CadEntity[] => Array.from({ length: 12 }, (_, k) => piece(cx, cy, k * 0.2));
    const d = doc([...symbol(100, 100), ...symbol(300, 300)]);
    const r = cleanDocument([{ id: 'a', name: 'QH09.dwg', doc: d, inside: new Uint8Array(24).fill(1), role: 'qh-nuoc' as never }], new Map(), ring);
    const points = r.doc.entities.filter((e) => e.kind === 'point');
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ layer: 'HTKT_CN_Trucuuhoa' });
    expect(r.doc.entities.filter((e) => e.kind === 'polyline' && e.layer === 'HTKT_CN_Trucuuhoa')).toHaveLength(24);
  });
  it('a symbol whose pieces come in the wrong order (the bridging piece last) is still one point', () => {
    const seg = (x0: number, x1: number): CadEntity => ({ kind: 'polyline', layer: 'trucchay', color: '#ff0000', points: [[x0, 100], [x1, 100]], closed: false });
    const d = doc([seg(0, 4), seg(8, 12), seg(3, 9)]); // 0–4 and 8–12 are 4 m apart (> 3 m); the last piece joins them
    const r = cleanDocument([{ id: 'a', name: 'QH09.dwg', doc: d, inside: new Uint8Array(3).fill(1), role: 'qh-nuoc' as never }], new Map(), ring);
    expect(r.doc.entities.filter((e) => e.kind === 'point')).toHaveLength(1);
  });
  it('the diamond round a route number is kept beside the number', () => {
    const frame: CadEntity = { kind: 'polyline', layer: '0', color: '#0000ff', points: [[100, 100], [110, 110], [100, 120], [90, 110]], closed: true };
    const r = cleanDocument([input(doc([frame, text('914C', 100, 108, 0)]), [1, 1])], new Map(), ring);
    expect(r.doc.entities.map((e) => e.layer).filter((l) => l !== 'BV_Rg_lapquyhoach').sort()).toEqual(['HTKT_GT_Kyhieutuyen', 'KYHIEU_Congtrinh_Bienso']);
  });
  it('a circle round a highway label (65 vertices, 252 m, layer KY HIEU) is kept too', () => {
    const circle: CadEntity = { kind: 'polyline', layer: 'KY HIEU', color: '#ffffff', width: 4.9, closed: true, points: Array.from({ length: 65 }, (_, k) => [500 + 126 * Math.cos((2 * Math.PI * (k % 64)) / 64), 500 + 126 * Math.sin((2 * Math.PI * (k % 64)) / 64)] as [number, number]) };
    const label = { ...text('QL54', 480, 480, 0, '0'), height: 60 } as CadEntity;
    const r = cleanDocument([input(doc([circle, label]), [1, 1])], new Map(), ring);
    expect(r.doc.entities.filter((e) => e.layer === 'KYHIEU_Congtrinh_Bienso')).toHaveLength(1);
    expect(r.doc.entities.filter((e) => e.layer === 'HTKT_GT_Kyhieutuyen')).toHaveLength(1);
  });
  it('outside the area: the diamond (5 points, flag off, An Phú Tân) round a route number on a road is kept; a quantity table cell ("440") far from any road is not', () => {
    const sign: CadEntity = { ...text('915', 1060, 500, 0, 'TEXT-giao thong-Ten duong'), hAlign: 'center', vAlign: 'middle', height: 20 } as CadEntity;
    const diamond: CadEntity = { kind: 'polyline', layer: 'TEXT-giao thong-Ten duong', color: '#ffffff', width: 3, closed: false, points: [[1020, 500], [1060, 540], [1100, 500], [1060, 460], [1020, 500]] };
    const cell: CadEntity = { kind: 'polyline', layer: 'text', color: '#ffffff', closed: true, points: [[470, 1060], [530, 1060], [530, 1100], [470, 1100]] };
    const qty = { ...text('440', 500, 1080, 0, 'text'), height: 12 } as CadEntity;
    const r = cleanDocument([input(doc([road('HTKT_GT_Duongtinh', 900, 1090), diamond, sign, cell, qty]), [1, 0, 0, 0, 0])], roadMap, ring);
    const kept = r.doc.entities.filter((e) => e.layer !== 'BV_Rg_lapquyhoach' && e.layer !== 'HTKT_GT_Duongtinh');
    expect(kept.map((e) => e.layer).sort()).toEqual(['HTKT_GT_Kyhieutuyen', 'KYHIEU_Congtrinh_Bienso']);
    expect(kept.some((e) => e.kind === 'text' && e.text === '440')).toBe(false);
  });
  it('the number of a national road ("54", two digits, big, in a diamond) is a sign too; a small number is not', () => {
    const sign = { ...text('54', 1060, 500, 0, '0'), hAlign: 'center', vAlign: 'middle', height: 57.6 } as CadEntity;
    const small = { ...text('54', 1060, 700, 0, '0'), height: 4 } as CadEntity;
    const sectionNo = { ...text('3', 300, 300, 0, '0'), height: 30 } as CadEntity; // big, inside the area, no frame: a section number
    const sectionRing: CadEntity = { kind: 'polyline', layer: '0', color: '#ffffff', closed: true, points: [[280, 300], [300, 320], [320, 300], [300, 280]] }; // …and one in a diamond is a section marker too
    const diamond: CadEntity = { kind: 'polyline', layer: '0', color: '#ffffff', width: 3, closed: false, points: [[1020, 500], [1060, 540], [1100, 500], [1060, 460], [1020, 500]] };
    const r = cleanDocument([input(doc([road('HTKT_GT_Duongtinh', 900, 1090), diamond, sign, small, sectionNo, sectionRing]), [1, 0, 0, 0, 1, 1])], roadMap, ring);
    const kept = r.doc.entities.filter((e) => e.layer !== 'BV_Rg_lapquyhoach' && e.layer !== 'HTKT_GT_Duongtinh');
    expect(kept.map((e) => e.layer).sort()).toEqual(['HTKT_GT_Kyhieutuyen', 'KYHIEU_Congtrinh_Bienso']);
  });
  it('a diamond of 266 m on the layer KYHIEU (Long Hiệp) is kept too, a parcel that merely contains a sign off-centre is not', () => {
    const diamond = (cx: number, cy: number, r: number): CadEntity => ({ kind: 'polyline', layer: 'KYHIEU', color: '#ffffff', points: [[cx - r, cy], [cx, cy + r], [cx + r, cy], [cx, cy - r]], closed: true });
    const big = cleanDocument([input(doc([diamond(500, 500, 133), text('915C', 500, 480, 0, 'TEXT')]), [1, 1])], new Map(), ring);
    expect(big.doc.entities.filter((e) => e.layer === 'KYHIEU_Congtrinh_Bienso')).toHaveLength(1);
    const off = cleanDocument([input(doc([diamond(500, 500, 133), text('915C', 600, 500, 0, 'TEXT')]), [1, 1])], new Map(), ring);
    expect(off.doc.entities.filter((e) => e.layer === 'KYHIEU_Congtrinh_Bienso')).toHaveLength(0);
  });
});

describe('decisions: line type, a text as the symbol (Vinh Kim)', () => {
  const input = (entities: CadEntity[]) => [{ id: 'a', name: 'QH07.dwg', doc: { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1, 1]], warnings: [] } as CadDocument, inside: new Uint8Array(entities.length).fill(1), role: 'qh-nuoc' as const }];
  it('ifLine picks the pipes out of layer 0 by their line type', () => {
    const pl = (lineType: string | undefined, y: number): CadEntity => ({ kind: 'polyline', layer: '0', color: '#00ffff', points: [[0, y], [900, y]], closed: false, ...(lineType ? { lineType } : {}) });
    const r = cleanDocument(input([pl('DASHDOT', 1), pl('HIDDEN', 2), pl(undefined, 3)]), new Map(), null, [
      { layer: '0', kind: 'polyline', ifLine: '^dashdot', action: 'keep', to: 'HTKT_CN_Ongcapnuoc', why: 'ống cấp nước' },
      { layer: '0', action: 'drop', why: 'nháp' },
    ]);
    expect(r.doc.entities.map((e) => e.layer)).toEqual(['HTKT_CN_Ongcapnuoc']);
    expect(r.doc.entities[0]).toMatchObject({ lineType: 'DASHDOT' });
  });
  it('a text gives a point only when the decision names texts ("trụ phát sóng" written at the mast)', () => {
    const t: CadEntity = { kind: 'text', layer: 'TRU PHAT SONG', color: '#ffffff', text: 'trụ phát sóng', position: [40, 50], height: 2, rotation: 0, hAlign: 'left', vAlign: 'baseline' };
    const run = (kind?: 'text') => cleanDocument(input([t]), new Map(), null, [{ layer: 'TRU PHAT SONG', kind, action: 'keep', to: 'HTKT_TTLL_Ghichu', point: 'HTKT_TTLL_TramBTS', why: 'trụ' }]).doc.entities.filter((e) => e.kind === 'point');
    expect(run('text')).toMatchObject([{ layer: 'HTKT_TTLL_TramBTS', position: [40, 50] }]);
    expect(run()).toHaveLength(0);
  });
});
