// Form EA.
//
// An employee files a tax return from this, so the figures on it have to be
// the figures that were paid and remitted -- not recomputed, not estimated,
// and never invented where the record is silent. The fixtures below are
// deliberately not self-consistent (the PCB bears no relation to the gross)
// so that anything recalculating a line would fail here.
import test from "node:test";
import assert from "node:assert/strict";
import { buildEaForm, eaYears } from "@/lib/payroll/ea-form";
import type { StoredLine, StoredRun } from "@/lib/payroll/sheet-from-lines";

const line = (over: Partial<StoredLine> = {}): StoredLine => ({
  run_id: "r1",
  gross: 4650, pcb: 69,
  epf_ee: 513, epf_er: 746,
  socso_ee: 23.25, socso_er: 81.35,
  eis_ee: 9.3, eis_er: 9.3,
  skbbk: 0, epl: 0, ptptn: 0,
  net: 1111.11, total_lcm: 2222.22,
  unpaid_days: 0, unpaid_amount: 0,
  custom_items: [], adjustments: [],
  ...over,
});
const run = (id: string, year: number, month: number, status = "FINALIZED"): StoredRun =>
  ({ id, year, month, status });

const employer = { name: "Lutheran Church in Malaysia", employer_tax_ref: "E0", address: "A" };
const employee = {
  full_name: "SOMEBODY", emp_no: "EMP-001", designation: "Pastor",
  ic_no: "123", tin: "SG1", epf_no: "E1", socso_no: "S1",
  children_under_18: 0, children_in_college: 0,
  date_commenced: "2020-01-01", resigned_date: null,
};
const build = (over: Record<string, unknown> = {}) => buildEaForm({
  year: 2026, employer, employee,
  lines: [line()], runs: [run("r1", 2026, 1)],
  ...over,
} as Parameters<typeof buildEaForm>[0]);

// ── the figures are the ones that were paid ───────────────────────────────

test("salary, tax and contributions come off the finalised lines untouched", () => {
  const lines = [line({ run_id: "a" }), line({ run_id: "b" })];
  const runs = [run("a", 2026, 1), run("b", 2026, 2)];
  const f = build({ lines, runs })!;
  assert.equal(f.grossSalary, 9300, "two months of 4,650");
  assert.equal(f.mtdRemitted, 138, "two months of 69");
  assert.equal(f.epfEmployee, 1026);
  assert.equal(f.socsoEmployee, 46.5);
  assert.equal(f.eisEmployee, 18.6);
  assert.deepEqual(f.monthsCovered, [1, 2]);
});

test("unpaid leave is taken off the salary, because it was never earned", () => {
  const f = build({ lines: [line({ unpaid_days: 2, unpaid_amount: 310 })] })!;
  assert.equal(f.grossSalary, 4340, "4,650 less the 310 not worked");
  assert.equal(f.unpaidLeave, 310);
});

test("the thirteenth month is a bonus and has its own line", () => {
  const lines = [line({ run_id: "a" }), line({ run_id: "t", gross: 3100, pcb: 40 })];
  const runs = [run("a", 2026, 1), run("t", 2026, 13)];
  const f = build({ lines, runs })!;
  assert.equal(f.grossSalary, 4650, "the bonus is NOT in the salary line");
  assert.equal(f.bonus, 3100);
  assert.equal(f.mtdRemitted, 109, "but its tax is still remitted tax");
  assert.deepEqual(f.monthsCovered, [1], "and it is not a month of the year");
});

test("an allowance paid outside the gross is its own line, not folded in", () => {
  const f = build({ lines: [line({ custom_items: [
    { label: "COLA", type: "allowance", amount: 100, inGross: false, inThirteenth: false },
    { label: "Back pay", type: "allowance", amount: 50, inGross: true, inThirteenth: false },
  ] })] })!;
  assert.equal(f.otherAllowances, 100, "the out-of-gross one");
  assert.equal(f.grossSalary, 4650, "the in-gross one is already inside the gross");
  assert.equal(f.totalIncome, 4750);
});

test("the total is what the form adds up", () => {
  const lines = [line({ run_id: "a" }), line({ run_id: "t", gross: 3100 })];
  const f = build({ lines, runs: [run("a", 2026, 1), run("t", 2026, 13)] })!;
  assert.equal(f.totalIncome, f.grossSalary + f.bonus + f.otherAllowances);
});

// ── what does not reach the form ──────────────────────────────────────────

test("a draft run is not reported, however complete it looks", () => {
  assert.equal(build({ runs: [run("r1", 2026, 1, "DRAFT")] }), null);
});

test("a year with nothing finalised yields no form rather than a form of zeroes", () => {
  // A Form EA stating no income is a false statement, not a blank one.
  assert.equal(build({ lines: [], runs: [] }), null);
});

test("another year's run does not leak into this one", () => {
  assert.equal(build({ runs: [run("r1", 2025, 1)] }), null);
});

// ── the particulars ───────────────────────────────────────────────────────

test("both kinds of child count towards the relief figure", () => {
  const f = build({ employee: { ...employee, children_under_18: 2, children_in_college: 1 } })!;
  assert.equal(f.children, 3);
});

test("a part year is stated, a whole one is not", () => {
  assert.equal(build()!.partial, null, "commenced years before, still here");
  const joined = build({ employee: { ...employee, date_commenced: "2026-04-01" } })!;
  assert.equal(joined.partial?.commenced, "2026-04-01");
  assert.equal(joined.partial?.ceased, null);
  const left = build({ employee: { ...employee, resigned_date: "2026-09-30" } })!;
  assert.equal(left.partial?.ceased, "2026-09-30");
});

test("a field the record does not hold is named, not guessed", () => {
  const f = build({ employee: { ...employee, tin: null, epf_no: "", socso_no: null } })!;
  assert.ok(f.missing.some(m => /TIN/.test(m)));
  assert.ok(f.missing.some(m => /EPF/.test(m)));
  assert.ok(f.missing.some(m => /SOCSO/.test(m)));
  assert.ok(!f.missing.some(m => /designation/i.test(m)), "that one IS on record");
});

test("a complete record reports nothing missing", () => {
  assert.deepEqual(build()!.missing, []);
});

test("missing employer details are flagged too -- the form is the employer's", () => {
  const f = build({ employer: { name: "LCM", employer_tax_ref: null, address: null } })!;
  assert.ok(f.missing.some(m => /Employer tax reference/.test(m)));
  assert.ok(f.missing.some(m => /Employer address/.test(m)));
});

// ── which years are on offer ──────────────────────────────────────────────

test("a year counts only when a finalised run in it paid this person", () => {
  const runs = [run("a", 2026, 1), run("b", 2025, 12), run("c", 2024, 6, "DRAFT")];
  const lines = [line({ run_id: "a" }), line({ run_id: "b" }), line({ run_id: "c" })];
  assert.deepEqual(eaYears(runs, lines), [2026, 2025]);
});

test("a finalised run somebody was not on gives them no form", () => {
  assert.deepEqual(eaYears([run("a", 2026, 1)], []), []);
});
