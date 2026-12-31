// What PCB to suggest for a month nobody has keyed.
//
// LHDN's computerised calculation method for normal remuneration, as set out
// in the guide Finance nominated:
// https://www.talenox.com/blog/malaysia-tax-guide-how-do-i-calculate-pcb-mtd-part-2-of-3/
//
//   PCB for the month = [ (P − M) R + B − (Z + X) ] / (n + 1)
//
//   P = chargeable income for the year
//     = [ ∑(Y − K) + (Y1 − K1) + (Y2 − K2) n ] − [ D + S + QC ]
//
//   Y, K   remuneration and EPF for months already run this year
//   Y1, K1 this month
//   Y2, K2 what each remaining month is expected to be
//   n      months remaining after this one
//   M,R,B  from the band table, by category
//   X      PCB already withheld this year
//   Z      zakat — nil here, and the parameter is deliberately absent
//
// Nothing in this file holds a figure. The bands, the reliefs and the EPF cap
// are passed in from the rates table Finance maintains, the same way the EPF
// and SOCSO rates already work, because a tax table typed from memory into a
// payroll system is a liability dressed as a convenience. A year with no
// table yields no suggestion and says so.
//
// It suggests and never applies. pcbForMonth keeps its order — a finalised
// run, then what Finance keyed, then the standing figure — and this sits
// below all three. The intended use is that somebody reads the suggestion and
// keys a round figure a ringgit or two above it.

/** Single, married with a spouse who does not work, married with one who does. */
export type PcbCategory = 1 | 2 | 3;

export interface PcbBand {
  /** Lower bound of the range of P this row covers. */
  from: number;
  /** Upper bound, or null for the top band. */
  to: number | null;
  /** M — the first chargeable income of the range. */
  m: number;
  /** R — the rate, as a percentage. */
  ratePct: number;
  /** B for categories 1 and 3. */
  bCat13: number;
  /** B for category 2, which carries the spouse rebate. */
  bCat2: number;
}

export interface PcbReliefs {
  /** D — the individual deduction. */
  individual: number;
  /** S — the spouse deduction, where the spouse does not work. */
  spouse: number;
  /** QC — per child under 18. */
  perChild: number;
  /** QC — per child in full-time tertiary education. */
  perChildInCollege: number;
  /** The most EPF that may be relieved in a year. */
  epfCap: number;
  /** Below this, nothing is withheld at all. */
  minimumWithheld: number;
}

export interface PcbInputs {
  category: PcbCategory;
  childrenUnder18: number;
  childrenInCollege: number;
  /** Gross for months already run this year, and the EPF taken on them. */
  priorGross?: number;
  priorEpf?: number;
  /** PCB already withheld this year — X. */
  priorPcb?: number;
  /** This month. */
  monthGross: number;
  monthEpf: number;
  /** Expected gross and EPF for each month after this one. */
  futureMonthGross: number;
  futureMonthEpf: number;
  /** Months remaining after this one — n. */
  monthsRemaining: number;
}

export interface PcbSuggestion {
  /** What to withhold this month, rounded as LHDN requires. */
  amount: number;
  /** The chargeable income the figure rests on. */
  chargeableIncome: number;
  /** The band used, or null where P falls below the lowest. */
  band: PcbBand | null;
  /** Tax for the whole year before dividing it across the remaining months. */
  annualTax: number;
  /** Why it came out as it did, for the cell's tooltip. */
  reason: string;
}

/**
 * Truncate to two decimals, then round up to the nearest five sen.
 *
 * LHDN's rule, and in that order: 123.023 becomes 123.02 and then 123.05.
 * Rounding to two places first would make 123.027 into 123.03 and then 123.05
 * as well, but 123.0249 would differ — so the truncation is not decoration.
 */
export function roundPcb(n: number): number {
  if (n <= 0) return 0;
  // The epsilon is not fussiness. Math.floor(n * 100) on a value that is
  // already exact to the sen is wrong for 9,174 of the first 200,000 of them,
  // because 0.29 is held as 0.28999999999999998 and 0.29 * 100 comes to
  // 28.999999999999996 — which floors to 28 and quietly turns 29 sen into 28.
  // Scanned, not guessed. Both steps scale before flooring, so both need it.
  const EPS = 1e-9;
  const truncated = Math.floor(n * 100 + EPS) / 100;
  return Math.ceil(truncated * 20 - EPS) / 20;
}

/** The category LHDN puts somebody in, from what the record says. */
export function categoryFor(
  maritalStatus: string | null | undefined,
  spouseWorking: boolean | null | undefined,
): PcbCategory {
  const married = (maritalStatus ?? "").trim().toLowerCase() === "married";
  if (!married) return 1;
  return spouseWorking ? 3 : 2;
}

/** The band covering a chargeable income, or null where it falls below them all. */
export function bandFor(p: number, bands: readonly PcbBand[]): PcbBand | null {
  for (const b of bands) {
    if (p >= b.from && (b.to === null || p <= b.to)) return b;
  }
  return null;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const money = (n: number) =>
  n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The suggestion, or nothing where the tables say nothing.
 *
 * Returns a figure of 0 with a reason rather than null when the arithmetic
 * genuinely comes to nothing — "this person is below the threshold" is an
 * answer, and a useful one, where a blank is not.
 */
export function suggestPcb(
  input: PcbInputs,
  bands: readonly PcbBand[],
  reliefs: PcbReliefs,
): PcbSuggestion {
  const {
    category, childrenUnder18, childrenInCollege,
    priorGross = 0, priorEpf = 0, priorPcb = 0,
    monthGross, monthEpf, futureMonthGross, futureMonthEpf, monthsRemaining,
  } = input;

  // EPF relief is capped for the year, not for the month, so the cap is
  // applied to the total rather than month by month — relieving 11% of every
  // month and then capping would understate the chargeable income.
  //
  // THE CAP IS RM 4,000, AND THE SPECIFICATION SAYS 6,000 IN FOUR PLACES.
  // Verified against LHDN's "Specification for MTD Calculations using
  // Computerized Calculation for 2027" on 31 December 2026, because the
  // discrepancy had been left as an open judgement. It is a stale heading.
  // In the additional-remuneration examples the heading reads
  //
  //   *Total EPF = K + K1 + Kt + (K2 x n)   RM 6,000.00 (limit)
  //
  // and the three lines computing it directly beneath read "RM 4,000.00
  // (limit)", with the total landing on exactly RM 4,000.00. K2 is derived as
  // [RM4,000.00 (limited) − (K + K1 + Kt)] / n. The body of the spec agrees:
  // "the total amount of K1 shall not exceed RM 4,000", and the deductions
  // table gives EPF relief as 4,000.00.
  //
  // A trap worth naming, because it reads like confirmation of the 6,000: the
  // worked examples subtract [RM12,000.00 + RM6,000.00]. That 6,000 is CHILD
  // RELIEF — the line above it is RM2,000.00(3), three children — not the EPF
  // cap. Do not "correct" this to 6,000 on the strength of the heading.
  const epfClaimed = Math.min(
    reliefs.epfCap,
    priorEpf + monthEpf + futureMonthEpf * monthsRemaining,
  );

  const grossForYear = priorGross + monthGross + futureMonthGross * monthsRemaining;

  const qc = childrenUnder18 * reliefs.perChild
           + childrenInCollege * reliefs.perChildInCollege;
  const spouse = category === 2 ? reliefs.spouse : 0;
  const deductions = reliefs.individual + spouse + qc;

  const p = round2(grossForYear - epfClaimed - deductions);
  const band = bandFor(p, bands);

  if (!band) {
    return {
      amount: 0, chargeableIncome: p, band: null, annualTax: 0,
      reason: `Chargeable income for the year comes to RM ${money(Math.max(0, p))}, `
            + `which is below the lowest band. No PCB is due.`,
    };
  }

  const b = category === 2 ? band.bCat2 : band.bCat13;
  const annualTax = round2((p - band.m) * (band.ratePct / 100) + b);
  const perMonth = (annualTax - priorPcb) / (monthsRemaining + 1);
  const rounded = roundPcb(perMonth);

  if (rounded < reliefs.minimumWithheld) {
    return {
      amount: 0, chargeableIncome: p, band, annualTax,
      reason: `Works out at RM ${money(Math.max(0, perMonth))} a month, which is under the `
            + `RM ${money(reliefs.minimumWithheld)} floor, so nothing is withheld.`,
    };
  }

  return {
    amount: rounded, chargeableIncome: p, band, annualTax,
    reason: `Chargeable income RM ${money(p)} after reliefs, taxed at ${band.ratePct}% `
          + `over RM ${money(band.m)} giving RM ${money(annualTax)} for the year, `
          + `spread over ${monthsRemaining + 1} month${monthsRemaining === 0 ? "" : "s"}.`,
  };
}

/** What the bonus adds to the year's tax, and the two figures either side. */
export interface BonusPcb {
  /** What to withhold on the bonus, rounded as LHDN requires. */
  amount: number;
  /** The year's tax without the bonus. */
  taxWithout: number;
  /** The year's tax with it. */
  taxWith: number;
  reason: string;
}

export interface BonusPcbInputs {
  category: PcbCategory;
  childrenUnder18: number;
  childrenInCollege: number;
  /** The year's ordinary pay, and the EPF taken on it. */
  annualGross: number;
  annualEpf: number;
  /** The bonus itself, and the EPF taken on the bonus. */
  bonusGross: number;
  bonusEpf: number;
}

/**
 * PCB on a bonus, which LHDN taxes by difference.
 *
 * A bonus is additional remuneration. It is not spread over the remaining
 * months like ordinary pay: the year's tax is worked out without it, worked
 * out again with it, and the difference is withheld in the month it is paid.
 * That is why the figure is so much larger than a monthly deduction -- it is
 * a whole year's extra tax, settled at once.
 *
 * The EPF taken on the bonus joins the year's total before the cap is
 * applied, so somebody already at the RM4,000 ceiling gets no further relief
 * for it, and somebody below the ceiling does.
 *
 * Both halves are floored at zero. The B figures carry the RM400 individual
 * rebate, so a low income computes to a negative tax; subtracting a negative
 * one from the other would charge somebody for a rebate they never had.
 */
export function bonusPcb(
  input: BonusPcbInputs,
  bands: readonly PcbBand[],
  reliefs: PcbReliefs,
): BonusPcb {
  const {
    category, childrenUnder18, childrenInCollege,
    annualGross, annualEpf, bonusGross, bonusEpf,
  } = input;

  const qc = childrenUnder18 * reliefs.perChild
           + childrenInCollege * reliefs.perChildInCollege;
  const deductions = reliefs.individual
    + (category === 2 ? reliefs.spouse : 0) + qc;

  const taxFor = (gross: number, epf: number): number => {
    const p = round2(gross - Math.min(reliefs.epfCap, epf) - deductions);
    const band = bandFor(p, bands);
    if (!band) return 0;
    const b = category === 2 ? band.bCat2 : band.bCat13;
    return Math.max(0, round2((p - band.m) * (band.ratePct / 100) + b));
  };

  const taxWithout = taxFor(annualGross, annualEpf);
  const taxWith = taxFor(round2(annualGross + bonusGross), round2(annualEpf + bonusEpf));
  const raw = round2(taxWith - taxWithout);

  if (bonusGross <= 0) {
    return { amount: 0, taxWithout, taxWith, reason: "No bonus is being paid." };
  }
  const rounded = roundPcb(Math.max(0, raw));
  if (rounded < reliefs.minimumWithheld) {
    return {
      amount: 0, taxWithout, taxWith,
      reason: `The bonus adds RM ${money(Math.max(0, raw))} to the year's tax, which is `
            + `under the RM ${money(reliefs.minimumWithheld)} floor, so nothing is withheld.`,
    };
  }
  return {
    amount: rounded, taxWithout, taxWith,
    reason: `Tax for the year is RM ${money(taxWithout)} without the bonus and `
          + `RM ${money(taxWith)} with it. The difference is withheld on the bonus.`,
  };
}
