// The review sheet for a real payroll run, produced outside the browser.
//
//   npm run review:run -- 2026 12
//
// WHY THIS EXISTS. The review sheet's home is the two buttons on the run page;
// that is the path Finance uses and the only one with a user behind it. But an
// agent working on this codebase cannot sign in, so it could never look at the
// thing it had built against the figures that matter — only against invented
// ones (see scripts/preview-run.ts). This renders the same documents from the
// same model against the live run, so a layout fault or a figure that does not
// reconcile is found here rather than in a committee.
//
// TWO CAVEATS, both worth keeping in mind before trusting anything it prints:
//
//  1. It reads through `supabase db query`, which runs as postgres and so
//     BYPASSES RLS. It proves the arithmetic, never the permissions. What a
//     Finance Executive can actually see is `npm run verify:access`.
//  2. For a DRAFT run it recomputes the lines exactly as the page does, from
//     the salary records — because a draft has no `payroll_lines` rows yet.
//     That mirroring is the risk: if this file and the page ever drift, this
//     one is wrong and the page is right. Everything below the data load is
//     therefore the app's own functions, called with the app's own arguments,
//     and nothing is reimplemented here.
//
// It writes real salaries to disk, so the output goes to Downloads and NEVER
// into the repository, which is public.

import { createElement } from "react";
import { renderToFile } from "@react-pdf/renderer";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RunReviewPDF } from "../components/payroll/run-review-pdf.tsx";
import { generateRunReviewWorkbook } from "../components/payroll/run-review-xlsx.ts";
import { buildRunReview, type RunReviewInput } from "../lib/payroll/run-review.ts";
import {
  calcLine, ageAt, perkesoAgeAt, grossForMonth, monthDays, owedForRunMonth, thirteenthMonthItems,
  type CalcLine, type RateConfig, type ContributionBand,
} from "../lib/payroll/calc.ts";
import { itemsForRun, toCalcItem } from "../lib/payroll/custom-items.ts";
import { thirteenthMonthFor } from "../lib/payroll/thirteenth-month.ts";
import { dueFromBalance } from "../lib/payroll/loan.ts";
import { ptptnDue, type PtptnDirection, type PtptnDeduction } from "../lib/payroll/ptptn.ts";
import { inForceByPerson } from "../lib/payroll/salary-in-force.ts";
import { pcbForMonth } from "../lib/payroll/pcb.ts";
import type {
  PayrollEmployee, PayrollSalary, EmployeeLoan, PayrollRun, CustomPayrollItem,
  PayrollEmployeeCustomItem, PayrollAdjustmentSnapshot,
} from "../lib/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const MONTH_LABELS = ["", "January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December", "13th Month"];
const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = (n: number) => n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const year = Number(process.argv[2] ?? new Date().getFullYear());
const month = Number(process.argv[3] ?? new Date().getMonth() + 1);
if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 13) {
  console.error("usage: npm run review:run -- <year> <month 1-13>");
  process.exit(2);
}

// ── The data, in one round trip ─────────────────────────────────────────────
// One statement rather than a dozen, because each `npx supabase` call is a
// couple of seconds of process start-up. The shape mirrors the page's own
// loader: `select("*")` on each table, filtered the same way.
const SQL = `
with r as (select * from payroll_runs where year = ${year} and month = ${month} limit 1)
select json_build_object(
  'run',        (select to_jsonb(r) from r),
  -- The run's employer, or — projecting a month nobody has opened yet — the
  -- one the year's other runs were for, else the only active employer.
  'employer',   coalesce(
                  (select to_jsonb(e) from payroll_employers e, r where e.id = r.employer_id),
                  (select to_jsonb(e) from payroll_employers e where e.id =
                     (select employer_id from payroll_runs where year = ${year}
                      order by month desc limit 1)),
                  (select to_jsonb(e) from payroll_employers e where e.active
                   order by e.code limit 1)),
  'rates',      (select to_jsonb(t) from payroll_statutory_rates t, r where t.year = r.year limit 1),
  'bands',      coalesce((select json_agg(to_jsonb(t) order by t.wage_from) from payroll_contribution_bands t, r where t.year = r.year), '[]'::json),
  'employees',  coalesce((select json_agg(to_jsonb(t) order by t.full_name) from payroll_employees t
                  where t.employer_id = coalesce(
                    (select employer_id from r),
                    (select employer_id from payroll_runs where year = ${year} order by month desc limit 1),
                    (select id from payroll_employers where active order by code limit 1))), '[]'::json),
  -- The directory category sets the EPF retirement age: 70 in ministry,
  -- 60 at HQ. Taken from people, because is_pastor puts parish workers in
  -- with the office staff and they retire at 70 like the pastors.
  'people',     coalesce((select json_agg(json_build_object('id', t.id, 'category', t.category)) from people t), '[]'::json),
  'salaries',   coalesce((select json_agg(to_jsonb(t) order by t.effective_from desc) from payroll_salary t), '[]'::json),
  'loans',      coalesce((select json_agg(to_jsonb(t)) from employee_loans t where t.status = 'ACTIVE'), '[]'::json),
  'repayments', coalesce((select json_agg(json_build_object('loan_id', t.loan_id, 'amount', t.amount, 'payroll_run_id', t.payroll_run_id)) from loan_repayments t), '[]'::json),
  'ptptn',      coalesce((select json_agg(to_jsonb(t)) from employee_ptptn t where t.status = 'ACTIVE'), '[]'::json),
  'ptptn_taken',coalesce((select json_agg(json_build_object('ptptn_id', t.ptptn_id, 'year', t.year, 'month', t.month, 'amount', t.amount, 'payroll_run_id', t.payroll_run_id)) from ptptn_deductions t), '[]'::json),
  'custom',     coalesce((select json_agg(to_jsonb(t)) from payroll_employee_custom_items t), '[]'::json),
  'adjustments',coalesce((select json_agg(json_build_object('employee_id', t.employee_id, 'category', t.category, 'amount', t.amount, 'reason', t.reason)) from payroll_adjustments t, r where t.year = r.year and t.month = r.month), '[]'::json),
  'unpaid',     coalesce((select json_agg(json_build_object('employee_id', t.employee_id, 'days', t.days)) from payroll_unpaid_leave t, r where t.year = r.year and t.month = r.month), '[]'::json),
  'lines',      coalesce((select json_agg(to_jsonb(t) order by t.employee_name) from payroll_lines t, r where t.run_id = r.id), '[]'::json),
  'keyed_pcb',  coalesce((select json_agg(json_build_object('employee_id', t.employee_id, 'amount', t.amount)) from payroll_sheet_pcb t where t.year = ${year} and t.month = ${month}), '[]'::json)
) as payload;
`;

interface Payload {
  run: PayrollRun | null;
  employer: { name: string } | null;
  rates: RateConfig | null;
  bands: ContributionBand[];
  employees: PayrollEmployee[];
  people: { id: string; category: string | null }[];
  salaries: PayrollSalary[];
  loans: EmployeeLoan[];
  repayments: { loan_id: string; amount: number; payroll_run_id: string | null }[];
  ptptn: (PtptnDirection & { employee_id: string })[];
  ptptn_taken: PtptnDeduction[];
  custom: PayrollEmployeeCustomItem[];
  adjustments: (PayrollAdjustmentSnapshot & { employee_id: string })[];
  unpaid: { employee_id: string; days: number }[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  lines: any[];
  keyed_pcb: { employee_id: string; amount: number }[];
}

function fetchPayload(): Payload {
  const sqlFile = join(here, "..", "node_modules", ".cache", "review-run.sql");
  mkdirSync(dirname(sqlFile), { recursive: true });
  writeFileSync(sqlFile, SQL, "utf8");
  const out = execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["--yes", "supabase", "db", "query", "--remote", "--read-only", "-f", sqlFile],
    // shell: true because npx is a .cmd on Windows and cannot be spawned directly.
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], shell: true },
  );
  const m = out.match(/"rows":\s*(\[[\s\S]*\])\s*,\s*"warning"/);
  if (!m) {
    console.error(out.slice(-1500));
    throw new Error("nothing came back — is the project linked? (npx supabase link)");
  }
  return JSON.parse(m[1])[0].payload as Payload;
}

const d = fetchPayload();
// A month nobody has opened a run for is still worth seeing: a 13th month is
// decided on before it is created, and this is the sheet that decision wants.
// It is computed exactly as a draft would be, and labelled so nobody mistakes
// it for one.
const projected = !d.run;
const run: PayrollRun = d.run ?? {
  id: "", year, month, status: "DRAFT",
  employer_id: d.employer?.id ?? "",
} as PayrollRun;
if (projected && !run.employer_id) {
  console.error(`There is no ${MONTH_LABELS[month]} ${year} run and no employer to project one for.`);
  process.exit(1);
}
const is13th = run.month === 13;
const ageMonth = is13th ? 12 : run.month;
const isDraft = run.status === "DRAFT";

// ── The lines ───────────────────────────────────────────────────────────────
// A finalised run has them stored. A draft does not, so they are recomputed
// the way the page recomputes them — see the caveat at the top of this file.
const salByEmp = inForceByPerson(d.salaries, s => s.employee_id, run.year, run.month);
const loansByEmp: Record<string, EmployeeLoan[]> = {};
for (const ln of d.loans) (loansByEmp[ln.employee_id] ??= []).push(ln);
const ptptnByEmp: Record<string, (PtptnDirection & { employee_id: string })[]> = {};
for (const p of d.ptptn) (ptptnByEmp[p.employee_id] ??= []).push(p);
const adjByEmp: Record<string, PayrollAdjustmentSnapshot[]> = {};
for (const a of d.adjustments) {
  (adjByEmp[a.employee_id] ??= []).push({ category: a.category, amount: Number(a.amount), reason: a.reason });
}
const keyedPcbByEmp: Record<string, number> = {};
for (const k of d.keyed_pcb) keyedPcbByEmp[k.employee_id] = Number(k.amount);
const unpaidDaysByEmp: Record<string, number> = {};
for (const u of d.unpaid) unpaidDaysByEmp[u.employee_id] = Number(u.days) || 0;
const customByEmp: Record<string, CustomPayrollItem[]> = {};
for (const item of itemsForRun(d.custom, run.year, run.month)) {
  (customByEmp[item.employee_id] ??= []).push({
    label: item.label, type: item.type, amount: Number(item.amount),
    in_gross: !!item.in_gross, in_thirteenth: !!item.in_thirteenth,
  });
}

const skipped: string[] = [];
const categoryByPerson: Record<string, string | null> =
  Object.fromEntries((d.people ?? []).map(r => [r.id, r.category]));

const thirteenthDueFor = (e: PayrollEmployee) => thirteenthMonthFor(
  {
    payrollCategory: categoryByPerson[e.person_id ?? ""] ?? null,
    is_orang_asli: e.is_orang_asli,
    date_commenced: e.date_commenced,
    resigned_date: e.resigned_date,
  },
  run.year,
  d.salaries.filter(s => s.employee_id === e.id),
);

const computed: { emp: PayrollEmployee; line: CalcLine }[] = d.employees
  .filter(e => owedForRunMonth(e, run.year, run.month))
  .filter(e => !is13th || thirteenthDueFor(e).entitled)
  .map(e => {
    const sal = salByEmp[e.id];
    if (!sal) { skipped.push(`${e.emp_no} ${e.full_name} — no salary in force`); return null; }
    const days = is13th ? null : monthDays(e.date_commenced, e.resigned_date, run.year, run.month);
    const thirteenth = is13th ? thirteenthDueFor(e).fraction : 1;
    // One month's pay averaged over the months served, not December's alone.
    const gross = round2((is13th
      ? thirteenthDueFor(e).base
      : grossForMonth(sal, e.date_commenced, ageMonth, is13th, e.increment_month_override, days,
          { year: run.year, effectiveFrom: sal.effective_from }))
      * thirteenth);
    const epl = is13th ? 0 : (loansByEmp[e.id] ?? []).reduce((s, ln) =>
      s + dueFromBalance(ln, d.repayments, run.year, run.month, run.id).amount, 0);
    const ptptn = (ptptnByEmp[e.id] ?? []).reduce((s, p) =>
      s + ptptnDue(p, d.ptptn_taken, run.year, run.month, run.id).amount, 0);
    const line = calcLine({
      gross, age: ageAt(e.dob, run.year, ageMonth),
      perkesoAge: perkesoAgeAt(e.dob, run.year, ageMonth),
      month: run.month, bands: d.bands,
      payrollCategory: categoryByPerson[e.person_id ?? ""] ?? null,
      isOrangAsli: e.is_orang_asli,
      voluntaryEpf: Number(e.epf_voluntary_ee_amount) || 0,
      skbbkOptedOut: e.skbbk_opted_out, epfOver60Contributing: e.epf_over60_contributing,
      epfRetireeContract: e.epf_retiree_contract,
      isForeigner: e.is_foreigner, epfForeignerElected: e.epf_foreigner_elected, eisExempt: e.eis_exempt, epfEmployerStatutoryOnly: e.epf_employer_statutory_only,
      // The seed the page starts each PCB box at: a figure keyed for this
      // month on the yearly sheet, else the standing monthly figure, and for
      // a 13th month never the standing figure — pcbForMonth decides, and
      // both read it. A box typed over during the session and not saved to
      // the sheet will differ from this by exactly what was typed.
      manualPcb: pcbForMonth(run.month, null, keyedPcbByEmp[e.id], e.fixed_pcb).amount,
      eplDeduction: epl, ptptnDeduction: ptptn,
      unpaidLeave: {
        days: is13th ? 0 : (unpaidDaysByEmp[e.id] ?? 0),
        daysInMonth: new Date(run.year, run.month, 0).getDate(),
      },
      is13thMonth: is13th, rates: d.rates ?? undefined,
      customItems: is13th
        ? thirteenthMonthItems((customByEmp[e.id] ?? []).map(toCalcItem), thirteenth)
        : (customByEmp[e.id] ?? []).map(toCalcItem),
      adjustments: adjByEmp[e.id] ?? [],
    });
    return { emp: e, line };
  })
  .filter((x): x is { emp: PayrollEmployee; line: CalcLine } => x !== null);

const empById = new Map(d.employees.map(e => [e.id, e]));
const reviewInput: RunReviewInput[] = isDraft
  ? computed.map(({ emp, line }) => ({
      name: emp.full_name, empNo: emp.emp_no ?? "",
      gross: line.gross, pcb: line.pcb,
      epfEe: line.epf.ee, epfEr: line.epf.er,
      socsoEe: line.socso.ee, socsoEr: line.socso.er, skbbk: line.skbbk,
      eisEe: line.eis.ee, eisEr: line.eis.er,
      epl: line.eplDeduction, ptptn: line.ptptnDeduction,
      unpaid: line.unpaidLeave?.amount ?? 0,
      customItems: line.customItems,
      netAdjustment: line.netAdjustment,
      net: line.net, totalLcm: line.totalLcmPayment,
    }))
  : d.lines.map(l => ({
      name: l.employee_name,
      empNo: empById.get(l.employee_id)?.emp_no ?? "",
      gross: Number(l.gross), pcb: Number(l.pcb),
      epfEe: Number(l.epf_ee), epfEr: Number(l.epf_er),
      socsoEe: Number(l.socso_ee), socsoEr: Number(l.socso_er), skbbk: Number(l.skbbk ?? 0),
      eisEe: Number(l.eis_ee), eisEr: Number(l.eis_er),
      epl: Number(l.epl), ptptn: Number(l.ptptn ?? 0),
      unpaid: Number(l.unpaid_amount ?? 0),
      customItems: (l.custom_items as CustomPayrollItem[]) ?? [],
      netAdjustment: ((l.adjustments as PayrollAdjustmentSnapshot[]) ?? [])
        .filter(a => a.category === "NET").reduce((t: number, a) => t + Number(a.amount), 0),
      net: Number(l.net), totalLcm: Number(l.total_lcm),
    }));

const review = buildRunReview(reviewInput, {
  periodLabel: `${MONTH_LABELS[run.month]} ${run.year}`,
  // PROJECTED is not DRAFT. A draft exists and can be finalised; a projection
  // is what a run would come to if one were opened, and the page has to say
  // which, because a signature means different things against them.
  status: projected ? "PROJECTED" : run.status,
});

// ── Write them out ──────────────────────────────────────────────────────────
const dir = process.env.OUT_DIR
  ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
mkdirSync(dir, { recursive: true });
const stem = `Payroll_${MONTH_LABELS[run.month].replace(/\s+/g, "")}_${run.year}`
  + `_${projected ? "PROJECTED" : isDraft ? "DRAFT" : "FINAL"}_Review`;
const pdfOut = join(dir, `${stem}.pdf`);
const xlsxOut = join(dir, `${stem}.xlsx`);

await renderToFile(createElement(RunReviewPDF, { review }), pdfOut);
writeFileSync(xlsxOut, Buffer.from(await (await generateRunReviewWorkbook(review)).arrayBuffer()));

console.log(`
${d.employer?.name ?? "—"} · ${MONTH_LABELS[run.month]} ${run.year} · `
  + (projected
      ? "NO RUN EXISTS — projected, as one would compute today"
      : `${run.status}${isDraft ? " (lines recomputed, as the page does)" : " (stored lines)"}`));
console.log(`${review.rows.length} employees of ${d.employees.length} on the register`);
if (skipped.length) console.log(`Left out: ${skipped.join("; ")}`);
console.log(`\nGross      ${money(review.totals.gross).padStart(12)}`);
console.log(`Deductions ${money(review.totals.deductions).padStart(12)}`);
console.log(`Allowances ${money(review.totals.allowances).padStart(12)}`);
console.log(`Net        ${money(review.totals.net).padStart(12)}`);
console.log(`Cost       ${money(review.totals.totalLcm).padStart(12)}   (gross + employer share)`);
console.log(`\nEPF ${money(review.totals.epfEe)} / ${money(review.totals.epfEr)}`
  + ` · SOCSO ${money(review.totals.socsoEe)} / ${money(review.totals.socsoEr)}`
  + ` · SKBBK ${money(review.totals.skbbk)}`
  + ` · EIS ${money(review.totals.eisEe)} / ${money(review.totals.eisEr)}`
  + ` · PCB ${money(review.totals.pcb)}`);
console.log(`EPL ${money(review.totals.epl)} · PTPTN ${money(review.totals.ptptn)}`
  + ` · unpaid leave ${money(review.totals.unpaid)}`
  + ` · net corrections ${money(review.totals.netAdjustment)}`);
console.log(`Custom columns: ${review.customCols.map(c => `${c.label} (${c.type})`).join(", ") || "none"}`);
console.log(review.problems.length === 0
  ? `\nEvery row adds up: gross − deductions + allowances = net.`
  : `\n${review.problems.length} row(s) DO NOT ADD UP: `
    + review.problems.map(p => `${p.name} by ${money(p.off)}`).join("; "));
console.log(`\n${pdfOut}\n${xlsxOut}`);

// ── Does it fit the page? ───────────────────────────────────────────────────
// The one fault a sheet like this hides until somebody prints it.
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
const doc = await getDocument({ url: pathToFileURL(pdfOut).href, useSystemFonts: true }).promise;
const page = await doc.getPage(1);
const [, , pageW] = page.view as number[];
const { items } = await page.getTextContent();
type Item = { str: string; transform: number[]; width: number };
const text = (items as Item[]).filter(i => i.str.trim());
const rightMost = Math.max(...text.map(i => i.transform[4] + i.width));
console.log(`\n${doc.numPages} pages · content reaches ${Math.round(rightMost)}pt of ${Math.round(pageW)}pt`);
if (rightMost > pageW - 10) {
  console.log(`IT RUNS OFF THE PAGE by ${Math.round(rightMost - (pageW - 10))}pt.`);
  process.exitCode = 1;
}
console.log();
