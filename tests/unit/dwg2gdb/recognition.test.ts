// What the machine learns, the boundary of the plan and the hatches on layers that mean nothing (synthetic drawings).
import { describe, expect, it } from 'vitest';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { crossingOutlines } from '@/lib/dwg2gdb/overlap';
import { aciHex, analyzeDrawings, buildFeatures, colorContexts, compactName, emptyTemplate, initialMapping, mergeTemplate, readTemplate, templateDecisions, type GeomKind, type RoleId } from '@/lib/dwg2gdb';

const X0 = 590_000;
const Y0 = 1_070_000;
const sq = (x: number, y: number, s: number): Vec2[] => [
  [X0 + x, Y0 + y],
  [X0 + x + s, Y0 + y],
  [X0 + x + s, Y0 + y + s],
  [X0 + x, Y0 + y + s],
];
/** A planning area is no square: eight corners round (x, y). */
const outline = (x: number, y: number, r: number): Vec2[] => Array.from({ length: 8 }, (_, k): Vec2 => [X0 + x + r * Math.cos((k * Math.PI) / 4), Y0 + y + r * Math.sin((k * Math.PI) / 4) * 0.8]);
const hatch = (layer: string, x: number, y: number, s: number, color: string): CadEntity => ({ kind: 'polygon', layer, color, rings: [sq(x, y, s)], fillOpacity: 0.5 });
const line = (layer: string, points: Vec2[], closed = false, more: object = {}): CadEntity => ({ kind: 'polyline', layer, color: '#ff0000', points, closed, ...more });
const title = (t: string): CadEntity => ({ kind: 'text', layer: 'G-CHU', color: '#000000', text: t, position: [X0 + 6000, Y0], height: 30, rotation: 0, hAlign: 'center', vAlign: 'middle' });
const doc = (entities: CadEntity[]): CadDocument => ({
  units: 'm',
  crs: null,
  layers: [...new Set(entities.map((e) => e.layer))].map((name) => ({ name, color: '#888888', visible: true })),
  entities,
  bbox: [
    [X0, Y0],
    [X0 + 9000, Y0 + 5000],
  ],
  warnings: [],
});
const QH = title('BẢN ĐỒ QUY HOẠCH SỬ DỤNG ĐẤT ĐẾN NĂM 2050');
const HT = title('BẢN ĐỒ HIỆN TRẠNG SỬ DỤNG ĐẤT');
const HTKT = title('BẢN ĐỒ HIỆN TRẠNG HẠ TẦNG KỸ THUẬT');
const analyze = (d: CadDocument, name = 'QH06.dwg', section: 7 | null = 7) => analyzeDrawings([{ id: 'd1', name, path: name, doc: d }], section);
const LAND = 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A';
const row = (a: ReturnType<typeof analyze>, layer: string, kind: GeomKind) => a.rows.find((r) => r.layer === layer && r.kind === kind)!;
const saved = (role: RoleId, layer: string, kind: GeomKind, target: string | null, phanLoai: string, source?: 'manual') =>
  readTemplate({ format: 'ledat-gis-layer-map', version: 1, name: 't', updated: '', rules: [{ role, layer: compactName(layer), kind, target, phanLoai, ...(source ? { source } : {}) }] });

describe('the saved layer map keeps choices, not guesses', () => {
  const a = analyze(doc([HTKT, line('MUONG_AO', sq(0, 0, 50), true), line('CAP NUOC', [[X0, Y0], [X0 + 90, Y0]])]), 'QH03.dwg');
  const DRAIN = 'HienTrang/HienTrangChuanBiKyThuat/MangLuoiThoatNuocMua_L';
  it('nothing is learnt from an export the user changed nothing in', () => {
    expect(templateDecisions(a.drawings, a.rows, initialMapping(a, null))).toEqual([]);
  });
  it('an old guess in the template no longer beats the corrected rule', () => {
    const m = initialMapping(a, saved('ht-htkt', 'MUONG_AO', 'L', DRAIN, 'Tuyến thoát nước mưa')).get(row(a, 'MUONG_AO', 'L').key)!;
    expect(m.target).toBeNull();
    expect(m.reason).toMatch(/lần xuất trước/);
  });
  it('a choice of the user always does', () => {
    const m = initialMapping(a, saved('ht-htkt', 'MUONG_AO', 'L', DRAIN, 'Tuyến thoát nước mưa', 'manual')).get(row(a, 'MUONG_AO', 'L').key)!;
    expect(m).toMatchObject({ target: DRAIN, source: 'template' });
  });
  it('"bỏ qua" and words of the user in an old template stay', () => {
    expect(initialMapping(a, saved('ht-htkt', 'CAP NUOC', 'L', null, '')).get(row(a, 'CAP NUOC', 'L').key)).toMatchObject({ target: null, source: 'template' });
    const own = initialMapping(a, saved('ht-htkt', 'CAP NUOC', 'L', DRAIN, 'Mương dẫn nước')).get(row(a, 'CAP NUOC', 'L').key)!;
    expect(own).toMatchObject({ target: DRAIN, phanLoai: 'Mương dẫn nước', source: 'template', review: true });
  });
  it('the mark survives saving, reading and merging', () => {
    const m = initialMapping(a, null);
    m.set(row(a, 'MUONG_AO', 'L').key, { target: DRAIN, phanLoai: 'Mương', source: 'manual', reason: '' });
    const t = mergeTemplate(emptyTemplate(), templateDecisions(a.drawings, a.rows, m));
    expect(readTemplate(JSON.parse(JSON.stringify(t))).rules).toEqual([expect.objectContaining({ layer: 'muongao', source: 'manual' })]);
  });
});

describe('the boundary of the plan', () => {
  const lots = Array.from({ length: 6 }, (_, k) => hatch('DAT_NN_Tronglua', 1700 + 100 * k, 1900, 80, aciHex(3)));
  it.each(['Ranh giới quy hoạch', 'RANH QH', 'RANH THIET KE', 'PVNC', 'Phạm vi nghiên cứu', 'BV_Rg_Lapquyhoach', 'RANH DU AN'])('layer %s', (layer) => {
    const a = analyze(doc([QH, line(layer, outline(2000, 2000, 1000), true), ...lots]));
    expect(a.boundary?.layer).toBe(layer);
    expect(initialMapping(a, null).get(row(a, layer, 'L').key)?.target).toMatch(/RanhGioiQuyHoach_A$/);
  });
  it.each(['Ranh quy hoạch đã duyệt', 'RANH QH LAN CAN', 'RANH DU AN DIEN GIO', 'KYHIEU_Ranhduandiengio'])('not %s', (layer) => {
    expect(analyze(doc([QH, line(layer, outline(2000, 2000, 1000), true), ...lots])).boundary).toBeNull();
  });
  it('by its line type on a layer with any name', () => {
    expect(analyze(doc([QH, line('5', outline(2000, 2000, 1000), true, { lineType: 'QH_Ranh giới lập quy hoạch' }), ...lots])).boundary?.layer).toBe('5');
  });
  it('the boundary of another place left in the drawing is neither used nor written', () => {
    const a = analyze(doc([QH, line('RANH THIET KE', outline(60_000, 2000, 1000), true), ...lots]));
    expect(a.boundary).toBeNull();
    const m = initialMapping(a, null);
    const built = buildFeatures([{ id: 'd1', name: 'QH06.dwg', doc: doc([QH, line('RANH THIET KE', outline(60_000, 2000, 1000), true), ...lots]), inside: a.inside.get('d1')!, color: colorContexts(a).get('d1') }] as never, m, { boundary: null, sourceInGhiChu: false });
    const land = built.classes.find((c) => c.target === LAND);
    expect(land?.features.length).toBeGreaterThan(0);
    expect(built.classes.some((c) => /RanhGioiQuyHoach_A$/.test(c.target))).toBe(false);
    expect(built.notes.join(' ')).toMatch(/Không tìm thấy ranh lập quy hoạch/);
  });
  it('the outline of a project that runs out of the plan is not united with the boundary; a separate zone stays', () => {
    // Vinh Kim: a wind farm half outside the commune made the planning area 6.278 ha instead of 5.668 ha.
    const plan = outline(2000, 2000, 1000);
    const build = (other: Vec2[]) => {
      const d = doc([QH, line('BV_Rg_Lapquyhoach', plan, true), line('RANH DU AN', other, true), ...lots]);
      const a = analyze(d);
      const built = buildFeatures([{ id: 'd1', name: 'QH06.dwg', doc: d, inside: d.entities.map(() => true), color: colorContexts(a).get('d1') }] as never, initialMapping(a, null), { boundary: a.boundary!.ring, sourceInGhiChu: false });
      return { n: built.classes.find((c) => /QuyHoach_A$/.test(c.target))!.features.length, notes: built.notes.join(' ') };
    };
    const crossing = build(outline(2900, 2000, 500));
    expect(crossing.n).toBe(1);
    expect(crossing.notes).toMatch(/Bỏ 1 vùng khỏi RanhGioiQuyHoach_A/);
    const zone = (points: Vec2[]) => ({ geometry: { type: 'MultiPolygon', coordinates: [[[...points, points[0]]]] } }) as unknown as GisFeature;
    const ring = [...plan, plan[0]];
    expect(crossingOutlines([zone(plan), zone(outline(4000, 2000, 500)), zone(outline(2000, 2000, 300))], ring)).toEqual([]);
  });
  it('an outline round all the land on an unnamed layer is proposed, not taken', () => {
    const a = analyze(doc([QH, line('13-net dam', outline(2000, 2000, 1000), true), ...lots]));
    expect(a.boundary).toBeNull();
    expect(initialMapping(a, null).get(row(a, '13-net dam', 'L').key)).toMatchObject({ target: null, unknown: true, reason: expect.stringContaining('RanhGioiQuyHoach_A') });
  });
});

describe('hatches on layers that mean nothing', () => {
  const only = (d: CadDocument, layer: string) => {
    const a = analyze(d);
    return initialMapping(a, null).get(row(a, layer, 'A').key)!;
  };
  it.each(['0', '1', 'TEXT', 'Defpoints'])('layer %s: a colour of Phụ lục I decides, to be confirmed', (layer) => {
    expect(only(doc([QH, hatch(layer, 100, 100, 200, aciHex(3))]), layer)).toMatchObject({ target: LAND, phanLoai: 'Đất trồng lúa', review: true });
  });
  it('a colour of no table stays out', () => {
    expect(only(doc([QH, hatch('0', 100, 100, 200, '#7f007f')]), '0').target).toBeNull();
  });
  it('small fills in the colour of housing on a survey are the houses', () => {
    const fills = Array.from({ length: 40 }, (_, k) => hatch('0', 20 * k, 100, 8, aciHex(57)));
    expect(only(doc([HT, ...fills]), '0')).toMatchObject({ target: expect.stringMatching(/^HienTrang\/.*CongTrinh_A$/), review: true });
    expect(only(doc([QH, ...fills]), '0')).toMatchObject({ target: LAND, phanLoai: 'Đất ở' });
  });
  it('a layer that says something else than its colour is flagged, one that says nothing is not', () => {
    expect(only(doc([QH, hatch('CAU CONG', 100, 100, 200, aciHex(3))]), 'CAU CONG').review).toBe(true);
    expect(only(doc([QH, hatch('hatch 12', 100, 100, 200, aciHex(3))]), 'hatch 12').review).toBeFalsy();
  });
  it('a lot called "NHA" in the colour of housing is land on a planning map', () => {
    expect(only(doc([QH, hatch('NHA', 100, 100, 200, aciHex(57))]), 'NHA')).toMatchObject({ target: LAND, phanLoai: 'Đất ở', review: true });
  });
  it('a fill left on layer "0" loses to the hatch of a named layer with the same shape', () => {
    const d = doc([HT, hatch('0', 100, 100, 200, aciHex(144)), hatch('DAT_NN_Tronglua', 100, 100, 200, aciHex(3)), hatch('DAT_NN_Tronglua', 900, 100, 400, aciHex(3))]);
    const a = analyze(d, 'QH02.dwg');
    const built = buildFeatures([{ id: 'd1', name: 'QH02.dwg', doc: d, inside: a.inside.get('d1')!, color: colorContexts(a).get('d1') }] as never, initialMapping(a, null), { boundary: null, sourceInGhiChu: false });
    const land = built.classes.find((c) => /ChucNangSuDungDat_A$/.test(c.target))!;
    expect(land.features.map((f) => f.phanLoai)).toEqual(['Đất trồng lúa', 'Đất trồng lúa']);
  });
});

describe('a layer named as a network that holds a symbol drawn over and over', () => {
  const pipes = (n: number, len: (k: number) => number) => Array.from({ length: n }, (_, k) => line('WASTE WATER PIPE', [[X0 + 100 * k, Y0], [X0 + 100 * k + len(k), Y0]]));
  const of = (es: CadEntity[]) => {
    const a = analyze(doc([title('BẢN ĐỒ QUY HOẠCH THOÁT NƯỚC'), ...es]), 'QH11.dwg');
    return initialMapping(a, null).get(row(a, 'WASTE WATER PIPE', 'L').key)!;
  };
  it('is asked for when the lines are all as long as each other, not when they are pipes', () => {
    expect(of(pipes(60, () => 35))).toMatchObject({ target: null, unknown: true, reason: expect.stringContaining('35 m') });
    expect(of(pipes(60, (k) => 20 + 13 * k)).target).toMatch(/MangLuoiThoatNuocThai_L$/);
    expect(of(pipes(5, () => 35)).target).toMatch(/MangLuoiThoatNuocThai_L$/);
  });
});
