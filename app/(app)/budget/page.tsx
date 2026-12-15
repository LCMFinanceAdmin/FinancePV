"use client";
import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/utils";
import {
  Plus, Pencil, Trash2, X as XIcon, Printer, Copy,
  Clock, CheckCircle, XCircle, AlertCircle, Paperclip,
} from "lucide-react";
import {
  budgetReportHtml, bucketForMonth, PERIOD_LABELS,
  type BudgetPeriod, type ReportLine,
} from "@/components/budget/budget-report-html";
import { sameBudgetLine, SPENT_STATUSES, IN_FLIGHT_STATUSES } from "@/lib/budget-line";
import { ResolutionPicker } from "@/components/exco/resolution-picker";
import {
  canApproveBudgetLineRequest,
  canManageBudgetControl,
  isFinanceBudgetUser,
  visibleBudgetMinistries,
} from "@/lib/budget-access";

const MINISTRIES = [
  "Mission", "Social Concern", "Education", "Stewardship", "Orang Asli",
  "Property", "Head Quarters (HQ)", "Reconcile", "Trustees",
  "Sisters and Women Fellowship (SWF)", "Young Adults & Youth (YAY)",
];

const FINANCE_ADMIN_ROLES = ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"];

// ── Statement presentation ──────────────────────────────────────────────────

const stmtLabel = "mb-1 block text-[11px] font-semibold text-stone-600";

const stmtInput =
  "w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-[13px] outline-none focus:border-[#2f5b9c]";

const stmtTh =
  "px-3 py-1.5 text-right text-[10px] font-semibold uppercase tracking-[0.09em] text-[#4a6483]";

/**
 * Income first, then expenditure — the order a set of accounts is read in, and
 * the reason the table no longer needs a "Type" column saying the same thing
 * on every row.
 */
const SECTIONS: { key: "income" | "expense"; label: string }[] = [
  { key: "income", label: "Income" },
  { key: "expense", label: "Expenditure" },
];

/**
 * A figure in a column of figures: grouped digits, two decimals, and a dash
 * for nil. No currency prefix — it is named once in the caption, which is what
 * lets the columns stay narrow and the digits stay aligned.
 */
function fig(n: number): string {
  if (!n) return "\u2014";
  return n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Colour is reserved for the two states worth interrupting someone about.
 * A healthy balance stays in the ordinary ink: colouring every row green
 * costs the red rows the attention they are there to get.
 */
function toneOf(c?: "red" | "yellow" | "green"): string {
  return c === "red" ? "text-red-600" : c === "yellow" ? "text-amber-600" : "text-stone-800";
}

interface BudgetItem {
  id: string;
  ministry: string;
  project_name: string;
  project_type: "expense" | "income";
  description: string;
  estimated_income: number;
  estimated_expenses: number;
  contributions_received: number;
  contributions_expected: number;
  special_notes: string;
  document_url: string | null;
  document_name: string | null;
  year?: number;
  parent_id?: string | null;   // set on a sub-project / sub-item
  proposal_id?: string | null; // set while awaiting the Treasurer
  spent?: number;         // APPROVED + PAID PVs
  pending?: number;       // in-flight PVs (PENDING_HEAD → PENDING_SIGNATORY)
  pendingCount?: number;  // number of in-flight PVs
  balance?: number;       // budget - spent (current; does not deduct pending)
  availableBalance?: number; // budget - spent - pending (conservative)
  color?: "red" | "yellow" | "green";
  availableColor?: "red" | "yellow" | "green";
}

interface BudgetProposal {
  id: string;
  ministry: string;
  year: number;
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
  notes: string | null;
  created_by: string;
  created_at: string;
  submitted_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  /** The EXCO meeting that approved it — see migration 244. */
  resolution_ref: string | null;
  resolution_date: string | null;
  /**
   * What the EXCO votes this ministry for the year — see migration 251.
   *
   * This is the approved figure. The lines below are the outline of what it is
   * for, and may add up to less: the EXCO approves the allocation, not each
   * project. Null for a ministry budgeted before the allocation existed, and
   * then the lines are added up to stand in for one.
   */
  allocation: number | null;
}

interface ChangeRequest {
  id: string;
  ministry: string;
  budget_item_id: string | null;
  change_type: "add" | "edit" | "delete";
  proposed_data: Record<string, unknown>;
  requested_by: string;
  requested_at: string;
  status: "pending" | "approved" | "rejected";
  approved_by: string | null;
  approved_at: string | null;
  rejected_by: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
}

/** A line from a year already on record, as read back to be offered again. */
interface EarlierLine {
  year: number;
  project_name: string;
  project_type: "expense" | "income" | null;
  description: string | null;
  estimated_income: number | null;
  estimated_expenses: number | null;
  special_notes: string | null;
}

/**
 * One suggested line, while it is still being decided on.
 *
 * Held as its own editable shape rather than as a budget_items row: the figure
 * is text so a half-typed number does not keep re-rendering, and `include` is
 * what makes this a suggestion rather than a copy.
 */
interface CarryRow {
  key: string;
  include: boolean;
  project_name: string;
  project_type: "expense" | "income";
  amount: string;
  description: string;
  special_notes: string;
  /** Already in the target year under this name — ticking it would make two. */
  already: boolean;
}

interface BudgetLineBreakdownRow {
  key: string;
  label: string;
  amount: string;
}

interface StagedBudgetAttachment {
  storage_path: string;
  file_name: string;
  mime_type: string;
  preview_url: string;
}

interface ControlCentreSummary {
  ministry: string;
  allocation: number;
  planned: number;
  pendingRequests: number;
  overBy: number;
}

const emptyForm = {
  project_name: "",
  project_type: "expense" as "expense" | "income",
  description: "",
  estimated_income: 0,
  estimated_expenses: 0,
  contributions_received: 0,
  contributions_expected: 0,
  special_notes: "",
  document_url: "",
  document_name: "",
};

export default function BudgetPage() {
  return (
    <Suspense>
      <BudgetInner />
    </Suspense>
  );
}

function BudgetInner() {
  const supabase = createClient();
  const searchParams = useSearchParams();
  const queryMinistry = searchParams.get("ministry") ?? "";

  const [userRole, setUserRole] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [userMinistries, setUserMinistries] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedMinistry, setSelectedMinistry] = useState("");
  const [budgetItems, setBudgetItems] = useState<BudgetItem[]>([]);
  const [changeRequests, setChangeRequests] = useState<ChangeRequest[]>([]);
  const [controlSummary, setControlSummary] = useState<ControlCentreSummary[]>([]);

  const [toast, setToast] = useState({ msg: "", ok: true });
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BudgetItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Budgets are year-scoped: the current year is live, next year is where a
  // proposal is drafted, and earlier years stay readable for comparison.
  const CURRENT_YEAR = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(CURRENT_YEAR);
  /**
   * Which years can be opened at all.
   *
   * Two ahead, because a budget is often sketched a year before it is tabled,
   * and five back, because what a ministry was given in 2022 is the argument
   * for what it is given in 2027 and there was nowhere to put it.
   *
   * Filling in a past year is safe: the spending gate reads the voucher's own
   * year (migration 251), so keying in 2023 now cannot change what is
   * approvable today.
   */
  const BUDGET_YEARS = [
    CURRENT_YEAR + 2, CURRENT_YEAR + 1, CURRENT_YEAR,
    CURRENT_YEAR - 1, CURRENT_YEAR - 2, CURRENT_YEAR - 3,
    CURRENT_YEAR - 4, CURRENT_YEAR - 5,
  ];
  const [reportPeriod, setReportPeriod] = useState<BudgetPeriod>("QUARTERLY");
  const [buildingReport, setBuildingReport] = useState(false);

  // Item modal
  const [itemModal, setItemModal] = useState<{ mode: "add" | "edit"; item?: BudgetItem } | null>(null);
  const [itemForm, setItemForm] = useState(emptyForm);
  const [lineBreakdown, setLineBreakdown] = useState<BudgetLineBreakdownRow[]>([]);
  const [requestClientId, setRequestClientId] = useState("");
  const [requestAttachments, setRequestAttachments] = useState<StagedBudgetAttachment[]>([]);

  // Review modal
  const [reviewModal, setReviewModal] = useState<ChangeRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Budget proposals: the EXCO drafts a year, submits it as one package, and
  // the Treasurer approves it at the EXCO meeting.
  const [proposal, setProposal] = useState<BudgetProposal | null>(null);
  const [pendingProposals, setPendingProposals] = useState<BudgetProposal[]>([]);
  const [proposalBusy, setProposalBusy] = useState(false);
  const [copying, setCopying] = useState(false);
  // Starting a year from one already on record. The pool is every earlier year
  // at once so the source can be changed without another round trip.
  const [carryOpen, setCarryOpen] = useState(false);
  const [carrySource, setCarrySource] = useState(0);
  const [carryYears, setCarryYears] = useState<number[]>([]);
  const [carryPool, setCarryPool] = useState<EarlierLine[]>([]);
  const [carryRows, setCarryRows] = useState<CarryRow[]>([]);
  // Adjusting one figure without opening the whole form — the common edit by
  // far when a budget is being worked through line by line.
  const [quickEdit, setQuickEdit] = useState<{ id: string; value: string } | null>(null);
  const [decisionModal, setDecisionModal] = useState<"APPROVE" | "REJECT" | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  // The EXCO resolution the decision was taken under. It was two typed boxes,
  // so three spellings of one meeting were three meetings as far as the app was
  // concerned and nothing stopped a reference to a sitting that never happened.
  // It is now a pointer into the register (migration 265), and the decision
  // functions refuse an id that is not in it. The citation is carried alongside
  // only so a toast and a notification can say it out loud.
  const [resolutionId, setResolutionId] = useState<string | null>(null);
  const [resolutionCite, setResolutionCite] = useState("");
  // The allocation, while the budget is still being drafted. Held as text so a
  // half-typed figure doesn't keep re-rendering as a number.
  const [allocationInput, setAllocationInput] = useState("");
  const [allocationBusy, setAllocationBusy] = useState(false);

  // Derived permissions
  const isFinanceAdmin = isFinanceBudgetUser(userRole);
  const canDirectEdit = isFinanceAdmin;
  /**
   * May this person write the lines, or must they ask?
   *
   * Finance writes anywhere. A ministry writes the lines of its own budget
   * while that budget is still a draft — which is migration 248, and what the
   * database has enforced since: "a ministry proposes its own budget and asks
   * for its own changes; that is theirs". This page had not caught up, so an
   * EXCO member drafting next year still had every line of their own proposal
   * routed through a change request for Finance to apply, which is neither
   * what the policy says nor a decision anybody made.
   *
   * It stops exactly where the policy stops. Once the EXCO has approved a
   * budget the lines are live and changing one is a request somebody decides;
   * a submitted proposal is frozen while the meeting considers it; and another
   * ministry's budget is never yours.
   */
  const ownsSelectedMinistry = userMinistries.includes(selectedMinistry);
  const draftingOwnBudget =
    selectedYear > CURRENT_YEAR
    && ownsSelectedMinistry
    && (!proposal || proposal.status === "DRAFT" || proposal.status === "REJECTED");
  // Direct editing is only for a future-year proposal while it is a draft.
  // A live line is always a Treasurer request — including one raised by
  // Finance — so the approval trail cannot be bypassed by a different button.
  const canWriteLines = selectedYear > CURRENT_YEAR
    && (isFinanceAdmin || draftingOwnBudget)
    && (!proposal || proposal.status === "DRAFT" || proposal.status === "REJECTED");
  const canApproveRequests = canApproveBudgetLineRequest(userRole);
  // The Administrator sees every ministry's budget and the papers filed with
  // it. They edit nothing — canDirectEdit and canApproveRequests both exclude
  // them — so this is sight of the whole picture, which is what oversight is.
  const visibleMinistries = visibleBudgetMinistries(userRole, userMinistries, MINISTRIES);
  // The Treasurer approves the budget at the EXCO meeting; Finance can act too
  // so a budget is never stuck if the Treasurer is unavailable.
  const canDecideProposal = userRole === "TREASURER" || isFinanceAdmin;
  // A submitted budget is locked while it sits with the Treasurer.
  const proposalLocked = proposal?.status === "SUBMITTED";

  function showToast(msg: string, ok = true) {
    setToast({ msg, ok });
    setTimeout(() => setToast({ msg: "", ok: true }), 3500);
  }

  async function load() {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserEmail(user.email ?? "");

      const { data: profile } = await supabase
        .from("user_roles")
        .select("role, ministries")
        .eq("email", user.email)
        .maybeSingle();

      const role = profile?.role ?? "STAFF";
      const ministries: string[] = profile?.ministries ?? [];
      setUserRole(role);
      setUserMinistries(ministries);

      const visible = visibleBudgetMinistries(role, ministries, MINISTRIES);
      // Honor ?ministry= query param if it's in the visible list, otherwise pick first
      if (queryMinistry && visible.includes(queryMinistry)) {
        setSelectedMinistry(queryMinistry);
      } else if (visible.length > 0) {
        setSelectedMinistry(visible[0]);
      }
    } finally {
      setLoading(false);
    }
  }

  async function loadBudgetData(ministry: string, year: number = selectedYear) {


    // Is this ministry/year still a proposal? If so its lines live under the
    // proposal rather than as approved budget, and that's what to show.
    const { data: prop } = await supabase.from("budget_proposals")
      .select("*").eq("ministry", ministry).eq("year", year).maybeSingle();
    const activeProposal = prop && prop.status !== "APPROVED" ? (prop as BudgetProposal) : null;
    setProposal((prop as BudgetProposal) ?? null);

    const itemsQuery = supabase.from("budget_items").select("*")
      .eq("ministry", ministry).eq("year", year).order("project_name");

    const [{ data: items }, { data: allPvs }, { data: requests }, { data: awaiting }] = await Promise.all([
      activeProposal
        ? itemsQuery.eq("proposal_id", activeProposal.id)
        : itemsQuery.is("proposal_id", null),
      supabase.from("pvs").select("project, amount, status, date, submitted_at")
        .eq("ministry", ministry)
        .not("status", "in", `(${["CANCELLED", "REJECTED", "REJECTED_HEAD"].map(s => `"${s}"`).join(",")})`),
      supabase.from("budget_change_requests").select("*").eq("ministry", ministry).order("requested_at", { ascending: false }),
      // Every ministry's submitted budgets, so the Treasurer can find them
      // without hunting ministry by ministry.
      supabase.from("budget_proposals").select("*").eq("status", "SUBMITTED").order("submitted_at"),
    ]);

    setPendingProposals((awaiting ?? []) as BudgetProposal[]);

    // Totalled per budget line through the shared comparison, so this table and
    // the report below cannot disagree about which line a voucher landed on.
    // They did: this keyed a map on the raw project string while the report
    // trimmed and lowercased, and a voucher typed with a trailing space counted
    // in one and not the other.
    const vouchers = (allPvs ?? []) as { project: string; amount: number; status: string }[];
    const totalFor = (lineName: string) => {
      let spent = 0, pending = 0, pendingCount = 0;
      for (const pv of vouchers) {
        if (!sameBudgetLine(pv.project, lineName)) continue;
        if (SPENT_STATUSES.includes(pv.status as typeof SPENT_STATUSES[number])) {
          spent += pv.amount || 0;
        } else if (IN_FLIGHT_STATUSES.includes(pv.status as typeof IN_FLIGHT_STATUSES[number])) {
          pending += pv.amount || 0;
          pendingCount += 1;
        }
      }
      return { spent, pending, pendingCount };
    };

    function colorFor(v: number): "red" | "yellow" | "green" {
      if (v < 0) return "red";
      if (v <= 200) return "yellow";
      return "green";
    }

    const withSpending: BudgetItem[] = (items ?? []).map((item: BudgetItem) => {
      const { spent, pending, pendingCount } = totalFor(item.project_name);
      const budget           = (item.estimated_income || 0) + (item.estimated_expenses || 0);
      const balance          = budget - spent;
      const availableBalance = budget - spent - pending;
      return { ...item, spent, pending, pendingCount, balance, availableBalance, color: colorFor(balance), availableColor: colorFor(availableBalance) };
    });

    setBudgetItems(withSpending);
    setChangeRequests((requests ?? []) as ChangeRequest[]);
  }

  async function loadControlCentre(year: number) {
    if (!canManageBudgetControl(userRole)) { setControlSummary([]); return; }
    const [{ data: proposals }, { data: lines }, { data: requests }] = await Promise.all([
      supabase.from("budget_proposals").select("ministry,allocation,status,decided_at")
        .eq("year", year).eq("status", "APPROVED"),
      supabase.from("budget_items").select("ministry,estimated_income,estimated_expenses")
        .eq("year", year).is("proposal_id", null),
      supabase.from("budget_change_requests").select("ministry,over_allocation_by")
        .eq("budget_year", year).eq("status", "pending"),
    ]);

    const byMinistry = new Map(MINISTRIES.map(ministry => [ministry, {
      ministry, allocation: 0, planned: 0, pendingRequests: 0, overBy: 0,
    }]));
    for (const line of lines ?? []) {
      const row = byMinistry.get(line.ministry);
      if (row) row.planned += Number(line.estimated_income || 0) + Number(line.estimated_expenses || 0);
    }
    for (const proposalRow of proposals ?? []) {
      const row = byMinistry.get(proposalRow.ministry);
      if (row && proposalRow.allocation != null) row.allocation = Number(proposalRow.allocation);
    }
    for (const request of requests ?? []) {
      const row = byMinistry.get(request.ministry);
      if (row) {
        row.pendingRequests += 1;
        row.overBy += Number(request.over_allocation_by || 0);
      }
    }
    setControlSummary([...byMinistry.values()].filter(row => row.allocation || row.planned || row.pendingRequests));
  }

  useEffect(() => { load(); }, []);
  useEffect(() => { if (selectedMinistry) loadBudgetData(selectedMinistry, selectedYear); }, [selectedMinistry, selectedYear]);
  useEffect(() => { if (userRole) loadControlCentre(selectedYear); }, [userRole, selectedYear]);

  function openAddModal() {
    setItemForm({ ...emptyForm });
    setLineBreakdown([{ key: crypto.randomUUID(), label: "", amount: "" }]);
    setRequestClientId(crypto.randomUUID());
    setRequestAttachments([]);
    setItemModal({ mode: "add" });
  }

  function openEditModal(item: BudgetItem) {
    setItemForm({
      project_name: item.project_name,
      project_type: item.project_type ?? "expense",
      description: item.description ?? "",
      estimated_income: item.estimated_income ?? 0,
      estimated_expenses: item.estimated_expenses ?? 0,
      contributions_received: item.contributions_received ?? 0,
      contributions_expected: item.contributions_expected ?? 0,
      special_notes: item.special_notes ?? "",
      document_url: item.document_url ?? "",
      document_name: item.document_name ?? "",
    });
    setLineBreakdown([]);
    setRequestClientId("");
    setRequestAttachments([]);
    setItemModal({ mode: "edit", item });
  }

  async function uploadDoc(file: File) {
    setUploadingDoc(true);
    try {
      // A live-line request stores evidence privately with the request, rather
      // than exposing it through the historic public `signatures` bucket.
      if (!canWriteLines && itemModal?.mode === "add") {
        const { data: { user } } = await supabase.auth.getUser();
        const clientId = requestClientId || crypto.randomUUID();
        if (!requestClientId) setRequestClientId(clientId);
        if (!user) { showToast("Sign in again before uploading a document", false); return; }
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${user.id}/${clientId}/${Date.now()}-${safeName}`;
        const { error } = await supabase.storage.from("budget-request-attachments")
          .upload(path, file, { upsert: false, contentType: file.type || undefined });
        if (error) { showToast("Upload failed: " + error.message, false); return; }
        setRequestAttachments(current => [...current, {
          storage_path: path,
          file_name: file.name,
          mime_type: file.type,
          preview_url: URL.createObjectURL(file),
        }]);
        showToast("Attachment added to this Treasurer request");
        return;
      }
      const path = `budget-docs/${Date.now()}-${file.name}`;
      const { error } = await supabase.storage.from("signatures").upload(path, file, { upsert: true });
      if (error) { showToast("Upload failed: " + error.message, false); return; }
      const { data: { publicUrl } } = supabase.storage.from("signatures").getPublicUrl(path);
      setItemForm(f => ({ ...f, document_url: publicUrl, document_name: file.name }));
      showToast("Document uploaded");
    } finally {
      setUploadingDoc(false);
    }
  }

  function addBreakdownRow() {
    setLineBreakdown(rows => [...rows, { key: crypto.randomUUID(), label: "", amount: "" }]);
  }

  function patchBreakdownRow(key: string, patch: Partial<BudgetLineBreakdownRow>) {
    setLineBreakdown(rows => rows.map(row => row.key === key ? { ...row, ...patch } : row));
  }

  // ── Starting a year from one already on record ───────────────────────────
  //
  // A budget is mostly the previous budget with different numbers, and retyping
  // a dozen lines is where blank years and typos come from. What stood here
  // copied every line of last year straight in, which meant the first thing
  // anybody did afterwards was hunt down and delete the half that had finished
  // — and it could only see the year immediately before, so a ministry drafting
  // 2028 with nothing yet in 2027 was told it had never had a budget.
  //
  // The earlier year now arrives as a proposal to the person reading: every
  // line listed, ticked or not, its figure ready to be changed, and a row for
  // what is new. Nothing is written until the list is accepted.

  /** Turn one year's lines into suggestions, measured against what is already here. */
  function rowsFromYear(year: number, pool: EarlierLine[]): CarryRow[] {
    return pool
      .filter(r => r.year === year)
      .map((r, i) => {
        // The same comparison the vouchers use, so "Vietnam  5" and "Vietnam 5"
        // are not offered as two different lines.
        const already = budgetItems.some(b => sameBudgetLine(b.project_name, r.project_name));
        return {
          key: `${year}-${i}`,
          include: !already,
          project_name: r.project_name ?? "",
          project_type: (r.project_type === "income" ? "income" : "expense") as "income" | "expense",
          amount: String((r.estimated_income || 0) + (r.estimated_expenses || 0)),
          description: r.description ?? "",
          special_notes: r.special_notes ?? "",
          already,
        };
      });
  }

  async function openCarryForward() {
    setCopying(true);
    try {
      // Every earlier year at once, so the source can be changed in the panel
      // without going back to the database, and so a gap in last year does not
      // read as "this ministry has never had a budget".
      const { data, error } = await supabase
        .from("budget_items")
        .select("year, project_name, project_type, description, estimated_income, estimated_expenses, special_notes")
        .eq("ministry", selectedMinistry)
        .lt("year", selectedYear)
        .is("proposal_id", null)
        .order("project_name");
      if (error) { showToast("Couldn't read the earlier years: " + error.message, false); return; }

      const pool = (data ?? []) as EarlierLine[];
      const years = [...new Set(pool.map(r => r.year))].sort((a, b) => b - a);
      if (years.length === 0) {
        showToast(`${selectedMinistry} has no approved budget on record before ${selectedYear}`, false);
        return;
      }
      setCarryPool(pool);
      setCarryYears(years);
      setCarrySource(years[0]);
      setCarryRows(rowsFromYear(years[0], pool));
      setCarryOpen(true);
    } finally {
      setCopying(false);
    }
  }

  function patchCarryRow(key: string, patch: Partial<CarryRow>) {
    setCarryRows(rows => rows.map(r => (r.key === key ? { ...r, ...patch } : r)));
  }

  /** Room for what is new this year, so the whole budget can be settled in one pass. */
  function addCarryRow() {
    setCarryRows(rows => [...rows, {
      key: `new-${Date.now()}-${rows.length}`,
      include: true, project_name: "", project_type: "expense",
      amount: "", description: "", special_notes: "", already: false,
    }]);
  }

  async function commitCarryForward() {
    const chosen = carryRows.filter(r => r.include && r.project_name.trim());
    if (chosen.length === 0) { showToast("Nothing ticked to carry across", false); return; }
    const bad = chosen.find(r => {
      const v = Number(r.amount || 0);
      return !Number.isFinite(v) || v < 0;
    });
    if (bad) { showToast(`"${bad.project_name}" has no usable amount`, false); return; }

    setCopying(true);
    try {
      const draftId = await ensureDraftProposal();
      const { error } = await supabase.from("budget_items").insert(chosen.map(r => {
        const value = Number(r.amount || 0);
        return {
          ministry: selectedMinistry, year: selectedYear,
          proposal_id: draftId, created_by: userEmail,
          project_name: r.project_name.trim(),
          project_type: r.project_type,
          description: r.description,
          estimated_income:   r.project_type === "income"  ? value : 0,
          estimated_expenses: r.project_type === "expense" ? value : 0,
          special_notes: r.special_notes,
        };
      }));
      if (error) { showToast("Error: " + error.message, false); return; }
      setCarryOpen(false);
      await loadBudgetData(selectedMinistry, selectedYear);
      showToast(`${chosen.length} line${chosen.length === 1 ? "" : "s"} added to ${selectedYear}`);
    } finally {
      setCopying(false);
    }
  }

  /** Save one amount from the table, without opening the form. */
  async function saveQuickAmount(item: BudgetItem, raw: string) {
    const value = Number(raw);
    setQuickEdit(null);
    if (!Number.isFinite(value) || value < 0) { showToast("That is not an amount", false); return; }
    const current = (item.estimated_income || 0) + (item.estimated_expenses || 0);
    if (value === current) return;
    const patch = item.project_type === "income"
      ? { estimated_income: value, estimated_expenses: 0 }
      : { estimated_expenses: value, estimated_income: 0 };
    const { error } = await supabase.from("budget_items")
      .update({ ...patch, updated_at: new Date().toISOString() }).eq("id", item.id);
    if (error) { showToast("Error: " + error.message, false); return; }
    await loadBudgetData(selectedMinistry);
    showToast(value === 0
      ? `${item.project_name} set to zero — nothing can be approved against it`
      : `${item.project_name} updated`);
  }

  async function saveItem() {
    if (!itemForm.project_name.trim()) return;
    const amount = itemForm.project_type === "income" ? itemForm.estimated_income : itemForm.estimated_expenses;
    const completedBreakdown = lineBreakdown
      .map(row => ({ label: row.label.trim(), amount: Number(row.amount || 0) }))
      .filter(row => row.label || row.amount);
    if (completedBreakdown.some(row => !row.label || !Number.isFinite(row.amount) || row.amount < 0)) {
      showToast("Give every breakdown row both a label and a valid amount", false);
      return;
    }
    const breakdownTotal = completedBreakdown.reduce((sum, row) => sum + row.amount, 0);
    if (completedBreakdown.length > 0 && Math.abs(breakdownTotal - amount) > 0.009) {
      showToast(`Breakdown totals ${formatCurrency(breakdownTotal)} but the line amount is ${formatCurrency(amount)}.`, false);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        project_name: itemForm.project_name.trim(),
        project_type: itemForm.project_type,
        description: itemForm.description.trim(),
        estimated_income: itemForm.project_type === "income" ? (itemForm.estimated_income || 0) : 0,
        estimated_expenses: itemForm.project_type === "expense" ? (itemForm.estimated_expenses || 0) : 0,
        contributions_received: itemForm.contributions_received || 0,
        contributions_expected: itemForm.contributions_expected || 0,
        special_notes: itemForm.special_notes,
        document_url: itemForm.document_url || null,
        document_name: itemForm.document_name || null,
        breakdown: completedBreakdown,
        updated_at: new Date().toISOString(),
      };

      if (canWriteLines) {
        if (itemModal?.mode === "edit" && itemModal.item) {
          const { error } = await supabase.from("budget_items").update(payload).eq("id", itemModal.item.id);
          if (error) { showToast("Error: " + error.message, false); return; }
          showToast("Project updated");
        } else {
          // A line for a future year belongs to that year's proposal until the
          // Treasurer approves it; current-year lines are live immediately.
          const draftId = await ensureDraftProposal();
          const { error } = await supabase.from("budget_items").insert({
            ...payload, ministry: selectedMinistry, year: selectedYear,
            proposal_id: draftId, created_by: userEmail,
          });
          if (error) { showToast("Error: " + error.message, false); return; }
          showToast("Project added");
        }
      } else if (itemModal?.mode === "add") {
        // Live budgets are never changed directly. The RPC recomputes the
        // allocation headroom on the server and records the evidence for the
        // Treasurer, so the amount cannot be changed between the warning and
        // the saved request by editing browser state.
        const { data, error } = await supabase.rpc("submit_budget_line_request", {
          p_ministry: selectedMinistry,
          p_year: selectedYear,
          p_payload: payload,
          p_attachments: requestAttachments.map(({ storage_path, file_name, mime_type }) => ({ storage_path, file_name, mime_type })),
          p_client_request_id: requestClientId || crypto.randomUUID(),
        });
        if (error) { showToast("Error submitting request: " + error.message, false); return; }
        const row = Array.isArray(data) ? data[0] : data;
        const requestId = row?.request_id as string | undefined;
        const over = Number(row?.over_allocation_by ?? 0);
        const warn = requestId ? await notifyBoardOfRequest(requestId) : "";
        const impact = over > 0
          ? ` It is RM${over.toLocaleString("en-MY", { minimumFractionDigits: 2 })} over the approved allocation; the Treasurer will see this warning.`
          : "";
        showToast(warn
          ? `Budget-line request saved, but ${warn}.${impact}`
          : `Budget-line request sent to the Treasurer for approval.${impact}`, !warn);
      } else {
        // Existing live line: changes remain a request. The final decision is
        // also Treasurer-only in migration 306.
        const { data: reqRow, error } = await supabase.from("budget_change_requests").insert({
          ministry: selectedMinistry,
          budget_item_id: itemModal?.item?.id ?? null,
          change_type: "edit",
          proposed_data: payload,
          requested_by: userEmail,
          status: "pending",
          budget_year: selectedYear,
          requested_amount: itemForm.project_type === "income" ? itemForm.estimated_income : itemForm.estimated_expenses,
        }).select("id").single();
        if (error) { showToast("Error submitting request: " + error.message, false); return; }
        const warn = reqRow?.id ? await notifyBoardOfRequest(reqRow.id) : "";
        showToast(warn
          ? `Budget-line change saved, but ${warn}.`
          : "Budget-line change sent to the Treasurer for approval", !warn);
      }

      setItemModal(null);
      await loadBudgetData(selectedMinistry);
    } finally {
      setSaving(false);
    }
  }

  /**
   * The draft a new line should attach to. Lines for a future year belong to a
   * proposal rather than being live budget, so the draft is created lazily the
   * first time someone adds one — no empty proposals from just browsing.
   */
  async function ensureDraftProposal(): Promise<string | null> {
    if (selectedYear <= CURRENT_YEAR) return null;          // current/past years are live budget
    if (proposal && proposal.status !== "APPROVED") return proposal.id;
    if (proposal?.status === "APPROVED") return null;       // already approved — edits are live
    const { data, error } = await supabase.from("budget_proposals").insert({
      ministry: selectedMinistry, year: selectedYear,
      status: "DRAFT", created_by: userEmail,
    }).select().single();
    if (error) { showToast("Couldn't start the budget proposal: " + error.message, false); return null; }
    setProposal(data as BudgetProposal);
    return data.id as string;
  }

  /**
   * Record the allocation while the budget is a draft.
   *
   * After the EXCO has approved it the figure is theirs: the database refuses a
   * bare update (migration 251) and it takes a change request carrying the
   * resolution that agreed the new figure.
   */
  async function saveAllocation() {
    if (!proposal) return;
    const typed = allocationInput.trim();
    const value = typed === "" ? null : Number(typed);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      showToast("Give the allocation as a number, or leave it blank.", false);
      return;
    }
    setAllocationBusy(true);
    try {
      const { error } = await supabase.from("budget_proposals")
        .update({ allocation: value }).eq("id", proposal.id);
      if (error) { showToast("Couldn't save the allocation: " + error.message, false); return; }
      setProposal({ ...proposal, allocation: value });
      showToast(value === null
        ? "Allocation cleared — the lines will be added up instead."
        : `Allocation for ${proposal.ministry} set to ${formatCurrency(value)}.`, true);
    } finally {
      setAllocationBusy(false);
    }
  }

  async function submitProposal() {
    if (!proposal) return;
    if (budgetItems.length === 0) {
      showToast("Add at least one budget line before submitting", false);
      return;
    }
    setProposalBusy(true);
    try {
      const { error } = await supabase.from("budget_proposals").update({
        status: "SUBMITTED", submitted_at: new Date().toISOString(),
      }).eq("id", proposal.id);
      if (error) { showToast("Error: " + error.message, false); return; }

      // Tell the people who decide it, not everyone.
      const { data: approvers } = await supabase.from("user_roles").select("email")
        .in("role", ["TREASURER", "FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"]);
      if (approvers?.length) {
        const now = new Date().toISOString();
        await supabase.from("notifications").insert(approvers.map((a: { email: string }) => ({
          recipient_email: a.email,
          type: "BUDGET_PROPOSAL",
          pv_no: `${selectedMinistry} ${selectedYear}`,
          message: `${selectedMinistry} submitted its ${selectedYear} budget proposal (${formatCurrency(totalBudget)}) for approval at the EXCO meeting.`,
          read: false, created_at: now,
        })));
      }
      showToast(`${selectedYear} budget submitted for Treasurer approval`);
      await loadBudgetData(selectedMinistry, selectedYear);
    } finally {
      setProposalBusy(false);
    }
  }

  async function decideProposal(decision: "APPROVE" | "REJECT") {
    if (!proposal) return;
    setProposalBusy(true);
    try {
      if (decision === "APPROVE") {
        if (!resolutionId) {
          showToast("Cite the EXCO resolution that decided this", false);
          return;
        }
        // A DB function so the lines go live in the same transaction as the
        // status change — otherwise a failure between the two would leave the
        // year either double-budgeted or empty. It checks the caller and the
        // resolution for itself: this form is a convenience, not the control.
        const { error } = await supabase.rpc("approve_budget_proposal", {
          proposal: proposal.id,
          decided_by_email: userEmail,
          p_resolution: resolutionId,
          note: decisionNote || null,
        });
        if (error) { showToast("Error: " + error.message, false); return; }
        showToast(`${selectedMinistry} ${selectedYear} budget approved — now live`);
      } else {
        if (!decisionNote.trim()) { showToast("Give a reason so the EXCO can revise it", false); return; }
        if (!resolutionId) {
          showToast("Cite the EXCO resolution that decided this", false);
          return;
        }
        const { error } = await supabase.rpc("reject_budget_proposal", {
          proposal: proposal.id,
          decided_by_email: userEmail,
          p_resolution: resolutionId,
          note: decisionNote.trim(),
        });
        if (error) { showToast("Error: " + error.message, false); return; }
        showToast("Sent back to the EXCO for revision");
      }

      await supabase.from("notifications").insert({
        recipient_email: proposal.created_by,
        type: "BUDGET_PROPOSAL",
        pv_no: `${selectedMinistry} ${selectedYear}`,
        message: decision === "APPROVE"
          ? `Your ${selectedYear} budget for ${selectedMinistry} was approved${decisionNote ? `: ${decisionNote}` : ""}.`
          : `Your ${selectedYear} budget for ${selectedMinistry} was sent back for revision: ${decisionNote.trim()}`,
        read: false, created_at: new Date().toISOString(),
      });

      setDecisionModal(null); setDecisionNote("");
      await loadBudgetData(selectedMinistry, selectedYear);
    } finally {
      setProposalBusy(false);
    }
  }

  // Opens the printable Budget vs Actual report. Actuals are re-fetched with
  // dates so each voucher lands in the right period, which the page's own
  // aggregate figures don't carry.
  async function openBudgetReport() {
    setBuildingReport(true);
    try {
      const [{ data: items }, { data: pvs }] = await Promise.all([
        supabase.from("budget_items").select("*")
          .eq("ministry", selectedMinistry).eq("year", selectedYear).is("proposal_id", null)
          .order("project_name"),
        supabase.from("pvs").select("project, amount, status, date, submitted_at")
          .eq("ministry", selectedMinistry)
          .in("status", ["APPROVED", "PAID"]),
      ]);

      const buckets = PERIOD_LABELS[reportPeriod].length;
      const rows = (items ?? []) as BudgetItem[];

      // Nest sub-items under their parent so the report reads as a hierarchy.
      const byId = new Map(rows.map(r => [r.id, r]));
      const ordered: { row: BudgetItem; isChild: boolean }[] = [];
      for (const r of rows.filter(r => !r.parent_id)) {
        ordered.push({ row: r, isChild: false });
        for (const c of rows.filter(c => c.parent_id === r.id)) ordered.push({ row: c, isChild: true });
      }
      // Any orphan whose parent isn't in this year still has to appear.
      for (const r of rows) {
        if (r.parent_id && !byId.has(r.parent_id)) ordered.push({ row: r, isChild: true });
      }

      const lines: ReportLine[] = ordered.map(({ row, isChild }) => {
        const actuals = new Array(buckets).fill(0);
        for (const pv of (pvs ?? []) as { project: string | null; amount: number; date: string | null; submitted_at: string | null }[]) {
          if (!sameBudgetLine(pv.project, row.project_name)) continue;
          const when = new Date(pv.date || pv.submitted_at || "");
          if (isNaN(when.getTime()) || when.getFullYear() !== selectedYear) continue;
          actuals[bucketForMonth(when.getMonth(), reportPeriod)] += pv.amount || 0;
        }
        return {
          project_name: row.project_name,
          description: row.description ?? null,
          type: (row.project_type ?? "expense") as "income" | "expense",
          annualBudget: (row.estimated_income || 0) + (row.estimated_expenses || 0),
          actuals,
          isChild,
        };
      });

      const html = budgetReportHtml({
        ministry: selectedMinistry, year: selectedYear, period: reportPeriod,
        lines, preparedBy: userEmail,
      });
      const win = window.open("", "_blank");
      if (!win) { showToast("Allow pop-ups to open the report", false); return; }
      win.document.write(html);
      win.document.close();
    } finally {
      setBuildingReport(false);
    }
  }

  // Deleting a budget line is destructive and the browser's own confirm()
  // gives no sense of what is being removed, so the confirmation shows the
  // line's figures and whether any spending is already booked against it.
  /**
   * Tell the EXCO board a change has been asked for.
   *
   * Deliberately after the insert and deliberately not awaited into the
   * success message's critical path: the request is already recorded, and an
   * unsent email is not a reason to tell the member their request failed. It
   * does say so, though — silence here would leave them believing the board
   * had been told.
   */
  async function notifyBoardOfRequest(requestId: string): Promise<string> {
    try {
      const res = await fetch("/api/budget-change-notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: requestId }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        return b.error ?? "the EXCO board could not be notified";
      }
      const b = await res.json().catch(() => ({}));
      return b.notified ? "" : "no board members have an address on file, so nobody was notified";
    } catch {
      return "the EXCO board could not be notified";
    }
  }

  async function confirmDeleteItem(item: BudgetItem) {
    setDeleting(true);
    try {
      if (!canWriteLines) {
        const { data: reqRow, error } = await supabase.from("budget_change_requests").insert({
          ministry: selectedMinistry,
          budget_item_id: item.id,
          change_type: "delete",
          proposed_data: {
            project_name: item.project_name,
            estimated_expenses: item.estimated_expenses,
            estimated_income: item.estimated_income,
          },
          requested_by: userEmail,
          status: "pending",
          budget_year: selectedYear,
        }).select("id").single();
        if (error) { showToast("Error: " + error.message, false); return; }
        const warn = reqRow?.id ? await notifyBoardOfRequest(reqRow.id) : "";
        showToast(warn
          ? `Deletion request submitted, but ${warn}.`
          : "Deletion request sent to the Treasurer for approval", !warn);
      } else {
        const { error } = await supabase.from("budget_items").delete().eq("id", item.id);
        if (error) { showToast("Error: " + error.message, false); return; }
        showToast(`"${item.project_name}" deleted`);
      }
      setDeleteTarget(null);
      await loadBudgetData(selectedMinistry);
    } finally {
      setDeleting(false);
    }
  }

  // Applying a change used to write budget_items straight from here and then
  // mark the request, in two round trips. budget_items may only be written by
  // Finance, and a refused UPDATE or DELETE returns no error and no rows — so
  // for the Treasurer, the Bishop, the Secretary and the General Manager, all
  // of whom are offered this button, the budget stayed as it was while the
  // request was recorded as applied and the page said so. 246 moved both steps
  // into one function that holds definer rights and runs them in one
  // transaction, so the people who may decide can also carry it out, and the
  // request and the budget cannot end up disagreeing.
  /**
   * Tell the person who asked what was decided.
   *
   * A budget proposal has always notified its author either way. A change
   * request did not: it was raised, the board was emailed, somebody approved
   * or declined it, and nothing went back. The requester found out by
   * reopening their ministry's budget page and noticing the panel had
   * changed — which, for a request that was declined, meant they often did
   * not find out at all.
   */
  async function notifyRequesterOfDecision(
    req: ChangeRequest, decision: "approved" | "declined", why: string,
  ) {
    const line = String(req.proposed_data?.project_name ?? "").trim() || "a budget line";
    const what = req.change_type === "add" ? "add" : req.change_type === "edit" ? "change" : "remove";
    await supabase.from("notifications").insert({
      recipient_email: req.requested_by,
      type: "BUDGET_CHANGE_DECIDED",
      pv_no: `${req.ministry} ${selectedYear}`,
      message: decision === "approved"
        ? `Your request to ${what} "${line}" in the ${req.ministry} budget was approved${why ? ` — EXCO resolution ${why}` : ""}.`
        : `Your request to ${what} "${line}" in the ${req.ministry} budget was declined${why ? `: ${why}` : ""}.`,
      read: false, created_at: new Date().toISOString(),
    });
  }

  async function approveChangeRequest(req: ChangeRequest) {
    setSaving(true);
    try {
      if (!resolutionId) {
        showToast("Cite the EXCO resolution that decided this", false);
        return;
      }
      const { error } = await supabase.rpc("apply_budget_change_request", {
        request: req.id,
        p_year: selectedYear,
        p_resolution: resolutionId,
      });
      if (error) { showToast("Error applying: " + error.message, false); return; }
      await notifyRequesterOfDecision(req, "approved", resolutionCite);
      showToast("Approved and applied to budget");
      setReviewModal(null);
      await loadBudgetData(selectedMinistry);
    } finally {
      setSaving(false);
    }
  }

  async function rejectChangeRequest(req: ChangeRequest) {
    if (!resolutionId) {
      showToast("Cite the EXCO resolution that decided this", false);
      return;
    }
    const { error } = await supabase.rpc("decline_budget_change_request", {
      request: req.id,
      reason: rejectionReason,
      p_resolution: resolutionId,
    });
    if (error) { showToast("Error: " + error.message, false); return; }
    await notifyRequesterOfDecision(req, "declined", rejectionReason.trim());
    showToast("Change request declined");
    setReviewModal(null);
    setRejectionReason("");
    await loadBudgetData(selectedMinistry);
  }

  const pendingRequests = changeRequests.filter(r => r.status === "pending");
  const resolvedRequests = changeRequests.filter(r => r.status !== "pending");
  /**
   * One section's lines, each sub-project directly under its parent.
   *
   * The printed report already nested them; the screen did not, so a
   * sub-project sat wherever the sort happened to put it and read as a project
   * in its own right. A line whose parent is in the other section is shown at
   * top level rather than dropped.
   */
  function orderedFor(type: "income" | "expense"): { item: BudgetItem; child: boolean }[] {
    const rows = budgetItems.filter(i => i.project_type === type);
    const byId = new Map(rows.map(r => [r.id, r]));
    const out: { item: BudgetItem; child: boolean }[] = [];
    for (const r of rows.filter(r => !r.parent_id || !byId.has(r.parent_id))) {
      out.push({ item: r, child: false });
      for (const c of rows.filter(c => c.parent_id === r.id)) out.push({ item: c, child: true });
    }
    return out;
  }

  const totalBudget    = budgetItems.reduce((s, i) => s + (i.estimated_income || 0) + (i.estimated_expenses || 0), 0);
  const totalSpent     = budgetItems.reduce((s, i) => s + (i.spent    || 0), 0);
  const totalPending   = budgetItems.reduce((s, i) => s + (i.pending  || 0), 0);
  const totalBalance   = totalBudget - totalSpent;
  const totalAvailable = totalBudget - totalSpent - totalPending;
  const formLineAmount = itemForm.project_type === "income"
    ? (itemForm.estimated_income || 0)
    : (itemForm.estimated_expenses || 0);
  const formBreakdownTotal = lineBreakdown.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  // A live line is measured against the approved ministry allocation, not
  // against payments already made. Where an older budget has no explicit
  // allocation, its existing outline is the honest baseline.
  const approvedAllocation = proposal?.status === "APPROVED" && proposal.allocation != null
    ? proposal.allocation
    : totalBudget;
  const currentOutlineHeadroom = approvedAllocation - totalBudget;
  const projectedOverAllocation = Math.max(0, totalBudget + formLineAmount - approvedAllocation);

  if (loading) return <div className="p-8 text-center text-stone-400 text-sm">Loading…</div>;

  if (visibleMinistries.length === 0) {
    return (
      <div className="p-10 text-center space-y-2">
        <div className="text-stone-400 text-4xl mb-4">🏛️</div>
        <h2 className="font-bold text-stone-700">No Ministry Assigned</h2>
        <p className="text-sm text-stone-400">You have no ministries assigned to your account. Contact a Finance Executive to be assigned.</p>
      </div>
    );
  }

  return (
    <div className="cloudlight-page max-w-6xl space-y-6">
      {/* Toast */}
      {toast.msg && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl text-sm shadow-lg text-white ${toast.ok ? "bg-green-600" : "bg-red-600"}`}>
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[.16em] text-[#5a8bd9] mb-1">Stewardship overview</div>
          <h1 className="text-2xl font-bold text-stone-800">Ministry Budget</h1>
          <p className="text-sm text-stone-400">
            {canManageBudgetControl(userRole)
              ? canApproveRequests
                ? "Budget Control Centre — track every ministry and decide live-line requests"
                : "Budget Control Centre — track every ministry, commitments and requests"
              : "View and request changes to your ministry budget"}
          </p>
        </div>

        {/* Year, period and the printable report */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedYear}
            onChange={e => setSelectedYear(Number(e.target.value))}
            title="Budget year"
            className="rounded-xl border-2 border-stone-800 bg-white px-3 py-2 text-sm text-stone-700 outline-none focus:border-[#2f5b9c]">
            {BUDGET_YEARS.map(y => (
              <option key={y} value={y}>
                {y}{y === CURRENT_YEAR ? " (current)" : y === CURRENT_YEAR + 1 ? " (next)"
                   : y > CURRENT_YEAR ? " (planning)" : ""}
              </option>
            ))}
          </select>
          <select
            value={reportPeriod}
            onChange={e => setReportPeriod(e.target.value as BudgetPeriod)}
            title="Report breakdown"
            className="rounded-xl border-2 border-stone-800 bg-white px-3 py-2 text-sm text-stone-700 outline-none focus:border-[#2f5b9c]">
            <option value="MONTHLY">Monthly</option>
            <option value="QUARTERLY">Quarterly</option>
            <option value="BIANNUAL">Half-yearly</option>
            <option value="YEARLY">Yearly</option>
          </select>
          <button
            onClick={openBudgetReport}
            disabled={buildingReport || !selectedMinistry}
            className="flex items-center gap-1.5 rounded-xl bg-[#4a6da7] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3d5a8e] disabled:opacity-50">
            <Printer size={14} /> {buildingReport ? "Preparing…" : "Print / PDF"}
          </button>
        </div>
      </div>

      {canManageBudgetControl(userRole) && controlSummary.length > 0 && (() => {
        const allocation = controlSummary.reduce((sum, row) => sum + (row.allocation || row.planned), 0);
        const planned = controlSummary.reduce((sum, row) => sum + row.planned, 0);
        const waiting = controlSummary.reduce((sum, row) => sum + row.pendingRequests, 0);
        const over = controlSummary.reduce((sum, row) => sum + row.overBy, 0);
        return (
          <section className="overflow-hidden rounded-3xl border border-[#d7e6fa] bg-white shadow-[0_12px_35px_rgba(51,99,161,0.08)]">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#e6eef9] bg-gradient-to-r from-[#f4f9ff] via-white to-[#f8fbff] px-5 py-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[.16em] text-[#5a8bd9]">Management view</div>
                <h2 className="mt-0.5 text-base font-bold text-[#183d72]">Budget Control Centre</h2>
                <p className="mt-0.5 text-xs text-stone-500">A year-wide view of allocation, planned lines and Treasurer requests.</p>
              </div>
              <div className="rounded-xl bg-[#edf5ff] px-3 py-2 text-right">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#5a78a5]">Available to plan</div>
                <div className={`text-sm font-bold tabular-nums ${allocation - planned < 0 ? "text-red-600" : "text-[#183d72]"}`}>{formatCurrency(allocation - planned)}</div>
              </div>
            </div>
            <div className="grid gap-px bg-[#e6eef9] sm:grid-cols-4">
              {[
                ["Approved allocation", formatCurrency(allocation), "text-[#183d72]"],
                ["Planned lines", formatCurrency(planned), "text-stone-800"],
                ["Waiting for Treasurer", String(waiting), waiting ? "text-amber-700" : "text-emerald-700"],
                ["Requests over allocation", formatCurrency(over), over ? "text-red-600" : "text-emerald-700"],
              ].map(([label, value, tone]) => (
                <div key={String(label)} className="bg-white px-5 py-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-stone-500">{label}</div>
                  <div className={`mt-1 text-lg font-bold tabular-nums ${tone}`}>{value}</div>
                </div>
              ))}
            </div>
            <div className="divide-y divide-[#edf2f8]">
              {controlSummary.slice().sort((a, b) => (b.pendingRequests - a.pendingRequests) || (b.planned - a.planned)).slice(0, 5).map(row => {
                const approved = row.allocation || row.planned;
                const remaining = approved - row.planned;
                return (
                  <button key={row.ministry} onClick={() => setSelectedMinistry(row.ministry)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-[#f7fbff]">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-stone-800">{row.ministry}</div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#e6eef9]"><div className={`h-full rounded-full ${remaining < 0 ? "bg-red-500" : "bg-[#5a8bd9]"}`} style={{ width: `${Math.min(100, approved ? Math.max(3, (row.planned / approved) * 100) : 0)}%` }} /></div>
                    </div>
                    {row.pendingRequests > 0 && <span className="rounded-full bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-800">{row.pendingRequests} waiting</span>}
                    <span className={`text-sm font-bold tabular-nums ${remaining < 0 ? "text-red-600" : "text-stone-700"}`}>{formatCurrency(remaining)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Looking at a year other than the live one — say so, since the figures
          below are not the budget currently in force. */}
      {selectedYear !== CURRENT_YEAR && (
        <div className={`rounded-2xl border px-4 py-3 text-sm ${
          selectedYear > CURRENT_YEAR
            ? "border-violet-200 bg-violet-50 text-violet-800"
            : "border-stone-200 bg-stone-50 text-stone-600"}`}>
          {selectedYear > CURRENT_YEAR
            ? <>You are viewing <strong>{selectedYear}</strong>{selectedYear === CURRENT_YEAR + 1 ? " — next year\u2019s budget" : ""}. Lines added here form the proposal the Treasurer approves at the EXCO meeting.</>
            : <>You are viewing <strong>{selectedYear}</strong>, a past year. Nothing here gates spending &mdash; the
               gate reads each voucher&apos;s own year &mdash; so a budget keyed in now is the record of what was
               approved then, and what the comparisons in the report are drawn against.</>}
        </div>
      )}

      {/* Treasurer's cross-ministry view: which budgets are waiting on them. */}
      {canDecideProposal && pendingProposals.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900">
            <Clock size={15} /> {pendingProposals.length} budget proposal{pendingProposals.length === 1 ? "" : "s"} awaiting approval
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {pendingProposals.map(p => (
              <button key={p.id}
                onClick={() => { setSelectedMinistry(p.ministry); setSelectedYear(p.year); }}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  p.ministry === selectedMinistry && p.year === selectedYear
                    ? "border-amber-500 bg-amber-200 text-amber-900"
                    : "border-amber-300 bg-white text-amber-800 hover:bg-amber-100"}`}>
                {p.ministry} · {p.year}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* This ministry/year's proposal state and the action that moves it on. */}
      {proposal && proposal.status !== "APPROVED" && (
        <div className={`rounded-2xl border px-4 py-4 ${
          proposal.status === "SUBMITTED" ? "border-amber-300 bg-amber-50"
          : proposal.status === "REJECTED" ? "border-red-300 bg-red-50"
          : "border-violet-200 bg-violet-50"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-bold text-stone-800">
                {proposal.status === "DRAFT" && <>Drafting the {proposal.year} budget for {proposal.ministry}</>}
                {proposal.status === "SUBMITTED" && <>{proposal.year} budget submitted — awaiting Treasurer approval</>}
                {proposal.status === "REJECTED" && <>{proposal.year} budget sent back for revision</>}
              </div>
              <p className="mt-0.5 max-w-xl text-xs text-stone-600">
                {proposal.status === "DRAFT" && <>These lines aren&apos;t budget yet. Add every project for {proposal.year}, then submit the ministry&apos;s budget as one package for the EXCO meeting.</>}
                {proposal.status === "SUBMITTED" && <>Locked while the Treasurer reviews it. Submitted {proposal.submitted_at ? new Date(proposal.submitted_at).toLocaleDateString("en-MY") : ""} by {proposal.created_by}.</>}
                {proposal.status === "REJECTED" && <>Reason: <strong>{proposal.decision_note}</strong>
                  {proposal.resolution_ref ? <> — EXCO resolution {proposal.resolution_ref}
                    {proposal.resolution_date ? ` of ${new Date(proposal.resolution_date).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" })}` : ""}</> : null}
                  {" "}— revise the lines below and submit again.</>}
              </p>
            </div>

            {/* The figure the EXCO votes. The lines are the outline beneath it,
                so the two are shown together and the difference named. */}
            {(proposal.status === "DRAFT" || proposal.status === "REJECTED") && (
              <div className="w-full rounded-xl border border-violet-200 bg-white/70 px-3 py-2.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  Allocation for {proposal.ministry} · {proposal.year}
                </label>
                <p className="mt-0.5 mb-2 text-[11px] leading-snug text-stone-600">
                  What the EXCO is being asked to vote this ministry for the year. The lines below
                  are the outline of what it is for and may come to less — the remainder stays
                  available for what is too early to plan. Leave it blank to have the lines added up
                  instead.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number" min="0" step="0.01" inputMode="decimal"
                    value={allocationInput}
                    onChange={e => setAllocationInput(e.target.value)}
                    placeholder={proposal.allocation != null ? String(proposal.allocation) : "e.g. 50000"}
                    className="w-40 rounded-lg border-2 border-stone-300 px-2.5 py-1.5 text-sm tabular-nums focus:border-violet-400 focus:outline-none" />
                  <button
                    onClick={saveAllocation}
                    disabled={allocationBusy}
                    className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-50">
                    {allocationBusy ? "Saving…" : "Save allocation"}
                  </button>
                  {proposal.allocation != null && (
                    <span className="text-[11px] text-stone-600">
                      Now <strong className="tabular-nums">{formatCurrency(proposal.allocation)}</strong>
                      {" · outline "}<span className="tabular-nums">{formatCurrency(totalBudget)}</span>
                      {proposal.allocation - totalBudget !== 0 && (
                        proposal.allocation - totalBudget > 0
                          ? <> · <span className="font-semibold text-green-700 tabular-nums">
                              {formatCurrency(proposal.allocation - totalBudget)}</span> not yet set against a project</>
                          : <> · <span className="font-semibold text-red-600 tabular-nums">
                              {formatCurrency(totalBudget - proposal.allocation)}</span> more planned than allocated</>
                      )}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="flex shrink-0 flex-wrap gap-2">
              {/* EXCO submits; only once there is something to submit. */}
              {(proposal.status === "DRAFT" || proposal.status === "REJECTED") && (
                <button
                  onClick={submitProposal}
                  disabled={proposalBusy || budgetItems.length === 0}
                  title={budgetItems.length === 0 ? "Add at least one budget line first" : undefined}
                  className="rounded-xl bg-violet-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-700 disabled:opacity-50">
                  {proposalBusy ? "Submitting…" : `Submit ${proposal.year} budget for approval`}
                </button>
              )}
              {proposal.status === "SUBMITTED" && canDecideProposal && (
                <>
                  <button
                    onClick={() => { setDecisionNote(""); setResolutionId(null); setResolutionCite(""); setDecisionModal("APPROVE"); }}
                    disabled={proposalBusy}
                    className="rounded-xl bg-green-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-green-700 disabled:opacity-50">
                    ✓ Approve budget
                  </button>
                  <button
                    onClick={() => { setDecisionNote(""); setResolutionId(null); setResolutionCite(""); setDecisionModal("REJECT"); }}
                    disabled={proposalBusy}
                    className="rounded-xl border border-red-300 bg-white px-3.5 py-2 text-sm font-semibold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50">
                    Send back
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Ministry tabs */}
      <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
        {visibleMinistries.map(m => (
          <button
            key={m}
            onClick={() => setSelectedMinistry(m)}
            className={`shrink-0 px-4 py-2 rounded-full text-sm font-medium transition-colors ${
              selectedMinistry === m
                ? "bg-[#4a6da7] text-white shadow-sm"
                : "bg-white/80 border border-[#dce9fb] text-stone-600 hover:bg-[#edf6ff]"
            }`}
          >
            {m}
          </button>
        ))}
      </div>

      {selectedMinistry && (
        <div className="space-y-4">
          {/* Pending requests banner — for approvers */}
          {canApproveRequests && pendingRequests.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <AlertCircle size={15} className="text-amber-600 shrink-0" />
                <h3 className="font-semibold text-amber-800 text-sm">
                  {pendingRequests.length} Pending Budget Change Request{pendingRequests.length !== 1 ? "s" : ""}
                </h3>
              </div>
              <div className="space-y-2">
                {pendingRequests.map(req => (
                  <div key={req.id} className="bg-white border border-amber-200 rounded-lg p-3 flex items-center gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-stone-800">
                        {req.change_type === "add" ? "➕ Add" : req.change_type === "edit" ? "✏️ Edit" : "🗑️ Delete"}:{" "}
                        <span className="text-[#4a6da7]">{String(req.proposed_data?.project_name ?? "")}</span>
                      </div>
                      <div className="text-xs text-stone-400 mt-0.5">
                        {req.requested_by} · {new Date(req.requested_at).toLocaleDateString("en-MY")}
                      </div>
                    </div>
                    <button
                      onClick={() => { setResolutionId(null); setResolutionCite(""); setReviewModal(req); setRejectionReason(""); }}
                      className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors"
                    >
                      Review
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Pending requests notice — for Ministry Heads */}
          {!canApproveRequests && pendingRequests.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <Clock size={14} className="text-blue-600 shrink-0" />
                <h3 className="font-semibold text-blue-800 text-sm">Your Pending Change Requests</h3>
              </div>
              <div className="space-y-1.5">
                {pendingRequests.map(req => (
                  <div key={req.id} className="flex items-center gap-2 text-sm text-blue-700">
                    <Clock size={11} className="shrink-0 opacity-70" />
                    <span>
                      {req.change_type === "add" ? "Add" : req.change_type === "edit" ? "Edit" : "Delete"} &ldquo;{String(req.proposed_data?.project_name ?? "")}&rdquo; — with the board, awaiting a decision
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Budget Items Card */}
          <div className="cloudlight-card rounded-2xl overflow-hidden">
            {/* Card header */}
            <div className="px-5 py-4 flex items-center justify-between border-b border-stone-100">
              <div>
                <h2 className="font-bold text-stone-800">{selectedMinistry}</h2>
                <p className="text-xs text-stone-400 mt-0.5">{budgetItems.length} project{budgetItems.length !== 1 ? "s" : ""}</p>
              </div>
              <div className="flex items-center gap-2">
                {/* Most of a budget is an earlier budget with different
                    numbers, so starting from one beats retyping it. */}
                {canWriteLines && (
                  <button
                    onClick={openCarryForward}
                    disabled={proposalLocked || copying}
                    title={proposalLocked
                      ? "Locked while the Treasurer reviews this budget"
                      : `List ${selectedMinistry}'s earlier lines as a starting point for ${selectedYear}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border-2 border-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-40"
                  >
                    <Copy size={13} />
                    {copying ? "Reading…" : "Start from an earlier year"}
                  </button>
                )}
                <button
                  onClick={openAddModal}
                  disabled={proposalLocked}
                  title={proposalLocked ? "Locked while the Treasurer reviews this budget" : undefined}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#4a6da7] text-white hover:bg-[#3d5a8f] transition-colors disabled:opacity-40 disabled:hover:bg-[#4a6da7]"
                >
                  <Plus size={14} />
                  {canWriteLines ? "Add Project" : "Request New Project"}
                </button>
              </div>
            </div>

            {budgetItems.length === 0 ? (
              <div className="space-y-2 py-14 text-center text-sm text-stone-400">
                <p>
                  No budget for {selectedYear} yet.{" "}
                  {canWriteLines
                    ? "Start from an earlier year and adjust it, or add projects one at a time."
                    : "Submit a request to add a new project."}
                </p>
                {/* Worth saying plainly: no budget is not a blocker. It is the
                    zero-value line that stops payments, which is the opposite
                    of what most people assume. */}
                <p className="text-xs text-stone-400">
                  Until there is one, spending here counts as unbudgeted rather than being refused.
                </p>
              </div>
            ) : (
              <>
                {/* ── The statement ─────────────────────────────────────
                    Laid out the way a set of accounts is: income above
                    expenditure, each line under its heading, subtotals on a
                    rule and the totals under a double one. What kind of line
                    it is gets said by where it sits rather than by a coloured
                    pill repeated on every row — which is what had the old
                    table carrying eight columns and three lines of height per
                    project, so a ministry with a dozen lines did not fit on a
                    screen. Figures are tabular and the currency is named once,
                    in the caption, because a column of numbers is only
                    readable when the digits line up. */}
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-[13px] tabular-nums">
                    <caption className="px-4 pb-2 pt-3 text-left">
                      <span className="text-sm font-bold text-stone-800">{selectedMinistry}</span>
                      <span className="ml-2 text-[11px] text-stone-400">
                        {selectedYear} · all figures in RM
                      </span>
                      {/* Which meeting made these the budget. Without it the
                          page showed figures with no visible authority behind
                          them, and the decision is the EXCO's, not the
                          Treasurer's — see migration 244. */}
                      {proposal?.status === "APPROVED" && proposal.resolution_ref && (
                        <span className="ml-2 text-[11px] font-medium text-[#2f5b9c]">
                          · approved by EXCO resolution {proposal.resolution_ref}
                          {proposal.resolution_date
                            ? ` of ${new Date(proposal.resolution_date).toLocaleDateString("en-MY",
                                { day: "numeric", month: "short", year: "numeric" })}`
                            : ""}
                        </span>
                      )}
                    </caption>
                    <thead>
                      <tr className="border-y border-[#cfe0f6] bg-[#f2f8ff]">
                        <th className="px-4 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.09em] text-[#4a6483]">Line</th>
                        <th className={stmtTh}>Budget</th>
                        <th className={stmtTh}>Spent</th>
                        <th className={stmtTh}>Committed</th>
                        <th className={stmtTh}>Balance</th>
                        <th className={stmtTh}>Available</th>
                        <th className="w-[58px] px-2 py-1.5"></th>
                      </tr>
                    </thead>

                    {SECTIONS.map(sec => {
                      const rows = orderedFor(sec.key);
                      if (rows.length === 0) return null;
                      const sum = (f: (i: BudgetItem) => number) =>
                        rows.reduce((s, r) => s + f(r.item), 0);
                      const secBudget = sum(i => (i.estimated_income || 0) + (i.estimated_expenses || 0));
                      const secSpent  = sum(i => i.spent || 0);
                      const secPend   = sum(i => i.pending || 0);

                      return (
                        <tbody key={sec.key}>
                          <tr>
                            <td colSpan={7}
                              className="border-b border-[#e6eefa] bg-[#fafcff] px-4 pb-1 pt-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#3a5a86]">
                              {sec.label}
                            </td>
                          </tr>

                          {rows.map(({ item, child }) => {
                            const budget = (item.estimated_income || 0) + (item.estimated_expenses || 0);
                            return (
                              <tr key={item.id} className="border-b border-[#f0f5fc] hover:bg-[#f7fbff]">
                                <td className={`py-1.5 pr-3 ${child ? "pl-9" : "pl-4"}`}>
                                  <span className={child ? "text-stone-600" : "font-medium text-stone-800"}>
                                    {child && <span className="mr-1.5 text-stone-300">└</span>}
                                    {item.project_name}
                                  </span>
                                  {item.document_url && (
                                    <a href={item.document_url} target="_blank" rel="noopener noreferrer"
                                      onClick={e => e.stopPropagation()}
                                      className="ml-2 inline-flex items-center align-middle text-[#3a6db0] hover:text-[#2f5b9c]"
                                      title={item.document_name ?? "Attached document"}>
                                      <Paperclip size={11} />
                                    </a>
                                  )}
                                  {budget === 0 && (
                                    <span className="ml-2 align-middle text-[10px] font-semibold text-amber-700">
                                      nothing can be approved
                                    </span>
                                  )}
                                  {item.description && (
                                    <div className="max-w-[280px] truncate text-[11px] text-stone-400">{item.description}</div>
                                  )}
                                </td>

                                <td className="px-3 py-1.5 text-right text-stone-700">
                                  {quickEdit?.id === item.id ? (
                                    <input
                                      autoFocus type="number" min="0" step="100"
                                      className="w-24 rounded border border-[#2f5b9c] px-1.5 py-0.5 text-right text-[13px] tabular-nums outline-none"
                                      value={quickEdit.value}
                                      onChange={e => setQuickEdit({ id: item.id, value: e.target.value })}
                                      onBlur={() => saveQuickAmount(item, quickEdit.value)}
                                      onKeyDown={e => {
                                        if (e.key === "Enter") saveQuickAmount(item, quickEdit.value);
                                        if (e.key === "Escape") setQuickEdit(null);
                                      }} />
                                  ) : (
                                    <button
                                      disabled={!canWriteLines}
                                      onClick={() => setQuickEdit({ id: item.id, value: String(budget) })}
                                      className={`rounded px-1 tabular-nums ${canWriteLines
                                        ? "hover:bg-[#eef4fd] hover:text-[#2f5b9c]" : "cursor-default"}`}
                                      title={canWriteLines ? "Click to adjust" : undefined}>
                                      {fig(budget)}
                                    </button>
                                  )}
                                </td>

                                <td className="px-3 py-1.5 text-right text-stone-600">{fig(item.spent || 0)}</td>
                                <td className="px-3 py-1.5 text-right text-stone-600">
                                  {fig(item.pending || 0)}
                                  {(item.pendingCount || 0) > 0 && (
                                    <span className="ml-1 text-[10px] text-stone-400">({item.pendingCount})</span>
                                  )}
                                </td>
                                <td className={`px-3 py-1.5 text-right font-medium ${toneOf(item.color)}`}>
                                  {fig(item.balance || 0)}
                                </td>
                                <td className={`px-3 py-1.5 text-right font-semibold ${toneOf(item.availableColor)}`}>
                                  {fig(item.availableBalance ?? item.balance ?? 0)}
                                </td>

                                <td className="px-2 py-1.5">
                                  <div className="flex justify-end gap-0.5">
                                    <button
                                      onClick={() => openEditModal(item)}
                                      disabled={proposalLocked}
                                      className="rounded p-1 text-stone-300 transition-colors hover:bg-stone-100 hover:text-stone-700 disabled:opacity-30 disabled:hover:bg-transparent"
                                      title={proposalLocked ? "Locked while the Treasurer reviews this budget" : canWriteLines ? "Edit" : "Request edit"}>
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      onClick={() => setDeleteTarget(item)}
                                      disabled={proposalLocked}
                                      className="rounded p-1 text-stone-300 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-30 disabled:hover:bg-transparent"
                                      title={proposalLocked ? "Locked while the Treasurer reviews this budget" : canWriteLines ? "Delete" : "Request deletion"}>
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}

                          <tr className="border-t border-[#c4d8f2]">
                            <td className="py-1.5 pl-4 pr-3 text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                              Total {sec.label.toLowerCase()}
                            </td>
                            <td className="px-3 py-1.5 text-right font-semibold text-stone-800">{fig(secBudget)}</td>
                            <td className="px-3 py-1.5 text-right font-semibold text-stone-700">{fig(secSpent)}</td>
                            <td className="px-3 py-1.5 text-right font-semibold text-stone-700">{fig(secPend)}</td>
                            <td className="px-3 py-1.5 text-right font-semibold text-stone-800">{fig(secBudget - secSpent)}</td>
                            <td className="px-3 py-1.5 text-right font-semibold text-stone-800">{fig(secBudget - secSpent - secPend)}</td>
                            <td />
                          </tr>
                        </tbody>
                      );
                    })}

                    {/* The double rule is the accounting convention for a
                        closing total, and it is doing real work here: it is
                        the line the Treasurer reads first. */}
                    <tfoot>
                      <tr className="border-t-[3px] border-double border-[#7ba3d8] bg-[#f2f8ff]">
                        <td className="py-2 pl-4 pr-3 text-[11px] font-bold uppercase tracking-[0.1em] text-[#173a72]">
                          {selectedMinistry} total
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-[#173a72]">{fig(totalBudget)}</td>
                        <td className="px-3 py-2 text-right font-bold text-stone-700">{fig(totalSpent)}</td>
                        <td className="px-3 py-2 text-right font-bold text-stone-700">{fig(totalPending)}</td>
                        <td className={`px-3 py-2 text-right font-bold ${totalBalance < 0 ? "text-red-600" : "text-[#173a72]"}`}>
                          {fig(totalBalance)}
                        </td>
                        <td className={`px-3 py-2 text-right font-bold ${totalAvailable < 0 ? "text-red-600" : "text-[#173a72]"}`}>
                          {fig(totalAvailable)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>

                  {/* Two balances is the one thing about this table people get
                      wrong, so it is said here rather than left to be learned. */}
                  <p className="px-4 py-2 text-[11px] leading-relaxed text-stone-400">
                    <span className="font-semibold text-stone-500">Spent</span> is approved and paid vouchers.
                    <span className="ml-2 font-semibold text-stone-500">Committed</span> is vouchers raised but not yet paid.
                    <span className="ml-2 font-semibold text-stone-500">Balance</span> ignores those;
                    <span className="ml-1 font-semibold text-stone-500">Available</span> subtracts them — use Available when deciding whether there is room for something new.
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Change request history */}
          {resolvedRequests.length > 0 && (
            <div className="bg-stone-50 border border-stone-200 rounded-xl p-4">
              <h3 className="text-xs font-bold text-stone-400 uppercase tracking-widest mb-3">Recent Change History</h3>
              <div className="space-y-2">
                {resolvedRequests.slice(0, 5).map(req => (
                  <div key={req.id} className="flex items-center gap-3 text-xs">
                    {req.status === "approved"
                      ? <CheckCircle size={12} className="text-green-500 shrink-0" />
                      : <XCircle size={12} className="text-red-500 shrink-0" />
                    }
                    <span className="flex-1 text-stone-500">
                      {req.change_type === "add" ? "Add" : req.change_type === "edit" ? "Edit" : "Delete"}{" "}
                      &ldquo;{String(req.proposed_data?.project_name ?? "")}&rdquo;
                      {" "}by {req.requested_by}
                    </span>
                    <span className={`font-medium ${req.status === "approved" ? "text-green-600" : "text-red-600"}`}>
                      {req.status === "approved" ? "Approved" : "Rejected"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Add / Edit Item Modal ── */}
      {/* ── Treasurer's decision on a submitted budget ──────────────────── */}
      {decisionModal && proposal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
          onClick={() => !proposalBusy && setDecisionModal(null)}>
          <div onClick={e => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-3xl border border-[#dbe9fb] bg-white shadow-[0_24px_70px_rgba(22,51,94,0.28)]">
            <div className={`px-5 py-4 ${decisionModal === "APPROVE" ? "bg-green-50 border-b border-green-100" : "bg-red-50 border-b border-red-100"}`}>
              <h2 className="text-base font-bold text-stone-800">
                {decisionModal === "APPROVE" ? "Approve this budget?" : "Send back for revision?"}
              </h2>
              <p className="mt-0.5 text-xs text-stone-600">
                {proposal.ministry} · {proposal.year} · {budgetItems.length} line{budgetItems.length === 1 ? "" : "s"} ·{" "}
                {proposal.allocation != null
                  ? <>allocation {formatCurrency(proposal.allocation)}, outline {formatCurrency(totalBudget)}</>
                  : <>{formatCurrency(totalBudget)}</>}
              </p>
            </div>

            <div className="space-y-3 px-5 py-4">
              {decisionModal === "APPROVE" && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-800 leading-relaxed">
                  Approving makes these the live budget for {proposal.year}. Any existing lines already
                  approved for {proposal.ministry} that year are replaced by this proposal.
                </div>
              )}
              {(
                <ResolutionPicker
                  value={resolutionId}
                  onChange={(id, cite) => { setResolutionId(id); setResolutionCite(cite); }}
                  role={userRole}
                  suggestSubject={`${selectedYear} budget for ${selectedMinistry} ${decisionModal === "APPROVE" ? "approved" : "sent back for revision"}`}
                  suggestMinistry={selectedMinistry}
                  suggestAmount={proposal?.allocation ?? totalBudget}
                  hint="The EXCO decides the budget by vote at a meeting held for it, and sending one back is that meeting's decision too. Citing the meeting is what lets the figures and the minute book be checked against each other."
                />
              )}
              <div>
                <label className="mb-1 block text-xs font-semibold text-stone-600">
                  {decisionModal === "APPROVE"
                    ? "Note for the record (optional)"
                    : <>Reason <span className="text-red-400">* required</span></>}
                </label>
                <textarea
                  value={decisionNote}
                  onChange={e => setDecisionNote(e.target.value)}
                  autoFocus
                  placeholder={decisionModal === "APPROVE"
                    ? "e.g. Approved at EXCO meeting 12 Nov"
                    : "What needs changing before this can be approved?"}
                  className="h-20 w-full resize-none rounded-xl border-2 border-stone-800 px-3 py-2 text-sm outline-none focus:border-[#2f5b9c]" />
              </div>
            </div>

            <div className="flex gap-2 border-t border-stone-100 bg-stone-50 px-5 py-4">
              <button
                onClick={() => decideProposal(decisionModal)}
                disabled={proposalBusy}
                className={`flex-1 rounded-xl py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50 ${
                  decisionModal === "APPROVE" ? "bg-green-600 hover:bg-green-700" : "bg-red-600 hover:bg-red-700"}`}>
                {proposalBusy ? "Working…" : decisionModal === "APPROVE" ? "Approve & make live" : "Send back"}
              </button>
              <button
                onClick={() => setDecisionModal(null)}
                disabled={proposalBusy}
                className="rounded-xl border border-stone-300 px-5 py-2.5 text-sm font-medium text-stone-600 transition-colors hover:bg-white disabled:opacity-50">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete confirmation ─────────────────────────────────────────── */}
      {deleteTarget && (() => {
        const booked = (deleteTarget.spent ?? 0) + (deleteTarget.pending ?? 0);
        const lineBudget = (deleteTarget.estimated_income || 0) + (deleteTarget.estimated_expenses || 0);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
            onClick={() => !deleting && setDeleteTarget(null)}>
            <div onClick={e => e.stopPropagation()}
              className="w-full max-w-md overflow-hidden rounded-3xl border border-red-200 bg-white shadow-[0_24px_70px_rgba(22,51,94,0.28)]">
              <div className="flex items-start gap-3 border-b border-red-100 bg-red-50 px-5 py-4">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-red-100 text-red-600">
                  <Trash2 size={18} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-stone-800">
                    {canWriteLines ? "Delete this budget line?" : "Request deletion?"}
                  </h2>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {canWriteLines
                      ? "This removes the line permanently and cannot be undone."
                      : "This is sent to the Treasurer before the live line is removed."}
                  </p>
                </div>
              </div>

              <div className="space-y-3 px-5 py-4">
                <div className="rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3">
                  <div className="text-sm font-bold text-stone-800">{deleteTarget.project_name}</div>
                  <div className="mt-0.5 text-xs text-stone-500">{selectedMinistry}</div>
                  <div className="mt-2 flex items-center justify-between text-xs">
                    <span className="text-stone-500">Budget on this line</span>
                    <span className="font-semibold tabular-nums text-stone-800">{formatCurrency(lineBudget)}</span>
                  </div>
                </div>

                {/* Spending already booked here is the reason not to delete
                    blindly — those PVs would lose their budget line. */}
                {booked > 0 && (
                  <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                    <div className="font-semibold">
                      ⚠ {formatCurrency(booked)} is already booked against this line
                    </div>
                    <div className="mt-1 leading-relaxed">
                      {formatCurrency(deleteTarget.spent ?? 0)} paid or approved
                      {(deleteTarget.pending ?? 0) > 0 ? `, ${formatCurrency(deleteTarget.pending ?? 0)} still in the approval chain` : ""}.
                      Those payment vouchers stay, but they will no longer sit under an approved budget line.
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-2 border-t border-stone-100 bg-stone-50 px-5 py-4">
                <button
                  onClick={() => confirmDeleteItem(deleteTarget)}
                  disabled={deleting}
                  className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50">
                  {deleting ? "Working…" : canWriteLines ? "Delete permanently" : "Submit for Treasurer approval"}
                </button>
                <button
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleting}
                  className="rounded-xl border border-stone-300 px-5 py-2.5 text-sm font-medium text-stone-600 transition-colors hover:bg-white disabled:opacity-50">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {itemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-2xl">

            <div className="sticky top-0 flex items-center justify-between rounded-t-xl border-b border-[#dce9fb] bg-white px-5 py-3">
              <div>
                <h3 className="text-sm font-bold text-stone-800">
                  {itemModal.mode === "add"
                    ? (canWriteLines ? "Add budget line" : "Request a new budget line")
                    : (canWriteLines ? "Edit budget line" : "Request a change")}
                </h3>
                <p className="text-[11px] text-stone-400">{selectedMinistry} · {selectedYear}</p>
              </div>
              <button onClick={() => setItemModal(null)}
                className="rounded p-1 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700">
                <XIcon size={17} />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4">

              {/* Two words, one control. It used to be two card-sized buttons
                  with an emoji each, which took the height of three fields to
                  ask a yes/no question. */}
              <div className="flex items-center gap-3">
                <label className={stmtLabel}>Kind</label>
                <div className="flex overflow-hidden rounded-lg border border-stone-300">
                  {(["expense", "income"] as const).map(k => (
                    <button key={k}
                      onClick={() => setItemForm(f => ({ ...f, project_type: k }))}
                      className={`px-4 py-1.5 text-xs font-semibold transition-colors ${
                        itemForm.project_type === k
                          ? "bg-[#4a6da7] text-white"
                          : "bg-white text-stone-500 hover:bg-stone-50"}`}>
                      {k === "expense" ? "Expenditure" : "Income"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className={stmtLabel}>Line name *</label>
                <input type="text" autoFocus
                  value={itemForm.project_name}
                  onChange={e => setItemForm(f => ({ ...f, project_name: e.target.value }))}
                  placeholder="e.g. Soup Kitchen 2026"
                  className={stmtInput} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {itemForm.project_type === "expense" ? (
                  <div>
                    <label className={stmtLabel}>Budget (RM) *</label>
                    <input type="number" min="0" step="0.01"
                      value={itemForm.estimated_expenses || ""}
                      onChange={e => setItemForm(f => ({ ...f, estimated_expenses: parseFloat(e.target.value) || 0 }))}
                      placeholder="0.00"
                      className={`${stmtInput} text-right tabular-nums`} />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className={stmtLabel}>Estimated income (RM) *</label>
                      <input type="number" min="0" step="0.01"
                        value={itemForm.estimated_income || ""}
                        onChange={e => setItemForm(f => ({ ...f, estimated_income: parseFloat(e.target.value) || 0 }))}
                        placeholder="0.00"
                        className={`${stmtInput} text-right tabular-nums`} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={stmtLabel}>Received (RM)</label>
                        <input type="number" min="0" step="0.01"
                          value={itemForm.contributions_received || ""}
                          onChange={e => setItemForm(f => ({ ...f, contributions_received: parseFloat(e.target.value) || 0 }))}
                          placeholder="0.00"
                          className={`${stmtInput} text-right tabular-nums`} />
                      </div>
                      <div>
                        <label className={stmtLabel}>Expected (RM)</label>
                        <input type="number" min="0" step="0.01"
                          value={itemForm.contributions_expected || ""}
                          onChange={e => setItemForm(f => ({ ...f, contributions_expected: parseFloat(e.target.value) || 0 }))}
                          placeholder="0.00"
                          className={`${stmtInput} text-right tabular-nums`} />
                      </div>
                    </div>
                  </>
                )}

                {itemForm.project_type === "expense" && (
                  <div>
                    <label className={stmtLabel}>Attachment</label>
                    {itemForm.document_name ? (
                      <div className="flex items-center gap-2 rounded-lg border border-[#dce9fb] bg-[#f5f9ff] px-3 py-1.5">
                        <Paperclip size={12} className="shrink-0 text-[#4a6da7]" />
                        <span className="flex-1 truncate text-xs text-stone-600">{itemForm.document_name}</span>
                        <button onClick={() => setItemForm(f => ({ ...f, document_url: "", document_name: "" }))}
                          className="text-xs text-red-400 hover:text-red-600">Remove</button>
                      </div>
                    ) : (
                      <label className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-stone-300 py-1.5 text-xs text-stone-400 transition-colors hover:border-[#4a6da7] ${uploadingDoc ? "pointer-events-none opacity-50" : ""}`}>
                        <input type="file" className="hidden"
                          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                          disabled={uploadingDoc}
                          onChange={e => { const f = e.target.files?.[0]; if (f) uploadDoc(f); }} />
                        <Paperclip size={12} />
                        {uploadingDoc ? "Uploading…" : "PDF, Word or image"}
                      </label>
                    )}
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={stmtLabel}>Description</label>
                  <textarea rows={2}
                    value={itemForm.description}
                    onChange={e => setItemForm(f => ({ ...f, description: e.target.value }))}
                    placeholder={itemForm.project_type === "expense" ? "What is this budget for?" : "Grant or income source"}
                    className={`${stmtInput} resize-none`} />
                </div>
                <div>
                  <label className={stmtLabel}>Notes</label>
                  <textarea rows={2}
                    value={itemForm.special_notes}
                    onChange={e => setItemForm(f => ({ ...f, special_notes: e.target.value }))}
                    placeholder="e.g. shared with Education, approved by Bishop"
                    className={`${stmtInput} resize-none`} />
                </div>
              </div>

              {/* The Treasurer should not have to reconstruct a proposal from
                  a total and an attachment. A live-line request carries a
                  readable breakdown whose total must agree with the amount. */}
              {!canWriteLines && itemModal.mode === "add" && (
                <div className="rounded-2xl border border-[#d7e6fa] bg-[#f7fbff] p-3">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-[#183d72]">Cost breakdown</div>
                      <p className="mt-0.5 text-[11px] text-stone-500">This total is checked before the request is sent.</p>
                    </div>
                    <span className={`text-xs font-bold tabular-nums ${Math.abs(formBreakdownTotal - formLineAmount) > 0.009 && formBreakdownTotal > 0 ? "text-amber-700" : "text-[#183d72]"}`}>
                      {formatCurrency(formBreakdownTotal)} / {formatCurrency(formLineAmount)}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {lineBreakdown.map(row => (
                      <div key={row.key} className="flex gap-2">
                        <input value={row.label} onChange={e => patchBreakdownRow(row.key, { label: e.target.value })}
                          placeholder="e.g. Materials" className="min-w-0 flex-1 rounded-lg border border-[#cbdcf3] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#4a6da7]" />
                        <input value={row.amount} onChange={e => patchBreakdownRow(row.key, { amount: e.target.value })}
                          type="number" min="0" step="0.01" placeholder="0.00"
                          className="w-28 rounded-lg border border-[#cbdcf3] bg-white px-2.5 py-1.5 text-right text-xs tabular-nums outline-none focus:border-[#4a6da7]" />
                        <button type="button" onClick={() => setLineBreakdown(rows => rows.filter(r => r.key !== row.key))}
                          aria-label="Remove breakdown row" className="rounded-lg px-2 text-stone-400 hover:bg-white hover:text-red-600">×</button>
                      </div>
                    ))}
                  </div>
                  <button type="button" onClick={addBreakdownRow}
                    className="mt-2 text-xs font-semibold text-[#3867a8] hover:text-[#183d72]">+ Add breakdown item</button>
                </div>
              )}

              {!canWriteLines && itemModal.mode === "add" && (
                <div className={`rounded-2xl border p-3 ${projectedOverAllocation > 0 ? "border-red-300 bg-red-50" : "border-emerald-200 bg-emerald-50"}`}>
                  <div className="grid gap-2 text-xs sm:grid-cols-4">
                    <div><div className="text-stone-500">Approved allocation</div><div className="mt-0.5 font-bold tabular-nums text-stone-800">{formatCurrency(approvedAllocation)}</div></div>
                    <div><div className="text-stone-500">Already planned</div><div className="mt-0.5 font-bold tabular-nums text-stone-800">{formatCurrency(totalBudget)}</div></div>
                    <div><div className="text-stone-500">Unallocated</div><div className="mt-0.5 font-bold tabular-nums text-stone-800">{formatCurrency(currentOutlineHeadroom)}</div></div>
                    <div><div className="text-stone-500">This request</div><div className="mt-0.5 font-bold tabular-nums text-stone-800">{formatCurrency(formLineAmount)}</div></div>
                  </div>
                  {projectedOverAllocation > 0 ? (
                    <p className="mt-3 text-xs leading-relaxed text-red-800"><strong>Over allocation by {formatCurrency(projectedOverAllocation)}.</strong> You may still submit; the Treasurer will see this warning and must record the decision against an EXCO resolution.</p>
                  ) : (
                    <p className="mt-3 text-xs text-emerald-800">Within the current approved allocation. Submission still waits for the Treasurer&apos;s approval.</p>
                  )}
                </div>
              )}

              {!canWriteLines && itemModal.mode === "add" && requestAttachments.length > 0 && (
                <div className="rounded-2xl border border-[#d7e6fa] bg-white p-3">
                  <div className="mb-2 text-xs font-bold text-[#183d72]">Attached evidence</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {requestAttachments.map(file => (
                      <div key={file.storage_path} className="overflow-hidden rounded-xl border border-[#dce9fb] bg-[#f8fbff]">
                        {file.mime_type.startsWith("image/") ? (
                          <img src={file.preview_url} alt={file.file_name} className="h-24 w-full object-cover" />
                        ) : (
                          <div className="flex h-24 items-center justify-center bg-gradient-to-br from-[#edf5ff] to-white text-[#4a6da7]"><Paperclip size={20} /></div>
                        )}
                        <div className="flex items-center gap-2 px-2.5 py-2">
                          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-stone-700">{file.file_name}</span>
                          <button type="button" onClick={() => setRequestAttachments(files => files.filter(f => f.storage_path !== file.storage_path))}
                            className="text-[11px] font-semibold text-red-500 hover:text-red-700">Remove</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {itemForm.project_type === "income" && (
                <div>
                  <label className={stmtLabel}>Grant or agreement</label>
                  {itemForm.document_name ? (
                    <div className="flex items-center gap-2 rounded-lg border border-[#dce9fb] bg-[#f5f9ff] px-3 py-1.5">
                      <Paperclip size={12} className="shrink-0 text-[#4a6da7]" />
                      <span className="flex-1 truncate text-xs text-stone-600">{itemForm.document_name}</span>
                      <button onClick={() => setItemForm(f => ({ ...f, document_url: "", document_name: "" }))}
                        className="text-xs text-red-400 hover:text-red-600">Remove</button>
                    </div>
                  ) : (
                    <label className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-stone-300 py-1.5 text-xs text-stone-400 transition-colors hover:border-[#4a6da7] ${uploadingDoc ? "pointer-events-none opacity-50" : ""}`}>
                      <input type="file" className="hidden"
                        accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                        disabled={uploadingDoc}
                        onChange={e => { const f = e.target.files?.[0]; if (f) uploadDoc(f); }} />
                      <Paperclip size={12} />
                      {uploadingDoc ? "Uploading…" : "PDF, Word or image"}
                    </label>
                  )}
                </div>
              )}

              {/* A budget of nothing is not the same as no budget, and the
                  difference runs the wrong way round from what people expect:
                  with no line at all a payment counts as unbudgeted and goes
                  through, while a line set to zero refuses every one. Said here
                  because this is the moment somebody creates one by leaving the
                  amount blank. */}
              {itemForm.project_type === "expense" && !(itemForm.estimated_expenses || 0) && (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
                  <strong>Zero budget.</strong> Every payment against this line will be refused and
                  sent up to the body above. If you mean &ldquo;not decided yet&rdquo;, leave the
                  line out until it is — spending then counts as unbudgeted rather than blocked.
                </p>
              )}

              {!canWriteLines && (
                <p className="rounded-lg border border-[#dce9fb] bg-[#f5f9ff] px-3 py-2 text-[11px] leading-relaxed text-stone-600">
                  This is a <strong>request</strong>, not a live change. It is sent to the
                  <strong> Treasurer</strong>; only the Treasurer can approve or decline it, and
                  the decision must cite the relevant EXCO resolution.
                </p>
              )}
            </div>

            <div className="sticky bottom-0 flex gap-2 rounded-b-xl border-t border-[#dce9fb] bg-white px-5 py-3">
              <button onClick={() => setItemModal(null)}
                className="flex-1 rounded-lg bg-stone-100 py-2 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-200">
                Cancel
              </button>
              <button onClick={saveItem}
                disabled={saving || !itemForm.project_name.trim() || uploadingDoc}
                className="flex-1 rounded-lg bg-[#4a6da7] py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3d5a8f] disabled:bg-stone-300">
                {saving
                  ? "Saving…"
                  : canWriteLines
                  ? (itemModal.mode === "add" ? "Add line" : "Save changes")
                  : "Submit for Treasurer approval"}
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ── Start a year from one already on record ──────────────────────
          Suggestions, not a copy: see openCarryForward. */}
      {carryOpen && (() => {
        const chosen = carryRows.filter(r => r.include && r.project_name.trim());
        const total = chosen.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
            onClick={() => !copying && setCarryOpen(false)}>
            <div onClick={e => e.stopPropagation()}
              className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-[0_24px_70px_rgba(22,51,94,0.28)]">

              <div className="flex items-start justify-between gap-3 border-b border-[#dce9fb] px-5 py-4">
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-stone-800">
                    Start {selectedYear} from an earlier year
                  </h3>
                  <p className="mt-0.5 text-xs leading-relaxed text-stone-500">
                    {selectedMinistry} &middot; these are suggestions. Untick what has finished,
                    change what has moved, add what is new &mdash; nothing reaches the budget until
                    you accept the list.
                  </p>
                </div>
                <button onClick={() => setCarryOpen(false)} disabled={copying}
                  className="shrink-0 rounded p-1 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700">
                  <XIcon size={17} />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 bg-stone-50 px-5 py-2.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                  Based on
                </label>
                <select value={carrySource}
                  onChange={e => {
                    const y = Number(e.target.value);
                    setCarrySource(y);
                    setCarryRows(rowsFromYear(y, carryPool));
                  }}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[13px] outline-none focus:border-[#2f5b9c]">
                  {carryYears.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
                <button onClick={() => setCarryRows(rows => rows.map(r => ({ ...r, include: true })))}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition-colors hover:bg-stone-100">
                  Tick all
                </button>
                <button onClick={() => setCarryRows(rows => rows.map(r => ({ ...r, include: false })))}
                  className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition-colors hover:bg-stone-100">
                  Untick all
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-3">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-[#c4d8f2] text-[10px] uppercase tracking-[0.09em] text-[#4a6483]">
                      <th className="w-8 py-1.5"></th>
                      <th className="py-1.5 text-left font-semibold">Line</th>
                      <th className="w-32 py-1.5 text-left font-semibold">Kind</th>
                      <th className="w-32 py-1.5 text-right font-semibold">{selectedYear} (RM)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {carryRows.map(r => (
                      <tr key={r.key} className={`border-b border-stone-100 align-top ${r.include ? "" : "opacity-45"}`}>
                        <td className="py-1.5">
                          <input type="checkbox" checked={r.include}
                            onChange={e => patchCarryRow(r.key, { include: e.target.checked })}
                            className="mt-1.5 h-4 w-4 accent-[#4a6da7]" />
                        </td>
                        <td className="py-1.5 pr-2">
                          <input value={r.project_name}
                            onChange={e => patchCarryRow(r.key, { project_name: e.target.value })}
                            placeholder="Name this line"
                            className="w-full rounded-lg border border-stone-200 px-2 py-1 outline-none focus:border-[#2f5b9c]" />
                          {/* Carried twice makes two lines, and two lines of the
                              same name split the spending between them. */}
                          {r.already && (
                            <span className="mt-0.5 block text-[10px] font-semibold text-amber-600">
                              Already in {selectedYear} &mdash; ticking this adds a second line
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 pr-2">
                          <select value={r.project_type}
                            onChange={e => patchCarryRow(r.key, { project_type: e.target.value as "expense" | "income" })}
                            className="w-full rounded-lg border border-stone-200 px-1.5 py-1 outline-none focus:border-[#2f5b9c]">
                            <option value="expense">Expenditure</option>
                            <option value="income">Income</option>
                          </select>
                        </td>
                        <td className="py-1.5">
                          <input type="number" min="0" step="0.01" inputMode="decimal" value={r.amount}
                            onChange={e => patchCarryRow(r.key, { amount: e.target.value })}
                            className="w-full rounded-lg border border-stone-200 px-2 py-1 text-right tabular-nums outline-none focus:border-[#2f5b9c]" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <button onClick={addCarryRow}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-stone-300 px-3 py-1.5 text-[12px] font-semibold text-stone-600 transition-colors hover:border-[#4a6da7] hover:text-[#4a6da7]">
                  <Plus size={13} /> Add a line that is new this year
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#dce9fb] bg-white px-5 py-3">
                <span className="text-[12px] text-stone-500">
                  <strong className="text-stone-800">{chosen.length}</strong> line{chosen.length === 1 ? "" : "s"}
                  {" \u00b7 "}<span className="tabular-nums font-semibold text-stone-800">{formatCurrency(total)}</span>
                </span>
                <div className="flex gap-2">
                  <button onClick={() => setCarryOpen(false)} disabled={copying}
                    className="rounded-lg bg-stone-100 px-4 py-2 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-200 disabled:opacity-50">
                    Cancel
                  </button>
                  <button onClick={commitCarryForward} disabled={copying || chosen.length === 0}
                    className="rounded-lg bg-[#4a6da7] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3d5a8f] disabled:bg-stone-300">
                    {copying ? "Adding\u2026" : `Add ${chosen.length} line${chosen.length === 1 ? "" : "s"} to ${selectedYear}`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Review Change Request Modal ── */}
      {reviewModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md">
            <div className="p-5 border-b border-stone-100 flex items-center justify-between">
              <h3 className="font-bold text-stone-800">Review Change Request</h3>
              <button onClick={() => setReviewModal(null)} className="text-stone-400 hover:text-stone-600 transition-colors">
                <XIcon size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="bg-stone-50 rounded-lg p-4 space-y-2.5 text-sm">
                <div className="flex justify-between items-center">
                  <span className="text-stone-500">Action</span>
                  <span className={`font-semibold px-2 py-0.5 rounded-full text-xs ${
                    reviewModal.change_type === "add" ? "bg-green-100 text-green-700"
                    : reviewModal.change_type === "edit" ? "bg-blue-100 text-blue-700"
                    : "bg-red-100 text-red-700"
                  }`}>
                    {reviewModal.change_type === "add" ? "Add New Project" : reviewModal.change_type === "edit" ? "Edit Project" : "Delete Project"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500">Project</span>
                  <span className="font-semibold">{String(reviewModal.proposed_data?.project_name ?? "")}</span>
                </div>
                {reviewModal.change_type !== "delete" && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-stone-500">Type</span>
                      <span className="capitalize">{String(reviewModal.proposed_data?.project_type ?? "—")}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-stone-500">Budget Amount</span>
                      <span className="font-semibold">
                        {formatCurrency((Number(reviewModal.proposed_data?.estimated_income) || 0) + (Number(reviewModal.proposed_data?.estimated_expenses) || 0))}
                      </span>
                    </div>
                    {reviewModal.proposed_data?.description && (
                      <div className="pt-2 border-t border-stone-200">
                        <span className="text-stone-500 text-xs block mb-1">Description</span>
                        <span className="text-stone-700 text-xs">{String(reviewModal.proposed_data.description)}</span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex justify-between pt-2 border-t border-stone-200">
                  <span className="text-stone-500">Requested by</span>
                  <span className="text-stone-700">{reviewModal.requested_by}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500">Date</span>
                  <span>{new Date(reviewModal.requested_at).toLocaleDateString("en-MY")}</span>
                </div>
              </div>

              <ResolutionPicker
                value={resolutionId}
                onChange={(id, cite) => { setResolutionId(id); setResolutionCite(cite); }}
                role={userRole}
                suggestSubject={`${String(reviewModal.proposed_data?.project_name ?? "Budget change")} — ${reviewModal.ministry}`}
                suggestMinistry={reviewModal.ministry}
                suggestAmount={Number(reviewModal.proposed_data?.estimated_expenses ?? 0)
                            || Number(reviewModal.proposed_data?.estimated_income ?? 0) || null}
                hint="A change to an approved budget changes what the EXCO approved, so it carries the same authority. Required either way — approving or declining."
              />

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">Reason <span className="text-stone-400 font-normal">(required if declining)</span></label>
                <textarea
                  value={rejectionReason}
                  onChange={e => setRejectionReason(e.target.value)}
                  rows={2}
                  placeholder="Reason for rejection (optional)…"
                  className="w-full border-2 border-stone-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#2f5b9c] resize-none"
                />
              </div>
            </div>

            <div className="p-5 border-t border-stone-100 flex gap-3">
              <button
                onClick={() => rejectChangeRequest(reviewModal)}
                className="flex-1 py-2.5 rounded-lg bg-red-100 hover:bg-red-200 text-red-700 font-semibold text-sm transition-colors"
              >
                Reject
              </button>
              <button
                onClick={() => approveChangeRequest(reviewModal)}
                disabled={saving}
                className="flex-1 py-2.5 rounded-lg bg-green-600 hover:bg-green-700 disabled:bg-stone-300 text-white font-semibold text-sm transition-colors"
              >
                {saving ? "Applying…" : "Approve & Apply"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
