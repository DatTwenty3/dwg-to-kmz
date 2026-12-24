// Land use of the plan, existing against planned ("cơ cấu sử dụng đất"): the cheapest test of a wrong land use. A
// parcel read as the wrong kind breaks no rule of the circular; it shows only when the hectares are added up.
import type { GisFeature } from '@/lib/dwg2gdb/features';
import { multiArea } from '@/lib/dwg2gdb/overlap';

/** ha per phanLoai of the land-use class of one geodatabase. */
export interface LandSums {
  sums: Record<string, number>;
  /** ha of the planning boundary, when the geodatabase holds one. */
  plan: number | null;
  /** ha of the plan under no parcel (the topology check's union); null = not measured. */
  bare?: number | null;
}

export interface LandRow {
  kind: string;
  ha: { HienTrang: number | null; QuyHoach: number | null };
  /** Worth a look: why. */
  flag?: string;
}
export interface LandBalance {
  rows: LandRow[];
  /** The parcels of each side together, and the planning area (ha). */
  total: { HienTrang: number | null; QuyHoach: number | null };
  plan: number | null;
  bare: { HienTrang: number | null; QuyHoach: number | null };
}

/** "Đất ở (Hiện trạng)", "Đất ở (QH đợt đầu)" are one kind of land. */
export const landKind = (label: string | null | undefined) =>
  (label ?? '').normalize('NFC').replace(/\s*\((?:hiện trạng|hiện hữu|qh|quy hoạch)[^)]*\)\s*$/i, '').trim() || '(chưa ghi phanLoai)';

/** The parcels summed per kind; one written twice (the same outline and kind) counts once. */
export function landSums(features: readonly GisFeature[], planM2: number | null, bareM2: number | null = null): LandSums {
  const sums: Record<string, number> = {};
  const seen = new Set<string>();
  for (const f of features) {
    if (f.geometry.type !== 'MultiPolygon') continue;
    const m2 = multiArea(f.geometry.coordinates);
    const kind = landKind(f.phanLoai);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of f.geometry.coordinates)
      for (const [x, y] of p[0]) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    const key = `${kind}|${Math.round(m2)}|${[x0, y0, x1, y1].map((v) => Math.round(v * 10)).join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sums[kind] = (sums[kind] ?? 0) + m2 / 1e4;
  }
  return { sums, plan: planM2 === null ? null : planM2 / 1e4, bare: bareM2 === null ? null : bareM2 / 1e4 };
}

const FARM = /trồng (lúa|trọt|cây)|nông nghiệp|nuôi trồng thủy sản|rừng|làm muối/i;
/** Under this many hectares a kind is too small to say anything. */
const SMALL_HA = 5;

export function landBalance(ht: LandSums | null, qh: LandSums | null): LandBalance | null {
  const sum = (s: LandSums | null) => (s && Object.keys(s.sums).length ? Object.values(s.sums).reduce((t, v) => t + v, 0) : null);
  const total = { HienTrang: sum(ht), QuyHoach: sum(qh) };
  if (total.HienTrang === null && total.QuyHoach === null) return null;
  const both = total.HienTrang !== null && total.QuyHoach !== null;
  // A survey with only part of its land hatched says nothing about what the plan takes away.
  const plan = qh?.plan ?? ht?.plan ?? null;
  const covered = (t: number | null) => t !== null && (plan === null || t > 0.5 * plan);
  const comparable = both && covered(total.HienTrang) && covered(total.QuyHoach);
  const kinds = new Set([...Object.keys(total.HienTrang === null ? {} : ht!.sums), ...Object.keys(total.QuyHoach === null ? {} : qh!.sums)]);
  const rows = [...kinds].map((kind): LandRow => {
    const a = total.HienTrang === null ? null : (ht!.sums[kind] ?? 0);
    const b = total.QuyHoach === null ? null : (qh!.sums[kind] ?? 0);
    let flag: string | undefined;
    if (comparable) {
      if (a! >= SMALL_HA && b! < 0.01 * a!) flag = 'Có ở hiện trạng, gần như không có ở quy hoạch';
      else if (FARM.test(kind) && b! >= SMALL_HA && b! > 1.1 * a!) flag = a! < 0.01 * b! ? 'Đất nông nghiệp chỉ có ở quy hoạch' : 'Đất nông nghiệp tăng trong quy hoạch';
    }
    return { kind, ha: { HienTrang: a, QuyHoach: b }, ...(flag ? { flag } : {}) };
  });
  rows.sort((x, y) => Math.max(y.ha.HienTrang ?? 0, y.ha.QuyHoach ?? 0) - Math.max(x.ha.HienTrang ?? 0, x.ha.QuyHoach ?? 0));
  return { rows, total, plan, bare: { HienTrang: total.HienTrang === null ? null : (ht?.bare ?? null), QuyHoach: total.QuyHoach === null ? null : (qh?.bare ?? null) } };
}

const n2 = (v: number) => v.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The table as text cells: header, one row per kind, the total, the land without a parcel. */
export function landTable(b: LandBalance): { head: string[]; body: string[][]; foot: string[][]; flags: (string | undefined)[] } {
  const share = (v: number | null, t: number | null) => (v === null || !t ? '' : n2((100 * v) / t));
  const cell = (v: number | null) => (v === null ? '' : n2(v));
  const [ht, qh] = [b.total.HienTrang, b.total.QuyHoach];
  const row = (name: string, a: number | null, q: number | null) => [name, cell(a), share(a, b.plan ?? ht), cell(q), share(q, b.plan ?? qh), a === null || q === null ? '' : `${q > a ? '+' : ''}${n2(q - a)}`];
  // Parcels lying on each other add up to more than the ground they cover.
  const twice = (t: number | null, bare: number | null) => (t === null || b.plan === null || bare === null ? null : t - (b.plan - bare));
  const line = (name: string, a: number | null, q: number | null) => {
    if ((a ?? 0) >= 0.1 || (q ?? 0) >= 0.1) foot.push([name, a !== null && a >= 0.1 ? n2(a) : '', '', q !== null && q >= 0.1 ? n2(q) : '', '', '']);
  };
  const foot = [row('Cộng các vùng đất', ht, qh)];
  if (b.plan !== null) {
    line('Trong đó vẽ chồng nhau', twice(ht, b.bare.HienTrang), twice(qh, b.bare.QuyHoach));
    line('Phần ranh chưa có vùng đất', b.bare.HienTrang, b.bare.QuyHoach);
    foot.push(['Ranh lập quy hoạch', n2(b.plan), '100,00', n2(b.plan), '100,00', '']);
  }
  return {
    head: ['Loại đất', 'Hiện trạng (ha)', '%', 'Quy hoạch (ha)', '%', 'Tăng/giảm (ha)'],
    body: b.rows.map((r) => row(r.kind, r.ha.HienTrang, r.ha.QuyHoach)),
    foot,
    flags: b.rows.map((r) => r.flag),
  };
}
