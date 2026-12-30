// "How the gross is made up" — the rows, in the order they are read.
//
// The block answers one question: where does this figure come from. It used
// to be a flat list of the five parts and a total, which answered it, but not
// in the order anybody asks it in. Somebody looking at a statement works
// forwards from what they were on to what they are on now:
//
//     Starting base salary
//   + Increment accumulated (since they commenced)
//   + Experience
//   + Allowances
//   + Other income
//   ------------------------------------------------
//   = the gross before this year's increment
//   + Increment <this year>
//   ------------------------------------------------
//   = Gross <this year>
//
// So this year's increment moves to the end, where it is the step between two
// figures rather than one line among five, and the figure it steps from is
// named instead of being left for the reader to add up.
//
// Built here rather than in either renderer because there are two of them —
// the markup the browser prints and the @react-pdf document Share attaches —
// and a statement that said one thing on paper and another by WhatsApp would
// be worse than either.

import { grossPartsAsAt, type GrossBreakdown, type GrossPartAsAt, type GrossPartKey } from "@/lib/payroll/calc";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";

/** The parts, plus the one that is not part of the salary record. */
export type MakeUpKey = GrossPartKey | "other";

export type MakeUpRow =
  /** One of the figures the gross is built from. */
  | { kind: "part"; key: MakeUpKey; label: string; value: number; changedIn: number | null }
  /** The gross before this year's increment. */
  | { kind: "subtotal"; key: null; label: string; value: number; changedIn: null }
  /** The gross as it stands. */
  | { kind: "total"; key: null; label: string; value: number; changedIn: null };

export interface MakeUpArgs {
  /** What each month's gross was made of, January first. */
  parts: (GrossBreakdown | null | undefined)[];
  /**
   * In-gross custom items, month by month, January first.
   *
   * These are in the Gross column — see `in_gross` on the item, and migration
   * 280 — and they are ALREADY INSIDE `parts[].allowances`: the salary record
   * knows nothing about them, but `grossPartsFor` folds them in so the parts
   * add up to the figure in the Gross column.
   *
   * So this row is a SPLIT OUT of allowances, not an addition to them. It was
   * written as an addition, back when the parts really did arrive without the
   * items in them, and when that changed underneath it the block started
   * counting every such item twice — the block totalled more than the Gross
   * column printed beside it, by the whole of the item, every month of every
   * year anyone carried one. Naming the item is still worth a row; adding it
   * again is not.
   *
   * Optional: most people have none, and an absent array is the same as a
   * column of zeroes.
   */
  other?: number[];
  /** The year the sheet is for. */
  year: number;
  /** The year the engagement being paid commenced, or null where unrecorded. */
  startedIn: number | null;
  /**
   * The same figures for the year BEFORE this one, where the caller can say.
   *
   * Only the subtotal's name depends on it. Items start and stop on their own
   * dates rather than the salary's, so one that ran through last year and
   * ended with it leaves nothing in this year to notice -- and the subtotal
   * would be named for a year in which a different figure was paid.
   *
   * Omitted, the block cannot tell, and is conservative wherever an item is
   * in the gross at all: it declines to name last year rather than name it
   * wrongly. Supplied, it names last year whenever the items really were the
   * same, which is the common case for a standing allowance.
   */
  otherLastYear?: number[];
}

const BEFORE_INCREMENT: readonly GrossPartKey[] = ["basic", "carried", "experience", "allowances"];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** What each part is called on the sheet. */
export function makeUpLabel(key: MakeUpKey, year: number, startedIn: number | null): string {
  switch (key) {
    case "basic": return "Starting Base Salary";
    case "carried": return startedIn ? `Increment accumulated (since ${startedIn})` : "Increment accumulated";
    case "current": return `Increment ${year}`;
    case "experience": return "Experience";
    case "allowances": return "Allowances";
    case "other": return "Other income";
  }
}

/**
 * The in-gross custom items as one figure a month, from the expanded map the
 * sheet already holds. Thirteenth-month items (month 13) are not part of a
 * monthly gross and are left out.
 */
export function otherInGrossByMonth(
  byMonth: Record<number, Array<{ type: "allowance" | "deduction"; amount: number | string; in_gross?: boolean }>>,
): number[] {
  return Array.from({ length: 12 }, (_, i) =>
    round2((byMonth[i + 1] ?? [])
      .filter(ci => ci.in_gross)
      .reduce((t, ci) => t + (ci.type === "allowance" ? 1 : -1) * Number(ci.amount || 0), 0)));
}

/**
 * Last year's in-gross items as one figure a month, from the rows themselves.
 *
 * The renderers are handed one year expanded across its months, which is the
 * wrong shape for asking what a DIFFERENT year held. This takes the rows --
 * where a recurring item is one record with its own start and end -- and
 * expands the year asked for. The twelve paid months only: a thirteenth is
 * not part of a monthly gross, and the block is about the monthly gross.
 */
export function otherInGrossForYear(
  items: ReadonlyArray<Parameters<typeof itemAppliesToMonth>[0] & {
    type: "allowance" | "deduction"; amount: number | string; in_gross?: boolean;
  }>,
  year: number,
): number[] {
  const byMonth: Record<number, Array<{ type: "allowance" | "deduction"; amount: number | string; in_gross?: boolean }>> = {};
  for (let m = 1; m <= 12; m++) byMonth[m] = items.filter(it => itemAppliesToMonth(it, year, m));
  return otherInGrossByMonth(byMonth);
}

/**
 * The same walk `grossPartsAsAt` does, for a figure that is not one of its
 * five: take it as it stands in the last month worked, then back through the
 * year while it is unchanged. Reaching the first month worked means it never
 * moved, which is reported as no date rather than as a revision in January.
 */
function otherAsAt(parts: (GrossBreakdown | null | undefined)[], other: number[]): GrossPartAsAt | null {
  const live = parts
    .map((g, i) => ({ month: i + 1, g, v: round2(other[i] ?? 0) }))
    .filter((x): x is { month: number; g: GrossBreakdown; v: number } => !!x.g && x.g.gross > 0);
  if (live.length === 0) return null;
  const value = live[live.length - 1].v;
  let i = live.length - 1;
  while (i > 0 && live[i - 1].v === value) i--;
  // Typed against the five for the renderers' sake; the key is widened by
  // MakeUpRow, which is the only place it is read.
  return { key: "other" as GrossPartKey, value, changedIn: i === 0 ? null : live[i].month };
}

/**
 * The rows, in the order they are shown. Empty where nobody was paid in the
 * year, which is what the renderers test to decide whether to draw the block
 * at all.
 */
export function makeUpRows({ parts, other, year, startedIn, otherLastYear }: MakeUpArgs): MakeUpRow[] {
  const asAt = grossPartsAsAt(parts);
  if (asAt.length === 0) return [];

  const part = (key: GrossPartKey) => asAt.find(p => p.key === key) ?? null;
  const label = (key: MakeUpKey) => makeUpLabel(key, year, startedIn);
  const rows: MakeUpRow[] = [];

  // Only where there is any. A row of zeroes on everybody's statement to
  // serve the one person who has an item would be a column of noise.
  const extra = other && other.some(v => Number(v) !== 0) ? otherAsAt(parts, other) : null;
  const split = extra?.value ?? 0;

  for (const key of BEFORE_INCREMENT) {
    const p = part(key);
    if (!p) continue;
    // The items are already in `allowances`, so showing them on their own row
    // means taking them back out of this one. See `other` on MakeUpArgs.
    const value = key === "allowances" ? round2(p.value - split) : p.value;
    // Where the allowance was nothing but the item, taking it out empties the
    // row, and a 0.00 sitting above the figure it moved to helps nobody.
    if (key === "allowances" && split !== 0 && value === 0) continue;
    rows.push({ kind: "part", key, label: label(key), value, changedIn: p.changedIn });
  }

  if (extra && extra.value !== 0) {
    rows.push({ kind: "part", key: "other", label: label("other"), value: extra.value, changedIn: extra.changedIn });
  }

  const before = round2(rows.reduce((t, r) => t + r.value, 0));
  const current = part("current");
  const increment = current?.value ?? 0;

  // The step is only worth naming where there was one. With no increment this
  // year the two figures are the same, and printing the same number twice in
  // bold reads as a mistake rather than as "nothing changed".
  if (increment !== 0) {
    rows.push({
      kind: "subtotal", key: null, value: before, changedIn: null,
      label: beforeLabel(asAt, year, startedIn, !itemsMatchLastYear(split, otherLastYear)),
    });
  }
  if (current) {
    rows.push({ kind: "part", key: "current", label: label("current"), value: current.value, changedIn: current.changedIn });
  }
  rows.push({ kind: "total", key: null, label: `Gross ${year}`, value: round2(before + increment), changedIn: null });
  return rows;
}

/**
 * Were the in-gross items the same all through last year as they are now?
 *
 * An empty array is not an answer -- it is as likely to mean nobody built it
 * as to mean there were no items -- so it is read as not knowing, where the
 * safe reading is to decline to name last year wherever an item exists.
 */
function itemsMatchLastYear(split: number, otherLastYear?: number[]): boolean {
  if (!otherLastYear || otherLastYear.length === 0) return split === 0;
  return otherLastYear.every(v => round2(Number(v) || 0) === split);
}

/**
 * What to call the figure the increment is added to.
 *
 * Usually it is last year's gross, and saying so is the whole point: it is
 * the figure the person recognises from their own last payslip.
 *
 * It is NOT last year's gross when something else moved during this year —
 * a salary revision, a new allowance — because every part is shown as it
 * stands at the end of the year, so the sum would be a figure that was never
 * paid in the year it names. Nor when they commenced this year, where there
 * is no last year to name. In both cases it is described by what it is
 * instead, which is true in every case and merely less useful in the common
 * one.
 *
 * Nor when a custom item is in the gross. Those start and stop on their own
 * dates rather than the salary's, and one that ran through last year and
 * ended with it leaves nothing behind in this year to notice, so the figure
 * shown would be named for a year in which a larger one was paid. This
 * year's figure is simply not evidence of last year's once an item is
 * involved.
 *
 * Which year's items those were is settled by itemsMatchLastYear, from the
 * caller's `otherLastYear`. Without it the block cannot see an item that ran
 * only last year and stopped, so it declines to name last year wherever an
 * item is in the gross at all.
 */
function beforeLabel(
  asAt: GrossPartAsAt[], year: number, startedIn: number | null, hasOther: boolean,
): string {
  const moved = asAt.some(p => p.key !== "current" && p.changedIn !== null);
  const startedThisYear = startedIn !== null && startedIn >= year;
  return moved || startedThisYear || hasOther
    ? `Gross before Increment ${year}` : `Gross ${year - 1}`;
}
