"use client";
import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import type { Style } from "@react-pdf/types";
import type { PayrollEmployee, PayrollEmployeeCustomItem, PayrollAdjustment, EmployeeLoan } from "@/lib/types";
import { makeUpRows, otherInGrossByMonth } from "@/lib/payroll/gross-make-up";
import { profileRows } from "@/lib/payroll/statement-profile";
import { HEAD_WIDTH } from "@/lib/payroll/sheet-widths";
import { deductionRows } from "@/lib/payroll/sheet-deductions";
import { postingHistory, inYears, type PostingRow } from "@/lib/church/postings";
import { statutoryRevisions, itemRevisions, payRevisions, loanRevision } from "@/lib/payroll/revision-log";
import { monthsLabel, MONTH_SHORT, num } from "@/lib/payroll/sheet-format";
import { statementNotes } from "@/lib/payroll/statement-notes";
import type { CalcLine, GrossBreakdown } from "@/lib/payroll/calc";
import { isProbationMonth } from "@/lib/payroll/probation";
import { SHEET } from "@/lib/payroll/sheet-palette";
import { scaleStyles } from "@/lib/payroll/pdf-scale";

const ML = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

const B = "#4a6da7";   // brand blue
const DB = "#3d5c8f";  // dark blue border



function n(v: number) { return v.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

const S50 = "#fafaf9"; const S100 = "#f5f5f4"; const S200 = "#e7e5e4";
const S300 = "#d6d3d1"; const S400 = "#a8a29e";
// The salary table's gridlines.
//
// They were S200 (#e7e5e4) at 0.5pt -- a hairline that reads on a screen and
// all but disappears once a 12-month sheet is scaled down to fit the page.
// What survived were the 2pt group rules between EPF, SOCSO and EIS, so the
// table looked ruled by scheme and unruled by month: the figures for January
// and February sat in the same apparent cell.
//
// S300 was the first attempt and was still too polite: a seventh darker than
// what it replaced, which is not much to ask a 0.5pt line to carry across a
// scaled page. S400 is the next stop on the same stone ramp and roughly
// three times the step again. It is a grey rule beside 6pt figures, well
// short of the 2pt group bars, and on paper you can follow a row across
// fifteen columns without losing it.
const GRID = S400;
const RULE = `0.5 solid ${GRID}`;
const S500 = "#78716c"; const S700 = "#44403c"; const S800 = "#292524";
// A date nobody has recorded, or a total that is short because of it.
const AMB = "#b45309";
const G50 = "#f0fdf4"; const G700 = "#15803d"; const G800 = "#166534";
const R50 = "#fef2f2"; const R700 = "#b91c1c"; const R800 = "#991b1b";
const W = "#ffffff";
/*
 * The column headings, as the printed sheet wears them.
 *
 * lib/payroll/sheet-palette gives each kind of column a colour of its own --
 * teal for the statutory schemes, blue for gross, purple for net, slate for
 * what it costs the church. It was written for both renderings and only this
 * one ever adopted it, so the attachment an employee received came out in
 * four colours while the statement on the wall was one band of brand blue.
 *
 * The sheet Finance prints is the statement. One band it is, with SKBBK a
 * shade down inside it -- filed on the same PERKESO return as SOCSO, and
 * reconciled as its own figure, which is why it keeps a column and a tint.
 *
 * The palette is still what the make-up block's total is coloured with, and
 * still where a figure's colour is decided if these ever diverge on purpose.
 */
const C_STAT = B;
const C_SKBBK = DB;
const C_MONTH = B;
const C_GROSS = B;
const C_NET = B;
const C_LCM = B;
/** The rule between header cells: darker than the band, as on the sheet. */
const HDR_RULE = DB;

/**
 * The stylesheet at its natural size.
 *
 * Drawn through stylesFor() rather than used directly, because a statement
 * that does not fit on one page is drawn again smaller until it does --
 * which is what the printed sheet has always done in the browser, and what
 * this document could not do while its sizes were constants.
 */
const BASE = {
  page: { fontFamily: "Helvetica", fontSize: 7, padding: 22, color: S800, backgroundColor: W },
  hdr: { alignItems: "center", marginBottom: 9, position: "relative" },
  org: { fontSize: 6.5, color: S500, marginBottom: 2, letterSpacing: 1.5 },
  // Whose statement it is, pinned to the top left corner. Out of the flow —
  // like the page number, and for the same reason — so that what the title
  // is centred on is the paper and not what is left of it after the name.
  // The width is the room there is before the title starts.
  hdrName: { position: "absolute", left: 0, top: 1, maxWidth: 195, fontSize: 11, fontFamily: "Helvetica-Bold", color: S800 },
  // Half again on the title, and it names the year rather than leaving it to
  // a caption underneath. It is the one line read from across a desk.
  title: { fontSize: 22.5, fontFamily: "Helvetica-Bold", color: S800, marginBottom: 2 },
  // The two bands above the table take two thirds of the page and sit in
  // the middle of it, the way the printed sheet draws them -- see
  // lib/payroll/sheet-widths. The band, the table under it and the postings
  // below all carry it, because the first is a sibling of the second rather
  // than its heading and a full-width bar over a two-thirds table would read
  // as a mistake.
  secBar: { width: HEAD_WIDTH, alignSelf: "center", backgroundColor: B, color: W, fontSize: 6.5, fontFamily: "Helvetica-Bold", padding: "3 6", textTransform: "uppercase", letterSpacing: 0.8 },
  pRow: { flexDirection: "row", borderBottom: `0.5 solid ${S200}` },
  pLbl: { width: "18%", backgroundColor: S50, padding: "3 6", color: S500, fontSize: 6.5 },
  pVal: { width: "32%", padding: "3 6", fontFamily: "Helvetica-Bold", color: S800, fontSize: 6.5 },
  pTable: { width: HEAD_WIDTH, alignSelf: "center", border: `1 solid ${S200}`, marginBottom: 7 },
  // The second line under a value: the engagement being paid, where it is
  // not the day the church first knew them.
  pNote: { fontFamily: "Helvetica", fontSize: 5, color: S500 },

  // ── Postings ────────────────────────────────────────────────────────────
  postBox: { width: HEAD_WIDTH, alignSelf: "center", marginBottom: 7 },
  postHd: { fontSize: 5, fontFamily: "Helvetica-Bold", color: S500, letterSpacing: 1, marginBottom: 2 },
  postRow: { flexDirection: "row", border: `0.5 solid ${S200}`, borderBottomWidth: 0 },
  postRowAlt: { flexDirection: "row", border: `0.5 solid ${S200}`, borderBottomWidth: 0, backgroundColor: S50 },
  postWho: { width: "32%", padding: "2.5 6", fontSize: 6.5, fontFamily: "Helvetica-Bold", color: S800 },
  postTag: { fontFamily: "Helvetica", fontSize: 5, color: S500 },
  postRole: { width: "24%", padding: "2.5 6", fontSize: 6.5, color: S500 },
  postWhen: { width: "32%", padding: "2.5 6", fontSize: 6.5, color: S500 },
  // A posting entered before there was anywhere to say when it began.
  postWhenQ: { width: "32%", padding: "2.5 6", fontSize: 6.5, fontFamily: "Helvetica-Oblique", color: AMB },
  postYrs: { width: "12%", padding: "2.5 6", fontSize: 6.5, color: S500, textAlign: "right" },
  postTot: { flexDirection: "row", border: `0.5 solid ${S300}`, backgroundColor: S50 },
  postTotWhat: { width: "88%", padding: "2.5 6", fontSize: 6.5, fontFamily: "Helvetica-Bold", color: S800 },
  postTotYrs: { width: "12%", padding: "2.5 6", fontSize: 6.5, fontFamily: "Helvetica-Bold", color: S800, textAlign: "right" },
  postCaveat: { marginTop: 1.5, fontSize: 5, fontFamily: "Helvetica-Oblique", color: AMB },

  // ── Revisions this year ─────────────────────────────────────────────────
  revBox: { border: `0.5 solid ${S300}`, borderRadius: 2, padding: "3 6", marginBottom: 7 },
  revHd: { fontSize: 8, fontFamily: "Helvetica-Bold", color: S500, letterSpacing: 1, marginBottom: 2 },
  revLine: { flexDirection: "row", alignItems: "baseline", marginBottom: 1 },
  revLab: { width: 62, fontSize: 8, fontFamily: "Helvetica-Bold", color: S500, letterSpacing: 0.5 },
  revText: { flex: 1, fontSize: 8.5, color: S700 },
  revB: { fontFamily: "Helvetica-Bold", color: S800 },
  tbl: { border: `1 solid ${GRID}` },
  thr: { flexDirection: "row" },
  tr: { flexDirection: "row", borderBottom: RULE },
  trAlt: { flexDirection: "row", borderBottom: RULE, backgroundColor: S50 },
  trSub: { flexDirection: "row", borderBottom: RULE, backgroundColor: S100 },
  trAnn: { flexDirection: "row", backgroundColor: B },
  // One header style per kind of column. `th` stays as the statutory one
  // because that is what most of them are.
  th: { backgroundColor: C_STAT, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  thGross: { backgroundColor: C_GROSS, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  thNet: { backgroundColor: C_NET, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  thLcm: { backgroundColor: C_LCM, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  // The scheme each pair of columns belongs to, above them.
  thGrp: { backgroundColor: C_STAT, color: W, fontSize: 6.5, fontFamily: "Helvetica-Bold", padding: "2 2", textAlign: "center", borderRight: `0.5 solid ${HDR_RULE}`, borderBottom: `0.5 solid ${W}`, letterSpacing: 0.6 },
  thGrpBlank: { backgroundColor: S100, padding: "2 2", borderRight: RULE, borderBottom: RULE },
  thSk: { backgroundColor: C_SKBBK, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  thL: { backgroundColor: C_MONTH, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 3", textAlign: "left", borderRight: `0.5 solid ${HDR_RULE}` },
  thR: { backgroundColor: R800, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  thG: { backgroundColor: G800, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${HDR_RULE}` },
  td: { fontSize: 6, padding: "2.5 2", textAlign: "right", borderRight: RULE },
  tdL: { fontSize: 6, padding: "2.5 3", textAlign: "left", fontFamily: "Helvetica-Bold", color: S700, borderRight: RULE },
  tdB: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", borderRight: RULE },
  tdBl: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: B, borderRight: RULE },
  tdDim: { fontSize: 6, padding: "2.5 2", textAlign: "right", color: S200, borderRight: RULE },
  tdEpl: { fontSize: 6, padding: "2.5 2", textAlign: "right", backgroundColor: R50, color: R700, fontFamily: "Helvetica-Bold", borderRight: RULE },
  tdG: { fontSize: 6, padding: "2.5 2", textAlign: "right", backgroundColor: G50, color: G700, fontFamily: "Helvetica-Bold", borderRight: RULE },
  tdRed: { fontSize: 6, padding: "2.5 2", textAlign: "right", backgroundColor: R50, color: R700, fontFamily: "Helvetica-Bold", borderRight: RULE },
  tdSub: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: S700, borderRight: RULE },
  tdSubL: { fontSize: 6, padding: "2.5 3", textAlign: "left", fontFamily: "Helvetica-Bold", color: S700, borderRight: RULE },
  tdSubEpl: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", backgroundColor: R50, color: R700, borderRight: RULE },
  tdSubG: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", backgroundColor: G50, color: G700, borderRight: RULE },
  tdSubR: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", backgroundColor: R50, color: R700, borderRight: RULE },
  tdAnn: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, borderRight: `0.5 solid ${DB}` },
  tdAnnL: { fontSize: 6, padding: "3 3", textAlign: "left", fontFamily: "Helvetica-Bold", color: W, borderRight: `0.5 solid ${DB}` },
  tdAnnEpl: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, backgroundColor: R800, borderRight: `0.5 solid ${DB}` },
  tdAnnG: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, backgroundColor: G800, borderRight: `0.5 solid ${DB}` },
  tdAnnRed: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, backgroundColor: R800, borderRight: `0.5 solid ${DB}` },
  notes: { marginTop: 5, borderTop: `0.5 solid ${S200}`, paddingTop: 3, marginBottom: 5, fontSize: 8, color: S500 },
  nl: { marginBottom: 1.5 },
  // How the gross is arrived at. The table has no room for the five figures
  // the screen shows in columns, and this is the question asked about a
  // statement more than any other, so it is set out underneath instead.
  footRow: { flexDirection: "row", gap: 18, alignItems: "flex-start" },
  // Three parts to two: the make-up and the block beside it share the row
  // now, so neither can be a fixed 300 and both flex. The make-up carries
  // the longer labels -- "Increment accumulated (since 2022)" -- which is
  // why it takes the larger share.
  mkBox: { flex: 3, marginTop: 5, borderTop: `0.5 solid ${S200}`, paddingTop: 3 },
  dedBox: { flex: 2, marginTop: 5, borderTop: `0.5 solid ${S200}`, paddingTop: 3 },
  mkHd: { fontSize: 7.4, fontFamily: "Helvetica-Bold", color: S500, letterSpacing: 0.5, marginBottom: 1.5 },
  // The rows are bound to a column of their own width rather than flexed to
  // the box's. On a landscape sheet the box is 455pt wide and the longest
  // label is 125, so a flexed label left 330pt of blank paper between
  // "Experience" and the 300.00 it names -- and a reader three rows down was
  // tracking across it by eye. A hairline under each row carries them the
  // rest of the way.
  mkRows: { width: 268 },
  mkRow: {
    flexDirection: "row", alignItems: "baseline",
    // The rule replaces the gap rather than adding to it: 1.5pt of padding on
    // top of the old 1pt margin grew the block by a row and a half and tipped
    // a full statement onto a second page, which pdf-scale then paid for by
    // shrinking the type on every one of them.
    borderBottom: `0.25 solid ${S300}`, paddingBottom: 1.2, marginBottom: 0,
  },
  mkWhat: { flex: 1, fontSize: 8, color: S500 },
  mkWhatB: { flex: 1, fontSize: 8, fontFamily: "Helvetica-Bold", color: S800 },
  mkSum: { width: 72, fontSize: 8, fontFamily: "Helvetica-Bold", color: S800, textAlign: "right" },
  // The two colours the sign is doing the work for: they go the same grey
  // off a monochrome printer, which is what most of these meet.
  mkTake: { width: 72, fontSize: 8, fontFamily: "Helvetica-Bold", color: R700, textAlign: "right" },
  mkGive: { width: 72, fontSize: 8, fontFamily: "Helvetica-Bold", color: G700, textAlign: "right" },
  // The gross the block adds up to, in the palette's own blue — which is
  // the colour the printed sheet gives that one figure too.
  mkSumB: { width: 72, fontSize: 8, fontFamily: "Helvetica-Bold", color: SHEET.gross, textAlign: "right" },
  // The month a revision took effect, in italics beside the figure.
  mkWhen: { width: 58, fontSize: 7.4, fontFamily: "Helvetica-Oblique", color: S500, paddingLeft: 4 },
  // A line that adds the parts up closes under a heavier rule than the parts
  // themselves carry, which is where a rule above it used to sit -- redundant
  // now that the row before it already draws one.
  mkTotal: { borderBottom: `0.5 solid ${S400}` },
  // What the rung above is called. Indented under its row, italic, so it
  // reads as an annotation on that figure rather than another part of the sum.
  mkNote: { fontSize: 7.2, fontFamily: "Helvetica-Oblique", color: S500,
            paddingLeft: 8, marginTop: 0.5 },
  // Absolutely positioned, so it takes no part in the layout and cannot be
  // the thing that tips a statement onto the page it is there to number.
  pageNo: { position: "absolute", bottom: 10, right: 22, fontSize: 5.5, color: S500 },
  // 22pt of air once sat here. It was the easiest thing on the page to spend
  // when the footer grew a block that says something.
  sigRow: { flexDirection: "row", marginTop: 8, gap: 30, alignItems: "flex-end" },
  sigBox: { flex: 1 },
  // The employee's name, for finding this sheet in a stack of them. Not a
  // signature block: there is nothing here for them to sign.
  whoBox: { flex: 1, justifyContent: "flex-end" },
  whoName: { fontSize: 16.5, fontFamily: "Helvetica-Bold", color: S800 },
  whoMeta: { fontSize: 6.5, color: S500, marginTop: 2 },
  sigLine: { borderBottom: `0.75 solid ${S500}`, marginBottom: 4, paddingBottom: 10 },
  sigLbl: { fontSize: 6.5, color: S700 },
  sigDate: { fontSize: 6, color: S500, marginTop: 3 },
} satisfies Record<string, Style>;

/**
 * The stylesheet at a given scale, built once per scale.
 *
 * The page rule is left alone: its padding is the paper's margin, and the
 * table's columns are fixed widths that should still fill the page at any
 * scale. What gives the height back is the type and the spacing between the
 * rows, not how wide the columns are.
 */
type SheetStyles = Record<keyof typeof BASE, Style>;
const STYLE_CACHE = new Map<number, SheetStyles>();
function stylesFor(scale: number): SheetStyles {
  const k = Math.round(scale * 1000) / 1000;
  let got = STYLE_CACHE.get(k);
  if (!got) {
    got = StyleSheet.create(
      scaleStyles(BASE as unknown as Record<string, Record<string, unknown>>, k, ["page"]) as unknown as SheetStyles);
    STYLE_CACHE.set(k, got);
  }
  return got;
}

// Fixed column widths (pt). A4 landscape usable ≈ 796pt; these sum to 590 leaving ~206pt for custom cols.
// 590 of 796 is about three quarters, which is where the printed sheet's
// MONTHS_WIDTH came from: this table has always been drawn narrower than the
// page and the other rendering was the one out of step. See
// lib/payroll/sheet-widths.
// A heavier rule where one scheme ends and the next begins. SKBBK is not a
// boundary: it keeps its own column and tint, but it is filed on the same
// PERKESO schedule as SOCSO, so a rule either side would cut it off from what
// it belongs to.
const catL = { borderLeft: `2 solid ${C_MONTH}` };

// "Employee" and "Employer" spelt out, so se/sr/ie/ir widen from the 34-38
// that "SOCSO EE" fitted into. The scheme is named once in the band above
// them, which is why the column itself no longer has to repeat it.
const C = { mo:32, gr:54, pcb:42, ee:46, er:46, se:40, sr:40, sk:36, ie:40, ir:40, epl:42, ptptn:46, unp:44, net:58, lcm:58, cu:46 };

export interface YearlySheetPDFProps {
  emp: PayrollEmployee;
  year: number;
  monthLines: CalcLine[];
  thirteenth: CalcLine | null;
  pcbArr: number[];
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  /**
   * Last year's in-gross items, a figure a month, where the caller knows.
   * Only the make-up block's subtotal reads it -- see MakeUpArgs.otherLastYear.
   */
  otherLastYear?: number[];
  effMonth: number;
  /**
   * What each month's gross is made of, January first, twelve entries.
   *
   * Passed in rather than worked out here, because working it out needs every
   * salary row in force across the year and this component is handed one. The
   * page already has them, and already computes this for the columns on
   * screen — so the footer and the sheet cannot say different things.
   *
   * Optional: a caller that does not pass it simply gets no breakdown.
   */
  grossParts?: (GrossBreakdown | null)[];
  /**
   * The qualification the basic is set against, and what the scale says it is
   * worth in this year. Null where nothing has been recorded.
   */
  qualificationLabel?: string | null;
  qualificationAmount?: number | null;
  /**
   * LCM's record of the PTPTN debt at the end of the year, where PTPTN has
   * advised a balance to count down from. Null where they have not — and shown
   * as absent rather than inferred, because a figure printed on somebody's own
   * statement about their own debt is read as fact.
   */
  ptptnClosing?: number | null;
  /**
   * How much to shrink the statement by, where it will not fit on one page
   * at its natural size. 1 is natural size; lib/payroll/pdf-scale finds the
   * largest value that comes to a single page and draws it at that.
   */
  scale?: number;
  /**
   * The service record and this year's revisions.
   *
   * On the attachment because they are on the sheet Finance prints, and an
   * employee comparing the copy they were sent against the copy on the wall
   * should not find them different documents. Optional only so that a caller
   * with nothing to say about postings still renders.
   */
  dateJoined?: string | null;
  postings?: PostingRow[];
  adjustments?: PayrollAdjustment[];
  loans?: EmployeeLoan[];
}

/**
 * One statement, as a page rather than a document.
 *
 * Separated from the document around it so a stack of them can be printed as
 * one file. The directory prints every filtered employee's statement in a
 * single pass -- eighty-four pages handed out at once beats eighty-four
 * windows -- and it has to be this page, not a second rendering of it.
 */
export function YearlySheetPage({ emp, year, monthLines, thirteenth, pcbArr, customItemsByMonth, otherLastYear, effMonth, grossParts, qualificationLabel, qualificationAmount, ptptnClosing, dateJoined = null, postings = [], adjustments = [], loans = [], scale = 1 }: YearlySheetPDFProps) {
  const s = stylesFor(scale);
  // What goes on the paper. A cell marked `screenOnly` is for the internal
  // view and not for the sheet an employee is handed -- the Posting, whose
  // every detail the POSTINGS band below already carries. A row left with no
  // cells at all would print as an empty band, so it goes too.
  const profile = profileRows(emp, dateJoined, postings)
    .map(cells => cells.filter(c => !c.screenOnly))
    .filter(cells => cells.length > 0);
  const served = postingHistory(postings);
  /** This year's corrections, in the three groups the printed sheet lists. */
  const statRevisions = statutoryRevisions(adjustments);
  const otherRevisions = [...payRevisions(adjustments), ...itemRevisions(customItemsByMonth)];
  const loanRevisions = loans
    .map(l => ({ id: l.id, rev: loanRevision(l) }))
    .filter((r): r is { id: string; rev: NonNullable<ReturnType<typeof loanRevision>> } => r.rev !== null);
  const hasRevisions = statRevisions.length > 0 || otherRevisions.length > 0 || loanRevisions.length > 0;
  /** "Mar 2025" — a loan runs across years, so the year has to be said. */
  const ym = (d: { year: number; month: number }) => `${MONTH_SHORT[d.month - 1]} ${d.year}`;

  const customCols: { label: string; type: "allowance" | "deduction" }[] = [];
  const seen = new Set<string>();
  for (let m = 1; m <= 13; m++) for (const ci of customItemsByMonth[m] ?? []) {
    const k = `${ci.label}|${ci.type}`;
    if (!seen.has(k)) { seen.add(k); customCols.push({ label: ci.label, type: ci.type }); }
  }
  // The make-up rows, their order and their two subtotals all come from the
  // shared rule, so this document and the markup the browser prints cannot
  // set the same figures out differently.
  const makeUp = makeUpRows({
    parts: grossParts ?? [],
    other: otherInGrossByMonth(customItemsByMonth),
    otherLastYear,
    year,
    startedIn: emp.date_commenced ? Number(emp.date_commenced.slice(0, 4)) : null,
  });
  // The 13th row reads the computed line, not the item rows: only some items
  // earn a thirteenth payment, and those are paid at the fraction of the bonus
  // being paid. Re-deriving it here would put a different figure in the column
  // from the one in the gross beside it.
  // Sums every matching row, matching the sheet and what calcLine adds. Taking
  // the first hid a top-up whenever two rows shared a name.
  const cAmt = (mo: number, col: { label: string; type: "allowance" | "deduction" }) =>
    (mo === 13 ? (thirteenth?.customItems ?? []) : (customItemsByMonth[mo] ?? []))
      .filter(i => i.label === col.label && i.type === col.type)
      .reduce((t, i) => t + Number(i.amount), 0);
  const cTotal = (col: { label: string; type: "allowance" | "deduction" }) => Array.from({length:13},(_,i)=>i+1).reduce((s,m)=>s+cAmt(m,col),0);
  const cSub = (col: { label: string; type: "allowance" | "deduction" }) => Array.from({length:12},(_,i)=>i+1).reduce((s,m)=>s+cAmt(m,col),0);
  const allL = thirteenth ? [...monthLines, thirteenth] : monthLines;
  const sum = (fn: (l: CalcLine) => number) => allL.reduce((s,l)=>s+fn(l),0);

  const eplAnn = sum(l=>l.eplDeduction); const hasEpl = eplAnn>0;
  const ptptnAnn = sum(l=>Number(l.ptptnDeduction ?? 0)); const hasPtptn = ptptnAnn>0;
  // Unpaid leave, where any was taken. A column kept off a sheet that has none
  // the way EPL and PTPTN are — but present where it is, because a net that
  // falls with nothing on the page to account for it is the one figure
  // somebody will query and nobody will be able to answer.
  const unpaidAnn = sum(l=>Number(l.unpaidLeave?.amount ?? 0));
  const hasUnpaid = unpaidAnn>0;

  /**
   * How wide the table comes out, and therefore how wide everything under
   * it is.
   *
   * The columns are fixed points and are NOT scaled -- that is the whole
   * design of this document, see stylesFor -- so this is a real width and
   * the same one at any scale. The blocks below used to run the width of
   * the page while the table ran to wherever its columns ended, which on a
   * statement with no EPL, no PTPTN and no custom column is 590 against
   * 796: the page read as two documents stacked. Now they share a box, and
   * the box is centred under the two bands above, which are centred too.
   */
  const tableW = C.mo + C.gr + C.pcb + C.ee + C.er + C.se + C.sk + C.sr + C.ie + C.ir
    + (hasEpl ? C.epl : 0) + (hasPtptn ? C.ptptn : 0) + (hasUnpaid ? C.unp : 0)
    + customCols.length * C.cu + C.net + C.lcm;
  const box = { width: tableW, alignSelf: "center" } as const;

  /**
   * What came off take-home, and what went on top of it -- the block beside
   * the make-up, from the same rule the printed sheet reads.
   */
  const sideRows = deductionRows({ lines: allL, customItemsByMonth, customCols });

  const noRight = { borderRight: 0 } as const;

  return (
    <Page size="A4" orientation="landscape" style={s.page}>
      {/* Only once there are two. A statement that has always been one page
          does not need telling it is one page — but a loose second sheet,
          or a first sheet that looks complete and is not, does. */}
      <Text
        style={s.pageNo}
        fixed
        render={({ pageNumber, totalPages }) =>
          totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : ""}
      />

      {/* Header */}
      <View style={s.hdr}>
        <Text style={s.hdrName}>{emp.full_name}</Text>
        <Text style={s.org}>LUTHERAN CHURCH IN MALAYSIA</Text>
        <Text style={s.title}>Yearly Salary Statement — {year}</Text>
      </View>

      {/* Employee profile.

          The rows are lib/payroll/statement-profile, which the printed sheet
          reads as well. This document used to carry a date commenced and
          nothing else while the sheet on the wall carried the service line,
          the EPF number and the bank -- the same statement saying different
          things depending on how somebody came by it.

          The two readings differ in one direction only, and by declaration:
          the paper drops what that module marks `screenOnly`. Anything else
          added there appears in both, which is the point of the module. */}
      <Text style={s.secBar}>Employee Profile</Text>
      <View style={s.pTable}>
        {profile.map((cells, i) => (
          <View key={i} style={i === profile.length - 1 ? [s.pRow, { borderBottomWidth: 0 }] : s.pRow}>
            {cells.flatMap(c => [
              <Text key={`${c.label}-l`} style={s.pLbl}>{c.label}</Text>,
              <Text key={`${c.label}-v`} style={c.wide ? [s.pVal, { width: "82%" }] : s.pVal}>
                {c.value}
                {c.note ? <Text style={s.pNote}>{"\n"}{c.note}</Text> : null}
              </Text>,
            ])}
          </View>
        ))}
      </View>

      {/* Postings -- where they have served, and for how long.

          On the statement because the appreciation for long service is
          counted across the whole of somebody's time with LCM, and a pastor
          moved three times is not three people with short careers. A posting
          with no dates is printed saying so rather than quietly skipped,
          which would look complete while being short by years. */}
      {served.postings.length > 0 && (
        <View style={s.postBox} wrap={false}>
          <Text style={s.postHd}>POSTINGS</Text>
          {served.postings.map((sp, i) => (
            <View key={i} style={i % 2 === 0 ? s.postRow : s.postRowAlt}>
              <Text style={s.postWho}>
                {sp.row.congregation || "—"}
                {sp.row.is_primary && served.postings.length > 1
                  ? <Text style={s.postTag}>  primary</Text> : null}
              </Text>
              <Text style={s.postRole}>{sp.row.role || ""}</Text>
              <Text style={sp.months === null ? s.postWhenQ : s.postWhen}>{sp.period}</Text>
              <Text style={s.postYrs}>{sp.months === null ? "" : inYears(sp.months)}</Text>
            </View>
          ))}
          <View style={s.postTot}>
            <Text style={s.postTotWhat}>Across the postings on record</Text>
            <Text style={s.postTotYrs}>{inYears(served.countedMonths)}</Text>
          </View>
          {served.caveat ? <Text style={s.postCaveat}>{served.caveat}</Text> : null}
        </View>
      )}

      {/* The special / non-statutory band used to sit here: family and STM
          allowance, the experience bonus, EPL, PTPTN, unpaid leave and any
          custom item, each as a chip with a monthly and an annual figure.
          It was set at 6pt and nobody could read it, and every figure on it
          is already somewhere else — the allowances inside the gross and
          the make-up block, the rest in columns of their own. The height it
          cost is now the bottom half of the sheet's. */}

      {/* Table */}
      <View style={[s.tbl, box]}>
        {/* Scheme grouping above the columns. Widths are summed from the same
            C map the columns use, so the bands stay aligned if a width is
            ever retuned. The trailing blank covers EPL, any custom columns
            and the two totals — none of which belong to a scheme. */}
        <View style={s.thr}>
          <Text style={[s.thGrpBlank,{width:C.mo}]}> </Text>
          <Text style={[s.thGrpBlank,{width:C.gr,...catL}]}> </Text>
          <Text style={[s.thGrpBlank,{width:C.pcb,...catL}]}> </Text>
          <Text style={[s.thGrp,{width:C.ee+C.er,...catL}]}>EPF</Text>
          <Text style={[s.thGrp,{width:C.se+C.sk+C.sr,...catL}]}>SOCSO</Text>
          <Text style={[s.thGrp,{width:C.ie+C.ir,...catL}]}>EIS</Text>
          {hasEpl && <Text style={[s.thGrpBlank,{width:C.epl,...catL}]}> </Text>}
          {hasPtptn && <Text style={[s.thGrpBlank,{width:C.ptptn,...(hasEpl?{}:catL)}]}> </Text>}
          {hasUnpaid && <Text style={[s.thGrpBlank,{width:C.unp,...((hasEpl||hasPtptn)?{}:catL)}]}> </Text>}
          {customCols.length>0 && <Text style={[s.thGrpBlank,{width:customCols.length*C.cu,...((hasEpl||hasPtptn||hasUnpaid)?{}:catL)}]}> </Text>}
          <Text style={[s.thGrpBlank,{width:C.net,...catL}]}> </Text>
          <Text style={[s.thGrpBlank,{width:C.lcm,...catL,...noRight}]}> </Text>
        </View>

        {/* Header */}
        <View style={s.thr}>
          <Text style={[s.thL,{width:C.mo}]}>Month</Text>
          <Text style={[s.thGross,{width:C.gr,...catL}]}>Gross</Text>
          <Text style={[s.th,{width:C.pcb,...catL}]}>PCB</Text>
          <Text style={[s.th,{width:C.ee,...catL}]}>Employee</Text>
          <Text style={[s.th,{width:C.er}]}>Employer</Text>
          <Text style={[s.th,{width:C.se,...catL}]}>Employee</Text>
          <Text style={[s.thSk,{width:C.sk}]}>SKBBK</Text>
          <Text style={[s.th,{width:C.sr}]}>Employer</Text>
          <Text style={[s.th,{width:C.ie,...catL}]}>Employee</Text>
          <Text style={[s.th,{width:C.ir}]}>Employer</Text>
          {hasEpl && <Text style={[s.thR,{width:C.epl,...catL}]}>EPL</Text>}
          {hasPtptn && <Text style={[s.thR,{width:C.ptptn,...catL}]}>PTPTN</Text>}
          {hasUnpaid && <Text style={[s.thR,{width:C.unp,...catL}]}>UNPAID</Text>}
          {customCols.map(col=><Text key={col.label} style={[col.type==="allowance"?s.thG:s.thR,{width:C.cu,...(col===customCols[0]?catL:{})}]}>{col.label}</Text>)}
          <Text style={[s.thNet,{width:C.net,...catL}]}>Net</Text>
          <Text style={[s.thLcm,{width:C.lcm,...catL,...noRight}]}>Total LCM</Text>
        </View>

        {/* Monthly rows */}
        {monthLines.map((l,i)=>{
          const mo=i+1; const row=i%2===0?s.tr:s.trAlt;
          return (
            <View key={i} style={row}>
              <Text style={[s.tdL,{width:C.mo}]}>{ML[i]}{isProbationMonth(emp, year, mo) ? " °" : ""}</Text>
              <Text style={[s.td,{width:C.gr,...catL}]}>{n(l.gross)}</Text>
              <Text style={[s.td,{width:C.pcb,...catL}]}>{n(pcbArr[i]||0)}</Text>
              <Text style={[s.td,{width:C.ee,...catL}]}>{n(l.epf.ee)}</Text>
              <Text style={[s.td,{width:C.er}]}>{n(l.epf.er)}</Text>
              <Text style={[s.td,{width:C.se,...catL}]}>{n(l.socso.ee)}</Text>
              <Text style={[s.td,{width:C.sk}]}>{n(l.skbbk)}</Text>
              <Text style={[s.td,{width:C.sr}]}>{n(l.socso.er)}</Text>
              <Text style={[s.td,{width:C.ie,...catL}]}>{n(l.eis.ee)}</Text>
              <Text style={[s.td,{width:C.ir}]}>{n(l.eis.er)}</Text>
              {hasEpl && <Text style={[s.tdEpl,{width:C.epl,...catL}]}>{l.eplDeduction>0?n(l.eplDeduction):"—"}</Text>}
              {hasPtptn && <Text style={[s.tdEpl,{width:C.ptptn,...catL}]}>{Number(l.ptptnDeduction ?? 0)>0?n(Number(l.ptptnDeduction)):"—"}</Text>}
              {hasUnpaid && <Text style={[s.tdEpl,{width:C.unp,...catL}]}>{Number(l.unpaidLeave?.amount ?? 0)>0?n(Number(l.unpaidLeave?.amount)):"—"}</Text>}
              {customCols.map(col=>{ const a=cAmt(mo,col); return <Text key={col.label} style={[col.type==="allowance"?s.tdG:s.tdRed,{width:C.cu,...(col===customCols[0]?catL:{})}]}>{a!==0?(col.type==="allowance"?"+":"−")+n(a):"—"}</Text>; })}
              <Text style={[s.tdB,{width:C.net,...catL}]}>{n(l.net)}</Text>
              <Text style={[s.tdBl,{width:C.lcm,...catL,...noRight}]}>{n(l.totalLcmPayment)}</Text>
            </View>
          );
        })}

        {/* Sub-total */}
        <View style={s.trSub}>
          <Text style={[s.tdSubL,{width:C.mo}]}>SUB-T (12)</Text>
          <Text style={[s.tdSub,{width:C.gr,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.gross,0))}</Text>
          <Text style={[s.tdSub,{width:C.pcb,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.pcb,0))}</Text>
          <Text style={[s.tdSub,{width:C.ee,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.epf.ee,0))}</Text>
          <Text style={[s.tdSub,{width:C.er}]}>{n(monthLines.reduce((s,l)=>s+l.epf.er,0))}</Text>
          <Text style={[s.tdSub,{width:C.se,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.socso.ee,0))}</Text>
          <Text style={[s.tdSub,{width:C.sk}]}>{n(monthLines.reduce((s,l)=>s+l.skbbk,0))}</Text>
          <Text style={[s.tdSub,{width:C.sr}]}>{n(monthLines.reduce((s,l)=>s+l.socso.er,0))}</Text>
          <Text style={[s.tdSub,{width:C.ie,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.eis.ee,0))}</Text>
          <Text style={[s.tdSub,{width:C.ir}]}>{n(monthLines.reduce((s,l)=>s+l.eis.er,0))}</Text>
          {hasEpl && <Text style={[s.tdSubEpl,{width:C.epl,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.eplDeduction,0))}</Text>}
          {hasPtptn && <Text style={[s.tdSubEpl,{width:C.ptptn,...catL}]}>{n(monthLines.reduce((s,l)=>s+Number(l.ptptnDeduction ?? 0),0))}</Text>}
          {hasUnpaid && <Text style={[s.tdSubEpl,{width:C.unp,...catL}]}>{n(monthLines.reduce((s,l)=>s+Number(l.unpaidLeave?.amount ?? 0),0))}</Text>}
          {customCols.map(col=>{ const t=cSub(col); return <Text key={col.label} style={[col.type==="allowance"?s.tdSubG:s.tdSubR,{width:C.cu,...(col===customCols[0]?catL:{})}]}>{t!==0?(col.type==="allowance"?"+":"−")+n(t):"—"}</Text>; })}
          <Text style={[s.tdSub,{width:C.net,...catL}]}>{n(monthLines.reduce((s,l)=>s+l.net,0))}</Text>
          <Text style={[s.tdSub,{width:C.lcm,...catL,...noRight}]}>{n(monthLines.reduce((s,l)=>s+l.totalLcmPayment,0))}</Text>
        </View>

        {/* 13th month */}
        {thirteenth ? (
          <View style={monthLines.length%2===0?s.tr:s.trAlt}>
            <Text style={[s.tdL,{width:C.mo}]}>13th MTH</Text>
            <Text style={[s.td,{width:C.gr,...catL}]}>{n(thirteenth.gross)}</Text>
            <Text style={[s.td,{width:C.pcb,...catL}]}>{n(pcbArr[12]||0)}</Text>
            <Text style={[s.td,{width:C.ee,...catL}]}>{n(thirteenth.epf.ee)}</Text>
            <Text style={[s.td,{width:C.er}]}>{n(thirteenth.epf.er)}</Text>
            <Text style={[s.tdDim,{width:C.se,...catL}]}>{n(thirteenth.socso.ee)}</Text>
            <Text style={[s.tdDim,{width:C.sk}]}>{n(thirteenth.skbbk)}</Text>
            <Text style={[s.tdDim,{width:C.sr}]}>{n(thirteenth.socso.er)}</Text>
            <Text style={[s.tdDim,{width:C.ie,...catL}]}>{n(thirteenth.eis.ee)}</Text>
            <Text style={[s.tdDim,{width:C.ir}]}>{n(thirteenth.eis.er)}</Text>
            {hasEpl && <Text style={[s.tdEpl,{width:C.epl,...catL}]}>{thirteenth.eplDeduction>0?n(thirteenth.eplDeduction):"—"}</Text>}
            {/* Always a dash: a monthly direction is a direction for the
                months, so the 13th month is not deducted. */}
            {hasPtptn && <Text style={[s.tdEpl,{width:C.ptptn,...catL}]}>—</Text>}
            {hasUnpaid && <Text style={[s.tdEpl,{width:C.unp,...catL}]}>—</Text>}
            {customCols.map(col=>{ const a=cAmt(13,col); return <Text key={col.label} style={[col.type==="allowance"?s.tdG:s.tdRed,{width:C.cu,...(col===customCols[0]?catL:{})}]}>{a!==0?(col.type==="allowance"?"+":"−")+n(a):"—"}</Text>; })}
            <Text style={[s.tdB,{width:C.net,...catL}]}>{n(thirteenth.net)}</Text>
            <Text style={[s.tdBl,{width:C.lcm,...catL,...noRight}]}>{n(thirteenth.totalLcmPayment)}</Text>
          </View>
        ) : (
          <View style={s.tr}><Text style={[s.tdL,{width:C.mo}]}>13th MTH</Text><Text style={[s.td,{flex:1,...noRight,color:S500}]}>Excluded (Orang Asli)</Text></View>
        )}

        {/* Annual total */}
        <View style={s.trAnn}>
          <Text style={[s.tdAnnL,{width:C.mo}]}>ANNUAL</Text>
          <Text style={[s.tdAnn,{width:C.gr,...catL}]}>{n(sum(l=>l.gross))}</Text>
          <Text style={[s.tdAnn,{width:C.pcb,...catL}]}>{n(sum(l=>l.pcb))}</Text>
          <Text style={[s.tdAnn,{width:C.ee,...catL}]}>{n(sum(l=>l.epf.ee))}</Text>
          <Text style={[s.tdAnn,{width:C.er}]}>{n(sum(l=>l.epf.er))}</Text>
          <Text style={[s.tdAnn,{width:C.se,...catL}]}>{n(sum(l=>l.socso.ee))}</Text>
          <Text style={[s.tdAnn,{width:C.sk}]}>{n(sum(l=>l.skbbk))}</Text>
          <Text style={[s.tdAnn,{width:C.sr}]}>{n(sum(l=>l.socso.er))}</Text>
          <Text style={[s.tdAnn,{width:C.ie,...catL}]}>{n(sum(l=>l.eis.ee))}</Text>
          <Text style={[s.tdAnn,{width:C.ir}]}>{n(sum(l=>l.eis.er))}</Text>
          {hasEpl && <Text style={[s.tdAnnEpl,{width:C.epl,...catL}]}>{n(sum(l=>l.eplDeduction))}</Text>}
          {hasPtptn && <Text style={[s.tdAnnEpl,{width:C.ptptn,...catL}]}>{n(ptptnAnn)}</Text>}
          {hasUnpaid && <Text style={[s.tdAnnEpl,{width:C.unp,...catL}]}>{n(unpaidAnn)}</Text>}
          {customCols.map(col=>{ const t=cTotal(col); return <Text key={col.label} style={[col.type==="allowance"?s.tdAnnG:s.tdAnnRed,{width:C.cu,...(col===customCols[0]?catL:{})}]}>{t!==0?(col.type==="allowance"?"+":"−")+n(t):"—"}</Text>; })}
          <Text style={[s.tdAnn,{width:C.net,...catL}]}>{n(sum(l=>l.net))}</Text>
          <Text style={[s.tdAnn,{width:C.lcm,...catL,...noRight}]}>{n(sum(l=>l.totalLcmPayment))}</Text>
        </View>
      </View>

      {/* Revisions this year -- what was changed on this year, in the same
          three groups the printed sheet lists. The figures themselves are in
          the table above, in the cells the correction moved. */}
      {/* Notes */}
      {/* Whole or not at all. Split, the second page opened on a single
          leftover line about green columns, which reads like a printing
          fault rather than a footnote.

          Above the revisions rather than beside the make-up, which is where
          it sat until the block beside the make-up arrived and took the
          room. The printed sheet has had them in this order all along. */}
      {/* The words are lib/payroll/statement-notes, which the printed sheet
          reads as well. Tone to colour is this renderer's business; what is
          said is not, and is no longer written out twice. */}
      <View style={[s.notes, box]} wrap={false}>
        {statementNotes({
          effMonth,
          confirmedOn: emp.confirmed_on ?? null,
          anyProbationMonth: monthLines.some((_, i) => isProbationMonth(emp, year, i + 1)),
          hasEpl, hasPtptn, hasUnpaid,
          ptptnClosing: ptptnClosing ?? null,
          allowanceColumns: customCols.filter(c => c.type === "allowance").length,
          deductionColumns: customCols.filter(c => c.type === "deduction").length,
        }).map(note => (
          <Text key={note.key} style={note.tone === "plain" ? s.nl
            : [s.nl, { color: note.tone === "allowance" ? G700 : R700 }]}>{note.text}</Text>
        ))}
      </View>

      {hasRevisions && (
        <View style={[s.revBox, box]} wrap={false}>
          <Text style={s.revHd}>REVISIONS THIS YEAR</Text>
          {statRevisions.length > 0 && (
            <View style={s.revLine}>
              <Text style={s.revLab}>STATUTORY</Text>
              <Text style={s.revText}>
                {statRevisions.map(r => `${r.bucket} (${monthsLabel(r.months)})`).join("  \u00b7  ")}
              </Text>
            </View>
          )}
          {otherRevisions.map(r => (
            <View key={`${r.kind}-${r.label}`} style={s.revLine}>
              <Text style={s.revLab}>
                {r.kind === "allowance" ? "ALLOWANCE" : r.kind === "deduction" ? "DEDUCTION" : "PAY"}
              </Text>
              <Text style={s.revText}>
                <Text style={s.revB}>{r.label}</Text>
                {" \u00b7 "}
                {r.amount === null ? "varies by month" : `RM ${num(r.amount)}${r.months.length > 1 ? " each" : ""}`}
                {" \u00b7 "}{monthsLabel(r.months)}
              </Text>
            </View>
          ))}
          {loanRevisions.map(({ id, rev }) => (
            <View key={id} style={s.revLine}>
              <Text style={s.revLab}>LOAN</Text>
              <Text style={s.revText}>
                RM {num(rev.principal)} from <Text style={s.revB}>{ym(rev.start)}</Text>
                {" \u00b7 "}RM {num(rev.monthly)}/month
                {" \u00b7 "}final RM {num(rev.final.amount)} in <Text style={s.revB}>{ym(rev.final)}</Text>
                {rev.total !== rev.principal ? `  \u00b7  RM ${num(rev.total)} repayable` : ""}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* The make-up and the notes, side by side.
          
          Two blocks that each answer one question about the figures above:
          how the gross was arrived at, and what stands between the gross
          and the net. Stacked they cost the height of both on a page that
          has none to spare. Beside each other they cost the height of the
          taller — measured on the printed sheet at zero, because the
          make-up is the taller of the two on every statement that has
          anything to put in the second. */}
      <View style={[s.footRow, box]}>
      {/* How the gross is made up.
          
          One figure per part, as it stands at the end of the year, with the
          month in brackets where a revision or a new contract moved it. It
          printed a row per period before, which said the same five
          things over and over; the month-by-month history is the table
          above, which is where it belongs.

          The order, and the two lines that add it up, come from
          lib/payroll/gross-make-up — the same rule the printed markup
          uses. */}
      {makeUp.length > 0 && (
        <View style={s.mkBox} wrap={false}>
          <Text style={s.mkHd}>HOW THE GROSS IS MADE UP</Text>
          {/* A part, or one of the two lines that add the parts up: the
              gross before this year's increment, and the gross with it.
              Both carry the rule above them that a total carries. */}
          <View style={s.mkRows}>
          {makeUp.map(r => (
            <View key={r.key ?? r.kind} style={r.kind === "part" ? s.mkRow : [s.mkRow, s.mkTotal]}>
              <Text style={r.kind === "part" ? s.mkWhat : s.mkWhatB}>{r.label}</Text>
              <Text style={r.kind === "total" ? s.mkSumB : s.mkSum}>{n(r.value)}</Text>
              {/* Only where it moved: a date against a figure that has been
                  the same all year is a revision nobody made. */}
              <Text style={s.mkWhen}>
                {r.changedIn ? `(${ML[r.changedIn - 1]} ${year})` : " "}
              </Text>
            </View>
          ))}
          {/* The scale point the basic is set against. Not part of the sum,
              which is why it sits under the total: LCM sets base salary by
              the qualification held, so this says where the figure above
              came from. */}
          <View style={s.mkRow}>
            <Text style={s.mkWhat}>Qualification</Text>
            <Text style={s.mkSum}>
              {qualificationAmount !== null && qualificationAmount !== undefined ? n(qualificationAmount) : ""}
            </Text>
            <Text style={s.mkWhen}>
              {qualificationAmount === null || qualificationAmount === undefined
                ? "not recorded" : `(as at ${year})`}
            </Text>
          </View>
          {/* On its own line rather than after the word.
              "Doctor of Ministry / Doctor of Missiology" is longer than the
              label column, and in the row it wrapped to a second line and put
              the figure on a third -- a rung that reads as belonging to
              nothing. A name has no length a column can rely on; a caption
              under the row it annotates has no column to overrun. */}
          {qualificationLabel && (
            <Text style={s.mkNote}>{qualificationLabel}</Text>
          )}
          </View>
        </View>
      )}

      {/* What came off take-home, and what went on top of it.

          The make-up explains the gross; this explains the distance
          between the gross and the net, which is the other question a
          statement is read for and the one this document used to make
          somebody answer by adding up a column of it themselves.

          The rows come from lib/payroll/sheet-deductions, the same rule the
          printed sheet reads, for the same reason the make-up beside it is
          shared: an employee holds this PDF and the office holds the
          printed sheet, and the two cannot be allowed to disagree. */}
      {sideRows.length > 0 && (
        <View style={s.dedBox} wrap={false}>
          <Text style={s.mkHd}>DEDUCTIONS AND ALLOWANCES</Text>
          <View style={s.mkRows}>
          {sideRows.map(r => (
            <View key={r.key} style={s.mkRow}>
              {/* The marker rides on the label, where there is room for it.
                  In the note beside the figure it wrapped to a second line
                  and took the figure out of line with the rows above. */}
              <Text style={s.mkWhat}>{r.label}{r.inGross ? " \u00b7 in the gross" : ""}</Text>
              {/* Signed, because a column of unsigned figures where some are
                  taken and some are given is a column nobody can read.

                  An ASCII hyphen, not the U+2212 the printed sheet uses:
                  Helvetica here is WinAnsi-encoded and has no glyph for it,
                  so it came out as nothing at all and every deduction read
                  as a positive figure beside a COLA carrying its plus. A
                  plain sign beats a missing one. */}
              <Text style={r.give ? s.mkGive : s.mkTake}>
                {r.give ? "+" : "-"}{n(r.annual)}
              </Text>
              <Text style={s.mkWhen}>{r.note}</Text>
            </View>
          ))}
          </View>
        </View>
      )}
      </View>

      {/* Signatures */}
      {/* Who this belongs to, and who drew it up.
          
          The two have swapped sides, and only one of them is a signature
          now. Nobody acknowledges a statement of their own pay, so the
          employee's name is no longer a line to sign over — it is the
          thing that identifies the sheet when a stack of them is being
          flipped through on paper, which is why it is set large and sits
          where the thumb is. */}
      <View style={[s.sigRow, box]}>
        <View style={s.whoBox}>
          <Text style={s.whoName}>{emp.full_name}</Text>
          <Text style={s.whoMeta}>
            {emp.emp_no || "—"}{emp.designation ? ` · ${emp.designation}` : ""} · Year {year}
          </Text>
        </View>
        <View style={s.sigBox}>
          <View style={s.sigLine} />
          <Text style={s.sigLbl}>Prepared by / Finance Executive</Text>
          <Text style={s.sigDate}>Date: ___________________</Text>
        </View>
      </View>

    </Page>
  );
}

/** One employee's statement, as its own file. */
export function YearlySheetPDF(props: YearlySheetPDFProps) {
  return (
    <Document title={`${props.emp.full_name} — Salary Sheet ${props.year}`} author="Lutheran Church in Malaysia">
      <YearlySheetPage {...props} />
    </Document>
  );
}
