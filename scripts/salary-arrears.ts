// What is still owed when a basic was revised late.
//
// Somebody graduates in October, the certificate reaches the office months
// afterwards, and by the time the new basic is keyed the year it should have
// started in has been paid and filed. The difference is a debt, and it is not
// simply the uplift times the months: a higher gross carries a higher EPF on
// both sides, moves SOCSO and EIS up their bands, and raises the thirteenth
// month, which is paid on the monthly gross.
//
// So this does not do arithmetic on the uplift. It builds the year twice
// through the same engine the statements use -- once from what is on record,
// once from a salary row that would have been written at the time -- and
// subtracts. Every line of every month, and the thirteenth, so what is owed
// can be read beside what it is owed on.
//
// NOTHING IS WRITTEN. The closed year stays closed: this reports what the
// year would have looked like, never alters it. The payment belongs in the
// year it is made, as its own PV.
//
//   npm run arrears -- EMP-116 2026 10 2500
//        employee ---^        ^    ^    ^--- the basic that should have applied
//                         year ----+--- from this month
import { execFileSync } from "node:child_process";
import { yearSheetEngine } from "@/lib/payroll/year-sheet-records";
import { scheduleFor } from "@/lib/payroll/statutory-year";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";
import { ptptnForYear } from "@/lib/payroll/ptptn";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import type { PayrollEmployee, PayrollEmployeeCustomItem, PayrollSalary } from "@/lib/types";

const args = process.argv.slice(2).filter(a => !a.startsWith("-"));
const EMP = args.find(a => /^EMP-/i.test(a))?.toUpperCase();
const nums = args.filter(a => /^\d+(\.\d+)?$/.test(a)).map(Number);
const YEAR = nums.find(n => n >= 2000 && n <= 2100);
const FROM = nums.find(n => n >= 1 && n <= 12);
const BASIC = nums.find(n => n > 100 && !(n >= 2000 && n <= 2100));
if (!EMP || !YEAR || !FROM || BASIC === undefined) {
  console.error("usage: npm run arrears -- EMP-116 2026 10 2500");
  process.exit(2);
}
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const n2 = (v: number) => v.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MON = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC","13th"];

type Row = Record<string, unknown>;
const out = execFileSync("npx", ["--yes", "supabase", "db", "query", "--linked", "--read-only",
  "--output", "json", "-f", "scripts/verify-year-sheet.sql"], { encoding: "utf8", maxBuffer: 1 << 28, shell: true });
const parsed = JSON.parse(out.slice(out.indexOf("{")));
const d = (parsed.rows ? parsed.rows[0].dump : parsed[0].dump) as Record<string, Row[]>;

const emp = (d.employees as unknown as PayrollEmployee[]).find(e => e.emp_no === EMP);
if (!emp) { console.error(`${EMP} is not in the dump.`); process.exit(1); }

const salaries = (d.salaries as unknown as PayrollSalary[]).filter(s => s.employee_id === emp.id);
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

const build = (rows: PayrollSalary[]) => yearSheetEngine({
  emp, salaries: rows, year: YEAR,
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

// The row that would have been written at the time: the one in force that
// month, with the basic it should have carried. Everything else is left as it
// was, because a qualification moves the basic and nothing else.
const from = `${YEAR}-${String(FROM).padStart(2, "0")}-01`;
const inForce = [...salaries].filter(s => s.effective_from <= from)
  .sort((a, b) => a.effective_from < b.effective_from ? 1 : -1)[0];
if (!inForce) { console.error(`Nothing in force at ${from}.`); process.exit(1); }
const hypothetical: PayrollSalary[] = [
  { ...inForce, id: "would-have-been", effective_from: from, base_salary: BASIC } as PayrollSalary,
  ...salaries,
];

const was = build(salaries);
const should = build(hypothetical);

console.log(`\n${emp.emp_no} ${emp.full_name} — ${YEAR}`);
console.log(`Basic on record from ${from}: RM ${n2(Number(inForce.base_salary))}`);
console.log(`Basic that should have applied: RM ${n2(BASIC)}  (uplift RM ${n2(BASIC - Number(inForce.base_salary))})\n`);

const LINES = [
  ["gross",   (l: never) => (l as { gross: number }).gross],
  ["EPF ee",  (l: never) => (l as { epf: { ee: number } }).epf.ee],
  ["EPF er",  (l: never) => (l as { epf: { er: number } }).epf.er],
  ["SOCSO ee",(l: never) => (l as { socso: { ee: number } }).socso.ee],
  ["SKBBK",   (l: never) => (l as { skbbk: number }).skbbk],
  ["SOCSO er",(l: never) => (l as { socso: { er: number } }).socso.er],
  ["EIS ee",  (l: never) => (l as { eis: { ee: number } }).eis.ee],
  ["EIS er",  (l: never) => (l as { eis: { er: number } }).eis.er],
  ["PCB",     (l: never) => (l as { pcb: number }).pcb],
  ["net",     (l: never) => (l as { net: number }).net],
  ["cost to LCM", (l: never) => (l as { totalLcmPayment: number }).totalLcmPayment],
] as const;

const months = [...Array(12).keys()].map(i => i + 1).filter(m => m >= FROM);
const pairs: [string, unknown, unknown][] = months.map(m =>
  [MON[m - 1]!, was.monthLines[m - 1], should.monthLines[m - 1]]);
if (was.thirteenth || should.thirteenth) pairs.push(["13th", was.thirteenth, should.thirteenth]);

const totals: Record<string, number> = {};
console.log("        " + LINES.map(([k]) => k.padStart(11)).join(""));
for (const [label, a, b] of pairs) {
  const cells = LINES.map(([k, get]) => {
    const x = a ? Number(get(a as never)) : 0;
    const y = b ? Number(get(b as never)) : 0;
    const diff = round2(y - x);
    totals[k] = round2((totals[k] ?? 0) + diff);
    return (diff === 0 ? "—" : n2(diff)).padStart(11);
  });
  console.log(label.padEnd(8) + cells.join(""));
}
console.log("        " + "─".repeat(11 * LINES.length));
console.log("OWED".padEnd(8) + LINES.map(([k]) => n2(totals[k] ?? 0).padStart(11)).join(""));

console.log(`\nThe employee is owed RM ${n2(totals["net"] ?? 0)} net,`);
console.log(`on arrears of RM ${n2(totals["gross"] ?? 0)} gross.`);
console.log(`LCM's total cost, its own contributions included: RM ${n2(totals["cost to LCM"] ?? 0)}.`);
const epfTotal = round2((totals["EPF ee"] ?? 0) + (totals["EPF er"] ?? 0));
if (epfTotal) console.log(`EPF to remit on it: RM ${n2(epfTotal)} (employee ${n2(totals["EPF ee"] ?? 0)}, employer ${n2(totals["EPF er"] ?? 0)}).`);
const socsoTotal = round2((totals["SOCSO ee"] ?? 0) + (totals["SOCSO er"] ?? 0) + (totals["SKBBK"] ?? 0));
if (socsoTotal) console.log(`SOCSO/SKBBK to remit: RM ${n2(socsoTotal)}.`);
const eisTotal = round2((totals["EIS ee"] ?? 0) + (totals["EIS er"] ?? 0));
if (eisTotal) console.log(`EIS to remit: RM ${n2(eisTotal)}.`);
console.log(`\nNothing above has been written. ${YEAR} is unchanged.`);
