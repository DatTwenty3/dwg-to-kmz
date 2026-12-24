# Kế hoạch: nhận dạng đối tượng theo mã màu Thông tư 16 (trang Bóc tách)

> Người thực hiện: Claude Sonnet 5.5. Người duyệt: chủ dự án (LEDAT).
> Đọc `CLAUDE.md` trước (mục "Bóc tách DWG → CSDL TT16"). Mọi ràng buộc trong đó vẫn áp dụng: xử lý phía client,
> không commit `gdb/`, `dwg/`, `dwg_to_gdb/`, `templete/`, chỉ commit/push khi chủ dự án nói "push lên main".

## 1. Mục tiêu

Trên trang `/boc-tach`, mỗi **đối tượng** CAD (trước hết là hatch / vùng tô) được xếp vào lớp TT16 theo **màu thật
của chính nó** đối chiếu với bảng màu của **Phụ lục I – Thông tư 16/2025/TT-BXD**, không chỉ theo tên layer.

Lý do (chủ dự án): người vẽ hay chỉ quan tâm màu, để đối tượng sai layer hoặc tạo layer tên lung tung ("B" thay vì
`DAT_DD_Truonghoc`) nhưng vẫn dùng đúng màu số 15 (hoặc màu "hao hao"). Ghép theo layer sẽ gom chung và bỏ sót.

**Không** xuất lại file CAD đã chuẩn hóa (chủ dự án đã bỏ ý này). Kết quả chỉ đi vào bảng ghép → gdb (+ .qgz, + bản
vẽ tổng hợp DXF đã có sẵn).

## 2. Sự thật đã kiểm chứng (đừng làm lại)

- Phụ lục I nằm ở **trang 56–112** của `gdb/Thông tư 16.pdf` (121 trang; từ trang 113 là Phụ lục II – GIS, không dùng).
  Cột: *Tên phân lớp – Định dạng (Vùng/Đường/Điểm/Chữ) – Màu (“Số N” = mã ACI)*.
- Các trang phụ lục **xoay 270°** → hàng bảng chạy theo trục x. `pdftotext` làm hỏng tiếng Việt; dùng **PyMuPDF**
  (`python -I`, `import fitz` đã có trên máy). Script: `scripts/extract-tt16-cad.py` → **122 layer duy nhất**,
  165 dòng (có lặp giữa các Mục). Không layer nào có 2 màu khác nhau.
- Bảng chia theo **loại đồ án** (cùng loại đất ở mỗi Mục có tiền tố tên khác nhưng **cùng màu**):

  | Mục | Trang | Loại đồ án | Tiền tố ví dụ |
  |---|---|---|---|
  | 1 | 58–61 | Ký hiệu chung (khung, ranh giới, địa danh) | `BV_` |
  | 2 | 62–66 | QHC đô thị 1/10.000 | `DAT_DD_`, `DAT_NDD_`, `DAT_NNK_` |
  | 3 | 67–71 | QHC đô thị 1/5.000 | như Mục 2 + `DAT_DD_Honhop_Nhomo`… |
  | 4 | 72–79 | Phân khu 1/2.000, 1/5.000 | `DAT_O_`, `DAT_HTXH_`, `DAT_HTKT_`, `DAT_KHAC_` |
  | 5 | 80–85 | Chi tiết 1/500 | `DAT_CT_`, `DAT_CTHTXH_`, `DAT_CTHTKT_`, `DAT_NLK_` |
  | 6 | 86–90 | QHC khu chức năng | `DAT_KXD_` |
  | 7 | 91–95 | **Quy hoạch nông thôn (xã)** | **không có tên phân lớp**, chỉ "Tên ký hiệu" + màu |
  | 8 | 96–112 | Hạ tầng kỹ thuật | ký hiệu là hình vẽ; gần như không có tên/màu dạng chữ |

- Hiện trạng / đợt đầu / dài hạn: thêm tiền tố `HT_` / `QHDD_` / `QHDH_` vào tên phân lớp (màu giữ nguyên).
- **Trong mỗi Mục gần như 1 màu ↔ 1 layer** (Mục 2: 28 layer / 26 màu). Trùng màu còn lại:
  94 (cây xanh SDHC ↔ văn hóa thể thao), 152 (mặt nước biển ↔ sông suối), 251 (đường GT ↔ nghĩa trang),
  12 (Mục 5: thương mại DV ↔ dịch vụ), 7 (khung tên / khung bản vẽ / tên địa danh).
- Màu sát nhau là **loại đất khác nhau** (22 = đất hỗn hợp, 24 = trường THPT) → "màu gần" phải có ngưỡng tin cậy.
- Màu 1 (đỏ) dùng cho cả `BV_Rg_lapquyhoach` (ranh) và `DAT_DD_DVCCdothi` (vùng) → phân biệt bằng loại hình
  (ranh là đường viền; đất DVCC là hatch).
- IR: `CadEntity.color` là `#rrggbb` **đã giải ByLayer/ByBlock** (`src/lib/cad/normalize/build.ts`). Bảng ACI→RGB ở
  `src/lib/cad/normalize/aci.ts` (`ACI_RGB` chưa export). Lưu ý ACI 1 và 10 cùng `#ff0000`, 7 và 255 cùng `#ffffff`
  → tra ngược hex→ACI phải trả **tập** mã.
- Kiến trúc hiện tại: bảng ghép là hàng `bản vẽ × layer × loại hình` (`rowKey(drawing, layer, kind)` trong
  `inventory.ts`), gợi ý theo tên layer (`suggest.ts`), mẫu ghép theo `role × layer × kind` (`template.ts`),
  `buildFeatures` (`features.ts`) và `summaryDocument` (`summary.ts`) tra `mapping.get(rowKey(d.id, e.layer, kind))`
  cho **từng đối tượng**. `phanLoai` của đất phải là nhãn của `LAND_USE` (`suggest.ts`) để `templateAttributes`
  (`plan.ts`, `LAND_USE_M1`) ra mã domain.
- Fixture thật: `dwg_to_gdb/LAY Y KIEN SXD` (QHC xã Long Hiệp, Vĩnh Long — **là đồ án nông thôn → Mục 7**),
  test `tests/unit/dwg2gdb/folder.test.ts` (`describe.skipIf(!existsSync(ROOT))`).

## 3. Thiết kế (đã chốt với chủ dự án)

**Ý tưởng cốt lõi — tách hàng theo màu, không đổi cách xuất:** hàng bảng ghép trở thành
`bản vẽ × layer × loại hình × nhóm màu`. Vì phân loại chỉ phụ thuộc (vai trò bản vẽ, layer, loại hình, màu), gom theo
nhóm màu **tương đương xét từng đối tượng**, mà vẫn giữ nguyên toàn bộ cơ chế hiện có (mẫu ghép, Biên tập/loại đối
tượng, bỏ trùng, .qgz, DXF tổng hợp). `buildFeatures`/`summaryDocument` chỉ cần tra key có thêm nhóm màu của đối
tượng.

- **Phạm vi v1:** chỉ vùng tô (`kind 'A'`: hatch/solid) trên bản đồ có vai trò `ht-sdd` / `qh-sdd`. Đường khép kín,
  đường, điểm, chữ và bản đồ hạ tầng giữ cách ghép theo tên layer như hiện nay. (Mục 8 không có màu dạng chữ.)
- **Màu trung tính** (ACI 7, 8, 9, 250–255, đen/trắng/xám không sắc) → không tách theo màu, giữ theo layer.
- **Mức tin cậy** cho mỗi nhóm màu:
  - `exact`: hex khớp đúng màu ACI của một ký hiệu trong Mục đang dùng → tự gán.
  - `near`: màu gần nhất (ΔE CIEDE2000 hoặc CIE76 trong Lab) ≤ `NEAR_MAX` và cách màu chuẩn thứ hai ≥ `GAP_MIN` →
    tự gán, ghi "màu gần số N".
  - `ambiguous`: gần ≥ 2 màu chuẩn (vd. giữa 22 và 24) hoặc màu trùng của 2 ký hiệu (94, 152, 251, 12) → để
    "Cần xem", kèm 2 phương án.
  - `none`: không gần màu chuẩn nào → quay về gợi ý theo tên layer.
  Ngưỡng ban đầu: `NEAR_MAX = 6`, `GAP_MIN = 4` (ΔE76) — **chỉnh theo số liệu bước 5**, ghi lý do vào code.
- **Thứ tự ưu tiên** cho một hàng có nhóm màu: mẫu ghép đã lưu (khớp cả màu) → màu (`exact`/`near`) → tên layer
  (`suggest`) → "Cần xem". Khi màu và tên layer cùng nhận ra nhưng **khác nhau** → dùng màu, ghi lý do
  "Màu số 15 = Đất giáo dục (layer tên '…' gợi ý khác)" và đánh dấu cần xem.
- **Kiểm tra chéo bằng chữ trong vùng** (đã có `labelIn` + `landUseOf`): đếm số vùng của hàng mà chữ bên trong nói
  loại đất khác màu → hiện cảnh báo vàng "N vùng có chữ khác loại đất". (v1 chỉ đếm; không tự sửa từng vùng.)
- **Chọn Mục (loại đồ án)**: từ tiêu đề/khung tên ("QUY HOẠCH CHUNG XÃ" → 7, "PHÂN KHU" → 4, "CHI TIẾT" + 1/500 → 5,
  "KHU CHỨC NĂNG"/"KHU CÔNG NGHIỆP"… → 6, "QUY HOẠCH CHUNG" đô thị → 2 hoặc 3 theo "TỶ LỆ 1/10.000" / "1/5.000").
  Không đọc được → **bầu chọn**: Mục có nhiều hatch khớp `exact` nhất trên các bản đồ SDD. Người dùng đổi được
  (một `<select>` nhỏ cạnh bảng ghép, ít chữ).

## 4. Các bước thực hiện

Làm tuần tự. Sau mỗi bước: `npm run typecheck && npm test` (lint ở cuối). Không sửa `types.ts` (không cần).

### Bước 1 — Dữ liệu Phụ lục I → `src/lib/dwg2gdb/tt16-cad-symbols.json`

1. Chạy `PYTHONIOENCODING=utf-8 python -I scripts/extract-tt16-cad.py "gdb/Thông tư 16.pdf" <scratchpad>/raw.json`.
2. Bổ sung tay những dòng script sót (in ra "MISS"): `BV_Ten_Diadanh`, `BV_Ten_Chugiai` (chữ, màu 7 — kiểm lại trên
   trang), `DAT_KXD_Congnghiep` (trang 86). Cách kiểm: render trang thành PNG
   (`fitz.Page.get_pixmap(dpi=110).save(...)` vào scratchpad) rồi dùng Read để xem ảnh.
3. **Mục 7** (trang 91–95, nông thôn — quan trọng vì Long Hiệp thuộc loại này): render từng trang thành PNG, đọc
   bảng "Tên ký hiệu – Màu" (vd. Đất nông nghiệp: Đất trồng lúa / trồng trọt khác / NTTS / rừng SX / phòng hộ /
   làm muối / đặc dụng / NN khác với các màu 3, 148, 129, 107, 94, 144, 126, 72… — **phải xác minh từng cặp trên
   ảnh**, thứ tự chữ trích ra bị xáo). Ký hiệu Mục 7 không có tên phân lớp → `layer: null`, dùng `name` tiếng Việt.
4. Mục 8: chỉ ghi nhận nếu trang thực sự có "Số N" kèm tên (script thấy 25 ô "Số N" ở trang 96–112 — xem ảnh, nếu là
   ký hiệu đất hạ tầng thì đưa vào, nếu không thì bỏ). Không đoán.
5. Định dạng JSON (mảng, sắp theo Mục rồi trang):
   ```json
   { "section": 2, "page": 62, "layer": "DAT_NDD_Daotao", "name": "Đất đào tạo, nghiên cứu", "kind": "A",
     "aci": 144, "landUse": "Đất giáo dục", "target": "ChucNangSuDungDat_A" }
   ```
   - `kind`: `A` (Vùng) / `L` (Đường) / `P` (Điểm) / `T` (Chữ).
   - `name`: cột "Tên ký hiệu"/"Loại chức năng" (tiếng Việt, NFC).
   - `landUse`: **một nhãn có trong `LAND_USE` của `suggest.ts`** (dùng `landUseOf(compactName(name))`, rồi rà tay;
     loại không có nhãn phù hợp → nhãn gần nhất hợp lý + ghi chú trong PR). Nhãn này thành `phanLoai`.
   - `target`: lớp TT16 (`ChucNangSuDungDat_A` cho đất; `RanhGioiQuyHoach_A`/`RanhGioiHanhChinh_L` cho `BV_Rg_*`;
     `null` cho khung/chữ).
6. Module `src/lib/dwg2gdb/tt16Symbols.ts`: import JSON, export `TT16_SYMBOLS`, `symbolsOfSection(n)`,
   `SECTION_TITLES`. Test `tests/unit/dwg2gdb/tt16Symbols.test.ts`:
   - mọi `landUse` ∈ nhãn `LAND_USE`; mọi `target` là lớp có thật (`targetOption`);
   - không layer nào có 2 màu; Mục 2–6 mỗi Mục ≥ 24 ký hiệu vùng;
   - các cặp trùng màu đã biết (94, 152, 251, 12) có mặt — để thay đổi dữ liệu bị phát hiện;
   - chuỗi cụ thể: `DAT_DD_Honhop_Nhomo` = 22, `DAT_DD_TruongTHPT` = 24, `BV_Rg_lapquyhoach` = 1,
     `BV_Rg_capcoso` = 14, `DAT_NNK_Rungdacdung` = 148.
   - Ghi chú nguồn ở đầu file `.ts`: "Phụ lục I, TT 16/2025/TT-BXD, trích bằng scripts/extract-tt16-cad.py + rà tay".

### Bước 2 — Màu: `src/lib/dwg2gdb/color.ts` (thuần, không DOM)

- Export `ACI_RGB` từ `aci.ts` (hoặc hàm `aciRgb(i)`), **không đổi hành vi** `aciToHex`.
- `hexToAcis(hex): number[]` — mọi mã ACI 1..255 có đúng màu đó (1 & 10, 7 & 255…).
- `isNeutral(hex)`: không sắc (|r−g|,|g−b| nhỏ) hoặc thuộc ACI 7, 8, 9, 250–255.
- `toLab(hex)`, `deltaE(a, b)` (CIE76 đủ dùng; nếu số liệu bước 5 cho thấy nhầm ở vùng vàng/cam thì chuyển CIEDE2000).
- `matchColor(hex, symbols, kind)` → `{ level: 'exact'|'near'|'ambiguous'|'none', best?: Symbol, alt?: Symbol, dE?: number }`
  — chỉ xét ký hiệu cùng `kind`; trùng màu giữa 2 ký hiệu cùng kind → `ambiguous` với `alt`.
- Test: chuỗi/số cụ thể (hex của ACI 22 → exact `DAT_DD_Honhop…` trong Mục 2/3; hex ACI 23 → ambiguous 22/24;
  `#ff0000` → tập {1, 10}; xám `#808080` neutral; màu RGB thật lệch 1–2 đơn vị → near).

### Bước 3 — Loại đồ án: `src/lib/dwg2gdb/section.ts`

- `sectionFromTitles(texts: string[]): { section: number | null; why: string }` — dùng `foldVietnamese`, các luật ở
  mục 3 (thiết kế). Nguồn chữ: `drawingTexts(doc)` của các bản vẽ chính (khung tên nằm ngoài ranh, vẫn đọc được),
  giống `projectNameFromTexts` / `planUnitFromTitle` đang làm.
- `sectionByVote(hexCounts: Map<string, number>)` — Mục có tổng số hatch khớp `exact` lớn nhất (bỏ Mục 1, 8).
- `pickSection(...)`: tiêu đề trước, bầu chọn sau, mặc định Mục 7 nếu tiêu đề có "XÃ" mà không có đô thị.
- Test với chuỗi thật: "QUY HOẠCH CHUNG XÃ LONG HIỆP…" → 7; "QUY HOẠCH PHÂN KHU…" → 4; "…TỶ LỆ 1/5.000" QHC đô thị → 3.

### Bước 4 — Phân loại từng đối tượng: `src/lib/dwg2gdb/colorClass.ts`

- `colorKey(e: CadEntity, section)` → chuỗi nhóm màu dùng trong key hàng: `''` (không tách: không phải `A`, màu
  trung tính, hoặc `level === 'none'`) hoặc `c<hex>` (một nhóm cho mỗi màu thật — hai màu "near" cùng một ký hiệu
  vẫn là hai nhóm để người dùng thấy được; gợi ý giống nhau).
- `classifyColor(hex, kind, section)` → `{ symbol, level, alt, reason }` với `reason` tiếng Việt ngắn:
  "Màu số 15 — Đất giáo dục", "Màu gần số 15 (ΔE 3)", "Màu nằm giữa số 22 và 24 — hãy chọn".
- Chỉ áp dụng khi vai trò bản vẽ là `ht-sdd` / `qh-sdd` (tham số vào).

### Bước 5 — ĐO TRÊN LONG HIỆP rồi DỪNG, báo chủ dự án

Viết `tests/unit/dwg2gdb/colorReport.test.ts` (`describe.skipIf(!existsSync(ROOT))`, dùng lại cách nạp thư mục của
`folder.test.ts` — chạy một lần trong `beforeAll`). In ra (console.table) và assert nhẹ:

- Mục được chọn + lý do; số hatch trong ranh của các bản đồ SDD;
- số hatch `exact` / `near` / `ambiguous` / `none` / trung tính;
- **so với cách ghép theo layer hiện nay** (`initialMapping` không có màu): số hatch được gán **khác lớp/phanLoai**,
  số hatch trước đây bị bỏ (layer "Bỏ qua"/chưa nhận ra) nay được nhận; liệt kê 15 cặp (layer → màu → loại đất) lớn nhất;
- số vùng mà chữ bên trong mâu thuẫn với màu;
- 10 màu "none" phổ biến nhất (hex + layer) — để biết có thiếu ký hiệu Mục 7 hay ngưỡng sai.

Chạy: `npx vitest run tests/unit/dwg2gdb/colorReport.test.ts`. **Gửi bảng số liệu cho chủ dự án và chờ đồng ý** trước
Bước 6. Nếu tỉ lệ `exact+near` thấp → kiểm lại dữ liệu Mục 7 và ngưỡng, không làm UI.

### Bước 6 — Đưa vào luồng Bóc tách (sau khi được duyệt)

1. `inventory.ts`
   - `rowKey(drawing, layer, kind, color = '')` — **thêm tham số thứ tư**, chuỗi rỗng giữ nguyên key cũ (mẫu, test,
     `summary.ts` vẫn chạy với hàng không tách).
   - `LayerRow` thêm `colorKey: string`, `colorMatch?: { level, aci, name, landUse, altName? }`,
     `labelConflicts?: number`. `color` của hàng = màu của nhóm khi có nhóm.
   - `layerRows(drawing, doc, flags, section, role)` tách hàng `A` theo `colorKey`.
2. `index.ts`: `analyzeDrawings` chọn Mục (`pickSection`) một lần cho cả thư mục, trả `Analysis.section` +
   `sectionWhy`; truyền role/section vào `layerRows`. `suggestRow`/`initialMapping`: hàng có `colorMatch`
   `exact|near` → `{ target: QuyHoach|HienTrang/…/ChucNangSuDungDat_A, phanLoai: landUse, source: 'auto',
   reason }`; `ambiguous` → `unknown: true` + reason có 2 phương án; còn lại → `suggest()` như cũ.
   Đổi Mục (người dùng chọn) → tính lại hàng + gợi ý (worker message mới, xem 5).
3. `features.ts` + `summary.ts`: thay `rowKey(d.id, e.layer, kind)` bằng
   `rowKey(d.id, e.layer, kind, colorKey(e, section, role))` — hàm tính key dùng chung, export từ `inventory.ts`
   (`entityRowKey(d, e, ctx)`), **cả hai nơi phải dùng cùng một hàm** để bảng ghép, gdb, DXF tổng hợp và chế độ
   Biên tập không lệch nhau. Đếm `labelConflicts` ở `layerRows` (cần `labelIndex`/`labelIn` → chuyển
   `labelIndex`/`labelIn` sang `geometry.ts` hoặc export từ `features.ts`).
4. `template.ts`: `TemplateRule` thêm `color?: string` (hex, chỉ khi hàng có nhóm màu); `ruleKey` gồm màu; vẫn
   `version: 1` (trường mới tùy chọn, `readTemplate` kiểm hex `^#[0-9a-f]{6}$`, bỏ nếu sai). Tra mẫu: khớp cả màu
   trước, rồi khớp layer không màu (mẫu cũ). `templateDecisions` ghi `color`.
5. Worker `src/workers/dwgTt16.worker.ts`: gửi `section`, `sectionWhy`; nhận `{ type: 'section', section }` →
   tính lại rows + xóa cache `output` (cache `buildFeatures` đang theo bản vẽ + bảng ghép — key cache phải gồm Mục).
   Tìm mọi chỗ dùng `rowKey`, `r.layer` làm khóa, `rowSel` (`grep -rn "rowKey\|rowSel\|\.layer" src/components/DwgToGdb.tsx src/components/DwgPreviewMap.tsx src/workers/dwgTt16.worker.ts`).
   `DwgPreviewMap` đang tô "layer đang chọn" theo tên layer → khi hàng có nhóm màu, chỉ tô các đối tượng cùng màu.
6. UI `src/components/DwgToGdb.tsx` (giữ phong cách tối giản, ít chữ, lớp `ui-*`, không thêm thư viện):
   - Ô màu nhỏ (swatch) + "Số 15" trước tên layer ở hàng có nhóm màu; tooltip = `reason`.
   - Hàng `ambiguous`: tô vàng như "Cần xem", dropdown chọn sẵn 2 phương án lên đầu.
   - `labelConflicts > 0`: chữ vàng nhỏ "N vùng có chữ khác loại đất".
   - Một dòng nhỏ đầu bảng ghép: "Màu theo TT16 · Mục 7 – QH nông thôn ▾" (đổi Mục).
   - Bộ lọc "Cần xem" gồm cả `ambiguous`.
   - Không thêm câu giải thích dài (chủ dự án yêu cầu ít chữ).
7. Bản vẽ > 200k đối tượng: tính `colorKey` một lần mỗi đối tượng (Uint32/Map theo hex), không gọi `matchColor`
   lặp — cache theo hex.

### Bước 7 — Kiểm tra & tài liệu

- Unit: cập nhật `core.test.ts` (key 4 phần, mẫu có màu, đọc mẫu cũ không màu), thêm test `buildFeatures` với một
  layer chứa 2 màu → 2 phanLoai; một layer tên lạ màu đúng → vào đúng lớp.
- `folder.test.ts` (Long Hiệp) vẫn: 4 gdb, 0 lỗi, hệ tọa độ đúng; số thửa có mã domain không giảm (hiện 846/846).
- `npm run typecheck && npm run lint && npm test && npm run build`.
- Trình duyệt (`preview_start`, trang `/boc-tach`): **chủ dự án tự thả thư mục** Long Hiệp (không tự tải file);
  kiểm bảng ghép có swatch, đổi Mục, chế độ Biên tập, xuất HoSoGIS + mở "Kiểm tra chi tiết".
- Cập nhật `CLAUDE.md` mục "Bóc tách DWG → CSDL TT16": một đoạn về nhận dạng theo màu (nguồn Phụ lục I, các Mục,
  mức tin cậy, ngưỡng, giới hạn: chỉ vùng tô của bản đồ SDD; Mục 8 không có màu).
- **Không commit/push** cho tới khi chủ dự án nói "push lên main". Xóa file kế hoạch này khỏi commit nếu chủ dự án
  không muốn giữ (hỏi).

## 5. Rủi ro & cách xử lý

| Rủi ro | Xử lý |
|---|---|
| Trích PDF sai cặp tên–màu (chữ bị xáo) | Rà tay bằng ảnh trang; test chuỗi cụ thể; không đoán |
| Mục 7 thiếu tên phân lớp | Dùng `name` + `landUse`; hiển thị tên loại đất thay tên layer |
| Văn phòng thiết kế không theo màu TT16 | Bước 5 sẽ lộ ra (`none` cao) → giữ ghép theo layer, màu chỉ là gợi ý thêm |
| Màu trùng/sát | `ambiguous` + chữ trong vùng; không tự gán |
| Key hàng đổi làm hỏng mẫu cũ / Biên tập | Tham số màu mặc định `''`; một hàm `entityRowKey` dùng chung; test mẫu cũ |
| Hiệu năng | Cache theo hex; tính 1 lần/đối tượng |

## 6. Ngoài phạm vi (ghi lại, chưa làm)

- Đường khép kín / đường / điểm theo màu; bản đồ hạ tầng (Mục 8).
- Sửa phân loại từng vùng riêng lẻ khi chữ mâu thuẫn màu (v1 chỉ đếm).
- Kiểm tra bản vẽ CAD theo TT16 (layer sai tên/màu) như một báo cáo riêng.
