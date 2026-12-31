// Is enough PCB being withheld?
//
// For every active employee this works the year out month by month through the
// same engine the payroll sheet uses -- grossForMonth for the gross, calcLine
// for the EPF -- so the figures here and the figures on the sheet are the same
// figures, and a mismatch is a real one rather than two calculators disagreeing.
//
// Then it applies LHDN's annual computation:
//
//   P = annual gross - EPF relieved (capped) - (individual + spouse + children)
//   annual tax = (P - M) x R + B, from the band P falls in
//   monthly MTD = annual tax / 12
//
// and compares that with what is actually set to be withheld: the standing
// monthly figure on the employee, overridden by anything keyed against a month
// on the sheet.
//
// The increment is the point of the exercise. A July-cycle award lifts the
// gross for six months of the year, and a standing PCB figure keyed in January
// does not move with it -- so somebody can be withheld correctly for half a
// year and short for the other half. Every month is computed separately and
// then added up, which is the only way that shows.
//
// Standing items count. An item marked in_gross IS wage -- back pay, a salary
// difference, an arrears payment -- and this script used to leave them out of
// the year entirely, so anybody carrying one had their liability understated.
// The live code had the same gap and it cost RM 316 on one bonus before the
// hand-keyed figure caught it. calcLine is what folds in_gross into the gross
// before the statutory formulas, so the items go through it and the line's own
// gross is what gets added up, not the salary figure handed in.
//
// An item outside the gross stays outside: a cost-of-living allowance is paid
// alongside the wage and deliberately carries no EPF, SOCSO or PCB.
//
// Erring high, on purpose. Where the record is thin the calculation is left to
// overstate rather than understate the liability, because the shortfall is the
// expensive direction: LHDN charges for it, and the employee gets a refund for
// the other. Every such lean is listed in the caveats at the end rather than
// hidden, because an overstatement is still money out of somebody's pay.
//
//   npm run audit:pcb -- <dump-dir> [YEAR]

import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import {
  ageAt, perkesoAgeAt, calcLine, grossForMonth, incrementEffectiveMonth,
  type ContributionBand, type RateConfig,
} from "@/lib/payroll/calc";
import { bandFor, categoryFor, roundPcb, type PcbBand } from "@/lib/payroll/pcb-suggest";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import { itemsForRun, toCalcItem, type ItemPeriod } from "@/lib/payroll/custom-items";
import { scheduleYearFor } from "@/lib/payroll/statutory-year";
import type { EmploymentType } from "@/lib/types";

const n = (v: unknown) => Number(v ?? 0) || 0;
const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
const rm = (x: number) => x.toFixed(2);

interface Emp {
  id: string; emp_no: string; full_name: string; dob: string | null;
  employment_type: string; is_orang_asli: boolean;
  date_commenced: string | null; increment_month_override: number | null;
  marital_status: string | null; spouse_working: boolean | null;
  children_under_18: number; children_in_college: number;
  epf_voluntary_ee_amount: string | number; fixed_pcb: string | number | null;
  skbbk_opted_out: boolean; epf_over60_contributing: boolean;
  is_foreigner: boolean; epf_foreigner_elected: boolean;
  eis_exempt: boolean | null; epf_retiree_contract: boolean | null;
  epf_employer_statutory_only: boolean | null;
  is_pastor: boolean; is_staff: boolean; designation: string | null;
}
/** A standing allowance or deduction, as the table keys it. */
interface Item extends ItemPeriod {
  employee_id: string;
  label: string;
  type: "allowance" | "deduction";
  amount: string | number;
  in_gross: boolean;
  in_thirteenth: boolean;
}
interface Sal {
  employee_id: string; effective_from: string;
  base_salary: string; increment_carried: string; increment_current: string;
  experience_bonus: string; family_allowance: string; stm_allowance: string;
}

const load = <T,>(dir: string, f: string): T[] =>
  JSON.parse(readFileSync(join(dir, f), "utf8")) as T[];

/**
 * The same, for a file a dump taken before this existed will not have.
 *
 * Returns null for absent rather than an empty list, because the two mean
 * different things here: no items is a fact about the payroll, and no file is
 * a hole in the audit that leans every figure low. The caller reports which.
 */
const loadOptional = <T,>(dir: string, f: string): T[] | null => {
  try {
    return JSON.parse(readFileSync(join(dir, f), "utf8")) as T[];
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return null;
    throw e;
  }
};

async function main() {
  const dir = process.argv[2];
  if (!dir) { console.error("Pass the dump directory."); process.exit(1); }
  const YEAR = Number(process.argv[3] ?? 2027);

  const employees = load<Emp>(dir, "employees.json");
  const salaries = load<Sal>(dir, "salaries.json");
  const rateRows = load<Record<string, unknown>>(dir, "rates.json");
  const bandRows = load<Record<string, unknown>>(dir, "bands.json");
  const pcbBandRows = load<Record<string, unknown>>(dir, "pcb-bands.json");
  const reliefRows = load<Record<string, unknown>>(dir, "pcb-reliefs.json");
  const sheetPcb = load<{ employee_id: string; year: number; month: number; amount: string }>(dir, "sheet-pcb.json");
  const customItemRows = loadOptional<Item>(dir, "custom-items.json");
  const customItems = customItemRows ?? [];
  if (customItemRows === null) {
    console.warn("!! custom-items.json is not in the dump, so standing items in the"
      + " gross are not counted. Any figure for somebody carrying one is LOW.");
  }

  // Statutory rates are keyed by year and a year nobody has keyed computes on
  // the latest one at or before it. This used to pick the year itself, by a
  // rule written here and nowhere else, under a comment claiming the app did
  // the same -- it did not: the app had no fallback at all and silently
  // charged flat percentages. Both now go through lib/payroll/statutory-year,
  // so there is one rule rather than two that drift.
  const rateYear = scheduleYearFor(rateRows.map(r => Number(r.year)), YEAR)!;
  const rr = rateRows.find(r => Number(r.year) === rateYear)!;
  const rates: RateConfig = {
    epf_ee_under60: n(rr.epf_ee_under60), epf_er_under60: n(rr.epf_er_under60),
    epf_ee_over60: n(rr.epf_ee_over60), epf_er_over60: n(rr.epf_er_over60),
    // Mapped by hand here, so a column added to the schedule and not added
    // to this line arrives as undefined and the rule quietly falls back.
    epf_er_over60_statutory: rr.epf_er_over60_statutory == null
      ? null : n(rr.epf_er_over60_statutory),
    epf_ee_orang_asli: n(rr.epf_ee_orang_asli), epf_er_orang_asli: n(rr.epf_er_orang_asli),
    socso_ee: n(rr.socso_ee), socso_er: n(rr.socso_er), socso_er_over60: n(rr.socso_er_over60),
    socso_ceiling: n(rr.socso_ceiling), eis_rate: n(rr.eis_rate), eis_ceiling: n(rr.eis_ceiling),
    skbbk_ee: n(rr.skbbk_ee), skbbk_ceiling: n(rr.skbbk_ceiling),
    // An inherited row starts the scheme in January: the month stored on it
    // says when SKBBK opened in ITS year, not that it reopens every June.
    skbbk_from_month: rateYear !== YEAR ? 1
      : rr.skbbk_from_month == null ? undefined : Number(rr.skbbk_from_month),
  } as RateConfig;
  const bands: ContributionBand[] = bandRows
    .filter(b => Number(b.year) === rateYear)
    .map(b => ({
      wage_from: n(b.wage_from), wage_to: b.wage_to == null ? null : n(b.wage_to),
      socso_ee: n(b.socso_ee), socso_er: n(b.socso_er), socso_er_over60: n(b.socso_er_over60),
      skbbk: n(b.skbbk), eis: n(b.eis),
    }));

  if (!pcbBandRows.length || !reliefRows.length) {
    console.error("No PCB bands or reliefs for " + YEAR + ". Nothing can be computed.");
    process.exit(1);
  }
  const pcbBands: PcbBand[] = toPcbBands(pcbBandRows).sort((x, y) => x.from - y.from);
  const reliefs = toPcbReliefs(reliefRows[0])!;

  const salFor = (id: string) => salaries
    .filter(s => s.employee_id === id)
    .sort((a, b) => a.effective_from.localeCompare(b.effective_from));

  interface Finding {
    emp: Emp; months: number; annualGross: number; annualEpf: number;
    chargeable: number; annualTax: number; monthlyDue: number;
    standing: number; annualWithheld: number; gap: number;
    projected: number; projectedFrom: number; category: 1 | 2 | 3;
    verdict: string; thinRecord: boolean;
    /** How much of annualGross came from standing items, not the salary row. */
    itemsInGross: number;
  }
  const findings: Finding[] = [];

  for (const emp of employees) {
    const rows = salFor(emp.id);
    if (!rows.length) continue;

    // The row in force at the end of the year, and whether the year has a
    // revision of its own. Without one the sheet projects the last award, so
    // this projects it too -- the question is whether the PCB keyed against
    // that projection is enough.
    const inForce = [...rows].reverse().find(s => s.effective_from <= `${YEAR}-12-31`) ?? rows[0];
    const revisedThisYear = rows.some(s => s.effective_from.slice(0, 4) === String(YEAR));
    const lastAward = n(inForce.increment_current);
    const incMonth = incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override);
    const projected = revisedThisYear ? 0 : lastAward;

    const salRow = projected > 0
      ? {
          base_salary: n(inForce.base_salary),
          increment_carried: round2(n(inForce.increment_carried) + n(inForce.increment_current)),
          increment_current: projected,
          experience_bonus: n(inForce.experience_bonus),
          family_allowance: n(inForce.family_allowance),
          stm_allowance: n(inForce.stm_allowance),
          effective_from: `${YEAR}-${String(incMonth).padStart(2, "0")}-01`,
        }
      : {
          base_salary: n(inForce.base_salary),
          increment_carried: n(inForce.increment_carried),
          increment_current: n(inForce.increment_current),
          experience_bonus: n(inForce.experience_bonus),
          family_allowance: n(inForce.family_allowance),
          stm_allowance: n(inForce.stm_allowance),
          effective_from: inForce.effective_from,
        };

    // Somebody who starts part way through the year is only paid from then.
    const startMonth = emp.date_commenced && emp.date_commenced.slice(0, 4) === String(YEAR)
      ? Number(emp.date_commenced.slice(5, 7)) : 1;

    const myItems = customItems.filter(i => i.employee_id === emp.id);

    let annualGross = 0, annualEpf = 0, months = 0, itemsInGross = 0;
    for (let m = startMonth; m <= 12; m++) {
      const gross = grossForMonth(
        salRow, emp.date_commenced, m, false, emp.increment_month_override, null,
        { year: YEAR, effectiveFrom: salRow.effective_from });
      const line = calcLine({
        gross, age: ageAt(emp.dob, YEAR, m),
        perkesoAge: perkesoAgeAt(emp.dob, YEAR, m),
        employmentType: (emp.employment_type || "PERMANENT") as EmploymentType,
        isOrangAsli: emp.is_orang_asli, voluntaryEpf: n(emp.epf_voluntary_ee_amount),
        manualPcb: 0, eplDeduction: 0, is13thMonth: false, month: m,
        skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner,
        // The dump carries these as nullable, the engine wants a boolean or
        // nothing, and a null here would read as "no" either way.
        eisExempt: !!emp.eis_exempt,
        epfEmployerStatutoryOnly: !!emp.epf_employer_statutory_only,
        epfForeignerElected: emp.epf_foreigner_elected,
        epfOver60Contributing: emp.epf_over60_contributing,
        epfRetireeContract: !!emp.epf_retiree_contract,
        customItems: itemsForRun(myItems, YEAR, m).map(toCalcItem),
        rates, bands,
      });
      // The line's gross, not the salary figure: calcLine has folded the
      // in_gross items into it, and that is the figure LHDN taxes.
      annualGross = round2(annualGross + line.gross);
      annualEpf = round2(annualEpf + line.epf.ee);
      itemsInGross = round2(itemsInGross + (line.gross - gross));
      months++;
    }

    const category = categoryFor(emp.marital_status, emp.spouse_working);
    const qc = emp.children_under_18 * reliefs.perChild
             + emp.children_in_college * reliefs.perChildInCollege;
    const deductions = reliefs.individual + (category === 2 ? reliefs.spouse : 0) + qc;
    const chargeable = round2(annualGross - Math.min(reliefs.epfCap, annualEpf) - deductions);
    const band = bandFor(chargeable, pcbBands);
    const annualTax = band
      ? round2((chargeable - band.m) * (band.ratePct / 100) + (category === 2 ? band.bCat2 : band.bCat13))
      : 0;
    const monthlyDue = annualTax > 0 ? roundPcb(annualTax / months) : 0;

    const standing = n(emp.fixed_pcb);
    const keyed = sheetPcb.filter(s => s.employee_id === emp.id && s.year === YEAR);
    let annualWithheld = 0;
    for (let m = startMonth; m <= 12; m++) {
      const k = keyed.find(x => x.month === m);
      annualWithheld = round2(annualWithheld + (k ? n(k.amount) : standing));
    }
    const dueForYear = monthlyDue > 0 ? round2(monthlyDue * months) : 0;
    const gap = round2(annualWithheld - dueForYear);

    const liable = monthlyDue >= reliefs.minimumWithheld;
    const verdict =
      !liable && standing <= 0 ? "no PCB due, none set"
      : !liable && standing > 0 ? "OVER-WITHHELD -- no PCB due"
      : liable && standing <= 0 && !keyed.length ? "SHORT -- nothing set at all"
      : gap < -0.005 ? "SHORT"
      : gap > 50 ? "over, by more than RM50"
      : "adequate";

    // Married with no children recorded is the shape that most often means the
    // record is thin rather than that there are none.
    const thinRecord = category !== 1
      && emp.children_under_18 === 0 && emp.children_in_college === 0;

    findings.push({
      emp, months, annualGross, annualEpf, chargeable, annualTax, monthlyDue,
      standing, annualWithheld, gap, projected, projectedFrom: incMonth,
      category, verdict, thinRecord, itemsInGross,
    });
  }

  const order = (v: string) =>
    v.startsWith("SHORT -- nothing") ? 0 : v === "SHORT" ? 1
    : v.startsWith("OVER") ? 2 : v.startsWith("over,") ? 3
    : v === "adequate" ? 4 : 5;
  findings.sort((a, b) => order(a.verdict) - order(b.verdict)
    || b.annualGross - a.annualGross);

  // ── the sheet ───────────────────────────────────────────────────────────
  const wb = new ExcelJS.Workbook();
  wb.creator = "LCM Finance -- PCB audit";
  wb.created = new Date();
  const ws = wb.addWorksheet("PCB " + YEAR);
  ws.columns = [
    { header: "Verdict", key: "verdict", width: 24 },
    { header: "Emp no", key: "no", width: 10 },
    { header: "Name", key: "name", width: 32 },
    { header: "Pastor", key: "pastor", width: 8 },
    { header: "Months paid", key: "months", width: 12 },
    { header: "Projected increment", key: "proj", width: 18 },
    { header: "From month", key: "from", width: 11 },
    { header: "Annual gross", key: "gross", width: 14 },
    { header: "EPF (employee)", key: "epf", width: 14 },
    { header: "Category", key: "cat", width: 9 },
    { header: "Children <18 / college", key: "kids", width: 20 },
    { header: "Chargeable income", key: "p", width: 17 },
    { header: "Tax for the year", key: "tax", width: 15 },
    { header: "MTD per month (exact)", key: "due", width: 20 },
    { header: "RECOMMENDED to key", key: "rec", width: 19 },
    { header: "Standing figure now", key: "standing", width: 18 },
    { header: "Withheld over the year", key: "withheld", width: 20 },
    { header: "Over / (short)", key: "gap", width: 14 },
    { header: "Record looks thin", key: "thin", width: 16 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).alignment = { vertical: "middle", wrapText: true };
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };

  for (const f of findings) {
    // What to key: the next whole ringgit above the exact figure, plus one.
    // Finance keys a round figure a ringgit or two above the calculation, and
    // over-withholding is refunded while under-withholding is charged for.
    const rec = f.monthlyDue > 0 ? Math.ceil(f.monthlyDue) + 1 : 0;
    const row = ws.addRow({
      verdict: f.verdict, no: f.emp.emp_no, name: f.emp.full_name,
      pastor: f.emp.is_pastor ? "yes" : "", months: f.months,
      proj: f.projected || "", from: f.projected ? f.projectedFrom : "",
      gross: f.annualGross, epf: f.annualEpf, cat: f.category,
      kids: f.emp.children_under_18 + " / " + f.emp.children_in_college,
      p: f.chargeable, tax: f.annualTax, due: f.monthlyDue,
      rec: rec || "", standing: f.standing, withheld: f.annualWithheld,
      gap: f.gap, thin: f.thinRecord ? "married, no children keyed" : "",
    });
    if (f.verdict.startsWith("SHORT")) {
      row.eachCell(c => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFD6D6" } };
                          c.font = { bold: true }; });
    } else if (f.verdict.startsWith("OVER") || f.verdict.startsWith("over,")) {
      row.eachCell(c => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } }; });
    }
  }
  for (const k of ["proj","gross","epf","p","tax","due","rec","standing","withheld","gap"]) {
    ws.getColumn(k).numFmt = "#,##0.00";
  }

  ws.addRow({});
  for (const t of [
    "Worked out month by month through the same engine the payroll sheet uses, so these figures and the sheet agree.",
    "RECOMMENDED to key is the next whole ringgit above the exact monthly figure, plus one -- withholding slightly over is refunded, withholding under is charged for.",
    "Category 1 single, 2 married with a spouse who does not work, 3 married with one who does.",
    "Statutory rates are keyed for " + rateYear + " and stand in for " + YEAR + "; the app does the same, so these match the sheet.",
    "PCB bands and reliefs for " + YEAR + ": "
      + String((reliefRows[0] as { note?: string }).note ?? ""),
    "Where the record is thin the calculation leans towards overstating the liability. Every lean is listed, never hidden.",
    customItemRows === null
      ? "NOT COUNTED: standing items in the gross -- custom-items.json was missing from the dump, so any figure for somebody carrying one is LOW."
      : "Standing items marked as part of the gross are counted as wage for the year. Items outside the gross (a cost-of-living allowance) carry no PCB and are not.",
  ]) ws.addRow({ verdict: t }).font = { italic: true };

  const outDir = process.env.OUT_DIR
    ?? join(process.env.USERPROFILE ?? process.env.HOME ?? ".", "Downloads");
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, "pcb-audit-" + YEAR + ".xlsx");
  await wb.xlsx.writeFile(out);

  // ── what it found ───────────────────────────────────────────────────────
  const group = (p: (f: Finding) => boolean) => findings.filter(p);
  const shortNothing = group(f => f.verdict === "SHORT -- nothing set at all");
  const shortSome = group(f => f.verdict === "SHORT");
  const overNotDue = group(f => f.verdict === "OVER-WITHHELD -- no PCB due");
  const overMuch = group(f => f.verdict === "over, by more than RM50");
  const fine = group(f => f.verdict === "adequate");
  const none = group(f => f.verdict === "no PCB due, none set");

  console.log("\n" + out + "\n");
  console.log("PCB for " + YEAR + " -- " + findings.length + " active employees\n");

  const withItems = findings.filter(f => f.itemsInGross !== 0);
  if (withItems.length) {
    console.log("taxed on more than their salary row -- standing items in the gross:");
    for (const f of withItems)
      console.log("  " + f.emp.emp_no.padEnd(9) + f.emp.full_name.slice(0, 26).padEnd(27)
        + "+RM " + rm(f.itemsInGross) + " over the year");
    console.log("");
  }

  const show = (title: string, rows: Finding[], withGap: boolean) => {
    if (!rows.length) return;
    console.log(title + " (" + rows.length + ")");
    for (const f of rows) {
      console.log("  " + f.emp.emp_no.padEnd(9) + f.emp.full_name.slice(0, 26).padEnd(27)
        + (f.emp.is_pastor ? "pastor " : "       ")
        + "gross " + rm(f.annualGross).padStart(10)
        + "  due/mth " + rm(f.monthlyDue).padStart(8)
        + "  set " + rm(f.standing).padStart(8)
        + (withGap ? "  year gap " + rm(f.gap).padStart(9) : "")
        + (f.projected ? "  (+" + rm(f.projected) + " from m" + f.projectedFrom + ")" : ""));
    }
    console.log("");
  };
  show("NOTHING SET AND PCB IS DUE", shortNothing, false);
  show("SHORT -- what is set does not cover the year", shortSome, true);
  show("WITHHELD BUT NOT DUE", overNotDue, true);
  show("OVER BY MORE THAN RM50 OVER THE YEAR", overMuch, true);
  console.log("adequate: " + fine.length + "    no PCB due and none set: " + none.length);

  const thin = findings.filter(f => f.thinRecord && f.monthlyDue > 0);
  if (thin.length) {
    console.log("\n" + thin.length + " of those with PCB due are married with no children keyed --");
    console.log("their figures run HIGH until the children are recorded.");
  }
  const totalShort = round2(
    [...shortNothing, ...shortSome].reduce((t, f) => t + Math.max(0, -f.gap), 0));
  console.log("\nTotal under-withheld across the year: RM " + rm(totalShort));
}

main().catch(e => { console.error(e); process.exit(1); });
