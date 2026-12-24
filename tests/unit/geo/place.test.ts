// Where a drawing is: the extent without leftovers, and the province its texts name checked against the place.
import { describe, expect, it } from 'vitest';
import { mainExtent } from '@/lib/cad/normalize';
import type { CadEntity } from '@/lib/cad/types';
import { suggestCrs } from '@/lib/geo';
import { guessProvinceFromText } from '@/lib/map';
import { makeDoc } from './helpers';

/** Hồ sơ An Trường: VN-2000, KTT 105°30' (Trà Vinh cũ). */
const AT: [number, number] = [574_000, 1_101_500];
const line = (x: number, y: number, d = 100): CadEntity => ({ kind: 'polyline', layer: '0', color: '#000000', points: [[x, y], [x + d, y + d]], closed: false });
const grid = (n: number, [x, y]: [number, number], step: number) => Array.from({ length: n }, (_, i) => line(x + (i % 20) * step, y + Math.floor(i / 20) * step));
const text = (t: string): CadEntity => ({ kind: 'text', layer: '0', color: '#000000', text: t, position: AT, height: 5, rotation: 0, hAlign: 'left', vAlign: 'baseline' });
const width = (b: number[][]) => Math.max(b[1][0] - b[0][0], b[1][1] - b[0][1]);

describe('mainExtent', () => {
  it('a sketch near the origin and a copy 50 km away are no part of the drawing', () => {
    const e = [...grid(900, AT, 500), ...grid(60, [0, 0], 10), ...grid(30, [AT[0] - 50_000, AT[1]], 100)];
    const r = mainExtent(e);
    expect(r.far).toBe(90);
    expect(width(r.bbox)).toBeLessThan(25_000);
    // Any unit: the same drawing in millimetres and in degrees.
    for (const k of [1000, 1e-5]) {
      const scaled = e.map((x) => (x.kind === 'polyline' ? { ...x, points: x.points.map((p) => [p[0] * k, p[1] * k] as [number, number]) } : x));
      expect(mainExtent(scaled).far).toBe(90);
    }
  });
  it('a wide province and two halves of a drawing keep the whole extent', () => {
    expect(mainExtent(grid(400, AT, 4000))).toMatchObject({ far: 0 });
    const halves = [...grid(300, AT, 200), ...grid(250, [AT[0] + 60_000, AT[1]], 200)];
    expect(mainExtent(halves).far).toBe(0);
    expect(width(mainExtent(halves).bbox)).toBeGreaterThan(60_000);
  });
});

describe('province named in a drawing', () => {
  const doc = (...t: string[]) => makeDoc([...grid(50, AT, 100), ...t.map(text)]);
  it('a hamlet called after another province does not move the drawing', () => {
    expect(guessProvinceFromText(doc('ẤP NINH BÌNH', 'NHÀ VĂN HÓA NINH BÌNH', 'ẤP HÒA BÌNH'))).toBeNull();
    const g = guessProvinceFromText(doc('ẤP NINH BÌNH', 'NHÀ VĂN HÓA NINH BÌNH', 'Kênh đào Trà Vinh'));
    expect(g?.name).toBe('Vĩnh Long');
    expect(suggestCrs(doc(), g!.id)[0].crs.proj4).toContain('+lon_0=105.5 ');
  });
  it('the title block wins over more bare names; "ĐI TP …" names a direction', () => {
    expect(guessProvinceFromText(doc('XÃ AN TRƯỜNG, TỈNH VĨNH LONG', 'ẤP CẦN THƠ', 'KÊNH CẦN THƠ'))?.name).toBe('Vĩnh Long');
    expect(guessProvinceFromText(doc('ĐI TP CẦN THƠ', 'HƯỚNG ĐI TP CẦN THƠ', 'CÔNG TY MÍA ĐƯỜNG TRÀ VINH'))?.name).toBe('Vĩnh Long');
    expect(guessProvinceFromText(doc('HƯỚNG ĐI PHƯỜNG TRÀ VINH'))?.name).toBe('Vĩnh Long');
  });
});
