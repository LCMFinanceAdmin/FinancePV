import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusPcbForYear, yearOfOrdinaryPay } from "@/lib/payroll/bonus-tax";
import { bonusPcb, type PcbBand, type PcbReliefs } from "@/lib/payroll/pcb-suggest";
import { DEFAULT_RATES } from "@/lib/payroll/calc";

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
const RATES = { ...DEFAULT_RATES, skbbk_from_month: 6, skbbk_mandatory_to_month: 6 };

const EMP = {
  dob: "1980-05-01", date_commenced: "2010-01-01", marital_status: "SINGLE",
  spouse_working: false, children_under_18: 0, children_in_college: 0,
};
/** One salary, in force all year. */
const row = (base: number, from = "2020-01-01") => ({
  effective_from: from, base_salary: base, stm_allowance: 0,
  experience_bonus: 0, family_allowance: 0,
  increment_carried: 0, increment_current: 0,
});
const args = (rows: ReturnType<typeof row>[], bonusGross: number) => ({
  emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: rows, year: 2027,
  bonusGross, rates: RATES, bands: [], pcbBands: BANDS, pcbReliefs: RELIEFS,
});

test("the year it taxes on is the twelve months of the salary record", () => {
  const { annualGross, annualEpf } = yearOfOrdinaryPay({
    emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
    year: 2027, rates: RATES, bands: [],
  });
  assert.equal(annualGross, 72000);
  // 11% of 6,000 is 660, twelve times.
  assert.equal(annualEpf, 7920);
});

test("the figure is the one bonusPcb gives for the same year", () => {
  const got = bonusPcbForYear(args([row(6000)], 6000));
  const direct = bonusPcb({
    category: 1, childrenUnder18: 0, childrenInCollege: 0,
    annualGross: 72000, annualEpf: 7920, bonusGross: 6000, bonusEpf: 660,
  }, BANDS, RELIEFS).amount;
  assert.equal(got, direct);
  assert.ok(got > 0, "somebody on 72,000 owes tax on their bonus");
});

test("no tax tables for the year means no figure, not an invented one", () => {
  assert.equal(bonusPcbForYear({ ...args([row(6000)], 6000), pcbBands: [] }), 0);
  assert.equal(bonusPcbForYear({ ...args([row(6000)], 6000), pcbReliefs: null }), 0);
});

test("nothing to tax where there is no bonus and no pay", () => {
  assert.equal(bonusPcbForYear(args([row(6000)], 0)), 0);
  assert.equal(bonusPcbForYear(args([], 6000)), 0);
});

test("a low earner owes nothing on a bonus", () => {
  // 2,000 a month is 24,000, under the threshold once relief is allowed.
  assert.equal(bonusPcbForYear(args([row(2000)], 2000)), 0);
});

test("a rise during the year is taxed on what was actually paid", () => {
  const flat = yearOfOrdinaryPay({
    emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
    year: 2027, rates: RATES, bands: [],
  }).annualGross;
  const rose = yearOfOrdinaryPay({
    emp: EMP, payrollCategory: "HQ_STAFF",
    salaryRows: [row(6000), row(7000, "2027-07-01")],
    year: 2027, rates: RATES, bands: [],
  }).annualGross;
  // Six months at each, not twelve at either.
  assert.equal(rose, 78000);
  assert.ok(rose > flat);
  assert.ok(bonusPcbForYear(args([row(6000), row(7000, "2027-07-01")], 7000))
          > bonusPcbForYear(args([row(6000)], 6000)));
});

/** A standing item marked as part of the gross, running all year. */
const item = (amount: number, over: Record<string, unknown> = {}) => ({
  label: "Salary difference", type: "allowance" as const, amount,
  year: 2027, month: 1, is_recurring: true,
  recur_until_year: null, recur_until_month: null,
  in_gross: true, in_thirteenth: true, ...over,
});

test("an item in the gross is in the year it is taxed on", () => {
  const without = yearOfOrdinaryPay({
    emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
    year: 2027, rates: RATES, bands: [],
  });
  const withItem = yearOfOrdinaryPay({
    emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
    year: 2027, rates: RATES, bands: [], customItems: [item(870)],
  });
  // Twelve months of it, and the EPF that follows it.
  assert.equal(withItem.annualGross - without.annualGross, 870 * 12);
  assert.ok(withItem.annualEpf > without.annualEpf);
});

test("leaving it out understated the tax, which is the expensive direction", () => {
  const base = { emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
                 year: 2027, bonusGross: 6000, bonusFraction: 1,
                 rates: RATES, bands: [], pcbBands: BANDS, pcbReliefs: RELIEFS };
  const ignored = bonusPcbForYear(base);
  const counted = bonusPcbForYear({ ...base, customItems: [item(870)] });
  assert.ok(counted > ignored,
    "an item in the gross raises the year, so it raises the tax on the bonus");
});

test("an item outside the gross is left out of it", () => {
  // COLA: paid alongside the wage, deliberately outside EPF, SOCSO and PCB.
  const cola = yearOfOrdinaryPay({
    emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
    year: 2027, rates: RATES, bands: [],
    customItems: [item(450, { in_gross: false, label: "COLA" })],
  });
  assert.equal(cola.annualGross, 72000);
});

test("an item that earns no thirteenth payment stays out of the bonus", () => {
  const base = { emp: EMP, payrollCategory: "HQ_STAFF", salaryRows: [row(6000)],
                 year: 2027, bonusGross: 6000, bonusFraction: 1,
                 rates: RATES, bands: [], pcbBands: BANDS, pcbReliefs: RELIEFS };
  // Both lift the year; only the one paid a thirteenth time lifts the bonus,
  // so the tax differs even though the annual gross does not.
  const earns = bonusPcbForYear({ ...base, customItems: [item(870)] });
  const doesNot = bonusPcbForYear({ ...base, customItems: [item(870, { in_thirteenth: false })] });
  assert.ok(earns > doesNot);
});
