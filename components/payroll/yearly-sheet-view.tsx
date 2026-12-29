"use client";

/**
 * The yearly salary statement, as it is printed.
 *
 * Lifted out of the employee page so that the directory can print a stack of
 * them. Finance issues these by hand at the end of a year; the copy that is
 * filed and the copy that comes off a batch of eighty-four have to be the same
 * document, and the only way to be sure of that is for there to be one.
 *
 * It renders the contents of #ys-print-area and nothing around it: the paper,
 * the scale and the print rules belong to whoever is printing. A single sheet
 * fits its own page; a stack fits each page in turn.
 *
 * There is a second rendering of this statement, components/payroll/
 * yearly-sheet-pdf, which is what WhatsApp and e-mail attach. It is a real
 * PDF file rather than a printed page, which is why it exists -- but it is
 * drawn separately, and the two have drifted. This one is the printed record.
 */
import { Fragment, type CSSProperties } from "react";
import { num, MONTH_SHORT, monthsLabel } from "@/lib/payroll/sheet-format";
import { makeUpRows, otherInGrossByMonth, type MakeUpRow } from "@/lib/payroll/gross-make-up";
import { statutoryRevisions, itemRevisions, payRevisions, loanRevision } from "@/lib/payroll/revision-log";
import { postingHistory, inYears, type PostingRow } from "@/lib/church/postings";
import { profileRows } from "@/lib/payroll/statement-profile";
import { MONTHS_WIDTH, HEAD_WIDTH } from "@/lib/payroll/sheet-widths";
import type { CalcLine, GrossBreakdown } from "@/lib/payroll/calc";
import type {
  PayrollEmployee, PayrollEmployeeCustomItem, PayrollAdjustment, EmployeeLoan,
} from "@/lib/types";

export interface YearlySheetViewProps {
  emp: PayrollEmployee;
  /**
   * When they joined LCM, and where they have served -- both from the
   * directory. The statement prints the engagement being paid and the whole of
   * their time with the church, because the bonus counts on one and the
   * appreciation for long service counts on the other.
   */
  dateJoined: string | null;
  postings: PostingRow[];
  year: number;
  monthLines: CalcLine[];
  thirteenth: CalcLine | null;
  pcbArr: number[];
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  effMonth: number;
  /** What each month's gross is made of, for the footer of the sheet. */
  grossParts: (GrossBreakdown | null)[];
  /**
   * The qualification the basic is set against, and what the scale says it is
   * worth in this year. Null where nothing has been recorded.
   */
  qualificationLabel: string | null;
  qualificationAmount: number | null;
  /** Our record of the PTPTN debt at year end, where one was advised. */
  ptptnClosing: number | null;
  /** This year's corrections. Already scoped to the year by the query. */
  adjustments: PayrollAdjustment[];
  loans: EmployeeLoan[];
  /**
   * When this copy was produced, as the caller stamped it.
   *
   * Passed in rather than taken here so that every sheet in a stack carries
   * the same stamp -- a batch printed in one pass is one act of producing
   * them, and eighty-four times differing by a second would say otherwise.
   */
  producedStamp: string;
  /** The scale and page width the caller has measured, if it has. */
  style?: CSSProperties;
  /**
   * An id for the caller's own print machinery, where it has some. The rules
   * themselves hang off the .ys-sheet class, because a stack has many sheets
   * and an id may be worn by only one of them.
   */
  id?: string;
}

export function YearlySheetView({
  emp, year, monthLines, thirteenth, pcbArr, customItemsByMonth, effMonth,
  grossParts, qualificationLabel, qualificationAmount, ptptnClosing,
  adjustments, loans, dateJoined, postings, producedStamp, style, id,
}: YearlySheetViewProps) {
  const MONTH_LABELS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

  // Build custom columns (same logic as parent)
  const customCols: { label: string; type: "allowance" | "deduction" }[] = [];
  const _seen = new Set<string>();
  for (let m = 1; m <= 13; m++) {
    for (const ci of customItemsByMonth[m] ?? []) {
      const key = `${ci.label}|${ci.type}`;
      if (!_seen.has(key)) { _seen.add(key); customCols.push({ label: ci.label, type: ci.type }); }
    }
  }
  /**
   * The column's figure for a month.
   *
   * Sums every matching row rather than taking the first. calcLine adds them
   * all, so a first-match column disagreed with the net beside it the moment
   * two rows shared a name — which is what happens when a standing allowance is
   * topped up for a single month. Matched on direction too, so an allowance and
   * a deduction sharing a name cannot cancel each other out.
   */
  function customAmt(monthNum: number, col: { label: string; type: "allowance" | "deduction" }): number {
    // The 13th row reads the line that was computed, not the item rows. Only
    // some items earn a thirteenth payment and those that do are paid at the
    // fraction of the bonus being paid, so re-deriving the figure here would
    // be a second answer to a question calcLine has already answered — and
    // the column would disagree with the gross beside it.
    if (monthNum === 13) {
      return (thirteenth?.customItems ?? [])
        .filter(i => i.label === col.label && i.type === col.type)
        .reduce((t, i) => t + Number(i.amount), 0);
    }
    return (customItemsByMonth[monthNum] ?? [])
      .filter(i => i.label === col.label && i.type === col.type)
      .reduce((t, i) => t + Number(i.amount), 0);
  }
  function customColTotal(col: { label: string; type: "allowance" | "deduction" }): number {
    return Array.from({ length: 13 }, (_, i) => i + 1).reduce((s, m) => s + customAmt(m, col), 0);
  }
  function customColSubTotal(col: { label: string; type: "allowance" | "deduction" }): number {
    return Array.from({ length: 12 }, (_, i) => i + 1).reduce((s, m) => s + customAmt(m, col), 0);
  }
  function allMonths(): CalcLine[] {
    return thirteenth ? [...monthLines, thirteenth] : monthLines;
  }
  function sum(fn: (l: CalcLine) => number): number {
    return allMonths().reduce((s, l) => s + fn(l), 0);
  }

  /** "7 months" — said where a figure moved and no single amount is true. */
  function monthsWord(n: number): string {
    return `${n} month${n === 1 ? "" : "s"}`;
  }

  const annualEpl = sum(l => l.eplDeduction);
  const hasEpl = annualEpl > 0;
  // PTPTN sits beside EPL and wears the same red, because the two are the same
  // kind of money: off take-home after the statutory figures, and neither of
  // them LCM's. The difference is only who is owed.
  const annualPtptn = sum(l => l.ptptnDeduction);
  const hasPtptn = annualPtptn > 0;

  /**
   * What was changed on this year, reduced to what a signed sheet can carry.
   *
   * The app holds the long form — every correction, every month, with its
   * reason. On paper that is unreadable: an allowance folded in from May is
   * eight identical lines before a second figure doubles them. So the statutory
   * schemes collapse to one box each, a loan says the four things anybody asks
   * of it, and everything else gets a line of its own.
   */
  const statRevisions = statutoryRevisions(adjustments);
  const otherRevisions = [...payRevisions(adjustments), ...itemRevisions(customItemsByMonth)];
  const loanRevisions = loans
    .filter(l => l.status === "ACTIVE")
    .map(l => ({ id: l.id, rev: loanRevision(l) }))
    .filter((r): r is { id: string; rev: NonNullable<ReturnType<typeof loanRevision>> } => r.rev !== null)
    // A repayment that does not reach this year is not a revision to it.
    .filter(r => r.rev.start.year <= year && r.rev.final.year >= year);
  const hasRevisions = statRevisions.length > 0 || otherRevisions.length > 0 || loanRevisions.length > 0;
  /** "Mar 2025" — a loan runs across years, so the year has to be said. */
  const ym = (d: { year: number; month: number }) => `${MONTH_SHORT[d.month - 1]} ${d.year}`;
  const revLabel = "ys-rev-lab w-[76px] shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-stone-400";


  /**
   * What came off take-home, and what went on top of it.
   *
   * The block beside the make-up. The make-up explains the gross; this
   * explains the distance between the gross and the net, which is the other
   * question somebody asks of a statement and the one the sheet used to make
   * them answer by adding up a column themselves.
   *
   * A band like this existed once and was taken out, because it was set at
   * the 10px it wears on screen with no rule in the print stylesheet -- about
   * five pixels on paper, which is not a size anybody reads. It comes back
   * inside .ys-makeup so that the rules already written for that block cover
   * this one too, and the same thing cannot happen twice.
   *
   * An item already inside the gross says so rather than being left out: it
   * is a column in the table above and somebody looking for it here should
   * find it, but adding it to the gross again is exactly the error this
   * block could make that nobody would catch by looking.
   */
  const inGrossLabels = new Set<string>();
  for (const items of Object.values(customItemsByMonth)) {
    for (const it of items) if (it.in_gross) inGrossLabels.add(`${it.label}|${it.type}`);
  }
  /** A figure repeated every month is worth saying once; one that moves is not. */
  function perMonth(pick: (l: CalcLine) => number): { each: number | null; months: number } {
    const paid = allMonths().filter(l => pick(l) > 0);
    const first = paid.length ? pick(paid[0]) : 0;
    const same = paid.length > 0 && paid.every(l => Math.abs(pick(l) - first) < 0.005);
    return { each: same ? first : null, months: paid.length };
  }
  const sideRows: { key: string; label: string; annual: number; note: string; give: boolean }[] = [];
  if (hasEpl) {
    const { each, months } = perMonth(l => l.eplDeduction);
    sideRows.push({
      key: "epl", label: "EPL \u2014 loan repayment", annual: annualEpl, give: false,
      note: each === null ? `${monthsWord(months)}` : `RM ${num(each)} \u00d7 ${months}`,
    });
  }
  if (hasPtptn) {
    const { each, months } = perMonth(l => l.ptptnDeduction);
    sideRows.push({
      key: "ptptn", label: "PTPTN", annual: annualPtptn, give: false,
      note: each === null ? `${monthsWord(months)}` : `RM ${num(each)} \u00d7 ${months}`,
    });
  }
  const unpaidDays = allMonths().reduce((t, l) => t + l.unpaidLeave.days, 0);
  if (unpaidDays > 0) {
    sideRows.push({
      key: "unpaid", label: "Unpaid leave", give: false,
      annual: allMonths().reduce((t, l) => t + l.unpaidLeave.amount, 0),
      note: `${unpaidDays} day${unpaidDays === 1 ? "" : "s"}`,
    });
  }
  for (const col of customCols) {
    const total = customColTotal(col);
    if (total === 0) continue;
    const inGross = inGrossLabels.has(`${col.label}|${col.type}`);
    const { each, months } = perMonth(l =>
      (l.customItems ?? [])
        .filter(i => i.label === col.label && i.type === col.type)
        .reduce((t, i) => t + Number(i.amount), 0));
    sideRows.push({
      key: `${col.label}|${col.type}`, label: col.label, annual: total,
      give: col.type === "allowance",
      note: (each === null ? monthsWord(months) : `RM ${num(each)} \u00d7 ${months}`)
        + (inGross ? " \u00b7 in the gross" : ""),
    });
  }

  /**
   * The make-up block: the figures as they stand, and when each got there.
   *
   * From the shared rule rather than this file's own reading of the salary
   * record, so what is printed from the browser and what Share sends cannot
   * disagree about why somebody's pay changed. The rule also decides the
   * order and where the two subtotals fall — see lib/payroll/gross-make-up.
   */
  const startedIn = emp.date_commenced ? Number(emp.date_commenced.slice(0, 4)) : null;
  const makeUp = makeUpRows({
    parts: grossParts,
    other: otherInGrossByMonth(customItemsByMonth),
    year,
    startedIn,
  });
  /** Three kinds of row, and every cell has to know which it is reading. */
  const mkBorder = (r: MakeUpRow) => r.kind === "total" ? "border-stone-300" : "border-stone-200";
  const mkWhat = (r: MakeUpRow) =>
    r.kind === "total" ? "font-bold text-stone-800"
      : r.kind === "subtotal" ? "font-semibold text-stone-700"
        : "text-stone-600";
  const mkSum = (r: MakeUpRow) =>
    r.kind === "total" ? "font-bold text-[#2f5b9c]"
      : r.kind === "subtotal" ? "font-bold text-stone-700"
        : "font-semibold text-stone-800";

  /**
   * The seven statutory columns, narrower than the rest.
   *
   * What makes them wide is the word above them — "Employee", "Employer" —
   * and not the figure underneath, which is four digits at most. So the
   * padding and the label size are what gets spent, and the three schemes
   * stop pushing the net and the total off the right of the page.
   */
  const statTh = "border border-[#3d5c8f] px-1 py-1 text-[10px] font-medium";
  const statTd = "border border-stone-200 px-1 py-1 text-right font-mono";

  /**
   * Two different lengths of service, and the statement says both because
   * they are counted on for different things.
   *
   * The engagement being paid is `date_commenced`. The 13th month, the
   * increments and the appreciation award all count from it, so somebody
   * who resigned and was taken back starts those three again.
   *
   * Involvement with LCM runs from the first posting, and a transfer does
   * not reset it. It is the record of how long the church has known them —
   * not an entitlement. Leave is the one thing that does count the whole,
   * including across a break; see `leaveServiceFrom`.
   */
  const profile = profileRows(emp, dateJoined, postings);
  const served = postingHistory(postings);
  return (
    <div id={id} className="ys-sheet px-6 py-5" style={style}>

        {/* Header — whose statement it is, then what it is.

            The name is pinned to the left and taken out of the flow, so that
            what the title is centred on is the sheet of paper and not
            whatever is left of the line beside the name. A stack of these is
            flipped through looking for one person, which is why the name
            leads. The title says what the document is and which year it
            covers — the year used to be a caption of its own underneath, and
            a line that only ever holds four characters is better spent as
            part of the line above it.

            Each of the three is sized by a rule of its own in the stylesheet
            at the top of this component. */}
        <div className="ys-head relative text-center mb-4">
          <div className="ys-head-name absolute left-0 top-1/2 -translate-y-1/2 max-w-[32%] text-left font-bold text-stone-800 leading-tight">{emp.full_name}</div>
          <div className="ys-head-org text-[11px] text-stone-500 uppercase tracking-widest mb-0.5">Lutheran Church in Malaysia</div>
          <div className="ys-head-title text-xl font-bold text-stone-800 leading-tight">Yearly Salary Statement — {year}</div>
        </div>

        {/* Employee profile table */}
        <div className="border border-stone-300 rounded-lg overflow-hidden mb-4 mx-auto"
          style={{ width: HEAD_WIDTH }}>
          <div className="ys-caption bg-[#4a6da7] text-white px-3 py-1.5 text-xs font-bold uppercase tracking-wider">Employee Profile</div>
          <table className="w-full text-[12px] border-collapse">
            <tbody>
              {/* The rows themselves are lib/payroll/statement-profile, which
                  the PDF that goes out on WhatsApp reads as well. The two had
                  drifted -- this one gained the service line, the EPF number
                  and the bank; the attachment an employee received had none
                  of them -- and a shared list is the only thing that stops
                  that happening again. */}
              {profile.map((cells, i) => (
                <tr key={i}>
                  {cells.map(c => (
                    <Fragment key={c.label}>
                      <td className="border border-stone-200 px-3 py-1.5 text-stone-500 w-[18%]">{c.label}</td>
                      <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800 w-[32%]"
                        colSpan={c.wide ? 3 : undefined}>
                        {c.value}
                        {c.note && (
                          <span className="block text-[11px] font-normal text-stone-500">{c.note}</span>
                        )}
                        {c.query && (
                          <span className="block text-[11px] font-normal italic text-amber-700 print:hidden">
                            {c.query}
                          </span>
                        )}
                      </td>
                    </Fragment>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* The special / non-statutory band used to sit here: family and STM
            allowance, the experience bonus, EPL, PTPTN, unpaid leave and any
            custom item, each as a chip carrying a monthly and an annual
            figure.

            It was the one block on the sheet with no rule in the print
            stylesheet above, so while everything around it was restated at
            19 to 22 pixels for paper it stayed at the 10 it wears on screen
            — about five pixels once the sheet is scaled to fit, which is not
            a size anybody reads. Every figure on it is already somewhere
            else: the allowances inside the gross and the make-up block, EPL
            and PTPTN and unpaid leave in columns of their own with an annual
            row underneath. The one thing it held alone — what LCM's record
            of the PTPTN debt stood at — has moved to the notes.

            What it cost in height now belongs to the blocks below it, which
            the fit step spends by printing the whole sheet larger. */}

        {/* Postings — where they have served, and for how long.
            
            On the statement because the appreciation for long service is
            counted across the whole of somebody's time with LCM, and a
            pastor moved three times is not three people with short careers.
            The periods come from the People Directory; this only reads them.
            
            A posting with no dates is printed saying so. None of the
            sixty-nine rows on record carries a start date yet — they were
            entered as "where this person is", before there was anywhere to
            put "since when" — and a cumulative figure that quietly skipped
            them would look complete while being short by years. */}
        {served.postings.length > 0 && (
          <div className="ys-postings ys-keep mb-5 mx-auto" style={{ width: HEAD_WIDTH }}>
            <div className="text-[10px] font-black uppercase tracking-widest text-stone-400 mb-2">
              Postings
            </div>
            <table className="w-full text-[12px] border-collapse">
              <tbody>
                {served.postings.map((sp, i) => (
                  <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-stone-50"}>
                    <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800 whitespace-nowrap">
                      {sp.row.congregation || "—"}
                      {sp.row.is_primary && served.postings.length > 1
                        ? <span className="ml-1.5 text-[10px] font-normal text-stone-400">primary</span> : null}
                    </td>
                    <td className="border border-stone-200 px-3 py-1.5 text-stone-600 whitespace-nowrap">
                      {sp.row.role || ""}
                    </td>
                    <td className={`border border-stone-200 px-3 py-1.5 whitespace-nowrap ${
                      sp.months === null ? "italic text-amber-700" : "text-stone-600"}`}>
                      {sp.period}
                    </td>
                    <td className="border border-stone-200 px-3 py-1.5 text-right text-stone-600 whitespace-nowrap">
                      {sp.months === null ? "" : inYears(sp.months)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-stone-50">
                  <td colSpan={3} className="border border-stone-300 px-3 py-1.5 font-bold text-stone-800">
                    Across the postings on record
                  </td>
                  <td className="border border-stone-300 px-3 py-1.5 text-right font-bold text-stone-800 whitespace-nowrap">
                    {inYears(served.countedMonths)}
                  </td>
                </tr>
              </tbody>
            </table>
            {served.caveat && (
              <div className="mt-1 text-[11px] italic text-amber-700">{served.caveat}</div>
            )}
          </div>
        )}

        {/*
          The table and everything under it share one box, and the box is
          what carries the width.

          Setting the width on the table and again on the blocks below it
          does not align them: the table takes whatever its columns need, so
          a statement with EPL, PTPTN and a custom column comes out wider
          than the three quarters asked for while the notes under it stay at
          exactly three quarters. Measured on this one: 911 against 785.

          So the box is three quarters, min-width min-content, and everything
          inside it is full width of the box. The box widens when the table
          needs it to and the notes, the two blocks and the signature widen
          with it, which is what "aligned" has to mean when one of the things
          being aligned decides its own size.

          No overflow-x on the wrapper any more. A scrolling box has a
          min-content width of nothing, so it would have hidden the table's
          own minimum from the box above and the whole arrangement would
          quietly collapse to three quarters with the table spilling out.
        */}
        <div className="mx-auto" style={{ width: MONTHS_WIDTH, minWidth: "min-content" }}>

        {/* Yearly table */}
        <div className="mb-5">
          <table className="ys-months w-full text-[12px] border-collapse">
            <thead>
              <tr className="bg-[#4a6da7] text-white">
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-left align-bottom">Month</th>
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom">Gross</th>
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom">PCB</th>
                <th colSpan={2} className="border border-[#3d5c8f] px-2 py-1 text-center text-[11px] uppercase tracking-wider">EPF</th>
                <th colSpan={3} className="border border-[#3d5c8f] px-2 py-1 text-center text-[11px] uppercase tracking-wider">SOCSO</th>
                <th colSpan={2} className="border border-[#3d5c8f] px-2 py-1 text-center text-[11px] uppercase tracking-wider">EIS</th>
                {hasEpl && <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom bg-red-800">EPL</th>}
                {hasPtptn && <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom bg-red-800">PTPTN</th>}
                {customCols.map(col => (
                  <th key={col.label} rowSpan={2} className={`border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom ${col.type === "allowance" ? "bg-green-800" : "bg-red-800"}`}>
                    <div className="text-[10px] truncate max-w-[80px]">{col.label}</div>
                    <div className="text-[8px] opacity-75">{col.type === "allowance" ? "+allow" : "−deduct"}</div>
                  </th>
                ))}
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right font-bold align-bottom">Net</th>
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right font-bold align-bottom">Total LCM</th>
              </tr>
              {/* The side of each scheme. SKBBK keeps its own column inside
                  SOCSO: PERKESO itemises it separately on their own statement,
                  so a sheet that merged it into SOCSO EE could not be lined up
                  against theirs. */}
              <tr className="bg-[#4a6da7] text-white">
                <th className={statTh}>Employee</th>
                <th className={statTh}>Employer</th>
                <th className={statTh}>Employee</th>
                <th className={`${statTh} bg-[#3d5c8f]`}>SKBBK</th>
                <th className={statTh}>Employer</th>
                <th className={statTh}>Employee</th>
                <th className={statTh}>Employer</th>
              </tr>
            </thead>
            <tbody>
              {monthLines.map((l, i) => {
                const monthNum = i + 1;
                return (
                  <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-stone-50"}>
                    <td className="border border-stone-200 px-2 py-1 font-semibold text-stone-600">{MONTH_LABELS[i]}</td>
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(l.gross)}</td>
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(pcbArr[i] || 0)}</td>
                    <td className={statTd}>{num(l.epf.ee)}</td>
                    <td className={statTd}>{num(l.epf.er)}</td>
                    <td className={statTd}>{num(l.socso.ee)}</td>
                    <td className={statTd}>{num(l.skbbk)}</td>
                    <td className={statTd}>{num(l.socso.er)}</td>
                    <td className={statTd}>{num(l.eis.ee)}</td>
                    <td className={statTd}>{num(l.eis.er)}</td>
                    {hasEpl && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{l.eplDeduction > 0 ? num(l.eplDeduction) : <span className="text-stone-200">—</span>}</td>}
                    {hasPtptn && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{l.ptptnDeduction > 0 ? num(l.ptptnDeduction) : <span className="text-stone-200">—</span>}</td>}
                    {customCols.map(col => {
                      const amt = customAmt(monthNum, col);
                      return (
                        <td key={col.label} className={`border border-stone-200 px-2 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50" : "bg-red-50"}`}>
                          {amt !== 0
                            ? <span className={col.type === "allowance" ? "text-green-700 font-semibold" : "text-red-700 font-semibold"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                            : <span className="text-stone-200">—</span>}
                        </td>
                      );
                    })}
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono font-bold text-stone-900">{num(l.net)}</td>
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono font-semibold text-[#4a6da7]">{num(l.totalLcmPayment)}</td>
                  </tr>
                );
              })}
              {/* Sub-total */}
              <tr className="bg-stone-100 font-semibold text-stone-700">
                <td className="border border-stone-300 px-2 py-1">SUB-T (12)</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.gross, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.pcb, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.epf.ee, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.epf.er, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.socso.ee, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.skbbk, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.socso.er, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eis.ee, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eis.er, 0))}</td>
                {hasEpl && <td className="border border-stone-300 px-2 py-1 text-right font-mono bg-red-50 text-red-700">{num(monthLines.reduce((s, l) => s + l.eplDeduction, 0))}</td>}
                {hasPtptn && <td className="border border-stone-300 px-2 py-1 text-right font-mono bg-red-50 text-red-700">{num(monthLines.reduce((s, l) => s + l.ptptnDeduction, 0))}</td>}
                {customCols.map(col => {
                  const t = customColSubTotal(col);
                  return <td key={col.label} className={`border border-stone-300 px-2 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{t !== 0 ? (col.type === "allowance" ? "+" : "−") + num(t) : "—"}</td>;
                })}
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.net, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono text-[#4a6da7]">{num(monthLines.reduce((s, l) => s + l.totalLcmPayment, 0))}</td>
              </tr>
              {/* 13th month */}
              {thirteenth ? (
                <tr className={monthLines.length % 2 === 0 ? "bg-white" : "bg-stone-50"}>
                  <td className="border border-stone-200 px-2 py-1 font-semibold text-stone-600">13th MTH</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(thirteenth.gross)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(pcbArr[12] || 0)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(thirteenth.epf.ee)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(thirteenth.epf.er)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.socso.ee)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.skbbk)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.socso.er)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.eis.ee)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.eis.er)}</td>
                  {hasEpl && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{thirteenth.eplDeduction > 0 ? num(thirteenth.eplDeduction) : <span className="text-stone-200">—</span>}</td>}
                  {hasPtptn && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{thirteenth.ptptnDeduction > 0 ? num(thirteenth.ptptnDeduction) : <span className="text-stone-200">—</span>}</td>}
                  {customCols.map(col => {
                    const amt = customAmt(13, col);
                    return (
                      <td key={col.label} className={`border border-stone-200 px-2 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50" : "bg-red-50"}`}>
                        {amt !== 0
                          ? <span className={col.type === "allowance" ? "text-green-700 font-semibold" : "text-red-700 font-semibold"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                          : <span className="text-stone-200">—</span>}
                      </td>
                    );
                  })}
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono font-semibold">{num(thirteenth.net)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono font-semibold text-[#4a6da7]">{num(thirteenth.totalLcmPayment)}</td>
                </tr>
              ) : (
                <tr><td colSpan={10 + (hasEpl ? 1 : 0) + (hasPtptn ? 1 : 0) + customCols.length} className="border border-stone-200 px-2 py-1 text-stone-400 italic text-center">13th month — excluded (Orang Asli)</td></tr>
              )}
              {/* Annual total */}
              <tr className="ys-annual ys-keep bg-[#4a6da7] text-white font-bold">
                <td className="border border-[#3d5c8f] px-2 py-1.5">ANNUAL</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.gross))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.pcb))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.epf.ee))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.epf.er))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.socso.ee))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.skbbk))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.socso.er))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.eis.ee))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.eis.er))}</td>
                {hasEpl && <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono bg-red-700">{num(sum(l => l.eplDeduction))}</td>}
                {hasPtptn && <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono bg-red-700">{num(annualPtptn)}</td>}
                {customCols.map(col => {
                  const t = customColTotal(col);
                  return <td key={col.label} className={`border border-[#3d5c8f] px-2 py-1.5 text-right font-mono ${col.type === "allowance" ? "bg-green-700" : "bg-red-700"}`}>{t !== 0 ? (col.type === "allowance" ? "+" : "−") + num(t) : "—"}</td>;
                })}
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.net))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.totalLcmPayment))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Notes */}
        <div className="ys-notes text-[10px] text-stone-400 mb-6 space-y-0.5">
          <p>EPF / SOCSO / EIS auto-calculated. PCB values as entered. Current-year increment effective from {["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"][effMonth - 1]}.</p>
          {hasEpl && <p className="text-red-500">EPL column (highlighted red): loan repayment deductions included in monthly net.</p>}
          {hasPtptn && <p className="text-red-500">PTPTN column (highlighted red): withheld from pay and remitted to PTPTN. LCM is not the lender.{ptptnClosing === null || ptptnClosing === undefined ? "" : ` Our record of the debt at year end: RM ${num(ptptnClosing)}.`}</p>}
          {customCols.filter(c => c.type === "allowance").length > 0 && <p className="text-green-600">Green columns: special allowances included in gross/net calculation.</p>}
          {customCols.filter(c => c.type === "deduction").length > 0 && <p className="text-red-500">Red columns: additional deductions subtracted from net.</p>}
        </div>

        {/* Revisions — what was changed on this year. See the note where they
            are worked out for why the paper gets the short form. */}
        {hasRevisions && (
          <div className="ys-revisions ys-keep mb-5 rounded border border-stone-300 px-3 py-2">
            <div className="ys-rev-head text-[9.5px] font-bold uppercase tracking-wider text-stone-500 mb-1.5">
              Revisions this year
            </div>
            <div className="space-y-1">
              {/* Every statutory correction on one line: a box per scheme, the
                  months beside it. The figures themselves are in the table, in
                  the cells the correction moved. */}
              {statRevisions.length > 0 && (
                <div className="flex items-baseline gap-2">
                  <div className={revLabel}>Statutory</div>
                  <div className="flex flex-wrap gap-1">
                    {statRevisions.map(r => (
                      <span key={r.bucket}
                        className="inline-flex items-baseline gap-1 rounded border border-stone-300 px-1.5 py-[1px]">
                        <span className="text-[10px] font-bold text-stone-700">{r.bucket}</span>
                        <span className="text-[10px] font-mono text-stone-500">{monthsLabel(r.months)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {loanRevisions.map(({ id, rev }) => (
                <div key={id} className="flex items-baseline gap-2">
                  <div className={revLabel}>Loan</div>
                  <div className="text-[10px] text-stone-600">
                    RM {num(rev.principal)} from <span className="font-semibold">{ym(rev.start)}</span>
                    {" · "}RM {num(rev.monthly)}/month
                    {" · "}final RM {num(rev.final.amount)} in <span className="font-semibold">{ym(rev.final)}</span>
                    {/* Only worth saying where it is not simply the principal
                        back again, which is what an interest-free loan comes to. */}
                    {rev.total !== rev.principal && <>{" · "}RM {num(rev.total)} repayable</>}
                  </div>
                </div>
              ))}
              {otherRevisions.map(r => (
                <div key={`${r.kind}-${r.label}`} className="flex items-baseline gap-2">
                  <div className={revLabel}>
                    {r.kind === "allowance" ? "Allowance" : r.kind === "deduction" ? "Deduction" : "Pay"}
                  </div>
                  <div className="text-[10px] text-stone-600">
                    <span className="font-semibold">{r.label}</span>
                    {" · "}
                    {r.amount === null
                      ? "varies by month"
                      : `RM ${num(r.amount)}${r.months.length > 1 ? " each" : ""}`}
                    {" · "}{monthsLabel(r.months)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* How the gross is made up.
            
            The same block, from the same figures, as the @react-pdf statement
            — because this is the one most people actually produce. "Print /
            Save PDF" prints THIS markup; the React-PDF document is what Share
            sends.
            
            One figure per part, as it stands at the end of the year, with the
            month in brackets where a revision or a new contract moved it. It
            used to print a row per span of months, which said the same five
            things over and over; the full month-by-month history is the table
            above, which is where it belongs.

            The order, and the two lines that add it up, come from
            lib/payroll/gross-make-up: this year's increment is the last
            figure, so the block reads as the step from what they were on to
            what they are on now rather than as five things in a list. */}
        {(makeUp.length > 0 || sideRows.length > 0) && (
          <div className="ys-makeup ys-keep mt-5 border-t border-stone-200 pt-3 flex items-start gap-8">
          {makeUp.length > 0 && (
          <div>
            <div className="ys-mk-head text-[10px] font-black uppercase tracking-widest text-stone-400 mb-2">
              How the gross is made up
            </div>
            {/* A table rather than three columns of divs, because that is what
                it is: a label, a figure, and the month the figure moved. The
                label column does not wrap — "Increment accumulated (since
                2023)" broke over three lines and the block read as a list of
                fragments rather than a sum. */}
            <table className="ys-mk-table border-collapse text-[12px]">
              <tbody>
                {makeUp.map(r => (
                  <tr key={r.key ?? r.kind} className={r.kind === "part" ? undefined : "bg-stone-50"}>
                    <td className={`ys-mk-what border ${mkBorder(r)} px-3 py-1 ${mkWhat(r)} whitespace-nowrap`}>
                      {r.label}
                    </td>
                    <td className={`ys-mk-sum border ${mkBorder(r)} px-3 py-1 text-right ${mkSum(r)} tabular-nums`}>
                      {num(r.value)}
                    </td>
                    {/* The month a revision or a new contract took effect. Only
                        where it moved: a date against a figure that has been the
                        same all year is a revision nobody made. */}
                    <td className={`ys-mk-when border ${mkBorder(r)} px-3 py-1 text-[11px] italic text-stone-400 whitespace-nowrap`}>
                      {r.changedIn ? `${MONTH_LABELS[r.changedIn - 1]} ${year}` : ""}
                    </td>
                  </tr>
                ))}
                {/* The scale point the basic is set against — not a part of the
                    sum, which is why it sits under the total. LCM sets base
                    salary by the qualification held, so this is the line that
                    says where the figure above came from. */}
                <tr>
                  <td className="ys-mk-what border border-stone-200 px-3 py-1 text-stone-600 whitespace-nowrap">
                    Qualification{qualificationLabel ? ` — ${qualificationLabel}` : ""}
                  </td>
                  <td className="ys-mk-sum border border-stone-200 px-3 py-1 text-right font-semibold text-stone-800 tabular-nums">
                    {qualificationAmount !== null ? num(qualificationAmount) : ""}
                  </td>
                  <td className="ys-mk-when border border-stone-200 px-3 py-1 text-[11px] italic text-stone-400 whitespace-nowrap">
                    {qualificationAmount === null ? "not recorded" : `as at ${year}`}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          )}

          {/*
            What came off the gross, and what went on top of it, beside the
            block that explains the gross itself. The two answer the two
            questions a statement is read for -- why this gross, and why this
            net -- and side by side they take the height of one.

            Inside .ys-makeup on purpose: the print stylesheet restates that
            block's type for paper, and a block added outside it comes out at
            the size it wears on screen, which on a sheet scaled to fit is
            about five pixels. That is what happened to the band this
            replaces.
          */}
          {sideRows.length > 0 && (
          <div>
            <div className="ys-mk-head text-[10px] font-black uppercase tracking-widest text-stone-400 mb-2">
              Deductions and allowances
            </div>
            <table className="ys-mk-table border-collapse text-[12px]">
              <tbody>
                {sideRows.map(r => (
                  <tr key={r.key}>
                    <td className="ys-mk-what border border-stone-200 px-3 py-1 text-stone-600 whitespace-nowrap">
                      {r.label}
                    </td>
                    {/* The sign is the first thing read, and it is the thing
                        the colour was carrying on its own: green and red go
                        the same mid-grey off a monochrome printer, which is
                        what most of these are printed on. */}
                    <td className={`ys-mk-sum border border-stone-200 px-3 py-1 text-right tabular-nums font-semibold ${
                      r.give ? "text-green-700" : "text-red-700"}`}>
                      {r.give ? "+" : "\u2212"}{num(r.annual)}
                    </td>
                    <td className="ys-mk-when border border-stone-200 px-3 py-1 text-[11px] italic text-stone-400 whitespace-nowrap">
                      {r.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          </div>
        )}

        {/* Signature section */}
        {/* Whose statement this is, and who drew it up — in that order.
            
            Nobody acknowledges a statement of their own pay, so the
            employee's name is no longer a line to sign over and no longer
            carries a date to fill in. It identifies the sheet when a stack
            of them is being flipped through on paper, which is why it is set
            large and sits where the thumb is. The signature that remains is
            the one somebody actually signs. */}
        <div className="ys-signatures ys-keep grid grid-cols-2 gap-8 mt-8 print:mt-12 items-end">
          <div>
            <div className="ys-sig-name text-[15px] font-bold text-stone-800">{emp.full_name}</div>
            <div className="text-[11px] text-stone-500 mt-0.5">
              {emp.emp_no || "\u2014"}{emp.designation ? ` · ${emp.designation}` : ""} · Year {year}
            </div>
          </div>
          <div>
            <div className="ys-sig-line h-12 border-b border-stone-400 mb-1.5"></div>
            <div className="text-[13px] text-stone-600">Prepared by / Finance Executive</div>
            <div className="text-[12px] text-stone-400 mt-0.5">Date: {producedStamp}</div>
          </div>
        </div>

        </div>
    </div>
  );
}
