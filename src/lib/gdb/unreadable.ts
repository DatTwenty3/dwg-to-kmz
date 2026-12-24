// Classes of an uploaded geodatabase whose table cannot be read: named to the user, never replaced by an empty class.

export interface UnreadableClass {
  db: string;
  cls: string;
  /** Features its header says it holds; null = unknown. */
  rows: number | null;
  reason: string;
}

/** "QuyHoach / ChucNangSuDungDat_A (622 đối tượng): lý do" */
export const unreadableText = (u: UnreadableClass) => `${u.db} / ${u.cls}${u.rows === null ? '' : ` (${u.rows.toLocaleString('vi-VN')} đối tượng)`}: ${u.reason}`;
