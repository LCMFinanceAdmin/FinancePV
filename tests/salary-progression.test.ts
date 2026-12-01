// How somebody's pay got to where it is.
//
// The property under test: the history reports the GROSS and what moved it.
// Reporting the base instead told one real employee "no change" across a
// RM260 rise, because his base happened to be RM4,000 at both ends.
import test from "node:test";
import assert from "node:assert/strict";
import {
  salaryProgression, progressionSummary, type SalaryRow,
} from "@/lib/payroll/salary-progression";

const row = (over: Partial<SalaryRow> & { effective_from: string }): SalaryRow => ({
  base_salary: 0, increment_carried: 0, increment_current: 0,
  experience_bonus: 0, family_allowance: 0, stm_allowance: 0,
  ...over,
});

/** EMP-001 as the database actually holds him. */
const JERMAINE: SalaryRow[] = [
  row({ effective_from: "2023-04-03", base_salary: 4000, increment_carried: 80,
        reason: "Initial salary" }),
  row({ effective_from: "2026-01-01", base_salary: 4000, increment_carried: 260,
        increment_current: 80, reason: "Base restored to the appointment figure" }),
];

test("the history reports the gross, not the base", () => {
  // The screenshot that prompted this read "RM4,000.00 / no change" on both
  // rows while the pay had gone up by RM260.
  const [now, then] = salaryProgression(JERMAINE);
  assert.equal(then.gross, 4080);
  assert.equal(now.gross, 4340);
  assert.equal(now.change, 260);
  assert.equal(then.change, null, "there is nothing before the first record");
});

test("newest first, because that is how a history is read", () => {
  const steps = salaryProgression(JERMAINE);
  assert.deepEqual(steps.map(s => s.row.effective_from), ["2026-01-01", "2023-04-03"]);
});

test("the order the rows arrive in does not matter", () => {
  const a = salaryProgression(JERMAINE).map(s => [s.row.effective_from, s.gross, s.change]);
  const b = salaryProgression([...JERMAINE].reverse()).map(s => [s.row.effective_from, s.gross, s.change]);
  assert.deepEqual(a, b);
});

test("the change is named, not only counted", () => {
  // "+260" answers how much. The question is how, and the parts know.
  const [now] = salaryProgression(JERMAINE);
  assert.deepEqual(now.moves, [
    { key: "increment_carried", label: "increments carried", short: "carried", delta: 180 },
    { key: "increment_current", label: "increment this year", short: "this year", delta: 80 },
  ]);
});

test("a base that moves is reported as a base moving", () => {
  const [now] = salaryProgression([
    row({ effective_from: "2024-01-01", base_salary: 3000 }),
    row({ effective_from: "2025-01-01", base_salary: 3200, stm_allowance: 2060 }),
  ]);
  assert.equal(now.change, 2260);
  assert.deepEqual(now.moves.map(m => [m.label, m.delta]),
    [["base", 200], ["STM allowance", 2060]]);
});

test("a revision that moved nothing says so, and now means it", () => {
  // Migration 291 moved RM100 out of one base and into carried increments,
  // leaving the gross alone. "No change" is the right answer here — it was
  // only accidentally right before, when the base was being compared.
  const [now] = salaryProgression([
    row({ effective_from: "2025-01-01", base_salary: 4100, increment_carried: 240 }),
    row({ effective_from: "2026-01-01", base_salary: 4000, increment_carried: 340 }),
  ]);
  assert.equal(now.change, 0);
  assert.deepEqual(now.moves.map(m => [m.label, m.delta]),
    [["base", -100], ["increments carried", 100]],
    "and it can still show what moved inside the unchanged total");
});

test("two records dated the same day run in the order they were keyed", () => {
  // A correction keyed after the fact. Ordered any other way, the history
  // reports the correction as happening before the thing it corrects.
  const steps = salaryProgression([
    row({ effective_from: "2026-01-01", created_at: "2026-01-05", base_salary: 5000 }),
    row({ effective_from: "2026-01-01", created_at: "2026-01-02", base_salary: 4000 }),
  ]);
  assert.deepEqual(steps.map(s => s.gross), [5000, 4000]);
  assert.equal(steps[0].change, 1000);
});

test("increments and allowances are each one figure", () => {
  const [s] = salaryProgression([row({
    effective_from: "2026-01-01", base_salary: 3200,
    increment_carried: 90, increment_current: 90,
    experience_bonus: 550, family_allowance: 450, stm_allowance: 2060,
  })]);
  assert.equal(s.increments, 180);
  assert.equal(s.allowances, 3060);
  assert.equal(s.gross, 6440);
});

test("the summary states the whole rise, and how much of it was increments", () => {
  const sum = progressionSummary(JERMAINE)!;
  assert.equal(sum.from.gross, 4080);
  assert.equal(sum.to.gross, 4340);
  assert.equal(sum.change, 260);
  assert.equal(sum.fromIncrements, 260, "all of it");
  assert.equal(sum.singleRecord, false);
});

test("one record is not a progression", () => {
  // 71 of the 87 on the payroll have exactly one salary row. A summary there
  // would restate the single line below it and call it history.
  const sum = progressionSummary([row({ effective_from: "2026-01-01", base_salary: 3000 })])!;
  assert.equal(sum.singleRecord, true);
  assert.equal(sum.change, 0);
  assert.equal(progressionSummary([]), null);
});

test("carried increments are flagged as an accumulation", () => {
  // Nothing records the awards one by one, so the page has to say so rather
  // than let somebody hunt for a year-by-year history that is not there.
  const [withCarried] = salaryProgression([row({ effective_from: "2026-01-01", increment_carried: 260 })]);
  assert.equal(withCarried.carriedIsAccumulated, true);
  const [without] = salaryProgression([row({ effective_from: "2026-01-01", increment_current: 80 })]);
  assert.equal(without.carriedIsAccumulated, false);
});

test("money is settled to the cent", () => {
  const [now] = salaryProgression([
    row({ effective_from: "2025-01-01", base_salary: 1000.1 }),
    row({ effective_from: "2026-01-01", base_salary: 1000.3 }),
  ]);
  assert.equal(now.change, 0.2);
});
