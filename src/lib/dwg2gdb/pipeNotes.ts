// The size of the pipes and drains, from the notes written along them: "Ø225L.1312m", "D100-L701", "L453, D800",
// "L.180D800-i=0,05%", "CỐNG BTCT Ø600". Pure: texts and lines in, TT16 field values out.
import type { Vec2 } from '@/lib/cad/types';
import { angleGap, chainIds, segmentDistance } from './roads';

export interface PipeNote {
  /** mm */
  diameter: number;
  /** m, as the drawing states it */
  length: number | null;
  /** The number before the %, as written. */
  slope: number | null;
}

const num = (s: string) => Number(s.replace(',', '.'));

export function parsePipeNote(raw: string): PipeNote | null {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60 || /miệng|cửa xả|hố ga|giếng|trạm/iu.test(t)) return null;
  const l = /(?:^|[^\p{L}])L\s?[.=:]?\s?(\d{1,3}[.,]\d{3}|\d+(?:[.,]\d{1,2})?)(?!\d)/u.exec(t);
  const i = /i\s?=\s?(\d+(?:[.,]\d+)?)\s?%/.exec(t);
  const round = /[ØøΦφ⌀]\s?(\d{2,4})(?!\d)/u.exec(t);
  // "D10" alone is a road or a gate; with a length or a slope beside it, or after "ỐNG" / "CỐNG", it is a diameter.
  const d = round ?? (l || i || /^(ống|cống|tuyến ống)/iu.test(t) ? /(?:^|[^\p{L}])D\s?(\d{2,4})(?!\d)/u.exec(t.replace(/(\d)D/g, '$1 D')) : null);
  if (!d) return null;
  const diameter = Number(d[1]);
  if (diameter < 15 || diameter > 4000) return null;
  const length = l ? (/^\d{1,3}[.,]\d{3}$/.test(l[1]) ? Number(l[1].replace(/[.,]/, '')) : num(l[1])) : null;
  return { diameter, length: length && length > 0 ? length : null, slope: i ? num(i[1]) : null };
}

export interface PipeText extends PipeNote {
  at: Vec2;
  height: number;
  rotation: number;
}

export interface PipeSize {
  diameters: number[];
  slope: number | null;
  /** The length written, when one note alone stands on the line. */
  length: number | null;
}

/**
 * Notes → lines: each note belongs to the nearest line running its way (two pipes side by side each have their own).
 * A line without a note takes the size of the lines it continues (ends meeting alone), when these agree.
 */
export function pipeSizes(lines: readonly number[][][][], texts: readonly PipeText[]): (PipeSize | null)[] {
  const CELL = 200;
  const cells = new Map<string, [number, number[], number[]][]>();
  lines.forEach((parts, i) => {
    for (const l of parts)
      for (let k = 1; k < l.length; k++) {
        const [a, b] = [l[k - 1], l[k]];
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL));
        let last = '';
        for (let s = 0; s <= steps; s++) {
          const key = `${Math.floor((a[0] + ((b[0] - a[0]) * s) / steps) / CELL)},${Math.floor((a[1] + ((b[1] - a[1]) * s) / steps) / CELL)}`;
          if (key === last) continue;
          last = key;
          (cells.get(key) ?? cells.set(key, []).get(key)!).push([i, a, b]);
        }
      }
  });
  const own: PipeText[][] = lines.map(() => []);
  for (const t of texts) {
    const reach = Math.min(CELL, Math.max(2.5 * t.height, 20));
    let best = -1;
    let bestD = reach;
    const [cx, cy] = [Math.floor(t.at[0] / CELL), Math.floor(t.at[1] / CELL)];
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++)
        for (const [i, a, b] of cells.get(`${x},${y}`) ?? []) {
          const s = segmentDistance(t.at, a, b);
          if (s.d < bestD && angleGap(s.angle, t.rotation) <= 30) [best, bestD] = [i, s.d];
        }
    if (best >= 0) own[best].push(t);
  }
  const ends = lines.map((parts) => {
    const first = parts[0]?.[0] ?? [NaN, NaN];
    const l = parts[parts.length - 1];
    const last = l?.[l.length - 1] ?? [NaN, NaN];
    return { a: [first[0], first[1]] as Vec2, b: [last[0], last[1]] as Vec2 };
  });
  const chain = chainIds(ends);
  const ofChain = new Map<number, PipeText[]>();
  own.forEach((ts, i) => ts.length && ofChain.set(chain[i], [...(ofChain.get(chain[i]) ?? []), ...ts]));
  const distinct = <T>(v: T[]) => [...new Set(v)];
  const size = (ts: PipeText[]): PipeSize => {
    const slopes = distinct(ts.map((t) => t.slope).filter((s) => s !== null));
    return { diameters: distinct(ts.map((t) => t.diameter)).sort((a, b) => a - b), slope: slopes.length === 1 ? slopes[0] : null, length: ts.length === 1 ? ts[0].length : null };
  };
  return own.map((ts, i) => {
    if (ts.length) return size(ts);
    const s = ofChain.get(chain[i]);
    const from = s && size(s);
    return from && from.diameters.length === 1 ? { ...from, length: null } : null;
  });
}
