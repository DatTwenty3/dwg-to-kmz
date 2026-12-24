// The served LibreDWG module starts with 128 MB instead of 1 GB and still reads drawings (scripts/libredwg-memory.mjs).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDwg } from '@/lib/cad';
import { lowerStartMemory, memoryLimits, START_PAGES } from '../../../scripts/libredwg-memory.mjs';
import { FIXTURE_DWG, WASM_DIR } from '../fixtures';

describe('memory of the LibreDWG module', () => {
  const original = new Uint8Array(readFileSync(join(WASM_DIR, 'libredwg-web.wasm')));
  it('the patch lowers the minimum only', () => {
    const patched: Uint8Array = lowerStartMemory(original);
    expect(memoryLimits(patched)).toMatchObject({ min: START_PAGES, max: memoryLimits(original).max });
    expect(patched.length).toBe(original.length);
    expect(patched.filter((b, i) => b !== original[i]).length).toBeLessThanOrEqual(3);
  });
  it('refuses a module it does not know', () => {
    expect(() => lowerStartMemory(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]))).toThrow(/no memory section/);
  });
  it('reads the Ninh Kiều drawing the same', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ledat-wasm-'));
    writeFileSync(join(dir, 'libredwg-web.wasm'), lowerStartMemory(original));
    const buf = readFileSync(FIXTURE_DWG);
    const read = (wasmBaseUrl: string) => parseDwg(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), { wasmBaseUrl });
    const [a, b] = [await read(WASM_DIR), await read(dir)];
    expect(b.entities.length).toBe(a.entities.length);
    expect(b.warnings).toEqual(a.warnings);
    expect(b.bbox).toEqual(a.bbox);
  }, 30_000);
});
