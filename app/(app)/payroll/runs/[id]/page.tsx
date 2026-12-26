"use client";
import { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, FileText, Banknote, Send, X, FileSpreadsheet, Download, RotateCcw, AlertTriangle, Printer, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/utils";
import { PayslipPDF } from "@/components/payroll/payslip-pdf";
import { BankExportModal, buildBankRows, generateWorkbook } from "@/components/payroll/bank-export-modal";
import { generateStatutorySummary } from "@/components/payroll/statutory-summary";
import { buildRunReview, type RunReviewInput } from "@/lib/payroll/run-review";
import { calcLine, ageAt, grossForMonth, monthDays, owedForRunMonth, thirteenthMonthItems, type CalcLine, type RateConfig, type ContributionBand } from "@/lib/payroll/calc";
import { itemsForRun, toCalcItem } from "@/lib/payroll/custom-items";
import { thirteenthMonthFor, type ThirteenthEntitlement } from "@/lib/payroll/thirteenth-month";
import { bonusPcbForYear } from "@/lib/payroll/bonus-tax";
import { scheduleFor, type RateRow } from "@/lib/payroll/statutory-year";
import type { PcbBand, PcbReliefs } from "@/lib/payroll/pcb-suggest";
import { logPayrollAudit } from "@/lib/payroll/audit";
import { dueFromBalance } from "@/lib/payroll/loan";
import { ptptnDue, type PtptnDirection, type PtptnDeduction } from "@/lib/payroll/ptptn";
import { inForceByPerson } from "@/lib/payroll/salary-in-force";
import { pcbForMonth } from "@/lib/payroll/pcb";

/**
 * A handful of names in a warning, without becoming a wall of them: three, then
 * a count. Someone scanning this needs to know who and roughly how many, and
 * the sheet below has the rest.
 */
function listNames(names: string[]): string {
  if (names.length <= 3) {
    return names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} other${names.length - 3 === 1 ? "" : "s"}`;
}

/** Only the fields the balance needs; the full row lives in the table. */
interface LoanRepaymentRow { loan_id: string; amount: number; payroll_run_id: string | null }
type PtptnRow = PtptnDirection & { employee_id: string };
import type { UserProfile, PayrollEmployee, PayrollSalary, EmployeeLoan, PayrollRun, PayrollLine, PayrollVoucher, CustomPayrollItem, PayrollEmployeeCustomItem, PayrollAdjustmentSnapshot } from "@/lib/types";

const MONTH_LABELS = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December", "13th Month"];
function num(n: number): string { return n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function fmtDay(s: string | null): string {
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "—"
    : d.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
}
function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100; }

interface ComputedRow { emp: PayrollEmployee; line: CalcLine; }

// SOCSO and EIS are both remitted to PERKESO on one payment, so they form a
// single voucher rather than two — matching how the money actually leaves.
const VOUCHER_PAYEE: Record<string, string> = {
  SALARY: "Staff Salaries", EPF: "KWSP (EPF)", PERKESO: "PERKESO (SOCSO + EIS + SKBBK)", PCB: "LHDN (PCB)",
  // Legacy kinds, kept so runs finalized before the merge still render.
  SOCSO: "PERKESO (SOCSO)", EIS: "PERKESO (EIS)",
};

export default function PayrollRunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const supabase = createClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [run, setRun] = useState<PayrollRun | null>(null);
  const [employees, setEmployees] = useState<PayrollEmployee[]>([]);
  /** person_id to directory category, which sets the EPF retirement age. */
  const [categoryByPerson, setCategoryByPerson] = useState<Record<string, string | null>>({});
  const [salByEmp, setSalByEmp] = useState<Record<string, PayrollSalary>>({});
  /**
   * Every salary row, not only the one in force for the run's month.
   *
   * A 13th month is paid on one month's pay averaged over the year, so it
   * needs the rows either side of a mid-year rise as well as December's.
   */
  const [salaryRows, setSalaryRows] = useState<PayrollSalary[]>([]);
  const [loansByEmp, setLoansByEmp] = useState<Record<string, EmployeeLoan[]>>({});
  // PTPTN directions and what has been deducted against them. LCM is not
  // the lender, so the amount comes from what PTPTN advised and what has
  // been taken since, and never exceeds that record.
  const [ptptnByEmp, setPtptnByEmp] = useState<Record<string, PtptnRow[]>>({});
  const [ptptnTaken, setPtptnTaken] = useState<PtptnDeduction[]>([]);
  const [repayments, setRepayments] = useState<LoanRepaymentRow[]>([]);
  const [rates, setRates] = useState<RateConfig | undefined>(undefined);
  const [lines, setLines] = useState<PayrollLine[]>([]);
  const [vouchers, setVouchers] = useState<PayrollVoucher[]>([]);
  const [pcb, setPcb] = useState<Record<string, number>>({});
  /** PCB keyed on the yearly sheet for this month, per employee — migration 283. */
  const [keyedPcb, setKeyedPcb] = useState<Record<string, number>>({});
  const [empCustomItems, setEmpCustomItems] = useState<Record<string, CustomPayrollItem[]>>({});
  /**
   * The same items, unfiltered and with their period columns.
   *
   * empCustomItems above is already narrowed to the month this run pays and
   * has the period columns stripped, which is right for the line and useless
   * for a year's tax base. The tax on a bonus needs all twelve months, so it
   * reads these.
   */
  const [rawCustomItems, setRawCustomItems] = useState<PayrollEmployeeCustomItem[]>([]);
  // Corrections landing in this run's month, per employee.
  const [empAdjustments, setEmpAdjustments] = useState<Record<string, PayrollAdjustmentSnapshot[]>>({});
  // Days of unpaid leave for this run's month — see migration 258. Read as
  // days so the amount follows the salary in force, exactly as the yearly
  // sheet does; the two must not disagree about the same month.
  const [unpaidDaysByEmp, setUnpaidDaysByEmp] = useState<Record<string, number>>({});
  const [bands, setBands] = useState<ContributionBand[]>([]);
  // The MTD tables, for the tax a 13th month carries. Absent means the
  // box is left empty rather than seeded from a schedule nobody keyed.
  const [pcbBands, setPcbBands] = useState<PcbBand[]>([]);
  const [pcbReliefs, setPcbReliefs] = useState<PcbReliefs | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [showFinalize, setShowFinalize] = useState(false);
  /** Which review download is in flight, so its own button says so. */
  const [reviewBusy, setReviewBusy] = useState<"pdf" | "xlsx" | null>(null);
  const [showRevert, setShowRevert] = useState(false);
  const [revertReason, setRevertReason] = useState("");
  const [showSendPayslip, setShowSendPayslip] = useState(false);
  const [showBankExport, setShowBankExport] = useState(false);
  const [storedExports, setStoredExports] = useState<{ name: string; path: string; created_at: string }[]>([]);

  async function loadUser() {
    const { data: { session } } = await supabase.auth.getSession();
    const au = session?.user; if (!au) return;
    const { data } = await supabase.from("user_roles").select("*").eq("email", au.email).single();
    if (!data) return;
    const role = data.role as UserProfile["role"];
    setUser({
      id: au.id, email: au.email ?? "", full_name: data.full_name ?? "", role, ministries: data.ministries ?? [],
      isFinanceAdmin: ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"].includes(role),
      isSignatory: ["BISHOP", "TREASURER", "SECRETARY"].includes(role), signatoryRole: role,
      isMinistryHead: role === "MINISTRY_HEAD", isGeneralManager: role === "GENERAL_MANAGER",
      isBuildingManager: role === "BUILDING_MANAGER", isTestAdmin: data.is_test_admin ?? false,
    });
  }

  const load = useCallback(async () => {
    setLoading(true);
    const { data: r } = await supabase.from("payroll_runs").select("*").eq("id", id).single();
    const runRow = r as PayrollRun;
    setRun(runRow);
    if (!runRow) { setLoading(false); return; }

    const [{ data: rateRow }, { data: bandRows }, { data: emps }, { data: sals }, { data: lns }, { data: reps },
           { data: ptptnRows }, { data: ptptnDeds }, { data: persons },
           { data: pcbBandRows }, { data: pcbReliefRow }] = await Promise.all([
      supabase.from("payroll_statutory_rates").select("*"),
      // PERKESO's schedule for the year. calcLine uses it where it covers the
      // wage and falls back to the percentage where it does not.
      supabase.from("payroll_contribution_bands").select("*").order("wage_from"),
      // This employer's people only. The table holds more than one employer's
      // staff since 194, and an unfiltered read would put all 81 LCM employees
      // into a Trustees run — a payroll paying the wrong body's staff, which
      // nothing downstream would catch.
      supabase.from("payroll_employees").select("*")
        .eq("employer_id", runRow.employer_id).order("full_name"),
      supabase.from("payroll_salary").select("*").order("effective_from", { ascending: false }),
      supabase.from("employee_loans").select("*").eq("status", "ACTIVE"),
      // What has actually been repaid — the deduction is worked out from the
      // balance, not from where the schedule says we ought to be by now.
      supabase.from("loan_repayments").select("loan_id,amount,payroll_run_id"),
      // Directed by PTPTN, collected by LCM, handed on.
      supabase.from("employee_ptptn").select("*").eq("status", "ACTIVE"),
      supabase.from("ptptn_deductions").select("ptptn_id,year,month,amount,payroll_run_id"),
      // The directory category, which sets the EPF retirement age: 70 for a
      // pastor or a parish worker, 60 for HQ staff. Read separately rather
      // than embedded, so that an empty result is an empty list and not a
      // column of silent nulls that would retire fourteen people early.
      supabase.from("people").select("id,category"),
      supabase.from("payroll_pcb_bands").select("*").eq("year", runRow.year).order("from_amount"),
      supabase.from("payroll_pcb_reliefs").select("*").eq("year", runRow.year).maybeSingle(),
    ]);
    // A run in a year nobody has keyed computes on the last keyed schedule,
    // never on flat percentages — this is the path that actually pays.
    const schedule = scheduleFor((rateRow as RateRow[]) ?? [], (bandRows as (ContributionBand & { year: number })[]) ?? [], runRow.year);
    setRates(schedule.rates);
    setBands(schedule.bands);
    setPcbBands(((pcbBandRows ?? []) as Record<string, unknown>[]).map(b => ({
      from: Number(b.from_amount), to: b.to_amount === null ? null : Number(b.to_amount),
      m: Number(b.m), ratePct: Number(b.rate_pct),
      bCat13: Number(b.b_cat_1_3), bCat2: Number(b.b_cat_2),
    })));
    setPcbReliefs(pcbReliefRow ? {
      individual: Number((pcbReliefRow as Record<string, unknown>).individual),
      spouse: Number((pcbReliefRow as Record<string, unknown>).spouse),
      perChild: Number((pcbReliefRow as Record<string, unknown>).per_child),
      perChildInCollege: Number((pcbReliefRow as Record<string, unknown>).per_child_college),
      epfCap: Number((pcbReliefRow as Record<string, unknown>).epf_cap),
      minimumWithheld: Number((pcbReliefRow as Record<string, unknown>).minimum_withheld),
    } : null);
    setEmployees((emps as PayrollEmployee[]) ?? []);
    setCategoryByPerson(Object.fromEntries(
      ((persons as { id: string; category: string | null }[]) ?? [])
        .map(r => [r.id, r.category])));

    // The salary in force for the month being paid, not simply the newest on
    // record. A rise agreed in advance belongs to the month it is dated from:
    // taking the newest row regardless would pay January's figure in December.
    setSalaryRows((sals as PayrollSalary[]) ?? []);
    setSalByEmp(inForceByPerson(
      (sals as PayrollSalary[]) ?? [], s => s.employee_id, runRow.year, runRow.month));

    const byEmp: Record<string, EmployeeLoan[]> = {};
    for (const ln of (lns as EmployeeLoan[]) ?? []) (byEmp[ln.employee_id] ??= []).push(ln);
    setLoansByEmp(byEmp);
    setRepayments((reps as LoanRepaymentRow[]) ?? []);

    const ptptnBy: Record<string, PtptnRow[]> = {};
    for (const d of (ptptnRows as PtptnRow[]) ?? []) (ptptnBy[d.employee_id] ??= []).push(d);
    setPtptnByEmp(ptptnBy);
    setPtptnTaken((ptptnDeds as PtptnDeduction[]) ?? []);

    if (runRow.status !== "DRAFT") {
      const [{ data: pl }, { data: pv }] = await Promise.all([
        supabase.from("payroll_lines").select("*").eq("run_id", id).order("employee_name"),
        supabase.from("payroll_vouchers").select("*").eq("run_id", id),
      ]);
      setLines((pl as PayrollLine[]) ?? []);
      setVouchers((pv as PayrollVoucher[]) ?? []);
    }

    // Load custom items per employee — standing items from earlier months
    // included, and for a 13th month those of December, which is the salary
    // the bonus is paid on. Both the rule and the mapping are shared with the
    // yearly sheet now: see lib/payroll/custom-items for what the copy that
    // used to live here got wrong.
    //
    // Every column, not a hand-picked list. The list left out in_gross, so an
    // item marked as part of the salary was paid outside the gross in every
    // run — no EPF on either side, no SOCSO, no EIS, undeclared for PCB —
    // while the sheet beside it showed the figure inside the gross.
    const { data: cItems } = await supabase
      .from("payroll_employee_custom_items")
      .select("*");
    const customByEmp: Record<string, CustomPayrollItem[]> = {};
    for (const item of itemsForRun(
      (cItems as PayrollEmployeeCustomItem[]) ?? [], runRow.year, runRow.month)) {
      (customByEmp[item.employee_id] ??= []).push({
        label: item.label, type: item.type, amount: Number(item.amount),
        in_gross: !!item.in_gross, in_thirteenth: !!item.in_thirteenth,
      });
    }
    setEmpCustomItems(customByEmp);
    setRawCustomItems((cItems as PayrollEmployeeCustomItem[]) ?? []);

    // Adjustments for exactly this period. Unlike custom items these never
    // recur — a correction belongs to the month it was decided for, and one
    // that repeated itself would go on recovering money already recovered.
    const { data: adjRows } = await supabase
      .from("payroll_adjustments")
      .select("employee_id, category, amount, reason")
      .eq("year", runRow.year).eq("month", runRow.month);
    const adjByEmp: Record<string, PayrollAdjustmentSnapshot[]> = {};
    for (const a of (adjRows as (PayrollAdjustmentSnapshot & { employee_id: string })[]) ?? []) {
      (adjByEmp[a.employee_id] ??= []).push({ category: a.category, amount: Number(a.amount), reason: a.reason });
    }
    setEmpAdjustments(adjByEmp);

    // What Finance keyed for this month on the yearly sheet. The run used to
    // ignore it and seed every box from the standing monthly figure, which
    // got two things wrong at once: a projection typed on the sheet never
    // reached the run that pays it, and a 13TH MONTH was seeded with the
    // ordinary monthly PCB — the one thing lib/payroll/pcb.ts says never to
    // do, since a bonus is taxed on its own footing and is not the monthly
    // deduction repeated.
    const { data: keyedPcbRows } = await supabase
      .from("payroll_sheet_pcb")
      .select("employee_id, amount")
      .eq("year", runRow.year).eq("month", runRow.month);
    const keyedBy: Record<string, number> = {};
    for (const k of (keyedPcbRows as { employee_id: string; amount: number }[]) ?? []) {
      keyedBy[k.employee_id] = Number(k.amount);
    }
    setKeyedPcb(keyedBy);

    const { data: unpaidRows } = await supabase
      .from("payroll_unpaid_leave")
      .select("employee_id, days")
      .eq("year", runRow.year).eq("month", runRow.month);
    const unpaidByEmp: Record<string, number> = {};
    for (const u of (unpaidRows as { employee_id: string; days: number }[]) ?? []) {
      unpaidByEmp[u.employee_id] = Number(u.days) || 0;
    }
    setUnpaidDaysByEmp(unpaidByEmp);

    // Stored bank exports for this run (private bucket, listed by prefix)
    const { data: exports } = await supabase.storage.from("employee-docs").list(`bank-exports/${id}`);
    setStoredExports((exports ?? [])
      .filter(f => f.name.endsWith(".xlsx"))
      .map(f => ({ name: f.name.replace(/^\d+_/, ""), path: `bank-exports/${id}/${f.name}`, created_at: f.created_at ?? "" }))
      .sort((a, b) => b.path.localeCompare(a.path)));

    setLoading(false);
  }, [supabase, id]);

  useEffect(() => { loadUser(); load(); }, [load]);

  /**
   * What the 13th-month rule needs to know about somebody: the directory
   * category sets the floor, and the dates set the months served.
   *
   * Takes the year rather than closing over `run`, because the PCB seeding
   * effect below has to call it and effects run even on a render that
   * returned early -- a const declared after those returns would not exist
   * yet, and the page would die reaching for it.
   */
  const thirteenthDueForYear = useCallback(
    (e: PayrollEmployee, runYear: number) => thirteenthMonthFor(
      {
        payrollCategory: e.person_id ? categoryByPerson[e.person_id] ?? null : null,
        is_orang_asli: e.is_orang_asli,
        date_commenced: e.date_commenced,
        resigned_date: e.resigned_date,
      },
      runYear,
      salaryRows.filter(r => r.employee_id === e.id),
    ), [categoryByPerson, salaryRows]);

  /**
   * The tax a bonus carries, by the same function the yearly sheet asks.
   *
   * A bonus is additional remuneration: the year worked out without it,
   * worked out again with it, and the difference withheld here. The sheet
   * showed that figure and the run seeded nothing, which is the same class
   * of disagreement the standing monthly figure once caused -- and the run
   * is the one that withholds.
   */
  const bonusPcbSeed = useCallback((e: PayrollEmployee, runYear: number): number => {
    const due = thirteenthDueForYear(e, runYear);
    if (!due.entitled) return 0;
    return bonusPcbForYear({
      emp: e,
      payrollCategory: e.person_id ? categoryByPerson[e.person_id] ?? null : null,
      salaryRows: salaryRows.filter(r => r.employee_id === e.id),
      year: runYear,
      bonusGross: Math.round(due.base * due.fraction * 100) / 100,
      bonusFraction: due.fraction,
      customItems: rawCustomItems.filter(i => i.employee_id === e.id),
      rates, bands, pcbBands, pcbReliefs,
    });
  }, [thirteenthDueForYear, categoryByPerson, salaryRows, rawCustomItems,
      rates, bands, pcbBands, pcbReliefs]);

  /**
   * Start each PCB box where the yearly sheet says this month stands.
   *
   * pcbForMonth is the shared rule: a figure keyed for the month wins over
   * the standing monthly figure, and for a 13th month the standing figure is
   * not used at all. Seeding straight from fixed_pcb, as this did, meant the
   * run disagreed with the sheet about the same month and taxed a bonus at
   * the monthly rate.
   *
   * No run is passed for the paid figure: a draft has withheld nothing, and
   * a finalised run does not use these boxes.
   *
   * Only fills a box that is still untouched, so a figure typed for this run
   * is never overwritten by a later load, and a keyed run does not revert on
   * a refresh.
   */
  useEffect(() => {
    if (!employees.length || !run) return;
    setPcb(prev => {
      const next = { ...prev };
      let changed = false;
      for (const e of employees) {
        if (next[e.id] !== undefined) continue;
        const seed = pcbForMonth(
          run.month, null, keyedPcb[e.id], e.fixed_pcb, null,
          run.month === 13 ? bonusPcbSeed(e, run.year) : null,
        ).amount;
        if (seed > 0) { next[e.id] = seed; changed = true; }
      }
      return changed ? next : prev;
    });
  }, [employees, keyedPcb, run, bonusPcbSeed]);


  if (loading) return <div className="max-w-5xl mx-auto px-4 py-16 text-center text-stone-400 text-sm">Loading…</div>;
  if (!run) return <div className="max-w-5xl mx-auto px-4 py-16 text-center text-stone-400 text-sm">Run not found.</div>;

  const thirteenthDueFor = (e: PayrollEmployee) => thirteenthDueForYear(e, run.year);

  const is13th = run.month === 13;
  const ageMonth = is13th ? 12 : run.month;
  const isDraft = run.status === "DRAFT";
  const canFinalize = user?.isFinanceAdmin && isDraft;
  // Every voucher already carries a PV, so there is nothing left to raise.
  const allPvsGenerated = vouchers.length > 0 && vouchers.every(v => v.pv_id);

  // Live computation for DRAFT runs.
  const computed: ComputedRow[] = isDraft ? employees
    // The leaving date decides this, not the status. A leaver is owed the
    // part of their last month they worked, and filtering on ACTIVE dropped
    // them out of the run before anybody could notice the wage was missing.
    .filter(e => owedForRunMonth(e, run.year, run.month))
    // Who is owed a 13th month at all. Orang Asli are not in the scheme,
    // ministry needs three months of service and HQ staff six before it is
    // pro-rated — see lib/payroll/thirteenth-month.ts, which the yearly sheet
    // reads too so the two cannot disagree about the same bonus.
    .filter(e => !is13th || thirteenthDueFor(e).entitled)
    .map(e => {
      const sal = salByEmp[e.id];
      if (!sal) return null;
      // Joined or left part-way through: paid for the days employed, on the
      // Employment Act's calendar-day basis.
      const days = is13th ? null : monthDays(e.date_commenced, e.resigned_date, run.year, run.month);
      // A part-year joiner's 13th month is a fraction of a month's salary. The
      // fraction is whole months on the payroll over twelve, not days: the
      // bonus is counted in months and the rest of this page is not.
      const thirteenth = is13th ? thirteenthDueFor(e).fraction : 1;
      // One month's pay averaged over the months served, not December's. The
      // two are the same figure for anybody whose salary did not move during
      // the year, and only that averaging keeps a November rise from being
      // paid thirteen times over.
      const gross = round2((is13th
        ? thirteenthDueFor(e).base
        : grossForMonth(sal, e.date_commenced, ageMonth, is13th, e.increment_month_override, days,
            { year: run.year, effectiveFrom: sal.effective_from }))
        * thirteenth);
      const epl = is13th ? 0 : (loansByEmp[e.id] ?? []).reduce((s, ln) =>
        s + dueFromBalance(ln, repayments, run.year, run.month, run.id).amount, 0);
      // This run's own rows are excluded so recalculating a draft does not
      // count what it already took against the balance it is working from.
      const ptptn = (ptptnByEmp[e.id] ?? []).reduce((s, d) =>
        s + ptptnDue(d, ptptnTaken, run.year, run.month, run.id).amount, 0);
      const line = calcLine({
        gross, age: ageAt(e.dob, run.year, ageMonth),
        month: run.month, bands,
        payrollCategory: e.person_id ? categoryByPerson[e.person_id] ?? null : null,
        isOrangAsli: e.is_orang_asli,
        voluntaryEpf: Number(e.epf_voluntary_ee_amount) || 0,
        skbbkOptedOut: e.skbbk_opted_out, epfOver60Contributing: e.epf_over60_contributing,
        epfRetireeContract: e.epf_retiree_contract,
        isForeigner: e.is_foreigner, epfForeignerElected: e.epf_foreigner_elected,
        manualPcb: pcb[e.id] || 0, eplDeduction: epl, ptptnDeduction: ptptn,
        // Unpaid days come off after the statutory figures, so they are passed
        // rather than folded into the gross. A bonus has none.
        unpaidLeave: {
          days: is13th ? 0 : (unpaidDaysByEmp[e.id] ?? 0),
          daysInMonth: new Date(run.year, run.month, 0).getDate(),
        },
        is13thMonth: is13th, rates,
        // Both flags as the calculator spells them: an item that is part of
        // the salary moves the gross before any contribution is worked out,
        // and one that earns a thirteenth payment joins the bonus.
        //
        // A 13th month pays only the items that earn one, at the fraction of
        // a month being paid — December's standing items, less those that pay
        // for an arrangement while it lasts rather than being wages.
        customItems: is13th
          ? thirteenthMonthItems((empCustomItems[e.id] ?? []).map(toCalcItem), thirteenth)
          : (empCustomItems[e.id] ?? []).map(toCalcItem),
        adjustments: empAdjustments[e.id] ?? [],
      });
      return { emp: e, line };
    }).filter((x): x is ComputedRow => x !== null) : [];

  const hasAnyCustom = isDraft
    ? computed.some(r => r.line.customAllowances > 0 || r.line.customDeductions > 0)
    : lines.some(l => ((l.custom_items as CustomPayrollItem[]) ?? []).length > 0);

  // Individual custom columns — one per unique label+type across all employees.
  // Same reasoning as the yearly sheet: the custom columns sit between EPL and
  // Net, so every index after them moves when one is added.
  const runCustomCols: { label: string; type: "allowance" | "deduction" }[] = [];
  const _rccSeen = new Set<string>();
  const _allCItems: CustomPayrollItem[] = [
    ...computed.flatMap(({ line }) => line.customItems as CustomPayrollItem[]),
    ...lines.flatMap(l => (l.custom_items as CustomPayrollItem[]) ?? []),
  ];
  for (const item of _allCItems) {
    const k = `${item.label}|${item.type}`;
    if (!_rccSeen.has(k)) { _rccSeen.add(k); runCustomCols.push({ label: item.label, type: item.type }); }
  }

  const runCategoryStarts = (() => {
    const fixed = [2, 3, 4, 6, 9, 11];   // Gross, PCB, EPF, SOCSO, EIS, EPL
    const firstCustom = 12;
    const custom = runCustomCols.map((_, i) => firstCustom + i);
    const net = firstCustom + runCustomCols.length;
    return [...fixed, ...custom, net];
  })();
  const runGridCss =
    `.runsheet tbody tr > *:is(${runCategoryStarts.map(n => `:nth-child(${n})`).join(",")})`
    + `{border-left:2px solid #a8a29e}`;

  // Data rows for Send Payslip modal.
  const payslipRows = isDraft
    ? computed.map(({ emp, line }) => ({
        emp, salary: salByEmp[emp.id] ?? null,
        thirteenth: is13th ? thirteenthDueFor(emp) : null,
        gross: line.gross, pcbVal: pcb[emp.id] || 0,
        epfEe: line.epf.ee, epfEr: line.epf.er,
        socsoEe: line.socso.ee, socsoEr: line.socso.er,
        eisEe: line.eis.ee, eisEr: line.eis.er, skbbk: line.skbbk,
        eplDeduction: line.eplDeduction, ptptnDeduction: line.ptptnDeduction,
        unpaidLeave: line.unpaidLeave, net: line.net,
        customItems: (line.customItems as CustomPayrollItem[]),
        adjustments: line.adjustments,
      }))
    : lines.map(l => {
        const emp = employees.find(e => e.id === l.employee_id);
        if (!emp) return null;
        return {
          emp, salary: salByEmp[emp.id] ?? null,
          thirteenth: is13th ? thirteenthDueFor(emp) : null,
          gross: Number(l.gross), pcbVal: Number(l.pcb),
          epfEe: Number(l.epf_ee), epfEr: Number(l.epf_er),
          socsoEe: Number(l.socso_ee), socsoEr: Number(l.socso_er),
          eisEe: Number(l.eis_ee), eisEr: Number(l.eis_er), skbbk: Number(l.skbbk ?? 0),
          eplDeduction: Number(l.epl), ptptnDeduction: Number(l.ptptn ?? 0),
          // From the line, not from today's unpaid-leave rows: an issued
          // payslip keeps saying what it said when it was issued.
          unpaidLeave: { days: Number(l.unpaid_days ?? 0), amount: Number(l.unpaid_amount ?? 0) },
          net: Number(l.net),
          customItems: (l.custom_items as CustomPayrollItem[]) ?? [],
          // The snapshot, not today's adjustment rows: an issued payslip must
          // keep saying what it said when it was issued.
          adjustments: (l.adjustments as PayrollAdjustmentSnapshot[]) ?? [],
        };
      }).filter((x): x is NonNullable<typeof x> => x !== null);

  /**
   * What is worth a second look before the figures are locked.
   *
   * Neither of these blocks the run — the operator knows things the record
   * does not, and a payroll that cannot be run on the last working day of the
   * month is a worse problem than either of them. They are stated plainly and
   * the button still says Finalize.
   *
   * Missing date of birth: ageAt() returns 0 for a null dob, and age zero reads
   * as under-60 — so someone over 60 with no recorded birthday is given the
   * under-60 EPF rates and has the employee SOCSO share deducted, both wrong,
   * neither visible.
   *
   * Missing PCB: it is keyed by hand, so a blank field and a genuine nil are
   * the same value. Forgetting it overstates net pay and under-remits to LHDN,
   * and the first anyone hears of it is the return.
   */
  /**
   * Who a 13th-month run does not pay, and why.
   *
   * The run filters them out before it computes anything, so without this they
   * would simply not appear — and a bonus run that quietly omits nine people is
   * indistinguishable from one that paid everybody. Stated here instead, with
   * the rule that excluded each of them.
   */
  const notPaid13th = is13th
    ? employees
        .filter(e => owedForRunMonth(e, run.year, run.month))
        .map(e => ({ emp: e, due: thirteenthDueFor(e) }))
        .filter(({ due }) => !due.entitled)
    : [];
  /** Those paid part of one — worth seeing before the run is finalized. */
  const partial13th = is13th
    ? computed
        .map(({ emp }) => ({ emp, due: thirteenthDueFor(emp) }))
        .filter(({ due }) => due.fraction > 0 && due.fraction < 1)
    : [];

  const missingDob = computed.filter(({ emp }) => !emp.dob).map(({ emp }) => emp.full_name);
  const missingPcb = is13th
    ? []
    : computed.filter(({ line }) => !line.pcb).map(({ emp }) => emp.full_name);

  // Totals (from computed for draft, persisted lines otherwise).
  /**
   * The run as a document: one normalisation, two exports.
   *
   * Built here rather than inside either export, because a PDF and a
   * spreadsheet produced separately from the same run will one day disagree
   * and both readers will be in the same meeting. It also carries the
   * reconciliation — gross less deductions comes to net, per row — which is
   * the only thing that makes a review sheet worth signing.
   *
   * PCB is the line's own figure, not the one keyed in the box: a correction
   * can move it, and the net below it already follows the corrected figure.
   */
  const reviewInput: RunReviewInput[] = isDraft
    ? computed.map(({ emp, line }) => ({
        name: emp.full_name, empNo: emp.emp_no ?? "",
        gross: line.gross, pcb: line.pcb,
        epfEe: line.epf.ee, epfEr: line.epf.er,
        socsoEe: line.socso.ee, socsoEr: line.socso.er, skbbk: line.skbbk,
        eisEe: line.eis.ee, eisEr: line.eis.er,
        epl: line.eplDeduction, ptptn: line.ptptnDeduction,
        unpaid: line.unpaidLeave?.amount ?? 0,
        customItems: line.customItems,
        netAdjustment: line.netAdjustment,
        net: line.net, totalLcm: line.totalLcmPayment,
      }))
    : lines.map(l => ({
        name: l.employee_name,
        empNo: employees.find(e => e.id === l.employee_id)?.emp_no ?? "",
        gross: Number(l.gross), pcb: Number(l.pcb),
        epfEe: Number(l.epf_ee), epfEr: Number(l.epf_er),
        socsoEe: Number(l.socso_ee), socsoEr: Number(l.socso_er), skbbk: Number(l.skbbk ?? 0),
        eisEe: Number(l.eis_ee), eisEr: Number(l.eis_er),
        epl: Number(l.epl), ptptn: Number(l.ptptn ?? 0),
        unpaid: Number(l.unpaid_amount ?? 0),
        customItems: (l.custom_items as CustomPayrollItem[]) ?? [],
        netAdjustment: ((l.adjustments as PayrollAdjustmentSnapshot[]) ?? [])
          .filter(a => a.category === "NET").reduce((t, a) => t + Number(a.amount), 0),
        net: Number(l.net), totalLcm: Number(l.total_lcm),
      }));

  const sumDraft = (pick: (l: CalcLine) => number) => computed.reduce((s, r) => s + pick(r.line), 0);
  const sumLines = (pick: (l: PayrollLine) => number) => lines.reduce((s, l) => s + Number(pick(l)), 0);

  /** Hand the browser a blob under a name somebody can file. */
  function saveBlob(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = fileName; a.click();
    URL.revokeObjectURL(url);
  }

  const reviewFileStem = () =>
    `Payroll_${MONTH_LABELS[run?.month ?? 0]?.replace(/\s+/g, "") ?? ""}_${run?.year ?? ""}`
    + `_${run?.status === "DRAFT" ? "DRAFT" : "FINAL"}`;

  async function downloadReview(kind: "pdf" | "xlsx") {
    if (!run) return;
    setReviewBusy(kind);
    try {
      const review = buildRunReview(reviewInput, {
        periodLabel: `${MONTH_LABELS[run.month]} ${run.year}`,
        status: run.status,
      });
      if (kind === "xlsx") {
        const { generateRunReviewWorkbook } = await import("@/components/payroll/run-review-xlsx");
        saveBlob(await generateRunReviewWorkbook(review), `${reviewFileStem()}_Review.xlsx`);
      } else {
        // Both loaded on demand: @react-pdf is large, and most visits to this
        // page never print anything.
        const [{ pdf }, { RunReviewPDF }] = await Promise.all([
          import("@react-pdf/renderer"),
          import("@/components/payroll/run-review-pdf"),
        ]);
        saveBlob(await pdf(<RunReviewPDF review={review} />).toBlob(),
          `${reviewFileStem()}_Review.pdf`);
      }
      await logPayrollAudit(supabase, {
        action: "RUN_REVIEWED",
        entity: `${MONTH_LABELS[run.month]} ${run.year}`,
        detail: `Review ${kind.toUpperCase()} downloaded — ${reviewInput.length} employees, `
          + `net RM ${num(reviewInput.reduce((t, r) => t + r.net, 0))}`
          + (run.status === "DRAFT" ? ", draft" : ", finalised"),
      });
    } catch (e) {
      setToast(e instanceof Error ? e.message : "Could not produce the review");
    } finally {
      setReviewBusy(null);
    }
  }

  async function finalize() {
    if (!user || !run) return;
    setShowFinalize(false);
    setBusy(true);
    try {
      // The figures are computed here — that is where the rates, the increment
      // timing and the manual PCB live — but the writing is one call.
      //
      // It used to be four: delete the old vouchers, lines and repayments, then
      // insert each set, with no transaction around them. A closed tab or one
      // failed insert between the delete and the insert left the month's
      // payroll existing nowhere. finalize_payroll_run() does the same work
      // inside a single transaction, so everything lands or nothing does.
      const lineRows = computed.map(({ emp, line }) => ({
        employee_id: emp.id, employee_name: emp.full_name,
        gross: line.gross, pcb: line.pcb,
        epf_ee: line.epf.ee, epf_er: line.epf.er,
        socso_ee: line.socso.ee, socso_er: line.socso.er,
        skbbk: line.skbbk,
        eis_ee: line.eis.ee, eis_er: line.eis.er,
        epl: line.eplDeduction, ptptn: line.ptptnDeduction,
        unpaid_days: line.unpaidLeave.days, unpaid_amount: line.unpaidLeave.amount,
        net: line.net, total_lcm: line.totalLcmPayment,
        custom_items: line.customItems,
        // Snapshotted with the rest. The figures above are already corrected;
        // this is what lets a payslip issued today still say why, after the
        // adjustment row behind it has been edited or removed.
        adjustments: line.adjustments,
      }));

      const tNet = sumDraft(l => l.net);
      const tEpf = sumDraft(l => l.epf.total);
      const tSocso = sumDraft(l => l.socso.total);
      const tEis = sumDraft(l => l.eis.total);
      // SKBBK is remitted to PERKESO with the rest, so it belongs in that
      // voucher. Left out, the payment to PERKESO is short by exactly what was
      // deducted from the employees for it.
      const tSkbbk = sumDraft(l => l.skbbk);
      const tPcb = sumDraft(l => l.pcb);
      const tEr = sumDraft(l => l.totalContrib.er);
      const tGross = sumDraft(l => l.gross);
      // SOCSO and EIS go to PERKESO on a single remittance, so they are one
      // voucher — the summary attached to it breaks the two apart.
      const voucherRows = ([
        ["SALARY", tNet], ["EPF", tEpf], ["PERKESO", tSocso + tEis + tSkbbk], ["PCB", tPcb],
      ] as const).filter(([, amt]) => amt > 0).map(([kind, amt]) => ({
        kind, payee: VOUCHER_PAYEE[kind], total_amount: amt,
      }));

      // Loan repayments, skipped for the 13th month.
      const repaymentRows = is13th ? [] : computed.flatMap(({ emp }) =>
        (loansByEmp[emp.id] ?? []).flatMap(ln => {
          const due = dueFromBalance(ln, repayments, run.year, run.month, run.id);
          return due.amount > 0
            ? [{ loan_id: ln.id, year: run.year, month: run.month,
                 amount: due.amount, balance_after: due.balanceAfter }]
            : [];
        }));

      // PTPTN taken this month. Written by the same call that writes the
      // lines: money shown as withheld on a payslip and not recorded as taken
      // is the one outcome worth a transaction.
      const ptptnRowsOut = is13th ? [] : computed.flatMap(({ emp }) =>
        (ptptnByEmp[emp.id] ?? []).flatMap(d => {
          const due = ptptnDue(d, ptptnTaken, run.year, run.month, run.id);
          return due.amount > 0
            ? [{ ptptn_id: d.id, year: run.year, month: run.month,
                 amount: due.amount, balance_after: due.balanceAfter }]
            : [];
        }));

      const { error } = await supabase.rpc("finalize_payroll_run", {
        p_run_id: run.id,
        p_lines: lineRows,
        p_vouchers: voucherRows,
        p_repayments: repaymentRows,
        p_ptptn: ptptnRowsOut,
        p_totals: {
          total_gross: tGross, total_net: tNet,
          total_employer: tEr, total_lcm: tGross + tEr,
        },
      });
      if (error) throw new Error(error.message);

      await logPayrollAudit(supabase, {
        action: "RUN_FINALIZED", entity: `${MONTH_LABELS[run.month]} ${run.year}`,
        detail: `${computed.length} employees · gross RM ${num(tGross)} · net RM ${num(tNet)}`,
      });
      setToast("Run finalized — vouchers generated");
      setTimeout(() => setToast(""), 3000);
      load();
    } catch (e: unknown) {
      setToast(e instanceof Error ? e.message : "Finalize failed");
    } finally { setBusy(false); }
  }

  async function downloadExport(path: string, name: string) {
    const { data, error } = await supabase.storage.from("employee-docs").createSignedUrl(path, 600, { download: name });
    if (error || !data?.signedUrl) { setToast(error?.message ?? "Could not open export"); return; }
    window.open(data.signedUrl, "_blank");
  }

  /**
   * Uploads a generated document to the PV attachment bucket and returns its
   * public URL. Returns null rather than throwing: a missing payslip should
   * not stop the vouchers being raised, and the failure surfaces in the toast.
   */
  async function uploadAttachment(blob: Blob, fileName: string): Promise<string | null> {
    const path = `payroll/${run?.id}/${Date.now()}_${fileName}`;
    const { error } = await supabase.storage.from("pv-attachments").upload(path, blob, {
      contentType: blob.type || "application/octet-stream", upsert: true,
    });
    if (error) { console.warn("Attachment upload failed", fileName, error.message); return null; }
    const { data } = supabase.storage.from("pv-attachments").getPublicUrl(path);
    return data.publicUrl ?? null;
  }

  /**
   * Raises a real payment voucher for each payroll voucher, so payroll goes
   * through the same approval chain as every other payment rather than being
   * marked paid inside payroll alone.
   */
  async function generatePVs() {
    if (!run) return;
    const pending = vouchers.filter(v => !v.pv_id);
    if (!pending.length) { setToast("Payment vouchers already raised for this run"); setTimeout(() => setToast(""), 3000); return; }
    setBusy(true);
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      const session = (await supabase.auth.getSession()).data.session;
      // Dated to the payroll month, not today, so a run raised late still
      // reports in the month it belongs to.
      const pvDate = new Date(run.year, (run.month === 13 ? 12 : run.month) - 1, 1).toISOString().slice(0, 10);
      const label = `${MONTH_LABELS[run.month]} ${run.year}`;
      const errors: string[] = [];

      // Supporting documents, built once and shared across the voucher set.
      // Approvers should not have to take a lump sum on trust: the salary
      // voucher carries every payslip plus the exact bank file that will be
      // uploaded, and each statutory voucher carries the breakdown behind it.
      setToast("Preparing supporting documents…");
      const empById = Object.fromEntries(employees.map(e => [e.id, e]));
      const bankRows = buildBankRows(lines, empById);
      const bankBlob = await generateWorkbook(bankRows.filter(r => r.problems.length === 0));
      const bankUrl = await uploadAttachment(bankBlob, `ECP_Bank_File_${label.replace(/\s+/g, "_")}.xlsx`);

      const payslipUrls: string[] = [];
      const { pdf } = await import("@react-pdf/renderer");
      for (const row of payslipRows) {
        const blob = await pdf(
          <PayslipPDF
            emp={row.emp} monthLabel={MONTH_LABELS[run.month]} year={run.year}
            salary={row.salary} thirteenth={is13th ? thirteenthDueFor(row.emp) : null}
            gross={row.gross} pcbVal={row.pcbVal}
            epfEe={row.epfEe} epfEr={row.epfEr}
            socsoEe={row.socsoEe} socsoEr={row.socsoEr} skbbk={row.skbbk} adjustments={row.adjustments}
            month={run.month} is13thMonth={run.month === 13}
            eisEe={row.eisEe} eisEr={row.eisEr}
            eplDeduction={row.eplDeduction} ptptnDeduction={row.ptptnDeduction}
            unpaidLeave={row.unpaidLeave} net={row.net}
            customItems={row.customItems}
          />
        ).toBlob();
        const url = await uploadAttachment(blob, `Payslip_${row.emp.full_name.replace(/\s+/g, "_")}_${label.replace(/\s+/g, "_")}.pdf`);
        if (url) payslipUrls.push(url);
      }

      // One summary per statutory body, keyed to the voucher kind it belongs to.
      const summaryUrls: Partial<Record<string, string>> = {};
      for (const body of ["EPF", "PERKESO", "PCB"] as const) {
        if (!pending.some(v => v.kind === body)) continue;
        const blob = await generateStatutorySummary({ body, periodLabel: label, lines, empById });
        const url = await uploadAttachment(blob, `${body}_Summary_${label.replace(/\s+/g, "_")}.xlsx`);
        if (url) summaryUrls[body] = url;
      }

      for (const v of pending) {
        try {
          const purpose = `Payroll ${label} — ${v.payee}`;
          // Salary gets the payslips; a statutory voucher gets its own
          // breakdown. Both get the bank file, since that is the instrument
          // the payment actually goes out on.
          const attachments = [
            ...(v.kind === "SALARY" ? payslipUrls : []),
            ...(summaryUrls[v.kind] ? [summaryUrls[v.kind] as string] : []),
            ...(bankUrl ? [bankUrl] : []),
          ];
          const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/submit-pv`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
            body: JSON.stringify({
              applicant_email: authUser?.email, applicant_name: authUser?.email,
              payee_name: v.payee, purpose, amount: Number(v.total_amount),
              ministry: "Head Quarters (HQ)", dept: "Payroll",
              payment_type: "GENERAL", pvDate,
              line_items: [{ date: pvDate, description: purpose, amount: Number(v.total_amount) }],
              sig_applicant_name: authUser?.email, sig_applicant_confirm: true,
              pv_type: "LCM",
              attachment_urls: attachments,
            }),
          });
          const result = await res.json();
          if (!res.ok) throw new Error(result.error ?? "Failed");
          const { data: pvRow } = await supabase.from("pvs").select("id,status").eq("pv_no", result.pv_no).single();
          await supabase.from("payroll_vouchers").update({
            pv_id: pvRow?.id ?? null, pv_no: result.pv_no, pv_status: pvRow?.status ?? "PENDING",
            generated_at: new Date().toISOString(), generated_by: authUser?.email ?? "",
          }).eq("id", v.id);
        } catch (err: unknown) {
          errors.push(`${v.payee}: ${err instanceof Error ? err.message : "failed"}`);
        }
      }

      await supabase.from("payroll_runs").update({
        pvs_generated_at: new Date().toISOString(),
        pvs_generated_by: authUser?.email ?? "",
      }).eq("id", run.id);

      await logPayrollAudit(supabase, {
        action: "PVS_GENERATED", entity: label,
        detail: `${pending.length - errors.length} payment voucher(s) raised for approval`,
      });
      // The GM and Bishop approve these, and payroll is the month's largest
      // payment — they should hear it has been run rather than find it in a
      // queue.
      const raised = pending.length - errors.length;
      if (raised > 0) {
        const total = vouchers.reduce((sum, v) => sum + Number(v.total_amount ?? 0), 0);
        fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/notify-roles`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
          body: JSON.stringify({
            roles: ["GENERAL_MANAGER", "BISHOP", "TREASURER"],
            type: "PAYROLL_PVS_RAISED",
            urgent: true,
            title: `Payroll confirmed — ${label}`,
            body: `${raised} payment voucher${raised === 1 ? "" : "s"} raised for ${label}`,
            detail: [
              `Total ${total.toLocaleString("en-MY", { style: "currency", currency: "MYR" })}, covering salaries and the statutory payments.`,
              "They are waiting for your approval.",
            ],
            url: "/signatory",
          }),
        }).catch(() => {});
      }

      setToast(errors.length
        ? `${pending.length - errors.length} raised, ${errors.length} failed — ${errors[0]}`
        : `${pending.length} payment voucher${pending.length === 1 ? "" : "s"} raised for approval`);
      setTimeout(() => setToast(""), 4000);
      load();
    } finally { setBusy(false); }
  }

  /**
   * Puts a finalized run back to draft and cancels any PVs it raised —
   * including ones already with the GM or the signatories, since they would
   * otherwise sit mid-approval against figures that no longer stand.
   */
  async function revertRun(reason: string) {
    if (!run) return;
    setBusy(true);
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser();
      const session = (await supabase.auth.getSession()).data.session;
      const linked = vouchers.filter(v => v.pv_id);
      const cancelled: string[] = [];
      const failed: string[] = [];

      for (const v of linked) {
        const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/admin-action`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
          body: JSON.stringify({
            pv_id: v.pv_id, action: "CANCEL",
            remarks: `Payroll run ${MONTH_LABELS[run.month]} ${run.year} reverted${reason ? `: ${reason}` : ""}`,
          }),
        });
        const result = await res.json();
        if (res.ok) cancelled.push(v.pv_no ?? "");
        // A paid PV cannot be cancelled — that is money already out, and the
        // run must not pretend otherwise.
        else failed.push(`${v.payee}: ${result.error ?? "could not cancel"}`);
      }

      if (failed.length) {
        setToast(`Cannot revert — ${failed[0]}`);
        setTimeout(() => setToast(""), 5000);
        return;
      }

      // Remove the finalized snapshot entirely rather than just unlinking it.
      // A draft run recomputes its sheet live, so leaving the old lines and
      // vouchers behind only meant the next finalize appended a second set.
      await supabase.from("payroll_vouchers").delete().eq("run_id", run.id);
      await supabase.from("payroll_lines").delete().eq("run_id", run.id);
      await supabase.from("loan_repayments").delete().eq("payroll_run_id", run.id);
      await supabase.from("ptptn_deductions").delete().eq("payroll_run_id", run.id);

      await supabase.from("payroll_runs").update({
        status: "DRAFT", finalized_at: null,
        pvs_generated_at: null, pvs_generated_by: null,
        reverted_at: new Date().toISOString(), reverted_by: authUser?.email ?? "",
        revert_reason: reason || null,
      }).eq("id", run.id);

      await logPayrollAudit(supabase, {
        action: "RUN_REVERTED", entity: `${MONTH_LABELS[run.month]} ${run.year}`,
        detail: `Run returned to draft${cancelled.length ? `; cancelled ${cancelled.length} PV(s): ${cancelled.join(", ")}` : ""}${reason ? ` — ${reason}` : ""}`,
      });

      setShowRevert(false);
      setRevertReason("");
      setToast(cancelled.length
        ? `Run reverted to draft — ${cancelled.length} PV${cancelled.length === 1 ? "" : "s"} cancelled`
        : "Run reverted to draft");
      setTimeout(() => setToast(""), 4000);
      load();
    } finally { setBusy(false); }
  }

  async function markVoucherPaid(v: PayrollVoucher) {
    await supabase.from("payroll_vouchers").update({ status: "PAID", paid_at: new Date().toISOString() }).eq("id", v.id);
    const remaining = vouchers.filter(x => x.id !== v.id && x.status !== "PAID").length;
    if (remaining === 0) await supabase.from("payroll_runs").update({ status: "PAID" }).eq("id", run!.id);
    await logPayrollAudit(supabase, {
      action: "VOUCHER_PAID", entity: `${MONTH_LABELS[run!.month]} ${run!.year}`,
      detail: `${v.kind} voucher (${v.payee}) marked paid — RM ${num(Number(v.total_amount))}`,
    });
    load();
  }

  const rowCount = isDraft ? computed.length : lines.length;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      <Link href="/payroll/runs" className="inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-700">
        <ArrowLeft size={15} /> Back to Runs
      </Link>

      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-stone-800">{MONTH_LABELS[run.month]} {run.year}</h1>
          <p className="text-sm text-stone-500 mt-0.5">
            {rowCount} employee{rowCount !== 1 ? "s" : ""} · status <span className="font-semibold">{run.status}</span>
            {is13th && " · 13th month (EPF + PCB only; Orang Asli excluded)"}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Once finalized, raise the real payment vouchers so payroll goes
              through the GM and the signatories like any other payment. */}
          {!isDraft && user?.isFinanceAdmin && vouchers.length > 0 && !allPvsGenerated && (
            <button onClick={generatePVs} disabled={busy}
              className="flex items-center gap-1.5 bg-[#4a6da7] text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-[#3d5c8f] disabled:opacity-50">
              <FileText size={15} /> {busy ? "Generating…" : "Generate PV"}
            </button>
          )}
          {!isDraft && user?.isFinanceAdmin && (
            <button onClick={() => { setRevertReason(""); setShowRevert(true); }} disabled={busy}
              className="flex items-center gap-1.5 border border-amber-400 text-amber-700 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-amber-50 disabled:opacity-50">
              <RotateCcw size={15} /> Revert to Draft
            </button>
          )}
          {/* Before anything is confirmed, and after. A finalised run is
              reviewed too — by whoever reconciles it next month. */}
          {rowCount > 0 && (
            <>
              <button onClick={() => downloadReview("pdf")} disabled={reviewBusy !== null}
                title="One line per employee, totals, and a place to sign. For printing and vetting."
                className="flex items-center gap-1.5 border border-stone-300 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-stone-50 disabled:opacity-50">
                {reviewBusy === "pdf" ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
                {reviewBusy === "pdf" ? "Preparing…" : "Review PDF"}
              </button>
              <button onClick={() => downloadReview("xlsx")} disabled={reviewBusy !== null}
                title="The same figures with the employer contributions and the cost per employee, to sort and total."
                className="flex items-center gap-1.5 border border-stone-300 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-stone-50 disabled:opacity-50">
                {reviewBusy === "xlsx" ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                {reviewBusy === "xlsx" ? "Preparing…" : "Review Excel"}
              </button>
            </>
          )}
          {rowCount > 0 && (
            <button onClick={() => setShowSendPayslip(true)}
              className="flex items-center gap-1.5 border border-green-600 text-green-700 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-green-50">
              <Send size={15} /> Send Payslips
            </button>
          )}
          {!isDraft && user?.isFinanceAdmin && lines.length > 0 && (
            <button onClick={() => setShowBankExport(true)}
              className="flex items-center gap-1.5 border border-[#4a6da7] text-[#4a6da7] px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50">
              <FileSpreadsheet size={15} /> Export Bank File
            </button>
          )}
          {canFinalize && (
            <button onClick={() => setShowFinalize(true)} disabled={busy || rowCount === 0}
              className="flex items-center gap-1.5 bg-[#4a6da7] text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-[#3d5c8f] disabled:opacity-50">
              <CheckCircle2 size={16} /> {busy ? "Finalizing…" : "Finalize & Generate Vouchers"}
            </button>
          )}
        </div>
      </div>

      {toast && <div className="text-sm text-white bg-green-600 rounded-lg px-3 py-2">{toast}</div>}

      {isDraft && <p className="text-[11px] text-stone-400">Enter PCB per employee, then finalize. EPF/SOCSO/EIS are auto-calculated; EPL pulls from active loans. Custom allowances/deductions are added per employee on their payroll page.</p>}

      {/* Summary stat cards */}
      {rowCount > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {([
            ["Employees", String(rowCount), ""],
            ["Gross", num(isDraft ? sumDraft(l => l.gross) : sumLines(l => l.gross)), "RM"],
            // From the same definition the review document uses. It listed
            // PCB, EPF, SOCSO, SKBBK, EIS and EPL and stopped there — leaving
            // out PTPTN, unpaid leave and custom deductions — so the tile and
            // the Net beside it did not reconcile, and the printed sheet
            // underneath would have disagreed with the tile above it.
            ["Deductions", num(buildRunReview(reviewInput, { periodLabel: "", status: run?.status ?? "" }).totals.deductions), "RM"],
            ["Net pay", num(isDraft ? sumDraft(l => l.net) : sumLines(l => l.net)), "RM"],
            ["Total LCM cost", num(isDraft ? sumDraft(l => l.totalLcmPayment) : sumLines(l => l.total_lcm)), "RM"],
          ] as const).map(([label, value, prefix]) => (
            <div key={label} className="bg-white border border-stone-200 rounded-2xl px-4 py-3">
              <div className="text-[11px] font-semibold text-stone-400">{label}</div>
              <div className={`text-base font-bold font-mono mt-0.5 ${label === "Net pay" || label === "Total LCM cost" ? "text-[#4a6da7]" : "text-stone-700"}`}>
                {prefix ? `${prefix} ` : ""}{value}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Lines table */}
      <div className="bg-white border border-stone-200 rounded-2xl p-4 overflow-x-auto">
        {/* Read alongside the yearly sheet, so grouped and ruled the same way.
            The two showed the same figures in a different column order until
            now — SKBBK after SOCSO ER here, between EE and ER there — which is
            the kind of difference that gets noticed halfway through checking a
            number against the other screen. */}
        <style>{runGridCss}</style>
        <table className="runsheet w-full text-[11px] border-collapse" style={{ minWidth: 1000 }}>
          <thead>
            <tr className="bg-stone-100 text-stone-600">
              <th rowSpan={2} className="border border-stone-200 px-1.5 py-1 text-left align-bottom">Employee</th>
              <th rowSpan={2} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right align-bottom">Gross</th>
              <th rowSpan={2} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right align-bottom">PCB</th>
              <th colSpan={2} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#4a6da7]">EPF</th>
              <th colSpan={3} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#4a6da7]">SOCSO</th>
              <th colSpan={2} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#4a6da7]">EIS</th>
              <th rowSpan={2} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right align-bottom">EPL</th>
              {runCustomCols.map(col => (
                <th key={`${col.label}|${col.type}`} rowSpan={2}
                  className={`border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right align-bottom max-w-[70px] ${col.type === "allowance" ? "text-green-700" : "text-red-600"}`}>
                  <div className="truncate text-[9px] leading-tight">{col.label}</div>
                  <div className="text-[8px] font-normal opacity-60">{col.type === "allowance" ? "+allow" : "−ded"}</div>
                </th>
              ))}
              <th rowSpan={2} className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right font-bold align-bottom">Net</th>
            </tr>
            <tr className="bg-stone-100 text-stone-600">
              <th className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right text-[10px] font-semibold">EE</th>
              <th className="border border-stone-200 px-1.5 py-1 text-right text-[10px] font-semibold">ER</th>
              <th className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right text-[10px] font-semibold">EE</th>
              <th className="border border-stone-200 px-1.5 py-1 text-right text-[10px] font-semibold !bg-amber-50 text-amber-800"
                  title="SKBBK (Lindung 24) — employee only, on top of their SOCSO contribution">SKBBK</th>
              <th className="border border-stone-200 px-1.5 py-1 text-right text-[10px] font-semibold">ER</th>
              <th className="border border-stone-200 border-l-2 border-l-stone-400 px-1.5 py-1 text-right text-[10px] font-semibold">EE</th>
              <th className="border border-stone-200 px-1.5 py-1 text-right text-[10px] font-semibold">ER</th>
            </tr>
          </thead>
          <tbody>
            {isDraft ? computed.map(({ emp, line }) => (
              <tr key={emp.id} className="hover:bg-stone-50">
                {/* A leaver is in this run for the days they worked, so the
                    gross beside their name is short on purpose. Said here,
                    because a figure that is lower than last month's and
                    carries no reason is the one somebody queries. */}
                <td className="border border-stone-200 px-1.5 py-1 font-medium text-stone-700">
                  {emp.full_name}
                  {emp.status === "RESIGNED" && (() => {
                    const d = monthDays(emp.date_commenced, emp.resigned_date, run.year, is13th ? 12 : run.month);
                    const partial = !is13th && d.daysPaid < d.daysInMonth;
                    return (
                      <span
                        title={`Left ${fmtDay(emp.resigned_date)}`
                          + (is13th ? " — the bonus is pro-rated to the months served"
                                    : ` — paid ${d.daysPaid} of ${d.daysInMonth} days`)}
                        className="ml-1 whitespace-nowrap rounded bg-amber-100 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-amber-800">
                        left{partial ? ` · ${d.daysPaid}/${d.daysInMonth} days` : ""}
                      </span>
                    );
                  })()}
                </td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.gross)}</td>
                <td className="border border-stone-200 px-0.5 py-0.5 text-right">
                  <input type="number" value={pcb[emp.id] || ""} onChange={e => setPcb(p => ({ ...p, [emp.id]: parseFloat(e.target.value) || 0 }))}
                    className="w-16 text-right font-mono px-1 py-0.5 rounded border border-transparent hover:border-stone-200 focus:border-[#2f5b9c] outline-none bg-transparent" placeholder="0.00" />
                </td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.epf.ee)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.epf.er)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.socso.ee)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.skbbk)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.socso.er)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.eis.ee)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(line.eis.er)}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono text-stone-500">{num(line.eplDeduction)}</td>
                {runCustomCols.map(col => {
                  const amt = (line.customItems as CustomPayrollItem[]).find(i => i.label === col.label && i.type === col.type)?.amount ?? 0;
                  return (
                    <td key={`${col.label}|${col.type}`}
                      className={`border border-stone-200 px-1.5 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50" : "bg-red-50"}`}>
                      {amt !== 0
                        ? <span className={col.type === "allowance" ? "text-green-600 text-[10px]" : "text-red-500 text-[10px]"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                        : <span className="text-stone-200 text-[10px]">—</span>}
                    </td>
                  );
                })}
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono font-semibold">{num(line.net)}</td>
              </tr>
            )) : lines.map(l => {
              const lCustomItems = (l.custom_items as CustomPayrollItem[]) ?? [];
              const lAllowances = lCustomItems.filter(i => i.type === "allowance").reduce((s, i) => s + Number(i.amount), 0);
              const lDeductions = lCustomItems.filter(i => i.type === "deduction").reduce((s, i) => s + Number(i.amount), 0);
              return (
              <tr key={l.id} className="hover:bg-stone-50">
                <td className="border border-stone-200 px-1.5 py-1 font-medium text-stone-700">{l.employee_name}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.gross))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.pcb))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.epf_ee))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.epf_er))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.socso_ee))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.skbbk ?? 0))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.socso_er))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.eis_ee))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(Number(l.eis_er))}</td>
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono text-stone-500">{num(Number(l.epl))}</td>
                {runCustomCols.map(col => {
                  const amt = lCustomItems.find(i => i.label === col.label && i.type === col.type)?.amount ?? 0;
                  return (
                    <td key={`${col.label}|${col.type}`}
                      className={`border border-stone-200 px-1.5 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50" : "bg-red-50"}`}>
                      {amt !== 0
                        ? <span className={col.type === "allowance" ? "text-green-600 text-[10px]" : "text-red-500 text-[10px]"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                        : <span className="text-stone-200 text-[10px]">—</span>}
                    </td>
                  );
                })}
                <td className="border border-stone-200 px-1.5 py-1 text-right font-mono font-semibold">{num(Number(l.net))}</td>
              </tr>
              );
            })}
            <tr className="bg-[#4a6da7]/10 font-bold text-[#4a6da7]">
              <td className="border border-stone-200 px-1.5 py-1">TOTAL</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.gross) : sumLines(l => l.gross))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.pcb) : sumLines(l => l.pcb))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.epf.ee) : sumLines(l => l.epf_ee))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.epf.er) : sumLines(l => l.epf_er))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.socso.ee) : sumLines(l => l.socso_ee))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.skbbk) : sumLines(l => l.skbbk ?? 0))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.socso.er) : sumLines(l => l.socso_er))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.eis.ee) : sumLines(l => l.eis_ee))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.eis.er) : sumLines(l => l.eis_er))}</td>
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.eplDeduction) : sumLines(l => l.epl))}</td>
              {runCustomCols.map(col => {
                const colSum = isDraft
                  ? computed.reduce((s, { line }) => s + ((line.customItems as CustomPayrollItem[]).find(i => i.label === col.label && i.type === col.type)?.amount ?? 0), 0)
                  : lines.reduce((s, l) => s + (((l.custom_items as CustomPayrollItem[]) ?? []).find(i => i.label === col.label && i.type === col.type)?.amount ?? 0), 0);
                return (
                  <td key={`${col.label}|${col.type}`}
                    className={`border border-stone-200 px-1.5 py-1 text-right font-mono font-bold ${col.type === "allowance" ? "text-green-600" : "text-red-500"}`}>
                    {col.type === "allowance" ? "+" : "−"}{num(colSum)}
                  </td>
                );
              })}
              <td className="border border-stone-200 px-1.5 py-1 text-right font-mono">{num(isDraft ? sumDraft(l => l.net) : sumLines(l => l.net))}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {showSendPayslip && run && (
        <SendPayslipModal run={run} rows={payslipRows} onClose={() => setShowSendPayslip(false)} />
      )}

      {/* ── Finalize confirmation ──────────────────────────────────────── */}
      {showFinalize && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
          onClick={() => !busy && setShowFinalize(false)}>
          <div onClick={e => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-3xl border border-[#dbe9fb] bg-white shadow-[0_24px_70px_rgba(22,51,94,0.28)]">
            <div className="flex items-start gap-3 border-b border-[#dbe9fb] bg-[#f4f9ff] px-5 py-4">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[#dbeafe] text-[#1d4ed8]">
                <CheckCircle2 size={18} />
              </div>
              <div>
                <h2 className="text-base font-bold text-stone-800">Finalize {MONTH_LABELS[run.month]} {run.year}?</h2>
                <p className="mt-0.5 text-xs text-stone-500">
                  Locks these figures and produces the voucher set. You can revert afterwards if something needs changing.
                </p>
              </div>
            </div>

            <div className="space-y-3 px-5 py-4">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-stone-500">Employees</dt>
                <dd className="text-right font-semibold text-stone-800">{rowCount}</dd>
                <dt className="text-stone-500">Gross</dt>
                <dd className="text-right font-mono text-stone-800">{formatCurrency(sumDraft(l => l.gross))}</dd>
                <dt className="text-stone-500">Net to staff</dt>
                <dd className="text-right font-mono font-bold text-stone-800">{formatCurrency(sumDraft(l => l.net))}</dd>
                <dt className="text-stone-500">Total LCM cost</dt>
                <dd className="text-right font-mono text-stone-800">{formatCurrency(sumDraft(l => l.totalLcmPayment))}</dd>
              </dl>
              {(notPaid13th.length > 0 || partial13th.length > 0) && (
                <div className="space-y-2 rounded-2xl border border-[#bcd3f0] bg-[#eef5ff] px-4 py-3">
                  {partial13th.length > 0 && (
                    <div>
                      <p className="text-xs font-bold text-[#173a72]">
                        Pro-rated — part of a month&apos;s salary
                      </p>
                      <ul className="mt-1 space-y-0.5">
                        {partial13th.map(({ emp: e, due }) => (
                          <li key={e.id} className="text-xs leading-relaxed text-[#173a72]">
                            <span className="font-semibold">{e.full_name}</span>
                            {" — "}{due.monthsInYear}/12 of a month
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {notPaid13th.length > 0 && (
                    <div>
                      <p className="text-xs font-bold text-[#173a72]">
                        Not paid a 13th month ({notPaid13th.length})
                      </p>
                      <ul className="mt-1 space-y-0.5">
                        {notPaid13th.map(({ emp: e, due }) => (
                          <li key={e.id} className="text-xs leading-relaxed text-[#173a72]">
                            <span className="font-semibold">{e.full_name}</span>
                            {" — "}{due.reason.replace(/^No 13th month — /, "")}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              {(missingDob.length > 0 || missingPcb.length > 0) && (
                <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                  {missingDob.length > 0 && (
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" />
                      <p className="text-xs leading-relaxed text-amber-900">
                        <strong>No date of birth</strong> for {listNames(missingDob)}. Their EPF and
                        SOCSO are worked out as if under 60, which is wrong if they are not.
                      </p>
                    </div>
                  )}
                  {missingPcb.length > 0 && (
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" />
                      <p className="text-xs leading-relaxed text-amber-900">
                        <strong>No PCB</strong> for {listNames(missingPcb)}. If that is right, carry
                        on — a nil deduction and a forgotten one look the same here.
                      </p>
                    </div>
                  )}
                </div>
              )}
              <div className="rounded-2xl border border-[#dbe9fb] bg-[#f4f9ff] px-4 py-3 text-xs text-stone-600 leading-relaxed">
                Produces one voucher for staff salaries and one per statutory body — PERKESO covers
                SOCSO and EIS together, as they are remitted on a single payment. Raise the payment
                vouchers afterwards with <strong>Generate PV</strong>.
              </div>
            </div>

            <div className="flex gap-2 border-t border-stone-100 bg-stone-50 px-5 py-4">
              <button onClick={finalize} disabled={busy}
                className="flex-1 rounded-xl bg-[#4a6da7] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#3d5c8f] disabled:opacity-50">
                {busy ? "Finalizing…" : "Finalize & generate vouchers"}
              </button>
              <button onClick={() => setShowFinalize(false)} disabled={busy}
                className="rounded-xl border border-stone-300 px-5 py-2.5 text-sm font-medium text-stone-600 transition-colors hover:bg-white disabled:opacity-50">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Revert a finalized run ─────────────────────────────────────── */}
      {showRevert && (() => {
        const linked = vouchers.filter(v => v.pv_id);
        const paid = vouchers.filter(v => v.status === "PAID");
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
            onClick={() => !busy && setShowRevert(false)}>
            <div onClick={e => e.stopPropagation()}
              className="w-full max-w-md overflow-hidden rounded-3xl border border-amber-200 bg-white shadow-[0_24px_70px_rgba(22,51,94,0.28)]">
              <div className="border-b border-amber-100 bg-amber-50 px-5 py-4">
                <h2 className="text-base font-bold text-stone-800">Revert {MONTH_LABELS[run.month]} {run.year} to draft?</h2>
                <p className="mt-0.5 text-xs text-stone-600">
                  The figures become editable again and the run has to be finalized afresh.
                </p>
              </div>

              <div className="space-y-3 px-5 py-4">
                {linked.length > 0 && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-800 leading-relaxed">
                    <div className="font-semibold">
                      {linked.length} payment voucher{linked.length === 1 ? "" : "s"} will be cancelled
                    </div>
                    <div className="mt-1">
                      {linked.map(v => v.pv_no).filter(Boolean).join(", ")} — including any already with the
                      General Manager or the signatories. They would otherwise sit mid-approval against
                      figures that no longer stand.
                    </div>
                  </div>
                )}
                {paid.length > 0 && (
                  <div className="rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-700 leading-relaxed">
                    <strong>{paid.length} voucher{paid.length === 1 ? " is" : "s are"} already marked paid.</strong> A paid
                    voucher cannot be cancelled, so the revert will stop rather than pretend the money
                    was not sent. Cancel or reverse the payment first.
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-stone-600">Reason (optional)</label>
                  <textarea
                    value={revertReason}
                    onChange={e => setRevertReason(e.target.value)}
                    autoFocus
                    placeholder="e.g. Adeline's allowance was wrong"
                    className="h-20 w-full resize-none rounded-xl border-2 border-stone-800 px-3 py-2 text-sm outline-none focus:border-[#2f5b9c]" />
                  <p className="mt-1 text-[11px] text-stone-400">Recorded in the audit trail and on each cancelled PV.</p>
                </div>
              </div>

              <div className="flex gap-2 border-t border-stone-100 bg-stone-50 px-5 py-4">
                <button onClick={() => revertRun(revertReason.trim())} disabled={busy}
                  className="flex-1 rounded-xl bg-amber-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-50">
                  {busy ? "Reverting…" : "Revert to draft"}
                </button>
                <button onClick={() => setShowRevert(false)} disabled={busy}
                  className="rounded-xl border border-stone-300 px-5 py-2.5 text-sm font-medium text-stone-600 transition-colors hover:bg-white disabled:opacity-50">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Vouchers (after finalize) */}
      {!isDraft && vouchers.length > 0 && (
        <div className="bg-white border border-stone-200 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5 mb-3"><FileText size={15} className="text-[#4a6da7]" /> Payment Vouchers</h2>
          <div className="space-y-2">
            {vouchers.map(v => (
              <div key={v.id} className="flex items-center gap-3 px-3 py-2 border border-stone-100 rounded-xl">
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-stone-100 text-stone-600">{v.kind}</span>
                <span className="text-sm text-stone-700 flex-1 min-w-0">
                  {v.payee}
                  {/* Where the raised PV has got to in the approval chain. */}
                  {v.pv_no && (
                    <a href={v.pv_id ? `/my-pvs/${v.pv_id}` : "#"}
                      className="ml-2 text-[11px] font-mono text-[#4a6da7] hover:underline">{v.pv_no}</a>
                  )}
                </span>
                <span className="text-sm font-bold text-stone-800 font-mono">{formatCurrency(v.total_amount)}</span>
                {v.status === "PAID" ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-medium">Paid</span>
                ) : !v.pv_id ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-stone-100 text-stone-500 font-medium">No PV yet</span>
                ) : user?.isFinanceAdmin ? (
                  <button onClick={() => markVoucherPaid(v)} className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-green-600 text-white hover:bg-green-700">
                    <Banknote size={11} /> Mark Paid
                  </button>
                ) : <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">Pending</span>}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-stone-400 mt-3">
            Salary voucher = total net to staff. Statutory vouchers = employee + employer contributions per body,
            with PERKESO covering SOCSO and EIS on one remittance.
            {allPvsGenerated
              ? " Payment vouchers have been raised and are going through the normal approval chain — each carries its payslips or contribution summary plus the ECP bank file."
              : " Generate PV raises these for GM and signatory approval, attaching every payslip and the ECP bank file to the salary voucher and the contribution breakdown to each statutory voucher."}
          </p>
        </div>
      )}

      {/* Bank exports stored under this run */}
      {!isDraft && storedExports.length > 0 && (
        <div className="bg-white border border-stone-200 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5 mb-3">
            <FileSpreadsheet size={15} className="text-green-600" /> Bank Exports
          </h2>
          <div className="space-y-1.5">
            {storedExports.map(f => (
              <div key={f.path} className="flex items-center gap-3 px-3 py-2 border border-stone-100 rounded-xl">
                <FileSpreadsheet size={14} className="text-green-600 shrink-0" />
                <span className="text-sm font-mono text-stone-700 flex-1 min-w-0 truncate">{f.name}</span>
                {f.created_at && <span className="text-[11px] text-stone-400 shrink-0">{new Date(f.created_at).toLocaleString("en-MY", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>}
                <button onClick={() => downloadExport(f.path, f.name)}
                  className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50 shrink-0">
                  <Download size={11} /> Download
                </button>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-stone-400 mt-3">Files are stored privately and downloaded via short-lived signed links.</p>
        </div>
      )}

      {showBankExport && run && (
        <BankExportModal
          runId={run.id}
          periodLabel={`${MONTH_LABELS[run.month]} ${run.year}`}
          lines={lines}
          empById={Object.fromEntries(employees.map(e => [e.id, e]))}
          onClose={() => setShowBankExport(false)}
          onStored={() => load()}
        />
      )}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve((reader.result as string).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function emailPayslip(opts: {
  to: string; name: string; monthLabel: string; year: number;
  pdfBlob: Blob; fileName: string;
}): Promise<void> {
  const pdfBase64 = await blobToBase64(opts.pdfBlob);
  const res = await fetch("/api/send-payslip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to: opts.to, name: opts.name, monthLabel: opts.monthLabel, year: opts.year, pdfBase64, fileName: opts.fileName }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? "Failed to send email");
  }
}

function fmtWaPhone(p: string): string {
  const d = p.replace(/\D/g, "");
  return d.startsWith("60") ? d : d.startsWith("0") ? "6" + d : "60" + d;
}

// ─── Send Payslip Modal ──────────────────────────────────────────────────────
interface PayslipRow {
  emp: PayrollEmployee;
  salary: PayrollSalary | null;
  gross: number; pcbVal: number;
  epfEe: number; epfEr: number;
  socsoEe: number; socsoEr: number;
  skbbk?: number;
  eisEe: number; eisEr: number;
  eplDeduction: number; ptptnDeduction: number;
  unpaidLeave: { days: number; amount: number };
  net: number;
  customItems: CustomPayrollItem[];
  adjustments?: PayrollAdjustmentSnapshot[];
  /** The bonus decision for a 13th-month run, or null for any other month. */
  thirteenth: ThirteenthEntitlement | null;
}

type SendMethod = "email" | "whatsapp" | "both";

function SendPayslipModal({ run, rows, onClose }: {
  run: PayrollRun;
  rows: PayslipRow[];
  onClose: () => void;
}) {
  const supabase = createClient();
  const [method, setMethod] = useState<SendMethod>("both");
  const [sending, setSending] = useState<string | null>(null);
  const [sentMap, setSentMap] = useState<Record<string, { email?: boolean; wa?: boolean }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sendingAll, setSendingAll] = useState(false);
  const [allProgress, setAllProgress] = useState(0);
  const monthLabel = MONTH_LABELS[run.month];

  function effectiveMethod(row: PayslipRow): SendMethod | null {
    const wantEmail = method === "email" || method === "both";
    const wantWa = method === "whatsapp" || method === "both";
    const canEmail = !!row.emp.email;
    const canWa = !!row.emp.phone_no;
    if (wantEmail && wantWa && canEmail && canWa) return "both";
    if (wantEmail && canEmail) return "email";
    if (wantWa && canWa) return "whatsapp";
    return null;
  }

  function btnLabel(row: PayslipRow): string {
    if (sending === row.emp.id) return "Generating…";
    const m = effectiveMethod(row);
    if (!m) return "No contact info";
    if (m === "both") return "Send via Email + WhatsApp";
    if (m === "email") return "Send via Email";
    return "Send via WhatsApp";
  }

  async function sendOne(row: PayslipRow) {
    setSending(row.emp.id);
    setErrors(e => { const n = { ...e }; delete n[row.emp.id]; return n; });
    const m = effectiveMethod(row);
    if (!m) { setSending(null); return; }

    try {
      const { pdf } = await import("@react-pdf/renderer");
      const blob = await pdf(
        <PayslipPDF
          emp={row.emp} monthLabel={monthLabel} year={run.year}
          salary={row.salary} thirteenth={row.thirteenth}
          gross={row.gross} pcbVal={row.pcbVal}
          epfEe={row.epfEe} epfEr={row.epfEr}
          socsoEe={row.socsoEe} socsoEr={row.socsoEr} skbbk={row.skbbk} adjustments={row.adjustments}
            month={run.month} is13thMonth={run.month === 13}
          eisEe={row.eisEe} eisEr={row.eisEr}
          eplDeduction={row.eplDeduction} ptptnDeduction={row.ptptnDeduction}
            unpaidLeave={row.unpaidLeave} net={row.net}
          customItems={row.customItems}
        />
      ).toBlob();
      const fileName = `Payslip_${row.emp.full_name.replace(/\s+/g, "_")}_${monthLabel}_${run.year}.pdf`;
      const file = new File([blob], fileName, { type: "application/pdf" });
      const result: { email?: boolean; wa?: boolean } = {};

      // Use the native share sheet only on real touch/mobile devices.
      // navigator.canShare() returns true on Windows 11 too, which gives an
      // unhelpful OS share dialog — so we check for touch capability instead.
      const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;

      if (isTouchDevice && navigator.canShare?.({ files: [file] })) {
        // Mobile — native share sheet lets the user pick WhatsApp, Email, etc.
        // The employee's contact appears at the top automatically.
        await navigator.share({ files: [file], title: `Payslip — ${monthLabel} ${run.year}` });
        result.email = m === "email" || m === "both";
        result.wa = m === "whatsapp" || m === "both";
      } else {
        // Desktop — download the PDF, then open each app with the contact pre-filled.
        // For WhatsApp this navigates directly to that contact's chat (no contact search needed).
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url; a.download = fileName;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);

        if (m === "email" || m === "both") {
          await emailPayslip({ to: row.emp.email, name: row.emp.full_name, monthLabel, year: run.year, pdfBlob: blob, fileName });
          result.email = true;
        }

        if (m === "whatsapp" || m === "both") {
          const phone = row.emp.phone_no ? fmtWaPhone(row.emp.phone_no) : "";
          if (phone) {
            // Opens WhatsApp Web / app with this exact contact pre-selected.
            // Slight delay when sending both so the email client opens first.
            setTimeout(() => window.open(`https://wa.me/${phone}`, "_blank"), m === "both" ? 900 : 200);
          }
          result.wa = true;
        }
      }

      setSentMap(s => ({ ...s, [row.emp.id]: result }));
      await logPayrollAudit(supabase, {
        action: "PAYSLIPS_SENT", entity: `${monthLabel} ${run.year}`, employeeId: row.emp.id,
        detail: `Payslip sent to ${row.emp.full_name} via ${result.email && result.wa ? "email + WhatsApp" : result.email ? "email" : "WhatsApp"}`,
      });
    } catch (e) {
      if ((e as { name?: string }).name !== "AbortError") {
        setErrors(prev => ({ ...prev, [row.emp.id]: String(e) }));
      }
    } finally {
      setSending(null);
    }
  }

  async function sendAllEmails() {
    const emailRows = rows.filter(r => r.emp.email);
    if (!emailRows.length) return;
    setSendingAll(true);
    setAllProgress(0);
    const { pdf } = await import("@react-pdf/renderer");
    for (let i = 0; i < emailRows.length; i++) {
      const row = emailRows[i];
      try {
        const blob = await pdf(
          <PayslipPDF emp={row.emp} monthLabel={monthLabel} year={run.year}
            salary={row.salary} thirteenth={row.thirteenth}
            gross={row.gross} pcbVal={row.pcbVal}
            epfEe={row.epfEe} epfEr={row.epfEr} socsoEe={row.socsoEe} socsoEr={row.socsoEr} skbbk={row.skbbk} adjustments={row.adjustments}
            month={run.month} is13thMonth={run.month === 13}
            eisEe={row.eisEe} eisEr={row.eisEr} eplDeduction={row.eplDeduction}
            ptptnDeduction={row.ptptnDeduction} unpaidLeave={row.unpaidLeave} net={row.net}
            customItems={row.customItems} />
        ).toBlob();
        const fileName = `Payslip_${row.emp.full_name.replace(/\s+/g, "_")}_${monthLabel}_${run.year}.pdf`;
        await emailPayslip({ to: row.emp.email, name: row.emp.full_name, monthLabel, year: run.year, pdfBlob: blob, fileName });
        setSentMap(s => ({ ...s, [row.emp.id]: { ...s[row.emp.id], email: true } }));
      } catch (e) {
        setErrors(prev => ({ ...prev, [row.emp.id]: String(e) }));
      }
      setAllProgress(i + 1);
    }
    await logPayrollAudit(supabase, {
      action: "PAYSLIPS_SENT", entity: `${monthLabel} ${run.year}`,
      detail: `Bulk email — ${emailRows.length} payslips sent`,
    });
    setSendingAll(false);
  }

  const methodBtn = (m: SendMethod, label: string) => (
    <button onClick={() => setMethod(m)}
      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${method === m ? "bg-[#4a6da7] text-white border-[#4a6da7]" : "bg-white text-stone-600 border-stone-200 hover:border-stone-300"}`}>
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <div>
            <h2 className="font-bold text-stone-800 text-sm">Send Payslips — {monthLabel} {run.year}</h2>
            <p className="text-[11px] text-stone-500 mt-0.5">Each PDF is sent confidentially to the individual employee.</p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-600"><X size={18} /></button>
        </div>

        {/* Method selector */}
        <div className="px-5 py-3 border-b border-stone-100 flex items-center gap-2">
          <span className="text-[11px] text-stone-500 mr-1">Send via:</span>
          {methodBtn("email", "Email")}
          {methodBtn("whatsapp", "WhatsApp")}
          {methodBtn("both", "Both")}
        </div>

        <div className="overflow-y-auto flex-1 p-4 space-y-2">
          {rows.map(row => {
            const isSent = sentMap[row.emp.id];
            const err = errors[row.emp.id];
            const disabled = !effectiveMethod(row);
            return (
              <div key={row.emp.id} className="px-3 py-2.5 border border-stone-100 rounded-xl hover:bg-stone-50">
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-stone-800 truncate">{row.emp.full_name}</div>
                    <div className="text-[11px] text-stone-500">{row.emp.designation} · Net: RM {num(row.net)}</div>
                    <div className="flex gap-3 mt-0.5">
                      {row.emp.email
                        ? <span className="text-[10px] text-blue-600">✉ {row.emp.email}</span>
                        : <span className="text-[10px] text-stone-300">✉ no email</span>}
                      {row.emp.phone_no
                        ? <span className="text-[10px] text-green-600">📱 {row.emp.phone_no}</span>
                        : <span className="text-[10px] text-stone-300">📱 no phone</span>}
                    </div>
                  </div>
                  {isSent ? (
                    <div className="shrink-0 flex flex-col items-end gap-0.5">
                      {isSent.email && <span className="text-[10px] px-2 py-0.5 bg-blue-100 text-blue-700 rounded-full font-medium">Email sent</span>}
                      {isSent.wa && <span className="text-[10px] px-2 py-0.5 bg-green-100 text-green-700 rounded-full font-medium">WhatsApp sent</span>}
                    </div>
                  ) : (
                    <button onClick={() => sendOne(row)} disabled={!!sending || disabled}
                      className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold disabled:opacity-50 ${disabled ? "bg-stone-100 text-stone-400 cursor-not-allowed" : "bg-green-600 text-white hover:bg-green-700"}`}>
                      {btnLabel(row)}
                    </button>
                  )}
                </div>
                {err && <p className="mt-1.5 text-[10px] text-red-600 bg-red-50 rounded px-2 py-1">{err}</p>}
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-stone-100 space-y-2">
          {/* Send All Emails — visible when email is selected and there are email recipients */}
          {(method === "email" || method === "both") && (() => {
            const emailRows = rows.filter(r => r.emp.email);
            const sentCount = emailRows.filter(r => sentMap[r.emp.id]?.email).length;
            if (!emailRows.length) return null;
            return (
              <div className="flex items-center gap-3">
                {sendingAll ? (
                  <div className="flex-1">
                    <div className="flex justify-between text-[10px] text-stone-500 mb-1">
                      <span>Sending emails…</span>
                      <span>{allProgress} / {emailRows.length}</span>
                    </div>
                    <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                      <div className="h-full bg-blue-500 rounded-full transition-all" style={{ width: `${(allProgress / emailRows.length) * 100}%` }} />
                    </div>
                  </div>
                ) : sentCount === emailRows.length && sentCount > 0 ? (
                  <p className="flex-1 text-[10px] text-green-600 font-medium">✓ All {sentCount} payslips emailed successfully.</p>
                ) : (
                  <button onClick={sendAllEmails} disabled={!!sending}
                    className="flex-1 py-2 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors">
                    Send All Emails ({emailRows.length} recipient{emailRows.length !== 1 ? "s" : ""})
                  </button>
                )}
              </div>
            );
          })()}
          <div className="flex justify-between items-center gap-3">
            <p className="text-[10px] text-stone-400 leading-relaxed">
              Email sends the PDF directly. WhatsApp opens that contact&apos;s chat — attach the downloaded PDF and tap Send.
            </p>
            <button onClick={onClose} className="shrink-0 px-4 py-1.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50">Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}
