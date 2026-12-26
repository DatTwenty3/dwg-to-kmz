// "Làm sạch, chuẩn hóa bản vẽ theo Thông tư 16": one clean CAD drawing out of a map and its xrefs. What stays is the
// planning content inside the planning area (land-use hatches, roads, bridges, boundaries, names, route signs), each on
// a layer named as Phụ lục I names it where it names one (DAT_NNK_Songsuoi, BV_Rg_lapquyhoach, BV_Ten_Diadanh…) with
// the colour (ACI) of its symbol; everything else is dropped with a reason (the cadastral base, survey signs, frames,
// annotation layers) or kept on a layer of the same family and listed for a look. Pure: documents in, document + report
// out — the geometry of what stays is not touched.
import { looseRoadPieces, ROADISH_LAYER } from './looseRoads';
import type { CadDocument, CadEntity, CadLayer, DashStyle, LineTypeDef, Vec2 } from '@/lib/cad/types';
import { normalizeHex } from '@/lib/export/color';
import { foldText, foldVietnamese } from '@/lib/geo/provinces';
import { aciHex } from './color';
import { findLabelBoxesAcross, LABEL_BOX_LAYER, LABEL_BOX_REASON } from './labelBox';
import type { DrawingInput } from './features';
import { entityRowKey } from './inventory';
import { parseRoadText, parseRouteSign } from './roads';
import { provinceFromTexts } from './place';
import { CANONICAL_TITLE, findTitle, guessRole, roleById, type DbName, type RoleId } from './roles';
import { compactName, LAND_USE_M1, parseTarget, prettyLayer, tt16LandUse } from './suggest';
import { objectKey } from './summary';
import type { MappingEntry } from './template';
import { symbolsOfSection, type Tt16Symbol } from './tt16Symbols';

export interface CleanDrawing extends DrawingInput {
  role: RoleId;
  db?: DbName | null;
  /**
   * An existing-state survey attached to a planning map (An Trường: "XR_hientrang cty.dwg" under QH05). It is the background
   * of this map, not its content: everything the rules would keep as data goes to NEN_Hientrang_<layer> (visible, underneath).
   * Its data goes into a clean map of its own, so it reaches HienTrang.gdb instead of QuyHoach.gdb.
   */
  asBase?: boolean;
}

/** What a background survey still gives the planning map it lies under: the names written on it. */
const BASE_NAMES = /^(NEN_|BV_Ten_Diadanh$|BV_Chu_Tenkenh$|HTKT_GT_Tenduong$|HTKT_GT_Kyhieutuyen$|KYHIEU_Congtrinh_Bienso$)/;

/**
 * A decision of the person (or the assistant) who looked at the drawings, applied before every built-in rule:
 * "this layer is a survey remain: drop", "this layer is the 22 kV line: keep as HTKT_CD_Duongday22kV".
 */
export interface CleanOverride {
  /** Name of the drawing (part of the file name, case-insensitive); omitted = every drawing. */
  drawing?: string;
  /** Layer: its exact name (case-insensitive) or a regular expression written "/…/i". */
  layer: string;
  kind?: CadEntity['kind'];
  action: 'drop' | 'keep';
  /** keep: the layer it goes to. */
  to?: string;
  /** keep: hex colour (default: the entity's own). */
  color?: string;
  /** Match only entities of this colour (#rrggbb, case-insensitive): one layer may hold several things told apart by colour
   *  (Hàm Giang: BO_DAT holds the whole survey — grey linework, magenta river banks, a red survey boundary). */
  ifColor?: string;
  /** Match only lines whose line type matches this regular expression, case-insensitive (Nhị Trường: a "HTKT_CD_Tuyen 110 kV" layer
   *  holds the line itself, "HT_Điện_110kV", and the two edges of its safety corridor, "HIDDEN"). */
  ifLine?: string;
  /** Match only objects whose larger side is at most / at least this (metres): the symbols of a layer that also holds the network
   *  (An Trường QH08: the post offices on the cable layer; QH010: 22 m outlets on the pipe layer). */
  maxSize?: number;
  minSize?: number;
  /** Match only lines drawn at most / at least this wide (metres): one road layer often holds the centre line (wide) and the two
   *  edges (width 0) — Tập Sơn HTKT_GT_Nongthon: 422 edges and 97 centre lines. */
  maxWidth?: number;
  minWidth?: number;
  /** keep: the matched pieces are the drawing of a symbol; add one POINT per symbol on this layer (the web app reads the point,
   *  the pieces go to `to`, normally KYHIEU_Congtrinh_…). Pieces within `gap` metres (default 3) are one symbol. */
  point?: string;
  gap?: number;
  why?: string;
  /** Flagged ⚠ in the report. */
  look?: boolean;
}

function matchesSize(o: CleanOverride, e: CadEntity): boolean {
  if (o.maxWidth !== undefined || o.minWidth !== undefined) {
    if (e.kind !== 'polyline') return false;
    const w = e.width ?? 0;
    if (w > (o.maxWidth ?? Infinity) || w < (o.minWidth ?? 0)) return false;
  }
  if (o.maxSize === undefined && o.minSize === undefined) return true;
  if (e.kind === 'text') return false;
  const b = entityBox(e);
  const size = b ? Math.max(b[2] - b[0], b[3] - b[1]) : 0;
  return size <= (o.maxSize ?? Infinity) && size >= (o.minSize ?? 0);
}

function matchesLayer(spec: string, layer: string): boolean {
  const re = /^\/(.+)\/([a-z]*)$/.exec(spec);
  if (re) return new RegExp(re[1], re[2] || 'i').test(layer);
  return spec.toLowerCase() === layer.toLowerCase() || compactName(spec) === compactName(layer);
}

export interface CleanOptions {
  /**
   * Keep the base the plan is drawn on — the cadastral parcels and the topographic survey inside the area — on layers
   * of their own (NEN_Giaithua, NEN_Diahinh_*), visible and drawn first (under the plan): the base is an important part
   * of a planning drawing. The web app ignores them. Off: they are dropped.
   */
  keepBase?: boolean;
  /** Most base objects kept per map (the survey of a commune can run to millions). Default 250 000. */
  baseLimit?: number;
  /**
   * The look of the office's boundary line taken from the whole folder (`boundaryLineSample` over every drawing): a map
   * without a boundary of its own draws the shared one with it. Without this, such maps fell back to a pattern scale of 50
   * while the one map that had the line used its own (Ngũ Lạc: 265 dots on the clean maps against 2.477 on the original).
   */
  boundarySample?: BoundaryLineSample | null;
}

const RANH_LINE_TYPE = 'QH_Ranh giới lập quy hoạch';

export interface BoundaryLineSample { width?: number; lineScale?: number; n: number; def?: LineTypeDef }

/** The longest line drawn with the planning-boundary line type in these drawings (legend samples of 2 points do not count). */
export function boundaryLineSample(docs: readonly CadDocument[]): BoundaryLineSample | null {
  let sample: BoundaryLineSample | null = null;
  for (const doc of docs)
    for (const e of doc.entities)
      if (e.kind === 'polyline' && e.lineType === RANH_LINE_TYPE && (!sample || e.points.length > sample.n))
        sample = { width: e.width, lineScale: e.lineScale, n: e.points.length, def: doc.lineTypes?.[RANH_LINE_TYPE] };
  return sample && sample.n >= 10 ? sample : null;
}

export interface CleanLine {
  /** Source: "<drawing> · <layer>". */
  from: string;
  /** Layer it goes to (null: dropped). */
  to: string | null;
  kept: number;
  dropped: number;
  /** Why (rule applied). */
  why: string;
  /** Worth a look: kept on a guess, or dropped although it might be content. */
  look?: boolean;
}

export interface CleanResult {
  doc: CadDocument;
  lines: CleanLine[];
  /** Entities read (all drawings), kept, left outside the planning area. */
  totals: { read: number; kept: number; outside: number };
}

type Decision = { layer: string; color?: string; dash?: DashStyle; why: string; look?: boolean; hidden?: boolean; symbol?: CleanOverride } | { drop: string; look?: boolean };

const DATASET_PREFIX: [RegExp, string][] = [
  [/CapDien/, 'HTKT_CD'],
  [/CapNuoc/, 'HTKT_CN'],
  [/ThoatNuoc|ChuanBiKyThuat/, 'HTKT_TN'],
  [/ThongTinLienLac/, 'HTKT_TTLL'],
  [/CGDD_CGXD/, 'HTKT_CG'],
  [/KienTrucCanhQuan|ThietkeDoThi/, 'KTCQ'],
  [/GiaoThong/, 'HTKT_GT'],
];
/** Prefix of the infrastructure layers of a thematic map (cấp điện, cấp nước, thoát nước, thông tin liên lạc). */
const ROLE_PREFIX: Partial<Record<RoleId, string>> = { 'qh-dien': 'HTKT_CD', 'qh-nuoc': 'HTKT_CN', 'qh-tn': 'HTKT_TN', 'qh-ttll': 'HTKT_TTLL' };

/** "Đường tỉnh" → "Duongtinh": the way Phụ lục I writes a layer's last word(s). */
export function pascalAscii(s: string): string {
  const w = foldVietnamese(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  return w.map((x, i) => (i === 0 ? x.charAt(0).toUpperCase() + x.slice(1) : x)).join('');
}

const norm = (s: string) => foldText(s);

/**
 * The symbol of Phụ lục I a land use is drawn with: its colour from the Mục of the drawing, its layer name from the
 * Mục that names one (Mục 7 names none — the nearest Mục with the same land use **and colour** lends it, so "Đất ở" of
 * a commune plan is DAT_KXD_Dancunongthon (57), not the urban one (30)).
 */
export function landUseSymbol(landUse: string, section: number | null): { layer: string; aci: number | null; label: string } {
  const want = norm(landUse);
  const same = (s: Tt16Symbol) => s.kind === 'A' && !!s.landUse && norm(s.landUse) === want;
  let own = section !== null ? symbolsOfSection(section).find(same) : undefined;
  // A land use the Mục does not list (giáo dục in a commune plan) is drawn with its parent's colour (công cộng).
  if (!own && section !== null && LAND_USE_M1[landUse]) {
    const parent = norm(LAND_USE_M1[landUse]);
    own = symbolsOfSection(section).find((s) => s.kind === 'A' && !!s.landUse && norm(s.landUse) === parent);
  }
  let named: Tt16Symbol | undefined = own && same(own) && own.layer ? own : undefined;
  for (const n of [6, 5, 4, 3, 2]) {
    if (named) break;
    const list = symbolsOfSection(n).filter((s) => same(s) && !!s.layer);
    named = own ? list.find((s) => s.aci === own!.aci) ?? (same(own) ? undefined : list[0]) : list[0];
  }
  // No Mục names it: a layer of our own, written the way Phụ lục I writes them (DAT_<NNK|KXD>_<Name>).
  const f = norm(landUse).replace(/^dat /, '');
  const group = /nong nghiep|trong|rung|thuy san|nuoi|muoi|chua su dung|mat nuoc|song|ho |ao /.test(f) ? 'NNK' : 'KXD';
  const word = pascalAscii(f);
  return { layer: named?.layer ?? `DAT_${group}_${word.charAt(0).toUpperCase()}${word.slice(1, 27)}`, aci: own?.aci ?? named?.aci ?? null, label: own?.name ?? named?.name ?? landUse };
}

function entityBox(e: CadEntity): [number, number, number, number] | null {
  const pts: Vec2[] = e.kind === 'polyline' ? e.points : e.kind === 'polygon' ? e.rings.flat() : e.kind === 'table' ? [e.origin] : [e.position];
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

// Layers that are not the plan: the cadastral base, survey remains, plotting leftovers.
/** The arrows of the leaders, drawn from the head to the text (areaNames.ts finds the text again by the end of the line). */
const LEADER_LAYER = 'KYHIEU_Duongdan';
const JUNK_LAYER = /giaithua|ghepmanh|^audit|^ks|spm_?map|defpoints|viewport|^layer\d*$|^(0|1|2|3)$|^kyhieu$|^plin|^pline/;
// Facility pictograms the planning office drew on purpose (schools, markets…): content, kept apart.
/** Survey layer of the bridges and culverts ("KS_CAU-CONG"): the only trace of them, so no junk. */
const SURVEY_BRIDGE = /^kscau/;
const PICTOGRAM_LAYER = /kyhieucaccongtrinhchucnang|^02kyhieu|^00gtkihieu|^kyhieucongtrinh/;
/** A route number ("914B") written big enough to be a sign on the map, not a parcel or a survey number. */
const SIGN_MIN_HEIGHT = 20;
/**
 * The number of a route (911, 914C, 915) standing at the end of a road: on a road layer, on a layer called "TEXT", or on any
 * layer (Lưu Nghiệp Anh draws its signs on layer "0", which is otherwise junk) when the text is as big as a sign.
 */
/** "QL60", "ĐT.911", "HL25" written big on the map (Lưu Nghiệp Anh: layer 0, 60 m high): the label of a highway, a sign like a route number. */
const HIGHWAY_LABEL = /^(ql|dt|dh|hl|tl)\.? ?\d{1,3}[a-z]?$/;
/**
 * The sign of a national road is a bare one- or two-digit number ("54", An Phú Tân: 57 m high on layer 0): a sign only when a frame
 * (diamond / circle) stands round it — the section numbers of a road map and the numbers of a table are as big and have none.
 */
const NATIONAL_NUMBER = /^\d{1,2}$/;
const isRouteSign = (e: CadEntity, c: string, framed?: ReadonlySet<CadEntity>): boolean =>
  e.kind === 'text' &&
  !/giaithua/.test(c) &&
  ((!!parseRouteSign(e.text, null) && (ROADISH_LAYER.test(c) || /text/.test(c) || e.height >= SIGN_MIN_HEIGHT)) ||
    (e.height >= SIGN_MIN_HEIGHT && (HIGHWAY_LABEL.test(norm(e.text)) || (NATIONAL_NUMBER.test(e.text.trim()) && !!framed?.has(e)))));
const ADMIN_NAME = /^(xa|x\.|phuong|p\.|thi tran|ap|khom|thon|ban|to dan pho|khu pho)\s/;
// "QL53 (ĐƯỜNG NHỰA)", "ĐT914", "HL28" written without the dot count too (Hàm Giang); "DT: 7,52 Km2" (an area) does not.
const ROAD_NAME = /^(duong|tuyen so|dt\.|ql\.|cao toc|quoc lo|tinh lo|huong lo|(ql|dt|dh|hl) ?\d{2,3}[a-z]?\b(?![.,]\d))\s?/;
/** The outline of a symbol that also has its own hatch (manhole, transformer station): the hatch is the data, the outline is the picture. */
const SYMBOL_OUTLINE = /hoga|giengthu|gietthu|dientram|tramdien|^tba|bienap/;

/**
 * Boxes lying within `gap` of each other are one group, however they chain (A touches B, B touches C: one group). A single pass that
 * joins each box to the first group it meets splits a symbol whose pieces arrive in the wrong order — An Phú Tân's 224 hydrants
 * came out as 435 points.
 */
function groupBoxes<T extends { box: [number, number, number, number] }>(items: readonly T[], gap: number): T[] {
  let groups: T[] = items.map((it) => ({ ...it }));
  // Each round joins the boxes that touch (looked up in a grid); joined boxes may touch others, so rounds go on until none does.
  for (;;) {
    let size = 0;
    for (const g of groups) size += Math.max(g.box[2] - g.box[0], g.box[3] - g.box[1]);
    const cell = Math.max(1, gap, (2 * size) / Math.max(1, groups.length));
    const root = groups.map((_, i) => i);
    const find = (i: number): number => {
      while (root[i] !== i) i = root[i] = root[root[i]];
      return i;
    };
    const grid = new Map<string, number[]>();
    groups.forEach((g, i) => {
      const b = g.box;
      for (let x = Math.floor((b[0] - gap) / cell); x <= Math.floor((b[2] + gap) / cell); x++)
        for (let y = Math.floor((b[1] - gap) / cell); y <= Math.floor((b[3] + gap) / cell); y++) {
          const k = `${x},${y}`;
          const list = grid.get(k);
          if (!list) {
            grid.set(k, [i]);
            continue;
          }
          for (const j of list) {
            const o = groups[j].box;
            if (b[0] <= o[2] + gap && b[2] >= o[0] - gap && b[1] <= o[3] + gap && b[3] >= o[1] - gap) {
              const [p, q] = [find(i), find(j)];
              if (p !== q) root[Math.max(p, q)] = Math.min(p, q);
            }
          }
          list.push(i);
        }
    });
    const joined = new Map<number, T>();
    groups.forEach((g, i) => {
      const r = find(i);
      const t = joined.get(r);
      if (!t) joined.set(r, { ...g });
      else t.box = [Math.min(t.box[0], g.box[0]), Math.min(t.box[1], g.box[1]), Math.max(t.box[2], g.box[2]), Math.max(t.box[3], g.box[3])];
    });
    if (joined.size === groups.length) return groups;
    groups = [...joined.values()];
  }
}

interface RoadLine {
  pts: readonly Vec2[];
  box: [number, number, number, number];
  /** Half the width of the road line (a 60 m expressway drawn as one wide line). */
  hw: number;
}

/**
 * A text written along a road: near it (within 4 × the text height, 25 m at least, beside the edge of the road) and parallel to it (within 30°).
 * Outside the area such names (the expressway, the provincial road leaving the commune) are kept, labels that stand alone are not.
 */
function alongRoad(e: Extract<CadEntity, { kind: 'text' }>, roads: readonly RoadLine[]): boolean {
  const base = Math.max(25, 4 * e.height);
  const [px, py] = e.position;
  for (const r of roads) {
    const reach = base + r.hw;
    const b = r.box;
    if (px < b[0] - reach || px > b[2] + reach || py < b[1] - reach || py > b[3] + reach) continue;
    for (let k = 1; k < r.pts.length; k++) {
      const [ax, ay] = r.pts[k - 1];
      const [bx, by] = r.pts[k];
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
      if (Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) > reach) continue;
      const d = (((e.rotation - (Math.atan2(dy, dx) * 180) / Math.PI) % 180) + 180) % 180;
      if (Math.min(d, 180 - d) <= 30) return true;
    }
  }
  return false;
}

/** A sign stands on or beside the end of a kept road (within 3 × its height, 80 m at least, plus half the road's width). */
function onRoad(pos: Vec2, height: number, roads: readonly RoadLine[]): boolean {
  const base = Math.max(80, 3 * height);
  for (const r of roads) {
    const reach = base + r.hw;
    const b = r.box;
    if (pos[0] < b[0] - reach || pos[0] > b[2] + reach || pos[1] < b[1] - reach || pos[1] > b[3] + reach) continue;
    for (let k = 1; k < r.pts.length; k++) {
      const [ax, ay] = r.pts[k - 1];
      const [bx, by] = r.pts[k];
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((pos[0] - ax) * dx + (pos[1] - ay) * dy) / l2));
      if (Math.hypot(pos[0] - (ax + t * dx), pos[1] - (ay + t * dy)) <= reach) return true;
    }
  }
  return false;
}

/** The small diamond / frame drawn round a route number (914C): a closed line of a few vertices with a sign inside. */
function frameOfSign(e: CadEntity, signs: readonly Vec2[]): boolean {
  if (!signs.length) return false;
  const b = signFrameBox(e);
  if (!b) return false;
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  const cx = (b[0] + b[2]) / 2;
  const cy = (b[1] + b[3]) / 2;
  return signs.some((q) => Math.abs(q[0] - cx) <= 0.3 * w && Math.abs(q[1] - cy) <= 0.3 * h);
}

/**
 * The extent of a line that can be the frame of a route sign (a diamond, a circle), else null. A diamond has 4 vertices; a circle
 * (round the "QL54" label of Lưu Nghiệp Anh, 252 m) was already cut to 65 by the reader. Closed = flagged, or an open line whose last
 * vertex returns to the first (An Phú Tân: 5 points, flag off). A box with horizontal and vertical sides is a table cell or a legend
 * frame (the "440" of a quantity table), not a sign frame. Long Hiệp: the diamond is 266 m across (a 188 m square turned 45°).
 */
/** The frame of a table or legend drawn on a boundary layer (Hàm Giang: "BẢNG THỐNG KÊ CÁC ĐIỂM DÂN CƯ" boxed on
 *  BV_Rg_capxa, half inside the area): a rectangle with sides along the axes, ≥ 100 m. No boundary of a commune, hamlet
 *  or planning area is ever a rectangle square to the sheet. */
export function isSheetFrameOnBoundaryLayer(e: CadEntity, outside = false): boolean {
  // Outside the area (kept only by the margin rule for road signs) any layer: the sample of a legend (Hàm Giang 3.1: a
  // dash-dot box of HTKT_GT_Timduong under the area) — a road is never a closed rectangle square to the sheet.
  if (e.kind !== 'polyline' || (!outside && !/^(bvrg|rg|ranh)/.test(compactName(e.layer)))) return false;
  const p = e.points;
  const closed = e.closed || (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.5);
  const q = closed && p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.5 ? p.slice(0, -1) : p;
  if (!closed || q.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    // Square to the sheet within 1 % of the side (Hàm Giang: a 2,1 km side drawn 1 m askew).
    const dx = Math.abs(a[0] - b[0]), dy = Math.abs(a[1] - b[1]);
    if (Math.min(dx, dy) > Math.max(0.5, 0.01 * Math.hypot(dx, dy))) return false;
  }
  const xs = q.map((v) => v[0]), ys = q.map((v) => v[1]);
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) >= (outside ? 20 : 100);
}

function insideRing(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A leader line of an annotation (Hàm Giang 3.1: thin lines the architect draws from a place out to a label box beyond the
 *  area, on BV_Rg_caphuyen or layer 0): open, 2–4 vertices, every segment square to the sheet, ≥ 300 m, thin, at least one
 *  end outside the planning boundary. Roads, networks and boundaries are never drawn like that. Infrastructure layers are
 *  left alone (a straight pipe may run square to the sheet). */
export function isLeaderLine(e: CadEntity, boundary: readonly Vec2[] | null): boolean {
  if (e.kind !== 'polyline' || !boundary?.length || (e.width ?? 0) > 1) return false;
  const p = e.points;
  if (p.length < 2 || p.length > 4 || e.closed || Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.5) return false;
  if (/htkt|duong|giaothong|^gt|dien|nuoc|thoat|ttll|cau|song|kenh|rach/.test(compactName(e.layer))) return false;
  let len = 0;
  let square = true;
  let longSquare = 0;
  for (let i = 1; i < p.length; i++) {
    const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1];
    const l = Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.02 * l && Math.abs(dy) > 0.02 * l) square = false;
    else longSquare = Math.max(longSquare, l);
    len += l;
  }
  // On a boundary layer a short line (≤ 4 vertices) with a leg ≥ 300 m square to the sheet is a leader even when it
  // starts with a slanting leg or ends inside the area (Hàm Giang: BV_Rg_caphuyen); real boundaries follow canals and
  // parcels with many vertices.
  if (/^(bvrg|rg|ranh)/.test(compactName(e.layer)) && longSquare >= 300) return true;
  return square && len >= 300 && (!insideRing(p[0], boundary) || !insideRing(p[p.length - 1], boundary));
}

export function signFrameBox(e: CadEntity): [number, number, number, number] | null {
  if (e.kind !== 'polyline' || e.points.length > 70 || e.points.length < 3) return null;
  const first = e.points[0];
  const last = e.points[e.points.length - 1];
  if (!e.closed && !(e.points.length >= 4 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.5)) return null;
  if (e.points.every((q, k) => k === 0 || Math.abs(q[0] - e.points[k - 1][0]) < 1e-3 || Math.abs(q[1] - e.points[k - 1][1]) < 1e-3)) return null;
  const b = entityBox(e);
  if (!b) return null;
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  return Math.max(w, h) > 400 || Math.min(w, h) < 20 ? null : b;
}

/** A text that reads like a route sign (914C, 54, QL60) and is as big as one — whichever layer it sits on. */
export function looksLikeRouteSign(e: CadEntity): boolean {
  return e.kind === 'text' && e.height >= SIGN_MIN_HEIGHT && (!!parseRouteSign(e.text, null) || HIGHWAY_LABEL.test(norm(e.text)) || NATIONAL_NUMBER.test(e.text.trim()));
}

/** "22 kV", "EE-22", "Dien cao the 110KV" → "22" / "110" ('' when the name says no voltage). */
function voltage(raw: string): string {
  const f = foldVietnamese(raw).toLowerCase().replace(/[_\-\s]+/g, ' ');
  return /(\d{1,3}(?:[.,]\d)?) ?kv/.exec(f)?.[1]?.replace(',', '.') ?? /^e{1,2} ?(\d{2,3})(?!\d)/.exec(f)?.[1] ?? '';
}

/**
 * Voltage a power line says in its line type: the text in the gaps ("22KV", "110KV" — Đôn Châu: layers "EK22-11", "EC22HH" name no
 * voltage) or the line type's name ("110HH", "DDXDM22kv"). '' when it says none. Appended to the layer name where a voltage is read.
 */
function lineTypeVoltage(doc: CadDocument, e: CadEntity): string {
  if (e.kind !== 'polyline' || !e.lineType) return '';
  const texts = (doc.lineTypes?.[e.lineType]?.elements ?? []).map((x) => x.text ?? '').join(' ');
  const kv = voltage(texts) || voltage(e.lineType);
  return kv ? ` ${kv}kV` : '';
}

/**
 * Layer of an infrastructure object, one convention for all themes: <HTKT_CD|CN|TN|TTLL>_<Duongday22kV | Ongcapnuoc |
 * Tuyen_Nuocmua | Hoga_Nuocthai | Tuyencap | Trambienap | Congtrinh>. Phụ lục I gives no layer names to infrastructure.
 */
function infraLayer(prefix: string, cls: string, phanLoai: string, raw: string): string {
  const point = /_[PA]$/.test(cls);
  const f = norm(`${phanLoai} ${raw}`);
  switch (prefix) {
    case 'HTKT_CD': {
      if (point) return /tram|bien ap/.test(f) ? 'HTKT_CD_Trambienap' : 'HTKT_CD_Congtrinh';
      const kv = voltage(raw) || voltage(phanLoai);
      return `HTKT_CD_Duongday${kv ? `${kv}kV` : ''}`;
    }
    case 'HTKT_CN':
      return point ? 'HTKT_CN_Congtrinh' : 'HTKT_CN_Ongcapnuoc';
    case 'HTKT_TN': {
      const water = /thai|TNT|VSMT/.test(cls) || /nuoc thai|(?:^| )thai(?: |$)/.test(f) ? 'Nuocthai' : 'Nuocmua';
      return point ? (/(?:^| )ga(?: |$)|hoga|ho ga/.test(f) ? `HTKT_TN_Hoga_${water}` : `HTKT_TN_Congtrinh_${water}`) : `HTKT_TN_Tuyen_${water}`;
    }
    case 'HTKT_TTLL':
      return point ? 'HTKT_TTLL_Congtrinh' : 'HTKT_TTLL_Tuyencap';
    default:
      return `${prefix}_${pascalAscii(phanLoai || prettyLayer(raw)) || 'Khac'}`;
  }
}

// Remains of a topographic survey (earth banks, spot points, vegetation, symbol blocks) and plotting leftovers.
const SURVEY_LAYER = /^(bodat|diem|thucvat|blockkihieu|khddc|bonhoa|moc|line\d*|\d*lssannodims?)$|anno|dims?$/;
/** Footprints of buildings: a layer of many small hatched polygons (median area ≤ 400 m²). */
const BUILDING_MEDIAN_M2 = 400;

const fmtLimit = (n: number) => n.toLocaleString('vi-VN');
const ringArea = (r: Vec2[]) => Math.abs(r.reduce((t, q, k) => t + (q[0] * r[(k + 1) % r.length][1] - r[(k + 1) % r.length][0] * q[1]), 0)) / 2;

function roadLayer(cls: string, phanLoai: string, layer: string): string {
  if (cls === 'ChiGioiDuongDo_L') return 'HTKT_GT_Heduong';
  if (cls === 'CongTrinhGiaoThong_L' || cls === 'CongTrinhGiaoThong_A' || cls === 'CongTrinhGiaoThong_P') {
    // The material of the bridge ("Cầu bê tông") stays in the layer name, so the phanLoai can be read back.
    const rest = norm(phanLoai).replace(/^(ks\s*)?cau\s*/, '').trim();
    return rest && rest.length <= 20 ? `HTKT_GT_Cau_${pascalAscii(rest)}` : 'HTKT_GT_Cau';
  }
  const f = norm(phanLoai || prettyLayer(layer));
  if (/tinh/.test(f)) return 'HTKT_GT_Duongtinh';
  if (/quoc lo/.test(f)) return 'HTKT_GT_Quoclo';
  if (/khu vuc/.test(f)) return 'HTKT_GT_Duongkhuvuc';
  if (/tim duong/.test(f)) return 'HTKT_GT_Timduong';
  if (/quy hoach/.test(f)) return 'HTKT_GT_Quyhoach';
  return `HTKT_GT_${pascalAscii(phanLoai || prettyLayer(layer)) || 'Duong'}`;
}

export function cleanDocument(drawings: CleanDrawing[], mapping: Map<string, MappingEntry & { reason?: string; unknown?: boolean; review?: boolean }>, boundary: Vec2[] | null, overrides: readonly CleanOverride[] = [], options: CleanOptions = {}): CleanResult {
  let around: [number, number, number, number] | null = null;
  if (boundary?.length) {
    const b = entityBox({ kind: 'polyline', layer: '', color: '', points: boundary, closed: true })!;
    const m = 0.1 * Math.max(b[2] - b[0], b[3] - b[1]);
    around = [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
  }
  const loose = looseRoadPieces(drawings, around, boundary);
  const layers = new Map<string, CadLayer>();
  const entities: CadEntity[] = [];
  const seen = new Set<string>();
  const lineTypes: Record<string, LineTypeDef> = {};
  const lines = new Map<string, CleanLine>();
  const totals = { read: 0, kept: 0, outside: 0 };
  const baseLimit = options.baseLimit ?? 250_000;
  let baseKept = 0;
  const roads: RoadLine[] = [];
  const signs: Vec2[] = [];
  const auditBoxes: { d: CleanDrawing; prefix: string; box: [number, number, number, number] }[] = [];
  // The pieces of the fire-hydrant symbols (An Phú Tân, QH09: 2.689 red lines = 227 symbols of 12 pieces): one point for each symbol.
  const symbolBoxes: { d: CleanDrawing; box: [number, number, number, number]; ov: CleanOverride }[] = [];
  const hydrantBoxes: { d: CleanDrawing; box: [number, number, number, number] }[] = [];
  // Big one- or two-digit numbers with a diamond / circle round them (the sign of a national road).
  const framedNumbers = new Set<CadEntity>();
  for (const d of drawings) {
    const numbers = d.doc.entities.filter((e): e is Extract<CadEntity, { kind: 'text' }> => e.kind === 'text' && e.height >= SIGN_MIN_HEIGHT && NATIONAL_NUMBER.test(e.text.trim()));
    if (!numbers.length) continue;
    for (const f of d.doc.entities) {
      if (f.kind !== 'polyline' || f.points.length > 70 || f.points.length < 4) continue;
      const fb = entityBox(f);
      if (!fb || Math.max(fb[2] - fb[0], fb[3] - fb[1]) > 400 || Math.min(fb[2] - fb[0], fb[3] - fb[1]) < 20) continue;
      for (const n of numbers) if (!framedNumbers.has(n) && n.position[0] >= fb[0] && n.position[0] <= fb[2] && n.position[1] >= fb[1] && n.position[1] <= fb[3] && frameOfSign(f, [n.position])) framedNumbers.add(n);
    }
  }
  // A bare number counts as a sign only OUTSIDE the area (at the end of a road leaving it): inside, a number in a circle is a section marker.
  for (const d of drawings) d.doc.entities.forEach((e, i) => { if (e.kind === 'text' && isRouteSign(e, compactName(e.layer), d.inside[i] ? undefined : framedNumbers)) signs.push(e.position); });

  // Boxes are looked for across the drawings (a map and its xrefs): the texts of the map frame the boxes of its xref.
  const boxesOf = new Map(findLabelBoxesAcross(drawings).map((m, k) => [drawings[k].id, m] as const));

  const note = (d: CleanDrawing, e: CadEntity, to: string | null, why: string, kept: boolean, look?: boolean) => {
    const k = `${d.name}\u0001${e.layer}\u0001${to ?? ''}\u0001${why}`;
    let l = lines.get(k);
    if (!l) lines.set(k, (l = { from: `${d.name.replace(/\.dwg$/i, '')} · ${e.layer}`, to, kept: 0, dropped: 0, why, look }));
    if (kept) l.kept++;
    else l.dropped++;
  };

  // Two passes: every line first (the roads), then the texts — a name outside the area is kept when it runs along a kept road.
  const passes: ((textPass: boolean) => void)[] = [];
  for (const d of drawings) {
    const db = roleById(d.role).db && (d.db ?? roleById(d.role).db);
    if (!db) continue;
    for (const [name, def] of Object.entries(d.doc.lineTypes ?? {})) lineTypes[name] ??= def;
    const section = d.color?.section ?? null;
    const rolePrefix = ROLE_PREFIX[d.role];
    // Layers of building footprints: ≥ 30 small polygons inside the area, median area ≤ 400 m².
    const areas = new Map<string, number[]>();
    d.doc.entities.forEach((e, i) => {
      if (e.kind === 'polygon' && d.inside[i] && e.rings[0]?.length > 2) (areas.get(e.layer) ?? areas.set(e.layer, []).get(e.layer)!).push(ringArea(e.rings[0]));
    });
    const buildings = new Set<string>();
    for (const [layer, list] of areas) {
      list.sort((x, y) => x - y);
      if (list.length >= 30 && list[Math.floor(list.length / 2)] <= BUILDING_MEDIAN_M2) buildings.add(layer);
    }

    const labelBoxes = boxesOf.get(d.id)!;
    const decide = (e: CadEntity, i: number, inside: boolean): Decision => {
      const c = compactName(e.layer);
      if (e.kind === 'table') return { drop: 'bảng — không có trong Phụ lục I' };
      if (e.kind === 'polyline' && (e.points.length < 2 || new Set(e.points.map((q) => `${q[0].toFixed(3)},${q[1].toFixed(3)}`)).size < 2)) return { drop: 'nét suy biến (một điểm)' };
      if (e.kind === 'polygon' && !(e.rings[0] && e.rings[0].length > 2 && ringArea(e.rings[0]) > 0.05)) return { drop: 'vùng suy biến (diện tích ≈ 0)' };
      if (e.kind === 'polyline' && e.leader) return inside ? { layer: LEADER_LAYER, color: aciHex(8), why: 'đường dẫn của chữ chú thích (mũi tên chỉ công trình) — web app đọc tên công trình theo đầu mũi tên' } : { drop: 'đường dẫn chú thích ngoài ranh' };
      // Geometry says it before any decision by layer: a decision sends layer 0 to the base, but its leader lines are not base.
      if (isLeaderLine(e, boundary)) return { drop: 'đường dẫn chú thích (nét thẳng vuông góc khung giấy, kéo từ địa điểm ra ô ghi chú ngoài ranh)' };
      const ov = overrides.find((o) => (!o.drawing || d.name.toLowerCase().includes(o.drawing.toLowerCase())) && (!o.kind || o.kind === e.kind) && (!o.ifColor || o.ifColor.toLowerCase() === (e.color ?? '').toLowerCase()) && (!o.ifLine || (e.kind === 'polyline' && new RegExp(o.ifLine, 'i').test(e.lineType ?? ''))) && matchesLayer(o.layer, e.layer) && matchesSize(o, e));
      if (ov) {
        if (ov.action === 'drop') return { drop: ov.why ?? 'bỏ theo quyết định', look: ov.look };
        // A decision that sends the labels of a survey layer to the base keeps the road names out of it: the web app reads
        // the name of a road from the text along it, never from a base layer (Hàm Giang: "QL53 (ĐƯỜNG NHỰA)" in BO_DAT).
        // Only a text that names a route leaves the base — not the surface notes of the survey ("đường đất" ×245 at Ngũ Lạc).
        if (ov.to && e.kind === 'text' && ov.to.startsWith('NEN_') && ROAD_NAME.test(norm(e.text)) && parseRoadText(e.text)?.name) return { layer: 'HTKT_GT_Tenduong', why: 'tên đường (trong layer nền khảo sát)' };
        if (ov.to) return { layer: ov.to, color: ov.color, why: ov.why ?? 'theo quyết định', look: ov.look, ...(ov.point && (e.kind !== 'text' || ov.kind === 'text') ? { symbol: ov } : {}) };
      }
      if (options.keepBase && /giaithua/.test(c)) return { layer: e.kind === 'text' ? 'NEN_Giaithua_Chu' : 'NEN_Giaithua', color: aciHex(8), why: 'nền giải thửa (địa chính) — giữ làm nền (hiện sẵn, nằm dưới cùng)' };
      if (isSheetFrameOnBoundaryLayer(e, !d.inside[i])) return { drop: 'khung bảng / mẫu chú giải (hình chữ nhật thẳng trục trên layer ranh hoặc ngoài ranh — ranh, đường thật không bao giờ như vậy)' };
      if (isRouteSign(e, c, d.inside[i] ? undefined : framedNumbers)) return { layer: 'HTKT_GT_Kyhieutuyen', why: 'biển số tuyến' };
      if (frameOfSign(e, signs)) return { layer: 'KYHIEU_Congtrinh_Bienso', why: 'khung hình thoi của biển số tuyến — giữ cho giống bản gốc' };
      // AutoCAD's AUDIT command puts what it repaired on a layer "AUDIT_…": here the pictograms of the facilities (a post office) — content.
      if (/^audit/.test(c) && rolePrefix && (e.kind === 'polygon' || e.kind === 'polyline')) return { layer: `KYHIEU_Congtrinh_${rolePrefix.replace('HTKT_', '')}`, why: 'ký hiệu công trình nằm trong layer AUDIT (AutoCAD đặt khi sửa bản vẽ) — là nội dung, không phải rác; mỗi ký hiệu thêm một điểm', look: true };
      if (JUNK_LAYER.test(c) && !PICTOGRAM_LAYER.test(c) && !SURVEY_BRIDGE.test(c)) return { drop: /giaithua/.test(c) ? 'nền giải thửa (địa chính), không thuộc đồ án' : 'layer rác (ký hiệu khảo sát, layer 0/Defpoints, nét thừa)' };
      const key = entityRowKey(d.id, e, d.color);
      const m = key ? mapping.get(key) : undefined;
      const t = m?.target ? parseTarget(m.target) : null;

      if (e.kind === 'text') {
        const f = norm(e.text);
        if (/^\d{1,4}([.,]\d+)?$/.test(f) && /giaithua/.test(c)) return { drop: 'số thửa' };
        if (/ten ?kenh|kenh_?rach|rach_?song/.test(foldVietnamese(e.layer))) return { layer: 'BV_Chu_Tenkenh', why: 'tên kênh, rạch' };
        if (ADMIN_NAME.test(f) || /^bv_?ten_?diadanh/i.test(e.layer)) return { layer: 'BV_Ten_Diadanh', why: 'tên đơn vị hành chính / địa danh (Phụ lục I)' };
        // "đường dây 220kV", "đường ống…" start with "đường" but are no road (parseRoadText says null).
        if ((ROAD_NAME.test(f) && parseRoadText(e.text) !== null) || /tenduong/.test(c)) return { layer: 'HTKT_GT_Tenduong', why: 'tên đường' };
        if (rolePrefix) return { layer: `${rolePrefix}_Ghichu`, why: 'ghi chú hạ tầng (đường kính, chiều dài, tên công trình…)' };
        return { layer: 'BV_Chu_Chucnang', why: 'chữ ghi chú chức năng / diện tích' };
      }
      if (!inside) return { drop: 'ngoài ranh' };
      // The line type names what the line is: a line drawn with "Ranh giới lập quy hoạch" is the planning boundary, whatever
      // its layer is called (Đôn Châu: layer "Ranh giới huyện") — it must not become a second, administrative boundary.
      if (e.kind === 'polyline' && e.closed && /lapquyhoach/.test(compactName(e.lineType ?? ''))) return { layer: 'BV_Rg_lapquyhoach', color: aciHex(1), dash: 'dotted', why: 'ranh lập quy hoạch (theo kiểu nét "Ranh giới lập quy hoạch")' };

      if (t) {
        const cls = t.cls;
        if (cls === 'ChucNangSuDungDat_A') {
          // The boundary AutoCAD put round the text block of an MTEXT when the hatch was made (a loop of the land-use hatch): not a parcel — kept apart
          // for the reviewer. Only land-use rows: a house or a bridge drawn as a rectangle with its number / name inside is a real object.
          if ((e.kind === 'polygon' || e.kind === 'polyline') && labelBoxes.has(i)) return { layer: LABEL_BOX_LAYER, color: aciHex(8), why: `${LABEL_BOX_REASON} — nhãn "${labelBoxes.get(i)!.slice(0, 40)}"`, look: true };
          if (e.kind === 'polygon') {
            // Colour and layer name disagree (flagged "cần xem"): a layer that is itself a Phụ lục I name keeps its meaning.
            const named = m!.review ? tt16LandUse(c) : null;
            if (named) {
              const sym = landUseSymbol(named, section);
              return { layer: sym.layer, color: sym.aci !== null ? aciHex(sym.aci) : undefined, why: `vùng ${sym.label} theo tên layer (màu ${m!.phanLoai} không khớp)`, look: true };
            }
            const sym = landUseSymbol(m!.phanLoai, section);
            return { layer: sym.layer, color: sym.aci !== null ? aciHex(sym.aci) : undefined, why: `vùng ${sym.label}${sym.aci !== null ? ` — màu ${sym.aci}` : ''}` };
          }
          // A wide line on a land-use layer is a road (Đôn Châu: 20 m); a thin one (3 m) is only the outline of the parcel.
          // A wide dotted "Hidden" line (Long Hiệp: 15 m, QHDD_DAT_XD_Chucnangkhac) is the outline of a land-use area drawn heavy: not a road either.
          if (e.kind === 'polyline' && (e.width ?? 0) >= 8 && !/hidden/i.test(e.lineType ?? '')) return { layer: roadLayer('', '', e.layer), why: 'nét rộng ≥ 8 m — là đường, không phải thửa' };
          // A layer of land use drawn only as outlines (no hatch of the same layer in this drawing — Đôn Châu: QHDD_DAT_KXD_Congnghiep,
          // 22 lines = the industrial parks, 190 ha): the outline is the only geometry of that land, not the edge of a hatched parcel.
          // It keeps a land-use layer so the web app reads the closed outlines as areas — under its own name "QHDD_<Phụ lục I layer>":
          // on the hatches' layer it would only be taken for their parcel edge (the web app tells an outline-only layer by its name).
          if (e.kind === 'polyline' && !areas.has(e.layer)) {
            const sym = landUseSymbol(m!.phanLoai, section);
            return { layer: `QHDD_${sym.layer}`, color: sym.aci !== null ? aciHex(sym.aci) : undefined, why: `đường viền là hình học duy nhất của vùng ${sym.label} (layer không có hatch)`, look: true };
          }
          return { layer: 'BV_Vienthua', why: 'viền thửa/lô (vùng đã có hatch)' };
        }
        if (/^RanhGioiQuyHoach/.test(cls)) return { layer: 'BV_Rg_lapquyhoach', color: aciHex(1), dash: 'dotted', why: 'ranh lập quy hoạch (Phụ lục I)' };
        if (/^RanhGioiHanhChinh/.test(cls)) return { layer: 'BV_Rg_capcoso', color: aciHex(14), why: 'ranh hành chính → ranh cấp cơ sở (Phụ lục I)', look: true };
        if (cls === 'TenDonViHanhChinh_P') return { layer: 'BV_Ten_Diadanh', why: 'tên đơn vị hành chính (Phụ lục I)' };
        if (cls === 'ChiGioiDuongDo_L') return { layer: 'HTKT_GT_Heduong', why: 'hè đường / chỉ giới đường đỏ' };
        const prefix = DATASET_PREFIX.find(([re]) => re.test(t.dataset))?.[1];
        if (prefix === 'HTKT_GT') {
          // The line type of the object (dashes, dots, "110kV" in the gaps) goes with it: the entity keeps lineType / lineScale.
          return { layer: roadLayer(cls, m!.phanLoai, e.layer), why: 'đường giao thông' };
        }
        return { layer: infraLayer(prefix ?? pascalAscii(t.dataset), cls, m!.phanLoai, `${e.layer}${lineTypeVoltage(d.doc, e)}`), why: `hạ tầng: ${t.cls}` };
      }

      const kv = e.kind === 'polyline' && /dien|^ee?-?\d/.test(c) ? voltage(e.layer) || voltage(lineTypeVoltage(d.doc, e)) : '';
      if (kv) return { layer: `HTKT_CD_Duongday${kv}kV`, why: `đường dây điện ${kv} kV` };
      if (SURVEY_LAYER.test(c) && (m?.unknown || !t) && options.keepBase && !/anno|dims?$|^audit/.test(c))
        return { layer: `NEN_Diahinh_${pascalAscii(e.layer).slice(0, 30) || 'Khac'}`, why: 'nền đo đạc địa hình (bờ đất, điểm, thực vật…) — giữ làm nền (hiện sẵn, nằm dưới cùng)' };
      if (SURVEY_LAYER.test(c) && (m?.unknown || !t)) return { drop: 'chi tiết đo đạc / khảo sát địa hình (bờ đất, điểm, thực vật…) hoặc nét thừa — không thuộc nội dung quy hoạch' };
      if (/trucchay/.test(c) && rolePrefix === 'HTKT_CN') return { layer: 'HTKT_CN_Trucuuhoa', why: 'trụ cứu hỏa (ký hiệu nhỏ màu đỏ dọc tuyến ống)' };
      if (e.kind === 'polyline' && /quoclo/.test(c)) return { layer: 'HTKT_GT_Quoclo', why: 'quốc lộ' };
      if (e.kind === 'polyline' && /logioi|chigioi/.test(c)) return { layer: 'HTKT_GT_Logioi', why: 'lộ giới / chỉ giới đường' };
      if (/^bvrgcapxa|^bvrgcap/.test(c) && e.kind === 'polyline') return { layer: 'BV_Rg_capcoso', color: aciHex(14), why: 'ranh xã (Phụ lục I)' };
      if (e.kind === 'polyline' && /^tenkenh/.test(c)) return { layer: 'BV_Kenh_Rach', why: 'tuyến kênh, rạch', look: true };
      if (e.kind === 'polyline' && /Đường viền thửa/.test(m?.reason ?? '')) return { layer: 'BV_Vienthua', why: 'viền thửa/lô (vùng đã có hatch)' };
      if (e.kind === 'polyline' && SYMBOL_OUTLINE.test(c)) return { layer: `KYHIEU_Congtrinh_${/hoga|giengthu|gietthu/.test(c) ? 'Hoga' : 'Trambienap'}`, why: 'nét viền ký hiệu (hố ga, trạm điện…) — giữ để ký hiệu trông như bản gốc; dữ liệu GIS lấy từ hatch' };
      if (PICTOGRAM_LAYER.test(c)) return { layer: 'KYHIEU_Congtrinh', why: 'ký hiệu công trình chức năng', look: true };
      if (m?.unknown) {
        if (ROADISH_LAYER.test(c)) return { layer: roadLayer('', '', e.layer), why: 'ký hiệu / nét trên layer đường', look: true };
        if (e.kind === 'polygon' && buildings.has(e.layer)) return { layer: 'KTCQ_Nha_Congtrinh', why: `mặt bằng nhà, công trình (nhiều vùng nhỏ, diện tích trung vị ≤ ${BUILDING_MEDIAN_M2} m²)`, look: true };
        if (rolePrefix) return { layer: infraLayer(rolePrefix, e.kind === 'polyline' ? 'X_L' : 'X_P', '', `${e.layer}${lineTypeVoltage(d.doc, e)}`), why: `hạ tầng theo loại bản đồ (${roleById(d.role).label})`, look: true };
        return { layer: `XEM_${pascalAscii(e.layer).slice(0, 40)}`, why: 'chưa nhận ra — giữ để xem', look: true };
      }
      return { drop: (m?.reason ?? 'không thuộc dữ liệu quy hoạch').slice(0, 90) };
    };

    const handle = (e: CadEntity, i: number) => {
      totals.read++;
      let inside = !!d.inside[i];
      if (!inside && e.kind !== 'text') {
        // Signs at the ends of the roads stand just outside the boundary: kept when they sit on a road layer.
        const box = around ? entityBox(e) : null;
        const c = compactName(e.layer);
        const near = !!box && !!around && box[0] >= around[0] && box[1] >= around[1] && box[2] <= around[2] && box[3] <= around[3];
        if (near && ((ROADISH_LAYER.test(c) && !loose.has(e)) || (/^text$/.test(c) && e.kind === 'polyline' && (e.width ?? 0) >= 5) || frameOfSign(e, signs))) inside = true;
        else {
          totals.outside++;
          return;
        }
      }
      if (!inside && e.kind === 'text') {
        const sign = isRouteSign(e, compactName(e.layer), framedNumbers);
        const b = entityBox(e);
        const near = !!b && !!around && b[0] >= around[0] && b[1] >= around[1] && b[2] <= around[2] && b[3] <= around[3];
        // The name of a road that leaves the area (the expressway, a provincial road): a text of letters running along a kept road.
        if (near && !sign && !/chugiai|chuthich|khung|tieude|banve/.test(compactName(e.layer)) && ROAD_NAME.test(norm(e.text)) && alongRoad(e, roads)) {
          const out: CadEntity = { ...e, layer: 'HTKT_GT_Tenduong' };
          const k = objectKey(out.layer, out);
          if (seen.has(k)) return;
          seen.add(k);
          if (!layers.has(out.layer)) layers.set(out.layer, { name: out.layer, color: normalizeHex(e.color), visible: true });
          entities.push(out);
          totals.kept++;
          note(d, e, out.layer, 'tên đường ngoài ranh, viết dọc một tuyến đường đã giữ', true);
          return;
        }
        // A route number outside the area stands on a road (a table cell reading "440" or a legend sample does not).
        if (!(sign && near && onRoad(e.position, e.height, roads))) {
          totals.outside++;
          return;
        }
        inside = true;
      }
      const dec = decide(e, i, inside);
      if ('drop' in dec) {
        note(d, e, null, dec.drop, false, dec.look);
        return;
      }
      if (d.asBase && !BASE_NAMES.test(dec.layer)) {
        dec.layer = `NEN_Hientrang_${pascalAscii(e.layer).slice(0, 30) || 'Khac'}`;
        dec.why = 'hiện trạng khảo sát (xref) — nền của bản đồ quy hoạch; dữ liệu nằm ở bản đồ hiện trạng riêng';
        dec.color = undefined;
        dec.dash = undefined;
        dec.look = undefined;
        dec.symbol = undefined;
      }
      if (dec.layer.startsWith('NEN_') && ++baseKept > baseLimit) {
        note(d, e, null, `nền vượt giới hạn ${fmtLimit(baseLimit)} đối tượng — để ở bản gốc`, false, true);
        return;
      }
      const out: CadEntity = { ...e, layer: dec.layer, ...(dec.color ? { color: dec.color } : {}) };
      const k = objectKey(dec.layer, out);
      if (seen.has(k)) {
        note(d, e, dec.layer, 'trùng với đối tượng đã có', false);
        return;
      }
      seen.add(k);
      if (!layers.has(dec.layer)) layers.set(dec.layer, { name: dec.layer, color: normalizeHex(dec.color ?? e.color), visible: !dec.hidden, ...(dec.dash ? { style: { dash: dec.dash } } : {}) });
      entities.push(out);
      totals.kept++;
      note(d, e, dec.layer, dec.why, true, dec.look);
      if (out.kind === 'polyline' && /^HTKT_GT_/.test(dec.layer) && !/Kyhieutuyen|Tenduong/.test(dec.layer)) {
        const box = entityBox(out);
        if (box) roads.push({ pts: out.points, box, hw: (out.width ?? 0) / 2 });
      }
      if (dec.symbol) {
        const box = entityBox(out);
        if (box) symbolBoxes.push({ d, box, ov: dec.symbol });
      }
      if (!dec.symbol && dec.layer.startsWith('KYHIEU_Congtrinh_') && /^audit/.test(compactName(e.layer)) && rolePrefix) {
        const box = entityBox(out);
        if (box) auditBoxes.push({ d, prefix: rolePrefix, box });
      }
      if ((out.kind === 'polyline' || out.kind === 'polygon') && /^HTKT_CN_Trucuuhoa/.test(dec.layer)) {
        const box = entityBox(out);
        if (box) hydrantBoxes.push({ d, box });
      }
    };
    passes.push((textPass) => d.doc.entities.forEach((e, i) => { if ((e.kind === 'text') === textPass) handle(e, i); }));
  }
  passes.forEach((run) => run(false));
  passes.forEach((run) => run(true));
  // One point for each facility symbol of the AUDIT layer (the pieces of a symbol lying within 10 m of each other are one).
  if (auditBoxes.length && auditBoxes.length <= 20_000) {
    // (groups of one prefix only: a transformer station and a post office are not one symbol)
    const groups = [...new Set(auditBoxes.map((a) => a.prefix))].flatMap((prefix) => groupBoxes(auditBoxes.filter((a) => a.prefix === prefix), 10));
    for (const g of groups) {
      const layer = `${g.prefix}_Congtrinh`;
      if (!layers.has(layer)) layers.set(layer, { name: layer, color: '#ff00ff', visible: true });
      entities.push({ kind: 'point', layer, color: '#ff00ff', position: [(g.box[0] + g.box[2]) / 2, (g.box[1] + g.box[3]) / 2] });
      const key = `${g.d.name}\u0001audit\u0001${layer}`;
      const l = lines.get(key) ?? { from: `${g.d.name.replace(/\.dwg$/i, '')} · AUDIT (ký hiệu)`, to: layer, kept: 0, dropped: 0, why: 'một điểm cho mỗi ký hiệu công trình', look: true };
      l.kept++;
      lines.set(key, l);
    }
  }
  // One point for each symbol a decision names (`point`): the pieces of several layers that make one symbol are grouped together.
  for (const layer of new Set(symbolBoxes.map((s) => s.ov.point!))) {
    const mine = symbolBoxes.filter((s) => s.ov.point === layer);
    if (!layers.has(layer)) layers.set(layer, { name: layer, color: '#ff00ff', visible: true });
    for (const g of groupBoxes(mine, Math.max(...new Set(mine.map((s) => s.ov.gap ?? 3))))) {
      entities.push({ kind: 'point', layer, color: '#ff00ff', position: [(g.box[0] + g.box[2]) / 2, (g.box[1] + g.box[3]) / 2] });
      const key = `${g.d.name}\u0001symbol\u0001${layer}`;
      const l = lines.get(key) ?? { from: `${g.d.name.replace(/\.dwg$/i, '')} · ký hiệu`, to: layer, kept: 0, dropped: 0, why: 'một điểm cho mỗi ký hiệu (các nét của ký hiệu giữ ở layer KYHIEU_Congtrinh_…)' };
      l.kept++;
      lines.set(key, l);
    }
  }
  // One point for each fire-hydrant symbol (pieces within 3 m of each other are one symbol): the web app reads the point as a
  // CongtrinhCapNuocPCCC_P "Trụ cứu hỏa"; the lines of the symbol stay as drawn (it reads them as the picture, not data).
  if (hydrantBoxes.length && hydrantBoxes.length <= 50_000) {
    const groups = groupBoxes(hydrantBoxes, 3);
    const layer = 'HTKT_CN_Trucuuhoa';
    for (const g of groups) {
      entities.push({ kind: 'point', layer, color: '#ff0000', position: [(g.box[0] + g.box[2]) / 2, (g.box[1] + g.box[3]) / 2] });
      const key = `${g.d.name}hydrant${layer}`;
      const l = lines.get(key) ?? { from: `${g.d.name.replace(/\.dwg$/i, '')} · ký hiệu trụ cứu hỏa`, to: layer, kept: 0, dropped: 0, why: 'một điểm cho mỗi ký hiệu trụ cứu hỏa (các nét của ký hiệu giữ nguyên)', look: true };
      l.kept++;
      lines.set(key, l);
    }
  }
  // A boundary drawn as an open line whose ends nearly meet (gap < 2 % of its length) stays open, exactly as drawn: width, line
  // type and the gap are the office's. The web app reads it as the planning area all the same (nearlyClosedOutline).
  if (boundary && ![...layers.keys()].includes('BV_Rg_lapquyhoach')) {
    layers.set('BV_Rg_lapquyhoach', { name: 'BV_Rg_lapquyhoach', color: aciHex(1), visible: true, style: { dash: 'dotted' } });
    const ranh = RANH_LINE_TYPE;
    // Same look as the office's own boundary line (width, pattern scale): the longest line of that type in this map, else
    // in the whole folder (options.boundarySample) — maps without a boundary of their own only carry the legend sample
    // (2 points, other scale); with neither, a scale of 50.
    const sample = boundaryLineSample(drawings.map((d) => d.doc)) ?? options.boundarySample ?? null;
    if (!lineTypes[ranh] && sample?.def) lineTypes[ranh] = sample.def;
    const ranhScale = sample?.lineScale ? sample.lineScale : 50;
    entities.push({ kind: 'polyline', layer: 'BV_Rg_lapquyhoach', color: aciHex(1), points: boundary, closed: true, ...(sample?.width ? { width: sample.width } : {}), ...(lineTypes[ranh] ? { lineType: ranh, lineScale: ranhScale } : {}) });
  }
  // The base is drawn first: AutoCAD draws the entities in file order, so the plan lies on top of it.
  entities.sort((x, y) => Number(y.layer.startsWith('NEN_')) - Number(x.layer.startsWith('NEN_')));
  // A loop, not Math.min(...list): a cleaned map can hold hundreds of thousands of entities (Hàm Giang) and spreading
  // that many arguments overflows the call stack.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of entities) {
    const b = entityBox(e);
    if (!b) continue;
    if (b[0] < x0) x0 = b[0];
    if (b[1] < y0) y0 = b[1];
    if (b[2] > x1) x1 = b[2];
    if (b[3] > y1) y1 = b[3];
  }
  const bbox: [Vec2, Vec2] = x0 <= x1 ? [[x0, y0], [x1, y1]] : [[0, 0], [0, 0]];
  return {
    doc: { units: 'm', crs: null, layers: [...layers.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi')), entities, bbox, warnings: [], lineTypes },
    lines: [...lines.values()],
    totals,
  };
}

/**
 * The title block of a cleaned drawing, so the web app recognises it again: the kind of map ("BẢN ĐỒ QUY HOẠCH CẤP
 * ĐIỆN" — the original wording when it reads back as `role`, else the standard one) and the title of the plan
 * ("QUY HOẠCH CHUNG XÃ …": it tells the Mục of Phụ lục I and the commune), written above the area on layer
 * BV_Ten_Banve (kept in the clean drawing, not dropped as "frame text").
 */
export function addTitleBlock(doc: CadDocument, role: RoleId, originalTexts: readonly string[], folderTexts: readonly string[] = []): string[] {
  const lines: string[] = [];
  const own = findTitle([...originalTexts]);
  lines.push(own && guessRole('', [own]).role === role ? own.replace(/\s+/g, ' ').trim() : (CANONICAL_TITLE[role] ?? own ?? ''));
  const planOf = (texts: readonly string[]) =>
    texts
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .filter((t) => t.length <= 200 && /^(quy hoach|do an) (chung|phan khu|chi tiet|xay dung)/.test(foldVietnamese(t)))
      .sort((x, y) => y.length - x.length)[0];
  // The title often stands in one sheet only (or in a title-block file): every clean map carries it, with the province —
  // without it the web app guesses the KTT from the position alone (Nhị Trường: 105° instead of 105°30').
  const plan = planOf(originalTexts) ?? planOf(folderTexts);
  if (plan) lines.push(plan);
  const province = provinceFromTexts([...originalTexts]) ?? provinceFromTexts([...folderTexts]);
  if (province && !provinceFromTexts(lines)) lines.push((/^TP\. /.test(province.name) ? province.name.replace(/^TP\. /, 'Thành phố ') : `Tỉnh ${province.name}`).toUpperCase());
  const text = lines.filter(Boolean);
  if (!text.length) return [];
  const [[x0, y0], [x1, y1]] = doc.bbox;
  const width = Math.max(1, x1 - x0);
  const height = width / 160;
  if (!doc.layers.some((l) => l.name === 'BV_Ten_Banve')) doc.layers.push({ name: 'BV_Ten_Banve', color: aciHex(7), visible: true });
  text.forEach((t, k) => {
    doc.entities.push({ kind: 'text', layer: 'BV_Ten_Banve', color: aciHex(7), text: t, position: [x0, y1 + height * 2.2 * (text.length - k)], height, rotation: 0, hAlign: 'left', vAlign: 'baseline' });
  });
  doc.bbox = [[x0, y0], [x1, y1 + height * 2.2 * (text.length + 1)]];
  return text;
}
