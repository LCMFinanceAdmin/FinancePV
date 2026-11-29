// The payroll run as a document a committee signs.
//
// What is being tested is mostly one property: that the thing adds up, and
// says so when it does not. A review sheet whose columns disagree with its own
// net is worse than none — it gets checked once, found wrong, and never
// trusted again.
import test from "node:test";
import assert from "node:assert/strict";
import { buildRunReview, colKey, costParts, deductionParts, standingOf, type RunReviewInput } from "@/lib/payroll/run-review";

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

test("the deductions caption names what is in the figure, and only that", () => {
  // It used to read "PCB, EPF, SOCSO, SKBBK, EIS, EPL, PTPTN" whatever the
  // run held — naming schemes nobody paid into and omitting unpaid leave,
  // which IS in the total. On a figure somebody signs, that is the caption
  // lying about its own number.
  const quiet = buildRunReview([plain()], meta);
  assert.equal(deductionParts(quiet), "PCB, EPF, SOCSO, SKBBK, EIS");

  const busy = buildRunReview([plain({
    epl: 280, ptptn: 182.3, unpaid: 100,
    customItems: [{ label: "Staff welfare", type: "deduction", amount: 30 }],
    net: 3000 - 1065.8,
  })], meta);
  assert.equal(deductionParts(busy),
    "PCB, EPF, SOCSO, SKBBK, EIS, EPL, PTPTN, unpaid leave, Staff welfare");

  // An allowance is not a deduction, however it is keyed.
  const cola = buildRunReview([plain({
    customItems: [{ label: "COLA", type: "allowance", amount: 450 }],
    net: 3000 - 473.5 + 450,
  })], meta);
  assert.ok(!deductionParts(cola).includes("COLA"));
});

test("a run with nothing taken off says so rather than listing nothing", () => {
  const free = buildRunReview([plain({
    pcb: 0, epfEe: 0, socsoEe: 0, skbbk: 0, eisEe: 0, net: 3000,
  })], meta);
  assert.equal(deductionParts(free), "nothing deducted");
});

test("the cost line names what it is made of, and holds when it says it", () => {
  // It read "net pay plus every contribution, employee and employer" however
  // the run was shaped. With unpaid days in it that recipe overstates the
  // cost by exactly what was not paid, so the document was wrong about its
  // own largest figure — the one the Treasurer signs against.
  const quiet = buildRunReview([plain()], meta);
  assert.equal(costParts(quiet), "Gross wages plus the employer's EPF, SOCSO and EIS");

  const docked = buildRunReview([plain({ unpaid: 100, net: 2426.5, totalLcm: 3348.5 })], meta);
  assert.equal(docked.rows[0].reconciles, true);
  assert.match(costParts(docked), /less the unpaid days$/);

  const both = buildRunReview([plain({
    unpaid: 100, netAdjustment: -75,
    customItems: [{ label: "COLA", type: "allowance", amount: 450 }],
    net: 3000 - 573.5 + 450 - 75,
    // What calcLine would put on the line: gross, the employer's own
    // contributions, the allowance paid on top and the correction, less the
    // day not worked. The sentence below has to name exactly these.
    totalLcm: 3000 + 390 + 52.5 + 6 + 450 - 75 - 100,
  })], meta);
  assert.equal(costParts(both),
    "Gross wages plus the employer's EPF, SOCSO and EIS, plus allowances paid on top,"
    + " plus net corrections, less the unpaid days");

  // And the sentence is the arithmetic: what it names comes to what is shown.
  const t = both.totals;
  assert.equal(
    Math.round((t.gross + t.epfEr + t.socsoEr + t.eisEr + t.allowances
      + t.netAdjustment - t.unpaid) * 100) / 100,
    t.totalLcm);
});

test("a column says whether its figure is already inside the gross", () => {
  // Two custom columns can look identical and behave in opposite ways: one
  // inside the gross has had EPF, SOCSO and PCB worked out on it and is not
  // added again to reach net; one outside is paid on top and is. Nothing in
  // the figure itself tells a reviewer which they are looking at.
  const r = buildRunReview([plain({
    customItems: [
      { label: "Salary difference", type: "allowance", amount: 870, inGross: true },
      { label: "COLA", type: "allowance", amount: 450 },
    ],
    net: 3000 - 473.5 + 450,
  })], meta);
  const col = (label: string) => r.customCols.find(c => c.label === label)!;
  assert.equal(col("Salary difference").inGross, true);
  assert.equal(col("COLA").inGross, false);
  assert.equal(r.rows[0].allowances, 450, "and only the outside one is paid on top");
});

test("a projection is not a draft, and says so", () => {
  // A draft exists and can be finalised. A projection has no run behind it —
  // it is what a month would come to if somebody opened one, which is the
  // sheet a 13th month is decided on before it is created. Under a DRAFT
  // stamp it would invite a signature against a run that does not exist.
  const p = standingOf("PROJECTED");
  assert.equal(p.finalized, false);
  assert.match(p.stamp, /NO RUN YET/);
  assert.match(p.note, /No run has been opened/);

  const d = standingOf("DRAFT");
  assert.equal(d.finalized, false);
  assert.equal(d.stamp, "DRAFT — FOR REVIEW");
  assert.notEqual(d.stamp, p.stamp, "the two must not read the same");

  const f = standingOf("FINALIZED");
  assert.equal(f.finalized, true);
  assert.equal(f.stamp, "FINALIZED");

  // Anything unrecognised is treated as unfinalised, never as paid.
  assert.equal(standingOf("").finalized, false);
  assert.equal(standingOf("whatever").finalized, false);
});
