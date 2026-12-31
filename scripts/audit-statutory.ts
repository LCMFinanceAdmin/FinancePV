// Every statutory figure on a year's statements, recomputed from the tables.
//
// `verify:year-sheet` asks whether a sheet is self-consistent: that the parts
// of the gross add to the gross, that the net is the gross less what came off
// it, that two printed statements still read as printed. All of that is
// satisfied by any self-consistent wrong answer. What it cannot ask is whether
// the contribution itself is the one PERKESO and KWSP would compute.
//
// So this recomputes EPF, SOCSO, EIS and SKBBK for every employee and every
// month, from the rate table and PERKESO's band schedule, and compares the
// answer with what the statement shows. It deliberately does NOT import
// calcLine. A checker that calls the thing it is checking proves only that the
// function is deterministic; this one re-derives the figures from the rules as
// published, so that a mistake in the engine has somewhere to show up. The age
// convention is re-implemented here for the same reason.
//
// Where it disagrees, one of the two is wrong and the disagreement is the
// finding. Where the engine applies an ADJUSTMENT the formula is deliberately
// overridden, so those months are reported rather than counted as faults.
//
//   npm run audit:statutory            the current year
//   npm run audit:statutory -- 2027    some other one
import { execFileSync } from "node:child_process";
import { yearSheetEngine } from "@/lib/payroll/year-sheet-records";
import { scheduleFor } from "@/lib/payroll/statutory-year";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";
import { ptptnForYear } from "@/lib/payroll/ptptn";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import type { PayrollEmployee, PayrollEmployeeCustomItem, PayrollSalary } from "@/lib/types";

const YEAR = Number(process.argv.find(a => /^\d{4}$/.test(a))) || new Date().getFullYear();
const MONTHS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => n.toFixed(2);
const pad = (s: string, w: number) => s.padEnd(w);
const rpad = (s: string, w: number) => s.padStart(w);

// ── The rules, written out again ─────────────────────────────────────────
//
// Independent of lib/payroll/calc.ts on purpose. Read from the circulars and
// the schedule, not from the engine.

/** Somebody is their new age from the first day of their birthday month. */
function ageOn(dob: string | null, year: number, month: number): number {
  if (!dob) return 0;
  const d = new Date(dob);
  let age = year - d.getFullYear();
  if (month < d.getMonth() + 1) age--;
  return age;
}

const MINISTRY = new Set(["PASTOR", "PARISH_WORKER"]);

/** KWSP's Third Schedule: RM20 steps to the threshold, RM100 above it, and
 *  the contribution is rounded UP to the next whole ringgit. */
function epfOn(gross: number, rate: number, threshold: number): number {
  if (rate === 0) return 0;
  const step = gross > threshold ? 100 : 20;
  const bandWage = Math.ceil(gross / step) * step;
  return Math.ceil(Math.round(bandWage * rate * 1e6) / 1e6);
}

/** PERKESO's band: over wage_from but not over wage_to. */
function bandOn(bands: readonly Record<string, number | null>[], gross: number) {
  for (const b of bands) {
    const lo = Number(b.wage_from);
    const hi = b.wage_to == null ? Infinity : Number(b.wage_to);
    if (gross > lo && gross <= hi) return b;
  }
  return null;
}

interface Expected { epfEe: number; epfEr: number; socsoEe: number; socsoEr: number;
  eisEe: number; eisEr: number; skbbk: number }

function expected(
  emp: PayrollEmployee, person: { category?: string | null } | undefined,
  gross: number, year: number, month: number,
  rates: Record<string, number | null>, bands: readonly Record<string, number | null>[],
  /** No wages were paid this month, so there is nothing to contribute on. */
  wholeMonthUnpaid = false,
): Expected {
  // EPF, SOCSO, EIS and SKBBK stop together for a month with nothing paid --
  // calc.ts states why, and this has to agree with it or every such month
  // reads as four missed contributions. PCB is keyed by hand and left alone,
  // which is why it is not in this list.
  if (wholeMonthUnpaid) {
    return { epfEe: 0, epfEr: 0, socsoEe: 0, socsoEr: 0, eisEe: 0, eisEr: 0, skbbk: 0 };
  }
  const e = emp as unknown as Record<string, unknown>;
  const age = ageOn(emp.dob, year, month);
  const threshold = Number(rates.epf_wage_threshold ?? 5000);

  // EPF. Closed at the ceasing age for both sides, whatever else is true.
  let epfEeRate = 0, epfErRate = 0, epfErFlat: number | null = null;
  if (age < Number(rates.epf_ceases_age ?? 75)) {
    const above = gross > threshold;
    if (e.is_foreigner) {
      if (e.epf_foreigner_elected) {
        const contributing = age < 60 || e.epf_over60_contributing === true;
        epfEeRate = contributing
          ? (age >= 60 ? Number(rates.epf_ee_foreigner_over60 ?? 0) : Number(rates.epf_ee_foreigner ?? 0))
          : 0;
        epfErFlat = Number(rates.epf_er_foreigner_flat ?? 0);
      } else { epfErFlat = 0; }
    } else if (e.is_orang_asli) {
      epfEeRate = Number(rates.epf_ee_orang_asli);
      epfErRate = above
        ? Number(rates.epf_er_orang_asli_over_threshold ?? rates.epf_er_orang_asli)
        : Number(rates.epf_er_orang_asli);
    } else {
      // The step down follows retirement, which is 70 in ministry and 60 at
      // HQ -- not 60 for everybody, and not the shape of the contract.
      const retireAt = MINISTRY.has(person?.category ?? "")
        ? Number(rates.epf_step_down_age_ministry ?? 70)
        : Number(rates.epf_step_down_age ?? 60);
      const retired = e.epf_retiree_contract === true || age >= retireAt;
      const contributing = !retired || e.epf_over60_contributing === true;
      if (contributing) {
        epfEeRate = Number(rates.epf_ee_under60);
        epfErRate = above
          ? Number(rates.epf_er_under60_over_threshold ?? rates.epf_er_under60)
          : Number(rates.epf_er_under60);
      } else {
        epfEeRate = Number(rates.epf_ee_over60);
        epfErRate = e.epf_employer_statutory_only
          ? Number(rates.epf_er_over60_statutory ?? rates.epf_er_over60)
          : Number(rates.epf_er_over60);
      }
    }
  }
  const voluntary = Number(e.epf_voluntary_ee_amount ?? 0) || 0;
  const epfEe = epfOn(gross, epfEeRate, threshold)
    + (age >= Number(rates.epf_ceases_age ?? 75) ? 0 : voluntary);
  const epfEr = epfErFlat != null ? r2(epfErFlat) : epfOn(gross, epfErRate, threshold);

  // SOCSO, EIS and SKBBK, all off the one schedule.
  //
  // PERKESO's boundary is a month behind EPF's: Category 2 and the end of EIS
  // land the month AFTER the birthday month, so what counts here is the age
  // they were LAST month. Recomputed locally rather than imported, because
  // this file is independent of lib/payroll/calc.ts on purpose -- see the top.
  const perkesoAge = month <= 1 ? ageOn(emp.dob, year - 1, 12) : ageOn(emp.dob, year, month - 1);
  const over60 = perkesoAge >= 60;
  const injuryOnly = over60 || !!e.is_foreigner;
  const inEis = !over60 && !e.is_foreigner && !e.eis_exempt;
  const b = bandOn(bands, gross);
  let socsoEe = 0, socsoEr = 0, eisEe = 0, eisEr = 0, skbbk = 0;
  if (b) {
    socsoEe = injuryOnly ? 0 : Number(b.socso_ee);
    socsoEr = injuryOnly ? Number(b.socso_er_over60) : Number(b.socso_er);
    if (inEis) { eisEe = Number(b.eis); eisEr = Number(b.eis); }
  } else {
    const base = Math.min(gross, Number(rates.socso_ceiling));
    socsoEe = injuryOnly ? 0 : r2(base * Number(rates.socso_ee));
    socsoEr = r2(base * Number(injuryOnly ? rates.socso_er_over60 : rates.socso_er));
    if (inEis) {
      const amt = r2(Math.min(gross, Number(rates.eis_ceiling)) * Number(rates.eis_rate));
      eisEe = amt; eisEr = amt;
    }
  }
  const started = month >= Number(rates.skbbk_from_month ?? 1);
  const compulsory = rates.skbbk_mandatory_to_month != null
    && month <= Number(rates.skbbk_mandatory_to_month);
  if (started && (compulsory || !e.skbbk_opted_out)) {
    skbbk = b ? Number(b.skbbk)
      : r2(Math.min(gross, Number(rates.skbbk_ceiling)) * Number(rates.skbbk_ee));
  }
  return { epfEe, epfEr, socsoEe, socsoEr, eisEe, eisEr, skbbk };
}

// ── The data, the engine's answer, and the comparison ────────────────────
type Row = Record<string, unknown>;
const out = execFileSync("npx", ["--yes", "supabase", "db", "query", "--linked", "--read-only",
  "--output", "json", "-f", "scripts/verify-year-sheet.sql"],
  { encoding: "utf8", maxBuffer: 1 << 28, shell: true });
const parsed = JSON.parse(out.slice(out.indexOf("{")));
const d = (parsed.rows ? parsed.rows[0].dump : parsed[0].dump) as Record<string, Row[]>;

const schedule = scheduleFor(d.rates as never, d.bands as never, YEAR);
const rates = schedule.rates as unknown as Record<string, number | null>;
const bands = (d.bands as unknown as Record<string, number | null>[])
  .filter(b => Number(b.year) === YEAR)
  .sort((a, b) => Number(a.wage_from) - Number(b.wage_from));

interface Fault { emp: string; name: string; month: number; what: string;
  sheet: number; rule: number }
const faults: Fault[] = [];
const adjusted: string[] = [];
/** Months with nothing paid. Checked -- the contributions must be nil -- and
    reported, so a nil month reads as a decision rather than an omission. */
const fullyUnpaid: string[] = [];
let employees = 0, monthsChecked = 0, figuresChecked = 0;

/** Per employee, what the year came to -- for the tax and increment checks. */
interface Annual {
  emp: string; name: string; gross: number; epfEe: number; pcb: number;
  bonusPcb: number; rawBonusPcb: number; bonusGross: number; lowestGross: number;
  marital: string | null; spouseWorking: boolean; children: number;
  commenced: string | null; countFrom: string | null; category: string | null;
  employmentType: string | null; incTotal: number; incCurrent: number;
  baseSalary: number;
}
const annuals: Annual[] = [];

for (const emp of d.employees as unknown as PayrollEmployee[]) {
  const salaries = (d.salaries as unknown as PayrollSalary[]).filter(s => s.employee_id === emp.id);
  if (salaries.length === 0) continue;
  const person = (d.people as unknown as { id: string; category: string | null }[])
    .find(p => p.id === (emp as unknown as { person_id?: string }).person_id);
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
  for (const u of d.unpaid.filter(u => u.employee_id === emp.id && Number(u.year) === YEAR)) {
    unpaidByMonth[Number(u.month)] = { days: Number(u.days) };
  }
  const empAdj = d.adjustments.filter(a => a.employee_id === emp.id && Number(a.year) === YEAR);
  // Somebody may have more than one PTPTN direction, or none at all.
  const amounts = Array<number>(13).fill(0);
  for (const dir of d.ptptn.filter(p => p.employee_id === emp.id)) {
    ptptnForYear(dir as never, d.ptptn_taken as never, YEAR)
      .forEach((due, i) => { amounts[i] = r2(amounts[i]! + due.amount); });
  }

  const sheet = yearSheetEngine({
    emp, salaries, year: YEAR,
    rates: schedule.rates, bands: schedule.bands,
    payrollCategory: person?.category ?? null,
    customItems: items, customItemsByMonth: byMonth,
    adjustments: empAdj as never,
    loans: d.loans.filter(l => l.employee_id === emp.id)
      .map(l => ({ ...l, repayments: d.repayments.filter(r => r.loan_id === l.id) })) as never,
    unpaidByMonth: unpaidByMonth as never,
    ptptnAmounts: amounts, paidPcb: {}, keyedPcb,
    pcbBands: toPcbBands(d.pcb_bands.filter(b => Number(b.year) === YEAR)) as never,
    // `.find`, not `.filter`: toPcbReliefs takes the year's one row. Handed an
    // array it yields reliefs of nothing, which silently doubles the bonus tax
    // -- it cost an hour here before the total gave it away.
    pcbReliefs: toPcbReliefs(d.pcb_reliefs.find(r => Number(r.year) === YEAR)) as never,
  });

  employees++;
  // A CalcLine does not carry its own month -- the index is the month, which
  // is how every other reader of monthLines addresses it.
  sheet.monthLines.forEach((line, idx) => {
    const m = idx + 1;
    // A month carrying a correction is meant to differ: the adjustment lands
    // after the formula and overrides it. Reported, never counted as a fault.
    if (empAdj.some(a => Number(a.month) === m && Number(a.amount) !== 0)) {
      adjusted.push(`${emp.emp_no} ${MONTHS[m - 1]}`);
      return;
    }
    if (line.gross <= 0) return;
    // Asked here rather than imported from calc.ts, which this file is
    // independent of on purpose. It is one comparison and it has to agree
    // with calc's isWholeMonthUnpaid; if the two ever part company that is
    // a finding, not a nuisance.
    const daysInMonth = new Date(YEAR, m, 0).getDate();
    const unpaid = line.unpaidLeave.days > 0 && line.unpaidLeave.days >= daysInMonth;
    if (unpaid) fullyUnpaid.push(`${emp.emp_no} ${MONTHS[m - 1]}`);
    const x = expected(emp, person, line.gross, YEAR, m, rates, bands, unpaid);
    monthsChecked++;
    const pairs: [string, number, number][] = [
      ["EPF employee", line.epf.ee, x.epfEe],
      ["EPF employer", line.epf.er, x.epfEr],
      ["SOCSO employee", line.socso.ee, x.socsoEe],
      ["SOCSO employer", line.socso.er, x.socsoEr],
      ["EIS employee", line.eis.ee, x.eisEe],
      ["EIS employer", line.eis.er, x.eisEr],
      ["SKBBK", line.skbbk, x.skbbk],
    ];
    for (const [what, got, want] of pairs) {
      figuresChecked++;
      if (Math.abs(got - want) > 0.005) {
        faults.push({ emp: emp.emp_no ?? "?", name: emp.full_name ?? "?", month: m, what, sheet: got, rule: want });
      }
    }
  });

  const sal = sheet.salaryForMonth(12);
  const e2 = emp as unknown as Record<string, unknown>;
  const kids = (e2.children_under_18 != null || e2.children_in_college != null)
    ? Number(e2.children_under_18 ?? 0) + Number(e2.children_in_college ?? 0)
    : Number(e2.num_children ?? 0);
  annuals.push({
    emp: emp.emp_no ?? "?", name: emp.full_name ?? "?",
    gross: r2(sheet.monthLines.reduce((a, l) => a + l.gross, 0)),
    epfEe: r2(sheet.monthLines.reduce((a, l) => a + l.epf.ee, 0)
      + (sheet.thirteenth?.epf.ee ?? 0)),
    pcb: r2(sheet.monthLines.reduce((a, l) => a + l.pcb, 0)),
    bonusPcb: r2(sheet.thirteenth?.pcb ?? 0),
    rawBonusPcb: r2(sheet.bonusPcb ?? 0),
    bonusGross: r2(sheet.thirteenth?.gross ?? 0),
    lowestGross: Math.min(...sheet.monthLines.filter(l => l.gross > 0).map(l => l.gross)),
    marital: (e2.marital_status as string) ?? null,
    spouseWorking: e2.spouse_working === true,
    children: kids,
    commenced: (e2.date_commenced as string) ?? null,
    countFrom: (e2.increment_count_from as string) ?? null,
    category: person?.category ?? null,
    employmentType: (e2.employment_type as string) ?? null,
    incTotal: r2(Number(sal?.increment_carried ?? 0) + Number(sal?.increment_current ?? 0)),
    incCurrent: Number(sal?.increment_current ?? 0),
    baseSalary: Number(sal?.base_salary ?? 0),
  });
}

console.log(`\nStatutory audit of the ${YEAR} statements`);
console.log(`${employees} employees · ${monthsChecked} months · ${figuresChecked} figures recomputed from the schedule\n`);
if (fullyUnpaid.length) {
  console.log(`Months with no wages paid, contributions correctly nil: ${fullyUnpaid.length}`);
  console.log(`  ${fullyUnpaid.join(", ")}\n`);
}
if (adjusted.length) {
  console.log(`Months carrying a correction, excluded from the comparison: ${adjusted.length}`);
  console.log(`  ${adjusted.join(", ")}\n`);
}
const lowestGross = Math.min(...annuals.map(a => a.lowestGross));
console.log(`Lowest monthly gross on any statement: RM ${money(lowestGross)}`);
console.log(`  (PERKESO sets the bands under RM100 by hand rather than by formula; nobody is near them.)\n`);

if (faults.length === 0) {
  console.log("Every figure matches the schedule. Nothing to correct.");
} else {
  console.log(`${faults.length} figures disagree with the schedule:\n`);
  console.log(`  ${pad("Employee", 10)}${pad("Name", 26)}${pad("Month", 6)}${pad("Figure", 16)}${rpad("Sheet", 10)}${rpad("Rule", 10)}${rpad("Out by", 10)}`);
  for (const f of faults.slice(0, 60)) {
    console.log(`  ${pad(f.emp, 10)}${pad(f.name.slice(0, 24), 26)}${pad(MONTHS[f.month - 1]!, 6)}${pad(f.what, 16)}`
      + `${rpad(money(f.sheet), 10)}${rpad(money(f.rule), 10)}${rpad(money(r2(f.sheet - f.rule)), 10)}`);
  }
  if (faults.length > 60) console.log(`  ... and ${faults.length - 60} more`);
}

// ── The tax, recomputed from the year's own band table ───────────────────
//
// PCB is a prepayment of the year's liability, so the year's withholding
// should come to the tax the year's income attracts. Computed here straight
// from LHDN's formula -- tax = (P - M) x R + B -- rather than by calling the
// suggestion the sheet uses, for the same reason as above.
//
// B decodes as the rebate: -400 is the individual's, -800 the individual's
// plus a spouse's, and the two converge from RM35,001 where the rebate stops.
const relief = (d.pcb_reliefs as unknown as Record<string, number>[])
  .find(r => Number(r.year) === YEAR)!;
const pcbBands = (d.pcb_bands as unknown as Record<string, number | null>[])
  .filter(b => Number(b.year) === YEAR)
  .sort((a, b) => Number(a.from_amount) - Number(b.from_amount));

function annualTax(a: Annual): number {
  const married = (a.marital ?? "").toUpperCase().startsWith("M");
  const chargeable = a.gross + a.bonusGross
    - Math.min(a.epfEe, Number(relief.epf_cap))
    - Number(relief.individual)
    - (married && !a.spouseWorking ? Number(relief.spouse) : 0)
    - a.children * Number(relief.per_child);
  if (chargeable <= Number(pcbBands[0]!.from_amount) - 1) return 0;
  const band = pcbBands.find(b => chargeable >= Number(b.from_amount)
    && (b.to_amount == null || chargeable <= Number(b.to_amount)));
  if (!band) return 0;
  const B = married && !a.spouseWorking ? Number(band.b_cat_2) : Number(band.b_cat_1_3);
  const tax = (chargeable - Number(band.m)) * (Number(band.rate_pct) / 100) + B;
  return Math.max(0, r2(tax));
}

// LHDN's floor. Where a month's MTD works out under it, nothing is withheld
// and the liability settles on assessment instead -- so a shortfall no larger
// than twelve times the floor is the floor doing its job, not a mistake.
// Without this the audit reports six people who are all correct.
const FLOOR = Number(relief.minimum_withheld ?? 10);
const taxOff = annuals
  .map(a => ({ a, withheld: r2(a.pcb + a.bonusPcb), due: annualTax(a) }))
  .map(x => ({ ...x, out: r2(x.withheld - x.due) }))
  .filter(x => Math.abs(x.out) > 1)
  .filter(x => !(x.out < 0 && -x.out <= FLOOR * 12));
const underFloor = annuals
  .map(a => ({ a, withheld: r2(a.pcb + a.bonusPcb), due: annualTax(a) }))
  .map(x => ({ ...x, out: r2(x.withheld - x.due) }))
  .filter(x => x.out < -1 && -x.out <= FLOOR * 12);

console.log("\nThe year's tax, against the year's income");
const totWithheld = r2(annuals.reduce((t, a) => t + a.pcb + a.bonusPcb, 0));
const totDue = r2(annuals.reduce((t, a) => t + annualTax(a), 0));
console.log(`  withheld across the payroll  RM ${money(totWithheld)}`);
console.log(`  due on the ${YEAR} tables       RM ${money(totDue)}`);
console.log(`  difference                   RM ${money(r2(totWithheld - totDue))}`);
if (underFloor.length) {
  const sum = r2(underFloor.reduce((t, x) => t - x.out, 0));
  console.log(`  of which RM ${money(sum)} across ${underFloor.length} people falls under the RM ${money(FLOOR)}`);
  console.log(`  monthly floor, so it is not withheld and settles on assessment:`);
  console.log(`    ${underFloor.sort((p, q) => p.out - q.out).map(x => `${x.a.emp} ${money(-x.out)}`).join(" · ")}`);
}
if (taxOff.length === 0) {
  console.log("  Every employee's withholding matches the tax their income attracts.");
} else {
  console.log(`\n  ${taxOff.length} whose withholding is more than RM1 from the liability:`);
  console.log(`  ${pad("Employee", 10)}${pad("Name", 26)}${rpad("Withheld", 11)}${rpad("Due", 11)}${rpad("Out by", 11)}`);
  for (const x of taxOff.sort((p, q) => Math.abs(q.out) - Math.abs(p.out)).slice(0, 25)) {
    console.log(`  ${pad(x.a.emp, 10)}${pad(x.a.name.slice(0, 24), 26)}`
      + `${rpad(money(x.withheld), 11)}${rpad(money(x.due), 11)}${rpad(money(x.out), 11)}`);
  }
  if (taxOff.length > 25) console.log(`  ... and ${taxOff.length - 25} more`);
}

// ── Increments, against the cohort ───────────────────────────────────────
//
// NOT against a theoretical maximum. An award is a decision the church makes
// and not an arithmetic consequence -- increment-scale.ts says so -- so a
// count short of "one every year since joining" is usually a year in which
// none was given, which is not a fault and not this script's business.
//
// What IS checkable is consistency. Two people in the same category who
// commenced in the same month, on the same basic salary, should hold the same
// increment. Where one does not, either a decision was made about them alone
// or a figure is wrong, and it is worth somebody knowing which. This is the
// comparison that found EMP-175 a single award short of the colleague who
// started the same month, where the theoretical test had called twenty-six
// people wrong and been right about almost none of them.
console.log(`\nIncrements, by cohort`);
const eligible = annuals.filter(a => a.employmentType !== "CONTRACT" && a.commenced);
const onContract = annuals.filter(a => a.employmentType === "CONTRACT");
const contractAwarded = onContract.filter(a => a.incTotal > 0);
console.log(`  ${eligible.length} eligible · ${onContract.length} on a contract, `
  + `${contractAwarded.length === 0
      ? "none awarded, as the scale says"
      : `${contractAwarded.length} AWARDED -- the scale says none`}`);

const key = (a: Annual) => `${a.category ?? "?"}|${(a.commenced ?? "").slice(0, 7)}|${a.baseSalary}`;
const groups = new Map<string, Annual[]>();
for (const a of eligible) {
  const g = groups.get(key(a)) ?? [];
  g.push(a);
  groups.set(key(a), g);
}
const comparable = [...groups.values()].filter(g => g.length > 1);
const outliers: { a: Annual; peers: Annual[]; usual: number }[] = [];
for (const g of comparable) {
  const tally = new Map<number, number>();
  for (const a of g) tally.set(a.incTotal, (tally.get(a.incTotal) ?? 0) + 1);
  if (tally.size === 1) continue;
  const usual = [...tally.entries()].sort((x, y) => y[1] - x[1] || y[0] - x[0])[0]![0];
  for (const a of g) {
    if (a.incTotal !== usual) outliers.push({ a, peers: g.filter(p => p !== a), usual });
  }
}
console.log(`  ${comparable.length} cohorts of two or more to compare within `
  + `(same category, same commencement month, same basic)`);
if (outliers.length === 0) {
  console.log("  Nobody holds a different increment from the colleagues they started beside.");
} else {
  console.log(`\n  ${outliers.length} holding a different increment from their cohort:`);
  console.log(`  ${pad("Employee", 10)}${pad("Name", 26)}${pad("Commenced", 11)}${rpad("Basic", 9)}${rpad("Holds", 9)}${rpad("Cohort", 9)}${rpad("Out by", 9)}  Beside`);
  for (const o of outliers.sort((x, y) => Math.abs(y.a.incTotal - y.usual) - Math.abs(x.a.incTotal - x.usual))) {
    console.log(`  ${pad(o.a.emp, 10)}${pad(o.a.name.slice(0, 24), 26)}${pad((o.a.commenced ?? "").slice(0, 7), 11)}`
      + `${rpad(money(o.a.baseSalary), 9)}${rpad(money(o.a.incTotal), 9)}${rpad(money(o.usual), 9)}`
      + `${rpad(money(r2(o.a.incTotal - o.usual)), 9)}  ${o.peers.map(p => p.emp).join(", ")}`);
  }
}

// ── Minimum wage ─────────────────────────────────────────────────────────
//
// RM1,700 now; RM2,000 from 1 June 2027 (Budget 2027). It is set against
// basic wages, not the gross with allowances on top, so a base below it is
// worth seeing even where the gross clears it comfortably.
const MIN_WAGE_FROM_JUNE_2027 = 2000;
const underMin = annuals
  .filter(a => a.baseSalary > 0 && a.baseSalary < MIN_WAGE_FROM_JUNE_2027)
  .sort((p, q) => p.baseSalary - q.baseSalary);
console.log(`\nBasic salary against the RM${MIN_WAGE_FROM_JUNE_2027} minimum wage that starts 1 June ${YEAR}`);
if (underMin.length === 0) {
  console.log("  Nobody's basic salary is below it.");
} else {
  console.log(`  ${underMin.length} whose BASIC is below it (the gross may still clear it):`);
  console.log(`  ${pad("Employee", 10)}${pad("Name", 26)}${rpad("Basic", 10)}${rpad("Lowest gross", 14)}`);
  for (const a of underMin.slice(0, 40)) {
    console.log(`  ${pad(a.emp, 10)}${pad(a.name.slice(0, 24), 26)}${rpad(money(a.baseSalary), 10)}${rpad(money(a.lowestGross), 14)}`);
  }
  if (underMin.length > 40) console.log(`  ... and ${underMin.length - 40} more`);
}
console.log("");
