/**
 * Who is still on the strength, and who has left.
 *
 * Two things are recorded and only together do they mean anything: how
 * somebody left -- resigned, or retired -- and the day they left on. The day
 * is what decides. A status is the reason, not the event.
 *
 * That distinction is the whole point of this file. Treated as a flag, the
 * status answers "are they still here?" wrongly in both directions: a date set
 * in the future belongs to somebody who is still here and still to be paid,
 * and a leaving status with no date at all is not a claim that somebody has
 * gone on any particular day, so nothing can be worked out from it.
 *
 * `owedForRunMonth` in calc.ts has reasoned this out for the payroll run since
 * before there was a retirement to record. This says the same thing for every
 * list that asks who is on the books today, so the run and the lists cannot
 * come to different answers about the same person.
 */

/** A status that says somebody has left, and why. */
export const LEAVING_STATUSES = ["RESIGNED", "RETIRED"] as const;
export type LeavingStatus = (typeof LEAVING_STATUSES)[number];
export type EmploymentStatus = "ACTIVE" | LeavingStatus;

/** What each status is called, and what setting it does. */
export const EMPLOYMENT_STATUSES: readonly {
  key: EmploymentStatus; label: string; hint: string;
}[] = [
  { key: "ACTIVE", label: "Active", hint: "On the payroll." },
  {
    key: "RESIGNED", label: "Resigned",
    hint: "Left of their own accord. Archived from their last day.",
  },
  {
    key: "RETIRED", label: "Retired",
    hint: "Reached retirement. Archived from their last day.",
  },
];

/** The person as any of this needs to see them. */
export interface Leavable {
  status: string;
  /**
   * The last day worked, whatever the reason.
   *
   * Named for resignation because that is the only way there was to leave
   * when the column was added (migration 046) and three records already
   * carry it. It holds a retirement date just as well, and migration 334
   * says so on the column itself.
   */
  resigned_date: string | null;
}

export function isLeavingStatus(status: string): status is LeavingStatus {
  return (LEAVING_STATUSES as readonly string[]).includes(status);
}

/** Today, as the dates on these records are written. */
export const todayIso = (): string => new Date().toISOString().slice(0, 10);

/**
 * Has their last day passed?
 *
 * The day somebody leaves is worked, so it counts -- the same rule `monthDays`
 * applies when it prorates a leaving month, and the reason this compares with
 * `<` rather than `<=`.
 *
 * A leaving status with no date reads as gone. Not because a missing date
 * means anything, but because the alternative is to keep paying a wage on the
 * strength of a record that says somebody has left, which is the worse of the
 * two mistakes. It is the same call `owedForRunMonth` makes.
 */
export function hasLeftBy(emp: Leavable, on: string = todayIso()): boolean {
  if (!isLeavingStatus(emp.status)) return false;
  if (!emp.resigned_date) return true;
  return emp.resigned_date < on;
}

/**
 * Are they on the books on this date?
 *
 * What every "active staff" list wants, and what none of them used to ask:
 * they compared the status with "ACTIVE", so marking a retirement three
 * months ahead dropped somebody out of the payroll the moment it was keyed,
 * months before they had gone anywhere.
 */
export function stillOnStrength(emp: Leavable, on: string = todayIso()): boolean {
  return !hasLeftBy(emp, on);
}

/** Someone who has been given a leaving date that has not arrived yet. */
export function isLeaving(emp: Leavable, on: string = todayIso()): boolean {
  return isLeavingStatus(emp.status) && !!emp.resigned_date && emp.resigned_date >= on;
}

/**
 * "Retires 31 Mar 2027", "Resigned 30 Apr 2026", or nothing for the staying.
 *
 * In the tense the date calls for. A record that says somebody "retired" on a
 * date three months off is a record that reads as wrong, and the reader has
 * no way to tell whether the word or the date is the mistake.
 */
export function leavingNote(emp: Leavable, on: string = todayIso()): string | null {
  if (!isLeavingStatus(emp.status)) return null;
  const future = isLeaving(emp, on);
  const verb = emp.status === "RETIRED"
    ? (future ? "Retires" : "Retired")
    : (future ? "Leaves" : "Resigned");
  if (!emp.resigned_date) {
    return emp.status === "RETIRED" ? "Retired — no date recorded" : "Resigned — no date recorded";
  }
  const d = new Date(emp.resigned_date + "T00:00:00");
  return `${verb} ${d.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" })}`;
}
