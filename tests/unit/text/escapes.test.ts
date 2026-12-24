// Files saved as AutoCAD 2000/2004/R12: what the 8-bit codepage lacks is written "\U+1EA4", in TEXT too.
import { describe, expect, it } from 'vitest';
import { makeByteStringEncoder } from '@/lib/cad/dwg/convert';
import { parseDxfBuffer } from '@/lib/cad/dxf';
import { decodeCadText } from '@/lib/text';
import { toVni } from './encoders';

const PHRASES = [
  'XÃ NHỊ LONG', 'ĐẤT Ở', 'Rạch Cái Cá', 'PHÒNG KHÁM', 'Hòa Bình', 'Ý Yên', 'Bãi rác', 'Mì', 'ẤP TRÀ SẤT', 'ĐƯỜNG TỈNH 914',
  'Trạm biến áp 110kV', 'TỈNH VĨNH LONG', 'Nghĩa trang', 'CHÙA GIÁC LINH', 'Trường tiểu học', 'Đất trồng lúa', 'VÕ VĂN KIỆT', 'Kênh Xáng',
];
/** The 8-bit string AutoCAD writes: cp1258 bytes, `\U+XXXX` for the rest. */
const save1258 = makeByteStringEncoder('windows-1258')!;
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

describe('\\U+XXXX in 8-bit files', () => {
  it.each(PHRASES)('%s', (t) => {
    for (const isMText of [false, true]) {
      const raw = save1258(t);
      expect([...raw].every((c) => c.charCodeAt(0) < 0x100)).toBe(true);
      expect(decodeCadText({ raw: bytes(raw), codepage: 'ANSI_1258', isMText }).text).toBe(t);
    }
  });

  it('a VNI string whose letters cp1258 lacks stays VNI', () => {
    for (const t of ['P. THỚI BÌNH', 'NHÀ VĂN HÓA', 'ĐẤT TRƯỜNG MẦM NON', 'ẤP PHÚ THỌ 1']) {
      const raw = save1258(toVni(t));
      expect(decodeCadText({ raw: bytes(raw), codepage: 'ANSI_1258', isMText: false }).text).toBe(t);
    }
  });

  it('an escape in a Unicode file, an escaped backslash and a plain code', () => {
    const read = (raw: string, isMText = false) => decodeCadText({ raw, isMText }).text;
    expect(read('\\U+0110\\U+1EA4T L\\U+00DAA')).toBe('ĐẤT LÚA');
    expect(read('A\\\\U+0041', true)).toBe('A\\U+0041');
    expect(read('%%c140 \\U+1ED0NG')).toBe('Ø140 ỐNG');
  });

  it('reads texts and layer names of a 2000 DXF', async () => {
    const l = save1258('ĐẤT Ở');
    const dxf = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '9', '$DWGCODEPAGE', '3', 'ANSI_1258', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
      '0', 'TEXT', '8', l, '10', '1', '20', '2', '30', '0', '40', '5', '1', save1258('XÃ NHỊ LONG'), '0', 'ENDSEC', '0', 'EOF'].join('\r\n');
    const doc = await parseDxfBuffer(bytes(dxf).buffer as ArrayBuffer);
    expect(doc.entities.map((e) => (e.kind === 'text' ? [e.text, e.layer] : null))).toEqual([['XÃ NHỊ LONG', 'ĐẤT Ở']]);
  });
});
