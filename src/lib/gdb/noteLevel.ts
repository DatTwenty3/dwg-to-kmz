// What a note of the export / normalisation asks of the user, so the ones that need a look are not lost among the forty
// lines that only tell what was done.

export type NoteLevel = 'bad' | 'look' | 'done';

/** Something could not be done, or the check after writing still finds something. */
const BAD =
  /không (?:tính|đọc|kiểm lại|tìm|giữ lại) ?được|(?:^|[^\p{L}])chưa (?:kiểm|sửa|cập nhật)|kiểm topology sau khi ghi còn|còn \d[\d.]* vùng không hợp lệ|không tìm thấy ranh|không được cắt|đọc chưa đúng|còn khoảng .* không tính|lỗi khi/iu;
/** Done, but the result should be looked at (land added, a choice made for the user, things left out). */
const LOOK = /xem lại|xem tay|kiểm tra lại|đối chiếu|khác loại|không khép kín|không được chép|để trống|không có hình học|nằm ngoài nhóm|không xác định/iu;

export const noteLevel = (note: string): NoteLevel => (BAD.test(note) ? 'bad' : LOOK.test(note) ? 'look' : 'done');

const RANK: Record<NoteLevel, number> = { bad: 0, look: 1, done: 2 };

/** The notes that need the user first, in their own order otherwise. */
export function sortNotes(notes: readonly string[]): { text: string; level: NoteLevel }[] {
  return notes.map((text) => ({ text, level: noteLevel(text) })).sort((a, b) => RANK[a.level] - RANK[b.level]);
}
