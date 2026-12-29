// The MTD tables, as they come out of the database.
//
// payroll_pcb_bands and payroll_pcb_reliefs are snake_case, and the
// arithmetic in pcb-suggest.ts takes camelCase. That is a mapping, and three
// of the four places that read these tables wrote their own copy of it. The
// fourth cast the rows instead -- `as PcbBand[]` -- which TypeScript accepts
// in silence and which produces a band whose `from` is undefined, so
// `bandFor` matches nothing, so the tax is nought.
//
// That cast sat in the batch statement printer. It made the thirteenth
// month's PCB zero on every one of the eighty-five statements the directory
// prints, while the same employee's own page -- which mapped properly --
// showed the real figure. Two renderings of one document disagreeing about
// tax, with nothing on screen to say so, because the compiler was told to
// stop looking.
//
// So: one mapper, exported, and nobody casts these rows again.

import type { PcbBand, PcbReliefs } from "@/lib/payroll/pcb-suggest";

const n = (v: unknown): number => Number(v) || 0;

/** The bands for a year, in the order bandFor walks them. */
export function toPcbBands(rows: readonly Record<string, unknown>[] | null | undefined): PcbBand[] {
  return (rows ?? []).map(b => ({
    from: n(b.from_amount),
    // Null is the open top band and has to stay null: a 0 here would close
    // it and send the highest earners into no band at all.
    to: b.to_amount === null || b.to_amount === undefined ? null : n(b.to_amount),
    m: n(b.m),
    ratePct: n(b.rate_pct),
    bCat13: n(b.b_cat_1_3),
    bCat2: n(b.b_cat_2),
  }));
}

/** A year's reliefs, or null where the year has not been keyed. */
export function toPcbReliefs(row: Record<string, unknown> | null | undefined): PcbReliefs | null {
  if (!row) return null;
  return {
    individual: n(row.individual),
    spouse: n(row.spouse),
    perChild: n(row.per_child),
    perChildInCollege: n(row.per_child_college),
    epfCap: n(row.epf_cap),
    minimumWithheld: n(row.minimum_withheld),
  };
}
