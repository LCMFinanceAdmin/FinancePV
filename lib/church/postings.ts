// Where somebody has served, and for how long altogether.
//
// LCM moves its pastors and parish workers between congregations, and a
// transfer is not a new career. So involvement runs from the FIRST posting
// and carries across every move after it.
//
//   How long with LCM   — from the first posting on record, or
//                         `people.date_joined` where the postings have no
//                         dates yet. It does not reset on a transfer.
//   Where, and when     — the postings themselves, each a period at a
//                         congregation.
//
// WHAT THIS FIGURE IS NOT. It is a record of involvement, and it is not what
// any entitlement is counted on. A person who resigns and is later taken
// back keeps the record of the whole — the church knows how long they have
// been part of it — but their 13th month, their increments and their
// appreciation award all count from the NEW engagement. Those three read
// `payroll_employees.date_commenced` and `increment_count_from`, not this.
//
// Leave is the exception, and deliberately: the bands count a returning
// pastor's earlier service, so fifteen years and a year away is still the
// top band. See `leaveServiceFrom` in lib/payroll/service.ts, which says so
// and mirrors `service_start_for` in migration 266.
//
// The rows are `person_congregations`, the same ones the People Directory
// calls church membership. A posting IS a period at a congregation, and a
// second table for pastors would be two records of one fact.
//
// WHAT THE DATA DOES NOT YET SAY. Of the sixty-nine posting rows on record,
// not one carries a start date: they were entered as "where this person is",
// before there was anywhere to put "since when". So a posting whose dates are
// missing is reported as missing — never as beginning when the person joined,
// and never quietly dropped from a total. A cumulative figure that skipped
// the undated postings would be the worst of the three answers, because it
// would look complete.

export interface PostingRow {
  /** The congregation's name, or null where the row points nowhere. */
  congregation: string | null;
  role?: string | null;
  start_date: string | null;
  end_date: string | null;
  is_primary?: boolean | null;
}

export interface PostingSpan {
  row: PostingRow;
  /** Whole months served, or null where a date is missing. */
  months: number | null;
  /** True where nothing has ended it. */
  current: boolean;
  /**
   * "Nov 2026 — present", "Jan 2019 — Oct 2026", "until Oct 2026 · start not
   * recorded", "dates not recorded".
   */
  period: string;
}

export interface PostingHistory {
  /** Newest first; undated postings last, since they cannot be placed. */
  postings: PostingSpan[];
  /** Months across the postings that CAN be added up. */
  countedMonths: number;
  /** Postings left out of that total because a date is missing. */
  uncounted: number;
  /** One line for a footnote, or null where everything could be counted. */
  caveat: string | null;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function stamp(d: Date): string {
  return `${MONTH[d.getMonth()]} ${d.getFullYear()}`;
}

/** Whole months between two dates, never below zero. */
function monthsBetween(from: Date, to: Date): number {
  const m = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth())
    - (to.getDate() < from.getDate() ? 1 : 0);
  return Math.max(0, m);
}

/** Years and months, as somebody would say it. */
export function inYears(months: number): string {
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m} month${m === 1 ? "" : "s"}`;
  if (m === 0) return `${y} year${y === 1 ? "" : "s"}`;
  return `${y} year${y === 1 ? "" : "s"} ${m} month${m === 1 ? "" : "s"}`;
}

/**
 * How long somebody has been with LCM, across every posting.
 *
 * A record of involvement, not an entitlement. The 13th month, the increments
 * and the appreciation award all count from the current engagement — see the
 * header. This is the figure that says how long the church has known them.
 */
export function lcmService(
  dateJoined: string | null,
  today: Date = new Date(),
): { months: number; label: string } | null {
  const start = parse(dateJoined);
  if (!start) return null;
  const months = monthsBetween(start, today);
  return { months, label: `${stamp(start)} · ${inYears(months)} with LCM` };
}

/**
 * Where involvement with LCM begins.
 *
 * The first posting on record, because that is the day somebody started —
 * `people.date_joined` is what was keyed before the postings carried dates,
 * and it stands in only while they do not. Where both are known and they
 * disagree, the disagreement is reported rather than resolved: one of the
 * two is wrong, and a function cannot tell which.
 */
export function involvementFrom(
  dateJoined: string | null,
  rows: readonly PostingRow[],
): { from: string | null; source: "first posting" | "directory" | "none"; disagreement: string | null } {
  const starts = rows.map(r => r.start_date).filter((d): d is string => !!d).sort();
  const earliest = starts[0] ?? null;
  if (!earliest) {
    return { from: dateJoined, source: dateJoined ? "directory" : "none", disagreement: null };
  }
  const disagreement = dateJoined && dateJoined !== earliest
    ? `The directory has them joining ${dateJoined}; the earliest posting on record`
      + ` starts ${earliest}.`
    : null;
  return { from: earliest, source: "first posting", disagreement };
}

/** The postings, in the order somebody reads them, with what can be counted. */
export function postingHistory(
  rows: readonly PostingRow[],
  today: Date = new Date(),
): PostingHistory {
  const spans: PostingSpan[] = rows.map(row => {
    const from = parse(row.start_date);
    const to = parse(row.end_date);
    const current = !to;
    if (!from) {
      // An ended posting with no start. It happens the moment somebody is
      // transferred off a posting that was entered before there was
      // anywhere to say when it began: the end is known and the beginning
      // is not. Saying "dates not recorded" of it would throw away the one
      // date there is.
      return {
        row, months: null, current,
        period: to ? `until ${stamp(to)} · start not recorded` : "dates not recorded",
      };
    }
    return {
      row,
      months: monthsBetween(from, to ?? today),
      current,
      period: `${stamp(from)} — ${to ? stamp(to) : "present"}`,
    };
  });

  // Newest first by start date; everything undated falls to the bottom,
  // because there is no honest place to put it in a sequence.
  spans.sort((a, b) => {
    const as = a.row.start_date, bs = b.row.start_date;
    if (as && bs) return bs.localeCompare(as);
    if (as) return -1;
    if (bs) return 1;
    return (a.row.congregation ?? "").localeCompare(b.row.congregation ?? "");
  });

  const counted = spans.filter(s => s.months !== null);
  const countedMonths = counted.reduce((t, s) => t + (s.months ?? 0), 0);
  const uncounted = spans.length - counted.length;

  return {
    postings: spans,
    countedMonths,
    uncounted,
    caveat: uncounted === 0 ? null
      : `${uncounted} posting${uncounted === 1 ? " has" : "s have"} no dates on record`
        + ` and ${uncounted === 1 ? "is" : "are"} not counted in that total.`,
  };
}
