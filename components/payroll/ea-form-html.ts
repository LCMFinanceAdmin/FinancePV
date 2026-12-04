// Form EA, laid out as the form.
//
// C.P. 8A (Pin. 2024). This follows the official sheet section by section and
// line by line, including the lines the church never pays into -- ESOS, a
// gratuity, living accommodation, pension -- because an employee hands this to
// LHDN and an auditor expects the document they know. A form whose sections
// have been tidied away is no longer the form.
//
// Built as an HTML string and opened in a window, the way payment vouchers,
// the leave form and the leave year sheet already print. The browser dialog
// does Save as PDF, so there is no second renderer to keep in step.
//
// Renders one employee or every employee. Finance prints the lot in one go,
// one form to a page; an employee opens their own from My Salary. Both call
// the same function with the same data, so the copy an employee keeps is the
// copy the church filed.

import type { EaForm } from "@/lib/payroll/ea-form";

const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

const money = (v: number): string =>
  Number(v || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dmy = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};

/** A value box. Blank where the record has nothing, never a guessed figure. */
const box = (v: unknown) => `<span class="v">${v === "" || v === null || v === undefined ? "&nbsp;" : esc(v)}</span>`;
const amt = (v: number) => `<span class="rm">${money(v)}</span>`;

function onePage(f: EaForm, logoDataUri: string): string {
  const e = f.employee, er = f.employer;
  const row = (no: string, label: string, value: string) =>
    `<tr><td class="no">${no}</td><td class="lb">${label}</td><td class="am">${value}</td></tr>`;

  return `
<section class="sheet">
  <div class="masthead">
    <div class="mh-l">
      <div class="small">MALAYSIA PRIVATE SECTOR</div>
      <div class="small">(C.P. 8A &ndash; Pin. 2024)</div>
      <div class="small">INCOME TAX</div>
    </div>
    <div class="mh-c">
      <div class="t1">Employee&rsquo;s</div>
      <div class="t2">Statement of Remuneration</div>
    </div>
    <div class="mh-r">
      ${logoDataUri ? `<img src="${logoDataUri}" alt="">` : ""}
      <div class="ea">EA</div>
    </div>
  </div>

  <table class="hdr">
    <tr>
      <td>Employee&rsquo;s Tax Identification No. (TIN)</td><td class="f">${box(e.tin ?? "")}</td>
      <td>Serial No.</td><td class="f">${box("")}</td>
    </tr>
    <tr>
      <td>Employer&rsquo;s TIN</td><td class="f">${box(er.employer_tax_ref ?? "")}</td>
      <td>LHDNM State</td><td class="f">${box(er.lhdn_branch ?? "")}</td>
    </tr>
  </table>

  <div class="band">STATEMENT OF REMUNERATION FROM EMPLOYMENT</div>
  <div class="year">FOR THE YEAR ENDED 31 DECEMBER ${f.year}</div>
  <div class="warn">THIS FORM EA MUST BE PREPARED AND PROVIDED TO THE EMPLOYEE FOR INCOME TAX PURPOSE</div>

  <div class="sec"><span class="lt">A</span> PARTICULARS OF EMPLOYEE</div>
  <table class="part">
    <tr><td class="no">1.</td><td class="lb">Full Name of Employee / Pensioner (Mr./Miss/Madam)</td>
        <td class="f" colspan="3">${box(e.full_name)}</td></tr>
    <tr><td class="no">2.</td><td class="lb">Job Designation</td><td class="f">${box(e.designation ?? "")}</td>
        <td class="lb">3. Staff No. / Payroll No.</td><td class="f">${box(e.emp_no ?? "")}</td></tr>
    <tr><td class="no">4.</td><td class="lb">New I.C. No.</td><td class="f">${box(e.ic_no ?? "")}</td>
        <td class="lb">5. Passport No.</td><td class="f">${box("")}</td></tr>
    <tr><td class="no">6.</td><td class="lb">EPF No.</td><td class="f">${box(e.epf_no ?? "")}</td>
        <td class="lb">7. SOCSO No.</td><td class="f">${box(e.socso_no ?? "")}</td></tr>
    <tr><td class="no">8.</td><td class="lb">Number of children qualified for tax relief</td>
        <td class="f">${box(f.children)}</td>
        <td class="lb">9. If the period of employment is less than a year, please state:</td>
        <td class="f">
          <div class="sub">(a) Date of commencement ${box(dmy(f.partial?.commenced))}</div>
          <div class="sub">(b) Date of cessation ${box(dmy(f.partial?.ceased))}</div>
        </td></tr>
  </table>

  <div class="sec"><span class="lt">B</span> EMPLOYMENT INCOME, BENEFITS AND LIVING ACCOMMODATION
    <span class="note">(Excluding Tax Exempt Allowances / Perquisites / Gifts / Benefits)</span>
    <span class="rmh">RM</span></div>
  <table class="amts">
    ${row("1. (a)", "Gross salary, wages or leave pay (including overtime pay)", amt(f.grossSalary))}
    ${row("(b)", "Fees (including director fees), commission or bonus", amt(f.bonus))}
    ${row("(c)", "Gross tips, perquisites, awards / rewards or other allowances", amt(f.otherAllowances))}
    ${row("(d)", "Income tax borne by the employer in respect of his employee", amt(0))}
    ${row("(e)", "Employee Share Option Scheme (ESOS) benefit", amt(0))}
    ${row("(f)", "Gratuity for the period from &hellip;&hellip;&hellip;&hellip; to &hellip;&hellip;&hellip;&hellip;", amt(0))}
    ${row("2.", "Details of arrears and others for preceding years paid in the current year", amt(0))}
    ${row("3.", "Benefits in kind (Specify: &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;)", amt(0))}
    ${row("4.", "Value of living accommodation provided (Address: &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;)", amt(0))}
    ${row("5.", "Refund from unapproved Provident / Pension Fund", amt(0))}
    ${row("6.", "Compensation for loss of employment", amt(0))}
  </table>

  <div class="sec"><span class="lt">C</span> PENSION AND OTHERS</div>
  <table class="amts">
    ${row("1.", "Pension", amt(0))}
    ${row("2.", "Annuities or other periodical payments", amt(0))}
    <tr class="tot"><td class="no"></td><td class="lb">TOTAL</td><td class="am">${amt(f.totalIncome)}</td></tr>
  </table>

  <div class="sec"><span class="lt">D</span> TOTAL DEDUCTION</div>
  <table class="amts">
    ${row("1.", "Monthly tax deductions (MTD) remitted to LHDNM", amt(f.mtdRemitted))}
    ${row("2.", "CP38 deductions remitted to LHDNM", amt(0))}
    ${row("3.", "Zakat paid via salary deduction", amt(0))}
    ${row("4.", "Approved donations / gifts / contributions via salary deduction", amt(0))}
    ${row("5.", "Total claim for deduction by employee via Form TP1 &mdash; (a) Relief / (b) Zakat", amt(0))}
    ${row("6.", "Total qualifying child relief", amt(0))}
  </table>

  <div class="sec"><span class="lt">E</span> CONTRIBUTIONS PAID BY EMPLOYEE TO APPROVED PROVIDENT / PENSION FUND AND SOCSO</div>
  <table class="amts">
    ${row("1.", "Name of Provident Fund: <b>KWSP</b> &mdash; compulsory contribution (employee&rsquo;s share only)", amt(f.epfEmployee))}
    ${row("2.", "SOCSO &mdash; compulsory contribution (employee&rsquo;s share only)", amt(f.socsoEmployee))}
  </table>

  <div class="sec"><span class="lt">F</span> TOTAL TAX EXEMPT ALLOWANCES / PERQUISITES / GIFTS / BENEFITS</div>
  <table class="amts">
    ${row("", "", amt(0))}
  </table>

  <table class="foot">
    <tr>
      <td class="fl">
        <div class="fll">Name of Officer</div><div class="fv">${box(er.ea_officer_name ?? "")}</div>
        <div class="fll">Designation</div><div class="fv">${box(er.ea_officer_role ?? "")}</div>
        <div class="fll">Date</div><div class="fv">${box(dmy(new Date().toISOString()))}</div>
      </td>
      <td class="fr">
        <div class="fll">Name and Address of Employer</div>
        <div class="fv emp">${esc(er.name)}<br>${esc(er.address ?? "")}</div>
        <div class="fll">Employer&rsquo;s Telephone No.</div><div class="fv">${box(er.phone ?? "")}</div>
      </td>
    </tr>
  </table>

  ${f.monthsCovered.length < 12 || f.missing.length || f.unpaidLeave > 0 || f.eisEmployee > 0
    ? `<div class="flags">
    <div class="flags-h">Notes &mdash; not part of C.P. 8A</div>
    ${f.monthsCovered.length < 12
      ? `<div><b>Covers ${f.monthsCovered.length} finalised month${f.monthsCovered.length === 1 ? "" : "s"}</b>
           of ${f.year}${f.partial ? "" : " &mdash; the rest of the year has not been finalised"}.</div>` : ""}
    ${f.unpaidLeave > 0
      ? `<div>RM ${money(f.unpaidLeave)} of unpaid leave has been taken off the salary at B1(a).</div>` : ""}
    ${f.missing.length
      ? `<div><b>Not on record, left blank:</b> ${f.missing.map(esc).join("; ")}.
           Tell Finance and a corrected form can be issued.</div>` : ""}
    ${f.eisEmployee > 0
      ? `<div>You also paid <b>RM ${money(f.eisEmployee)}</b> in EIS. C.P. 8A asks only for SOCSO at E2,
           so it is not shown there; the RM350 relief you claim on your return covers the two together.</div>` : ""}
  </div>` : ""}
</section>`;
}

export function eaFormHtml(forms: EaForm[], logoDataUri = ""): string {
  const year = forms[0]?.year ?? new Date().getFullYear();
  const who = forms.length === 1 ? forms[0].employee.full_name : `${forms.length} employees`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Form EA ${year} &mdash; ${esc(who)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#eef2f7;font-family:Arial,"Segoe UI",sans-serif;color:#111}
  .toolbar{position:sticky;top:0;z-index:5;display:flex;gap:8px;align-items:center;
           padding:10px 14px;background:#16335e}
  .btn-print,.btn-close{border:0;border-radius:6px;padding:7px 14px;font-size:13px;font-weight:600;cursor:pointer}
  .btn-print{background:#4a6da7;color:#fff}
  .btn-close{background:#e5e7eb;color:#374151}
  .count{color:#c7d6ee;font-size:12px;margin-left:6px}
  .sheet{width:210mm;min-height:297mm;margin:14px auto;padding:10mm 11mm;background:#fff;
         box-shadow:0 2px 16px rgba(22,51,94,.18);font-size:9.2px;line-height:1.35}
  .masthead{display:flex;align-items:flex-start;justify-content:space-between;
            border-bottom:1.5px solid #111;padding-bottom:4px}
  .small{font-size:8px}
  .mh-c{text-align:center}
  .t1{font-size:11px}
  .t2{font-size:14px;font-weight:700}
  .mh-r{text-align:right}
  .mh-r img{height:26px;display:block;margin-left:auto}
  .ea{font-size:22px;font-weight:700;letter-spacing:2px}
  table{width:100%;border-collapse:collapse}
  .hdr{margin-top:5px}
  .hdr td{padding:2px 4px;font-size:8.6px;vertical-align:middle}
  .hdr td.f{border:1px solid #111;min-width:28mm;height:14px}
  .v{font-weight:700}
  .band{margin-top:6px;background:#111;color:#fff;text-align:center;font-weight:700;
        font-size:9.4px;letter-spacing:.4px;padding:3px}
  .year{text-align:center;font-weight:700;font-size:9.4px;margin-top:3px}
  .warn{text-align:center;font-size:8px;font-style:italic;margin:2px 0 5px}
  .sec{background:#dde5f1;border:1px solid #111;border-bottom:0;padding:2px 4px;
       font-weight:700;font-size:8.8px;margin-top:5px;position:relative}
  .lt{display:inline-block;width:12px;background:#111;color:#fff;text-align:center;margin-right:4px}
  .note{font-weight:400;font-style:italic}
  .rmh{float:right}
  .part td,.amts td,.foot td{border:1px solid #111;padding:2px 4px;vertical-align:top}
  .part td.no,.amts td.no{width:9%;font-weight:700}
  .amts td.lb{width:74%}
  .amts td.am{width:17%;text-align:right}
  .rm{font-weight:700;font-variant-numeric:tabular-nums}
  .sub{margin:1px 0}
  .tot td{background:#f1f4f9;font-weight:700}
  .foot{margin-top:6px}
  .foot td{width:50%;padding:4px 6px}
  .fll{font-size:7.6px;color:#444;margin-top:3px}
  .fv{min-height:13px;border-bottom:1px solid #111;font-weight:700}
  .fv.emp{border-bottom:0;font-weight:400;line-height:1.3}
  .flags{margin-top:6px;border-left:3px solid #c08a00;background:#fffbeb;
         padding:5px 7px;font-size:8px;color:#5b4300}
  .flags div{margin:1px 0}
  .flags-h{font-weight:700;letter-spacing:.3px;margin-bottom:2px !important}
  @media print{
    body{background:#fff}
    .toolbar{display:none}
    .sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none;
           page-break-after:always;break-after:page}
    .sheet:last-child{page-break-after:auto;break-after:auto}
    @page{size:A4;margin:9mm}
  }
</style></head>
<body>
  <div class="toolbar">
    <button class="btn-print" onclick="window.print()">Print / Save as PDF</button>
    <button class="btn-close" onclick="window.close()">Close</button>
    <span class="count">${forms.length} form${forms.length === 1 ? "" : "s"} &middot; year ended 31 December ${year}</span>
  </div>
  ${forms.map(f => onePage(f, logoDataUri)).join("\n")}
</body></html>`;
}

export function openEaForms(forms: EaForm[], logoDataUri = "") {
  if (!forms.length) return;
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(eaFormHtml(forms, logoDataUri));
  w.document.close();
}
