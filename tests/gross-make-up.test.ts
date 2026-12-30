import test from "node:test";
import assert from "node:assert/strict";
import { makeUpRows, otherInGrossByMonth, otherInGrossForYear, type MakeUpRow } from "@/lib/payroll/gross-make-up";
import type { GrossBreakdown } from "@/lib/payroll/calc";
import { readFileSync } from "node:fs";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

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

test("an in-gross custom item is named without being counted twice", () => {
  // The item is in the gross, and grossPartsFor has ALREADY put it inside
  // `allowances` so the parts add up to the Gross column. This fixture says
  // so: allowances 400 is 150 of salary plus the 250 item.
  //
  // This test used to pass `allowances: 0` and expect the item to be added
  // on top, which is what the block did and what made it wrong: the block
  // and the Gross column beside it disagreed by the whole of the item.
  const other = Array.from({ length: 12 }, () => 250);
  const rows = makeUpRows({ parts: year(g({ allowances: 400 })), other, year: 2027, startedIn: 2019 });
  assert.equal(find(rows, "Allowances")?.value, 150, "the item comes back out of allowances");
  assert.equal(find(rows, "Other income")?.value, 250, "and is named on its own row");
  // 2,150 + 630 + 180 + 150 + 250 = 3,360, and the 90 takes it to 3,450 —
  // which is the fixture's own gross, basic + carried + current + exp + 400.
  assert.equal(find(rows, "Gross before Increment 2027")?.value, 3360);
  assert.equal(find(rows, "Gross 2027")?.value, 3450);
});

test("the make-up block adds up to the gross it sits under", () => {
  // The one property worth holding whatever else changes: a reader adding
  // the rows must land on the figure in the Gross column. Four shapes, each
  // of which has broken it at some point.
  const shapes: Array<{ what: string; parts: GrossBreakdown; other: number[] }> = [
    { what: "no items at all", parts: g({ allowances: 300 }), other: Array(12).fill(0) },
    { what: "item on top of a salary allowance", parts: g({ allowances: 400 }), other: Array(12).fill(250) },
    { what: "the allowance is nothing but the item", parts: g({ allowances: 250 }), other: Array(12).fill(250) },
    { what: "a deduction-shaped item, which is negative", parts: g({ allowances: 50 }), other: Array(12).fill(-200) },
  ];
  for (const { what, parts, other } of shapes) {
    const rows = makeUpRows({ parts: year(parts), other, year: 2027, startedIn: 2019 });
    const summed = rows.filter(r => r.kind === "part").reduce((t, r) => t + r.value, 0);
    const total = rows.find(r => r.kind === "total")!.value;
    assert.equal(round2(summed), total, `${what}: rows sum to ${summed}, total says ${total}`);
    assert.equal(total, parts.gross, `${what}: the total should be the month's gross`);
  }
});

test("an allowance that is nothing but the item leaves no empty row", () => {
  const rows = makeUpRows({
    parts: year(g({ allowances: 250 })), other: Array(12).fill(250), year: 2027, startedIn: 2019,
  });
  assert.equal(find(rows, "Allowances"), undefined, "a 0.00 above the figure it moved to helps nobody");
  assert.equal(find(rows, "Other income")?.value, 250);
});

test("a year carrying an item does not claim to show last year's gross", () => {
  // Items start and stop on their own dates. One that ran through last year
  // and ended with it leaves nothing in this year to notice, so this year's
  // figure is not evidence of last year's: the statement would name a year
  // in which a larger gross was actually paid.
  const withItem = makeUpRows({
    parts: year(g({ allowances: 400 })), other: Array(12).fill(250), year: 2027, startedIn: 2019,
  });
  assert.equal(find(withItem, "Gross 2026"), undefined);
  assert.ok(find(withItem, "Gross before Increment 2027"));

  // Without one, naming last year is the whole point and stays.
  const plain = makeUpRows({ parts: year(g()), year: 2027, startedIn: 2019 });
  assert.ok(find(plain, "Gross 2026"));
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

test("an item that ran only last year stops this year claiming to show it", () => {
  // The gap the conservative rule could not reach. Nothing is in the gross
  // this year, so there is nothing in this year to notice -- but last year
  // carried an item, so last year's gross was larger than the figure shown.
  const lastYear = Array(12).fill(800);
  const rows = makeUpRows({
    parts: year(g()), other: Array(12).fill(0), otherLastYear: lastYear,
    year: 2027, startedIn: 2019,
  });
  assert.equal(find(rows, "Gross 2026"), undefined, "that figure was not last year's gross");
  assert.ok(find(rows, "Gross before Increment 2027"));
});

test("a standing allowance that did not move gets last year named again", () => {
  // The other side of it: being conservative wherever an item exists costs
  // the reader the one label that is actually useful. Told what last year
  // held, the block can tell the two cases apart.
  const same = Array(12).fill(250);
  const rows = makeUpRows({
    parts: year(g({ allowances: 400 })), other: same, otherLastYear: same,
    year: 2027, startedIn: 2019,
  });
  assert.ok(find(rows, "Gross 2026"), "the items were the same, so last year is safe to name");
  assert.equal(find(rows, "Gross 2026")?.value, 3360);
});

test("not knowing is not the same as nothing", () => {
  // An empty array is as likely to mean nobody built it as to mean there
  // were no items, so it is read as not knowing, and the careful answer is
  // the one that declines to name last year.
  const withItem = { parts: year(g({ allowances: 400 })), other: Array(12).fill(250), year: 2027, startedIn: 2019 };
  assert.equal(find(makeUpRows({ ...withItem, otherLastYear: [] }), "Gross 2026"), undefined);
  assert.equal(find(makeUpRows({ ...withItem, otherLastYear: undefined }), "Gross 2026"), undefined);
  // Said outright that last year held nothing, it is a real difference.
  assert.equal(find(makeUpRows({ ...withItem, otherLastYear: Array(12).fill(0) }), "Gross 2026"), undefined);
});

test("an item that started mid-last-year is a difference too", () => {
  // Last year was partly without it, so last year's gross was not this
  // year's figure, even though both years end with the same item.
  const rows = makeUpRows({
    parts: year(g({ allowances: 400 })), other: Array(12).fill(250),
    otherLastYear: [0, 0, 0, 0, 0, 0, 250, 250, 250, 250, 250, 250],
    year: 2027, startedIn: 2019,
  });
  assert.equal(find(rows, "Gross 2026"), undefined);
});

test("otherInGrossForYear reads the year asked for, not the year recorded", () => {
  // A recurring item is one row with its own start and end. Asking it about
  // a year it does not cover has to give nothing back, or the make-up block
  // would compare this year against a year that never held it.
  const items = [
    { year: 2026, month: 1, is_recurring: true, recur_until_year: 2026, recur_until_month: 13,
      type: "allowance" as const, amount: 800, in_gross: true },
    { year: 2026, month: 1, is_recurring: true, recur_until_year: null, recur_until_month: null,
      type: "allowance" as const, amount: 300, in_gross: true },
  ];
  assert.deepEqual(otherInGrossForYear(items, 2026), Array(12).fill(1100), "both ran through 2026");
  assert.deepEqual(otherInGrossForYear(items, 2027), Array(12).fill(300), "only the open-ended one reaches 2027");
  assert.deepEqual(otherInGrossForYear(items, 2025), Array(12).fill(0), "neither had started");
});

test("every statement is told what last year held", () => {
  // Three places build the props, and the block is careful rather than
  // right when it is not told -- so one left out would quietly keep the old
  // behaviour for a whole class of reader.
  for (const f of [
    "app/(app)/payroll/[id]/page.tsx",
    "app/(app)/my-salary/page.tsx",
    "components/payroll/yearly-sheets-modal.tsx",
  ]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /otherLastYear[=:]/, `${f} should pass otherLastYear`);
  }
  // And both renderers must hand it to the block rather than accept and drop it.
  for (const f of ["components/payroll/yearly-sheet-pdf.tsx", "components/payroll/yearly-sheet-view.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /makeUpRows\(\{[^}]*otherLastYear/s, `${f} should pass it into makeUpRows`);
  }
});
