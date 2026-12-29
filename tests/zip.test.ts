// The archive eighty-five salary statements go out in.
//
// Written by hand, so tested against the format rather than against itself:
// the CRC against the published check value, the structure against the byte
// offsets a reader will look at. There is also a check that Windows itself
// can open one — see scripts/check-zip.mjs, which this cannot do in-process.

import test from "node:test";
import assert from "node:assert/strict";
import { crc32, dosDateTime, uniqueNames, zipStore } from "@/lib/payroll/zip";

const bytes = (s: string) => new TextEncoder().encode(s);

test("crc32 matches the published check value", () => {
  // "123456789" -> 0xCBF43926 is the standard vector for CRC-32/ISO-HDLC.
  assert.equal(crc32(bytes("123456789")), 0xcbf43926);
});

test("crc32 of nothing is nothing", () => {
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test("a DOS date is counted from 1980", () => {
  const { date } = dosDateTime(new Date(2026, 11, 29, 9, 30, 20));
  assert.equal(date >> 9, 46, "2026 is 46 years after the epoch");
  assert.equal((date >> 5) & 0xf, 12);
  assert.equal(date & 0x1f, 29);
});

test("a DOS time keeps two-second resolution", () => {
  const { time } = dosDateTime(new Date(2026, 0, 1, 14, 45, 59));
  assert.equal(time >> 11, 14);
  assert.equal((time >> 5) & 0x3f, 45);
  assert.equal((time & 0x1f) * 2, 58, "59 seconds rounds down to 58");
});

test("a date before the epoch is clamped, not wrapped", () => {
  // Wrapping would put a 1979 file somewhere in the 2100s, which is the kind
  // of thing that sorts a folder wrong and is never noticed.
  const { date } = dosDateTime(new Date(1979, 5, 1));
  assert.equal(date >> 9, 0);
});

test("two files of one name are told apart", () => {
  assert.deepEqual(
    uniqueNames(["Ali_2026.pdf", "Ali_2026.pdf", "Ali_2026.pdf"]),
    ["Ali_2026.pdf", "Ali_2026 (2).pdf", "Ali_2026 (3).pdf"]);
});

test("the suffix goes before the extension, not after it", () => {
  const [, second] = uniqueNames(["a.pdf", "a.pdf"]);
  assert.ok(second.endsWith(".pdf"), `${second} would not open as a PDF`);
});

test("names differing only in case are still two files", () => {
  // Windows would otherwise overwrite one with the other on extraction.
  assert.deepEqual(uniqueNames(["Ali.pdf", "ali.pdf"]), ["Ali.pdf", "ali (2).pdf"]);
});

test("a dotfile keeps its name whole", () => {
  assert.deepEqual(uniqueNames([".keep", ".keep"]), [".keep", ".keep (2)"]);
});

test("the archive starts with a local header and ends with the record", () => {
  const z = zipStore([{ name: "a.txt", bytes: bytes("hello") }]);
  const v = new DataView(z.buffer);
  assert.equal(v.getUint32(0, true), 0x04034b50);
  assert.equal(v.getUint32(z.length - 22, true), 0x06054b50);
});

test("the end record counts every entry and points at the directory", () => {
  const z = zipStore([
    { name: "a.txt", bytes: bytes("one") },
    { name: "b.txt", bytes: bytes("two") },
    { name: "c.txt", bytes: bytes("three") },
  ]);
  const v = new DataView(z.buffer);
  const eocd = z.length - 22;
  assert.equal(v.getUint16(eocd + 8, true), 3, "entries on this disk");
  assert.equal(v.getUint16(eocd + 10, true), 3, "entries in all");
  const dirAt = v.getUint32(eocd + 16, true);
  const dirLen = v.getUint32(eocd + 12, true);
  assert.equal(v.getUint32(dirAt, true), 0x02014b50, "the directory starts where it says");
  assert.equal(dirAt + dirLen, eocd, "and ends where the end record begins");
});

test("each central entry points at its own local header", () => {
  const z = zipStore([
    { name: "a.txt", bytes: bytes("one") },
    { name: "bb.txt", bytes: bytes("second one, longer") },
  ]);
  const v = new DataView(z.buffer);
  const eocd = z.length - 22;
  let at = v.getUint32(eocd + 16, true);
  for (let i = 0; i < 2; i++) {
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    assert.equal(v.getUint32(local, true), 0x04034b50, `entry ${i} points at a header`);
    assert.equal(v.getUint16(local + 26, true), nameLen, `entry ${i} agrees about the name`);
    at += 46 + nameLen;
  }
});

test("the stored bytes are the bytes given, uncompressed", () => {
  const body = "the quick brown fox";
  const z = zipStore([{ name: "a.txt", bytes: bytes(body) }]);
  const v = new DataView(z.buffer);
  assert.equal(v.getUint16(8, true), 0, "method 0 is stored");
  const nameLen = v.getUint16(26, true);
  const at = 30 + nameLen;
  assert.equal(new TextDecoder().decode(z.slice(at, at + body.length)), body);
  assert.equal(v.getUint32(18, true), body.length, "compressed size");
  assert.equal(v.getUint32(22, true), body.length, "uncompressed size");
});

test("the UTF-8 flag is set, so a name with an accent survives", () => {
  const z = zipStore([{ name: "Jos\u00e9_2026.pdf", bytes: bytes("x") }]);
  const v = new DataView(z.buffer);
  assert.equal(v.getUint16(6, true) & 0x0800, 0x0800);
  const nameLen = v.getUint16(26, true);
  assert.equal(new TextDecoder().decode(z.slice(30, 30 + nameLen)), "Jos\u00e9_2026.pdf");
  assert.equal(nameLen, 14, "the accent is two bytes, and the field counts bytes");
});

test("an empty archive is still a readable archive", () => {
  const z = zipStore([]);
  assert.equal(z.length, 22);
  assert.equal(new DataView(z.buffer).getUint32(0, true), 0x06054b50);
});

test("every entry's CRC is the CRC of its own bytes", () => {
  const rows = [
    { name: "a.txt", bytes: bytes("one") },
    { name: "b.txt", bytes: bytes("two") },
  ];
  const z = zipStore(rows);
  const v = new DataView(z.buffer);
  let at = 0;
  for (const r of rows) {
    assert.equal(v.getUint32(at + 14, true), crc32(r.bytes), `${r.name} checksums`);
    at += 30 + v.getUint16(at + 26, true) + r.bytes.length;
  }
});
