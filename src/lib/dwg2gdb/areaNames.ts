// Which text of a drawing names the area it stands in. A parcel used to get the biggest text inside it: rice fields named
// "RUỘNG LÚA", homes named "đường", "12,7 KV" or "TRƯỜNG TH ĐÔN CHÂU B" (85 % of the names of nine exported dossiers were
// not the name of the parcel). A text names an area only when it is the name of something and that something fits the land use.
import type { CadDocument, TextEntity, Vec2 } from '@/lib/cad/types';
import { foldText } from '@/lib/geo/provinces';
import { bboxOf, pointInRing, PointGrid } from './geometry';
import { parsePipeNote } from './pipeNotes';
import { parseBridgeText, parseRoadText } from './roads';
import { cadastralLandUse, compactName } from './suggest';
import { adminName } from './unitNames';

/** What the text names → the land uses (folded) it can stand on. */
const KINDS: [name: RegExp, on: RegExp, key: string][] = [
  // Water: the names of rivers and canals.
  [/^(song|rach|kenh|kinh|ngon|vam|xeo|ho|suoi|dam|bung|bau|cua song)\s+(?!nuoc$|nuoi|boi|thuy loi|noi dong)\S/, /song|kenh|rach|mat nuoc|\bho\b|\bao\b|thuy loi/, 'water'],
  [/^(truong|trg|mau giao|nha tre|ttgdtx|co so (dao tao|giao duc)|hoc vien|trung tam (giao duc|gdtx|day nghe))\b/, /giao duc|dao tao|truong|cong cong|chuc nang/, 'school'],
  [/^(tram y te|tyt|benh vien|phong kham|trung tam y te|nha ho sinh)\b/, /y te|cong cong|chuc nang/, 'health'],
  [/^(ubnd|uy ban|hdnd|tru so|cong an|ban chqs|bch|ban chi huy|quan su|dang uy|doan bien phong|tram bien phong|khu hanh chinh|trung tam hanh chinh|tand|vksnd|toa an)\b/, /co quan|tru so|hanh chinh|cong cong|quoc phong|an ninh|chuc nang/, 'office'],
  [/^(nha van hoa|nvh|nha vh|trung tam van hoa|khu trung tam van hoa|trung tam (tdtt|the thao)|san (van dong|bong|the thao|tdtt)|khu (tdtt|the thao|cong vien)|cong vien|cvcx|thu vien|nha truyen thong|bao tang|quang truong|san choi|hoa vien|dai tuong niem|nha thi dau)\b/, /van hoa|cong cong|cay xanh|the duc|the thao|chuc nang|di tich|quang truong/, 'culture'],
  [/^(cho|buu dien|buu cuc|sieu thi|ttthuong mai|trung tam thuong mai|cay xang|tram xang|cua hang|khach san|nha hang|ngan hang|tmdv|khu (tmdv|thuong mai)|diem thu mua|ben (xe|pha|tau|thuyen)|cang)\b|\bxang dau\b|\bpetro/, /cong cong|thuong mai|dich vu|chuc nang|hon hop|kinh doanh|giao thong|ha tang/, 'commerce'],
  [/^(chua|nha tho|dinh|den|mieu|mieu ba|thanh that|tinh xa|thien vien|nha nguyen|giao xu|giao ho|lang|phu tho|am)\b|\b(tu|thien tu|tinh xa|thanh that)$/, /ton giao|tin nguong|di tich|danh lam|danh thang|cong cong|chuc nang/, 'faith'],
  [/^(nghia trang|nghia dia|khu nhi ty|nhi ty|nha tang le)\b/, /nghia trang|nghia dia|ha tang|cong cong/, 'cemetery'],
  [/^(tram (cap nuoc|nuoc|bom|xu ly|bien ap|bts|trung chuyen)|nha may (nuoc|xu ly)|bai (rac|do xe|xe)|khu xu ly|diem (tap ket|trung chuyen))\b/, /ha tang|xu ly|cap nuoc|cap dien|nang luong|cong cong|giao thong|chuc nang/, 'plant'],
  [/^(xuong|nha may|cong ty|cty|dntn|htx|hop tac xa|cum cong nghiep|ccn|khu cong nghiep|kcn|khu (che bien|san xuat)|lo gach|lo giet mo|co so)\b/, /cong nghiep|san xuat|tieu thu|thuong mai|kinh doanh|chuc nang|hon hop|ha tang/, 'industry'],
  [/^(trai (ga|heo|bo|vit|nuoi)|trang trai|khu chan nuoi|vung (san xuat|nuoi)|khu (vuc )?(dinh huong )?(san xuat nong nghiep|nuoi trong))\b/, /nong nghiep|chan nuoi|trong lua|trong trot|trong cay|thuy san|lam nghiep/, 'farm'],
  [/^(khu dan cu|kdc|khu do thi|kdt|khu tai dinh cu|tdc|khu nha o|nhom nha o|chung cu|khu o|diem dan cu|khu biet thu)\b/, /dat o\b|nha o|dan cu|hon hop|chuc nang|\bo\b/, 'homes'],
  [/^(ban|trung doan|tieu doan|doanh trai|don|chot|xa doi)\b.*(quan su|bien phong|bo doi|cong an|chqs)/, /quoc phong|an ninh|cong cong/, 'defence'],
];
/** Land of a named facility: another proper name standing alone in it ("ECO VIETNAM GROUP CENTER") is taken too. */
const FACILITY_LAND = /cong cong|thuong mai|dich vu|cong nghiep|giao duc|ton giao|tin nguong|chuc nang|y te|co quan|van hoa|cay xanh|di tich|hon hop|quoc phong|kinh doanh/;
/** The planner's zones ("KHU VỰC PHÁT TRIỂN THƯƠNG MẠI DỊCH VỤ", "LÔ CN-02"): fit any planned land that is no farmland or water. */
const ZONE = /^(khu|cum|lo|nhom|diem|trung tam|to hop|du an)\s+\S/;
const OPEN_LAND = /nong nghiep|lua|trong trot|trong cay|thuy san|song|kenh|mat nuoc|\bao\b|lam nghiep|rung|lam muoi|giao thong/;
/** Notes of the survey and of the drawing, never a name. */
const NOT_A_NAME =
  /^(mieng xa|cua xa|ho ga|ruong|vuon|ao|muong|lua|mau|hoa mau|dua|nhan|xoai|buoi|chuoi|cam|chanh|mit|co|cay|dat|nha|san|gach|be tong|nhua|da|dal|ho nuoc|cong|dap|bo|ke|via|le|hem|cau|duong|loi di|mat cat|huong|di|ranh|tuyen|truc|hanh lang|vi tri|ghi chu|quy mo|dien tich|sddt|tong)\b/;
/** Pipes, voltages, sizes, areas and dates. */
const MEASURE = /[øØ⌀]\s?\d|^d\s?\d{2,4}\b|\d\s?kva?\b|^\d|\d\s?(m2|m²|ha|mm)$|l\s?=|i\s?=/iu;
/** Codes of planned plots ("K3-CT94", "CX-01", "LK 12"), written in capitals. */
const PLOT_CODE = /^(?=.*\d)[A-ZĐ]{1,6}\d{0,3}(?:[-. ]?[A-ZĐ]{0,6}\d{1,4}){0,2}[A-Za-z]?$/;
/** "…, MR 0,03 HA", "(Mở rộng 0,12 ha)", "QUY MÔ 73 HA", "(QH MỚI 0.67 HA)": the size, not the name. */
const SIZE_NOTE = /[\s,;–-]*(?:\((?=[^)]*\d)[^)]*(?:ha|m2|m²)\s*\)|(?:quy mô|mở rộng|mr|qh(?: mới)?|diện tích|dt)?[\s:=]*\d+(?:[.,]\d+)?\s?(?:ha|m2|m²)(?![\p{L}\d]).*)$/iu;

/** Whether a facility (misfit.ts) can stand on this land use. */
export function facilityFits(kind: 'school' | 'health' | 'office' | 'culture' | 'market' | 'faith' | 'cemetery', land: string): boolean {
  const on = foldText(land);
  // A bus station or a quay stands on traffic land, a market does not.
  if (kind === 'market') return !/giao thong|ha tang/.test(on) && KINDS.find(([, , k]) => k === 'commerce')![1].test(on);
  return KINDS.find(([, , k]) => k === kind)![1].test(on);
}

export interface AreaName {
  /** Name of the parcel; null: the text only says something about it. */
  name: string | null;
  /** For ghiChu: the text as written when it is not all name (a cadastral code, "ĐẤT CÔNG CỘNG DỰ TRỮ", a size). */
  note: string | null;
  water?: boolean;
}

/** What `raw`, standing in an area of land use `land` (null: no land-use area, a building…), says about it. null: nothing. */
export function areaName(raw: string, land: string | null): AreaName | null {
  const text = raw.replace(/\s+/g, ' ').trim().normalize('NFC');
  if (text.length < 2 || text.length > 160 || !/\p{L}/u.test(text)) return null;
  if (/^[A-Z]{3}$/.test(text) && cadastralLandUse(compactName(text))) return { name: null, note: text };
  if (parsePipeNote(text)) return null;
  const plot = PLOT_CODE.test(text);
  const cut = text.replace(SIZE_NOTE, '').replace(/[\s,;:–-]+$/, '').trim();
  const name = (cut.length >= 3 ? cut : text).slice(0, 100);
  if (!plot && MEASURE.test(name)) return null;
  const on = foldText(land ?? '');
  const open = OPEN_LAND.test(on);
  if (plot) return land && open ? null : { name: text, note: null };
  const f = foldText(name).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  const note = name !== text ? text.slice(0, 250) : null;
  // The first words decide: "TRƯỜNG TH …", then whether that can stand on this land.
  const kind = KINDS.find(([re]) => re.test(f));
  if (kind) {
    if (land !== null && !kind[1].test(on)) return null;
    return { name, note, ...(kind[2] === 'water' ? { water: true } : {}) };
  }
  if (/^dat\b/.test(f)) return f.split(' ').length > 2 && land !== null && !open ? { name: null, note: text.slice(0, 250) } : null;
  if (adminName(name) || parseRoadText(name) || parseBridgeText(name) || NOT_A_NAME.test(f)) return null;
  if (ZONE.test(f)) return land !== null && open ? null : { name, note };
  // Any other proper name: two words or more, not written like a note.
  return /^\p{Lu}/u.test(name) && / /.test(name) && (land === null || FACILITY_LAND.test(on)) ? { name, note } : null;
}

export interface AreaLabel {
  text: string;
  height: number;
}
export type AreaLabels = PointGrid<AreaLabel>;

/** The texts of some drawings that can name an area, once each (the same label is written on every map of a dossier). */
export function areaLabels(drawings: readonly { doc: CadDocument; inside: Uint8Array }[]): AreaLabels {
  const grid: AreaLabels = new PointGrid<AreaLabel>(200);
  const seen = new Set<string>();
  const useful = new Map<string, boolean>();
  for (const d of drawings) {
    const led = leadersOf(d.doc);
    d.doc.entities.forEach((e, i) => {
      if (e.kind !== 'text') return;
      const heads = e.anchors ?? led?.get(e);
      if (!heads && !d.inside[i]) return;
      const text = e.text.replace(/\s+/g, ' ').trim();
      let ok = useful.get(text);
      if (ok === undefined) useful.set(text, (ok = canName(text)));
      if (!ok) return;
      for (const at of heads ?? [e.position]) {
        const key = `${text}|${Math.round(at[0])}|${Math.round(at[1])}`;
        if (seen.has(key)) continue;
        seen.add(key);
        grid.add(at, { text, height: e.height });
      }
    });
  }
  return grid;
}

/** A cleaned drawing is a DXF: its leaders are lines on KYHIEU_Duongdan, from the arrow head to the text. */
export function leadersOf(doc: CadDocument): Map<TextEntity, Vec2[]> | null {
  const lines = doc.entities.flatMap((e) => (e.kind === 'polyline' && e.points.length > 1 && !e.leader && compactName(e.layer) === 'kyhieuduongdan' ? [e.points] : []));
  if (!lines.length) return null;
  const texts = doc.entities.filter((e): e is TextEntity => e.kind === 'text' && !e.anchors);
  const out = new Map<TextEntity, Vec2[]>();
  for (const pts of lines) {
    const end = pts[pts.length - 1];
    let best: TextEntity | null = null;
    let bestD = Infinity;
    for (const t of texts) {
      const dist = Math.hypot(t.position[0] - end[0], t.position[1] - end[1]);
      if (dist < bestD && dist <= 4 * t.height) [best, bestD] = [t, dist];
    }
    if (best) out.set(best, [...(out.get(best) ?? []), pts[0]]);
  }
  return out;
}

/** Quick test whatever the land: numbers, heights and survey notes (tens of thousands) stay out of the index. */
function canName(text: string): boolean {
  if (text.length < 2 || !/\p{L}{2}|\p{L}\d|\d\p{L}/u.test(text)) return false;
  if (areaName(text, null)) return true;
  return /^(đất)\s/i.test(text);
}

/** Name and note of an area: the biggest text in it that names something fitting its land use. */
export function nameOfArea(labels: AreaLabels, polys: readonly Vec2[][][], land: string | null): (AreaName & { at: Vec2 }) | null {
  const inside = polys.flatMap(([outer, ...holes]) => labels.query(bboxOf(outer)).filter(({ p }) => pointInRing(p, outer) && !holes.some((h) => pointInRing(p, h))));
  const all = inside.flatMap(({ p, v }) => {
    const n = areaName(v.text, land);
    return n ? [{ ...n, at: p, height: v.height, length: v.text.length }] : [];
  });
  // A name before a note; then the biggest; then the longest.
  all.sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.height - a.height || b.length - a.length);
  if (!all.length) return null;
  const { name, note, water, at } = all[0];
  return { name, note: note ?? all.find((x) => !x.name)?.note ?? null, water, at };
}
