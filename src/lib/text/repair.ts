// Repairs Vietnamese text already stored as Unicode (attribute values of a geodatabase) that still carries a font
// encoding error — what hosoquyhoach.gis.vn reports as "lỗi bảng mã font (TCVN3)":
//  - a whole value left in TCVN3 / VNI (only 8-bit characters, and decoding gives real Vietnamese);
//  - a VNI tone typed after a consonant and left over ("NHÀ LÒNG CHƠ PHƯƠNG THẠNHÏ"): Ø/Û/Ï are no Vietnamese letters,
//    so after a letter they are a tone — dropped when the syllable already has one, otherwise put on its last vowel
//    (the same rule as vniToUnicode). Ù and Õ are left alone: CHÙA, VÕ are Vietnamese.
import { hasWideChars, scoreContent } from './detect';
import { tcvn3ToUnicode } from './tcvn3';
import { vniToUnicode } from './vni';

const TONE: Record<string, string> = { ø: '̀', û: '̉', ï: '̣' };
const TONE_MARKS = /[̣̀́̃̉]/;
const VOWEL = /[aeiouy]/i;
const LETTER = /\p{L}/u;
/** A Vietnamese letter outside ASCII: decoding gave Vietnamese, not just other Latin-1 letters. */
const VIETNAMESE = /[ăâđêôơưĂÂĐÊÔƠỰ̀́̃̉]/;

function strayTones(s: string): string {
  const out: string[] = [];
  for (const ch of s) {
    const tone = TONE[ch.toLowerCase()];
    if (!tone || !out.length || !LETTER.test(out[out.length - 1])) {
      out.push(ch);
      continue;
    }
    let i = out.length - 1;
    let vowel = -1;
    let toned = false;
    for (; i >= 0 && LETTER.test(out[i]); i--) {
      const d = out[i].normalize('NFD');
      if (TONE_MARKS.test(d)) toned = true;
      if (vowel < 0 && VOWEL.test(d[0])) vowel = i;
    }
    if (toned) continue;
    if (vowel < 0) {
      out.push(ch);
      continue;
    }
    out[vowel] = (out[vowel].normalize('NFD') + tone).normalize('NFC');
  }
  return out.join('');
}

/** The value with its font error repaired (NFC); the same string when nothing is wrong. */
export function repairVietnamese(value: string): string {
  // TCVN3 / VNI and the stray tones all use Latin-1 letters (U+0080–U+00FF): anything else is fine (and fast).
  if (!value || !/[-ÿ]/.test(value)) return value;
  if (!hasWideChars(value)) {
    const best = scoreContent(value).best;
    const decoded = best === 'vni' ? vniToUnicode(value) : best === 'tcvn3' ? tcvn3ToUnicode(value) : null;
    if (decoded && VIETNAMESE.test(decoded.normalize('NFD'))) return decoded.normalize('NFC');
  }
  const fixed = strayTones(value.normalize('NFC')).normalize('NFC');
  return fixed === value.normalize('NFC') ? value : fixed;
}

/** True when the value has a font encoding error (repairVietnamese changes it). */
export const hasFontError = (value: string): boolean => !!value && repairVietnamese(value) !== value;
