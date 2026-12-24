// Classes of an uploaded geodatabase whose table cannot be read: named to the user, never replaced by an empty class.

export interface UnreadableClass {
  db: string;
  cls: string;
  /** Features its header says it holds; null = unknown. */
  rows: number | null;
  reason: string;
  /** Only these rows of the class: the others are in the result. */
  partly?: boolean;
}

export const brokenRowsText = (c: { rowCount: number; badRows?: ReadonlySet<number> }) =>
  `${(c.badRows?.size ?? 0).toLocaleString('vi-VN')}/${c.rowCount.toLocaleString('vi-VN')} dòng hỏng trong file`;

/** "QuyHoach / ChucNangSuDungDat_A (622 đối tượng): lý do" */
export const unreadableText = (u: UnreadableClass) => `${u.db} / ${u.cls}${u.rows === null || u.partly ? '' : ` (${u.rows.toLocaleString('vi-VN')} đối tượng)`}: ${u.reason}`;
