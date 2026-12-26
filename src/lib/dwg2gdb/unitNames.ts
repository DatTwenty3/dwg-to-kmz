// Names of administrative / residential units written on a drawing.

/** Administrative / residential unit words a label starts with → phanLoai. */
const ADMIN_PREFIX: [RegExp, string][] = [
  [/^(XÃ|X\.)\s*/, 'Xã'],
  [/^(PHƯỜNG|P\.)\s*/, 'Phường'],
  [/^(THỊ TRẤN|TT\.)\s*/, 'Thị trấn'],
  [/^ẤP\s+/, 'Ấp'],
  [/^KHÓM\s+/, 'Khóm'],
  [/^THÔN\s+/, 'Thôn'],
  [/^BẢN\s+/, 'Bản'],
  [/^TỔ DÂN PHỐ\s+/, 'Tổ dân phố'],
  [/^KHU PHỐ\s+/, 'Khu phố'],
  [/^ĐẶC KHU\s+/, 'Đặc khu'],
  [/^XÓM\s+/, 'Xóm'],
  [/^LÀNG\s+(?!NGHỀ)/, 'Làng'],
];
/** Units named by a number ("ẤP 1", "KHÓM 4", "PHƯỜNG 12B"): after the word written out only — "P. 7", "KP 3" are rooms and plots. */
const NUMBERED_UNIT = /^(?:ẤP|KHÓM|THÔN|BẢN|XÓM|PHƯỜNG|KHU PHỐ|TỔ DÂN PHỐ)\s+(?:SỐ\s+)?\d{1,3}\s?[A-D]?$/;

/**
 * "ẤP TRÀ SẤT" → { name: "ẤP TRÀ SẤT", kind: "Ấp" }. Labels about several units ("XÃ A VÀ XÃ B", neighbours),
 * directions ("HƯỚNG ĐI XÃ…") and long sentences are not names.
 */
export function adminName(raw: string): { name: string; kind: string } | null {
  const name = raw.replace(/\s+/g, ' ').trim().normalize('NFC');
  if (name.length < 4 || name.length > 40) return null;
  const up = name.toLocaleUpperCase('vi');
  if (/ VÀ |[,;:()]/.test(up) || up.split(' ').length > 7) return null;
  for (const [re, kind] of ADMIN_PREFIX) {
    const m = re.exec(up);
    if (!m) continue;
    // "BẢN ĐỒ VỊ TRÍ", "BẢN VẼ SỐ 5" are no villages.
    // "TT. DƯỠNG SINH", "TT Y TẾ": trung tâm, not thị trấn.
    if (/^TT/.test(m[0]) && /^(DƯỠNG (SINH|LÃO)|Y TẾ|VĂN HÓA|VĂN HOÁ|THỂ (DỤC|THAO)|TDTT|VHTT|THƯƠNG MẠI|DỊCH VỤ|HÀNH CHÍNH|GIÁO DỤC|HỌC TẬP|DẠY NGHỀ|NUÔI DƯỠNG|BẢO TRỢ|ĐIỀU DƯỠNG|KHU VỰC|XÃ|PHƯỜNG|ẤP|LOGISTICS?|ĐÀO TẠO|NGHIÊN CỨU|KHUYẾN NÔNG|SINH HOẠT|HỘI NGHỊ|TRIỂN LÃM|CHÍNH TRỊ|PHỤC (VỤ|HỒI)|KỸ THUẬT)( |$)/.test(up.slice(m[0].length).trim())) return null;
    if (kind === 'Bản' && /^(ĐỒ|VẼ|SAO|KÊ|THUYẾT|TIN|QUYỀN|CHẤT|ĐĂNG)(\s|$)/.test(up.slice(m[0].length))) return null;
    if (/\p{L}{2}/u.test(up.slice(m[0].length)) || /^\p{L}/u.test(up.slice(m[0].length)) || NUMBERED_UNIT.test(up)) return { name, kind };
  }
  return null;
}
