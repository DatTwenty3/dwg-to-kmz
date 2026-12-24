// Guess the province of a drawing from its own text (title blocks usually name it, e.g.
// "TP. CẦN THƠ", "QUẬN NINH KIỀU"). Without a province every VN-2000 central meridian lands
// inside *some* province and auto-detection cannot choose; with it, suggestCrs ranks correctly.
import type { CadDocument } from '@/lib/cad/types';
import { fitsProvince, foldVietnamese, PROVINCES } from '@/lib/geo';

export interface ProvinceGuess {
  id: string;
  name: string;
  /** Number of text entities mentioning it. */
  hits: number;
}

/** Province names/aliases (folded, ≥ 4 chars) → province id. Exported for tests. */
export function provinceKeywords(): { id: string; name: string; words: string[] }[] {
  return PROVINCES.map((p) => {
    const words = [p.name, ...p.aliases]
      .map(foldVietnamese)
      .filter((w) => w.length >= 4);
    return { id: p.id, name: p.name, words: [...new Set(words)] };
  });
}

/**
 * Province the texts name, checked against the place: "ẤP NINH BÌNH" and "ẤP HÒA BÌNH" are hamlets of Vĩnh Long, and
 * no meridian of those provinces puts the drawing there. "TỈNH X" / "THÀNH PHỐ X" comes before a bare name.
 */
export function guessProvinceFromText(doc: CadDocument): ProvinceGuess | null {
  const keys = provinceKeywords();
  const hits = new Map<string, number>();
  const named = new Map<string, number>();
  const towards = new Map<string, number>();
  const seen = new Set<string>();
  for (const e of doc.entities) {
    const texts = e.kind === 'text' ? [e.text] : e.kind === 'table' ? e.cells.map((c) => c.text) : [];
    for (const t of texts) {
      if (t.length < 4 || seen.has(t)) continue;
      seen.add(t);
      // foldVietnamese drops a leading "tỉnh": a dummy first word keeps it.
      const folded = ` ${foldVietnamese(`x ${t}`)} `;
      for (const k of keys) {
        const w = k.words.find((x) => folded.includes(` ${x} `));
        if (!w) continue;
        // "ĐI TP CẦN THƠ" at the end of a road: where the road goes, not where the drawing is — the last resort.
        if (folded.includes(` di ${w} `) || / di (tinh|thanh pho|tp|phuong|xa) /.test(folded)) {
          towards.set(k.id, (towards.get(k.id) ?? 0) + 1);
          continue;
        }
        hits.set(k.id, (hits.get(k.id) ?? 0) + 1);
        if (k.words.some((x) => new RegExp(` (tinh|thanh pho|tp) ${x} `).test(folded))) named.set(k.id, (named.get(k.id) ?? 0) + 1);
      }
    }
  }
  const ranked = (votes: Map<string, number>): ProvinceGuess[] =>
    keys.flatMap((k) => (votes.has(k.id) ? [{ id: k.id, name: k.name, hits: (hits.get(k.id) ?? 0) + (towards.get(k.id) ?? 0) }] : [])).sort((a, b) => votes.get(b.id)! - votes.get(a.id)!);
  const outright = ranked(named);
  return (
    outright.find((g) => fitsProvince(doc, g.id, true)) ??
    ranked(hits).find((g) => fitsProvince(doc, g.id)) ??
    ranked(towards).find((g) => fitsProvince(doc, g.id)) ??
    // The title block says so but no meridian agrees (local coordinates, a drawing off its place): still what it says.
    outright[0] ??
    null
  );
}
