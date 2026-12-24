// The browser ran out of memory: said in words the user can act on, wherever it happens.
export const isOutOfMemory = (e: unknown) => /out of (WASM )?memory|cannot enlarge memory|array buffer allocation failed|invalid (array|typed array) length|allocation failed/i.test(e instanceof Error ? e.message : String(e));
export const READ_OUT_OF_MEMORY = 'Máy không đủ bộ nhớ để đọc file này. Hãy đóng bớt tab và ứng dụng khác rồi mở lại, hoặc bỏ bớt đối tượng không cần trong bản vẽ.';
