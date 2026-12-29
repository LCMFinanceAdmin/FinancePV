// A ZIP file, written by hand.
//
// Eighty-five salary statements handed out one per employee means eighty-five
// files, and eighty-five browser downloads is not a thing to do to somebody.
// One archive, unzipped into a folder, is.
//
// STORED, NOT DEFLATED. Every entry here is a PDF, and a PDF is already
// compressed — deflating one again buys a percent or two for a compressor
// this file would otherwise not need. Storing means the whole format is a
// header, the bytes, and a table at the end, which is why it is reasonable
// to write rather than to take a dependency for.
//
// No ZIP64. That caps an archive at 4 GB and an entry at the same, which for
// statements of about 20 KB is some two hundred thousand people. The writer
// refuses rather than producing a file that looks fine and unpacks wrong.

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
/** Written into both headers: "made by / needs" 2.0, which is stored or deflated. */
const VERSION = 20;
/** Bit 11: the name is UTF-8. Without it a non-ASCII name unpacks as mojibake. */
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const MAX = 0xffffffff;

export interface ZipEntry {
  /** The path inside the archive. Forward slashes make folders. */
  name: string;
  bytes: Uint8Array;
}

/** The table, built once. */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * MS-DOS date and time, which is what a ZIP carries.
 *
 * Two-second resolution and an epoch of 1980 — not a choice, that is the
 * field. A date before 1980 cannot be written, so it is clamped rather than
 * wrapped into some year in the future.
 */
export function dosDateTime(d: Date): { date: number; time: number } {
  const year = Math.max(d.getFullYear(), 1980);
  return {
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
  };
}

/**
 * Make every name in the list unique.
 *
 * Two entries of one name is the failure mode worth guarding: the archive is
 * valid, most unpackers take the last one silently, and somebody is handed
 * eighty-four files having asked for eighty-five. Two people spelled alike
 * with no employee number between them is all it takes.
 */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map(name => {
    const key = name.toLowerCase();
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n === 0) return name;
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    return `${stem} (${n + 1})${ext}`;
  });
}

/** Write the archive. Names are made unique first. */
export function zipStore(entries: readonly ZipEntry[], at: Date = new Date()): Uint8Array {
  const names = uniqueNames(entries.map(e => e.name));
  const enc = new TextEncoder();
  const { date, time } = dosDateTime(at);

  const rows = entries.map((e, i) => ({
    name: enc.encode(names[i]),
    bytes: e.bytes,
    crc: crc32(e.bytes),
  }));

  let size = 0;
  for (const r of rows) size += 30 + r.name.length + r.bytes.length + 46 + r.name.length;
  size += 22;
  if (size > MAX) throw new Error("Too much for a ZIP without ZIP64 — split the batch.");

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at32 = 0;
  const u16 = (v: number) => { view.setUint16(at32, v, true); at32 += 2; };
  const u32 = (v: number) => { view.setUint32(at32, v >>> 0, true); at32 += 4; };
  const raw = (v: Uint8Array) => { out.set(v, at32); at32 += v.length; };

  const offsets: number[] = [];
  for (const r of rows) {
    if (r.bytes.length > MAX) throw new Error("One file is too large for a ZIP without ZIP64.");
    offsets.push(at32);
    u32(SIG_LOCAL); u16(VERSION); u16(FLAG_UTF8); u16(METHOD_STORE);
    u16(time); u16(date); u32(r.crc);
    // Stored, so the two sizes are the same number. They are written here
    // rather than deferred to a data descriptor, which is what lets an
    // unpacker read the archive in one pass.
    u32(r.bytes.length); u32(r.bytes.length);
    u16(r.name.length); u16(0);
    raw(r.name); raw(r.bytes);
  }

  const dirAt = at32;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    u32(SIG_CENTRAL); u16(VERSION); u16(VERSION); u16(FLAG_UTF8); u16(METHOD_STORE);
    u16(time); u16(date); u32(r.crc);
    u32(r.bytes.length); u32(r.bytes.length);
    u16(r.name.length); u16(0); u16(0);
    u16(0); u16(0); u32(0);
    u32(offsets[i]);
    raw(r.name);
  }

  // Measured before a byte of the end record is written. Taking it inline
  // reads the cursor after the signature and the counts have moved it, and
  // the record then claims a directory twelve bytes longer than the one
  // that is there -- an archive Windows opens and 7-Zip calls corrupt.
  const dirLen = at32 - dirAt;
  u32(SIG_EOCD); u16(0); u16(0);
  u16(rows.length); u16(rows.length);
  u32(dirLen); u32(dirAt); u16(0);

  return out;
}

/** The archive as a file the browser will hand over. */
export function zipBlob(entries: readonly ZipEntry[], at?: Date): Blob {
  const bytes = zipStore(entries, at);
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/zip" });
}
