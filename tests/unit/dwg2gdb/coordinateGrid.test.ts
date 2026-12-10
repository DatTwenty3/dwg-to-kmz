import { describe, expect, it } from 'vitest';
import type { CadDocument, CadEntity, Vec2 } from '@/lib/cad/types';
import { coordinateGrid, insideFlags } from '@/lib/dwg2gdb/inventory';

const line = (layer: string, points: Vec2[]): CadEntity => ({ kind: 'polyline', layer, color: '#ffffff', points, closed: false });
const doc = (entities: CadEntity[]): CadDocument => ({ units: 'm', crs: null, layers: [], entities, bbox: [[0, 0], [1, 1]], warnings: [] });
// Planning area 10 km × 8 km.
const ranh: Vec2[] = [[1000, 1000], [11000, 1000], [11000, 9000], [1000, 9000], [1000, 1000]];

describe('coordinate grid of the sheet', () => {
  it('drops the grid lines of a road layer (Ngũ Lạc H-DUONG) but keeps its road edges', () => {
    const grid = [2000, 4000, 6000, 8000, 10000].map((x) => line('H-DUONG', [[x + 7.9, -2000], [x + 7.9, 12000]]));
    const rows = [2000, 4000, 8000].map((y) => line('H-DUONG', [[-3000, y + 0.5], [15000, y + 0.5]]));
    const edge = line('H-DUONG', [[5000, 3000], [5002, 3005], [5010, 3020]]);
    const d = doc([...grid, ...rows, edge]);
    expect(coordinateGrid(d, ranh).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const flags = insideFlags(d, ranh);
    expect([...flags]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it('keeps a chessboard of planned streets: they stop inside the area', () => {
    const streets = [3000, 5000, 7000, 9000].map((x) => line('HTKT_GT_Timduong', [[x, 1500], [x, 8500]]));
    expect(coordinateGrid(doc(streets), ranh)).toEqual([]);
  });

  it('needs three lines a whole number of equal steps apart', () => {
    const two = [3000, 5000].map((x) => line('H-DUONG', [[x, -1000], [x, 11000]]));
    expect(coordinateGrid(doc(two), ranh)).toEqual([]);
    const uneven = [3000, 5000, 6300].map((x) => line('H-DUONG', [[x, -1000], [x, 11000]]));
    expect(coordinateGrid(doc(uneven), ranh)).toEqual([]);
    const gap = [3000, 5000, 9000].map((x) => line('H-DUONG', [[x, -1000], [x, 11000]]));
    expect(coordinateGrid(doc(gap), ranh)).toHaveLength(3);
  });
});
