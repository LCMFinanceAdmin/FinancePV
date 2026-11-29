// Render the payroll run review sheet, so somebody can look at it before it
// is put in front of a committee.
//
//   npm run preview:run            84 employees, the awkward case
//   npm run preview:run -- --small a dozen, to read the layout close up
//   npm run preview:run -- --clean no custom columns, no EPL, no PTPTN
//
// It writes the PDF and the workbook side by side, because the two are meant
// to answer the same questions and the only way to know they do is to open
// both.
//
// Invented figures throughout, and deliberately the AWKWARD case: long names,
// EPL on some, PTPTN on others, two custom allowance columns, unpaid leave,
// and one row rigged not to add up — so the red marking that warns a reviewer
// off approving it is exercised rather than assumed.
//
// WHAT IT CHECKS: that the table fits the page rather than running off the
// right-hand edge, which is the one fault a sheet like this hides until it is
// printed. The widths are read back out of the rendered file.

import { createElement } from "react";
import { renderToFile } from "@react-pdf/renderer";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { RunReviewPDF } from "@/components/payroll/run-review-pdf";
import { generateRunReviewWorkbook } from "@/components/payroll/run-review-xlsx";
import { buildRunReview, type RunReviewInput } from "@/lib/payroll/run-review";

const small = process.argv.includes("--small");
const clean = process.argv.includes("--clean");
const COUNT = small ? 12 : 84;

const FIRST = ["ADELINE", "ALVIN", "AMELIA", "ANDRY", "AUDREY", "CATHERINE", "CHAI", "DANIEL",
  "ESTHER", "FELICIA", "GRACE", "HANNAH", "IRENE", "JOSHUA", "KENNETH", "LYDIA", "MARCUS",
  "NATALIE", "OLIVIA", "PRISCILLA", "RAYMOND", "SAMUEL", "TABITHA", "VICTOR"];
const LAST = ["LOW HUI CHING", "TAN WEI JIANH", "A/P JALI", "A/L ALANG", "TAY SWEE LIN",
  "TEO AI SZU", "SUIT FONG", "ANAK ARDY", "BIN NGAH", "LAM YENG", "LIEN THAI", "MUN KWAN",
  "WAI HON", "SIEW LENG", "CHEE KEONG"];

const name = (i: number) =>
  `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const rows: RunReviewInput[] = Array.from({ length: COUNT }, (_, i) => {
  const gross = round2(2500 + ((i * 137) % 2600));
  const epfEe = round2(Math.ceil(gross * 0.11));
  const epfEr = round2(Math.ceil(gross * 0.13));
  const socsoEe = round2(gross * 0.005);
  const socsoEr = round2(gross * 0.0175);
  const skbbk = i % 3 === 0 ? 0 : round2(gross * 0.0075);
  const eisEe = round2(gross * 0.002);
  const eisEr = round2(gross * 0.002);
  const pcb = i % 4 === 0 ? 0 : round2(60 + (i % 9) * 35);
  const epl = !clean && i % 11 === 3 ? 280 : 0;
  const ptptn = !clean && i % 13 === 5 ? 182.30 : 0;
  const unpaid = !clean && i === 6 ? 213.33 : 0;

  const customItems = clean ? [] : [
    ...(i % 9 === 2 ? [{ label: "COLA", type: "allowance" as const, amount: 450, inGross: false }] : []),
    ...(i % 17 === 4
      ? [{ label: "Salary Difference 2024/25", type: "allowance" as const, amount: 870, inGross: true }]
      : []),
    ...(i % 23 === 7 ? [{ label: "Staff welfare", type: "deduction" as const, amount: 30, inGross: false }] : []),
  ];
  const allowances = round2(customItems.filter(c => !c.inGross && c.type === "allowance")
    .reduce((t, c) => t + c.amount, 0));
  const customDed = round2(customItems.filter(c => !c.inGross && c.type === "deduction")
    .reduce((t, c) => t + c.amount, 0));

  const deductions = round2(pcb + epfEe + socsoEe + skbbk + eisEe + epl + ptptn + unpaid + customDed);
  // One row rigged not to add up, so the warning is exercised rather than
  // taken on trust. There is no way to produce this from the app; it stands
  // in for a bug that has not happened yet.
  const fiddle = !clean && i === 41 ? 12.5 : 0;
  const net = round2(gross - deductions + allowances + fiddle);

  return {
    name: name(i), empNo: `EMP-${String(100 + i).padStart(3, "0")}`,
    gross, pcb, epfEe, epfEr, socsoEe, socsoEr, skbbk, eisEe, eisEr,
    epl, ptptn, unpaid, customItems, netAdjustment: 0, net,
    totalLcm: round2(gross + epfEr + socsoEr + eisEr + allowances),
  };
});

const review = buildRunReview(rows, {
  periodLabel: "December 2026",
  status: "DRAFT",
  generatedAt: new Date("2026-11-29T09:40:00"),
});

const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const suffix = `${small ? "-small" : ""}${clean ? "-clean" : ""}`;
const pdfOut = join(dir, `payroll-run-review${suffix}.pdf`);
const xlsxOut = join(dir, `payroll-run-review${suffix}.xlsx`);

await renderToFile(createElement(RunReviewPDF, { review }), pdfOut);
const blob = await generateRunReviewWorkbook(review);
writeFileSync(xlsxOut, Buffer.from(await blob.arrayBuffer()));

console.log(`\n${pdfOut}\n${xlsxOut}\n`);
console.log(`${review.rows.length} employees · net RM ${review.totals.net.toLocaleString("en-MY", { minimumFractionDigits: 2 })}`);
console.log(`Columns: ${review.customCols.map(c => c.label).join(", ") || "none"} custom`
  + ` · EPL ${review.hasEpl ? "yes" : "no"} · PTPTN ${review.hasPtptn ? "yes" : "no"}`
  + ` · unpaid ${review.hasUnpaid ? "yes" : "no"}`);
console.log(review.problems.length === 0
  ? "Every row adds up."
  : `${review.problems.length} row(s) flagged: ${review.problems.map(p => p.name).join(", ")}`);
console.log();

// ── Does it fit the page? ────────────────────────────────────────────────
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
const doc = await getDocument({ url: pathToFileURL(pdfOut).href, useSystemFonts: true }).promise;
const page = await doc.getPage(1);
const [, , pageW] = page.view as number[];
const { items } = await page.getTextContent();
type Item = { str: string; transform: number[]; width: number };
const text = (items as Item[]).filter(i => i.str.trim());
const rightMost = Math.max(...text.map(i => i.transform[4] + i.width));
const leftMost = Math.min(...text.map(i => i.transform[4]));

console.log(`Page ${Math.round(pageW)}pt wide · ${doc.numPages} pages`);
console.log(`Content runs ${Math.round(leftMost)}pt – ${Math.round(rightMost)}pt`);
if (rightMost > pageW - 10) {
  console.log(`\nIT RUNS OFF THE PAGE by ${Math.round(rightMost - (pageW - 10))}pt. `
    + `Narrow a column or drop one.\n`);
  process.exitCode = 1;
} else {
  console.log(`${Math.round(pageW - 24 - rightMost)}pt of margin to spare on the right.\n`);
}
