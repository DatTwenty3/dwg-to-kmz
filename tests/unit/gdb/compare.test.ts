// The before → after table of "Chuẩn hóa TT16" (survey GDB-05, TOPO-05).
import { describe, expect, it } from 'vitest';
import type { GdbCatalog, GdbClass } from '@/lib/gdb/catalog';
import { compareGdbs } from '@/lib/gdb/compare';

const cls = (name: string, rows: Record<string, unknown>[]): GdbClass =>
  ({
    name,
    geom: name.endsWith('_A') ? 'A' : 'L',
    fields: [{ name: 'OBJECTID', type: 'objectid' }, { name: 'phanLoai', type: 'string' }],
    rowCount: rows.length,
    *features() {
      for (const row of rows) yield { row, shape: null };
    },
  }) as unknown as GdbClass;
const cat = (...classes: GdbClass[]) => ({ classes }) as unknown as GdbCatalog;

describe('compareGdbs', () => {
  it('pairs a renamed land use with its old label, and shows what went missing', () => {
    const before = cat(
      cls('ChucNangSuDungDat_A', [
        { OBJECTID: 1, phanLoai: 'DAT LUA', Shape_Area: 500_000 },
        { OBJECTID: 2, phanLoai: 'Đất ở', Shape_Area: 840_000 },
        { OBJECTID: 3, phanLoai: 'Đất ở', Shape_Area: 100_000 },
      ]),
      cls('MangLuoiCapNuoc_L', [{ OBJECTID: 1, phanLoai: 'Ống', Shape_Length: 1000 }]),
    );
    const after = cat(
      cls('ChucNangSuDungDat_A', [
        { OBJECTID: 1, phanLoai: 'Đất trồng lúa', Shape_Area: 500_000 },
        { OBJECTID: 3, phanLoai: 'Đất ở', Shape_Area: 100_000 },
        { OBJECTID: 4, phanLoai: 'Đất giao thông', Shape_Area: 20_000 },
      ]),
      cls('MangLuoiCapNuoc_L', [{ OBJECTID: 1, phanLoai: 'Ống', Shape_Length: 1000 }]),
    );
    const r = compareGdbs([{ db: 'QuyHoach', before, after }]);
    expect(r.land).toEqual([
      { db: 'QuyHoach', kind: 'Đất ở', was: null, before: 94, after: 10 },
      { db: 'QuyHoach', kind: 'Đất giao thông', was: null, before: 0, after: 2 },
    ]);
    expect(r.classes).toHaveLength(1);
    expect(r.classes[0]).toMatchObject({ cls: 'ChucNangSuDungDat_A', sizeBefore: 144, sizeAfter: 62 });
  });
  it('says nothing when nothing changed', () => {
    const c = cat(cls('ChucNangSuDungDat_A', [{ OBJECTID: 1, phanLoai: 'Đất ở', Shape_Area: 1000 }]));
    expect(compareGdbs([{ db: 'QuyHoach', before: c, after: c }])).toEqual({ classes: [], land: [] });
  });
});
