"use client";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Wallet, TrendingUp, TrendingDown, Minus, Clock, Table2, Download, Printer, Plus, X, Share2, ListPlus, Trash2, HandCoins, FolderOpen, User, Receipt, ExternalLink, Scale, Pencil, Repeat, ChevronDown, Church, GraduationCap, AlertTriangle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/utils";
import { calcLine, ageAt, incrementEffectiveMonth, incrementAwardYear, grossForMonth, monthDays, grossBreakdownForMonth, thirteenthMonthItems, GROSS_PART_KEYS, figureOf, fullGross, type CalcLine, type GrossBreakdown, type RateConfig, type ContributionBand, type SalaryComponents } from "@/lib/payroll/calc";
import { makeUpRows, otherInGrossByMonth, type MakeUpRow } from "@/lib/payroll/gross-make-up";
import { installmentForMonth, outstandingAfter } from "@/lib/payroll/loan";
import { groupAdjustments, compressMonths } from "@/lib/payroll/adjustment-range";
import { statutoryRevisions, itemRevisions, payRevisions, loanRevision } from "@/lib/payroll/revision-log";
import { thirteenthMonthFor, thirteenthMonthPartsForYear, THIRTEENTH_BASE_FROM_YEAR } from "@/lib/payroll/thirteenth-month";
import { postingHistory, lcmService, involvementFrom, inYears, type PostingRow } from "@/lib/church/postings";
import { itemAppliesToMonth, itemsForRun, toCalcItem } from "@/lib/payroll/custom-items";
import { pcbForMonth } from "@/lib/payroll/pcb";
import { suggestPcb, categoryFor, type PcbBand, type PcbReliefs } from "@/lib/payroll/pcb-suggest";
import { bonusPcbForYear } from "@/lib/payroll/bonus-tax";
import { scheduleFor, type RateRow } from "@/lib/payroll/statutory-year";
import { pctOf } from "@/lib/payroll/people-summary";
import { ptptnForYear, recordedBalance, needsAttention, type PtptnRecord, type PtptnDeduction } from "@/lib/payroll/ptptn";
import { PcbCell } from "@/components/payroll/pcb-cell";
import { useToast, Toast } from "@/components/ui/toast";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { inForceFor, inForceOrEarliest } from "@/lib/payroll/salary-in-force";
import { probationFacts, isProbationMonth } from "@/lib/payroll/probation";
import { serviceSpan } from "@/lib/payroll/service";
import { SHEET } from "@/lib/payroll/sheet-palette";
import { MembershipPanel } from "@/components/people/membership-panel";
import { FigureCell } from "@/components/payroll/figure-cell";
import { UnpaidDaysCell } from "@/components/payroll/unpaid-days-cell";
import { EmployeeModal } from "@/components/payroll/employee-modal";
import { logPayrollAudit } from "@/lib/payroll/audit";
import {
  ladder, labelOf, scaleMove, monthAfter, baseSalaryOn,
  type QualificationRung, type SalaryPoint,
} from "@/lib/payroll/qualification-scale";
import type { PayrollEmployee, PayrollSalary, EmployeeLoan, LoanRepayment, UserProfile, PayrollEmployeeCustomItem, PayrollUnpaidLeave,
  PayrollAdjustment, AdjustmentCategory } from "@/lib/types";
import { ADJUSTMENT_CATEGORIES, adjustmentLabel } from "@/lib/types";
import { YearlySheetPDF } from "@/components/payroll/yearly-sheet-pdf";
import { chooseScale, a4Landscape } from "@/lib/payroll/fit-to-page";
import { payslipParts, payslipDept } from "@/lib/payroll/payslip-lines";
import { openPayslip } from "@/components/payroll/payslip-html";
import { EmployeeDocuments } from "@/components/payroll/employee-documents";
import { AdjustmentModal } from "@/components/payroll/adjustment-modal";
import { PayItemModal } from "@/components/payroll/pay-item-modal";

/**
 * The four figures the gross is shown in, in the order the columns appear.
 *
 * Here rather than written out at each of the four rows that render them —
 * month, sub-total, 13th month, annual — because a column added to one and
 * not the others puts every figure to its right under the wrong heading.
 */


const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

const MONTH_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec","13th"];
function monthShort(m: number): string { return m === 13 ? "13th" : (MONTH_SHORT[m - 1] ?? String(m)); }
/**
 * The months a run covers, written the way somebody would say them: "May–Dec",
 * or "May–Jun, Aug" where there is a gap. The 13th month never joins a run.
 */
function monthsLabel(months: readonly number[]): string {
  return compressMonths(months)
    .map(([a, b]) => (a === b ? monthShort(a) : `${monthShort(a)}–${monthShort(b)}`))
    .join(", ");
}

/**
 * One heading on the yearly sheet: the scheme it belongs to, then the figure.
 *
 * Both lines are always rendered — the top one as a non-breaking space where
 * a column belongs to no scheme — so every heading is exactly two lines tall.
 * That is what lets the whole header be a single sticky row: the moment cells
 * differ in height, something has to be told where the row ends, and the thing
 * it was told was a hard-coded 29px that stopped being true.
 *
 * The figure is the bolder and larger of the two, because it is what somebody
 * is looking for. The scheme above it is context, and reads as context.
 */
interface SheetColumn {
  bg: string;
  label: string;
  /** The scheme this column sits in — EPF, SOCSO, EIS. Blank for the rest. */
  group?: string;
  /** Draw the 2px rule that starts a new category to the left of this column. */
  rule?: boolean;
  /** The figures somebody is actually looking for: Gross, Net, Total LCM. */
  bold?: boolean;
  align?: string;
  width?: string;
  title?: string;
}

function SheetHead({ bg, label, group, rule, bold, align = "text-right", width, title }: SheetColumn) {
  return (
    <th
      title={title}
      className={`border border-white/25 px-1 py-1 align-bottom ${align} ${width ?? ""}`
        + `${rule ? " border-l-2 border-l-stone-700" : ""}`}
      style={{ backgroundColor: bg }}
    >
      <span className="block truncate text-[9px] font-bold uppercase leading-tight text-white/85">
        {group || " "}
      </span>
      <span className={`block truncate font-bold leading-tight text-white ${bold ? "text-[12px]" : "text-[11px]"}`}>
        {label}
      </span>
    </th>
  );
}

function num(n: number): string { return n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100; }
/**
 * When a correction was keyed, and by whom.
 *
 * Shown on every row rather than kept in the change log, because a figure that
 * overrides the rate table is only as good as the account of who put it there
 * — and the log is behind a fold that nobody opens. An edited row says when it
 * was last touched, not when it was first written: the later date is the one
 * that explains the figure now on screen.
 */
function stampOf(a: { created_at?: string | null; updated_at?: string | null; created_by?: string | null }): string {
  const when = a.updated_at || a.created_at;
  if (!when) return "";
  const d = new Date(when);
  if (Number.isNaN(d.getTime())) return "";
  const said = d.toLocaleString("en-MY", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
  });
  const who = (a.created_by ?? "").split("@")[0];
  return `${a.updated_at && a.updated_at !== a.created_at ? "edited" : "keyed"} ${said}${who ? ` by ${who}` : ""}`;
}

function fmtDate(s: string | null): string {
  if (!s) return "—";
  return new Date(s).toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" });
}
function fmtDateTime(s: string): string {
  return new Date(s).toLocaleString("en-MY", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function ageFrom(dob: string | null): string {
  if (!dob) return "—";
  const d = new Date(dob);
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return String(age);
}
// What the EPF line on this record means at the person's age today. Below 60
// there is no choice to report, so it says nothing rather than saying "no".
function epfAgeNote(dob: string | null, contributing: boolean): string {
  const age = Number(ageFrom(dob));
  if (!Number.isFinite(age)) return "—";
  if (age >= 75) return "Closed — neither side contributes";
  if (age < 60) return "—";
  return contributing ? "Still contributing" : "Employer only";
}
function grossOf(s: PayrollSalary): number {
  return Number(s.base_salary) + Number(s.increment_carried) + Number(s.increment_current)
    + Number(s.experience_bonus) + Number(s.family_allowance) + Number(s.stm_allowance);
}

const COMPONENTS: { key: keyof PayrollSalary; label: string }[] = [
  { key: "base_salary", label: "Base salary (commencement)" },
  { key: "increment_carried", label: "Increment (carried)" },
  { key: "increment_current", label: "Increment (current)" },
  { key: "experience_bonus", label: "Experience bonus" },
  { key: "family_allowance", label: "Family allowance" },
  { key: "stm_allowance", label: "STM / allowance" },
];

/** The slice of a recurring PV the payroll side shows and edits. */
interface AllowancePv {
  id: string;
  name: string;
  amount: number;
  frequency: string;
  active: boolean;
  next_due: string | null;
  group_name: string | null;
  current_pv_no: string | null;
  current_pv_status: string | null;
}

export default function PayrollEmployeePage() {
  const { id } = useParams<{ id: string }>();
  const supabase = createClient();
  const [emp, setEmp] = useState<PayrollEmployee | null>(null);
  /**
   * The directory category, which sets the EPF retirement age — 70 for a
   * pastor or a parish worker, 60 for HQ staff. Read from `people` rather
   * than taken off the payroll record: `is_pastor` puts parish workers in
   * with the office staff, and they retire at 70 like the pastors.
   */
  const [payrollCategory, setPayrollCategory] = useState<string | null>(null);
  /**
   * When they joined LCM, and where they have served.
   *
   * Both from the directory, not from payroll. `payroll_employees
   * .date_commenced` is the engagement being paid — it moves when somebody
   * is re-engaged, and it is what the yearly sheet and the thirteenth month
   * count on. The appreciation for long service counts the whole of a
   * person's time with the church, which a transfer does not reset, and that
   * is `people.date_joined`.
   */
  const [dateJoined, setDateJoined] = useState<string | null>(null);
  const [postings, setPostings] = useState<PostingRow[]>([]);
  const [salaries, setSalaries] = useState<PayrollSalary[]>([]);
  const [loans, setLoans] = useState<EmployeeLoan[]>([]);
  const [loanRepayments, setLoanRepayments] = useState<LoanRepayment[]>([]);
  /**
   * Allowances, which are recurring PVs rather than payroll.
   *
   * LCM pays them outside the payslip on purpose — they are not salary, are
   * not taxed as salary, and must not enter the EPF or SOCSO base. They leave
   * on the monthly recurring expenses PV. What is edited here is that very
   * row, not a copy of it, so the two views cannot disagree and the change is
   * on the next recurring PV without anybody re-entering it.
   */
  const [allowances, setAllowances] = useState<AllowancePv[]>([]);
  const [allowanceEdit, setAllowanceEdit] = useState<Record<string, string>>({});
  const [nameEdit, setNameEdit] = useState<Record<string, string>>({});
  const [savingAllowance, setSavingAllowance] = useState<string | null>(null);
  /**
   * An existing allowance, copied from when a new one is created.
   *
   * The monthly bundle is raised per group_name, so an allowance created
   * without one would be paid to nobody: it would sit in the recurring list
   * and never appear on a PV. Copying a sibling means a new row lands in the
   * same group, with the same bank and payment method, and is picked up by
   * the next run without anybody configuring it.
   */
  const [allowanceTemplate, setAllowanceTemplate] = useState<Record<string, unknown> | null>(null);
  const [newAllowance, setNewAllowance] = useState({ name: "", amount: "" });
  const [addingAllowance, setAddingAllowance] = useState(false);
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState(new Date().getFullYear());
  /**
   * PCB by month: what a finalised run withheld, and what Finance keyed.
   *
   * Both, because they answer different questions and one of them settles the
   * other. A month that has been run shows what was actually withheld and is
   * not editable here — the sheet is printed as the Employee Salary Statement,
   * and a statement contradicting the payslip issued for the same month is
   * worse than one with a gap in it. A month not yet run shows what was keyed,
   * falling back to the employee's standing monthly figure. The order is
   * pcbForMonth in lib/payroll/pcb.ts, so the printed statement reads it too.
   *
   * Until migration 283 neither was loaded. The boxes were page state seeded
   * from the standing figure, and a figure typed into one lasted until the
   * page was refreshed — so two people could print the same employee's
   * statement and get different annual PCB.
   */
  const [keyedPcb, setKeyedPcb] = useState<Record<number, number>>({});
  // The year's MTD tables. Absent — a year nobody has keyed — means no
  // suggestion at all rather than a suggestion computed from nothing.
  const [pcbBands, setPcbBands] = useState<PcbBand[]>([]);
  const [pcbReliefs, setPcbReliefs] = useState<PcbReliefs | null>(null);
  const [paidPcb, setPaidPcb] = useState<Record<number, number>>({});
  /**
   * PTPTN directions on this employee, and what has been deducted against
   * them.
   *
   * The sheet did not know PTPTN existed. Every month's net was overstated by
   * the instalment for anybody under a direction, and the printed statement
   * — which has had a PTPTN column waiting in it all along — never showed
   * one, because the figure it renders from was never computed.
   *
   * LCM is not the lender here. PTPTN lends, the employee borrows, and LCM is
   * directed to deduct and remit; see lib/payroll/ptptn.
   */
  const [ptptnDirections, setPtptnDirections] = useState<PtptnRecord[]>([]);
  const [ptptnTaken, setPtptnTaken] = useState<PtptnDeduction[]>([]);
  const [rates, setRates] = useState<RateConfig | undefined>(undefined);
  const [bands, setBands] = useState<ContributionBand[]>([]);
  /** Set when this year has no schedule of its own and borrowed one. */
  const [scheduleFrom, setScheduleFrom] = useState<number | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  // The signed-in person, for the employee form — it stamps who changed what.
  const [me, setMe] = useState<UserProfile | null>(null);
  const [editingEmployee, setEditingEmployee] = useState(false);
  // The six who may change a payroll figure, per can_edit_payroll_figures()
  // in migration 256. The database enforces it; this decides whether to
  // offer the box, and a hidden box was never the control.
  const [canEditFigures, setCanEditFigures] = useState(false);
  const [showRevision, setShowRevision] = useState(false);
  const [slipMonth, setSlipMonth] = useState<number | null>(null); // 0-11 for months
  const [customItemsByMonth, setCustomItemsByMonth] = useState<Record<number, PayrollEmployeeCustomItem[]>>({});
  // The rows themselves. customItemsByMonth is those rows expanded across the
  // months they cover, which is the wrong shape for editing: one recurring row
  // stands behind twelve entries, and changing it should not mean picking one.
  const [customItems, setCustomItems] = useState<PayrollEmployeeCustomItem[]>([]);
  const [payItemModal, setPayItemModal] = useState<{ month: number; editing: PayrollEmployeeCustomItem | null } | null>(null);
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>([]);
  const [adjModal, setAdjModal] = useState<{ month: number; editing: PayrollAdjustment | null } | null>(null);
  // Which gathered run has been opened to its individual months.
  const [unpaidByMonth, setUnpaidByMonth] = useState<Record<number, PayrollUnpaidLeave>>({});
  // Both panels fold. They sit under a sheet that is already long, and most
  // visits are to read the sheet rather than the corrections beneath it.
  const [showPayItems, setShowPayItems] = useState(true);
  const [showAdjustments, setShowAdjustments] = useState(true);
  const [figureError, setFigureError] = useState("");
  // Said rather than alerted. See components/ui/toast.tsx for why the
  // browser's own dialogs were no longer good enough for figures like these.
  const notify = useToast();
  const [congregations, setCongregations] = useState<{ id: string; name: string }[]>([]);
  /**
   * The question currently being asked before something is removed.
   *
   * One piece of state for all of them: only one can be open, and holding the
   * action alongside its wording keeps the two from drifting apart — a dialog
   * that describes one deletion and performs another is the failure this
   * shape rules out.
   */
  const [confirmAsk, setConfirmAsk] = useState<{
    title: string; body: React.ReactNode; label: string; run: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [auditLog, setAuditLog] = useState<
    { id: string; action: string; detail: string | null; actor: string | null; created_at: string }[]
  >([]);

  // One line per revision rather than one per payslip. An allowance folded into
  // salary from May is eight identical entries, and a second category beside it
  // makes sixteen — at which point the list stops being read.
  const adjustmentGroups = useMemo(() => groupAdjustments(adjustments), [adjustments]);

  /**
   * The thirteen figures, each with where it came from, and the plain array
   * the arithmetic and the printed statement still want.
   *
   * Index 0-11 are January to December and index 12 is the bonus, which is how
   * the sheet has always held them.
   */
  // Deliberately suggestion-free: this is the array the arithmetic reads, and
  // a suggestion must never reach a net figure. The display view below adds
  // them, after monthLines, which is what the suggestion is computed from.
  const pcbView = useMemo(
    () => Array.from({ length: 13 }, (_, i) =>
      pcbForMonth(i + 1, paidPcb[i + 1], keyedPcb[i + 1], Number(emp?.fixed_pcb ?? 0))),
    [paidPcb, keyedPcb, emp?.fixed_pcb]);
  const pcb = useMemo(() => pcbView.map(v => v.amount), [pcbView]);

  /**
   * What PTPTN takes each month, summed across every direction on this person
   * — one child's loan each, where there is more than one.
   *
   * Thirteen entries, index 12 being the 13th month, which is always nil.
   */
  const ptptn = useMemo(() => {
    const amounts = Array<number>(13).fill(0);
    // Null until some direction has a balance to contribute. Where PTPTN has
    // advised none, the figure is absent rather than inferred — a number shown
    // to somebody about their own debt is read as fact.
    const balances = Array<number | null>(13).fill(null);
    for (const dir of ptptnDirections) {
      ptptnForYear(dir, ptptnTaken, year).forEach((due, i) => {
        amounts[i] = round2(amounts[i] + due.amount);
        if (due.balanceAfter !== null) {
          balances[i] = round2((balances[i] ?? 0) + due.balanceAfter);
        }
      });
    }
    return { amounts, balances };
  }, [ptptnDirections, ptptnTaken, year]);
  const ptptnForMonth = (m: number) => ptptn.amounts[m - 1] ?? 0;
  /** Our record after that month's deduction, or null where none was advised. */
  const ptptnBalance = (m: number) => ptptn.balances[m - 1] ?? null;
  /**
   * Whether the sheet carries the pair of PTPTN columns at all.
   *
   * On the record, not on the figures: a direction that has been stopped, or
   * one that starts in August, is still something this employee has, and a
   * sheet that hid it until the first deduction would answer "is there a
   * PTPTN here" with silence in exactly the months somebody asks.
   */
  const showPtptn = ptptnDirections.length > 0;
  const [showYearlySheet, setShowYearlySheet] = useState(false);
  const [tab, setTab] = useState<"overview" | "salary" | "sheet" | "payslips" | "loans" | "documents">("overview");

  const refreshCustomItems = useCallback(async () => {
    const { data: items } = await supabase.from("payroll_employee_custom_items")
      .select("*").eq("employee_id", id).order("created_at");
    const allItems = (items as PayrollEmployeeCustomItem[]) ?? [];
    const byMonth: Record<number, PayrollEmployeeCustomItem[]> = {};
    for (let m = 1; m <= 13; m++) {
      const forMonth = allItems.filter(item => itemAppliesToMonth(item, year, m));
      if (forMonth.length > 0) byMonth[m] = forMonth;
    }
    setCustomItemsByMonth(byMonth);
    setCustomItems(allItems);
  }, [supabase, id, year]);

  /**
   * The two PCB sources for this employee and year.
   *
   * Lines are fetched through their runs rather than on their own, so that a
   * draft run — which can carry lines of its own while it is being worked on
   * — never settles a month that has not actually been paid.
   */
  const refreshPcb = useCallback(async () => {
    const [{ data: keyed }, { data: runRows }] = await Promise.all([
      supabase.from("payroll_sheet_pcb")
        .select("month, amount").eq("employee_id", id).eq("year", year),
      supabase.from("payroll_runs").select("id, month, status").eq("year", year),
    ]);
    const byMonth: Record<number, number> = {};
    for (const r of (keyed as { month: number; amount: number }[]) ?? []) {
      byMonth[r.month] = Number(r.amount);
    }
    setKeyedPcb(byMonth);

    const finalised = ((runRows as { id: string; month: number; status: string }[]) ?? [])
      .filter(r => r.status !== "DRAFT");
    if (finalised.length === 0) { setPaidPcb({}); return; }
    const monthOf = new Map(finalised.map(r => [r.id, r.month]));
    const { data: lines } = await supabase.from("payroll_lines")
      .select("run_id, pcb").eq("employee_id", id)
      .in("run_id", finalised.map(r => r.id));
    const paid: Record<number, number> = {};
    for (const l of (lines as { run_id: string; pcb: number }[]) ?? []) {
      const m = monthOf.get(l.run_id);
      if (m !== undefined) paid[m] = Number(l.pcb);
    }
    setPaidPcb(paid);
  }, [supabase, id, year]);

  useEffect(() => { refreshPcb(); }, [refreshPcb]);

  const refreshPtptn = useCallback(async () => {
    const [{ data: dirs }, { data: deds }] = await Promise.all([
      supabase.from("employee_ptptn").select("*").eq("employee_id", id),
      supabase.from("ptptn_deductions").select("ptptn_id,year,month,amount,payroll_run_id"),
    ]);
    setPtptnDirections((dirs as PtptnRecord[]) ?? []);
    setPtptnTaken((deds as PtptnDeduction[]) ?? []);
  }, [supabase, id]);

  useEffect(() => { refreshPtptn(); }, [refreshPtptn]);

  /**
   * Days of unpaid leave, by month. Days rather than amounts, so the deduction
   * follows the salary in force rather than a figure keyed against an older
   * one — see migration 258.
   */
  const refreshUnpaid = useCallback(async () => {
    const { data } = await supabase.from("payroll_unpaid_leave")
      .select("*").eq("employee_id", id).eq("year", year).order("month");
    const byMonth: Record<number, PayrollUnpaidLeave> = {};
    for (const row of (data as PayrollUnpaidLeave[]) ?? []) byMonth[row.month] = row;
    setUnpaidByMonth(byMonth);
  }, [supabase, id, year]);

  useEffect(() => { refreshUnpaid(); }, [refreshUnpaid]);

  const refreshAdjustments = useCallback(async () => {
    const { data } = await supabase.from("payroll_adjustments")
      .select("*").eq("employee_id", id).eq("year", year)
      .order("month").order("created_at");
    setAdjustments((data as PayrollAdjustment[]) ?? []);
  }, [supabase, id, year]);

  useEffect(() => { refreshAdjustments(); }, [refreshAdjustments]);

  useEffect(() => {
    (async () => {
      const [{ data }, { data: bandRows }] = await Promise.all([
        supabase.from("payroll_statutory_rates").select("*"),
        // PERKESO's schedule — see migration 135. Every year is fetched, not
        // just this one: a year nobody has keyed computes on the last one that
        // was, rather than on no schedule at all. See lib/payroll/statutory-year.
        supabase.from("payroll_contribution_bands").select("*").order("wage_from"),
      ]);
      const schedule = scheduleFor((data as RateRow[]) ?? [], (bandRows as (ContributionBand & { year: number })[]) ?? [], year);
      setRates(schedule.rates);
      setBands(schedule.bands);
      setScheduleFrom(schedule.inheritedFrom);
      await refreshCustomItems();
    })();
  }, [supabase, year, id, refreshCustomItems]);

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return;
      const { data } = await supabase.from("user_roles").select("*").eq("email", session.user.email).single();
      const role = data?.role ?? "";
      setMe((data as UserProfile) ?? null);
      setCanEdit(["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"].includes(role));
      setCanEditFigures([
        "FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3",
        "GENERAL_MANAGER", "TREASURER", "SECRETARY", "BISHOP",
      ].includes(role));
    })();
  }, [supabase]);

  const loadLog = useCallback(async () => {
    const { data } = await supabase.from("payroll_audit_log")
      .select("id, action, detail, actor, created_at")
      .eq("employee_id", id)
      .order("created_at", { ascending: false })
      .limit(100);
    setAuditLog((data ?? []) as typeof auditLog);
  }, [supabase, id]);

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: e }, { data: s }, { data: ln }, { data: reps }, { data: allw }, { data: tmpl }, { data: cg },
           { data: bands }, { data: reliefRow }] = await Promise.all([
      supabase.from("payroll_employees").select("*").eq("id", id).single(),
      supabase.from("payroll_salary").select("*").eq("employee_id", id).order("effective_from", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("employee_loans").select("*").eq("employee_id", id).order("created_at", { ascending: false }),
      // What has actually been repaid: the opening balance brought forward and
      // anything a finalised run has taken since. The loan register reads these
      // and this page did not, which is how the two came to disagree.
      supabase.from("loan_repayments").select("*").order("year").order("month"),
      supabase.from("recurring_pvs")
        .select("id,name,amount,frequency,active,next_due,group_name,current_pv_no,current_pv_status")
        .eq("employee_id", id).order("name"),
      supabase.from("recurring_pvs").select("*")
        .ilike("group_name", "%Allowance%").eq("active", true).limit(1),
      // For the postings panel below — the same 52 the modal picks from.
      supabase.from("congregations").select("id, name").order("name"),
      // The year's MTD tables — migration 289. Finance keys them; nothing
      // here derives a tax figure.
      supabase.from("payroll_pcb_bands").select("*").eq("year", year).order("from_amount"),
      supabase.from("payroll_pcb_reliefs").select("*").eq("year", year).maybeSingle(),
    ]);
    setEmp(e as PayrollEmployee);
    const personId = (e as PayrollEmployee | null)?.person_id ?? null;
    if (personId) {
      const [{ data: person }, { data: pcs }] = await Promise.all([
        supabase.from("people").select("category,date_joined").eq("id", personId).maybeSingle(),
        // The postings. The congregation's name is joined here rather than
        // looked up by hand: the name is the whole of what prints.
        supabase.from("person_congregations")
          .select("start_date,end_date,is_primary,role,congregations(name)")
          .eq("person_id", personId),
      ]);
      const row = person as { category: string | null; date_joined: string | null } | null;
      setPayrollCategory(row?.category ?? null);
      setDateJoined(row?.date_joined ?? null);
      setPostings(((pcs ?? []) as unknown as {
        start_date: string | null; end_date: string | null;
        is_primary: boolean | null; role: string | null;
        congregations: { name: string } | null;
      }[]).map(r => ({
        congregation: r.congregations?.name ?? null,
        role: r.role, start_date: r.start_date, end_date: r.end_date,
        is_primary: r.is_primary,
      })));
    } else {
      setPayrollCategory(null);
      setDateJoined(null);
      setPostings([]);
    }
    setCongregations((cg as { id: string; name: string }[]) ?? []);
    setSalaries((s as PayrollSalary[]) ?? []);
    setLoans((ln as EmployeeLoan[]) ?? []);
    setLoanRepayments((reps as LoanRepayment[]) ?? []);
    setAllowances((allw as AllowancePv[]) ?? []);
    setAllowanceTemplate(((tmpl as Record<string, unknown>[]) ?? [])[0] ?? null);
    setPcbBands(((bands ?? []) as Record<string, unknown>[]).map(b => ({
      from: Number(b.from_amount), to: b.to_amount === null ? null : Number(b.to_amount),
      m: Number(b.m), ratePct: Number(b.rate_pct),
      bCat13: Number(b.b_cat_1_3), bCat2: Number(b.b_cat_2),
    })));
    setPcbReliefs(reliefRow ? {
      individual: Number((reliefRow as Record<string, unknown>).individual),
      spouse: Number((reliefRow as Record<string, unknown>).spouse),
      perChild: Number((reliefRow as Record<string, unknown>).per_child),
      perChildInCollege: Number((reliefRow as Record<string, unknown>).per_child_college),
      epfCap: Number((reliefRow as Record<string, unknown>).epf_cap),
      minimumWithheld: Number((reliefRow as Record<string, unknown>).minimum_withheld),
    } : null);
    setLoading(false);
    // `year` included: the MTD tables are keyed by year, so stepping the
    // sheet to another one has to fetch that year's bands and reliefs.
  }, [supabase, id, year]);

  useEffect(() => { load(); }, [load]);

  /**
   * A new allowance for this person.
   *
   * Created as a recurring PV in the same group as the others, because that is
   * what the monthly bundle is built from. Nothing about payroll changes: the
   * allowance is not salary, is not taxed as salary, and does not touch the
   * EPF or SOCSO base.
   */
  async function addAllowance() {
    if (!emp) return;
    const name = newAllowance.name.trim();
    const amount = parseFloat(newAllowance.amount);
    if (!name) { notify.fail("Give the allowance a name."); return; }
    if (!Number.isFinite(amount) || amount <= 0) { notify.fail("Enter an amount."); return; }

    const t = allowanceTemplate ?? {};
    const row: Record<string, unknown> = {
      name, amount, employee_id: emp.id,
      payee_name: emp.full_name,
      frequency: (t.frequency as string) ?? "MONTHLY",
      group_name: (t.group_name as string) ?? null,
      active: true,
      // Where the church already pays the others from, so the new one is
      // remitted the same way rather than needing a bank account typed again.
      payment_method: (t.payment_method as string) ?? null,
      pv_type: (t.pv_type as string) ?? null,
      ministry: (t.ministry as string) ?? null,
      dept: (t.dept as string) ?? null,
      purpose: `${name} — ${emp.full_name}`,
      created_by: (await supabase.auth.getSession()).data.session?.user?.email ?? "",
    };
    setAddingAllowance(true);
    const { data, error } = await supabase.from("recurring_pvs").insert(row).select("id");
    setAddingAllowance(false);
    if (error) { notify.fail("Could not add the allowance", error.message); return; }
    if (!data?.length) { notify.fail("Not added", "Your role cannot create recurring payments."); return; }
    setNewAllowance({ name: "", amount: "" });
    notify.ok(`${name} added`, `${formatCurrency(amount)} — it will appear on the next recurring PV.`);
    load();
  }

  /**
   * Take an allowance off.
   *
   * One that has never been paid is deleted outright — it was a mistake and
   * leaving it would only confuse. One that has been on a PV is stopped
   * instead: its history belongs to vouchers that were raised and possibly
   * paid, and deleting the row would leave those pointing at nothing.
   */
  function removeAllowance(a: AllowancePv) {
    const everRun = !!a.current_pv_no;
    setConfirmAsk({
      title: everRun ? `Stop "${a.name}"?` : `Delete "${a.name}"?`,
      label: everRun ? "Stop it" : "Delete it",
      body: (
        <>
          <p className="font-medium text-stone-700">{formatCurrency(Number(a.amount))} a month</p>
          <p>
            {everRun
              ? `It has already been on ${a.current_pv_no}, so the record is kept and no further payment is made.`
              : "It has never been paid, so nothing is kept."}
          </p>
        </>
      ),
      run: async () => {
        setSavingAllowance(a.id);
        const q = everRun
          ? supabase.from("recurring_pvs").update({ active: false, updated_at: new Date().toISOString() }).eq("id", a.id)
          : supabase.from("recurring_pvs").delete().eq("id", a.id);
        const { data, error } = await q.select("id");
        setSavingAllowance(null);
        if (error) { notify.fail("Could not change the allowance", error.message); return; }
        if (!data?.length) { notify.fail("Not changed", "Your role cannot edit recurring payments."); return; }
        notify.ok(everRun ? `${a.name} stopped` : `${a.name} deleted`,
          everRun ? "No further payment will be made." : "It had never been paid, so nothing was kept.");
        load();
      },
    });
  }

  /**
   * Writes straight to the recurring PV. Nothing is copied into payroll, so
   * the recurring expenses page shows the new figure immediately and the next
   * monthly bundle picks it up without a second edit.
   */
  async function saveAllowance(a: AllowancePv) {
    const raw = allowanceEdit[a.id] ?? String(a.amount ?? "");
    const amount = parseFloat(raw);
    if (!Number.isFinite(amount) || amount < 0) { notify.fail("Enter an amount."); return; }
    setSavingAllowance(a.id);
    const renamed = (nameEdit[a.id] ?? "").trim();
    const patch: Record<string, unknown> = { amount, updated_at: new Date().toISOString() };
    if (renamed && renamed !== a.name) patch.name = renamed;
    const { data, error } = await supabase.from("recurring_pvs")
      .update(patch).eq("id", a.id).select("id");
    setSavingAllowance(null);
    if (error) { notify.fail("Could not save the allowance", error.message); return; }
    // A policy that refuses filters rows rather than raising — saying "saved"
    // when nothing was written is how the ROS numbers were lost.
    if (!data?.length) { notify.fail("Not saved", "Your role cannot edit recurring payments."); return; }
    setAllowanceEdit(e => { const n = { ...e }; delete n[a.id]; return n; });
    setNameEdit(e => { const n = { ...e }; delete n[a.id]; return n; });
    notify.ok(`${renamed || a.name} updated`, `${formatCurrency(amount)} — it will show on the next recurring PV.`);
    load();
  }

  /**
   * The qualification the basic is set against, for the sheet's make-up block.
   *
   * LCM sets base salary by the qualification somebody holds, so this says
   * where the Basic above it came from. It is read here rather than in the
   * revision modal, which loads the same two tables for its own purposes —
   * the sheet can be opened without ever touching that form.
   *
   * Both tables are empty in production as this is written, and no employee
   * carries a code, so for now this resolves to null for everybody and the
   * sheet says so rather than leaving the line out.
   *
   * Up here with the other hooks, above the two early returns for loading
   * and for an employee that does not exist. Read below them it would be a
   * hook called on some renders and not others, which is not a lint
   * preference — React matches hooks to their state by call order, and the
   * render after the loading one would hand this state to somebody else.
   */
  const [rungs, setRungs] = useState<QualificationRung[]>([]);
  const [scalePoints, setScalePoints] = useState<SalaryPoint[]>([]);
  useEffect(() => {
    (async () => {
      const [{ data: q }, { data: p }] = await Promise.all([
        supabase.from("qualifications").select("code, label, rank").order("rank"),
        supabase.from("qualification_salary_points").select("qualification_code, base_salary, effective_from"),
      ]);
      setRungs((q ?? []) as QualificationRung[]);
      setScalePoints((p ?? []) as SalaryPoint[]);
    })();
  }, [supabase]);
  if (loading) return <div className="max-w-4xl mx-auto px-4 py-16 text-center text-stone-400 text-sm">Loading…</div>;
  if (!emp) return <div className="max-w-4xl mx-auto px-4 py-16 text-center text-stone-400 text-sm">Employee not found.</div>;

  /** The correction already standing against one figure in one month. */
  const adjFor = (m: number, c: AdjustmentCategory): PayrollAdjustment | null =>
    adjustmentsFor(m).find(a => a.category === c) ?? null;

  const current = salaries[0] ?? null;
  // `salaries` is newest first, so the last of them is the earliest on record.
  const earliestSalary = salaries.length > 0 ? salaries[salaries.length - 1] : null;

  /**
   * The salary in force for a month of this year.
   *
   * The sheet used to put the newest salary against every month, so a rise
   * effective in November was shown as though it had been paid since January —
   * eleven months of a figure nobody was on. A revision is dated, and the sheet
   * has to read those dates or it contradicts the payslips it is there to be
   * checked against.
   *
   * Months before the earliest record fall back to it rather than emptying.
   * A record effective 1 August does not mean somebody was unpaid until
   * August; it means that is the earliest figure held, because the import
   * brought one run's worth of history across. Showing nothing for the months
   * before it would be a different wrong answer, and a louder one.
   */
  const salaryInForceFor = (m: number): PayrollSalary | null =>
    inForceOrEarliest(salaries, year, m);

  /**
   * Probation, and where it ended.
   *
   * The two amounts are the salary rows either side of the confirmation date,
   * so nothing here holds a figure. What it holds is the line: which months of
   * the sheet are probation, and whether the confirmed salary was ever keyed.
   * A sheet that steps up mid-year is a confirmation or a mistake, and until
   * this there was no way to tell them apart.
   */
  /**
   * Has any salary revision been recorded for the year being shown?
   *
   * A sheet for a year with no revision of its own is not wrong — it is the
   * salary in force, continuing, which is what somebody is actually paid
   * until a new one is keyed. It just looks identical to the year before and
   * says nothing about why, so the reading somebody reaches for is "the
   * increment has gone missing" when the truth is "the increment has not been
   * awarded yet". One is a bug to chase; the other is 54 figures to key off
   * the paper record.
   *
   * A row on its own is not enough to answer it. 49 of the 66 salary rows on
   * record change no figure at all — the September import left one per
   * person and the employee-edit path added more — and two of those sit in a
   * later increment period than the row before them. Counting those as "the
   * year was revised" would silence this notice for exactly the people whose
   * history is least trustworthy.
   */
  const changedSomething = (i: number): boolean => {
    const s = salaries[i];
    const prev = salaries[i + 1];               // salaries run newest first
    if (!prev) return true;                     // the first record is a change from nothing
    return COMPONENTS.some(c => Number(s[c.key]) !== Number(prev[c.key]));
  };
  const revisionForYear = salaries.some((s, i) =>
    incrementAwardYear(s.effective_from, emp.date_commenced, emp.increment_month_override) === year
    && changedSomething(i));
  /** The revision these figures are continuing, when it belongs to an earlier year. */
  const continuingFrom = revisionForYear ? null
    : salaries.find(s => {
        const y = incrementAwardYear(s.effective_from, emp.date_commenced, emp.increment_month_override);
        return y !== null && y < year;
      }) ?? null;

  /**
   * A year nobody has revised yet, shown as though they had.
   *
   * Without this the sheet repeats last year: the award already given rolls
   * into the accumulated column and the year's own column reads nil, so the
   * gross, the EPF, the SOCSO and the net are all last year's and the sheet
   * is no use for working out what next year costs. Which is most of what a
   * forward year is opened for.
   *
   * So where no revision has been recorded, one is assumed: the same
   * increment again, dated to this person's own increment month. Not
   * January for everybody — a July-cycle award is not payable in the January
   * before it opens, and projecting it into those months would reintroduce
   * the fault that once withheld six months of increment a year.
   *
   * The amount is their own last award and nothing else. Increments here run
   * from RM15 to RM300 and 32 people get none at all, so there is no church
   * figure to apply; carrying forward what they last had is the only
   * assumption the record supports. Somebody who had none is projected none.
   *
   * It is a projection. The moment a real revision is keyed for the year
   * this stops entirely — the stored row is in force and nothing is assumed.
   */
  const projectedIncrement = (() => {
    if (!emp) return 0;
    const inForce = salaryInForceFor(1);
    if (!inForce) return 0;
    // Only where the year has nothing of its own; see revisionForYear below.
    return Number(inForce.increment_current) || 0;
  })();

  /**
   * The salary each month is computed from — the stored row, or the assumed
   * one for a year nobody has revised. Everything downstream reads this: the
   * gross, the statutory contributions, the net, the PCB suggestion and the
   * printed sheet, so the projection cannot show in one and not another.
   */
  const salaryForMonth = (m: number): PayrollSalary | null => {
    const s = salaryInForceFor(m);
    if (!s || !continuingFrom || projectedIncrement <= 0) return s;
    const effMonthFor = incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override);
    return {
      ...s,
      // Last year's award has become part of what has accumulated, and this
      // year's is the assumed one on top of it.
      increment_carried: round2(Number(s.increment_carried) + Number(s.increment_current)),
      increment_current: projectedIncrement,
      // Dated to the increment month, so a July-cycle award is still withheld
      // in the January to June before its period opens.
      effective_from: `${year}-${String(effMonthFor).padStart(2, "0")}-01`,
    } as PayrollSalary;
  };

  const probation = probationFacts(emp, salaries);
  // Total service, which for somebody who left and came back is not the
  // same as the engagement the payroll computes from.
  const service = serviceSpan(emp);
  const probationMonth = (m: number) => isProbationMonth(emp, year, m);

  /** Months of this year that sit before anything on record. */
  const inferredBefore: string | null =
    earliestSalary && !inForceFor(salaries, year, 1) ? earliestSalary.effective_from : null;
  // "Other" is where a pastor sits until their congregation is recorded, so it
  // falls back to the department rather than printing a dash beside the word.
  const posting = emp.posting_type === "CHURCH" ? emp.church_name : emp.department;

  // Computed yearly grid: 12 months + 13th month, with increment timing & editable rates.
  // Current-year increment takes effect in Jan (joined before July) or July (joined after July).
  // Persistence with runs arrives in Phase 5.
  const fullGrossVal = current ? grossOf(current) : 0;
  const effMonth = incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override);

  /**
   * Which half-year this person's increment runs on, in words.
   *
   * LCM pays the yearly increment from January to anybody taken on in the
   * first half of a year, and from July to anybody taken on in the second —
   * so the second group's increment year runs July to June. The arithmetic
   * has always done this; saying it is newer, and it is said wherever the
   * increment figure is read rather than only where it is typed.
   */
  const incrementCycle = {
    month: MONTHS[effMonth - 1],
    label: effMonth === 1 ? "Jan–Dec" : "Jul–Jun",
    why: emp.increment_month_override != null
      ? "Set by hand on this record."
      : emp.date_commenced
        ? `Commenced ${fmtDate(emp.date_commenced)}, in the ${effMonth === 1 ? "first" : "second"} half of the year.`
        : "No commencement date on record, so January is assumed.",
    assumed: emp.increment_month_override == null && !emp.date_commenced,
    overridden: emp.increment_month_override != null,
  };
  const eplForMonth = (m: number) => loans.reduce((s, ln) => s + installmentForMonth(ln, year, m), 0);

  // Corrections landing in a given month, in the shape calcLine wants. Passing
  // them in rather than patching the result is what makes every figure that
  // derives from them — net, total contributions, LCM's cost — come out right
  // without this page knowing how any of them are worked out.
  const yearPayItems = customItems.filter(it =>
    Array.from({ length: 13 }, (_, i) => i + 1).some(m => itemAppliesToMonth(it, year, m)));

  const adjustmentsFor = (m: number) => adjustments.filter(a => a.month === m);
  const adjInput = (m: number) => adjustmentsFor(m)
    .map(a => ({ category: a.category, amount: Number(a.amount), reason: a.reason }));
  /** What the corrections come to for one figure in one month — 0 if untouched. */
  const adjAmt = (m: number, c: AdjustmentCategory) =>
    adjustmentsFor(m).filter(a => a.category === c).reduce((t, a) => t + Number(a.amount), 0);
  /** The reasons behind a corrected cell, for its tooltip. */
  const adjWhy = (m: number, c: AdjustmentCategory) =>
    adjustmentsFor(m).filter(a => a.category === c)
      .map(a => `${Number(a.amount) > 0 ? "+" : "−"}${num(Math.abs(Number(a.amount)))} — ${a.reason}`)
      .join("\n");
  function deletePayItem(it: PayrollEmployeeCustomItem) {
    const span = it.is_recurring
      ? (it.recur_until_year
          ? `${monthShort(it.month)} ${it.year} to ${monthShort(it.recur_until_month ?? 13)} ${it.recur_until_year}`
          : `${monthShort(it.month)} ${it.year} onwards`)
      : `${monthShort(it.month)} ${it.year}`;
    setConfirmAsk({
      title: `Remove "${it.label}"?`,
      label: "Remove it",
      body: (
        <>
          <p className="font-medium text-stone-700">
            {it.type === "allowance" ? "Allowance" : "Deduction"} of {num(Number(it.amount))} · {span}
          </p>
          <p>Months already paid are not changed — a finalised run keeps the figures it was finalised with.</p>
        </>
      ),
      run: async () => {
        const { error } = await supabase.from("payroll_employee_custom_items").delete().eq("id", it.id);
        if (error) { notify.fail("Could not remove it", error.message); return; }
        await logPayrollAudit(supabase, {
          action: "PAY_ITEM_DELETED", employeeId: id, entity: emp?.full_name ?? "",
          detail: `${it.type} "${it.label}" ${num(Number(it.amount))} (${span}) removed`,
        });
        await refreshCustomItems();
        notify.ok(`${it.label} removed`, `${it.type === "allowance" ? "Allowance" : "Deduction"} · ${span}`);
      },
    });
  }

  function deleteAdjustment(a: PayrollAdjustment) {
    const signed = `${Number(a.amount) > 0 ? "+" : "−"}${num(Math.abs(Number(a.amount)))}`;
    setConfirmAsk({
      title: "Remove this adjustment?",
      label: "Remove it",
      body: (
        <>
          <p className="font-medium text-stone-700">
            {monthShort(a.month)} {a.year} · {adjustmentLabel(a.category)}{" "}
            <span className={`font-mono font-bold ${Number(a.amount) > 0 ? "text-red-600" : "text-green-700"}`}>
              {signed}
            </span>
          </p>
          {a.reason && <p className="italic text-stone-500">&ldquo;{a.reason}&rdquo;</p>}
          <p>The month goes back to what the rate table produces.</p>
        </>
      ),
      run: async () => {
        const { error } = await supabase.from("payroll_adjustments").delete().eq("id", a.id);
        if (error) { notify.fail("Could not remove the adjustment", error.message); return; }
        await logPayrollAudit(supabase, {
          action: "ADJUSTMENT_DELETED", employeeId: id, entity: emp?.full_name ?? "",
          detail: `${monthShort(a.month)} ${a.year} · ${adjustmentLabel(a.category)} ${num(Number(a.amount))} removed (was: ${a.reason})`,
        });
        await refreshAdjustments();
        notify.ok("Adjustment removed", `${monthShort(a.month)} ${a.year} · ${adjustmentLabel(a.category)} ${signed}`);
      },
    });
  }

  /** Tint and tooltip for a cell the corrections have moved. */
  const adjCell = (m: number, c: AdjustmentCategory) =>
    adjAmt(m, c) !== 0
      ? { className: " bg-amber-100/70 font-semibold text-amber-900", title: adjWhy(m, c) }
      : { className: "", title: undefined as string | undefined };
  /**
   * Whether this person is owed a 13th month for the year, and how much of one.
   *
   * Worked out once rather than per month: it depends on the year and the
   * employee, not on which month is being drawn, and the sheet shows the reason
   * beside the row whether or not anything is paid.
   */
  /**
   * The rows the bonus is worked out from.
   *
   * The stored rows know nothing about a projected increment, so on a year
   * with no revision of its own the twelve lines carried the projection and
   * the bonus did not -- a thirteenth month quietly short by the increment.
   * Handing it the projected December puts the two back in step.
   *
   * From 2027 only. This is the correction that actually moves the figure --
   * the base rule alone changes nothing for anybody whose stored salary held
   * still all year, which is most people -- so it is held at the same
   * boundary as the rest. A 2026 sheet shows the bonus 2026 was paid.
   */
  const salariesForThirteenth = (() => {
    if (year < THIRTEENTH_BASE_FROM_YEAR) return salaries;
    const december = salaryForMonth(12);
    return december && projectedIncrement > 0 ? [...salaries, december] : salaries;
  })();

  const thirteenthDue = thirteenthMonthFor(
    {
      payrollCategory, is_orang_asli: emp.is_orang_asli,
      date_commenced: emp.date_commenced, resigned_date: emp.resigned_date,
    },
    year, salariesForThirteenth);

  /**
   * One month's arithmetic. Taken out of the sheet so it can be asked a second
   * question — what would this figure be without the adjustment being written —
   * which is what somebody typing a figure rather than a difference needs to
   * see. The sheet itself passes its own adjustments and is unchanged.
   */
  const lineForMonth = (m: number, adj: ReturnType<typeof adjInput>): CalcLine | null => {
    const sal = salaryForMonth(m);
    if (!sal) return null;
    // The 13th month is a payment of its own: no loan instalment, and paid
    // only to those entitled to it. Who that is, and how much of a month they
    // get, is `lib/payroll/thirteenth-month.ts` — Orang Asli none, pastors all
    // or nothing on twelve months of service, everyone else pro-rated with six
    // months the floor. Nothing entitled is an empty row, not a zero one.
    if (m === 13) {
      if (!thirteenthDue.entitled) return null;
      return calcLine({
        // The 13th month is paid on December's salary, being a payment for the
        // year rather than a fourteenth month of it — times the fraction of it
        // earned, which is 1 for everybody who was here the whole year.
        // Without the STM allowance: a 13th month is a thirteenth of the
        // wage, and a secondment allowance is not wage.
        // One month's pay averaged over the months served, not December's
        // alone. The same figure for anybody whose salary held still; for
        // anybody whose moved, the difference between a bonus earned over a
        // year and one paid at whatever rate December happened to be on.
        gross: round2(thirteenthDue.base * thirteenthDue.fraction),
        // The standing items that earn a thirteenth payment, at the fraction
        // being paid. December's, because the bonus is paid on December's
        // salary, plus anything keyed to the 13th month itself. Only items
        // marked as part of the bonus survive thirteenthMonthItems: a salary
        // difference is wages owed for an earlier period and earns one, while
        // a cost-of-living allowance pays for the months it is lived through.
        // calcLine adds these to the gross above, so they are not added twice.
        //
        // Selected from every item rather than by joining customItemsByMonth's
        // December and 13th lists. An item running "until the 13th month" is
        // in both of those, and joining them paid it twice — 870 of
        // outstanding salary came out as 1,740. itemsForRun counts it once,
        // and is what the payroll run uses, so the two cannot disagree.
        customItems: thirteenthMonthItems(
          itemsForRun(customItems, year, 13).map(toCalcItem),
          thirteenthDue.fraction,
        ),
        age: ageAt(emp.dob, year, 12),
        payrollCategory, isOrangAsli: emp.is_orang_asli,
        voluntaryEpf: Number(emp.epf_voluntary_ee_amount) || 0,
        skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner, epfForeignerElected: emp.epf_foreigner_elected,
        epfOver60Contributing: emp.epf_over60_contributing,
        epfRetireeContract: emp.epf_retiree_contract,
        manualPcb: pcb[12] || bonusPcbAmount,
        eplDeduction: 0,
        is13thMonth: true,
        rates,
        bands,
        adjustments: adj,
      });
    }
    const days = monthDays(emp.date_commenced, emp.resigned_date, year, m);
    return calcLine({
      // The sheet is the same arithmetic as a run, so a month somebody joined
      // or left part-way through is pro-rated here too. Without this the
      // sheet and the run disagree about the same month, and the sheet is
      // what people check the run against.
      // The salary row's own effective date says which increment period this
      // month belongs to, so an increment granted for July 2026 to June 2027
      // goes on being paid through that June rather than being withheld again
      // every January.
      gross: grossForMonth(sal, emp.date_commenced, m, false, emp.increment_month_override, days,
        { year, effectiveFrom: sal.effective_from }),
      // Unpaid days come off after the statutory figures, so they are passed
      // rather than folded into the gross above. See calc.ts.
      unpaidLeave: { days: Number(unpaidByMonth[m]?.days) || 0, daysInMonth: days.daysInMonth },
      age: ageAt(emp.dob, year, m),
      month: m,
      bands,
      payrollCategory, isOrangAsli: emp.is_orang_asli,
      voluntaryEpf: Number(emp.epf_voluntary_ee_amount) || 0,
      skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner, epfForeignerElected: emp.epf_foreigner_elected,
      epfOver60Contributing: emp.epf_over60_contributing,
      epfRetireeContract: emp.epf_retiree_contract,
      manualPcb: pcb[m - 1] || 0,
      eplDeduction: eplForMonth(m),
      // Withheld and remitted to PTPTN. Off take-home after the statutory
      // figures, exactly as a loan instalment is.
      ptptnDeduction: ptptnForMonth(m),
      is13thMonth: false,
      rates,
      customItems: (customItemsByMonth[m] ?? []).map(toCalcItem),
      adjustments: adj,
    });
  };

  const monthLines: CalcLine[] = current
    ? MONTHS.map((_, i) => lineForMonth(i + 1, adjInput(i + 1))!).filter(Boolean)
    : [];

  /**
   * What the MTD calculation makes of each month, where nobody has said.
   *
   * Computed from the line the sheet already has, so the EPF that comes off
   * the chargeable income is the EPF this person actually pays — their age
   * and scheme decide it, and 11% of gross is only right for some of them.
   *
   * A month is suggested as though the whole year ran at that month's figures,
   * which is what the method does for somebody with no prior months: the use
   * for this is a year that has not started.
   */
  /**
   * What the MTD calculation makes of each month, where nobody has said.
   *
   * NOT a hook. It sits below the early returns for loading and for an
   * employee that could not be found, so as a useMemo it ran on some renders
   * and not others — React counts hooks and the page died with error #310 on
   * every load. Thirteen calls to a pure function do not need memoising; a
   * plain value cannot be called conditionally and so cannot do this again.
   */
  const pcbSuggestions = ((): Record<number, number> => {
    if (!emp || !pcbReliefs || pcbBands.length === 0) return {} as Record<number, number>;
    const category = categoryFor(emp.marital_status, emp.spouse_working);
    const out: Record<number, number> = {};
    for (let m = 1; m <= 12; m++) {
      const line = monthLines[m - 1];
      if (!line || line.gross <= 0) continue;
      const s = suggestPcb({
        category,
        childrenUnder18: Number(emp.children_under_18) || 0,
        childrenInCollege: Number(emp.children_in_college) || 0,
        monthGross: line.gross, monthEpf: line.epf.ee,
        futureMonthGross: line.gross, futureMonthEpf: line.epf.ee,
        monthsRemaining: 12 - m,
      }, pcbBands, pcbReliefs);
      out[m] = s.amount;
    }
    return out;
  })();

  /**
   * Married with no children recorded, which makes a suggestion too high.
   *
   * Child relief comes off the chargeable income, so a family nobody has
   * keyed reads as no family and the figure overstates the deduction. Five of
   * the eighty-four active records carry a child; that is a record-keeping
   * gap rather than a childless church, and the suggestion says so instead of
   * quietly asking for too much tax.
   */
  const pcbRecordThin = !!emp
    && (emp.marital_status ?? "").trim().toLowerCase() === "married"
    && (Number(emp.children_under_18) || 0) === 0
    && (Number(emp.children_in_college) || 0) === 0;

  /**
   * The tax the bonus adds to the year.
   *
   * A bonus is additional remuneration: LHDN works the year out without it,
   * works it out again with it, and the difference is withheld in the month
   * it is paid. Nothing computed it before, so a thirteenth month withheld
   * whatever Finance had keyed against it by hand, or nothing at all.
   *
   * Unlike the monthly suggestion this is applied. There is no round figure
   * for anybody to choose here -- the rule has no discretion in it -- and a
   * figure keyed against the month still wins.
   *
   * Safe to read monthLines above: only the thirteenth line consults this,
   * and the twelve are drawn before it.
   */
  const bonusPcbAmount = ((): number => {
    if (!emp || !thirteenthDue.entitled) return 0;
    return bonusPcbForYear({
      emp, payrollCategory, salaryRows: salariesForThirteenth, year,
      bonusGross: round2(thirteenthDue.base * thirteenthDue.fraction),
      bonusFraction: thirteenthDue.fraction, customItems,
      rates, bands, pcbBands, pcbReliefs,
    });
  })();

  /**
   * The thirteen figures everything downstream reads.
   *
   * pcbView is memoised before monthLines exists, so the bonus cannot be in
   * it. It is folded in here instead, and this is what the sheet, the net
   * and the printed statement are drawn from.
   */
  const pcbFinal = pcb.map((v, i) => (i === 12 ? (v || bonusPcbAmount) : v));

  /**
   * The same thirteen, with the suggestion attached for display.
   *
   * Separate from pcbView on purpose. That one feeds calcLine and the printed
   * statement and must not carry a figure nobody agreed to; this one is only
   * ever read by the cells.
   */
  const pcbDisplay = Array.from({ length: 13 }, (_, i) =>
    pcbForMonth(i + 1, paidPcb[i + 1], keyedPcb[i + 1], Number(emp?.fixed_pcb ?? 0),
                pcbSuggestions[i + 1], i === 12 ? bonusPcbAmount : null));



  /**
   * The month being paid now, and the one after it.
   *
   * LCM pays on the 2nd of the month for that same month, so on any day in
   * November the November salary has already gone out and December's is the
   * next one to prepare. Both are shown because the question Finance actually
   * asks is "what did this person get, and what are they about to get" — and
   * answering it meant opening the yearly sheet and counting rows.
   *
   * Only within the year on screen. A sheet open on 2025 is being read as
   * history, and showing it "this month" would be answering about a year
   * nobody asked about.
   */
  const today = new Date();
  const payRun = (() => {
    if (today.getFullYear() !== year) return null;
    const m = today.getMonth() + 1;
    const payDate = (mm: number, yy: number) =>
      new Date(yy, mm - 1, 2).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
    return {
      now: { month: m, label: MONTHS[m - 1], line: monthLines[m - 1] ?? null, paid: payDate(m, year) },
      next: m < 12
        ? { month: m + 1, label: MONTHS[m], line: monthLines[m] ?? null, paid: payDate(m + 1, year) }
        // January is next year's sheet, next year's rates and possibly next
        // year's salary. Saying so beats guessing it from this year's.
        : null,
    };
  })();
  /**
   * What a figure stands at for a month, leaving out the adjustments of that
   * category. Only that category is set aside: a correction to EPF must not
   * quietly re-open one made to PCB in the same month.
   *
   * Null where there is no salary to compute from, in which case the form asks
   * for the difference instead of the figure, there being nothing to subtract
   * a target from.
   */
  /**
   * The statutory figures a given gross would produce for a month.
   *
   * Computed rather than adjusted: an adjustment lands after the formulas and
   * never feeds back into them, so keying a new gross does not of itself move
   * EPF or SOCSO. That is the right default — a correction to one figure
   * should not quietly become four — but it is the wrong default when the
   * gross itself was what changed, because then every statutory figure on the
   * month is derived from a wage nobody is being paid.
   *
   * So this asks the arithmetic what the month WOULD come to at that wage, and
   * `followGross` writes the difference as ordinary corrections. They are
   * ordinary on purpose: each is named, each shows in the list below the
   * sheet, and each can be typed over afterwards.
   */
  const statutoryAtGross = (m: number, gross: number): CalcLine | null => {
    const sal = salaryForMonth(m);
    if (!sal) return null;
    const is13 = m === 13;
    const days = monthDays(emp.date_commenced, emp.resigned_date, year, is13 ? 12 : m);
    return calcLine({
      gross,
      age: ageAt(emp.dob, year, is13 ? 12 : m),
      month: is13 ? undefined : m,
      payrollCategory, isOrangAsli: emp.is_orang_asli,
      voluntaryEpf: Number(emp.epf_voluntary_ee_amount) || 0,
      skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner, epfForeignerElected: emp.epf_foreigner_elected,
      epfOver60Contributing: emp.epf_over60_contributing,
      epfRetireeContract: emp.epf_retiree_contract,
      manualPcb: 0, eplDeduction: 0, is13thMonth: is13,
      unpaidLeave: { days: 0, daysInMonth: days.daysInMonth },
      rates, bands,
    });
  };

  /** The statutory columns that follow the wage. PCB does not — it is keyed. */
  const FOLLOWS_GROSS: AdjustmentCategory[] =
    ["EPF_EE", "EPF_ER", "SOCSO_EE", "SOCSO_ER", "SKBBK", "EIS_EE", "EIS_ER"];

  /**
   * Bring the statutory figures with a gross that has just been keyed.
   *
   * Each becomes its own named correction, so the sheet goes on showing the
   * computed figure, the correction and the result separately — and so any of
   * them can be typed over afterwards if the church's position differs.
   *
   * PCB is deliberately untouched. There is no LHDN schedule here; it is keyed
   * by hand, and a figure invented for it would be a tax deduction nobody
   * chose. The caller says so on screen instead.
   */
  async function followGross(m: number, newGross: number) {
    const target = emp ? statutoryAtGross(m, newGross) : null;
    if (!emp || !target) return;
    const { data: { session } } = await supabase.auth.getSession();
    const by = session?.user?.email ?? "";
    const wanted: [AdjustmentCategory, number][] = FOLLOWS_GROSS.map(c => [c, figureOf(target, c)]);

    for (const [category, want] of wanted) {
      const before = figureBefore(m, category);
      if (before === null) continue;
      const delta = round2(want - before);
      const existing = adjFor(m, category);
      if (Math.abs(delta) < 0.005) {
        // Already where it should be: drop any correction that was holding it
        // somewhere else, rather than leaving a stale one behind.
        if (existing) await supabase.from("payroll_adjustments").delete().eq("id", existing.id);
        continue;
      }
      const row = {
        employee_id: emp.id, year, month: m, category, amount: delta,
        reason: `Followed the gross set to ${num(newGross)}`,
      };
      if (existing) {
        await supabase.from("payroll_adjustments")
          .update({ ...row, updated_at: new Date().toISOString() }).eq("id", existing.id);
      } else {
        await supabase.from("payroll_adjustments").insert({ ...row, created_by: by });
      }
    }
    await logPayrollAudit(supabase, {
      action: "ADJUSTMENT_ADDED", employeeId: emp.id, entity: emp.full_name,
      detail: `${monthShort(m)} ${year} · gross set to ${num(newGross)} — EPF, SOCSO, EIS and SKBBK `
            + `followed it. PCB is keyed by hand and was not changed.`,
    });
    await refreshAdjustments();
    notify.info("Statutory figures followed the gross",
      "EPF, SOCSO, EIS and SKBBK were recalculated. PCB is keyed by hand — check it against LHDN.");
  }

  const figureBefore = (m: number, c: AdjustmentCategory): number | null => {
    const line = lineForMonth(m, adjInput(m).filter(a => a.category !== c));
    return line ? figureOf(line, c) : null;
  };

  // Null where no 13th month is due — Orang Asli, a pastor short of twelve
  // months, anyone short of six. The same function as every other month, so
  // the sheet and the form can never disagree about what the bonus comes to.
  const thirteenth: CalcLine | null = lineForMonth(13, adjInput(13));
  const allLines = thirteenth ? [...monthLines, thirteenth] : monthLines;
  // The month is handed to the picker as well as the line, because the gross
  // breakdown needs to know which month it is reading. allLines is the twelve
  // in order, with the 13th month appended where one is due.
  const sum = (pick: (l: CalcLine, month: number) => number) =>
    allLines.reduce((s, l, i) => s + pick(l, i < 12 ? i + 1 : 13), 0);

  // Unique custom item columns across the year, in first-appearance order
  const customCols: { label: string; type: "allowance" | "deduction"; inGross: boolean }[] = [];
  const _customSeen = new Set<string>();
  for (let _m = 1; _m <= 13; _m++) {
    for (const _ci of customItemsByMonth[_m] ?? []) {
      // Keyed by name AND direction, as the run page already does. Keyed by name
      // alone, an allowance and a deduction sharing one collapsed into a column.
      const _k = `${_ci.label}|${_ci.type}`;
      if (!_customSeen.has(_k)) {
        _customSeen.add(_k);
        customCols.push({ label: _ci.label, type: _ci.type, inGross: !!_ci.in_gross });
      }
    }
  }

  /**
   * The column's figure for a month.
   *
   * Sums every matching row rather than taking the first. calcLine adds them
   * all, so a first-match column disagreed with the net beside it the moment
   * two rows shared a name — which is what happens when a standing allowance is
   * topped up for a single month. Matched on direction too, so an allowance and
   * a deduction sharing a name cannot cancel each other out.
   */
  function customAmt(monthNum: number, col: { label: string; type: "allowance" | "deduction" }): number {
    // The 13th row reads the line that was computed, not the item rows. Only
    // some items earn a thirteenth payment and those that do are paid at the
    // fraction of the bonus being paid, so re-deriving the figure here would
    // be a second answer to a question calcLine has already answered — and
    // the column would disagree with the gross beside it.
    if (monthNum === 13) {
      return (thirteenth?.customItems ?? [])
        .filter(i => i.label === col.label && i.type === col.type)
        .reduce((t, i) => t + Number(i.amount), 0);
    }
    return (customItemsByMonth[monthNum] ?? [])
      .filter(i => i.label === col.label && i.type === col.type)
      .reduce((t, i) => t + Number(i.amount), 0);
  }
  function customColTotal(col: { label: string; type: "allowance" | "deduction" }): number {
    return Array.from({ length: 13 }, (_, i) => i + 1).reduce((s, m) => s + customAmt(m, col), 0);
  }
  function customColSubTotal(col: { label: string; type: "allowance" | "deduction" }): number {
    return Array.from({ length: 12 }, (_, i) => i + 1).reduce((s, m) => s + customAmt(m, col), 0);
  }

  /**
   * The gross on a row, in the parts the sheet shows.
   *
   * Taken from grossBreakdownForMonth so the increment timing is decided in
   * one place, then reconciled to the figure the row actually prints — which
   * is not always the salary record's. Three things move it, and each is put
   * where it belongs rather than wherever makes the total work:
   *
   *  - A 13th month is a fraction of December's wage, so every part of the
   *    wage is that fraction. Taken from the entitlement, not inferred from
   *    the ratio of two grosses: that ratio stopped being the fraction the
   *    moment a custom item joined the bonus.
   *  - A custom item that is part of the gross is in the printed figure and
   *    not in the salary record, so it joins Allowances, beside the family
   *    and secondment ones. It used to land on Basic, as the only part that
   *    was ever adjusted to make the row add up — which read a basic of 3,200
   *    plus an 870 salary difference and a 450 cost-of-living allowance as a
   *    basic of 4,520, on the sheet and in the printed statement's breakdown.
   *  - Anything still unaccounted for is a correction Finance keyed against
   *    the month. That does land on Basic, because a correction is a sum of
   *    money and not a share of one.
   *
   * Either way the parts add up to the Gross beside them. Columns that nearly
   * add up would be worse than no columns.
   */
  const grossPartsFor = (m: number, line: CalcLine): GrossBreakdown | null => {
    const sal = salaryForMonth(m === 13 ? 12 : m) ?? salaryForMonth(m);
    if (!sal) return null;
    const is13 = m === 13;
    // A bonus averaged over the year needs its parts averaged the same way,
    // or they do not add up to the figure beside them and the balancing step
    // below puts the whole difference on the basic — which reads as a cut to
    // somebody's base salary that never happened. Null in the years the bonus
    // is simply December's pay, where there is nothing to average.
    const averaged = is13
      ? thirteenthMonthPartsForYear(
          salaries,
          { date_commenced: emp.date_commenced, resigned_date: emp.resigned_date },
          year, emp.increment_month_override)
      : null;
    const base = averaged ?? grossBreakdownForMonth(
      sal, emp.date_commenced, is13 ? 12 : m, is13, emp.increment_month_override,
      is13 ? null : monthDays(emp.date_commenced, emp.resigned_date, year, m),
      { year, effectiveFrom: sal.effective_from },
    );
    const fraction = is13 ? thirteenthDue.fraction : 1;
    const scaled: GrossBreakdown = fraction === 1 ? base : {
      basic: round2(base.basic * fraction),
      experience: round2(base.experience * fraction),
      carried: round2(base.carried * fraction),
      current: round2(base.current * fraction),
      allowances: round2(base.allowances * fraction),
      gross: round2(base.gross * fraction),
    };
    // Allowances up, deductions down — the figure calcLine actually moved the
    // gross by, already at the fraction a 13th month pays.
    const items = round2(line.customInGross);
    const withItems: GrossBreakdown = items === 0 ? scaled : {
      ...scaled,
      allowances: round2(scaled.allowances + items),
      gross: round2(scaled.gross + items),
    };
    if (round2(line.gross) === round2(withItems.gross)) return withItems;
    return {
      ...withItems,
      basic: round2(withItems.basic + (line.gross - withItems.gross)),
      gross: round2(line.gross),
    };
  };

  /** The code on the salary in force, falling back to the one on the person. */
  const qualificationCode = current?.qualification_code ?? emp?.qualification_code ?? null;
  const qualificationLabel = qualificationCode
    ? (rungs.find(r => r.code === qualificationCode)?.label ?? qualificationCode)
    : null;
  // As at the end of the sheet's year: the scale is revised from time to time,
  // and a 2026 sheet should quote the 2026 figure however many revisions have
  // happened since.
  const qualificationAmount = baseSalaryOn(qualificationCode, `${year}-12-31`, scalePoints);

  /** The year they started, for the heading on the carried-increment column. */
  const commencementYear = emp.date_commenced ? Number(emp.date_commenced.slice(0, 4)) : null;

  /**
   * Every column of the yearly sheet, in order, declared once.
   *
   * The header renders this and the rules between categories are counted off
   * it, so the two cannot disagree. They used to: the rule positions were a
   * hand-written list of indices, and when the unpaid-days column went in
   * nobody renumbered them, so every rule from there rightwards sat one column
   * to the left of where it belonged. A list of numbers describing a list of
   * columns will always eventually describe a different one.
   *
   * SKBBK is deliberately not a boundary. It keeps its own column and its own
   * tint, but it is filed on PERKESO's return as part of the same schedule as
   * SOCSO, so a thick rule either side would separate it from what it belongs
   * to. Unpaid days is not one either: it and EPL are both money off take-home
   * after the statutory figures, and they wear the same red.
   */
  /**
   * The rate a statutory column is actually running at, for its heading.
   *
   * Over the months the figure was CHARGED, not over the whole year. SKBBK
   * began in June 2026, so a year-long average would read 0.44% for a scheme
   * that is 0.75% -- a true number answering a question nobody asked. The
   * heading is read as "what rate is this person on", and that is what the
   * charged months give. Somebody who turns 60 mid-year blends 16% and 7%,
   * which is the honest answer to the same question.
   *
   * Nothing charged all year is 0%, said rather than left blank: a pastor
   * past 70 pays no EPF, and a column of zeroes with no rate beside it
   * looks like a figure that failed to load.
   */
  function sheetRate(pick: (l: CalcLine) => number): string {
    const charged = monthLines.filter(l => pick(l) > 0);
    if (charged.length === 0) {
      return monthLines.some(l => l.gross > 0) ? " 0%" : "";
    }
    const total = charged.reduce((t, l) => t + pick(l), 0);
    const base = charged.reduce((t, l) => t + l.gross, 0);
    const pc = pctOf(total, base);
    return pc === null ? "" : ` ${pc}%`;
  }

  /** Why the heading says what it says, for anyone checking it against a rate card. */
  const RATE_NOTE =
    "The rate this column actually ran at: what was charged, over the gross it was charged on, across the months it applied. SOCSO, EIS and SKBBK come from PERKESO’s band table rather than a percentage, so the figure is what the table took, not a published rate.";

  const sheetColumns: SheetColumn[] = [
    { bg: SHEET.month, label: "Month", align: "text-left", width: "w-14" },
    // What the gross is made of, then the gross itself. Asked for because a
    // single figure says what somebody is paid and nothing about why, and the
    // why is what a query about a payslip is nearly always about.
    { bg: SHEET.gross, group: "Gross", label: "Starting Base Salary", rule: true,
      title: "The starting base salary on the letter of appointment, before any increment. A month only part worked carries its shortfall here, so the four columns add up to the Gross beside them." },
    // Two columns, not one. "Everything awarded since you started" and "what
    // you were awarded this year" are different questions, and the second is
    // the one somebody asks when their pay changes mid-year — it is withheld
    // until its effective month, so the column is empty before it and not
    // after. Rolled together, the figure moved and nothing said why.
    { bg: SHEET.gross, group: "Increment", label: commencementYear ? `since ${commencementYear}` : "carried",
      title: commencementYear
        ? `Increments accumulated since ${commencementYear}, the year they commenced.`
        : "Increments accumulated before the current increment year." },
    { bg: SHEET.gross, group: "Increment", label: String(year),
      title: `The increment awarded for the ${year} increment year. Withheld until its effective month, so it is blank before then.` },
    { bg: SHEET.gross, group: "Gross", label: "Experience" },
    { bg: SHEET.gross, group: "Gross", label: "Allowances",
      title: "Family and STM allowances agreed in the salary record. Custom allowances keyed against a month have their own column." },
    { bg: SHEET.gross, label: "Gross", bold: true },
    { bg: SHEET.stat, label: "PCB", rule: true },
    { bg: SHEET.stat, group: `EPF${sheetRate(l => l.epf.ee)}`, label: "Employee", rule: true,
      title: RATE_NOTE },
    { bg: SHEET.stat, group: `EPF${sheetRate(l => l.epf.er)}`, label: "Employer",
      title: RATE_NOTE },
    { bg: SHEET.stat, group: `SOCSO${sheetRate(l => l.socso.ee)}`, label: "Employee", rule: true,
      title: RATE_NOTE },
    { bg: SHEET.skbbk, group: `SOCSO${sheetRate(l => l.skbbk)}`, label: "SKBBK",
      title: "SKBBK (Lindung 24) — employee only, on top of their SOCSO contribution. "
        + RATE_NOTE },
    { bg: SHEET.stat, group: `SOCSO${sheetRate(l => l.socso.er)}`, label: "Employer",
      title: RATE_NOTE },
    { bg: SHEET.stat, group: `EIS${sheetRate(l => l.eis.ee)}`, label: "Employee", rule: true,
      title: RATE_NOTE },
    { bg: SHEET.stat, group: `EIS${sheetRate(l => l.eis.er)}`, label: "Employer",
      title: RATE_NOTE },
    { bg: SHEET.deduct, label: "EPL", rule: true },
    // A pair, and only where there is a direction. The deduction, then what
    // our record says is left after it — which is the question the column
    // exists to answer, and the reason it is not just a figure on a payslip.
    ...(showPtptn ? [
      { bg: SHEET.deduct, group: "PTPTN", label: "Deducted",
        title: "Withheld from pay and remitted to PTPTN. LCM is not the lender — it is directed to deduct — so this comes off take-home after the statutory figures, like a loan instalment." },
      { bg: SHEET.deduct, group: "PTPTN", label: "Balance",
        title: "What LCM's record says is left after that month's deduction: the balance PTPTN last advised, less what has been deducted since. NOT a total — the Sub-total and Annual rows show the closing figure, not a sum. It is not the borrower's true position either: they may have paid PTPTN directly, and the interest is not LCM's to compute." },
    ] : []),
    { bg: SHEET.deduct, group: "Unpaid", label: "days",
      title: "Days of unpaid leave. Priced at the month's gross over its calendar days, and taken off take-home after EPF, SOCSO and EIS." },
    // An in-gross item is already counted in the Gross column to the left, so
    // the heading says so. Without it the sheet invites the one mistake it can
    // cause: adding the column to the gross by hand and getting a figure the
    // employee was never paid.
    ...customCols.map(col => ({
      bg: col.inGross ? SHEET.gross : col.type === "allowance" ? SHEET.allow : SHEET.deduct,
      group: col.inGross
        ? (col.type === "allowance" ? "in gross +" : "in gross −")
        : (col.type === "allowance" ? "+ allowance" : "− deduction"),
      label: col.label,
      title: col.inGross
        ? `${col.label} — part of the gross. EPF, SOCSO, EIS and PCB are worked out on it, and it is already counted in the Gross column.`
        : `${col.label} — outside the gross, so it carries no EPF, SOCSO, EIS or PCB.`,
      rule: true, width: "max-w-[90px]",
    })),
    { bg: SHEET.net, label: "Net", rule: true, bold: true },
    { bg: SHEET.lcm, label: "Total LCM", rule: true, bold: true },
  ];

  /** Which columns begin a new category, 1-based, for the rules between them. */
  const categoryStarts = sheetColumns
    .map((c, i) => (c.rule ? i + 1 : 0))
    .filter(n => n > 0);

  /**
   * The rules themselves.
   *
   * A <style> rule rather than utility classes: the indices are computed, and
   * Tailwind only emits classes it can find written out in the source, so a
   * class built from a template literal produces no CSS at all. Scoped to
   * tbody — the header carries its own rules in the markup.
   */
  const gridCss = `.ysheet tbody tr > *:is(${categoryStarts.map(n => `:nth-child(${n})`).join(",")})`
    + `{border-left:2px solid ${SHEET.month}}`;

  function exportCsv() {
    const customHead = customCols.map(c =>
      `${c.label} (${c.type === "allowance" ? "+" : "-"}${c.inGross ? ", in gross" : ""})`);
    // Spelt out here too. A column called EE in a spreadsheet opened six
    // months later by somebody in another office is a column nobody can read.
    const head = ["Month", "Starting Base Salary",
      `Increment since ${commencementYear ?? "commencement"}`, `Increment ${year}`,
      "Experience", "Allowances", "Gross", "PCB",
      "EPF Employee", "EPF Employer", "SOCSO Employee", "SKBBK", "SOCSO Employer",
      "EIS Employee", "EIS Employer", "EPL",
      ...(showPtptn ? ["PTPTN Deducted", "PTPTN Balance"] : []),
      ...customHead, "Net", "Total LCM"];
    const parts = (l: CalcLine, monthNum: number) => {
      const g = grossPartsFor(monthNum, l);
      return GROSS_PART_KEYS.map(part => g?.[part] ?? "");
    };
    const mkRow = (label: string, l: CalcLine, monthNum: number) =>
      [label, ...parts(l, monthNum), l.gross, l.pcb, l.epf.ee, l.epf.er, l.socso.ee, l.skbbk, l.socso.er, l.eis.ee, l.eis.er, l.eplDeduction,
       ...(showPtptn ? [l.ptptnDeduction, ptptnBalance(monthNum) ?? ""] : []),
       ...customCols.map(c => customAmt(monthNum, c)), l.net, l.totalLcmPayment];
    const rows: (string | number)[][] = monthLines.map((l, i) => mkRow(MONTHS[i], l, i + 1));
    if (thirteenth) rows.push(mkRow("13th MTH", thirteenth, 13));
    rows.push(["ANNUAL",
      ...GROSS_PART_KEYS.map(part => round2(sum((l, m) => grossPartsFor(m, l)?.[part] ?? 0))),
      sum(l => l.gross), sum(l => l.pcb), sum(l => l.epf.ee), sum(l => l.epf.er), sum(l => l.socso.ee), sum(l => l.skbbk), sum(l => l.socso.er), sum(l => l.eis.ee), sum(l => l.eis.er), sum(l => l.eplDeduction),
      ...(showPtptn ? [sum(l => l.ptptnDeduction), ptptnBalance(13) ?? ""] : []),
      ...customCols.map(c => customColTotal(c)), sum(l => l.net), sum(l => l.totalLcmPayment)]);
    const csv = [head, ...rows].map(r => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${emp!.full_name.replace(/\s+/g, "_")}_${year}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-5 print:py-2">
      <Link href="/payroll" className="inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-700">
        <ArrowLeft size={15} /> Back to Payroll
      </Link>

      {/* Header / master data */}
      <div className="bg-white border border-stone-200 rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-stone-800">{emp.full_name}</h1>
            <p className="text-sm text-stone-500 mt-0.5">{emp.designation || "—"} · <span className="font-mono text-xs">{emp.emp_no}</span></p>
          </div>
          <div className="flex items-center gap-2">
            {emp.is_pastor && <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 font-medium">Pastor</span>}
            {emp.is_staff && <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 font-medium">Staff</span>}
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${emp.employment_type === "CONTRACT" ? "bg-amber-100 text-amber-700" : "bg-green-100 text-green-700"}`}>{emp.employment_type === "CONTRACT" ? "Contract" : "Permanent"}</span>
            {emp.is_orang_asli && <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-100 text-teal-700 font-medium">Orang Asli</span>}
            {emp.skbbk_opted_out && <span className="text-[10px] px-2 py-0.5 rounded-full bg-stone-200 text-stone-600 font-medium">SKBBK opted out</span>}
            {emp.status === "RESIGNED" && <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-100 text-red-600 font-medium">Resigned {fmtDate(emp.resigned_date)}</span>}
            {/* The same form the payroll list opens. Reaching it used to mean
                going back to the list and finding the person again, which is
                why their details were corrected on the list and their salary
                here, as though they were two records. */}
            {canEdit && me && (
              <button onClick={() => setEditingEmployee(true)}
                className="flex items-center gap-1 rounded-lg border border-[#bcd3f0] bg-[#eef5ff] px-2.5 py-1.5 text-[12px] font-semibold text-[#2f5b9c] hover:bg-[#dcebff] print:hidden">
                <Pencil size={12} /> Edit details
              </button>
            )}
          </div>
        </div>

        {/* Tab bar */}
        <div className="flex items-center gap-0.5 mt-4 -mb-5 -mx-5 px-3 border-t border-stone-100 overflow-x-auto print:hidden">
          {([
            ["overview", "Overview", User],
            ["salary", "Salary & Allowances", Wallet],
            ["sheet", "Yearly Sheet", Table2],
            ["payslips", "Payslips", Receipt],
            // "Loans & PTPTN", because the tab now holds both and a tab
            // nobody expects to find PTPTN in is a tab they will not open.
            ["loans", "Loans & PTPTN", HandCoins],
            ["documents", "Documents", FolderOpen],
          ] as const).map(([key, label, Icon]) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 px-3 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
                tab === key ? "border-[#4a6da7] text-[#4a6da7]" : "border-transparent text-stone-400 hover:text-stone-600"}`}>
              <Icon size={14} /> {label}
              {/* Counts both, because the badge is "is there anything in
                  here", and a PTPTN direction on its own is something. */}
              {key === "loans" && loans.filter(l => l.status === "ACTIVE").length
                + ptptnDirections.filter(d => d.status === "ACTIVE").length > 0 && (
                <span className="text-[10px] px-1.5 rounded-full bg-[#4a6da7]/10 text-[#4a6da7] font-bold">
                  {loans.filter(l => l.status === "ACTIVE").length
                    + ptptnDirections.filter(d => d.status === "ACTIVE").length}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ── Overview tab ── */}
      {tab === "overview" && (
        <>
          {/* Paid on the 2nd, for that month — so these two are "what has just
              gone out" and "what is next". */}
          {payRun && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border-2 border-[#bcd3f0] bg-[#eef5ff] px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#2f5b9c]">
                    This month · {payRun.now.label} {year}
                  </span>
                  <span className="text-[10.5px] text-[#4a6da7]">paid {payRun.now.paid}</span>
                </div>
                <div className="mt-0.5 font-mono text-2xl font-bold text-[#173a72]">
                  {payRun.now.line ? formatCurrency(payRun.now.line.net) : "—"}
                </div>
                <div className="text-[11px] text-stone-500">
                  net{payRun.now.line ? ` · gross ${formatCurrency(payRun.now.line.gross)}` : " — no salary on record for this month"}
                  {payRun.now.line && payRun.now.line.unpaidLeave.days > 0 && (
                    <span className="font-semibold text-red-600">
                      {" "}· {payRun.now.line.unpaidLeave.days} day{payRun.now.line.unpaidLeave.days === 1 ? "" : "s"} unpaid
                    </span>
                  )}
                </div>
              </div>
              <div className="rounded-2xl border border-stone-200 bg-white px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                    {payRun.next ? `Next · ${payRun.next.label} ${year}` : `Next · Jan ${year + 1}`}
                  </span>
                  {payRun.next && <span className="text-[10.5px] text-stone-400">pays {payRun.next.paid}</span>}
                </div>
                <div className="mt-0.5 font-mono text-2xl font-bold text-stone-700">
                  {payRun.next?.line ? formatCurrency(payRun.next.line.net) : "—"}
                </div>
                <div className="text-[11px] text-stone-500">
                  {payRun.next
                    ? (payRun.next.line
                        ? `net · gross ${formatCurrency(payRun.next.line.gross)}`
                        : "no salary on record for that month yet")
                    : `on next year's sheet — open ${year + 1} to see it`}
                  {payRun.next?.line && payRun.next.line.unpaidLeave.days > 0 && (
                    <span className="font-semibold text-red-600">
                      {" "}· {payRun.next.line.unpaidLeave.days} day{payRun.next.line.unpaidLeave.days === 1 ? "" : "s"} unpaid
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-stone-200 rounded-2xl px-4 py-3">
              <div className="text-[11px] font-semibold text-stone-400">Gross / month</div>
              <div className="text-lg font-bold text-[#4a6da7] font-mono mt-0.5">{formatCurrency(fullGrossVal)}</div>
            </div>
            <div className="bg-white border border-stone-200 rounded-2xl px-4 py-3">
              <div className="text-[11px] font-semibold text-stone-400">Annual net ({year})</div>
              <div className="text-lg font-bold text-stone-700 font-mono mt-0.5">{formatCurrency(sum(l => l.net))}</div>
            </div>
            <div className="bg-white border border-stone-200 rounded-2xl px-4 py-3">
              <div className="text-[11px] font-semibold text-stone-400">Active loans</div>
              <div className="text-lg font-bold text-stone-700 mt-0.5">{loans.filter(l => l.status === "ACTIVE").length}</div>
            </div>
            <div className="bg-white border border-stone-200 rounded-2xl px-4 py-3">
              <div className="text-[11px] font-semibold text-stone-400">Service</div>
              <div className="text-lg font-bold text-stone-700 mt-0.5">{service.label}</div>
              {/* Two numbers, because for a returner they differ and the
                  payroll reads the smaller one. */}
              {service.returned && (
                <div className="text-[10.5px] leading-snug text-stone-400">
                  this engagement {service.currentYears === 0 ? "under a year" : `${service.currentYears} yr`}
                  {service.breakMonths !== null && ` · ${service.breakMonths} mo away`}
                </div>
              )}
            </div>
          </div>
          <div className="bg-white border border-stone-200 rounded-2xl p-5">
            <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5 mb-3"><User size={15} className="text-[#4a6da7]" /> Personal Data</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-2.5 text-sm">
              <Field label="I/C No" value={emp.ic_no || "—"} />
              <Field label="Date of Birth // Age" value={`${fmtDate(emp.dob)} // ${ageFrom(emp.dob)}`} />
              <Field label="Commenced // Service" value={`${fmtDate(emp.date_commenced)} // ${service.label}`} />
              {/* Only where they served before. Everything the payroll
                  computes reads the commencement date above; this pair is
                  history, and the leave bands. */}
              {service.returned && (
                <Field label="First joined // Previous service to"
                  value={`${fmtDate(emp.first_joined ?? null)} // `
                    + (emp.previous_service_to ? fmtDate(emp.previous_service_to) : "not recorded")
                    + " — leave counts from the first joining"} />
              )}
              {/* Beside the date that decides it, because that is the
                  question somebody is answering when they look here. */}
              <Field label="Increment cycle"
                value={`${incrementCycle.label} — from ${incrementCycle.month}`
                  + (incrementCycle.overridden ? " (set by hand)" : "")
                  + (incrementCycle.assumed ? " (assumed — no commencement date)" : "")} />
              {/* Beside the commencement date, because probation is measured
                  from it and the pair is one fact read in two halves. */}
              <Field label="Confirmation"
                value={probation.kind === "unrecorded" ? "Not recorded"
                  : probation.kind === "on-probation"
                    ? `On probation — confirmed ${fmtDate(probation.confirmedOn)}`
                    : `Confirmed ${fmtDate(probation.confirmedOn)}`} />
              <Field label="Original base (commencement)" value={emp.commencement_base ? formatCurrency(emp.commencement_base) : "—"} />
              <Field label="Posting" value={`${emp.posting_type === "CHURCH" ? "Church" : emp.posting_type === "OFFICE" ? "Office" : "Other"} — ${posting || "—"}`} />
              <Field label="Marital Status" value={`${emp.marital_status || "—"}${emp.marital_status ? (emp.spouse_working ? " · spouse working" : " · spouse not working") : ""}`} />
              <Field label="Children (<18 / college)" value={`${emp.children_under_18} / ${emp.children_in_college}`} />
              <Field label="EPF No." value={emp.epf_no || "—"} />
              <Field label="Voluntary EPF" value={emp.epf_voluntary_ee_amount ? formatCurrency(emp.epf_voluntary_ee_amount) : "—"} />
              {/* An opt-out does not reach the months enrolment was
                  compulsory, and those months are already deducted, remitted
                  and filed. Saying so here stops "Opted out" being read as
                  "nothing was ever taken". */}
              <Field label="SKBBK (Lindung 24)"
                value={!emp.skbbk_opted_out ? "In the scheme"
                  : rates?.skbbk_mandatory_to_month
                    ? `Opted out — ${MONTH_SHORT[rates.skbbk_mandatory_to_month - 1]} ${year} and earlier still deducted`
                    : "Opted out"} />
              <Field label="EPF at 60+" value={epfAgeNote(emp.dob, emp.epf_over60_contributing)} />
              {/* Only where it is true: a row reading "Malaysian" against
                  eighty records is eighty lines saying nothing. */}
              {emp.is_foreigner && (
                <Field label="Nationality"
                  value={"Foreign national — no EIS; SOCSO is Category 2 (injury only); EPF "
                    + (emp.epf_foreigner_elected ? "elected, employer pays the flat sum" : "not elected, so neither side contributes")} />
              )}
              <Field label="TIN (Tax)" value={emp.tin || "—"} />
              <Field label="Employer Tax Ref" value={emp.employer_tax_ref || "—"} />
              <Field label="Bank" value={emp.bank_name ? `${emp.bank_name} · ${emp.bank_acct}` : "—"} />
            </div>
          </div>

          {/* Postings — where they serve, when they were transferred, and how
              long each posting ran.
              
              The same rows the People Directory calls church membership,
              because a posting IS a period at a congregation and a second
              table for pastors would be two records of one fact. The Church
              box in Edit Employee is the one line that prints on the payslip;
              this is the history behind it, and the only place that can hold
              a pastor serving two churches at once. */}
          {emp.person_id ? (
            <MembershipPanel
              personId={emp.person_id}
              congregations={congregations}
              canEdit={canEdit}
              as="posting"
              onChanged={load}
              say={(msg, ok) => (ok === false ? notify.fail(msg) : notify.ok(msg))}
            />
          ) : (
            <div className="bg-white border border-stone-200 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5 mb-1">
                <Church size={15} className="text-[#4a6da7]" /> Postings
              </h2>
              <p className="text-sm text-stone-400">
                Postings are kept against the People Directory record, and this employee is not
                linked to one. Open <span className="font-semibold">Edit details</span> and pick
                them from the directory to record where they serve.
              </p>
            </div>
          )}
        </>
      )}

      {/* Current salary breakdown */}
      {tab === "salary" && (
      <div className="bg-white border border-stone-200 rounded-2xl p-5">
        <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5 mb-3"><Wallet size={15} className="text-[#4a6da7]" /> Current Salary</h2>
        {!current ? (
          <p className="text-sm text-stone-400">No salary record yet.</p>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {COMPONENTS.map(c => (
              <div key={c.key} className="bg-stone-50 rounded-lg px-3 py-2">
                <div className="text-[11px] text-stone-400">{c.label}</div>
                <div className="text-sm font-semibold text-stone-700 font-mono">{formatCurrency(Number(current[c.key]))}</div>
              </div>
            ))}
            <div className="bg-[#4a6da7]/10 rounded-lg px-3 py-2 col-span-2 md:col-span-1">
              <div className="text-[11px] text-[#4a6da7] font-semibold">GROSS / month</div>
              <div className="text-base font-bold text-[#4a6da7] font-mono">{formatCurrency(grossOf(current))}</div>
            </div>
          </div>
        )}
        {/* Which half-year the current increment belongs to. Without it the
            figure above reads as money paid every month, and for anybody
            taken on after June it is not. */}
        {current && (
          <p className={`mt-3 rounded-lg px-3 py-2 text-[11.5px] leading-snug ${
            incrementCycle.assumed
              ? "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200"
              : "bg-stone-50 text-stone-600"}`}>
            <span className="font-semibold">
              Increment cycle: {incrementCycle.label}
              {incrementCycle.overridden && <span className="text-amber-700"> (set by hand)</span>}.
            </span>{" "}
            {incrementCycle.why}{" "}
            {Number(current.increment_current) > 0
              ? <>The current increment of{" "}
                  <span className="font-mono font-semibold">{formatCurrency(Number(current.increment_current))}</span>{" "}
                  is paid from <span className="font-semibold">{incrementCycle.month}</span>; months
                  before it are paid without it.</>
              : <>A current-year increment would be paid from{" "}
                  <span className="font-semibold">{incrementCycle.month}</span>.</>}
          </p>
        )}
      </div>
      )}

      {/* Computed yearly sheet grid */}
      {tab === "sheet" && (
      <div className="bg-white border border-stone-200 rounded-2xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5"><Table2 size={15} className="text-[#4a6da7]" /> Yearly Sheet — {year}</h2>
          <div className="flex items-center gap-1 print:hidden">
            <button onClick={exportCsv} title="Export to Excel (CSV)" className="flex items-center gap-1 px-2 py-1 text-xs rounded-lg border border-stone-200 hover:bg-stone-50 text-stone-600"><Download size={13} /> CSV</button>
            <button onClick={() => setShowYearlySheet(true)} title="Share / Print yearly sheet" className="flex items-center gap-1 px-2 py-1 text-xs rounded-lg border border-stone-200 hover:bg-stone-50 text-stone-600"><Share2 size={13} /> Share</button>
            <span className="w-1" />
            <button onClick={() => setYear(y => y - 1)} className="px-2 py-1 text-xs rounded-lg border border-stone-200 hover:bg-stone-50">‹</button>
            <span className="text-sm font-semibold text-stone-700 w-12 text-center">{year}</span>
            <button onClick={() => setYear(y => y + 1)} className="px-2 py-1 text-xs rounded-lg border border-stone-200 hover:bg-stone-50">›</button>
          </div>
        </div>
        {/* A year with no PERKESO schedule of its own. Said plainly, because
            the alternative this replaced was flat percentages that looked
            like ordinary figures. See lib/payroll/statutory-year. */}
        {current && scheduleFrom !== null && (
          <div className="mb-3 flex items-start gap-2 rounded-xl border border-sky-300 bg-sky-50 px-3 py-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-sky-600" />
            <p className="text-[12px] leading-relaxed text-sky-800">
              <span className="font-semibold">
                No PERKESO schedule recorded for {year}.
              </span>{" "}
              SOCSO, EIS and SKBBK are computed on the {scheduleFrom} schedule, the
              latest one entered. The figures are right if PERKESO has not changed
              the tables since — enter {year} under Payroll → Rates to be certain.
            </p>
          </div>
        )}
        {/* A year nobody has revised. Said once, at the top, rather than left
            for whoever notices that two sheets read the same. */}
        {current && continuingFrom && (
          <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" />
            <p className="text-[12px] leading-relaxed text-amber-800">
              <span className="font-semibold">No salary revision recorded for {year}.</span>{" "}
              These figures continue the salary effective{" "}
              {fmtDate(continuingFrom.effective_from)}
              {projectedIncrement > 0 ? (
                <>
                  , with a <span className="font-semibold">projected increment of{" "}
                  {formatCurrency(projectedIncrement)}</span> from{" "}
                  {MONTHS[incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override) - 1]}{" "}
                  — the same award as last time, assumed so the sheet shows what {year} would
                  cost. Nothing has been awarded: the gross, EPF, SOCSO, EIS and net above all
                  rest on that assumption until a revision is recorded under Salary &amp;
                  Allowances.
                </>
              ) : (
                <>
                  {" "}— so {year} reads the same as the year before it, and no increment has
                  been awarded. Record one under Salary &amp; Allowances and the gross, EPF,
                  SOCSO, EIS and net all follow.
                </>
              )}
            </p>
          </div>
        )}

        {!current ? (
          <p className="text-sm text-stone-400">Add salary components to compute the sheet.</p>
        ) : (
          <>
            <div className="overflow-auto max-h-[72vh] rounded-lg">
              <style>{gridCss}</style>
              <table className="ysheet w-full text-[12px] border-collapse" style={{ minWidth: 1340 }}>
                <thead>
                  {/* One row, and every heading says the whole of what its
                      column holds.

                      It was two rows — the scheme across the top, the side of
                      it underneath — which reads well on paper and did not
                      survive being made sticky. The second row was pinned at a
                      hard-coded 29px while the first row is about 21px tall,
                      so once the page scrolled a white band opened between
                      them and the top of January sat behind it. The columns
                      that spanned both rows only ever covered the first, which
                      is the other half of the same gap.

                      So the grouping moved inside the cell. "EPF" over
                      "Employee" is one heading in one box: nothing to align,
                      nothing to offset, and no way for the two halves to drift
                      apart. The scheme is still legible as a block because the
                      colour band and the 2px rules either side say so. */}
                  <tr className="[&>th]:sticky [&>th]:top-0 [&>th]:z-20 [&>th]:shadow-[inset_0_-2px_0_rgba(0,0,0,0.22)]">
                    {sheetColumns.map((col, i) => <SheetHead key={i} {...col} />)}
                    <th className="border border-stone-200 bg-stone-100 px-1 py-1 print:hidden w-14"></th>
                  </tr>
                </thead>
                <tbody>
                  {monthLines.map((l, i) => {
                    const monthNum = i + 1;
                    const monthItems = customItemsByMonth[monthNum] ?? [];
                    return (
                    <tr key={i} className="odd:bg-stone-50/50 hover:bg-blue-50/40">
                      {/* A step up mid-year is a confirmation or a mistake,
                          and the gross column alone cannot say which. The tag
                          is on the month rather than the figure because it is
                          the month that was probation — every column of it. */}
                      <td className="border border-stone-200 px-1 py-0.5 font-semibold text-stone-600">
                        {MONTHS[i]}
                        {probationMonth(monthNum) && (
                          <span title={`On probation — confirmed ${fmtDate(probation.confirmedOn)}`}
                            className="ml-1 rounded px-1 text-[8px] font-bold uppercase tracking-wide bg-stone-200 text-stone-500 align-middle">
                            prob
                          </span>
                        )}
                      </td>
                      {GROSS_PART_KEYS.map(part => {
                        const g = grossPartsFor(monthNum, l);
                        return (
                          <td key={part} className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-500">
                            {g ? num(g[part]) : <span className="text-stone-300">—</span>}
                          </td>
                        );
                      })}
                      <FigureCell
                        employeeId={emp.id} employeeName={emp.full_name}
                        year={year} month={monthNum} category="GROSS"
                        shown={l.gross} before={figureBefore(monthNum, "GROSS")}
                        existing={adjFor(monthNum, "GROSS")}
                        onFollow={g => followGross(monthNum, g)}
                        canEdit={canEditFigures}
                        className={adjCell(monthNum, "GROSS").className}
                        title={adjCell(monthNum, "GROSS").title}
                        onSaved={() => { setFigureError(""); refreshAdjustments(); if (showLog) loadLog(); }}
                        onError={setFigureError}
                      />
                      {/* The box keeps the figure Finance keyed; a correction is
                          shown under it rather than folded in, or the number on
                          screen would stop matching the one that was typed. */}
                      <td className={`border border-stone-200 px-0.5 py-0.5 text-right${adjCell(monthNum, "PCB").className}`}
                          title={adjCell(monthNum, "PCB").title}>
                        <PcbCell
                          employeeId={id} employeeName={emp.full_name} year={year} month={monthNum}
                          value={pcbDisplay[i]} canEdit={canEditFigures}
                          onSaved={() => { setFigureError(""); refreshPcb(); if (showLog) loadLog(); }}
                          onError={setFigureError}
                        />
                        {adjAmt(monthNum, "PCB") !== 0 && (
                          <div className="pr-1 text-[8px] font-semibold text-amber-800">
                            {adjAmt(monthNum, "PCB") > 0 ? "+" : "−"}{num(Math.abs(adjAmt(monthNum, "PCB")))} → {num(l.pcb)}
                          </div>
                        )}
                      </td>
                      {([
                        ["EPF_EE",   l.epf.ee,   ""],
                        ["EPF_ER",   l.epf.er,   ""],
                        ["SOCSO_EE", l.socso.ee, ""],
                        ["SKBBK",    l.skbbk,    "bg-amber-50/60"],
                        ["SOCSO_ER", l.socso.er, ""],
                        ["EIS_EE",   l.eis.ee,   ""],
                        ["EIS_ER",   l.eis.er,   ""],
                      ] as [AdjustmentCategory, number, string][]).map(([cat, value, extra]) => (
                        <FigureCell
                          key={cat}
                          employeeId={emp.id} employeeName={emp.full_name}
                          year={year} month={monthNum} category={cat}
                          shown={value} before={figureBefore(monthNum, cat)}
                          existing={adjFor(monthNum, cat)}
                          canEdit={canEditFigures}
                          className={`${extra}${adjCell(monthNum, cat).className}`}
                          title={adjCell(monthNum, cat).title}
                          onSaved={() => { setFigureError(""); refreshAdjustments(); if (showLog) loadLog(); }}
                          onError={setFigureError}
                        />
                      ))}
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-400">{num(l.eplDeduction)}</td>
                      {showPtptn && <>
                        <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-400">{num(l.ptptnDeduction)}</td>
                        <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-500">
                          {ptptnBalance(monthNum) === null
                            ? <span className="text-stone-300" title="PTPTN has advised no balance, so there is none to count down.">—</span>
                            : num(ptptnBalance(monthNum)!)}
                        </td>
                      </>}
                      <UnpaidDaysCell
                        employeeId={emp.id} employeeName={emp.full_name}
                        year={year} month={monthNum}
                        existing={unpaidByMonth[monthNum] ?? null}
                        amount={l.unpaidLeave.amount} dayRate={l.unpaidLeave.dayRate}
                        daysInMonth={monthDays(emp.date_commenced, emp.resigned_date, year, monthNum).daysInMonth}
                        canEdit={canEditFigures}
                        onSaved={() => { setFigureError(""); refreshUnpaid(); if (showLog) loadLog(); }}
                        onError={setFigureError}
                      />
                      {customCols.map(col => {
                        const amt = customAmt(monthNum, col);
                        return (
                          <td key={col.label} className="border border-stone-200 px-1 py-0.5 text-right font-mono">
                            {amt !== 0
                              ? <span className={col.type === "allowance" ? "text-green-600" : "text-red-500"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                              : <span className="text-stone-200">—</span>}
                          </td>
                        );
                      })}
                      <FigureCell
                        employeeId={emp.id} employeeName={emp.full_name}
                        year={year} month={monthNum} category="NET"
                        shown={l.net} before={figureBefore(monthNum, "NET")}
                        existing={adjFor(monthNum, "NET")}
                        canEdit={canEditFigures}
                        className={`font-semibold${adjCell(monthNum, "NET").className}`}
                        title={adjCell(monthNum, "NET").title}
                        onSaved={() => { setFigureError(""); refreshAdjustments(); if (showLog) loadLog(); }}
                        onError={setFigureError}
                      />
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono font-semibold text-[#4a6da7]">{num(l.totalLcmPayment)}</td>
                      <td className="border border-stone-200 px-1 py-0.5 text-center print:hidden">
                        <div className="flex items-center justify-center gap-0.5">
                          {canEdit && (
                            <button onClick={() => setPayItemModal({ month: monthNum, editing: null })} title="Add an allowance or deduction from this month"
                              className={`flex items-center gap-0.5 px-1 py-0.5 rounded text-[8px] font-semibold ${monthItems.length > 0 ? "bg-amber-50 text-amber-600 hover:bg-amber-100" : "text-stone-300 hover:text-stone-500 hover:bg-stone-50"}`}>
                              <ListPlus size={11} />
                            </button>
                          )}
                          <button onClick={() => setSlipMonth(i)} title="Share salary slip"
                            className="p-1 rounded hover:bg-stone-100 text-stone-400 hover:text-[#4a6da7]">
                            <Share2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                  {/* Sub-total (12 months) */}
                  <tr className="bg-stone-100 font-semibold [&>td]:border-t-2 [&>td]:border-t-stone-300">
                    <td className="border border-stone-200 px-1.5 py-1">SUB-T (12)</td>
                    {GROSS_PART_KEYS.map(part => (
                      <td key={part} className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-500">
                        {num(monthLines.reduce((t, l, i) => t + (grossPartsFor(i + 1, l)?.[part] ?? 0), 0))}
                      </td>
                    ))}
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.gross, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.pcb, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.epf.ee, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.epf.er, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.socso.ee, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.skbbk, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.socso.er, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eis.ee, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eis.er, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eplDeduction, 0))}</td>
                    {showPtptn && <>
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.ptptnDeduction, 0))}</td>
                      {/* The closing figure, not a sum. Twelve balances added
                          together is a number that means nothing. */}
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-500"
                          title="Our record after December — the closing figure, not a total.">
                        {ptptnBalance(12) === null ? <span className="text-stone-300">—</span> : num(ptptnBalance(12)!)}
                      </td>
                    </>}
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-red-700">
                      {monthLines.some(l => l.unpaidLeave.days > 0)
                        ? <>{monthLines.reduce((s, l) => s + l.unpaidLeave.days, 0)}
                            <span className="block text-[8px] font-normal leading-tight">
                              −{num(monthLines.reduce((s, l) => s + l.unpaidLeave.amount, 0))}
                            </span></>
                        : <span className="text-stone-300">—</span>}
                    </td>
                    {customCols.map(col => {
                      const t = customColSubTotal(col);
                      return <td key={col.label} className="border border-stone-200 px-1 py-0.5 text-right font-mono"><span className={col.type === "allowance" ? "text-green-600" : "text-red-500"}>{t !== 0 ? (col.type === "allowance" ? "+" : "−") + num(t) : "—"}</span></td>;
                    })}
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.net, 0))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-[#4a6da7]">{num(monthLines.reduce((s, l) => s + l.totalLcmPayment, 0))}</td>
                    <td className="border border-stone-200 px-1 py-1 print:hidden"></td>
                  </tr>
                  {/* 13th month */}
                  {thirteenth ? (
                    <tr className="bg-blue-50/40">
                      <td className="border border-stone-200 px-1 py-0.5 font-semibold text-stone-600">
                        13th MTH
                        {/* A part-year joiner's bonus is a fraction of a month,
                            and the gross beside it is the only other clue. */}
                        {thirteenthDue.fraction < 1 && (
                          <span className="ml-1 font-normal text-[9px] text-stone-400"
                            title={thirteenthDue.reason}>
                            {thirteenthDue.monthsInYear}/12
                          </span>
                        )}
                      </td>
                      {/* The bonus is correctable like any other month. It was
                          read-only, which meant a 13th month that needed
                          putting right could only be fixed by changing
                          December's salary — and that moved December too. */}
                      {GROSS_PART_KEYS.map(part => {
                        const g = grossPartsFor(13, thirteenth);
                        return (
                          <td key={part} className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-400">
                            {g ? num(g[part]) : <span className="text-stone-300">—</span>}
                          </td>
                        );
                      })}
                      <FigureCell
                        employeeId={emp.id} employeeName={emp.full_name}
                        year={year} month={13} category="GROSS"
                        shown={thirteenth.gross} before={figureBefore(13, "GROSS")}
                        existing={adjFor(13, "GROSS")}
                        onFollow={g => followGross(13, g)}
                        canEdit={canEditFigures}
                        className={adjCell(13, "GROSS").className}
                        title={adjCell(13, "GROSS").title}
                        onSaved={() => { setFigureError(""); refreshAdjustments(); if (showLog) loadLog(); }}
                        onError={setFigureError}
                      />
                      <td className={`border border-stone-200 px-0.5 py-0.5 text-right${adjCell(13, "PCB").className}`}
                          title={adjCell(13, "PCB").title}>
                        <PcbCell
                          employeeId={id} employeeName={emp.full_name} year={year} month={13}
                          value={pcbDisplay[12]} canEdit={canEditFigures}
                          onSaved={() => { setFigureError(""); refreshPcb(); if (showLog) loadLog(); }}
                          onError={setFigureError}
                        />
                        {adjAmt(13, "PCB") !== 0 && (
                          <div className="pr-1 text-[8px] font-semibold text-amber-800">
                            {adjAmt(13, "PCB") > 0 ? "+" : "−"}{num(Math.abs(adjAmt(13, "PCB")))} → {num(thirteenth.pcb)}
                          </div>
                        )}
                      </td>
                      {/* SOCSO, SKBBK and EIS are nil on a bonus by rule, not by
                          accident — they are greyed rather than hidden, and they
                          stay correctable for the month somebody has to file
                          differently. */}
                      {([
                        ["EPF_EE",   thirteenth.epf.ee,   ""],
                        ["EPF_ER",   thirteenth.epf.er,   ""],
                        ["SOCSO_EE", thirteenth.socso.ee, "text-stone-300"],
                        ["SKBBK",    thirteenth.skbbk,    "text-stone-300"],
                        ["SOCSO_ER", thirteenth.socso.er, "text-stone-300"],
                        ["EIS_EE",   thirteenth.eis.ee,   "text-stone-300"],
                        ["EIS_ER",   thirteenth.eis.er,   "text-stone-300"],
                      ] as [AdjustmentCategory, number, string][]).map(([cat, value, extra]) => (
                        <FigureCell
                          key={cat}
                          employeeId={emp.id} employeeName={emp.full_name}
                          year={year} month={13} category={cat}
                          shown={value} before={figureBefore(13, cat)}
                          existing={adjFor(13, cat)}
                          canEdit={canEditFigures}
                          className={`${extra}${adjCell(13, cat).className}`}
                          title={adjCell(13, cat).title}
                          onSaved={() => { setFigureError(""); refreshAdjustments(); if (showLog) loadLog(); }}
                          onError={setFigureError}
                        />
                      ))}
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-400">{num(thirteenth.eplDeduction)}</td>
                      {showPtptn && <>
                        {/* Nil by rule: a monthly direction is a direction for
                            the months, so a bonus carries no instalment, and
                            the record is where December left it. */}
                        <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-400">{num(thirteenth.ptptnDeduction)}</td>
                        <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-500">
                          {ptptnBalance(13) === null ? <span className="text-stone-300">—</span> : num(ptptnBalance(13)!)}
                        </td>
                      </>}
                      {/* No day of a bonus can be unpaid — it is a payment for
                          the year, not a month worked. */}
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-200"
                        title="A 13th month is a payment for the year, not a month worked, so no day of it is unpaid.">—</td>
                      {customCols.map(col => {
                        const amt = customAmt(13, col);
                        return (
                          <td key={col.label} className="border border-stone-200 px-1 py-0.5 text-right font-mono">
                            {amt !== 0
                              ? <span className={col.type === "allowance" ? "text-green-600" : "text-red-500"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                              : <span className="text-stone-200">—</span>}
                          </td>
                        );
                      })}
                      <FigureCell
                        employeeId={emp.id} employeeName={emp.full_name}
                        year={year} month={13} category="NET"
                        shown={thirteenth.net} before={figureBefore(13, "NET")}
                        existing={adjFor(13, "NET")}
                        canEdit={canEditFigures}
                        className={`font-semibold${adjCell(13, "NET").className}`}
                        title={adjCell(13, "NET").title}
                        onSaved={() => { setFigureError(""); refreshAdjustments(); if (showLog) loadLog(); }}
                        onError={setFigureError}
                      />
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono font-semibold text-[#4a6da7]">{num(thirteenth.totalLcmPayment)}</td>
                      <td className="border border-stone-200 px-1 py-0.5 text-center print:hidden">
                        <div className="flex items-center justify-center gap-0.5">
                          {canEdit && (
                            <button onClick={() => setPayItemModal({ month: 13, editing: null })} title="Add an allowance or deduction for the 13th month"
                              className={`flex items-center gap-0.5 px-1 py-0.5 rounded text-[8px] font-semibold ${(customItemsByMonth[13] ?? []).length > 0 ? "bg-amber-50 text-amber-600 hover:bg-amber-100" : "text-stone-300 hover:text-stone-500 hover:bg-stone-50"}`}>
                              <ListPlus size={11} />
                            </button>
                          )}
                          <Share2 size={12} className="text-stone-200" />
                        </div>
                      </td>
                    </tr>
                  ) : (
                    <tr>
                      <td colSpan={14 + customCols.length}
                        className="border border-stone-200 px-1 py-0.5 italic text-stone-400">
                        {/* The rule that withheld it, not just the fact. Whoever
                            pulls this sheet in a year's time is owed the reason
                            on the same line as the gap. */}
                        13th MTH — {thirteenthDue.reason.replace(/^No 13th month — /, "")}
                      </td>
                    </tr>
                  )}
                  {/* Annual total */}
                  <tr className="bg-[#4a6da7]/10 font-bold text-[#4a6da7] [&>td]:border-t-2 [&>td]:border-t-[#4a6da7]/40">
                    <td className="border border-stone-200 px-1.5 py-1">ANNUAL</td>
                    {GROSS_PART_KEYS.map(part => (
                      <td key={part} className="border border-stone-200 px-1 py-0.5 text-right font-mono">
                        {num(sum((l, m) => grossPartsFor(m, l)?.[part] ?? 0))}
                      </td>
                    ))}
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.gross))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.pcb))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.epf.ee))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.epf.er))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.socso.ee))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.skbbk))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.socso.er))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.eis.ee))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.eis.er))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.eplDeduction))}</td>
                    {showPtptn && <>
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.ptptnDeduction))}</td>
                      <td className="border border-stone-200 px-1 py-0.5 text-right font-mono text-stone-500"
                          title="Our record at the end of the year — the closing figure, not a total.">
                        {ptptnBalance(13) === null ? <span className="text-stone-300">—</span> : num(ptptnBalance(13)!)}
                      </td>
                    </>}
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">
                      {sum(l => l.unpaidLeave.days) > 0
                        ? <>{sum(l => l.unpaidLeave.days)}
                            <span className="block text-[8px] font-normal leading-tight">
                              −{num(sum(l => l.unpaidLeave.amount))}
                            </span></>
                        : <span className="text-stone-300">—</span>}
                    </td>
                    {customCols.map(col => {
                      const t = customColTotal(col);
                      return <td key={col.label} className="border border-stone-200 px-1 py-0.5 text-right font-mono"><span className={col.type === "allowance" ? "text-green-600" : "text-red-500"}>{t !== 0 ? (col.type === "allowance" ? "+" : "−") + num(t) : "—"}</span></td>;
                    })}
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.net))}</td>
                    <td className="border border-stone-200 px-1 py-0.5 text-right font-mono">{num(sum(l => l.totalLcmPayment))}</td>
                    <td className="border border-stone-200 px-1 py-1 print:hidden"></td>
                  </tr>
                </tbody>
              </table>
            </div>
            {/* Standing allowances and deductions.
                One row here can be twelve entries on the sheet above, so this
                lists the rows rather than the months: an education allowance is
                one decision, and stopping it should be one action rather than
                twelve. */}
            <div className="mt-4 rounded-xl border-2 border-[#2f5b9c] bg-[#f4f7fb] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-[#1e3f75]">
                  <button type="button" onClick={() => setShowPayItems(o => !o)}
                    aria-expanded={showPayItems}
                    className="flex items-center gap-1.5 rounded hover:text-[#2f5b9c]">
                    <ChevronDown size={16} className={`transition-transform ${showPayItems ? "" : "-rotate-90"}`} />
                    <ListPlus size={18} /> Allowances &amp; deductions — {year}
                  </button>
                  {yearPayItems.length > 0 && (
                    <span className="rounded-full bg-[#2f5b9c] px-2 py-0.5 text-[11px] font-bold text-white">
                      {yearPayItems.length}
                    </span>
                  )}
                </h3>
                {canEdit && (
                  <button onClick={() => setPayItemModal({ month: 1, editing: null })}
                    className="flex items-center gap-1 rounded-lg bg-[#2f5b9c] px-3 py-2 text-[12px] font-semibold text-white hover:bg-[#254a80]">
                    <Plus size={12} /> Add
                  </button>
                )}
              </div>

              {showPayItems && <>
              {/* Three sentences: what it is, where it shows, and when to use
                  the other panel instead. Each used to describe itself without
                  reference to the other, which is what made them hard to tell
                  apart — the pointer does more work here than more detail would. */}
              <p className="mt-1.5 text-[13px] text-stone-700">
                Money added to or taken from pay for a given month, either recurring or one-off.
                Each one becomes its own column above, and shows on the payslip and in the payroll run.
                <span className="mt-1 block font-medium text-[#1e3f75]">
                  Correcting a salary already paid? Use Adjustments below.
                </span>
              </p>

              {yearPayItems.length === 0 ? (
                <p className="mt-2 text-[13px] font-medium text-stone-500">
                  None set up for {year}.
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {yearPayItems.map(it => {
                    const isAllow = it.type === "allowance";
                    const span = it.is_recurring
                      ? (it.recur_until_year
                          ? `${monthShort(it.month)} ${it.year} → ${monthShort(it.recur_until_month ?? 13)} ${it.recur_until_year}`
                          : `${monthShort(it.month)} ${it.year} → ongoing`)
                      : `${monthShort(it.month)} ${it.year} only`;
                    return (
                      <li key={it.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold uppercase text-white ${
                          isAllow ? "bg-green-700" : "bg-red-700"}`}>
                          {isAllow ? "Allowance" : "Deduction"}
                        </span>
                        <span className="text-[14px] font-semibold text-stone-800">{it.label}</span>
                        <span className={`font-mono text-[14px] font-bold ${isAllow ? "text-green-700" : "text-red-700"}`}>
                          {isAllow ? "+" : "−"}{num(Number(it.amount))}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[12px] text-stone-500">
                          {it.is_recurring && <Repeat size={10} />} {span}
                        </span>
                        {canEdit && (
                          <span className="ml-auto flex items-center gap-1">
                            <button onClick={() => setPayItemModal({ month: it.month, editing: it })}
                              title="Edit" className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-[#2f5b9c]">
                              <Pencil size={12} />
                            </button>
                            <button onClick={() => deletePayItem(it)}
                              title="Remove" className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600">
                              <Trash2 size={12} />
                            </button>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              </>}
            </div>

            {/* Corrections.
                Below the sheet rather than inside it: the table answers "what
                was paid", and its figures already include everything here. This
                answers "why is September's SKBBK three times the usual", which
                is a different question and is asked far less often — but is the
                one nobody can reconstruct a year later without a record. */}
            <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-[15px] font-bold text-amber-900">
                  <button type="button" onClick={() => setShowAdjustments(o => !o)}
                    aria-expanded={showAdjustments}
                    className="flex items-center gap-1.5 rounded hover:text-amber-700">
                    <ChevronDown size={16} className={`transition-transform ${showAdjustments ? "" : "-rotate-90"}`} />
                    <Scale size={18} /> Adjustments — {year}
                  </button>
                  {adjustments.length > 0 && (
                    <>
                      {/* The badge counts decisions. Sixteen above two lines
                          reads as a mistake, so the payslips are said separately. */}
                      <span className="rounded-full bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white">
                        {adjustmentGroups.length}
                      </span>
                      {adjustmentGroups.length !== adjustments.length && (
                        <span className="text-[11px] font-medium text-amber-700">
                          across {adjustments.length} payslips
                        </span>
                      )}
                    </>
                  )}
                </h3>
                {canEdit && (
                  <button onClick={() => setAdjModal({ month: 1, editing: null })}
                    className="flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-2 text-[12px] font-semibold text-white hover:bg-amber-700">
                    <Plus size={12} /> Add an adjustment
                  </button>
                )}
              </div>

              {showAdjustments && <>
              <p className="mt-1.5 text-[13px] text-amber-900">
                For salaries already paid that need putting right — where too much was deducted,
                or more was paid than agreed. It settles what is owed to or by the employee, landing
                inside the column it names rather than adding a new one.
                <span className="mt-1 block font-medium text-amber-900">
                  Setting up a monthly allowance or deduction? Use the panel above.
                </span>
              </p>

              {adjustments.length === 0 ? (
                <p className="mt-2 text-[13px] font-medium text-amber-700">
                  None for {year}.
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {adjustmentGroups.map(g => {
                    const amt = g.amount;
                    // What it does to take-home, spelled out. The sign on the
                    // figure says what happens to that column, which is not the
                    // same thing and is the easy mistake to make when reading.
                    const takeHome = g.category === "EPF_ER" || g.category === "SOCSO_ER" || g.category === "EIS_ER"
                      ? "no change to take-home — employer side"
                      : (g.category === "GROSS" || g.category === "NET") === (amt > 0)
                        ? `${num(Math.abs(amt))} more in hand`
                        : `${num(Math.abs(amt))} less in hand`;
                    const spread = g.months.length > 1;
                    return (
                      <li key={g.key} className="rounded-lg border border-amber-200 bg-white px-2.5 py-2">
                        <div className="flex flex-wrap items-start gap-x-2 gap-y-0.5">
                          <span className="rounded bg-stone-800 px-2 py-0.5 text-[11px] font-bold text-white">
                            {monthsLabel(g.months)}
                          </span>
                          <span className="text-[13px] font-semibold text-stone-800">{adjustmentLabel(g.category)}</span>
                          <span className={`font-mono text-[13px] font-bold ${amt > 0 ? "text-red-600" : "text-green-700"}`}>
                            {amt > 0 ? "+" : "−"}{num(Math.abs(amt))}
                          </span>
                          <span className="text-[12px] text-stone-500">({takeHome})</span>
                          {/* The figure above is what one payslip carries. This
                              is what the run comes to, which is the number
                              somebody is usually trying to work out. */}
                          {spread && (
                            <span className="text-[12px] font-semibold text-stone-700">
                              × {g.months.length} months · {num(Math.abs(g.total))} in all
                            </span>
                          )}
                          <span className="w-full text-[12px] text-stone-600">
                            {g.reason}
                            {g.origin_month != null && (
                              <span className="text-stone-400"> · corrects {monthShort(g.origin_month)} {g.origin_year ?? year}</span>
                            )}
                          </span>
                          {/* Who put this figure here, and when. */}
                          {stampOf(g.items[0]) && (
                            <span className="w-full text-[11px] text-stone-400">
                              {stampOf(g.items[0])}
                              {g.items.length > 1 && g.items.some(a => stampOf(a) !== stampOf(g.items[0])) && (
                                <span className="italic"> · the months below differ</span>
                              )}
                            </span>
                          )}
                          {canEdit && !spread && (
                            <span className="ml-auto flex items-center gap-1">
                              <button onClick={() => setAdjModal({ month: g.items[0].month, editing: g.items[0] })}
                                title="Edit" className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-[#2f5b9c]">
                                <Pencil size={12} />
                              </button>
                              <button onClick={() => deleteAdjustment(g.items[0])}
                                title="Delete" className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600">
                                <Trash2 size={12} />
                              </button>
                            </span>
                          )}

                        </div>

                        {/* Each month is still its own adjustment and can be put
                            right or dropped on its own: the run is how they are
                            read, not how they are stored. They are all shown —
                            a correction spread over several months is exactly
                            when somebody needs to see each one, and a fold-away
                            made the per-month edit and delete buttons findable
                            only by whoever already knew they were there. */}
                        {spread && (
                          <ul className="mt-1.5 space-y-0.5 border-t border-amber-100 pt-1.5">
                            {g.items.map(a => (
                              <li key={a.id} className="flex items-center gap-2 text-[12px]">
                                <span className="w-12 shrink-0 font-semibold text-stone-600">{monthShort(a.month)}</span>
                                <span className="font-mono text-stone-700">
                                  {Number(a.amount) > 0 ? "+" : "−"}{num(Math.abs(Number(a.amount)))}
                                </span>
                                <span className="truncate text-[10.5px] text-stone-400">{stampOf(a)}</span>
                                {canEdit && (
                                  <span className="ml-auto flex items-center gap-1">
                                    <button onClick={() => setAdjModal({ month: a.month, editing: a })}
                                      title="Edit this month" className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-[#2f5b9c]">
                                      <Pencil size={12} />
                                    </button>
                                    <button onClick={() => deleteAdjustment(a)}
                                      title="Delete this month" className="rounded p-1 text-stone-400 hover:bg-red-50 hover:text-red-600">
                                      <Trash2 size={12} />
                                    </button>
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              </>}
            </div>

            {figureError && (
              <p className="mt-2 rounded-lg bg-red-600 px-2.5 py-1.5 text-[10px] font-medium text-white" role="alert">
                {figureError}
              </p>
            )}

            {/* Every change to a figure, with who and when. The sheet shows
                what a figure is; this shows how it got there, which is the
                question asked months later and the one nobody can reconstruct
                without a record. */}
            <div className="mt-3 rounded-xl border border-stone-200 bg-white">
              <button type="button"
                onClick={() => { setShowLog(o => !o); if (!showLog) loadLog(); }}
                aria-expanded={showLog}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left">
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-stone-700">
                  <Clock size={13} className="text-stone-400" /> Change log
                </span>
                <span className="flex items-center gap-1.5 text-[9px] text-stone-400">
                  {showLog ? "Hide" : "Every change to a figure, with who and when"}
                  <ChevronDown size={12} className={`transition-transform ${showLog ? "rotate-180" : ""}`} />
                </span>
              </button>
              {showLog && (
                auditLog.length === 0 ? (
                  <p className="border-t border-stone-100 px-3 py-2.5 text-[10px] text-stone-500">
                    Nothing recorded against {emp.full_name} yet.
                  </p>
                ) : (
                  <ul className="max-h-72 overflow-y-auto border-t border-stone-100">
                    {auditLog.map(e => {
                      // The direction is what somebody is looking for, so it is
                      // coloured rather than left inside the sentence.
                      const up = (e.detail ?? "").includes("(+");
                      const down = (e.detail ?? "").includes("(\u2212") || (e.detail ?? "").includes("(-");
                      return (
                        <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-stone-50 px-3 py-1.5 last:border-b-0">
                          <span className={`rounded px-1.5 py-0.5 text-[8px] font-bold ${
                            up ? "bg-red-50 text-red-700"
                            : down ? "bg-green-50 text-green-700"
                            : "bg-stone-100 text-stone-500"}`}>
                            {e.action.replace(/_/g, " ").toLowerCase()}
                          </span>
                          <span className="text-[10px] text-stone-700">{e.detail}</span>
                          <span className="ml-auto whitespace-nowrap text-[9px] text-stone-400">
                            {e.actor ?? "unknown"} · {new Date(e.created_at).toLocaleString("en-MY", {
                              day: "numeric", month: "short", year: "numeric",
                              hour: "2-digit", minute: "2-digit",
                            })}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </div>

            {/* Said once, under the sheet, rather than on each of seven cells:
                the figures before the first record are the earliest one held,
                not something anybody entered for those months. */}
            {inferredBefore && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11.5px] text-amber-900">
                No salary is recorded before {new Date(inferredBefore + "T00:00:00").toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric" })}.
                The months before it are shown at the earliest figure on record, which is what
                the import brought across — not a figure entered for those months.
              </p>
            )}

            {/* Said once in words, because the tag on each month is small and
                a tooltip is not an explanation anybody finds. */}
            {probation.confirmedOn && monthLines.some((_, i) => probationMonth(i + 1)) && (
              <p className="mt-3 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-[11.5px] text-stone-600">
                Confirmed {fmtDate(probation.confirmedOn)}. The months tagged{" "}
                <span className="rounded bg-stone-200 px-1 text-[8px] font-bold uppercase tracking-wide text-stone-500">prob</span>{" "}
                are on the probation salary, so the step up is the confirmation and not a
                correction.
              </p>
            )}

            {/* What the colours mean. The printed statement has carried
                this key for a while and the screen had none, so a red column
                on one and a red column on the other were explained in only
                one place. */}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-stone-500">
              <span className="font-semibold uppercase tracking-wider text-stone-400">Columns</span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.gross }} />
                Gross — what the schemes are worked out on
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.stat }} />
                PCB, EPF, SOCSO and EIS — taken by law and remitted
              </span>
              {monthLines.some(l => l.eplDeduction > 0) && (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.deduct }} />
                  EPL — loan repayment, off take-home after the statutory figures
                </span>
              )}
              {monthLines.some(l => (l.unpaidLeave?.days ?? 0) > 0) && (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.deduct }} />
                  Unpaid — days at the month&rsquo;s gross over its calendar days; the statutory
                  figures stay on the full wage
                </span>
              )}
              {customCols.some(c => c.type === "allowance") && (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.allow }} />
                  Allowances — paid on top, and outside every statutory figure
                </span>
              )}
              {customCols.some(c => c.type === "deduction") && (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.deduct }} />
                  Deductions — taken off take-home
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.net }} />
                Net — what reaches them
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: SHEET.lcm }} />
                Total LCM — what it costs the church
              </span>
            </div>

            <p className="text-[9px] text-stone-400 mt-2">
              EPF / SOCSO / EIS auto-calculated from the {rates ? year : "default"} rate table (<Link href="/payroll/rates" className="text-[#4a6da7] hover:underline">edit rates</Link>);
              <span className="font-semibold"> PCB entered manually</span> per month (click a PCB cell);
              a figure in brackets is the MTD suggestion for that month and is not withheld
              until it is keyed.
              Current-year increment takes effect from <span className="font-semibold">{MONTHS[effMonth - 1]}</span>{" "}
              {emp.increment_month_override != null
                ? <span className="text-amber-600 font-semibold">(manual override)</span>
                : `(joined ${effMonth === 1 ? "before" : "after"} July)`}.
              Figures are saved when a payroll run is generated (Phase 5).
            </p>

            {/* A suggestion is only as good as the record under it. Child
                relief comes off the chargeable income, so a family nobody has
                keyed reads as no family and the figure asks for too much tax.
                Said here rather than in each of twelve cells. */}
            {pcbRecordThin && Object.keys(pcbSuggestions).length > 0 && (
              <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-800">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                <span>
                  Married with no children recorded, so the PCB suggestions above claim no child
                  relief and are higher than they should be if there are children. Add them on the
                  employee record and the suggestion will fall.
                </span>
              </p>
            )}
            {!pcbReliefs && (
              <p className="mt-2 text-[11px] leading-relaxed text-stone-500">
                No PCB table has been keyed for {year}, so no suggestion is offered. The bands and
                reliefs are maintained per year beside the EPF and SOCSO rates.
              </p>
            )}
          </>
        )}
      </div>
      )}

      {/* Salary revision history + difference analysis */}
      {tab === "salary" && (
      <div className="bg-white border border-stone-200 rounded-2xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5"><Clock size={15} className="text-[#4a6da7]" /> Revision History</h2>
          {canEdit && (
            <button onClick={() => setShowRevision(true)} className="flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-[#4a6da7] text-white hover:bg-[#3d5c8f] print:hidden">
              <Plus size={13} /> Add Revision
            </button>
          )}
        </div>
        {/* A confirmation with nothing dated from it. Not an error — plenty
            of confirmations carry no raise — but it is the one that gets
            forgotten, so it is said while it is still current and then stops.
            See NUDGE_DAYS in lib/payroll/probation.ts. */}
        {probation.needsAttention && (
          <p className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-snug text-amber-900">
            <span className="font-semibold">
              {probation.kind === "on-probation"
                ? `On probation until ${fmtDate(probation.confirmedOn)}.`
                : `Confirmed ${fmtDate(probation.confirmedOn)}.`}
            </span>{" "}
            Nothing on the salary history is dated from it, so the confirmed figure is still the
            probation one. Add a revision effective {fmtDate(probation.confirmedOn)} if
            confirmation moved the pay &mdash; ignore this if it did not.
          </p>
        )}
        {salaries.length === 0 ? (
          <p className="text-sm text-stone-400">No revisions yet.</p>
        ) : (
          <div className="space-y-2">
            {salaries.map((s, i) => {
              const prev = salaries[i + 1] ?? null; // next-older
              const gross = grossOf(s);
              const prevGross = prev ? grossOf(prev) : null;
              const delta = prevGross !== null ? gross - prevGross : null;
              return (
                <div key={s.id} className="border border-stone-100 rounded-xl p-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-stone-700">Effective {fmtDate(s.effective_from)}</span>
                      {i === 0 && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-green-100 text-green-700 font-medium">Current</span>}
                      {/* Which side of confirmation this row sits on. The
                          amounts were always here; what was missing was
                          which of them was the probation one. */}
                      {probation.confirmedOn && s.effective_from < probation.confirmedOn && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-stone-100 text-stone-500 font-medium">Probation</span>
                      )}
                      {probation.confirmedOn && s.effective_from === probation.confirmedOn && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#eef5ff] text-[#2f5b9c] font-medium">On confirmation</span>
                      )}
                      {s.reason && <span className="text-xs text-stone-400">· {s.reason}</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-stone-700 font-mono">{formatCurrency(gross)}</span>
                      {delta !== null && (
                        <span className={`text-[11px] font-semibold flex items-center gap-0.5 px-1.5 py-0.5 rounded-full ${
                          delta > 0 ? "bg-green-100 text-green-700" : delta < 0 ? "bg-red-100 text-red-600" : "bg-stone-100 text-stone-500"
                        }`}>
                          {delta > 0 ? <TrendingUp size={10} /> : delta < 0 ? <TrendingDown size={10} /> : <Minus size={10} />}
                          {delta > 0 ? "+" : ""}{formatCurrency(delta)}
                          {prevGross ? ` (${delta > 0 ? "+" : ""}${((delta / prevGross) * 100).toFixed(1)}%)` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                  {/* per-component diff vs previous */}
                  {prev && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px] text-stone-500">
                      {COMPONENTS.map(c => {
                        const cur = Number(s[c.key]); const old = Number(prev[c.key]);
                        if (cur === old) return null;
                        const d = cur - old;
                        return (
                          <span key={c.key}>
                            {c.label}: <span className="font-mono">{formatCurrency(old)} → {formatCurrency(cur)}</span>
                            <span className={d > 0 ? "text-green-600" : "text-red-600"}> ({d > 0 ? "+" : ""}{formatCurrency(d)})</span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <div className="text-[10px] text-stone-300 mt-1.5">Recorded {fmtDateTime(s.created_at)}{s.created_by ? ` by ${s.created_by}` : ""}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* ── Payslips tab ── */}
      {tab === "payslips" && (
        <div className="bg-white border border-stone-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5"><Receipt size={15} className="text-[#4a6da7]" /> Payslips — {year}</h2>
            <div className="flex items-center gap-1">
              <button onClick={() => setYear(y => y - 1)} className="px-2 py-1 text-xs rounded-lg border border-stone-200 hover:bg-stone-50">‹</button>
              <span className="text-sm font-semibold text-stone-700 w-12 text-center">{year}</span>
              <button onClick={() => setYear(y => y + 1)} className="px-2 py-1 text-xs rounded-lg border border-stone-200 hover:bg-stone-50">›</button>
            </div>
          </div>
          {!current ? (
            <p className="text-sm text-stone-400">Add salary components first — payslips are generated from the yearly sheet.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
              {monthLines.map((l, i) => (
                <button key={i} onClick={() => setSlipMonth(i)}
                  className="text-left border border-stone-200 rounded-xl px-3.5 py-3 hover:border-[#4a6da7]/40 hover:shadow-sm transition-all group">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-stone-700">{MONTHS[i]} {year}</span>
                    <Share2 size={13} className="text-stone-300 group-hover:text-[#4a6da7] transition-colors" />
                  </div>
                  <div className="text-[11px] text-stone-400 mt-1">Net pay</div>
                  <div className="text-sm font-mono font-semibold text-stone-700">{formatCurrency(l.net)}</div>
                </button>
              ))}
            </div>
          )}
          <p className="text-[11px] text-stone-400 mt-3">Click a month to preview, print or share the salary slip.</p>
        </div>
      )}

      {/* ── Allowances tab ── */}
      {tab === "salary" && (
        <div className="bg-white border border-stone-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5">
              <Wallet size={15} className="text-[#4a6da7]" /> Allowances
            </h2>
            <Link href="/recurring" className="flex items-center gap-1 text-xs font-semibold text-[#4a6da7] hover:text-[#3d5c8f] transition-colors">
              Recurring payments <ExternalLink size={12} />
            </Link>
          </div>
          <p className="text-xs text-stone-400 mb-4">
            Paid outside payroll, on the monthly recurring expenses PV. Not salary, not taxed as
            salary, and not part of the EPF or SOCSO base — which is why it does not appear on the
            payslip. Editing here edits the recurring payment itself.
          </p>

          {allowances.length === 0 ? (
            <p className="text-sm text-stone-400">
              No allowance is linked to this employee. If they receive one, open it under
              Recurring payments and set the employee there.
            </p>
          ) : (
            <div className="space-y-2.5">
              {allowances.map(a => {
                const edited = allowanceEdit[a.id];
                const renamed = nameEdit[a.id] !== undefined && nameEdit[a.id].trim() !== a.name;
                const dirty = (edited !== undefined && parseFloat(edited) !== Number(a.amount)) || renamed;
                return (
                  <div key={a.id} className="border border-stone-200 rounded-xl p-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <input value={nameEdit[a.id] ?? a.name}
                        onChange={e => setNameEdit(m => ({ ...m, [a.id]: e.target.value }))}
                        className="text-sm font-bold text-stone-700 border border-transparent hover:border-stone-200 focus:border-[#2f5b9c] rounded px-1.5 py-0.5 outline-none flex-1 min-w-[12rem]" />
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          a.active ? "bg-green-100 text-green-700" : "bg-stone-100 text-stone-500"}`}>
                          {a.active ? "Active" : "Stopped"}
                        </span>
                        {canEdit && (
                          <button onClick={() => removeAllowance(a)} disabled={savingAllowance === a.id}
                            title={a.current_pv_no ? "Stop this allowance" : "Delete this allowance"}
                            className="text-stone-400 hover:text-red-600 transition-colors">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 mt-3 text-sm items-end">
                      <label className="block">
                        <span className="block text-[11px] font-semibold text-stone-400">Amount / month</span>
                        <input type="number" step="0.01" min="0"
                          value={edited ?? String(a.amount ?? "")}
                          onChange={e => setAllowanceEdit(m => ({ ...m, [a.id]: e.target.value }))}
                          className="mt-0.5 w-32 border border-stone-200 rounded-lg px-2 py-1 text-sm font-mono outline-none focus:border-[#2f5b9c]" />
                      </label>
                      <Field label="Frequency" value={a.frequency ?? "—"} />
                      <Field label="Next due" value={a.next_due ? fmtDate(a.next_due) : "—"} />
                      <Field label="Latest PV" value={a.current_pv_no ?? "—"} />
                    </div>
                    {dirty && (
                      <div className="mt-3 flex items-center gap-2">
                        <button onClick={() => saveAllowance(a)} disabled={savingAllowance === a.id}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#4a6da7] text-white hover:bg-[#3d5c8f] disabled:opacity-60">
                          {savingAllowance === a.id ? "Saving…" : "Save"}
                        </button>
                        <button onClick={() => setAllowanceEdit(m => { const n = { ...m }; delete n[a.id]; return n; })}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg text-stone-500 hover:bg-stone-100">
                          Cancel
                        </button>
                        <span className="text-[11px] text-stone-400">
                          Changes the recurring payment, so it lands on the next monthly PV.
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
              <p className="text-[11px] text-stone-400 pt-1">
                Total {formatCurrency(allowances.filter(a => a.active).reduce((t, a) => t + Number(a.amount || 0), 0))} a month,
                on top of salary and taxed separately.
              </p>
            </div>
          )}

          {canEdit && (
            <div className="mt-4 border-t border-stone-200 pt-4">
              <p className="text-xs font-semibold text-stone-500 mb-2">Add an allowance</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block">
                  <span className="block text-[11px] text-stone-400">What it is</span>
                  <input value={newAllowance.name}
                    onChange={e => setNewAllowance(n => ({ ...n, name: e.target.value }))}
                    placeholder="e.g. Petrol allowance"
                    className="mt-0.5 w-56 border border-stone-200 rounded-lg px-2 py-1 text-sm outline-none focus:border-[#2f5b9c]" />
                </label>
                <label className="block">
                  <span className="block text-[11px] text-stone-400">Amount / month</span>
                  <input type="number" step="0.01" min="0" value={newAllowance.amount}
                    onChange={e => setNewAllowance(n => ({ ...n, amount: e.target.value }))}
                    className="mt-0.5 w-32 border border-stone-200 rounded-lg px-2 py-1 text-sm font-mono outline-none focus:border-[#2f5b9c]" />
                </label>
                <button onClick={addAllowance} disabled={addingAllowance}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#4a6da7] text-white hover:bg-[#3d5c8f] disabled:opacity-60">
                  {addingAllowance ? "Adding…" : "Add"}
                </button>
              </div>
              <p className="text-[11px] text-stone-400 mt-2">
                Goes into the same monthly bundle as the others
                {allowanceTemplate?.group_name ? ` (${String(allowanceTemplate.group_name)})` : ""}.
                Not salary, so it is not taxed as salary and does not change EPF or SOCSO.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Loans tab ── */}
      {tab === "loans" && (
        <div className="bg-white border border-stone-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5"><HandCoins size={15} className="text-[#4a6da7]" /> Employee Loans</h2>
            <Link href="/payroll/loans" className="flex items-center gap-1 text-xs font-semibold text-[#4a6da7] hover:text-[#3d5c8f] transition-colors">
              Loan register <ExternalLink size={12} />
            </Link>
          </div>
          {loans.length === 0 ? (
            <p className="text-sm text-stone-400">No loans on record for this employee.</p>
          ) : (
            <div className="space-y-2.5">
              {loans.map(ln => {
                const nowY = new Date().getFullYear();
                const nowM = new Date().getMonth() + 1;
                const remaining = ln.status === "ACTIVE" ? outstandingAfter(ln, nowY, nowM) : ln.status === "SETTLED" ? 0 : ln.term_months;
                const paidCount = ln.term_months - remaining;

                // What is owed, from what has actually been repaid — the same
                // sum the loan register does, so the two screens stop giving
                // different answers about the same loan. They differed on 19
                // of 20 active loans and by RM118,000 in total, because this
                // card read the instalments off the calendar and called the
                // result "Outstanding".
                //
                // The schedule is a projection and the library says so: a
                // month missed, a month paid twice or a lump sum settled off
                // the books all make the real figure differ. It is kept, as
                // the schedule position, which is a different question and a
                // useful one.
                const reps = loanRepayments.filter(r => r.loan_id === ln.id);
                const repaid = reps.reduce((s, r) => s + Number(r.amount), 0);
                // Nothing recorded at all means nothing is known, not that
                // the whole principal is owed. Four loans would otherwise be
                // shown as fully repaid on one screen and untouched on the
                // other; neither figure was earned.
                const nothingRecorded = ln.status === "ACTIVE" && reps.length === 0;
                const owed = Math.max(0, round2(Number(ln.principal) - repaid));
                const balance = ln.status === "SETTLED" ? 0 : owed;
                const statusStyle: Record<string, string> = {
                  ACTIVE: "bg-green-100 text-green-700",
                  SETTLED: "bg-stone-100 text-stone-500",
                  PENDING: "bg-amber-100 text-amber-700",
                  REJECTED: "bg-red-100 text-red-600",
                };
                return (
                  <div key={ln.id} className="border border-stone-200 rounded-xl p-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-stone-700 font-mono">{ln.loan_no}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${statusStyle[ln.status] ?? "bg-stone-100 text-stone-500"}`}>{ln.status}</span>
                      </div>
                      <span className="text-xs text-stone-400">
                        Started {fmtDate(ln.start_month)}
                        {/* When it ended, where it ended early. Without it a
                            settled loan and one that ran its term read the
                            same, and only one of them has instalments that
                            were never taken. */}
                        {ln.status === "SETTLED" && ln.settled_on && <> · settled {fmtDate(ln.settled_on)}</>}
                      </span>
                    </div>
                    {ln.purpose && <p className="text-xs text-stone-500 mt-1">{ln.purpose}</p>}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 mt-3 text-sm">
                      <Field label="Principal" value={formatCurrency(ln.principal)} />
                      <Field label="Instalment" value={`${formatCurrency(ln.monthly_installment)} / mth`} />
                      <Field label="By the schedule" value={`month ${Math.max(0, paidCount)} of ${ln.term_months}`} />
                      {/* Never "Outstanding" on its own, the way the PTPTN
                          block below has always been careful to say "our
                          record": this is the principal less what has been
                          recorded against it, and what has been recorded is
                          not always what has been paid. */}
                      <Field label="Outstanding (our record)"
                        value={nothingRecorded ? "not recorded" : formatCurrency(balance)} />
                    </div>
                    {/* The gap that made the two screens disagree. 17 of the
                        20 active loans have no opening balance keyed, so the
                        money view reads as though nothing had ever been
                        repaid — which is exactly what migration 260 built the
                        opening balance to prevent. */}
                    {nothingRecorded && (
                      <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                        <span>
                          Nothing is recorded against this loan — no opening balance, and no
                          payroll run has taken an instalment. By the schedule it would be at
                          month {Math.max(0, paidCount)} of {ln.term_months}, but that is the
                          calendar talking, not the money. Key what was repaid before this system
                          from the{" "}
                          <Link href="/payroll/loans" className="font-semibold underline">loan register</Link>.
                        </span>
                      </p>
                    )}
                    {ln.status === "ACTIVE" && (
                      <div className="mt-3">
                        <div className="h-1.5 rounded-full bg-stone-100 overflow-hidden">
                          <div className="h-full rounded-full bg-[#4a6da7] transition-all" style={{ width: `${ln.term_months > 0 ? Math.min(100, (paidCount / ln.term_months) * 100) : 0}%` }} />
                        </div>
                        <p className="text-[10px] text-stone-400 mt-1">Repayments appear in the EPL column of the yearly sheet from {fmtDate(ln.start_month)}.</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ── PTPTN ──
              Here because it is the same thing to the person reading it:
              money coming out of salary every month until a debt is paid. It
              is NOT the same thing underneath — LCM lends the staff loan above
              and merely remits this one — so the figures are labelled for what
              they are and nothing is inferred from the loan amount. */}
          <div className="mt-6 border-t border-stone-100 pt-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-stone-700 flex items-center gap-1.5">
                <GraduationCap size={15} className="text-[#4a6da7]" /> PTPTN
              </h2>
              <Link href="/payroll/ptptn" className="flex items-center gap-1 text-xs font-semibold text-[#4a6da7] hover:text-[#3d5c8f] transition-colors">
                PTPTN register <ExternalLink size={12} />
              </Link>
            </div>
            {ptptnDirections.length === 0 ? (
              <p className="text-sm text-stone-400">
                No PTPTN deduction on record for this employee.{" "}
                <Link href="/payroll/ptptn" className="font-semibold text-[#4a6da7] hover:underline">Add one</Link> if there is a direction to deduct.
              </p>
            ) : (
              <div className="space-y-2.5">
                {ptptnDirections.map(d => {
                  const left = recordedBalance(d, ptptnTaken);
                  const flag = needsAttention(d, ptptnTaken);
                  const statusStyle: Record<string, string> = {
                    ACTIVE: "bg-green-100 text-green-700",
                    STOPPED: "bg-stone-100 text-stone-500",
                    COMPLETED: "bg-stone-100 text-stone-500",
                  };
                  return (
                    <div key={d.id} className="border border-stone-200 rounded-xl p-4">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-stone-700">{d.reference_no || "PTPTN"}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${statusStyle[d.status] ?? "bg-stone-100 text-stone-500"}`}>{d.status}</span>
                        </div>
                        <span className="text-xs text-stone-400">
                          From {fmtDate(d.started_on)}
                          {d.ended_on && <> · to {fmtDate(d.ended_on)}</>}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 mt-3 text-sm">
                        <Field label="Loan amount" value={d.loan_amount === null ? "—" : formatCurrency(Number(d.loan_amount))} />
                        <Field label="Instalment" value={`${formatCurrency(Number(d.monthly_amount))} / mth`} />
                        {/* Never "balance" on its own. It is what PTPTN last
                            advised less what LCM has deducted since, and the
                            employee may have paid PTPTN directly. */}
                        <Field label="Outstanding (our record)" value={left === null ? "not advised" : formatCurrency(left)} />
                        <Field label="Advised" value={d.balance_as_at ? fmtDate(d.balance_as_at) : "—"} />
                      </div>
                      {flag.attention && flag.why && (
                        <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                          <span>{flag.why}</span>
                        </p>
                      )}
                      {d.status === "ACTIVE" && (
                        <p className="text-[10px] text-stone-400 mt-2">
                          Deductions appear in the PTPTN column of the yearly sheet from {fmtDate(d.started_on)}, and are recorded when a payroll run is finalised.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Documents tab — maintenance file ── */}
      {tab === "documents" && <EmployeeDocuments employeeId={emp.id} canEdit={canEdit} />}

      {showRevision && current && (
        <RevisionModal employeeId={emp.id} latest={current}
          emp={emp} payrollCategory={payrollCategory} rates={rates} bands={bands} year={year}
          onClose={() => setShowRevision(false)}
          onSaved={(summary) => {
            setShowRevision(false);
            load();
            // The revision is the moment somebody wants confirming: they have
            // just changed what a person is paid, and the sheet behind the
            // modal redraws without otherwise saying that anything happened.
            notify.ok("Salary revision saved", summary);
          }} />
      )}

      {editingEmployee && me && emp && (
        <EmployeeModal
          user={me} existing={emp} departments={[]}
          onClose={() => setEditingEmployee(false)}
          onSaved={() => { setEditingEmployee(false); load(); notify.ok("Employee updated"); }}
        />
      )}

      <Toast handle={notify} />

      {confirmAsk && (
        <ConfirmDialog
          title={confirmAsk.title}
          message={confirmAsk.body}
          confirmLabel={confirmAsk.label}
          danger
          loading={confirmBusy}
          onCancel={() => setConfirmAsk(null)}
          onConfirm={async () => {
            setConfirmBusy(true);
            try { await confirmAsk.run(); } finally {
              setConfirmBusy(false);
              setConfirmAsk(null);
            }
          }}
        />
      )}

      {slipMonth !== null && monthLines[slipMonth] && (
        <SlipModal emp={emp} month={MONTHS[slipMonth]} year={year}
          line={monthLines[slipMonth]} monthNum={slipMonth + 1}
          salary={current}
          onClose={() => setSlipMonth(null)} />
      )}

      {payItemModal && (
        <PayItemModal
          employeeId={emp.id} employeeName={emp.full_name} year={year}
          month={payItemModal.month} editing={payItemModal.editing}
          onClose={() => setPayItemModal(null)}
          onSaved={async () => { setPayItemModal(null); await refreshCustomItems(); }}
        />
      )}

      {adjModal && (
        <AdjustmentModal
          employeeId={emp.id} employeeName={emp.full_name} year={year}
          month={adjModal.month} editing={adjModal.editing}
          figureBefore={figureBefore}
          onClose={() => setAdjModal(null)}
          onSaved={async () => { setAdjModal(null); await refreshAdjustments(); }}
        />
      )}

      {showYearlySheet && current && (
        <YearlySheetModal
          emp={emp} year={year} salary={current}
          monthLines={monthLines} thirteenth={thirteenth}
          pcbArr={pcbFinal} customItemsByMonth={customItemsByMonth}
          effMonth={effMonth} grossParts={monthLines.map((l, i) => grossPartsFor(i + 1, l))}
          qualificationLabel={qualificationLabel} qualificationAmount={qualificationAmount}
          ptptnClosing={ptptnBalance(13)}
          adjustments={adjustments} loans={loans}
          dateJoined={dateJoined} postings={postings}
          onClose={() => setShowYearlySheet(false)}
        />
      )}
    </div>
  );
}

// ─── Yearly Sheet Modal ──────────────────────────────────────────────────────
function YearlySheetModal({ emp, year, salary, monthLines, thirteenth, pcbArr, customItemsByMonth, effMonth, grossParts, qualificationLabel, qualificationAmount, ptptnClosing, adjustments, loans, dateJoined, postings, onClose }: {
  emp: PayrollEmployee;
  /**
   * When they joined LCM, and where they have served — both from the
   * directory. The statement prints the engagement being paid and the
   * whole of their time with the church, because the bonus counts on one
   * and the appreciation for long service counts on the other.
   */
  dateJoined: string | null;
  postings: PostingRow[];
  year: number;
  salary: PayrollSalary;
  monthLines: CalcLine[];
  thirteenth: CalcLine | null;
  pcbArr: number[];
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  effMonth: number;
  /** What each month's gross is made of, for the footer of the printed sheet. */
  grossParts: (GrossBreakdown | null)[];
  /**
   * The qualification the basic is set against, and what the scale says it is
   * worth in this year. Null where nothing has been recorded — which is every
   * employee until the ladder and its amounts are entered at Payroll → Scale.
   */
  qualificationLabel: string | null;
  qualificationAmount: number | null;
  /** Our record of the PTPTN debt at the end of the year, where one was advised. */
  ptptnClosing: number | null;
  /** This year's corrections. Already scoped to the year by the query. */
  adjustments: PayrollAdjustment[];
  loans: EmployeeLoan[];
  onClose: () => void;
}) {
  const MONTH_LABELS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
  const [whatsappHint, setWhatsappHint] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  /**
   * When this copy was produced.
   *
   * Taken once, when the sheet is opened, rather than read fresh as it prints:
   * the paper and the screen have to agree, and a stamp that moved between
   * looking at it and printing it would be the one thing on the page nobody
   * could check. Opening the sheet is producing the copy.
   */
  const [producedAt] = useState(() => new Date());
  const producedStamp = producedAt.toLocaleString("en-MY", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  });

  /**
   * The scale the sheet will print at, applied to the preview as well — see
   * fitPreview. Null until it has been measured, and the sheet renders at its
   * natural size for that one frame so there is something to measure.
   */
  const [previewScale, setPreviewScale] = useState<number | null>(null);
  /** The same figure, readable from the print handlers without re-binding them. */
  const scaleRef = useRef<number | null>(null);
  /**
   * The paper, and the part of it that can be printed on.
   *
   * Full A4 landscape is 1123 by 794 CSS pixels at 96 to the inch; the @page
   * rule takes 10mm off each edge, leaving 1047 by 718 to print in. The
   * preview draws both — the sheet at its full size, the margin as padding —
   * so what is on screen is the piece of paper, not an approximation of it.
   */
  /**
   * Slack against a page that is measured and then moves.
   *
   * Measured the moment the fonts land, the sheet came back nine pixels under
   * the page and eleven pixels over it once the paper around it had rendered
   * — sub-pixel rounding at a fractional zoom, mostly, and it does not settle
   * in the same place twice. Twenty-four pixels is three percent of the page
   * and takes the scale from 0.56 to 0.55, which nobody can see. A second
   * sheet of paper carrying one signature line is not in the same class of
   * problem.
   */
  const FIT_SAFETY_PX = 24;
  const PRINTABLE = a4Landscape(10);
  const MARGIN_PX = (10 / 25.4) * 96;
  const PAPER = { width: PRINTABLE.width + MARGIN_PX * 2, height: PRINTABLE.height + MARGIN_PX * 2 };

  /**
   * Print the sheet and nothing else.
   *
   * This used to hide the page with `visibility: hidden` and pull the sheet out
   * with `position: fixed`. Both were wrong for paper. A fixed box is fixed to
   * the PAGE, so the browser repeated the whole statement on every sheet that
   * came out — and `visibility: hidden` only makes things invisible, it does
   * not reclaim the space they occupy, so the sheet had a page of the app's
   * chrome laid out underneath it.
   *
   * Instead: walk from the sheet up to <body> and `display: none` everything
   * hanging off that path, then flatten the path itself into plain blocks. The
   * sheet is left as ordinary flowing content, which is the one thing that
   * paginates correctly.
   */
  useEffect(() => {
    const style = document.createElement("style");
    style.id = "ys-print-css";
    style.textContent = `
      /* ── How the statement's tables look, on screen and on paper ──────────
         Kept here rather than on sixty className strings so the rules read as
         the decisions they are, and so one change lands everywhere at once. */

      /* Black gridlines, heavy enough to survive a grayscale photocopy. The
         app's stone-200 hairlines look right on a screen and all but vanish
         off a printer. */
      #ys-print-area table { border-collapse: collapse; }
      #ys-print-area table th,
      #ys-print-area table td { border: 1.5px solid #000 !important; }

      /* Everything sits centred in its cell, headings included, so a column
         and its heading line up. Both tables: the profile reads as a form
         once it is centred, and a statement whose two halves were aligned
         differently looked like two documents stapled together. */
      #ys-print-area table th,
      #ys-print-area table td { text-align: center !important; }

      /* -- Room to breathe --------------------------------------------------
         Five more pixels between every row, which is close to exactly the
         slack the page had left over.

         The horizontal padding goes the other way, down from 8px a side to 3.
         The months table is the widest thing on the sheet and was already
         within a whisker of the paper's edge, so that padding was the only
         width there was to give back -- and giving it back is what lets the
         figures themselves grow, by way of the fit step, which now scales up
         as well as down. */
      #ys-print-area table th,
      #ys-print-area table td { padding-top: 6.5px !important; padding-bottom: 6.5px !important; }
      #ys-print-area .ys-months th,
      #ys-print-area .ys-months td { padding-left: 3px !important; padding-right: 3px !important; }

      /* Ten pixels on every size. Written out rather than scaled, because
         each step here is a deliberate distance from the next -- a heading, a
         figure, a footnote -- and multiplying them would close those gaps up.

         This only fits because of the 3px horizontal padding above. At the
         8px it used to carry, a figure like 2,660.00 had nowhere to break and
         Chrome clipped the Net and Total LCM columns clean off the paper
         rather than wrapping them. The two changes are one change. */
      #ys-print-area table { font-size: 22px !important; }
      #ys-print-area table th { font-size: 21px !important; }
      #ys-print-area table td { font-size: 22px !important; }
      #ys-print-area table th div:first-child { font-size: 20px !important; }
      #ys-print-area table th div:last-child  { font-size: 18px !important; }

      #ys-print-area .ys-head > div:nth-child(1) { font-size: 21px !important; }
      /* Fifteen more than the 30 it was set at, now that it carries the name
         as well as the title. The sheet is laid out at about twice the size
         it prints at and then scaled to fit, so there is room on the line
         for both — a long name wraps to a second centred line rather than
         running off the paper, and the fit step absorbs the height. */
      #ys-print-area .ys-head > div:nth-child(2) { font-size: 45px !important; }
      #ys-print-area .ys-head > div:nth-child(3) { font-size: 24px !important; }
      #ys-print-area .ys-caption { font-size: 22px !important; }
      #ys-print-area .ys-notes,
      #ys-print-area .ys-notes p { font-size: 20px !important; }
      /* Print scales the type and not the widths, so a block added without a
         rule here comes out at half the size of its own heading. */
      #ys-print-area .ys-revisions div,
      #ys-print-area .ys-revisions span { font-size: 19px !important; }
      #ys-print-area .ys-revisions .ys-rev-head { font-size: 17px !important; }
      /* The label column is sized for the 9.5px it wears on screen. Print
         scales the type and not the width, so "STATUTORY" ran straight under
         the first box; the column has to be restated at the size it is
         actually set in. */
      #ys-print-area .ys-revisions .ys-rev-lab {
        width: 140px !important;
        font-size: 17px !important;
      }
      /* The make-up block, which prints at the size of the notes around it
         rather than the 10px it wears on screen.
         
         Everything under this heading is restated for paper one class at a
         time — the table, the head, the captions, the revisions — because
         print scales the type and not the widths. A block added without a
         rule here does not come out slightly small; it comes out at half the
         size of its own heading, next to figures three times its height.
         The two fixed columns are restated for the same reason ys-rev-lab is:
         they are sized for the 10px they are set in on screen. */
      #ys-print-area .ys-makeup td { font-size: 19px !important; }
      #ys-print-area .ys-makeup .ys-mk-head { font-size: 17px !important; }
      #ys-print-area .ys-makeup .ys-mk-when { font-size: 17px !important; }
      /* No fixed widths here any more. They were sized for three columns of
         divs; the block is a table now, and a table sizes its own columns
         around labels that must not wrap. Forcing a width back on would
         reintroduce the very wrap the table was made to stop. */

      #ys-print-area .ys-signatures div { font-size: 21px !important; }
      /* The name is what identifies the sheet in a stack of printed ones, so
         it outgrows the line of type beside it rather than matching it. */
      #ys-print-area .ys-signatures .ys-sig-name { font-size: 28px !important; }

      /* The annual line is the one somebody looks for first. Black fill and
         white type carry that through a monochrome print, where the blue it
         used to wear came out the same mid-grey as every other heading. The
         allowance and deduction columns lose their green and red here too;
         the + and − in front of each figure is what says which is which
         once the colour has gone anyway. */
      #ys-print-area .ys-annual td {
        background: #000 !important;
        color: #fff !important;
        font-weight: 800 !important;
        border-color: #000 !important;
      }

      @media print {
      /* The sheet is wider than it is tall; asking for it sideways saves the
         user reaching for the Layout menu every time. */
      @page { size: A4 landscape; margin: 10mm; }

      .ys-print-off { display: none !important; }
      .ys-print-path {
        display: block !important;
        position: static !important;
        overflow: visible !important;
        width: auto !important; max-width: none !important;
        height: auto !important; max-height: none !important;
        margin: 0 !important; padding: 0 !important;
        background: #fff !important;
      }
      #ys-print-area {
        width: auto !important; max-width: none !important;
        padding: 0 !important; margin: 0 !important;
      }

      /* If it does run to a second page, break it somewhere a reader can
         follow: never through a row, never through the signatures, and with
         the column headings repeated above the months that carried over. */
      #ys-print-area thead { display: table-header-group; }
      #ys-print-area tr { break-inside: avoid; page-break-inside: avoid; }
      #ys-print-area .ys-keep { break-inside: avoid; page-break-inside: avoid; }

      /* Screen spacing is generous because there is no page to run out of.
         On paper it is the difference between one sheet and two. */
      #ys-print-area .ys-notes { margin-bottom: 8px !important; }
      #ys-print-area .ys-signatures { margin-top: 18px !important; }
      #ys-print-area .ys-sig-line { height: 34px !important; }

      /* Chrome drops background fills by default when printing. Without this
         the annual line prints as white-on-white — invisible. */
      #ys-print-area .ys-annual td { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }
    `;
    document.head.appendChild(style);

    const { width: PAGE_W, height: PAGE_H } = a4Landscape(10);

    const mark = () => {
      const area = document.getElementById("ys-print-area");
      if (!area) return;
      for (let el: HTMLElement | null = area; el && el !== document.body; el = el.parentElement) {
        for (const sib of Array.from(el.parentElement?.children ?? [])) {
          if (sib !== el) sib.classList.add("ys-print-off");
        }
        if (el !== area) el.classList.add("ys-print-path");
      }

      /*
       * Size the sheet so it lands on one page.
       *
       * Three things made the old version of this unreliable, and all three
       * showed up the moment a real record had more columns than a test one.
       *
       * It compared the area's width against the page. That number meant
       * nothing: the table is width:100%, so in print it fills the page
       * whatever it contains, while on screen it reports the width of the
       * modal. Every sheet was being penalised for being in a wide window.
       *
       * It measured height at the screen's width and then applied a zoom.
       * But `zoom` changes the layout width too -- at 0.6 the sheet is laid
       * out at 1/0.6 of the page and then scaled down -- so the height that
       * was measured belonged to a layout that was never going to be used.
       *
       * And when the answer came out below the floor it applied no zoom at
       * all, which is the opposite of what a floor is for: the sheet that was
       * too big to fit printed at full size and ran off the page.
       *
       * So: lay the sheet out at the width a scale will actually give it, and
       * search for the largest scale whose height lands on the page.
       *
       * The search itself is lib/payroll/fit-to-page, where it can be tested.
       * It replaced a 5%-step scan with one fault left in it: when nothing
       * fitted even at the floor it applied NO scale at all, so the single
       * document that most needed shrinking printed at full size over three
       * pages. The statement reached that state when PTPTN, the make-up block
       * and the revision log arrived, each eating a little of the slack the
       * steps had been tuned against. A floor is a limit on how small to go,
       * not an instruction to give up.
       */
      const kids = Array.from(area.children) as HTMLElement[];
      if (!kids.length) return;
      const heightAt = (scale: number) => {
        area.style.zoom = String(scale);
        // What the page will give it: width:auto at print means the page box,
        // and a zoomed box lays out at its visual width divided by the scale.
        // max-width has to go with it — the sheet carries max-w-[1400px] for
        // the screen, and left in place it caps the measuring layout, so every
        // scale below about 0.75 was measured at a width the paper will never
        // impose and came back far too tall.
        area.style.maxWidth = "none";
        area.style.width = `${PAGE_W / scale}px`;
        // getBoundingClientRect accounts for zoom, so this is the height the
        // paper will see. The element's own box, not the span of its children
        // — a span starts at the first child's top and so drops any margin
        // above it, and the sheet's first block carries one. Measured that
        // way it came back 720 against a 718 page while the box was 743, and
        // 25 pixels is a second sheet with a signature line on it.
        return area.getBoundingClientRect().height;
      };

      // 0.3 of the 22px the table is set at for paper is about 7px, which is
      // where the React-PDF copy of this same statement sets its figures — so
      // the floor is low enough to be worth printing and no lower.
      const chosen = chooseScale(heightAt, PAGE_H, { min: 0.3, max: 1.5, safetyPx: FIT_SAFETY_PX });
      area.style.width = "";
      area.style.maxWidth = "";
      area.style.zoom = String(chosen);
    };
    const unmark = () => {
      const area = document.getElementById("ys-print-area");
      // Clearing these outright used to be right, when the preview carried no
      // inline sizing of its own. It does now — it is laid out as the page —
      // so clearing them after a print left the sheet at its natural size on
      // a page-sized sheet of paper until something happened to re-render it.
      if (area) {
        area.style.maxWidth = "";
        if (scaleRef.current) {
          area.style.zoom = String(scaleRef.current);
          area.style.width = `${PAGE_W / scaleRef.current}px`;
        } else {
          area.style.zoom = ""; area.style.width = "";
        }
      }
      for (const el of Array.from(document.querySelectorAll(".ys-print-off, .ys-print-path"))) {
        el.classList.remove("ys-print-off", "ys-print-path");
      }
    };

    window.addEventListener("beforeprint", mark);
    window.addEventListener("afterprint", unmark);

    /*
     * Show the page, not the markup it is made of.
     *
     * The type sizes above are set for paper and deliberately sit outside the
     * print media query, because the fit is measured in beforeprint and the
     * browser has not switched to print styles by then — measuring 10px type
     * and then printing 22px would answer the wrong question entirely.
     *
     * The cost was the preview. A sheet laid out for a 1047px page at 22px
     * type, dropped into a 1400px modal, is a statement about twice the size
     * it will print at, running off the bottom of the window with no way to
     * tell whether it was going to fit. Asked whether it fits on one page,
     * nobody could answer from looking at it.
     *
     * So the preview gets exactly what the printer gets: laid out at the page
     * width the scale implies, zoomed by that scale. What is on screen is then
     * one A4 landscape page at 1047 by 718 CSS pixels, which is what comes out
     * of the printer and fits in a laptop window besides.
     */
    const fitPreview = () => {
      const area = document.getElementById("ys-print-area");
      if (!area) return;
      const prev = { zoom: area.style.zoom, width: area.style.width,
                     maxWidth: area.style.maxWidth, padding: area.style.padding };
      if (!area.children.length) return;
      const heightAt = (scale: number) => {
        area.style.zoom = String(scale);
        area.style.maxWidth = "none";
        area.style.width = `${PAGE_W / scale}px`;
        area.style.padding = "0";
        return area.getBoundingClientRect().height;
      };
      const chosen = chooseScale(heightAt, PAGE_H, { min: 0.3, max: 1.5, safetyPx: FIT_SAFETY_PX });
      // Restore anything that was set, then apply the answer through React.
      // Measuring left the element at the last scale it tried.
      area.style.zoom = prev.zoom;
      area.style.width = prev.width;
      area.style.maxWidth = prev.maxWidth;
      area.style.padding = prev.padding;
      scaleRef.current = chosen;
      setPreviewScale(chosen);
    };
    // Once the fonts are in. Measured on the next frame instead, the sheet
    // came back 718 against a 718 page and settled two pixels taller when the
    // fonts arrived — and the preview would have been showing a scale the
    // printer was never going to use. The frame is the fallback for a browser
    // that does not offer document.fonts.
    let raf = 0;
    const ready = (document as Document & { fonts?: FontFaceSet }).fonts?.ready;
    if (ready) ready.then(() => { raf = requestAnimationFrame(fitPreview); });
    else raf = requestAnimationFrame(fitPreview);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("beforeprint", mark);
      window.removeEventListener("afterprint", unmark);
      unmark();
      style.remove();
    };
  }, []);

  // Build custom columns (same logic as parent)
  const customCols: { label: string; type: "allowance" | "deduction" }[] = [];
  const _seen = new Set<string>();
  for (let m = 1; m <= 13; m++) {
    for (const ci of customItemsByMonth[m] ?? []) {
      const key = `${ci.label}|${ci.type}`;
      if (!_seen.has(key)) { _seen.add(key); customCols.push({ label: ci.label, type: ci.type }); }
    }
  }
  /**
   * The column's figure for a month.
   *
   * Sums every matching row rather than taking the first. calcLine adds them
   * all, so a first-match column disagreed with the net beside it the moment
   * two rows shared a name — which is what happens when a standing allowance is
   * topped up for a single month. Matched on direction too, so an allowance and
   * a deduction sharing a name cannot cancel each other out.
   */
  function customAmt(monthNum: number, col: { label: string; type: "allowance" | "deduction" }): number {
    // The 13th row reads the line that was computed, not the item rows. Only
    // some items earn a thirteenth payment and those that do are paid at the
    // fraction of the bonus being paid, so re-deriving the figure here would
    // be a second answer to a question calcLine has already answered — and
    // the column would disagree with the gross beside it.
    if (monthNum === 13) {
      return (thirteenth?.customItems ?? [])
        .filter(i => i.label === col.label && i.type === col.type)
        .reduce((t, i) => t + Number(i.amount), 0);
    }
    return (customItemsByMonth[monthNum] ?? [])
      .filter(i => i.label === col.label && i.type === col.type)
      .reduce((t, i) => t + Number(i.amount), 0);
  }
  function customColTotal(col: { label: string; type: "allowance" | "deduction" }): number {
    return Array.from({ length: 13 }, (_, i) => i + 1).reduce((s, m) => s + customAmt(m, col), 0);
  }
  function customColSubTotal(col: { label: string; type: "allowance" | "deduction" }): number {
    return Array.from({ length: 12 }, (_, i) => i + 1).reduce((s, m) => s + customAmt(m, col), 0);
  }
  function allMonths(): CalcLine[] {
    return thirteenth ? [...monthLines, thirteenth] : monthLines;
  }
  function sum(fn: (l: CalcLine) => number): number {
    return allMonths().reduce((s, l) => s + fn(l), 0);
  }

  // Special items for highlight box
  const hasFamily = Number(salary.family_allowance) > 0;
  const hasStm = Number(salary.stm_allowance) > 0;
  const hasExp = Number(salary.experience_bonus) > 0;
  const annualEpl = sum(l => l.eplDeduction);
  const hasEpl = annualEpl > 0;
  // PTPTN sits beside EPL and wears the same red, because the two are the same
  // kind of money: off take-home after the statutory figures, and neither of
  // them LCM's. The difference is only who is owed.
  const annualPtptn = sum(l => l.ptptnDeduction);
  const hasPtptn = annualPtptn > 0;
  const specialCustom = customCols; // all custom items are "special"

  /**
   * What was changed on this year, reduced to what a signed sheet can carry.
   *
   * The app holds the long form — every correction, every month, with its
   * reason. On paper that is unreadable: an allowance folded in from May is
   * eight identical lines before a second figure doubles them. So the statutory
   * schemes collapse to one box each, a loan says the four things anybody asks
   * of it, and everything else gets a line of its own.
   */
  const statRevisions = statutoryRevisions(adjustments);
  const otherRevisions = [...payRevisions(adjustments), ...itemRevisions(customItemsByMonth)];
  const loanRevisions = loans
    .filter(l => l.status === "ACTIVE")
    .map(l => ({ id: l.id, rev: loanRevision(l) }))
    .filter((r): r is { id: string; rev: NonNullable<ReturnType<typeof loanRevision>> } => r.rev !== null)
    // A repayment that does not reach this year is not a revision to it.
    .filter(r => r.rev.start.year <= year && r.rev.final.year >= year);
  const hasRevisions = statRevisions.length > 0 || otherRevisions.length > 0 || loanRevisions.length > 0;
  /** "Mar 2025" — a loan runs across years, so the year has to be said. */
  const ym = (d: { year: number; month: number }) => `${MONTH_SHORT[d.month - 1]} ${d.year}`;
  const revLabel = "ys-rev-lab w-[76px] shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-stone-400";

  const hasAnySpecial = hasFamily || hasStm || hasExp || hasEpl || hasPtptn || specialCustom.length > 0;

  const emailSubject = `${emp.full_name} — Salary Sheet ${year}`;
  const emailBody = `Please find attached the ${year} Yearly Salary Statement for ${emp.full_name}.\n\nAnnual Gross: RM ${num(sum(l => l.gross))}\nAnnual Net:   RM ${num(sum(l => l.net))}\n\nLutheran Church in Malaysia`;

  /**
   * The make-up block: the figures as they stand, and when each got there.
   *
   * From the shared rule rather than this file's own reading of the salary
   * record, so what is printed from the browser and what Share sends cannot
   * disagree about why somebody's pay changed. The rule also decides the
   * order and where the two subtotals fall — see lib/payroll/gross-make-up.
   */
  const startedIn = emp.date_commenced ? Number(emp.date_commenced.slice(0, 4)) : null;
  const makeUp = makeUpRows({
    parts: grossParts,
    other: otherInGrossByMonth(customItemsByMonth),
    year,
    startedIn,
  });
  /** Three kinds of row, and every cell has to know which it is reading. */
  const mkBorder = (r: MakeUpRow) => r.kind === "total" ? "border-stone-300" : "border-stone-200";
  const mkWhat = (r: MakeUpRow) =>
    r.kind === "total" ? "font-bold text-stone-800"
      : r.kind === "subtotal" ? "font-semibold text-stone-700"
        : "text-stone-600";
  const mkSum = (r: MakeUpRow) =>
    r.kind === "total" ? "font-bold text-[#2f5b9c]"
      : r.kind === "subtotal" ? "font-bold text-stone-700"
        : "font-semibold text-stone-800";

  /**
   * The seven statutory columns, narrower than the rest.
   *
   * What makes them wide is the word above them — "Employee", "Employer" —
   * and not the figure underneath, which is four digits at most. So the
   * padding and the label size are what gets spent, and the three schemes
   * stop pushing the net and the total off the right of the page.
   */
  const statTh = "border border-[#3d5c8f] px-1 py-1 text-[10px] font-medium";
  const statTd = "border border-stone-200 px-1 py-1 text-right font-mono";

  /**
   * Two different lengths of service, and the statement says both because
   * they are counted on for different things.
   *
   * The engagement being paid is `date_commenced`. The 13th month, the
   * increments and the appreciation award all count from it, so somebody
   * who resigned and was taken back starts those three again.
   *
   * Involvement with LCM runs from the first posting, and a transfer does
   * not reset it. It is the record of how long the church has known them —
   * not an entitlement. Leave is the one thing that does count the whole,
   * including across a break; see `leaveServiceFrom`.
   */
  const since = involvementFrom(dateJoined, postings);
  const lcmSince = lcmService(since.from);
  const served = postingHistory(postings);

  function handlePrint() { window.print(); }

  async function handleWhatsApp() {
    setGeneratingPdf(true);
    try {
      const { pdf } = await import("@react-pdf/renderer");
      const blob = await pdf(
        <YearlySheetPDF emp={emp} year={year} salary={salary} monthLines={monthLines}
          thirteenth={thirteenth} pcbArr={pcbArr} customItemsByMonth={customItemsByMonth}
          effMonth={effMonth} grossParts={grossParts}
          qualificationLabel={qualificationLabel} qualificationAmount={qualificationAmount}
          ptptnClosing={ptptnClosing} />
      ).toBlob();
      const fileName = `${emp.full_name.replace(/\s+/g, "_")}_${year}_Salary.pdf`;
      const file = new File([blob], fileName, { type: "application/pdf" });

      // Mobile: Web Share API can send file directly to WhatsApp
      if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `${emp.full_name} — Salary Sheet ${year}` });
        return;
      }

      // Desktop: download PDF, then open WhatsApp with employee's number pre-selected
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      const phone = formatWaPhone(emp.phone_no);
      setTimeout(() => window.open(phone ? `https://wa.me/${phone}` : "https://web.whatsapp.com/", "_blank"), 600);
      setWhatsappHint(true);
    } catch (err) {
      console.error("PDF generation failed:", err);
    } finally {
      setGeneratingPdf(false);
    }
  }

  function handleEmail() {
    window.open(`mailto:?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`, "_blank");
  }

  function formatWaPhone(p: string | undefined | null): string {
    if (!p) return "";
    const d = p.replace(/\D/g, "");
    if (d.startsWith("60")) return d;
    if (d.startsWith("0")) return "60" + d.slice(1);
    return d;
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white overflow-auto print:static print:inset-auto">
      {/* Action bar — hidden on print */}
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-2.5 bg-white border-b border-stone-200 print:hidden">
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-bold text-stone-700">{emp.full_name} — Yearly Sheet {year}</span>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handlePrint}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#4a6da7] text-white hover:bg-[#3d5c8f]">
            <Printer size={13} /> Print / Save PDF
          </button>
          <button onClick={handleWhatsApp} disabled={generatingPdf}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-60">
            <Share2 size={13} /> {generatingPdf ? "Generating…" : emp.phone_no ? `WhatsApp ${emp.phone_no}` : "WhatsApp"}
          </button>
          <button onClick={handleEmail}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 text-stone-600 hover:bg-stone-50">
            <Share2 size={13} /> Email
          </button>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-500"><X size={16} /></button>
        </div>
      </div>

      {/* WhatsApp hint banner */}
      {whatsappHint && (
        <div className="bg-green-50 border-b border-green-200 px-4 py-2 flex items-center justify-between print:hidden">
          <span className="text-xs text-green-800 font-medium">PDF downloaded — attach it in the WhatsApp chat that just opened{emp.phone_no ? ` (${emp.phone_no})` : ""}.</span>
          <button onClick={() => setWhatsappHint(false)} className="text-green-600 hover:text-green-800 ml-3"><X size={14} /></button>
        </div>
      )}

      {/* Sheet content.

          On screen this sits on a page: a white rectangle the size of A4
          landscape, on a grey surround, with the sheet inside it laid out and
          zoomed exactly as the printer will. What is on the screen is the
          sheet of paper, so "does it fit on one page" is a question somebody
          can answer by looking.

          print:contents dissolves the frame when printing — the paper is real
          by then, and a wrapper with a fixed height around it is the kind of
          thing that turns one page into two. */}
      <div className="flex justify-center overflow-auto bg-stone-200/70 p-6 print:block print:overflow-visible print:bg-white print:p-0">
        <div
          className="shrink-0 bg-white shadow-[0_2px_16px_rgba(22,51,94,0.18)] print:shadow-none print:p-0"
          style={previewScale
            ? { width: PAPER.width, height: PAPER.height, padding: MARGIN_PX }
            : undefined}>
          {/* Padding goes to nothing once a scale is known, because print
              zeroes it too — the margin is the page's, drawn by the sheet
              above rather than by this element. Measured the same way in both
              places for exactly that reason. */}
          <div id="ys-print-area" className="px-6 py-5"
            style={previewScale
              ? { zoom: previewScale, width: PRINTABLE.width / previewScale, padding: 0 }
              : { maxWidth: 1400, margin: "0 auto" }}>

        {/* Header */}
        <div className="ys-head text-center mb-4">
          <div className="text-[11px] text-stone-500 uppercase tracking-widest mb-0.5">Lutheran Church in Malaysia</div>
          {/* Whose statement it is, on the title line.
              
              A stack of these is flipped through by somebody looking for one
              person, and until now the only name on the front was inside the
              profile table in 12px type. It is set large and bold for the
              same reason the year is: both are read at arm's length. */}
          <div className="text-xl font-bold text-stone-800">Employee Salary Statement — {emp.full_name}</div>
          <div className="text-sm text-stone-500">Year {year}</div>
        </div>

        {/* Employee profile table */}
        <div className="border border-stone-300 rounded-lg overflow-hidden mb-4">
          <div className="ys-caption bg-[#4a6da7] text-white px-3 py-1.5 text-xs font-bold uppercase tracking-wider">Employee Profile</div>
          <table className="w-full text-[12px] border-collapse">
            <tbody>
              <tr>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500 w-[18%]">Full Name</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800 w-[32%]">{emp.full_name}</td>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500 w-[18%]">Employee No.</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800 w-[32%]">{emp.emp_no || "—"}</td>
              </tr>
              <tr>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">Designation</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">{emp.designation}</td>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">IC No.</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">{emp.ic_no || "—"}</td>
              </tr>
              <tr>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">Posting</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">
                  {emp.posting_type === "CHURCH" ? emp.church_name : emp.posting_type === "OFFICE" ? "Head Office" : emp.department || "—"}
                </td>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">Date of Birth</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">{fmtDate(emp.dob)}{emp.dob ? ` (age ${ageFrom(emp.dob)})` : ""}</td>
              </tr>
              <tr>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">With LCM since</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">
                  {lcmSince ? lcmSince.label : fmtDate(since.from) || "—"}
                  {/* The engagement being paid, where it is not the same day.
                      Both belong here, and they are counted on for different
                      things: the bonus, the increments and the appreciation
                      award all run from this one, while the line above is
                      the record of how long the church has known them. */}
                  {emp.date_commenced && emp.date_commenced !== since.from && (
                    <span className="block text-[11px] font-normal text-stone-500">
                      Current engagement from {fmtDate(emp.date_commenced)} · {serviceSpan(emp).label}
                      {" — 13th month, increments and the appreciation award count from here"}
                    </span>
                  )}
                  {since.disagreement && (
                    <span className="block text-[11px] font-normal italic text-amber-700 print:hidden">
                      {since.disagreement}
                    </span>
                  )}
                </td>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">Marital Status</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">{emp.marital_status || "—"}{emp.spouse_working ? " · Spouse working" : ""}</td>
              </tr>
              <tr>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">EPF No.</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">{emp.epf_no || "—"}</td>
                <td className="border border-stone-200 px-3 py-1.5 text-stone-500">Bank</td>
                <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800">{emp.bank_name ? `${emp.bank_name} · ${emp.bank_acct}` : "—"}</td>
              </tr>
              {emp.phone_no && (
                <tr>
                  <td className="border border-stone-200 px-3 py-1.5 text-stone-500">WhatsApp / Phone</td>
                  <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800" colSpan={3}>{emp.phone_no}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Special items highlight box */}
        {hasAnySpecial && (
          <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 mb-4">
            <div className="text-[11px] font-bold text-amber-700 uppercase tracking-wider mb-2">Special / Non-Statutory Items</div>
            <div className="flex flex-wrap gap-3">
              {hasFamily && (
                <div className="bg-white border border-amber-200 rounded-lg px-3 py-2 min-w-[160px]">
                  <div className="text-[10px] text-amber-600 font-semibold uppercase">Family Allowance</div>
                  <div className="text-sm font-bold text-stone-800 font-mono">RM {num(Number(salary.family_allowance))}<span className="text-[10px] font-normal text-stone-400"> /month</span></div>
                  <div className="text-[10px] text-stone-500">Annual: RM {num(Number(salary.family_allowance) * 12)}</div>
                </div>
              )}
              {hasStm && (
                <div className="bg-white border border-amber-200 rounded-lg px-3 py-2 min-w-[160px]">
                  <div className="text-[10px] text-amber-600 font-semibold uppercase">STM Allowance</div>
                  <div className="text-sm font-bold text-stone-800 font-mono">RM {num(Number(salary.stm_allowance))}<span className="text-[10px] font-normal text-stone-400"> /month</span></div>
                  <div className="text-[10px] text-stone-500">Annual: RM {num(Number(salary.stm_allowance) * 12)}</div>
                </div>
              )}
              {hasExp && (
                <div className="bg-white border border-amber-200 rounded-lg px-3 py-2 min-w-[160px]">
                  <div className="text-[10px] text-amber-600 font-semibold uppercase">Experience Bonus</div>
                  <div className="text-sm font-bold text-stone-800 font-mono">RM {num(Number(salary.experience_bonus))}<span className="text-[10px] font-normal text-stone-400"> /month</span></div>
                  <div className="text-[10px] text-stone-500">Annual: RM {num(Number(salary.experience_bonus) * 12)}</div>
                </div>
              )}
              {hasEpl && (
                <div className="bg-white border border-red-200 rounded-lg px-3 py-2 min-w-[160px]">
                  <div className="text-[10px] text-red-600 font-semibold uppercase">EPL Deduction</div>
                  <div className="text-sm font-bold text-red-700 font-mono">RM {num(annualEpl)}<span className="text-[10px] font-normal text-stone-400"> annual</span></div>
                  <div className="text-[10px] text-stone-500">Loan repayment installments</div>
                </div>
              )}
              {/* Without this the panel could be opened by hasPtptn and then
                  render nothing — a heading over an empty box. */}
              {hasPtptn && (
                <div className="bg-white border border-red-200 rounded-lg px-3 py-2 min-w-[160px]">
                  <div className="text-[10px] text-red-600 font-semibold uppercase">PTPTN</div>
                  <div className="text-sm font-bold text-red-700 font-mono">RM {num(annualPtptn)}<span className="text-[10px] font-normal text-stone-400"> annual</span></div>
                  {/* Our record, never "balance". LCM is directed to deduct and
                      remit; it is not the lender and cannot know the rest. */}
                  <div className="text-[10px] text-stone-500">
                    {ptptnClosing === null || ptptnClosing === undefined
                      ? "No balance advised by PTPTN"
                      : `Our record at year end: RM ${num(ptptnClosing)}`}
                  </div>
                </div>
              )}
              {specialCustom.map(col => {
                const annual = customColTotal(col);
                if (annual === 0) return null;
                const isAllowance = col.type === "allowance";
                return (
                  <div key={col.label} className={`bg-white border rounded-lg px-3 py-2 min-w-[160px] ${isAllowance ? "border-green-200" : "border-red-200"}`}>
                    <div className={`text-[10px] font-semibold uppercase ${isAllowance ? "text-green-600" : "text-red-600"}`}>{col.label} <span className="normal-case font-normal">({isAllowance ? "allowance" : "deduction"})</span></div>
                    <div className={`text-sm font-bold font-mono ${isAllowance ? "text-green-700" : "text-red-700"}`}>{isAllowance ? "+" : "−"}RM {num(annual)}<span className="text-[10px] font-normal text-stone-400"> annual</span></div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Postings — where they have served, and for how long.
            
            On the statement because the appreciation for long service is
            counted across the whole of somebody's time with LCM, and a
            pastor moved three times is not three people with short careers.
            The periods come from the People Directory; this only reads them.
            
            A posting with no dates is printed saying so. None of the
            sixty-nine rows on record carries a start date yet — they were
            entered as "where this person is", before there was anywhere to
            put "since when" — and a cumulative figure that quietly skipped
            them would look complete while being short by years. */}
        {served.postings.length > 0 && (
          <div className="ys-postings ys-keep mb-5">
            <div className="text-[10px] font-black uppercase tracking-widest text-stone-400 mb-2">
              Postings
            </div>
            <table className="w-full text-[12px] border-collapse">
              <tbody>
                {served.postings.map((sp, i) => (
                  <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-stone-50"}>
                    <td className="border border-stone-200 px-3 py-1.5 font-semibold text-stone-800 whitespace-nowrap">
                      {sp.row.congregation || "—"}
                      {sp.row.is_primary && served.postings.length > 1
                        ? <span className="ml-1.5 text-[10px] font-normal text-stone-400">primary</span> : null}
                    </td>
                    <td className="border border-stone-200 px-3 py-1.5 text-stone-600 whitespace-nowrap">
                      {sp.row.role || ""}
                    </td>
                    <td className={`border border-stone-200 px-3 py-1.5 whitespace-nowrap ${
                      sp.months === null ? "italic text-amber-700" : "text-stone-600"}`}>
                      {sp.period}
                    </td>
                    <td className="border border-stone-200 px-3 py-1.5 text-right text-stone-600 whitespace-nowrap">
                      {sp.months === null ? "" : inYears(sp.months)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-stone-50">
                  <td colSpan={3} className="border border-stone-300 px-3 py-1.5 font-bold text-stone-800">
                    Across the postings on record
                  </td>
                  <td className="border border-stone-300 px-3 py-1.5 text-right font-bold text-stone-800 whitespace-nowrap">
                    {inYears(served.countedMonths)}
                  </td>
                </tr>
              </tbody>
            </table>
            {served.caveat && (
              <div className="mt-1 text-[11px] italic text-amber-700">{served.caveat}</div>
            )}
          </div>
        )}

        {/* Yearly table */}
        <div className="overflow-x-auto mb-5">
          <table className="ys-months w-full text-[12px] border-collapse" style={{ minWidth: 900 }}>
            <thead>
              <tr className="bg-[#4a6da7] text-white">
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-left align-bottom">Month</th>
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom">Gross</th>
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom">PCB</th>
                <th colSpan={2} className="border border-[#3d5c8f] px-2 py-1 text-center text-[11px] uppercase tracking-wider">EPF</th>
                <th colSpan={3} className="border border-[#3d5c8f] px-2 py-1 text-center text-[11px] uppercase tracking-wider">SOCSO</th>
                <th colSpan={2} className="border border-[#3d5c8f] px-2 py-1 text-center text-[11px] uppercase tracking-wider">EIS</th>
                {hasEpl && <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom bg-red-800">EPL</th>}
                {hasPtptn && <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom bg-red-800">PTPTN</th>}
                {customCols.map(col => (
                  <th key={col.label} rowSpan={2} className={`border border-[#3d5c8f] px-2 py-1.5 text-right align-bottom ${col.type === "allowance" ? "bg-green-800" : "bg-red-800"}`}>
                    <div className="text-[10px] truncate max-w-[80px]">{col.label}</div>
                    <div className="text-[8px] opacity-75">{col.type === "allowance" ? "+allow" : "−deduct"}</div>
                  </th>
                ))}
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right font-bold align-bottom">Net</th>
                <th rowSpan={2} className="border border-[#3d5c8f] px-2 py-1.5 text-right font-bold align-bottom">Total LCM</th>
              </tr>
              {/* The side of each scheme. SKBBK keeps its own column inside
                  SOCSO: PERKESO itemises it separately on their own statement,
                  so a sheet that merged it into SOCSO EE could not be lined up
                  against theirs. */}
              <tr className="bg-[#4a6da7] text-white">
                <th className={statTh}>Employee</th>
                <th className={statTh}>Employer</th>
                <th className={statTh}>Employee</th>
                <th className={`${statTh} bg-[#3d5c8f]`}>SKBBK</th>
                <th className={statTh}>Employer</th>
                <th className={statTh}>Employee</th>
                <th className={statTh}>Employer</th>
              </tr>
            </thead>
            <tbody>
              {monthLines.map((l, i) => {
                const monthNum = i + 1;
                return (
                  <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-stone-50"}>
                    <td className="border border-stone-200 px-2 py-1 font-semibold text-stone-600">{MONTH_LABELS[i]}</td>
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(l.gross)}</td>
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(pcbArr[i] || 0)}</td>
                    <td className={statTd}>{num(l.epf.ee)}</td>
                    <td className={statTd}>{num(l.epf.er)}</td>
                    <td className={statTd}>{num(l.socso.ee)}</td>
                    <td className={statTd}>{num(l.skbbk)}</td>
                    <td className={statTd}>{num(l.socso.er)}</td>
                    <td className={statTd}>{num(l.eis.ee)}</td>
                    <td className={statTd}>{num(l.eis.er)}</td>
                    {hasEpl && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{l.eplDeduction > 0 ? num(l.eplDeduction) : <span className="text-stone-200">—</span>}</td>}
                    {hasPtptn && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{l.ptptnDeduction > 0 ? num(l.ptptnDeduction) : <span className="text-stone-200">—</span>}</td>}
                    {customCols.map(col => {
                      const amt = customAmt(monthNum, col);
                      return (
                        <td key={col.label} className={`border border-stone-200 px-2 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50" : "bg-red-50"}`}>
                          {amt !== 0
                            ? <span className={col.type === "allowance" ? "text-green-700 font-semibold" : "text-red-700 font-semibold"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                            : <span className="text-stone-200">—</span>}
                        </td>
                      );
                    })}
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono font-bold text-stone-900">{num(l.net)}</td>
                    <td className="border border-stone-200 px-2 py-1 text-right font-mono font-semibold text-[#4a6da7]">{num(l.totalLcmPayment)}</td>
                  </tr>
                );
              })}
              {/* Sub-total */}
              <tr className="bg-stone-100 font-semibold text-stone-700">
                <td className="border border-stone-300 px-2 py-1">SUB-T (12)</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.gross, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.pcb, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.epf.ee, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.epf.er, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.socso.ee, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.skbbk, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.socso.er, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eis.ee, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.eis.er, 0))}</td>
                {hasEpl && <td className="border border-stone-300 px-2 py-1 text-right font-mono bg-red-50 text-red-700">{num(monthLines.reduce((s, l) => s + l.eplDeduction, 0))}</td>}
                {hasPtptn && <td className="border border-stone-300 px-2 py-1 text-right font-mono bg-red-50 text-red-700">{num(monthLines.reduce((s, l) => s + l.ptptnDeduction, 0))}</td>}
                {customCols.map(col => {
                  const t = customColSubTotal(col);
                  return <td key={col.label} className={`border border-stone-300 px-2 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{t !== 0 ? (col.type === "allowance" ? "+" : "−") + num(t) : "—"}</td>;
                })}
                <td className="border border-stone-300 px-2 py-1 text-right font-mono">{num(monthLines.reduce((s, l) => s + l.net, 0))}</td>
                <td className="border border-stone-300 px-2 py-1 text-right font-mono text-[#4a6da7]">{num(monthLines.reduce((s, l) => s + l.totalLcmPayment, 0))}</td>
              </tr>
              {/* 13th month */}
              {thirteenth ? (
                <tr className={monthLines.length % 2 === 0 ? "bg-white" : "bg-stone-50"}>
                  <td className="border border-stone-200 px-2 py-1 font-semibold text-stone-600">13th MTH</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(thirteenth.gross)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(pcbArr[12] || 0)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(thirteenth.epf.ee)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono">{num(thirteenth.epf.er)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.socso.ee)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.skbbk)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.socso.er)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.eis.ee)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono text-stone-400">{num(thirteenth.eis.er)}</td>
                  {hasEpl && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{thirteenth.eplDeduction > 0 ? num(thirteenth.eplDeduction) : <span className="text-stone-200">—</span>}</td>}
                  {hasPtptn && <td className="border border-stone-200 px-2 py-1 text-right font-mono bg-red-50 text-red-700 font-semibold">{thirteenth.ptptnDeduction > 0 ? num(thirteenth.ptptnDeduction) : <span className="text-stone-200">—</span>}</td>}
                  {customCols.map(col => {
                    const amt = customAmt(13, col);
                    return (
                      <td key={col.label} className={`border border-stone-200 px-2 py-1 text-right font-mono ${col.type === "allowance" ? "bg-green-50" : "bg-red-50"}`}>
                        {amt !== 0
                          ? <span className={col.type === "allowance" ? "text-green-700 font-semibold" : "text-red-700 font-semibold"}>{col.type === "allowance" ? "+" : "−"}{num(amt)}</span>
                          : <span className="text-stone-200">—</span>}
                      </td>
                    );
                  })}
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono font-semibold">{num(thirteenth.net)}</td>
                  <td className="border border-stone-200 px-2 py-1 text-right font-mono font-semibold text-[#4a6da7]">{num(thirteenth.totalLcmPayment)}</td>
                </tr>
              ) : (
                <tr><td colSpan={10 + (hasEpl ? 1 : 0) + (hasPtptn ? 1 : 0) + customCols.length} className="border border-stone-200 px-2 py-1 text-stone-400 italic text-center">13th month — excluded (Orang Asli)</td></tr>
              )}
              {/* Annual total */}
              <tr className="ys-annual ys-keep bg-[#4a6da7] text-white font-bold">
                <td className="border border-[#3d5c8f] px-2 py-1.5">ANNUAL</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.gross))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.pcb))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.epf.ee))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.epf.er))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.socso.ee))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.skbbk))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.socso.er))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.eis.ee))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.eis.er))}</td>
                {hasEpl && <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono bg-red-700">{num(sum(l => l.eplDeduction))}</td>}
                {hasPtptn && <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono bg-red-700">{num(annualPtptn)}</td>}
                {customCols.map(col => {
                  const t = customColTotal(col);
                  return <td key={col.label} className={`border border-[#3d5c8f] px-2 py-1.5 text-right font-mono ${col.type === "allowance" ? "bg-green-700" : "bg-red-700"}`}>{t !== 0 ? (col.type === "allowance" ? "+" : "−") + num(t) : "—"}</td>;
                })}
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.net))}</td>
                <td className="border border-[#3d5c8f] px-2 py-1.5 text-right font-mono">{num(sum(l => l.totalLcmPayment))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Notes */}
        <div className="ys-notes text-[10px] text-stone-400 mb-6 space-y-0.5">
          <p>EPF / SOCSO / EIS auto-calculated. PCB values as entered. Current-year increment effective from {["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"][effMonth - 1]}.</p>
          {hasEpl && <p className="text-red-500">EPL column (highlighted red): loan repayment deductions included in monthly net.</p>}
          {hasPtptn && <p className="text-red-500">PTPTN column (highlighted red): withheld from pay and remitted to PTPTN. LCM is not the lender.</p>}
          {customCols.filter(c => c.type === "allowance").length > 0 && <p className="text-green-600">Green columns: special allowances included in gross/net calculation.</p>}
          {customCols.filter(c => c.type === "deduction").length > 0 && <p className="text-red-500">Red columns: additional deductions subtracted from net.</p>}
        </div>

        {/* Revisions — what was changed on this year. See the note where they
            are worked out for why the paper gets the short form. */}
        {hasRevisions && (
          <div className="ys-revisions ys-keep mb-5 rounded border border-stone-300 px-3 py-2">
            <div className="ys-rev-head text-[9.5px] font-bold uppercase tracking-wider text-stone-500 mb-1.5">
              Revisions this year
            </div>
            <div className="space-y-1">
              {/* Every statutory correction on one line: a box per scheme, the
                  months beside it. The figures themselves are in the table, in
                  the cells the correction moved. */}
              {statRevisions.length > 0 && (
                <div className="flex items-baseline gap-2">
                  <div className={revLabel}>Statutory</div>
                  <div className="flex flex-wrap gap-1">
                    {statRevisions.map(r => (
                      <span key={r.bucket}
                        className="inline-flex items-baseline gap-1 rounded border border-stone-300 px-1.5 py-[1px]">
                        <span className="text-[10px] font-bold text-stone-700">{r.bucket}</span>
                        <span className="text-[10px] font-mono text-stone-500">{monthsLabel(r.months)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {loanRevisions.map(({ id, rev }) => (
                <div key={id} className="flex items-baseline gap-2">
                  <div className={revLabel}>Loan</div>
                  <div className="text-[10px] text-stone-600">
                    RM {num(rev.principal)} from <span className="font-semibold">{ym(rev.start)}</span>
                    {" · "}RM {num(rev.monthly)}/month
                    {" · "}final RM {num(rev.final.amount)} in <span className="font-semibold">{ym(rev.final)}</span>
                    {/* Only worth saying where it is not simply the principal
                        back again, which is what an interest-free loan comes to. */}
                    {rev.total !== rev.principal && <>{" · "}RM {num(rev.total)} repayable</>}
                  </div>
                </div>
              ))}
              {otherRevisions.map(r => (
                <div key={`${r.kind}-${r.label}`} className="flex items-baseline gap-2">
                  <div className={revLabel}>
                    {r.kind === "allowance" ? "Allowance" : r.kind === "deduction" ? "Deduction" : "Pay"}
                  </div>
                  <div className="text-[10px] text-stone-600">
                    <span className="font-semibold">{r.label}</span>
                    {" · "}
                    {r.amount === null
                      ? "varies by month"
                      : `RM ${num(r.amount)}${r.months.length > 1 ? " each" : ""}`}
                    {" · "}{monthsLabel(r.months)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* How the gross is made up.
            
            The same block, from the same figures, as the @react-pdf statement
            — because this is the one most people actually produce. "Print /
            Save PDF" prints THIS markup; the React-PDF document is what Share
            sends.
            
            One figure per part, as it stands at the end of the year, with the
            month in brackets where a revision or a new contract moved it. It
            used to print a row per span of months, which said the same five
            things over and over; the full month-by-month history is the table
            above, which is where it belongs.

            The order, and the two lines that add it up, come from
            lib/payroll/gross-make-up: this year's increment is the last
            figure, so the block reads as the step from what they were on to
            what they are on now rather than as five things in a list. */}
        {makeUp.length > 0 && (
          <div className="ys-makeup ys-keep mt-5 border-t border-stone-200 pt-3">
            <div className="ys-mk-head text-[10px] font-black uppercase tracking-widest text-stone-400 mb-2">
              How the gross is made up
            </div>
            {/* A table rather than three columns of divs, because that is what
                it is: a label, a figure, and the month the figure moved. The
                label column does not wrap — "Increment accumulated (since
                2023)" broke over three lines and the block read as a list of
                fragments rather than a sum. */}
            <table className="ys-mk-table border-collapse text-[12px]">
              <tbody>
                {makeUp.map(r => (
                  <tr key={r.key ?? r.kind} className={r.kind === "part" ? undefined : "bg-stone-50"}>
                    <td className={`ys-mk-what border ${mkBorder(r)} px-3 py-1 ${mkWhat(r)} whitespace-nowrap`}>
                      {r.label}
                    </td>
                    <td className={`ys-mk-sum border ${mkBorder(r)} px-3 py-1 text-right ${mkSum(r)} tabular-nums`}>
                      {num(r.value)}
                    </td>
                    {/* The month a revision or a new contract took effect. Only
                        where it moved: a date against a figure that has been the
                        same all year is a revision nobody made. */}
                    <td className={`ys-mk-when border ${mkBorder(r)} px-3 py-1 text-[11px] italic text-stone-400 whitespace-nowrap`}>
                      {r.changedIn ? `${MONTH_LABELS[r.changedIn - 1]} ${year}` : ""}
                    </td>
                  </tr>
                ))}
                {/* The scale point the basic is set against — not a part of the
                    sum, which is why it sits under the total. LCM sets base
                    salary by the qualification held, so this is the line that
                    says where the figure above came from. */}
                <tr>
                  <td className="ys-mk-what border border-stone-200 px-3 py-1 text-stone-600 whitespace-nowrap">
                    Qualification{qualificationLabel ? ` — ${qualificationLabel}` : ""}
                  </td>
                  <td className="ys-mk-sum border border-stone-200 px-3 py-1 text-right font-semibold text-stone-800 tabular-nums">
                    {qualificationAmount !== null ? num(qualificationAmount) : ""}
                  </td>
                  <td className="ys-mk-when border border-stone-200 px-3 py-1 text-[11px] italic text-stone-400 whitespace-nowrap">
                    {qualificationAmount === null ? "not recorded" : `as at ${year}`}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* Signature section */}
        {/* Whose statement this is, and who drew it up — in that order.
            
            Nobody acknowledges a statement of their own pay, so the
            employee's name is no longer a line to sign over and no longer
            carries a date to fill in. It identifies the sheet when a stack
            of them is being flipped through on paper, which is why it is set
            large and sits where the thumb is. The signature that remains is
            the one somebody actually signs. */}
        <div className="ys-signatures ys-keep grid grid-cols-2 gap-8 mt-8 print:mt-12 items-end">
          <div>
            <div className="ys-sig-name text-[15px] font-bold text-stone-800">{emp.full_name}</div>
            <div className="text-[11px] text-stone-500 mt-0.5">
              {emp.emp_no || "\u2014"}{emp.designation ? ` · ${emp.designation}` : ""} · Year {year}
            </div>
          </div>
          <div>
            <div className="ys-sig-line h-12 border-b border-stone-400 mb-1.5"></div>
            <div className="text-[13px] text-stone-600">Prepared by / Finance Executive</div>
            <div className="text-[12px] text-stone-400 mt-0.5">Date: {producedStamp}</div>
          </div>
        </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Custom Items Modal ───────────────────────────────────────────────────────

// ─── Salary Slip Modal ────────────────────────────────────────────────────────

function SlipModal({ emp, month, monthNum, year, line, salary, onClose }: {
  emp: PayrollEmployee; month: string;
  /** The month as a number, 1-12. `month` above is its label, for the heading. */
  monthNum: number;
  year: number;
  line: CalcLine; salary: PayrollSalary | null; onClose: () => void;
}) {
  function n2(n: number) { return n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function rm(n: number) { return `RM ${n2(n)}`; }
  /** A pop-up blocker swallowed the document, which is worth saying. */
  const [blocked, setBlocked] = useState(false);

  // Every line on the slip, from lib/payroll/payslip-lines — the same lists
  // the printed document and the React-PDF copy are built from. They were
  // worked out here, in the PDF and (now) in the print document separately,
  // which is how this one came to show an in-gross allowance as paid on top
  // of a gross it was already inside while the PDF had been corrected, and
  // how it came to leave unpaid leave out of a total the PDF included.
  const { earnings: components, deductions: slipDeductions, allowances,
          totalDeductions, totalAllowances } =
    payslipParts({ emp, salary, line, monthNum, year });

  // Allowances are paid on top of the wage rather than forming part of it —
  // calcLine adds them to net without adding them to gross, because gross is
  // what the statutory contributions are computed on. So they belong below the
  // gross line, not in the earnings that make it up.
  //
  // Only the ones outside the gross, though. An item marked as part of the
  // salary is already inside line.gross; listed here as well it reads as being
  // paid on top of a gross it is already in, and the earnings above stop
  // adding up to the GROSS PAY printed under them — short by exactly the
  // item. The same two faults were fixed in components/payroll/payslip-pdf
  // and this slip, which Finance prints and emails, did not get the fix.
  const dept = payslipDept(emp);

  const waText = [
    `*PAYSLIP — ${month} ${year}*`,
    `Lutheran Church in Malaysia`,
    `Employee: ${emp.full_name} (${emp.emp_no})`,
    ``,
    `Gross Pay: ${rm(line.gross)}`,
    `EPF: ${rm(line.epf.ee)} | SOCSO: ${rm(line.socso.ee)}${line.skbbk !== 0 ? ` | SKBBK: ${rm(line.skbbk)}` : ""} | EIS: ${rm(line.eis.ee)} | PCB: ${rm(line.pcb)}`,
    `Total Deductions: ${rm(totalDeductions)}`,
    `*Net Pay: ${rm(line.net)}*`,
  ].join("\n");

  const emailBody = [
    `LUTHERAN CHURCH IN MALAYSIA`,
    `PAYSLIP — ${month} ${year}`,
    ``,
    `Employee   : ${emp.full_name}`,
    `NRIC       : ${emp.ic_no || "—"}`,
    `Dept       : ${dept}`,
    `Employee No: ${emp.emp_no}`,
    `EPF No     : ${emp.epf_no || "—"}`,
    `TIN (Tax)  : ${emp.tin || "—"}`,
    ``,
    `EARNING`,
    ...components.map(c => `  ${c.label.padEnd(28)} ${n2(c.amount)}`),
    `  ${"".padEnd(28, "─")}`,
    `  GROSS PAY                    ${n2(line.gross)}`,
    `  PCB (Monthly)                ${n2(line.pcb)}`,
    ...(allowances.length ? [
      ``,
      `ADD: ALLOWANCES`,
      ...allowances.map(a => `  ${a.label.padEnd(28)} ${n2(a.amount)}`),
      `  ${"".padEnd(28, "─")}`,
      `  TOTAL ALLOWANCES             ${n2(totalAllowances)}`,
    ] : []),
    ``,
    `DEDUCTION`,
    `  Employee EPF                 ${n2(line.epf.ee)}`,
    `  Employee SOCSO               ${n2(line.socso.ee)}`,
    ...(line.skbbk !== 0 ? [`  SKBBK (Lindung 24)           ${n2(line.skbbk)}`] : []),
    `  Employee EIS                 ${n2(line.eis.ee)}`,
    line.eplDeduction > 0 ? `  EPL Loan Deduction           ${n2(line.eplDeduction)}` : null,
    line.ptptnDeduction > 0 ? `  PTPTN                        ${n2(line.ptptnDeduction)}` : null,
    `  ${"".padEnd(28, "─")}`,
    `  TOTAL DEDUCTION              ${n2(totalDeductions)}`,
    ``,
    `  NET PAY                      ${n2(line.net)}`,
    ``,
    `EMPLOYER CONTRIBUTIONS (not deducted from pay)`,
    `  EPF Employer  ${n2(line.epf.er)}  |  SOCSO Employer ${n2(line.socso.er)}  |  EIS Employer ${n2(line.eis.er)}`,
  ].filter(l => l !== null).join("\n");

  const tdC = "border border-stone-400 px-2 py-1 text-[12px]";
  const tdR = `${tdC} text-right font-mono`;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-2 print:bg-transparent print:inset-auto print:p-0 print:block">
      <div className="bg-white w-full max-w-3xl max-h-[96vh] overflow-y-auto shadow-2xl print:shadow-none print:max-w-none print:overflow-visible" style={{ fontFamily: "Arial, sans-serif" }}>

        {blocked && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12px] text-amber-800">
            Your browser blocked the payslip window. Allow pop-ups for this site and press
            Print again — the slip opens in a tab of its own so that nothing else prints with it.
          </div>
        )}

        {/* Action bar — hidden on print */}
        <div className="flex gap-2 px-4 py-3 border-b border-stone-200 print:hidden flex-wrap items-center">
          <span className="text-sm font-semibold text-stone-700 mr-auto">Payslip — {month} {year}</span>
          <button onClick={() => {
              // Not window.print(). The modal un-fixed itself for print and
              // nothing hid the employee page underneath it, so the printer
              // got the whole screen with a payslip at the end — and with no
              // @page rule, on whatever paper the browser chose. This opens
              // the slip as its own document, the way a voucher and a leave
              // form already do.
              if (!openPayslip({ emp, month, monthNum, year, line, salary })) {
                setBlocked(true);
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 text-stone-600 text-xs font-medium hover:bg-stone-50">
            <Printer size={13} /> Print / Save PDF
          </button>
          <button onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(waText)}`, "_blank")}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#25D366] text-white text-xs font-medium hover:opacity-90">
            <Share2 size={13} /> WhatsApp
          </button>
          <button onClick={() => window.open(`mailto:?subject=${encodeURIComponent(`Payslip ${month} ${year} — ${emp.full_name}`)}&body=${encodeURIComponent(emailBody)}`, "_blank")}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 text-stone-600 text-xs font-medium hover:bg-stone-50">
            <Share2 size={13} /> Email
          </button>
          <button onClick={onClose} className="px-3 py-1.5 border border-stone-200 text-stone-600 rounded-lg text-xs font-medium hover:bg-stone-50">Close</button>
        </div>

        {/* ── PAYSLIP BODY ── */}
        <div className="p-6 print:p-4">

          {/* Title */}
          <div className="text-center mb-3">
            <div className="text-lg font-bold tracking-wide">LUTHERAN CHURCH IN MALAYSIA</div>
          </div>

          {/* Header info grid */}
          <div className="flex gap-0 mb-0">
            {/* Left: employee details */}
            <table className="flex-1 border border-stone-400 text-[12px]" style={{ borderCollapse: "collapse" }}>
              <tbody>
                <tr><td className="border border-stone-400 px-2 py-0.5 font-bold w-24">Name</td><td className="border border-stone-400 px-2 py-0.5 font-bold">: {emp.full_name.toUpperCase()}</td></tr>
                <tr><td className="border border-stone-400 px-2 py-0.5">NRIC</td><td className="border border-stone-400 px-2 py-0.5">: {emp.ic_no || "—"}</td></tr>
                <tr><td className="border border-stone-400 px-2 py-0.5">DEPT</td><td className="border border-stone-400 px-2 py-0.5">: {dept.toUpperCase()}</td></tr>
                <tr><td className="border border-stone-400 px-2 py-0.5">EMPLOYEE NO</td><td className="border border-stone-400 px-2 py-0.5">: {emp.emp_no}</td></tr>
              </tbody>
            </table>
            {/* Right: statutory numbers + period */}
            <div className="border border-stone-400 border-l-0 text-[12px] flex flex-col" style={{ minWidth: 200 }}>
              <div className="border-b border-stone-400 px-3 py-1 flex flex-col items-center">
                <span className="font-bold text-base">PAYSLIP</span>
              </div>
              <div className="border-b border-stone-400 px-3 py-1 text-center font-semibold">{month} {year}</div>
              <div className="border-b border-stone-400 px-3 py-0.5 text-center text-[11px]">Monthly</div>
              <div className="px-2 py-0.5 text-[11px]">SOCSO : {emp.ic_no || "—"}</div>
              <div className="px-2 py-0.5 text-[11px]">EPF &nbsp;&nbsp; : {emp.epf_no || "—"}</div>
              <div className="px-2 py-0.5 text-[11px]">TAX &nbsp;&nbsp; : {emp.tin || "—"}</div>
            </div>
          </div>

          {/* Main two-column earnings / deductions table */}
          <table className="w-full border border-stone-400 border-t-0 text-[12px]" style={{ borderCollapse: "collapse" }}>
            <thead>
              <tr className="bg-stone-100">
                <th className={`${tdC} text-left w-[38%]`}>EARNING</th>
                <th className={`${tdR} w-[12%]`}>RM</th>
                <th className={`${tdC} text-left w-[38%]`}>DEDUCTION</th>
                <th className={`${tdR} w-[12%]`}>RM</th>
              </tr>
            </thead>
            <tbody>
              {/* Component rows — earning left, deduction right */}
              {(() => {
                const deductions = slipDeductions;
                const maxRows = Math.max(components.length, deductions.length);
                const rows = [];
                for (let i = 0; i < maxRows; i++) {
                  const e = components[i];
                  const d = deductions[i];
                  rows.push(
                    <tr key={i}>
                      <td className={tdC}>{e?.label ?? ""}</td>
                      <td className={tdR}>{e ? n2(e.amount) : ""}</td>
                      <td className={tdC}>{d?.label ?? ""}</td>
                      <td className={tdR}>{d ? n2(d.amount) : ""}</td>
                    </tr>
                  );
                }
                // Spacer row
                rows.push(<tr key="spacer"><td className={tdC} style={{ height: 24 }}></td><td className={tdR}></td><td className={tdC}></td><td className={tdR}></td></tr>);
                return rows;
              })()}
              {/* Gross pay / Total deduction row */}
              <tr className="border-t-2 border-stone-500">
                <td className={`${tdC} font-bold`}>GROSS PAY</td>
                <td className={`${tdR} font-bold border-t-2 border-stone-500`} style={{ borderTop: "2px solid #44403c" }}>{n2(line.gross)}</td>
                <td className={`${tdC} font-bold`}>TOTAL DEDUCTION</td>
                <td className={`${tdR} font-bold`}>{n2(totalDeductions)}</td>
              </tr>
              <tr>
                <td className={`${tdC} text-[11px] text-stone-500`}>PCB: Monthly: {n2(line.pcb)}</td>
                <td className={tdR}></td>
                <td className={tdC}></td>
                <td className={tdR}></td>
              </tr>
              {/* Allowances, added after the gross rather than inside it, so
                  the page reads as the arithmetic works: gross, less
                  deductions, plus allowances, giving net. */}
              {allowances.length > 0 && (
                <>
                  <tr>
                    <td className={`${tdC} font-bold text-green-700`}>ADD: ALLOWANCES</td>
                    <td className={tdR}></td>
                    <td className={tdC}></td>
                    <td className={tdR}></td>
                  </tr>
                  {allowances.map((a, i) => (
                    <tr key={i}>
                      <td className={tdC}>{a.label}</td>
                      <td className={tdR}>{n2(a.amount)}</td>
                      <td className={tdC}></td>
                      <td className={tdR}></td>
                    </tr>
                  ))}
                  <tr>
                    <td className={`${tdC} font-bold`}>TOTAL ALLOWANCES</td>
                    <td className={`${tdR} font-bold`}>{n2(totalAllowances)}</td>
                    <td className={tdC}></td>
                    <td className={tdR}></td>
                  </tr>
                </>
              )}

              {/* Net pay */}
              <tr>
                <td className={tdC}></td>
                <td className={tdR}></td>
                <td className={`${tdC} font-bold text-right`}>Net Pay</td>
                <td className={`${tdR} font-bold text-[14px]`}>{n2(line.net)}</td>
              </tr>
            </tbody>
          </table>

          {/* Bottom section: current month summary | deductions | church chop */}
          {/* Scrolls sideways rather than crushing its columns: on a phone a wide
              table otherwise wraps every cell to one word per line. */}
          <div className="overflow-x-auto">
          <table className="w-full border border-stone-400 border-t-0 text-[11px]" style={{ borderCollapse: "collapse" }}>
            <tbody>
              <tr>
                {/* Current month EE/ER/Total */}
                <td className="border border-stone-400 px-2 py-1 align-top" style={{ width: "40%" }}>
                  <div className="text-center font-semibold text-[10px] mb-1">{"<"}———————— CURRENT MONTH ————————{">"}</div>
                  {/* Scrolls sideways rather than crushing its columns: on a phone a wide
                      table otherwise wraps every cell to one word per line. */}
                  <div className="overflow-x-auto">
                  <table className="w-full text-[11px]" style={{ borderCollapse: "collapse" }}>
                    <thead>
                      <tr>
                        <td className="pr-1 w-20"></td>
                        <td className="text-center font-semibold px-1">E.P.F</td>
                        <td className="text-center font-semibold px-1">SOCSO</td>
                        {line.skbbk !== 0 && <td className="text-center font-semibold px-1">SKBBK</td>}
                        <td className="text-center font-semibold px-1">E.I.S</td>
                        <td className="text-center font-semibold px-1">Tax</td>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="pr-1 font-semibold">EMPLOYEE :</td>
                        <td className="text-right font-mono px-1">{n2(line.epf.ee)}</td>
                        <td className="text-right font-mono px-1">{n2(line.socso.ee)}</td>
                        {line.skbbk !== 0 && <td className="text-right font-mono px-1">{n2(line.skbbk)}</td>}
                        <td className="text-right font-mono px-1">{n2(line.eis.ee)}</td>
                        <td className="text-right font-mono px-1">{n2(line.pcb)}</td>
                      </tr>
                      <tr>
                        <td className="pr-1 font-semibold">EMPLOYER :</td>
                        <td className="text-right font-mono px-1">{n2(line.epf.er)}</td>
                        <td className="text-right font-mono px-1">{n2(line.socso.er)}</td>
                        {line.skbbk !== 0 && <td className="px-1"></td>}
                        <td className="text-right font-mono px-1">{n2(line.eis.er)}</td>
                        <td className="px-1"></td>
                      </tr>
                      <tr className="border-t border-stone-300">
                        <td className="pr-1 font-semibold">TOTAL :</td>
                        <td className="text-right font-mono px-1">{n2(line.epf.ee + line.epf.er)}</td>
                        <td className="text-right font-mono px-1">{n2(line.socso.ee + line.socso.er)}</td>
                        {line.skbbk !== 0 && <td className="text-right font-mono px-1">{n2(line.skbbk)}</td>}
                        <td className="text-right font-mono px-1">{n2(line.eis.ee + line.eis.er)}</td>
                        <td className="px-1"></td>
                      </tr>
                    </tbody>
                  </table>
                  </div>
                </td>

                {/* EPL deduction */}
                <td className="border border-stone-400 border-l-0 px-2 py-1 align-top text-center" style={{ width: "18%" }}>
                  <div className="font-semibold text-[10px] mb-1">———DEDUCTION———</div>
                  <div className="text-[10px] text-stone-500 mb-0.5">-Amt-</div>
                  {line.eplDeduction > 0 && (
                    <><div className="text-[11px]">EPL</div><div className="font-mono text-right">{n2(line.eplDeduction)}</div></>
                  )}
                  {line.ptptnDeduction > 0 && (
                    <><div className="text-[11px]">PTPTN</div><div className="font-mono text-right">{n2(line.ptptnDeduction)}</div></>
                  )}
                  {line.eplDeduction === 0 && line.ptptnDeduction === 0 && (
                    <div className="text-stone-300 text-[10px]">—</div>
                  )}
                </td>

                {/* Church chop */}
                <td className="border border-stone-400 border-l-0 px-3 py-2 align-top" style={{ width: "42%" }}>
                  <div className="text-center mb-1">
                    {/* Blue stamp simulation */}
                    <div style={{ color: "#1a4fa0", fontWeight: 700, fontSize: 11, letterSpacing: 1 }}>马来西亚基督教信义会</div>
                    <div style={{ color: "#1a4fa0", fontWeight: 700, fontSize: 10, letterSpacing: 0.5 }}>LUTHERAN CHURCH IN MALAYSIA</div>
                    <div style={{ color: "#1a4fa0", fontSize: 9 }}>Level 6, Luther Centre, No. 6, Jalan Utara,</div>
                    <div style={{ color: "#1a4fa0", fontSize: 9 }}>46200 Petaling Jaya, Selangor.</div>
                    <div style={{ color: "#1a4fa0", fontSize: 9 }}>Tel: 03-79565992 / 03-79560014</div>
                    <div style={{ color: "#1a4fa0", fontSize: 9 }}>Fax: 03-79576953  Email: hq@lcm.org.my</div>
                  </div>
                  <div className="mt-3 text-[10px]">
                    <div className="flex items-end gap-1 mb-2">
                      <span className="font-semibold whitespace-nowrap">APPROVED BY</span>
                      <div style={{ borderBottom: "1px solid #555", flex: 1, minWidth: 60 }} />
                    </div>
                    <div className="flex items-end gap-1">
                      <span className="font-semibold whitespace-nowrap">RECEIVED BY</span>
                      <div style={{ borderBottom: "1px solid #555", flex: 1, minWidth: 60 }} />
                    </div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          </div>

        </div>{/* /payslip body */}
      </div>
    </div>
  );
}

// ─── Revision Modal ───────────────────────────────────────────────────────────

function RevisionModal({ employeeId, latest, emp, payrollCategory, rates, bands, year, onClose, onSaved }: {
  employeeId: string; latest: PayrollSalary;
  /** Needed to price the revision: age, scheme membership and the rate table. */
  emp: PayrollEmployee;
  /** `people.category` — the EPF retirement age turns on it. */
  payrollCategory: string | null;
  rates: RateConfig | undefined; bands: ContributionBand[]; year: number;
  onClose: () => void;
  /** The summary is what the toast says afterwards. */
  onSaved: (summary: string) => void;
}) {
  const supabase = createClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  // The ladder and what each rung is worth. Base salary follows the
  // qualification somebody holds, so a revision usually begins by saying which
  // one they now hold and letting the scale supply the figure.
  const [rungs, setRungs] = useState<QualificationRung[]>([]);
  const [points, setPoints] = useState<SalaryPoint[]>([]);
  const [qualification, setQualification] = useState<string>(latest.qualification_code ?? "");
  // What they hold going in. The last salary row says it once a revision
  // has been made against the scale; before that only the employee record
  // does, which is where an existing qualification is first written down.
  const [heldCode, setHeldCode] = useState<string>(latest.qualification_code ?? "");
  // When the qualification being recorded was attained. The rise runs from the
  // month after, which is the date this form then proposes.
  const [qualifiedOn, setQualifiedOn] = useState<string>("");
  const [reason, setReason] = useState("");
  const [vals, setVals] = useState({
    base_salary: String(latest.base_salary),
    increment_carried: String(latest.increment_carried),
    increment_current: String(latest.increment_current),
    experience_bonus: String(latest.experience_bonus),
    family_allowance: String(latest.family_allowance),
    stm_allowance: String(latest.stm_allowance),
  });

  useEffect(() => {
    (async () => {
      const [{ data: q }, { data: p }, { data: emp }] = await Promise.all([
        supabase.from("qualifications").select("code, label, rank").order("rank"),
        supabase.from("qualification_salary_points").select("qualification_code, base_salary, effective_from"),
        supabase.from("payroll_employees").select("qualification_code, qualification_on").eq("id", employeeId).maybeSingle(),
      ]);
      setRungs((q ?? []) as QualificationRung[]);
      setPoints((p ?? []) as SalaryPoint[]);
      const row = emp as { qualification_code?: string | null; qualification_on?: string | null } | null;
      const current = latest.qualification_code ?? (row?.qualification_code ?? "");
      setHeldCode(current);
      setQualification(chosen => chosen || current);
      // Only carried over where the record already names a date: an empty box
      // is a question, and a guessed date would be an answer to it.
      if (row?.qualification_on) setQualifiedOn(row.qualification_on);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, employeeId]);

  // What the scale says for the qualification chosen, on the day the revision
  // takes effect. Offered rather than applied: the figure goes in only when
  // somebody presses the button, because a salary is not always the scale
  // point — a special arrangement is a real thing and overwriting it silently
  // would be worse than making this a second click.
  const held = heldCode;
  const move = scaleMove(held, qualification, effectiveFrom, points, rungs);
  const scaleFigure = move.to;
  const matchesScale = scaleFigure !== null
    && Math.abs((parseFloat(vals.base_salary) || 0) - scaleFigure) < 0.005;

  /**
   * What the revision does to the statutory figures.
   *
   * EPF, SOCSO and EIS all follow the gross, so changing a base salary changes
   * every one of them — and until this panel existed, the only way to find out
   * by how much was to save the revision and read the sheet afterwards, or to
   * work it out by hand and key four corrections. Both happened.
   *
   * Computed through calcLine, the same function the sheet and the run use, on
   * the month the revision takes effect. Nothing here is saved: it is the
   * consequence of the figures in the form, shown while they can still be
   * changed.
   *
   * PCB is the exception and is called out rather than computed. This payroll
   * has no LHDN schedule — PCB is keyed by hand against the tables — so a
   * figure here would be invented, and an invented tax deduction is worse than
   * an absent one.
   */
  const statutoryEffect = (() => {
    const effMonth = Number(effectiveFrom.slice(5, 7)) || 12;
    const effYear = Number(effectiveFrom.slice(0, 4)) || year;
    const components = (v: typeof vals): SalaryComponents => ({
      base_salary: parseFloat(v.base_salary) || 0,
      increment_carried: parseFloat(v.increment_carried) || 0,
      increment_current: parseFloat(v.increment_current) || 0,
      experience_bonus: parseFloat(v.experience_bonus) || 0,
      family_allowance: parseFloat(v.family_allowance) || 0,
      stm_allowance: parseFloat(v.stm_allowance) || 0,
    });
    const before = fullGross({
      base_salary: Number(latest.base_salary), increment_carried: Number(latest.increment_carried),
      increment_current: Number(latest.increment_current), experience_bonus: Number(latest.experience_bonus),
      family_allowance: Number(latest.family_allowance), stm_allowance: Number(latest.stm_allowance),
    });
    const after = fullGross(components(vals));
    const priced = (gross: number) => calcLine({
      gross, age: ageAt(emp.dob, effYear, effMonth), month: effMonth,
      payrollCategory, isOrangAsli: emp.is_orang_asli,
      voluntaryEpf: Number(emp.epf_voluntary_ee_amount) || 0,
      skbbkOptedOut: emp.skbbk_opted_out, epfOver60Contributing: emp.epf_over60_contributing,
      epfRetireeContract: emp.epf_retiree_contract,
      isForeigner: emp.is_foreigner, epfForeignerElected: emp.epf_foreigner_elected,
      manualPcb: 0, eplDeduction: 0, is13thMonth: false, rates, bands,
    });
    return { before, after, from: priced(before), to: priced(after), effMonth, effYear };
  })();

  const grossChanged = Math.abs(statutoryEffect.after - statutoryEffect.before) >= 0.005;

  /** The lines the panel prints, and the only place their order is decided. */
  const statutoryRows: { label: string; from: number; to: number; note?: string }[] = [
    { label: "EPF — employee", from: statutoryEffect.from.epf.ee, to: statutoryEffect.to.epf.ee },
    { label: "EPF — employer", from: statutoryEffect.from.epf.er, to: statutoryEffect.to.epf.er },
    { label: "SOCSO — employee", from: statutoryEffect.from.socso.ee, to: statutoryEffect.to.socso.ee },
    { label: "SOCSO — employer", from: statutoryEffect.from.socso.er, to: statutoryEffect.to.socso.er },
    { label: "EIS — employee", from: statutoryEffect.from.eis.ee, to: statutoryEffect.to.eis.ee },
    { label: "EIS — employer", from: statutoryEffect.from.eis.er, to: statutoryEffect.to.eis.er },
    { label: "SKBBK (Lindung 24)", from: statutoryEffect.from.skbbk, to: statutoryEffect.to.skbbk },
  ];

  async function save() {
    setError("");

    // A revision that revises nothing.
    //
    // 49 of the 66 salary rows on record change no figure and no
    // qualification — one per person from the September import, and more
    // since. They are not harmless: the history reads as a year of activity
    // that did not happen, and a row dated into a later increment period
    // makes the app believe an award was made in that period, which puts
    // last year's increment under this year's heading. Two rows are already
    // in that state.
    //
    // The employee-edit path has refused a no-op since it was written. This
    // one did not, so it says so rather than filing another.
    const unchanged = COMPONENTS.every(c =>
      Math.abs((parseFloat(String(vals[c.key as keyof typeof vals])) || 0) - Number(latest[c.key])) < 0.005);
    const qualSame = (qualification || "") === (latest.qualification_code ?? "");
    if (unchanged && qualSame) {
      setError("Nothing has changed, so there is no revision to record. "
             + "Adjust a figure or the qualification first.");
      return;
    }

    setSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const { error: e } = await supabase.from("payroll_salary").insert({
        employee_id: employeeId,
        effective_from: effectiveFrom,
        qualification_code: qualification || null,
        qualification_on: qualification ? (qualifiedOn || null) : null,
        base_salary: parseFloat(vals.base_salary) || 0,
        increment_carried: parseFloat(vals.increment_carried) || 0,
        increment_current: parseFloat(vals.increment_current) || 0,
        experience_bonus: parseFloat(vals.experience_bonus) || 0,
        family_allowance: parseFloat(vals.family_allowance) || 0,
        stm_allowance: parseFloat(vals.stm_allowance) || 0,
        reason: reason.trim() || "Salary revision",
        created_by: session?.user?.email ?? "",
      });
      if (e) throw new Error(e.message);
      // The employee record carries what they hold now; the salary rows carry
      // what each salary was set against. Both have to move together or the
      // next revision would start from the old qualification.
      if ((qualification || null) !== (latest.qualification_code ?? null)
          || (qualifiedOn || null) !== (latest.qualification_on ?? null)) {
        await supabase.from("payroll_employees")
          .update({
            qualification_code: qualification || null,
            qualification_on: qualification ? (qualifiedOn || null) : null,
          })
          .eq("id", employeeId);
      }
      const newGross = (["base_salary", "increment_carried", "increment_current", "experience_bonus", "family_allowance", "stm_allowance"] as const)
        .reduce((s, k) => s + (parseFloat(vals[k]) || 0), 0);
      await logPayrollAudit(supabase, {
        action: "SALARY_CHANGE", employeeId,
        detail: `Revision effective ${effectiveFrom} — gross RM ${num(newGross)}`
              + (qualification && qualification !== held
                  ? ` · ${labelOf(rungs, held) ?? "no qualification"} → ${labelOf(rungs, qualification)}`
                  : "")
              + ` (${reason.trim() || "Salary revision"})`,
      });
      onSaved(
        `${formatCurrency(statutoryEffect.before)} → ${formatCurrency(newGross)} from `
        + `${MONTH_SHORT[statutoryEffect.effMonth - 1]} ${statutoryEffect.effYear}`
        + (grossChanged ? " · EPF, SOCSO and EIS follow; PCB needs keying." : ""));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally { setSaving(false); }
  }

  const fields: { key: keyof typeof vals; label: string }[] = [
    { key: "base_salary", label: "Base salary (commencement)" },
    { key: "increment_carried", label: "Increment (carried)" },
    { key: "increment_current", label: "Increment (current year)" },
    { key: "experience_bonus", label: "Experience bonus" },
    { key: "family_allowance", label: "Family allowance" },
    { key: "stm_allowance", label: "STM / allowance" },
  ];
  const inputCls = "w-full border-2 border-stone-800 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2f5b9c]";
  const labelCls = "block text-xs font-semibold text-stone-600 mb-1";

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <h2 className="text-base font-bold text-stone-800">Add Salary Revision</h2>
          <button onClick={onClose} className="p-1 text-stone-400 hover:text-stone-600"><X size={18} /></button>
        </div>
        <div className="p-5 space-y-3">
          {error && <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}
          <p className="text-[11px] text-stone-400">Creates a new salary version (keeps full history). Prefilled from the current values.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={labelCls}>Effective From</label><input type="date" className={inputCls} value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} /></div>
            <div><label className={labelCls}>Reason</label><input className={inputCls} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Annual increment 2026" /></div>
            {rungs.length > 0 && (
              <div className="sm:col-span-2">
                <label className={labelCls}>Qualification</label>
                <select className={inputCls} value={qualification}
                  onChange={e => setQualification(e.target.value)}>
                  <option value="">— none recorded —</option>
                  {ladder(rungs).map(r => (
                    <option key={r.code} value={r.code}>{r.label}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-stone-400">
                  Base salary follows the qualification held. Changing it here records what
                  this salary was set against.
                </p>
              </div>
            )}
            {rungs.length > 0 && qualification && (
              <div className="sm:col-span-2">
                <label className={labelCls}>Attained on</label>
                <div className="flex flex-wrap items-center gap-2">
                  <input type="date" className={`${inputCls} max-w-[200px]`} value={qualifiedOn}
                    onChange={e => setQualifiedOn(e.target.value)} />
                  {/* The gap between graduating and being paid for it is where
                      this goes wrong, so the date the rise should run from is
                      offered rather than left to be worked out. */}
                  {qualifiedOn && monthAfter(qualifiedOn) !== effectiveFrom && (
                    <button type="button" onClick={() => setEffectiveFrom(monthAfter(qualifiedOn))}
                      className="rounded-lg bg-[#4a6da7] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#3d5c8f]">
                      Pay it from {new Date(monthAfter(qualifiedOn) + "T00:00:00").toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" })}
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-stone-400">
                  The date on the award, not the day it reached the office. A certificate that
                  arrives late does not change when it was earned
                  {qualifiedOn && monthAfter(qualifiedOn) < effectiveFrom
                    ? " — this rise is being paid from later than the month after it."
                    : "."}
                </p>
              </div>
            )}
            {fields.map(f => (
              <div key={f.key}><label className={labelCls}>{f.label}</label>
                <input type="number" className={inputCls} value={vals[f.key]} onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))} /></div>
            ))}
          </div>

          {/* What the scale says for the rung chosen, on the day this takes
              effect. A rung nobody has priced says so rather than offering
              nothing and letting the old figure stand unremarked. */}
          {qualification && (
            <div className={`rounded-xl border-2 px-3 py-2.5 text-[12px] ${
              scaleFigure === null ? "border-amber-300 bg-amber-50 text-amber-900"
              : matchesScale ? "border-green-200 bg-green-50 text-green-800"
              : "border-[#bcd3f0] bg-[#eef5ff] text-[#173a72]"}`}>
              {scaleFigure === null ? (
                <>No figure is set for {labelOf(rungs, qualification)} on {effectiveFrom}.{" "}
                  <Link href="/payroll/scale" className="font-semibold underline">Set the scale</Link>,
                  or type the base salary below if this one is by arrangement.</>
              ) : matchesScale ? (
                <>Base salary matches the scale for {labelOf(rungs, qualification)}.</>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    The scale for {labelOf(rungs, qualification)} on this date is{" "}
                    <b className="tabular-nums">RM {num(scaleFigure)}</b>
                    {move.from !== null && qualification !== held && (
                      <> — {move.direction === "down" ? "down" : "up"} RM{" "}
                        <b className="tabular-nums">{num(Math.abs(move.change ?? 0))}</b>{" "}
                        from {labelOf(rungs, held)}</>
                    )}.
                  </span>
                  <button type="button"
                    onClick={() => setVals(v => ({ ...v, base_salary: String(scaleFigure) }))}
                    className="shrink-0 rounded-lg bg-[#4a6da7] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#3d5c8f]">
                    Use the scale figure
                  </button>
                </div>
              )}
            </div>
          )}

          {/* What it costs, in the columns it moves. See statutoryEffect. */}
          <div className="rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <p className="text-[12px] font-bold text-stone-700">What this does to the statutory figures</p>
              <p className="text-[11px] text-stone-500">
                from {MONTH_SHORT[statutoryEffect.effMonth - 1]} {statutoryEffect.effYear}
              </p>
            </div>
            <p className="mt-0.5 text-[11.5px] text-stone-500">
              Gross <span className="font-mono tabular-nums">{num(statutoryEffect.before)}</span>
              {" → "}
              <span className="font-mono font-semibold tabular-nums text-stone-700">{num(statutoryEffect.after)}</span>
              {grossChanged && (
                <span className={`ml-1 font-mono font-semibold tabular-nums ${
                  statutoryEffect.after > statutoryEffect.before ? "text-green-700" : "text-red-600"}`}>
                  ({statutoryEffect.after > statutoryEffect.before ? "+" : "−"}
                  {num(Math.abs(statutoryEffect.after - statutoryEffect.before))})
                </span>
              )}
            </p>

            {!grossChanged ? (
              <p className="mt-1.5 text-[11.5px] text-stone-500">
                The gross is unchanged, so EPF, SOCSO and EIS stay where they are.
              </p>
            ) : (
              <table className="mt-1.5 w-full text-[11.5px] tabular-nums">
                <thead>
                  <tr className="text-stone-400">
                    <th className="pb-0.5 text-left font-medium">&nbsp;</th>
                    <th className="pb-0.5 text-right font-medium">now</th>
                    <th className="pb-0.5 text-right font-medium">after</th>
                    <th className="pb-0.5 text-right font-medium">change</th>
                  </tr>
                </thead>
                <tbody>
                  {statutoryRows.map(r => {
                    const d = round2(r.to - r.from);
                    return (
                      <tr key={r.label} className={d !== 0 ? "font-semibold text-stone-800" : "text-stone-400"}>
                        <td className="py-px pr-2">{r.label}</td>
                        <td className="py-px text-right font-mono">{num(r.from)}</td>
                        <td className="py-px text-right font-mono">{num(r.to)}</td>
                        <td className={`py-px text-right font-mono ${
                          d > 0 ? "text-red-600" : d < 0 ? "text-green-700" : ""}`}>
                          {d === 0 ? "—" : `${d > 0 ? "+" : "−"}${num(Math.abs(d))}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {/* PCB is keyed, not derived. Saying so is the whole point: a
                revision that moved three figures and left the fourth is how
                somebody under-remits to LHDN without ever seeing a mistake. */}
            <p className="mt-2 border-t border-stone-200 pt-1.5 text-[11.5px] leading-snug text-amber-800">
              <span className="font-bold">PCB is keyed by hand</span> — this payroll holds no LHDN
              schedule, so nothing here recalculates it.{" "}
              {grossChanged
                ? "A gross this size has moved, so check the monthly tax deduction against LHDN and key the new figure on the yearly sheet."
                : "The gross has not moved, so it is unlikely to need changing."}
            </p>
            {grossChanged && (
              <p className="mt-1 text-[11.5px] leading-snug text-stone-500">
                Months already paid keep the figures they were paid with. To put a past month right,
                use <span className="font-semibold">Add an adjustment</span> on the sheet.
              </p>
            )}
          </div>
        </div>
        <div className="flex gap-2 px-5 py-4 border-t border-stone-200">
          <button onClick={save} disabled={saving} className="flex-1 py-2.5 bg-[#4a6da7] text-white rounded-xl text-sm font-semibold hover:bg-[#3d5c8f] disabled:opacity-50">{saving ? "Saving…" : "Save Revision"}</button>
          <button onClick={onClose} className="px-5 py-2.5 border border-stone-200 text-stone-600 rounded-xl text-sm font-medium hover:bg-stone-50">Cancel</button>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-stone-400">{label}</div>
      <div className="text-sm text-stone-700">{value}</div>
    </div>
  );
}
