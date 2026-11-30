// Render the printed payslip so somebody can look at it.
//
// This is the copy Finance prints, which is a different document from the one
// Share attaches — that one is React-PDF and has preview:payslip. Until this
// existed the printed copy could only be seen by signing in, opening an
// employee, opening a month and pressing Print, and it was the copy that had
// gone wrong twice without anybody noticing.
//
//   npm run preview:payslip-print              the awkward case
//   npm run preview:payslip-print -- --plain    salary and statutory only
//
// The awkward case is deliberately the widest a slip gets: a loan, PTPTN,
// unpaid leave, an allowance inside the gross and one outside it, a net
// adjustment, and SKBBK for somebody over 60. Every optional row is present.
// Anything that fits here fits.
//
// WHAT IT CHECKS is the sum a payslip has to get right — that the earnings
// add up to GROSS PAY, and that gross less deductions plus allowances is the
// net printed beneath them — against the rendered file rather than against
// the inputs, so a figure that never reached the page says so here.

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { payslipHtml } from "@/components/payroll/payslip-html";
import { payslipParts } from "@/lib/payroll/payslip-lines";
import type { CalcLine } from "@/lib/payroll/calc";
import type { PayrollEmployee, PayrollSalary } from "@/lib/types";

const plain = process.argv.includes("--plain");
const round2 = (n: number) => Math.round(n * 100) / 100;

const emp = {
  id: "x", emp_no: "EMP-038", full_name: "Ling Kong Hoon",
  ic_no: "660702086165", epf_no: "15820717", tin: "SG 10234567080",
  designation: "PASTOR", posting_type: "CHURCH", church_name: "Permai Lutheran Church",
  department: null, date_commenced: "2023-01-01", increment_month_override: null,
  is_pastor: true, status: "ACTIVE",
} as unknown as PayrollEmployee;

// The names calc.ts reads (SalaryComponents), not the ones the form uses.
const salary = {
  id: "s", base_salary: 3400, stm_allowance: 0,
  increment_carried: 120, increment_current: 80,
  experience_bonus: 600, family_allowance: 150, effective_from: "2026-01-01",
} as unknown as PayrollSalary;

const customItems: CalcLine["customItems"] = plain ? [] : ([
  { label: "Salary difference 2024/2025", type: "allowance", amount: 760, inGross: true },
  { label: "Phone allowance", type: "allowance", amount: 150, inGross: false },
  { label: "Staff purchase", type: "deduction", amount: 65, inGross: false },
] as CalcLine["customItems"]);

const line = (() => {
  const l = {
    gross: plain ? 4350 : 5110,
    epf: { ee: plain ? 479 : 563, er: plain ? 566 : 665 },
    socso: { ee: 0, er: plain ? 51.65 : 60.25 },
    eis: { ee: 0, er: 0 },
    // Over 60: SKBBK instead of the ordinary SOCSO employee share, and no EIS.
    skbbk: plain ? 0 : 27.95,
    pcb: plain ? 0 : 143.5,
    eplDeduction: plain ? 0 : 300,
    ptptnDeduction: plain ? 0 : 80,
    customDeductions: plain ? 0 : 65,
    customAllowances: plain ? 0 : 150,
    netAdjustment: plain ? 0 : 25,
    unpaidLeave: plain
      ? { days: 0, amount: 0, dayRate: 0 }
      : { days: 2, amount: 340.67, dayRate: 170.33 },
    customItems,
    adjustments: [] as CalcLine["adjustments"],
    net: 0,
  } as CalcLine;
  l.net = round2(
    l.gross - l.epf.ee - l.socso.ee - l.skbbk - l.eis.ee - l.pcb
    - l.eplDeduction - l.ptptnDeduction - l.customDeductions
    + l.customAllowances + l.netAdjustment - l.unpaidLeave.amount);
  return l;
})();

const html = payslipHtml({
  emp, salary, line, month: plain ? "March" : "June",
  monthNum: plain ? 3 : 6, year: 2026,
});

const dir = join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const out = join(dir, `payslip-print-preview${plain ? "-plain" : ""}.html`);
writeFileSync(out, html, "utf8");
console.log(`\n${out}`);
console.log(pathToFileURL(out).href);

// ── what the page has to get right ────────────────────────────────────────
const parts = payslipParts({ emp, salary, line, monthNum: plain ? 3 : 6, year: 2026 });
const n2 = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

console.log("\nEARNING");
for (const e of parts.earnings) console.log(`  ${e.label.padEnd(32)} ${n2(e.amount).padStart(10)}`);
console.log(`  ${"GROSS PAY".padEnd(32)} ${n2(line.gross).padStart(10)}`);
console.log("\nDEDUCTION");
for (const d of parts.deductions) console.log(`  ${d.label.padEnd(32)} ${n2(d.amount).padStart(10)}`);
console.log(`  ${"TOTAL DEDUCTION".padEnd(32)} ${n2(parts.totalDeductions).padStart(10)}`);
if (parts.allowances.length) {
  console.log("\nADD: ALLOWANCES");
  for (const a of parts.allowances) console.log(`  ${a.label.padEnd(32)} ${n2(a.amount).padStart(10)}`);
}
console.log(`\n  ${"NET PAY".padEnd(32)} ${n2(line.net).padStart(10)}`);

const earned = round2(parts.earnings.reduce((s, e) => s + e.amount, 0));
const balance = round2(line.gross - parts.totalDeductions + parts.totalAllowances);
const problems: string[] = [];
if (earned !== round2(line.gross)) {
  problems.push(`earnings come to ${n2(earned)} against a GROSS PAY of ${n2(line.gross)}`);
}
if (balance !== round2(line.net)) {
  problems.push(`gross less deductions plus allowances is ${n2(balance)} against a NET of ${n2(line.net)}`);
}
// And the figures have to have reached the page, not merely been computed.
for (const [what, v] of [["gross", line.gross], ["net", line.net],
                         ["total deduction", parts.totalDeductions]] as const) {
  if (!html.includes(n2(v))) problems.push(`the ${what} (${n2(v)}) is not on the page`);
}

if (problems.length) {
  console.error("\n" + problems.map(p => `WRONG: ${p}`).join("\n"));
  process.exit(1);
}
console.log("\nThe lines add up to the gross, and gross less deductions plus allowances is the net.");
console.log("Open the file above and print it to check it lands on one page.");
