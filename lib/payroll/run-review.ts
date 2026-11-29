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

export interface RunReviewColumn { label: string; type: "allowance" | "deduction" }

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
      if (!seen.has(k)) { seen.add(k); customCols.push({ label: i.label, type: i.type }); }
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
