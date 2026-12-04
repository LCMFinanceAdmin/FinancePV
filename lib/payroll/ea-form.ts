// Form EA, from what was actually paid.
//
// C.P. 8A, the statement of remuneration an employer must give every employee
// by 28 February for the year before. It is not a projection or a plan: it
// reports what was paid and what was remitted to LHDN, and an employee files
// their return from it. So it reads the finalised run lines, the same rows the
// yearly statement reads, through the same parser -- the two cannot disagree
// about a year, because they are looking at the same figures.
//
// A month with no finalised run contributes nothing. An employee with no
// finalised month at all gets no form rather than an empty one: a Form EA
// stating zero income is a false statement, not a blank one.
//
// What this does NOT do is invent the parts the record cannot supply. A
// missing tax reference, EPF number or SOCSO number is reported as missing and
// left blank on the form, because an EA form is filed with LHDN by the person
// who receives it.

import {
  calcLineFromStored, type StoredLine, type StoredRun,
} from "@/lib/payroll/sheet-from-lines";

const n = (v: unknown): number => Number(v ?? 0) || 0;
const round2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;

export interface EaEmployer {
  name: string;
  /** The E number, as the form prints it. */
  employer_tax_ref?: string | null;
  address?: string | null;
  phone?: string | null;
  lhdn_branch?: string | null;
  ea_officer_name?: string | null;
  ea_officer_role?: string | null;
}

export interface EaEmployee {
  full_name: string;
  emp_no?: string | null;
  designation?: string | null;
  ic_no?: string | null;
  tin?: string | null;
  epf_no?: string | null;
  socso_no?: string | null;
  children_under_18?: number | null;
  children_in_college?: number | null;
  date_commenced?: string | null;
  resigned_date?: string | null;
}

export interface EaForm {
  year: number;
  employer: EaEmployer;
  employee: EaEmployee;
  /** A9 -- stated only where the employment did not run the whole year. */
  partial: { commenced: string | null; ceased: string | null } | null;
  /** A8 -- children qualifying for relief, both kinds counted together. */
  children: number;

  /** B1(a) gross salary, wages or leave pay. */
  grossSalary: number;
  /** B1(b) bonus. The thirteenth month is the only one the church pays. */
  bonus: number;
  /** B1(c) allowances paid outside the gross. */
  otherAllowances: number;
  /** The total the form prints after sections B and C. */
  totalIncome: number;

  /** D1 monthly tax deductions remitted. */
  mtdRemitted: number;

  /** E1 employee EPF. */
  epfEmployee: number;
  /** E2 employee SOCSO. */
  socsoEmployee: number;
  /**
   * EIS is not a line on C.P. 8A, which asks only for SOCSO. It is carried
   * here because the RM350 relief an employee claims covers both, and some
   * employers report the two together on E2. Reported separately so the
   * church can decide rather than discover.
   */
  eisEmployee: number;

  /** Months of the year with a finalised run. */
  monthsCovered: number[];
  /** Pay withheld for unpaid leave, already taken off the gross above. */
  unpaidLeave: number;
  /** Fields the form needs and the record does not hold. */
  missing: string[];
}

const MONTHS_IN_YEAR = 12;
const THIRTEENTH = 13;
const FINALISED = "FINALIZED";

/**
 * One year for one employee, or null where nothing was finalised.
 *
 * `lines` and `runs` are the whole history as the page holds them; this picks
 * the year out rather than asking for another round trip.
 */
export function buildEaForm(args: {
  year: number;
  employer: EaEmployer;
  employee: EaEmployee;
  lines: readonly StoredLine[];
  runs: readonly StoredRun[];
}): EaForm | null {
  const { year, employer, employee, lines, runs } = args;

  const forYear = runs.filter((r) => r.year === year && r.status === FINALISED);
  const lineFor = (month: number): StoredLine | null => {
    const run = forYear.find((r) => r.month === month);
    if (!run) return null;
    return lines.find((l) => l.run_id === run.id) ?? null;
  };

  const monthsCovered: number[] = [];
  let grossSalary = 0, otherAllowances = 0, mtd = 0;
  let epf = 0, socso = 0, eis = 0, unpaid = 0;

  for (let m = 1; m <= MONTHS_IN_YEAR; m++) {
    const stored = lineFor(m);
    if (!stored) continue;
    monthsCovered.push(m);
    const l = calcLineFromStored(stored);
    // Unpaid leave is pay the employee did not earn, so it comes off the
    // salary the form reports. Everything else in the gross -- back pay, a
    // salary difference, an in-gross correction -- was earned and stays.
    grossSalary = round2(grossSalary + l.gross - l.unpaidLeave.amount);
    unpaid = round2(unpaid + l.unpaidLeave.amount);
    otherAllowances = round2(otherAllowances + l.customAllowances);
    mtd = round2(mtd + l.pcb);
    epf = round2(epf + l.epf.ee);
    socso = round2(socso + l.socso.ee);
    eis = round2(eis + l.eis.ee);
  }

  // The thirteenth month is a bonus and the form has its own line for it.
  const thirteenth = lineFor(THIRTEENTH);
  let bonus = 0;
  if (thirteenth) {
    const l = calcLineFromStored(thirteenth);
    bonus = round2(l.gross);
    mtd = round2(mtd + l.pcb);
    epf = round2(epf + l.epf.ee);
    socso = round2(socso + l.socso.ee);
    eis = round2(eis + l.eis.ee);
  }

  if (monthsCovered.length === 0 && !thirteenth) return null;

  // A9 is for an employment that did not run the whole year. A date inside the
  // year on either side is what the form asks to be told about.
  const startedInYear = employee.date_commenced?.slice(0, 4) === String(year);
  const leftInYear = employee.resigned_date?.slice(0, 4) === String(year);
  const partial = startedInYear || leftInYear
    ? {
        commenced: startedInYear ? employee.date_commenced ?? null : null,
        ceased: leftInYear ? employee.resigned_date ?? null : null,
      }
    : null;

  const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
  const missing: string[] = [];
  if (blank(employee.tin)) missing.push("Employee tax reference (TIN)");
  if (blank(employee.ic_no)) missing.push("Identity card number");
  if (blank(employee.epf_no)) missing.push("EPF number");
  if (blank(employee.socso_no)) missing.push("SOCSO number");
  if (blank(employee.designation)) missing.push("Job designation");
  if (blank(employer.employer_tax_ref)) missing.push("Employer tax reference");
  if (blank(employer.address)) missing.push("Employer address");

  return {
    year, employer, employee, partial,
    children: n(employee.children_under_18) + n(employee.children_in_college),
    grossSalary, bonus, otherAllowances,
    totalIncome: round2(grossSalary + bonus + otherAllowances),
    mtdRemitted: mtd,
    epfEmployee: epf, socsoEmployee: socso, eisEmployee: eis,
    monthsCovered, unpaidLeave: unpaid, missing,
  };
}

/** The years an employee has a finalised run in, newest first. */
export function eaYears(
  runs: readonly StoredRun[],
  lines: readonly StoredLine[],
): number[] {
  const paid = new Set(lines.map((l) => l.run_id));
  const years = new Set(
    runs.filter((r) => r.status === FINALISED && paid.has(r.id)).map((r) => r.year));
  return [...years].sort((a, b) => b - a);
}
