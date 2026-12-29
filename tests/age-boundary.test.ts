// Which month somebody counts as their new age in.
//
// `ageAt` is where the payroll puts four statutory boundaries: the month EIS
// stops, the month the employee's SOCSO share stops and PERKESO's Category 2
// begins, the month EPF steps down at the retirement age, and the month EPF
// closes at 75. It had no test and no comment, and the convention it uses
// arrived as a side effect of computing age by month rather than by day.
//
// These pin it. The convention is now confirmed, in December 2026: in the
// month somebody turns 60 they are already on Category 2, injury only and no
// employee share, and EIS has stopped. So these tests assert the rule rather
// than merely fencing it, and the three 2026 adjustments that were keyed the
// other way are known to have been wrong. See the comment on `ageAt`.
//
// Every date below is invented. Real dates of birth belong in the database,
// never in a test file.
import test from "node:test";
import assert from "node:assert/strict";
import { ageAt, calcLine, DEFAULT_RATES } from "@/lib/payroll/calc";

/** Invented: somebody born partway through July, turning 60 in July 2027. */
const JULY_BORN = "1967-07-07";

test("the new age starts on the first day of the birthday month", () => {
  // Born the 7th of July, they are 60 for the whole of July, including the
  // first six days of it. The day of the month is never read.
  assert.equal(ageAt(JULY_BORN, 2027, 6), 59, "June: still 59");
  assert.equal(ageAt(JULY_BORN, 2027, 7), 60, "July: 60 from the 1st, birthday or not");
  assert.equal(ageAt(JULY_BORN, 2027, 8), 60);
});

test("the day of the month makes no difference at all", () => {
  // The 1st and the 28th of the same month are the same answer, which is the
  // whole of the convention in one assertion.
  for (const day of ["01", "15", "28"]) {
    assert.equal(ageAt(`1967-07-${day}`, 2027, 7), 60);
    assert.equal(ageAt(`1967-07-${day}`, 2027, 6), 59);
  }
});

test("a January birthday is the new age for the whole year", () => {
  assert.equal(ageAt("1967-01-01", 2027, 1), 60);
  assert.equal(ageAt("1967-01-01", 2026, 12), 59);
});

test("no date of birth is nought, not a crash and not an adult", () => {
  // Nought keeps somebody out of every 60+ branch, which is the safe way to
  // be wrong about a missing birthday: they stay on the ordinary rates.
  assert.equal(ageAt(null, 2027, 6), 0);
});

// ── What the convention costs, stated as a figure ────────────────────────

test("EIS and the employee's SOCSO stop in the birthday month, together", () => {
  // The month is the only thing in question. That both sides move in the same
  // month is not: PERKESO's Category 2 is employment injury only AND no
  // employee share, so a month with one and not the other is wrong on any
  // reading of the boundary.
  const at = (month: number) => calcLine({
    gross: 1950, age: ageAt(JULY_BORN, 2027, month), month,
    rates: DEFAULT_RATES,
  });
  const june = at(6), july = at(7);

  assert.ok(june.eis.ee > 0 && june.socso.ee > 0, "June, still 59");
  assert.equal(july.eis.ee, 0, "July, the birthday month: EIS stops");
  assert.equal(july.eis.er, 0);
  assert.equal(july.socso.ee, 0, "and the employee's SOCSO share with it");
  assert.ok(july.socso.er > 0, "while the employer keeps paying, injury only");
  assert.ok(july.socso.er < june.socso.er, "at the lower Category 2 rate");
});
