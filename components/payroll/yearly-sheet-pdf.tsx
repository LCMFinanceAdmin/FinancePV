"use client";
import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import type { PayrollEmployee, PayrollEmployeeCustomItem } from "@/lib/types";
import { makeUpRows, otherInGrossByMonth } from "@/lib/payroll/gross-make-up";
import type { CalcLine, GrossBreakdown } from "@/lib/payroll/calc";
import { isProbationMonth } from "@/lib/payroll/probation";
import { SHEET } from "@/lib/payroll/sheet-palette";

const ML = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];



function n(v: number) { return v.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function fmtDate(s: string | null): string {
  if (!s) return "—";
  const d = new Date(s);
  return `${String(d.getDate()).padStart(2,"0")} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()]} ${d.getFullYear()}`;
}
function ageFrom(dob: string | null): string {
  if (!dob) return "";
  const d = new Date(dob); const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) age--;
  return String(age);
}
function yrsService(c: string | null): string {
  if (!c) return "";
  const d = new Date(c); const now = new Date();
  let y = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) y--;
  return `${y} year${y !== 1 ? "s" : ""}`;
}

const B = "#4a6da7";   // brand blue
const DB = "#3d5c8f";  // dark blue border
const S50 = "#fafaf9"; const S100 = "#f5f5f4"; const S200 = "#e7e5e4";
const S500 = "#78716c"; const S700 = "#44403c"; const S800 = "#292524";
const G50 = "#f0fdf4"; const G700 = "#15803d"; const G800 = "#166534";
const R50 = "#fef2f2"; const R700 = "#b91c1c"; const R800 = "#991b1b";
const W = "#ffffff";
// Shared with the yearly sheet on screen, so the page and the paper read the
// same way. See lib/payroll/sheet-palette.ts for what each one is for.
const C_STAT = SHEET.stat;
const C_SKBBK = SHEET.skbbk;
const C_MONTH = SHEET.month;
const C_GROSS = SHEET.gross;
const C_NET = SHEET.net;
const C_LCM = SHEET.lcm;

const s = StyleSheet.create({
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
  secBar: { backgroundColor: B, color: W, fontSize: 6.5, fontFamily: "Helvetica-Bold", padding: "3 6", textTransform: "uppercase", letterSpacing: 0.8 },
  pRow: { flexDirection: "row", borderBottom: `0.5 solid ${S200}` },
  pLbl: { width: "18%", backgroundColor: S50, padding: "3 6", color: S500, fontSize: 6.5 },
  pVal: { width: "32%", padding: "3 6", fontFamily: "Helvetica-Bold", color: S800, fontSize: 6.5 },
  pTable: { border: `1 solid ${S200}`, marginBottom: 7 },
  tbl: { border: `1 solid ${S200}` },
  thr: { flexDirection: "row" },
  tr: { flexDirection: "row", borderBottom: `0.5 solid ${S200}` },
  trAlt: { flexDirection: "row", borderBottom: `0.5 solid ${S200}`, backgroundColor: S50 },
  trSub: { flexDirection: "row", borderBottom: `0.5 solid ${S200}`, backgroundColor: S100 },
  trAnn: { flexDirection: "row", backgroundColor: B },
  // One header style per kind of column. `th` stays as the statutory one
  // because that is what most of them are.
  th: { backgroundColor: C_STAT, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  thGross: { backgroundColor: C_GROSS, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  thNet: { backgroundColor: C_NET, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  thLcm: { backgroundColor: C_LCM, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  // The scheme each pair of columns belongs to, above them.
  thGrp: { backgroundColor: C_STAT, color: W, fontSize: 6.5, fontFamily: "Helvetica-Bold", padding: "2 2", textAlign: "center", borderRight: `0.5 solid ${W}`, borderBottom: `0.5 solid ${W}`, letterSpacing: 0.6 },
  thGrpBlank: { backgroundColor: S100, padding: "2 2", borderRight: `0.5 solid ${S200}`, borderBottom: `0.5 solid ${S200}` },
  thSk: { backgroundColor: C_SKBBK, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  thL: { backgroundColor: C_MONTH, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 3", textAlign: "left", borderRight: `0.5 solid ${W}` },
  thR: { backgroundColor: R800, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  thG: { backgroundColor: G800, color: W, fontSize: 6, fontFamily: "Helvetica-Bold", padding: "3 2", textAlign: "right", borderRight: `0.5 solid ${W}` },
  td: { fontSize: 6, padding: "2.5 2", textAlign: "right", borderRight: `0.5 solid ${S200}` },
  tdL: { fontSize: 6, padding: "2.5 3", textAlign: "left", fontFamily: "Helvetica-Bold", color: S700, borderRight: `0.5 solid ${S200}` },
  tdB: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", borderRight: `0.5 solid ${S200}` },
  tdBl: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: B, borderRight: `0.5 solid ${S200}` },
  tdDim: { fontSize: 6, padding: "2.5 2", textAlign: "right", color: S200, borderRight: `0.5 solid ${S200}` },
  tdEpl: { fontSize: 6, padding: "2.5 2", textAlign: "right", backgroundColor: R50, color: R700, fontFamily: "Helvetica-Bold", borderRight: `0.5 solid ${S200}` },
  tdG: { fontSize: 6, padding: "2.5 2", textAlign: "right", backgroundColor: G50, color: G700, fontFamily: "Helvetica-Bold", borderRight: `0.5 solid ${S200}` },
  tdRed: { fontSize: 6, padding: "2.5 2", textAlign: "right", backgroundColor: R50, color: R700, fontFamily: "Helvetica-Bold", borderRight: `0.5 solid ${S200}` },
  tdSub: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: S700, borderRight: `0.5 solid ${S200}` },
  tdSubL: { fontSize: 6, padding: "2.5 3", textAlign: "left", fontFamily: "Helvetica-Bold", color: S700, borderRight: `0.5 solid ${S200}` },
  tdSubEpl: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", backgroundColor: R50, color: R700, borderRight: `0.5 solid ${S200}` },
  tdSubG: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", backgroundColor: G50, color: G700, borderRight: `0.5 solid ${S200}` },
  tdSubR: { fontSize: 6, padding: "2.5 2", textAlign: "right", fontFamily: "Helvetica-Bold", backgroundColor: R50, color: R700, borderRight: `0.5 solid ${S200}` },
  tdAnn: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, borderRight: `0.5 solid ${DB}` },
  tdAnnL: { fontSize: 6, padding: "3 3", textAlign: "left", fontFamily: "Helvetica-Bold", color: W, borderRight: `0.5 solid ${DB}` },
  tdAnnEpl: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, backgroundColor: R800, borderRight: `0.5 solid ${DB}` },
  tdAnnG: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, backgroundColor: G800, borderRight: `0.5 solid ${DB}` },
  tdAnnRed: { fontSize: 6, padding: "3 2", textAlign: "right", fontFamily: "Helvetica-Bold", color: W, backgroundColor: R800, borderRight: `0.5 solid ${DB}` },
  notes: { flex: 1, marginTop: 5, borderTop: `0.5 solid ${S200}`, paddingTop: 3, fontSize: 5.5, color: S500 },
  nl: { marginBottom: 1.5 },
  // How the gross is arrived at. The table has no room for the five figures
  // the screen shows in columns, and this is the question asked about a
  // statement more than any other, so it is set out underneath instead.
  footRow: { flexDirection: "row", gap: 18, alignItems: "flex-start" },
  mkBox: { width: 300, marginTop: 5, borderTop: `0.5 solid ${S200}`, paddingTop: 3 },
  mkHd: { fontSize: 5, fontFamily: "Helvetica-Bold", color: S500, letterSpacing: 0.5, marginBottom: 1.5 },
  mkRow: { flexDirection: "row", marginBottom: 1, alignItems: "baseline", maxWidth: 300 },
  mkWhat: { flex: 1, fontSize: 5.5, color: S500 },
  mkWhatB: { flex: 1, fontSize: 5.5, fontFamily: "Helvetica-Bold", color: S800 },
  mkSum: { width: 54, fontSize: 5.5, fontFamily: "Helvetica-Bold", color: S800, textAlign: "right" },
  mkSumB: { width: 54, fontSize: 5.5, fontFamily: "Helvetica-Bold", color: C_GROSS, textAlign: "right" },
  // The month a revision took effect, in italics beside the figure.
  mkWhen: { width: 54, fontSize: 5, fontFamily: "Helvetica-Oblique", color: S500, paddingLeft: 4 },
  mkTotal: { borderTop: `0.5 solid ${S200}`, paddingTop: 1.5, marginTop: 1 },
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
});

// Fixed column widths (pt). A4 landscape usable ≈ 796pt; these sum to 590 leaving ~206pt for custom cols.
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
}

/**
 * One statement, as a page rather than a document.
 *
 * Separated from the document around it so a stack of them can be printed as
 * one file. The directory prints every filtered employee's statement in a
 * single pass -- eighty-four pages handed out at once beats eighty-four
 * windows -- and it has to be this page, not a second rendering of it.
 */
export function YearlySheetPage({ emp, year, monthLines, thirteenth, pcbArr, customItemsByMonth, effMonth, grossParts, qualificationLabel, qualificationAmount, ptptnClosing }: YearlySheetPDFProps) {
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
  const posting = emp.posting_type==="CHURCH"?emp.church_name:emp.posting_type==="OFFICE"?"Head Office":emp.department||"—";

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

      {/* Employee profile */}
      <Text style={s.secBar}>Employee Profile</Text>
      <View style={s.pTable}>
        <View style={s.pRow}>
          <Text style={s.pLbl}>Full Name</Text><Text style={s.pVal}>{emp.full_name}</Text>
          <Text style={s.pLbl}>Employee No.</Text><Text style={s.pVal}>{emp.emp_no||"—"}</Text>
        </View>
        <View style={s.pRow}>
          <Text style={s.pLbl}>Designation</Text><Text style={s.pVal}>{emp.designation}</Text>
          <Text style={s.pLbl}>IC No.</Text><Text style={s.pVal}>{emp.ic_no||"—"}</Text>
        </View>
        <View style={s.pRow}>
          <Text style={s.pLbl}>Posting</Text><Text style={s.pVal}>{posting}</Text>
          <Text style={s.pLbl}>Date of Birth</Text><Text style={s.pVal}>{fmtDate(emp.dob)}{emp.dob?` (age ${ageFrom(emp.dob)})`:""}</Text>
        </View>
        <View style={[s.pRow, { borderBottomWidth: 0 }]}>
          <Text style={s.pLbl}>Date Commenced</Text><Text style={s.pVal}>{fmtDate(emp.date_commenced)}{emp.date_commenced?` · ${yrsService(emp.date_commenced)} service`:""}</Text>
          <Text style={s.pLbl}>Marital Status</Text><Text style={s.pVal}>{emp.marital_status||"—"}{emp.spouse_working?" · Spouse working":""}</Text>
        </View>
      </View>

      {/* The special / non-statutory band used to sit here: family and STM
          allowance, the experience bonus, EPL, PTPTN, unpaid leave and any
          custom item, each as a chip with a monthly and an annual figure.
          It was set at 6pt and nobody could read it, and every figure on it
          is already somewhere else — the allowances inside the gross and
          the make-up block, the rest in columns of their own. The height it
          cost is now the bottom half of the sheet's. */}

      {/* Table */}
      <View style={s.tbl}>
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

      {/* The make-up and the notes, side by side.
          
          The make-up is a narrow list and the notes are a few short lines,
          and stacked they cost the height of both on a page that has none
          to spare — seven rows where there used to be two is what pushed
          this onto a second sheet. Beside each other they cost the height
          of the taller. */}
      <View style={s.footRow}>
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
            <Text style={s.mkWhat}>
              Qualification{qualificationLabel ? ` — ${qualificationLabel}` : ""}
            </Text>
            <Text style={s.mkSum}>
              {qualificationAmount !== null && qualificationAmount !== undefined ? n(qualificationAmount) : ""}
            </Text>
            <Text style={s.mkWhen}>
              {qualificationAmount === null || qualificationAmount === undefined
                ? "not recorded" : `(as at ${year})`}
            </Text>
          </View>
        </View>
      )}

      {/* Notes */}
      {/* Whole or not at all, like the block beside it. Split, the second
          page opened on a single leftover line about green columns, which
          reads like a printing fault rather than a footnote. */}
      <View style={s.notes} wrap={false}>
        <Text style={s.nl}>EPF / SOCSO / EIS auto-calculated. PCB values as entered. Increment effective from {ML[effMonth-1]}.</Text>
        {emp.confirmed_on && monthLines.some((_,i)=>isProbationMonth(emp, year, i+1)) && (
          <Text style={s.nl}>
            ° On the probation salary. Confirmed {fmtDate(emp.confirmed_on)} — the step up from
            that month is the confirmation, not a correction.
          </Text>
        )}
        {hasEpl && <Text style={[s.nl,{color:R700}]}>EPL (red): loan repayment deducted from net salary.</Text>}
        {hasPtptn && <Text style={[s.nl,{color:R700}]}>PTPTN (red): withheld from pay and remitted to PTPTN — LCM is not the lender.{ptptnClosing === null || ptptnClosing === undefined ? "" : ` Our record of the debt at year end: RM ${n(ptptnClosing)}.`}</Text>}
        {hasUnpaid && <Text style={[s.nl,{color:R700}]}>UNPAID: days taken without pay, at the month&rsquo;s gross over its calendar days. Taken off take-home after EPF, SOCSO and EIS, which stay on the full wage.</Text>}
        {customCols.filter(c=>c.type==="allowance").length>0 && <Text style={[s.nl,{color:G700}]}>Green columns: special allowances.</Text>}
        {customCols.filter(c=>c.type==="deduction").length>0 && <Text style={[s.nl,{color:R700}]}>Red columns: additional deductions.</Text>}
      </View>
      </View>

      {/* Signatures */}
      {/* Who this belongs to, and who drew it up.
          
          The two have swapped sides, and only one of them is a signature
          now. Nobody acknowledges a statement of their own pay, so the
          employee's name is no longer a line to sign over — it is the
          thing that identifies the sheet when a stack of them is being
          flipped through on paper, which is why it is set large and sits
          where the thumb is. */}
      <View style={s.sigRow}>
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

/**
 * Everybody's statements, in one file, in the order they were handed in.
 *
 * The order is the directory's own -- whatever the list was filtered and
 * sorted to -- because somebody printing a stack is going to work down it
 * against the list on screen.
 */
export function YearlySheetsPDF({ sheets, year }: { sheets: YearlySheetPDFProps[]; year: number }) {
  return (
    <Document title={`Salary Statements ${year}`} author="Lutheran Church in Malaysia">
      {sheets.map((p, i) => <YearlySheetPage key={`${p.emp.id}-${i}`} {...p} />)}
    </Document>
  );
}
