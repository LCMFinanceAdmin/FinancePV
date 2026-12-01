// What an annual increment is worth, and when each one falls due.
//
// Until now the two increment columns on a salary row were keyed by hand off
// the paper record, and nothing in the app knew what they ought to be. The
// scale is a policy, not a derivation from anything else in the database, so
// it is written down once here and read from wherever somebody needs to be
// told what a person is entitled to.
//
// The scale, as the church states it:
//
//     years 1 to 7     RM 90 a year
//     years 8 to 14    RM 100 a year
//     year 15 onwards  RM 110 a year
//
// and the timing: an increment falls in January for somebody whose letter of
// employment commences between January and June, and in July for somebody
// whose letter falls between July and December — in both cases starting the
// year AFTER the one they commenced in. That half of the rule already exists
// as `incrementEffectiveMonth`, and this file calls it rather than restating
// it, because a second copy of a date rule is a second answer waiting to be
// given.
//
// WHAT THIS DOES NOT DO. It does not award anything. Nothing here writes a
// salary revision or changes a figure; it says what the scale comes to, and a
// person decides. Two reasons. An increment is a decision the church makes,
// not an arithmetic consequence — somebody on a contract does not receive one
// at all, and whether a reassigned contract worker's earlier years are
// credited is a judgement nobody should discover being made silently by a
// helper function. And the keyed figures on the live payroll came off the
// paper record; where they and the scale disagree, the disagreement is worth
// seeing rather than overwriting.

import { incrementEffectiveMonth } from "@/lib/payroll/calc";

export interface IncrementBand {
  /** The last year of service this rate covers. */
  throughYear: number;
  /** Ringgit added to the monthly salary by each award in the band. */
  amount: number;
}

export const INCREMENT_SCALE: readonly IncrementBand[] = [
  { throughYear: 7, amount: 90 },
  { throughYear: 14, amount: 100 },
  { throughYear: Number.POSITIVE_INFINITY, amount: 110 },
];

/** What the award in a given year of service is worth. Year 1 is the first. */
export function incrementForYear(serviceYear: number): number {
  if (serviceYear < 1) return 0;
  for (const band of INCREMENT_SCALE) if (serviceYear <= band.throughYear) return band.amount;
  return INCREMENT_SCALE[INCREMENT_SCALE.length - 1].amount;
}

export interface IncrementAward {
  /** The year it takes effect. */
  year: number;
  /** 1 or 7 — the month it takes effect, from the commencement date. */
  month: number;
  /** Which year of service this award is for. The first award is year 1. */
  serviceYear: number;
  /** Ringgit a month. */
  amount: number;
}

export interface IncrementSchedule {
  /** 1 or 7, the cycle this person is on. */
  month: number;
  /** Every award due up to and including the period asked about, oldest first. */
  awards: IncrementAward[];
  /**
   * Everything awarded before the current period, which is what the carried
   * column holds.
   */
  carried: number;
  /** The award effective in the current period, which is the other column. */
  current: number;
  /** Carried plus current — the whole of the increment in the monthly gross. */
  total: number;
  /**
   * The next award not yet due, for saying when the figure changes again.
   * There is always one: the scale has no last band and service has no cap.
   */
  next: IncrementAward;
}

/**
 * Every increment the scale puts on somebody by a given month.
 *
 * `carried` and `current` line up with the two columns on a salary row: the
 * current period's award on its own, and everything before it in one figure.
 * The period is the twelve months beginning in the person's increment month,
 * which is the same period `incrementPeriodOf` uses to decide which award a
 * salary revision belongs to.
 *
 * Null where there is no commencement date, because then there is no cycle to
 * count from and a guess would be worse than silence.
 */
export function incrementSchedule(
  dateCommenced: string | null,
  asOf: { year: number; month: number },
  incrementMonthOverride?: number | null,
): IncrementSchedule | null {
  if (!dateCommenced) return null;
  const started = new Date(dateCommenced);
  if (Number.isNaN(started.getTime())) return null;

  const month = incrementEffectiveMonth(dateCommenced, incrementMonthOverride);
  // The first award falls in the year after the one they commenced in, on
  // their cycle's month. A January joiner waits to the next January; a
  // September joiner to the July after that.
  const firstYear = started.getFullYear() + 1;

  // Which period the date asked about falls in. Before the cycle's month the
  // current period is still the one that opened last year.
  const currentPeriod = asOf.month >= month ? asOf.year : asOf.year - 1;

  const awards: IncrementAward[] = [];
  for (let year = firstYear; year <= currentPeriod; year++) {
    const serviceYear = year - firstYear + 1;
    awards.push({ year, month, serviceYear, amount: incrementForYear(serviceYear) });
  }

  const current = awards.length > 0 && awards[awards.length - 1].year === currentPeriod
    ? awards[awards.length - 1].amount
    : 0;
  const carried = awards.reduce((t, a) => t + a.amount, 0) - current;
  const nextYear = Math.max(firstYear, currentPeriod + 1);
  const nextServiceYear = nextYear - firstYear + 1;

  return {
    month,
    awards,
    carried,
    current,
    total: carried + current,
    next: { year: nextYear, month, serviceYear: nextServiceYear, amount: incrementForYear(nextServiceYear) },
  };
}

/**
 * One line for a form: what the scale says, in words.
 *
 * Deliberately phrased as a statement about the scale rather than about the
 * person — "the scale puts", not "they are owed" — because the figure in the
 * box beside it may be right and the scale's may be the one that is wrong.
 */
export function describeSchedule(s: IncrementSchedule | null): string {
  if (!s) return "No commencement date, so the scale cannot be worked out.";
  if (s.awards.length === 0) {
    return `No increment due yet — the first falls in ${monthName(s.next.month)} ${s.next.year}, at RM${s.next.amount}.`;
  }
  const years = s.awards.length;
  return `${years} award${years === 1 ? "" : "s"} on the scale: RM${s.carried} carried and `
    + `RM${s.current} for the current year, RM${s.total} in all. `
    + `Next: RM${s.next.amount} in ${monthName(s.next.month)} ${s.next.year}.`;
}

function monthName(month: number): string {
  return ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"][month - 1] ?? "?";
}
