// The payroll calculation: what is owed, by whom, in a given month.
//
// Invented figures throughout. The reconciliations against the church's own
// AutoCount export live outside this repository and stay there — they carry
// real salaries.
import test from "node:test";
import assert from "node:assert/strict";
import { figureOf, epfRetirementAge,
  calcLine, monthDays, monthFraction, grossForMonth, grossComponentsForMonth, thirteenthMonthBase, incrementEffectiveMonth,
  incrementPaidFrom, DEFAULT_RATES, owedForRunMonth,
  type CalcInput, type ContributionBand, type SalaryComponents,
} from "@/lib/payroll/calc";
import { ADJUSTMENT_CATEGORIES, type AdjustmentCategory } from "@/lib/types";
import { repaidBySchedule, outstandingBalance, installmentForMonth, dueFromBalance,
  scheduleToSettlement, settlementMonth, settlementProblem, settlementFieldsFor } from "@/lib/payroll/loan";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const line = (o: Partial<CalcInput>) => calcLine({
  gross: 3000, age: 40, payrollCategory: "HQ_STAFF", isOrangAsli: false,
  voluntaryEpf: 0, manualPcb: 0, eplDeduction: 0, is13thMonth: false, month: 10,
  ...o,
} as CalcInput);

// ── EPF ──────────────────────────────────────────────────────────────────

test("EPF's table changes shape above RM5,000", () => {
  // At or below: RM20 steps and the employer's 16%. Above: RM100 steps and 15%,
  // because the statutory share drops from 13% to 12% and LCM pays three points
  // over either way. A wage of exactly the threshold is still in the lower table.
  assert.equal(line({ gross: 5000 }).epf.er, Math.ceil(5000 * 0.16));
  assert.equal(line({ gross: 5000.01 }).epf.er, Math.ceil(5100 * 0.15));
  assert.equal(line({ gross: 5000.01 }).epf.ee, Math.ceil(5100 * 0.11), "the employee's 11% does not step");
  assert.equal(line({ gross: 4981 }).epf.er, Math.ceil(5000 * 0.16), "RM20 bands below it");
});

test("past 60 the employee's half is a choice; the employer pays either way", () => {
  assert.equal(line({ gross: 3000, age: 65 }).epf.ee, 0, "stepped out");
  assert.equal(line({ gross: 3000, age: 65 }).epf.er, 210, "the employer still pays 7%");
  const staying = line({ gross: 3000, age: 65, epfOver60Contributing: true });
  assert.equal(staying.epf.ee, 330, "staying in pays the ordinary 11%");
  assert.equal(staying.epf.er, 480, "and the employer the ordinary 16%");
});

test("a contract is not an EPF tier", () => {
  // It was one. The rate branch read `employmentType === "PERMANENT"`, so
  // everybody on a contract was charged the nominal figures — nil from the
  // employee, 7% from the church — at any age. Somebody of 59 on a contract
  // therefore had no EPF deducted at all while their SOCSO was taken at the
  // full under-60 rate: two rules reading one date of birth and disagreeing.
  //
  // CalcInput no longer carries an employment type, which is the real repair
  // — there is no way left to express the fault.
  assert.equal(line({ gross: 3200, age: 59 }).epf.ee, 352, "11% of the wage band");
  assert.equal(line({ gross: 3200, age: 59 }).epf.er, 512, "13% statutory, and LCM's three");
});

// ── Retirement, which is not one age ──────────────────────────────────
//
// LCM pays the full 11% and 16% for anybody who has not retired. A ministry
// role — pastor or parish worker — retires at 70; HQ staff at 60.

test("a pastor keeps the full EPF rates until 70", () => {
  const sixtyFive = line({ gross: 3200, age: 65, payrollCategory: "PASTOR" });
  assert.equal(sixtyFive.epf.ee, 352, "the church contributes for a pastor who has not retired");
  assert.equal(sixtyFive.epf.er, 512);

  const seventy = line({ gross: 3200, age: 70, payrollCategory: "PASTOR" });
  assert.equal(seventy.epf.ee, 0, "70 is the pastors' retirement age, and it is reached");
  assert.equal(seventy.epf.er, 224, "the nominal 4% + 3% from there");
});

test("a parish worker retires at 70 as well", () => {
  // The one that is easy to get wrong: a parish worker is not a pastor on
  // the payroll record — `is_pastor` is false — and retires at 70 all the
  // same. There is nobody over 60 in the category today; the oldest is 59
  // and turns 60 within the year, which is precisely when a rule keyed off
  // `is_pastor` would have stopped his contribution ten years early.
  const sixtyFive = line({ gross: 3200, age: 65, payrollCategory: "PARISH_WORKER" });
  assert.deepEqual([sixtyFive.epf.ee, sixtyFive.epf.er], [352, 512]);
  const seventy = line({ gross: 3200, age: 70, payrollCategory: "PARISH_WORKER" });
  assert.deepEqual([seventy.epf.ee, seventy.epf.er], [0, 224], "and steps down at 70, not before");
});

test("retiring at 60 by choice is leaving, not a smaller contribution", () => {
  // A parish worker may take retirement at 60. Taking it means coming off
  // the payroll, so there is nothing to express here: while they are still
  // being paid they have not retired, and the rate says so.
  const stillWorking = line({ gross: 3200, age: 62, payrollCategory: "PARISH_WORKER" });
  assert.equal(stillWorking.epf.ee, 352, "being paid at 62 means not retired");
});

test("the retirement age is read off the category and nothing else", () => {
  assert.equal(epfRetirementAge("PASTOR"), 70);
  assert.equal(epfRetirementAge("PARISH_WORKER"), 70);
  assert.equal(epfRetirementAge("HQ_STAFF"), 60);
  assert.equal(epfRetirementAge("VOLUNTEER"), 60);
  assert.equal(epfRetirementAge(null), 60, "an unknown category takes the earlier age");
  assert.equal(epfRetirementAge("pastor"), 60, "the category is a key, not a word matched loosely");
});

test("HQ staff step down at 60, and the category is the only thing that moves it", () => {
  const staff = line({ gross: 3200, age: 65 });
  assert.equal(staff.epf.ee, 0, "retired at 60, so no employee half");
  assert.equal(staff.epf.er, 224);
  const pastor = line({ gross: 3200, age: 65, payrollCategory: "PASTOR" });
  assert.ok(pastor.epf.ee > staff.epf.ee, "the same age, the same wage, a different retirement");
});

test("a parish worker aged 60 on RM1,980 — the figures Finance stated", () => {
  // Pinned against the stated answer rather than against the code: EPF
  // RM218 and RM317, no EIS either side, no employee SOCSO, and the whole
  // of the gross less EPF and SKBBK reaching the bank.
  const out = line({
    gross: 1980, age: 60, month: 10, payrollCategory: "PARISH_WORKER",
    bands: BANDS, rates: { ...DEFAULT_RATES, skbbk_from_month: 6 },
  });
  assert.deepEqual([out.epf.ee, out.epf.er], [218, 317]);
  assert.deepEqual([out.eis.ee, out.eis.er], [0, 0]);
  assert.equal(out.socso.ee, 0);
  assert.equal(out.net, round2(1980 - 218 - out.skbbk), "gross less EPF and SKBBK");
});

test("SOCSO and EIS do not follow the pastors' retirement age", () => {
  // PERKESO's schedules step at 60 for everybody. A pastor of 65 therefore
  // pays EPF at the full rate and no SOCSO and no EIS at all — the intended
  // answer, and the one worth pinning, because it looks like a disagreement.
  const out = line({ gross: 3200, age: 65, payrollCategory: "PASTOR", bands: BANDS });
  assert.equal(out.epf.ee, 352, "EPF carries on to 70");
  assert.equal(out.socso.ee, 0, "SOCSO's employee half still ends at 60");
  assert.equal(out.eis.ee, 0, "and EIS ends for both sides");
  assert.equal(out.eis.er, 0);
});

// \u2500\u2500 A retiree's contract \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
//
// LCM re-engages pastors who have retired, on a retired pastor's terms: the
// church pays the nominal rates and they contribute nothing. Retirement is a
// fact about the engagement, and the birthday does not have to agree.

test("a pastor on a retiree's contract pays nothing, whatever their age", () => {
  // Sixty-nine, so a year inside the pastors' retirement age and on the full
  // rates by default. The contract says otherwise.
  const retired = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                         epfRetireeContract: true });
  assert.equal(retired.epf.ee, 0);
  assert.equal(retired.epf.er, 182, "the nominal 4% + 3%");

  const serving = line({ gross: 2600, age: 69, payrollCategory: "PASTOR" });
  assert.deepEqual([serving.epf.ee, serving.epf.er], [286, 416],
    "and a pastor still serving at the same age is on the full rates");
});

test("the flag is not the employment type, which is what the old rule confused", () => {
  // Every contract used to land on the nominal rates, which was right for a
  // re-engaged retiree and wrong for everybody else on one. CalcInput no
  // longer carries an employment type at all; this is the fact it was being
  // read as a proxy for, said directly and set one person at a time.
  const byDefault = line({ gross: 2600, age: 45, payrollCategory: "PASTOR" });
  assert.equal(byDefault.epf.ee, 286, "nothing is nominal unless the flag says so");
  const flagged = line({ gross: 2600, age: 45, payrollCategory: "PASTOR",
                         epfRetireeContract: true });
  assert.equal(flagged.epf.ee, 0, "and the flag does not consult the birthday");
});

test("an election to keep contributing still overrides a retiree's contract", () => {
  const out = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                     epfRetireeContract: true, epfOver60Contributing: true });
  assert.deepEqual([out.epf.ee, out.epf.er], [286, 416]);
});

// ── The employer's top-up, withheld ─────────────────────────────────────
//
// Past retirement age the employer rate is 7%: the 4% the statute asks for
// and 3% LCM adds of its own accord. One engagement carries only the
// statutory part, and had no way to say so -- it was thirteen keyed
// adjustments for a single year, which is why the next year reverted.

test("the statutory-only flag drops the employer to 4%, and nothing else moves", () => {
  const full = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                      epfRetireeContract: true });
  const bare = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                      epfRetireeContract: true, epfEmployerStatutoryOnly: true });
  assert.equal(full.epf.er, 182, "the nominal 4% + 3%");
  assert.equal(bare.epf.er, 104, "the statutory 4% alone");
  // Everything else is untouched. The employee's own contribution is nil past
  // retirement either way, so the test that matters is the rest of the line.
  assert.equal(bare.epf.ee, full.epf.ee);
  assert.deepEqual([bare.socso.ee, bare.socso.er], [full.socso.ee, full.socso.er]);
  assert.deepEqual([bare.eis.ee, bare.eis.er], [full.eis.ee, full.eis.er]);
  assert.equal(bare.skbbk, full.skbbk);
  // The employer's share is not the employee's: the net cannot move.
  assert.equal(bare.net, full.net);
});

test("it does nothing below retirement age, where the rate is the rate", () => {
  // A pastor of 45 is on the under-60 rates and this flag has no business
  // reaching them. If it ever does, somebody has moved the check out of the
  // retired branch and is quietly underpaying a serving pastor's EPF.
  const serving = line({ gross: 2600, age: 45, payrollCategory: "PASTOR" });
  const flagged = line({ gross: 2600, age: 45, payrollCategory: "PASTOR",
                         epfEmployerStatutoryOnly: true });
  assert.deepEqual(flagged, serving);
});

test("an election to keep contributing puts them back on the full rates", () => {
  // Electing to contribute means not retired for EPF, so the question of the
  // top-up does not arise -- the ordinary rate applies to both sides.
  const out = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                     epfRetireeContract: true, epfEmployerStatutoryOnly: true,
                     epfOver60Contributing: true });
  assert.deepEqual([out.epf.ee, out.epf.er], [286, 416]);
});

test("a schedule that does not distinguish the two keeps the top-up", () => {
  // The fallback leans the safe way on purpose: a missing statutory figure
  // must not be read as a reason to withhold LCM's 3% from somebody.
  const out = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                     epfRetireeContract: true, epfEmployerStatutoryOnly: true,
                     rates: { ...DEFAULT_RATES, epf_er_over60_statutory: null } });
  assert.equal(out.epf.er, 182, "the full rate, not nought");
});

test("unset, nobody is affected", () => {
  // The column defaults to false for all eighty-five. A statement must read
  // the same the day after the migration as the day before it.
  const before = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                        epfRetireeContract: true });
  const after = line({ gross: 2600, age: 69, payrollCategory: "PASTOR",
                       epfRetireeContract: true, epfEmployerStatutoryOnly: false });
  assert.deepEqual(after, before);
});

test("past 75 it is nought either way, not 4%", () => {
  const out = line({ gross: 2600, age: 76, payrollCategory: "PASTOR",
                     epfEmployerStatutoryOnly: true });
  assert.equal(out.epf.er, 0, "EPF closes to both sides at 75");
});

test("a retiree's contract does not reopen EPF after 75", () => {
  const out = line({ gross: 2600, age: 76, payrollCategory: "PASTOR",
                     epfRetireeContract: true });
  assert.deepEqual([out.epf.ee, out.epf.er], [0, 0], "the scheme is closed to both sides");
});

test("past the retirement age the election still decides the employee half", () => {
  const staff = line({ gross: 3200, age: 65, epfOver60Contributing: true });
  assert.deepEqual([staff.epf.ee, staff.epf.er], [352, 512],
    "a member of staff who has elected to stay in");
  const pastor = line({ gross: 3200, age: 72, payrollCategory: "PASTOR", epfOver60Contributing: true });
  assert.deepEqual([pastor.epf.ee, pastor.epf.er], [352, 512],
    "and a pastor who has elected to stay in past 70");
});

test("EPF closes to both sides at 75", () => {
  assert.equal(line({ gross: 3000, age: 75 }).epf.ee, 0);
  assert.equal(line({ gross: 3000, age: 75 }).epf.er, 0);
  assert.equal(line({ gross: 3000, age: 75, voluntaryEpf: 500 }).epf.ee, 0,
    "a voluntary sum is still a contribution");
  assert.equal(line({ gross: 3000, age: 76, epfOver60Contributing: true }).epf.er, 0,
    "a standing choice cannot reopen it");
});

test("a contribution landing on a whole ringgit is not rounded up", () => {
  // 3500 * 0.07 is 245.00000000000003 in binary. Rounding that up charged the
  // church an extra ringgit on every wage where the figure came out exact.
  assert.equal(line({ gross: 3500, age: 65 }).epf.er, 245);
  assert.equal(line({ gross: 2300, age: 65 }).epf.er, 161);
  assert.equal(line({ gross: 3510, age: 65 }).epf.er, Math.ceil(3520 * 0.07),
    "a real fraction still rounds up");
});

test("Orang Asli employer rate is the bare statutory one", () => {
  assert.equal(line({ gross: 3000, isOrangAsli: true }).epf.er, 390, "13%, not 16%");
  assert.equal(line({ gross: 6000, isOrangAsli: true }).epf.er, Math.ceil(6000 * 0.12),
    "and 12% above the threshold");
});

// ── SOCSO, SKBBK and EIS ─────────────────────────────────────────────────

const BANDS: ContributionBand[] = [{
  wage_from: 2900, wage_to: 3000,
  socso_ee: 14.75, socso_er: 51.65, socso_er_over60: 36.9,
  eis: 5.90, skbbk: 22.15,
}];

test("at 60 and over, SOCSO stops but SKBBK does not", () => {
  const young = line({ gross: 3000, age: 40, bands: BANDS });
  assert.equal(young.socso.ee, 14.75);
  assert.equal(young.skbbk, 22.15);
  assert.equal(young.eis.ee, 5.90);

  const older = line({ gross: 3000, age: 65, bands: BANDS });
  assert.equal(older.socso.ee, 0, "the employee's SOCSO share ends at 60");
  assert.equal(older.socso.er, 36.9, "the employer keeps paying, at the injury rate");
  assert.equal(older.skbbk, 22.15, "SKBBK is owed until they leave the scheme");
  assert.equal(older.eis.ee, 0, "EIS ends at 60");
});

test("leaving SKBBK stops that deduction and nothing else", () => {
  const out = line({ gross: 3000, age: 40, skbbkOptedOut: true, bands: BANDS });
  assert.equal(out.skbbk, 0);
  assert.equal(out.socso.ee, 14.75, "SOCSO is untouched by it");
});

// SKBBK opened in June 2026 with everybody enrolled. Leaving it takes effect
// from a later month — the opening ones were deducted, remitted and filed, and
// an opt-out that reached back would leave the sheet disagreeing with the
// PERKESO return it was built from.
const SCHEME_2026 = { ...DEFAULT_RATES, skbbk_from_month: 6, skbbk_mandatory_to_month: 6 };

test("an opt-out does not reach the months enrolment was compulsory", () => {
  const optedOut = { gross: 3000, age: 40, skbbkOptedOut: true, bands: BANDS, rates: SCHEME_2026 };
  assert.equal(line({ ...optedOut, month: 6 }).skbbk, 22.15, "June is compulsory for everyone");
  assert.equal(line({ ...optedOut, month: 7 }).skbbk, 0, "and from July the opt-out holds");
  assert.equal(line({ ...optedOut, month: 5 }).skbbk, 0, "nothing before the scheme opened");
});

test("compulsory enrolment cannot reach back before the scheme", () => {
  // A mandatory month earlier than the start month is a contradiction, and the
  // start wins: a scheme owes nothing for the months before it existed.
  const rates = { ...DEFAULT_RATES, skbbk_from_month: 6, skbbk_mandatory_to_month: 3 };
  const out = line({ gross: 3000, age: 40, skbbkOptedOut: true, bands: BANDS, rates, month: 3 });
  assert.equal(out.skbbk, 0);
});

test("with no compulsory months an opt-out holds all year", () => {
  const rates = { ...DEFAULT_RATES, skbbk_from_month: 1 };
  for (const month of [1, 6, 12]) {
    assert.equal(line({ gross: 3000, age: 40, skbbkOptedOut: true, bands: BANDS, rates, month }).skbbk, 0);
  }
});

test("a compulsory month is still no wage in a month with no wage", () => {
  // Nothing is owed on a salary nobody received, compulsory or not.
  const out = line({ gross: 3000, age: 40, skbbkOptedOut: true, bands: BANDS,
    rates: SCHEME_2026, month: 6, unpaidLeave: { days: 30, daysInMonth: 30 } });
  assert.equal(out.skbbk, 0);
});

// ── EIS covers citizens and permanent residents ──────────────────────────

test("a foreign national is outside EIS, both sides", () => {
  const out = line({ gross: 3000, age: 40, isForeigner: true, bands: BANDS });
  assert.equal(out.eis.ee, 0);
  assert.equal(out.eis.er, 0);
  assert.equal(out.eis.total, 0);
});

test("but SKBBK is untouched by it", () => {
  // SOCSO and EPF do follow nationality, each in its own way — see the tests
  // further down. SKBBK does not: the scheme asks who is enrolled, not who
  // is a citizen, and the only thing that takes somebody out of it is
  // leaving it.
  const here = line({ gross: 3000, age: 40, bands: BANDS });
  const away = line({ gross: 3000, age: 40, isForeigner: true, bands: BANDS });
  assert.equal(away.skbbk, here.skbbk);
  assert.ok(here.skbbk > 0, "and there was something there to be left alone");
});

test("the rate fallback excludes them too, not only the schedule", () => {
  // A wage above every band falls through to the percentages, and the rule
  // has to hold on both paths or it holds on neither.
  const out = line({ gross: 3000, age: 40, isForeigner: true });
  assert.equal(out.eis.ee, 0);
  assert.equal(out.eis.er, 0);
  assert.ok(line({ gross: 3000, age: 40 }).eis.ee > 0, "and a citizen on that path still pays");
});

test("being 60 and a foreigner is not two reasons for one exclusion", () => {
  const out = line({ gross: 3000, age: 65, isForeigner: true, bands: BANDS });
  assert.equal(out.eis.ee, 0);
  assert.equal(out.socso.er, 36.9, "still the employer's injury rate");
});

// ── Outside EIS, and nothing else ────────────────────────────────────────
//
// For the foreign national LCM pays full EPF to as a matter of church
// policy. `isForeigner` is true of them and would also stop that EPF -- on
// one of our pastors, RM 6,000 a year of it -- so the EIS part is set on its
// own. These tests are what stops the two flags quietly converging again.

test("eisExempt stops EIS on both sides", () => {
  const out = line({ gross: 3000, age: 40, eisExempt: true, bands: BANDS });
  assert.equal(out.eis.ee, 0);
  assert.equal(out.eis.er, 0);
  assert.ok(line({ gross: 3000, age: 40, bands: BANDS }).eis.ee > 0,
    "and there was EIS there to stop");
});

test("it leaves EPF exactly where it was — the whole point of it", () => {
  // If this ever fails, somebody has routed eisExempt through the EPF
  // branch and a pastor has silently lost the employer's 13%.
  const here = line({ gross: 3000, age: 40, bands: BANDS });
  const exempt = line({ gross: 3000, age: 40, eisExempt: true, bands: BANDS });
  assert.equal(exempt.epf.ee, here.epf.ee);
  assert.equal(exempt.epf.er, here.epf.er);
  assert.ok(here.epf.er > 0, "and there was employer EPF to keep");
});

test("it leaves SOCSO alone, both shares", () => {
  // `isForeigner` drops SOCSO to injury only, which removes the employee's
  // share. This must not: the person is covered by SOCSO as before.
  const here = line({ gross: 3000, age: 40, bands: BANDS });
  const exempt = line({ gross: 3000, age: 40, eisExempt: true, bands: BANDS });
  assert.equal(exempt.socso.ee, here.socso.ee);
  assert.equal(exempt.socso.er, here.socso.er);
  assert.ok(here.socso.ee > 0, "and there was an employee share to keep");
});

test("it leaves SKBBK and the net's other parts alone", () => {
  const here = line({ gross: 3000, age: 40, bands: BANDS });
  const exempt = line({ gross: 3000, age: 40, eisExempt: true, bands: BANDS });
  assert.equal(exempt.skbbk, here.skbbk);
  // The net rises by exactly the EIS that is no longer taken, and by nothing
  // else. Any other difference means this flag reached somewhere it should
  // not have.
  assert.equal(exempt.net, here.net + here.eis.ee);
});

test("the rate fallback honours it too, not only the schedule", () => {
  const out = line({ gross: 3000, age: 40, eisExempt: true });
  assert.equal(out.eis.ee, 0);
  assert.equal(out.eis.er, 0);
  assert.ok(line({ gross: 3000, age: 40 }).eis.ee > 0, "and the same wage without it pays");
});

test("set beside isForeigner it changes nothing, because that already stops EIS", () => {
  const both = line({ gross: 3000, age: 40, isForeigner: true, eisExempt: true, bands: BANDS });
  const just = line({ gross: 3000, age: 40, isForeigner: true, bands: BANDS });
  assert.deepEqual(both, just);
});

test("unset, nobody is affected", () => {
  // The column defaults to false for all eighty-five. A statement must read
  // the same the day after the migration as the day before it.
  const before = line({ gross: 3000, age: 40, bands: BANDS });
  const after = line({ gross: 3000, age: 40, eisExempt: false, bands: BANDS });
  assert.deepEqual(after, before);
});

// ── SOCSO and EPF for a foreign worker ───────────────────────────────────

test("a foreign worker is SOCSO Category 2 — the employer pays, they do not", () => {
  // Covered since January 2019, employment injury only. The same column of
  // PERKESO's schedule an employee of 60 reaches, for a different reason.
  const out = line({ gross: 3000, age: 40, isForeigner: true, bands: BANDS });
  assert.equal(out.socso.ee, 0);
  assert.equal(out.socso.er, 36.9, "the injury-only employer figure, not 51.65");
});

test("and off the percentages too, where no band covers the wage", () => {
  const out = line({ gross: 3000, age: 40, isForeigner: true });
  assert.equal(out.socso.ee, 0);
  assert.equal(out.socso.er, round2(3000 * DEFAULT_RATES.socso_er_over60));
});

test("a foreign national who has not elected is not an EPF member at all", () => {
  const out = line({ gross: 3000, age: 40, isForeigner: true, bands: BANDS });
  assert.equal(out.epf.ee, 0);
  assert.equal(out.epf.er, 0, "no flat sum either — there is nothing to pay it against");
});

test("electing in pays the employee rate and a flat employer sum", () => {
  const out = line({ gross: 3000, age: 40, isForeigner: true, epfForeignerElected: true, bands: BANDS });
  assert.equal(out.epf.ee, Math.ceil(3000 * 0.11), "banded and rounded like any other");
  assert.equal(out.epf.er, 5, "ringgit a month, and the wage does not enter into it");
});

test("the flat sum does not move with the wage", () => {
  for (const gross of [800, 3000, 9000]) {
    assert.equal(line({ gross, age: 40, isForeigner: true, epfForeignerElected: true, bands: BANDS }).epf.er, 5);
  }
});

test("at 60 the election still governs the employee half, as it does for a citizen", () => {
  const steppedOut = line({ gross: 3000, age: 65, isForeigner: true, epfForeignerElected: true, bands: BANDS });
  assert.equal(steppedOut.epf.ee, 0, "stepped out at 60");
  assert.equal(steppedOut.epf.er, 5, "the employer's flat sum stands either way");

  const staying = line({ gross: 3000, age: 65, isForeigner: true, epfForeignerElected: true,
    epfOver60Contributing: true, bands: BANDS });
  assert.equal(staying.epf.ee, Math.ceil(3000 * 0.055), "the 60+ foreign rate");
});

test("past the ceasing age nothing reopens it, election or not", () => {
  const out = line({ gross: 3000, age: 76, isForeigner: true, epfForeignerElected: true,
    epfOver60Contributing: true, bands: BANDS });
  assert.equal(out.epf.ee, 0);
  assert.equal(out.epf.er, 0);
});

test("a whole month unpaid clears the flat sum too", () => {
  // There is no wage for either side to contribute against, and a flat sum is
  // not an exception to that.
  const out = line({ gross: 3000, age: 40, isForeigner: true, epfForeignerElected: true, bands: BANDS,
    unpaidLeave: { days: 30, daysInMonth: 30 } });
  assert.equal(out.epf.er, 0);
  assert.equal(out.epf.ee, 0);
});

test("none of this reaches a citizen", () => {
  const here = line({ gross: 3000, age: 40, bands: BANDS });
  assert.equal(here.socso.ee, 14.75);
  assert.equal(here.socso.er, 51.65);
  assert.equal(here.epf.er, Math.ceil(3000 * 0.16));
  assert.ok(here.eis.ee > 0);
});

// ── An allowance outside the statutory bases ─────────────────────────────
//
// COLA — a cost of living allowance — is money paid monthly that EPF, SOCSO,
// EIS, SKBBK and PCB are not computed on. A custom item already is that: it
// is added after every statutory figure has been worked out, never into the
// gross they read. These tests are here so that stays true.

test("a custom allowance is paid without EPF, SOCSO, EIS or SKBBK touching it", () => {
  const plain = line({ gross: 3000, age: 40, bands: BANDS });
  const withCola = line({ gross: 3000, age: 40, bands: BANDS,
    customItems: [{ label: "COLA", type: "allowance", amount: 400 }] });

  assert.equal(withCola.gross, plain.gross, "the gross the schemes read is untouched");
  assert.equal(withCola.epf.ee, plain.epf.ee);
  assert.equal(withCola.epf.er, plain.epf.er);
  assert.equal(withCola.socso.ee, plain.socso.ee);
  assert.equal(withCola.socso.er, plain.socso.er);
  assert.equal(withCola.eis.ee, plain.eis.ee);
  assert.equal(withCola.skbbk, plain.skbbk);
});

test("but it reaches the employee, and it costs the church", () => {
  const plain = line({ gross: 3000, age: 40, bands: BANDS });
  const withCola = line({ gross: 3000, age: 40, bands: BANDS,
    customItems: [{ label: "COLA", type: "allowance", amount: 400 }] });
  assert.equal(round2(withCola.net - plain.net), 400);
  assert.equal(round2(withCola.totalLcmPayment - plain.totalLcmPayment), 400);
});

test("PCB is keyed by hand, so an allowance cannot move it either", () => {
  const withCola = line({ gross: 3000, age: 40, bands: BANDS, manualPcb: 120,
    customItems: [{ label: "COLA", type: "allowance", amount: 400 }] });
  assert.equal(withCola.pcb, 120);
});

test("SKBBK is kept out of the contributions total", () => {
  // That figure means EPF + EIS + SOCSO everywhere it is filed; folding a
  // fourth scheme in would overstate SOCSO in the year-end returns.
  const l = line({ gross: 3000, age: 40, bands: BANDS });
  assert.equal(
    l.totalContrib.ee,
    Math.round((l.epf.ee + l.eis.ee + l.socso.ee) * 100) / 100,
  );
});

// ── An incomplete month ──────────────────────────────────────────────────

test("days paid in a month", () => {
  assert.deepEqual(monthDays("2020-01-01", null, 2026, 10), { daysInMonth: 31, daysPaid: 31, reason: null });
  assert.deepEqual(monthDays("2026-10-15", null, 2026, 10), { daysInMonth: 31, daysPaid: 17, reason: "joined" });
  assert.deepEqual(monthDays("2020-01-01", "2026-10-10", 2026, 10), { daysInMonth: 31, daysPaid: 10, reason: "left" },
    "the day worked counts");
  assert.deepEqual(monthDays("2026-10-05", "2026-10-20", 2026, 10), { daysInMonth: 31, daysPaid: 16, reason: "joined and left" });
  assert.deepEqual(monthDays("2026-02-01", null, 2026, 2), { daysInMonth: 28, daysPaid: 28, reason: "joined" },
    "February pays a whole month at 28 days");
  assert.equal(monthFraction(null), 1, "no dates at all is a whole month");
});

const SALARY: SalaryComponents = {
  base_salary: 3000, stm_allowance: 100, experience_bonus: 0,
  family_allowance: 0, increment_carried: 0, increment_current: 100,
};

test("a part month is paid in proportion, and says so on the payslip", () => {
  const days = monthDays("2026-10-15", null, 2026, 10);
  assert.equal(grossForMonth(SALARY, "2026-10-15", 10, false, null, days),
    Math.round(3200 * 17 / 31 * 100) / 100);
  assert.equal(grossForMonth(SALARY, "2020-01-01", 10, false, null), 3200,
    "no days given behaves as it always did");
  // 3,100 and not 3,200: a secondment allowance is not paid as part of a
  // 13th month. It was when this was written, and the change was asked for.
  // What this line is actually here to catch is unchanged — that a part month
  // does not pro-rate the bonus — so it is expressed against the rule rather
  // than a figure, and stays true whatever the base becomes next.
  assert.equal(grossForMonth(SALARY, "2026-10-15", 13, true, null, days),
    thirteenthMonthBase(SALARY),
    "the 13th month is never pro-rated");
  assert.equal(thirteenthMonthBase(SALARY), 3100, "and the base excludes STM");

  const parts = grossComponentsForMonth(SALARY, "2026-10-15", 10, false, null, days);
  const sum = Math.round(parts.reduce((t, c) => t + c.amount, 0) * 100) / 100;
  assert.equal(sum, grossForMonth(SALARY, "2026-10-15", 10, false, null, days),
    "the breakdown adds up to the gross beside it");
  assert.equal(parts[parts.length - 1].label, "Incomplete month (17 of 31 days, joined)",
    "the reduction is named rather than shrinking every line");
});

// ── PTPTN ────────────────────────────────────────────────────────────────

test("PTPTN comes off take-home and nothing else", () => {
  // It is the employee's debt to a third party. LCM holds the money back and
  // hands it on, so it reduces what reaches the employee and leaves every
  // contribution, and what LCM pays out in total, exactly where they were.
  const without = line({});
  const with_ = line({ ptptnDeduction: 150 });

  assert.equal(with_.net, Number((without.net - 150).toFixed(2)));
  assert.equal(with_.ptptnDeduction, 150);
  assert.equal(with_.gross, without.gross, "gross is untouched");
  assert.equal(with_.epf.ee, without.epf.ee, "EPF is on gross, not on what is left");
  assert.equal(with_.socso.ee, without.socso.ee);
  assert.equal(with_.pcb, without.pcb);
  assert.equal(with_.totalLcmPayment, without.totalLcmPayment,
    "LCM pays out the same; it simply hands part of it to PTPTN");
});

test("PTPTN and a staff loan both come off, and neither swallows the other", () => {
  const both = line({ eplDeduction: 300, ptptnDeduction: 150 });
  const neither = line({});
  assert.equal(both.net, Number((neither.net - 450).toFixed(2)));
  assert.equal(both.eplDeduction, 300);
  assert.equal(both.ptptnDeduction, 150);
});

test("no PTPTN direction is zero, not undefined, on the line", () => {
  // The payslip and the yearly sheet read this field; undefined would print
  // as blank where a figure is expected.
  assert.equal(line({}).ptptnDeduction, 0);
});

// ── Which column an adjustment names ─────────────────────────────────────

test("every adjustment category reads its own figure off the line", () => {
  // The form shows somebody the figure they hold before they type the one they
  // want, so a category reading the wrong column would offer the wrong
  // subtraction and write a correction nobody asked for.
  const l = line({ gross: 6000, eplDeduction: 100, ptptnDeduction: 50 });
  const pairs: [AdjustmentCategory, number][] = [
    ["GROSS", l.gross], ["NET", l.net], ["PCB", l.pcb],
    ["EPF_EE", l.epf.ee], ["EPF_ER", l.epf.er],
    ["SOCSO_EE", l.socso.ee], ["SOCSO_ER", l.socso.er],
    ["SKBBK", l.skbbk], ["EIS_EE", l.eis.ee], ["EIS_ER", l.eis.er],
  ];
  for (const [category, expected] of pairs) {
    assert.equal(figureOf(l, category), expected, category);
  }
  // Every category in the list is covered: a new one added without a column
  // to land in should fail here as well as at compile time.
  assert.equal(pairs.length, ADJUSTMENT_CATEGORIES.length);
});

test("the employee and employer sides of one scheme are different figures", () => {
  // They are adjacent in the dropdown and adjacent on the sheet, which is
  // exactly why reading one for the other would go unnoticed.
  const l = line({ gross: 6000 });
  assert.notEqual(figureOf(l, "EPF_EE"), figureOf(l, "EPF_ER"));
  assert.notEqual(figureOf(l, "SOCSO_EE"), figureOf(l, "SOCSO_ER"));
});

// ── Unpaid leave ─────────────────────────────────────────────────────────
//
// Deducted after the statutory figures, not before: EPF, SOCSO and EIS go on
// reading the full agreed wage, and only take-home falls. That is the opposite
// of how an incomplete month is treated, and deliberately so — see the note on
// `unpaidLeave` in calc.ts.

test("a day of unpaid leave is the month's pay over the month's calendar days", () => {
  // 3,100 over 31 days is 100 a day; two days is 200.
  const l = line({ gross: 3100, unpaidLeave: { days: 2, daysInMonth: 31 } });
  assert.equal(l.unpaidLeave.dayRate, 100);
  assert.equal(l.unpaidLeave.amount, 200);
  assert.equal(l.unpaidLeave.days, 2);
});

test("February is divided by 28, not by 30", () => {
  const feb = line({ gross: 2800, unpaidLeave: { days: 1, daysInMonth: 28 } });
  assert.equal(feb.unpaidLeave.amount, 100);
});

test("the statutory figures do not move with unpaid leave", () => {
  const full = line({ gross: 3100 });
  const short = line({ gross: 3100, unpaidLeave: { days: 5, daysInMonth: 31 } });
  assert.equal(short.gross, full.gross, "the gross on the sheet is still the agreed wage");
  assert.equal(short.epf.ee, full.epf.ee);
  assert.equal(short.epf.er, full.epf.er);
  assert.equal(short.socso.ee, full.socso.ee);
  assert.equal(short.socso.er, full.socso.er);
  assert.equal(short.eis.ee, full.eis.ee);
  assert.equal(short.skbbk, full.skbbk);
});

test("it comes off take-home, and off what the church pays out", () => {
  const full = line({ gross: 3100 });
  const short = line({ gross: 3100, unpaidLeave: { days: 3, daysInMonth: 31 } });
  assert.equal(round2(full.net - short.net), 300);
  assert.equal(round2(full.totalLcmPayment - short.totalLcmPayment), 300);
});

test("no unpaid leave is no deduction and no arithmetic", () => {
  const none = line({ gross: 3100 });
  assert.equal(none.unpaidLeave.amount, 0);
  assert.equal(none.unpaidLeave.days, 0);
  assert.equal(none.net, line({ gross: 3100, unpaidLeave: { days: 0, daysInMonth: 31 } }).net);
});

test("absence for the whole month leaves nothing to deduct beyond the month", () => {
  // Asking for 40 days of a 31-day month cannot take more than the month pays.
  const all = line({ gross: 3100, unpaidLeave: { days: 40, daysInMonth: 31 } });
  assert.equal(all.unpaidLeave.days, 31);
  assert.equal(all.unpaidLeave.amount, 3100);
});

test("a negative day count is not a bonus", () => {
  assert.equal(line({ gross: 3100, unpaidLeave: { days: -4, daysInMonth: 31 } }).unpaidLeave.amount, 0);
});

test("half a day is half a day's pay", () => {
  assert.equal(line({ gross: 3100, unpaidLeave: { days: 0.5, daysInMonth: 31 } }).unpaidLeave.amount, 50);
});

test("the 13th month has no unpaid days — a bonus is not a month worked", () => {
  const bonus = line({ gross: 3100, is13thMonth: true, unpaidLeave: { days: 5, daysInMonth: 31 } });
  assert.equal(bonus.unpaidLeave.amount, 0);
  assert.equal(bonus.unpaidLeave.days, 0);
});

test("a day is priced off the corrected gross, not the computed one", () => {
  // A correction that adds 310 to a 3,100 month makes a day worth 110, not 100.
  const l = line({ gross: 3100, unpaidLeave: { days: 1, daysInMonth: 31 },
    adjustments: [{ category: "GROSS", amount: 310, reason: "back pay" }] });
  assert.equal(l.unpaidLeave.amount, 110);
});

test("a whole month unpaid carries no contributions at all", () => {
  // Part of a month leaves the schemes on the full wage; all of it has no wage
  // for them to sit on, and charging them anyway made net go negative.
  const all = line({ gross: 3100, unpaidLeave: { days: 31, daysInMonth: 31 } });
  assert.equal(all.epf.ee, 0);
  assert.equal(all.epf.er, 0);
  assert.equal(all.socso.ee, 0);
  assert.equal(all.socso.er, 0);
  assert.equal(all.eis.ee, 0);
  assert.equal(all.eis.er, 0);
  assert.equal(all.skbbk, 0);
  assert.equal(all.totalContrib.ee, 0);
  assert.equal(all.totalContrib.er, 0);
});

test("a whole month unpaid nets to nothing, not to less than nothing", () => {
  const all = line({ gross: 3100, unpaidLeave: { days: 31, daysInMonth: 31 } });
  assert.equal(all.unpaidLeave.amount, 3100);
  assert.equal(all.net, 0);
  assert.equal(all.totalLcmPayment, 0, "the church pays out nothing either");
});

test("asking for more days than the month has is still a whole month", () => {
  const over = line({ gross: 3100, unpaidLeave: { days: 45, daysInMonth: 31 } });
  assert.equal(over.epf.ee, 0);
  assert.equal(over.net, 0);
});

test("one day short of the month keeps the contributions on the full wage", () => {
  // The line is drawn at the whole month, so 30 of 31 days is unchanged.
  const nearly = line({ gross: 3100, unpaidLeave: { days: 30, daysInMonth: 31 } });
  const full = line({ gross: 3100 });
  assert.equal(nearly.epf.ee, full.epf.ee);
  assert.equal(nearly.socso.er, full.socso.er);
  assert.equal(nearly.skbbk, full.skbbk);
});

test("PCB keyed on a wholly unpaid month is left alone, and shows", () => {
  // It is typed by hand, so clearing it belongs to whoever typed it. The net
  // goes negative by exactly that figure rather than quietly swallowing it.
  const all = line({ gross: 3100, manualPcb: 120, unpaidLeave: { days: 31, daysInMonth: 31 } });
  assert.equal(all.pcb, 120);
  assert.equal(all.net, -120);
});

test("a wholly unpaid month does not disturb the 13th", () => {
  const bonus = line({ gross: 3100, is13thMonth: true, unpaidLeave: { days: 31, daysInMonth: 31 } });
  assert.equal(bonus.epf.ee > 0, true, "EPF still applies to a bonus");
  assert.equal(bonus.unpaidLeave.amount, 0);
});

// ── What a paper loan has already been repaid ────────────────────────────
//
// A loan agreed before the system is keyed with its original amount so the
// yearly sheets fill in. The balance then needs an opening figure, or it reads
// as though nothing had ever been paid.

test("the schedule says what should have been repaid by a given month", () => {
  // 10,000 over 36 months at 280, first repayment March 2025.
  const loan = { principal: 10000, monthly_installment: 280, term_months: 36,
    final_installment: 0, start_month: "2025-03-01" };
  assert.equal(repaidBySchedule(loan, 2025, 2), 0, "nothing before it starts");
  assert.equal(repaidBySchedule(loan, 2025, 3), 280, "the first instalment");
  assert.equal(repaidBySchedule(loan, 2025, 12), 280 * 10, "ten months of 2025");
  assert.equal(repaidBySchedule(loan, 2026, 12), 280 * 22, "and all of 2026");
});

test("it never exceeds the loan, however far past the term you ask", () => {
  const loan = { principal: 10000, monthly_installment: 280, term_months: 36,
    final_installment: 0, start_month: "2025-03-01" };
  assert.equal(repaidBySchedule(loan, 2030, 12), 10000);
  assert.equal(repaidBySchedule(loan, 2028, 2), 10000, "the final instalment clears it");
});

test("an unstarted loan has repaid nothing", () => {
  assert.equal(repaidBySchedule(
    { principal: 5000, monthly_installment: 200, term_months: 25,
      final_installment: 0, start_month: null }, 2026, 11), 0);
});

test("the opening figure leaves the right balance outstanding", () => {
  const loan = { id: "L1", principal: 10000, monthly_installment: 280, term_months: 36,
    final_installment: 0, start_month: "2025-03-01" };
  const opening = repaidBySchedule(loan, 2026, 11);        // Mar 2025 → Nov 2026
  assert.equal(opening, 280 * 21);
  assert.equal(
    outstandingBalance(loan, [{ loan_id: "L1", amount: opening, payroll_run_id: null }]),
    round2(10000 - 280 * 21));
});

// ── Settling a loan before its term ──────────────────────────────────────
//
// A loan that runs its course is closed by the run that takes the last
// ringgit. This is every other ending: a lump sum, a bonus, or a loan
// recorded late and brought forward as already repaid — which touches no run
// at all, so nothing was ever going to close it.

// Andrew's: 10,000 over 36 months at 280 with a final 200, from April 2023.
const ANDREW = { principal: 10000, monthly_installment: 280, term_months: 36,
  final_installment: 200, start_month: "2023-04-01" };

test("an unsettled loan keeps its whole schedule", () => {
  const { rows, cancelled, cancelledValue } = scheduleToSettlement({ ...ANDREW, settled_on: null });
  assert.equal(rows.length, 36);
  assert.equal(cancelled, 0);
  assert.equal(cancelledValue, 0);
});

test("settling ends the instalments from that month on", () => {
  // Settled end of January 2025. April 2023 to December 2024 is 21 months.
  const { rows, cancelled, cancelledValue } =
    scheduleToSettlement({ ...ANDREW, settled_on: "2025-01-31" });
  assert.equal(rows.length, 21, "the instalments that ran");
  assert.equal(rows[rows.length - 1].year, 2024);
  assert.equal(rows[rows.length - 1].month, 12);
  assert.equal(cancelled, 15, "and the fifteen that did not");
  // Fourteen ordinary instalments and the final 200.
  assert.equal(cancelledValue, round2(280 * 14 + 200));
});

test("the settlement month itself is not an instalment", () => {
  // It is the closing line, not a payment that was due — so the month it
  // falls in is the first one cancelled, never the last one kept.
  const { rows } = scheduleToSettlement({ ...ANDREW, settled_on: "2025-01-01" });
  assert.equal(rows.length, 21);
  assert.ok(!rows.some(r => r.year === 2025 && r.month === 1));
});

test("settling after the term ends nothing", () => {
  const { rows, cancelled } = scheduleToSettlement({ ...ANDREW, settled_on: "2027-06-01" });
  assert.equal(rows.length, 36);
  assert.equal(cancelled, 0);
});

test("settling before it ever started cancels the lot", () => {
  const { rows, cancelled, cancelledValue } =
    scheduleToSettlement({ ...ANDREW, settled_on: "2023-01-01" });
  assert.equal(rows.length, 0);
  assert.equal(cancelled, 36);
  assert.equal(cancelledValue, round2(280 * 35 + 200));
});

test("a settled loan deducts nothing, whatever the balance says", () => {
  // The status is the gate, so a loan closed with money still showing — a
  // write-off — stops collecting too.
  const loan = { ...ANDREW, id: "L1", status: "SETTLED" as const };
  assert.equal(dueFromBalance(loan, [], 2025, 6).amount, 0);
  assert.equal(installmentForMonth(loan, 2025, 6), 0);
});

test("a malformed settlement date is treated as none rather than guessed at", () => {
  assert.equal(settlementMonth(null), null);
  assert.equal(settlementMonth(""), null);
  assert.equal(settlementMonth("2025-00-01"), null);
  assert.deepEqual(settlementMonth("2025-01-31"), { year: 2025, month: 1 });
  assert.equal(scheduleToSettlement({ ...ANDREW, settled_on: "" }).cancelled, 0);
});

// ── Who is in a payroll run ──────────────────────────────────────────────
//
// The run used to ask only whether somebody was ACTIVE, which dropped a
// leaver's final month entirely: they were owed part of it, and they were not
// in the run to be paid it. A run that silently omits somebody looks exactly
// like one that paid everybody.

const LEAVER = { status: "RESIGNED", date_commenced: "2005-02-01", resigned_date: "2026-04-30" };

test("a leaver is still in the run for the month they left", () => {
  assert.equal(owedForRunMonth(LEAVER, 2026, 4), true, "April, their last month");
  assert.equal(owedForRunMonth(LEAVER, 2026, 3), true, "and the ones before it");
  assert.equal(owedForRunMonth(LEAVER, 2026, 1), true);
});

test("and out of it from the month after", () => {
  assert.equal(owedForRunMonth(LEAVER, 2026, 5), false);
  assert.equal(owedForRunMonth(LEAVER, 2026, 12), false);
  assert.equal(owedForRunMonth(LEAVER, 2027, 1), false);
});

test("leaving mid-month still puts them in that month's run", () => {
  // The days are monthDays' question; this one only asks whether there are any.
  const mid = { ...LEAVER, resigned_date: "2026-04-15" };
  assert.equal(owedForRunMonth(mid, 2026, 4), true);
  assert.equal(monthDays(mid.date_commenced, mid.resigned_date, 2026, 4).daysPaid, 15);
  assert.equal(owedForRunMonth(mid, 2026, 5), false);
});

test("resigned with no leaving date stays out", () => {
  // Not a claim that they are still here — the absence of one. Paying a wage
  // on a date nobody recorded is the worse of the two mistakes.
  assert.equal(owedForRunMonth({ ...LEAVER, resigned_date: null }, 2026, 4), false);
});

test("the 13th month keeps a leaver in the population for their year", () => {
  // The bonus belongs to the year, not to a month of it. How much of one they
  // earn is thirteenthMonthFor's question; this only decides who is asked.
  assert.equal(owedForRunMonth(LEAVER, 2026, 13), true, "left in April of this year");
  assert.equal(owedForRunMonth(LEAVER, 2027, 13), false, "but not the year after");
  assert.equal(owedForRunMonth(LEAVER, 2025, 13), true, "nor before they left");
});

test("somebody still employed is always in", () => {
  const here = { status: "ACTIVE", date_commenced: "2005-02-01", resigned_date: null };
  for (const m of [1, 6, 12, 13]) assert.equal(owedForRunMonth(here, 2026, m), true);
});

test("a leaver who had not started yet is not paid for it", () => {
  const brief = { status: "RESIGNED", date_commenced: "2026-03-01", resigned_date: "2026-04-30" };
  assert.equal(owedForRunMonth(brief, 2026, 2), false, "before they joined");
  assert.equal(owedForRunMonth(brief, 2026, 3), true);
});



// ── More than one loan at once ───────────────────────────────────────────
//
// Allowed from November 2026, on the Bishop and the Treasurer's decision. The
// deduction was always a sum over whatever loans a person had, so this fixes
// the behaviour in place rather than describing something new.

test("concurrent loans stack, and each ends on its own term", () => {
  const a = { principal: 10000, monthly_installment: 280, term_months: 36,
    final_installment: 200, start_month: "2024-06-01", status: "ACTIVE" as const };
  const b = { principal: 6000, monthly_installment: 250, term_months: 24,
    final_installment: 250, start_month: "2026-03-01", status: "ACTIVE" as const };
  const epl = (y: number, m: number) =>
    round2(installmentForMonth(a, y, m) + installmentForMonth(b, y, m));

  assert.equal(epl(2026, 2), 280, "only the first has started");
  assert.equal(epl(2026, 3), 530, "both running");
  assert.equal(epl(2027, 5), 450, "the first is on its final instalment");
  assert.equal(epl(2027, 6), 250, "the first has finished, the second has not");
  assert.equal(epl(2028, 3), 0, "both done");
});

test("each loan's balance is its own", () => {
  const a = { id: "A", principal: 10000, monthly_installment: 280, start_month: "2024-06-01", status: "ACTIVE" as const };
  const b = { id: "B", principal: 6000, monthly_installment: 250, start_month: "2026-03-01", status: "ACTIVE" as const };
  // A repayment against one must not reduce what is owed on the other.
  const reps = [{ loan_id: "A", amount: 9800, payroll_run_id: null }];
  assert.equal(dueFromBalance(a, reps, 2026, 12).amount, 200, "only 200 of A is left");
  assert.equal(dueFromBalance(b, reps, 2026, 12).amount, 250, "B is untouched by it");
});

// ── Which half-year an increment runs on ─────────────────────────────────
//
// LCM's rule: taken on January to June, the increment is paid from January
// and the increment year is the calendar year. Taken on July to December, it
// is paid from July, so the year runs July to June.

test("joining in the first half puts the increment on the calendar year", () => {
  for (const m of [1, 2, 3, 4, 5, 6]) {
    const iso = `2019-${String(m).padStart(2, "0")}-15`;
    assert.equal(incrementEffectiveMonth(iso), 1, `joined month ${m}`);
  }
});

test("joining in the second half runs it July to June", () => {
  for (const m of [7, 8, 9, 10, 11, 12]) {
    const iso = `2019-${String(m).padStart(2, "0")}-15`;
    assert.equal(incrementEffectiveMonth(iso), 7, `joined month ${m}`);
  }
});

test("the boundary is the turn of July, not the middle of the year", () => {
  assert.equal(incrementEffectiveMonth("2019-06-30"), 1, "the last day of June is still January");
  assert.equal(incrementEffectiveMonth("2019-07-01"), 7, "the first of July is July");
});

test("an override beats the join date, and nothing else does", () => {
  assert.equal(incrementEffectiveMonth("2019-08-15", 1), 1, "July joiner moved to January");
  assert.equal(incrementEffectiveMonth("2019-02-15", 7), 7, "January joiner moved to July");
  assert.equal(incrementEffectiveMonth("2019-08-15", null), 7, "no override, the rule stands");
  // Anything that is not one of the two months is not an override.
  assert.equal(incrementEffectiveMonth("2019-08-15", 4), 7);
});

test("a July joiner is paid without the increment until July", () => {
  const s: SalaryComponents = { base_salary: 3000, increment_carried: 200, increment_current: 100,
    experience_bonus: 0, family_allowance: 0, stm_allowance: 0 };
  // Full gross is 3,300; before July it is 3,200.
  assert.equal(grossForMonth(s, "2019-08-15", 6, false), 3200, "June, without this year's increment");
  assert.equal(grossForMonth(s, "2019-08-15", 7, false), 3300, "July, with it");
  // And a January joiner has it from the first month.
  assert.equal(grossForMonth(s, "2019-02-15", 1, false), 3300);
});

test("the 13th month is always on the full gross, whichever cycle", () => {
  const s: SalaryComponents = { base_salary: 3000, increment_carried: 200, increment_current: 100,
    experience_bonus: 0, family_allowance: 0, stm_allowance: 0 };
  assert.equal(grossForMonth(s, "2019-08-15", 13, true), 3300);
});

// ── An increment belongs to a period, not to a calendar year ─────────────
//
// Somebody taken on between July and December has increment periods running
// July to June. The increment granted for July 2026 to June 2027 is payable in
// all twelve of those months — the January to June at the far end included.
//
// Asking only "is this month before July" was right inside the year an
// increment was granted and wrong afterwards: come January the same increment
// was withheld a second time, every year, for ever.

const JULY_JOINER = "2018-07-01";
const s100: SalaryComponents = { base_salary: 1950, increment_carried: 630, increment_current: 100,
  experience_bonus: 270, family_allowance: 300, stm_allowance: 0 };   // full gross 3,250

test("the increment is paid to the end of its period, not the end of the year", () => {
  // Granted for Jul 2026 – Jun 2027, on a row effective in November 2026.
  const row = { effectiveFrom: "2026-11-16" };
  for (const m of [11, 12]) {
    assert.equal(grossForMonth(s100, JULY_JOINER, m, false, null, null, { year: 2026, ...row }), 3250,
      `Nov–Dec 2026, month ${m}`);
  }
  for (const m of [1, 2, 3, 4, 5, 6]) {
    assert.equal(grossForMonth(s100, JULY_JOINER, m, false, null, null, { year: 2027, ...row }), 3250,
      `Jan–Jun 2027 is still inside the period, month ${m}`);
  }
});

test("it is still withheld before its period begins", () => {
  // The same row: the period started in July 2026, so the first half of 2026
  // is before the increment existed.
  const row = { effectiveFrom: "2026-11-16" };
  for (const m of [1, 6]) {
    assert.equal(grossForMonth(s100, JULY_JOINER, m, false, null, null, { year: 2026, ...row }), 3150,
      `month ${m} of 2026 precedes the period`);
  }
});

test("a January-cycle person is unaffected by any of this", () => {
  const jan = "2015-03-01";
  const row = { effectiveFrom: "2026-05-01" };
  for (const [y, m] of [[2026, 1], [2026, 12], [2027, 1], [2027, 6]] as const) {
    assert.equal(grossForMonth(s100, jan, m, false, null, null, { year: y, effectiveFrom: row.effectiveFrom }), 3250,
      `${y}-${m}`);
  }
});

test("the period is found from the row that carries the increment", () => {
  // A row effective in March 2027 belongs to the Jul 2026 – Jun 2027 period.
  assert.deepEqual(incrementPaidFrom("2027-03-01", JULY_JOINER), { year: 2026, month: 7 });
  // One effective in September 2027 belongs to the next period.
  assert.deepEqual(incrementPaidFrom("2027-09-01", JULY_JOINER), { year: 2027, month: 7 });
  // On a January cycle the period is simply the calendar year.
  assert.deepEqual(incrementPaidFrom("2027-03-01", "2015-03-01"), { year: 2027, month: 1 });
});

test("with no effective date the older reading still applies", () => {
  assert.equal(incrementPaidFrom(null, JULY_JOINER), null);
  // And grossForMonth falls back to it rather than guessing a period.
  assert.equal(grossForMonth(s100, JULY_JOINER, 1, false, null, null, null), 3150);
  assert.equal(grossForMonth(s100, JULY_JOINER, 7, false, null, null, null), 3250);
});

test("the payslip's earnings list follows the same period", () => {
  const row = { effectiveFrom: "2026-11-16" };
  const has = (year: number, month: number) =>
    grossComponentsForMonth(s100, JULY_JOINER, month, false, null, null, { year, ...row })
      .some(c => c.label === "Current year increment");
  assert.equal(has(2026, 6), false, "before the period");
  assert.equal(has(2026, 11), true);
  assert.equal(has(2027, 6), true, "the far end of the period");
});

// ── The gross, in four figures ───────────────────────────────────────────
//
// The yearly sheet shows what makes up the gross: basic, experience,
// increments, allowances. Four columns that did not add up to the Gross beside
// them would be worse than no columns, so the one thing worth proving is that
// they always do — including the cases where grossForMonth itself does
// something: an increment not yet in payment, and a month only part worked.

test("the four parts add up to the gross, month after month", async () => {
  const { grossBreakdownForMonth, grossForMonth } = await import("@/lib/payroll/calc");
  const s = {
    base_salary: 1950, increment_carried: 1270, increment_current: 110,
    experience_bonus: 180, family_allowance: 300, stm_allowance: 0,
  };
  // Commenced 1 July, so the increment belongs to the July–June cycle and is
  // withheld for the first half of the year.
  for (let m = 1; m <= 12; m++) {
    const b = grossBreakdownForMonth(s, "2011-07-01", m, false, null, null,
      { year: 2026, effectiveFrom: "2026-07-01" });
    const g = grossForMonth(s, "2011-07-01", m, false, null, null,
      { year: 2026, effectiveFrom: "2026-07-01" });
    assert.equal(b.gross, g, `month ${m}`);
    assert.equal(round2(b.basic + b.carried + b.current + b.experience + b.allowances), g, `month ${m} parts`);
  }
});

test("this year's increment has its own column, and basic does not move", async () => {
  const { grossBreakdownForMonth } = await import("@/lib/payroll/calc");
  const s = {
    base_salary: 1950, increment_carried: 1270, increment_current: 110,
    experience_bonus: 180, family_allowance: 300, stm_allowance: 0,
  };
  const period = { year: 2026, effectiveFrom: "2026-07-01" };
  const jun = grossBreakdownForMonth(s, "2011-07-01", 6, false, null, null, period);
  const jul = grossBreakdownForMonth(s, "2011-07-01", 7, false, null, null, period);
  assert.equal(jun.carried, 1270, "what was awarded in earlier years");
  assert.equal(jun.current, 0, "this year's award is not in payment until July");
  assert.equal(jul.carried, 1270, "the carried figure does not move");
  assert.equal(jul.current, 110, "and this year's award appears in its own column");
  assert.equal(jun.basic, jul.basic, "basic does not move");
  assert.equal(jul.gross - jun.gross, 110);
});

test("a month only part worked still adds up, with the shortfall on basic", async () => {
  const { grossBreakdownForMonth, grossForMonth } = await import("@/lib/payroll/calc");
  const s = {
    base_salary: 3000, increment_carried: 0, increment_current: 0,
    experience_bonus: 180, family_allowance: 120, stm_allowance: 0,
  };
  // Joined on the 15th of a 31-day month.
  const days = { daysInMonth: 31, daysPaid: 17, reason: "joined 15 Oct" };
  const b = grossBreakdownForMonth(s, "2026-10-15", 10, false, null, days);
  const g = grossForMonth(s, "2026-10-15", 10, false, null, days);
  assert.equal(b.gross, g);
  assert.equal(round2(b.basic + b.carried + b.current + b.experience + b.allowances), g);
  // The agreed allowances are what the payslip names; here the sheet records
  // what was paid, and the difference sits on basic rather than nowhere.
  assert.ok(b.basic < 3000, "basic carries the shortfall");
});

test("the 13th month is paid on the whole gross, increment included", async () => {
  const { grossBreakdownForMonth } = await import("@/lib/payroll/calc");
  const s = {
    base_salary: 1950, increment_carried: 1270, increment_current: 110,
    experience_bonus: 180, family_allowance: 300, stm_allowance: 0,
  };
  // January, when the increment would otherwise be withheld.
  const b = grossBreakdownForMonth(s, "2011-07-01", 1, true, null, null,
    { year: 2026, effectiveFrom: "2026-07-01" });
  assert.equal(b.carried, 1270);
  assert.equal(b.current, 110, "the 13th month is paid on the whole gross, so it counts");
  assert.equal(b.gross, 3810);
});

// ── Status and its settlement date ───────────────────────────────────────
//
// scheduleToSettlement reads settled_on and never looks at the status, so the
// two disagree silently and in both directions. Two writers ask this now — the
// Settle control and the edit form — which is reason enough for the rule to be
// one function with a test under it rather than a line in each.

test("a settled loan must say when", () => {
  assert.match(String(settlementProblem("SETTLED", "")), /date it was settled/);
  assert.match(String(settlementProblem("SETTLED", null)), /date it was settled/);
  // Not a date the schedule can use is the same as no date: settlementMonth
  // returns null for both, and the instalments would run on.
  assert.ok(settlementProblem("SETTLED", "2026"));
  assert.equal(settlementProblem("SETTLED", "2026-05-31"), null);
});

test("every other status is free of it", () => {
  for (const s of ["PENDING", "ACTIVE", "REJECTED", "CANCELLED"] as const) {
    assert.equal(settlementProblem(s, ""), null, s);
  }
});

test("moving off settled takes the date and the note with it", () => {
  // Left behind, the schedule stays cut short at a month the loan is no longer
  // settled in — the badge says running and the sheet pays nothing.
  assert.deepEqual(settlementFieldsFor("ACTIVE", "2026-05-31"),
    { settled_on: null, settled_note: null });
  assert.deepEqual(settlementFieldsFor("PENDING", "2026-05-31"),
    { settled_on: null, settled_note: null });
});

test("and settling keeps the date, leaving any note alone", () => {
  assert.deepEqual(settlementFieldsFor("SETTLED", "2026-05-31"), { settled_on: "2026-05-31" });
});

test("the schedule stops where the fields say, not where the status does", () => {
  // The whole reason the two are written together.
  const loan = {
    principal: 10000, monthly_installment: 280, term_months: 36,
    final_installment: 200, start_month: "2024-01-01",
  };
  const settled = scheduleToSettlement({ ...loan, ...settlementFieldsFor("SETTLED", "2025-01-31") });
  const reopened = scheduleToSettlement({ ...loan, ...settlementFieldsFor("ACTIVE", "2025-01-31") });
  assert.ok(settled.cancelled > 0, "settled stops early");
  assert.equal(reopened.cancelled, 0, "reopened runs the full term again");
  assert.equal(reopened.rows.length, 36);
});

// ── The gross as it stands, and when each part got there ─────────────────
//
// The make-up block says the five figures once, against what is in force, and
// marks the ones that moved with the month they moved in. Getting "it never
// moved" wrong in either direction is the whole risk: a date against a figure
// that has been the same all year is a revision nobody made, and no date
// against one that changed hides the thing the line exists to say.

test("a part that never moved carries no date", async () => {
  const { grossPartsAsAt } = await import("@/lib/payroll/calc");
  const g = { basic: 3000, experience: 0, carried: 0, current: 0, allowances: 0, gross: 3000 };
  const out = await grossPartsAsAt(Array.from({ length: 12 }, () => ({ ...g })));
  assert.equal(out.find(p => p.key === "basic")?.value, 3000);
  assert.equal(out.find(p => p.key === "basic")?.changedIn, null);
});

test("a part that moved is dated to the month it moved in", async () => {
  const { grossPartsAsAt } = await import("@/lib/payroll/calc");
  const at = (basic: number) =>
    ({ basic, experience: 0, carried: 0, current: 0, allowances: 0, gross: basic });
  // 2,100 to April, 3,450 from May.
  const out = await grossPartsAsAt([
    at(2100), at(2100), at(2100), at(2100),
    at(3450), at(3450), at(3450), at(3450), at(3450), at(3450), at(3450), at(3450),
  ]);
  const basic = out.find(p => p.key === "basic")!;
  assert.equal(basic.value, 3450);
  assert.equal(basic.changedIn, 5);
});

test("only the latest move is reported", async () => {
  // Up in May and again in November. The sheet above carries the full history;
  // a one-line summary that tried to would stop being one line.
  const { grossPartsAsAt } = await import("@/lib/payroll/calc");
  const at = (basic: number) =>
    ({ basic, experience: 0, carried: 0, current: 0, allowances: 0, gross: basic });
  const out = await grossPartsAsAt([
    at(2100), at(2100), at(2100), at(2100),
    at(3450), at(3450), at(3450), at(3450), at(3450), at(3450),
    at(3000), at(3000),
  ]);
  const basic = out.find(p => p.key === "basic")!;
  assert.equal(basic.value, 3000);
  assert.equal(basic.changedIn, 11);
});

test("starting part-way through the year is not a rise", async () => {
  // Nothing before March, then the same figure throughout. Counting the empty
  // months as zero would report a revision in March that never happened.
  const { grossPartsAsAt } = await import("@/lib/payroll/calc");
  const g = { basic: 3000, experience: 180, carried: 0, current: 0, allowances: 0, gross: 3180 };
  const out = await grossPartsAsAt([null, null, ...Array.from({ length: 10 }, () => ({ ...g }))]);
  assert.equal(out.find(p => p.key === "basic")?.changedIn, null);
  assert.equal(out.find(p => p.key === "experience")?.value, 180);
});

test("a year with nobody employed in it has nothing to say", async () => {
  const { grossPartsAsAt } = await import("@/lib/payroll/calc");
  assert.deepEqual(await grossPartsAsAt([null, null]), []);
});

// ── A custom item that is part of the salary ─────────────────────────────
//
// These were built for money outside the salary — COLA, which is deliberately
// not subject to EPF, SOCSO or PCB — so they were applied after the statutory
// formulas. Back pay and a salary difference are not that: they are wages,
// late, and they carry every statutory figure with them.
//
// The error worth guarding against is the quiet one. An item folded into the
// gross and then added again afterwards gives a sheet with the right gross and
// a net out by exactly the item, which looks like nothing.

const BASE = {
  gross: 3000, age: 35, month: 6, payrollCategory: "HQ_STAFF" as const,
  isOrangAsli: false, voluntaryEpf: 0, manualPcb: 0,
  eplDeduction: 0, is13thMonth: false,
};

test("an in-gross allowance raises the gross, and the contributions with it", () => {
  const plain = calcLine({ ...BASE });
  const withIt = calcLine({ ...BASE,
    customItems: [{ label: "Salary difference", type: "allowance", amount: 870, inGross: true }] });

  assert.equal(withIt.gross, 3870, "the item is part of the gross");
  assert.ok(withIt.epf.ee > plain.epf.ee, "EPF follows it");
  assert.ok(withIt.epf.er > plain.epf.er);
  assert.ok(withIt.socso.ee >= plain.socso.ee, "SOCSO follows it");
  assert.equal(withIt.customAllowances, 0, "not counted outside the gross as well");
  assert.equal(withIt.customInGross, 870);
});

test("and it is not paid twice", () => {
  // The whole of the risk. Net must be the net OF the raised gross — not that
  // plus the item again.
  const asSalary = calcLine({ ...BASE, gross: 3870 });
  const viaItem = calcLine({ ...BASE,
    customItems: [{ label: "Salary difference", type: "allowance", amount: 870, inGross: true }] });
  assert.equal(viaItem.gross, asSalary.gross);
  assert.equal(viaItem.net, asSalary.net, "identical to having been paid as salary all along");
  assert.equal(viaItem.totalLcmPayment, asSalary.totalLcmPayment);
  assert.deepEqual(viaItem.epf, asSalary.epf);
  assert.deepEqual(viaItem.socso, asSalary.socso);
  assert.deepEqual(viaItem.eis, asSalary.eis);
});

test("an in-gross deduction takes the gross down, and the contributions with it", () => {
  const withIt = calcLine({ ...BASE,
    customItems: [{ label: "Overpaid in error", type: "deduction", amount: 500, inGross: true }] });
  const asSalary = calcLine({ ...BASE, gross: 2500 });
  assert.equal(withIt.gross, 2500);
  assert.equal(withIt.net, asSalary.net);
  assert.deepEqual(withIt.epf, asSalary.epf);
  assert.equal(withIt.customDeductions, 0, "not taken off take-home as well");
});

test("left alone, an item behaves exactly as it always did", () => {
  // Every row keyed before migration 280 means this, so it is the one that
  // must not move: COLA on top of take-home, and no statutory figure touched.
  const plain = calcLine({ ...BASE });
  const cola = calcLine({ ...BASE,
    customItems: [{ label: "COLA", type: "allowance", amount: 400 }] });
  assert.equal(cola.gross, plain.gross, "outside the gross");
  assert.deepEqual(cola.epf, plain.epf, "and outside EPF");
  assert.deepEqual(cola.socso, plain.socso);
  assert.equal(cola.customAllowances, 400);
  assert.equal(cola.customInGross, 0);
  assert.equal(cola.net, round2(plain.net + 400));
});

test("the two kinds sit side by side without touching each other", () => {
  const both = calcLine({ ...BASE, customItems: [
    { label: "Salary difference", type: "allowance", amount: 870, inGross: true },
    { label: "COLA", type: "allowance", amount: 400 },
  ]});
  const onlySalary = calcLine({ ...BASE, gross: 3870 });
  assert.equal(both.gross, 3870, "COLA stays out of the gross");
  assert.equal(both.customAllowances, 400, "and out of the in-gross total");
  assert.equal(both.customInGross, 870);
  assert.equal(both.net, round2(onlySalary.net + 400));
  assert.deepEqual(both.epf, onlySalary.epf, "COLA moves no contribution");
});

test("every item is reported with its flag, so a sheet can say which is which", () => {
  const line = calcLine({ ...BASE, customItems: [
    { label: "Salary difference", type: "allowance", amount: 870, inGross: true },
    { label: "COLA", type: "allowance", amount: 400 },
  ]});
  assert.deepEqual(line.customItems.map(i => [i.label, i.inGross]),
    [["Salary difference", true], ["COLA", false]]);
});

// ── What a 13th month is paid on ─────────────────────────────────────────
//
// A thirteenth payment of the wage. The STM allowance is not wage — it is a
// secondment allowance, paid because the person holds a post at STM alongside
// a pastoral role in LCM — and it does not earn a thirteenth of itself at year
// end. Leaving it in paid a whole extra month of secondment allowance as
// bonus, every year, to everybody who had one.

const WITH_STM = {
  base_salary: 4520, increment_carried: 90, increment_current: 90,
  experience_bonus: 550, family_allowance: 0, stm_allowance: 2060,
};

test("the STM allowance is not paid again as a 13th month", async () => {
  const { thirteenthMonthBase, fullGross } = await import("@/lib/payroll/calc");
  assert.equal(fullGross(WITH_STM), 7310, "the monthly wage is unchanged");
  assert.equal(thirteenthMonthBase(WITH_STM), 5250, "the bonus is paid without it");
});

test("the family allowance is still in it", async () => {
  // Not asked about, and sixteen people have one. Dropping it would be
  // guessing with their bonus, so it stays until somebody says otherwise.
  const { thirteenthMonthBase } = await import("@/lib/payroll/calc");
  const withFamily = { ...WITH_STM, family_allowance: 300, stm_allowance: 0 };
  assert.equal(thirteenthMonthBase(withFamily), 5550);
});

test("grossForMonth agrees with it when the month is the thirteenth", async () => {
  const { grossForMonth, thirteenthMonthBase } = await import("@/lib/payroll/calc");
  assert.equal(grossForMonth(WITH_STM, "2020-01-01", 13, true), thirteenthMonthBase(WITH_STM));
  // And an ordinary month is untouched: the allowance is wage every other
  // month of the year.
  assert.equal(grossForMonth(WITH_STM, "2020-01-01", 6, false), 7310);
});

test("a payslip's 13th-month earnings add up to its gross", async () => {
  // The itemisation and the total come from the same rule, so a bonus payslip
  // cannot list an allowance it was not paid on.
  const { grossComponentsForMonth, thirteenthMonthBase } = await import("@/lib/payroll/calc");
  const parts = grossComponentsForMonth(WITH_STM, "2020-01-01", 13, true);
  assert.ok(!parts.some(p => p.label.includes("STM")), "STM is not listed");
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), thirteenthMonthBase(WITH_STM));
});

test("and an ordinary month's earnings still include it", async () => {
  const { grossComponentsForMonth, fullGross } = await import("@/lib/payroll/calc");
  const parts = grossComponentsForMonth(WITH_STM, "2020-01-01", 6, false);
  assert.ok(parts.some(p => p.label.includes("STM")));
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), fullGross(WITH_STM));
});

// ── A bonus that is not a whole month ────────────────────────────────
//
// Staff who joined part-way through the year are pro-rated by the months they
// were on the payroll, six being the floor. The gross on the line was always
// that fraction; the components listed above it on the payslip were a whole
// month's, so they added up to more than the GROSS PAY printed under them.
// Nothing wrong had been printed — no 13th month has ever been run — but it
// would have been the first time one was.

const MAY_JOINER = {
  payrollCategory: "HQ_STAFF", is_orang_asli: false,
  date_commenced: "2026-05-01", resigned_date: null,
};
/** One salary, unchanged, so the averaging is a no-op and the fraction is on trial. */
const SAL_ROWS = [{ ...WITH_STM, effective_from: "2020-01-01" }];

test("a part-year bonus payslip's earnings add up to the bonus", async () => {
  const { grossComponentsForMonth, grossForMonth } = await import("@/lib/payroll/calc");
  const { thirteenthMonthFor } = await import("@/lib/payroll/thirteenth-month");
  const due = thirteenthMonthFor(MAY_JOINER, 2026, SAL_ROWS);
  assert.equal(due.monthsInYear, 8, "May to December");

  const parts = grossComponentsForMonth(
    WITH_STM, MAY_JOINER.date_commenced, 13, true, null, null,
    { year: 2026, effectiveFrom: "2026-01-01" }, due);

  // The figure the run actually pays, worked out the way the run works it out.
  const paid = round2(
    grossForMonth(WITH_STM, MAY_JOINER.date_commenced, 13, true) * due.fraction);
  assert.equal(paid, 3500, "eight twelfths of the 5,250 the bonus is paid on");
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), paid);
});

test("and it says why, rather than shrinking every line", async () => {
  // The person reading it recognises their monthly salary. What they do not
  // know is why the bonus is smaller than it, so that is the line that is
  // added — the same choice an incomplete month already makes.
  const { grossComponentsForMonth } = await import("@/lib/payroll/calc");
  const { thirteenthMonthFor } = await import("@/lib/payroll/thirteenth-month");
  const parts = grossComponentsForMonth(
    WITH_STM, MAY_JOINER.date_commenced, 13, true, null, null, null,
    thirteenthMonthFor(MAY_JOINER, 2026, SAL_ROWS));

  assert.equal(parts[0].label, "Basic Salary");
  assert.equal(parts[0].amount, WITH_STM.base_salary, "the agreed figure, unscaled");
  const prorata = parts[parts.length - 1];
  assert.equal(prorata.label, "13th month pro-rated (8 of 12 months on the payroll)");
  assert.equal(prorata.amount, -1750);
  // And the secondment allowance is still not in what is being pro-rated.
  assert.ok(!parts.some(p => p.label.includes("STM")));
});

test("a whole year's bonus gains no such line", async () => {
  const { grossComponentsForMonth, thirteenthMonthBase } = await import("@/lib/payroll/calc");
  const { thirteenthMonthFor } = await import("@/lib/payroll/thirteenth-month");
  const whole = { ...MAY_JOINER, date_commenced: "2020-01-01" };
  const due = thirteenthMonthFor(whole, 2026, SAL_ROWS);
  assert.equal(due.fraction, 1);
  const parts = grossComponentsForMonth(WITH_STM, whole.date_commenced, 13, true,
    null, null, null, due);
  assert.ok(!parts.some(p => p.bucket === "incomplete"), "nothing to explain");
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), thirteenthMonthBase(WITH_STM));
});

test("a caller that passes no entitlement is left as it was", async () => {
  // grossBreakdownForMonth is one: the yearly sheet scales its five columns
  // from the entitlement itself, because there is no column to put a named
  // line in. Both reconcile to the same gross; they differ only in how they
  // show it.
  const { grossComponentsForMonth, thirteenthMonthBase } = await import("@/lib/payroll/calc");
  const parts = grossComponentsForMonth(WITH_STM, MAY_JOINER.date_commenced, 13, true);
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), thirteenthMonthBase(WITH_STM));
});

test("a pastor carries the line too, now that ministry is pro-rated", async () => {
  // It used to be all or nothing on twelve months of service, so a pastor
  // short of the year was paid nothing and had no line to explain. Ministry
  // clears at three months and is pro-rated from there, so the same eight
  // months that pay a member of staff two thirds pay a pastor two thirds.
  const { grossComponentsForMonth } = await import("@/lib/payroll/calc");
  const { thirteenthMonthFor } = await import("@/lib/payroll/thirteenth-month");
  const pastor = { ...MAY_JOINER, payrollCategory: "PASTOR" };
  const due = thirteenthMonthFor(pastor, 2026, SAL_ROWS);
  assert.equal(due.entitled, true, "eight months clears the floor of three");
  assert.equal(due.fraction, 8 / 12);
  const parts = grossComponentsForMonth(WITH_STM, pastor.date_commenced, 13, true,
    null, null, null, due);
  const prorata = parts[parts.length - 1];
  assert.equal(prorata.label, "13th month pro-rated (8 of 12 months on the payroll)");
});

test("a salary that moved during the year is paid at the last month's rate", async () => {
  // From 2027 the averaging is gone, and with it the line that explained it
  // -- there is nothing left to explain. A bonus is a thirteenth payment of
  // the salary somebody is on.
  const { grossComponentsForMonth, thirteenthMonthBase } = await import("@/lib/payroll/calc");
  const { thirteenthMonthFor } = await import("@/lib/payroll/thirteenth-month");
  const rows = [
    { ...WITH_STM, base_salary: 1980, effective_from: "2027-01-01" },
    { ...WITH_STM, effective_from: "2027-11-01" },
  ];
  const whole = { ...MAY_JOINER, payrollCategory: "PASTOR", date_commenced: "2020-01-01" };
  const due = thirteenthMonthFor(whole, 2027, rows);
  assert.equal(due.fraction, 1, "a full year, so only the base is at issue");
  assert.equal(due.base, thirteenthMonthBase(WITH_STM),
    "November's rise is paid in full, not pulled down by the ten months before it");

  const parts = grossComponentsForMonth(WITH_STM, whole.date_commenced, 13, true,
    null, null, null, due);
  assert.ok(!parts.some(p => /^Averaged over/.test(p.label)),
    "and no averaging line, because nothing was averaged");
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), due.base,
    "the earnings add up to what is paid");
});

test("a payslip from the averaging years says the figure was averaged", async () => {
  // Both rules are live, so the line names the one it is under. Somebody
  // reading a 2025 payslip beside a 2026 one should not have to guess why
  // the same words would have meant two different sums.
  const { grossComponentsForMonth } = await import("@/lib/payroll/calc");
  const { thirteenthMonthFor } = await import("@/lib/payroll/thirteenth-month");
  const rows = [
    { ...WITH_STM, base_salary: 1980, effective_from: "2025-01-01" },
    { ...WITH_STM, effective_from: "2025-11-01" },
  ];
  const whole = { ...MAY_JOINER, payrollCategory: "PASTOR", date_commenced: "2020-01-01" };
  const due = thirteenthMonthFor(whole, 2025, rows);
  const parts = grossComponentsForMonth(WITH_STM, whole.date_commenced, 13, true,
    null, null, { year: 2025, effectiveFrom: "2025-11-01" }, due);
  const line = parts.find(p => /^Averaged over/.test(p.label));
  assert.ok(line, "a 2026 bonus that was averaged says so");
  assert.equal(round2(parts.reduce((t, p) => t + p.amount, 0)), due.base,
    "and the earnings still add up to what is paid");
});

// ── Which custom items earn a thirteenth payment ───────────────────────
//
// Being part of the gross does not answer it. A secondment allowance and a
// cost-of-living allowance are both wage for EPF and neither is paid a
// thirteenth time: they pay for an arrangement while it lasts. Wages owed for
// an earlier period are different — a thirteenth of the salary being corrected
// was owed too — so an item says which it is. Migration 282.

const DIFFERENCE = {
  label: "Salary Difference from 2024 and 2025", type: "allowance" as const,
  amount: 870, inGross: true, inThirteenth: true,
};
const COLA = {
  label: "COLA", type: "allowance" as const,
  amount: 450, inGross: true, inThirteenth: false,
};
const OUTSIDE = {
  label: "Education allowance", type: "allowance" as const,
  amount: 200, inGross: false, inThirteenth: false,
};

test("only the items marked as earning one join a 13th month", async () => {
  const { thirteenthMonthItems } = await import("@/lib/payroll/calc");
  const picked = thirteenthMonthItems([DIFFERENCE, COLA, OUTSIDE], 1);
  assert.deepEqual(picked.map(i => i.label), ["Salary Difference from 2024 and 2025"]);
});

test("an item outside the gross cannot earn one, however it is flagged", async () => {
  // Nothing earns a thirteenth of the wage without being part of the wage.
  // The database refuses the pair too; this is the same rule in the one place
  // that computes a figure from it.
  const { thirteenthMonthItems } = await import("@/lib/payroll/calc");
  assert.deepEqual(thirteenthMonthItems([{ ...OUTSIDE, inThirteenth: true }], 1), []);
});

test("a part-year joiner's bonus items are the same fraction as their bonus", async () => {
  const { thirteenthMonthItems } = await import("@/lib/payroll/calc");
  const [half] = thirteenthMonthItems([DIFFERENCE], 0.5);
  assert.equal(half.amount, 435);
  // And an item too small to survive the fraction is dropped rather than
  // printed as a zero line on a payslip.
  assert.deepEqual(thirteenthMonthItems([{ ...DIFFERENCE, amount: 0.001 }], 0.5), []);
});

test("a 13th month is paid on the items that earn one, and the statutory follows", async () => {
  // 3,930 of wage plus the 870 that was owed for earlier years. The COLA and
  // the education allowance are handed over unfiltered on purpose: calcLine
  // is the gate, so a caller that forgets cannot pay a bonus on them.
  const bonus = line({
    gross: 3930, is13thMonth: true,
    customItems: [DIFFERENCE, COLA, OUTSIDE],
  });
  assert.equal(bonus.gross, 4800, "the item is inside the gross, not added after it");
  assert.equal(bonus.customInGross, 870);
  assert.deepEqual(bonus.customItems.map(i => i.label), ["Salary Difference from 2024 and 2025"]);
  assert.equal(bonus.customAllowances, 0, "and not paid a second time on top");
  // EPF is worked out on the moved gross, which is the whole point of the
  // item being in it rather than beside it.
  const without = line({ gross: 3930, is13thMonth: true });
  assert.ok(bonus.epf.ee > without.epf.ee, "EPF follows the gross it is inside");
  // A 13th month carries EPF and PCB only — that rule is untouched.
  assert.equal(bonus.socso.ee, 0);
  assert.equal(bonus.eis.ee, 0);
});

test("an ordinary month still pays every item that applies to it", async () => {
  const ordinary = line({
    gross: 5990, month: 6,
    customItems: [DIFFERENCE, COLA, OUTSIDE],
  });
  // 5,990 + 870 + 450: the two in-gross items move the gross, the one outside
  // it is paid on top. This is the figure the church's own import carries.
  assert.equal(ordinary.gross, 7310);
  assert.equal(ordinary.customInGross, 1320);
  assert.equal(ordinary.customAllowances, 200);
  assert.equal(ordinary.customItems.length, 3, "nothing is filtered out of an ordinary month");
});

test("the flags survive the trip from an item row to the calculator", async () => {
  // They did not. The run page selected the columns it needed and left
  // in_gross out of them, so an item marked as part of the salary was paid
  // outside the gross in every run — no EPF on either side, no SOCSO, no EIS,
  // undeclared for PCB — while the sheet beside it showed the figure inside.
  // One mapping now, in lib/payroll/custom-items.
  const { toCalcItem } = await import("@/lib/payroll/custom-items");
  assert.deepEqual(
    toCalcItem({ label: "x", type: "allowance", amount: "870" as unknown as number,
                 in_gross: true, in_thirteenth: true }),
    { label: "x", type: "allowance", amount: 870, inGross: true, inThirteenth: true });
  // A finalised run stores the other spelling on its line, so a reprinted
  // payslip reads that one.
  assert.deepEqual(
    toCalcItem({ label: "x", type: "allowance", amount: 450, inGross: true, inThirteenth: false }),
    { label: "x", type: "allowance", amount: 450, inGross: true, inThirteenth: false });
  // Absent means no, which is what every item recorded before 280 and 282 is.
  const old = toCalcItem({ label: "x", type: "deduction", amount: 50 });
  assert.equal(old.inGross, false);
  assert.equal(old.inThirteenth, false);
});

test("a 13th month pays December's standing items, and an ordinary month its own", async () => {
  const { itemMonthsForRun } = await import("@/lib/payroll/custom-items");
  assert.deepEqual([...itemMonthsForRun(6)], [6]);
  // December, because the bonus is paid on December's salary — and 13 as well,
  // for anything keyed directly to the bonus.
  assert.deepEqual([...itemMonthsForRun(13)], [12, 13]);
});

test("an item that ends in December leaves the next year's bonus by itself", async () => {
  // Which is why "this year only" needs no second end date to keep in step.
  const { itemAppliesToMonth, itemMonthsForRun } = await import("@/lib/payroll/custom-items");
  const item = {
    year: 2026, month: 1, is_recurring: true,
    recur_until_year: 2026, recur_until_month: 12,
  };
  const paidIn = (year: number, month: number) =>
    itemMonthsForRun(month).some(m => itemAppliesToMonth(item, year, m));
  assert.equal(paidIn(2026, 1), true);
  assert.equal(paidIn(2026, 12), true);
  assert.equal(paidIn(2026, 13), true, "2026's bonus, because December pays it");
  assert.equal(paidIn(2027, 1), false);
  assert.equal(paidIn(2027, 13), false, "and 2027's bonus does not");
});

test("a one-off item applies to its own month and no other", async () => {
  const { itemAppliesToMonth } = await import("@/lib/payroll/custom-items");
  const once = {
    year: 2026, month: 3, is_recurring: false,
    recur_until_year: null, recur_until_month: null,
  };
  assert.equal(itemAppliesToMonth(once, 2026, 3), true);
  assert.equal(itemAppliesToMonth(once, 2026, 4), false);
  assert.equal(itemAppliesToMonth(once, 2027, 3), false);
});

test("an open-ended item runs until somebody stops it", async () => {
  const { itemAppliesToMonth } = await import("@/lib/payroll/custom-items");
  const open = {
    year: 2026, month: 5, is_recurring: true,
    recur_until_year: null, recur_until_month: null,
  };
  assert.equal(itemAppliesToMonth(open, 2026, 4), false, "not before it starts");
  assert.equal(itemAppliesToMonth(open, 2026, 5), true);
  assert.equal(itemAppliesToMonth(open, 2030, 1), true);
});

test("an item that runs to the 13th month is paid in it once, not twice", async () => {
  // A 13th month draws on two months: December, whose salary it is paid on,
  // and the 13th itself. An item running "until the 13th month" belongs to
  // both, and the sheet used to take the two lists and join them — so RM 870
  // of outstanding salary came out as RM 1,740 in the bonus, and the gross
  // with it. The run never had the fault, which is the argument for both
  // calling the same function.
  const { itemsForRun } = await import("@/lib/payroll/custom-items");
  const toThirteenth = {
    id: "a", amount: 870, in_gross: true, in_thirteenth: true,
    year: 2026, month: 1, is_recurring: true,
    recur_until_year: 2026, recur_until_month: 13,
  };
  const toDecember = { ...toThirteenth, id: "b", recur_until_month: 12 };

  assert.equal(itemsForRun([toThirteenth], 2026, 13).length, 1, "to the 13th: once");
  assert.equal(itemsForRun([toDecember], 2026, 13).length, 1, "to December: once");
  assert.equal(itemsForRun([toThirteenth, toDecember], 2026, 13).length, 2,
    "and two items are still two");
  // An ordinary month is unaffected either way.
  assert.equal(itemsForRun([toThirteenth, toDecember], 2026, 6).length, 2);
  assert.equal(itemsForRun([toThirteenth, toDecember], 2027, 13).length, 0, "and not next year");
});

test("the bonus adds a December item once, whatever its last month says", async () => {
  // The figure, not the count: 3,930 of wage and 870 of outstanding salary is
  // 4,800. It was 5,670.
  const { itemsForRun, toCalcItem } = await import("@/lib/payroll/custom-items");
  const { thirteenthMonthItems } = await import("@/lib/payroll/calc");
  const rows = [
    { id: "a", label: "Salary Difference from 2024 and 2025", type: "allowance" as const,
      amount: 870, in_gross: true, in_thirteenth: true,
      year: 2026, month: 1, is_recurring: true,
      recur_until_year: 2026, recur_until_month: 13 },
    { id: "b", label: "COLA", type: "allowance" as const,
      amount: 450, in_gross: true, in_thirteenth: false,
      year: 2026, month: 1, is_recurring: true,
      recur_until_year: 2026, recur_until_month: 12 },
  ];
  const forBonus = thirteenthMonthItems(itemsForRun(rows, 2026, 13).map(toCalcItem), 1);
  assert.deepEqual(forBonus.map(i => i.amount), [870]);

  const bonus = line({ gross: 3930, is13thMonth: true, customItems: forBonus });
  assert.equal(bonus.gross, 4800);
});

// ── Which PCB a month on the sheet shows ─────────────────────────────
//
// Three figures can claim a month and the order between them is the point.
// Until migration 283 none of them was loaded: the boxes were page state
// seeded from the standing figure, so a PCB typed on the sheet lasted until
// the page was refreshed — and the sheet is printed as the Employee Salary
// Statement, so two people could print the same employee and get different
// annual totals.

test("a month that has been run shows what was withheld, and is settled", async () => {
  const { pcbForMonth } = await import("@/lib/payroll/pcb");
  // Keyed 912, but the run withheld 850. The run is not a view about the
  // month, it is the month — and the statement must not contradict the
  // payslip issued for it.
  const p = pcbForMonth(6, 850, 912, 384);
  assert.equal(p.amount, 850);
  assert.equal(p.source, "run");
  assert.equal(p.locked, true);
});

test("a run that withheld nothing still settles the month", async () => {
  // Zero from a run is a figure, not an absence. Read as absent it would hand
  // a paid month back to the standing 384 and overstate the year.
  const { pcbForMonth } = await import("@/lib/payroll/pcb");
  const p = pcbForMonth(6, 0, 912, 384);
  assert.equal(p.amount, 0);
  assert.equal(p.source, "run");
  assert.equal(p.locked, true);
});

test("a keyed figure stands for a month not yet run", async () => {
  const { pcbForMonth } = await import("@/lib/payroll/pcb");
  const p = pcbForMonth(6, null, 912, 384);
  assert.equal(p.amount, 912);
  assert.equal(p.source, "keyed");
  assert.equal(p.locked, false);
});

test("keyed nothing is a decision; keyed nothing at all is not", async () => {
  const { pcbForMonth } = await import("@/lib/payroll/pcb");
  // "No PCB this month" — kept, and it overrides the standing figure.
  assert.equal(pcbForMonth(6, null, 0, 384).amount, 0);
  assert.equal(pcbForMonth(6, null, 0, 384).source, "keyed");
  // Nobody has said — the standing monthly figure fills in.
  assert.equal(pcbForMonth(6, null, null, 384).amount, 384);
  assert.equal(pcbForMonth(6, null, null, 384).source, "standing");
});

test("the 13th month is never seeded from the monthly figure", async () => {
  // A bonus is taxed on its own footing and is not the monthly deduction
  // repeated. The old sheet left it blank on purpose and this keeps that.
  const { pcbForMonth } = await import("@/lib/payroll/pcb");
  const p = pcbForMonth(13, null, null, 384);
  assert.equal(p.amount, 0);
  assert.equal(p.source, "none");
  // It takes a keyed figure, and a run still settles it.
  assert.equal(pcbForMonth(13, null, 912, 384).amount, 912);
  assert.equal(pcbForMonth(13, 900, 912, 384).amount, 900);
});

test("every figure says where it came from", async () => {
  // The cell's tooltip is the only place somebody learns whether the number
  // in front of them was withheld, expected, or merely assumed.
  const { pcbForMonth } = await import("@/lib/payroll/pcb");
  for (const p of [
    pcbForMonth(6, 850, null, 384),
    pcbForMonth(6, null, 912, 384),
    pcbForMonth(6, null, null, 384),
    pcbForMonth(13, null, null, 384),
  ]) {
    assert.ok(p.reason.length > 20, `thin reason: ${p.reason}`);
  }
});

test("the thirteen figures the statement is drawn from", async () => {
  const { pcbArrayFor } = await import("@/lib/payroll/pcb");
  // January and February run, the 13th month keyed, the rest standing.
  const arr = pcbArrayFor({ 1: 384, 2: 400 }, { 13: 912 }, 384);
  assert.equal(arr.length, 13);
  assert.equal(arr[0], 384);
  assert.equal(arr[1], 400);
  assert.equal(arr[5], 384, "a month nobody has touched");
  assert.equal(arr[12], 912, "index 12 is the bonus");
  // The annual total the statement prints.
  assert.equal(arr.reduce((t, n) => t + n, 0), 384 * 11 + 400 + 912);
});
