import { describe, expect, it } from 'vitest';
import type { ClassData } from '@/lib/dwg2gdb/features';
import { markerPoints, proposedMarkers } from '@/lib/dwg2gdb/markers';

// A square of 1 km with a vertex every 10 m wobbling by 2 m, counter-clockwise from the south-west corner.
const wobble = (i: number) => (i % 2 ? 2 : 0);
const square: number[][] = [];
for (let i = 0; i < 100; i++) square.push([i * 10, 0 - wobble(i)]);
for (let i = 0; i < 100; i++) square.push([1000 + wobble(i), i * 10]);
for (let i = 0; i < 100; i++) square.push([1000 - i * 10, 1000 + (i === 0 ? 5 : wobble(i))]);
for (let i = 0; i < 100; i++) square.push([0 - wobble(i), 1000 - i * 10]);
square.push(square[0]);

const ranh = (ring: number[][]): ClassData => ({
  target: 'QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A',
  db: 'QuyHoach',
  dataset: 'ViTriRanhGioi',
  cls: 'RanhGioiQuyHoach_A',
  geom: 'A',
  features: [{ geometry: { type: 'MultiPolygon', coordinates: [[ring]] }, tenDoiTuong: null, phanLoai: null, ghiChu: null }],
  styles: [],
});

describe('boundary markers proposed from the planning boundary', () => {
  it('stand where the boundary turns, clockwise from the north', () => {
    expect(markerPoints(square)).toEqual([[1000, 1005], [1000, 0], [0, 0], [0, 1000]]);
  });
  it('the two classes of MocGioi, with X = north and Y = east', () => {
    const [p, l] = proposedMarkers([ranh(square)]);
    expect([p.cls, p.geom, p.features.length]).toEqual(['MocGioiQuyHoach_P', 'P', 4]);
    expect(p.features[1]).toMatchObject({ tenDoiTuong: 'M2', attrs: { toaDoX: 0, toaDoY: 1000 } });
    expect([l.cls, l.features.length]).toEqual(['MocGioiQuyHoach_L', 1]);
  });
  it('none when the drawings have markers of their own, or there is no boundary', () => {
    const own = { ...ranh(square), db: 'MocGioi', cls: 'MocGioiQuyHoach_P', geom: 'P' as const, features: [{ geometry: { type: 'Point' as const, coordinates: [0, 0] }, tenDoiTuong: 'M1', phanLoai: null, ghiChu: null }] };
    expect(proposedMarkers([ranh(square), own])).toEqual([]);
    expect(proposedMarkers([])).toEqual([]);
  });
});
