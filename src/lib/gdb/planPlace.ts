// "Địa điểm quy hoạch" (field diaDiem of RanhGioiQuyHoach_A): hosoquyhoach.gis.vn requires it filled in. It is what
// the dossier itself says — the commune / ward of the plan and its province — never a guess: without a unit it stays
// empty and the checker asks for it.
import type { SubmissionReport } from './check';
import { PROVINCE_CODES } from './tt16';

/** Class and field that hold the place of a plan, with the name of the field in the older template. */
export const PLACE_CLASS = 'RanhGioiQuyHoach_A';
export const PLACE_FIELD = 'diaDiem';
export const PLACE_FIELD_OLD = 'diaDiemQH';

/** The cities run directly by the central government (the other codes of PROVINCE_CODES are "tỉnh"). */
const CITIES = new Set(['01', '31', '46', '48', '79', '92']);

/** "XÃ BÌNH PHÚ" → "xã Bình Phú". */
export function unitName(unit: string): string {
  const words = unit.replace(/\s+/g, ' ').trim().normalize('NFC').toLocaleLowerCase('vi').split(' ');
  const two = (words[0] === 'thị' && words[1] === 'trấn') || (words[0] === 'đặc' && words[1] === 'khu');
  const prefix = two ? 2 : words[0] === 'xã' || words[0] === 'phường' ? 1 : 0;
  return words.map((w, i) => (i < prefix ? w : w.charAt(0).toLocaleUpperCase('vi') + w.slice(1))).join(' ');
}

const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase('vi') + s.slice(1);

/** "XÃ NGŨ LẠC" + "86" → "Xã Ngũ Lạc, tỉnh Vĩnh Long"; null without a unit. */
export function placeName(unit: string | null | undefined, provinceCode: string | null | undefined): string | null {
  if (!unit?.trim()) return null;
  const province = provinceCode ? PROVINCE_CODES[provinceCode] : undefined;
  const tail = province ? `, ${CITIES.has(provinceCode!) ? `thành phố ${province.replace(/^TP\.\s*/, '')}` : `tỉnh ${province}`}` : '';
  return `${upperFirst(unitName(unit))}${tail}`.slice(0, 250);
}

/** The place an uploaded HoSoGIS states: diaDiem / diaDiemQH of its boundary, else the unit in its tenDoAn / tenDoiTuong. */
export function placeFromReport(rep: Pick<SubmissionReport, 'gdbs'>, provinceCode: string | null): string | null {
  const values = (field: string): string[] =>
    rep.gdbs
      .flatMap((g) => [...g.datasets.flatMap((d) => d.classes), ...g.rootClasses])
      .filter((c) => (c.actualName ?? c.name).toLowerCase() === PLACE_CLASS.toLowerCase() && c.sample)
      .flatMap((c) => {
        const i = c.sample!.columns.findIndex((x) => x.name.toLowerCase() === field.toLowerCase());
        return i < 0 ? [] : c.sample!.rows.map((r) => String(r[i] ?? '').trim()).filter(Boolean);
      });
  for (const f of [PLACE_FIELD, PLACE_FIELD_OLD]) {
    const v = values(f)[0];
    if (v) return v;
  }
  for (const f of ['tenDoAn', 'tenDoiTuong'])
    for (const v of values(f)) {
      const m = /(?:^|[\s,])((?:xã|phường|thị trấn|đặc khu)\s+[^,;()–-]+?)(?=\s*(?:[,;()–-]|\s(?:huyện|tỉnh|thành phố|đến năm|giai đoạn)\s|$))/iu.exec(v.normalize('NFC'));
      if (m) return placeName(m[1], provinceCode);
    }
  return null;
}
