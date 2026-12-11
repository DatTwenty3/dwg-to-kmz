// The template hosoquyhoach.gis.vn checks against is newer than the Vĩnh Long one (Ngũ Lạc, 12/2026): diaDiem of the
// planning boundary (was diaDiemQH) is required, ChucNangSuDungDat_A of QuyHoach has kyHieuOQH, and "Đất trồng cây lâu
// năm" is not a name of Phụ lục I.
import { describe, expect, it } from 'vitest';
import { catalogCheck, landSectionOf } from '@/lib/dwg2gdb/infraNames';
import { appendixNames, type ClassData } from '@/lib/dwg2gdb/features';
import { classGeoJson, planStage1, templateAttributes } from '@/lib/dwg2gdb/plan';
import { cellProblem, checkGdb, type SubmissionReport } from '@/lib/gdb/check';
import type { GdbCatalog, GdbClass } from '@/lib/gdb/catalog';
import type { GdbValue } from '@/lib/gdb/filegdb';
import { planNormalization } from '@/lib/gdb/normalize';
import { placeFromReport, placeName, unitName } from '@/lib/gdb/planPlace';
import { schemaClass } from '@/lib/gdb/tt16Schema';

const square = { type: 'MultiPolygon' as const, coordinates: [[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]] };
const names = (db: string, cls: string) => schemaClass(db, cls)!.fields.map((f) => f.name);

/** A table as read from a geodatabase: text fields of 250 characters. */
function table(name: string, dataset: string, rows: Record<string, GdbValue>[], drop: string[] = []): GdbClass {
  const cols = [...new Set(['maThongTinQH', 'maHoSoQH', 'maDoiTuong', 'tenDoiTuong', 'phanLoai', 'ghiChu', ...rows.flatMap((r) => Object.keys(r))])].filter((c) => !drop.includes(c));
  return {
    name, path: `\\${dataset}\\${name}`, dataset, alias: name, shapeType: 'esriGeometryPolygon', geom: 'A', srName: null, wkt: '', extent: null, rowCount: rows.length,
    fields: cols.map((c) => ({ name: c, alias: c, type: 'string' as const, length: schemaClass('QuyHoach', name)?.fields.find((f) => f.name === c)?.length ?? 250, nullable: true })),
    rows: () => rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])))[Symbol.iterator](),
  } as unknown as GdbClass;
}
const check = (...classes: GdbClass[]) => {
  const cat: GdbCatalog = { datasets: [...new Set(classes.map((c) => c.dataset!))], classes, tables: [] };
  return checkGdb({ name: 'QuyHoach.gdb', dir: 'QuyHoach.gdb' }, cat);
};
const find = (r: ReturnType<typeof check>, cls: string) => r.datasets.flatMap((d) => d.classes).find((c) => c.name === cls)!;

describe('the newer template', () => {
  it('names the place of the plan diaDiem in both geodatabases and has kyHieuOQH in QuyHoach only', () => {
    for (const db of ['HienTrang', 'QuyHoach']) {
      expect(names(db, 'RanhGioiQuyHoach_A')).toContain('diaDiem');
      expect(names(db, 'RanhGioiQuyHoach_A')).not.toContain('diaDiemQH');
    }
    expect(schemaClass('QuyHoach', 'ChucNangSuDungDat_A')!.fields.find((f) => f.name === 'kyHieuOQH')).toMatchObject({ type: 'string', length: 50 });
    expect(names('HienTrang', 'ChucNangSuDungDat_A')).not.toContain('kyHieuOQH');
  });
});

describe('place of the plan', () => {
  it('is the unit of the title block and the province', () => {
    expect(placeName('XÃ NGŨ LẠC', '86')).toBe('Xã Ngũ Lạc, tỉnh Vĩnh Long');
    expect(placeName('PHƯỜNG NINH KIỀU', '92')).toBe('Phường Ninh Kiều, thành phố Cần Thơ');
    expect(placeName('phường Sài Gòn', '79')).toBe('Phường Sài Gòn, thành phố Hồ Chí Minh');
    expect(placeName('XÃ NGŨ LẠC', null)).toBe('Xã Ngũ Lạc');
    expect(placeName(null, '86')).toBeNull();
    expect(unitName('ĐẶC KHU PHÚ QUỐC')).toBe('đặc khu Phú Quốc');
    expect(unitName('THỊ TRẤN CÀNG LONG')).toBe('thị trấn Càng Long');
  });

  it('is read from an uploaded dossier: its own field, the old one, the name of the plan', () => {
    const rep = (row: Record<string, GdbValue>) => ({ gdbs: [check(table('RanhGioiQuyHoach_A', 'ViTriRanhGioi', [row]))] }) as unknown as SubmissionReport;
    expect(placeFromReport(rep({ diaDiem: 'Xã A, tỉnh B' }), '86')).toBe('Xã A, tỉnh B');
    expect(placeFromReport(rep({ diaDiem: '', diaDiemQH: 'Xã C' }), '86')).toBe('Xã C');
    expect(placeFromReport(rep({ tenDoiTuong: 'Ranh giới quy hoạch xã Ngũ Lạc' }), '86')).toBe('Xã Ngũ Lạc, tỉnh Vĩnh Long');
    expect(placeFromReport(rep({ tenDoAn: 'Quy hoạch chung xã Nhị Long, tỉnh Vĩnh Long đến năm 2050' }), '86')).toBe('Xã Nhị Long, tỉnh Vĩnh Long');
    expect(placeFromReport(rep({ tenDoiTuong: 'Ranh giới lập quy hoạch' }), '86')).toBeNull();
  });

  it('is written with the planning boundary, and only there', () => {
    const cls = (name: string): ClassData => ({ target: `QuyHoach/ViTriRanhGioi/${name}` as ClassData['target'], db: 'QuyHoach', dataset: 'ViTriRanhGioi', cls: name, geom: 'A', features: [{ geometry: square, tenDoiTuong: null, phanLoai: 'Ranh', ghiChu: null }], styles: [] });
    const props = (c: ClassData, o: Parameters<typeof classGeoJson>[1]) => JSON.parse(classGeoJson(c, o)).features[0].properties;
    expect(props(cls('RanhGioiQuyHoach_A'), { planUnit: 'XÃ NGŨ LẠC', provinceCode: '86' }).diaDiem).toBe('Xã Ngũ Lạc, tỉnh Vĩnh Long');
    expect(props(cls('RanhGioiQuyHoach_A'), { planUnit: 'XÃ NGŨ LẠC', provinceCode: '86', diaDiem: 'Xã khác' }).diaDiem).toBe('Xã khác');
    // Cleared by the user: left empty.
    expect(props(cls('RanhGioiQuyHoach_A'), { planUnit: 'XÃ NGŨ LẠC', provinceCode: '86', diaDiem: '' })).not.toHaveProperty('diaDiem');
    expect(props(cls('RanhGioiQuyHoach_A'), {})).not.toHaveProperty('diaDiem');
    expect(props(cls('ChucNangSuDungDat_A'), { planUnit: 'XÃ NGŨ LẠC', provinceCode: '86' })).not.toHaveProperty('diaDiem');
    expect(planStage1([cls('RanhGioiQuyHoach_A')], 'WKT', { planUnit: 'XÃ NGŨ LẠC', provinceCode: '86' }).inputs[0].json).toContain('Xã Ngũ Lạc, tỉnh Vĩnh Long');
  });
});

describe('/kiem-tra', () => {
  const state = (row: Record<string, GdbValue>) => find(check(table('RanhGioiQuyHoach_A', 'ViTriRanhGioi', [{ tenDoiTuong: 'Ranh', ...row }])), 'RanhGioiQuyHoach_A');
  const place = (row: Record<string, GdbValue>) => state(row).fields.find((f) => f.name === 'diaDiem')!;
  it('asks for diaDiem: missing, under its old name, empty', () => {
    expect(place({})).toMatchObject({ status: 'missing', issues: [{ level: 'error', text: 'Thiếu trường bắt buộc (TEXT 250)' }] });
    const old = place({ diaDiemQH: 'Xã A' });
    expect(old).toMatchObject({ status: 'missing', issues: [{ level: 'error', text: expect.stringContaining('tên cũ "diaDiemQH"') }] });
    // The old name is said once, not also as a field too many.
    expect(state({ diaDiemQH: 'Xã A' }).extraFields).toEqual([]);
    expect(place({ diaDiem: '' }).issues[0]).toMatchObject({ level: 'error', text: 'Chưa nhập — 1/1 đối tượng' });
    expect(place({ diaDiem: 'Xã A' }).status).toBe('ok');
    // Both: the old one is a field too many.
    expect(state({ diaDiem: 'Xã A', diaDiemQH: 'Xã A' }).extraFields).toEqual(['diaDiemQH']);
    expect(state({}).status).toBe('error');
  });

  it('marks the empty cell, in this class only', () => {
    expect(cellProblem('diaDiem', '', { oid: 1, ma: '', className: 'RanhGioiQuyHoach_A' })).toBe('Chưa nhập');
    expect(cellProblem('diaDiem', '', { oid: 1, ma: '', className: 'DuAnLienQuan_A' })).toBeNull();
  });

  it('warns about a land class without kyHieuOQH; the land uses the site accepts are not reported', () => {
    const c = find(check(table('ChucNangSuDungDat_A', 'QuyHoachSuDungDat', [{ tenDoiTuong: 'x', phanLoai: 'Đất giao thông' }])), 'ChucNangSuDungDat_A');
    expect(c.issues.find((i) => /trường theo mẫu/.test(i.text))?.example).toContain('kyHieuOQH');
    expect(c.fields.flatMap((f) => f.issues).filter((i) => /Phụ lục I/.test(i.text))).toEqual([]);
    // Any other length than the template's is reported, as the site does.
    const len = (n: number) => {
      const t = table('ChucNangSuDungDat_A', 'QuyHoachSuDungDat', [{ tenDoiTuong: 'x', kyHieuOQH: null }]);
      t.fields.find((f) => f.name === 'kyHieuOQH')!.length = n;
      return find(check(t), 'ChucNangSuDungDat_A').issues.filter((i) => i.field === 'kyHieuOQH').map((i) => i.text);
    };
    expect(len(50)).toEqual([]);
    expect(len(20)).toEqual(['Kiểu TEXT 20 — mẫu là TEXT 50']);
    expect(len(100)).toEqual(['Kiểu TEXT 100 — mẫu là TEXT 50']);
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất cây xanh chuyên dụng', null).ok).toBe(true);
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất giao thông', 7).ok).toBe(true);
    // A Mục that names it: renamed as the export does. Perennial crops do not decide the Mục of an urban plan.
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất giao thông', 2).to?.phanLoai).toBeTruthy();
    expect(landSectionOf(['Đất trồng cây lâu năm', 'Đất trồng cây lâu năm', 'Đất giao thông'])).not.toBe(7);
    expect(landSectionOf(['Đất trồng cây lâu năm'])).toBe(7);
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất trồng cây lâu năm', null).ok).toBe(false);
    expect(catalogCheck('ChucNangSuDungDat_A', 'Đất trồng cây lâu năm', 7).to?.phanLoai).toBe('Đất trồng trọt khác');
  });
});

describe('Chuẩn hóa TT16', () => {
  const select = (cls: GdbClass, diaDiem?: string) => {
    const plan = planNormalization([{ key: 's0', name: 'QuyHoach.gdb', database: 'QuyHoach', catalog: { datasets: [cls.dataset!], classes: [cls], tables: [] } }], {
      maHoSoQH: '86QHC1000001', maThongTinQH: '862611000001', createMissingDatabases: false, diaDiem,
    });
    const s = plan.steps.find((x) => x.source === 's0')!;
    return { sql: s.args[s.args.indexOf('-sql') + 1], notes: plan.notes };
  };
  it('reads the old field, else writes the place entered', () => {
    const old = select(table('RanhGioiQuyHoach_A', 'ViTriRanhGioi', [{ diaDiemQH: 'Xã A' }]), undefined);
    expect(old.sql).toContain('CAST("diaDiemQH" AS character(250)) AS diaDiem');
    expect(old.notes.join()).not.toMatch(/trường dư/);
    // What the dialog sends (pre-filled with the source's value, maybe corrected) wins.
    expect(select(table('RanhGioiQuyHoach_A', 'ViTriRanhGioi', [{ diaDiem: 'Xã A' }]), 'Xã B').sql).toContain("CAST('Xã B' AS character(250)) AS diaDiem");
    expect(select(table('RanhGioiQuyHoach_A', 'ViTriRanhGioi', [{}]), "Xã D'Ran, tỉnh Lâm Đồng").sql).toContain("CAST('Xã D''Ran, tỉnh Lâm Đồng' AS character(250)) AS diaDiem");
    expect(select(table('RanhGioiQuyHoach_A', 'ViTriRanhGioi', [{}])).sql).not.toContain('diaDiem');
    expect(select(table('ChucNangSuDungDat_A', 'QuyHoachSuDungDat', [{}]), 'Xã B').sql).not.toContain('diaDiem');
  });
});

describe('Đất trồng cây lâu năm', () => {
  it('becomes the wider symbol of Mục 7, its label kept in ghiChu and its code unchanged', () => {
    const land = (phanLoai: string, ghiChu: string | null = null) => ({ geometry: square, tenDoiTuong: null, phanLoai, ghiChu });
    const symbol = { section: 7, aci: 94, layer: null, name: 'Đất trồng trọt khác' };
    const c: ClassData = {
      target: 'QuyHoach/QuyHoachSuDungDat/ChucNangSuDungDat_A' as ClassData['target'], db: 'QuyHoach', dataset: 'QuyHoachSuDungDat', cls: 'ChucNangSuDungDat_A', geom: 'A',
      features: [land('Đất trồng cây lâu năm'), land('Đất trồng cây hàng năm khác'), land('Đất trồng cây lâu năm', 'Nguồn')],
      styles: [
        { phanLoai: 'Đất trồng cây lâu năm', color: '#00ff00', hatch: null, count: 2 },
        { phanLoai: 'Đất trồng cây hàng năm khác', color: '#00ff00', hatch: null, symbol, count: 1 },
      ],
    };
    const code = templateAttributes(c, c.features[0]).chucNangSuDungDatMuc1;
    appendixNames([c]);
    expect(c.features.map((f) => f.phanLoai)).toEqual(Array(3).fill('Đất trồng trọt khác'));
    expect(c.features.map((f) => f.ghiChu)).toEqual(['Đất trồng cây lâu năm', null, 'Đất trồng cây lâu năm · Nguồn']);
    expect(code).toBeTruthy();
    expect(templateAttributes(c, c.features[0]).chucNangSuDungDatMuc1).toBe(code);
    // One category left, with the symbol whichever label had more areas.
    expect(c.styles).toMatchObject([{ phanLoai: 'Đất trồng trọt khác', symbol, count: 3 }]);
  });
});
