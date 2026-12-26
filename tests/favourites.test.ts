// A saved starting point for a voucher.
//
// The property under test: what is saved and what is filled are the same list
// of fields, read from both ends. A favourite that saves a field the form will
// not fill, or fills one it never saved, is a fault nobody notices until a
// voucher goes out carrying last month's figure.
import test from "node:test";
import assert from "node:assert/strict";
import {
  capture, apply, linesOf, describe as describeFav, isEmpty,
  type FavouriteForm, type FavouriteRow,
} from "@/lib/favourites";

const BLANK: FavouriteForm = {
  payee_name: "", payment_method: "Online Transfer",
  payee_bank_name: "", payee_bank_acct: "", biller_code: "", ref_no: "",
  dept: "", ministry: "", project: "", purpose: "",
  line_items: [{ description: "", amount: 0, date: "" }],
};

const TRAVEL: FavouriteForm = {
  ...BLANK,
  payee_name: "Lim Chee Keong",
  payee_bank_name: "Maybank", payee_bank_acct: "162526071488",
  dept: "Mission", ministry: "Mission", project: "Ministerium",
  purpose: "Travel to Ministerium",
  line_items: [
    { description: "Mileage, Kajang to Seremban", amount: 84, date: "2026-11-04" },
    { description: "Toll and parking", amount: 19.6, date: "2026-11-04" },
  ],
};

const row = (over: Partial<FavouriteRow> = {}): FavouriteRow => ({
  id: "f1", name: "Travel to Ministerium", owner_email: "a@lcm.org.my",
  payee: null, method: null, payee_bank_name: null, payee_bank_acct: null,
  biller_code: null, ref_no: null, dept: null, ministry: null, project: null,
  purpose: null, amount: null, categories_json: "[]", ...over,
});

test("what is saved is what comes back", () => {
  const saved = capture("Travel to Ministerium", TRAVEL, "A@LCM.org.my");
  const filled = apply({ ...saved, id: "f1" } as FavouriteRow, BLANK);
  for (const k of ["payee_name", "payee_bank_name", "payee_bank_acct",
                   "dept", "ministry", "project", "purpose"] as const) {
    assert.equal(filled[k], TRAVEL[k], k);
  }
  assert.equal(filled.line_items.length, 2);
  assert.equal(filled.line_items[0].description, "Mileage, Kajang to Seremban");
  assert.equal(filled.line_items[1].amount, 19.6);
});

test("the owner is lowercased, because that is what the policy compares", () => {
  assert.equal(capture("x", TRAVEL, "  A@LCM.org.my ").owner_email, "a@lcm.org.my");
});

test("the total is kept, so a list can show it without parsing every row", () => {
  assert.equal(capture("x", TRAVEL, "a@b").amount, 103.6);
});

// ── What a favourite must not carry ──────────────────────────────────────

test("the date is never carried over", () => {
  // The one field that is never the same twice. A date from last month reads
  // as right, which is what makes it the worst thing to copy.
  const saved = capture("x", TRAVEL, "a@b");
  assert.ok(!saved.categories_json.includes("2026-11-04"), "not even saved");
  const filled = apply({ ...saved, id: "f1" } as FavouriteRow, BLANK);
  assert.deepEqual(filled.line_items.map(l => l.date), ["", ""]);
});

test("blank lines are not saved", () => {
  const saved = capture("x", { ...BLANK, payee_name: "Someone" }, "a@b");
  assert.equal(saved.categories_json, "[]");
});

// ── Filling only what it holds ───────────────────────────────────────────

test("a payee-only favourite leaves the rest of the form alone", () => {
  const started: FavouriteForm = { ...BLANK, ministry: "Education", purpose: "Already typed" };
  const filled = apply(row({ payee: "Shell Malaysia", method: "Online Transfer" }), started);
  assert.equal(filled.payee_name, "Shell Malaysia");
  assert.equal(filled.ministry, "Education", "not wiped by a favourite that knows no ministry");
  assert.equal(filled.purpose, "Already typed");
  assert.equal(filled.line_items.length, 1, "nor are the lines replaced");
});

test("a favourite with lines replaces the lines", () => {
  const started: FavouriteForm = { ...BLANK, line_items: [{ description: "typed", amount: 5 }] };
  const filled = apply(row({ categories_json: '[{"description":"Mileage","amount":84}]' }), started);
  assert.deepEqual(filled.line_items, [{ description: "Mileage", amount: 84, date: "" }]);
});

test("a row somebody edited by hand does not take the page down", () => {
  assert.deepEqual(linesOf({ categories_json: "not json" }), []);
  assert.deepEqual(linesOf({ categories_json: '{"not":"an array"}' }), []);
  assert.deepEqual(linesOf({ categories_json: null }), []);
});

// ── Saying what it will do, before it does it ────────────────────────────

test("the description says what picking it will fill", () => {
  assert.equal(
    describeFav(row({ payee: "Lim Chee Keong", ministry: "Mission", project: "Ministerium",
                      categories_json: '[{"description":"Mileage","amount":84}]' })),
    "Lim Chee Keong — Mission · Ministerium — 1 line");
  assert.equal(describeFav(row({ payee: "Shell Malaysia" })), "Shell Malaysia");
  assert.match(describeFav(row()), /Nothing saved/);
});

test("a favourite of a blank form is recognised as empty", () => {
  assert.equal(isEmpty(capture("x", BLANK, "a@b")), true);
  assert.equal(isEmpty(capture("x", { ...BLANK, purpose: "Something" }, "a@b")), false);
});

test("the payment method alone is not worth saving", () => {
  // It defaults to Online Transfer on every blank form, so a favourite
  // carrying only that would offer to fill in what is already there.
  const saved = capture("x", BLANK, "a@b");
  assert.equal(saved.method, "Online Transfer");
  assert.equal(isEmpty(saved), true, "and it still counts as empty");
});
