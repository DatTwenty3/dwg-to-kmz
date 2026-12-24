// Writing the extracted features: one GeoJSON per class → ogr2ogr into <CSDL>.gdb (stage 1, only the classes
// with data, the three free fields), then the stage-1 geodatabases go through "Chuẩn hóa TT16"
// (src/lib/gdb/normalize.ts) which adds every required group / class, the two codes and maDoiTuong — so the
// result follows exactly the same rules as a normalised upload.
import type { NormalizePlan, NormalizeStep } from '@/lib/gdb/normalize';
import { PLACE_CLASS, PLACE_FIELD, placeName, unitName } from '@/lib/gdb/planPlace';
import { domainCode, schemaClass } from '@/lib/gdb/tt16Schema';
import type { ClassData, GeoJsonGeometry, GisFeature } from './features';
import { LAND_USE_M1 } from './suggest';
import { landUseOfAppendixName } from './tt16Symbols';

/** Level of an administrative unit for the LoaiTenDVHC domain (1 tỉnh, 2 huyện, 3 xã); ấp/khu phố have none. */
function adminLevel(kind: string | null): string | null {
  const k = (kind ?? '').toLowerCase();
  if (/^(tỉnh|thành phố trực thuộc trung ương)$/.test(k)) return '1';
  if (/^(huyện|quận|thị xã|thành phố)$/.test(k)) return '2';
  if (/^(xã|phường|thị trấn|đặc khu)$/.test(k)) return '3';
  return null;
}

function lineLength(g: GeoJsonGeometry): number {
  if (g.type !== 'MultiLineString') return 0;
  let len = 0;
  for (const line of g.coordinates) for (let i = 1; i < line.length; i++) len += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return len;
}

/**
 * Template attributes the drawing gives (tt16Schema.ts): the code of every coded value domain field whose value list
 * names the phanLoai ("Đất ở" → chucNangSuDungDatMuc1 52, "Trung thế" → capDienThe 2), chieuDai of lines,
 * loaiTenDVHC of administrative units. dienTich, trangThaiQuyHoach and the codes are filled by the normalisation.
 */
export function templateAttributes(c: Pick<ClassData, 'db' | 'cls' | 'geom'>, f: GisFeature): Record<string, string | number> {
  const spec = schemaClass(c.db, c.cls);
  const out: Record<string, string | number> = {};
  if (!spec) return out;
  for (const field of spec.fields) {
    if (field.name === 'loaiTenDVHC') {
      const level = adminLevel(f.phanLoai);
      if (level) out[field.name] = level;
    } else if (field.name.toLowerCase() === 'chieudai' && c.geom === 'L') {
      // HienTrang writes "ChieuDai" for bridges, the other classes "chieuDai".
      out[field.name] = Math.round(lineLength(f.geometry) * 100) / 100;
    } else if (field.domain && f.phanLoai) {
      // phanLoai of a land-use area is the Phụ lục I symbol name (features.ts appendixNames); the domain needs its label.
      const land = f.landUse ?? landUseOfAppendixName(f.phanLoai) ?? f.phanLoai;
      const label = field.domain === 'ChucNangSuDungDatM1' ? (LAND_USE_M1[land] ?? land) : f.phanLoai;
      const code = domainCode(c.db, field.domain, label);
      if (code !== null) out[field.name] = code;
    }
  }
  return out;
}

/**
 * tenDoiTuong of a feature the drawing gives no name for. hosoquyhoach.gis.vn reports an empty tenDoiTuong as an error
 * (a required field), so it gets the name of what it is: its phanLoai ("Đất trồng lúa", "Đường dây 22 kV"), the
 * planning boundary the plan's unit ("Ranh giới quy hoạch xã Bình Phú"), otherwise the class alias. A generic name —
 * the QGIS project does not label these (qgis.ts).
 */
export function defaultTenDoiTuong(c: Pick<ClassData, 'db' | 'cls'>, f: Pick<GisFeature, 'phanLoai'>, planUnit?: string | null): string {
  const name =
    c.cls === 'RanhGioiQuyHoach_A' && planUnit
      ? `Ranh giới quy hoạch ${unitName(planUnit)}`
      : f.phanLoai?.trim() || schemaClass(c.db, c.cls)?.alias || c.cls.replace(/_[APL]$/, '');
  return name.slice(0, 100);
}

export interface Stage1Options {
  /** Unit of the plan ("XÃ BÌNH PHÚ", planUnitFromTitle) — names the planning boundary. */
  planUnit?: string | null;
  /** 2-digit code of its province, and the place of the plan ("Xã Ngũ Lạc, tỉnh Vĩnh Long") when the user entered it. */
  provinceCode?: string | null;
  diaDiem?: string | null;
  /** Title of the plan as its title block writes it ("QUY HOẠCH CHUNG XÃ NGŨ LẠC…"): tenDoAn of the boundary. */
  title?: string | null;
}

/** GeoJSON text of a class (coordinates in VN-2000 metres; the CRS is assigned with -a_srs). */
export function classGeoJson(c: ClassData, o: Stage1Options = {}): string {
  // Required in the planning boundary; what the dossier says (title block + province), left empty when it does not.
  const place = c.cls === PLACE_CLASS ? (o.diaDiem?.trim() ?? placeName(o.planUnit, o.provinceCode)) : null;
  return JSON.stringify({
    type: 'FeatureCollection',
    features: c.features.map((f, i) => ({
      type: 'Feature',
      id: i + 1,
      properties: {
        tenDoiTuong: f.tenDoiTuong?.trim() ? f.tenDoiTuong : defaultTenDoiTuong(c, f, o.planUnit),
        phanLoai: f.phanLoai ?? '',
        ghiChu: f.ghiChu ?? '',
        ...(place ? { [PLACE_FIELD]: place } : {}),
        ...(c.cls === PLACE_CLASS && o.title?.trim() ? { tenDoAn: o.title.trim().replace(/\s+/g, ' ').slice(0, 250) } : {}),
        ...templateAttributes(c, f),
        ...f.attrs,
      },
      geometry: f.geometry,
    })),
  });
}

const NLT = { A: 'MULTIPOLYGON', L: 'MULTILINESTRING', P: 'POINT' } as const;

export interface Stage1Input {
  /** Dataset key = file name without ".geojson". */
  key: string;
  fileName: string;
  json: string;
}

export interface Stage1Plan extends NormalizePlan {
  inputs: Stage1Input[];
}

export function planStage1(classes: ClassData[], wkt: string, o: Stage1Options = {}): Stage1Plan {
  const steps: NormalizeStep[] = [];
  const inputs: Stage1Input[] = [];
  const started = new Set<string>();
  const sorted = [...classes].sort((a, b) => a.db.localeCompare(b.db) || a.dataset.localeCompare(b.dataset) || a.cls.localeCompare(b.cls));
  sorted.forEach((c, i) => {
    const key = `c${i}`;
    inputs.push({ key, fileName: `${key}.geojson`, json: classGeoJson(c, o) });
    const args = [
      '-f',
      'OpenFileGDB',
      ...(started.has(c.db) ? ['-update'] : []),
      '-a_srs',
      wkt,
      '-nln',
      c.cls,
      '-nlt',
      NLT[c.geom],
      '-lco',
      `FEATURE_DATASET=${c.dataset}`,
    ];
    started.add(c.db);
    steps.push({ out: c.db, source: key, args, label: `${c.dataset} / ${c.cls}`, features: c.features.length });
  });
  return { steps, inputs, outputs: [...started], notes: [], schemas: [], unreadable: [] };
}
