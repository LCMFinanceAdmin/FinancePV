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
import { arrearsBetween, salariesAsRevised, arrearsPeriod } from "@/lib/payroll/salary-arrears";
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
//
// The arithmetic below is not this script's. It is lib/payroll/salary-arrears,
// the same rule the Corrections page runs, so a figure quoted here and a
// voucher raised in the app cannot disagree.
const from = `${YEAR}-${String(FROM).padStart(2, "0")}-01`;
const asRevised = salariesAsRevised(salaries, from, { base_salary: BASIC });
if (!asRevised) { console.error(`Nothing in force at ${from}.`); process.exit(1); }

const inForce = [...salaries].filter(s => s.effective_from <= from)
  .sort((a, b) => a.effective_from < b.effective_from ? 1 : -1)[0]!;
const arrears = arrearsBetween(build(salaries), build(asRevised), FROM);

console.log(`\n${emp.emp_no} ${emp.full_name} — ${YEAR}`);
console.log(`Basic on record from ${from}: RM ${n2(Number(inForce.base_salary))}`);
console.log(`Basic that should have applied: RM ${n2(BASIC)}  (uplift RM ${n2(BASIC - Number(inForce.base_salary))})`);

if (arrears.lines.length === 0) {
  console.log(`\nNothing is owed: that basic produces the year already on record.`);
  process.exit(0);
}

const COLS = [
  ["gross", "gross"], ["EPF ee", "epfEe"], ["EPF er", "epfEr"],
  ["SOCSO ee", "socsoEe"], ["SKBBK", "skbbk"], ["SOCSO er", "socsoEr"],
  ["EIS ee", "eisEe"], ["EIS er", "eisEr"], ["PCB", "pcb"],
  ["net", "net"], ["cost to LCM", "cost"],
] as const;

console.log(`\n${arrearsPeriod(arrears.lines, YEAR)}\n`);
const W = 12;
console.log("        " + COLS.map(([k]) => k.padStart(W)).join(""));
for (const l of arrears.lines) {
  console.log(l.label.slice(0, 8).padEnd(8)
    + COLS.map(([, f]) => (l[f] === 0 ? "—" : n2(l[f])).padStart(11)).join(""));
}
console.log("        " + "─".repeat(11 * COLS.length));
console.log("OWED".padEnd(8) + COLS.map(([, f]) => n2(arrears.total[f]).padStart(W)).join(""));

const t = arrears.total;
console.log(`\nThe employee is owed RM ${n2(t.net)} net, on arrears of RM ${n2(t.gross)} gross.`);
console.log(`LCM's total cost, its own contributions included: RM ${n2(t.cost)}.`);
if (arrears.remit.epf) console.log(`EPF to remit: RM ${n2(arrears.remit.epf)} (employee ${n2(t.epfEe)}, employer ${n2(t.epfEr)}).`);
if (arrears.remit.socso) console.log(`SOCSO/SKBBK to remit: RM ${n2(arrears.remit.socso)}.`);
if (arrears.remit.eis) console.log(`EIS to remit: RM ${n2(arrears.remit.eis)}.`);
console.log(`\nNothing above has been written. ${YEAR} is unchanged.`);
console.log(`To record it and raise the voucher, use Payroll → Corrections.`);
