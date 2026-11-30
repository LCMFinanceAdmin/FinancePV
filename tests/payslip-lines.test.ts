// The one sum anybody reading a payslip actually checks.
//
// Earnings add up to the gross, and gross less deductions plus allowances is
// the net. Both have been wrong on the on-screen slip at different times —
// once because an in-gross allowance was listed twice, once because unpaid
// leave was not listed at all — and each time only on that copy, because
// three renderers each worked the lines out for themselves.
import test from "node:test";
import assert from "node:assert/strict";
import { payslipParts, payslipDept } from "@/lib/payroll/payslip-lines";
import type { CalcLine } from "@/lib/payroll/calc";
import type { PayrollEmployee, PayrollSalary } from "@/lib/types";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A month, shaped as calcLine returns one, with the pieces a slip reads. */
function month(over: Partial<CalcLine> = {}): CalcLine {
  const base = {
    gross: 5000,
    epf: { ee: 550, er: 650 },
    socso: { ee: 24.75, er: 86.65 },
    eis: { ee: 9.9, er: 9.9 },
    skbbk: 0,
    pcb: 120,
    eplDeduction: 0,
    ptptnDeduction: 0,
    customDeductions: 0,
    customAllowances: 0,
    netAdjustment: 0,
    unpaidLeave: { days: 0, amount: 0, dayRate: 0 },
    customItems: [] as CalcLine["customItems"],
    adjustments: [] as CalcLine["adjustments"],
    net: 0,
  };
  const line = { ...base, ...over } as CalcLine;
  // net exactly as calc.ts builds it, so the identity under test is the real
  // one and not one invented to agree with the function.
  line.net = round2(
    line.gross - line.epf.ee - line.socso.ee - line.skbbk - line.eis.ee
    - line.pcb - line.eplDeduction - line.ptptnDeduction
    - line.customDeductions + line.customAllowances
    + line.netAdjustment - line.unpaidLeave.amount);
  return line;
}

const EMP = { date_commenced: "2020-01-01", increment_month_override: null } as
  Pick<PayrollEmployee, "date_commenced" | "increment_month_override">;

/** No salary history: the gross stands alone and there is nothing to split. */
const noSalary = (line: CalcLine) =>
  payslipParts({ emp: EMP, salary: null as PayrollSalary | null, line, monthNum: 6, year: 2026 });

const balances = (line: CalcLine) => {
  const p = noSalary(line);
  return round2(line.gross - p.totalDeductions + p.totalAllowances);
};

test("gross less deductions plus allowances is the net", () => {
  assert.equal(balances(month()), month().net);
});

test("it still balances with a loan, PTPTN and a net adjustment", () => {
  const l = month({ eplDeduction: 300, ptptnDeduction: 80, netAdjustment: 45 });
  assert.equal(balances(l), l.net);
});

test("it balances with unpaid leave, which the modal used to leave out", () => {
  // The defect: unpaid leave comes out of the pay, so a slip that does not
  // list it shows a net smaller than its own arithmetic gives.
  const l = month({ unpaidLeave: { days: 2, amount: 333.33, dayRate: 166.67 } });
  assert.equal(balances(l), l.net);
  const p = noSalary(l);
  assert.ok(p.deductions.some(d => d.label === "Unpaid leave (2 days)"),
    "the row says how many days, because the figure alone cannot be checked");
});

test("one day of unpaid leave is not pluralised", () => {
  const l = month({ unpaidLeave: { days: 1, amount: 166.67, dayRate: 166.67 } });
  assert.ok(noSalary(l).deductions.some(d => d.label === "Unpaid leave (1 day)"));
});

test("an allowance outside the gross is paid on top, and listed there", () => {
  const l = month({
    customAllowances: 150,
    customItems: [{ label: "Phone", type: "allowance", amount: 150, inGross: false }] as CalcLine["customItems"],
  });
  const p = noSalary(l);
  assert.deepEqual(p.allowances, [{ label: "Phone", amount: 150 }]);
  assert.equal(p.totalAllowances, 150);
  assert.equal(balances(l), l.net);
});

test("an allowance inside the gross is not paid on top of itself", () => {
  // The fault the modal carried: an item marked as part of the salary is
  // already inside line.gross. Listed under allowances as well, it reads as
  // being paid twice and the slip stops adding up.
  const l = month({
    customItems: [{ label: "Back pay", type: "allowance", amount: 400, inGross: true }] as CalcLine["customItems"],
  });
  const p = noSalary(l);
  assert.deepEqual(p.allowances, []);
  assert.equal(p.totalAllowances, 0);
  assert.equal(balances(l), l.net);
});

test("a deduction inside the gross is not withheld twice", () => {
  // customDeductions counts only the items outside the gross (calc.ts), so a
  // deduction inside it must not appear in the deduction column either.
  const l = month({
    customItems: [{ label: "Overpayment", type: "deduction", amount: 200, inGross: true }] as CalcLine["customItems"],
  });
  const p = noSalary(l);
  assert.ok(!p.deductions.some(d => d.label === "Overpayment"));
  assert.equal(balances(l), l.net);
});

test("SKBBK and PCB appear only when there is one", () => {
  const without = noSalary(month({ pcb: 0 }));
  assert.ok(!without.deductions.some(d => d.label.startsWith("PCB")));
  assert.ok(!without.deductions.some(d => d.label.startsWith("SKBBK")));
  const with60 = noSalary(month({ skbbk: 27.95 }));
  assert.ok(with60.deductions.some(d => d.label === "SKBBK (Lindung 24)"));
});

test("with no salary history the gross is the only earning", () => {
  const p = noSalary(month());
  assert.deepEqual(p.earnings, [{ label: "Basic Salary", amount: 5000 }]);
});

test("the department line names the church for a pastor and the desk otherwise", () => {
  assert.equal(
    payslipDept({ posting_type: "CHURCH", designation: "PASTOR", church_name: "Permai Lutheran Church", department: null } as never),
    "PASTOR - PERMAI LUTHERAN CHURCH");
  assert.equal(
    payslipDept({ posting_type: "OFFICE", designation: "Finance", church_name: null, department: "Education Desk" } as never),
    "Education Desk");
});
