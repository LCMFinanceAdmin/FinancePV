// Whether an increment actually lands, and keeps landing.
//
// Two defects lived here, both found by reading four years of sheets side by
// side rather than one:
//
//   * Somebody never yet awarded received nothing, ever. The projection read
//     the stored `increment_current`, and nought projected as nought --
//     seventeen people on the live payroll, in 2027 and every year after.
//   * Everybody else received exactly ONE award and then stopped. The amount
//     came off the stored row instead of off the years elapsed, so 2028, 2029
//     and 2030 were identical to 2027 for all eighty-five.
//
// The rules these pin, in the church's own order of precedence:
//   1. a figure already on file is what continues -- the scale never
//      overwrites it;
//   2. only somebody with no figure at all follows the scale;
//   3. one award per period elapsed, not one in total;
//   4. and none of it touches 2026, which is closed.
import test from "node:test";
import assert from "node:assert/strict";
import { yearSheetEngine, INCREMENT_PROJECTION_FROM_YEAR } from "@/lib/payroll/year-sheet-records";
import { DEFAULT_RATES } from "@/lib/payroll/calc";

type Salary = Parameters<typeof yearSheetEngine>[0]["salaries"][number];

const salary = (over: Partial<Salary> & { effective_from: string }) => ({
  base_salary: 2300, increment_carried: 0, increment_current: 0,
  experience_bonus: 0, family_allowance: 0, stm_allowance: 0,
  created_at: "2026-01-01T00:00:00Z", ...over,
}) as Salary;

/** The gross of one month, for a person built from these few facts. */
function monthlyGross(opts: {
  year: number; category: string | null; dateCommenced: string;
  salaries: Salary[]; countFrom?: string | null; employmentType?: string;
}): number {
  const sheet = yearSheetEngine({
    emp: {
      date_commenced: opts.dateCommenced, increment_month_override: null,
      increment_count_from: opts.countFrom ?? null, dob: "1980-05-05",
      employment_type: opts.employmentType ?? "PERMANENT",
      is_orang_asli: false, skbbk_opted_out: false, marital_status: "SINGLE",
      spouse_working: false, children_under_18: 0, children_in_college: 0,
    } as Parameters<typeof yearSheetEngine>[0]["emp"],
    salaries: opts.salaries, year: opts.year,
    rates: DEFAULT_RATES, bands: [], payrollCategory: opts.category,
    customItems: [], customItemsByMonth: {}, adjustments: [], loans: [],
    unpaidByMonth: {}, ptptnAmounts: [], paidPcb: 0, keyedPcb: {},
    pcbBands: [], pcbReliefs: null,
  } as Parameters<typeof yearSheetEngine>[0]);
  // December: past any July cycle, so the period is certainly open.
  return sheet.monthLines[11]!.gross;
}

// ── 1. A figure on file is the figure that continues ─────────────────────

test("somebody on RM 20 goes on receiving RM 20, not the scale's RM 60", () => {
  // A real shape: a parish worker whose paper record says RM 20 against a
  // scale that says RM 60. Overwriting it would have been a 200% rise nobody
  // decided.
  const rows = [salary({
    effective_from: "2025-07-01", base_salary: 500, increment_carried: 20,
  })];
  const g = monthlyGross({
    year: 2027, category: "PARISH_WORKER", dateCommenced: "2024-11-01", salaries: rows,
  });
  // The row belongs to the period that opened in July 2025, so two have
  // opened since -- 2026 and 2027 -- and each brings their own RM 20, on top
  // of the RM 20 already carried. Not the scale's RM 60, at any point.
  assert.equal(g, 500 + 20 + 20 * 2);
});

test("the scale is never consulted for somebody who has an amount", () => {
  const withOwn = monthlyGross({
    year: 2027, category: "PASTOR", dateCommenced: "2024-01-01",
    salaries: [salary({ effective_from: "2026-01-01", increment_current: 70 })],
  });
  const onScale = monthlyGross({
    year: 2027, category: "PASTOR", dateCommenced: "2024-01-01",
    salaries: [salary({ effective_from: "2026-01-01" })],
  });
  assert.equal(withOwn, 2300 + 70 + 70, "their own RM 70, carried and current");
  assert.equal(onScale, 2300 + 90, "the scale's RM 90, having nothing of their own");
  assert.notEqual(withOwn, onScale);
});

// ── 2. No figure at all follows the written scale ────────────────────────

test("a first-ever award comes from the scale, by category", () => {
  const forCategory = (category: string) => monthlyGross({
    year: 2027, category, dateCommenced: "2026-01-01",
    salaries: [salary({ effective_from: "2026-01-01" })],
  }) - 2300;
  assert.equal(forCategory("PASTOR"), 90);
  assert.equal(forCategory("HQ_STAFF"), 80);
  assert.equal(forCategory("PARISH_WORKER"), 60);
});

test("no scale and no figure means nothing is invented", () => {
  // A category the scale does not cover is answered with silence, which is the
  // whole reason increment-scale.ts keys by category.
  const g = monthlyGross({
    year: 2027, category: "SOMETHING_NEW", dateCommenced: "2026-01-01",
    salaries: [salary({ effective_from: "2026-01-01" })],
  });
  assert.equal(g, 2300, "the base, and not a penny guessed on top of it");
});

// ── 3. One award per period elapsed ──────────────────────────────────────

test("three unrevised years is three awards, not one", () => {
  const rows = [salary({ effective_from: "2026-01-01", increment_current: 100 })];
  const at = (year: number) => monthlyGross({
    year, category: "PASTOR", dateCommenced: "2020-01-01", salaries: rows,
  });
  assert.equal(at(2027), 2300 + 100 + 100, "one period on: carried 100, current 100");
  assert.equal(at(2028), 2300 + 100 + 200, "two");
  assert.equal(at(2029), 2300 + 100 + 300, "three");
  // The defect this replaces: every one of these was 2300 + 200.
  assert.notEqual(at(2029), at(2027));
});

test("the gross climbs every year, by the award, for ever", () => {
  const rows = [salary({ effective_from: "2026-01-01", increment_current: 110 })];
  const years = [2027, 2028, 2029, 2030].map(year => monthlyGross({
    year, category: "PASTOR", dateCommenced: "2010-01-01", salaries: rows,
  }));
  const steps = years.slice(1).map((g, i) => g - years[i]!);
  assert.deepEqual(steps, [110, 110, 110]);
});

// ── 4. 2026 is closed ────────────────────────────────────────────────────

test("a closed book does not move", () => {
  assert.equal(INCREMENT_PROJECTION_FROM_YEAR, 2027);
  // Somebody with no figure of their own, whose row is old. Under the rule
  // above 2026 would gain a scale award; it must not.
  const g = monthlyGross({
    year: 2026, category: "PASTOR", dateCommenced: "2020-01-01",
    salaries: [salary({ effective_from: "2024-01-01" })],
  });
  assert.equal(g, 2300, "no scale award reaches a year already paid and filed");
});

test("before 2027 only the stored column is projected, once", () => {
  // The older reading, kept verbatim: one award, from the column, never more.
  const rows = [salary({ effective_from: "2023-01-01", increment_current: 90 })];
  const g = monthlyGross({
    year: 2026, category: "PASTOR", dateCommenced: "2020-01-01", salaries: rows,
  });
  assert.equal(g, 2300 + 90 + 90, "one award added, though three periods had passed");
});

// ── 5. A contract is not a gap in the record ─────────────────────────────

test("nobody on a contract is awarded from the scale", () => {
  // increment-scale.ts: "somebody on a contract does not receive one at all".
  // All eleven contract workers on the live payroll have empty increment
  // columns, and the first version of this rule read all eleven as gaps and
  // awarded every one. The columns were the policy, not a gap.
  const rows = [salary({ effective_from: "2026-01-01" })];
  const permanent = monthlyGross({
    year: 2027, category: "PASTOR", dateCommenced: "2020-01-01", salaries: rows,
  });
  const contract = monthlyGross({
    year: 2027, category: "PASTOR", dateCommenced: "2020-01-01", salaries: rows,
    employmentType: "CONTRACT",
  });
  assert.equal(permanent, 2300 + 90, "a permanent pastor with nothing on file: the scale");
  assert.equal(contract, 2300, "a contract pastor: nothing, and nothing assumed");
});

test("a contract worker who HAS a figure keeps receiving it", () => {
  // The precedence matters. A keyed figure is a decision somebody made, and
  // the contract guard is only about the absence of one.
  const g = monthlyGross({
    year: 2027, category: "PASTOR", dateCommenced: "2020-01-01",
    employmentType: "CONTRACT",
    salaries: [salary({ effective_from: "2026-01-01", increment_current: 110 })],
  });
  assert.equal(g, 2300 + 110 + 110, "their own figure, carried and current");
});
