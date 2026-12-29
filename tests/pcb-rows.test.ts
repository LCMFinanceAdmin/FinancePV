// The MTD tables as they come out of the database.
//
// These exist because a cast -- `as PcbBand[]` -- sat where a mapping
// belonged, in the batch statement printer. TypeScript accepts that in
// silence; the result is a band whose `from` is undefined, which matches no
// band, which makes the tax nought. Thirty-nine of eighty-five statements
// went out showing no tax on the thirteenth month.
//
// So the mapping is a function now, and the function has tests: an undefined
// field is exactly the kind of fault that produces a plausible wrong answer
// instead of a crash.

import test from "node:test";
import assert from "node:assert/strict";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import { bandFor } from "@/lib/payroll/pcb-suggest";

/** A row shaped the way the database hands it over. */
const row = (over: Record<string, unknown> = {}) => ({
  year: 2027, from_amount: 50001, to_amount: 70000,
  m: 50000, rate_pct: 11, b_cat_1_3: 1500, b_cat_2: 1500, ...over,
});

test("every field of a band arrives", () => {
  const [b] = toPcbBands([row()]);
  assert.deepEqual(b, { from: 50001, to: 70000, m: 50000, ratePct: 11, bCat13: 1500, bCat2: 1500 });
});

test("a mapped band is one bandFor can actually find", () => {
  // The whole bug in one assertion: the cast gave a band whose `from` was
  // undefined, so `p >= b.from` was false for every p and the tax was zero.
  const bands = toPcbBands([row()]);
  assert.equal(bandFor(59960, bands)?.ratePct, 11);
  assert.equal(bandFor(70000, bands)?.m, 50000, "the top of the range is inside it");
  assert.equal(bandFor(50000, bands), null, "and a ringgit below is outside");
});

test("the open top band keeps its null", () => {
  // A 0 here would close the band and send the highest earners into no band
  // at all -- the same failure, at the other end of the table.
  const [b] = toPcbBands([row({ from_amount: 2000001, to_amount: null, m: 2000000, rate_pct: 30 })]);
  assert.equal(b.to, null);
  assert.equal(bandFor(5_000_000, [b])?.ratePct, 30);
});

test("a missing to_amount is the open band too, not a zero", () => {
  const [b] = toPcbBands([{ from_amount: 1, m: 0, rate_pct: 1, b_cat_1_3: 0, b_cat_2: 0 }]);
  assert.equal(b.to, null);
});

test("the negative B of the lowest bands survives", () => {
  // -400 and -800 are real values in the schedule. A mapper that treated
  // falsy as zero would quietly overcharge the lowest-paid.
  const [b] = toPcbBands([row({ b_cat_1_3: -400, b_cat_2: -800 })]);
  assert.equal(b.bCat13, -400);
  assert.equal(b.bCat2, -800);
});

test("numbers that arrive as strings are numbers", () => {
  // Postgres numerics come back as strings through some clients, and
  // "50001" >= 59960 is false while 50001 >= 59960 is true.
  const [b] = toPcbBands([row({ from_amount: "50001", to_amount: "70000", rate_pct: "11" })]);
  assert.equal(b.from, 50001);
  assert.equal(bandFor(59960, [b])?.ratePct, 11);
});

test("no rows is an empty table, not a crash", () => {
  assert.deepEqual(toPcbBands([]), []);
  assert.deepEqual(toPcbBands(null), []);
  assert.deepEqual(toPcbBands(undefined), []);
});

test("every relief arrives under the name the arithmetic uses", () => {
  const r = toPcbReliefs({
    year: 2027, individual: 9000, spouse: 4000, per_child: 2000,
    per_child_college: 8000, epf_cap: 4000, minimum_withheld: 10,
  });
  assert.deepEqual(r, {
    individual: 9000, spouse: 4000, perChild: 2000,
    perChildInCollege: 8000, epfCap: 4000, minimumWithheld: 10,
  });
});

test("a year with no reliefs keyed is null, and says so", () => {
  // Null is read by the callers as "nothing can be worked out". Returning
  // an object of zeroes would relieve nothing and tax everybody.
  assert.equal(toPcbReliefs(null), null);
  assert.equal(toPcbReliefs(undefined), null);
});

test("the EPF cap is not lost, because losing it taxes the whole wage", () => {
  const r = toPcbReliefs({ epf_cap: 4000, individual: 9000, spouse: 0,
    per_child: 0, per_child_college: 0, minimum_withheld: 10 })!;
  assert.equal(r.epfCap, 4000);
  assert.notEqual(r.epfCap, undefined);
});
