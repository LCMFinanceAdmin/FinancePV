// Who gets a 13th month, how much of one, and on what pay.
//
// Invented people throughout, with one exception: the two January pastors are
// the real case the service rule was settled against. LCM took on two pastors
// on 1 January 2026, and whether the year counts as twelve months decides
// whether they are paid a bonus that December. The General Manager's answer is
// that it does.
import test from "node:test";
import assert from "node:assert/strict";
import {
  thirteenthMonthFor, monthsOnPayroll, servedMonths, thirteenthMonthBaseForYear,
  thirteenthMonthPartsForYear,
  minMonthsFor, MIN_MONTHS_MINISTRY, MIN_MONTHS_STAFF,
  type ThirteenthInput, THIRTEENTH_BASE_FROM_YEAR } from "@/lib/payroll/thirteenth-month";

/** The sens rounding every figure here goes through. */
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** One salary row, flat, from a date. */
const row = (effective_from: string, base_salary: number) => ({
  effective_from, base_salary, increment_carried: 0, increment_current: 0,
  experience_bonus: 0, family_allowance: 0, stm_allowance: 0,
});
/** The ordinary case: one salary, unchanged, since well before the year. */
const FLAT = [row("2015-01-01", 3000)];

const pastor = (o: Partial<ThirteenthInput> = {}): ThirteenthInput =>
  ({ payrollCategory: "PASTOR", is_orang_asli: false, date_commenced: "2015-01-01", ...o });
const parishWorker = (o: Partial<ThirteenthInput> = {}): ThirteenthInput =>
  ({ payrollCategory: "PARISH_WORKER", is_orang_asli: false, date_commenced: "2015-01-01", ...o });
const staff = (o: Partial<ThirteenthInput> = {}): ThirteenthInput =>
  ({ payrollCategory: "HQ_STAFF", is_orang_asli: false, date_commenced: "2015-01-01", ...o });

const due = (emp: ThirteenthInput, rows = FLAT, year = 2026) =>
  thirteenthMonthFor(emp, year, rows);

// ── Orang Asli ───────────────────────────────────────────────────────────

test("Orang Asli get no 13th month, however long they have served", () => {
  const long = due({ payrollCategory: "PARISH_WORKER", is_orang_asli: true,
                     date_commenced: "2009-03-01" });
  assert.equal(long.entitled, false);
  assert.equal(long.fraction, 0);
  assert.match(long.reason, /Orang Asli/);
  assert.equal(long.monthsInYear, 12, "service is still counted, so the sheet can say so");
});

test("being Orang Asli settles it before the floor is reached", () => {
  // "Penolong Pastor OA" is a real designation on this payroll, so the two
  // do meet. Exclusion wins.
  const both = due({ payrollCategory: "PASTOR", is_orang_asli: true,
                     date_commenced: "2010-01-01" });
  assert.equal(both.entitled, false);
  assert.equal(both.basis, "ORANG_ASLI");
});

// ── The floor, which is not one number ───────────────────────────────────

test("ministry clears at three months; HQ staff at six", () => {
  assert.equal(minMonthsFor("PASTOR"), MIN_MONTHS_MINISTRY);
  assert.equal(minMonthsFor("PARISH_WORKER"), MIN_MONTHS_MINISTRY);
  assert.equal(minMonthsFor("HQ_STAFF"), MIN_MONTHS_STAFF);
  assert.equal(minMonthsFor(null), MIN_MONTHS_STAFF, "an unknown category takes the higher floor");
  assert.equal(MIN_MONTHS_MINISTRY, 3);
  assert.equal(MIN_MONTHS_STAFF, 6);
});

test("a pastor of four months is paid four twelfths, and used not to be", () => {
  // The rule this replaces gave a pastor the whole bonus or none of it, on
  // twelve months of service. One pastor on the live payroll joined in
  // September 2026 and was owed nothing under it.
  const r = due(pastor({ date_commenced: "2026-09-01" }));
  assert.equal(r.monthsInYear, 4);
  assert.equal(r.entitled, true);
  assert.equal(r.fraction, 4 / 12);
  assert.equal(r.basis, "MINISTRY");
});

test("three months is the ministry floor and is itself entitled", () => {
  const three = due(parishWorker({ date_commenced: "2026-10-01" }));
  assert.equal(three.monthsInYear, 3);
  assert.equal(three.entitled, true);
  assert.equal(three.fraction, 3 / 12);

  const two = due(parishWorker({ date_commenced: "2026-11-01" }));
  assert.equal(two.monthsInYear, 2);
  assert.equal(two.entitled, false, "below the floor, nothing at all");
  assert.equal(two.fraction, 0);
});

test("six months is the staff floor, and three does not clear it", () => {
  const six = due(staff({ date_commenced: "2026-07-01" }));
  assert.equal(six.entitled, true);
  assert.equal(six.fraction, 6 / 12);

  const three = due(staff({ date_commenced: "2026-10-01" }));
  assert.equal(three.monthsInYear, 3);
  assert.equal(three.entitled, false, "the ministry floor is not theirs");
});

test("a pastor who joined on 1 January is entitled for that year", () => {
  const r = due(pastor({ date_commenced: "2026-01-01" }));
  assert.equal(r.monthsInYear, 12);
  assert.deepEqual([r.entitled, r.fraction], [true, 1]);
});

test("a pastor who joined part-way through January is too", () => {
  // A month counts when any of it was worked, so the 20th is not a different
  // answer from the 1st.
  assert.equal(due(pastor({ date_commenced: "2026-01-20" })).fraction, 1);
});

test("a fresh engagement starts the count again", () => {
  // Resigned, then offered an assignment in November. Two months of the new
  // engagement is below the ministry floor, and having once been a pastor
  // for years does not carry across: the date on the record is the one that
  // counts, which is why it must be the current engagement.
  const r = due(pastor({ date_commenced: "2026-11-01" }));
  assert.equal(r.entitled, false);
  assert.match(r.reason, /3 are needed/);
});

test("somebody who joins after the year has ended gets nothing for it", () => {
  const r = due(staff({ date_commenced: "2027-02-01" }));
  assert.equal(r.monthsInYear, 0);
  assert.equal(r.entitled, false);
});

// ── What the bonus is paid on ────────────────────────────────────────────

test("one salary all year is its own average", () => {
  // Eighty of the eighty-four on this payroll. The averaging must be a no-op
  // for them or it is a change to everybody's bonus.
  assert.equal(thirteenthMonthBaseForYear(FLAT, staff(), 2026), 3000);
  assert.equal(due(staff()).base, 3000);
});

test("a salary that moved is paid at the rate of the last month served", () => {
  // Ten months at one salary and two at a higher one after a reassignment
  // in November. From 2027 the bonus is a thirteenth payment of the salary
  // somebody is on, so it is November's -- the whole rise on the strength of
  // two months at it. That consequence is deliberate; the church's position
  // in December 2026 is that short service is dealt with by the floors and
  // the pro-rating and by nothing else.
  const rows = [row("2027-08-01", 1980), row("2027-11-01", 3280)];
  const base = thirteenthMonthBaseForYear(rows, pastor({ date_commenced: "2023-01-01" }), 2027);
  assert.equal(base, 3280, "December's rate, not a blend of the year");
});

test("2025 and earlier still average, which is the rule they were under", () => {
  // The last-month rule starts in 2026. Before it, a bonus was averaged over
  // the months served, and a sheet for one of those years still shows that.
  // See THIRTEENTH_BASE_FROM_YEAR.
  const rows = [row("2025-08-01", 1980), row("2025-11-01", 3280)];
  const who = pastor({ date_commenced: "2023-01-01" });
  // Ten months at 1,980 and two at 3,280.
  assert.equal(thirteenthMonthBaseForYear(rows, who, 2025),
               round2((10 * 1980 + 2 * 3280) / 12));
});

test("the boundary is a year, not a date somebody has to remember", () => {
  const who = pastor({ date_commenced: "2023-01-01" });
  const before = THIRTEENTH_BASE_FROM_YEAR - 1;
  const pair = (y: number) => [row(y + "-08-01", 1980), row(y + "-11-01", 3280)];
  const averaged = thirteenthMonthBaseForYear(pair(before), who, before);
  const lastMonth = thirteenthMonthBaseForYear(
    pair(THIRTEENTH_BASE_FROM_YEAR), who, THIRTEENTH_BASE_FROM_YEAR);
  assert.ok(averaged < lastMonth, "the old rule pays less where a salary rose late");
});

test("somebody who left takes the rate of their last month, not December's", () => {
  // The last month SERVED, which for a leaver is not the last month of the
  // year. A rise dated after they had gone is not theirs.
  const rows = [row("2026-01-01", 1980), row("2026-11-01", 3280)];
  const left = pastor({ date_commenced: "2023-01-01", resigned_date: "2026-09-30" });
  assert.equal(thirteenthMonthBaseForYear(rows, left, 2026), 1980);
});

test("the earliest row reaches back over the months before it", () => {
  // The import dated most salaries 1 August 2026. Without reaching back, the
  // seven months before it would have no salary at all and the average would
  // be taken over five.
  const rows = [row("2026-08-01", 1980)];
  assert.equal(thirteenthMonthBaseForYear(rows, staff(), 2026), 1980);
});

test("a joiner's part year is counted once, in the fraction", () => {
  // The base is a whole month at their rate; the part year is the fraction.
  // Shrinking the base as well would charge them for their absence twice.
  const joined = staff({ date_commenced: "2026-07-01" });
  assert.equal(thirteenthMonthBaseForYear(FLAT, joined, 2026), 3000);
  const r = due(joined);
  assert.equal(r.base * r.fraction, 1500, "half a month's salary, not a quarter");
});

test("the parts are averaged the same way the figure is", () => {
  // The pastor this was raised for: an increment that began in July, so the
  // bonus is six months at one rate and six at another. The sheet had no
  // column to explain itself in and put the whole difference on the basic,
  // which read as a cut to his base salary that never happened.
  const rows = [
    { effective_from: "2011-07-01", base_salary: 1950, increment_carried: 1270,
      increment_current: 0, experience_bonus: 180, family_allowance: 300, stm_allowance: 0 },
    { effective_from: "2025-07-01", base_salary: 1950, increment_carried: 1270,
      increment_current: 110, experience_bonus: 180, family_allowance: 300, stm_allowance: 0 },
  ];
  const who = { date_commenced: "2011-07-01", resigned_date: null };
  // Dated 2025: averaging governed 2026 when this was written and now stops
  // at 2025. The fault and the arithmetic are unchanged.
  const parts = thirteenthMonthPartsForYear(rows, who, 2025, 7)!;

  assert.equal(parts.basic, 1950, "the base salary did not move, and must not appear to");
  assert.equal(parts.current, 55, "half a year of a RM110 award, which is the real reason");
  assert.equal(parts.carried, 1270);
  assert.equal(parts.gross, 3755);
  assert.equal(parts.gross, thirteenthMonthBaseForYear(rows, who, 2025),
    "and the parts add up to the figure beside them");
});

test("there is nothing to average once the bonus is December's pay", () => {
  const rows = [row("2015-01-01", 3000)];
  assert.equal(thirteenthMonthPartsForYear(rows, staff(), 2027), null,
    "the caller already has December's own parts");
});

test("no salary on record is a base of nought, not a crash", () => {
  assert.equal(thirteenthMonthBaseForYear([], staff(), 2026), 0);
  assert.equal(due(staff(), []).base, 0);
});

test("the STM allowance is left out of the base", () => {
  // A secondment allowance is not wage, so it is not paid a thirteenth time.
  const rows = [{ ...row("2015-01-01", 3000), stm_allowance: 2060 }];
  assert.equal(thirteenthMonthBaseForYear(rows, staff(), 2026), 3000);
});

// ── Counting the months ──────────────────────────────────────────────────

test("leaving part-way through ends the count at that month", () => {
  assert.equal(monthsOnPayroll(
    { date_commenced: "2015-01-01", resigned_date: "2026-06-20" }, 2026), 6);
});

test("joining and leaving inside the year counts only the span", () => {
  assert.deepEqual(servedMonths(
    { date_commenced: "2026-04-01", resigned_date: "2026-09-30" }, 2026), [4, 5, 6, 7, 8, 9]);
});

test("leaving before the year began is none of it", () => {
  assert.deepEqual(servedMonths(
    { date_commenced: "2010-01-01", resigned_date: "2025-11-30" }, 2026), []);
});

test("a missing commencement date reads as the whole year", () => {
  // Every employee on this payroll has one, and the run says so loudly when
  // somebody does not. Withholding a bonus over a blank field would be the
  // quiet failure, so the generous reading is deliberate.
  assert.equal(monthsOnPayroll({ date_commenced: null }, 2026), 12);
});

test("the reason always says something, entitled or not", () => {
  const all: ThirteenthInput[] = [
    pastor({ date_commenced: "2026-11-01" }),
    staff({ date_commenced: "2026-08-01" }),
    staff({ date_commenced: "2026-03-01" }),
    { payrollCategory: "PARISH_WORKER", is_orang_asli: true, date_commenced: "2015-01-01" },
  ];
  for (const e of all) {
    const r = due(e);
    assert.ok(r.reason.length > 20, `a reason worth reading for ${JSON.stringify(e)}`);
    assert.equal(r.fraction > 0, r.entitled, "entitled and fraction must agree");
  }
});
