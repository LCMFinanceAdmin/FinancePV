// Which month somebody counts as their new age in — and the month PERKESO's
// boundary lands in, which since 31 December 2026 is NOT the same month.
//
// `ageAt` is where the payroll puts the EPF boundaries: the month EPF steps
// down at the retirement age, and the month it closes at 75. Somebody is their
// new age from the first day of their birthday month.
//
// `perkesoAgeAt` is the age they were LAST month, and it is what SOCSO's
// Category 2 and the end of EIS read. The contribution for the birthday month
// itself stays in Category 1 — the employee's share running, EIS running on
// both sides — and the month after is the first on injury-only.
//
// THE DECISION REVERSED. December 2026 recorded the opposite as settled, and
// these tests asserted it. The statute does not say which month (Act 4 s.6(2)
// and First Schedule (12)(ii); Act 800 First Schedule 8 and s.20(2) all give
// the age and no month), so what settles it is the boundary this payroll has
// to reconcile against — the one Finance keyed by hand and filed. The three
// 2026 adjustments that were called wrong were right. See `perkesoAgeAt` in
// lib/payroll/calc.ts for the full reasoning, both halves of it.
//
// Every date below is invented. Real dates of birth belong in the database,
// never in a test file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ageAt, perkesoAgeAt, calcLine, DEFAULT_RATES } from "@/lib/payroll/calc";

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
  assert.equal(perkesoAgeAt(null, 2027, 6), 0);
});

// ── PERKESO's boundary, one month behind ────────────────────────────────────

test("the PERKESO age is the age they were last month", () => {
  assert.equal(perkesoAgeAt(JULY_BORN, 2027, 7), 59, "July, the birthday month: still 59 to PERKESO");
  assert.equal(perkesoAgeAt(JULY_BORN, 2027, 8), 60, "August: 60, and Category 2 begins");
  assert.equal(perkesoAgeAt(JULY_BORN, 2027, 9), 60);
});

test("January looks back to December of the year before", () => {
  // The lag crosses the year boundary or it would reset every January and put
  // a December-born employee back on Category 1 for a month.
  assert.equal(perkesoAgeAt("1967-12-25", 2027, 12), 59, "December, the birthday month");
  assert.equal(perkesoAgeAt("1967-12-25", 2028, 1), 60, "the January after: Category 2");
  assert.equal(perkesoAgeAt("1967-01-01", 2027, 1), 59, "a January birthday is still 59 in January");
  assert.equal(perkesoAgeAt("1967-01-01", 2027, 2), 60, "and 60 from February");
});

test("the day of the month makes no difference here either", () => {
  for (const day of ["01", "15", "28"]) {
    assert.equal(perkesoAgeAt(`1967-07-${day}`, 2027, 7), 59);
    assert.equal(perkesoAgeAt(`1967-07-${day}`, 2027, 8), 60);
  }
});

// ── What the boundary costs, stated as a figure ──────────────────────────────

test("EIS and the employee's SOCSO stop the month AFTER the birthday month", () => {
  // That both move in the same month is not in question. PERKESO's Category 2
  // is employment injury only AND no employee share, so a month with one and
  // not the other is wrong on any reading of the boundary — that pairing is
  // what gave away the one month in 2026 that was keyed inconsistently.
  const at = (month: number) => calcLine({
    gross: 1950, age: ageAt(JULY_BORN, 2027, month),
    perkesoAge: perkesoAgeAt(JULY_BORN, 2027, month), month,
    rates: DEFAULT_RATES,
  });
  const june = at(6), july = at(7), august = at(8);

  assert.ok(june.eis.ee > 0 && june.socso.ee > 0, "June, still 59");

  assert.ok(july.eis.ee > 0, "July, the birthday month: EIS still running");
  assert.ok(july.eis.er > 0);
  assert.ok(july.socso.ee > 0, "and the employee's SOCSO share with it");
  assert.equal(july.socso.er, june.socso.er, "employer still on the Category 1 rate");

  assert.equal(august.eis.ee, 0, "August: EIS stops");
  assert.equal(august.eis.er, 0);
  assert.equal(august.socso.ee, 0, "and the employee's SOCSO share with it");
  assert.ok(august.socso.er > 0, "while the employer keeps paying, injury only");
  assert.ok(august.socso.er < july.socso.er, "at the lower Category 2 rate");
});

test("EPF does not move with it — the two schemes part company", () => {
  // Act 452 is a different statute and nobody asked for its boundary to move.
  // If this ever fails because EPF started lagging too, that was a decision
  // somebody made and this test is where to record it.
  const at = (month: number) => calcLine({
    gross: 1950, age: ageAt(JULY_BORN, 2027, month),
    perkesoAge: perkesoAgeAt(JULY_BORN, 2027, month), month,
    rates: DEFAULT_RATES, payrollCategory: "HQ_STAFF",
  });
  const june = at(6), july = at(7);

  assert.ok(june.epf.ee > 0, "June, still 59: employee EPF running");
  assert.equal(july.epf.ee, 0, "July, the birthday month: EPF steps down at once");
  assert.ok(july.socso.ee > 0, "while PERKESO waits for August");
});

test("omitting the PERKESO age falls back to the plain age", () => {
  // The fallback is the OLD rule, a month early, so a caller that forgets is
  // wrong rather than broken. The static check below is what stops that.
  const forgot = calcLine({
    gross: 1950, age: 60, month: 7, rates: DEFAULT_RATES,
  });
  assert.equal(forgot.socso.ee, 0, "no perkesoAge: reads age, Category 2 at once");
});

// ── Every caller passes it ───────────────────────────────────────────────────

test("every calcLine caller with a date of birth passes perkesoAge", () => {
  // A missed caller is silent: the figure is simply a month early for that one
  // screen or script. So the callers are enumerated here rather than trusted.
  const CALLERS = [
    "app/(app)/payroll/runs/[id]/page.tsx",
    "app/(app)/payroll/[id]/page.tsx",
    "lib/payroll/bonus-tax.ts",
    "lib/payroll/loan-affordability.ts",
    "lib/payroll/year-sheet-records.ts",
    "scripts/audit-adjustments.ts",
    "scripts/audit-over60.ts",
    "scripts/pcb-audit.ts",
    "scripts/review-run.ts",
  ];
  for (const f of CALLERS) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /\bperkesoAgeAt\b/, `${f} does not import perkesoAgeAt`);
    const perkeso = (src.match(/perkesoAge: perkesoAgeAt\(/g) ?? []).length;
    assert.ok(perkeso > 0, `${f} calls calcLine but never passes perkesoAge`);

    // Two shapes in use: `age: ageAt(...)` inline in the call, and a local
    // `const age = ageAt(...)` handed over as shorthand. Only the inline form
    // can be counted against perkesoAge; the shorthand is covered by the
    // assertion above that perkesoAge is passed at all.
    const inline = (src.match(/age: ageAt\(/g) ?? []).length;
    if (inline > 0) {
      assert.equal(
        perkeso, inline,
        `${f} passes age ${inline} time(s) inline but perkesoAge ${perkeso} time(s)`,
      );
    }
  }
});

test("the independent statutory audit lags PERKESO too", () => {
  // scripts/audit-statutory.ts recomputes every figure from the schedule and is
  // deliberately NOT built on calc.ts. If it kept the old boundary it would
  // report a false disagreement for every birthday month.
  const src = readFileSync("scripts/audit-statutory.ts", "utf8");
  assert.match(src, /const perkesoAge = month <= 1\s*\?\s*ageOn\(emp\.dob, year - 1, 12\)/,
    "the audit does not compute a lagged age");
  assert.match(src, /const over60 = perkesoAge >= 60;/,
    "the audit's over60 does not read the lagged age");
});
