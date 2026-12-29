// What came off take-home, and what went on top of it.
//
// The block beside "how the gross is made up". The make-up explains the
// gross; this explains the distance between the gross and the net, which is
// the other question a statement is read for and the one the sheet used to
// make somebody answer by adding up a column themselves.
//
// Here rather than in either renderer for the reason gross-make-up is: the
// printed sheet and the PDF an employee is sent have to say the same thing,
// and the only way to be sure of that is for there to be one rule.
//
// A band like this existed on both and was taken out of both, for being set
// at the size it wore on screen with no rule in the print stylesheet -- about
// five pixels on paper, which is not a size anybody reads. What brings it
// back is that the figures were never the problem.

import type { CalcLine } from "@/lib/payroll/calc";
import type { PayrollEmployeeCustomItem } from "@/lib/types";

export interface DeductionRow {
  /** Stable across renders; the label and direction together are unique. */
  key: string;
  label: string;
  /** The year's figure, matching the ANNUAL row of the table above. */
  annual: number;
  /** What it was each month, or how many months it ran for where it moved. */
  note: string;
  /** True for money paid, false for money taken. Decides the sign. */
  give: boolean;
  /**
   * Already counted inside the gross.
   *
   * Said rather than left out: it is a column in the table above and
   * somebody looking for it here should find it. Adding it to the gross a
   * second time is the one error this block could make that nobody would
   * catch by looking, which is why the flag travels with the row rather
   * than being worked out again by each renderer.
   */
  inGross: boolean;
}

export interface DeductionInput {
  /** The twelve months and the thirteenth, as the table's ANNUAL row counts them. */
  lines: readonly CalcLine[];
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  /** The custom columns the table is drawing, in the order it draws them. */
  customCols: readonly { label: string; type: "allowance" | "deduction" }[];
}

/** A figure repeated every month is worth saying once; one that moves is not. */
function perMonth(lines: readonly CalcLine[], pick: (l: CalcLine) => number): string {
  const paid = lines.filter(l => pick(l) > 0);
  const first = paid.length ? pick(paid[0]) : 0;
  const same = paid.length > 0 && paid.every(l => Math.abs(pick(l) - first) < 0.005);
  const months = `${paid.length} month${paid.length === 1 ? "" : "s"}`;
  return same ? `RM ${fmt(first)} \u00d7 ${paid.length}` : months;
}

function fmt(n: number): string {
  return n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function customInMonth(l: CalcLine, col: { label: string; type: string }): number {
  return (l.customItems ?? [])
    .filter(i => i.label === col.label && i.type === col.type)
    .reduce((t, i) => t + Number(i.amount), 0);
}

export function deductionRows({ lines, customItemsByMonth, customCols }: DeductionInput): DeductionRow[] {
  const rows: DeductionRow[] = [];
  const total = (pick: (l: CalcLine) => number) => lines.reduce((t, l) => t + pick(l), 0);

  const epl = total(l => l.eplDeduction);
  if (epl > 0) {
    rows.push({
      key: "epl", label: "EPL \u2014 loan repayment", annual: epl, give: false,
      inGross: false, note: perMonth(lines, l => l.eplDeduction),
    });
  }

  const ptptn = total(l => l.ptptnDeduction);
  if (ptptn > 0) {
    rows.push({
      key: "ptptn", label: "PTPTN", annual: ptptn, give: false,
      inGross: false, note: perMonth(lines, l => l.ptptnDeduction),
    });
  }

  const days = lines.reduce((t, l) => t + l.unpaidLeave.days, 0);
  if (days > 0) {
    rows.push({
      key: "unpaid", label: "Unpaid leave", give: false, inGross: false,
      annual: total(l => l.unpaidLeave.amount),
      note: `${days} day${days === 1 ? "" : "s"}`,
    });
  }

  // Which labels are part of the salary rather than a payment on top of it.
  // Read from the item rows, because a finalised line's own copy of the item
  // carries the flag only where the run was finalised after it was added.
  const inGross = new Set<string>();
  for (const items of Object.values(customItemsByMonth)) {
    for (const it of items) if (it.in_gross) inGross.add(`${it.label}|${it.type}`);
  }

  for (const col of customCols) {
    const sum = total(l => customInMonth(l, col));
    if (sum === 0) continue;
    rows.push({
      key: `${col.label}|${col.type}`, label: col.label, annual: sum,
      give: col.type === "allowance",
      inGross: inGross.has(`${col.label}|${col.type}`),
      note: perMonth(lines, l => customInMonth(l, col)),
    });
  }

  return rows;
}
