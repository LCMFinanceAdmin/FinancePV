// The payslip as a document of its own.
//
// Printing it used to mean pressing Print on the app with the payslip modal
// open, and the modal isolated itself the way a modal does: fixed on screen,
// un-fixed for print so it joins the flow. Nothing hid what it was sitting on
// top of. The sidebar and the test banner take themselves out, and the
// employee page — every panel of it, Overview through Documents — does not,
// so what came out of the printer was the whole screen with a payslip at the
// end of it. There was no @page rule either, so the paper and the margins
// were whatever the browser happened to default to.
//
// pv-html.ts and leave-form-html.ts already had the answer: build the
// document, open it in a window of its own, and let it print. Nothing else is
// in that window, so nothing else prints, and the page size is the document's
// own business. This is the payslip done the same way.
//
// The figures come from lib/payroll/payslip-lines, shared with the modal and
// with the React-PDF copy, because three renderings working the same lines
// out separately is how two of them ended up wrong in different ways.

import { payslipParts, payslipDept, type PayslipLine } from "@/lib/payroll/payslip-lines";
import type { CalcLine } from "@/lib/payroll/calc";
import type { PayrollEmployee, PayrollSalary } from "@/lib/types";

export interface PayslipDocData {
  emp: PayrollEmployee;
  /** The month's label, for the heading — "January". */
  month: string;
  /** The month as a number, 1-12. */
  monthNum: number;
  year: number;
  line: CalcLine;
  salary: PayrollSalary | null;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const n2 = (n: number) =>
  n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function payslipHtml(d: PayslipDocData): string {
  const { emp, month, monthNum, year, line, salary } = d;
  const parts = payslipParts({ emp, salary, line, monthNum, year });
  const dept = payslipDept(emp);

  // Earnings on the left, deductions on the right, as many rows as the longer
  // of the two. The shorter column runs out and leaves empty cells, which is
  // what a payslip looks like.
  const rows = Math.max(parts.earnings.length, parts.deductions.length);
  const pair = (e?: PayslipLine, f?: PayslipLine) => `
    <tr>
      <td class="l">${e ? esc(e.label) : ""}</td>
      <td class="r">${e ? n2(e.amount) : ""}</td>
      <td class="l">${f ? esc(f.label) : ""}</td>
      <td class="r">${f ? n2(f.amount) : ""}</td>
    </tr>`;

  const allowanceRows = parts.allowances.length === 0 ? "" : `
    <tr><td class="l add">ADD: ALLOWANCES</td><td class="r"></td><td class="l"></td><td class="r"></td></tr>
    ${parts.allowances.map(a => `
    <tr><td class="l">${esc(a.label)}</td><td class="r">${n2(a.amount)}</td><td class="l"></td><td class="r"></td></tr>`).join("")}
    <tr><td class="l b">TOTAL ALLOWANCES</td><td class="r b">${n2(parts.totalAllowances)}</td><td class="l"></td><td class="r"></td></tr>`;

  const skbbkCol = line.skbbk !== 0;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<title>Payslip ${esc(month)} ${esc(year)} — ${esc(emp.full_name)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; background:#eef1f5; font-family: Arial, Helvetica, sans-serif; color:#1c1917; }
  .toolbar { padding:10px 14px; background:#fff; border-bottom:1px solid #d6d3d1; display:flex; gap:8px; }
  .toolbar button { font:600 13px Arial, sans-serif; padding:7px 14px; border-radius:7px; cursor:pointer; }
  .btn-print { background:#4a6da7; color:#fff; border:none; }
  .btn-close { background:#fff; color:#57534e; border:1px solid #d6d3d1; }

  /* The sheet, at the size it prints: A4 portrait less a 12mm margin. */
  .sheet { width:186mm; margin:18px auto; background:#fff; padding:0;
           box-shadow:0 2px 16px rgba(22,51,94,.18); }

  h1 { font-size:17px; letter-spacing:.6px; text-align:center; margin:0 0 10px; }
  table { border-collapse:collapse; width:100%; }
  .hdr { display:flex; }
  .hdr-l { flex:1; }
  .hdr-r { min-width:190px; border:1px solid #a8a29e; border-left:0;
           display:flex; flex-direction:column; font-size:11px; }
  .hdr-r .big { font-weight:700; font-size:15px; text-align:center;
                padding:4px 10px; border-bottom:1px solid #a8a29e; }
  .hdr-r .per { text-align:center; font-weight:600; padding:3px 10px;
                border-bottom:1px solid #a8a29e; }
  .hdr-r .frq { text-align:center; padding:2px 10px; border-bottom:1px solid #a8a29e; font-size:10.5px; }
  .hdr-r .num { padding:2px 8px; font-size:10.5px; }
  .hdr-l td { border:1px solid #a8a29e; padding:2px 8px; font-size:11.5px; }
  .hdr-l td:first-child { width:96px; }
  .hdr-l tr:first-child td { font-weight:700; }

  .main td, .main th { border:1px solid #a8a29e; padding:3px 8px; font-size:11.5px; }
  .main { border-top:0; }
  .main th { background:#f5f5f4; font-weight:700; text-align:left; }
  .main th.r, .main td.r { text-align:right; font-family:"Courier New", monospace; }
  .main .b { font-weight:700; }
  .main .add { font-weight:700; color:#15803d; }
  .main .tot td { border-top:2px solid #44403c; font-weight:700; }
  .main .spacer td { height:22px; }
  .main .net td { font-weight:700; }
  .main .net .r { font-size:13.5px; }
  .pcb { font-size:10.5px; color:#78716c; }

  .foot { border-top:0; }
  .foot > tbody > tr > td { border:1px solid #a8a29e; vertical-align:top; padding:4px 8px; font-size:10.5px; }
  .foot .cap { text-align:center; font-weight:600; font-size:9.5px; margin-bottom:3px; }
  .foot .contrib td { padding:1px 4px; font-size:10.5px; }
  .foot .contrib .hd { text-align:center; font-weight:600; }
  .foot .contrib .amt { text-align:right; font-family:"Courier New", monospace; }
  .foot .contrib .who { font-weight:600; white-space:nowrap; }
  .foot .total-row td { border-top:1px solid #d6d3d1; }
  .chop { text-align:center; color:#1a4fa0; line-height:1.35; }
  .chop .cn { font-weight:700; font-size:11px; letter-spacing:1px; }
  .chop .en { font-weight:700; font-size:10px; letter-spacing:.5px; }
  .chop .ad { font-size:9px; }
  .sigs { margin-top:12px; font-size:10px; }
  .sigs .row { display:flex; align-items:flex-end; gap:6px; margin-bottom:8px; }
  .sigs .lbl { font-weight:600; white-space:nowrap; }
  .sigs .line { border-bottom:1px solid #57534e; flex:1; min-width:60px; }

  @media print {
    @page { size: A4 portrait; margin: 12mm; }
    body { background:#fff; }
    .toolbar { display:none; }
    .sheet { width:auto; margin:0; box-shadow:none; }
    /* A payslip is one page. If a month ever carries enough lines to run
       over, it breaks between rows rather than through one. */
    tr { break-inside: avoid; page-break-inside: avoid; }
  }
</style></head>
<body>
  <div class="toolbar">
    <button class="btn-print" onclick="window.print()">Print / Save as PDF</button>
    <button class="btn-close" onclick="window.close()">Close</button>
  </div>

  <div class="sheet">
    <h1>LUTHERAN CHURCH IN MALAYSIA</h1>

    <div class="hdr">
      <table class="hdr-l"><tbody>
        <tr><td>Name</td><td>: ${esc(emp.full_name.toUpperCase())}</td></tr>
        <tr><td>NRIC</td><td>: ${esc(emp.ic_no || "—")}</td></tr>
        <tr><td>DEPT</td><td>: ${esc(dept.toUpperCase())}</td></tr>
        <tr><td>EMPLOYEE NO</td><td>: ${esc(emp.emp_no)}</td></tr>
      </tbody></table>
      <div class="hdr-r">
        <div class="big">PAYSLIP</div>
        <div class="per">${esc(month)} ${esc(year)}</div>
        <div class="frq">Monthly</div>
        <div class="num">SOCSO : ${esc(emp.ic_no || "—")}</div>
        <div class="num">EPF &nbsp;&nbsp; : ${esc(emp.epf_no || "—")}</div>
        <div class="num">TAX &nbsp;&nbsp; : ${esc(emp.tin || "—")}</div>
      </div>
    </div>

    <table class="main">
      <thead><tr>
        <th style="width:38%">EARNING</th><th class="r" style="width:12%">RM</th>
        <th style="width:38%">DEDUCTION</th><th class="r" style="width:12%">RM</th>
      </tr></thead>
      <tbody>
        ${Array.from({ length: rows }, (_, i) => pair(parts.earnings[i], parts.deductions[i])).join("")}
        <tr class="spacer"><td></td><td></td><td></td><td></td></tr>
        <tr class="tot">
          <td class="l">GROSS PAY</td><td class="r">${n2(line.gross)}</td>
          <td class="l">TOTAL DEDUCTION</td><td class="r">${n2(parts.totalDeductions)}</td>
        </tr>
        <tr><td class="l pcb">PCB: Monthly: ${n2(line.pcb)}</td><td class="r"></td><td></td><td></td></tr>
        ${allowanceRows}
        <tr class="net">
          <td></td><td class="r"></td>
          <td class="l" style="text-align:right">Net Pay</td>
          <td class="r">${n2(line.net)}</td>
        </tr>
      </tbody>
    </table>

    <table class="foot"><tbody><tr>
      <td style="width:40%">
        <div class="cap">&lt;———————— CURRENT MONTH ————————&gt;</div>
        <table class="contrib"><tbody>
          <tr>
            <td style="width:74px"></td>
            <td class="hd">E.P.F</td><td class="hd">SOCSO</td>
            ${skbbkCol ? '<td class="hd">SKBBK</td>' : ""}
            <td class="hd">E.I.S</td><td class="hd">Tax</td>
          </tr>
          <tr>
            <td class="who">EMPLOYEE :</td>
            <td class="amt">${n2(line.epf.ee)}</td><td class="amt">${n2(line.socso.ee)}</td>
            ${skbbkCol ? `<td class="amt">${n2(line.skbbk)}</td>` : ""}
            <td class="amt">${n2(line.eis.ee)}</td><td class="amt">${n2(line.pcb)}</td>
          </tr>
          <tr>
            <td class="who">EMPLOYER :</td>
            <td class="amt">${n2(line.epf.er)}</td><td class="amt">${n2(line.socso.er)}</td>
            ${skbbkCol ? "<td></td>" : ""}
            <td class="amt">${n2(line.eis.er)}</td><td></td>
          </tr>
          <tr class="total-row">
            <td class="who">TOTAL :</td>
            <td class="amt">${n2(line.epf.ee + line.epf.er)}</td>
            <td class="amt">${n2(line.socso.ee + line.socso.er)}</td>
            ${skbbkCol ? `<td class="amt">${n2(line.skbbk)}</td>` : ""}
            <td class="amt">${n2(line.eis.ee + line.eis.er)}</td><td></td>
          </tr>
        </tbody></table>
      </td>

      <td style="width:18%; text-align:center">
        <div class="cap">———DEDUCTION———</div>
        <div style="color:#78716c; font-size:9.5px">-Amt-</div>
        ${line.eplDeduction > 0 ? `<div>EPL</div><div class="amt" style="text-align:right; font-family:'Courier New',monospace">${n2(line.eplDeduction)}</div>` : ""}
        ${line.ptptnDeduction > 0 ? `<div>PTPTN</div><div class="amt" style="text-align:right; font-family:'Courier New',monospace">${n2(line.ptptnDeduction)}</div>` : ""}
        ${line.eplDeduction === 0 && line.ptptnDeduction === 0 ? '<div style="color:#d6d3d1">—</div>' : ""}
      </td>

      <td style="width:42%">
        <div class="chop">
          <div class="cn">马来西亚基督教信义会</div>
          <div class="en">LUTHERAN CHURCH IN MALAYSIA</div>
          <div class="ad">Level 6, Luther Centre, No. 6, Jalan Utara,</div>
          <div class="ad">46200 Petaling Jaya, Selangor.</div>
          <div class="ad">Tel: 03-79565992 / 03-79560014</div>
          <div class="ad">Fax: 03-79576953&nbsp; Email: hq@lcm.org.my</div>
        </div>
        <div class="sigs">
          <div class="row"><span class="lbl">APPROVED BY</span><span class="line"></span></div>
          <div class="row"><span class="lbl">RECEIVED BY</span><span class="line"></span></div>
        </div>
      </td>
    </tr></tbody></table>
  </div>
</body></html>`;
}

/**
 * Open the payslip in a window of its own.
 *
 * Returns false when the browser refused to open it, which is a pop-up
 * blocker and worth saying rather than appearing to do nothing — the same
 * shape openLeaveForm has, except that one fails silently.
 */
export function openPayslip(d: PayslipDocData): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(payslipHtml(d));
  w.document.close();
  return true;
}
