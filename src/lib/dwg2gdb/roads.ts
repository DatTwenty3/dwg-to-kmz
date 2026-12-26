// Road network attributes read from the drawing: the name written along a road ("ĐƯỜNG HUYỆN 36", "ĐƯỜNG 915C",
// "TUYẾN SỐ 5"), its kind and rank (quốc lộ / tỉnh / huyện), its surface (the layer "DUONG_NHUA", the note "(ĐƯỜNG NHỰA)")
// and the bridges' names. Pure: texts and lines in, TT16 field values out (domain codes looked up in the template).
import type { Vec2 } from '@/lib/cad/types';
import { foldText, foldVietnamese } from '@/lib/geo/provinces';
import { domainCode } from '@/lib/gdb/tt16Schema';

export interface RoadText {
  text: string;
  at: Vec2;
  height: number;
  rotation: number;
  /** Own reach (m) for finding its road: a name written beside a wide line (an expressway drawn 60 m wide) stands farther from the axis. */
  reach?: number;
}

export interface RoadName {
  /** Proper name as written, in title case ("Đường huyện 36", "Đường 915C"); null for a note of surface only. */
  name: string | null;
  /** Rank of the road (kind and class are the same for these), null when the name does not tell. */
  rank: RoadRank | null;
  /** LoaiChatLieuTraiMat label. */
  surface: string | null;
  /** Lộ giới (m) written with the name: "ĐƯỜNG N5 (LỘ GIỚI: 20m)", "ĐƯỜNG LIÊN ẤP - LG16M", "ĐƯỜNG Đ.1 (29M)". */
  width?: string;
}

/** Rank keys; the labels differ between the geodatabases ("Quốc lộ" in HienTrang, "Đường quốc lộ" in QuyHoach). */
export type RoadRank = 'caoToc' | 'quocLo' | 'tinh' | 'huyen' | 'khuVuc' | 'xa' | 'noiDong' | 'nongThon';
const LOAI_LABELS: Record<RoadRank, string[]> = {
  caoToc: ['Đường cao tốc'],
  quocLo: ['Đường quốc lộ', 'Quốc lộ'],
  tinh: ['Đường tỉnh'],
  huyen: ['Đường huyện', 'Đường huyện\nĐường huyện'],
  khuVuc: ['Đường khu vực'],
  xa: ['Đường trục xã'],
  noiDong: ['Đường nội đồng'],
  nongThon: ['Giao thông nông thôn'],
};
const CAP_LABELS: Record<RoadRank, string[]> = {
  caoToc: ['Đường cao tốc'],
  quocLo: ['Đường quốc lộ'],
  tinh: ['Đường tỉnh'],
  huyen: ['Đường huyện'],
  khuVuc: ['Đường cấp khu vực'],
  xa: ['Đường xã'],
  // The template has no level for these two: capDuong stays empty.
  noiDong: [],
  nongThon: [],
};
export const SURFACE = { dat: 'Đất', nhua: 'Nhựa', beTong: 'Bê tông', da: 'Đá, sỏi' } as const;

/** "(LG: 42M)", "- LG16M", "lộ giới: 14.75 m", or a width alone in brackets after the name "(29M)". */
const ROAD_WIDTH = /\(?\s*(?<!\p{L})(?:LG|lộ giới)\s*[:=.]?\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*m?(?!\p{L}|\d)\s*\)?|\(\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*m\s*\)/iu;
const NOT_A_ROAD = /\b(dien|day|ong|nuoc|thoat|kinh|di bo|dong muc|thai|rac|tru|mat cat)\b/;
const GENERIC_BRIDGE = /^cau( (be tong|sat|thep|go|khi|xi mang|bt|btct|tam|dan sinh|cong|nho|treo))*$/;

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/(\s+|\.|-)/)
    .map((w) => (/\d/.test(w) ? w.toUpperCase() : /^(qh|ql|dt|dh|hl|tl)$/.test(foldVietnamese(w)) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('');
}

const surfaceOf = (f: string): string | null =>
  /nhua/.test(f) ? SURFACE.nhua : /be tong|btxm|\bbt\b/.test(f) ? SURFACE.beTong : /cap phoi|\bda\b|soi/.test(f) ? SURFACE.da : /\bdat\b|\bmon\b/.test(f) ? SURFACE.dat : null;

/**
 * What a text written along a road says. null = not about a road. A note such as "ĐƯỜNG NHỰA" gives the surface only;
 * "ĐƯỜNG HL12 (ĐƯỜNG NHỰA)" gives both.
 */
export function parseRoadText(raw: string): RoadName | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || text.length > 60) return null;
  // The width comes off first: what is left is the name.
  const w = ROAD_WIDTH.exec(text.normalize('NFC'));
  const metres = w ? Number((w[1] ?? w[2]).replace(',', '.')) : 0;
  if (w && metres >= 2 && metres <= 200) {
    const rest = (text.normalize('NFC').slice(0, w.index) + text.normalize('NFC').slice(w.index + w[0].length)).replace(/[\s,;:–-]+$/, '').trim();
    const width = String(metres).replace('.', ',');
    if (!rest) return { name: null, rank: null, surface: null, width };
    const named = parseRoadText(rest);
    return named && { ...named, width };
  }
  // "Đ. LÝ TỰ TRỌNG", "Đ.SÔNG HẬU", "ĐL. HÒA BÌNH": the short forms of the town plans.
  const short = /^(Đ|ĐL)\s?\.\s*(?=\p{L}|\d)(.{2,})$/iu.exec(text.normalize('NFC'));
  if (short) {
    if (NOT_A_ROAD.test(foldText(short[2]))) return null;
    return parseRoadText(`${/l$/i.test(short[1]) ? 'Đại lộ' : 'Đường'} ${short[2]}`);
  }
  // The note in brackets is the surface; the rest is the name.
  const bracket = /\(([^)]*)\)/.exec(text);
  const main = text.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const noteSurface = bracket ? surfaceOf(foldText(bracket[1])) : null;
  // "QL53-NGUYỄN THIỆN THÀNH (ĐƯỜNG NHỰA)", "ĐT.912 - ĐI XÃ CẦU NGANG", "QL.53 ĐI P.TRÀ VINH": the route, then its street
  // name or where it goes (Vinh Kim, Nhị Trường) — the route is the name.
  const route = /^((?:QL|ĐT|TL|ĐH|HL)\.?\s?\d+[A-Z]?)(?:\s*[-–]\s*|\s+(?=ĐI\s|HƯỚNG\s))\p{L}.+$/iu.exec(main.normalize('NFC'));
  if (route) {
    const inner = parseRoadText(route[1]);
    if (inner?.name) return { ...inner, surface: noteSurface };
  }
  const f = foldText(main);
  if (!f || NOT_A_ROAD.test(f) || /\d\s?m$|l\s?=/.test(f)) return null;
  const out = (name: string | null, rank: RoadRank | null): RoadName => ({ name, rank, surface: noteSurface });

  // "CAO TỐC TRÀ VINH - HỒNG NGỰ": an expressway keeps its whole name; its rank is "Đường cao tốc" in both domains.
  if (/^(duong )?cao toc\b.{3,}$/.test(f)) return out(titleCase(main.replace(/^đường\s+/i, '')), 'caoToc');
  // "ĐƯỜNG ĐT914B.NHỰA", "ĐT 915.Nhựa": a route number followed by the surface (after a dot or a space).
  // Also written out: "Đường Tỉnh 914. nhựa", "hương lộ 21. nhựa" (Ngũ Lạc).
  let m = /^(duong )?(ql|dt|tl|dh|hl|quoc lo|tinh lo|duong tinh|huong lo|duong huyen)\s?(\d+[a-z]?)[.,\s-]+(nhua|be tong|btxm|cap phoi|dat|da)$/.exec(f);
  if (m) {
    const inner = parseRoadText(`${m[1] ? 'đường ' : ''}${m[2]} ${m[3]}`);
    if (inner) return { ...inner, surface: noteSurface ?? surfaceOf(m[4]) };
  }
  // "HL28": a hương lộ — the name only (its rank in the road system is not written).
  m = /^(duong )?hl\s?(\d+[a-z]?)$/.exec(f);
  if (m) return out(`Đường HL${m[2].toUpperCase()}`, null);
  // "hương lộ 21" written out: a district road (Mục 8 counts the hương lộ with the đường huyện).
  m = /^(duong )?huong lo\s?(\d+[a-z]?)$/.exec(f);
  if (m) return out(`Hương lộ ${m[2].toUpperCase()}`, 'huyen');
  m = /^(duong )?(quoc lo|ql)\s?(\d+[a-z]?)$/.exec(f);
  if (m) return out(`Quốc lộ ${m[3].toUpperCase()}`, 'quocLo');
  m = /^(duong )?(tinh lo|duong tinh|dt|tl)\s?(\d+[a-z]?)$/.exec(f) ?? /^(duong tinh)\s?(\d+[a-z]?)$/.exec(f);
  if (m) return out(`Đường tỉnh ${m[m.length - 1].toUpperCase()}`, 'tinh');
  m = /^(duong )?(huyen|dh|duong huyen)\s?(\d+[a-z]?)$/.exec(f);
  if (m) return out(`Đường huyện ${m[3].toUpperCase()}`, 'huyen');
  // "ĐƯỜNG 915C": a three-digit number is a provincial road.
  m = /^duong (\d{3}[a-z]?)$/.exec(f);
  if (m) return out(`Đường ${m[1].toUpperCase()}`, 'tinh');
  m = /^tuyen so (\d+)$/.exec(f);
  if (m) return out(`Tuyến số ${m[1]}`, null);
  // A note of the surface only.
  m = /^duong (nhua|be tong|dat|da|cap phoi|mon|btxm|dan)$/.exec(f);
  if (m) return { name: null, rank: null, surface: surfaceOf(f) };
  // "ĐƯỜNG BÊ TÔNG BA TRẠCH": the surface, then the name.
  m = /^duong (nhua|be tong|dat|da|cap phoi) (.{2,})$/.exec(f);
  if (m) {
    const words = main.split(' ');
    const skip = /^(nhua|be tong|cap phoi)$/.test(m[1]) ? (m[1] === 'be tong' ? 3 : 2) : 2;
    return { name: titleCase(`Đường ${words.slice(skip).join(' ')}`), rank: null, surface: noteSurface ?? surfaceOf(m[1]) };
  }
  m = /^duong (.+)$/.exec(f);
  if (m && m[1].length >= 2) return out(titleCase(main), null);
  // "ĐẠI LỘ HÒA BÌNH", "PHỐ HUẾ", "HẺM 51" ("KHU PHỐ 3" is a residential unit, "phố đi bộ" a note).
  m = /^(dai lo|pho|hem|ngo|ngach|kiet) (.+)$/.exec(f);
  if (m && (m[1] !== 'pho' || (m[2].length >= 2 && !/^(cho|di|co|thi|moi)\b/.test(m[2])))) return out(titleCase(main), null);
  return null;
}

/**
 * A route number alone ("914", "914C" in the diamond sign at the end of a road leaving the planning area), read on a
 * layer named after roads. `rank` is the rank the layer names (HTKT_GT_Duongtinh → tỉnh); a three-digit number is a
 * provincial road when the layer does not say. null for anything else (a bare number elsewhere is a height or a count).
 */
export function parseRouteSign(raw: string, rank: RoadRank | null): RoadName | null {
  const m = /^(\d{3})\s?([A-Za-z])?$/.exec(raw.replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const r = rank ?? 'tinh';
  const no = `${m[1]}${(m[2] ?? '').toUpperCase()}`;
  return { name: r === 'quocLo' ? `Quốc lộ ${no}` : r === 'huyen' ? `Đường huyện ${no}` : `Đường ${no}`, rank: r, surface: null };
}

/** Name of a bridge written next to it ("Cầu Kênh Xáng"); the type notes ("CẦU BÊ TÔNG") name nothing. */
export function parseBridgeText(raw: string): { name: string | null; note: string } | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  const f = foldText(text);
  if (!text || text.length > 60 || !/^cau\b/.test(f)) return null;
  return { name: GENERIC_BRIDGE.test(f) ? null : titleCase(text), note: titleCase(text) };
}

/** Surface of the road a layer is named after ("DUONG_NHUA", "DUONG_BETONG", "DUONG_MON"). */
export function layerSurface(compact: string): string | null {
  if (/nhua/.test(compact)) return SURFACE.nhua;
  if (/betong|btxm/.test(compact)) return SURFACE.beTong;
  if (/duongda|dasoi|capphoi/.test(compact)) return SURFACE.da;
  if (/duongmon|duongdat/.test(compact)) return SURFACE.dat;
  return null;
}

/** Kind and rank a layer is named after ("D-QuocLo", "D-TINH", "HTKT_GT_Duongkhuvuc"). */
export function layerRank(compact: string): RoadRank | null {
  if (/caotoc/.test(compact)) return 'caoToc';
  if (/quoclo|^ql\d*$/.test(compact)) return 'quocLo';
  if (/duongtinh|^dtinh$|tinhlo/.test(compact)) return 'tinh';
  if (/duonghuyen|huyenlo/.test(compact)) return 'huyen';
  if (/duongkhuvuc/.test(compact)) return 'khuVuc';
  // Nhị Trường, Vinh Kim: HTKT_GT_Duongxa, HTKT_GT_Noidong, HTKT_GT_Nongthon.
  if (/duong(truc)?xa(?![a-z])/.test(compact)) return 'xa';
  if (/(gt|giaothong|duong)noidong/.test(compact)) return 'noiDong';
  if (/(gt|giaothong|duong)nongthon/.test(compact)) return 'nongThon';
  return null;
}

/** Readable phanLoai of the road layers the drawings name by habit. */
export function roadPhanLoai(compact: string): string | null {
  const table: [RegExp, string][] = [
    [/timduong/, 'Tim đường'],
    [/htktgtquyhoach/, 'Đường quy hoạch'],
    [/htktgtnongthon/, 'Giao thông nông thôn'],
    [/duongkhuvuc/, 'Đường khu vực'],
    [/duong(truc)?xa(?![a-z])/, 'Đường xã'],
    [/(gt|giaothong|duong)noidong/, 'Đường nội đồng'],
    [/giaothongnongthon|duongnongthon/, 'Giao thông nông thôn'],
    [/heduong/, 'Hệ thống đường'],
    [/duonghientrangmorong/, 'Đường hiện trạng mở rộng'],
    [/longduong/, 'Lòng đường'],
    [/quoclo/, 'Quốc lộ'],
    [/duongtinh|^dtinh$/, 'Đường tỉnh'],
    [/duongnhua/, 'Đường nhựa'],
    [/duongbetong/, 'Đường bê tông'],
    [/duongmon/, 'Đường mòn'],
    [/duongda$/, 'Đường đá'],
    [/nenbetong/, 'Nền bê tông'],
    [/kebetong/, 'Kè bê tông'],
    [/caubetong/, 'Cầu bê tông'],
    [/caucong$/, 'Cầu, cống'],
    [/giaothongdinhhuong|giaothongqh/, 'Giao thông quy hoạch'],
    [/htktgtgiaothong$/, 'Mặt đường quy hoạch'],
    [/cau$/, 'Cầu'],
  ];
  return table.find(([re]) => re.test(compact))?.[1] ?? null;
}

// ------------------------------------------------------------------------------------------ matching texts to lines

export function segmentDistance(p: Vec2, a: number[], b: number[]): { d: number; angle: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return { d: Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)), angle: (Math.atan2(dy, dx) * 180) / Math.PI };
}

export const angleGap = (a: number, b: number) => {
  const g = Math.abs((((a - b) % 180) + 180) % 180);
  return Math.min(g, 180 - g);
};

/**
 * Index of the text written along a line: the nearest one lying within a few text heights of it and turned the way the
 * line runs there (names are written along the road). -1 when there is none.
 */
export function textAlong(lines: number[][][], texts: readonly RoadText[], maxTurn = 30): number {
  let best = -1;
  let bestD = Infinity;
  texts.forEach((t, i) => {
    const reach = t.reach ?? Math.max(2.5 * t.height, 20);
    let near = Infinity;
    let angle = 0;
    for (const line of lines)
      for (let k = 1; k < line.length; k++) {
        const s = segmentDistance(t.at, line[k - 1], line[k]);
        if (s.d < near) {
          near = s.d;
          angle = s.angle;
        }
      }
    if (near > reach || angleGap(angle, t.rotation) > maxTurn) return;
    if (near < bestD) {
      bestD = near;
      best = i;
    }
  });
  return best;
}

/**
 * Index of the line a route sign belongs to (the diamond "914C" drawn at the edge of the planning area, upright whatever
 * way the road runs): the line passing within `reach` of it; else the line one of whose ends points straight at it — the
 * road stops short of the sign, a dashed stub with the arrow carries on. -1 when none.
 */
export function lineForSign(lines: readonly number[][][], sign: RoadText, reach = Math.max(2 * sign.height, 30), maxReach = 1000, maxTurn = 25): number {
  let best = -1;
  let bestD = reach;
  lines.forEach((pts, i) => {
    for (let k = 1; k < pts.length; k++) {
      const d = segmentDistance(sign.at, pts[k - 1], pts[k]).d;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  });
  if (best >= 0) return best;
  bestD = maxReach;
  lines.forEach((pts, i) => {
    if (pts.length < 2) return;
    for (const [end, prev] of [[pts[pts.length - 1], pts[pts.length - 2]], [pts[0], pts[1]]] as const) {
      const d = Math.hypot(sign.at[0] - end[0], sign.at[1] - end[1]);
      if (d >= bestD) continue;
      const along = (Math.atan2(end[1] - prev[1], end[0] - prev[0]) * 180) / Math.PI;
      const toSign = (Math.atan2(sign.at[1] - end[1], sign.at[0] - end[0]) * 180) / Math.PI;
      if (Math.abs((((along - toSign) % 360) + 540) % 360 - 180) > maxTurn) continue;
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Field values (domain labels resolved to codes of one geodatabase) for a road. */
export function roadFields(db: string, r: Partial<RoadName>): Record<string, string> {
  const out: Record<string, string> = {};
  if (r.name) out.tenDuong = r.name.slice(0, 100);
  const set = (field: string, domain: string, labels: readonly string[]) => {
    for (const label of labels) {
      const code = domainCode(db, domain, label);
      if (code !== null) {
        out[field] = code;
        return;
      }
    }
  };
  if (r.rank) {
    set('loaiDuong', 'LoaiDuongBo', LOAI_LABELS[r.rank]);
    set('capDuong', 'CapDuongBo', CAP_LABELS[r.rank]);
  }
  if (r.width) out.loGioi = r.width.slice(0, 10);
  if (r.surface) set('loaiChatLieuTraiMat', 'LoaiChatLieuTraiMat', [r.surface]);
  return out;
}

/**
 * Chains of lines that continue one another: two ends meeting alone at a point (a junction of three or more roads
 * does not link them). Returns, per line, the id of its chain.
 */
export function chainIds(ends: { a: Vec2; b: Vec2 }[], tolerance = 1): number[] {
  const parent = ends.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const key = (p: Vec2) => `${Math.round(p[0] / tolerance)}|${Math.round(p[1] / tolerance)}`;
  const at = new Map<string, number[]>();
  ends.forEach((e, i) => {
    for (const p of [e.a, e.b]) {
      const k = key(p);
      const arr = at.get(k);
      if (arr) arr.push(i);
      else at.set(k, [i]);
    }
  });
  for (const arr of at.values()) if (arr.length === 2 && arr[0] !== arr[1]) parent[find(arr[0])] = find(arr[1]);
  return ends.map((_, i) => find(i));
}
