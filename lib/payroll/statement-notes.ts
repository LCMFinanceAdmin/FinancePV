/**
 * What the statement says under its table, as data.
 *
 * The companion to `statement-profile`, and written for the same reason. The
 * profile band had drifted between the printed sheet and the PDF an employee
 * receives; so had these notes, and further. Four of them said the same thing
 * in different words -- "EPL column (highlighted red): loan repayment
 * deductions included in monthly net" against "EPL (red): loan repayment
 * deducted from net salary" -- and two existed only on the paper: the one
 * explaining a probation step-up, and the one explaining what UNPAID is
 * charged on. Finance reading the screen saw less than the employee holding
 * the printout.
 *
 * Neither renderer writes this prose now. They ask for the notes and render
 * them, which is the only arrangement under which they cannot drift again.
 *
 * The wording kept is the paper's, deliberately. It is what has been going
 * out to people and has been read by them, so the internal view catches up to
 * it rather than the other way about.
 *
 * Tone, not colour: a renderer decides what "deduction" looks like, the same
 * way it decides how wide a cell is. What is said is settled here.
 */
import { fmtDate, num } from "@/lib/payroll/sheet-format";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

export type NoteTone = "plain" | "deduction" | "allowance";

export interface StatementNote {
  /** Stable across renderers, so a test can name one. */
  key: "basis" | "probation" | "epl" | "ptptn" | "unpaid" | "allowanceCols" | "deductionCols";
  tone: NoteTone;
  text: string;
}

export interface StatementNotesInput {
  /** The month this year's increment takes effect, 1-12. */
  effMonth: number;
  /** The confirmation date, where there is one and any month precedes it. */
  confirmedOn: string | null;
  anyProbationMonth: boolean;
  hasEpl: boolean;
  hasPtptn: boolean;
  hasUnpaid: boolean;
  /** Our record of the PTPTN debt at year end, where one was advised. */
  ptptnClosing: number | null;
  allowanceColumns: number;
  deductionColumns: number;
}

export function statementNotes(i: StatementNotesInput): StatementNote[] {
  const notes: StatementNote[] = [{
    key: "basis",
    tone: "plain",
    text: "EPF / SOCSO / EIS auto-calculated. PCB values as entered. "
      + `Increment effective from ${MONTHS[i.effMonth - 1] ?? MONTHS[0]}.`,
  }];

  // The degree sign marks the months themselves, so the note only earns its
  // place where one of them is on this sheet.
  if (i.confirmedOn && i.anyProbationMonth) {
    notes.push({
      key: "probation",
      tone: "plain",
      text: `\u00b0 On the probation salary. Confirmed ${fmtDate(i.confirmedOn)} \u2014 `
        + "the step up from that month is the confirmation, not a correction.",
    });
  }

  if (i.hasEpl) {
    notes.push({
      key: "epl", tone: "deduction",
      text: "EPL (red): loan repayment deducted from net salary.",
    });
  }

  if (i.hasPtptn) {
    notes.push({
      key: "ptptn", tone: "deduction",
      text: "PTPTN (red): withheld from pay and remitted to PTPTN \u2014 "
        + "LCM is not the lender."
        + (i.ptptnClosing == null
          ? "" : ` Our record of the debt at year end: RM ${num(i.ptptnClosing)}.`),
    });
  }

  if (i.hasUnpaid) {
    notes.push({
      key: "unpaid", tone: "deduction",
      text: "UNPAID: days taken without pay, at the month\u2019s gross over its "
        + "calendar days. Taken off take-home after EPF, SOCSO and EIS, which "
        + "stay on the full wage.",
    });
  }

  if (i.allowanceColumns > 0) {
    notes.push({ key: "allowanceCols", tone: "allowance",
      text: "Green columns: special allowances." });
  }
  if (i.deductionColumns > 0) {
    notes.push({ key: "deductionCols", tone: "deduction",
      text: "Red columns: additional deductions." });
  }
  return notes;
}
