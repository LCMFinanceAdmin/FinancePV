// Suggesting a month's PCB.
//
// The bands here are the ones Finance nominated, transcribed from the guide
// they pointed at. They live in the rates table in the real thing; repeated
// here so the arithmetic is tested against a fixed set rather than against
// whatever the database happens to hold.
//
// The relief figures are deliberately invented round numbers. What these
// prove is the arithmetic — the category, the cap, the rounding, the floor —
// not the policy, which is Finance's to key and LHDN's to decide.
import test from "node:test";
import assert from "node:assert/strict";
import {
  suggestPcb, roundPcb, categoryFor, bandFor, bonusPcb,
  type PcbBand, type PcbReliefs,
} from "@/lib/payroll/pcb-suggest";

// The schedule in force, corrected by migration 299. What stood here before
// was the one Malaysia used until Year of Assessment 2023, transcribed by eye
// from a vendor guide -- coherent, and three years out of date.
const BANDS: PcbBand[] = [
  { from: 5001, to: 20000, m: 5000, ratePct: 1, bCat13: -400, bCat2: -800 },
  { from: 20001, to: 35000, m: 20000, ratePct: 3, bCat13: -250, bCat2: -650 },
  { from: 35001, to: 50000, m: 35000, ratePct: 6, bCat13: 600, bCat2: 600 },
  { from: 50001, to: 70000, m: 50000, ratePct: 11, bCat13: 1500, bCat2: 1500 },
  { from: 70001, to: 100000, m: 70000, ratePct: 19, bCat13: 3700, bCat2: 3700 },
  { from: 100001, to: null, m: 100000, ratePct: 25, bCat13: 9400, bCat2: 9400 },
];

const RELIEFS: PcbReliefs = {
  individual: 9000, spouse: 4000, perChild: 2000, perChildInCollege: 8000,
  epfCap: 4000, minimumWithheld: 10,
};

/** Somebody on a flat monthly wage, with the whole year ahead of them. */
const wholeYear = (gross: number, over: Partial<Parameters<typeof suggestPcb>[0]> = {}) =>
  suggestPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    monthGross: gross, monthEpf: Math.round(gross * 0.11 * 100) / 100,
    futureMonthGross: gross, futureMonthEpf: Math.round(gross * 0.11 * 100) / 100,
    monthsRemaining: 11, ...over,
  }, BANDS, RELIEFS);

// ── the rounding rule ─────────────────────────────────────────────────────

test("truncate to two places, then round up to the nearest five sen", () => {
  // LHDN's rule, and in that order. 123.023 truncates to 123.02 and then
  // goes up to 123.05; rounding to two places first would give the same
  // answer here and a different one just below the halfway point.
  assert.equal(roundPcb(123.023), 123.05);
  assert.equal(roundPcb(123.06), 123.10);
  assert.equal(roundPcb(123.05), 123.05, "already on a five-sen mark, left alone");
  assert.equal(roundPcb(0), 0);
  assert.equal(roundPcb(-5), 0, "never negative");
});

test("it rounds up, not to nearest", () => {
  assert.equal(roundPcb(100.01), 100.05);
  // 100.051 truncates to 100.05 first, which is already on a five-sen mark,
  // so it stays. Rounding before truncating would push it to 100.10. The
  // order in LHDN's rule is doing work.
  assert.equal(roundPcb(100.051), 100.05);
});

test("a value already exact to the sen is not quietly reduced", () => {
  // Math.floor(n * 100) is wrong for 9,174 of the first 200,000 exact money
  // values — 0.29 is held as 0.28999999999999998, so it floors to 28 sen.
  // Scanned across all of them rather than spot-checked.
  for (let cents = 1; cents <= 200_000; cents++) {
    const v = cents / 100;
    const r = roundPcb(v);
    assert.ok(r >= v - 1e-9, `${v} rounded down to ${r}`);
    assert.ok(r - v <= 0.05 + 1e-9, `${v} overshot to ${r}`);
  }
  assert.equal(roundPcb(0.29), 0.30);
  assert.equal(roundPcb(1.13), 1.15);
});

// ── the category ──────────────────────────────────────────────────────────

test("single is category 1, however the status is capitalised", () => {
  assert.equal(categoryFor("Single", false), 1);
  assert.equal(categoryFor("single", true), 1);
  assert.equal(categoryFor("Divorced", false), 1);
  assert.equal(categoryFor("", null), 1, "nothing recorded falls to single");
  assert.equal(categoryFor(null, null), 1);
});

test("married splits on whether the spouse works", () => {
  assert.equal(categoryFor("Married", false), 2, "spouse at home — the spouse relief applies");
  assert.equal(categoryFor("Married", true), 3);
});

test("the band is found by where the chargeable income falls", () => {
  assert.equal(bandFor(4999, BANDS), null, "below the lowest band");
  assert.equal(bandFor(5001, BANDS)?.ratePct, 1);
  assert.equal(bandFor(20000, BANDS)?.ratePct, 1, "the top of a band belongs to it");
  assert.equal(bandFor(20001, BANDS)?.ratePct, 3);
  assert.equal(bandFor(5_000_000, BANDS)?.ratePct, 25, "the open-ended top band");
});

// ── who pays nothing ──────────────────────────────────────────────────────

test("a modest wage falls below the lowest band and pays nothing", () => {
  // 2,760 a month is 33,120 a year, less 4,000 EPF (capped) and 9,000
  // individual relief — about 20,120, which is inside the 1% band, but the
  // tax on it is small enough to fall under the floor. Worth stating as its
  // own case: most of the church is in this position.
  const s = wholeYear(2760);
  assert.equal(s.amount, 0);
  assert.match(s.reason, /floor|below the lowest band/);
});

test("a low wage is reported as below the band, not as an error", () => {
  const s = wholeYear(1000);
  assert.equal(s.amount, 0);
  assert.equal(s.band, null);
  assert.match(s.reason, /below the lowest band/);
});

test("the floor is a floor, not a rounding", () => {
  // Anything under RM10 a month is not withheld at all.
  const s = wholeYear(3400);
  if (s.amount !== 0) assert.ok(s.amount >= 10, `${s.amount} is under the floor`);
});

// ── marital status and children move the figure ───────────────────────────

test("a spouse who does not work lowers the deduction", () => {
  const single = wholeYear(7000, { category: 1 });
  const married = wholeYear(7000, { category: 2 });
  assert.ok(married.chargeableIncome < single.chargeableIncome,
    "the spouse relief comes off the chargeable income");
  assert.ok(married.amount <= single.amount, "and so the PCB cannot be higher");
});

test("a working spouse gets no spouse relief", () => {
  const notWorking = wholeYear(7000, { category: 2 });
  const working = wholeYear(7000, { category: 3 });
  assert.equal(working.chargeableIncome - notWorking.chargeableIncome, 4000);
});

test("each child lowers the chargeable income by the child relief", () => {
  const none = wholeYear(7000);
  const two = wholeYear(7000, { childrenUnder18: 2 });
  assert.equal(none.chargeableIncome - two.chargeableIncome, 4000);
});

test("a child in college is relieved at the higher rate", () => {
  const school = wholeYear(9000, { childrenUnder18: 1 });
  const college = wholeYear(9000, { childrenInCollege: 1 });
  assert.equal(school.chargeableIncome - college.chargeableIncome, 6000);
});

test("children can take somebody out of PCB altogether", () => {
  // The reason an incomplete children record matters: it overstates the
  // deduction, and for somebody near the threshold it invents one entirely.
  const childless = wholeYear(4200);
  const withFour = wholeYear(4200, { childrenUnder18: 4, category: 2 });
  assert.ok(withFour.amount <= childless.amount);
});

// ── the EPF cap ───────────────────────────────────────────────────────────

test("EPF relief is capped for the year, not the month", () => {
  // 11% of 10,000 a month is 13,200 a year, and only 4,000 of it is
  // relieved. Capping month by month and then adding up would relieve the
  // whole lot and understate the tax.
  const s = wholeYear(10000);
  // 120,000 gross − 4,000 EPF − 9,000 individual = 107,000
  assert.equal(s.chargeableIncome, 107000);
});

test("a small wage does not reach the cap and claims what it paid", () => {
  const gross = 2000, epf = 220;
  const s = suggestPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    monthGross: gross, monthEpf: epf, futureMonthGross: gross, futureMonthEpf: epf,
    monthsRemaining: 11,
  }, BANDS, RELIEFS);
  assert.equal(s.chargeableIncome, 24000 - 2640 - 9000);
});

// ── part way through a year ───────────────────────────────────────────────

test("PCB already withheld is taken off what remains to be spread", () => {
  const fresh = suggestPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    monthGross: 9000, monthEpf: 990, futureMonthGross: 9000, futureMonthEpf: 990,
    monthsRemaining: 11,
  }, BANDS, RELIEFS);
  const partWay = suggestPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    priorGross: 9000 * 5, priorEpf: 990 * 5, priorPcb: fresh.amount * 5,
    monthGross: 9000, monthEpf: 990, futureMonthGross: 9000, futureMonthEpf: 990,
    monthsRemaining: 6,
  }, BANDS, RELIEFS);
  // Same wage all year, so the year's tax is the same and what is left to
  // withhold should land on roughly the same monthly figure.
  assert.equal(partWay.annualTax, fresh.annualTax);
  assert.ok(Math.abs(partWay.amount - fresh.amount) < 1,
    `${partWay.amount} against ${fresh.amount}`);
});

test("the last month of a year spreads over one month, not zero", () => {
  const s = suggestPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    priorGross: 0, priorEpf: 0, priorPcb: 0,
    monthGross: 120000, monthEpf: 4000, futureMonthGross: 0, futureMonthEpf: 0,
    monthsRemaining: 0,
  }, BANDS, RELIEFS);
  assert.ok(Number.isFinite(s.amount) && s.amount > 0);
});

// ── the working is shown ──────────────────────────────────────────────────

test("every answer explains itself", () => {
  for (const gross of [1000, 2760, 7000, 20000]) {
    const s = wholeYear(gross);
    assert.ok(s.reason.length > 25, `${gross}: ${s.reason}`);
  }
});

// ── PCB on a bonus ────────────────────────────────────────────────────────
//
// A bonus is additional remuneration: not spread over the remaining months
// like ordinary pay, but taxed by difference and withheld at once. That is
// why the figure dwarfs a monthly deduction, and why leaving it at nothing
// withholds no tax at all on a thirteenth month.

/** Somebody on a flat wage who is also paid a bonus. */
const withBonus = (annual: number, bonus: number, over: Partial<Parameters<typeof bonusPcb>[0]> = {}) =>
  bonusPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    annualGross: annual, annualEpf: Math.round(annual * 0.11 * 100) / 100,
    bonusGross: bonus, bonusEpf: Math.round(bonus * 0.11 * 100) / 100,
    ...over,
  }, BANDS, RELIEFS);

test("the bonus is the difference the year's tax makes with it and without", () => {
  // 56,460 a year, EPF over the cap so 4,000 is relieved, married with a
  // spouse at home. Without a bonus: 56,460 - 4,000 - 13,000 = 39,460, taxed
  // at 6% above 35,000 plus 600 = 867.60. With a 4,760 bonus: 44,220, which
  // is 1,153.20. The bonus therefore costs 285.60.
  const b = withBonus(56460, 4760, { category: 2 });
  assert.equal(b.taxWithout, 867.60);
  assert.equal(b.taxWith, 1153.20);
  assert.equal(b.amount, 285.60);
});

test("a bonus is far more than a month of the ordinary deduction", () => {
  // The point the church asked about: a thirteenth month carries a year's
  // worth of extra tax, not a thirteenth of one.
  const monthly = suggestPcb({
    category: 2, childrenUnder18: 0, childrenInCollege: 0,
    monthGross: 4705, monthEpf: 517.55,
    futureMonthGross: 4705, futureMonthEpf: 517.55, monthsRemaining: 11,
  }, BANDS, RELIEFS);
  const b = withBonus(56460, 4760, { category: 2 });
  assert.ok(b.amount > monthly.amount * 3,
    `${b.amount} against a monthly ${monthly.amount}`);
});

test("no bonus, no tax on one", () => {
  const b = withBonus(56460, 0, { category: 2 });
  assert.equal(b.amount, 0);
  assert.match(b.reason, /No bonus/);
});

test("a wage below the threshold pays nothing on its bonus either", () => {
  // Both halves floor at zero. The B figures carry the RM400 rebate, so a
  // low income computes to a negative tax -- and subtracting a negative one
  // from the other would charge somebody for a rebate they never had.
  const b = withBonus(30000, 2500);
  assert.equal(b.taxWithout, 0);
  assert.equal(b.amount, 0);
});

test("a bonus that tips somebody over the threshold is taxed on the excess only", () => {
  // 40,000 a year owes nothing: 27,000 chargeable, and the RM400 rebate
  // covers the 3% on it. A 5,000 bonus lifts the year to 32,000 chargeable,
  // which clears the rebate -- so the whole charge falls on the bonus.
  const b = withBonus(40000, 5000);
  assert.equal(b.taxWithout, 0, "nothing without it");
  assert.ok(b.taxWith > 0, "something with it");
  assert.equal(b.amount, roundPcb(b.taxWith));
});

test("EPF on the bonus joins the year before the cap, not after", () => {
  const at = (annualEpf: number, bonusEpf: number) => bonusPcb({
    category: 2, childrenUnder18: 0, childrenInCollege: 0,
    annualGross: 56460, annualEpf, bonusGross: 4760, bonusEpf,
  }, BANDS, RELIEFS);

  // Below the ceiling, the EPF taken on the bonus is relief like any other,
  // so counting it lowers the tax.
  assert.ok(at(3000, 500).taxWith < at(3000, 0).taxWith,
    "the bonus EPF is relieved for somebody with room under the cap");

  // At the ceiling it changes nothing, because 4,000 is all that is ever
  // relieved. Capping the two separately would have relieved 8,000.
  assert.equal(at(6210, 523.6).taxWith, at(6210, 0).taxWith,
    "and nothing more is relieved for somebody already at the cap");
});

test("reliefs lower the year's tax, bonus included", () => {
  const alone = withBonus(56460, 4760);
  const family = withBonus(56460, 4760, { category: 2, childrenUnder18: 3 });
  assert.ok(family.taxWith < alone.taxWith, "more relief, less tax for the year");
});

test("but somebody below the threshold can owe MORE on their bonus", () => {
  // Not a fault, and worth stating because it looks like one. The charge is
  // measured from the tax without the bonus, and that figure floors at zero.
  // Somebody whose ordinary pay owes nothing has the whole of the bonus-
  // inflated tax fall on the bonus, while somebody already paying tax only
  // owes the step up. The year's total is still lower for the first.
  const alone = withBonus(56460, 4760);
  const family = withBonus(56460, 4760, { category: 2, childrenUnder18: 3 });
  assert.equal(family.taxWithout, 0, "their ordinary pay owes nothing");
  assert.ok(family.amount > alone.amount, "so more of it lands on the bonus");
  assert.ok(family.taxWith < alone.taxWith, "while the year costs them less");
});

test("a few ringgit of tax on a bonus falls under the floor", () => {
  const b = withBonus(36500, 60);
  if (b.amount !== 0) assert.ok(b.amount >= RELIEFS.minimumWithheld);
});

test("every answer explains itself", () => {
  for (const [annual, bonus] of [[56460, 4760], [30000, 2500], [0, 0]]) {
    assert.ok(withBonus(annual, bonus).reason.length > 20,
      `${annual}/${bonus}: ${withBonus(annual, bonus).reason}`);
  }
});
