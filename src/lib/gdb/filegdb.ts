// Minimal reader for Esri File Geodatabase (ArcGIS 10.x / Pro, table format version 3) — pure, no DOM.
// Enough to list feature datasets, feature classes, their fields and attribute values; geometries are skipped.
// Format notes follow the OpenFileGDB reverse-engineering (GDAL `filegdbtable.cpp`):
//   aXXXXXXXX.gdbtable  = header (40 B) + rows; field description section at the offset in the header.
//   aXXXXXXXX.gdbtablx  = row offsets (16 B header, `offsetSize` bytes per row, 0 = deleted row).
//   a00000001 = GDB_SystemCatalog (table id → name), a00000004 = GDB_Items (datasets/classes + XML definitions).

export type GdbFieldType =
  | 'int16'
  | 'int32'
  | 'float32'
  | 'float64'
  | 'string'
  | 'datetime'
  | 'objectid'
  | 'geometry'
  | 'binary'
  | 'raster'
  | 'guid'
  | 'globalid'
  | 'xml'
  | 'int64'
  | 'date'
  | 'time'
  | 'datetimeoffset';

const TYPE_CODES: GdbFieldType[] = [
  'int16',
  'int32',
  'float32',
  'float64',
  'string',
  'datetime',
  'objectid',
  'geometry',
  'binary',
  'raster',
  'guid',
  'globalid',
  'xml',
  'int64',
  'date',
  'time',
  'datetimeoffset',
];

export interface GdbField {
  name: string;
  alias: string;
  type: GdbFieldType;
  /** Max characters for strings, else 0. */
  length: number;
  nullable: boolean;
  /** Geometry field: coordinate origin / scale used to decode the shapes. */
  geom?: GeomParams;
}

export interface GeomParams {
  xOrigin: number;
  yOrigin: number;
  xyScale: number;
  hasZ: boolean;
  hasM: boolean;
  /** Extent stored in the field description [xmin, ymin, xmax, ymax] (GDAL-written tables leave the XML one nil). */
  extent?: [number, number, number, number];
}

export type GdbValue = string | number | null;

export interface GdbTable {
  fields: GdbField[];
  /** Number of live (non-deleted) rows from the header. */
  rowCount: number;
  /** Rows as objects keyed by field name (ObjectID included, geometry/binary/raster omitted). */
  rows(limit?: number): Generator<Record<string, GdbValue>>;
  /** Rows with the raw shape blob of the geometry field (null when empty). */
  features(): Generator<{ row: Record<string, GdbValue>; shape: Uint8Array | null }>;
  /** Rows (by index) found broken so far: left out of rows() / features(). */
  badRows: ReadonlySet<number>;
}

export class GdbFormatError extends Error {
  /** Rows the table says it holds, when its header could be read: what is lost with it. */
  rowCount?: number;
}

class Cursor {
  constructor(
    readonly v: DataView,
    public p = 0,
  ) {}
  need(n: number) {
    if (this.p + n > this.v.byteLength) throw new GdbFormatError('Hết dữ liệu khi đọc bảng (file .gdb bị cắt cụt?)');
  }
  u8() {
    this.need(1);
    return this.v.getUint8(this.p++);
  }
  u16() {
    this.need(2);
    const x = this.v.getUint16(this.p, true);
    this.p += 2;
    return x;
  }
  i16() {
    this.need(2);
    const x = this.v.getInt16(this.p, true);
    this.p += 2;
    return x;
  }
  u32() {
    this.need(4);
    const x = this.v.getUint32(this.p, true);
    this.p += 4;
    return x;
  }
  i32() {
    this.need(4);
    const x = this.v.getInt32(this.p, true);
    this.p += 4;
    return x;
  }
  f32() {
    this.need(4);
    const x = this.v.getFloat32(this.p, true);
    this.p += 4;
    return x;
  }
  f64() {
    this.need(8);
    const x = this.v.getFloat64(this.p, true);
    this.p += 8;
    return x;
  }
  i64() {
    this.need(8);
    const x = Number(this.v.getBigInt64(this.p, true));
    this.p += 8;
    return x;
  }
  /** Unsigned LEB128 (7 bits per byte, little end first). */
  varuint() {
    let shift = 0;
    let x = 0;
    for (;;) {
      const b = this.u8();
      x += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return x;
      shift += 7;
      if (shift > 49) throw new GdbFormatError('Số nguyên mã hóa không hợp lệ');
    }
  }
  skip(n: number) {
    this.need(n);
    this.p += n;
  }
  utf16(chars: number) {
    this.need(chars * 2);
    let s = '';
    for (let i = 0; i < chars; i++) s += String.fromCharCode(this.v.getUint16(this.p + i * 2, true));
    this.p += chars * 2;
    return s;
  }
  utf8(bytes: number) {
    this.need(bytes);
    const s = utf8Decoder.decode(new Uint8Array(this.v.buffer, this.v.byteOffset + this.p, bytes));
    this.p += bytes;
    return s;
  }
  guid() {
    this.need(16);
    const b = new Uint8Array(this.v.buffer, this.v.byteOffset + this.p, 16);
    this.p += 16;
    const h = (i: number) => b[i].toString(16).padStart(2, '0');
    return `{${h(3)}${h(2)}${h(1)}${h(0)}-${h(5)}${h(4)}-${h(7)}${h(6)}-${h(8)}${h(9)}-${h(10)}${h(11)}${h(12)}${h(13)}${h(14)}${h(15)}}`.toUpperCase();
  }
}

const utf8Decoder = new TextDecoder('utf-8');

function view(buf: ArrayBuffer | Uint8Array): DataView {
  return buf instanceof Uint8Array ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf);
}

/** Field description section. Throws GdbFormatError on unsupported layouts. */
function readFields(c: Cursor): GdbField[] {
  c.u32(); // section length
  const version = c.u32();
  if (version !== 4 && version !== 3) throw new GdbFormatError(`Phiên bản bảng ${version} chưa hỗ trợ`);
  c.u32(); // geometry type + flags
  const n = c.u16();
  const fields: GdbField[] = [];
  for (let i = 0; i < n; i++) {
    const name = c.utf16(c.u8());
    const alias = c.utf16(c.u8());
    const code = c.u8();
    const type = TYPE_CODES[code];
    if (!type) throw new GdbFormatError(`Kiểu trường ${code} (trường ${name}) chưa hỗ trợ`);
    let length = 0;
    let nullable = true;
    let geom: GeomParams | undefined;
    if (type === 'string') {
      length = c.i32();
      const flags = c.u8();
      nullable = (flags & 1) !== 0;
      if (flags & 4) c.skip(c.varuint());
    } else if (type === 'objectid' || type === 'binary' || type === 'guid' || type === 'globalid' || type === 'xml') {
      c.u8();
      nullable = (c.u8() & 1) !== 0;
    } else if (type === 'geometry') {
      c.u8();
      nullable = (c.u8() & 1) !== 0;
      geom = readGeometryDescription(c);
    } else if (type === 'raster') {
      c.u8();
      nullable = (c.u8() & 1) !== 0;
      c.utf16(c.u8()); // raster column
      const wkt = c.u16();
      c.skip(wkt);
      const flags = c.u8();
      if (flags) {
        // origin/scale/tolerance like geometry, without extent
        c.skip(8 * 3 + ((flags & 2) !== 0 ? 16 : 0) + ((flags & 4) !== 0 ? 16 : 0) + 8 + ((flags & 2) !== 0 ? 8 : 0) + ((flags & 4) !== 0 ? 8 : 0));
      }
      c.u8(); // raster type
    } else {
      c.u8(); // width
      const flags = c.u8();
      nullable = (flags & 1) !== 0;
      const defLen = c.u8();
      if (flags & 4) c.skip(defLen);
    }
    fields.push({ name, alias, type, length, nullable, ...(geom ? { geom } : {}) });
  }
  return fields;
}

function readGeometryDescription(c: Cursor): GeomParams {
  c.skip(c.u16()); // WKT (UTF-16, length in bytes)
  const flags = c.u8();
  const hasM = (flags & 2) !== 0;
  const hasZ = (flags & 4) !== 0;
  const xOrigin = c.f64();
  const yOrigin = c.f64();
  const xyScale = c.f64();
  const params: GeomParams = { xOrigin, yOrigin, xyScale, hasZ, hasM };
  if (hasM) c.skip(16);
  if (hasZ) c.skip(16);
  c.skip(8); // xy tolerance
  if (hasM) c.skip(8);
  if (hasZ) c.skip(8);
  const ext = [c.f64(), c.f64(), c.f64(), c.f64()] as [number, number, number, number];
  if (ext.every(Number.isFinite) && ext[2] > ext[0] && ext[3] > ext[1]) params.extent = ext;
  // Optional z/m ranges, then a 0 byte and 1–3 spatial-grid sizes. Probe instead of trusting the flags.
  for (const extra of [0, 16, 32]) {
    const at = c.p + extra;
    if (at + 5 > c.v.byteLength) break;
    const n = c.v.getUint32(at + 1, true);
    if (c.v.getUint8(at) === 0 && n >= 1 && n <= 3 && at + 5 + n * 8 <= c.v.byteLength) {
      c.p = at + 5 + n * 8;
      return params;
    }
  }
  throw new GdbFormatError('Không đọc được mô tả trường hình học');
}

/** Row offsets from the .gdbtablx (handles the sparse-block bitmap of large tables). */
function readOffsets(tablx: DataView): number[] {
  const c = new Cursor(tablx);
  c.u32();
  const blocks = c.u32();
  const total = c.u32();
  const size = c.u32();
  if (size < 4 || size > 6) throw new GdbFormatError('Chỉ mục dòng (.gdbtablx) không hợp lệ');
  const read = (i: number) => {
    const at = 16 + i * size;
    let x = 0;
    for (let k = size - 1; k >= 0; k--) x = x * 256 + tablx.getUint8(at + k);
    return x;
  };
  const stored = blocks * 1024;
  const out: number[] = [];
  // Trailer after the offset array: bitmap of which 1024-row blocks are present (absent when dense).
  const trailer = 16 + stored * size;
  const bitmapWords = trailer + 4 <= tablx.byteLength ? tablx.getUint32(trailer, true) : 0;
  if (!bitmapWords || stored >= total) {
    for (let i = 0; i < Math.min(total, stored); i++) out.push(read(i));
    return out;
  }
  let slot = 0;
  const bits = trailer + 16;
  for (let block = 0; block * 1024 < total; block++) {
    const present = (tablx.getUint8(bits + (block >> 3)) >> (block & 7)) & 1;
    for (let k = 0; k < 1024 && block * 1024 + k < total; k++) out.push(present ? read(slot * 1024 + k) : 0);
    if (present) slot++;
  }
  return out;
}

/** Rows a table says it holds, from its header alone (version 3: u32 at 4; the 64-bit version 4: u64 at 16). */
export function headerRowCount(tableBuf: ArrayBuffer | Uint8Array): number | null {
  const tv = view(tableBuf);
  if (tv.byteLength < 40) return null;
  const magic = tv.getUint32(0, true);
  const n = magic === 3 ? tv.getUint32(4, true) : magic === 4 ? Number(tv.getBigUint64(16, true)) : -1;
  // Every row takes a few bytes at least: a bigger number is not a count.
  return n >= 0 && n <= tv.byteLength ? n : null;
}

/** Reads a table; the error of one that cannot be read tells how many rows it holds. */
export function readTable(tableBuf: ArrayBuffer | Uint8Array, tablxBuf: ArrayBuffer | Uint8Array): GdbTable {
  try {
    return parseTable(tableBuf, tablxBuf);
  } catch (e) {
    const err = e instanceof GdbFormatError ? e : new GdbFormatError(e instanceof RangeError ? 'File bị cắt cụt hoặc hỏng' : e instanceof Error ? e.message : String(e));
    err.rowCount = headerRowCount(tableBuf) ?? undefined;
    throw err;
  }
}

function parseTable(tableBuf: ArrayBuffer | Uint8Array, tablxBuf: ArrayBuffer | Uint8Array): GdbTable {
  const tv = view(tableBuf);
  const head = new Cursor(tv);
  const magic = head.u32();
  if (magic !== 3) throw new GdbFormatError(magic === 4 ? 'Bảng dạng 64-bit (ArcGIS Pro 3.2+) chưa hỗ trợ' : 'Không phải file .gdbtable');
  const rowCount = head.u32();
  head.skip(24);
  const fieldsAt = Number(tv.getBigUint64(32, true));
  const fields = readFields(new Cursor(tv, fieldsAt));
  const offsets = readOffsets(view(tablxBuf));
  if (rowCount > 0 && fields.some((f) => f.type === 'raster')) throw new GdbFormatError('Bảng có trường raster chưa hỗ trợ');
  const nullableCount = fields.filter((f) => f.nullable && f.type !== 'objectid').length;

  /** Decodes row #i at `off`; the geometry blob is returned when `wantShape` (a view, not a copy). */
  function readRow(i: number, off: number, wantShape: boolean): { row: Record<string, GdbValue>; shape: Uint8Array | null } {
    const c = new Cursor(tv, off);
    c.u32(); // row size
    const flagsAt = c.p;
    c.skip(Math.ceil(nullableCount / 8));
    let bit = 0;
    const row: Record<string, GdbValue> = {};
    let shape: Uint8Array | null = null;
    for (const f of fields) {
        if (f.type === 'objectid') {
          row[f.name] = i + 1;
          continue;
        }
        if (f.nullable) {
          const isNull = (tv.getUint8(flagsAt + (bit >> 3)) >> (bit & 7)) & 1;
          bit++;
          if (isNull) {
            if (f.type !== 'geometry') row[f.name] = null;
            continue;
          }
        }
        switch (f.type) {
          case 'int16':
            row[f.name] = c.i16();
            break;
          case 'int32':
            row[f.name] = c.i32();
            break;
          case 'float32':
            row[f.name] = c.f32();
            break;
          case 'float64':
          case 'datetime':
          case 'date':
          case 'time':
            row[f.name] = c.f64();
            break;
          case 'int64':
            row[f.name] = c.i64();
            break;
          case 'datetimeoffset':
            row[f.name] = c.f64();
            c.skip(2);
            break;
          case 'string':
          case 'xml':
            row[f.name] = c.utf8(c.varuint());
            break;
          case 'guid':
          case 'globalid':
            row[f.name] = c.guid();
            break;
          case 'geometry': {
            const n = c.varuint();
            if (wantShape) {
              c.need(n);
              shape = new Uint8Array(tv.buffer, tv.byteOffset + c.p, n);
            }
            c.skip(n);
            break;
          }
          case 'binary':
            c.skip(c.varuint());
            break;
          case 'raster':
            throw new GdbFormatError('Bảng có trường raster chưa hỗ trợ');
        }
    }
    return { row, shape };
  }

  // One broken row (a file copied half way) must not take the other rows with it: left out and counted.
  const badRows = new Set<number>();
  function tryRow(i: number, wantShape: boolean) {
    try {
      return readRow(i, offsets[i], wantShape);
    } catch {
      badRows.add(i);
      return null;
    }
  }

  function* rows(limit = Infinity): Generator<Record<string, GdbValue>> {
    let yielded = 0;
    for (let i = 0; i < offsets.length && yielded < limit; i++) {
      const r = offsets[i] ? tryRow(i, false) : null;
      if (!r) continue;
      yielded++;
      yield r.row;
    }
  }

  function* features(): Generator<{ row: Record<string, GdbValue>; shape: Uint8Array | null }> {
    for (let i = 0; i < offsets.length; i++) {
      const r = offsets[i] ? tryRow(i, true) : null;
      if (r) yield r;
    }
  }

  return { fields, rowCount, rows, features, badRows };
}

/** Physical file name of table #id: a00000001, a0000006f… */
export const tableFileName = (id: number) => `a${id.toString(16).padStart(8, '0')}`;

// ---- Rewriting one text/XML field of a table (used to fix GDB_Items written by GDAL) --------------------------

const utf8Encoder = new TextEncoder();

function encodeVarUint(n: number): number[] {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
}

/**
 * Rewrites the string/XML field `field` of every row where `edit` returns a new value (null = keep). The table is
 * written compactly (bytes before the first row kept, then the rows in ObjectID order) with a new .gdbtablx; ObjectIDs do not
 * change, so attribute/spatial index files stay valid (a .freelist must be dropped by the caller). Returns null
 * when nothing changed or the layout is not handled (sparse .gdbtablx).
 */
export function rewriteTextField(
  tableBuf: Uint8Array,
  tablxBuf: Uint8Array,
  field: string,
  edit: (value: string, row: Record<string, GdbValue>) => string | null,
): { table: Uint8Array; tablx: Uint8Array } | null {
  const tv = view(tableBuf);
  const xv = view(tablxBuf);
  if (tv.getUint32(0, true) !== 3) return null;
  const fieldsAt = Number(tv.getBigUint64(32, true));
  const fieldSectionLen = 4 + tv.getUint32(fieldsAt, true);
  const fields = readFields(new Cursor(tv, fieldsAt));
  const target = fields.findIndex((f) => f.name === field && (f.type === 'string' || f.type === 'xml'));
  if (target < 0) return null;
  // Dense .gdbtablx only (system tables are small).
  const blocks = xv.getUint32(4, true);
  const total = xv.getUint32(8, true);
  const size = xv.getUint32(12, true);
  const trailer = 16 + blocks * 1024 * size;
  if (trailer + 4 <= xv.byteLength && xv.getUint32(trailer, true) !== 0 && blocks * 1024 < total) return null;
  const offsets = readOffsets(xv);
  const table = readTable(tableBuf, tablxBuf);
  const rowsById = new Map<number, Record<string, GdbValue>>();
  const allRows = [...table.rows()];
  if (table.badRows.size) return null; // rewriting would lose them
  let id = 0;
  for (let i = 0; i < offsets.length; i++) if (offsets[i]) rowsById.set(i, allRows[id++]);

  const nullableCount = fields.filter((f) => f.nullable && f.type !== 'objectid').length;
  // Everything before the rows (header, field description, whatever GDAL / ArcGIS put in between) is kept as is.
  const firstRow = Math.min(...offsets.filter((o) => o > 0));
  const prefixLen = fieldsAt + fieldSectionLen <= firstRow ? fieldsAt + fieldSectionLen : -1;
  if (prefixLen < 0) return null;
  const parts: Uint8Array[] = [];
  const newOffsets: number[] = [];
  let pos = prefixLen;
  let largest = 0;
  let changed = false;
  for (let i = 0; i < offsets.length; i++) {
    const off = offsets[i];
    if (!off) {
      newOffsets.push(0);
      continue;
    }
    const rowSize = tv.getUint32(off, true);
    let rowBytes = new Uint8Array(tableBuf.buffer, tableBuf.byteOffset + off + 4, rowSize);
    // Locate the field's bytes in the row.
    const c = new Cursor(tv, off + 4);
    const flagsAt = c.p;
    c.skip(Math.ceil(nullableCount / 8));
    let bit = 0;
    let span: [number, number] | null = null;
    for (let k = 0; k < fields.length; k++) {
      const f = fields[k];
      if (f.type === 'objectid') continue;
      if (f.nullable) {
        const isNull = (tv.getUint8(flagsAt + (bit >> 3)) >> (bit & 7)) & 1;
        bit++;
        if (isNull) continue;
      }
      const start = c.p;
      switch (f.type) {
        case 'int16':
          c.skip(2);
          break;
        case 'int32':
        case 'float32':
          c.skip(4);
          break;
        case 'float64':
        case 'datetime':
        case 'date':
        case 'time':
        case 'int64':
          c.skip(8);
          break;
        case 'datetimeoffset':
          c.skip(10);
          break;
        case 'guid':
        case 'globalid':
          c.skip(16);
          break;
        case 'raster':
          return null;
        default:
          c.skip(c.varuint());
      }
      if (k === target) span = [start, c.p];
    }
    const row = rowsById.get(i)!;
    const value = row[field];
    const next = span && typeof value === 'string' ? edit(value, row) : null;
    if (next !== null && next !== value && span) {
      const enc = utf8Encoder.encode(next);
      const head = new Uint8Array(tableBuf.buffer, tableBuf.byteOffset + off + 4, span[0] - off - 4);
      const tail = new Uint8Array(tableBuf.buffer, tableBuf.byteOffset + span[1], off + 4 + rowSize - span[1]);
      const len = encodeVarUint(enc.length);
      const b = new Uint8Array(head.length + len.length + enc.length + tail.length);
      b.set(head, 0);
      b.set(len, head.length);
      b.set(enc, head.length + len.length);
      b.set(tail, head.length + len.length + enc.length);
      rowBytes = b;
      changed = true;
    }
    const sizeBytes = new Uint8Array(4);
    new DataView(sizeBytes.buffer).setUint32(0, rowBytes.length, true);
    parts.push(sizeBytes, rowBytes);
    newOffsets.push(pos);
    pos += 4 + rowBytes.length;
    largest = Math.max(largest, rowBytes.length);
  }
  if (!changed) return null;

  const out = new Uint8Array(pos);
  out.set(new Uint8Array(tableBuf.buffer, tableBuf.byteOffset, prefixLen), 0);
  let p = prefixLen;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  const ov = new DataView(out.buffer);
  ov.setUint32(8, Math.max(largest, tv.getUint32(8, true)), true);
  ov.setBigUint64(24, BigInt(out.length), true);

  const offSize = Math.max(size, pos > 2 ** 40 ? 6 : pos > 2 ** 32 ? 5 : size);
  const nBlocks = Math.ceil(newOffsets.length / 1024);
  const x = new Uint8Array(16 + nBlocks * 1024 * offSize + 16);
  const xd = new DataView(x.buffer);
  xd.setUint32(0, 3, true);
  xd.setUint32(4, nBlocks, true);
  xd.setUint32(8, newOffsets.length, true);
  xd.setUint32(12, offSize, true);
  // Trailer: no sparse bitmap, all 1024-row blocks present.
  const t = 16 + nBlocks * 1024 * offSize;
  xd.setUint32(t, 0, true);
  xd.setUint32(t + 4, nBlocks, true);
  xd.setUint32(t + 8, nBlocks, true);
  xd.setUint32(t + 12, 0, true);
  newOffsets.forEach((o, i) => {
    let v = o;
    for (let k = 0; k < offSize; k++) {
      x[16 + i * offSize + k] = v % 256;
      v = Math.floor(v / 256);
    }
  });
  return { table: out, tablx: x };
}
