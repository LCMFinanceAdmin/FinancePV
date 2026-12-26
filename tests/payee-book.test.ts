// Who has been paid before, and how.
//
// The property under test: an account number is a money decision. A payee
// paid into two different accounts must never have the newer one filled in
// silently — quietly choosing is how money reaches a closed account.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPayeeBook, matchPayees, findPayee, type PastPayment,
} from "@/lib/payee-book";

const paid = (over: Partial<PastPayment> & { payee_name: string }): PastPayment => ({
  payee_bank_name: "Maybank", payee_bank_acct: "162526071488",
  biller_code: null, payment_method: "Online Transfer",
  submitted_at: "2026-01-01T00:00:00Z", ...over,
});

test("a payee is one entry however the name was typed", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "Shell Malaysia", submitted_at: "2026-01-01T00:00:00Z" }),
    paid({ payee_name: "  shell   malaysia ", submitted_at: "2026-06-01T00:00:00Z" }),
  ]);
  assert.equal(book.length, 1);
  assert.equal(book[0].times, 2);
  // The newest spelling wins, with runs of spaces closed up: the same name
  // typed in a hurry should not carry the hurry onto the next voucher.
  assert.equal(book[0].name, "shell malaysia");
  assert.equal(book[0].lastPaid, "2026-06-01T00:00:00Z");
});

test("the details offered are the ones most recently used", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "A", payee_bank_acct: "111", payee_bank_name: "CIMB",
           submitted_at: "2025-01-01T00:00:00Z" }),
    paid({ payee_name: "A", payee_bank_acct: "222", payee_bank_name: "Maybank",
           submitted_at: "2026-01-01T00:00:00Z" }),
  ]);
  assert.equal(book[0].bank_acct, "222");
  assert.equal(book[0].bank_name, "Maybank");
});

// ── The one that matters ─────────────────────────────────────────────────

test("a second account is reported, not hidden", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "A", payee_bank_acct: "111", submitted_at: "2025-01-01T00:00:00Z" }),
    paid({ payee_name: "A", payee_bank_acct: "222", submitted_at: "2026-01-01T00:00:00Z" }),
  ]);
  assert.equal(book[0].otherAccounts.length, 1);
  assert.equal(book[0].otherAccounts[0].bank_acct, "111");
});

test("one account typed two ways is still one account", () => {
  // Spaces and dashes are typed inconsistently and are not part of the
  // number. Counting them as two would raise a warning about nothing, and a
  // warning about nothing is one nobody reads the second time.
  const book = buildPayeeBook([
    paid({ payee_name: "A", payee_bank_acct: "1625 2607 1488" }),
    paid({ payee_name: "A", payee_bank_acct: "162526071488" }),
    paid({ payee_name: "A", payee_bank_acct: "1625-2607-1488" }),
  ]);
  assert.deepEqual(book[0].otherAccounts, []);
  assert.equal(book[0].times, 3);
});

test("vouchers with no account at all leave the payee without one", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "Cash payee", payee_bank_acct: "", payee_bank_name: "" }),
  ]);
  assert.equal(book[0].bank_acct, "");
  assert.deepEqual(book[0].otherAccounts, []);
});

test("a field missing on the newest voucher falls back to an older one", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "A", biller_code: "7788", submitted_at: "2025-01-01T00:00:00Z" }),
    paid({ payee_name: "A", biller_code: "", submitted_at: "2026-01-01T00:00:00Z" }),
  ]);
  assert.equal(book[0].biller_code, "7788");
});

test("a voucher with no payee name is not a payee", () => {
  assert.deepEqual(buildPayeeBook([paid({ payee_name: "   " })]), []);
});

// ── Offering them ────────────────────────────────────────────────────────

test("a name that starts with what was typed comes first", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "Petronas (Shell Card)", submitted_at: "2026-06-01T00:00:00Z" }),
    paid({ payee_name: "Shell Malaysia", submitted_at: "2026-01-01T00:00:00Z" }),
  ]);
  assert.deepEqual(matchPayees(book, "shell").map(p => p.name),
    ["Shell Malaysia", "Petronas (Shell Card)"]);
});

test("an empty box offers nothing", () => {
  const book = buildPayeeBook([paid({ payee_name: "Shell Malaysia" })]);
  assert.deepEqual(matchPayees(book, ""), []);
  assert.deepEqual(matchPayees(book, "   "), []);
});

test("a name already typed in full is not offered back", () => {
  const book = buildPayeeBook([paid({ payee_name: "Shell Malaysia" })]);
  assert.deepEqual(matchPayees(book, "Shell Malaysia"), []);
});

test("the exact payee can be found whatever the capitals", () => {
  const book = buildPayeeBook([paid({ payee_name: "Shell Malaysia" })]);
  assert.equal(findPayee(book, "  SHELL malaysia ")?.bank_acct, "162526071488");
  assert.equal(findPayee(book, "Esso"), null);
  assert.equal(findPayee(book, ""), null);
});

test("the book reads newest first", () => {
  const book = buildPayeeBook([
    paid({ payee_name: "Old", submitted_at: "2024-01-01T00:00:00Z" }),
    paid({ payee_name: "New", submitted_at: "2026-01-01T00:00:00Z" }),
  ]);
  assert.deepEqual(book.map(p => p.name), ["New", "Old"]);
});
