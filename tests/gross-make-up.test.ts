import test from "node:test";
import assert from "node:assert/strict";
import { makeUpRows, otherInGrossByMonth, type MakeUpRow } from "@/lib/payroll/gross-make-up";
import type { GrossBreakdown } from "@/lib/payroll/calc";

/** A month's gross, in the parts the sheet shows. */
const g = (o: Partial<GrossBreakdown> = {}): GrossBreakdown => {
  const p = { basic: 2150, carried: 630, current: 90, experience: 180, allowances: 0, ...o };
  return { ...p, gross: p.basic + p.carried + p.current + p.experience + p.allowances };
};

const year = (b: GrossBreakdown) => Array.from({ length: 12 }, () => ({ ...b }));
const labels = (rows: MakeUpRow[]) => rows.map(r => r.label);
const find = (rows: MakeUpRow[], label: string) => rows.find(r => r.label === label);

test("the increment is the last figure, and the one before it is named", () => {
  const rows = makeUpRows({ parts: year(g()), year: 2027, startedIn: 2019 });
  assert.deepEqual(labels(rows), [
    "Starting Base Salary",
    "Increment accumulated (since 2019)",
    "Experience",
    "Allowances",
    "Gross 2026",
    "Increment 2027",
    "Gross 2027",
  ]);
});

test("the two sums are the parts above them", () => {
  const rows = makeUpRows({ parts: year(g()), year: 2027, startedIn: 2019 });
  // 2,150 + 630 + 180 = 2,960, and the 90 takes it to 3,050.
  assert.equal(find(rows, "Gross 2026")?.value, 2960);
  assert.equal(find(rows, "Gross 2027")?.value, 3050);
});

test("with no increment this year there is nothing to step from", () => {
  const rows = makeUpRows({ parts: year(g({ current: 0 })), year: 2027, startedIn: 2019 });
  // The subtotal would be the same figure as the total, and the same number
  // twice in bold reads as a mistake rather than as "nothing changed".
  assert.equal(find(rows, "Gross 2026"), undefined);
  assert.equal(find(rows, "Gross 2027")?.value, 2960);
  assert.equal(find(rows, "Increment 2027")?.value, 0);
});

test("a salary that moved this year is not last year's gross", () => {
  // Basic revised in July. Every part is shown as it stands in December, so
  // the sum of the four is a figure nobody was ever paid in 2026.
  const parts = [...Array.from({ length: 6 }, () => g()), ...Array.from({ length: 6 }, () => g({ basic: 2400 }))];
  const rows = makeUpRows({ parts, year: 2027, startedIn: 2019 });
  assert.equal(find(rows, "Gross 2026"), undefined);
  assert.equal(find(rows, "Gross before Increment 2027")?.value, 3210);
  assert.equal(find(rows, "Starting Base Salary")?.changedIn, 7);
});

test("somebody who commenced this year has no last year to name", () => {
  const rows = makeUpRows({ parts: year(g()), year: 2027, startedIn: 2027 });
  assert.equal(find(rows, "Gross 2026"), undefined);
  assert.ok(find(rows, "Gross before Increment 2027"));
});

test("an in-gross custom item is part of the make-up", () => {
  // Without this the block silently stopped adding up to the Gross column
  // for anybody carrying one — the item is in the gross, and the salary
  // record it is read from knows nothing about it.
  const other = Array.from({ length: 12 }, () => 250);
  const rows = makeUpRows({ parts: year(g()), other, year: 2027, startedIn: 2019 });
  assert.equal(find(rows, "Other income")?.value, 250);
  assert.equal(find(rows, "Gross 2026")?.value, 3210);
  assert.equal(find(rows, "Gross 2027")?.value, 3300);
});

test("no row where there is no other income", () => {
  const rows = makeUpRows({ parts: year(g()), other: Array(12).fill(0), year: 2027, startedIn: 2019 });
  assert.equal(find(rows, "Other income"), undefined);
});

test("an item that arrived mid-year is dated like any other part", () => {
  const other = [0, 0, 0, 250, 250, 250, 250, 250, 250, 250, 250, 250];
  const rows = makeUpRows({ parts: year(g()), other, year: 2027, startedIn: 2019 });
  assert.equal(find(rows, "Other income")?.changedIn, 4);
});

test("months nobody was paid for are not a change", () => {
  const parts = [null, null, ...Array.from({ length: 10 }, () => g())];
  const other = [0, 0, ...Array.from({ length: 10 }, () => 250)];
  const rows = makeUpRows({ parts, other, year: 2027, startedIn: 2019 });
  // Starting in March is not a rise in March.
  assert.equal(find(rows, "Other income")?.changedIn, null);
});

test("nobody paid at all, no block", () => {
  assert.deepEqual(makeUpRows({ parts: [null, null], year: 2027, startedIn: 2019 }), []);
});

test("only the items marked as part of the gross are counted", () => {
  const byMonth = {
    1: [
      { type: "allowance" as const, amount: 250, in_gross: true },
      { type: "allowance" as const, amount: 100, in_gross: false },
      { type: "deduction" as const, amount: 50, in_gross: true },
    ],
    13: [{ type: "allowance" as const, amount: 999, in_gross: true }],
  };
  const out = otherInGrossByMonth(byMonth);
  // 250 less the 50 deducted. The 100 is outside the gross, and the 13th
  // month is not one of the twelve.
  assert.equal(out[0], 200);
  assert.equal(out.length, 12);
  assert.equal(out[11], 0);
});
