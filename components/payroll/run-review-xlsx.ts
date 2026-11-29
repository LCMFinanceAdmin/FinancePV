// The payroll run as a workbook, for the reviewer who wants to sort and total
// it themselves.
//
// The companion to run-review-pdf, and deliberately wider than it. Paper has
// an edge and a spreadsheet does not, so this carries the employer side of
// every contribution and the cost per employee as well — the figures the PDF
// summarises rather than lists. Both are rendered from the same RunReview, so
// a question answered from one is answered the same way from the other.
//
// Two sheets. "Run" is the figures; "Summary" is the totals, the reconciliation
// and the sign-off, so the person who prints only the first page still gets
// something that says what it is and whether it adds up.

import { costParts, deductionParts, standingOf, colKey, type RunReview } from "@/lib/payroll/run-review";

const MONEY = "#,##0.00";
const INK = "FF1C1917";
const HEADER_BG = "FF1E3A5F";
const GREY = "FF78716C";

export async function generateRunReviewWorkbook(review: RunReview): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Lutheran Church in Malaysia";
  wb.created = review.generatedAt;

  const standing = standingOf(review.status);
  const draft = !standing.finalized;

  // ── The figures ─────────────────────────────────────────────────────
  const ws = wb.addWorksheet("Run", {
    views: [{ state: "frozen", xSplit: 2, ySplit: 5 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const cols: { header: string; width: number; money?: boolean }[] = [
    { header: "No.", width: 5 },
    { header: "Employee", width: 30 },
    { header: "Emp No.", width: 11 },
    { header: "Gross (RM)", width: 13, money: true },
    { header: "PCB", width: 11, money: true },
    { header: "EPF Employee", width: 13, money: true },
    { header: "SOCSO Employee", width: 14, money: true },
    { header: "SKBBK", width: 11, money: true },
    { header: "EIS Employee", width: 12, money: true },
    ...(review.hasEpl ? [{ header: "EPL", width: 11, money: true }] : []),
    ...(review.hasPtptn ? [{ header: "PTPTN", width: 11, money: true }] : []),
    ...(review.hasUnpaid ? [{ header: "Unpaid leave", width: 13, money: true }] : []),
    ...review.customCols.map(c => ({
      // "+" or "−" is the direction; "in gross" says the figure is already
      // inside the Gross column and is not added again to reach net.
      header: `${c.label} (${c.type === "allowance" ? "+" : "−"}${c.inGross ? ", in gross" : ""})`,
      width: 16, money: true,
    })),
    { header: "Deductions", width: 13, money: true },
    { header: "NET PAY (RM)", width: 14, money: true },
    // Employer side: not on the printed sheet, because it is not what the
    // person is paid. Here, because it is what the church owes.
    { header: "EPF Employer", width: 13, money: true },
    { header: "SOCSO Employer", width: 14, money: true },
    { header: "EIS Employer", width: 12, money: true },
    { header: "Cost to LCM", width: 14, money: true },
    { header: "Adds up?", width: 11 },
  ];
  ws.columns = cols.map(c => ({ width: c.width }));

  const title = ws.addRow([`Payroll Run — ${review.periodLabel}`]);
  title.font = { bold: true, size: 14, color: { argb: INK } };
  ws.mergeCells(1, 1, 1, cols.length);

  const sub = ws.addRow([
    `Lutheran Church in Malaysia · ${review.rows.length} employees · `
    + `${standing.stamp} · `
    + `prepared ${review.generatedAt.toLocaleString("en-MY")}`,
  ]);
  sub.font = { size: 10, color: { argb: draft ? "FFB45309" : GREY }, bold: draft };
  ws.mergeCells(2, 1, 2, cols.length);
  ws.addRow([]);

  const head = ws.addRow(cols.map(c => c.header));
  head.eachCell(c => {
    c.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_BG } };
    c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols.length } };

  for (const r of review.rows) {
    const values: (string | number)[] = [
      r.no, r.name, r.empNo,
      r.gross, r.pcb, r.epfEe, r.socsoEe, r.skbbk, r.eisEe,
      ...(review.hasEpl ? [r.epl] : []),
      ...(review.hasPtptn ? [r.ptptn] : []),
      ...(review.hasUnpaid ? [r.unpaid] : []),
      ...review.customCols.map(c => r.custom[colKey(c)] ?? 0),
      r.deductions, r.net,
      r.epfEr, r.socsoEr, r.eisEr, r.totalLcm,
      r.reconciles ? "yes" : "NO — CHECK",
    ];
    const row = ws.addRow(values);
    row.eachCell((cell, col) => {
      cell.font = { size: 10 };
      cell.border = { top: { style: "hair" }, bottom: { style: "hair" }, left: { style: "thin" }, right: { style: "thin" } };
      if (cols[col - 1]?.money) cell.numFmt = MONEY;
      if (col === 3) { cell.numFmt = "@"; cell.value = String(cell.value ?? ""); }
    });
    if (!r.reconciles) {
      // Marked on the row, not only in a note at the bottom. A workbook gets
      // sorted, and a note at the bottom does not travel with the row.
      row.eachCell(cell => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEE2E2" } };
        cell.font = { size: 10, color: { argb: "FFB91C1C" }, bold: true };
      });
    }
  }

  const t = review.totals;
  const totalRow = ws.addRow([
    "", `TOTAL — ${review.rows.length} employees`, "",
    t.gross, t.pcb, t.epfEe, t.socsoEe, t.skbbk, t.eisEe,
    ...(review.hasEpl ? [t.epl] : []),
    ...(review.hasPtptn ? [t.ptptn] : []),
    ...(review.hasUnpaid ? [t.unpaid] : []),
    ...review.customCols.map(c => t.custom[colKey(c)] ?? 0),
    t.deductions, t.net,
    t.epfEr, t.socsoEr, t.eisEr, t.totalLcm,
    review.problems.length === 0 ? "all rows" : `${review.problems.length} to check`,
  ]);
  totalRow.eachCell((cell, col) => {
    cell.font = { bold: true, size: 10 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEF2F7" } };
    cell.border = { top: { style: "medium" }, bottom: { style: "double" } };
    if (cols[col - 1]?.money) cell.numFmt = MONEY;
  });

  // ── What it comes to, and who signed ────────────────────────────────
  const sum = wb.addWorksheet("Summary", {
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  sum.columns = [{ width: 34 }, { width: 18 }, { width: 52 }];

  const put = (label: string, value: number | string, note = "") => {
    const r = sum.addRow([label, value, note]);
    if (typeof value === "number") { r.getCell(2).numFmt = MONEY; r.getCell(2).alignment = { horizontal: "right" }; }
    r.getCell(3).font = { size: 9, color: { argb: GREY } };
    return r;
  };

  const sTitle = sum.addRow([`Payroll Run — ${review.periodLabel}`]);
  sTitle.font = { bold: true, size: 14 };
  const sStatus = sum.addRow([standing.stamp]);
  sum.addRow([standing.note]).font = { size: 9, color: { argb: GREY } };
  sStatus.font = { bold: true, size: 11, color: { argb: draft ? "FFB45309" : "FF15803D" } };
  sum.addRow([`Prepared ${review.generatedAt.toLocaleString("en-MY")}`])
     .font = { size: 9, color: { argb: GREY } };
  sum.addRow([]);

  put("Employees", review.rows.length);
  put("Gross wages", t.gross);
  put("Deductions", t.deductions, deductionParts(review));
  if (t.allowances !== 0) put("Allowances paid on top", t.allowances, "Outside the gross, so no EPF, SOCSO, EIS or PCB");
  if (t.netAdjustment !== 0) put("Net corrections", t.netAdjustment, "Belonging to no scheme");
  put("NET PAY TO STAFF", t.net, "What leaves the bank").font = { bold: true, size: 11 };
  sum.addRow([]);
  put("EPF — employer", t.epfEr);
  put("SOCSO — employer", t.socsoEr);
  put("EIS — employer", t.eisEr);
  put("TOTAL COST TO LCM", t.totalLcm, costParts(review))
    .font = { bold: true, size: 11 };
  sum.addRow([]);

  const check = sum.addRow([
    "Rows that add up",
    review.problems.length === 0 ? "all" : `${review.rows.length - review.problems.length} of ${review.rows.length}`,
    review.problems.length === 0
      ? "Gross less deductions equals net on every row."
      : "Do not approve until the rows marked in red on the Run sheet are explained.",
  ]);
  check.font = { bold: true, size: 11, color: { argb: review.problems.length === 0 ? "FF15803D" : "FFB91C1C" } };
  for (const p of review.problems) {
    sum.addRow(["", p.name, `out by ${p.off.toFixed(2)}`])
       .font = { size: 9, color: { argb: "FFB91C1C" } };
  }

  sum.addRow([]);
  sum.addRow(["Signed off"]).font = { bold: true, size: 11 };
  // Two hands, not four — and Checked by with no post named beside it, so
  // whoever checks writes their own name and date. The approvals that
  // release the money are taken on the vouchers, not here. Same block as the
  // printed sheet, deliberately.
  for (const [role, who] of [
    ["Prepared by", "Finance"],
    ["Checked by", ""],
  ]) {
    const r = sum.addRow([role, "", who]);
    r.getCell(2).border = { bottom: { style: "thin" } };
    r.getCell(3).font = { size: 9, color: { argb: GREY } };
    r.height = 24;
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
