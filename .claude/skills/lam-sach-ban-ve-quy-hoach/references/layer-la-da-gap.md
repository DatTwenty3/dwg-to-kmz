# Layer tên lạ đã gặp — nó là gì, quyết định thế nào

Rút từ các hồ sơ thật (xã Long Hiệp, Đôn Châu, **Lưu Nghiệp Anh**, Vĩnh Long). Tên layer của mỗi văn phòng một kiểu; **tên chỉ là gợi ý, hình vẽ mới nói thật**. Cột "Cách biết" là cách đã dùng để chắc chắn — luôn **phóng to xem** (`references/so-sanh-voi-ban-goc.md`) thay vì đoán theo tên. Một quyết định ghi vào `quyet-dinh.json` (`references/quyet-dinh.md`); ví dụ trọn bộ: `vi-du-quyet-dinh-luu-nghiep-anh.json`.

## Quy tắc mặc định đã sai (đã gặp)
| Layer | Quy tắc đoán | Thực chất | Cách biết | Quyết định |
|---|---|---|---|---|
| `MO_MA` (3.612 nét đỏ khép kín) | viền thửa `BV_Vienthua` / `XEM_` | **mồ mả** (hình vòm nhỏ có gạch chân) | phóng to: ký hiệu nhỏ rải rác, không tạo thành thửa | `NEN_Diahinh_Moma` |
| `KS-GHICHU` (5.395 chữ trắng) | rác khảo sát → bỏ | **nhãn loại đất từng khoanh** ("CÂY DỪA", "RUỘNG LÚA", "AO"…) + tên đường/cầu/công trình | quét chữ (`CMP_MODE=scan`): nội dung là loại cây/đất | giữ → `BV_Chu_Chucnang` (⚠). Đây là thông tin phân loại duy nhất của bản đồ hiện trạng khảo sát |
| `DUONG_DIEN` | viền thửa (hiện trạng sdd) / ✔ đường dây (hạ tầng) | **cột điện + hướng đường dây** (vòng tròn có mũi tên hai bên) | phóng to | `HTKT_CD_Duongday` (⚠ chưa rõ cấp điện áp) ở mọi bản đồ |
| `CAODO` (1.584 chữ số "2,59") | `BV_Chu_Chucnang` | **cao độ điểm đo** — nền địa hình | số thập phân rải theo điểm `DIEM` | `NEN_Diahinh_Caodo` |
| `SONG_HO` | viền thửa | mép bờ sông/kênh (đường dọc kênh) | tổng quan: chạy theo kênh, sông Hậu | `NEN_Diahinh_Songho` |
| `ranh_thuc_vat` | viền thửa / tuyến thoát nước mưa | ranh thực vật khảo sát | tên + ltype `RANH` | `NEN_Diahinh_Ranhthucvat` |
| `MUONG AO` | viền thửa (sdd) / **tuyến thoát nước mưa** (hạ tầng) | **bờ ao, mương** (đa giác nhỏ, nhãn "AO") | phóng to | sdd: để mặc định; hạ tầng: `NEN_Diahinh_Muongao` — không phải mạng thoát nước |
| `KH` | viền thửa + vùng lúa / nhà | mảnh nhỏ rời rạc | tổng quan: chấm lẻ tẻ khắp xã | `NEN_Diahinh_Kh` (⚠) |
| `Level 10/35/44` (DGN) | viền thửa | đoạn nét ngắn (1–5 m) rải rác | tổng quan: vạch lẻ | bỏ |
| `K.WS-Pipe` | `XEM_` | vài ký hiệu lạc, không có tuyến ống | tổng quan: chấm nhỏ | bỏ |
| `tram bien ap` (QH cấp điện) | bỏ "nét viền ký hiệu" | **trạm biến áp vẽ bằng nét** (tam giác), không có điểm/hatch | ảnh: tam giác đỏ dọc đường dây | `HTKT_CD_Trambienap` |
| `tt` (ltype `DDXDM22kv`) | `HTKT_CD_Duongday` ⚠ | đường dây trung thế **22 kV** xây mới (tên kiểu nét nói cấp điện áp) | tên LTYPE | `HTKT_CD_Duongday22kV` (giữ kiểu nét) |
| `-0-gt-cau` | `XEM_` | **cầu** lớn (hai nét song song có vạch ngang, Cầu Đại Ngãi) | ảnh | `HTKT_GT_Cau` |
| `CAU BE TONG` (bản đồ hiện trạng sdd) | `XEM_` | cầu bê tông | tên + nét ngắn | `HTKT_GT_Cau` (chỉ nét) |
| `TRU PHAT SONG` | `BV_Chu_Chucnang` | chữ "trụ phát sóng" | quét chữ | `HTKT_TTLL_Ghichu` |
| `kh UBND` (bản đồ giao thông / định hướng) | `XEM_` | vùng UBND — đã có ở bản đồ sdd | nội dung lặp | bỏ ở bản đồ hạ tầng/định hướng; giữ ở sdd (→ `DAT_KXD_Dichvucongcong`) |
| `BV_Rg_Lapquyhoach` | `BV_Vienthua` / `XEM_` / hoặc bỏ | **ranh lập quy hoạch** (rộng 5 m, kiểu nét chấm tròn) | tên đúng chuẩn | **giữ nét gốc** → `BV_Rg_lapquyhoach` (xem mục "Ranh") |

## Layer đã đúng mặc định nhưng dễ nghi
| Layer | Là gì | Ghi chú |
|---|---|---|
| `KYHIEU` (24.489 = 12.764 hatch + 12.524 nét), `PLAN-NOTE` (8.754) | **ký hiệu cây khảo sát** (cây dừa, cây lúa) | bỏ — đúng. Đã phóng to để chắc |
| `ky hieu cac cong trinh chuc nang` | **mũi tên + vòng tròn hướng tuyến** ("ĐI XÃ …") ở đầu đường, ngay ngoài ranh | giữ → `KYHIEU_Congtrinh` (⚠), đừng bỏ vì "ngoài ranh" |
| `KH-mc` (345 nét hồng rộng 8 m) | **ký hiệu mặt cắt** trên bản đồ giao thông | bỏ — đúng |
| `HT_Nuoc mua_Ho ga` (21.050) | hố ga thoát nước mưa (hatch + nét viền) | giữ hatch → `CongTrinhCBKT_P`; nét viền ký hiệu bỏ |
| `Defpoints` cạnh `HT_Nuoc THAI_Ho ga` | điểm trùng với hố ga nước thải | bỏ — đúng |
| `HT_DAT_*`, `QHDD_DAT_*`, `NTM-*`, `DAT_XD_ONT` | vùng đất (tiền tố hiện trạng / quy hoạch / nông thôn mới) | tin màu ACI; trên bản đồ **giao thông/hạ tầng/định hướng** chúng là nền lặp → bỏ (đất lấy từ bản đồ sdd) |
| `HTKT_GT_Duong hien trang mo rong` | đường (rộng 4–40 m, nét DASHED đen–trắng) | giữ nguyên độ rộng + kiểu nét |
| `HKTK - he duong` | chỉ giới / hè đường (nét mảnh xanh hai bên) | → `HTKT_GT_Heduong` |
| `D-QuocLo` (một nửa nằm ngoài ranh) | quốc lộ | giữ cả đoạn ngoài ranh sát ranh (≤ 10 % khung ranh) |

## Vùng tô dễ hiểu nhầm
- **Một hatch phủ cả xã** (`DAT_Tronglua`, 1 vùng 5.000+ ha, màu 3 xanh lá) trên bản đồ hiện trạng khảo sát: là **nền màu**, không phải ranh đất lúa thật. Loại đất thật nằm ở nhãn trên từng khoanh. Giữ (⚠) nhưng nói rõ cho người dùng; web app sẽ ra một vùng lúa to bằng cả xã cho tới khi họ tự đổi trong bảng ghép.
- **Bản đồ hiện trạng khảo sát chưa chuyển được thành vùng đất từng khoanh** (nhãn nằm trong viền thửa, công cụ chưa gán nhãn → vùng). Ghi vào "những gì chưa làm được" khi bàn giao.
- **Bản đồ giao thông/hạ tầng/định hướng** bỏ vùng đất + kênh sông (xanh dương) vì đã có ở bản đồ sdd — ảnh xem trước sẽ *trắng hơn bản gốc*. Đó là chủ ý; nói với người dùng và hỏi nếu họ muốn giữ làm nền.

## Ranh (đã sai một lần — đọc kỹ)
1. Bản gốc: **một polyline hở ~1.000 điểm**, rộng 5 m, kiểu nét `QH_Ranh giới lập quy hoạch` (đường liền + chấm tròn đỏ lớn — ký tự `l` của Wingdings), tỷ lệ nét 50, thường hở vài chục–trăm mét do người vẽ. Cạnh đó thường có một đoạn 2 điểm là **mẫu trong chú giải** (nằm ngoài ranh).
2. **Đừng `drop` layer ranh.** Làm vậy công cụ vẽ lại một ranh đơn giản (mảnh, không chấm) và người dùng thấy "mất ký hiệu ranh". Dùng `keep` → `BV_Rg_lapquyhoach` để giữ nguyên nét.
3. Ranh hở < 2 % chiều dài **giữ hở như bản gốc** (chấm tròn, bề rộng, kiểu nét, khoảng hở — đếm chấm trong `.qgz` phải đúng bằng bản gốc: Lưu Nghiệp Anh 229). Web app tự đọc ranh hở là vùng `RanhGioiQuyHoach_A` (`nearlyClosedOutline` trong `geometry.ts`, dùng ở `findBoundary`, hàng bảng ghép và `buildFeatures`); trước đây bản sạch phải khép ranh vì web app báo layer chưa nhận ra, nay không cần nữa.
4. Bản đồ không có ranh riêng (cấp điện, nước, TTLL… chỉ có mẫu chú giải) thì công cụ vẽ ranh chung với **cùng nét** (rộng 5, kiểu chấm tròn, tỷ lệ 50).
5. Ảnh xem trước (`previewSvg`) vẽ chấm tròn như AutoCAD. DXF ghi LTYPE phức hợp (chữ `●` Arial thay `l` Wingdings, đã bù cỡ và độ dời); AutoCAD mở/lưu DWG giữ nguyên định nghĩa — đã đối chiếu từng phần tử.

## Thêm từ hồ sơ Long Hiệp (hạ tầng hiện trạng khảo sát, 1,4 triệu đối tượng)
Bản đồ hiện trạng hạ tầng của Long Hiệp nằm trong **xref khảo sát** (`xref KSHT XA LONG HIEP…dwg`: 1.368.496 nét ký hiệu cây + nhà + đường + điện…). Trong `quyet-dinh.json`, layer của nó ghi `"drawing": "xref KSHT"`. Mẫu trọn bộ: `vi-du-quyet-dinh-long-hiep.json`.

| Layer | Quy tắc đoán | Thực chất | Cách biết | Quyết định |
|---|---|---|---|---|
| `KS_MO_XAY_TUONG_DAI` (568 nét) | rác khảo sát → bỏ | **mộ xây** (cụm hình chữ nhật nhỏ có dấu `+`, rải ở nghĩa địa) | phóng to quanh layer (`CMP_MODE=zoom`) | `NEN_Diahinh_Moma` (⚠) |
| `TUONG_RAO_RANH` (1.466) | "tường rào — không có lớp" → bỏ | tường/hàng rào (ltype `TUONG`, `RANH`, `FENCELINE2`) | tên + kiểu nét | `NEN_Diahinh_Tuongrao` — nền đo đạc, đừng bỏ |
| `GA_CONG_THOATNUOC` (31 nét + 2 chữ) | `HTKT_CN_Ongcapnuoc` (vì có "cong") | **cống thoát nước** (Cống Trà Sất, cống Rạch Bần) | chữ trong layer | nét → `HTKT_TN_Tuyen_Nuocmua` (⚠), chữ → `HTKT_TN_Ghichu` |
| `MUONG_AO` (1.251 nét, hạ tầng) | `HTKT_TN_Tuyen_Nuocmua` | **bờ ao/mương** (đa giác nhỏ nhãn "AO") | phóng to | hạ tầng: `NEN_Diahinh_Muongao`; bản đồ sdd: để mặc định (viền thửa + `DAT_NNK_Songsuoi`) |
| `RANHGIOI KHAO SAT` (ltype `RANHKHAOSAT`, rộng 3) | `HTKT_TN_Tuyen_Nuocmua` | ranh khảo sát | tên | `NEN_Diahinh_Ranhkhaosat` |
| `NEN_BETONG`, `KE_BETONG` | bỏ ("sân/nền/kè bê tông, không phải đường") | chi tiết đo đạc (sân, kè) | hình khép kín nhỏ | `NEN_Diahinh_Nenbetong` / `Kebetong` — giữ làm nền thay vì bỏ |
| `TRU PHAT SONG` (91 nét + 13 chữ) | `BV_Chu_Chucnang` (chữ), nét bị bỏ như nền sdd | ký hiệu **trụ phát sóng** | chữ "trụ phát sóng" | nét → `HTKT_TTLL_Congtrinh` (⚠), chữ → `HTKT_TTLL_Ghichu` |
| `KS_GHICHU` (10.019 chữ; **ở bản đồ hạ tầng cũng vậy**) | rác → bỏ | nhãn từng khoanh ("RUỘNG LÚA" 4.502, "AO", "HOA MÀU", "CÂY TẠP"…) **và tên đường/cầu** ("HL25 (ĐƯỜNG NHỰA)", "ĐH36", "ĐƯỜNG BÊ TÔNG BA TRẠCH") | `CMP_MODE=scan` | giữ chữ → `BV_Chu_Chucnang` (⚠): bản đồ sdd cần nhãn, web app cần tên đường để đặt `tenDuong` |
| `E` (QH cấp điện, ltype `DDXDM22kv`) | `HTKT_CD_Duongday` (không rõ cấp) | đường dây 22 kV xây mới | tên LTYPE | `HTKT_CD_Duongday22kV` |
| `QHDD_DAT_XD_Chucnangkhac` (nét rộng 15 m, ltype `( Hidden )`) | đường (nét rộng ≥ 8 m trên layer đất) | **viền chấm của vùng đất vẽ đậm**, không phải đường | ltype `Hidden`, đi quanh vùng | quy tắc đã sửa: nét rộng kiểu `Hidden` trên layer đất là `BV_Vienthua` |
| **`QH_Ranh giới huyện`** (ltype `QH_Ranh giới lập quy hoạch`, rộng 5) | `BV_Rg_capcoso` ⚠ | một ranh **khác** ranh lập quy hoạch của bản đồ (971 đỉnh 6.641 ha ≠ 873 đỉnh 6.516 ha) dù cùng kiểu nét | tính diện tích hai vòng (xem dưới) | giữ nét gốc làm `BV_Rg_capcoso`; **đừng** `keep` nó về `BV_Rg_lapquyhoach` — bản hạ tầng sẽ có ranh sai và không được tạo ranh chuẩn |

### Cách xác định "đây có phải ranh lập quy hoạch không"
Layer ranh đặt tên sai hoặc hai layer cùng kiểu nét ranh: tính **số đỉnh và diện tích** từng vòng (shoelace) rồi so với ranh web app nhận ra (`BAO_CAO.md`, "Ranh nhận ra: … ha"). Vòng trùng diện tích (± vài %) mới là ranh lập quy hoạch; vòng khác diện tích là ranh khác — giữ nét gốc, đặt đúng loại. Bản đồ nào cũng phải có đúng một ranh lập quy hoạch trong bản sạch (nếu bản đồ không có thì công cụ tự vẽ với nét chuẩn).

### Bản đồ hiện trạng khảo sát khổng lồ
- Hàng triệu nét ký hiệu cây (`KYHIEU`, `PLAN-NOTE`) → bỏ, công cụ chạy vẫn mất ~2 phút; ảnh `*_so-sanh.png` tự lược nét ngắn (giữ mọi hatch và chữ).
- Phần lớn đối tượng giữ lại là nền (`NEN_*`: bờ đất, nhà bán kiên cố/nhà tạm là `KTCQ_*`) — đừng lo con số lớn.

## Chữ, ký hiệu mất ở bản sạch (Long Hiệp, 10/2026 — người dùng so ảnh gốc/sạch và thấy thiếu)
| Thấy trong ảnh | Nguyên nhân | Đã sửa thế nào (`cleanCad.ts`) | Cách kiểm |
|---|---|---|---|
| Mất tên **"CAO TỐC TRÀ VINH - HỒNG NGỰ"** | chữ nằm ngoài ranh; công cụ chỉ giữ ngoại lệ cho biển số tuyến | chữ có dạng tên đường (`Đường…`, `Cao tốc`, `Quốc lộ`, `Tỉnh lộ`, `Hương lộ`, `ĐT.`, `QL.`) nằm **dọc** một tuyến đường đã giữ (song song ≤ 30°, cách ≤ 4 × cao chữ + nửa bề rộng nét, tối thiểu 25 m) và trong khung ranh nới 10 % → `HTKT_GT_Tenduong`. Nhãn đứng một mình ("HƯỚNG ĐI XÃ NHỊ TRƯỜNG") vẫn bỏ — theo quyết định của chủ dự án | cổng đếm `chữ tên đường` |
| Mất nhãn **"QL60" / "QL54"** cao 60 m trên layer `0` | layer `0` là rác; nhãn lại là tên quốc lộ | `HIGHWAY_LABEL` (`QL|ĐT|ĐH|HL|TL` + 1–3 số) cao ≥ 20 m coi như biển số tuyến → `HTKT_GT_Kyhieutuyen` (Lưu Nghiệp Anh) | cổng đếm tên đường |
| **Trạm biến áp** (QH cấp điện) chỉ còn tam giác nhỏ, mất khung vuông + nét cong | layer `dien tram` (120 nét) bị bỏ "nét viền ký hiệu — dữ liệu lấy từ hatch" | giữ nét viền ở `KYHIEU_Congtrinh_Trambienap` / `_Hoga` (chỉ để bản vẽ giống gốc; **không thành dữ liệu GIS**, hatch vẫn là nguồn của `CongTrinhCapDien_P`) | so ảnh phóng to ở một trạm |
| **Bưu điện** (QH TTLL) chỉ còn chữ, mất ô vuông ký hiệu | ký hiệu vẽ trên layer **`AUDIT_D_…`** (AutoCAD đặt khi chạy lệnh AUDIT sửa lỗi) — layer đó bị coi là rác | trên bản đồ hạ tầng (`ROLE_PREFIX`), nét + vùng của `AUDIT_*` → `KYHIEU_Congtrinh_<CD|CN|TN|TTLL>`; **thêm 1 POINT** ở tâm mỗi ký hiệu (gộp các mảnh cách nhau ≤ 10 m) → `HTKT_<…>_Congtrinh`, web app nhận là `CongTrinh…_P` | cổng + ảnh |
| **Khung hình thoi quanh biển số** (914C, 915C) mất — người dùng chỉ ra "thiếu cái viền ở ngoài" | khung là nét khép kín 4 đỉnh, rộng 5 m, **266 m ngang** (hình vuông 188 m xoay 45°), layer **`KYHIEU`** (rác theo quy tắc); lần sửa đầu đặt ngưỡng 150 m nên vẫn mất | nét khép kín ≤ 8 đỉnh, cạnh 20–400 m, **biển số nằm giữa khung** (lệch ≤ 30 % bề rộng) → `KYHIEU_Congtrinh_Bienso`. Đừng đoán ngưỡng: **đo khung thật** (đỉnh, kích thước, layer) trước khi đặt | so ảnh phóng to ở **mỗi loại** biển số (911, 914B, 915C), không chỉ một cái |
| `.dxf` của QH_09 **AutoCAD không mở** ("Error in APPID Table / line 546") | kiểu nét cáp thông tin có chữ `^` — DXF coi `^` là mã điều khiển (`^J`) | `toDxf` ghi `^` thành `^ ` (dấu cách); bộ đọc DXF đổi lại | `verify-dxf-autocad.ps1` cho **cả 9 tệp**, không chỉ vài tệp |

### Hỏi "chuyển ký hiệu thành block để web app nhận 1 điểm được không?"
Hiện bộ đọc **luôn nổ block** thành nét + hatch; điểm chỉ sinh từ POINT, từ tâm vùng khép kín trên layer đã nhận ra, hoặc từ chữ. INSERT **không** thành điểm. Chọn cách A (đã làm): giữ ký hiệu nguyên nét/hatch cho đẹp + thêm POINT ở tâm; web app đọc POINT sẵn. Cách B (block thật, INSERT → điểm) cần sửa bộ đọc/IR và test — chỉ làm khi người dùng cần sửa từng ký hiệu như một đối tượng trong AutoCAD.

### Tên có trong bản vẽ sạch nhưng **không vào gdb** (Long Hiệp, người dùng mở HoSoGIS trong QGIS)
Cao tốc Trà Vinh – Hồng Ngự có nét + nhãn trong bản sạch, nhưng `tenDuong`/`tenDoiTuong` của tuyến để trống trong `QuyHoach.gdb` khi các đường khác (Đường 914B, N3…) đều có tên. Ba nguyên nhân chồng nhau ở web app (`roads.ts`, `features.ts` `nameRoads`):
1. `parseRoadText` không biết "Cao tốc …" → thêm hạng `caoToc` (miền giá trị TT16 có sẵn "Đường cao tốc" mã 1 ở cả `LoaiDuongBo` và `CapDuongBo`, HienTrang lẫn QuyHoach).
2. `nameRoads` bỏ mọi chữ nằm **ngoài ranh** (chỉ biển số tuyến được miễn) — nhãn cao tốc nằm ngoài ranh → cho phép chữ tên **cao tốc / quốc lộ / đường tỉnh** ngoài ranh đặt tên cho tuyến đi qua (chữ ghi chú/chú giải ngoài ranh vẫn bỏ vì phải song song và gần một tuyến GIS).
3. `textAlong` chỉ cho cách tim đường ≤ 2,5 × cao chữ (125 m), nhưng tuyến cao tốc vẽ **một nét rộng 60 m** và nhãn cách tim 178 m → `RoadText.reach` riêng (5 × cao chữ) cho các chữ ngoài ranh này.
**Bài học:** sau khi bản sạch có chữ/nét, kiểm tra tiếp **thuộc tính trong gdb** (`tenDuong`, `loaiDuong`, `capDuong`) chứ không chỉ việc chữ còn trong DXF. Cách nhanh: dựng `buildFeatures` trên thư mục sạch và in tên theo lớp `MangLuoiGiaoThongDuongBo_L` (so với thư mục gốc) — phải ra giống nhau, và tuyến cao tốc/quốc lộ/tỉnh phải có `loaiDuong`/`capDuong`.

### Vành quanh biển số/nhãn: **hình thoi VÀ hình tròn** (Lưu Nghiệp Anh "QL54", 10/2026)
Lần sửa trước chỉ nhận khung ≤ 8 đỉnh nên vòng tròn quanh nhãn quốc lộ lại mất: hình tròn đã được bộ đọc rã thành **65 đỉnh** (252 m, layer `KY HIEU`, tâm lệch chữ 20 m). Quy tắc nay: nét khép kín **≤ 70 đỉnh**, cạnh 20–400 m, **chữ/biển số nằm gần giữa** (lệch ≤ 30 % bề rộng) → `KYHIEU_Congtrinh_Bienso`. Đây là lần thứ ba cùng một loại lỗi (ngưỡng đặt theo **một** mẫu rồi mất mẫu khác) — khi người dùng báo "thiếu viền/vành", **liệt kê mọi khung quanh MỌI biển số/nhãn** của cả hồ sơ (số đỉnh, kích thước, layer, độ lệch tâm) rồi mới đặt ngưỡng; sau khi sửa so ảnh ở **từng loại** (thoi 911/914B/915C, tròn QL54/QL60).

## Thêm từ hồ sơ Đôn Châu (11/2026; mẫu `vi-du-quyet-dinh-don-chau.json`, `vi-du-chap-nhan-lech-don-chau.json`)
Hồ sơ cùng văn phòng với Long Hiệp / Lưu Nghiệp Anh nên nhiều layer khảo sát lặp lại — nhưng vẫn **phóng to xem** (`CMP_MODE=zoom`): vài layer ở đây khác.
| Layer | Quy tắc đoán | Thực chất | Cách biết | Quyết định |
|---|---|---|---|---|
| `KS_MO XAY_TUONG DAI` (5.128 nét) | rác khảo sát → bỏ | **mộ xây** (vòm bán nguyệt có gạch chân) | zoom quanh nghĩa địa/vườn | `NEN_Diahinh_Moma` (⚠) |
| `MUONG_AO` (3.636) | viền thửa (sdd) / thoát nước mưa (hạ tầng) | bờ ao/mương (đa giác lớn, 2.721 chữ "AO" ở KS_GHICHU) | zoom + quét chữ | `NEN_Diahinh_Muongao` mọi bản đồ — **quyết định không ghi tên bản vẽ** (layer nằm trong xref `xred HTHTKT`, `"drawing": "QH03"` không khớp) |
| `DUONG_DIEN` (5.429) + `block-kihieu` (816) | viền thửa / đường dây | cột điện + mũi tên hướng ("<<-o->>" dọc đường) | zoom dọc đường | `HTKT_CD_Duongday` (⚠, chưa rõ kV; chắc chắn không phải đường bộ) |
| `GA_CONG(THOATNUOC)` (24) | ống cấp nước (có "cong") | hố ga: ô vuông nhỏ có gạch chéo | zoom | `HTKT_TN_Hoga_Nuocmua` (web app nay đọc ô vuông đứng một mình là điểm) |
| `GHICHU` (486 chữ) | chữ chú thích | mã khảo sát: `dal2`, `nhua3`, `3dg`, `caubt` (loại mặt + bề rộng) | `CMP_MODE=scan` | bỏ |
| `KS_GHICHU` (8.479 chữ) | rác | nhãn từng khoanh (AO, RUỘNG LÚA, CÂY TẠP, ĐẤT TRỐNG…) + tên đường/cầu | scan | `BV_Chu_Chucnang` (⚠) |
| `KH` (588 hatch) | lúa | mảnh hatch 0,09 m² (tổng 0,03 ha) | thống kê diện tích hatch | `NEN_Diahinh_Kh` (⚠) — nhưng `HT_DAT_NN_Tronglua` (1.318 hatch, 1.286 ha) là thửa thật, đừng gộp |
| `DUONG NHUA` (1.360 **hatch**, rộng 13,5, kiểu Hidden) | đường nhựa | **thửa lúa** gắn nhầm layer (trung vị 0,34 ha; ở QH02 tô xanh lá) | thống kê diện tích hatch | QH02: để màu quyết (lúa); bản đồ hạ tầng (tô xám theo màu nền): bỏ |
| `EK22-11`, `EC22HH`, `E110-11` | `HTKT_CD_Duongday` ⚠ | đường dây 22 kV mới / 22 kV hiện hữu / 110 kV mới | **chữ trong kiểu nét** ("22KV", "110KV") + chú giải bản vẽ | không cần quyết định (cleaner đọc LTYPE) |
| `MBA QH` | đường dây + công trình | ký hiệu trạm biến áp 22/0,4 kV xây mới | chú giải | `HTKT_CD_Trambienap` |
| `0_XREF_DUYENHAI + TRACU` (6 nét) | `XEM_` / đường dây | ~80 m nét lạc của layer xref DGN | zoom | bỏ |
| `QHDD_DAT_KXD_Congnghiep`, `QHDH_DAT_NNK_Honuoc`, `QHDH_DAT_KXD_Dancunongthon` | viền thửa | **chỉ có đường viền** (không hatch) nhưng là vùng đất thật (khu công nghiệp 190 ha, hồ 66 ha) | so số vùng đất của bản đồ gốc với bản sạch | tự động: cleaner giữ layer đất tên `QHDD_…` |
| `QH_Ranh giới huyện` (rộng 5–15, kiểu nét ranh lập quy hoạch) | ranh huyện | **ranh lập quy hoạch** 5.909 ha | kiểu nét + diện tích | tự động (theo kiểu nét) |
| `BV_Rg_capxa` (3 đỉnh 87 m, rộng 20) | ranh xã | đoạn ranh xã ngắn sát ranh | zoom | giữ (ranh xã) |
Xref: `XRED_*` = xref; `NEN EXREF` / `RANH AP XREF` (tên không kiểu xref) được QH04/QH05 nạp; `NEN EXREF GT - MÀU SỐ 8` thiếu tệp (chỉ là nền đường màu 8) — báo, không hỏi.

## Hình chữ nhật khoanh nhãn tên — **không phải thửa đất** (Đôn Châu, 11/2026)
Người vẽ hay **khoanh một hình chữ nhật (hatch màu hoặc đường viền kín) quanh dòng chữ** để ghi tên công trình ("TRƯỜNG TH ĐÔN XUÂN A", "CHỢ XÃ ĐÔN XUÂN", "CHÙA ÔNG BÔN", "NHÀ VH ẤP CHỢ MR 0,0235", "ĐẤT CÔNG CỘNG") **ngay trên layer đất** (`QHDD_DAT_XD_Dato`) và **đè lên các thửa thật**. Web app/cleaner đọc nó như một thửa → ra vùng "Đất ở" thừa, chồng lên thửa thật (QH04/QH05 Đôn Châu: 32 khung → 30 vùng "Đất ở" + 2 vùng lúa thừa; HienTrang 4 vùng lúa thừa từ nhãn "RUỘNG LÚA").
- **Dấu hiệu** (`src/lib/dwg2gdb/labelBox.ts`, `findLabelBoxes`/`findLabelBoxesAcross` — một chuỗi chung cho cleaner và web app, không có luật riêng từng hồ sơ): hình chữ nhật (hatch hoặc nét kín **đúng 4 góc vuông**) + **cỡ vừa chữ** (diện tích 0,4–6 × diện tích ước của chữ) + chữ **nằm trong hoặc sát** khung; hoặc khung rộng hơn nhưng **ôm chữ ≥ 50 %** và **nằm trên vùng khác lớn ≥ 1,5 lần** (vùng đất không chồng nhau). Rồi lan sang **bản sao** cùng góc, ô **cùng cỡ + cùng hướng** (hộp mẫu chép nhiều chỗ) và **ô xếp chồng** (chạm/cách ≤ 6 m, không lớn hơn) — chỉ trong cùng layer. **Chữ có thể lệch khung vài chục mét** (MTEXT xuống dòng khác ước tính; ảnh `previewSvg` vẽ chữ một dòng nên không thấy) — đừng đòi chữ nằm trọn trong khung. **Tìm xuyên các bản vẽ**: khung ở xref, chữ ở bản đồ chủ. Thửa nhỏ có tên dài hơn nó (chữ thò ra) không phải khung.
- **Chỉ áp cho hàng đã ghép vào lớp đất** (`ChucNangSuDungDat_A`): nhà (`NHA_BKC` có số "2,68" bên trong), cầu (`CAU BE TONG` có chữ "Cầu bê tông") cũng là chữ nhật có chữ nằm trên vùng lớn hơn nhưng là **đối tượng thật** — bản thử đầu áp cho mọi layer đã đưa 22 cầu + hàng chục nhà Lưu Nghiệp Anh vào khung nhãn (phát hiện nhờ đọc danh sách ⚠ của hồ sơ **khác** hồ sơ đang sửa). Sau mỗi thay đổi nhận dạng, chạy lại cả ba hồ sơ và đọc danh sách ⚠ mới.
- **Cleaner**: chuyển vào layer `KHUNG_Nhan_Ten` (màu xám, tên bắt đầu bằng `khung` nên web app bỏ qua và `.qgz` không vẽ), chữ giữ nguyên ở layer chữ; BAO_CAO.md ghi từng khung kèm nhãn và **⚠ xem lại**. Quyết định áp trước nhận dạng này (`quyet-dinh.json` thắng) — nếu một khung thật ra là thửa (vd. "ĐẤT MỞ RỘNG TRƯỜNG HỌC 5,4 HA", "KHU CÔNG NGHIỆP … (THEO" ở QH04 là khu quy hoạch vẽ bằng hình chữ nhật), đặt `keep` về layer đất cho layer/loại đó và ghi lý do.
- **Web app** (`/boc-tach`): hàng bảng ghép chứa khung hiện **"Cần xem"** + dòng hổ phách "N nghi khung nhãn tên (vd. …) · Bỏ qua N" (nút loại các đối tượng đó khỏi bản xuất, hoàn tác được như loại đối tượng khác). Quy tắc mẫu ghép đã lưu **không** che cờ này.
- **Khi kiểm tra**: sau khi chạy, **liệt kê mọi hình chữ nhật còn lại trên layer đất** của DXF sạch (số, kích thước, chữ gần nhất) rồi mới kết luận — lần đầu chỉ bắt khung có chữ nằm trong nên người dùng gửi ảnh còn nhiều khung.  số vùng `ChucNangSuDungDat_A` bản sạch ít hơn bản gốc đúng bằng số khung — ghi vào `chap-nhan-lech.json` nếu cổng báo; đọc danh sách khung trong BAO_CAO.md (⚠) và đối chiếu ảnh để chắc không loại nhầm thửa thật. Nếu người dùng nói "vùng này bị nhận nhầm thành thửa" mà vùng đó là hình chữ nhật có chữ: kiểm tra ngưỡng của 3 điều kiện trên trên **mọi** khung của hồ sơ (kích thước, độ phủ chữ, tỷ lệ diện tích), đừng chỉnh theo một khung.

### Làm lại Đôn Châu lần 2 (11/2026): ô nhãn còn sót sau vòng đầu
- Thêm quy tắc **ô dải cùng bề cao** (cạnh ngắn ≤ 40 m, dài ≥ 2,5 × ngắn, cùng hướng/layer, cạnh ngắn bằng một khung đã nhận ±1 m) — hộp nhãn 3 dòng của một bản vẽ cùng cao 32 m; bắt thêm 2 ô không có chữ nào trong 280 m.
- **Kiểm bằng dữ liệu, không bằng ảnh `visualHoSoGIS`**: ảnh vẽ hatch CAD (xám/olive) dưới GIS nên ô nhãn vẫn hiện dù không còn trong gdb. Dùng `scripts/gdb-rects.py <QuyHoach.gdb>` (PyQGIS): chỉ còn 6 vùng chữ nhật (nhà văn hóa nhỏ, trường mở rộng 81 × 61 m, trạm bơm, một ô Đất ở 73 × 63 m lẻ). Một ô vuông lẻ không gắn được chữ nào thì **báo người dùng**, không đoán.
- QH02 hiện trạng có ~60 hình chữ nhật trên `DAT_NNK_Tronglua` có chữ "RUỘNG LÚA"/"ĐẤT RUỘNG"/"ĐẤT TRỐNG" nằm **đúng trong** khung: đó là **thửa ruộng thật** (khung to hơn chữ nhiều lần, không nằm trên vùng khác) — luật không bắt, đúng.

### Nguồn gốc khung nhãn + thứ đã thử và hoàn tác (11/2026)
- Khung nhãn là **đường biên của một hatch** (AutoCAD đặt khung quanh chữ khi tô hatch; MTEXT nhãn bật nền chữ), không phải hatch riêng — trong IR mọi khung của một hatch có chung `handle`.
- **Cờ text box của đường biên hatch là bit 8** (không phải bit 16 = outermost, bit 16 gắn trên cả thửa thật). Bộ đọc bỏ vòng có bit 8 ngay khi dựng hatch (`normalize/build.ts`), nên khung nhãn do AutoCAD tạo không còn thành thửa. Đôn Châu QuyHoach 628 → 578 vùng, ô chữ nhật còn lại 59 → 9; An Phú Tân diện tích gần như không đổi. Đổi MTEXT thành TEXT không giúp (khung nằm trong hatch). Kiểm bằng `scripts/gdb-landuse.py` trước/sau mỗi thay đổi bộ đọc.
- Khung MTEXT thật (`TextEntity.box`) dùng khi có; web app **tự bỏ** khung mặc định, người dùng "Hoàn lại" từng hàng.

### Quy tắc khung nhãn chỉ còn "đường biên MTEXT" (11/2026, theo yêu cầu chủ dự án)
- Chỉ loại hình chữ nhật **chứa trọn khối chữ của một MTEXT** (`TextEntity.box`) với lề ≤ 1,2 × cao chữ. Đã bỏ mọi quy tắc phỏng đoán ở các mục trên (cỡ vừa chữ, ô xếp chồng, ô dải…) để không loại nhầm thửa thật.
- Đổi lại **thu hồi thấp**: QH05 chỉ 20 / ~65 khung khớp (phần còn lại do chữ đã dời/sửa sau khi tô hoặc là TEXT thường) → Đôn Châu QuyHoach vùng đất 575 → 628, còn 59 vùng chữ nhật (`scripts/gdb-rects.py`). Người làm sạch phải **xem ảnh + dùng `quyet-dinh.json`** cho phần còn lại, hoặc báo người dùng.

### Tầng "ô nghi ngờ" trong web app (11/2026)
- Ô không khớp MTEXT chính xác **không bị bỏ tự động**: `suspectBox.ts` (quy tắc cũ: cỡ vừa chữ + sát chữ, ôm chữ trên vùng khác, bản sao, cùng cỡ, xếp chồng, dải) chỉ gợi ý; web app gom vào nút "Ô nghi ngờ N" ở đầu bảng ghép để người dùng xem trên bản đồ và tự chọn xóa.
- Bộ làm sạch (`cleanCad.ts`) vẫn chỉ tách ô MTEXT chính xác; phần nghi ngờ ở bản sạch người làm sạch xem ảnh + `scripts/gdb-rects.py`, hoặc để người dùng xóa trong web app.

## Thêm từ hồ sơ An Phú Tân (11/2026; mẫu `vi-du-quyet-dinh-an-phu-tan.json`, `vi-du-chap-nhan-lech-an-phu-tan.json`)
Hồ sơ xã An Phú Tân (Vĩnh Long, KTT 105°30', ranh 5.412 ha). Bản hiện trạng QH02/QH03 là **bản khảo sát DHGIS** (không phải bản sdd thuần), bản hạ tầng QH07–QH11 đều lẫn nền quy hoạch cũ.
- **Đường viền khảo sát chồng lên hatch loại đất = tính trùng diện tích.** Cách bắt: `HienTrang.gdb` ra 8.735 ha trên ranh 5.412 ha (và `Đất sông` 3.376 ha so với 1.709 ha trong bảng thống kê). Đo diện tích các vòng khép kín theo layer (xem script đo trong lịch sử phiên: `shoelace` theo `layer`) rồi so với hatch: `Cây lâu năm` 2.162 ha ≈ hatch `HK-QH-NTM-nong nghiep khac` 2.154 ha (cùng thửa), `Mặt nước sông suối` 1.918 ha = bờ sông Hậu, `Cây hàng năm` 582 ha ⊂ hatch `HT_DAT_NN_Trongtrotkhac`, `Các đối tượng mặt đường bộ` 609 ha (thống kê giao thông 90 ha). Quyết định: bỏ hoặc đưa vào `NEN_Diahinh_*`; giữ làm vùng đất chỉ những layer đường viền **không có hatch tương ứng** (`Bề mặt là khu dân cư` → Đất ở, `Kênh mương`, `QHDD_DAT_XD_Congcong`). Sau sửa: HienTrang 5.774 ha (phần dư 360 ha là Đất ở vẽ chồng lên đất nông nghiệp — ⚠ nói rõ).
- **Tên hatch ≠ loại đất theo bảng thống kê của chính bản vẽ**: `HK-QH-NTM-nong nghiep khac` (#66cc00, 2.104 ha) là **cây lâu năm** (bảng QH02: NKH = 0 ha, CLN = 1.860,7 ha), nhưng web app ghép theo **màu ACI 72 = Đất nông nghiệp khác** và màu thắng tên layer, nên đổi `to` không có tác dụng — chỉ ghi ⚠ cho người dùng quyết (muốn đổi phải đổi màu hatch sang màu không thuộc ACI nào). `HT_DAT_NN_Trongtrotkhac` (#009800) ở QH05 = toàn bộ đất trồng trọt (CLN + lúa + HNK ≈ 2.300 ha), chú giải bản vẽ chỉ có 5 lớp nông nghiệp.
- **Hố ga là hatch nhỏ trên layer ống, không phải nhà**: cleaner/web app đọc 434 hatch của `THOAT NUOC MUA` (QH10) và 162 hatch của `THOAT NUOC THAI` (QH11) thành `KTCQ_Nha_Congtrinh`. Quyết định `kind: polygon` → `HTKT_TN_Hoga_Nuocmua` / `HTKT_TN_Hoga_Nuocthai`. Layer `HT_Nuoc THAI_Ho ga` (343) nằm trong bản đồ thoát nước **mưa** QH10 (tên layer là bản copy từ bản nước thải) → theo bản đồ, không theo tên layer.
- **Hai bản đồ thoát nước riêng (QH10 mưa, QH11 thải)**: ở QH11 ống nước thải nằm ở `D800` (136 nét + 1.180 chữ "L…-D800-i=…"), `Thoat phan 50` (206) và `THOAT NUOC THAI` (324); layer `THOAT NUOC MUA` còn lại là mạng nước mưa vẽ nền (bỏ, đã có ở QH10). Kiểm bằng bản in PDF: tổng ống thải 213 km (gdb) so với 187,8 km (bảng QH-11), ống mưa 235 km so với 209 km (bảng QH-10).
- **`trucchay` (QH09, 2.689 nét) KHÔNG phải tuyến ống** — là ký hiệu trụ cứu hỏa vẽ rã (bảng QH-09: 440 trụ PCCC; ~6 nét mỗi trụ, nét nhỏ màu cam dọc ống). Ống thật là `CNWC` (198 nét). Một lần đã đoán nhầm sau khi chỉ nhìn bản đồ nhỏ; xem lại ảnh phóng to trước khi đổi quyết định mặc định. **Đã xử lý**: cleaner thêm một điểm cho mỗi ký hiệu trụ (`HTKT_CN_Trucuuhoa`, gộp nét bắc cầu cách ≤ 3 m) → `CongtrinhCapNuocPCCC_P` 224 điểm (224 vòng tròn trong 2.689 nét; bảng in ghi 440 — chênh lệch hỏi bên thiết kế). Kiểm số điểm bằng số vòng tròn của ký hiệu, đừng tin số nhóm một lượt (ra 435).
- **Layer DHGIS lạ**: `DUONG_DIEN` (3.164 nét trắng = cột điện/hướng, như Đôn Châu), `ENTPLINETUYEN` (254 nét rộng 4–20 m kiểu DASHDOT2 = tim đường tỉnh/huyện), `Level 4` (kiểu nét `RgXaxd` = ranh xã), `Cống giao thông (C)`/`Cầu giao thông` (công trình giao thông, cleaner đoán thành ống cấp nước ở QH03), `Đường bờ nước`/`Ranh giới phủ bề mặt`/`Kênh mương`/`Ranh giới` ở QH03 (nền thủy văn, bị đọc thành ống cấp nước/thoát nước mưa: 400 + 1.414 nét — ghi `chap-nhan-lech.json`).
- **24.299 nét `QHDD_DAT_KHAC_Matnuoc`** trên sông Hậu ở QH04–QH07: nét ngắn kiểu hiệu ứng mặt nước, không thành thửa → bỏ (bản in không có).
- **Bản nháp** `TAI LIEU BAN DO` (điện, TTLL, nước): cùng số đối tượng hạ tầng với bản chính (H×138, dien tram×106, EE-22×55, trucchay×2.689, CNWC×198…), chỉ khác là còn nhúng nền quy hoạch cũ → không mang dữ liệu mới; không dùng. Xref `XR- QH NEN HA TANG` (QH08–QH11) thiếu nhưng các bản này cũng tham chiếu `XREF NEN HA TANG.dwg` (có trong thư mục) nên không mất nền.
- **Khung chữ MTEXT đã xử lý ở bộ đọc** (cờ text box bit 8): QH02 bỏ 9.826 vòng, QH03 9.845 (xem CLAUDE.md "Cờ text box là bit 8"); 0 ô nghi ngờ trên layer đất sau đó (các ô còn lại ở layer `Nhà`/`0` là nhà).
- **Biển số tuyến ngoài ranh — kiểm cả khung và rác** (An Phú Tân, người dùng mở `.qgz` thấy "915/913 không có viền" và chữ "440", "250", "100 555" nằm ngoài ranh): khung hình thoi có thể là đường 5 điểm cờ `closed` tắt (đỉnh cuối trùng đỉnh đầu) — nhận như đường khép kín; ô bảng khối lượng/chú giải (số 3 chữ số, khung chữ nhật cạnh ngang/dọc) **không** phải biển số: biển số ngoài ranh phải nằm sát một tuyến đường đã giữ. Số quốc lộ 1–2 chữ số ("54") chỉ nhận khi có khung hình thoi/tròn bao quanh **và đứng ngoài ranh** (số mặt cắt "1…5" của bản đồ giao thông cũng cao như biển, và QH03 có 11 số mặt cắt trong vòng tròn bên trong ranh). Cách kiểm sau khi làm sạch: liệt kê chữ trên layer `HTKT_GT_Kyhieutuyen` của từng tệp sạch — mỗi bản đồ chỉ nên có vài biển số thật (915, 913, 54…) và số khung `KYHIEU_Congtrinh_Bienso` bằng số biển; thấy hàng chục số "1", "2", "3"… hay "440" là sai. Khóa `"chữ biển số"` trong `chap-nhan-lech.json` cho phép cổng chấp nhận bản sạch bỏ các số của bảng.
- **Vùng cùng loại chồng nhau trong HoSoGIS** (An Phú Tân): nguồn chủ yếu là **trong cùng một bản vẽ** — hatch chồng hatch cùng layer, các đường viền khảo sát cùng loại chồng nhau (`Bề mặt là khu dân cư`), và đường viền chồng lên hatch của cùng loại đất — chứ không phải do gộp nhiều bản đồ (chỉ 5/58 nhóm). Web app nay hợp chúng thành một vùng (`overlap.ts`); đo bằng `scripts/gdb-overlaps.py`. Chồng nhau còn lại sau hợp là vùng có hai tên khác nhau (cố ý giữ riêng) hoặc sliver < 1 m². Khác với chồng nhau **khác loại** (đất ở vẽ đè lên đất nông nghiệp ở bản khảo sát) — phần này không tự hợp được, ghi ⚠ cho người dùng.
- **Số biển số mất trên web app dù bản sạch có** (11/2026): web app nạp bản vẽ **thô** (số "915" trên layer `0`, khung hình thoi trên layer `TEXT-giao thong-Ten duong`) nên số rơi vào `SHEET_LAYER` của `cadSource` và biến mất khỏi nhóm CAD, chỉ còn khung. Đã sửa bằng quy tắc "chữ giống biển số đứng trong khung hình thoi/tròn thì giữ bất kể layer" (`looksLikeRouteSign` + `signFrameBox`, dùng chung với cleaner). Khi người dùng báo mất ký hiệu trên web app, kiểm **cả hai đường** (bản sạch và bản thô) trước khi kết luận.


## Thêm từ hồ sơ Ngũ Lạc và Hàm Giang (12/2026; mẫu `vi-du-quyet-dinh-ngu-lac.json`, `vi-du-quyet-dinh-ham-giang.json`)

Hai xã Vĩnh Long (Trà Vinh cũ), cùng một đơn vị tư vấn nên cùng bộ layer; mỗi bản đồ 0,4–1,1 triệu đối tượng (chạy với `NODE_OPTIONS=--max-old-space-size=14000`, 4 GB thì hết bộ nhớ).

| Layer | Thật ra là | Quyết định |
|---|---|---|
| `KE BE TONG` (Ngũ Lạc, ~990.000 nét 0,6 m + 25.000 chữ) | toàn bộ bản đo khảo sát nổ ra từ block (ký hiệu cây) | bản hiện trạng: nét → `NEN_Diahinh_Khaosat`; bản quy hoạch: bỏ (nhãn trùng `KS_GhiChu`) |
| `BO_DAT` (Hàm Giang bản quy hoạch, 419.000) | cả bản đo đạc gộp vào một layer: nét xám 3 m (ký hiệu cây), 9 nét hồng = mép sông, 1 nét đỏ 62 km = ranh khảo sát, chữ xanh = tên kênh | lọc theo màu bằng **`ifColor`**: hồng → `NEN_Diahinh_Songho`, đỏ → `NEN_Diahinh_Ranhkhaosat`, chữ xanh → `BV_Chu_Tenkenh`; nét xám bỏ (vượt giới hạn nền, nền đo đạc đầy đủ ở bản hiện trạng) |
| `KH_ThucVat` (Hàm Giang hiện trạng, 362.000) | ký hiệu cây khảo sát | bỏ — quy tắc mặc định đưa nhầm vào viền thửa/đất lúa |
| `0` nét xám DASHED 75.000 (Hàm Giang) | nền giải thửa | `NEN_Giaithua`; chữ của layer 0 (TRỤ SỞ ẤP, TRƯỜNG TH) → `BV_Chu_Chucnang` |
| `nen`, `5`, `30` (hiện trạng), `7/32…60` (Ngũ Lạc) | nền địa chính: thửa, số thửa, mã loại đất | `NEN_Giaithua`, `NEN_Giaithua_Chu` |
| `kenh`, `21`, `22` | mép bờ kênh | `NEN_Diahinh_Songho` |
| `39` | đường dẫn ghi chú (nét gãy có dấu +) | bỏ — mặc định trên bản thoát nước thành tuyến nước mưa |
| `00-VONGTRONCHITIEU`, `VONG_CT` | vòng tròn chỉ tiêu ô quy hoạch | nét → `KHUNG_Chitieu`, chữ → `BV_Chu_Chucnang` (mặc định thành ống/đường dây trên bản hạ tầng) |
| `eTRAMD`, `EK220HH/EK500HH` | trạm biến áp / đường dây cao thế | chỉ là dữ liệu trên bản cấp điện; trên bản khác bỏ |
| `AUDIT_D_…` (Hàm Giang) | viền vòng xuyến, mép đường dài 350–400 m | bỏ — mặc định trên bản hạ tầng sinh **điểm công trình giả** (`KYHIEU_Congtrinh_*` + POINT) |
| `GIAO THONG` trên bản cấp nước | nét đường rộng 18,6 m chép sang | bỏ (mặc định thành ống cấp nước) |
| `30`, `45`, `4` trên bản hạ tầng | viền thửa / mép đường chép sang | bỏ; trên bản sdd/không gian → `BV_Vienthua` |
| `49` | dải nét đứt 30 m dọc kênh = hành lang | `KHUNG_Hanhlang` (để nhìn, không có lớp TT16) |
| `ranh -ddc-mới` | ranh điểm dân cư mới | `KHUNG_Ranh_Diemdancu` |
| `RANH AP` / `RANHAP` / `Level 10` | ranh ấp + tên ấp | `BV_Rg_ap`, `BV_Ten_Diadanh` (mặc định `BV_Rg_capcoso`) |
| `BV_Rg_lapquyhoach` 29 km hở (Hàm Giang) | đoạn ranh khác ranh 6.082 ha | `BV_Rg_capcoso`; ranh thật là `QH_Ranh giới huyện` (kiểu nét ranh lập QH) |
| `DH-SONG` (Ngũ Lạc, bản giao thông) | sông Cây Xoài, rạch Sâu Âu tô xanh | `NEN_Diahinh_Songho` ⚠ — bản gốc đọc 30 vùng thành "Lòng đường" |
| `DUONG_DIEN` (Hàm Giang, mọi bản quy hoạch) | ký hiệu cột điện khảo sát 1,9 m chép sang | bản hiện trạng: `HTKT_CD_Duongday`; các bản khác `NEN_Diahinh_Cotdien` — bản gốc đọc 9.554 nét thành đường dây quy hoạch |
| `Nha vh ap` (Hàm Giang) | khung nhỏ đỏ = nhà văn hóa ấp | bản sử dụng đất: `KTCQ_Congtrinhxaydung`; bản khác bỏ; chữ → `BV_Chu_Chucnang` |
| `CAU BE TONG` polygon (Hàm Giang) | 28 mảnh hatch suy biến của ký hiệu cầu | bỏ — cầu lấy từ nét |
| `H-DUONG` trên bản cấp nước | mép đường chép sang | bỏ (mặc định thành công trình cấp nước) |
| `BV_Rg_caphuyen` nét thẳng đứng/ngang ra ngoài ranh (Hàm Giang 3.1) | **đường dẫn chú thích** kéo từ địa điểm ra ô ghi chú | tự bỏ (`isLeaderLine`) — trước đó thành ranh cấp cơ sở |
| `BV_Rg_capxa` hình chữ nhật 1,75 × 2,1 km (Hàm Giang 3.SDD) | khung "BẢNG THỐNG KÊ CÁC ĐIỂM DÂN CƯ" | tự bỏ (`isSheetFrameOnBoundaryLayer`) |
| `HTKT_GT_Timduong` ô nét đứt ngoài ranh (Hàm Giang 3.1) | mẫu chú giải tim đường | tự bỏ (hình chữ nhật thẳng trục nằm hẳn ngoài ranh) |

**Bài học chung**: trên bản đồ hạ tầng, mọi layer mà quy tắc không nhận ra đều bị đoán thành mạng của chính bản đồ (⚠ `HTKT_CN_Ongcapnuoc`, `HTKT_TN_Tuyen_Nuocmua`…). Ở hồ sơ mà mọi bản đồ chép cùng một nền (viền thửa, trạm điện, vòng chỉ tiêu), **đọc từng ⚠ của bản hạ tầng** — gần như tất cả là nền chép sang, phải `drop`. Tên tệp dính liền (`HIENTRANGHAMGIANG`, `BDSDĐ-GD 2040-2050`) và tiêu đề sau "TÊN BẢN VẼ:" giờ được `roles.ts` đọc đúng; năm của giai đoạn "2040 - 2050" là năm cuối.


### Đường dẫn chú thích, khung bảng (quy tắc hình học, mọi hồ sơ)
Chủ dự án khoanh trên ảnh: các nét mảnh **thẳng đứng/ngang** kéo từ một địa điểm ra ô ghi chú ngoài ranh là *đường dẫn chú thích* của kiến trúc sư; hình chữ nhật cạnh song song khung giấy là khung bảng/chú giải. Ranh, đường, mạng hạ tầng không bao giờ vẽ như vậy, nên cleaner (và `cadSource`) **tự bỏ** theo hình học, trước mọi quyết định theo layer: `isLeaderLine` (hở, 2–4 đỉnh, rộng ≤ 1, mọi đoạn vuông góc khung giấy, ≥ 300 m, một đầu ngoài ranh; trừ layer hạ tầng/đường/sông) và `isSheetFrameOnBoundaryLayer` (chữ nhật thẳng trục trên layer ranh ≥ 100 m, hoặc nằm hẳn ngoài ranh ≥ 20 m). Xem dòng "Bỏ" trong `BAO_CAO.md` để chắc không lẫn nét thật; nếu một đường dây/ống thật bị bỏ thì ghi quyết định `keep` cho layer đó (quyết định không thắng được quy tắc này — báo để sửa quy tắc).

### Lưới tọa độ của tờ bản vẽ (quy tắc hình học, mọi hồ sơ)
Lưới tọa độ (đường thẳng đúng trục, cách đều 1.000/2.000 m, kéo ra ngoài khung) đôi khi nằm chung layer với mép đường (Ngũ Lạc `H-DUONG`, Hàm Giang) và thành "Tim đường" có tên trong gdb. `coordinateGrid` (`inventory.ts`) coi là ngoài ranh: ≥ 3 đường thẳng đúng trục trên một layer, cách nhau bội số của một bước ≥ 100 m, mỗi đường vắt qua **cả hai phía** khung ranh — nên cả bản sạch, gdb và `.qgz` đều bỏ. Chỉ thấy được trên ảnh CAD đè GIS (đường đỏ kẻ ô vuông qua cả xã): **luôn xem `giaothong_toancanh.png`** sau khi xuất.

## Thêm từ hồ sơ An Trường, Lưu Nghiệp Anh (làm lại), Tập Sơn (12/2026; mẫu `vi-du-quyet-dinh-an-truong.json`, `vi-du-quyet-dinh-tap-son.json`, `vi-du-quyet-dinh-luu-nghiep-anh-v2.json`)

| Layer | Thật ra là | Quyết định |
|---|---|---|
| `DUONG_NHUA`, `DUONG_BETONG`, `DUONGMON` (khảo sát) | **hai mép mặt đường** (cặp nét song song, độ rộng 0) — web app đọc thành tim đường nên mỗi đường ra hai "tim" | `HTKT_GT_Longduong_<Nhua/Betong/Duongmon>`; trên bản quy hoạch là viền của vùng tô mặt đường → `BV_Vienthua` |
| `HTKT_GT_Nongthon` | cùng layer hai thứ: nét rộng ≥ 4 m = tim đường, nét mảnh = hai mép | `maxWidth: 0` → `HTKT_GT_Heduong` |
| `DUONG_DIEN`, `block-kihieu` | ký hiệu cột điện 2 m, không phải tuyến điện (lần đầu làm Lưu Nghiệp Anh đọc thành 2.025 "đường dây") | `NEN_Diahinh_Cotdien` |
| `H`, `VE`, `tram bien ap`, `TRAM BIEN AP LUOI TREN COT`, `DAT_XD_Congcong` **màu đỏ trên bản cấp điện** | mảnh của ký hiệu trạm biến áp | `KYHIEU_Congtrinh_Trambienap` + `point: HTKT_CD_Trambienap` |
| `HT_Nuoc THAI_Ho ga` | chữ "L.…D…-i=…", gạch chân và mũi tên hướng chảy của nhãn cống | chữ → `HTKT_TN_Ghichu`, nét/hatch → `KYHIEU_Congtrinh_Huongthoatnuoc` |
| `HT_Nuoc mua_Ho ga` | hố ga: mỗi ký hiệu có 2 hatch nửa ô → đếm đôi | `KYHIEU_Congtrinh_Hoga` + `point: HTKT_TN_Hoga_Nuocmua`, `gap: 0.3` |
| `Thoat nuoc` (Tập Sơn) | cống nước **thải** theo chú giải (tên layer không nói) | `HTKT_TN_Tuyen_Nuocthai` |
| đoạn 11–22 m cuối tuyến cống mưa, cạnh chữ "MIỆNG XẢ D…" | miệng xả | `KYHIEU_Congtrinh_Miengxa` + `point: HTKT_TN_Miengxa_Nuocmua` → `CongTrinhCBKT_P` "Miệng xả" |
| `QH-TT` màu `#00cc99` | ký hiệu bưu điện vẽ trên layer cáp | `ifColor` + `point: HTKT_TTLL_Buudien`, `gap: 10` |
| `8`, `14`, `32`, `Level 10/35/40` | ký hiệu khảo sát bị rã, đoạn DGN lẻ | bỏ |

- **Đọc chú giải của từng bản đồ trước khi tin tên layer**: loại nước (mưa / thải), hiện hữu / xây mới, tim / mép đường đều chỉ có ở chú giải.
- **Xref hiện trạng nằm dưới bản quy hoạch** (`XR_hientrang…`, `Xr_Khao sat…`): cleaner giữ nó làm nền `NEN_Hientrang_*` ở bản quy hoạch và ghi riêng một bản đồ `HT_Hien trang tu xref_TT16.dxf` để `HienTrang.gdb` có dữ liệu.
- **Hồ sơ mới không gửi lại bản hiện trạng**: dùng lại DXF hiện trạng đã sạch của lần trước (cùng ranh), sửa tên layer theo bài học mới, và nói rõ với người dùng.
- **Chú thích có mũi tên (MULTILEADER)**: chữ của chú thích được giữ, đường dẫn ra layer `KYHIEU_Duongdan` (vẽ từ đầu mũi tên tới chữ). Web app dùng nó để biết tên đứng ngoài lô thuộc về lô nào — đừng bỏ layer này như rác.

## Thêm từ hồ sơ Nhị Trường, Vinh Kim (12/2026; mẫu `vi-du-quyet-dinh-nhi-truong.json`, `vi-du-quyet-dinh-vinh-kim.json`)

| Layer | Thật ra là | Quyết định |
|---|---|---|
| `HTKT_GT_Duongtinh/Duongxa/Nongthon/Noidong/Quoclo` | nét rộng 2–60 m = tim đường, hai nét mảnh hai bên = **lộ giới** | `maxWidth: 0.5` → `HTKT_GT_Logioi` (web app: `ChiGioiDuongDo_L`); bản hiện trạng → `HTKT_GT_Longduong` |
| `HTKT_CD_Tuyen 110/220/500 kV` kiểu nét `HIDDEN` | hai mép hành lang an toàn, tim tuyến là nét liền | `ifLine: hidden` → `HTKT_CD_Hanhlangantoan` (`HanhLangAnToan_L`) |
| `0` trên bản cấp nước, nét `DASHDOT` | **toàn bộ ống cấp nước** (web app bản thô bỏ hoặc đọc thành đường) | `ifLine` → `HTKT_CN_Ongcapnuoc` |
| `0`, `H`, `AUDIT_…` theo màu/độ rộng | ký hiệu trạm biến áp (đỏ), trạm cấp nước (xanh), bưu điện `#00cc99`, trạm xử lý nước thải | `KYHIEU_Congtrinh_*` + `point` |
| `TH_Cống thoát nước chung` ≤ 25 m | ngoặc miệng xả, không phải đoạn cống | `maxSize: 25` + `point: HTKT_TN_Miengxa_Nuocmua` |
| `TRU PHAT SONG` (chữ) | chữ viết ngay tại vị trí trụ, không có ký hiệu | `kind: text` + `point: HTKT_TTLL_TramBTS` (chữ cũng thành điểm khi quyết định ghi rõ `kind: text`) |
| `GT-mat cat` | mũi tên + số của ký hiệu mặt cắt (404 hatch từng thành "Lòng đường") | `KYHIEU_Matcat` trên bản giao thông, bỏ ở bản khác |
| `Sodo_GiaothongVungtinh`, `35`, `26` | sơ đồ vùng tỉnh, nền chép sang mọi bản hạ tầng | bỏ |

- **Xref đọc ra 0 đối tượng là lỗi đọc, không phải xref rỗng**: LibreDWG (mã 64/68) có khi mất bản ghi `*Model_Space` dù đã giải mã đủ đối tượng. Bộ đọc nay tự khôi phục (`recoverModelSpace`), nhưng bản kiểm kê ghi xref nặng vài MB mà 0 đối tượng thì phải dừng lại tìm nguyên nhân.
- **Bản đồ mang tên xref** (`XREF-…-QH03-SO DO TO CHUC KHONG GIAN`): tên có "sơ đồ/bản đồ" + loại bản đồ mà hồ sơ không có bản nào khác thì nó là một bản đồ riêng (ở Vinh Kim: nơi duy nhất có quy hoạch sử dụng đất).
- **`Xref_KSHT` / `KSCT` / `Khao sat`** là khảo sát hiện trạng → `HienTrang`, kể cả khi bản đồ quy hoạch nạp nó.
- **Bản sử dụng đất không ghi năm** nằm cạnh bản 2030 và 2050 là bản nháp: chỉ dùng năm cuối.
- Số 3 chữ số trên `Defpoints` không phải biển số tuyến: ghi vào `chap-nhan-lech.json`.

## Bản hiện trạng Vinh Kim (12/2026)

| Layer | Thật ra là | Xử lý |
|---|---|---|
| `Level 53` | số thửa, loại đất, **họ tên chủ đất**, địa chỉ (11.853 chữ) | `drop` — dữ liệu cá nhân |
| `Level 22` | tim kênh, rạch (nét mảnh giữa dòng, cạnh chữ "Kênh", "Rạch") | `NEN_Diahinh_Timkenh` (mặt nước đã có hatch) |
| `Level 27` | hai nét gạch qua kênh = ký hiệu cầu | `KYHIEU_Congtrinh_Cau`; cầu lấy ở khảo sát |
| `Level 20` | chữ "Đường bê tông", "Bờ kênh"… | tự nhận (tên đường / chữ) |
| `Level 7` | nét đứt đỏ dọc bờ sông lớn, không ghi tên | `NEN_Diahinh_Bosong`, ⚠ |
| `ranh-ap` (1 vòng) | vòng lẻ, không trùng ranh ấp nào | `NEN_Diahinh_Ranhap`, ⚠ |
| layer `0`, đỏ, rộng ≥ 0,9 | khung + tam giác trạm biến áp, cạnh chữ "TBA (…KVA)" | `KYHIEU_Congtrinh_Trambienap` + `point` |
