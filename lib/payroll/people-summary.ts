/**
 * A payroll summary for whoever the directory is currently showing.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT. It is the church's standing position: the
 * salary each person is on now, priced through the same calculator and the
 * same PERKESO schedule a run uses, with the loan and PTPTN instalments
 * currently falling due. It is for planning and for answering "what does this
 * group cost" -- a budget question, asked of a group nobody has run payroll
 * for yet.
 *
 * It is NOT a payroll run and must never be filed as one. A run carries
 * things a standing snapshot cannot know: unpaid leave keyed for that month,
 * adjustments, a part month for somebody who joined or left mid-way, and the
 * PCB actually withheld rather than the figure standing against the month.
 * Those are all run inputs, and this takes none of them.
 *
 * The calculation lives here rather than on the page for the reason the rest
 * of this module exists: lib/payroll/calc is called from the yearly sheet,
 * the run and the loan affordability check, and every time a fourth caller
 * grew its own copy the four drifted. The page gathers the data; this prices
 * it.
 */

import { calcLine, type ContributionBand, type RateConfig } from "@/lib/payroll/calc";

/** A standing item as the calculator takes it. */
export interface SummaryItem {
  label?: string;
  type: "allowance" | "deduction";
  amount: number;
  inGross?: boolean;
  inThirteenth?: boolean;
}

export interface SummaryPerson {
  id: string;
  emp_no: string;
  full_name: string;
  designation: string;
  posting: string;
  dob: string | null;
  is_orang_asli: boolean;
  is_foreigner: boolean;
  epf_foreigner_elected: boolean;
  epf_over60_contributing: boolean;
  epf_retiree_contract: boolean;
  skbbk_opted_out: boolean;
  epf_voluntary_ee_amount: number | string | null;
}

export interface SummaryArgs {
  person: SummaryPerson;
  /** Gross per month as the directory already computes it. */
  gross: number;
  payrollCategory: string | null;
  /** Falling due this month, from the loan and PTPTN schedules. */
  epl: number;
  ptptn: number;
  /** What stands against this month: the keyed figure, else the standing one. */
  pcb: number;
  /** Whole years today, and whole months served. Null where undated. */
  age: number | null;
  serviceMonths: number | null;
  customItems: readonly SummaryItem[];
  year: number;
  month: number;
  rates: RateConfig | undefined;
  bands: ContributionBand[];
}

export interface SummaryRow {
  id: string;
  emp_no: string;
  name: string;
  designation: string;
  posting: string;
  age: number | null;
  serviceMonths: number | null;
  gross: number;
  epfEe: number; epfEr: number;
  socsoEe: number; socsoEr: number;
  eisEe: number; eisEr: number;
  skbbk: number;
  pcb: number;
  epl: number;
  ptptn: number;
  /** EPL + PTPTN + any standing deduction that is not statutory. */
  otherDeductions: number;
  net: number;
  /** Gross plus the employer's own contributions — what the group costs LCM. */
  employerCost: number;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function summaryRow(a: SummaryArgs): SummaryRow {
  const p = a.person;
  const age = ageAt(p.dob, a.year, a.month);
  const line = calcLine({
    gross: a.gross,
    age,
    month: a.month,
    payrollCategory: a.payrollCategory,
    isOrangAsli: p.is_orang_asli,
    isForeigner: p.is_foreigner,
    epfForeignerElected: p.epf_foreigner_elected,
    epfOver60Contributing: p.epf_over60_contributing,
    epfRetireeContract: p.epf_retiree_contract,
    skbbkOptedOut: p.skbbk_opted_out,
    voluntaryEpf: Number(p.epf_voluntary_ee_amount) || 0,
    manualPcb: a.pcb,
    eplDeduction: a.epl,
    ptptnDeduction: a.ptptn,
    is13thMonth: false,
    customItems: [...a.customItems],
    rates: a.rates,
    bands: a.bands,
  });
  return {
    id: p.id, emp_no: p.emp_no, name: p.full_name,
    designation: p.designation || "", posting: p.posting || "",
    age: a.age, serviceMonths: a.serviceMonths,
    gross: line.gross,
    epfEe: line.epf.ee, epfEr: line.epf.er,
    socsoEe: line.socso.ee, socsoEr: line.socso.er,
    eisEe: line.eis.ee, eisEr: line.eis.er,
    skbbk: line.skbbk,
    pcb: line.pcb,
    epl: line.eplDeduction,
    ptptn: line.ptptnDeduction,
    otherDeductions: r2(line.eplDeduction + line.ptptnDeduction + line.customDeductions),
    net: line.net,
    employerCost: line.totalLcmPayment,
  };
}

/** Age in the month being priced — the same reading calcLine's callers use. */
function ageAt(dob: string | null, year: number, month: number): number {
  if (!dob) return 40;
  const b = new Date(dob + (dob.length === 10 ? "T00:00:00" : ""));
  if (Number.isNaN(b.getTime())) return 40;
  let a = year - b.getFullYear();
  if (month < b.getMonth() + 1) a--;
  return a;
}

export type SummaryTotals =
  Omit<SummaryRow, "id" | "emp_no" | "name" | "designation" | "posting" | "age" | "serviceMonths">
  & { people: number };

export function summaryTotals(rows: readonly SummaryRow[]): SummaryTotals {
  const t = { people: rows.length, gross: 0, epfEe: 0, epfEr: 0, socsoEe: 0, socsoEr: 0,
    eisEe: 0, eisEr: 0, skbbk: 0, pcb: 0, epl: 0, ptptn: 0, otherDeductions: 0,
    net: 0, employerCost: 0 };
  for (const r of rows) {
    t.gross += r.gross; t.epfEe += r.epfEe; t.epfEr += r.epfEr;
    t.socsoEe += r.socsoEe; t.socsoEr += r.socsoEr;
    t.eisEe += r.eisEe; t.eisEr += r.eisEr; t.skbbk += r.skbbk;
    t.pcb += r.pcb; t.epl += r.epl; t.ptptn += r.ptptn;
    t.otherDeductions += r.otherDeductions; t.net += r.net; t.employerCost += r.employerCost;
  }
  for (const k of Object.keys(t) as (keyof typeof t)[]) if (k !== "people") t[k] = r2(t[k]);
  return t;
}

/**
 * What a figure came to as a percentage of the gross it was taken on.
 *
 * EFFECTIVE, not the published rate, and the two are not the same thing.
 *
 * For EPF the published rate is the answer, but WHICH rate depends on the
 * person: 11 and 16 under the retirement age, nothing and 7 past it, 13 for
 * an Orang Asli member, a flat RM5 for a foreigner. One figure at the top
 * of a column would be wrong for most of a mixed group.
 *
 * For SOCSO, EIS and SKBBK there IS no percentage. PERKESO charges from a
 * table keyed on the band midpoint, so a wage of 3,500 is charged as though
 * it were 3,450, and the result is 0.74% of gross where the scheme is
 * described as 0.75%. Printing 0.75% beside a figure that is not 0.75% of
 * anything would be the more confident answer and the wrong one.
 *
 * Dividing what was charged by what it was charged on is true in every one
 * of those cases, and needs no rule of its own to stay true.
 */
export function pctOf(amount: number, gross: number): number | null {
  if (!(gross > 0)) return null;
  return r2((amount / gross) * 100);
}

/** The same figure as a label, blank where there is no gross to divide by. */
export function pctLabel(amount: number, gross: number): string {
  const p = pctOf(amount, gross);
  return p === null ? "" : `${p}%`;
}

export function serviceLabel(months: number | null): string {
  if (months === null) return "";
  const y = Math.floor(months / 12), m = months % 12;
  if (y === 0) return `${m}m`;
  return m === 0 ? `${y}y` : `${y}y ${m}m`;
}

const CSV_HEADER = ["Emp No", "Name", "Designation", "Posting", "Age",
  "Service", "Service (months)", "Gross",
  "EPF (employee)", "EPF (employee) %", "EPF (employer)", "EPF (employer) %",
  "SOCSO (employee)", "SOCSO (employee) %", "SOCSO (employer)", "SOCSO (employer) %",
  "EIS (employee)", "EIS (employee) %", "EIS (employer)", "EIS (employer) %",
  "SKBBK", "SKBBK %", "PCB", "EPL", "PTPTN",
  "Other deductions", "Net pay", "Cost to LCM"];

/** Quoted so a name with a comma in it does not shift every column after it. */
function cell(v: string | number): string {
  const s = typeof v === "number" ? v.toFixed(2) : v;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function summaryCsv(
  rows: readonly SummaryRow[], heading: readonly string[] = [],
): string {
  const out: string[] = [];
  for (const h of heading) out.push(cell(h));
  if (heading.length) out.push("");
  out.push(CSV_HEADER.map(cell).join(","));
  for (const r of rows) {
    const pc = (v: number) => pctOf(v, r.gross) ?? "";
    out.push([r.emp_no, r.name, r.designation, r.posting,
      r.age === null ? "" : r.age, serviceLabel(r.serviceMonths),
      r.serviceMonths === null ? "" : r.serviceMonths,
      r.gross,
      r.epfEe, pc(r.epfEe), r.epfEr, pc(r.epfEr),
      r.socsoEe, pc(r.socsoEe), r.socsoEr, pc(r.socsoEr),
      r.eisEe, pc(r.eisEe), r.eisEr, pc(r.eisEr),
      r.skbbk, pc(r.skbbk),
      r.pcb, r.epl, r.ptptn,
      r.otherDeductions, r.net, r.employerCost].map(cell).join(","));
  }
  const t = summaryTotals(rows);
  const tc = (v: number) => pctOf(v, t.gross) ?? "";
  out.push(["", `TOTAL (${t.people})`, "", "", "", "", "", t.gross,
    t.epfEe, tc(t.epfEe), t.epfEr, tc(t.epfEr),
    t.socsoEe, tc(t.socsoEe), t.socsoEr, tc(t.socsoEr),
    t.eisEe, tc(t.eisEe), t.eisEr, tc(t.eisEr),
    t.skbbk, tc(t.skbbk),
    t.pcb, t.epl, t.ptptn, t.otherDeductions,
    t.net, t.employerCost].map(cell).join(","));
  return out.join("\r\n");
}
