// The payroll run as a document a committee signs.
//
// What is being tested is mostly one property: that the thing adds up, and
// says so when it does not. A review sheet whose columns disagree with its own
// net is worse than none — it gets checked once, found wrong, and never
// trusted again.
import test from "node:test";
import assert from "node:assert/strict";
import { buildRunReview, colKey, type RunReviewInput } from "@/lib/payroll/run-review";

const meta = { periodLabel: "December 2026", status: "DRAFT" };

/** A plain row: 3,000 gross, 330 EPF, 15 SOCSO, 6 EIS, 100 PCB. */
const plain = (over: Partial<RunReviewInput> = {}): RunReviewInput => ({
  name: "A PERSON", empNo: "EMP-001",
  gross: 3000, pcb: 100,
  epfEe: 330, epfEr: 390,
  socsoEe: 15, socsoEr: 52.5, skbbk: 22.5,
  eisEe: 6, eisEr: 6,
  epl: 0, ptptn: 0, unpaid: 0,
  customItems: [], netAdjustment: 0,
  net: 3000 - (100 + 330 + 15 + 22.5 + 6),
  totalLcm: 3000 + 390 + 52.5 + 6,
  ...over,
});

test("a plain row adds up, and the sheet says so", () => {
  const r = buildRunReview([plain()], meta);
  assert.equal(r.rows[0].deductions, 473.5);
  assert.equal(r.rows[0].net, 2526.5);
  assert.equal(r.rows[0].reconciles, true);
  assert.deepEqual(r.problems, []);
});

test("every deduction is in the figure, including the ones that were left out", () => {
  // The run's own Deductions tile listed PCB, EPF, SOCSO, SKBBK, EIS and EPL
  // and stopped there, so PTPTN, unpaid leave and custom deductions never
  // reached it and the tile did not reconcile to the Net beside it.
  const r = buildRunReview([plain({
    epl: 280, ptptn: 182.3, unpaid: 100,
    customItems: [{ label: "Staff welfare", type: "deduction", amount: 30 }],
    net: 3000 - (100 + 330 + 15 + 22.5 + 6 + 280 + 182.3 + 100 + 30),
  })], meta);
  assert.equal(r.rows[0].deductions, 1065.8);
  assert.equal(r.rows[0].reconciles, true);
});

test("an allowance outside the gross is paid on top, not deducted", () => {
  const r = buildRunReview([plain({
    customItems: [{ label: "COLA", type: "allowance", amount: 450 }],
    net: 3000 - 473.5 + 450,
  })], meta);
  assert.equal(r.rows[0].allowances, 450);
  assert.equal(r.rows[0].deductions, 473.5, "it is not a deduction");
  assert.equal(r.rows[0].reconciles, true);
});

test("an in-gross item is not counted again beside the gross", () => {
  // It is already inside the Gross column. Counted here it would be paid
  // twice on paper, and the row would stop adding up.
  const r = buildRunReview([plain({
    customItems: [{ label: "Salary difference", type: "allowance", amount: 870, inGross: true }],
  })], meta);
  assert.equal(r.rows[0].allowances, 0);
  assert.equal(r.rows[0].reconciles, true);
  // It still gets a column of its own, because a reviewer needs to see it.
  assert.equal(r.rows[0].custom["Salary difference|allowance"], 870);
});

test("a net correction is part of the identity, not an exception to it", () => {
  const r = buildRunReview([plain({ netAdjustment: -75, net: 3000 - 473.5 - 75 })], meta);
  assert.equal(r.rows[0].reconciles, true);
});

test("a row that does not add up is flagged, by name and by how much", () => {
  const r = buildRunReview([
    plain(),
    plain({ name: "OUT BY TWELVE", net: 2539 }),
  ], meta);
  assert.equal(r.rows[1].reconciles, false);
  assert.deepEqual(r.problems, [{ name: "OUT BY TWELVE", off: -12.5 }]);
  assert.equal(r.rows[0].reconciles, true, "and the good row is left alone");
});

test("a cent is rounding; more than a cent is an error", () => {
  assert.equal(buildRunReview([plain({ net: 2526.51 })], meta).rows[0].reconciles, true);
  assert.equal(buildRunReview([plain({ net: 2526.49 })], meta).rows[0].reconciles, true);
  assert.equal(buildRunReview([plain({ net: 2526.52 })], meta).rows[0].reconciles, false);
});

test("the totals are the rows added up, every column", () => {
  const r = buildRunReview([plain(), plain({ name: "B", empNo: "EMP-002" })], meta);
  assert.equal(r.totals.gross, 6000);
  assert.equal(r.totals.pcb, 200);
  assert.equal(r.totals.epfEe, 660);
  assert.equal(r.totals.epfEr, 780);
  assert.equal(r.totals.deductions, 947);
  assert.equal(r.totals.net, 5053);
  assert.equal(r.totals.totalLcm, 6897);
  // And the identity holds on the totals too, which is the figure a committee
  // actually signs against.
  assert.equal(r.totals.gross - r.totals.deductions + r.totals.allowances, r.totals.net);
});

test("a custom column appears once however many people have it", () => {
  const cola = { label: "COLA", type: "allowance" as const, amount: 450 };
  const r = buildRunReview([
    plain({ customItems: [cola], net: 3000 - 473.5 + 450 }),
    plain({ name: "B", customItems: [cola], net: 3000 - 473.5 + 450 }),
    plain({ name: "C" }),
  ], meta);
  assert.equal(r.customCols.length, 1);
  assert.equal(colKey(r.customCols[0]), "COLA|allowance");
  assert.equal(r.totals.custom["COLA|allowance"], 900);
});

test("an allowance and a deduction sharing a name are two columns", () => {
  // Keyed by name AND direction, as the run's own table and the yearly sheet
  // already are. Keyed by name alone the two would cancel each other out.
  const r = buildRunReview([plain({
    customItems: [
      { label: "Advance", type: "allowance", amount: 200 },
      { label: "Advance", type: "deduction", amount: 200 },
    ],
    net: 3000 - 473.5 - 200 + 200,
  })], meta);
  assert.equal(r.customCols.length, 2);
  assert.equal(r.rows[0].custom["Advance|allowance"], 200);
  assert.equal(r.rows[0].custom["Advance|deduction"], -200, "a deduction reads negative");
});

test("a column nobody uses does not take up width", () => {
  const none = buildRunReview([plain()], meta);
  assert.equal(none.hasEpl, false);
  assert.equal(none.hasPtptn, false);
  assert.equal(none.hasUnpaid, false);
  const some = buildRunReview([plain(), plain({ name: "B", epl: 280, net: 2246.5 })], meta);
  assert.equal(some.hasEpl, true, "one person with a loan is enough");
});

test("the sheet knows whether it is a draft, because a signature depends on it", () => {
  const r = buildRunReview([plain()], { periodLabel: "December 2026", status: "DRAFT" });
  assert.equal(r.status, "DRAFT");
  assert.equal(r.periodLabel, "December 2026");
  assert.ok(r.generatedAt instanceof Date);
});

test("an empty run produces an empty sheet rather than a broken one", () => {
  const r = buildRunReview([], meta);
  assert.deepEqual(r.rows, []);
  assert.equal(r.totals.net, 0);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.customCols, []);
});
