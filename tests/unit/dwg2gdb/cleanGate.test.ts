// Cổng kiểm tra trước khi bàn giao bản vẽ đã làm sạch (skill lam-sach-ban-ve-quy-hoach, bước 4): đọc lại thư mục sạch như web
// app /boc-tach sẽ đọc và so với thư mục gốc, từng lớp TT16. Bỏ qua nếu không có GATE_RAW / GATE_CLEAN.
//
//   GATE_RAW="dwg_to_gdb/<hồ sơ>" GATE_CLEAN="dwg_to_gdb_sach/<hồ sơ>" npx vitest run tests/unit/dwg2gdb/cleanGate.test.ts
//
// Bắt buộc không mất đối tượng (≥ 99 % số của bản gốc; nhãn phanLoai đổi được in ra để xem): giao thông, cầu, điện, nước, thoát nước, TTLL, ranh, tên ĐVHC. Không bắt buộc (do quyết
// định chuyên môn của người dùng: nền địa hình, cao độ): sử dụng đất, nhà, cao độ — chỉ in ra. Ngoài ra: không layer "chưa nhận
// ra", số chấm ranh và chữ biển số tuyến không ít hơn bản gốc.
//
// Chênh lệch **có chủ ý** (bản gốc phân loại sai và người làm sạch sửa lại: bờ ao đọc thành thoát nước mưa, cống thoát nước đọc
// thành cấp nước, nét suy biến một điểm…) ghi vào `<GATE_CLEAN>/chap-nhan-lech.json`: { "<lớp>": "lý do" }. Lớp đó in " ok" kèm lý
// do thay vì " !!", và lý do đi theo hồ sơ bàn giao. Không ghi khi chỉ muốn cổng im lặng — mỗi dòng phải là một quyết định.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDwg, parseDxf } from '@/lib/cad';
import { analyzeDrawings, buildFeatures, cadLayerData, cadSource, colorContexts, initialMapping, loadFolder } from '@/lib/dwg2gdb';
import { multiArea } from '@/lib/dwg2gdb/overlap';
import { WASM_DIR } from '../fixtures';

const RAW = process.env.GATE_RAW ?? '';
const CLEAN = process.env.GATE_CLEAN ?? '';
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

async function summarize(root: string) {
  const files = walk(root).filter((f) => /\.(dwg|dxf)$/i.test(f)).map((f, i) => ({
    id: `f${i}`, name: f.split(sep).pop()!, path: relative(root, f).split(sep).join('/'), size: statSync(f).size,
    read: async () => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; },
  }));
  const folder = await loadFolder(files, (f, data) => (/\.dxf$/i.test(f.name) ? parseDxf(data, { wasmBaseUrl: WASM_DIR }) : parseDwg(data, { wasmBaseUrl: WASM_DIR })));
  const a = analyzeDrawings(folder.drawings);
  const mapping = initialMapping(a, null);
  const used = a.drawings.filter((d) => d.included).map((d) => d.id);
  const inputs = folder.drawings.filter((p) => used.includes(p.id)).map((p) => ({ id: p.id, name: p.name, doc: p.doc, inside: a.inside.get(p.id)!, color: colorContexts(a).get(p.id), role: (a.drawings.find((x) => x.id === p.id) as unknown as { role: never }).role }));
  const built = buildFeatures(inputs, mapping, { boundary: a.boundary?.ring ?? null, sourceInGhiChu: false, planUnit: '' });
  const classes = new Map<string, { n: number; phanLoai: Map<string, number> }>();
  for (const c of built.classes) {
    const pl = new Map<string, number>();
    for (const f of c.features) pl.set(f.phanLoai ?? '', (pl.get(f.phanLoai ?? '') ?? 0) + 1);
    classes.set(c.target, { n: c.features.length, phanLoai: pl });
  }
  const data = cadLayerData(cadSource(inputs, mapping, a.boundary?.ring ?? null).doc);
  const pts = (JSON.parse(data.json.points ?? '{"features":[]}').features as { properties: { kt: number } }[]).filter((f) => f.properties.kt > 0).length;
  const txt = JSON.parse(data.json.texts ?? '{"features":[]}').features as { properties: { chu: string } }[];
  const signs = txt.filter((f) => /^\d{3}[A-Z]?$/.test(f.properties.chu.trim())).length;
  // Names of the highways (Cao tốc…, Quốc lộ, QL.91): they stand beside roads that leave the area, where the cleaner keeps them. (Street names
  // "Đường N3" are not counted: the legend of the other maps repeats "Đường giao thông…", which the clean drawing rightly leaves out.)
  const names = txt.filter((f) => /^(cao toc|quoc lo|tinh lo|huong lo|(ql|dt)\.? ?\d)/i.test(f.properties.chu.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd'))).length;
  const unknown = [...mapping].filter(([, v]) => (v as { unknown?: boolean }).unknown).map(([k]) => k.replace(/\u0001/g, ' · '));
  // The outline written to the gdb, not only the one detected: everything is clipped to it (Vinh Kim: a wind farm was united with it).
  const ranh = built.classes.find((c) => c.target === 'QuyHoach/ViTriRanhGioi/RanhGioiQuyHoach_A');
  const ha = (ranh?.features ?? []).reduce((t, f) => t + multiArea(f.geometry.coordinates as number[][][][]), 0) / 1e4;
  return { ha, classes, dots: pts, signs, names, unknown, boundary: a.boundary?.ring?.length ?? 0 };
}

const MUST = /GiaoThong|CapDien|CapNuoc|ThoatNuoc|ThongTin|RanhGioi|TenDonViHanhChinh|ChiGioiDuongDo/;

describe.skipIf(!RAW || !CLEAN || !existsSync(RAW) || !existsSync(CLEAN))('Cổng kiểm tra bản vẽ sạch', () => {
  it(`${CLEAN} đọc lại giống ${RAW}`, { timeout: 3_600_000 }, async () => {
    const [raw, clean] = [await summarize(RAW), await summarize(CLEAN)];
    const acceptFile = join(CLEAN, 'chap-nhan-lech.json');
    const accepted: Record<string, string> = existsSync(acceptFile) ? JSON.parse(readFileSync(acceptFile, 'utf8')) : {};
    const why = (k: string) => (accepted[k] ? `  — chấp nhận: ${accepted[k]}` : '');
    const lines: string[] = [`chấm ranh: gốc ${raw.dots} · sạch ${clean.dots}${why('chấm ranh')}`, `chữ biển số: gốc ${raw.signs} · sạch ${clean.signs}${why('chữ biển số')}`, `chữ tên đường: gốc ${raw.names} · sạch ${clean.names}${why('chữ tên đường')}`, `layer chưa nhận ra (sạch): ${clean.unknown.length}`];
    const bad: string[] = [];
    for (const k of [...new Set([...raw.classes.keys(), ...clean.classes.keys()])].sort()) {
      const a = raw.classes.get(k);
      const b = clean.classes.get(k);
      const must = MUST.test(k);
      const same = (a?.n ?? 0) === (b?.n ?? 0) && JSON.stringify([...(a?.phanLoai ?? [])].sort()) === JSON.stringify([...(b?.phanLoai ?? [])].sort());
      const lost = must && (b?.n ?? 0) < (a?.n ?? 0) * 0.99;
      lines.push(`${same ? '  =' : lost && accepted[k] ? ' ok' : lost ? ' !!' : '  ~'} ${k}: gốc ${a?.n ?? 0} · sạch ${b?.n ?? 0}${same ? '' : `  gốc ${JSON.stringify([...(a?.phanLoai ?? [])])} → sạch ${JSON.stringify([...(b?.phanLoai ?? [])])}`}${lost && accepted[k] ? `  — chấp nhận: ${accepted[k]}` : ''}`);
      // A loss is what matters: the clean drawing may well hold more (a layer the original left unrecognised), never less.
      if (lost && !accepted[k]) bad.push(k);
    }
    writeFileSync(`node_modules/.cache/clean-gate-${CLEAN.replace(/[^\w]+/g, '_')}.txt`, lines.join('\n'));
    console.log(lines.join('\n'));
    expect(clean.boundary).toBe(raw.boundary);
    expect(Math.abs(clean.ha - raw.ha), `ranh ghi vào gdb: gốc ${raw.ha.toFixed(1)} ha · sạch ${clean.ha.toFixed(1)} ha`).toBeLessThan(raw.ha * 0.005 + 0.01);
    expect(clean.unknown, 'layer chưa nhận ra').toEqual([]);
    // The raw folder may keep a copy of the boundary drawn with another line type (Hàm Giang: "QH_Ranh giới huyện", whose dots
    // are closer) while the clean folder keeps the copy with the planning-boundary line type: "chấm ranh" in chap-nhan-lech.json.
    if (!accepted['chấm ranh']) expect(clean.dots).toBeGreaterThanOrEqual(raw.dots - 1);
    // Numbers of a quantity table or a legend sample ("440", "100 555") are not route signs: where the clean drawing rightly leaves
    // them out, chap-nhan-lech.json says so under "chữ biển số" (which texts, how far from any road).
    if (!accepted['chữ biển số']) expect(clean.signs).toBeGreaterThanOrEqual(raw.signs);
    // Labels of a road outside the area that the clean drawing does not keep (Hàm Giang: "QL60" on the arrows of a road leaving
    // the commune) or the same label kept once instead of twice: "chữ tên đường" in chap-nhan-lech.json.
    if (!accepted['chữ tên đường']) expect(clean.names, 'chữ tên đường không ít hơn bản gốc').toBeGreaterThanOrEqual(raw.names);
    expect(bad, 'lớp bắt buộc khớp bản gốc').toEqual([]);
  });
});
