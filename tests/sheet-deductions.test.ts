// The block beside "how the gross is made up", on both renderings of the
// statement. These tests are the reason it is one function: the printed
// sheet is what the office keeps and the PDF is what the employee holds,
// and the invariant worth defending is that the two cannot disagree.

import test from "node:test";
import assert from "node:assert/strict";
import { deductionRows } from "@/lib/payroll/sheet-deductions";
import type { CalcLine } from "@/lib/payroll/calc";
import type { PayrollEmployeeCustomItem } from "@/lib/types";

const zero = { employee: 0, employer: 0 };

function line(over: Partial<CalcLine> = {}): CalcLine {
  return {
    gross: 3000, pcb: 0, epf: zero, eis: zero, socso: zero, skbbk: 0,
    totalContrib: zero, eplDeduction: 0, ptptnDeduction: 0,
    unpaidLeave: { days: 0, amount: 0, dayRate: 0 },
    net: 3000, totalLcmPayment: 3000,
    customAllowances: 0, customDeductions: 0, customItems: [],
    ...over,
  } as CalcLine;
}

function item(label: string, type: "allowance" | "deduction", amount: number, inGross: boolean) {
  return {
    id: label, employee_id: "e", year: 2026, month: 1, label, type, amount,
    in_gross: inGross, in_thirteenth: false, is_recurring: true,
    recur_until_year: null, recur_until_month: null, created_by: null, created_at: "",
  } as PayrollEmployeeCustomItem;
}

test("a sheet with nothing to explain gets no block", () => {
  const rows = deductionRows({
    lines: [line(), line()], customItemsByMonth: {}, customCols: [],
  });
  assert.equal(rows.length, 0);
});

test("the annual figure is the sum over every line, the thirteenth included", () => {
  // Twelve months and a bonus: whatever the table's ANNUAL row adds up is
  // what this block must say, or the two disagree on the same page.
  const lines = Array.from({ length: 13 }, () => line({ eplDeduction: 280 }));
  const [epl] = deductionRows({ lines, customItemsByMonth: {}, customCols: [] });
  assert.equal(epl.annual, 3640);
  assert.equal(epl.give, false);
  assert.equal(epl.note, "RM 280.00 \u00d7 13");
});

test("a figure that moved is counted in months, not quoted as one amount", () => {
  const lines = [line({ ptptnDeduction: 100 }), line({ ptptnDeduction: 150 }), line()];
  const [p] = deductionRows({ lines, customItemsByMonth: {}, customCols: [] });
  assert.equal(p.annual, 250);
  assert.equal(p.note, "2 months", "two different amounts cannot be quoted as one");
});

test("unpaid leave is said in days, which is the question asked about it", () => {
  const lines = [line({ unpaidLeave: { days: 14, amount: 1404.67, dayRate: 100.33 } }), line()];
  const [u] = deductionRows({ lines, customItemsByMonth: {}, customCols: [] });
  assert.equal(u.label, "Unpaid leave");
  assert.equal(u.note, "14 days");
  assert.equal(u.annual, 1404.67);
});

test("one day is a day, not 1 days", () => {
  const lines = [line({ unpaidLeave: { days: 1, amount: 100, dayRate: 100 } })];
  const [u] = deductionRows({ lines, customItemsByMonth: {}, customCols: [] });
  assert.equal(u.note, "1 day");
});

test("an allowance is given and a custom deduction is taken", () => {
  const lines = [
    line({ customItems: [
      { label: "COLA", type: "allowance", amount: 180, inGross: true, inThirteenth: false },
      { label: "Welfare", type: "deduction", amount: 25, inGross: false, inThirteenth: false },
    ] as CalcLine["customItems"] }),
  ];
  const rows = deductionRows({
    lines,
    customItemsByMonth: { 1: [item("COLA", "allowance", 180, true), item("Welfare", "deduction", 25, false)] },
    customCols: [{ label: "COLA", type: "allowance" }, { label: "Welfare", type: "deduction" }],
  });
  assert.deepEqual(rows.map(r => [r.label, r.give, r.annual]),
    [["COLA", true, 180], ["Welfare", false, 25]]);
});

test("an item already inside the gross says so", () => {
  // The one error this block could make that nobody would catch by reading
  // it: an allowance counted in the gross above and presented here as
  // something on top of it.
  const lines = [line({ customItems: [
    { label: "COLA", type: "allowance", amount: 180, inGross: true, inThirteenth: false },
  ] as CalcLine["customItems"] })];
  const [cola] = deductionRows({
    lines,
    customItemsByMonth: { 1: [item("COLA", "allowance", 180, true)] },
    customCols: [{ label: "COLA", type: "allowance" }],
  });
  assert.equal(cola.inGross, true);
});

test("an allowance paid on top of the gross does not claim to be in it", () => {
  const lines = [line({ customItems: [
    { label: "Phone", type: "allowance", amount: 50, inGross: false, inThirteenth: false },
  ] as CalcLine["customItems"] })];
  const [phone] = deductionRows({
    lines,
    customItemsByMonth: { 1: [item("Phone", "allowance", 50, false)] },
    customCols: [{ label: "Phone", type: "allowance" }],
  });
  assert.equal(phone.inGross, false);
});

test("a column that came to nothing is left out rather than printed as zero", () => {
  const rows = deductionRows({
    lines: [line()], customItemsByMonth: {},
    customCols: [{ label: "Bonus", type: "allowance" }],
  });
  assert.equal(rows.length, 0);
});

test("two items of the same name on one line are added, not read as one", () => {
  // A top-up keyed as a second row of the same name. Reading only the first
  // is how a sheet comes to show half of what was paid.
  const lines = [line({ customItems: [
    { label: "COLA", type: "allowance", amount: 100, inGross: false, inThirteenth: false },
    { label: "COLA", type: "allowance", amount: 80, inGross: false, inThirteenth: false },
  ] as CalcLine["customItems"] })];
  const [cola] = deductionRows({
    lines, customItemsByMonth: {},
    customCols: [{ label: "COLA", type: "allowance" }],
  });
  assert.equal(cola.annual, 180);
});

test("rows keep the order the table draws its columns in", () => {
  const lines = [line({
    eplDeduction: 10, ptptnDeduction: 20,
    unpaidLeave: { days: 1, amount: 30, dayRate: 30 },
    customItems: [{ label: "COLA", type: "allowance", amount: 40, inGross: false, inThirteenth: false }] as CalcLine["customItems"],
  })];
  const rows = deductionRows({
    lines, customItemsByMonth: {}, customCols: [{ label: "COLA", type: "allowance" }],
  });
  assert.deepEqual(rows.map(r => r.key), ["epl", "ptptn", "unpaid", "COLA|allowance"]);
});
