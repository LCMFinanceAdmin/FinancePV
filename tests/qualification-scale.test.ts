// What a qualification is worth, on a given day.
//
// These decide what somebody is paid when they gain a higher qualification, so
// the edges matter more than the middle: a scale revised on the first of the
// year, a rung whose figure has not been set yet, and a move that goes up the
// ladder without going up in money.
import test from "node:test";
import assert from "node:assert/strict";
import {
  salaryPointOn, baseSalaryOn, scaleMove, ladder,
  type SalaryPoint, type QualificationRung,
} from "@/lib/payroll/qualification-scale";

const RUNGS: QualificationRung[] = [
  { code: "BTH",  label: "Bachelor of Theology", rank: 10 },
  { code: "MMIN", label: "Master of Ministry",   rank: 20 },
  // Ranked level with the Master of Ministry: two awards can sit on one step.
  { code: "MDIV", label: "Master of Divinity",   rank: 20 },
  { code: "DMIN", label: "Doctor of Ministry",   rank: 30 },
];

// Figures here are invented for the test. The real scale is LCM policy and
// lives in the database, never in the repository.
const POINTS: SalaryPoint[] = [
  { qualification_code: "MMIN", base_salary: 4000, effective_from: "2024-01-01" },
  { qualification_code: "MMIN", base_salary: 4400, effective_from: "2026-01-01" },
  { qualification_code: "DMIN", base_salary: 5000, effective_from: "2024-01-01" },
  { qualification_code: "DMIN", base_salary: 5500, effective_from: "2026-01-01" },
  { qualification_code: "BTH",  base_salary: 3200, effective_from: "2024-01-01" },
];

test("the point in force is the latest on or before the day", () => {
  assert.equal(baseSalaryOn("MMIN", "2026-06-01", POINTS), 4400);
  assert.equal(baseSalaryOn("MMIN", "2025-12-31", POINTS), 4000);
});

test("a scale takes effect on its own date, not the day after", () => {
  // A scale revised on 1 January is the figure for 1 January.
  assert.equal(baseSalaryOn("MMIN", "2026-01-01", POINTS), 4400);
  assert.equal(baseSalaryOn("MMIN", "2023-12-31", POINTS), null);
});

test("a day before the scale began has no figure rather than a wrong one", () => {
  // Guessing the earliest point would put a salary on somebody's record that
  // the scale never said.
  assert.equal(salaryPointOn("MMIN", "2020-01-01", POINTS), null);
  assert.equal(baseSalaryOn("MMIN", "2020-01-01", POINTS), null);
});

test("a rung with no figure set reads as unknown", () => {
  // MDIV is on the ladder but nobody has priced it.
  assert.equal(baseSalaryOn("MDIV", "2026-06-01", POINTS), null);
  assert.equal(baseSalaryOn(null, "2026-06-01", POINTS), null);
  assert.equal(baseSalaryOn("NOT_A_RUNG", "2026-06-01", POINTS), null);
});

test("the order the points arrive in does not matter", () => {
  const shuffled = [...POINTS].reverse();
  assert.equal(baseSalaryOn("MMIN", "2026-06-01", shuffled), 4400);
  assert.equal(baseSalaryOn("MMIN", "2025-06-01", shuffled), 4000);
});

test("a move up the ladder gives the difference between the two points", () => {
  // The case in hand: a Master of Ministry who is now a Doctor of Ministry.
  const move = scaleMove("MMIN", "DMIN", "2026-06-01", POINTS, RUNGS);
  assert.equal(move.from, 4400);
  assert.equal(move.to, 5500);
  assert.equal(move.change, 1100);
  assert.equal(move.direction, "up");
});

test("the move is measured against the scale in force that day", () => {
  // The same promotion two years earlier is a different figure, and the old
  // one has to stay readable.
  const then = scaleMove("MMIN", "DMIN", "2024-06-01", POINTS, RUNGS);
  assert.equal(then.change, 1000);
});

test("a rung priced but not ranked, or ranked but not priced, says so", () => {
  // Up the ladder with no figure yet: somebody has to set the scale, and the
  // form must not quietly offer zero.
  const unpriced = scaleMove("MMIN", "MDIV", "2026-06-01", POINTS, RUNGS);
  assert.equal(unpriced.to, null);
  assert.equal(unpriced.change, null);
  assert.equal(unpriced.direction, "sideways");

  // Not on the ladder at all.
  const unranked = scaleMove("MMIN", "NOPE", "2026-06-01", POINTS, RUNGS);
  assert.equal(unranked.direction, "unknown");
});

test("direction follows the ladder, not the money", () => {
  // If a higher rung were ever priced lower, that is something to look at
  // rather than have resolved quietly by calling it a demotion.
  const odd: SalaryPoint[] = [
    { qualification_code: "MMIN", base_salary: 9000, effective_from: "2024-01-01" },
    { qualification_code: "DMIN", base_salary: 5000, effective_from: "2024-01-01" },
  ];
  const move = scaleMove("MMIN", "DMIN", "2026-06-01", odd, RUNGS);
  assert.equal(move.direction, "up");
  assert.equal(move.change, -4000);
});

test("a move down the ladder is reported as one", () => {
  assert.equal(scaleMove("DMIN", "BTH", "2026-06-01", POINTS, RUNGS).direction, "down");
});

test("the ladder reads lowest rung first, equal rungs alphabetically", () => {
  assert.deepEqual(
    ladder(RUNGS).map(r => r.code),
    ["BTH", "MDIV", "MMIN", "DMIN"],
  );
  // And the caller's array is left alone.
  assert.equal(RUNGS[0].code, "BTH");
});

// ---------------------------------------------------------------------------
// Who is on the scale, and who is not
//
// If base salary follows the qualification, the scale and the salaries it
// governs can drift apart. This decides whose pay a bulk revision changes, so
// the line between "off the scale" and "agreed deliberately" is the whole of
// it: cross that line the wrong way and somebody's negotiated salary is
// quietly overwritten.
// ---------------------------------------------------------------------------
import { standingAgainstScale } from "@/lib/payroll/qualification-scale";

test("the scale figure exactly is on the scale", () => {
  assert.equal(standingAgainstScale({ base_salary: 4400 }, 4400).state, "on");
  assert.equal(standingAgainstScale({ base_salary: 4400 }, 4400).difference, 0);
});

test("a different figure is off it, and says by how much", () => {
  const under = standingAgainstScale({ base_salary: 4000 }, 4400);
  assert.equal(under.state, "off");
  assert.equal(under.difference, -400);

  const over = standingAgainstScale({ base_salary: 4600 }, 4400);
  assert.equal(over.state, "off");
  assert.equal(over.difference, 200);
});

test("half a sen apart is the same figure stored two ways", () => {
  // numeric comes back from the database as a string often enough that this
  // has to survive both, and floating point has to not create work.
  assert.equal(standingAgainstScale({ base_salary: "4400.00" }, 4400).state, "on");
  assert.equal(standingAgainstScale({ base_salary: 4400.001 }, 4400).state, "on");
  assert.equal(standingAgainstScale({ base_salary: 4400.01 }, 4400).state, "off");
});

test("a salary by special arrangement is never swept up", () => {
  // The revision form allows a figure off the scale on purpose. Changing it
  // because a scale moved would overwrite something somebody agreed.
  const arranged = standingAgainstScale(
    { base_salary: 5200, special_arrangement: "Agreed on appointment, EXCO 4 Feb 2025" }, 4400);
  assert.equal(arranged.state, "arrangement");
  // And no difference is reported, because there is nothing to reconcile.
  assert.equal(arranged.difference, 0);
});

test("an empty arrangement note is not an arrangement", () => {
  // Otherwise a stray space would exempt somebody from every scale revision
  // for the rest of their employment.
  for (const note of ["", "   ", null, undefined]) {
    assert.equal(
      standingAgainstScale({ base_salary: 4000, special_arrangement: note }, 4400).state,
      "off", JSON.stringify(note));
  }
});

test("nothing to compare means nothing to do", () => {
  // No salary in force: there is nothing to carry forward.
  assert.equal(standingAgainstScale(null, 4400).state, "none");
  // No figure on the scale: there is nothing to move them to.
  assert.equal(standingAgainstScale({ base_salary: 4000 }, null).state, "none");
});

test("an arrangement is left alone even with no figure on the scale", () => {
  assert.equal(
    standingAgainstScale({ base_salary: 5200, special_arrangement: "by agreement" }, null).state,
    "arrangement");
});

// ---------------------------------------------------------------------------
// When they graduated
//
// The day a qualification was attained and the day somebody started being paid
// for it are different dates, and the gap between them is where the money goes
// missing: a certificate reaching the office in October, for an award made in
// March, with nothing on record to say the rise should have run from March.
// ---------------------------------------------------------------------------
import { monthAfter, awaitingRevision, riseRunsFrom } from "@/lib/payroll/qualification-scale";
import { readFileSync } from "node:fs";

test("the rise runs from the first of the month after the award", () => {
  // Which is what LCM did: a doctorate conferred in October, paid from
  // 1 November.
  assert.equal(monthAfter("2026-10-15"), "2026-11-01");
  assert.equal(monthAfter("2026-10-01"), "2026-11-01");
  assert.equal(monthAfter("2026-10-31"), "2026-11-01");
});

test("December rolls into the next year", () => {
  assert.equal(monthAfter("2026-12-20"), "2027-01-01");
});

test("February is handled on its own length, leap year included", () => {
  assert.equal(monthAfter("2026-02-28"), "2026-03-01");
  assert.equal(monthAfter("2028-02-29"), "2028-03-01");
  assert.equal(monthAfter("2026-01-31"), "2026-02-01");
});

test("a qualification newer than the salary is waiting to be paid", () => {
  // Graduated in March, still on a salary set in January.
  assert.equal(awaitingRevision("2026-03-10", "2026-01-01"), true);
});

test("a salary set from the month after the award has caught up", () => {
  assert.equal(awaitingRevision("2026-10-15", "2026-11-01"), false);
  // And anything later is plainly past it.
  assert.equal(awaitingRevision("2026-10-15", "2027-01-01"), false);
});

test("a salary set within the month, but before the award, has not caught up", () => {
  // Set on the 5th, qualified on the 15th: that row cannot be the rise.
  assert.equal(awaitingRevision("2026-10-15", "2026-10-05"), true);
});

test("a salary set from the month of the award has caught up", () => {
  // Paid from the month somebody qualified rather than the month after. That
  // is a rise arriving early, not one that never came.
  assert.equal(awaitingRevision("2026-10-15", "2026-10-20"), false);
});

test("a qualification known only by its month is not read as unpaid", () => {
  // Where only the month is known the date is stored on the 1st. Measured
  // from the month after, somebody paid from that very month -- which is how
  // the office does it -- was reported as owed a rise they had already had,
  // and the remedy on offer was to pay it again.
  assert.equal(awaitingRevision("2026-11-01", "2026-11-01"), false);
  // Still caught where the salary genuinely predates the qualification.
  assert.equal(awaitingRevision("2026-11-01", "2026-08-01"), true);
});

test("no date on the qualification is not a question to ask", () => {
  // Most of the directory predates any of this. Treating an unknown date as
  // an unpaid rise would flag eighty people over nothing.
  assert.equal(awaitingRevision(null, "2026-01-01"), false);
  assert.equal(awaitingRevision(undefined, "2026-01-01"), false);
  assert.equal(awaitingRevision("", "2026-01-01"), false);
});

test("no salary at all is a different problem, reported elsewhere", () => {
  assert.equal(awaitingRevision("2026-03-10", null), false);
});

test("a rise for a mid-month qualification runs from the month after", () => {
  // Nobody is paid half a rise, so the part-month is not split.
  assert.equal(riseRunsFrom("2026-10-15"), "2026-11-01");
  assert.equal(riseRunsFrom("2026-12-31"), "2027-01-01");
});

test("a rise for a qualification dated the 1st runs from that month", () => {
  // Which is also every qualification known only by its month, because the
  // month is stored on its 1st. Offering the month after here named a date a
  // month late on the very button meant to save working it out.
  assert.equal(riseRunsFrom("2026-11-01"), "2026-11-01");
  assert.equal(riseRunsFrom("2027-01-01"), "2027-01-01");
});

test("the pages ask for the rise date rather than working it out", () => {
  // monthAfter is the arithmetic; riseRunsFrom is the rule. A page that reaches
  // past the rule to the arithmetic reintroduces the month-late date.
  for (const f of ["app/(app)/payroll/[id]/page.tsx", "app/(app)/payroll/scale/page.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(!src.includes("monthAfter("), `${f} works the rise date out for itself`);
  }
});

test("nothing on the scale page writes anybody a salary", () => {
  // The page sets what a rung pays, and reads salaries to show who stands
  // where against it. It used to offer to move everybody off the figure onto
  // it, which wrote a salary row each and back-dated pay cuts into closed
  // years. Reading that table is fine; every touch of it must be a read.
  const src = readFileSync("app/(app)/payroll/scale/page.tsx", "utf8");
  const touches = src.split('from("payroll_salary")').slice(1);
  assert.ok(touches.length > 0, "the page should still read salaries");
  for (const after of touches) {
    assert.ok(after.trimStart().startsWith(".select("),
      `the scale page does something other than read payroll_salary: ${after.slice(0, 40)}`);
  }
});
