// Re-key the monthly PCB for a year, from the tax tables that year carries.
//
// WHY THIS EXISTS. The monthly deduction is not derived from the bands.
// pcbForMonth resolves what a run paid, then what Finance keyed, then the
// standing fixed_pcb, and only then a suggestion -- and lib/payroll/pcb.ts
// says plainly that the monthly suggestion is NOT used, because a monthly
// figure is a choice somebody makes rather than an arithmetic consequence.
//
// That is a reasonable design until a tax table changes underneath it. When
// LHDN published the 2027 specification on 29 December 2026 -- individual
// relief 9,000 to 12,000, the 70,001-100,000 band down to 18%, a new
// 100,001-150,000 band at 24% -- migration 326 put the new figures in the
// database, the BONUS tax fell by RM 4,132.20 across 29 people, and the
// monthly deductions did not move by a sen, because every one of them is a
// keyed or standing figure that no rule change can reach. The keyed figures
// were still withholding on RM 9,000 of relief.
//
// So this computes what each month OUGHT to be, from the same suggestPcb the
// rest of the app uses, and writes it into payroll_sheet_pcb -- which is
// year-scoped, unlike fixed_pcb, so a closed year cannot be disturbed by
// re-keying an open one. fixed_pcb is never touched here for that exact
// reason: it carries no year, and 2026 is paid and filed.
//
// WHAT IT DOES NOT DO. It does not decide. It prints the comparison and, with
// --sql, writes the statements out for somebody to read before they are run.
// Nothing reaches the database from this file.
//
//   npm run rekey:pcb -- 2027
//   npm run rekey:pcb -- 2027 --sql out.sql

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { yearSheetEngine } from "@/lib/payroll/year-sheet-records";
import { scheduleFor } from "@/lib/payroll/statutory-year";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";
import { ptptnForYear } from "@/lib/payroll/ptptn";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import { suggestPcb, categoryFor } from "@/lib/payroll/pcb-suggest";
import { pcbForMonth } from "@/lib/payroll/pcb";
import type { PayrollEmployee, PayrollEmployeeCustomItem, PayrollSalary } from "@/lib/types";

const YEAR = Number(process.argv.find(a => /^\d{4}$/.test(a))) || new Date().getFullYear();
const SQL_AT = (() => {
  const i = process.argv.indexOf("--sql");
  return i >= 0 ? process.argv[i + 1] ?? null : null;
})();
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => n.toFixed(2);

type Row = Record<string, unknown>;
const out = execFileSync("npx", ["--yes", "supabase", "db", "query", "--linked", "--read-only",
  "--output", "json", "-f", "scripts/verify-year-sheet.sql"], { encoding: "utf8", maxBuffer: 1 << 28, shell: true });
const parsed = JSON.parse(out.slice(out.indexOf("{")));
const d = (parsed.rows ? parsed.rows[0].dump : parsed[0].dump) as Record<string, Row[]>;

interface Change {
  empNo: string; name: string; id: string;
  was: number; now: number; annualGross: number; annualTax: number;
  chargeable: number; reason: string; source: string;
}
const changes: Change[] = [];
/**
 * Every person with a computed figure, movers and non-movers alike.
 *
 * The SQL writes ALL of these and not merely the changes, and that is the
 * whole point: it clears the year first, so writing only the movers would
 * drop the keyed rows of everybody already correct and fall them back to the
 * standing fixed_pcb -- which is the stale figure this exists to replace.
 * Twenty-one people had keyed rows for 2027 and most of them were already
 * right; silently un-keying them would have been the worse bug.
 */
const all: Change[] = [];
let unchanged = 0, noTax = 0;

for (const emp of d.employees as unknown as PayrollEmployee[]) {
  const salaries = (d.salaries as unknown as PayrollSalary[]).filter(s => s.employee_id === emp.id);
  if (salaries.length === 0) continue;
  const items = (d.items as unknown as PayrollEmployeeCustomItem[]).filter(i => i.employee_id === emp.id);
  const byMonth: Record<number, PayrollEmployeeCustomItem[]> = {};
  for (let m = 1; m <= 13; m++) {
    const f = items.filter(it => itemAppliesToMonth(it, YEAR, m));
    if (f.length) byMonth[m] = f;
  }
  const keyedPcb: Record<number, number> = {};
  for (const r of d.sheet_pcb.filter(p => p.employee_id === emp.id && Number(p.year) === YEAR)) {
    keyedPcb[Number(r.month)] = Number(r.amount);
  }
  const unpaidByMonth: Record<number, { days: number }> = {};
  for (const r of d.unpaid.filter(u => u.employee_id === emp.id && Number(u.year) === YEAR)) {
    unpaidByMonth[Number(r.month)] = { days: Number(r.days) };
  }
  const amounts = Array<number>(13).fill(0);
  for (const dir of d.ptptn.filter(p => p.employee_id === emp.id)) {
    ptptnForYear(dir as never, d.ptptn_taken as never, YEAR)
      .forEach((due, i) => { amounts[i] = round2(amounts[i] + due.amount); });
  }
  const schedule = scheduleFor(d.rates as never, d.bands as never, YEAR);
  const person = d.people.find(p => p.id === emp.person_id);
  const bands = toPcbBands(d.pcb_bands.filter(b => Number(b.year) === YEAR));
  const reliefs = toPcbReliefs(d.pcb_reliefs.find(r => Number(r.year) === YEAR));

  const sheet = yearSheetEngine({
    emp, salaries, year: YEAR,
    rates: schedule.rates, bands: schedule.bands,
    payrollCategory: (person?.category as string) ?? null,
    customItems: items, customItemsByMonth: byMonth,
    adjustments: d.adjustments.filter(a => a.employee_id === emp.id && Number(a.year) === YEAR) as never,
    loans: d.loans.filter(l => l.employee_id === emp.id)
      .map(l => ({ ...l, repayments: d.repayments.filter(r => r.loan_id === l.id) })) as never,
    unpaidByMonth: unpaidByMonth as never,
    ptptnAmounts: amounts, paidPcb: {}, keyedPcb,
    pcbBands: bands as never, pcbReliefs: reliefs as never,
  });

  // The year's ORDINARY pay, which is what the monthly deduction rests on. The
  // thirteenth month is additional remuneration and is taxed on its own
  // footing -- see bonusPcbForYear -- so it is deliberately not in here.
  const annualGross = round2(sheet.monthLines.reduce((a, l) => a + l.gross, 0));
  const annualEpf = round2(sheet.monthLines.reduce((a, l) => a + l.epf.ee, 0));

  if (!reliefs || bands.length === 0 || annualGross <= 0) { noTax++; continue; }

  // The whole year handed in as "this month" with eleven to follow and nothing
  // before: grossForYear comes to the year, the EPF cap applies to the year,
  // and the figure divides across twelve. The same function the app's own
  // suggestion uses, so there is one definition of the formula and not two.
  const s = suggestPcb({
    category: categoryFor(emp.marital_status, !!emp.spouse_working),
    childrenUnder18: Number(emp.children_under_18) || 0,
    childrenInCollege: Number(emp.children_in_college) || 0,
    priorGross: 0, priorEpf: 0, priorPcb: 0,
    monthGross: annualGross, monthEpf: annualEpf,
    futureMonthGross: 0, futureMonthEpf: 0, monthsRemaining: 11,
  }, bands, reliefs);

  // What January resolves to today, by the app's own precedence.
  const current = pcbForMonth(1, null, keyedPcb[1] ?? null, Number(emp.fixed_pcb ?? 0));
  const was = round2(current.amount);
  const now = round2(s.amount);
  const entry: Change = {
    empNo: emp.emp_no, name: emp.full_name ?? "", id: emp.id,
    was, now, annualGross, annualTax: s.annualTax, chargeable: s.chargeableIncome,
    reason: s.reason, source: current.source,
  };
  all.push(entry);
  if (Math.abs(was - now) < 0.005) { unchanged++; continue; }
  changes.push(entry);
}

changes.sort((a, b) => (a.now - a.was) - (b.now - b.was));

console.log(`\nMonthly PCB for ${YEAR}, against the tax tables ${YEAR} carries.\n`);
console.log(`${changes.length} change, ${unchanged} already right, ${noTax} with no tax table or no pay.\n`);
const row = (a: string, b: string, c: string, e: string, f: string, g: string, h: string) =>
  `${a.padEnd(9)} ${b.slice(0, 21).padEnd(22)} ${c.padEnd(7)} ${e.padStart(10)} `
  + `${f.padStart(10)} ${g.padStart(11)} ${h.padStart(11)}`;
console.log(row("EMP", "NAME", "SOURCE", "WAS/MTH", "NOW/MTH", "PER YEAR", "YEAR'S TAX"));
for (const c of changes) {
  console.log(row(c.empNo, c.name, c.source, money(c.was), money(c.now),
    (c.now - c.was >= 0 ? "+" : "") + money((c.now - c.was) * 12), money(c.annualTax)));
}
const delta = changes.reduce((a, c) => a + (c.now - c.was) * 12, 0);
console.log(`\nAcross the year, withholding changes by RM ${money(delta)}.`);
console.log(`Of the changes, ${changes.filter(c => c.now < c.was).length} fall and `
  + `${changes.filter(c => c.now > c.was).length} rise.\n`);

if (SQL_AT) {
  const lines: string[] = [
    `-- Monthly PCB for ${YEAR}, computed from the tax tables ${YEAR} carries.`,
    `-- Generated by scripts/rekey-pcb.ts. READ THIS BEFORE RUNNING IT.`,
    `--`,
    `-- Every figure here is the year's tax divided across twelve months, worked`,
    `-- out by the same suggestPcb the app's own suggestion uses. It writes only`,
    `-- payroll_sheet_pcb, which is year-scoped; fixed_pcb carries no year and is`,
    `-- deliberately left alone so that a closed year cannot move.`,
    `--`,
    `-- ${all.length} people are written, of whom ${changes.length} change.`,
    `-- Withholding over the year moves by RM ${money(delta)}.`,
    `--`,
    `-- All of them, not only the movers: the delete clears the year, so anybody`,
    `-- left out would fall back to the standing fixed_pcb, which is the stale`,
    `-- figure being replaced.`,
    ``,
    `begin;`,
    `delete from payroll_sheet_pcb where year = ${YEAR};`,
  ];
  const vals: string[] = [];
  for (const c of all) {
    for (let m = 1; m <= 12; m++) {
      vals.push(`  ('${c.id}', ${YEAR}, ${m}, ${money(c.now)}, `
        + `'Re-keyed from the ${YEAR} tax tables; see migration 326.')`);
    }
  }
  if (vals.length) {
    lines.push(`insert into payroll_sheet_pcb (employee_id, year, month, amount, note) values`);
    lines.push(vals.join(",\n") + ";");
  }
  lines.push(`commit;`, ``);
  writeFileSync(SQL_AT, lines.join("\n"));
  console.log(`SQL written to ${SQL_AT} — ${vals.length} rows. Nothing has been applied.\n`);
}
