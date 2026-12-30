import test from "node:test";
import assert from "node:assert/strict";
import { scheduleYearFor, ratesForYear, bandsForYear, scheduleFor,
         type RateRow } from "@/lib/payroll/statutory-year";
import { calcLine, isWholeMonthUnpaid, type ContributionBand } from "@/lib/payroll/calc";
import { readFileSync } from "node:fs";

const rate = (year: number, over: Partial<RateRow> = {}): RateRow => ({
  year,
  epf_ee_under60: 0.11, epf_er_under60: 0.16, epf_ee_over60: 0, epf_er_over60: 0.07,
  epf_ee_orang_asli: 0.11, epf_er_orang_asli: 0.13,
  socso_ee: 0.005, socso_er: 0.0175, socso_er_over60: 0.0125, socso_ceiling: 6000,
  eis_rate: 0.002, eis_ceiling: 6000,
  skbbk_ee: 0.0075, skbbk_ceiling: 6000, skbbk_from_month: 1,
  epf_wage_threshold: 5000, epf_er_under60_over_threshold: 0.15,
  epf_er_orang_asli_over_threshold: 0.12,
  ...over,
} as RateRow);

const band = (year: number, from: number, to: number | null): ContributionBand & { year: number } =>
  ({ year, wage_from: from, wage_to: to,
     socso_ee: 13.75, socso_er: 48.15, socso_er_over60: 34.4, eis: 5.5, skbbk: 20.65 }) as never;

test("a year with its own schedule uses it", () => {
  assert.equal(scheduleYearFor([2025, 2026], 2026), 2026);
});

test("a year nobody has keyed borrows the latest one before it", () => {
  assert.equal(scheduleYearFor([2025, 2026], 2027), 2026);
  assert.equal(scheduleYearFor([2025, 2026], 2031), 2026);
});

test("a year before the record borrows the earliest", () => {
  // Somebody opening a 2019 sheet gets the oldest schedule on file rather
  // than flat percentages, which is what the old lookup fell back to.
  assert.equal(scheduleYearFor([2025, 2026], 2019), 2025);
});

test("no schedule at all is still no schedule", () => {
  assert.equal(scheduleYearFor([], 2027), null);
  assert.equal(ratesForYear([], 2027), undefined);
  assert.deepEqual(bandsForYear([], 2027), []);
});

test("an inherited row starts SKBBK in January, not the month the scheme opened", () => {
  // 2026 carries 6 because SKBBK opened that June. Carrying it forward would
  // restart the scheme every June and collect seven months instead of twelve.
  const rows = [rate(2026, { skbbk_from_month: 6, skbbk_mandatory_to_month: 6 })];
  assert.equal(ratesForYear(rows, 2026)!.skbbk_from_month, 6, "its own year is untouched");
  assert.equal(ratesForYear(rows, 2027)!.skbbk_from_month, 1);
  assert.equal(ratesForYear(rows, 2027)!.skbbk_mandatory_to_month, undefined);
});

test("the rate itself is never altered, only the month it starts", () => {
  const rows = [rate(2026, { skbbk_ee: 0.0075, socso_er: 0.0175, skbbk_from_month: 6 })];
  const got = ratesForYear(rows, 2028)!;
  assert.equal(got.skbbk_ee, 0.0075);
  assert.equal(got.socso_er, 0.0175);
  assert.equal(got.socso_ceiling, 6000);
});

test("bands come from one year only, never two mixed together", () => {
  const rows = [band(2025, 2700, 2800), band(2026, 2700, 2800), band(2026, 2800, 2900)];
  const got = bandsForYear(rows, 2027);
  assert.equal(got.length, 2, "2026's two bands, not all three");
  assert.deepEqual(got.map(b => b.wage_from), [2700, 2800], "and in wage order");
});

test("scheduleFor says which year it borrowed from", () => {
  const r = [rate(2026)], b = [band(2026, 2700, 2800)];
  assert.equal(scheduleFor(r, b, 2026).inheritedFrom, null, "its own year borrows nothing");
  assert.equal(scheduleFor(r, b, 2027).inheritedFrom, 2026);
  assert.equal(scheduleFor(r, b, 2020).inheritedFrom, 2026);
  assert.equal(scheduleFor([], [], 2027).inheritedFrom, null, "nothing to borrow from");
});

test("an unkeyed year now pays the schedule, not a flat percentage", () => {
  // The fault this fixes, end to end. A 2,800 wage sits in the band above
  // 2,700, midpoint 2,750, so PERKESO takes 13.75 and 48.15. The old lookup
  // found no bands and charged 0.5% and 1.75% of 2,800 — 14.00 and 49.00 —
  // and deducted no SKBBK at all.
  const rows = [rate(2026, { skbbk_from_month: 6 })];
  const bands = [band(2026, 2700, 2800)];
  const s = scheduleFor(rows, bands, 2027);
  const common = {
    gross: 2800, age: 40, payrollCategory: null, isOrangAsli: false, voluntaryEpf: 0,
    manualPcb: 0, eplDeduction: 0, is13thMonth: false, month: 1,
    skbbkOptedOut: false, isForeigner: false, epfForeignerElected: false,
    epfOver60Contributing: false, customItems: [],
  };
  const now = calcLine({ ...common, rates: s.rates, bands: s.bands });
  assert.equal(now.socso.ee, 13.75);
  assert.equal(now.socso.er, 48.15);
  assert.equal(now.eis.ee, 5.5);
  assert.equal(now.skbbk, 20.65, "January, because an inherited row starts in January");

  const old = calcLine({ ...common, rates: undefined, bands: [] });
  assert.equal(old.socso.ee, 14, "what the sheet used to show");
  assert.equal(old.socso.er, 49);
  assert.equal(old.skbbk, 0, "and nothing withheld for SKBBK");
});

test("an employee who opted out still has nothing deducted", () => {
  const s = scheduleFor([rate(2026, { skbbk_from_month: 6 })], [band(2026, 2700, 2800)], 2027);
  const line = calcLine({
    gross: 2800, age: 40, payrollCategory: null, isOrangAsli: false, voluntaryEpf: 0,
    manualPcb: 0, eplDeduction: 0, is13thMonth: false, month: 1,
    skbbkOptedOut: true, isForeigner: false, epfForeignerElected: false,
    epfOver60Contributing: false, customItems: [], rates: s.rates, bands: s.bands,
  });
  assert.equal(line.skbbk, 0, "an opt-out is an opt-out, inherited schedule or not");
  assert.equal(line.socso.ee, 13.75, "but SOCSO is unaffected by it");
});

test("the statutory audit knows that a month with no wages carries no contributions", () => {
  // The rule itself. EPF, SOCSO, EIS and SKBBK stop together when nothing was
  // paid -- carrying them produced a negative net, the employee owing the
  // church their own SKBBK out of a salary they never received.
  assert.equal(isWholeMonthUnpaid(31, 31), true, "a whole month");
  assert.equal(isWholeMonthUnpaid(30, 31), false, "all but a day is still a paid month");
  assert.equal(isWholeMonthUnpaid(0, 31), false, "no unpaid days at all");
  assert.equal(isWholeMonthUnpaid(5, 0), false, "no month to be unpaid in");

  // And the audit has to know it. It fed the unpaid days into the engine and
  // then checked what came back against a schedule applied to the headline
  // gross, so four months of somebody's full-month unpaid leave were reported
  // as sixteen contributions the payroll had missed. A verifier that does not
  // know the rule it is verifying reports the rule as the fault.
  const audit = readFileSync("scripts/audit-statutory.ts", "utf8");
  assert.match(audit, /line\.unpaidLeave\.days >= daysInMonth/,
    "the audit should ask whether the month was paid at all");
  assert.match(audit, /expected\([^)]*\bunpaid\b[^)]*\)/s,
    "and pass the answer to what it expects");
  assert.match(audit, /if \(wholeMonthUnpaid\) \{\s*return \{ epfEe: 0/,
    "expecting nil for every scheme on such a month");
});
