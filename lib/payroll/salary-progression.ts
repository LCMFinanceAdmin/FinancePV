// How somebody's pay got to where it is.
//
// The salary history printed base_salary under a heading of "Salary" and
// compared one base to the next. For the person in the screenshot that read
//
//     01 Jan 2026   RM4,000.00   no change
//     03 Apr 2023   RM4,000.00   —
//
// while their gross had gone from RM4,080 to RM4,340. Both statements were
// true of the base and neither was true of the pay. "No change" is the worst
// of them: it is not a gap in the table, it is the table answering a question
// nobody asked and sounding certain about it.
//
// So a step carries the GROSS, and the change is the change in gross. The
// parts come with it, because the point of the table is to be checkable: the
// reader should be able to see 4,000 + 260 + 80 and agree that it is 4,340.
//
// WHAT CANNOT BE SHOWN. increment_carried is an accumulation. It is the sum
// of awards from earlier years and nothing records them one by one — see the
// header of scripts/increment-worksheet.ts, which says the same thing of the
// same column: "This cannot be derived. The import did not carry the
// breakdown and nothing else records it." A view that implied otherwise would
// send somebody looking for a year-by-year history that is not there, so
// `carriedIsAccumulated` is set and the page says so in words.

import { fullGross } from "@/lib/payroll/calc";

/** Only the fields a progression needs; PayrollSalary has more. */
export interface SalaryRow {
  id?: string;
  effective_from: string;
  created_at?: string | null;
  reason?: string | null;
  base_salary: number;
  increment_carried: number;
  increment_current: number;
  experience_bonus: number;
  family_allowance: number;
  stm_allowance: number;
}

/**
 * The parts of the gross, in the order they are shown.
 *
 * Two labels each. The long one names the part on its own; the short one goes
 * in a line of several under a figure, where "+RM180.00 increments carried,
 * +RM80.00 increment this year" wrapped to three lines and pushed the reason
 * off the side of the table.
 */
export const PART_LABEL = {
  base_salary: "base",
  increment_carried: "increments carried",
  increment_current: "increment this year",
  experience_bonus: "experience",
  family_allowance: "family allowance",
  stm_allowance: "STM allowance",
} as const;
export const PART_SHORT = {
  base_salary: "base",
  increment_carried: "carried",
  increment_current: "this year",
  experience_bonus: "experience",
  family_allowance: "family",
  stm_allowance: "STM",
} as const;
export type PartKey = keyof typeof PART_LABEL;
export const PART_KEYS = Object.keys(PART_LABEL) as PartKey[];

export interface PartMove {
  key: PartKey;
  label: string;
  /** For a line of several, where the long label does not fit. */
  short: string;
  delta: number;
}

export interface ProgressionStep {
  row: SalaryRow;
  gross: number;
  /** Increments carried plus this year's, the figure the reader asks about. */
  increments: number;
  /** Experience, family and STM together. */
  allowances: number;
  /** Change in GROSS against the previous step, or null for the first. */
  change: number | null;
  /** Which parts moved, so the change can be named and not just counted. */
  moves: PartMove[];
  /** True where this row's carried increment is more than one year's award. */
  carriedIsAccumulated: boolean;
}

const n = (v: unknown) => Number(v ?? 0);
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/**
 * Oldest first, by the date the salary took effect.
 *
 * Two rows can share an effective date — a correction keyed after the fact —
 * and then the one recorded later is the later one, which is the same rule
 * `inForceFor` uses to decide which is in force. Ordering them any other way
 * would report the correction as happening before the thing it corrects.
 */
function oldestFirst(rows: readonly SalaryRow[]): SalaryRow[] {
  return [...rows].sort((a, b) => {
    const d = a.effective_from.localeCompare(b.effective_from);
    if (d !== 0) return d;
    return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
  });
}

/**
 * Every recorded change, newest first — the order a history is read in.
 *
 * `change` on each step still compares against the step BELOW it, which is
 * the older one, so the arithmetic runs forwards while the table runs back.
 */
export function salaryProgression(rows: readonly SalaryRow[]): ProgressionStep[] {
  const asc = oldestFirst(rows);
  const steps: ProgressionStep[] = asc.map((row, i) => {
    const prev = i > 0 ? asc[i - 1] : null;
    const gross = round2(fullGross(row));
    const moves: PartMove[] = [];
    if (prev) {
      for (const key of PART_KEYS) {
        const delta = round2(n(row[key]) - n(prev[key]));
        if (delta !== 0) moves.push({ key, label: PART_LABEL[key], short: PART_SHORT[key], delta });
      }
    }
    return {
      row,
      gross,
      increments: round2(n(row.increment_carried) + n(row.increment_current)),
      allowances: round2(
        n(row.experience_bonus) + n(row.family_allowance) + n(row.stm_allowance)),
      change: prev ? round2(gross - round2(fullGross(prev))) : null,
      moves,
      carriedIsAccumulated: n(row.increment_carried) > 0,
    };
  });
  return steps.reverse();
}

export interface ProgressionSummary {
  from: { date: string; gross: number };
  to: { date: string; gross: number };
  /** The whole rise, which is the one figure somebody wants stated. */
  change: number;
  /** How much of the rise was increments rather than base or allowances. */
  fromIncrements: number;
  /** True where there is only one record, so there is no progression to show. */
  singleRecord: boolean;
}

/**
 * The whole story in one line, for above the table.
 *
 * Null where there is nothing to say. Most people have exactly one salary
 * record — 71 of the 87 on the payroll — and for them the history is a single
 * row and a summary would only repeat it.
 */
export function progressionSummary(rows: readonly SalaryRow[]): ProgressionSummary | null {
  const asc = oldestFirst(rows);
  if (asc.length === 0) return null;
  const first = asc[0];
  const last = asc[asc.length - 1];
  const fromGross = round2(fullGross(first));
  const toGross = round2(fullGross(last));
  return {
    from: { date: first.effective_from, gross: fromGross },
    to: { date: last.effective_from, gross: toGross },
    change: round2(toGross - fromGross),
    fromIncrements: round2(
      (n(last.increment_carried) + n(last.increment_current))
      - (n(first.increment_carried) + n(first.increment_current))),
    singleRecord: asc.length < 2,
  };
}
