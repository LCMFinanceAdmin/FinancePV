// Does the sheet still come out the same?
//
// The year a statement shows is worked out by lib/payroll/year-sheet-records,
// which the employee's own page and the directory's batch printer both call.
// One rule means one place to break, so this runs that rule over the whole
// active payroll against production and checks what can be checked without a
// browser:
//
//   - the parts of the gross add up to the gross beside them, every month;
//   - the net is the gross less what came off it;
//   - nothing is NaN, which is how a missing rate table announces itself;
//   - two statements that have been printed and read are still the figures
//     that were printed and read.
//
// The last of those is the real test. Internal consistency is satisfied by
// any self-consistent wrong answer; a figure somebody has held in their hand
// is not.
//
//   npm run verify:year-sheet            the current year
//   npm run verify:year-sheet -- 2026    some other one

import { execFileSync } from "node:child_process";
import { yearSheetEngine } from "@/lib/payroll/year-sheet-records";
import { scheduleFor } from "@/lib/payroll/statutory-year";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";
import { makeUpRows, otherInGrossByMonth, otherInGrossForYear } from "@/lib/payroll/gross-make-up";
import { ptptnForYear } from "@/lib/payroll/ptptn";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import { bandFor } from "@/lib/payroll/pcb-suggest";
import { BONUS_PCB_FROM_YEAR } from "@/lib/payroll/calc";
import type { PayrollEmployee, PayrollEmployeeCustomItem, PayrollSalary } from "@/lib/types";

const YEAR = Number(process.argv.find(a => /^\d{4}$/.test(a))) || new Date().getFullYear();
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Statements that have been printed, read and signed off.
 *
 * January's line and the annual gross, because between them they catch a
 * change to any rate, any band, the increment timing or the thirteenth month.
 * Add to this whenever somebody checks a statement against the paper.
 */
const PRINTED: Record<string, { year: number; jan: Record<string, number>; annualGross: number }> = {
  "EMP-155": {
    year: 2027,
    jan: { gross: 3050, pcb: 0, epfEe: 337, epfEr: 490, socsoEe: 15.25, skbbk: 22.85, socsoEr: 53.35, eisEe: 6.1, net: 2668.8, lcm: 3599.45 },
    annualGross: 39650,
  },
  "EMP-177": {
    year: 2026,
    jan: { gross: 2710, pcb: 0, epfEe: 300, epfEr: 436, socsoEe: 13.75, skbbk: 0, socsoEr: 48.15, eisEe: 5.5, net: 2390.75, lcm: 3199.65 },
    annualGross: 35230,
  },
};

type Row = Record<string, unknown>;
const out = execFileSync("npx", ["--yes", "supabase", "db", "query", "--linked", "--read-only",
  "--output", "json", "-f", "scripts/verify-year-sheet.sql"], { encoding: "utf8", maxBuffer: 1 << 28, shell: true });
const parsed = JSON.parse(out.slice(out.indexOf("{")));
const d = (parsed.rows ? parsed.rows[0].dump : parsed[0].dump) as Record<string, Row[]>;

const problems: string[] = [];
const say = (who: string, what: string) => problems.push(`${who}: ${what}`);

let checked = 0;
for (const emp of d.employees as unknown as PayrollEmployee[]) {
  const salaries = (d.salaries as unknown as PayrollSalary[]).filter(s => s.employee_id === emp.id);
  if (salaries.length === 0) continue;
  // A statement that has been printed is checked against the year it was
  // printed for, whatever year the run was asked about.
  const year = PRINTED[emp.emp_no]?.year ?? YEAR;
  const items = (d.items as unknown as PayrollEmployeeCustomItem[]).filter(i => i.employee_id === emp.id);
  const person = d.people.find(p => p.id === emp.person_id);

  /**
   * The whole of one year, built the way the app builds it.
   *
   * Taken as a function of the year so the printed block's claim about LAST
   * year can be checked against last year, instead of against this year's
   * figures wearing last year's name.
   */
  const sheetFor = (y: number) => {
    const forYear: Record<number, PayrollEmployeeCustomItem[]> = {};
    for (let m = 1; m <= 13; m++) {
      const f = items.filter(it => itemAppliesToMonth(it, y, m));
      if (f.length) forYear[m] = f;
    }
    const keyedPcb: Record<number, number> = {};
    for (const r of d.sheet_pcb.filter(p => p.employee_id === emp.id && p.year === y)) {
      keyedPcb[Number(r.month)] = Number(r.amount);
    }
    const unpaidByMonth: Record<number, { days: number }> = {};
    for (const r of d.unpaid.filter(u => u.employee_id === emp.id && u.year === y)) {
      unpaidByMonth[Number(r.month)] = { days: Number(r.days) };
    }
    const amounts = Array<number>(13).fill(0);
    for (const dir of d.ptptn.filter(p => p.employee_id === emp.id)) {
      ptptnForYear(dir as never, d.ptptn_taken as never, y)
        .forEach((due, i) => { amounts[i] = round2(amounts[i] + due.amount); });
    }
    const schedule = scheduleFor(d.rates as never, d.bands as never, y);
    return {
      byMonth: forYear,
      sheet: yearSheetEngine({
        emp, salaries, year: y,
        rates: schedule.rates, bands: schedule.bands,
        payrollCategory: (person?.category as string) ?? null,
        customItems: items, customItemsByMonth: forYear,
        adjustments: d.adjustments.filter(a => a.employee_id === emp.id && a.year === y) as never,
        loans: d.loans.filter(l => l.employee_id === emp.id)
          .map(l => ({ ...l, repayments: d.repayments.filter(r => r.loan_id === l.id) })) as never,
        unpaidByMonth: unpaidByMonth as never,
        ptptnAmounts: amounts, paidPcb: {}, keyedPcb,
        // Mapped through lib/payroll/pcb-rows, like the app. This file used to
        // cast the rows the way the batch printer did, which is exactly why it
        // reported eighty-five clean sheets while every thirteenth month on
        // them was showing no tax: the checker shared the bug it was checking
        // for. A verifier that reaches for the data its own way is worth
        // having; one that copies the mistake is worth less than nothing.
        pcbBands: toPcbBands(d.pcb_bands.filter(b => Number(b.year) === y)) as never,
        pcbReliefs: toPcbReliefs(d.pcb_reliefs.find(r => Number(r.year) === y)) as never,
      }),
    };
  };

  const { sheet, byMonth } = sheetFor(year);
  checked++;
  const who = `${emp.emp_no} ${emp.full_name}`;

  sheet.monthLines.forEach((l, i) => {
    const m = i + 1;
    for (const [name, v] of Object.entries({ gross: l.gross, net: l.net, pcb: l.pcb, epf: l.epf.ee, lcm: l.totalLcmPayment })) {
      if (!Number.isFinite(v)) say(who, `${name} is ${v} in month ${m}`);
    }
    const parts = sheet.grossParts[i];
    if (parts && round2(parts.basic + parts.carried + parts.current + parts.experience + parts.allowances) !== round2(l.gross)) {
      say(who, `month ${m}: the make-up comes to ${round2(parts.basic + parts.carried + parts.current + parts.experience + parts.allowances)} against a gross of ${round2(l.gross)}`);
    }
    const off = round2(l.gross - l.epf.ee - l.socso.ee - l.eis.ee - l.skbbk - l.pcb
      - l.eplDeduction - Number(l.ptptnDeduction ?? 0) - Number(l.unpaidLeave?.amount ?? 0)
      - l.customDeductions + l.customAllowances + l.netAdjustment);
    if (off !== round2(l.net)) say(who, `month ${m}: net is ${round2(l.net)}, the deductions say ${off}`);
  });

  /**
   * The block PRINTED under the table, which is not the same thing as the
   * parts checked above.
   *
   * It takes those parts and splits the in-gross custom items back out of
   * them, so it has its own way of being wrong -- and had one. It used to add
   * the items instead of splitting them, so the printed total ran above the
   * Gross column by the whole of the item for everyone carrying one, while
   * this file called those sheets clean: it was checking the parts and the
   * fault was in the block built from them.
   */
  const live = sheet.monthLines.map((l, i) => ({ l, m: i + 1 })).filter(x => x.l.gross > 0);
  const lastLive = live[live.length - 1];
  if (lastLive) {
    const rows = makeUpRows({
      parts: sheet.grossParts,
      other: otherInGrossByMonth(byMonth as never),
      otherLastYear: otherInGrossForYear(items as never, year - 1),
      year,
      startedIn: emp.date_commenced ? Number(emp.date_commenced.slice(0, 4)) : null,
    });
    const total = rows.find(r => r.kind === "total");
    if (total) {
      const summed = round2(rows.filter(r => r.kind === "part").reduce((t, r) => t + r.value, 0));
      if (summed !== round2(total.value)) {
        say(who, `the make-up block's own rows come to ${summed} against its total of ${round2(total.value)}`);
      }
      // Every part is shown as it stands at the end of the year, so the figure
      // it adds up to is the one being paid in the last month worked.
      if (round2(total.value) !== round2(lastLive.l.gross)) {
        say(who, `the make-up block totals ${round2(total.value)} against a month ${lastLive.m} gross of ${round2(lastLive.l.gross)}`);
      }
    }
    // And where it names last year, that has to be the year that was paid.
    // This is the check the old block could not have passed: it is the whole
    // point of naming last year that the reader recognises the figure.
    const sub = rows.find(r => r.kind === "subtotal");
    if (sub && sub.label === `Gross ${year - 1}`) {
      const prev = sheetFor(year - 1).sheet;
      const prevLive = prev.monthLines.map((l, i) => ({ l, m: i + 1 })).filter(x => x.l.gross > 0);
      const prevLast = prevLive[prevLive.length - 1];
      if (prevLast && round2(sub.value) !== round2(prevLast.l.gross)) {
        say(who, `the block calls ${round2(sub.value)} "Gross ${year - 1}", but ${year - 1} was paid ${round2(prevLast.l.gross)}`);
      }
    }
  }

  /**
   * The thirteenth month's tax, against the tables rather than against the
   * sheet's own answer.
   *
   * Internal consistency never catches a tax of nought: nought is
   * consistent with everything. So this asks the bands directly -- does the
   * year's chargeable income land in a band at all -- and says so when a
   * sheet shows no tax on a bonus for somebody who is plainly taxed.
   */
  const t = sheet.thirteenth;
  if (t && year >= BONUS_PCB_FROM_YEAR) {
    const bandsNow = toPcbBands(d.pcb_bands.filter(b => Number(b.year) === year));
    const rel = toPcbReliefs(d.pcb_reliefs.find(r => Number(r.year) === year));
    if (bandsNow.length === 0 || !rel) {
      say(who, `${year} has no PCB bands or reliefs keyed, so no bonus tax can be worked out`);
    } else {
      const ordinary = sheet.monthLines.reduce((a, l) => a + l.gross, 0);
      const ordEpf = sheet.monthLines.reduce((a, l) => a + l.epf.ee, 0);
      const p = round2(ordinary + t.gross - Math.min(rel.epfCap, ordEpf + t.epf.ee) - rel.individual);
      // Only where the year is unambiguously taxable. Somebody near the
      // threshold can legitimately show nought and is not worth a warning.
      if (p > 50000 && t.pcb === 0 && bandFor(p, bandsNow)) {
        say(who, `thirteenth month shows no PCB, but the year's P is ${p} `
          + `which is inside a band -- a bonus of ${round2(t.gross)} should carry tax`);
      }
    }
  }

  const printed = PRINTED[emp.emp_no];
  if (printed) {
    const l = sheet.monthLines[0];
    const got: Record<string, number> = {
      gross: l.gross, pcb: l.pcb, epfEe: l.epf.ee, epfEr: l.epf.er, socsoEe: l.socso.ee,
      skbbk: l.skbbk, socsoEr: l.socso.er, eisEe: l.eis.ee, net: l.net, lcm: l.totalLcmPayment,
    };
    for (const [k, want] of Object.entries(printed.jan)) {
      if (round2(got[k]) !== want) say(who, `January ${k}: ${round2(got[k])}, the printed statement says ${want}`);
    }
    const annual = round2(sheet.monthLines.reduce((s, x) => s + x.gross, 0) + (sheet.thirteenth?.gross ?? 0));
    if (annual !== printed.annualGross) say(who, `annual gross ${annual}, the printed statement says ${printed.annualGross}`);
  }
}

console.log(`\nChecked ${checked} employees for ${YEAR}.`);
if (problems.length === 0) {
  console.log("Every sheet adds up, and both printed statements still read the way they were printed.\n");
} else {
  console.log(`\n${problems.length} problem${problems.length === 1 ? "" : "s"}:\n`);
  for (const p of problems) console.log("  " + p);
  console.log("");
  process.exitCode = 1;
}
