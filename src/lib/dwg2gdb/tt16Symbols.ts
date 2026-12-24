// Colour table of Phụ lục I, Thông tư 16/2025/TT-BXD ("Tên phân lớp – Định dạng – Màu", số = mã ACI of AutoCAD),
// extracted with scripts/extract-tt16-cad.py and checked by hand against the rendered pages (Mục 7 is read from the
// page images: it has symbol names but no layer names). Mục 8 (hạ tầng kỹ thuật) has no colours and is not here.
import raw from './tt16-cad-symbols.json';
import type { GeomKind } from './suggest';

export interface Tt16Symbol {
  /** Mục of Phụ lục I = kind of planning drawing (SECTION_TITLES). */
  section: number;
  page: number;
  /** TT16 layer name ("DAT_DD_Truonghoc"); null in Mục 7, which only names the symbols. */
  layer: string | null;
  /** "Tên ký hiệu" / "Loại chức năng". */
  name: string;
  kind: GeomKind;
  /** AutoCAD colour index. */
  aci: number;
  /** A land use label (suggest.ts LAND_USE_LABELS) — becomes phanLoai. */
  landUse: string | null;
  /** Feature class name ("ChucNangSuDungDat_A") or null for frames / texts. */
  target: string | null;
}

export const TT16_SYMBOLS = raw as Tt16Symbol[];

export const SECTION_TITLES: Record<number, string> = {
  1: 'Ký hiệu chung',
  2: 'QH chung đô thị 1/10.000',
  3: 'QH chung đô thị 1/5.000',
  4: 'QH phân khu',
  5: 'QH chi tiết 1/500',
  6: 'QH khu chức năng',
  7: 'QH nông thôn (xã)',
};

/** Sections whose land-use colours can classify a hatch. */
export const LAND_USE_SECTIONS = [2, 3, 4, 5, 6, 7];

export const symbolsOfSection = (n: number): Tt16Symbol[] => TT16_SYMBOLS.filter((s) => s.section === n);

const isLandSymbol = (s: Tt16Symbol) => s.kind === 'A' && s.target === 'ChucNangSuDungDat_A' && !!s.landUse;

/** Land uses covered by a wider symbol: Mục 7 (xã) draws every crop but rice as "Đất trồng trọt khác" (reported on 17 areas of Ngũ Lạc) and has no symbol for culture land (An Trường). */
export const WIDER_SYMBOL: Record<string, string> = { 'Đất trồng cây lâu năm': 'Đất trồng trọt khác', 'Đất văn hóa': 'Đất công cộng' };

/**
 * phanLoai of a land-use area as hosoquyhoach.gis.vn checks it: the symbol name of Phụ lục I in the Mục the drawing
 * follows ("Đất trồng trọt khác" in Mục 7), not the ChucNangSuDungDatM1 label the colours are classified with ("Đất
 * trồng cây hàng năm khác"). `preferred` = the symbol the hatches were drawn for, used when it names this land use
 * (two symbols of a Mục can share one). null = the Mục has no symbol for it (the label stays).
 */
export function appendixName(section: number, landUse: string, preferred?: string | null): string | null {
  const land = symbolsOfSection(section).filter(isLandSymbol);
  const own = land.filter((s) => s.landUse === landUse);
  // A land use the Mục has no symbol of its own for, inside a wider symbol of that Mục.
  if (!own.length) return land.find((s) => s.name === WIDER_SYMBOL[landUse])?.name ?? null;
  return own.find((s) => s.name === preferred)?.name ?? own[0].name;
}

/** The land use label a Phụ lục I symbol name stands for (the inverse of appendixName); null = not a symbol name. */
export function landUseOfAppendixName(name: string): string | null {
  return TT16_SYMBOLS.find((s) => isLandSymbol(s) && s.name === name)?.landUse ?? null;
}
