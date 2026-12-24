// Name, description and ExtendedData of a Placemark → the attributes shown when the object is clicked. The file may come from
// anyone: everything becomes plain text, in a bounded amount.
import type { XmlNode } from './xml';
import { decodeEntities } from './xml';

const MAX_FIELDS = 60;
const MAX_VALUE = 1000;
/** Fields that hold the name of the object (our own export writes the name from them). */
export const NAME_FIELDS = ['tenDoiTuong', 'tenDuong', 'phanLoai'];

const clean = (s: string): string => s.normalize('NFC').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_VALUE);
const plain = (html: string): string =>
  clean(
    decodeEntities(
      html
        .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)\s*>/gi, '\n')
        .replace(/<\/t[dh]\s*>/gi, ' ')
        .replace(/<[^>]*>/g, ' '),
    ),
  );
const childText = (n: XmlNode, name: string) => n.children.find((c) => c.name === name)?.text ?? '';

export function placemarkAttributes(pm: XmlNode, name: string): [string, string][] | undefined {
  const fields: [string, string][] = [];
  const put = (k: string, v: string) => {
    if (k && v && fields.length < MAX_FIELDS) fields.push([clean(k).slice(0, 80), v]);
  };
  for (const ext of pm.children)
    if (ext.name === 'ExtendedData')
      for (const c of ext.children) {
        if (c.name === 'Data') put(c.attrs?.name ?? '', plain(childText(c, 'value')));
        else if (c.name === 'SchemaData') for (const s of c.children) if (s.name === 'SimpleData') put(s.attrs?.name ?? '', plain(s.text));
      }
  const out: [string, string][] = [];
  // A name our own export took from a field is that field, not one more.
  if (name && !fields.some(([k, v]) => NAME_FIELDS.includes(k) && v === clean(name))) out.push(['Tên', clean(name)]);
  out.push(...fields);
  const about = plain(childText(pm, 'description'));
  if (about && about.replace(/\s+/g, ' ') !== clean(name).replace(/\s+/g, ' ')) out.push(['Mô tả', about]);
  return out.length ? out : undefined;
}
