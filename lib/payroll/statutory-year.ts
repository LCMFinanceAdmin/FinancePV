/**
 * Which statutory schedule a year is computed on.
 *
 * PERKESO's contribution schedule and the statutory rate config are keyed by
 * year, and somebody has to key each year by hand. Every reader used to ask
 * for its own year and nothing else:
 *
 *     .eq("year", year)
 *
 * which meant a year nobody had keyed yet computed on no schedule at all.
 * That failed two different ways in the same figures. SKBBK fell to RM 0,
 * because DEFAULT_RATES.skbbk_ee is deliberately zero -- a blank deducts
 * nothing and is visibly unset. SOCSO and EIS fell back to flat percentages
 * of actual wage, which is NOT how the schedule works: PERKESO keys it on the
 * band midpoint, so a 2,800 wage pays 13.75 and 48.15, not 14.00 and 49.00.
 * That second failure is silent. It produces figures that look ordinary and
 * are wrong in either direction depending on where the wage sits in its band.
 *
 * So a year with no schedule of its own now inherits one: the latest keyed
 * year at or before it, or the earliest keyed year for a year that predates
 * the record. It is the same shape as inForceOrEarliest for salary rows, and
 * as what scripts/pcb-audit.ts already did alone.
 *
 * Inheriting is not as good as keying the real thing -- PERKESO may change
 * the schedule -- so `inheritedFrom` says when it happened and the sheet
 * tells the reader. But a stated last-known schedule beats a silent wrong
 * one, and it means the sheet computes for every year, past and future,
 * rather than only the years somebody remembered.
 */

import type { ContributionBand, RateConfig } from "@/lib/payroll/calc";

/** A rate row as stored: a RateConfig with the year it was keyed for. */
export type RateRow = RateConfig & { year: number };

export interface StatutorySchedule {
  rates: RateConfig | undefined;
  bands: ContributionBand[];
  /** The year these came from, when it is not the year asked for. */
  inheritedFrom: number | null;
}

/** The keyed year a given year computes on: at or before it, else the earliest. */
export function scheduleYearFor(keyed: readonly number[], year: number): number | null {
  if (keyed.length === 0) return null;
  const years = [...new Set(keyed)].sort((a, b) => a - b);
  let best: number | null = null;
  for (const y of years) if (y <= year) best = y;
  return best ?? years[0];
}

/**
 * The rates a year computes on.
 *
 * When the row is inherited, the SKBBK month fields are reset. They describe
 * when the scheme began IN THE YEAR THEY WERE KEYED FOR -- 2026 carries 6,
 * because SKBBK opened that June -- and carrying them forward unchanged would
 * restart the scheme every June. A year that inherits is a year the scheme
 * was already running through, so it runs from January.
 */
export function ratesForYear(rows: readonly RateRow[], year: number): RateConfig | undefined {
  const y = scheduleYearFor(rows.map(r => r.year), year);
  if (y === null) return undefined;
  const row = rows.find(r => r.year === y);
  if (!row) return undefined;
  if (y === year) return row;
  return { ...row, skbbk_from_month: 1, skbbk_mandatory_to_month: undefined };
}

/** The contribution bands a year computes on. */
export function bandsForYear(
  rows: readonly (ContributionBand & { year: number })[], year: number,
): ContributionBand[] {
  const y = scheduleYearFor(rows.map(r => r.year), year);
  if (y === null) return [];
  return rows.filter(r => r.year === y).sort((a, b) => a.wage_from - b.wage_from);
}

/** Everything a year computes on, and whether it had to borrow it. */
export function scheduleFor(
  rateRows: readonly RateRow[],
  bandRows: readonly (ContributionBand & { year: number })[],
  year: number,
): StatutorySchedule {
  const from = scheduleYearFor(
    [...rateRows.map(r => r.year), ...bandRows.map(b => b.year)], year);
  return {
    rates: ratesForYear(rateRows, year),
    bands: bandsForYear(bandRows, year),
    inheritedFrom: from !== null && from !== year ? from : null,
  };
}
