// Record the increments a year is due, instead of leaving them assumed.
//
// WHY THIS EXISTS. year-sheet-records projects an award for a year nobody has
// revised: it is how a statement for an unrevised year shows the right figure
// rather than last year's. But a projection is an assumption the sheet makes
// every time it is drawn, and it is not a record. Nothing in the database says
// the award happened, the employee's own salary history does not show it, and
// a later reading of the rules could change it silently.
//
// This writes the award down. For each person it takes the row the engine
// synthesises -- the same salaryForMonth every statement and every run already
// reads, so there is no second opinion about the figure -- and emits it as a
// real payroll_salary row dated to that year's award period. Once the row
// exists, revisionForYear is true for that year and the projection stops: the
// record carries the award, which is the point. The following year then
// projects one award on top of it, as it should.
//
// WHAT IT WILL NOT DO. It does not invent policy. A contract worker gets
// nothing, somebody already on an amount keeps that amount, and a category
// with no scale is left alone -- all of that is decided in the engine, which
// this file only reads. And it writes nothing itself: with --sql it puts the
// statements in a file for somebody to read first.
//
//   npm run apply:increments -- 2027
//   npm run apply:increments -- 2027 --sql out.sql

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { yearSheetEngine } from "@/lib/payroll/year-sheet-records";
import { scheduleFor } from "@/lib/payroll/statutory-year";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";
import { ptptnForYear } from "@/lib/payroll/ptptn";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import { inForceOrEarliest } from "@/lib/payroll/salary-in-force";
import type { PayrollEmployee, PayrollEmployeeCustomItem, PayrollSalary } from "@/lib/types";

const YEAR = Number(process.argv.find(a => /^\d{4}$/.test(a))) || new Date().getFullYear();
const SQL_AT = (() => {
  const i = process.argv.indexOf("--sql");
  return i >= 0 ? process.argv[i + 1] ?? null : null;
})();
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => n.toFixed(2);
const num = (v: unknown) => Number(v ?? 0) || 0;

type Row = Record<string, unknown>;
const out = execFileSync("npx", ["--yes", "supabase", "db", "query", "--linked", "--read-only",
  "--output", "json", "-f", "scripts/verify-year-sheet.sql"], { encoding: "utf8", maxBuffer: 1 << 28, shell: true });
const parsed = JSON.parse(out.slice(out.indexOf("{")));
const d = (parsed.rows ? parsed.rows[0].dump : parsed[0].dump) as Record<string, Row[]>;

interface Award {
  empNo: string; name: string; id: string; category: string; employmentType: string;
  from: string; base: number;
  wasCarried: number; wasCurrent: number; nowCarried: number; nowCurrent: number;
  perMonth: number; row: PayrollSalary;
}
const awards: Award[] = [];
let alreadyRecorded = 0, nothingDue = 0;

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
    pcbBands: toPcbBands(d.pcb_bands.filter(b => Number(b.year) === YEAR)) as never,
    pcbReliefs: toPcbReliefs(d.pcb_reliefs.find(r => Number(r.year) === YEAR)) as never,
  });

  // December: past a July cycle as well as a January one, so whatever the
  // engine means to pay for the year's period is in force by then.
  const projected = sheet.salaryForMonth(12);
  const stored = inForceOrEarliest(salaries, YEAR, 12);
  if (!projected || !stored) { nothingDue++; continue; }

  const nowCarried = num(projected.increment_carried), nowCurrent = num(projected.increment_current);
  const wasCarried = num(stored.increment_carried), wasCurrent = num(stored.increment_current);
  const perMonth = round2((nowCarried + nowCurrent) - (wasCarried + wasCurrent));
  if (Math.abs(perMonth) < 0.005) { alreadyRecorded++; continue; }

  awards.push({
    empNo: emp.emp_no, name: emp.full_name ?? "", id: emp.id,
    category: (person?.category as string) ?? "--",
    employmentType: emp.employment_type ?? "--",
    from: String(projected.effective_from), base: num(projected.base_salary),
    wasCarried, wasCurrent, nowCarried, nowCurrent, perMonth, row: projected,
  });
}

awards.sort((a, b) => b.perMonth - a.perMonth || a.empNo.localeCompare(b.empNo));

console.log(`\nIncrements due in ${YEAR} that the record does not yet show.\n`);
console.log(`${awards.length} to record, ${alreadyRecorded} already on the row, `
  + `${nothingDue} with nothing to compare.\n`);
const row = (a: string, b: string, c: string, e: string, f: string, g: string, h: string) =>
  `${a.padEnd(9)} ${b.slice(0, 21).padEnd(22)} ${c.padEnd(14)} ${e.padEnd(11)} `
  + `${f.padStart(13)} ${g.padStart(13)} ${h.padStart(10)}`;
console.log(row("EMP", "NAME", "CATEGORY", "FROM", "ON THE ROW", "TO RECORD", "A MONTH"));
for (const a of awards) {
  console.log(row(a.empNo, a.name, a.category, a.from,
    `${money(a.wasCarried)}+${money(a.wasCurrent)}`,
    `${money(a.nowCarried)}+${money(a.nowCurrent)}`,
    (a.perMonth >= 0 ? "+" : "") + money(a.perMonth)));
}
// NOT a rise. Every figure below is already in the sheet, the run and the
// statement, because the engine projects it. This is the distance between what
// is being paid and what the salary record admits to -- which is the whole
// reason for writing the rows. Recording them moves no money.
console.log(`\nRM ${money(awards.reduce((s, a) => s + a.perMonth, 0))} a month is being paid `
  + `above what the salary rows record (RM ${money(awards.reduce((s, a) => s + a.perMonth, 0) * 12)} `
  + `over the year). Writing these rows records it; it changes no figure.`);
const byType: Record<string, number> = {};
for (const a of awards) byType[a.employmentType] = (byType[a.employmentType] ?? 0) + 1;
console.log(`By employment type: ${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`(a contract should never appear here -- the engine withholds it)\n`);

if (SQL_AT) {
  const q = (v: unknown) => v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`;
  const lines: string[] = [
    `-- Increments due in ${YEAR}, written down instead of assumed.`,
    `-- Generated by scripts/apply-increments.ts. READ THIS BEFORE RUNNING IT.`,
    `--`,
    `-- Each row is the one the engine already synthesises for ${YEAR} -- the same`,
    `-- salaryForMonth every statement and every run reads -- so recording it`,
    `-- changes no figure on any sheet -- the figures below are already being`,
    `-- paid. What changes is that the award becomes`,
    `-- part of the salary history rather than an assumption redrawn each time,`,
    `-- and the projection stops for ${YEAR} because the record now carries it.`,
    `--`,
    `-- ${awards.length} rows. RM ${money(awards.reduce((s, a) => s + a.perMonth, 0))} a month is already`,
    `-- being paid above what the salary rows record; these rows record it. It`,
    `-- is not a rise and no money moves.`,
    `-- No contract worker appears: the engine gives them nothing and this only`,
    `-- reads the engine.`,
    ``,
    `begin;`,
  ];
  for (const a of awards) {
    lines.push(`-- ${a.empNo} ${a.name}: ${money(a.wasCarried + a.wasCurrent)} -> `
      + `${money(a.nowCarried + a.nowCurrent)} a month`);
    lines.push(`insert into payroll_salary (employee_id, effective_from, base_salary, `
      + `increment_carried, increment_current, experience_bonus, family_allowance, `
      + `stm_allowance, reason)`);
    lines.push(`  select ${q(a.id)}, ${q(a.from)}, ${money(a.base)}, ${money(a.nowCarried)}, `
      + `${money(a.nowCurrent)}, ${money(num(a.row.experience_bonus))}, `
      + `${money(num(a.row.family_allowance))}, ${money(num(a.row.stm_allowance))}, `
      + `'Annual increment for ${YEAR}, recorded from the scale in force.'`);
    lines.push(`  where not exists (select 1 from payroll_salary x where x.employee_id = ${q(a.id)}`);
    lines.push(`                      and x.effective_from = ${q(a.from)});`);
  }
  lines.push(`commit;`, ``);
  writeFileSync(SQL_AT, lines.join("\n"));
  console.log(`SQL written to ${SQL_AT} — ${awards.length} rows. Nothing has been applied.\n`);
}
