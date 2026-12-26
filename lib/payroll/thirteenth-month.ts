// Who gets a 13th month, and how much of one.
//
// The bonus is one extra month's salary paid in mid-December. Three rules
// decide it, and they are not the same rule:
//
//   Orang Asli      — no 13th month at all.
//   Ministry        — pastors and parish workers, pro-rated by the months they
//                     were on the payroll, with THREE months the floor.
//   HQ staff        — the same, with SIX months the floor.
//
// Below the floor nothing is paid, and the floor is counted on the engagement
// somebody is on now. A pastor who resigned and was later offered a fresh
// assignment starts the count again: three months of the new engagement, not
// three months of having once been a pastor.
//
// SERVICE IS COUNTED IN CALENDAR MONTHS OF THE PAYROLL YEAR, a month counting
// when somebody was employed for any part of it. So joining on 1 January and
// joining on the 20th both give twelve, and a pastor who joined on 1 January
// 2026 is entitled for 2026 — which is the General Manager's reading, confirmed
// in November 2026 against the two pastors it decides.
//
// That one measure does for both rules. A pastor who joined in June 2025 has
// twelve months of 2026 and has also completed twelve months of service; a
// pastor who joined in September 2026 has four of each. The year is the window
// because the bonus belongs to the year, so nothing needs to reach back past it.
//
// THE AMOUNT IS ONE MONTH'S PAY AT THE LAST MONTH SERVED, times that
// fraction — December's salary for anybody still on the payroll. It was
// averaged over the months served for a time, so that a pastor reassigned in
// November at a higher salary did not take the whole bonus at the new rate on
// the strength of two months at it. The church's position, December 2026, is
// that a thirteenth month is the current month's pay and that short service
// is dealt with by the floors above and by nothing else. See
// `thirteenthMonthBaseForYear` below.
//
// What that monthly figure is, and what EPF and PCB come off the bonus,
// belongs to `calc.ts` — see `thirteenthMonthBase`, which leaves the STM
// secondment allowance out, and the `is13thMonth` guard, which is why SOCSO
// and EIS are not contributed on the bonus.

import { thirteenthMonthBase, grossBreakdownForMonth, MINISTRY_CATEGORIES,
  type SalaryComponents, type GrossBreakdown,
  THIRTEENTH_BASE_FROM_YEAR, BONUS_PCB_FROM_YEAR } from "@/lib/payroll/calc";
import { inForceOrEarliest } from "@/lib/payroll/salary-in-force";

export type ThirteenthBasis = "ORANG_ASLI" | "MINISTRY" | "STAFF";

/** The floor for a pastor or a parish worker; below it nothing is paid. */
export const MIN_MONTHS_MINISTRY = 3;
/** The floor for HQ staff. */
export const MIN_MONTHS_STAFF = 6;

/**
 * The floor somebody has to clear, by directory category.
 *
 * The same grouping the EPF retirement age uses, and deliberately the same
 * set rather than a second copy of it: "ministry" means a pastor or a parish
 * worker in both policies. Should the two ever part company, split the set
 * and say in the comment which policy kept which half.
 */
export function minMonthsFor(payrollCategory: string | null): number {
  return MINISTRY_CATEGORIES.has(payrollCategory ?? "")
    ? MIN_MONTHS_MINISTRY : MIN_MONTHS_STAFF;
}

export interface ThirteenthInput {
  /** `people.category`. Sets the floor; see `minMonthsFor`. */
  payrollCategory: string | null;
  is_orang_asli: boolean;
  date_commenced: string | null;
  /** Null while they are still employed. */
  resigned_date?: string | null;
}

export interface ThirteenthEntitlement {
  entitled: boolean;
  /** What fraction of December's gross is paid: 0, 1, or months ÷ 12. */
  fraction: number;
  /** Calendar months of the year they were on the payroll, 0-12. */
  monthsInYear: number;
  /**
   * One month's pay averaged over the months served — what the fraction is
   * taken of. See `thirteenthMonthBaseForYear`.
   */
  base: number;
  basis: ThirteenthBasis;
  /**
   * Why, in one sentence, for the sheet and the run to print.
   *
   * Written for the person reading a payslip rather than for a log: somebody
   * who expected a bonus and did not get one is owed the reason on the same
   * page, not in an audit trail they cannot see.
   */
  reason: string;
}

/** Month index 0-11, or null for an unparseable date. */
function monthIndex(iso: string | null | undefined, year: number): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // Before this year entirely, or after it entirely — clamped by the caller.
  return (d.getFullYear() - year) * 12 + d.getMonth();
}

/**
 * Calendar months of `year` somebody was on the payroll, counting a month in
 * which they were employed for any part of it.
 *
 * A missing commencement date is read as "here all year". It is the only
 * reading that does not quietly withhold a bonus over a blank field, and every
 * employee on the payroll has one — see the check in the run, which says so
 * out loud rather than guessing.
 */
export function servedMonths(
  input: Pick<ThirteenthInput, "date_commenced" | "resigned_date">,
  year: number,
): number[] {
  const start = monthIndex(input.date_commenced, year);
  const end = monthIndex(input.resigned_date ?? null, year);
  // Joined after the year ended, or left before it began: none of it.
  if (start !== null && start > 11) return [];
  if (end !== null && end < 0) return [];
  const first = Math.max(0, start ?? 0);
  const last = Math.min(11, end ?? 11);
  const out: number[] = [];
  for (let m = first; m <= last; m++) out.push(m + 1);   // 1-based months
  return out;
}

export function monthsOnPayroll(
  input: Pick<ThirteenthInput, "date_commenced" | "resigned_date">,
  year: number,
): number {
  return servedMonths(input, year).length;
}

/**
 * One month's pay at the rate of the last month served.
 *
 * The figure the bonus is paid on. A thirteenth month is a thirteenth
 * payment of the salary somebody is on, so it is that salary -- December's,
 * or the last month on the payroll for somebody who left during the year.
 *
 * It was averaged over the months served for a time, so that a rise in
 * November earned two months of itself rather than twelve. The church's
 * position, December 2026, is that a thirteenth month is simply the current
 * month's pay, and that short service is dealt with by the floors and the
 * pro-rating above and by nothing else. That is the rule here.
 *
 * The consequence is deliberate and worth stating: somebody whose salary
 * rose late in the year takes the whole bonus at the new rate.
 *
 * Returns 0 where there is no salary on record for the last month served,
 * which is a statement the caller can act on rather than a crash.
 */
export function thirteenthMonthBaseForYear<
  T extends SalaryComponents & { effective_from: string },
>(
  rows: readonly T[],
  input: Pick<ThirteenthInput, "date_commenced" | "resigned_date">,
  year: number,
): number {
  const months = servedMonths(input, year);
  if (months.length === 0) return 0;

  if (year >= THIRTEENTH_BASE_FROM_YEAR) {
    const row = inForceOrEarliest(rows, year, months[months.length - 1]);
    return row ? thirteenthMonthBase(row) : 0;
  }

  // The old rule, kept for the years it was paid under. See
  // THIRTEENTH_BASE_FROM_YEAR.
  const bases: number[] = [];
  for (const month of months) {
    const row = inForceOrEarliest(rows, year, month);
    if (row) bases.push(thirteenthMonthBase(row));
  }
  if (bases.length === 0) return 0;
  const mean = bases.reduce((t, v) => t + v, 0) / bases.length;
  return Math.round((mean + Number.EPSILON) * 100) / 100;
}

/**
 * The same figure, broken into the parts the yearly sheet has columns for.
 *
 * The sheet shows a 13th-month row like any other: a basic, the increments,
 * the allowances. Where the bonus is averaged those parts have to be averaged
 * the same way, or they do not add up to the figure beside them -- and the
 * sheet, having no column to explain itself in, used to put the whole
 * difference on the basic. A pastor whose increment began in July therefore
 * read as though his BASE SALARY had been cut by RM55 for the bonus, which is
 * not a thing that happened and is exactly the question it provoked.
 *
 * Averaged properly, his increment column shows RM55 instead -- half a year
 * of a RM110 award -- and the row says why it is lower without being asked.
 *
 * The parts come from the same monthly figure `thirteenthMonthBaseForYear`
 * averages, so the two cannot drift: both read the row in force each month
 * with `is13th` set, which is the full gross without the STM allowance.
 */
export function thirteenthMonthPartsForYear<
  T extends SalaryComponents & { effective_from: string },
>(
  rows: readonly T[],
  input: Pick<ThirteenthInput, "date_commenced" | "resigned_date">,
  year: number,
  incrementMonthOverride?: number | null,
): GrossBreakdown | null {
  const months = servedMonths(input, year);
  if (months.length === 0) return null;
  // From the year the bonus became the current month's pay there is nothing
  // to average: the parts are December's own, and the caller already has them.
  if (year >= THIRTEENTH_BASE_FROM_YEAR) return null;

  const parts: GrossBreakdown[] = [];
  for (const month of months) {
    const row = inForceOrEarliest(rows, year, month);
    if (!row) continue;
    parts.push(grossBreakdownForMonth(row, input.date_commenced, 12, true,
      incrementMonthOverride, null, { year, effectiveFrom: row.effective_from }));
  }
  if (parts.length === 0) return null;

  const mean = (of: (p: GrossBreakdown) => number) =>
    Math.round((parts.reduce((t, p) => t + of(p), 0) / parts.length + Number.EPSILON) * 100) / 100;
  const out = {
    basic: mean(p => p.basic), experience: mean(p => p.experience),
    carried: mean(p => p.carried), current: mean(p => p.current),
    allowances: mean(p => p.allowances), gross: 0,
  };
  out.gross = Math.round((out.basic + out.experience + out.carried
    + out.current + out.allowances + Number.EPSILON) * 100) / 100;
  return out;
}

/** Defined in calc, which is below this file; re-exported for its readers. */
export { THIRTEENTH_BASE_FROM_YEAR, BONUS_PCB_FROM_YEAR };

/**
 * The 13th month somebody is entitled to for a year.
 *
 * Always returns an answer, including for the people who get nothing — a
 * fraction of zero with the reason attached, rather than null. The sheet has a
 * row to fill either way, and "no 13th month, Orang Asli" is a different thing
 * to show than an empty cell.
 */
export function thirteenthMonthFor<
  T extends SalaryComponents & { effective_from: string },
>(
  emp: ThirteenthInput,
  year: number,
  /**
   * Every salary row on record for this person, not only December's.
   *
   * Required rather than optional: left to default, a caller that forgot
   * would pay a November rise thirteen times over and nothing would say so.
   * An empty list gives a base of nought, which the reason line reports.
   */
  salaryRows: readonly T[],
): ThirteenthEntitlement {
  const monthsInYear = monthsOnPayroll(emp, year);
  const base = thirteenthMonthBaseForYear(salaryRows, emp, year);
  const months = (n: number) => `${n} month${n === 1 ? "" : "s"}`;

  if (emp.is_orang_asli) {
    return {
      entitled: false, fraction: 0, monthsInYear, base, basis: "ORANG_ASLI",
      reason: "No 13th month — Orang Asli are not in the scheme.",
    };
  }

  const basis: ThirteenthBasis =
    MINISTRY_CATEGORIES.has(emp.payrollCategory ?? "") ? "MINISTRY" : "STAFF";
  const floor = minMonthsFor(emp.payrollCategory);

  if (monthsInYear >= 12) {
    return {
      entitled: true, fraction: 1, monthsInYear, base, basis,
      reason: `Full 13th month — on the payroll for all of ${year}.`,
    };
  }
  if (monthsInYear >= floor) {
    return {
      entitled: true, fraction: monthsInYear / 12, monthsInYear, base, basis,
      reason: `Pro-rated 13th month — ${months(monthsInYear)} of ${year} on the payroll,`
        + ` so ${monthsInYear}/12 of a month's salary.`,
    };
  }
  return {
    entitled: false, fraction: 0, monthsInYear, base, basis,
    reason: `No 13th month — ${months(monthsInYear)} of service in ${year}, and`
      + ` ${floor} are needed before it is pro-rated.`,
  };
}
