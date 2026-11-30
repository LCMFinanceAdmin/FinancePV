// The employee copy of the yearly statement.
//
// The property worth testing is not the arithmetic — there is none. It is
// that there is none: every figure on the monthly table comes off the stored
// line untouched, so the copy a pastor downloads cannot disagree with the one
// Finance prints. The figures below are deliberately not self-consistent (the
// net does not equal gross less the deductions) for exactly that reason: if
// anything in here recomputed a column, the test would notice.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildYearSheet, calcLineFromStored, salaryInForceOn, yearsWithStatement,
  type StoredLine, type StoredRun,
} from "@/lib/payroll/sheet-from-lines";
import type { PayrollSalary } from "@/lib/types";

const line = (over: Partial<StoredLine> = {}): StoredLine => ({
  run_id: "r1",
  gross: 3800, pcb: 12.35,
  epf_ee: 418, epf_er: 608,
  socso_ee: 19.75, socso_er: 69.05,
  eis_ee: 7.9, eis_er: 7.9,
  skbbk: 1.25,
  epl: 150, ptptn: 120,
  net: 1234.56, total_lcm: 9999.99,
  unpaid_days: 2, unpaid_amount: 253,
  custom_items: [], adjustments: [],
  ...over,
});

const run = (id: string, year: number, month: number, status = "FINALIZED"): StoredRun =>
  ({ id, year, month, status });

const salary = (effective_from: string): PayrollSalary => ({
  id: effective_from, employee_id: "e1", effective_from,
  base_salary: 1750, increment_carried: 360, increment_current: 90,
  experience_bonus: 300, family_allowance: 300, stm_allowance: 0,
  qualification_code: null, special_arrangement: null,
} as unknown as PayrollSalary);

const emp = { date_commenced: "2022-04-01", increment_month_override: null };

// ── nothing is recomputed ─────────────────────────────────────────────────

test("every figure the sheet prints comes off the line untouched", () => {
  const l = calcLineFromStored(line());
  assert.equal(l.gross, 3800);
  assert.equal(l.pcb, 12.35);
  assert.equal(l.epf.ee, 418);
  assert.equal(l.epf.er, 608);
  assert.equal(l.socso.ee, 19.75);
  assert.equal(l.socso.er, 69.05);
  assert.equal(l.eis.ee, 7.9);
  assert.equal(l.eis.er, 7.9);
  assert.equal(l.skbbk, 1.25);
  assert.equal(l.eplDeduction, 150);
  assert.equal(l.ptptnDeduction, 120);
  // Deliberately not gross less the deductions. If this came out "correct"
  // something recomputed it, which is the one thing this must never do.
  assert.equal(l.net, 1234.56);
  assert.equal(l.totalLcmPayment, 9999.99);
});

test("a column that predates its own migration reads as zero, not as a guess", () => {
  const l = calcLineFromStored(line({ skbbk: null, ptptn: null, total_lcm: null }));
  assert.equal(l.skbbk, 0);
  assert.equal(l.ptptnDeduction, 0);
  assert.equal(l.totalLcmPayment, 0);
});

test("numeric strings from the driver are numbers by the time the sheet sees them", () => {
  const l = calcLineFromStored(line({ gross: "3800.00", epf_ee: "418.00" }));
  assert.equal(l.gross, 3800);
  assert.equal(l.epf.ee, 418);
});

test("the unpaid day rate is derived from what was paid, and never divides by zero", () => {
  assert.equal(calcLineFromStored(line()).unpaidLeave.dayRate, 126.5);
  const none = calcLineFromStored(line({ unpaid_days: 0, unpaid_amount: 0 }));
  assert.equal(none.unpaidLeave.dayRate, 0);
  assert.ok(Number.isFinite(none.unpaidLeave.dayRate));
});

test("custom items are split the way the payslip splits them", () => {
  const l = calcLineFromStored(line({
    custom_items: [
      { label: "COLA", type: "allowance", amount: 100, inGross: false, inThirteenth: false },
      { label: "Back pay", type: "allowance", amount: 50, inGross: true, inThirteenth: false },
      { label: "Phone", type: "deduction", amount: 30, inGross: false, inThirteenth: false },
    ],
  }));
  assert.equal(l.customAllowances, 100, "out of gross only");
  assert.equal(l.customDeductions, 30);
  assert.equal(l.customInGross, 50);
  assert.equal(l.customItems.length, 3);
});

test("rubbish in the json column does not take the statement down", () => {
  const l = calcLineFromStored(line({ custom_items: "not an array", adjustments: 42 }));
  assert.deepEqual(l.customItems, []);
  assert.deepEqual(l.adjustments, []);
  assert.equal(l.hasAdjustments, false);
});

// ── which years are on offer ──────────────────────────────────────────────

test("a year counts only when a finalised run in it paid this person", () => {
  const runs = [run("r1", 2026, 1), run("r2", 2025, 12), run("r3", 2024, 6, "DRAFT")];
  const lines = [line({ run_id: "r1" }), line({ run_id: "r2" }), line({ run_id: "r3" })];
  assert.deepEqual(yearsWithStatement(runs, lines), [2026, 2025], "newest first, no draft");
});

test("a finalised run somebody was not on does not give them a statement", () => {
  const runs = [run("r1", 2026, 1)];
  assert.deepEqual(yearsWithStatement(runs, []), []);
});

// ── the year itself ───────────────────────────────────────────────────────

test("a year with nothing finalised yields no statement at all", () => {
  const sheet = buildYearSheet({
    emp, salaries: [salary("2022-04-01")], lines: [], runs: [run("r1", 2026, 1)], year: 2026,
  });
  assert.equal(sheet, null);
});

test("a part year fills the months that were paid and leaves the rest blank", () => {
  const runs = [run("rA", 2026, 3), run("rB", 2026, 4)];
  const lines = [line({ run_id: "rA", gross: 1000 }), line({ run_id: "rB", gross: 2000 })];
  const sheet = buildYearSheet({ emp, salaries: [salary("2022-04-01")], lines, runs, year: 2026 })!;
  assert.deepEqual(sheet.monthsPaid, [3, 4]);
  assert.equal(sheet.monthLines[2].gross, 1000);
  assert.equal(sheet.monthLines[3].gross, 2000);
  assert.equal(sheet.monthLines[0].gross, 0, "January was never paid");
  assert.equal(sheet.grossParts[0], null, "and has no make-up block");
  assert.ok(sheet.grossParts[2], "March does");
});

test("the thirteenth month is carried separately from the twelve", () => {
  const runs = [run("rA", 2026, 12), run("rT", 2026, 13)];
  const lines = [line({ run_id: "rA", gross: 3800 }), line({ run_id: "rT", gross: 3100 })];
  const sheet = buildYearSheet({ emp, salaries: [salary("2022-04-01")], lines, runs, year: 2026 })!;
  assert.equal(sheet.monthLines.length, 12);
  assert.equal(sheet.thirteenth?.gross, 3100);
  assert.equal(sheet.pcbArr.length, 13);
});

test("a draft run is not a statement, however complete it looks", () => {
  const runs = [run("rA", 2026, 1, "DRAFT")];
  const lines = [line({ run_id: "rA" })];
  assert.equal(buildYearSheet({ emp, salaries: [salary("2022-04-01")], lines, runs, year: 2026 }), null);
});

test("the make-up block uses the salary in force that month, not today", () => {
  const salaries = [salary("2022-04-01"), salary("2026-08-01")];
  const sheet = buildYearSheet({
    emp, salaries,
    lines: [line({ run_id: "rA" })], runs: [run("rA", 2026, 3)], year: 2026,
  })!;
  assert.equal(sheet.salary.effective_from, "2026-08-01", "the year closes on the later row");
  assert.ok(sheet.grossParts[2], "March still has a block");
});

// ── the salary in force ───────────────────────────────────────────────────

test("in force means the latest row at or before the date", () => {
  const salaries = [salary("2022-04-01"), salary("2024-01-01"), salary("2026-08-01")];
  assert.equal(salaryInForceOn(salaries, new Date(2025, 5, 1))?.effective_from, "2024-01-01");
  assert.equal(salaryInForceOn(salaries, new Date(2026, 11, 31))?.effective_from, "2026-08-01");
});

test("a date before every row falls back to the earliest rather than to nothing", () => {
  const salaries = [salary("2024-01-01"), salary("2026-08-01")];
  assert.equal(salaryInForceOn(salaries, new Date(2020, 0, 1))?.effective_from, "2024-01-01");
});

test("no salary history at all is null, not a crash", () => {
  assert.equal(salaryInForceOn([], new Date()), null);
});
