/**
 * Who the directory is showing.
 *
 * The page used to hold one filter chip at a time and three sorts. That
 * answers "who earns most" but not "which pastors between 40 and 55 have
 * served over ten years", which is the question actually being asked when
 * somebody is planning increments, retirements or a budget. So the chips
 * select together rather than one at a time, and salary, age and service
 * each take a range beside the sort they already had.
 *
 * Pure, and separate from the page, because a filter that quietly drops
 * somebody is not visible in the result -- you get a shorter list, not an
 * error. It is the kind of thing that has to be tested rather than eyeballed.
 */

import {
  stillOnStrength, todayIso, type Leavable,
} from "@/lib/payroll/employment";

export type PeopleTag =
  | "PASTOR" | "STAFF" | "CONTRACT" | "OFFICE" | "CHURCH" | "RETIREE" | "NO_EPF"
  | "RESIGNED" | "RETIRED";

/**
 * Chips in the same group ask the same question, so they widen each other;
 * chips in different groups narrow.
 *
 * "Pastor and Staff" means both rolls -- one question, two answers. "Pastor
 * and No EPF" means the pastors who are also past contributing: two
 * questions, and only the people answering both. Plain OR across everything
 * could not say the second, and plain AND could not say the first.
 */
export const TAG_GROUP: Record<PeopleTag, string> = {
  PASTOR: "roll", STAFF: "roll",
  CONTRACT: "terms", RETIREE: "terms",
  NO_EPF: "epf",
  RESIGNED: "status", RETIRED: "status",
  OFFICE: "posting", CHURCH: "posting",
};

/** Both ends optional: "over 3,000" and "under 50" are ranges too. */
export interface NumRange { min: number | null; max: number | null }

export const ANY: NumRange = { min: null, max: null };

export function rangeIsSet(r: NumRange): boolean {
  return r.min !== null || r.max !== null;
}

/** Only the fields the filter reads, so a test does not need a whole record. */
export interface FilterablePerson extends Leavable {
  /** ACTIVE, RESIGNED or RETIRED -- see lib/payroll/employment. */
  status: string;
  /** The last day worked, whatever the reason. Null while they are here. */
  resigned_date: string | null;
  employer_id: string | null;
  is_pastor: boolean;
  is_staff: boolean;
  employment_type: "PERMANENT" | "CONTRACT";
  posting_type: "CHURCH" | "OFFICE" | "OTHER";
  epf_retiree_contract: boolean;
}

/** What the ranges are measured against, worked out once per person. */
export interface PersonFacts {
  /** Gross per month, or null where no salary is on record. */
  gross: number | null;
  /** Whole years, or null without a date of birth. */
  age: number | null;
  /** Whole months of service, or null without a commencement date. */
  serviceMonths: number | null;
  /** Everything the search box looks through, already lowercased. */
  haystack: string;
  /**
   * False where the employee half of EPF has stopped.
   *
   * Not a column: it is the EPF rule's own answer, which is that somebody
   * is retired once they hold a retired pastor's contract OR have reached
   * their own retirement age -- 70 for a ministry role, 60 otherwise --
   * unless they have elected to keep contributing. Four people here are
   * past it on age and one on the contract alone, and nothing short of
   * running the rule separates them from the rest.
   */
  contributesEpf: boolean | null;
}

export interface PeopleFilter {
  search: string;
  /**
   * FORMER is "has left", not "was marked as having left". Somebody carrying
   * a retirement date three months off is still on the strength, and belongs
   * under Active until the day arrives.
   */
  status: "ACTIVE" | "FORMER" | "ALL";
  employerId: string;
  /** Empty means no tag filter. Several means ANY of them — "either". */
  tags: readonly PeopleTag[];
  missingOnly: boolean;
  salary: NumRange;
  age: NumRange;
  /** In MONTHS. The page offers years and converts, so 2.5 years is sayable. */
  service: NumRange;
}

export const EMPTY_FILTER: PeopleFilter = {
  search: "", status: "ACTIVE", employerId: "", tags: [], missingOnly: false,
  salary: ANY, age: ANY, service: ANY,
};

/**
 * Whole years lived by `on`. Birthday not yet reached this year is a year
 * younger, which is the only reading anybody means by "aged 55".
 */
export function ageYearsAt(dob: string | null | undefined, on: Date): number | null {
  if (!dob) return null;
  const d = new Date(dob + (dob.length === 10 ? "T00:00:00" : ""));
  if (Number.isNaN(d.getTime())) return null;
  let y = on.getFullYear() - d.getFullYear();
  const m = on.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < d.getDate())) y--;
  return y < 0 ? null : y;
}

/**
 * Whole months served by `on`, counted from the current engagement's start.
 *
 * The same date the Service sort already reads, so the range narrows exactly
 * what the arrow orders. Somebody who left and came back is counted on the
 * engagement they are on now, which is what the column beside it shows.
 */
export function serviceMonthsAt(
  commenced: string | null | undefined, on: Date,
): number | null {
  if (!commenced) return null;
  const d = new Date(commenced + (commenced.length === 10 ? "T00:00:00" : ""));
  if (Number.isNaN(d.getTime())) return null;
  let months = (on.getFullYear() - d.getFullYear()) * 12 + (on.getMonth() - d.getMonth());
  if (on.getDate() < d.getDate()) months--;
  return months < 0 ? 0 : months;
}

/**
 * Does a value fall in the range?
 *
 * A record with nothing on it fails any range that is set, and passes when
 * none is. Somebody with no date of birth is not aged nought, and letting
 * them through "under 30" would put them in a list they do not belong in --
 * the same reasoning that sorts a blank record last rather than first.
 */
export function inRange(value: number | null, r: NumRange): boolean {
  if (!rangeIsSet(r)) return true;
  if (value === null) return false;
  if (r.min !== null && value < r.min) return false;
  if (r.max !== null && value > r.max) return false;
  return true;
}

/** Does one chip describe this person? */
function tagHolds(p: FilterablePerson, facts: PersonFacts, t: PeopleTag): boolean {
  if (t === "PASTOR") return p.is_pastor;
  if (t === "STAFF") return p.is_staff;
  if (t === "CONTRACT") return p.employment_type === "CONTRACT";
  if (t === "OFFICE") return p.posting_type === "OFFICE";
  if (t === "CHURCH") return p.posting_type === "CHURCH";
  // Not the same thing as the Retired chip below. This one is somebody
  // engaged ON a retired pastor's contract -- migration 304, the flag EPF
  // reads -- who is working. "Retired" is somebody who has stopped.
  if (t === "RETIREE") return p.epf_retiree_contract;
  if (t === "NO_EPF") return facts.contributesEpf === false;
  if (t === "RESIGNED") return p.status === "RESIGNED";
  if (t === "RETIRED") return p.status === "RETIRED";
  return false;
}

/**
 * Tags match by group: any within one, all across them. Groups nobody has
 * selected from do not filter at all.
 */
export function matchesTags(
  p: FilterablePerson, facts: PersonFacts, tags: readonly PeopleTag[],
): boolean {
  if (tags.length === 0) return true;
  const byGroup = new Map<string, PeopleTag[]>();
  for (const t of tags) {
    const g = TAG_GROUP[t];
    const cur = byGroup.get(g);
    if (cur) cur.push(t); else byGroup.set(g, [t]);
  }
  for (const group of byGroup.values()) {
    if (!group.some(t => tagHolds(p, facts, t))) return false;
  }
  return true;
}

export function matchesFilter(
  p: FilterablePerson, facts: PersonFacts, f: PeopleFilter, missingDetails: boolean,
  /** The day "still here" is judged against. Injectable so tests can fix it. */
  on: string = todayIso(),
): boolean {
  // A tag that selects former staff has to be able to show them, or ticking
  // "Resigned" under "Active" returns nothing and looks broken.
  const wantsLeavers = f.tags.includes("RESIGNED") || f.tags.includes("RETIRED");
  if (f.status !== "ALL" && !wantsLeavers) {
    // Asked of the date, not the flag: a leaving date that has not arrived
    // is somebody still being paid, and dropping them out of Active the
    // moment it was keyed took them off the payroll months early.
    const here = stillOnStrength(p, on);
    if (f.status === "ACTIVE" ? !here : here) return false;
  }
  if (f.employerId && p.employer_id !== f.employerId) return false;
  if (!matchesTags(p, facts, f.tags)) return false;
  if (f.missingOnly && !missingDetails) return false;
  if (!inRange(facts.gross, f.salary)) return false;
  if (!inRange(facts.age, f.age)) return false;
  if (!inRange(facts.serviceMonths, f.service)) return false;
  if (!f.search) return true;
  return facts.haystack.includes(f.search.toLowerCase().trim());
}

/** One line saying what is being shown, for the page to print under the chips. */
export function describeFilter(f: PeopleFilter, today: Date = new Date()): string[] {
  const out: string[] = [];
  const money = (n: number) => "RM" + n.toLocaleString("en-MY");
  const band = (r: NumRange, lo: (n: number) => string, hi?: (n: number) => string) =>
    r.min !== null && r.max !== null ? `${lo(r.min)} to ${(hi ?? lo)(r.max)}`
    : r.min !== null ? `${lo(r.min)} and above`
    : r.max !== null ? `up to ${(hi ?? lo)(r.max)}` : "";
  if (rangeIsSet(f.salary)) out.push("gross " + band(f.salary, money));
  if (rangeIsSet(f.age)) out.push("aged " + band(f.age, n => String(n)) + " years");
  if (rangeIsSet(f.service)) {
    const yrs = (n: number) => {
      const y = Math.floor(n / 12), m = n % 12;
      return m === 0 ? `${y}y` : y === 0 ? `${m}m` : `${y}y ${m}m`;
    };
    out.push("served " + band(f.service, yrs));
  }
  void today;
  return out;
}
