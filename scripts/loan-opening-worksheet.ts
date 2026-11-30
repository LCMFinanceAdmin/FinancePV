// What was repaid on each loan before this system started tracking it.
//
// A loan is keyed with its ORIGINAL amount so the yearly sheet can fill in the
// instalments for every year it has already run through (migration 259). That
// is right for the sheet and wrong for the balance: the outstanding figure is
// principal less the repayments on record, and a loan agreed in 2023 has none
// here, so it reads as though nothing had ever been repaid. Quote that balance
// to somebody and it overstates their debt by everything they have paid.
//
// Migration 260 built the answer — one opening entry carrying the total paid
// before this system — and it has been keyed for almost none of them.
//
// This cannot be derived, and the library says so where repaidBySchedule is
// defined: a month missed, a month paid twice or a lump sum settled off the
// books all make the real figure differ, and the person keying it has the
// paper record in front of them and this does not. So the worksheet carries
// the schedule's suggestion in one column and an empty column beside it for
// the figure that is actually true, which is the only one that gets keyed.
//
//   npm run worksheet:loan-openings -- <loans.json> [YYYY-MM]
//
// The JSON is a dump of active loans with no repayment row. The month is what
// the opening balance is stated as at, and defaults to the last completed one.

import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { repaidBySchedule, totalRepayable, installmentAmount } from "../lib/payroll/loan.ts";

const n = (v: unknown) => Number(v ?? 0);
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

interface Loan {
  id: string; loan_no: string; status: string;
  principal: number | string; monthly_installment: number | string;
  final_installment: number | string | null;
  term_months: number; start_month: string | null;
  purpose: string | null; emp_no: string; full_name: string;
}

async function main() {
  const file = process.argv[2];
  if (!file) { console.error("Pass the dumped loans JSON."); process.exit(1); }
  const loans = JSON.parse(readFileSync(file, "utf8")) as Loan[];

  // As at the end of this month. The opening balance is "everything repaid up
  // to and including", so it needs a month stated against it or it means
  // nothing — that is why balance_as_at exists on the PTPTN side too.
  const asAt = process.argv[3] ?? (() => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  })();
  const [asAtY, asAtM] = asAt.split("-").map(Number);

  const rows = loans.map(l => {
    const loan = {
      principal: n(l.principal), monthly_installment: n(l.monthly_installment),
      term_months: l.term_months, final_installment: n(l.final_installment),
      start_month: l.start_month,
    };
    const startsLater = !!l.start_month
      && (new Date(l.start_month).getFullYear() > asAtY
        || (new Date(l.start_month).getFullYear() === asAtY
            && new Date(l.start_month).getMonth() + 1 > asAtM));
    const suggested = startsLater ? 0 : round2(repaidBySchedule(loan, asAtY, asAtM));
    const total = round2(totalRepayable(loan));
    const elapsed = l.start_month && !startsLater
      ? (asAtY - new Date(l.start_month).getFullYear()) * 12
        + (asAtM - (new Date(l.start_month).getMonth() + 1)) + 1
      : 0;
    return {
      name: l.full_name, no: l.emp_no, loan: l.loan_no,
      start: l.start_month ?? "", term: l.term_months,
      inst: n(l.monthly_installment),
      last: round2(installmentAmount(loan, l.term_months)),
      principal: n(l.principal), total,
      elapsed: Math.max(0, Math.min(elapsed, l.term_months)),
      suggested,
      suggestedLeft: round2(n(l.principal) - suggested),
      actual: null as number | null,
      note: startsLater
        ? `Starts ${l.start_month} — nothing repaid yet, no opening balance needed`
        : l.purpose ?? "",
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM Finance — loan opening balances";
  wb.created = new Date();
  const ws = wb.addWorksheet(`As at ${asAt}`);

  ws.columns = [
    { header: "Employee", key: "name", width: 30 },
    { header: "Emp no", key: "no", width: 10 },
    { header: "Loan", key: "loan", width: 14 },
    { header: "Started", key: "start", width: 12 },
    { header: "Term", key: "term", width: 7 },
    { header: "Instalment", key: "inst", width: 12 },
    { header: "Final", key: "last", width: 11 },
    { header: "Principal", key: "principal", width: 12 },
    { header: "Months elapsed", key: "elapsed", width: 15 },
    { header: "Schedule says repaid", key: "suggested", width: 20 },
    { header: "Schedule says left", key: "suggestedLeft", width: 18 },
    { header: "ACTUAL repaid →", key: "actual", width: 18 },
    { header: "Note", key: "note", width: 46 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { vertical: "middle", wrapText: true };

  for (const r of rows) ws.addRow(r);

  // The column that gets keyed, marked so nobody fills in the wrong one.
  const actualCol = ws.getColumn("actual");
  actualCol.eachCell((cell, i) => {
    if (i === 1) {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE08A" } };
    } else {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF7DC" } };
      cell.border = { bottom: { style: "thin" }, top: { style: "thin" },
                      left: { style: "thin" }, right: { style: "thin" } };
    }
  });
  for (const key of ["inst", "last", "principal", "suggested", "suggestedLeft", "actual"]) {
    ws.getColumn(key).numFmt = "#,##0.00";
  }

  ws.addRow({});
  const note = ws.addRow({
    name: `Fill in "ACTUAL repaid" from the paper record — everything repaid up to and including ${asAt}.`,
  });
  note.font = { italic: true };
  ws.addRow({
    name: "The schedule columns assume every instalment was taken on time. A month missed, a month paid twice, "
        + "or a lump sum settled off the books all make the real figure differ.",
  }).font = { italic: true };

  const dir = join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `loan-opening-balances-${asAt}.xlsx`);
  await wb.xlsx.writeFile(out);

  console.log(`\n${out}\n`);
  console.log(`${rows.length} loans, as at ${asAt}\n`);
  for (const r of rows) {
    console.log(
      `${r.loan.padEnd(13)} ${r.name.slice(0, 26).padEnd(27)}`
      + ` principal ${r.principal.toFixed(2).padStart(9)}`
      + ` | ${String(r.elapsed).padStart(2)}/${String(r.term).padEnd(2)} months`
      + ` | schedule says repaid ${r.suggested.toFixed(2).padStart(9)}`
      + ` leaving ${r.suggestedLeft.toFixed(2).padStart(9)}`
      + (r.note.startsWith("Starts ") ? `  <-- ${r.note}` : ""));
  }
  console.log(`\nSchedule total repaid across all of them: RM `
    + rows.reduce((t, r) => t + r.suggested, 0).toFixed(2));
  console.log("These are suggestions. The ACTUAL column is the one that gets keyed.");
}

main().catch(e => { console.error(e); process.exit(1); });
