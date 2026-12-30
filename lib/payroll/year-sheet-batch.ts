/**
 * Everybody's salary statement for a year, loaded in one pass.
 *
 * The employee page loads a year's records for one person: eleven queries, and
 * at eleven queries a time eighty-four people is nine hundred round trips and
 * a minute of staring at a spinner. This asks the same eleven questions once
 * for the whole list and deals the answers out.
 *
 * What it does NOT do is work the figures out — that is
 * lib/payroll/year-sheet-records, the same function the employee's own page
 * calls. This file only fetches. A statement printed from the directory and
 * the same statement opened from the employee's page are the same arithmetic
 * over the same records, which is the whole point of the split.
 */
import { createClient } from "@/lib/supabase/client";
import { yearSheetEngine, type YearSheetEngine, type YearSheetSource } from "@/lib/payroll/year-sheet-records";
import { scheduleFor, type RateRow } from "@/lib/payroll/statutory-year";
import { itemAppliesToMonth } from "@/lib/payroll/custom-items";
import { otherInGrossForYear } from "@/lib/payroll/gross-make-up";
import { ptptnForYear, type PtptnRecord, type PtptnDeduction } from "@/lib/payroll/ptptn";
import { baseSalaryOn, type QualificationRung, type SalaryPoint } from "@/lib/payroll/qualification-scale";
import { toPcbBands, toPcbReliefs } from "@/lib/payroll/pcb-rows";
import { incrementEffectiveMonth, type ContributionBand } from "@/lib/payroll/calc";
import type { PostingRow } from "@/lib/church/postings";
import type {
  PayrollEmployee, PayrollSalary, PayrollEmployeeCustomItem, PayrollAdjustment,
  PayrollUnpaidLeave, EmployeeLoan, LoanRepayment,
} from "@/lib/types";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

type PersonRow = { id: string; category: string | null; date_joined: string | null };
type PostingSource = {
  person_id: string; start_date: string | null; end_date: string | null;
  is_primary: boolean | null; role: string | null;
  congregations: { name: string } | null;
};

/** One person's statement: the records it came from, and the figures. */
export interface YearSheetBundle {
  emp: PayrollEmployee;
  sheet: YearSheetEngine;
  /**
   * Everything the sheet was built from.
   *
   * Carried so a caller can build the year a SECOND time from the same
   * records with one of them changed -- which is how a salary correction
   * finds what a late revision left owing, without a second loader that
   * could drift from this one.
   */
  source: YearSheetSource;
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  /**
   * Last year's in-gross items, a figure a month. Built here because this is
   * where the rows themselves are -- a recurring item is one record with its
   * own start and end, and the by-month map above is this year only.
   */
  otherLastYear: number[];
  effMonth: number;
  qualificationLabel: string | null;
  qualificationAmount: number | null;
  /** LCM's record of the PTPTN debt at year end, or null where none is advised. */
  ptptnClosing: number | null;
  /** This year's corrections, and the loans, as the printed sheet lists them. */
  adjustments: PayrollAdjustment[];
  loans: EmployeeLoan[];
  /** When they joined LCM, and where they have served. */
  dateJoined: string | null;
  postings: PostingRow[];
}

/** Group rows by the employee they belong to, in the order they arrived. */
function byEmployee<T extends { employee_id: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const got = m.get(r.employee_id);
    if (got) got.push(r); else m.set(r.employee_id, [r]);
  }
  return m;
}

/** Ask for one table's rows in chunks, because an .in() list has a limit. */
async function chunked<T>(ids: string[], size: number, ask: (slice: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...await ask(ids.slice(i, i + size)));
  return out;
}

export async function loadYearSheets(
  employees: PayrollEmployee[],
  year: number,
): Promise<YearSheetBundle[]> {
  const supabase = createClient();
  const ids = employees.map(e => e.id);
  if (ids.length === 0) return [];
  const personIds = employees.map(e => e.person_id).filter((p): p is string => !!p);

  const [
    salaryRows, loanRows, itemRows, adjRows, unpaidRows, keyedRows,
    ptptnRows, runRows, rateRows, bandRows, pcbBandRows, reliefRow,
    rungRows, pointRows, peopleRows, postingRows,
  ] = await Promise.all([
    chunked(ids, 200, async s => ((await supabase.from("payroll_salary").select("*")
      .in("employee_id", s).order("effective_from", { ascending: false }).order("created_at", { ascending: false })).data ?? []) as PayrollSalary[]),
    chunked(ids, 200, async s => ((await supabase.from("employee_loans").select("*")
      .in("employee_id", s).order("created_at", { ascending: false })).data ?? []) as EmployeeLoan[]),
    chunked(ids, 200, async s => ((await supabase.from("payroll_employee_custom_items").select("*")
      .in("employee_id", s).order("created_at")).data ?? []) as PayrollEmployeeCustomItem[]),
    chunked(ids, 200, async s => ((await supabase.from("payroll_adjustments").select("*")
      .in("employee_id", s).eq("year", year).order("month").order("created_at")).data ?? []) as PayrollAdjustment[]),
    chunked(ids, 200, async s => ((await supabase.from("payroll_unpaid_leave").select("*")
      .in("employee_id", s).eq("year", year).order("month")).data ?? []) as PayrollUnpaidLeave[]),
    chunked(ids, 200, async s => ((await supabase.from("payroll_sheet_pcb").select("employee_id, month, amount")
      .in("employee_id", s).eq("year", year)).data ?? []) as { employee_id: string; month: number; amount: number }[]),
    chunked(ids, 200, async s => ((await supabase.from("employee_ptptn").select("*")
      .in("employee_id", s)).data ?? []) as PtptnRecord[]),
    supabase.from("payroll_runs").select("id, month, status").eq("year", year)
      .then(r => (r.data ?? []) as { id: string; month: number; status: string }[]),
    supabase.from("payroll_statutory_rates").select("*").then(r => (r.data ?? []) as RateRow[]),
    supabase.from("payroll_contribution_bands").select("*").order("wage_from")
      .then(r => (r.data ?? []) as (ContributionBand & { year: number })[]),
    // Mapped, not cast. These columns are snake_case and PcbBand is not;
    // casting produced bands whose `from` was undefined, which matched no
    // band, which made the thirteenth month's tax nought on every statement
    // this printer draws. See lib/payroll/pcb-rows.
    supabase.from("payroll_pcb_bands").select("*").eq("year", year).order("from_amount")
      .then(r => toPcbBands(r.data as Record<string, unknown>[] | null)),
    supabase.from("payroll_pcb_reliefs").select("*").eq("year", year).maybeSingle()
      .then(r => toPcbReliefs(r.data as Record<string, unknown> | null)),
    supabase.from("qualifications").select("code, label, rank").order("rank")
      .then(r => (r.data ?? []) as QualificationRung[]),
    supabase.from("qualification_salary_points").select("qualification_code, base_salary, effective_from")
      .then(r => (r.data ?? []) as SalaryPoint[]),
    personIds.length === 0
      ? Promise.resolve([] as PersonRow[])
      : chunked(personIds, 200, async s => ((await supabase.from("people").select("id, category, date_joined")
          .in("id", s)).data ?? []) as PersonRow[]),
    // The congregation's name is joined here rather than looked up by hand:
    // the name is the whole of what prints.
    personIds.length === 0
      ? Promise.resolve([] as PostingSource[])
      : chunked(personIds, 200, async s => ((await supabase.from("person_congregations")
          .select("person_id,start_date,end_date,is_primary,role,congregations(name)")
          .in("person_id", s)).data ?? []) as unknown as PostingSource[]),
  ]);

  // Repayments and deductions hang off the loans and directions just fetched,
  // so they are a second round rather than part of the first.
  const loanIds = loanRows.map(l => l.id);
  const [repayments, ptptnTaken, paidLines] = await Promise.all([
    loanIds.length === 0
      ? Promise.resolve([] as LoanRepayment[])
      : chunked(loanIds, 200, async s => ((await supabase.from("loan_repayments").select("*")
          .in("loan_id", s).order("year").order("month")).data ?? []) as LoanRepayment[]),
    ptptnRows.length === 0
      ? Promise.resolve([] as PtptnDeduction[])
      : supabase.from("ptptn_deductions").select("ptptn_id,year,month,amount,payroll_run_id")
          .then(r => (r.data ?? []) as PtptnDeduction[]),
    // Lines are reached through their runs, so a draft run — which can carry
    // lines while it is being worked on — never settles a month that has not
    // actually been paid.
    (async () => {
      const finalised = runRows.filter(r => r.status !== "DRAFT");
      if (finalised.length === 0) return [] as { employee_id: string; run_id: string; pcb: number }[];
      return chunked(ids, 200, async s => ((await supabase.from("payroll_lines").select("employee_id, run_id, pcb")
        .in("employee_id", s).in("run_id", finalised.map(r => r.id))).data ?? []) as { employee_id: string; run_id: string; pcb: number }[]);
    })(),
  ]);

  const schedule = scheduleFor(rateRows, bandRows, year);
  const monthOfRun = new Map(runRows.filter(r => r.status !== "DRAFT").map(r => [r.id, r.month]));
  const personOf = new Map(peopleRows.map(p => [p.id, p]));
  const postingsOf = new Map<string, PostingRow[]>();
  for (const r of postingRows) {
    const row: PostingRow = {
      congregation: r.congregations?.name ?? null,
      role: r.role, start_date: r.start_date, end_date: r.end_date,
      is_primary: r.is_primary,
    };
    const got = postingsOf.get(r.person_id);
    if (got) got.push(row); else postingsOf.set(r.person_id, [row]);
  }
  const salaryOf = byEmployee(salaryRows);
  const loanOf = byEmployee(loanRows);
  const itemOf = byEmployee(itemRows);
  const adjOf = byEmployee(adjRows);
  const unpaidOf = byEmployee(unpaidRows);
  const keyedOf = byEmployee(keyedRows);
  const ptptnOf = byEmployee(ptptnRows);
  const lineOf = byEmployee(paidLines);
  const repaymentsOf = new Map<string, LoanRepayment[]>();
  for (const r of repayments) {
    const got = repaymentsOf.get(r.loan_id);
    if (got) got.push(r); else repaymentsOf.set(r.loan_id, [r]);
  }

  return employees.map(emp => {
    const items = itemOf.get(emp.id) ?? [];
    const customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]> = {};
    for (let m = 1; m <= 13; m++) {
      const forMonth = items.filter(it => itemAppliesToMonth(it, year, m));
      if (forMonth.length > 0) customItemsByMonth[m] = forMonth;
    }

    const keyedPcb: Record<number, number> = {};
    for (const r of keyedOf.get(emp.id) ?? []) keyedPcb[r.month] = Number(r.amount);

    const paidPcb: Record<number, number> = {};
    for (const l of lineOf.get(emp.id) ?? []) {
      const m = monthOfRun.get(l.run_id);
      if (m !== undefined) paidPcb[m] = Number(l.pcb);
    }

    const unpaidByMonth: Record<number, PayrollUnpaidLeave> = {};
    for (const row of unpaidOf.get(emp.id) ?? []) unpaidByMonth[row.month] = row;

    const amounts = Array<number>(13).fill(0);
    const balances = Array<number | null>(13).fill(null);
    for (const dir of ptptnOf.get(emp.id) ?? []) {
      ptptnForYear(dir, ptptnTaken, year).forEach((due, i) => {
        amounts[i] = round2(amounts[i] + due.amount);
        if (due.balanceAfter !== null) balances[i] = round2((balances[i] ?? 0) + due.balanceAfter);
      });
    }

    const salaries = salaryOf.get(emp.id) ?? [];
    const source: YearSheetSource = {
      emp, salaries, year,
      rates: schedule.rates, bands: schedule.bands,
      payrollCategory: (emp.person_id ? personOf.get(emp.person_id)?.category : null) ?? null,
      customItems: items, customItemsByMonth,
      adjustments: adjOf.get(emp.id) ?? [],
      loans: (loanOf.get(emp.id) ?? []).map(l => ({ ...l, repayments: repaymentsOf.get(l.id) ?? [] })),
      unpaidByMonth, ptptnAmounts: amounts, paidPcb, keyedPcb,
      pcbBands: pcbBandRows, pcbReliefs: reliefRow,
    };

    const code = salaries[0]?.qualification_code ?? emp.qualification_code ?? null;
    return {
      emp,
      sheet: yearSheetEngine(source),
      source,
      customItemsByMonth,
      otherLastYear: otherInGrossForYear(items as never, year - 1),
      adjustments: source.adjustments as PayrollAdjustment[],
      loans: source.loans as EmployeeLoan[],
      dateJoined: (emp.person_id ? personOf.get(emp.person_id)?.date_joined : null) ?? null,
      postings: (emp.person_id ? postingsOf.get(emp.person_id) : null) ?? [],
      effMonth: incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override),
      qualificationLabel: code ? (rungRows.find(r => r.code === code)?.label ?? code) : null,
      // As at the end of the sheet's year: the scale is revised from time to
      // time, and a 2026 statement quotes the 2026 figure.
      qualificationAmount: baseSalaryOn(code, `${year}-12-31`, pointRows),
      ptptnClosing: balances[12],
    };
  });
}
