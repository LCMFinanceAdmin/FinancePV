// An award belongs to the year it was made for, not the year being looked at.
//
// The shape that exposed it: somebody who commenced in January 2022 and whose
// salary was last revised in November 2026. Open their 2027 sheet and the
// award made for 2026 appeared under a column headed "Increment 2027",
// described as the award for the 2027 increment year — which nobody had made
// — while the accumulated column beside it was short by the same amount.
//
// The gross was right throughout, which is why it went unnoticed: the two
// columns add to the same total either way. What these pin is that moving the
// award between them leaves every figure alone.
//
// Invented amounts, as everywhere in these tests. Real pay belongs in the
// database, not in a repository.
import test from "node:test";
import assert from "node:assert/strict";
import {
  grossBreakdownForMonth, grossComponentsForMonth, incrementAwardYear,
  type SalaryComponents,
} from "@/lib/payroll/calc";

/** A salary of the shape this went wrong on. */
const SALARY: SalaryComponents = {
  base_salary: 2100, stm_allowance: 0, experience_bonus: 400,
  family_allowance: 0, increment_carried: 240, increment_current: 80,
};
const COMMENCED = "2022-01-01";
const EFFECTIVE = "2026-11-17";

const sheet = (year: number, month = 1) =>
  grossBreakdownForMonth(SALARY, COMMENCED, month, false, null, null,
    { year, effectiveFrom: EFFECTIVE });

test("the award on a November 2026 row belongs to the 2026 increment year", () => {
  assert.equal(incrementAwardYear(EFFECTIVE, COMMENCED, null), 2026);
});

test("a July-cycle row keeps the period it opened in", () => {
  // Joined August, so periods run July to June. A row effective March 2027
  // belongs to the period that opened in July 2026.
  assert.equal(incrementAwardYear("2027-03-01", "2022-08-01", null), 2026);
  assert.equal(incrementAwardYear("2026-09-01", "2022-08-01", null), 2026);
});

test("in its own year the award is this year's", () => {
  const y = sheet(2026);
  assert.equal(y.carried, 240);
  assert.equal(y.current, 80);
  assert.equal(y.gross, 2820);
});

test("in a later year the same award counts as accumulated", () => {
  const y = sheet(2027);
  assert.equal(y.carried, 320, "240 already accumulated plus the 80 from 2026");
  assert.equal(y.current, 0, "no award has been made for 2027");
  assert.equal(y.gross, 2820, "and she is paid exactly what she was paid before");
});

test("the gross does not move in any month of any year", () => {
  // The whole point. Nothing about pay changes — EPF, SOCSO, EIS and the net
  // all follow the gross, and the gross is untouched.
  for (const year of [2026, 2027, 2028, 2031]) {
    for (let m = 1; m <= 12; m++) {
      assert.equal(sheet(year, m).gross, 2820, `${year}-${m}`);
    }
  }
});

test("the two increment columns always add to the same total", () => {
  for (const year of [2026, 2027, 2030]) {
    const y = sheet(year);
    assert.equal(y.carried + y.current, 320, String(year));
  }
});

test("a later year lists one accumulated line, not two", () => {
  // Added as a second line with the same label it would read as two separate
  // accumulations on the payslip, which is how somebody concludes they have
  // been paid twice.
  const lines = grossComponentsForMonth(SALARY, COMMENCED, 1, false, null, null,
    { year: 2027, effectiveFrom: EFFECTIVE });
  const accumulated = lines.filter(l => l.label === "Increment (accumulated)");
  assert.equal(accumulated.length, 1);
  assert.equal(accumulated[0].amount, 320);
  assert.ok(!lines.some(l => l.label === "Current year increment"));
  // And they still add up to the gross, which is the sum a payslip must keep.
  assert.equal(lines.reduce((t, l) => t + l.amount, 0), 2820);
});

test("with no period given, nothing changes at all", () => {
  // Callers that pass no period know nothing about which year is being shown,
  // and must behave exactly as they did before.
  const before = grossBreakdownForMonth(SALARY, COMMENCED, 6, false, null, null, null);
  assert.equal(before.carried, 240);
  assert.equal(before.current, 80);
  assert.equal(before.gross, 2820);
});

test("the increment is still withheld before its month on a July cycle", () => {
  // The rule this must not disturb: an award for July 2026 to June 2027 is
  // not payable in the January to June of 2026 that precede it.
  const july: SalaryComponents = { ...SALARY };
  const before = grossBreakdownForMonth(july, "2022-08-01", 3, false, null, null,
    { year: 2026, effectiveFrom: "2026-09-01" });
  assert.equal(before.current, 0, "March 2026 is before the period opened");
  assert.equal(before.gross, 2740);
  const after = grossBreakdownForMonth(july, "2022-08-01", 9, false, null, null,
    { year: 2026, effectiveFrom: "2026-09-01" });
  assert.equal(after.current, 80);
  assert.equal(after.gross, 2820);
  // And in the following January it is still paid AND still this year's: the
  // period runs to June 2027, so the award has not become history yet. The
  // first draft of this rolled it into accumulated on 1 January and the
  // existing suite caught it — a July award is the current one for twelve
  // months, not until the calendar turns.
  const nextJan = grossBreakdownForMonth(july, "2022-08-01", 1, false, null, null,
    { year: 2027, effectiveFrom: "2026-09-01" });
  assert.equal(nextJan.gross, 2820);
  assert.equal(nextJan.carried, 240, "still inside the 2026 period");
  assert.equal(nextJan.current, 80);

  // It becomes accumulated once the next period opens, in July 2027.
  const julyAfter = grossBreakdownForMonth(july, "2022-08-01", 7, false, null, null,
    { year: 2027, effectiveFrom: "2026-09-01" });
  assert.equal(julyAfter.carried, 320);
  assert.equal(julyAfter.current, 0);
  assert.equal(julyAfter.gross, 2820);
});

// ── A year nobody has revised, shown as though they had ───────────────────
//
// The sheet assumes the same award again for a forward year, so the gross it
// shows is what that year would cost rather than a repeat of the last one.
// The page builds the assumed row; what is pinned here is the shape it builds
// and that calc.ts treats it as this year's award.

/** What the page synthesises when no revision exists for the year. */
const projected = (year: number, cycleMonth: number) => ({
  ...SALARY,
  increment_carried: SALARY.increment_carried + SALARY.increment_current,
  increment_current: SALARY.increment_current,
  effective_from: `${year}-${String(cycleMonth).padStart(2, "0")}-01`,
});

test("a projected year carries last year's award and assumes another", () => {
  const p = projected(2027, 1);
  const b = grossBreakdownForMonth(p, COMMENCED, 1, false, null, null,
    { year: 2027, effectiveFrom: p.effective_from });
  assert.equal(b.carried, 320, "the 2026 award has accumulated");
  assert.equal(b.current, 80, "and the same again is assumed for 2027");
  assert.equal(b.gross, 2900, "which is 80 more than the year it continues");
});

test("the assumption is dated to the increment month, not to January", () => {
  // A July-cycle award is not payable in the January to June before its
  // period opens. Projecting it into those months would put back the fault
  // that once withheld six months of increment a year, every year.
  const p = projected(2027, 7);
  const before = grossBreakdownForMonth(p, "2022-08-01", 6, false, null, null,
    { year: 2027, effectiveFrom: p.effective_from });
  assert.equal(before.current, 0);
  assert.equal(before.gross, 2820, "the accumulated award only");
  const after = grossBreakdownForMonth(p, "2022-08-01", 7, false, null, null,
    { year: 2027, effectiveFrom: p.effective_from });
  assert.equal(after.current, 80);
  assert.equal(after.gross, 2900);
});

test("somebody who had no award is projected none", () => {
  // 32 of the 84 active records carry no current increment. Assuming one for
  // them would invent a raise out of nothing.
  const none = { ...SALARY, increment_current: 0 };
  const p = { ...none, increment_carried: none.increment_carried, effective_from: "2027-01-01" };
  const b = grossBreakdownForMonth(p, COMMENCED, 1, false, null, null,
    { year: 2027, effectiveFrom: p.effective_from });
  assert.equal(b.current, 0);
  assert.equal(b.gross, 2740, "unchanged from what they are paid now");
});
