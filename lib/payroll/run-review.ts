// A payroll run as something a committee can read, check and sign.
//
// The screen is for keying. This is for the half hour before the money moves,
// when somebody who did not key it has to satisfy themselves that it is right.
// That is a different document: every figure on one line per person, totals
// that add up, and a space to sign.
//
// The model lives here, apart from both exports, for the reason this codebase
// keeps relearning: a PDF and a spreadsheet built separately from the same
// data will one day disagree, and the two readers will be in the same meeting.
// They render this; neither of them computes anything.
//
// RECONCILIATION IS THE POINT. A review sheet whose columns do not add up to
// its own net is worse than no review sheet, because it will be checked once,
// found wrong, and never trusted again. So every row carries the identity
//
//     gross − deductions + allowances + adjustment = net
//
// and says whether it holds. A row that does not reconcile is marked rather
// than quietly printed, because the one thing this document must never do is
// look correct when it is not.

export interface RunReviewInput {
  name: string;
  empNo: string;
  gross: number;
  /** As deducted, after any correction — not the figure Finance keyed. */
  pcb: number;
  epfEe: number; epfEr: number;
  socsoEe: number; socsoEr: number; skbbk: number;
  eisEe: number; eisEr: number;
  epl: number;
  ptptn: number;
  /** What unpaid days came to, taken off take-home after the statutory figures. */
  unpaid: number;
  /** Custom items, in the shape a line carries them. */
  customItems: readonly {
    label: string; type: "allowance" | "deduction"; amount: number; inGross?: boolean;
  }[];
  /** Corrections that moved net without belonging to any scheme. */
  netAdjustment: number;
  net: number;
  totalLcm: number;
}

export interface RunReviewRow extends RunReviewInput {
  no: number;
  /** Outside-gross custom allowances, paid on top of the wage. */
  allowances: number;
  /** Everything taken off the gross to reach net. */
  deductions: number;
  /** Per custom column, keyed `label|type`. Signed: a deduction is negative. */
  custom: Record<string, number>;
  /** Whether gross − deductions + allowances + adjustment comes to net. */
  reconciles: boolean;
}

export interface RunReviewColumn {
  label: string;
  type: "allowance" | "deduction";
  /**
   * Whether the amount is already inside the Gross column.
   *
   * Two custom columns can look identical on the page and behave in opposite
   * ways: one inside the gross has had EPF, SOCSO and PCB worked out on it
   * and is NOT added again to reach net, while one outside is paid on top and
   * is. A reviewer cannot tell which is which from a figure, so the column
   * says so.
   */
  inGross: boolean;
}

export interface RunReview {
  periodLabel: string;
  /** DRAFT or FINALIZED, printed on the page: it changes what a signature means. */
  status: string;
  generatedAt: Date;
  customCols: RunReviewColumn[];
  rows: RunReviewRow[];
  totals: Omit<RunReviewRow, "no" | "name" | "empNo" | "customItems" | "reconciles">;
  /** Rows whose figures do not add up. Empty is the ordinary case. */
  problems: { name: string; off: number }[];
  /** True where any row has unpaid days, so the column earns its width. */
  hasUnpaid: boolean;
  hasEpl: boolean;
  hasPtptn: boolean;
}

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const colKey = (c: RunReviewColumn) => `${c.label}|${c.type}`;

/**
 * What the Deductions figure is actually made of, this run.
 *
 * Named rather than assumed. The caption under that figure read "PCB, EPF,
 * SOCSO, SKBBK, EIS, EPL, PTPTN" whatever the run contained — so a month with
 * unpaid leave or a custom deduction in the total had a caption that did not
 * say so, and a reader adding up the named parts would come up short with no
 * way of knowing why. A caption on a document somebody signs has to list what
 * is in the number, and nothing that is not.
 *
 * Here rather than in either export, for the reason everything else in this
 * file is here: the PDF and the workbook must not describe the same figure
 * differently.
 */
/**
 * What the Total cost to LCM is made of, this run.
 *
 * The workbook described it as "net pay plus every contribution, employee and
 * employer". That is true only of a month in which nobody took an unpaid day:
 * the cost falls by what is not paid, so with 372.58 of unpaid leave in the
 * run the stated recipe came to 307,183.20 against a printed 306,810.62, and
 * a Treasurer checking the arithmetic would have found the document wrong
 * about its own largest figure.
 *
 * The identity the line actually holds to is
 *
 *     gross + employer contributions + allowances on top + net corrections
 *       − unpaid days
 *
 * and this says it in the words of whichever of those parts exist.
 */
/**
 * What the page says it is, and what a signature on it would mean.
 *
 * Three states, and the difference between them is not cosmetic. A finalised
 * run has paid; a draft exists and can be finalised; a PROJECTION has no run
 * behind it at all — it is what a month would come to if somebody opened one,
 * which is the sheet a 13th month is decided on before it is created. Printing
 * a projection under a DRAFT stamp would invite a signature against a run that
 * does not exist.
 *
 * Here rather than in either export, so the paper and the workbook cannot
 * describe the same sheet's standing differently.
 */
export function standingOf(status: string): {
  finalized: boolean; stamp: string; note: string;
} {
  const s = status.toUpperCase();
  if (s === "FINALIZED") {
    return {
      finalized: true, stamp: "FINALIZED",
      note: "Finalised. These are the figures the payslips and vouchers were produced from.",
    };
  }
  if (s === "PROJECTED") {
    return {
      finalized: false, stamp: "PROJECTED — NO RUN YET",
      note: "Projected. No run has been opened for this month — these are the figures one would produce today.",
    };
  }
  return {
    finalized: false, stamp: "DRAFT — FOR REVIEW",
    note: "Draft — figures may still change. Nothing is paid until the run is finalised "
      + "and the vouchers approved.",
  };
}

export function costParts(review: RunReview): string {
  const t = review.totals;
  let out = "Gross wages plus the employer's EPF, SOCSO and EIS";
  if (Number(t.allowances) !== 0) out += ", plus allowances paid on top";
  if (Number(t.netAdjustment) !== 0) out += ", plus net corrections";
  if (Number(t.unpaid) !== 0) out += ", less the unpaid days";
  return out;
}

export function deductionParts(review: RunReview): string {
  const t = review.totals;
  const named = ([
    ["PCB", t.pcb], ["EPF", t.epfEe], ["SOCSO", t.socsoEe], ["SKBBK", t.skbbk],
    ["EIS", t.eisEe], ["EPL", t.epl], ["PTPTN", t.ptptn], ["unpaid leave", t.unpaid],
  ] as const).filter(([, v]) => Number(v) !== 0).map(([k]) => k);
  const custom = review.customCols
    .filter(c => c.type === "deduction" && Number(t.custom[colKey(c)] ?? 0) !== 0)
    .map(c => c.label);
  return [...named, ...custom].join(", ") || "nothing deducted";
}

export function buildRunReview(
  input: readonly RunReviewInput[],
  meta: { periodLabel: string; status: string; generatedAt?: Date },
): RunReview {
  // One column per label and direction, in first-appearance order — the same
  // keying the run's own table and the yearly sheet use, so the three agree
  // about what is a column.
  const customCols: RunReviewColumn[] = [];
  const seen = new Set<string>();
  for (const r of input) {
    for (const i of r.customItems) {
      const k = `${i.label}|${i.type}`;
      if (!seen.has(k)) {
        seen.add(k);
        customCols.push({ label: i.label, type: i.type, inGross: !!i.inGross });
      }
    }
  }

  const rows: RunReviewRow[] = input.map((r, idx) => {
    // Only the ones outside the gross. An in-gross item is already inside the
    // Gross column; counted again here it would be paid twice on paper.
    const outside = r.customItems.filter(i => !i.inGross);
    const allowances = round2(outside
      .filter(i => i.type === "allowance")
      .reduce((t, i) => t + Number(i.amount), 0));
    const customDeductions = round2(outside
      .filter(i => i.type === "deduction")
      .reduce((t, i) => t + Number(i.amount), 0));

    const deductions = round2(
      Number(r.pcb) + Number(r.epfEe) + Number(r.socsoEe) + Number(r.skbbk)
      + Number(r.eisEe) + Number(r.epl) + Number(r.ptptn) + Number(r.unpaid)
      + customDeductions);

    const custom: Record<string, number> = {};
    for (const i of r.customItems) {
      const k = `${i.label}|${i.type}`;
      const signed = i.type === "allowance" ? Number(i.amount) : -Number(i.amount);
      custom[k] = round2((custom[k] ?? 0) + signed);
    }

    const expected = round2(
      Number(r.gross) - deductions + allowances + Number(r.netAdjustment));

    return {
      ...r, no: idx + 1, allowances, deductions, custom,
      // A cent either way is rounding, not an error. Anything more is one.
      //
      // The difference is settled to two places BEFORE it is compared. Taken
      // raw, 2,526.50 against 2,526.51 is 0.010000000000218 in binary, which
      // is more than a cent by the only measure a computer applies — so every
      // row off by exactly one cent would have been flagged for a committee
      // to explain. The same rounding trap the EPF band arithmetic hit.
      reconciles: Math.abs(round2(expected - round2(Number(r.net)))) <= 0.01,
    };
  });

  const total = (pick: (r: RunReviewRow) => number) =>
    round2(rows.reduce((t, r) => t + Number(pick(r)), 0));

  const customTotals: Record<string, number> = {};
  for (const c of customCols) {
    customTotals[colKey(c)] = total(r => r.custom[colKey(c)] ?? 0);
  }

  return {
    periodLabel: meta.periodLabel,
    status: meta.status,
    generatedAt: meta.generatedAt ?? new Date(),
    customCols,
    rows,
    totals: {
      gross: total(r => r.gross), pcb: total(r => r.pcb),
      epfEe: total(r => r.epfEe), epfEr: total(r => r.epfEr),
      socsoEe: total(r => r.socsoEe), socsoEr: total(r => r.socsoEr),
      skbbk: total(r => r.skbbk),
      eisEe: total(r => r.eisEe), eisEr: total(r => r.eisEr),
      epl: total(r => r.epl), ptptn: total(r => r.ptptn), unpaid: total(r => r.unpaid),
      netAdjustment: total(r => r.netAdjustment),
      allowances: total(r => r.allowances), deductions: total(r => r.deductions),
      net: total(r => r.net), totalLcm: total(r => r.totalLcm),
      custom: customTotals,
    },
    problems: rows.filter(r => !r.reconciles).map(r => ({
      name: r.name,
      off: round2(round2(Number(r.gross) - r.deductions + r.allowances + Number(r.netAdjustment))
        - round2(Number(r.net))),
    })),
    hasUnpaid: rows.some(r => Number(r.unpaid) !== 0),
    hasEpl: rows.some(r => Number(r.epl) !== 0),
    hasPtptn: rows.some(r => Number(r.ptptn) !== 0),
  };
}
