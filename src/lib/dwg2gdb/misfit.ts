// Parcels whose land use does not fit the facility written in them: "TRƯỜNG THCS …" on homes, "CHỢ XÃ" on rice land. Either
// the colour of the hatch is wrong or the drawing has no parcel for the facility. Nothing is changed: the page lists them
// and the user looks at each one on the map.
//
// Two steps. `facilitySites` (worker, once per reading) finds the names of facilities and the areas round each; `misfits`
// (page, after every change of the mapping) reads which of those areas are land-use parcels, of which land use.
import type { CadDocument, TextEntity, Vec2 } from '@/lib/cad/types';
import { foldText } from '@/lib/geo/provinces';
import { facilityFits, leadersOf } from './areaNames';
import { bboxOf, isClosedLine, PointGrid, pointInRing, ringArea } from './geometry';
import type { ColorContext } from './colorClass';
import { entityRowKey } from './inventory';
import { LAND_USE_LABELS } from './suggest';
import type { MappingEntry } from './template';

export type FacilityKind = 'school' | 'health' | 'office' | 'culture' | 'market' | 'faith' | 'cemetery';

export const FACILITY_LABEL: Record<FacilityKind, string> = {
  school: 'Trường học',
  health: 'Y tế',
  office: 'UBND, công an, trụ sở',
  culture: 'Văn hóa, thể thao',
  market: 'Chợ',
  faith: 'Chùa, đình, nhà thờ',
  cemetery: 'Nghĩa trang',
};

/** First words of the name (accents folded). "TRƯỜNG" alone also starts communes and hamlets, so it needs its second word. */
const FOLDED: [RegExp, FacilityKind][] = [
  [/^(truong|trg) (th|thcs|thpt|ths|ptth|ptcs|pt|ptdt\w*|mn|mg|mam non|mau giao|tieu hoc|trung hoc|trung cap|pho thong|cao dang|dai hoc|day nghe|day lai|noi tru|chinh tri|cap [123i])\b/, 'school'],
  [/^(mau giao|mam non|nha tre|tieu hoc|thcs|thpt|ttgdtx|trung tam (giao duc|gdtx|day nghe)|diem truong)\b/, 'school'],
  [/^(tram y te|tyt|benh vien|phong kham|trung tam y te|nha ho sinh)\b/, 'health'],
  [/^(ubnd|uy ban nhan dan|hdnd|tru so|cong an|ban (chqs|chi huy quan su|nhan dan)|bch quan su|bnd|dang uy|don bien phong|tram bien phong|khu hanh chinh|trung tam hanh chinh|tand|toa an)\b/, 'office'],
  [/^(nha van hoa|nvh|nha vh|trung tam van hoa|khu trung tam van hoa|nha sinh hoat|san (van dong|bong|the thao)|trung tam (tdtt|the thao)|khu the thao|thu vien|bao tang|nha truyen thong)\b/, 'culture'],
  [/^(nha tho|thanh that|tinh xa|thien vien|thanh tinh|nha nguyen|giao xu)\b/, 'faith'],
  [/^(nghia trang|nghia dia|khu nhi ty|nhi ty)\b/, 'cemetery'],
];
/** Words that mean something else without their accents ("đến", "định", "cho thuê"). */
const ACCENTED: [RegExp, FacilityKind][] = [
  [/^chợ(\s|$)/, 'market'],
  [/^(chùa|đình|đền|miếu|lăng)(\s|$)/, 'faith'],
];

/** The drawing itself says the facility goes: "NHÀ VĂN HÓA ẤP BA CỤM (Dự kiến đất ở)", "Nhà văn hóa ấp (cũ)". */
const GONE = /\((cũ|dự kiến|chuyển)|\scũ$|chuyển (từ|sang|thành|tmdv)/i;

export function facilityOf(raw: string): FacilityKind | null {
  const text = raw.replace(/\s+/g, ' ').trim().normalize('NFC');
  if (text.length < 3 || text.length > 160 || GONE.test(text)) return null;
  const f = foldText(text);
  return (FOLDED.find(([re]) => re.test(f)) ?? ACCENTED.find(([re]) => re.test(text.toLowerCase())))?.[1] ?? null;
}

/** An area of a drawing: a hatch or a closed outline. */
export interface SiteArea {
  drawing: string;
  index: number;
  /** Its layer row (entityRowKey). */
  row: string;
  /** m² */
  area: number;
}

export interface FacilitySite {
  text: string;
  kind: FacilityKind;
  /** Middle of the text, or what its leader points at. */
  at: Vec2;
  height: number;
  /** Drawings the name is written on (the same label is copied from map to map). */
  drawings: string[];
  /** Areas (index in `areas`) the middle of the text stands in, the smallest first. */
  holds: number[];
  /** Areas near the text and how far (m; 0: the text touches it). The parcel is often too small for its name. */
  beside: [area: number, dist: number][];
}

/** Names of facilities and the areas round them, as sent from the worker to the page. */
export interface FacilitySites {
  areas: SiteArea[];
  sites: FacilitySite[];
}

/** Middle of a text and points along it, from its anchor, height and number of characters. */
function spanOf(t: TextEntity): { mid: Vec2; probes: Vec2[]; half: number } {
  const lines = t.text.split('\n');
  const w = t.box?.w ?? Math.max(...lines.map((l) => l.length)) * t.height * 0.8;
  const h = t.box?.h ?? lines.length * t.height * 1.4;
  const a = (t.rotation * Math.PI) / 180;
  const x0 = t.hAlign === 'center' ? -w / 2 : t.hAlign === 'right' ? -w : 0;
  const y0 = t.vAlign === 'top' ? -h : t.vAlign === 'middle' ? -h / 2 : 0;
  const on = (u: number): Vec2 => {
    const x = x0 + u * w;
    const y = y0 + h / 2;
    return [t.position[0] + x * Math.cos(a) - y * Math.sin(a), t.position[1] + x * Math.sin(a) + y * Math.cos(a)];
  };
  return { mid: on(0.5), probes: [0, 0.25, 0.5, 0.75, 1].map(on), half: w / 2 };
}

/** How far from its name a parcel is still looked for: in text heights, and at most (m). */
const REACH_HEIGHTS = 12;
const REACH_MAX_M = 120;
/** Areas beside a name that can be the parcel of a facility (m²): no shed, no rice field. */
const BESIDE_MIN_M2 = 40;
const BESIDE_MAX_M2 = 200_000;

const distToRing = (p: Vec2, ring: Vec2[]) => {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j];
    const dx = ring[i][0] - ax;
    const dy = ring[i][1] - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return best;
};

export function facilitySites(items: readonly { id: string; doc: CadDocument; inside: Uint8Array; color?: ColorContext }[]): FacilitySites {
  type Work = FacilitySite & { probes: Vec2[]; reach: number };
  const found = new Map<string, Work>();
  const grid = new PointGrid<Work>(200);
  let maxReach = 0;
  for (const d of items) {
    const led = leadersOf(d.doc);
    d.doc.entities.forEach((e, i) => {
      if (e.kind !== 'text') return;
      const heads = e.anchors ?? led?.get(e);
      if (!heads && !d.inside[i]) return;
      const kind = facilityOf(e.text);
      if (!kind) return;
      const text = e.text.replace(/\s+/g, ' ').trim();
      const span = spanOf(e);
      for (const at of heads ?? [span.mid]) {
        const key = `${text}|${Math.round(at[0] / 5)}|${Math.round(at[1] / 5)}`;
        const old = found.get(key);
        if (old) {
          if (!old.drawings.includes(d.id)) old.drawings.push(d.id);
          continue;
        }
        const reach = Math.min(REACH_MAX_M, REACH_HEIGHTS * e.height);
        const s: Work = { text, kind, at, height: e.height, drawings: [d.id], holds: [], beside: [], probes: heads ? [at] : span.probes, reach };
        maxReach = Math.max(maxReach, reach + (heads ? 0 : span.half));
        found.set(key, s);
        grid.add(at, s);
      }
    });
  }
  const areas: SiteArea[] = [];
  if (!found.size) return { areas, sites: [] };
  for (const d of items) {
    d.doc.entities.forEach((e, i) => {
      if (!d.inside[i]) return;
      const rings = e.kind === 'polygon' ? e.rings : e.kind === 'polyline' && isClosedLine(e.points, e.closed) ? [e.points] : null;
      if (!rings?.[0] || rings[0].length < 3) return;
      const [x0, y0, x1, y1] = bboxOf(rings[0]);
      const near = grid.query([x0 - maxReach, y0 - maxReach, x1 + maxReach, y1 + maxReach]);
      if (!near.length) return;
      const area = rings.reduce((a, r, k) => (k ? a - ringArea(r) : ringArea(r)), 0);
      const candidate = area >= BESIDE_MIN_M2 && area <= BESIDE_MAX_M2;
      let ref: number | null | undefined;
      const inArea = (p: Vec2) => rings.reduce((n, r) => n + (pointInRing(p, r) ? 1 : 0), 0) % 2 === 1;
      for (const { v: s } of near) {
        const holds = inArea(s.at);
        let dist = 0;
        if (!holds) {
          if (!candidate) continue;
          dist = Infinity;
          for (const p of s.probes) {
            const far = Math.hypot(Math.max(x0 - p[0], 0, p[0] - x1), Math.max(y0 - p[1], 0, p[1] - y1));
            if (far > s.reach || far >= dist) continue;
            dist = inArea(p) ? 0 : Math.min(dist, ...rings.map((r) => distToRing(p, r)));
          }
          if (dist > s.reach) continue;
        }
        if (ref === undefined) {
          const row = entityRowKey(d.id, e, d.color);
          ref = row ? areas.push({ drawing: d.id, index: i, row, area }) - 1 : null;
        }
        if (ref === null) continue;
        if (holds) s.holds.push(ref);
        else s.beside.push([ref, Math.round(dist * 10) / 10]);
      }
    });
  }
  const sites = [...found.values()].map(({ text, kind, at, height, drawings, holds, beside }) => ({ text, kind, at, height, drawings, holds: holds.sort((a, b) => areas[a].area - areas[b].area), beside }));
  return { areas, sites };
}

export interface Misfit extends SiteArea {
  /** `<drawing>|<index>` of the parcel + where the name stands. */
  key: string;
  text: string;
  kind: FacilityKind;
  at: Vec2;
  landUse: string;
  /** Class it goes to. */
  target: string;
  db: string;
  /** The same parcel on every map and outline it is drawn with (this one included): they change together. */
  copies: [drawing: string, index: number][];
  /**
   * The parcel is far bigger than a facility (homes of a whole hamlet, rice land): the drawing has no parcel for the
   * facility, and giving the big one another land use would be wrong.
   */
  big: boolean;
}

const LAND = /^([^/]+)\/[^/]+\/ChucNangSuDungDat_A$/;
/** No school, market or office of a commune is bigger (m²). */
const FACILITY_MAX_M2 = 20_000;
/** An area this share of the planning area is the background of the drawing: the export leaves it out (isBoundaryCopy). */
const BACKGROUND = 0.95;
/** The same name written on two maps, or two spellings of it, this far apart (m) is one facility. */
const SAME_NAME_M = 300;
const SAME_PLACE_M = 60;
/** A parcel that fits this many text heights from the name is its parcel, whoever else is near. */
const CLOSE_HEIGHTS = 3;

const KINDS = Object.keys(FACILITY_LABEL) as FacilityKind[];
/** A parcel fit for one of these is for a public building; parks and cemeteries are nobody's mistaken parcel. */
const BUILDINGS: FacilityKind[] = ['school', 'health', 'office', 'market', 'faith'];

/** "NHÀ VH ẤP 9", "NVH ẤP 9 (MR 0,02 ha)" → "nha van hoa ap 9". */
const nameKey = (text: string) =>
  foldText(text.replace(/[\s,;–-]*(\([^)]*\)?|(quy hoạch|qh|mở rộng|mr)(\s|$).*|\d+[.,]\d+.*)$/iu, ''))
    .replace(/^(nvh|nha vh)\b/, 'nha van hoa')
    .replace(/^trg /, 'truong ');
const apart = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * The parcels whose land use does not fit the name of a facility, once per facility and geodatabase:
 * - a parcel for public buildings of another kind, in or nearest to the name ("TRẠM Y TẾ" on Đất giáo dục);
 * - else the parcel the name stands in (homes, rice land), when no parcel near it can be the facility's own.
 * `entry`: what an object goes to (null: left out of the export); `dbOf`: the geodatabase a drawing feeds (null: not
 * used); `planArea`: m² of the planning area.
 */
export function misfits({ areas, sites }: FacilitySites, entry: (a: SiteArea) => MappingEntry | null | undefined, dbOf: (drawing: string) => string | null, planArea = 0): Misfit[] {
  interface Land { db: string; target: string; use: string; fits: Set<FacilityKind>; building: boolean }
  const fitsOf = new Map<string, Set<FacilityKind>>();
  const lands = areas.map((a): Land | null => {
    if ((planArea && a.area >= BACKGROUND * planArea) || !dbOf(a.drawing)) return null;
    const e = entry(a);
    const m = e?.target ? LAND.exec(e.target) : null;
    const use = e?.phanLoai.trim();
    if (!m || !use) return null;
    let fits = fitsOf.get(use);
    if (!fits) fitsOf.set(use, (fits = new Set(KINDS.filter((k) => facilityFits(k, use)))));
    return { db: m[1], target: e!.target!, use, fits, building: BUILDINGS.some((k) => fits.has(k)) };
  });
  // Every site with the parcels in reach, per geodatabase; a name of the survey says nothing about the planned land use.
  const work = sites.flatMap((s) => {
    const around = [...s.holds.map((a): [number, number] => [a, 0]), ...s.beside].filter(([a]) => lands[a]);
    return [...new Set(around.map(([a]) => lands[a]!.db))]
      .filter((db) => s.drawings.some((d) => dbOf(d) === db))
      .map((db) => ({ s, db, kind: s.kind, at: s.at, name: nameKey(s.text), around: around.filter(([a]) => lands[a]!.db === db) }));
  });
  type Named = { db: string; kind: FacilityKind; name: string; at: Vec2 };
  const same = (a: Named, b: Named) =>
    a.db === b.db && a.kind === b.kind && (apart(a.at, b.at) <= SAME_PLACE_M || (a.name === b.name && a.name.split(' ').length >= 3 && apart(a.at, b.at) <= SAME_NAME_M));
  // A parcel holding a name it fits is that one's; any other parcel for public buildings belongs to the name nearest to it
  // among those that do not stand in a parcel of their own (a stadium does not claim the culture house next to it).
  const nearest = new Map<number, { d: number; w: Named }>();
  const taken = new Set<number>();
  for (const w of work) {
    const home = w.s.holds.filter((a) => lands[a]?.db === w.db && lands[a]!.fits.has(w.kind));
    for (const a of home) taken.add(a);
    for (const [a, d] of w.around) if (lands[a]!.fits.size && (!home.length || home.includes(a)) && d < (nearest.get(a)?.d ?? Infinity)) nearest.set(a, { d, w });
  }
  const fitted: typeof work = [];
  const found: { m: Misfit; w: Named }[] = [];
  for (const w of work) {
    const own = w.around.filter(([a, d]) => {
      const n = nearest.get(a);
      return n && !(taken.has(a) && !w.s.holds.includes(a)) && (d <= n.d || same(w, n.w));
    });
    if (own.some(([a]) => lands[a]!.fits.has(w.kind)) || w.around.some(([a, d]) => lands[a]!.fits.has(w.kind) && d <= CLOSE_HEIGHTS * w.s.height)) {
      fitted.push(w);
      continue;
    }
    // A parcel holding another name it does fit is that one's.
    const holds = new Set(w.s.holds);
    const other = own.filter(([a]) => lands[a]!.building && !taken.has(a)).sort((x, y) => Number(holds.has(y[0])) - Number(holds.has(x[0])) || x[1] - y[1] || areas[x[0]].area - areas[y[0]].area)[0];
    const at = other?.[0] ?? w.s.holds.find((a) => lands[a]?.db === w.db && !lands[a]!.fits.size);
    if (at === undefined) continue;
    const copies = w.around.map(([x]) => x).filter((x) => Math.abs(areas[x].area - areas[at].area) <= 0.01 * areas[at].area && holds.has(x) === holds.has(at));
    // Shown on the map the name is written on, as the hatch rather than its outline (hatches come before by row kind).
    const rank = (x: number) => (w.s.drawings.includes(areas[x].drawing) ? 0 : 2) + (/\u0001A(\u0001|$)/.test(areas[x].row) ? 0 : 1);
    const a = areas[[...copies].sort((x, y) => rank(x) - rank(y))[0]];
    found.push({ w, m: { ...a, target: lands[at]!.target, copies: copies.map((x) => [areas[x].drawing, areas[x].index]), key: `${a.drawing}|${a.index}|${Math.round(w.at[0])},${Math.round(w.at[1])}`, text: w.s.text, kind: w.kind, at: w.at, landUse: lands[at]!.use, db: w.db, big: a.area > FACILITY_MAX_M2 } });
  }
  const out: typeof found = [];
  // The smallest parcel first: of two copies of a name, the one on a parcel of its own says more.
  for (const f of found.sort((a, b) => a.m.area - b.m.area)) {
    const told = out.some((o) => same(o.w, f.w) || (!f.m.big && o.m.drawing === f.m.drawing && o.m.index === f.m.index));
    if (!told && !fitted.some((w) => same(w, f.w))) out.push(f);
  }
  return out.map((o) => o.m);
}

/** Land uses the parcel of a facility can have, the most precise first. */
const FIRST: Record<FacilityKind, string> = {
  school: 'Đất giáo dục',
  health: 'Đất y tế',
  office: 'Đất cơ quan, trụ sở',
  culture: 'Đất văn hóa',
  market: 'Đất thương mại, dịch vụ',
  faith: 'Đất tôn giáo, tín ngưỡng',
  cemetery: 'Đất nghĩa trang, nhà tang lễ',
};
const GENERAL = 'Đất công cộng';
export const landUsesFor = (kind: FacilityKind): string[] => [
  FIRST[kind],
  GENERAL,
  ...[...LAND_USE_LABELS].filter((l) => l !== FIRST[kind] && l !== GENERAL && facilityFits(kind, l)),
];
