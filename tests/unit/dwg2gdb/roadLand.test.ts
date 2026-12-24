// Road land when the polygon clipping fails at one spot (An Phú Tân: two nearly coincident edges at one junction made the
// clipping of all the gaps fail, and 249 ha of road land were left out of the export).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { intersectPieces, missingRoadLand, byTiles } from '@/lib/dwg2gdb/roadLand';
import { fixTopology, topologyNotes, type TopologyClass } from '@/lib/dwg2gdb/topology';
import polygonClipping from '@/lib/vendor/polygonClipping';

const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
/** Every intersection whose first polygons cover the spot fails, like the library on nearly coincident edges. */
const failAt = (x: number, y: number) => {
  const real = polygonClipping.intersection;
  vi.spyOn(polygonClipping, 'intersection').mockImplementation(((a: number[][][][], ...rest: never[]) => {
    const isTile = rest.length === 1 && (rest[0] as unknown as number[][][][])[0]?.[0]?.length === 5 && a.length === 1;
    const hit = a.some((p) => {
      const xs = p[0].map((q) => q[0]);
      const ys = p[0].map((q) => q[1]);
      return Math.min(...xs) <= x && Math.max(...xs) >= x && Math.min(...ys) <= y && Math.max(...ys) >= y;
    });
    if (hit && !(isTile && inTile)) throw new Error('Unable to complete output ring');
    return (real as (...g: unknown[]) => unknown)(a, ...rest);
  }) as never);
};
let inTile = false;
afterEach(() => {
  vi.restoreAllMocks();
  inTile = false;
});

describe('road land of gaps the clipping cannot do in one go', () => {
  it('one gap that fails does not take the others with it, and its size is told', () => {
    const gaps = [[box(0, 0, 100, 10)], [box(0, 50, 100, 60)], [box(200, 0, 210, 10)]];
    failAt(205, 5);
    const r = intersectPieces(gaps, [[box(-5, -5, 300, 100)]]);
    expect(multiArea(r.m)).toBeCloseTo(2000, 6);
    expect(r.lostM2).toBeCloseTo(100, 6);
  });

  it('a failing gap is cut in four until the bad spot is alone', () => {
    inTile = true; // cutting into tiles works, the clipping with the road does not
    failAt(3, 3);
    const road = [[[...box(-5, -5, 700, 700).slice(0, 4), [-5, 100], [-5, -5]]]]; // 6 points: not taken for a tile
    const r = intersectPieces([[box(0, 0, 640, 640)]], road);
    expect(r.lostM2).toBeLessThanOrEqual(20 * 20);
    expect(multiArea(r.m) + r.lostM2).toBeCloseTo(640 * 640, 3);
  });

  it('the note names the geodatabase and what is left open', () => {
    const none = missingRoadLand([[[box(0, 0, 100, 100)]]], [[box(0, 0, 100, 100)]], [], [], []);
    expect(none).toEqual({ m: [], lostM2: 0 });
    const s = fixTopology([] as TopologyClass[], null);
    s.roadLandFailed.push({ db: 'QuyHoach', m2: 25_000 }, { db: 'HienTrang', m2: null });
    const notes = topologyNotes(s);
    expect(notes[0]).toMatch(/^QuyHoach: Còn khoảng 2,5 ha khe hở/);
    expect(notes[1]).toMatch(/^HienTrang: Không tính được phần đất giao thông/);
  });
});

describe('the open land computed tile by tile', () => {
  it('is the area no parcel covers', () => {
    const r = byTiles('difference', [[box(0, 0, 1000, 1000)]], [[[box(0, 0, 400, 1000)]], [[box(410, 0, 1000, 990)]]]);
    expect(r.lostM2).toBe(0);
    expect(multiArea(r.m)).toBeCloseTo(10 * 1000 + 590 * 10, 3);
    expect(r.m).toHaveLength(1);
  });
});

describe('a canal beside a road is not road land', () => {
  // A 5 m road (centre line at y = 0) and an uncoloured 18 m canal between two parcels; red lines on another road.
  const ranh = [[box(0, -200, 1000, 200)]];
  const parcels = [[[box(0, -200, 1000, -2.5)]], [[box(0, 20.5, 1000, 200)]]];
  const red = [[[-500, 900], [-400, 900]]];
  it('without red lines the strip is as symmetrical as the narrow side allows', () => {
    const r = missingRoadLand(parcels, ranh, [], [[[0, 0], [1000, 0]]], red)!;
    expect(multiArea(r.m)).toBeCloseTo(1000 * (2.5 + 4.5), 0);
  });
  it('water kept in its own class is taken off', () => {
    const r = missingRoadLand(parcels, ranh, [], [[[0, 0], [1000, 0]]], red, [[[box(0, 2.5, 1000, 20.5)]]])!;
    expect(multiArea(r.m)).toBeCloseTo(5000, 0);
  });
});
