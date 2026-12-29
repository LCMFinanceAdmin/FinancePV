/**
 * What the statement says about the person, before it says what they were paid.
 *
 * The rows of the EMPLOYEE PROFILE band, as data. Both renderings read it --
 * the printed sheet and the PDF that goes out on WhatsApp -- because this is
 * precisely where the two had drifted: the printed one gained "With LCM
 * since", the EPF number and the bank, and the attachment an employee
 * received was still showing a date commenced and nothing else.
 *
 * Labels and values only. How wide a cell is, what colour the band is and
 * whether a note sits under a value in smaller type are each renderer's
 * business; what is said is not.
 *
 * Two kinds of thing are marked here rather than left to the renderers,
 * because they are about the reader and not about the layout: `query`, a
 * disagreement between records, and `screenOnly`, a cell that belongs in the
 * internal view and not on the sheet an employee is handed. Both are
 * honoured by leaving them out of the PDF.
 */
import { fmtDate, ageFrom } from "@/lib/payroll/sheet-format";
import { involvementFrom, lcmService, type PostingRow } from "@/lib/church/postings";
import { serviceSpan } from "@/lib/payroll/service";
import type { PayrollEmployee } from "@/lib/types";

export interface ProfileCell {
  label: string;
  value: string;
  /** A second line under the value, in smaller type. */
  note?: string | null;
  /**
   * A disagreement between two records, worth raising with Finance and not
   * worth printing at somebody. Shown on screen, left off the paper.
   */
  query?: string | null;
  /** Whether this cell should run across the rest of the row. */
  wide?: boolean;
  /**
   * Shown on screen, left off the paper -- like `query`, but for a whole
   * cell rather than a note beside one.
   *
   * The Posting is the case this exists for. Where somebody serves is already
   * set out in full in the POSTINGS band below, with the dates and the years
   * served; repeating it as a single line above adds nothing, and for the
   * people whose posting_type is unset it repeats it as an em dash, which
   * reads on a payslip as though the church did not know where they work.
   * Internally the one-line form is still worth having, so the view keeps it.
   */
  screenOnly?: boolean;
}

export function profileRows(
  emp: PayrollEmployee,
  dateJoined: string | null,
  postings: readonly PostingRow[],
): ProfileCell[][] {
  const since = involvementFrom(dateJoined, postings);
  const lcmSince = lcmService(since.from);
  const posting = emp.posting_type === "CHURCH" ? (emp.church_name || "\u2014")
    : emp.posting_type === "OFFICE" ? "Head Office"
    : (emp.department || "\u2014");

  const rows: ProfileCell[][] = [
    [
      { label: "Full Name", value: emp.full_name },
      { label: "Employee No.", value: emp.emp_no || "\u2014" },
    ],
    [
      { label: "Designation", value: emp.designation || "\u2014" },
      { label: "IC No.", value: emp.ic_no || "\u2014" },
    ],
    [
      { label: "Posting", value: posting, screenOnly: true },
      { label: "Date of Birth", value: fmtDate(emp.dob) + (emp.dob ? ` (age ${ageFrom(emp.dob)})` : "") },
    ],
    [
      {
        label: "With LCM since",
        value: lcmSince ? lcmSince.label : (fmtDate(since.from) || "\u2014"),
        // The engagement being paid, where it is not the same day. Both
        // belong here, and they are counted on for different things: the
        // bonus, the increments and the appreciation award all run from this
        // one, while the line above is how long the church has known them.
        note: emp.date_commenced && emp.date_commenced !== since.from
          ? `Current engagement from ${fmtDate(emp.date_commenced)} \u00b7 ${serviceSpan(emp).label}`
            + " \u2014 13th month, increments and the appreciation award count from here"
          : null,
        query: since.disagreement,
      },
      {
        label: "Marital Status",
        value: (emp.marital_status || "\u2014") + (emp.spouse_working ? " \u00b7 Spouse working" : ""),
      },
    ],
    [
      { label: "EPF No.", value: emp.epf_no || "\u2014" },
      { label: "Bank", value: emp.bank_name ? `${emp.bank_name} \u00b7 ${emp.bank_acct}` : "\u2014" },
    ],
  ];
  if (emp.phone_no) {
    rows.push([{ label: "WhatsApp / Phone", value: emp.phone_no, wide: true }]);
  }
  return rows;
}
