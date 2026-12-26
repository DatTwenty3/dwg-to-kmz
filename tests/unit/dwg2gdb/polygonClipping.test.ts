// The vendored polygon-clipping (src/lib/vendor): same results as the package, but gives up quickly where the package splits
// segments without end.
import { existsSync, readFileSync } from 'node:fs';
import original from 'polygon-clipping';
import { describe, expect, it } from 'vitest';
import vendored from '@/lib/vendor/polygonClipping';
import { attempt, difference, union } from '@/lib/dwg2gdb/topology';
import { multiArea } from '@/lib/dwg2gdb/overlap';

type Multi = [number, number][][][];
// Two parcels of a real plan (client data, not in the repository).
const LOOP = 'dwg_to_gdb_sach/_nguon/polygon-clipping-loop.json';
const CIRCLE = 'dwg_to_gdb_sach/_nguon/polygon-clipping-circle.json';

describe('vendored polygon-clipping', () => {
  it('gives the results of the package', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const star = (): Multi => {
      const [x, y] = [rnd() * 60, rnd() * 60];
      const ring = Array.from({ length: 12 }, (_, k): [number, number] => {
        const r = 10 + rnd() * 30;
        return [x + r * Math.cos((k * Math.PI) / 6), y + r * Math.sin((k * Math.PI) / 6)];
      });
      return [[[...ring, ring[0]]]];
    };
    for (let i = 0; i < 40; i++) {
      const [a, b, c] = [star(), star(), star()];
      for (const op of ['union', 'difference', 'intersection'] as const) expect(vendored[op](a, b, c)).toEqual(original[op](a, b, c));
    }
  });

  it.skipIf(!existsSync(LOOP))('stops at once on the parcels that made the package run for minutes; the caller then gets the result on the grid', { timeout: 20_000 }, () => {
    const { A, R } = JSON.parse(readFileSync(LOOP, 'utf8')) as { A: Multi; R: Multi[] };
    expect(() => vendored.difference(A, ...R)).toThrow(/Infinite loop/);
    const r = attempt('difference', A, R);
    expect(r).not.toBeNull();
    expect(multiArea(r!)).toBeLessThanOrEqual(multiArea(A) + 0.01);
  });

  it.skipIf(!existsSync(CIRCLE))('comes back from the parcels whose sweep went round among consumed segments for ever', { timeout: 20_000 }, () => {
    const [, A, R] = JSON.parse(readFileSync(CIRCLE, 'utf8')) as [string, Multi, Multi[]];
    expect(() => vendored.difference(A, ...R)).toThrow(/Infinite loop/);
    const r = difference(A, R);
    expect(r.failed).toBe(0);
    // What is left and what was cut away share nothing, and nothing else is missing.
    const cut = union(R)!;
    expect(multiArea(r.m)).toBeLessThanOrEqual(multiArea(A) + 0.01);
    expect(multiArea(r.m)).toBeGreaterThanOrEqual(multiArea(A) - multiArea(cut) - 0.01);
  });
});
