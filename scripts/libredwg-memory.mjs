// LibreDWG's WebAssembly module asks for 1 GB of memory before reading anything (INITIAL_MEMORY of its build), which
// weak machines and phones cannot give. It can grow by itself (up to 4 GB), so the minimum is lowered to 128 MB in the
// copy served from public/wasm/ — the only change made to that GPL-3.0 binary, and this script is its source.
export const START_PAGES = 2048; // × 64 KB = 128 MB

/** [offset of the minimum, its length in bytes, minimum, maximum] of the memory section. */
export function memoryLimits(bytes) {
  let i = 8; // magic + version
  const leb = () => {
    let r = 0;
    let shift = 0;
    let b;
    do {
      b = bytes[i++];
      r += (b & 127) * 2 ** shift;
      shift += 7;
    } while (b & 128);
    return r;
  };
  if (bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) throw new Error('not a WebAssembly module');
  while (i < bytes.length) {
    const id = bytes[i++];
    const size = leb();
    const end = i + size;
    if (id === 5) {
      const count = leb();
      const flags = leb();
      if (count !== 1 || flags !== 1) throw new Error(`memory section not as expected (count ${count}, flags ${flags})`);
      const at = i;
      const min = leb();
      const length = i - at;
      return { at, length, min, max: leb() };
    }
    i = end;
  }
  throw new Error('no memory section');
}

/** A copy of the module starting with START_PAGES. Throws when the module is not the one this was written for. */
export function lowerStartMemory(bytes) {
  const m = memoryLimits(bytes);
  if (m.min <= START_PAGES) return bytes;
  if (m.max < 32768 || m.length < 2) throw new Error(`libredwg-web.wasm: unexpected memory limits (${m.min}–${m.max} pages) — check scripts/libredwg-memory.mjs after upgrading the package`);
  const out = Uint8Array.from(bytes);
  // Same number of bytes (LEB128 may be padded), so nothing after it moves.
  let v = START_PAGES;
  for (let k = 0; k < m.length; k++) {
    out[m.at + k] = (v & 127) | (k < m.length - 1 ? 128 : 0);
    v >>= 7;
  }
  if (v || memoryLimits(out).min !== START_PAGES) throw new Error('libredwg-web.wasm: the memory patch did not apply');
  return out;
}
