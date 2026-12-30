"use client";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  AlertTriangle, ArrowDown, Banknote, ArrowRight, ArrowUp, Building2, CalendarClock, CheckCircle2, ChevronRight, Church, Download, FileText, HandCoins, Pencil, Percent, Plus, Printer, Search, SlidersHorizontal, Table2, Trash2, UserX, Users, Wallet, X, GraduationCap } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { inForceByPerson } from "@/lib/payroll/salary-in-force";
import { formatCurrency } from "@/lib/utils";
import { logPayrollAudit } from "@/lib/payroll/audit";
import type { UserProfile, PayrollEmployee } from "@/lib/types";
import { buildEaForm, type EaEmployer, type EaEmployee } from "@/lib/payroll/ea-form";
import type { StoredLine } from "@/lib/payroll/sheet-from-lines";
import { openEaForms } from "@/components/payroll/ea-form-html";
import {
  matchesFilter, matchesTags, ageYearsAt, serviceMonthsAt, describeFilter, rangeIsSet, ANY,
  type PeopleTag, type NumRange, type PeopleFilter,
  TAG_GROUP,
} from "@/lib/payroll/people-filter";
import { stillOnStrength, leavingNote } from "@/lib/payroll/employment";
import { scheduleFor, type RateRow } from "@/lib/payroll/statutory-year";
import { summaryRow, summaryTotals, summaryCsv, serviceLabel, pctLabel,
         type SummaryRow } from "@/lib/payroll/people-summary";
import { itemsForRun, toCalcItem } from "@/lib/payroll/custom-items";
import { dueFromBalance } from "@/lib/payroll/loan";
import { ptptnDue } from "@/lib/payroll/ptptn";
import { pcbForMonth } from "@/lib/payroll/pcb";
import { epfRetirementAge, type ContributionBand, type RateConfig } from "@/lib/payroll/calc";
import { ratesForYear } from "@/lib/payroll/statutory-year";

// LCM and the Trustees of the Lutheran Church in Malaysia Registered (194).
// Separate employers, separate EPF/SOCSO/LHDN registrations, separate runs.
interface Employer {
  id: string; code: string; name: string; short_name: string | null;
  emp_no_prefix: string; active: boolean;
}


const MONTH_FULL = ["January","February","March","April","May","June","July","August","September","October","November","December","13th Month"];
function periodLabel(year: number, month: number): string { return `${MONTH_FULL[month - 1] ?? month} ${year}`; }

type PayrollRunLite = { id: string; year: number; month: number; status: string; finalized_at: string | null };

// Compliance check: active employees should have IC, EPF no and bank details on file.
function missingDetails(e: PayrollEmployee): boolean {
  return !e.ic_no || !e.epf_no || !e.bank_name || !e.bank_acct;
}


function postingLabel(e: PayrollEmployee): string {
  if (e.posting_type === "CHURCH") return e.church_name || "Church";
  if (e.posting_type === "OFFICE") return e.department || "Office";
  return "—";
}

// Malaysian banks for the Bank Name dropdown (free text still allowed)


import { EmployeeModal } from "@/components/payroll/employee-modal";
import { YearlySheetsModal } from "@/components/payroll/yearly-sheets-modal";
import { SummaryFilterDialog, ALL, type SummaryChoice } from "@/components/payroll/summary-filter-dialog";


// ─── Directory page ───────────────────────────────────────────────────────────

type SortKey = "name" | "salary" | "service" | "age";

/**
 * The chips, and what each one asks for. Several may be on at once and they
 * read as ANY rather than ALL -- somebody asking for pastors and staff wants
 * both groups, not the handful who are somehow both.
 */
const TAGS: { key: PeopleTag; label: string; hint: string }[] = [
  { key: "PASTOR",   label: "Pastor",   hint: "on the pastoral roll" },
  { key: "STAFF",    label: "Staff",    hint: "on the staff roll" },
  { key: "CONTRACT", label: "Contract", hint: "engaged on a contract rather than permanent terms" },
  { key: "RETIREE",  label: "Retiree contract",
    hint: "engaged on a retired pastor’s contract — migration 304’s flag. One person holds it, and they are 69: under the pastoral retirement age, which is why it exists" },
  { key: "NO_EPF",   label: "No EPF",
    hint: "the employee half has stopped — on a retiree contract, or past their own retirement age (70 for a ministry role, 60 otherwise) without electing to keep contributing" },
  { key: "RESIGNED", label: "Resigned", hint: "left of their own accord — shown even while the toggle says Active" },
  { key: "RETIRED",  label: "Retired",  hint: "reached retirement — shown even while the toggle says Active" },
  { key: "OFFICE",   label: "Office",   hint: "posted to the office" },
  { key: "CHURCH",   label: "Church",   hint: "posted to a church" },
];


/** Label, and what the two arrows mean for this column. */
const SORTS: { key: SortKey; label: string; up: string; down: string }[] = [
  { key: "name",    label: "Name",    up: "A to Z",        down: "Z to A" },
  { key: "salary",  label: "Salary",  up: "lowest first",  down: "highest first" },
  { key: "service", label: "Service", up: "newest first",  down: "longest first" },
  { key: "age",     label: "Age",     up: "youngest first", down: "oldest first" },
];

export default function PayrollPage() {
  const supabase = createClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [employees, setEmployees] = useState<PayrollEmployee[]>([]);
  const [salaryByEmp, setSalaryByEmp] = useState<Record<string, number>>({}); // emp_id -> latest gross
  /** Ministry or not, which sets the retirement age EPF steps at. */
  const [categoryByPerson, setCategoryByPerson] = useState<Record<string, string | null>>({});
  const [epfRates, setEpfRates] = useState<RateConfig | undefined>(undefined);
  /**
   * How the list is ordered. Eighty-one people is past the point where
   * scanning works, and the question is rarely "where is this person" — the
   * search box answers that. It is "who earns most", "who is nearest
   * retirement", "who has served longest", which a list in insertion order
   * cannot answer at all.
   */
  const [sortBy, setSortBy] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  /**
   * The list whose statements are being printed, as it stood when the button
   * was pressed.
   *
   * A snapshot rather than the live list: the modal loads a year's records for
   * everybody on it, and handing it an array rebuilt on every keystroke would
   * have it start again each time. It is also the honest answer to "which
   * people did I print?" -- the stack is the list that was on screen.
   */
  const [sheetList, setSheetList] = useState<PayrollEmployee[] | null>(null);
  const [showStatus, setShowStatus] = useState<"ACTIVE" | "FORMER" | "ALL">("ACTIVE");
  /**
   * Several at once. One chip at a time could not answer the questions the
   * directory is actually asked -- "the pastors and the contract staff", "who
   * has left" -- and the old single value silently replaced the last choice.
   */
  const [tags, setTags] = useState<PeopleTag[]>([]);
  /** Gross per month, whole years of age, and MONTHS of service. */
  const [salaryRange, setSalaryRange] = useState<NumRange>(ANY);
  const [ageRange, setAgeRange] = useState<NumRange>(ANY);
  const [serviceRange, setServiceRange] = useState<NumRange>(ANY);
  const [showRanges, setShowRanges] = useState(false);
  /** The costing panel. Its data is fetched only when it is opened. */
  const [summary, setSummary] = useState<SummaryRow[] | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryNote, setSummaryNote] = useState("");
  /**
   * The dialog asking who the summary is for.
   *
   * Open rather than building straight away: the button sits a long way
   * down the page from the chips, and a total read off a list somebody had
   * forgotten was narrowed is worse than no total.
   */
  const [summaryAsking, setSummaryAsking] = useState(false);
  // More than one employer since 194 — LCM and the Trustees. Empty means "all".
  const [employers, setEmployers] = useState<Employer[]>([]);
  const [employerFilter, setEmployerFilter] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [page, setPage] = useState(1);

  // Any change to what's being filtered should start from the first page,
  // otherwise a narrower result set can leave you on an empty page.
  // A narrower result set can leave you on an empty page, and a summary
  // built for the old set would keep showing totals for people no longer
  // listed — the worse of the two, because it still looks like an answer.
  useEffect(() => { setPage(1); setSummary(null); setSummaryNote(""); },
    [search, showStatus, tags, missingOnly, employerFilter,
     salaryRange, ageRange, serviceRange]);
  const [runs, setRuns] = useState<PayrollRunLite[]>([]);
  const [lastRunCount, setLastRunCount] = useState<number | null>(null);
  const [modalEmp, setModalEmp] = useState<PayrollEmployee | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null); // row being confirmed for delete
  /** The year Form EA is being built for, while it is being built. */
  const [eaYear, setEaYear] = useState<number | null>(null);
  const [eaNote, setEaNote] = useState("");

  async function loadUser() {
    const { data: { session } } = await supabase.auth.getSession();
    const au = session?.user;
    if (!au) return;
    const { data } = await supabase.from("user_roles").select("*").eq("email", au.email).single();
    if (!data) return;
    const role = data.role as UserProfile["role"];
    setUser({
      id: au.id, email: au.email ?? "", full_name: data.full_name ?? "", role,
      ministries: data.ministries ?? [],
      isFinanceAdmin: ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"].includes(role),
      isSignatory: ["BISHOP", "TREASURER", "SECRETARY"].includes(role),
      signatoryRole: role,
      isMinistryHead: role === "MINISTRY_HEAD",
      isGeneralManager: role === "GENERAL_MANAGER",
      isBuildingManager: role === "BUILDING_MANAGER",
      isTestAdmin: data.is_test_admin ?? false,
    });
  }

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    const [{ data: emps }, { data: empr }, { data: ppl }, { data: rateRows }] = await Promise.all([
      supabase.from("payroll_employees").select("*").order("emp_no"),
      supabase.from("payroll_employers").select("*").eq("active", true).order("sort_order"),
      supabase.from("people").select("id,category"),
      supabase.from("payroll_statutory_rates").select("*"),
    ]);
    const cats: Record<string, string | null> = {};
    for (const r of (ppl as { id: string; category: string | null }[]) ?? []) cats[r.id] = r.category;
    setCategoryByPerson(cats);
    // Only the step-down ages are read here, but they are policy and live in
    // the rates row, so they are taken from there rather than assumed.
    setEpfRates(ratesForYear((rateRows as RateRow[]) ?? [], new Date().getFullYear()));
    const list = (emps as PayrollEmployee[]) ?? [];
    setEmployees(list);
    setEmployers((empr as Employer[]) ?? []);
    // latest salary per employee → gross preview
    const { data: sal } = await supabase.from("payroll_salary")
      .select("employee_id,base_salary,stm_allowance,experience_bonus,family_allowance,increment_carried,increment_current,effective_from,created_at");
    // Was: the first row per employee out of a descending query. That is the
    // shared rule when no two rows share a date, and twelve people have a
    // pair that does -- so for them the figure in this list came down to the
    // order Postgres returned, and could differ from their own page.
    const now = new Date();
    const inForce = inForceByPerson(
      (sal ?? []) as unknown as { employee_id: string; effective_from: string; created_at?: string }[],
      r => r.employee_id, now.getFullYear(), now.getMonth() + 1);
    const seen: Record<string, number> = {};
    for (const [eid, row] of Object.entries(inForce)) {
      const s = row as unknown as Record<string, number | string>;
      seen[eid] = (Number(s.base_salary) + Number(s.increment_carried) + Number(s.increment_current)
        + Number(s.experience_bonus) + Number(s.family_allowance) + Number(s.stm_allowance));
    }
    setSalaryByEmp(seen);
    // recent runs → dashboard stats & checklist
    const { data: runRows } = await supabase.from("payroll_runs")
      .select("id,year,month,status,finalized_at")
      .order("year", { ascending: false }).order("month", { ascending: false }).limit(14);
    const runList = (runRows as PayrollRunLite[]) ?? [];
    setRuns(runList);
    const latestFinalized = runList.find(r => ["FINALIZED", "PAID"].includes(r.status));
    if (latestFinalized) {
      const { count } = await supabase.from("payroll_lines")
        .select("id", { count: "exact", head: true }).eq("run_id", latestFinalized.id);
      setLastRunCount(count ?? 0);
    } else {
      setLastRunCount(null);
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => { loadUser(); loadEmployees(); }, [loadEmployees]);

  async function deleteEmployee(id: string) {
    const emp = employees.find(e => e.id === id);
    await supabase.from("payroll_salary").delete().eq("employee_id", id);
    await supabase.from("employee_loans").delete().eq("employee_id", id);
    await supabase.from("payroll_employees").delete().eq("id", id);
    await logPayrollAudit(supabase, {
      action: "EMPLOYEE_DELETED", entity: emp?.full_name ?? id,
      detail: `Employee ${emp?.emp_no ?? ""} and all salary & loan records deleted`,
    });
    setDeletingId(null);
    loadEmployees();
  }

  /**
   * Price whoever is on screen.
   *
   * The church's standing position, not a payroll run: the salary each
   * person is on now, through the same calculator and the same PERKESO
   * schedule a run uses, with the loan and PTPTN instalments currently
   * falling due. It answers what a group costs -- a budget question, asked
   * of people nobody has run payroll for yet.
   *
   * Fetched on opening rather than with the page, because none of it is
   * needed to list eighty-four names and most visits never ask for it.
   */
  async function buildSummary(people: PayrollEmployee[]) {
    setSummaryBusy(true);
    setSummaryNote("");
    try {
      const year = asOf.getFullYear(), month = asOf.getMonth() + 1;
      const ids = people.map(e => e.id);
      const [{ data: rateRows }, { data: bandRows }, { data: pcbRows },
             { data: loanRows }, { data: repayRows }, { data: ptptnRows },
             { data: ptptnTakenRows }, { data: itemRows }, { data: peopleRows }] = await Promise.all([
        supabase.from("payroll_statutory_rates").select("*"),
        supabase.from("payroll_contribution_bands").select("*").order("wage_from"),
        supabase.from("payroll_sheet_pcb").select("employee_id,amount").eq("year", year).eq("month", month),
        supabase.from("employee_loans").select("*").eq("status", "ACTIVE"),
        supabase.from("loan_repayments").select("loan_id,amount,payroll_run_id"),
        supabase.from("employee_ptptn").select("*").eq("status", "ACTIVE"),
        supabase.from("ptptn_deductions").select("ptptn_id,year,month,amount,payroll_run_id"),
        supabase.from("payroll_employee_custom_items").select("*").in("employee_id", ids),
        supabase.from("people").select("id,category"),
      ]);
      // A year nobody has keyed computes on the last one that was, exactly as
      // the sheet and the run do — see lib/payroll/statutory-year.
      const sched = scheduleFor((rateRows as RateRow[]) ?? [],
        (bandRows as (ContributionBand & { year: number })[]) ?? [], year);
      if (sched.inheritedFrom) {
        setSummaryNote(`No PERKESO schedule is recorded for ${year}; these figures use the `
          + `${sched.inheritedFrom} schedule, the latest one entered.`);
      }
      const catBy: Record<string, string | null> = {};
      for (const r of (peopleRows as { id: string; category: string | null }[]) ?? []) catBy[r.id] = r.category;
      const keyedPcb: Record<string, number> = {};
      for (const r of (pcbRows as { employee_id: string; amount: number }[]) ?? []) keyedPcb[r.employee_id] = Number(r.amount);
      type LoanRow = Parameters<typeof dueFromBalance>[0] & { employee_id: string };
      const loans = (loanRows as LoanRow[]) ?? [];
      const repayments = (repayRows as { loan_id: string; amount: number; payroll_run_id?: string | null }[]) ?? [];
      type PtptnRow = Parameters<typeof ptptnDue>[0] & { employee_id: string };
      const ptptns = (ptptnRows as PtptnRow[]) ?? [];
      const ptptnTaken = (ptptnTakenRows as Parameters<typeof ptptnDue>[1]) ?? [];
      type ItemRow = Parameters<typeof itemsForRun>[0][number]
        & Parameters<typeof toCalcItem>[0] & { employee_id: string };
      const items = (itemRows as ItemRow[]) ?? [];

      const rows = people.map(e => summaryRow({
        person: {
          id: e.id, emp_no: e.emp_no, full_name: e.full_name,
          designation: e.designation, posting: postingLabel(e), dob: e.dob,
          is_orang_asli: !!e.is_orang_asli, is_foreigner: !!e.is_foreigner,
          epf_foreigner_elected: !!e.epf_foreigner_elected,
          epf_over60_contributing: !!e.epf_over60_contributing,
          epf_retiree_contract: !!e.epf_retiree_contract,
          skbbk_opted_out: !!e.skbbk_opted_out,
          epf_voluntary_ee_amount: e.epf_voluntary_ee_amount,
        },
        gross: salaryByEmp[e.id] ?? 0,
        age: ageYearsAt(e.dob, asOf),
        serviceMonths: serviceMonthsAt(e.date_commenced, asOf),
        payrollCategory: e.person_id ? catBy[e.person_id] ?? null : null,
        epl: loans.filter(l => l.employee_id === e.id)
          .reduce((t, l) => t + dueFromBalance(l, repayments, year, month).amount, 0),
        ptptn: ptptns.filter(d => d.employee_id === e.id)
          .reduce((t, d) => t + ptptnDue(d, ptptnTaken, year, month).amount, 0),
        pcb: pcbForMonth(month, null, keyedPcb[e.id] ?? null, e.fixed_pcb).amount,
        customItems: itemsForRun(items.filter(i => i.employee_id === e.id), year, month).map(toCalcItem),
        year, month, rates: sched.rates, bands: sched.bands,
      }));
      setSummary(rows);
    } finally {
      setSummaryBusy(false);
    }
  }

  /** Downloaded rather than opened: this goes into a spreadsheet, not a page. */
  function exportSummary(rows: SummaryRow[]) {
    const bits = describeFilter(filter);
    const heading = [
      "LCM payroll summary — standing position, not a payroll run",
      `As at ${asOf.toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric" })}`,
      `${rows.length} ${rows.length === 1 ? "person" : "people"}`
        + (tags.length ? " · " + tags.join(", ").toLowerCase() : "")
        + (bits.length ? " · " + bits.join(" · ") : ""),
    ];
    if (summaryNote) heading.push(summaryNote);
    const blob = new Blob(["\uFEFF" + summaryCsv(rows, heading)],
      { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lcm-payroll-summary-${asOf.toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const canEdit = user && user.isFinanceAdmin; // Finance Executive / Accounts Executive edit; GM read-only

  /**
   * One clock reading for the whole session, so a list cannot re-sort itself
   * mid-scroll and nobody's age ticks over between the filter and the export.
   */
  const [asOf] = useState(() => new Date());

  /** What the ranges measure. Left unmemoized: the compiler does it better. */
  const factsFor = (e: PayrollEmployee) => ({
    gross: salaryByEmp[e.id] ?? null,
    age: ageYearsAt(e.dob, asOf),
    serviceMonths: serviceMonthsAt(e.date_commenced, asOf),
    haystack: [e.full_name, e.emp_no, e.designation, e.ic_no, postingLabel(e)]
      .join(" ").toLowerCase(),
    contributesEpf: contributesEpf(e),
  });

  /**
   * Does the employee half of EPF still come off?
   *
   * The rule calc.ts applies, asked directly: retired once they hold a
   * retired pastor's contract or have reached their own retirement age,
   * unless they elected to keep contributing. A pastor retires at 70 and
   * everybody else at 60, which is why this cannot be read off the age
   * column -- a pastor of 65 pays full EPF and no SOCSO at all.
   */
  function contributesEpf(e: PayrollEmployee): boolean | null {
    const age = ageYearsAt(e.dob, asOf);
    if (age === null) return null;
    const category = e.person_id ? categoryByPerson[e.person_id] ?? null : null;
    const retired = !!e.epf_retiree_contract || age >= epfRetirementAge(category, epfRates);
    return !retired || !!e.epf_over60_contributing;
  }

  const filter: PeopleFilter = {
    search, status: showStatus, employerId: employerFilter, tags, missingOnly,
    salary: salaryRange, age: ageRange, service: serviceRange,
  };
  const anyRange = rangeIsSet(salaryRange) || rangeIsSet(ageRange) || rangeIsSet(serviceRange);
  const filtered = employees.filter(e => matchesFilter(e, factsFor(e), filter, missingDetails(e)));

  /**
   * Ordered before paging, so the sort runs over everybody rather than over
   * whichever twenty happen to be on screen.
   *
   * A missing date or salary sorts last whichever way the arrow points: a
   * record nobody has filled in is not the youngest person in the church, and
   * putting it at the top of "youngest first" would read as though it were.
   */
  /**
   * What the summary dialog offers, each with how many it would answer for.
   *
   * Counted against the list already on screen, so the Active/Former toggle
   * and the search box still mean what they say — the dialog narrows
   * within what is shown rather than reaching past it. "All" says which
   * list that is, so nobody has to guess.
   */
  const summaryChoices: SummaryChoice<PeopleTag>[] = [
    { key: ALL, label: "All", count: filtered.length,
      hint: filtered.length === employees.length
        ? "everybody on the payroll"
        : "everybody currently shown" },
    ...TAGS.map(t => ({
      key: t.key, label: t.label, hint: t.hint,
      count: filtered.filter(e => matchesTags(e, factsFor(e), [t.key])).length,
    })),
  ];

  const sorted = [...filtered].sort((a, b) => {
    const dir = sortAsc ? 1 : -1;
    const byName = a.full_name.localeCompare(b.full_name, "en", { sensitivity: "base" });

    if (sortBy === "name") return byName * dir;

    const num = (e: typeof a): number | null => {
      if (sortBy === "salary") return salaryByEmp[e.id] ?? null;
      const raw = sortBy === "service" ? e.date_commenced : e.dob;
      if (!raw) return null;
      const t = new Date(raw).getTime();
      return Number.isNaN(t) ? null : t;
    };

    const av = num(a), bv = num(b);
    if (av === null && bv === null) return byName;
    if (av === null) return 1;
    if (bv === null) return -1;
    // Service and age are held as dates, where earlier means longer and older.
    // The arrow should mean what its label says, so those two are inverted.
    const flip = sortBy === "salary" ? 1 : -1;
    return av === bv ? byName : (av < bv ? -1 : 1) * dir * flip;
  });

  // Paged so a full staff list doesn't turn into an endless scroll.
  const PER_PAGE = 20;
  const pageCount = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * PER_PAGE;
  const paged = sorted.slice(pageStart, pageStart + PER_PAGE);

  // ── Dashboard derivations ──
  // On the books today, which is not the same as flagged ACTIVE: a leaving
  // date set for next quarter is somebody still being paid this one, and the
  // headline count is what the office reads as "how many staff have we got".
  const activeEmps = employees.filter(e => stillOnStrength(e));
  const missingList = activeEmps.filter(missingDetails);
  const latestFinal = runs.find(r => ["FINALIZED", "PAID"].includes(r.status));
  const today = new Date();
  const curYear = today.getFullYear();
  const curMonth = today.getMonth() + 1;
  const currentRun = runs.find(r => r.year === curYear && r.month === curMonth);
  const currentDone = !!currentRun && ["FINALIZED", "PAID"].includes(currentRun.status);
  const nextYear = curMonth === 12 ? curYear + 1 : curYear;
  const nextMonth = curMonth === 12 ? 1 : curMonth + 1;
  /**
   * Form EA for everybody, in one document.
   *
   * One form to a page, printed in a single pass and handed out -- which is
   * how the church issues them, and faster than opening eighty-four windows.
   * Each employee can also open their own from My Salary; both call the same
   * builder on the same finalised lines, so the copy the church files and the
   * copy the employee keeps are the same document.
   *
   * Built from finalised runs only. A year still in draft produces nothing,
   * because a Form EA reports what was paid and remitted.
   */
  async function generateEaForms(year: number) {
    setEaYear(year); setEaNote("");
    try {
      const { data: runRows } = await supabase
        .from("payroll_runs").select("id,year,month,status")
        .eq("year", year).eq("status", "FINALIZED");
      const finalised = (runRows ?? []) as { id: string; year: number; month: number; status: string }[];
      if (!finalised.length) {
        setEaNote(`No payroll run for ${year} has been finalised, so there is nothing to report.`);
        return;
      }
      const { data: lineRows } = await supabase
        .from("payroll_lines").select("*")
        .in("run_id", finalised.map(r => r.id));
      const all = (lineRows ?? []) as unknown as (StoredLine & { employee_id: string })[];

      const forms = [];
      for (const e of employees) {
        const mine = all.filter(l => l.employee_id === e.id);
        if (!mine.length) continue;
        const er = employers.find(x => x.id === e.employer_id);
        const form = buildEaForm({
          year,
          employer: (er ?? { name: "" }) as unknown as EaEmployer,
          employee: e as unknown as EaEmployee,
          lines: mine, runs: finalised,
        });
        if (form) forms.push(form);
      }
      if (!forms.length) {
        setEaNote(`No employee has a finalised line in ${year}.`);
        return;
      }
      // Alphabetical, because that is how they are handed out.
      forms.sort((a, b) => a.employee.full_name.localeCompare(b.employee.full_name));
      openEaForms(forms);
      const short = forms.filter(f => f.missing.length).length;
      setEaNote(`${forms.length} form${forms.length === 1 ? "" : "s"} for ${year}`
        + (short ? ` \u2014 ${short} with a field not on record` : ""));
    } finally {
      setEaYear(null);
    }
  }

  /** The most recent year with a finalised run, which is the one to issue. */
  const eaFormYear = runs
    .filter(r => r.status === "FINALIZED")
    .map(r => r.year)
    .sort((a, b) => b - a)[0] ?? new Date().getFullYear() - 1;

  const allGood = currentDone && missingList.length === 0;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      {eaNote && (
        <div className="mb-3 rounded-xl border border-[#dbe6f5] bg-[#f4f8fd] px-4 py-2 text-sm text-stone-600">
          {eaNote}
        </div>
      )}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-800 flex items-center gap-2"><Wallet size={22} className="text-[#4a6da7]" /> Payroll & People</h1>
          <p className="text-sm text-stone-500 mt-0.5">Employee records, salaries, payroll runs & payslips</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link href="/payroll/runs" className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors">
            <CalendarClock size={15} /> Runs
          </Link>
          <Link href="/payroll/loans" className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors">
            <HandCoins size={15} /> Loans
          </Link>
          <Link href="/payroll/rates" className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors">
            <Percent size={15} /> Rates
          </Link>
          {/* PTPTN sits beside Loans, not inside it: LCM is not the lender. */}
          <Link href="/payroll/ptptn" className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors">
            <GraduationCap size={15} /> PTPTN
          </Link>
          {/* The statutory rates are the government's; the scale is LCM's. */}
          <button
            onClick={() => generateEaForms(eaFormYear)}
            disabled={eaYear !== null}
            title={`Form EA for every employee, year ended 31 December ${eaFormYear}`}
            className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors disabled:opacity-40">
            <FileText size={15} /> Form EA {eaFormYear}
          </button>
          <Link href="/payroll/scale" className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors">
            <GraduationCap size={15} /> Salary scale
          </Link>
          {/* What is owed when a revision ran from later than it should have.
              It leaves on its own voucher, not through a run. */}
          <Link href="/payroll/corrections" className="flex items-center gap-1.5 border border-stone-200 text-stone-600 px-3 py-2 rounded-xl text-sm font-semibold hover:bg-blue-50/50 hover:border-[#4a6da7]/40 hover:text-[#4a6da7] transition-colors">
            <Banknote size={15} /> Corrections
          </Link>
          {canEdit && (
            <button onClick={() => { setModalEmp(null); setShowModal(true); }}
              className="flex items-center gap-1.5 bg-[#4a6da7] text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-[#3d5c8f] transition-colors">
              <Plus size={16} /> Add Employee
            </button>
          )}
        </div>
      </div>

      {/* ── Stat cards ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button onClick={() => { setShowStatus("ACTIVE"); setTags([]); setMissingOnly(false); }}
          className="bg-white border border-stone-200 rounded-2xl px-4 py-3.5 text-left hover:border-[#4a6da7]/40 hover:shadow-sm transition-all">
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-400 mb-1"><Users size={13} className="text-[#4a6da7]" /> Employees</div>
          <div className="text-2xl font-bold text-stone-800">{activeEmps.length}</div>
          <div className="text-[11px] text-stone-400 mt-0.5">active staff</div>
        </button>
        <Link href="/payroll/runs"
          className="bg-white border border-stone-200 rounded-2xl px-4 py-3.5 hover:border-[#4a6da7]/40 hover:shadow-sm transition-all">
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-400 mb-1"><CheckCircle2 size={13} className="text-[#4a6da7]" /> Payroll finalized</div>
          <div className="text-lg font-bold text-stone-800 leading-8">{latestFinal ? periodLabel(latestFinal.year, latestFinal.month) : "—"}</div>
          <div className="text-[11px] text-stone-400 mt-0.5">{latestFinal ? "last finalized run" : "no run finalized yet"}</div>
        </Link>
        <Link href={latestFinal ? `/payroll/runs/${latestFinal.id}` : "/payroll/runs"}
          className="bg-white border border-stone-200 rounded-2xl px-4 py-3.5 hover:border-[#4a6da7]/40 hover:shadow-sm transition-all">
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-400 mb-1"><FileText size={13} className="text-[#4a6da7]" /> Payslips</div>
          <div className="text-2xl font-bold text-stone-800">{lastRunCount ?? "—"}</div>
          <div className="text-[11px] text-stone-400 mt-0.5">in last finalized run</div>
        </Link>
        <button onClick={() => { setMissingOnly(m => !m); setShowStatus("ACTIVE"); setTags([]); }}
          className={`bg-white border rounded-2xl px-4 py-3.5 text-left hover:shadow-sm transition-all ${
            missingOnly ? "border-red-400 ring-1 ring-red-200" : missingList.length > 0 ? "border-red-200" : "border-stone-200 hover:border-[#4a6da7]/40"}`}>
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-400 mb-1">
            <AlertTriangle size={13} className={missingList.length > 0 ? "text-red-500" : "text-[#4a6da7]"} /> Compliance alerts
          </div>
          <div className={`text-2xl font-bold ${missingList.length > 0 ? "text-red-600" : "text-stone-800"}`}>{missingList.length}</div>
          <div className="text-[11px] text-stone-400 mt-0.5">{missingList.length > 0 ? "missing statutory / bank details" : "all records complete"}</div>
        </button>
      </div>


      {/* ── Search + filters ── */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="flex-1 relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, emp no, designation, posting…"
              className="w-full border-2 border-stone-800 rounded-xl pl-9 pr-3 py-2.5 text-sm outline-none focus:border-[#2f5b9c] bg-white" />
          </div>
          <div className="inline-flex rounded-xl border border-stone-200 overflow-hidden text-sm font-semibold bg-white">
            {([["ACTIVE", "Active"], ["FORMER", "Former"], ["ALL", "All"]] as const).map(([val, label]) => (
              <button key={val} onClick={() => setShowStatus(val)}
                className={`px-3.5 py-2.5 transition-colors ${showStatus === val ? "bg-[#4a6da7] text-white" : "text-stone-500 hover:bg-stone-50"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {employers.length > 1 && employers.map(emp => (
            <button key={emp.id} onClick={() => setEmployerFilter(f => f === emp.id ? "" : emp.id)}
              className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                employerFilter === emp.id
                  ? "bg-[#7C4A0A] text-white border-transparent"
                  : "bg-white text-stone-500 border-stone-200 hover:border-[#7C4A0A]/40"}`}>
              {emp.short_name || emp.name}
            </button>
          ))}
          {TAGS.map((t, i) => {
            const on = tags.includes(t.key);
            // A hairline where the group changes. Chips either side of one
            // narrow each other; chips between two widen. Without the mark
            // the row looks like eight chips that all behave the same way.
            const newGroup = i > 0 && TAG_GROUP[t.key] !== TAG_GROUP[TAGS[i - 1].key];
            return (
              <span key={t.key} className="flex items-center gap-1.5">
                {newGroup && <span className="h-4 w-px bg-stone-200" aria-hidden />}
              <button title={t.hint}
                onClick={() => setTags(cur => on ? cur.filter(x => x !== t.key) : [...cur, t.key])}
                className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                  on ? "bg-[#4a6da7] text-white border-transparent"
                     : "bg-white text-stone-500 border-stone-200 hover:border-[#4a6da7]/40"}`}>
                {t.label}
              </button>
              </span>
            );
          })}
          {missingOnly && (
            <button onClick={() => setMissingOnly(false)}
              className="flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-red-50 text-red-600 border border-red-200 hover:bg-red-100 transition-colors">
              Missing details <X size={11} />
            </button>
          )}

          {/* Sort. Pressing the column you are already on turns it round,
              which is what every table in the app does. */}
          <span className="ml-auto flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400">Sort</span>
            {SORTS.map(s => {
              const on = sortBy === s.key;
              return (
                <button key={s.key}
                  onClick={() => { if (on) setSortAsc(a => !a); else { setSortBy(s.key); setSortAsc(true); } setPage(1); }}
                  title={on ? (sortAsc ? s.up : s.down) : `Sort by ${s.label.toLowerCase()} — ${s.up}`}
                  className={`flex items-center gap-0.5 text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                    on ? "bg-[#4a6da7] text-white border-transparent"
                       : "bg-white text-stone-500 border-stone-200 hover:border-[#4a6da7]/40"}`}>
                  {s.label}
                  {on && (sortAsc ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                </button>
              );
            })}
            <button onClick={() => setShowRanges(v => !v)}
              title="Narrow by salary, age or length of service"
              className={`flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                showRanges || anyRange ? "bg-stone-800 text-white border-transparent"
                  : "bg-white text-stone-500 border-stone-200 hover:border-stone-400"}`}>
              <SlidersHorizontal size={11} /> Ranges
              {anyRange && <span className="ml-0.5 rounded-full bg-white/25 px-1 text-[10px]">on</span>}
            </button>
          </span>
        </div>

        {/* The ranges sit under the sorts they belong to: Salary, Service and
            Age each order the list already, and this is the same column said
            as a band rather than an order. Blank means no bound. */}
        {(showRanges || anyRange) && (
          <div className="grid gap-2 sm:grid-cols-3 rounded-xl border border-stone-200 bg-white px-3 py-3">
            {([
              ["salary", "Salary", "RM / month", salaryRange, setSalaryRange, 1] as const,
              ["service", "Service", "years", serviceRange, setServiceRange, 12] as const,
              ["age", "Age", "years", ageRange, setAgeRange, 1] as const,
            ]).map(([key, label, unit, range, set, mult]) => (
              <div key={key} className="space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">{label}</span>
                  <span className="text-[10px] text-stone-400">{unit}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {([0, 1] as const).map(endIdx => (
                    <div key={endIdx} className="flex-1 flex items-center gap-1.5">
                      {endIdx === 1 && <span className="text-stone-300 text-xs">to</span>}
                      <input type="number" inputMode="decimal" min={0}
                        step={key === "salary" ? 100 : key === "service" ? 0.5 : 1}
                        placeholder={endIdx === 0 ? "min" : "max"}
                        value={(() => { const v = endIdx === 0 ? range.min : range.max;
                          return v === null ? "" : String(mult === 12 ? v / 12 : v); })()}
                        onChange={ev => {
                          const raw = ev.target.value.trim();
                          const num = raw === "" ? null : Number(raw);
                          const val = num === null || Number.isNaN(num) ? null : Math.round(num * mult);
                          set(cur => endIdx === 0 ? { ...cur, min: val } : { ...cur, max: val });
                        }}
                        className="w-full min-w-0 rounded-lg border border-stone-200 px-2 py-1.5 text-sm outline-none focus:border-[#4a6da7]" />
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <div className="sm:col-span-3 flex items-center justify-between gap-2 pt-0.5">
              <p className="text-[11px] text-stone-400">
                {anyRange
                  ? "Showing " + describeFilter(filter).join(", ")
                    + ". Anybody whose record is blank is left out of a range."
                  : "Leave a box empty for no bound — a minimum alone reads as “and above”."}
              </p>
              {anyRange && (
                <button onClick={() => { setSalaryRange(ANY); setAgeRange(ANY); setServiceRange(ANY); }}
                  className="shrink-0 text-[11px] font-semibold text-stone-500 hover:text-stone-800">
                  Clear ranges
                </button>
              )}
            </div>
          </div>
        )}
        {sortBy !== "name" && (
          <p className="text-[11px] text-stone-400">
            Ordered by {SORTS.find(s => s.key === sortBy)!.label.toLowerCase()},{" "}
            {sortAsc ? SORTS.find(s => s.key === sortBy)!.up : SORTS.find(s => s.key === sortBy)!.down}
            {". Anybody whose record is blank is listed last."}
          </p>
        )}
      </div>

      {/* ── Costing for whoever is on screen ── */}
      {!loading && filtered.length > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white">
          <div className="flex items-center gap-2 px-4 py-3">
            <Table2 size={15} className="text-[#4a6da7] shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-stone-800">Payroll summary</p>
              <p className="text-[11px] text-stone-400">
                What these {filtered.length} cost on the salaries they are on now —
                age, service, gross, EPF, SOCSO, EIS, PCB, EPL and PTPTN — in the
                order the list is sorted.
              </p>
            </div>
            {summary && (
              <button onClick={() => exportSummary(summary)}
                className="flex items-center gap-1.5 rounded-xl bg-[#4a6da7] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3d5c8f]">
                <Download size={14} /> Export CSV
              </button>
            )}
            {/* Beside the summary because both answer for the same list: one
                says what it costs, the other hands everybody their statement. */}
            <button onClick={() => setSheetList(sorted)}
              disabled={sorted.length === 0}
              title={`Yearly salary statements for ${sorted.length === employees.length ? "every employee" : `these ${sorted.length}`}`}
              className="shrink-0 flex items-center gap-1.5 rounded-xl bg-[#7c3aed] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#6d28d9] disabled:opacity-40">
              <Printer size={14} /> Salary Statement
            </button>
            <button onClick={() => (summary ? setSummary(null) : setSummaryAsking(true))}
              disabled={summaryBusy}
              className="shrink-0 rounded-xl bg-[#a0522d] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#8b4513] disabled:opacity-40">
              {summaryBusy ? "Working…" : summary ? "Hide summary" : "Show summary"}
            </button>
          </div>
          {summary && (() => {
            const t = summaryTotals(summary);
            // Averaged, not totalled. Nobody wants the sum of 84 ages.
            const ages = summary.map(r => r.age).filter((v): v is number => v !== null);
            const svc = summary.map(r => r.serviceMonths).filter((v): v is number => v !== null);
            const avgAge = ages.length
              ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : null;
            const avgService = svc.length
              ? serviceLabel(Math.round(svc.reduce((a, b) => a + b, 0) / svc.length)) : "—";
            const cols: [string, (r: SummaryRow) => number, number, boolean][] = [
              ["Gross", r => r.gross, t.gross, false],
              ["EPF", r => r.epfEe, t.epfEe, true],
              ["SOCSO", r => r.socsoEe, t.socsoEe, true],
              ["EIS", r => r.eisEe, t.eisEe, true],
              ["SKBBK", r => r.skbbk, t.skbbk, true],
              ["PCB", r => r.pcb, t.pcb, false],
              ["EPL", r => r.epl, t.epl, false],
              ["PTPTN", r => r.ptptn, t.ptptn, false],
              ["Net", r => r.net, t.net, false],
            ];
            return (
              <div className="border-t border-stone-100">
                {summaryNote && (
                  <p className="px-4 py-2 text-[11px] text-amber-700 bg-amber-50 border-b border-amber-100">{summaryNote}</p>
                )}
                <div className="max-h-[22rem] overflow-auto">
                  <table className="w-full text-right text-xs tabular-nums">
                    <thead className="sticky top-0 bg-stone-50 text-[10px] uppercase tracking-wider text-stone-500">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold">Employee</th>
                        <th className="px-3 py-2 font-bold">Age</th>
                        <th className="px-3 py-2 font-bold">Service</th>
                        {cols.map(([h]) => <th key={h} className="px-3 py-2 font-bold">{h}</th>)}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {summary.map(r => (
                        <tr key={r.id} className="hover:bg-blue-50/40">
                          <td className="px-3 py-1.5 text-left">
                            <span className="font-semibold text-stone-700">{r.name}</span>
                            <span className="ml-1.5 font-mono text-[10px] text-stone-400">{r.emp_no}</span>
                          </td>
                          <td className="px-3 py-1.5 text-stone-500">
                            {r.age === null ? <span className="text-stone-300">—</span> : r.age}
                          </td>
                          <td className="px-3 py-1.5 text-stone-500 whitespace-nowrap">
                            {r.serviceMonths === null
                              ? <span className="text-stone-300">—</span>
                              : serviceLabel(r.serviceMonths)}
                          </td>
                          {cols.map(([h, pick, , pct]) => (
                            <td key={h} className={`px-3 py-1.5 ${h === "Net" ? "font-semibold text-stone-800" : "text-stone-600"}`}>
                              {pick(r) === 0
                                ? <span className="text-stone-300">—</span>
                                : <>
                                    {formatCurrency(pick(r))}
                                    {pct && (
                                      <span className="block text-[10px] font-normal text-stone-400">
                                        {pctLabel(pick(r), r.gross)}
                                      </span>
                                    )}
                                  </>}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="sticky bottom-0 bg-stone-100 font-bold text-stone-800">
                      <tr>
                        <td className="px-3 py-2 text-left">Total · {t.people}</td>
                        <td className="px-3 py-2 font-normal text-stone-500">{avgAge ?? "—"}</td>
                        <td className="px-3 py-2 font-normal text-stone-500 whitespace-nowrap">{avgService}</td>
                        {cols.map(([h, , total, pct]) => (
                          <td key={h} className="px-3 py-2">
                            {formatCurrency(total)}
                            {pct && (
                              <span className="block text-[10px] font-normal text-stone-500">
                                {pctLabel(total, t.gross)}
                              </span>
                            )}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <p className="px-4 py-2.5 text-[11px] leading-relaxed text-stone-400 border-t border-stone-100">
                  The employer pays {formatCurrency(t.employerCost)} a month for these{" "}
                  {t.people} — gross plus EPF {formatCurrency(t.epfEr)}, SOCSO{" "}
                  {formatCurrency(t.socsoEr)} and EIS {formatCurrency(t.eisEr)} on its own side.
                  {" "}These are standing figures, not a payroll run: unpaid leave, adjustments
                  and a part month for anybody joining or leaving are keyed on the run itself.
                </p>
              </div>
            );
          })()}
        </div>
      )}

      {loading ? (
        <div className="text-center py-16 text-stone-400 text-sm">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-stone-400 text-sm">
          {search ? `No employees match "${search}"`
            : missingOnly ? "No employees with missing details — all records complete."
            : tags.length || anyRange ? "Nobody matches all of these filters."
            : "No employees yet."}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-stone-400">
            {filtered.length} employee{filtered.length !== 1 ? "s" : ""}
            {pageCount > 1 && <> · showing {pageStart + 1}–{Math.min(pageStart + PER_PAGE, filtered.length)}</>}
          </p>
          {paged.map(e => (
            <div key={e.id} className="flex flex-col">
              <Link href={`/payroll/${e.id}`}
                className="flex items-center gap-3 px-4 py-3 bg-white border border-stone-200 rounded-xl hover:shadow-sm hover:border-[#4a6da7]/40 transition-all">
                <div className="shrink-0 w-9 h-9 rounded-full bg-[#4a6da7]/10 text-[#4a6da7] flex items-center justify-center">
                  {e.posting_type === "CHURCH" ? <Church size={16} /> : <Building2 size={16} />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-stone-800 truncate">{e.full_name}</span>
                    <span className="text-[10px] font-mono text-stone-400">{e.emp_no}</span>
                    {e.is_pastor && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 font-medium">Pastor</span>}
                    {e.employment_type === "CONTRACT" && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 font-medium">Contract</span>}
                    {e.is_orang_asli && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-teal-100 text-teal-700 font-medium">Orang Asli</span>}
                    {e.skbbk_opted_out && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-stone-200 text-stone-600 font-medium">No SKBBK</span>}
                    {/* The date, not just the word. Amber while the day is
                        still ahead -- that person is on this month's payroll
                        and the badge should not read like an exit. */}
                    {leavingNote(e) && (
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium flex items-center gap-0.5 ${
                        stillOnStrength(e) ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-600"}`}>
                        <UserX size={9} /> {leavingNote(e)}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-stone-400 mt-0.5 truncate">{e.designation || "—"} · {postingLabel(e)}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold text-stone-700">{formatCurrency(salaryByEmp[e.id] ?? 0)}</div>
                  <div className="text-[10px] text-stone-400">gross / month</div>
                </div>
                {canEdit && (
                  <button onClick={ev => { ev.preventDefault(); ev.stopPropagation(); setModalEmp(e); setShowModal(true); }}
                    title="Edit employee" className="shrink-0 p-1.5 rounded-lg text-stone-400 hover:text-[#4a6da7] hover:bg-stone-100 transition-colors">
                    <Pencil size={14} />
                  </button>
                )}
                {canEdit && (
                  <button
                    onClick={ev => { ev.preventDefault(); ev.stopPropagation(); setDeletingId(deletingId === e.id ? null : e.id); }}
                    title="Delete employee"
                    className="shrink-0 p-1.5 rounded-lg text-stone-400 hover:text-red-500 hover:bg-red-50 transition-colors">
                    <Trash2 size={14} />
                  </button>
                )}
                <ChevronRight size={15} className="text-stone-300 shrink-0" />
              </Link>
              {/* Inline delete confirm */}
              {canEdit && deletingId === e.id && (
                <div className="flex items-center gap-2 px-4 py-2 bg-red-50 border border-red-200 border-t-0 rounded-b-xl -mt-1">
                  <span className="text-sm text-red-700 font-medium flex-1">Delete {e.full_name} and all their payroll records?</span>
                  <button onClick={() => deleteEmployee(e.id)}
                    className="px-3 py-1 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700">
                    Yes, Delete
                  </button>
                  <button onClick={() => setDeletingId(null)}
                    className="px-3 py-1 border border-stone-200 text-stone-600 rounded-lg text-sm font-medium hover:bg-stone-50">
                    No
                  </button>
                </div>
              )}
            </div>
          ))}

          {pageCount > 1 && (
            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50 disabled:opacity-40 disabled:hover:bg-white">
                ← Previous
              </button>
              <div className="flex items-center gap-1">
                {Array.from({ length: pageCount }, (_, i) => i + 1).map(n => (
                  <button key={n} onClick={() => setPage(n)}
                    className={`h-8 min-w-8 rounded-lg px-2 text-sm font-semibold transition-colors ${
                      n === currentPage
                        ? "bg-[#4a6da7] text-white"
                        : "border border-stone-200 bg-white text-stone-600 hover:bg-stone-50"}`}>
                    {n}
                  </button>
                ))}
              </div>
              <button
                onClick={() => setPage(p => Math.min(pageCount, p + 1))}
                disabled={currentPage === pageCount}
                className="rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50 disabled:opacity-40 disabled:hover:bg-white">
                Next →
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Checklist + quick access ── */}
      <div className="grid lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 bg-white border border-stone-200 rounded-2xl px-4 py-4">
          <p className="text-sm font-bold text-stone-800 mb-3">{allGood ? "Everything is up to date" : "This month at a glance"}</p>
          <div className="space-y-2.5">
            {/* Current month payroll */}
            <div className="flex items-start gap-2.5">
              {currentDone
                ? <CheckCircle2 size={16} className="text-green-500 mt-0.5 shrink-0" />
                : <AlertTriangle size={16} className="text-amber-500 mt-0.5 shrink-0" />}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-stone-700">
                  {currentDone
                    ? `${periodLabel(curYear, curMonth)} payroll completed`
                    : currentRun
                    ? `${periodLabel(curYear, curMonth)} payroll is still in draft`
                    : `${periodLabel(curYear, curMonth)} payroll not started`}
                </p>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  {currentDone ? "Vouchers generated — payslips can be sent from the run page."
                    : currentRun ? "Review the figures and finalize the run."
                    : "Create the run from Payroll Runs when ready."}
                </p>
              </div>
              {!currentDone && (
                <Link href={currentRun ? `/payroll/runs/${currentRun.id}` : "/payroll/runs"}
                  className="shrink-0 text-xs font-semibold text-[#4a6da7] hover:text-[#3d5c8f] transition-colors">
                  {currentRun ? "Open run" : "Start"}
                </Link>
              )}
            </div>
            {/* Employee records */}
            <div className="flex items-start gap-2.5">
              {missingList.length === 0
                ? <CheckCircle2 size={16} className="text-green-500 mt-0.5 shrink-0" />
                : <AlertTriangle size={16} className="text-red-500 mt-0.5 shrink-0" />}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-stone-700">
                  {missingList.length === 0 ? "Employee records checked" : `${missingList.length} employee${missingList.length > 1 ? "s" : ""} missing statutory or bank details`}
                </p>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  {missingList.length === 0 ? "All required IC, EPF and bank details are on file." : "IC, EPF number or bank account is incomplete."}
                </p>
              </div>
              {missingList.length > 0 && (
                <button onClick={() => { setMissingOnly(true); setShowStatus("ACTIVE"); setTags([]); }}
                  className="shrink-0 text-xs font-semibold text-[#4a6da7] hover:text-[#3d5c8f] transition-colors">
                  Show
                </button>
              )}
            </div>
            {/* Next payroll */}
            <div className="flex items-start gap-2.5">
              <CalendarClock size={16} className="text-stone-400 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-stone-700">Next payroll — {periodLabel(nextYear, nextMonth)}</p>
                <p className="text-[11px] text-stone-400 mt-0.5">Prepare from the 18th of the month.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Quick access */}
        <div className="bg-white border border-stone-200 rounded-2xl px-4 py-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-stone-400 mb-2.5">Quick access</p>
          <div className="space-y-1">
            {[
              { href: "/payroll/runs", label: currentDone ? "Payroll runs" : `Run ${periodLabel(curYear, curMonth)} payroll`, sub: "Review deductions and net pay" },
              { href: "/payroll/loans", label: "Employee loans", sub: "Applications and repayments" },
              { href: "/payroll/rates", label: "Statutory rates", sub: "EPF, SOCSO, EIS tables" },
              { href: "/payroll/audit", label: "Audit trail", sub: "Who changed what, and when" },
            ].map(l => (
              <Link key={l.href} href={l.href}
                className="flex items-center gap-2 px-2 py-1.5 -mx-2 rounded-lg hover:bg-blue-50/50 transition-colors group">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-[#4a6da7]">{l.label}</p>
                  <p className="text-[11px] text-stone-400">{l.sub}</p>
                </div>
                <ArrowRight size={13} className="text-stone-300 group-hover:text-[#4a6da7] shrink-0 transition-colors" />
              </Link>
            ))}
          </div>
        </div>
      </div>

      {showModal && user && (
        <EmployeeModal user={user} existing={modalEmp}
          departments={[...new Set(employees.map(e => e.department).filter(Boolean))].sort()}
          onClose={() => setShowModal(false)}
          onSaved={() => { setShowModal(false); loadEmployees(); }} />
      )}

      {sheetList && (
        <YearlySheetsModal employees={sheetList}
          filterNote={sheetList.length === employees.length ? null
            : [tags.length ? tags.join(", ").toLowerCase() : null, ...describeFilter(filter)]
                .filter(Boolean).join(" · ") || "as filtered"}
          onClose={() => setSheetList(null)} />
      )}

      {summaryAsking && (
        <SummaryFilterDialog choices={summaryChoices} busy={summaryBusy}
          onChoose={key => {
            setSummaryAsking(false);
            const people = key === ALL
              ? sorted
              : sorted.filter(e => matchesTags(e, factsFor(e), [key]));
            buildSummary(people);
          }}
          onClose={() => setSummaryAsking(false)} />
      )}
    </div>
  );
}
