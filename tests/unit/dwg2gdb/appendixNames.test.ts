// phanLoai of the land named after the symbols of Phụ lục I.
import { describe, expect, it } from 'vitest';
import { appendixNames } from '@/lib/dwg2gdb/features';
import { TT16_SYMBOLS } from '@/lib/dwg2gdb/tt16Symbols';

describe('appendixNames across the two databases', () => {
  it('a survey without a coloured hatch is named in the Mục of the plan', () => {
    const symbol = TT16_SYMBOLS.find((s) => s.section === 7 && s.kind === 'A')!;
    const cls = (db: string, styles: object[], phanLoai: string) => ({ db, cls: 'ChucNangSuDungDat_A', styles, features: [{ phanLoai, ghiChu: null }] });
    const ht = cls('HienTrang', [{ phanLoai: 'Đất nghĩa trang, nhà tang lễ' }], 'Đất nghĩa trang, nhà tang lễ');
    const qh = cls('QuyHoach', [{ phanLoai: symbol.landUse, symbol }], symbol.landUse!);
    appendixNames([ht, qh] as never);
    expect(ht.features[0].phanLoai).toBe('Đất nghĩa trang, nghĩa địa');
  });
});
