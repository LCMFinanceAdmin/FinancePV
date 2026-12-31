// Corrections that no longer say what somebody meant them to say.
//
// A statutory correction exists because the formula produced the wrong
// answer. It is applied AFTER the formula and never fed back into it, which
// is the right design -- and it means a correction keeps adding the same
// ringgit for ever, including after the formula has been repaired underneath
// it.
//
// That happened. Until 1 December 2026 the EPF tier was chosen by employment
// type, so a pastor on a contract computed at nil from the employee whatever
// their age. Somebody keyed the missing 11% onto the yearly sheet month after
// month. The rule was then fixed, the formula began producing the 11% by
// itself, and the keyed ringgit went on being added on top. Two pastors were
// over by about RM9,000 between them across 2026, and it surfaced only
// because a Finance Executive looked at one sheet and thought the EPF looked
// large.
//
// WHAT THIS CHECKS. After every correction has been applied, the statutory
// figures should be what the rule produces ON THE GROSS ACTUALLY PAID. That
// is the whole test, and it holds whatever the correction was for:
//
//   A correction that patches a wrong gross brings EPF onto the real wage,
//   so the corrected figure MATCHES the rule on the corrected gross. Silent.
//
//   A correction that has drifted -- the formula moved beneath it -- leaves
//   the figure somewhere the rule cannot reach. Reported.
//
// It is deliberately not clever about intent. The reason text sometimes
// records what was typed ("Changed on the yearly sheet from 0.00 to 231.00")
// and reading it was the first idea; only fifteen of the hundred and nineteen
// corrections on record are written that way, so it would have found the
// fault in one year and missed it in the next.
//
// A DIVERGENCE IS NOT A VERDICT. There are honest reasons for one -- an
// arrears payment, a figure agreed with KWSP, an exception nobody has told
// the formula about. The sheet reports and proposes nothing, like the over-60
// audit beside it: what is owed to whom is Finance's to decide.
//
//   npm run audit:adjustments -- <dump.json> [YEAR]
//
// Run with no file it prints the SQL that produces the dump.

import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import {
  calcLine, ageAt, perkesoAgeAt, grossForMonth, monthDays, DEFAULT_RATES,
  type RateConfig, type ContributionBand, type CalcAdjustment, type CalcInput,
} from "../lib/payroll/calc.ts";
import { inForceOrEarliest } from "../lib/payroll/salary-in-force.ts";
import { thirteenthMonthFor } from "../lib/payroll/thirteenth-month.ts";
import type { AdjustmentCategory } from "../lib/types.ts";

/** The figures a correction can move that the rule also has an opinion on. */
const STATUTORY = ["EPF_EE", "EPF_ER", "SOCSO_EE", "SOCSO_ER", "EIS_EE", "EIS_ER", "SKBBK"] as const;
type StatCategory = (typeof STATUTORY)[number];

const LABEL: Record<StatCategory, string> = {
  EPF_EE: "EPF -- employee", EPF_ER: "EPF -- employer",
  SOCSO_EE: "SOCSO -- employee", SOCSO_ER: "SOCSO -- employer",
  EIS_EE: "EIS -- employee", EIS_ER: "EIS -- employer",
  SKBBK: "SKBBK",
};

const DUMP_SQL = `select json_build_object(
  'employees', (select coalesce(json_agg(row_to_json(e)),'[]'::json) from (
      select pe.id, pe.emp_no, pe.full_name, pe.dob, pe.date_commenced, pe.resigned_date,
             pe.is_orang_asli, pe.is_foreigner, pe.epf_foreigner_elected, pe.eis_exempt,
             pe.epf_retiree_contract, pe.epf_employer_statutory_only,
             pe.epf_over60_contributing, pe.epf_voluntary_ee_amount, pe.skbbk_opted_out,
             pe.increment_month_override, p.category as payroll_category
        from payroll_employees pe left join people p on p.id = pe.person_id) e),
  'salaries', (select coalesce(json_agg(row_to_json(s)),'[]'::json) from (
      select employee_id, effective_from, created_at, base_salary, increment_carried,
             increment_current, experience_bonus, family_allowance, stm_allowance
        from payroll_salary) s),
  'adjustments', (select coalesce(json_agg(row_to_json(a)),'[]'::json) from (
      select employee_id, year, month, category, amount, reason
        from payroll_adjustments) a),
  'rates', (select coalesce(json_agg(row_to_json(r)),'[]'::json) from payroll_statutory_rates r),
  'bands', (select coalesce(json_agg(row_to_json(b)),'[]'::json) from payroll_contribution_bands b)
) as payload;`;

interface Employee {
  id: string; emp_no: string; full_name: string;
  dob: string | null; date_commenced: string | null; resigned_date: string | null;
  is_orang_asli: boolean; is_foreigner: boolean | null; epf_foreigner_elected: boolean | null;
  eis_exempt: boolean | null; epf_retiree_contract: boolean | null;
  epf_employer_statutory_only: boolean | null;
  epf_over60_contributing: boolean | null; epf_voluntary_ee_amount: number | string;
  skbbk_opted_out: boolean; increment_month_override: number | null;
  payroll_category: string | null;
}
interface Salary {
  employee_id: string; effective_from: string; created_at?: string;
  base_salary: number | string; increment_carried: number | string;
  increment_current: number | string; experience_bonus: number | string;
  family_allowance: number | string; stm_allowance: number | string;
}
interface Adjustment {
  employee_id: string; year: number; month: number;
  category: AdjustmentCategory; amount: number | string; reason: string | null;
}
interface Payload {
  employees: Employee[]; salaries: Salary[]; adjustments: Adjustment[];
  rates: (RateConfig & { year: number })[];
  bands: (ContributionBand & { year: number })[];
}

interface Finding {
  emp: Employee; year: number; month: number;
  category: StatCategory;
  gross: number; sheetShows: number; ruleSays: number;
  /** What the sheet's figure comes to as a share of the gross it sits beside. */
  asPercent: number;
  blamed: Adjustment[];
}

const n = (v: unknown) => Number(v ?? 0);
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "13th"];

const pick = (l: ReturnType<typeof calcLine>, c: StatCategory): number =>
  c === "EPF_EE" ? l.epf.ee
  : c === "EPF_ER" ? l.epf.er
  : c === "SOCSO_EE" ? l.socso.ee
  : c === "SOCSO_ER" ? l.socso.er
  : c === "EIS_EE" ? l.eis.ee
  : c === "EIS_ER" ? l.eis.er
  : l.skbbk;

function audit(p: Payload, onlyYear: number | null): Finding[] {
  const salariesOf = new Map<string, Salary[]>();
  for (const s of p.salaries) {
    const list = salariesOf.get(s.employee_id) ?? [];
    list.push(s);
    salariesOf.set(s.employee_id, list);
  }
  const empById = new Map(p.employees.map(e => [e.id, e]));

  // Only the months carrying a correction can disagree: everything else is
  // computed fresh and is right by construction.
  const touched = new Map<string, Adjustment[]>();
  for (const a of p.adjustments) {
    if (onlyYear !== null && a.year !== onlyYear) continue;
    const key = `${a.employee_id}|${a.year}|${a.month}`;
    (touched.get(key) ?? touched.set(key, []).get(key)!).push(a);
  }

  const findings: Finding[] = [];
  for (const [key, adjs] of touched) {
    const [employeeId, yearStr, monthStr] = key.split("|");
    const emp = empById.get(employeeId);
    if (!emp) continue;
    const year = Number(yearStr), month = Number(monthStr);
    const is13 = month === 13;

    const rates = (p.rates.find(r => r.year === year) ?? DEFAULT_RATES) as RateConfig;
    const bands = p.bands.filter(b => b.year === year) as ContributionBand[];
    const sal = inForceOrEarliest(salariesOf.get(employeeId) ?? [], year, is13 ? 12 : month);
    if (!sal) continue;

    const components = {
      base_salary: n(sal.base_salary), increment_carried: n(sal.increment_carried),
      increment_current: n(sal.increment_current), experience_bonus: n(sal.experience_bonus),
      family_allowance: n(sal.family_allowance), stm_allowance: n(sal.stm_allowance),
    };
    // Month 13 is not December. The bonus is its own figure — a base worked
    // out across the year and a fraction for part service — and asking
    // grossForMonth for it returns December's salary row instead, which is
    // the same number only for somebody whose pay never moved. Reading it
    // that way reported two corrections as diverging when the sheet they sit
    // on was right: the audit was wrong about the month, not the sheet.
    const allRows = salariesOf.get(employeeId) ?? [];
    const due = thirteenthMonthFor(
      {
        payrollCategory: emp.payroll_category, is_orang_asli: emp.is_orang_asli,
        date_commenced: emp.date_commenced, resigned_date: emp.resigned_date,
      },
      year,
      allRows.map(r => ({
        effective_from: r.effective_from, base_salary: n(r.base_salary),
        increment_carried: n(r.increment_carried), increment_current: n(r.increment_current),
        experience_bonus: n(r.experience_bonus), family_allowance: n(r.family_allowance),
        stm_allowance: n(r.stm_allowance),
      })));
    const gross = is13
      ? round2(due.base * due.fraction)
      : grossForMonth(components, emp.date_commenced, month, false,
          emp.increment_month_override,
          monthDays(emp.date_commenced, emp.resigned_date, year, month));

    const base = {
      gross, age: ageAt(emp.dob, year, is13 ? 12 : month), month: is13 ? undefined : month,
      perkesoAge: perkesoAgeAt(emp.dob, year, is13 ? 12 : month),
      payrollCategory: emp.payroll_category, isOrangAsli: emp.is_orang_asli,
      voluntaryEpf: n(emp.epf_voluntary_ee_amount),
      skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner ?? false, eisExempt: emp.eis_exempt ?? false, epfEmployerStatutoryOnly: emp.epf_employer_statutory_only ?? false,
      epfForeignerElected: emp.epf_foreigner_elected ?? false,
      epfOver60Contributing: emp.epf_over60_contributing ?? false,
      epfRetireeContract: emp.epf_retiree_contract ?? false,
      manualPcb: 0, eplDeduction: 0, is13thMonth: is13, rates, bands,
    } as unknown as CalcInput;

    const asCalc: CalcAdjustment[] = adjs.map(a => ({
      category: a.category, amount: n(a.amount), reason: a.reason ?? "",
    }));
    const sheetLine = calcLine({ ...base, adjustments: asCalc } as CalcInput);

    // The whole test: what would the rule produce on the gross that is
    // actually being paid, with nothing keyed on top?
    const ruleLine = calcLine({ ...base, gross: sheetLine.gross } as CalcInput);

    for (const category of STATUTORY) {
      const sheetShows = round2(pick(sheetLine, category));
      const ruleSays = round2(pick(ruleLine, category));
      if (sheetShows === ruleSays) continue;
      findings.push({
        emp, year, month, category,
        gross: sheetLine.gross, sheetShows, ruleSays,
        asPercent: sheetLine.gross > 0 ? round2(sheetShows / sheetLine.gross * 100) : 0,
        blamed: adjs.filter(a => a.category === category),
      });
    }
  }

  return findings.sort((a, b) =>
    a.emp.full_name.localeCompare(b.emp.full_name)
    || a.year - b.year || a.month - b.month
    || a.category.localeCompare(b.category));
}

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("Pass the dumped JSON. Produce it with:\n");
    console.error(DUMP_SQL + "\n");
    process.exit(1);
  }
  const onlyYear = process.argv[3] ? Number(process.argv[3]) : null;
  const raw = JSON.parse(readFileSync(file, "utf8")) as
    { rows?: { payload: Payload }[] } | Payload;
  const payload: Payload = "rows" in raw && raw.rows
    ? raw.rows[0].payload : (raw as Payload);

  const findings = audit(payload, onlyYear);

  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM -- corrections against the rule";
  wb.created = new Date();
  const ws = wb.addWorksheet("Divergences");
  ws.columns = [
    { header: "Employee", key: "name", width: 30 },
    { header: "No.", key: "no", width: 10 },
    { header: "Year", key: "year", width: 7 },
    { header: "Month", key: "month", width: 8 },
    { header: "Figure", key: "cat", width: 20 },
    { header: "Gross for the month", key: "gross", width: 19 },
    { header: "Sheet shows", key: "shows", width: 13 },
    { header: "Rule says", key: "rule", width: 12 },
    { header: "Difference", key: "diff", width: 12 },
    { header: "Sheet figure as % of gross", key: "pct", width: 24 },
    { header: "Keyed as", key: "keyed", width: 14 },
    { header: "Reason given", key: "reason", width: 60 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 1 }];

  for (const f of findings) {
    ws.addRow({
      name: f.emp.full_name, no: f.emp.emp_no, year: f.year, month: MONTH[f.month - 1],
      cat: LABEL[f.category], gross: f.gross, shows: f.sheetShows, rule: f.ruleSays,
      diff: round2(f.sheetShows - f.ruleSays), pct: f.asPercent + "%",
      keyed: f.blamed.length ? f.blamed.map(b => n(b.amount)).join(", ") : "(none)",
      reason: f.blamed.map(b => b.reason ?? "").join(" | "),
    });
  }

  ws.addRow({});
  for (const t of [
    "Every month carrying a correction, recomputed. After the corrections are applied the statutory figures should be what the rule produces on the gross actually paid; these are the ones that are not.",
    "A divergence is not a verdict. An arrears payment, a figure agreed with KWSP, or an exception nobody has told the formula about will all appear here and all be right.",
    "What it is really looking for is a correction that has drifted: keyed to patch a formula that has since been repaired underneath it, and still adding the same ringgit. Those show as a figure the rule cannot reach at all -- look at the per cent column.",
    "Keyed as is the correction itself. (none) means the figure moved without a correction of its own -- usually a gross correction that the statutory figures deliberately do not follow.",
    "Nothing here is written to the database.",
  ]) ws.addRow({ name: t }).font = { italic: true };

  const dir = process.env.OUT_DIR
    ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `corrections-against-the-rule${onlyYear ? "-" + onlyYear : ""}.xlsx`);
  await wb.xlsx.writeFile(out);

  const months = new Set(findings.map(f => `${f.emp.id}|${f.year}|${f.month}`)).size;
  console.log(`${findings.length} figure${findings.length === 1 ? "" : "s"} diverge from the rule`
    + `, across ${months} month${months === 1 ? "" : "s"}.`);
  for (const f of findings.slice(0, 12)) {
    console.log(`  ${f.emp.emp_no} ${MONTH[f.month - 1]} ${f.year} ${LABEL[f.category]}:`
      + ` sheet ${f.sheetShows.toFixed(2)} vs rule ${f.ruleSays.toFixed(2)}`
      + ` on a gross of ${f.gross.toFixed(2)} (${f.asPercent}%)`);
  }
  if (findings.length > 12) console.log(`  ... and ${findings.length - 12} more`);
  console.log(out);
}

main();
