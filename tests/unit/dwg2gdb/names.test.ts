// Words of the drawings: land-use codes, units, roads, map kinds, plan titles (survey of 24/12/2026: ND-05, ND-08, ND-12, BK-05, BK-06).
import { describe, expect, it } from 'vitest';
import { buildFeatures, findPlanTitle, planUnitFromTitle, rowKey } from '@/lib/dwg2gdb';
import { guessRole } from '@/lib/dwg2gdb/roles';
import { parseRoadText } from '@/lib/dwg2gdb/roads';
import { sectionFromTitles } from '@/lib/dwg2gdb/section';
import { compactName, layerLandUse } from '@/lib/dwg2gdb/suggest';
import type { CadDocument, CadEntity } from '@/lib/cad/types';

const use = (layer: string) => layerLandUse(compactName(layer));

describe('land use from a layer name', () => {
  it.each([
    ['DAT CLN', 'Đất trồng cây lâu năm'],
    ['QH-ONT', 'Đất ở'],
    ['DAT_NTS', 'Đất nuôi trồng thủy sản'],
    ['LUK', 'Đất trồng lúa'],
    ['HT_DGT', 'Đất giao thông'],
    ['ĐẤT TÍN', 'Đất tôn giáo, tín ngưỡng'],
    ['DAT O', 'Đất ở'],
    ['MUONG AO', 'Đất sông, ngòi, kênh, rạch, suối, mặt nước'],
    ['Đất đình', 'Đất tôn giáo, tín ngưỡng'],
    ['Cơ sở đào tạo', 'Đất giáo dục'],
    ['MẪU GIÁO', 'Đất giáo dục'],
    ['ÑAÁT TROÀNG LUÙA', 'Đất trồng lúa'],
  ])('%s → %s', (layer, land) => expect(use(layer)).toBe(land));

  it('words that only contain a code or a short word', () => {
    for (const l of ['CAI TAO', 'CHU DAO', 'CONG NGHE CAO', 'GIA DINH', 'TRACH NHIEM', 'NHA DUONG LAO', 'CLNG', 'BINH DINH']) expect(use(l), l).toBeNull();
  });
});

describe('roads named in a text', () => {
  it.each([
    ['Đ. LÝ TỰ TRỌNG', 'Đường Lý Tự Trọng'],
    ['Đ.30/4', 'Đường 30/4'],
    ['ĐL. HÒA BÌNH', 'Đại Lộ Hòa Bình'],
    ['ĐẠI LỘ HÒA BÌNH', 'Đại Lộ Hòa Bình'],
    ['HẺM 51', 'Hẻm 51'],
    ['PHỐ HUẾ', 'Phố Huế'],
    ['ĐƯỜNG 915C', 'Đường 915C'],
  ])('%s → %s', (t, name) => expect(parseRoadText(t)?.name).toBe(name));
  it('is no road', () => {
    for (const t of ['KHU PHỐ 3', 'PHỐ CHỢ', 'Đ. DÂY 22KV', 'Đ', 'PHỐ ĐI BỘ', 'NGÕ']) expect(parseRoadText(t)?.name ?? null, t).toBeNull();
  });
});

describe('kind of map', () => {
  const role = (name: string, ...t: string[]) => guessRole(name, t).role;
  it.each([
    ['QHSDD.dwg', 'qh-sdd'], ['HTSDD.dwg', 'ht-sdd'], ['QH04-SUDUNGDAT.dwg', 'qh-sdd'], ['QHSDD-2050.dwg', 'qh-sdd'], ['QH-GT.dwg', 'qh-gt'],
    ['QHCD.dwg', 'qh-dien'], ['QHCN.dwg', 'qh-nuoc'], ['QH TNM.dwg', 'qh-tn'], ['HT GT.dwg', 'ht-htkt'], ['LANDUSE PLAN.dwg', 'qh-sdd'],
    ['QH07 CD.dwg', 'qh-dien'], ['HT SDD.dwg', 'ht-sdd'], ['QH CAPDIEN.dwg', 'qh-dien'], ['CD1.dwg', 'other'], ['GT.dwg', 'other'],
  ])('%s → %s', (name, r) => expect(role(name)).toBe(r));
  it('titles that do not start with "BẢN ĐỒ" count only when they name a theme', () => {
    for (const t of ['BẢN VẼ QUY HOẠCH SỬ DỤNG ĐẤT', 'QUY HOẠCH TỔNG MẶT BẰNG SỬ DỤNG ĐẤT', 'MẶT BẰNG SỬ DỤNG ĐẤT', 'TỔNG MẶT BẰNG SỬ DỤNG ĐẤT']) expect(role('A.dwg', t), t).toBe('qh-sdd');
    for (const t of ['BẢN VẼ: QH-05', 'MẶT BẰNG TẦNG 1', 'QUY HOẠCH CHUNG XÃ TÂN BÌNH']) expect(role('A.dwg', t), t).toBe('other');
    expect(role('QH-GT.dwg', 'MẶT BẰNG SỬ DỤNG ĐẤT')).toBe('qh-gt');
  });
});

describe('title of the plan', () => {
  it('Mục: a note about another plan does not change it', () => {
    const title = 'QUY HOẠCH CHUNG XÃ TÂN BÌNH, TỈNH VĨNH LONG ĐẾN NĂM 2050';
    for (const note of ['Quy hoạch chi tiết khu trung tâm xã theo QĐ 123', 'RANH QUY HOẠCH PHÂN KHU ĐÃ DUYỆT', 'Theo quy hoạch chi tiết 1/500'])
      for (const order of [[title, note], [note, title], [note, note, title]]) expect(sectionFromTitles(order).section, order.join(' | ')).toBe(7);
    expect(sectionFromTitles(['ĐỒ ÁN: ĐIỀU CHỈNH QUY HOẠCH PHÂN KHU PHƯỜNG NINH KIỀU']).section).toBe(4);
    expect(sectionFromTitles(['RANH QUY HOẠCH PHÂN KHU ĐÃ DUYỆT']).section).toBeNull();
  });
  it.each([
    ['QUY HOẠCH CHUNG XÃ LONG HIỆP TỶ LỆ 1/10.000', 'XÃ LONG HIỆP'],
    ['QUY HOẠCH CHI TIẾT KHU DÂN CƯ TRUNG TÂM PHƯỜNG NINH KIỀU, THÀNH PHỐ CẦN THƠ', 'PHƯỜNG NINH KIỀU'],
    ['ĐIỀU CHỈNH QUY HOẠCH CHUNG XÂY DỰNG XÃ MỸ LỘC HUYỆN TAM BÌNH', 'XÃ MỸ LỘC'],
    ['QUY HOẠCH CHUNG ĐẶC KHU PHÚ QUỐC GIAI ĐOẠN 2025-2050', 'ĐẶC KHU PHÚ QUỐC'],
    ['QUY HOẠCH CHUNG XÃ BÌNH PHÚ (ĐIỀU CHỈNH)', 'XÃ BÌNH PHÚ'],
    ['QUY HOẠCH CHUNG XÃ AN TRƯỜNG NĂM 2050', 'XÃ AN TRƯỜNG'],
  ])('unit of "%s"', (t, unit) => expect(planUnitFromTitle(t)).toBe(unit));
  it('the title line is found behind the words offices put before it', () => {
    expect(findPlanTitle(['GHI CHÚ', 'QUY HOẠCH CHI TIẾT 1/500', 'CÔNG TRÌNH: ĐIỀU CHỈNH QUY HOẠCH CHUNG XÃ TẬP SƠN, TỈNH VĨNH LONG'])).toBe('CÔNG TRÌNH: ĐIỀU CHỈNH QUY HOẠCH CHUNG XÃ TẬP SƠN, TỈNH VĨNH LONG');
    expect(findPlanTitle(['QUY HOẠCH CHUNG\nXÃ LONG HIỆP, TỈNH VĨNH LONG'])).toContain('LONG HIỆP');
    expect(findPlanTitle(['RANH QUY HOẠCH CHI TIẾT'])).toBeNull();
  });
});

describe('height of a contour line (BK-04)', () => {
  const line = (y: number): CadEntity => ({ kind: 'polyline', layer: 'DONG MUC', color: '#a16207', points: [[0, y], [100, y]], closed: false });
  const num = (t: string, x: number, y: number, layer: string): CadEntity => ({ kind: 'text', layer, color: '#000000', text: t, position: [x, y], height: 2, rotation: 0, hAlign: 'left', vAlign: 'baseline' });
  const build = (entities: CadEntity[]) => {
    const doc: CadDocument = { units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [100, 100]], warnings: [] };
    const m = new Map([
      [rowKey('a', 'DONG MUC', 'L'), { target: 'NenDiaHinh/NenDiaHinh/DuongDongMuc_L', phanLoai: 'Đường đồng mức' }],
      [rowKey('a', 'DIEM CAO', 'T'), { target: 'NenDiaHinh/NenDiaHinh/DiemDoCao_P', phanLoai: 'Điểm độ cao' }],
    ]);
    return buildFeatures([{ id: 'a', name: 'a.dwg', doc, inside: new Uint8Array(entities.length).fill(1) }], m, { boundary: null, sourceInGhiChu: false })
      .classes.find((c) => c.cls === 'DuongDongMuc_L')!.features.map((f) => f.attrs?.caoDo ?? null);
  };
  it('comes from its own number, never from a surveyed spot beside it', () => {
    expect(build([line(0), num('5', 40, -1, 'DONG MUC SO'), line(30), num('6.09', 40, 30.5, 'DIEM CAO'), line(60), num('7', 40, 60.5, 'DIEM CAO'), line(90), num('8.13', 40, 90.5, 'KHAC')])).toEqual([5, null, null, null]);
  });
});
