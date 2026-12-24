import { describe, expect, it } from 'vitest';
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { landBalance, landKind, landSums, landTable } from '@/lib/gdb/landBalance';

const lot = (phanLoai: string, x: number, ha: number): GisFeature => ({
  geometry: { type: 'MultiPolygon', coordinates: [[[[x, 0], [x, 100], [x + ha * 100, 100], [x + ha * 100, 0], [x, 0]]]] },
  tenDoiTuong: null,
  phanLoai,
  ghiChu: null,
});

describe('land balance', () => {
  it('sums the kinds of both sides, the stage left out of the name, a parcel written twice counted once', () => {
    expect(landKind('Đất ở (Hiện trạng)')).toBe('Đất ở');
    expect(landKind('Đất hỗn hợp (đơn vị ở)')).toBe('Đất hỗn hợp (đơn vị ở)');
    const ht = landSums([lot('Đất ở (Hiện trạng)', 0, 20), lot('Đất ở (Hiện trạng)', 0, 20), lot('Đất trồng lúa (Hiện trạng)', 5000, 60)], 1e6, 25e4);
    expect(ht.sums).toEqual({ 'Đất ở': 20, 'Đất trồng lúa': 60 });
    const qh = landSums([lot('Đất ở', 0, 30), lot('Đất nông nghiệp khác', 5000, 55)], 1e6, 15e4);
    const b = landBalance(ht, qh)!;
    expect(b.total).toEqual({ HienTrang: 80, QuyHoach: 85 });
    expect(b.rows.map((r) => [r.kind, r.flag])).toEqual([
      ['Đất trồng lúa', 'Có ở hiện trạng, gần như không có ở quy hoạch'],
      ['Đất nông nghiệp khác', 'Đất nông nghiệp chỉ có ở quy hoạch'],
      ['Đất ở', undefined],
    ]);
    const t = landTable(b);
    expect(t.body[2]).toEqual(['Đất ở', '20,00', '20,00', '30,00', '30,00', '+10,00']);
    expect(t.foot.map((r) => r[0])).toEqual(['Cộng các vùng đất', 'Trong đó vẽ chồng nhau', 'Phần ranh chưa có vùng đất', 'Ranh lập quy hoạch']);
    expect(t.foot[1]).toEqual(['Trong đó vẽ chồng nhau', '5,00', '', '', '', '']);
    expect(t.foot[2]).toEqual(['Phần ranh chưa có vùng đất', '25,00', '', '15,00', '', '']);
  });
  it('a survey with little of its land hatched raises no flag; one side alone is shown alone', () => {
    const ht = landSums([lot('Đất ở', 0, 20)], 1e6);
    const qh = landSums([lot('Đất trồng lúa', 0, 90)], 1e6);
    expect(landBalance(ht, qh)!.rows.every((r) => !r.flag)).toBe(true);
    expect(landTable(landBalance(null, qh)!).body).toEqual([['Đất trồng lúa', '', '', '90,00', '90,00', '']]);
    expect(landBalance(null, null)).toBeNull();
  });
});
