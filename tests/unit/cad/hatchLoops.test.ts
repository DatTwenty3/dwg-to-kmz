import { describe, expect, it } from 'vitest';
import { loopToRings, nestRings, ringArea } from '@/lib/cad/normalize';
import type { SrcLoop } from '@/lib/cad/normalize/source';
import type { Vec2 } from '@/lib/cad/types';

const line = (a: Vec2, b: Vec2) => ({ type: 'line' as const, a, b });
const square = (x: number, y: number, s: number) => {
  const p: Vec2[] = [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  return p.map((q, i) => line(q, p[(i + 1) % 4]));
};
const loop = (edges: ReturnType<typeof line>[]): SrcLoop => ({ kind: 'edges', edges, flag: 33 }) as SrcLoop;
const total = (rings: Vec2[][]) => rings.reduce((s, r) => s + Math.abs(ringArea(r)), 0);

describe('hatch boundary loop made of separate pieces (path flag 32)', () => {
  it('gives one ring per piece instead of one ring with spikes across the map', () => {
    const { rings, open } = loopToRings(loop([...square(0, 0, 10), ...square(5000, 3000, 20), ...square(5005, 3005, 5)]));
    expect(rings).toHaveLength(3);
    expect(open).toBe(0);
    expect(total(rings)).toBeCloseTo(100 + 400 + 25, 6);
    expect(nestRings(rings).map((p) => p.length).sort()).toEqual([1, 2]); // the small square is a hole
  });

  it('joins pieces that meet end to end, in either direction', () => {
    const [a, b, c, d] = square(0, 0, 100);
    const { rings, open } = loopToRings(loop([a, b, ...square(4000, 0, 10), line(d.b, d.a), line(c.b, c.a)]));
    expect(open).toBe(0);
    expect(total(rings)).toBeCloseTo(10000 + 100, 6);
  });

  it('leaves out a piece that does not close, and says so', () => {
    const { rings, open } = loopToRings(loop([...square(0, 0, 10), line([900, 0], [1000, 0]), line([1000, 0], [1000, 100])]));
    expect(rings).toHaveLength(1);
    expect(open).toBe(1);
  });

  it('keeps an ordinary loop, and one whose edges leave tiny gaps, as one ring', () => {
    expect(loopToRings(loop(square(0, 0, 10))).rings).toHaveLength(1);
    const gappy = loopToRings(loop([line([0, 0], [100, 0]), line([100, 0.05], [100, 100]), line([100, 100], [0, 100]), line([0, 100], [0, 0])]));
    expect(gappy.rings).toHaveLength(1);
    expect(total(gappy.rings)).toBeCloseTo(10000, -2);
  });
});
