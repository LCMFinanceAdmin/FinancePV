"use client";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { sameBudgetLine } from "@/lib/budget-line";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/ui/badge";
import { BudgetImpact } from "@/components/budget/budget-impact";
import { ApprovalPath } from "@/components/ui/approval-path";
import { ScrollMoreHint } from "@/components/ui/scroll-more-hint";
import { formatCurrency, formatDate, getLOATier, computedBadgeStatus, reachedSignatories } from "@/lib/utils";
import { PVAttachments } from "@/components/pv/pv-attachments";
import type { PV } from "@/lib/types";
import {
  CheckCircle, XCircle, X, Building2, TrendingDown, Wallet,
  ExternalLink, RotateCcw, Search, PenLine, Trash2, KeyRound,
  Link2 as LinkIcon, Paperclip, ChevronDown,
} from "lucide-react";
import Link from "next/link";
import { NotificationsOptIn } from "@/components/notifications-optin";
import { PVSummary, PVGroupSummary } from "@/components/pv/pv-summary";
import { PaidArchive } from "@/components/pv/paid-archive";
import { chipRow } from "@/lib/table-styles";


interface BudgetSummary {
  project_name: string;
  estimated_income: number;
  estimated_expenses: number;
  spent: number;
  pending: number;
}

// A change to a budget already in force. The ministry cannot make it itself
// once its budget is approved -- the page turns the edit into one of these --
// and it sits here until one of the officers decides it.
interface BudgetChangeRequest {
  id: string;
  ministry: string;
  change_type: string;
  proposed_data: Record<string, unknown> | null;
  requested_by: string;
  requested_at: string;
}

interface PinModal { pvIds: string[]; action: "APPROVED" | "REJECTED"; }
interface MinistryPopup { ministry: string; pvAmount: number; }
interface BulkRun { id: string; group_name: string; pv_ids: string[]; total_amount: number; is_master?: boolean; child_group_names?: string[]; }

type PVWithBulk = Partial<PV> & { bulk_run_id?: string; bulk_group?: string; master_run_id?: string; master_name?: string };

const SIGNATORY_ROLES = ["BISHOP", "TREASURER", "SECRETARY", "GENERAL_MANAGER"];

function ActionBtn({ label, icon, color, loading, onClick }: {
  label: string; icon?: React.ReactNode; color: "green" | "red" | "gray";
  loading?: boolean; onClick: () => void;
}) {
  const cls = {
    green: "bg-green-600 hover:bg-green-700 text-white",
    red:   "bg-red-500   hover:bg-red-600   text-white",
    gray:  "bg-stone-100 hover:bg-stone-200  text-stone-600 border border-stone-200",
  }[color];
  return (
    // Portrait phones are tight, so the label collapses to just the icon on
    // mobile (with an aria-label/title so it's still clear); full text at sm+.
    <button onClick={onClick} disabled={loading} aria-label={label} title={label}
      className={`flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 sm:py-1.5 rounded-lg ${cls} disabled:opacity-50 transition-colors whitespace-nowrap`}>
      {icon}<span className="hidden sm:inline">{label}</span>
    </button>
  );
}

/**
 * The supporting documents, folded away until asked for.
 *
 * Its own state per voucher rather than a set held by the page: the queue is a
 * list of independent decisions, and one card opening is nobody else's business.
 */
function PVDocs({ urls }: { urls: string[] }) {
  const [open, setOpen] = useState(false);
  if (urls.length === 0) return null;
  return (
    <div className="mt-1.5">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2 py-1 text-[10px] font-semibold text-stone-600 transition-colors hover:bg-stone-200">
        <Paperclip size={10} />
        {urls.length} Doc{urls.length === 1 ? "" : "s"}
        <ChevronDown size={10} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </button>
      {open && <PVAttachments urls={urls} className="mt-2" />}
    </div>
  );
}

/** The views the queue offers. "pending" is the General Manager's alone. */
type Tab = "pending" | "pending_signatory" | "approved" | "paid" | "rejected";

export default function SignatoryPage() {
  const supabase = createClient();
  const [pvs, setPvs] = useState<PVWithBulk[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedBulk, setExpandedBulk] = useState<Set<string>>(new Set());
  const [pinModal, setPinModal] = useState<PinModal | null>(null);
  const [pin, setPin] = useState("");
  const [remarks, setRemarks] = useState("");
  const [acting, setActing] = useState(false);
  const [toast, setToast] = useState("");
  const [toastOk, setToastOk] = useState(true);
  const [ministryPopup, setMinistryPopup] = useState<MinistryPopup | null>(null);
  const [budgetRows, setBudgetRows] = useState<BudgetSummary[]>([]);
  const [budgetRequests, setBudgetRequests] = useState<BudgetChangeRequest[]>([]);
  const [budgetLoading, setBudgetLoading] = useState(false);
  const [currentUser, setCurrentUser] = useState<{ email: string; role: string } | null>(null);
  const [reverting, setReverting] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [ministryFilter, setMinistryFilter] = useState("All Ministries");
  const [ministries, setMinistries] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<Tab>("pending_signatory");
  // Paid replaces the list entirely rather than filtering it, so several
  // blocks below need to know.
  const isPaidView = statusFilter === "paid";

  // Self-service approval-PIN management
  const [hasPin, setHasPin] = useState(false);
  const [showPinChange, setShowPinChange] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [newPinConfirm, setNewPinConfirm] = useState("");
  const [savingPin, setSavingPin] = useState(false);

  // Signature state
  const [savedSig, setSavedSig] = useState("");          // user's saved_signature from DB
  const [showSigCapture, setShowSigCapture] = useState(false);
  const [pendingApprove, setPendingApprove] = useState<PinModal | null>(null);
  const [capturedSig, setCapturedSig] = useState("");
  const [savingSig, setSavingSig] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [{ data: { user: authUser } }, { data: pvData }, { data: bulkData },
             { data: changeReqs }] = await Promise.all([
        supabase.auth.getUser(),
        supabase
          .from("pvs")
          .select("id,pv_no,pv_type,status,amount,payee_name,ministry,project,dept,purpose,reference_pv_id,reference_pv_no,reference_note,submitted_at,approvals,payment_type,loa_required,loa_label,submitted_by_email,applicant_name,paid_at,payment_method,attachments,admin_comment")
          .in("status", ["PENDING_SIGNATORY", "REVIEWED", "MINISTRY_VERIFIED", "APPROVED", "PAID", "GM_REVIEW", "REJECTED", "REJECTED_HEAD", "CANCELLED"])
          .order("submitted_at", { ascending: false }),
        supabase.from("bulk_pv_runs").select("id,group_name,pv_ids,total_amount,is_master,child_group_names"),
        // Budget changes waiting on an officer. Asked for here because the
        // board is told once, by notification, and after that a request was
        // only findable by opening the one ministry's budget page -- so a
        // notification cleared or missed left the ministry waiting on a
        // decision nobody could see was outstanding. RLS already limits these
        // to people who may decide them, so no role test is needed to fetch.
        supabase
          .from("budget_change_requests")
          .select("id,ministry,change_type,proposed_data,requested_by,requested_at")
          .eq("status", "pending")
          .order("requested_at", { ascending: true }),
      ]);
      setBudgetRequests((changeReqs ?? []) as BudgetChangeRequest[]);

      if (authUser) {
        // The role comes from get_my_security_context, not from a user_roles
        // lookup on the address typed at the login screen.
        //
        // Somebody may be on the directory under two addresses -- an office one
        // and their own. The lookup this replaced matched user_roles.email
        // against the raw login address, found nothing when they used the other
        // one, and fell back to "STAFF". On this page that is not a cosmetic
        // wrong label: STAFF is not in SIGNATORY_ROLES, so a Bishop, Treasurer
        // or Secretary arriving by their second address was shown a page with
        // none of their own approvals on it and no way to sign.
        //
        // get_my_security_context resolves the address (migration 316) and
        // already returns role alongside has_pin and saved_signatures, so this
        // is one query fewer as well. lib/user-profile has resolved all along;
        // this page was the one that did not.
        const { data: security } = await supabase.rpc("get_my_security_context").single();
        const role = (security as { role?: string } | null)?.role ?? "STAFF";
        setCurrentUser({ email: authUser.email!, role });
        setStatusFilter(role === "GENERAL_MANAGER" ? "pending" : "pending_signatory");
        setHasPin(!!(security as { has_pin?: boolean } | null)?.has_pin);
        const sigs = (security as { saved_signatures?: Record<string, string> | null } | null)
          ?.saved_signatures;
        const roleSig = sigs?.[role] ?? "";
        if (roleSig) setSavedSig(roleSig);
      }

      // Hierarchy: Master → Bulk PV (child batch) → individual PV.
      // Map each PV to its CHILD bulk run (LMB, Allowances, …); separately
      // record which master, if any, that child batch rolls up into.
      const allRuns = (bulkData ?? []) as BulkRun[];
      const masters = allRuns.filter(r => r.is_master);
      const childGroupToMaster: Record<string, { id: string; name: string }> = {};
      for (const m of masters) {
        const mname = m.group_name.replace(/^MASTER:\s*/i, "");
        for (const cn of (m.child_group_names ?? [])) childGroupToMaster[cn] = { id: m.id, name: mname };
      }
      const bulkMap: Record<string, BulkRun> = {};
      for (const run of allRuns.filter(r => !r.is_master)) {
        for (const pvId of run.pv_ids) bulkMap[pvId] = run;
      }
      // Fallback: PVs that only exist in a master record (no child batch found)
      for (const m of masters) {
        for (const pvId of m.pv_ids) if (!bulkMap[pvId]) bulkMap[pvId] = m;
      }

      const withBulk: PVWithBulk[] = (pvData ?? []).map(pv => {
        const run = bulkMap[pv.id];
        const master = run && !run.is_master ? childGroupToMaster[run.group_name] : undefined;
        return {
          ...pv,
          bulk_run_id: run?.id,
          bulk_group: run?.group_name,
          master_run_id: master?.id,
          master_name: master?.name,
        };
      });

      setPvs(withBulk);

      // Auto-expand all bulk groups
      const bulkRunIds = [...new Set((bulkData ?? []).map((r: BulkRun) => r.id))];
      if (bulkRunIds.length > 0) setExpandedBulk(new Set(bulkRunIds));

      // Collect unique ministries for filter
      const mins = [...new Set((pvData ?? []).map((p: { ministry?: string }) => p.ministry).filter(Boolean))] as string[];
      setMinistries(mins.sort());
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  async function revertPv(pvId: string) {
    setReverting(pvId);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/signatory-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ pv_id: pvId, action: "REVERT" }),
      });
      const data = await res.json();
      if (!res.ok) { showToast(data.error || "Revert failed", false); return; }
      showToast("Approval reverted");
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Revert failed", false);
    } finally {
      setReverting(null);
    }
  }

  function showToast(msg: string, ok = true) {
    setToast(msg); setToastOk(ok);
    setTimeout(() => setToast(""), 3500);
  }

  // Self-service: set or change your own 6-digit approval PIN. Uses set-pin in
  // self mode (no target_user_id) so nobody else — not even Finance — sees it.
  async function saveMyPin() {
    if (!/^\d{6}$/.test(newPin)) { showToast("PIN must be exactly 6 digits", false); return; }
    if (newPin !== newPinConfirm) { showToast("PINs do not match", false); return; }
    setSavingPin(true);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/set-pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ pin: newPin }),
      });
      const data = await res.json();
      if (!res.ok) { showToast(data.error || "Couldn't save PIN", false); return; }
      setHasPin(true);
      setShowPinChange(false);
      setNewPin(""); setNewPinConfirm("");
      showToast("Your approval PIN has been updated");
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Couldn't save PIN", false);
    } finally {
      setSavingPin(false);
    }
  }

  function openPin(pvIds: string[], action: "APPROVED" | "REJECTED") {
    if (action === "APPROVED" && !savedSig) {
      // No saved signature — capture it first, then proceed to PIN
      setPendingApprove({ pvIds, action });
      setCapturedSig("");
      setShowSigCapture(true);
      return;
    }
    setPinModal({ pvIds, action });
    setPin(""); setRemarks("");
  }

  // Canvas drawing helpers
  function getCanvasPoint(e: React.MouseEvent | React.TouchEvent) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const src = "touches" in e ? e.touches[0] : e;
    return { x: src.clientX - rect.left, y: src.clientY - rect.top };
  }
  function startDraw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault();
    isDrawingRef.current = true;
    lastPtRef.current = getCanvasPoint(e);
  }
  function draw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault();
    if (!isDrawingRef.current) return;
    const pt = getCanvasPoint(e);
    if (!pt) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx || !lastPtRef.current) return;
    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
    setCapturedSig(canvas!.toDataURL());
  }
  function endDraw() { isDrawingRef.current = false; lastPtRef.current = null; }
  function clearCanvas() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx || !canvas) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setCapturedSig("");
  }

  async function confirmSigCapture() {
    if (!capturedSig) return;
    setSavingSig(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user && currentUser) {
        await supabase.rpc("save_my_role_signature", {
          signature_role: currentUser.role,
          signature_data: capturedSig,
        });
        setSavedSig(capturedSig);
      }
    } finally {
      setSavingSig(false);
      setShowSigCapture(false);
      if (pendingApprove) {
        setPinModal(pendingApprove);
        setPendingApprove(null);
        setPin(""); setRemarks("");
      }
    }
  }

  async function submitPin() {
    if (!pinModal) return;
    if (pinModal.action === "REJECTED" && !remarks.trim()) {
      showToast("Remarks are required for rejection", false); return;
    }
    setActing(true);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      const results = await Promise.all(
        pinModal.pvIds.map(async pvId => {
          const body: Record<string, unknown> = { pv_id: pvId, action: pinModal.action, remarks, pin };
          if (pinModal.action === "APPROVED" && savedSig) body.signature_data = savedSig;
          const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/signatory-action`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
            body: JSON.stringify(body),
          });
          const result = await res.json();
          return { ok: res.ok, error: result.error as string | undefined };
        })
      );
      const successCount = results.filter(r => r.ok).length;
      const lastError = results.find(r => !r.ok)?.error ?? "";
      setPinModal(null);
      if (successCount > 0) {
        showToast(`${successCount} PV${successCount > 1 ? "s" : ""} ${pinModal.action === "APPROVED" ? "approved" : "rejected"} successfully`);
        // Optimistically remove acted-on PVs from the queue
        setPvs(prev => prev.filter(pv => !pinModal.pvIds.includes(pv.id!)));
      }
      if (lastError) showToast(lastError, false);
      if (successCount === 0) await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Action failed", false);
    } finally {
      setActing(false);
    }
  }

  async function openMinistryPopup(ministry: string, pvAmount: number) {
    setMinistryPopup({ ministry, pvAmount });
    setBudgetRows([]); setBudgetLoading(true);
    try {
      const [{ data: items }, { data: spentPvs }, { data: pendingPvs }] = await Promise.all([
        supabase.from("budget_items").select("project_name,estimated_income,estimated_expenses").eq("ministry", ministry),
        supabase.from("pvs").select("project,amount").eq("ministry", ministry).in("status", ["APPROVED", "PAID"]),
        supabase.from("pvs").select("project,amount").eq("ministry", ministry)
          .in("status", ["PENDING_HEAD", "PENDING", "REVIEWED", "MINISTRY_VERIFIED", "PENDING_SIGNATORY"]),
      ]);
      // Totalled through the shared comparison rather than a map keyed on the
      // raw project string. A voucher typed "Vietnam  5" belongs to the same
      // line as "Vietnam 5", and keying on the text meant it quietly belonged
      // to neither — see lib/budget-line.
      const totalFor = (line: string, list: { project: string | null; amount: number | null }[] | null) =>
        (list ?? []).reduce((sum, p) => sameBudgetLine(p.project, line) ? sum + (p.amount ?? 0) : sum, 0);
      setBudgetRows((items ?? []).map(item => ({
        project_name: item.project_name,
        estimated_income: item.estimated_income ?? 0,
        estimated_expenses: item.estimated_expenses ?? 0,
        spent: totalFor(item.project_name, spentPvs),
        pending: totalFor(item.project_name, pendingPvs),
      })));
    } finally { setBudgetLoading(false); }
  }

  const isGM = currentUser?.role === "GENERAL_MANAGER";

  const gmHasApproved = useCallback((pv: { approvals?: { role: string; action: string }[] }) =>
    (pv.approvals ?? []).some(a => a.role === "GENERAL_MANAGER" && a.action === "APPROVED")
  , []);

  // GM Pending = REVIEWED/MINISTRY_VERIFIED where GM has NOT yet acted
  const pendingPvsAll = useMemo(() => pvs.filter(pv =>
    (["REVIEWED", "MINISTRY_VERIFIED"].includes(pv.status ?? "") && !(isGM && gmHasApproved(pv))) ||
    (isGM && pv.status === "GM_REVIEW")
  ), [pvs, isGM, gmHasApproved]);

  // Pending Signatory Approval:
  //   - PENDING_SIGNATORY status (backend set it after GM verified)
  //   - For GM: also includes REVIEWED/MINISTRY_VERIFIED where GM already approved but backend hasn't updated status yet
  const pendingSignatoryPvsAll = useMemo(() =>
    pvs.filter(pv =>
      pv.status === "PENDING_SIGNATORY" ||
      (isGM && ["REVIEWED", "MINISTRY_VERIFIED"].includes(pv.status ?? "") && gmHasApproved(pv))
    )
  , [pvs, isGM, gmHasApproved]);
  // Vouchers that were turned down. Only those that got as far as the signing
  // officers: one rejected by the EXCO or by Finance was never theirs, and the
  // Approvals list stopped showing those in October 2026 — this is the same
  // rule, so the two cannot say different things about the same voucher.
  const rejectedPvsAll = useMemo(
    () => pvs.filter(pv => ["REJECTED", "REJECTED_HEAD", "CANCELLED"].includes(pv.status ?? "")
                        && reachedSignatories(pv)),
    [pvs]);
  const approvedPvsAll         = useMemo(() => pvs.filter(pv => pv.status === "APPROVED"), [pvs]);
  const paidPvsAll             = useMemo(() => pvs.filter(pv => pv.status === "PAID"), [pvs]);

  const activePvsForTab = useMemo(() =>
    statusFilter === "pending"           ? pendingPvsAll :
    statusFilter === "pending_signatory" ? pendingSignatoryPvsAll :
    statusFilter === "approved"          ? approvedPvsAll :
    statusFilter === "rejected"          ? rejectedPvsAll :
    paidPvsAll,
  [statusFilter, pendingPvsAll, pendingSignatoryPvsAll, approvedPvsAll, paidPvsAll, rejectedPvsAll]);

  const { bulkGroups, standalones } = useMemo(() => {
    const groups: Record<string, { runId: string; groupName: string; pvs: PVWithBulk[]; masterRunId?: string; masterName?: string }> = {};
    const standalones: PVWithBulk[] = [];
    for (const pv of activePvsForTab) {
      if (pv.bulk_run_id && pv.bulk_group) {
        if (!groups[pv.bulk_run_id]) groups[pv.bulk_run_id] = { runId: pv.bulk_run_id, groupName: pv.bulk_group, pvs: [], masterRunId: pv.master_run_id, masterName: pv.master_name };
        groups[pv.bulk_run_id].pvs.push(pv);
      } else standalones.push(pv);
    }
    return { bulkGroups: Object.values(groups), standalones };
  }, [activePvsForTab]);

  // Parse search query — supports amount (exact/range/>/<), date, and keywords
  function matchesSearch(pv: PVWithBulk, rawSearch: string): boolean {
    if (!rawSearch) return true;
    const q = rawSearch.trim();

    // Amount: >500, <2000, 500-2000, or bare number
    const amountGt = q.match(/^>(\d+(?:\.\d+)?)$/);
    const amountLt = q.match(/^<(\d+(?:\.\d+)?)$/);
    const amountRange = q.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
    const amountExact = q.match(/^(\d+(?:\.\d+)?)$/);
    if (amountGt) return (pv.amount ?? 0) > parseFloat(amountGt[1]);
    if (amountLt) return (pv.amount ?? 0) < parseFloat(amountLt[1]);
    if (amountRange) return (pv.amount ?? 0) >= parseFloat(amountRange[1]) && (pv.amount ?? 0) <= parseFloat(amountRange[2]);
    if (amountExact) return Math.abs((pv.amount ?? 0) - parseFloat(amountExact[1])) < 0.01;

    // Date: "13 Jun", "Jun 2026", "2026-06-13", etc.
    const submittedDate = pv.submitted_at ? new Date(pv.submitted_at) : null;
    if (submittedDate) {
      const dateStr = submittedDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toLowerCase();
      const isoStr = submittedDate.toISOString().slice(0, 10);
      if (dateStr.includes(q.toLowerCase()) || isoStr.includes(q)) return true;
    }

    // Keyword fallback
    const lq = q.toLowerCase();
    return !!(pv.pv_no?.toLowerCase().includes(lq) || pv.payee_name?.toLowerCase().includes(lq) ||
      pv.ministry?.toLowerCase().includes(lq) || pv.purpose?.toLowerCase().includes(lq));
  }

  // Apply search + ministry filter to standalone PVs
  const filteredStandalones = standalones.filter(pv => {
    if (ministryFilter !== "All Ministries" && pv.ministry !== ministryFilter) return false;
    return matchesSearch(pv, search);
  });

  const filteredBulkGroups = bulkGroups.filter(g => {
    if (ministryFilter !== "All Ministries" && !g.pvs.some(p => p.ministry === ministryFilter)) return false;
    if (!search) return true;
    // For bulk groups: match group name, or any PV in the group
    const q = search.trim();
    const amountMatch = /^[><!0-9]/.test(q);
    if (amountMatch) return g.pvs.some(p => matchesSearch(p, q));
    return g.groupName.toLowerCase().includes(q.toLowerCase()) || g.pvs.some(p => matchesSearch(p, q));
  });

  // Roll child bulk batches up under their master (Master → Bulk → PVs).
  type BulkGroup = typeof filteredBulkGroups[number];
  const masterContainersMap: Record<string, { masterRunId: string; masterName: string; groups: BulkGroup[] }> = {};
  const orphanBulkGroups: BulkGroup[] = [];
  for (const g of filteredBulkGroups) {
    if (g.masterRunId) {
      (masterContainersMap[g.masterRunId] ??= { masterRunId: g.masterRunId, masterName: g.masterName ?? "", groups: [] }).groups.push(g);
    } else orphanBulkGroups.push(g);
  }
  const masterContainers = Object.values(masterContainersMap);

  const totalBudget = budgetRows.reduce((s, r) => s + r.estimated_income, 0);
  const totalSpent  = budgetRows.reduce((s, r) => s + r.spent, 0);
  const currentBalance = totalBudget - totalSpent;
  const afterBalance = currentBalance - (ministryPopup?.pvAmount ?? 0);

  const isSignatoryUser = currentUser ? SIGNATORY_ROLES.includes(currentUser.role) : false;

  function PVCard({ pv, compact = false }: { pv: PVWithBulk; compact?: boolean }) {
    const loa = getLOATier(pv.amount ?? 0, pv.payment_type);
    const approvals: { role: string; action: string; email?: string; name?: string }[] = pv.approvals ?? [];
    const signatoryApprovals = approvals.filter(
      a => ["BISHOP", "TREASURER", "SECRETARY"].includes(a.role) && a.action === "APPROVED"
    );
    // Match by role only — never by email — to avoid false positives when the same
    // person switches between Finance Executive and GM via the test role switcher.
    const userApproval = currentUser
      ? approvals.find(a =>
          ["APPROVED", "REJECTED"].includes(a.action) && a.role === currentUser.role
        )
      : undefined;
    const userHasActed = !!userApproval;

    // GM can only revert if no Bishop/Treasurer/Secretary has approved yet.
    const canRevert = userHasActed && (
      currentUser?.role !== "GENERAL_MANAGER" ||
      signatoryApprovals.length === 0
    );

    // Non-GM signatories only act on PENDING_SIGNATORY (GM already approved).
    // GM acts on REVIEWED/MINISTRY_VERIFIED (LCM) or GM_REVIEW (BAM).
    const isRelevantForRole =
      currentUser?.role === "GENERAL_MANAGER"
        ? pv.status === "REVIEWED" || pv.status === "MINISTRY_VERIFIED" || pv.status === "GM_REVIEW"
        : pv.status === "PENDING_SIGNATORY" || pv.status === "MINISTRY_VERIFIED";

    // A church-officer signatory (Bishop / Treasurer / Secretary) who has
    // already signed can retract their approval even after the PV is fully
    // APPROVED — reverting drops it back to PENDING_SIGNATORY so it can be
    // re-signed. Not allowed once the PV is paid or cancelled.
    const isFinalised = ["PAID", "CANCELLED"].includes(pv.status ?? "");
    const canRetractApproved =
      userHasActed && !isFinalised &&
      currentUser != null && ["BISHOP", "TREASURER", "SECRETARY"].includes(currentUser.role) &&
      (pv.status === "APPROVED" || pv.status === "REJECTED");

    return (
      <div className={`bg-white ${compact ? "border-t border-stone-100" : "border border-stone-200 rounded-xl shadow-sm"} hover:border-[#4a6da7]/40 hover:shadow-sm transition-all`}>
        <div className="px-3 py-2.5">
          <PVSummary
            id={pv.id}
            pvNo={pv.pv_no}
            payee={pv.payee_name}
            amount={pv.amount ?? 0}
            ministry={pv.ministry}
            purpose={pv.purpose}
            date={pv.submitted_at}
            badge={<StatusBadge status={computedBadgeStatus(pv)} size="lg" />}
            budget={isSignatoryUser && !userHasActed && isRelevantForRole ? (
              <BudgetImpact
                variant="expandable"
                className="!px-2 !py-0.5 !text-[12px]"
                ministry={pv.ministry}
                projectName={(pv as PVWithBulk & { project?: string }).project ?? null}
                amount={pv.amount ?? 0}
                excludePvId={pv.id}
                date={(pv as PVWithBulk & { date?: string }).date ?? null}
              />
            ) : undefined}
            onMinistryClick={pv.ministry
              ? () => openMinistryPopup(pv.ministry!, pv.amount ?? 0)
              : undefined}
          />

          {/* The receipts. Deciding on a claim without them meant opening the
              voucher in another tab, which is why they were on the Approvals
              list and not here — and why people used that list instead. */}
          <PVDocs urls={((pv as PVWithBulk & { attachments?: string[] }).attachments) ?? []} />

          {/* Why it was turned down, on the voucher that was turned down. */}
          {["REJECTED", "REJECTED_HEAD", "CANCELLED"].includes(pv.status ?? "")
            && (pv as PVWithBulk & { admin_comment?: string }).admin_comment && (
            <p className="mt-1.5 rounded-lg bg-stone-50 px-2.5 py-1.5 text-[12px] leading-snug text-stone-600">
              <span className="font-semibold text-stone-500">Reason: </span>
              {(pv as PVWithBulk & { admin_comment?: string }).admin_comment}
            </p>
          )}

          {/* Why a second payment exists. Without this a correcting PV looks
              like a duplicate at exactly the moment someone is deciding. */}
          {pv.reference_pv_no && (
            <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-[#eef4fd] px-2 py-1 text-[10.5px] text-stone-600">
              <LinkIcon size={11} className="mt-0.5 shrink-0 text-[#4a6da7]" />
              <span>
                Relates to{" "}
                {pv.reference_pv_id ? (
                  <Link href={`/my-pvs/${pv.reference_pv_id}`}
                    className="font-semibold text-[#2563eb] hover:underline">{pv.reference_pv_no}</Link>
                ) : (
                  <span className="font-semibold text-stone-700">{pv.reference_pv_no}</span>
                )}
                {pv.reference_note ? ` — ${pv.reference_note}` : ""}
              </span>
            </div>
          )}



          {/* Action row: buttons (left) · status/view (right) */}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-1.5"
            onClick={e => { e.preventDefault(); e.stopPropagation(); }}>
            {/* On a phone the approve/reject pair takes the full width for
                thumb reach, which leaves nothing for the signed count beside
                it — so that count drops to its own line rather than being
                overrun. Above sm they share the row as before. */}
            <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:flex-1">
              {isSignatoryUser && userHasActed && (isRelevantForRole || canRetractApproved) && (
                <>
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${userApproval!.action === "APPROVED" ? "bg-green-50 text-green-700 border-green-200" : "bg-red-50 text-red-600 border-red-200"}`}>
                    {userApproval!.action === "APPROVED" ? "✓ Approved" : "✕ Rejected"}
                  </span>
                  {canRevert && !isFinalised ? (
                    <ActionBtn color="gray" icon={<RotateCcw size={13} />} label="Retract"
                      loading={reverting === pv.id}
                      onClick={() => revertPv(pv.id!)} />
                  ) : (
                    <span className="text-[10px] text-stone-400 italic">
                      {currentUser?.role === "GENERAL_MANAGER" ? "Signatories signed" : "Locked"}
                    </span>
                  )}
                </>
              )}
              {isSignatoryUser && !userHasActed && isRelevantForRole && (
                <div className="flex flex-1 gap-2">
                  <button onClick={() => openPin([pv.id!], "APPROVED")}
                    aria-label="Approve" title="Approve"
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-green-600 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-green-700 sm:flex-none">
                    <CheckCircle size={14} /> Approve
                  </button>
                  <button onClick={() => openPin([pv.id!], "REJECTED")}
                    aria-label="Reject" title="Reject"
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-red-500 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-red-600 sm:flex-none">
                    <XCircle size={14} /> Reject
                  </button>
                </div>
              )}
            </div>

            <div className="flex w-full shrink-0 items-center justify-between gap-3 sm:w-auto sm:justify-end">
              {pv.status === "PAID" ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">✓ Paid</span>
                  {(pv as PVWithBulk & { paid_at?: string }).paid_at && (
                    <span className="text-[10px] text-stone-400 hidden sm:inline">{formatDate((pv as PVWithBulk & { paid_at?: string }).paid_at!)}</span>
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-[#4a6da7] font-semibold whitespace-nowrap">{signatoryApprovals.length}/{loa.required} signed</div>
              )}
              <Link href={`/my-pvs/${pv.id}`}
                className="flex items-center gap-1 text-[11px] text-stone-400 hover:text-[#4a6da7] transition-colors whitespace-nowrap">
                <ExternalLink size={11} /> <span className="hidden sm:inline">View full PV</span><span className="sm:hidden">View</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // A single Bulk PV batch card (green) — its individual PVs expand inside.
  // Reused both standalone and nested inside a Master container.
  function renderBulkGroup(group: BulkGroup) {
    const isExpanded = expandedBulk.has(group.runId);
    const groupTotal = group.pvs.reduce((s, p) => s + (p.amount ?? 0), 0);
    const groupIds = group.pvs.map(p => p.id!);
    const allGroupActed = currentUser && group.pvs.every(pv =>
      (pv.approvals ?? []).some((a: { email?: string; role?: string; action: string }) =>
        ["APPROVED", "REJECTED"].includes(a.action) &&
        (a.email === currentUser.email || a.role === currentUser.role)
      )
    );

    return (
      <PVGroupSummary
        key={group.runId}
        kind="BULK"
        name={group.groupName}
        total={groupTotal}
        countLabel={`${group.pvs.length} PVs`}
        expanded={isExpanded}
        onToggle={() => setExpandedBulk(prev => {
          const n = new Set(prev);
          if (n.has(group.runId)) n.delete(group.runId); else n.add(group.runId);
          return n;
        })}
        href={`/bulk-pvs/${group.runId}`}
        hrefLabel="View batch"
        actions={isSignatoryUser ? (
          <div className="flex flex-1 gap-2">
            <button onClick={() => openPin(groupIds, "APPROVED")} disabled={!!allGroupActed}
              className={allGroupActed ? "flex flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-stone-100 px-2.5 py-1.5 !text-[11.5px] !font-bold text-stone-400 sm:flex-none sm:py-1.5" : "flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-600 px-2.5 py-1.5 !text-[11.5px] !font-bold text-white transition-colors hover:bg-green-700 sm:flex-none sm:py-1.5"}>
              <CheckCircle size={14} /> All
            </button>
            <button onClick={() => openPin(groupIds, "REJECTED")} disabled={!!allGroupActed}
              className={allGroupActed ? "flex flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-stone-100 px-2.5 py-1.5 !text-[11.5px] !font-bold text-stone-400 sm:flex-none sm:py-1.5" : "flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-red-500 px-2.5 py-1.5 !text-[11.5px] !font-bold text-white transition-colors hover:bg-red-600 sm:flex-none sm:py-1.5"}>
              <XCircle size={14} /> All
            </button>
          </div>
        ) : undefined}
      >
        {isExpanded && (
          <div className="divide-y divide-stone-100 border-t border-stone-100">
            {group.pvs.map(pv => (
              <PVCard key={pv.id} pv={pv} compact />
            ))}
          </div>
        )}
      </PVGroupSummary>
    );
  }

  return (
    <div className="cloudlight-page max-w-5xl space-y-4">
      {/* Signatories are sent straight here and never see the dashboard, so
          the offer to switch alerts on has to live where they work. */}
      <NotificationsOptIn />

      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[.16em] text-[#5a8bd9] mb-1">Approvals</div>
          <h1 className="text-2xl font-bold text-stone-800">Approve Vouchers</h1>
          <p className="text-sm text-stone-400">
            {statusFilter === "pending"           ? (isGM ? "PVs pending your verification" : "Payment vouchers awaiting your approval") :
             statusFilter === "pending_signatory" ? "PVs pending Treasurer / Bishop / Secretary approval" :
             statusFilter === "approved"          ? "Payment vouchers approved by signatories" :
             statusFilter === "rejected"          ? "Vouchers turned down after they reached the signatories" :
             "Payment vouchers that have been paid"}
          </p>
        </div>
        {currentUser && ["BISHOP", "TREASURER", "SECRETARY"].includes(currentUser.role) && (
          <button onClick={() => { setNewPin(""); setNewPinConfirm(""); setShowPinChange(true); }}
            className="shrink-0 flex items-center gap-1.5 border border-stone-200 bg-white rounded-lg px-3 py-2 text-xs font-medium text-stone-600 hover:border-[#4a6da7]/50 hover:text-[#4a6da7] transition-colors">
            <KeyRound size={13} /> {hasPin ? "Change my PIN" : "Set my PIN"}
          </button>
        )}
      </div>

      <ApprovalPath currentIndex={isGM ? 0 : 2} />

      {/* Budget changes waiting on an officer.
          A ministry may rewrite its own budget freely while that budget is
          still a draft. Once it is in force the page turns the same edit into
          a request, because an approved budget is the board's decision and not
          the ministry's to revise alone. This is where those requests surface:
          the board is notified when one is raised, but a notification is a
          moment, and before this there was no list of what was still waiting.
          Deliberately a signpost and not a second place to decide -- every
          budget decision must cite a resolution from the EXCO register, and
          that picker belongs with the full request on the budget page rather
          than duplicated into a banner. */}
      {budgetRequests.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Wallet size={14} className="text-amber-700" />
            <span className="text-[11px] font-bold uppercase tracking-[.14em] text-amber-800">
              Budget {budgetRequests.length === 1 ? "change" : "changes"} awaiting a decision
            </span>
            <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-900">
              {budgetRequests.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {budgetRequests.map(r => {
              const d = (r.proposed_data ?? {}) as Record<string, unknown>;
              const line = String(d.project_name ?? "").trim();
              const figure = Number(d.estimated_expenses ?? d.estimated_income ?? 0);
              const verb = r.change_type === "add" ? "add a line to"
                         : r.change_type === "delete" ? "remove a line from"
                         : "change a line in";
              return (
                <Link key={r.id}
                  href={`/budget?ministry=${encodeURIComponent(r.ministry)}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white px-3 py-2 transition-colors hover:border-amber-400">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-stone-800">
                      {r.ministry}
                      <span className="font-normal text-stone-500"> — asked to {verb} this budget</span>
                    </div>
                    <div className="truncate text-[11px] text-stone-500">
                      {line || "an unnamed line"}
                      {figure ? ` · ${formatCurrency(figure)}` : ""}
                      {` · by ${r.requested_by}`}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-semibold text-amber-700">Review →</span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* Search, filter, tabs and count read as one control strip. Kept apart
          they collected 16px of page gap between each, which is a lot of height
          to spend above the thing being decided. */}
      <div className="space-y-2">
      {/* Search + Ministry filter. Hidden for Paid: the archive below brings
          its own, and two search boxes on one screen is a question about which
          one is live. */}
      {!isPaidView && (
      <div className="flex gap-1.5">
        <div className="relative flex-1">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-stone-400" />
          <input
            className="w-full border border-stone-300 rounded-md pl-7 pr-2.5 py-1 text-[12px] bg-white outline-none focus:border-[#2f5b9c]"
            placeholder="Search by PV no., payee, amount (e.g. >1000, 500-2000), date, purpose…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <select
          className="border border-stone-300 rounded-md px-2 py-1 text-[12px] bg-white outline-none focus:border-[#2f5b9c] text-stone-600"
          value={ministryFilter}
          onChange={e => setMinistryFilter(e.target.value)}>
          <option>All Ministries</option>
          {ministries.map(m => <option key={m}>{m}</option>)}
        </select>
      </div>
      )}

      {/* Role-aware status filter tabs */}
      <div className={chipRow}>
        {/* The General Manager had two tabs side by side both labelled
            "Pending", which is the whole of the question people keep asking.
            One is the voucher waiting on them; the other is the one they have
            already approved, now with the signing officers. Same word, opposite
            meanings, and no way to tell without clicking. */}
        {((isGM ? [
          { key: "pending",           label: "Needs your approval",       count: pendingPvsAll.length,          activeColor: "bg-amber-500 text-white border-transparent",  dot: "bg-amber-100 text-amber-700" },
          { key: "pending_signatory", label: "With the signatories", count: pendingSignatoryPvsAll.length, activeColor: "bg-orange-500 text-white border-transparent", dot: "bg-orange-100 text-orange-700" },
          { key: "approved",          label: "Approved",                  count: approvedPvsAll.length,         activeColor: "bg-green-600 text-white border-transparent",  dot: "bg-green-100 text-green-700" },
          { key: "paid",              label: "Paid",                      count: paidPvsAll.length,             activeColor: "bg-[#4a6da7] text-white border-transparent",  dot: "bg-blue-100 text-blue-700" },
          { key: "rejected",          label: "Rejected",                  count: rejectedPvsAll.length,         activeColor: "bg-stone-600 text-white border-transparent", dot: "bg-stone-100 text-stone-600" },
        ] : [
          { key: "pending_signatory", label: "Needs your signature", count: pendingSignatoryPvsAll.length, activeColor: "bg-amber-500 text-white border-transparent",  dot: "bg-amber-100 text-amber-700" },
          { key: "approved",          label: "Approved",                  count: approvedPvsAll.length,         activeColor: "bg-green-600 text-white border-transparent",  dot: "bg-green-100 text-green-700" },
          { key: "paid",              label: "Paid",                      count: paidPvsAll.length,             activeColor: "bg-[#4a6da7] text-white border-transparent",  dot: "bg-blue-100 text-blue-700" },
          { key: "rejected",          label: "Rejected",                  count: rejectedPvsAll.length,         activeColor: "bg-stone-600 text-white border-transparent", dot: "bg-stone-100 text-stone-600" },
        ]) as { key: Tab; label: string; count: number; activeColor: string; dot: string }[]).map(tab => {
          const active = statusFilter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setStatusFilter(tab.key)}
              className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold transition-colors ${active ? `${tab.activeColor} shadow-sm` : "bg-white border-stone-200 text-stone-500 hover:bg-stone-50"}`}
            >
              {tab.label}
              <span className={`text-[10px] px-1.5 py-0 rounded-full font-semibold ${active ? "bg-white/25 text-white" : tab.dot}`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Toast */}
      {toast && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl text-sm shadow-lg text-white ${toastOk ? "bg-green-600" : "bg-red-500"}`}>
          {toast}
        </div>
      )}

      {/* Signature Capture Modal */}
      {showSigCapture && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-stone-800 flex items-center gap-2">
                  <PenLine size={16} className="text-[#4a6da7]" /> Set your signature
                </div>
                <div className="text-xs text-stone-400 mt-0.5">Draw once — it will be used for all future approvals</div>
              </div>
              <button onClick={() => { setShowSigCapture(false); setPendingApprove(null); }} className="text-stone-400 hover:text-stone-600"><X size={18} /></button>
            </div>
            <div className="border-2 border-dashed border-stone-300 rounded-xl overflow-hidden bg-stone-50 relative" style={{ height: 140 }}>
              <canvas
                ref={canvasRef}
                width={380}
                height={140}
                className="w-full h-full touch-none cursor-crosshair"
                onMouseDown={startDraw}
                onMouseMove={draw}
                onMouseUp={endDraw}
                onMouseLeave={endDraw}
                onTouchStart={startDraw}
                onTouchMove={draw}
                onTouchEnd={endDraw}
              />
              {!capturedSig && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <span className="text-stone-300 text-sm">Draw your signature here</span>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={clearCanvas}
                className="flex items-center gap-1.5 px-3 py-2 text-xs text-stone-500 border border-stone-200 rounded-lg hover:bg-stone-50">
                <Trash2 size={12} /> Clear
              </button>
              <button onClick={confirmSigCapture}
                disabled={!capturedSig || savingSig}
                className="flex-1 py-2 rounded-xl bg-[#4a6da7] hover:bg-[#3d5a8e] text-white text-sm font-semibold transition-colors disabled:opacity-40">
                {savingSig ? "Saving…" : "Save & Continue"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PIN Modal */}
      {pinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className={`text-base font-bold ${pinModal.action === "APPROVED" ? "text-green-700" : "text-red-600"}`}>
                  {pinModal.action === "APPROVED" ? "✓ Approve" : "✕ Reject"} {pinModal.pvIds.length > 1 ? `${pinModal.pvIds.length} PVs` : "PV"}
                </div>
                <div className="text-xs text-stone-400 mt-0.5">Enter your 6-digit approval PIN to confirm</div>
              </div>
              <button onClick={() => setPinModal(null)} className="text-stone-400 hover:text-stone-600"><X size={18} /></button>
            </div>
            <div>
              <label className="text-xs text-stone-500 block mb-1">
                Remarks {pinModal.action === "REJECTED" ? <span className="text-red-400">* required</span> : "(optional)"}
              </label>
              <textarea className="w-full border-2 border-stone-800 rounded-xl px-3 py-2 text-sm outline-none focus:border-[#2f5b9c] resize-none h-16"
                placeholder={pinModal.action === "REJECTED" ? "Reason for rejection…" : "Optional remarks…"}
                value={remarks} onChange={e => setRemarks(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-stone-500 block mb-1">Approval PIN <span className="text-red-400">*</span></label>
              <input className="w-full border-2 border-stone-800 rounded-xl px-3 py-2.5 text-xl tracking-[0.5em] text-center outline-none focus:border-[#2f5b9c] font-mono"
                type="password" maxLength={6} placeholder="••••••" value={pin}
                onChange={e => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus />
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={submitPin} disabled={acting || pin.length < 6}
                className={`flex-1 py-3 rounded-xl text-white font-semibold text-sm transition-colors disabled:opacity-40 ${pinModal.action === "APPROVED" ? "bg-green-600 hover:bg-green-700" : "bg-red-500 hover:bg-red-600"}`}>
                {acting ? "Processing…" : pinModal.action === "APPROVED" ? "Confirm Approval" : "Confirm Rejection"}
              </button>
              <button onClick={() => setPinModal(null)}
                className="px-4 py-3 rounded-xl border border-stone-200 text-stone-600 text-sm hover:bg-stone-50 transition-colors">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Self-service: change my own approval PIN */}
      {showPinChange && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-base font-bold text-stone-800 flex items-center gap-2">
                  <KeyRound size={16} className="text-[#4a6da7]" /> {hasPin ? "Change your approval PIN" : "Set your approval PIN"}
                </div>
                <div className="text-xs text-stone-400 mt-0.5">Only you know this 6-digit PIN. It confirms your PV approvals.</div>
              </div>
              <button onClick={() => setShowPinChange(false)} className="text-stone-400 hover:text-stone-600"><X size={18} /></button>
            </div>
            <div>
              <label className="text-xs text-stone-500 block mb-1">New PIN</label>
              <input className="w-full border-2 border-stone-800 rounded-xl px-3 py-2.5 text-xl tracking-[0.5em] text-center outline-none focus:border-[#2f5b9c] font-mono"
                type="password" maxLength={6} placeholder="••••••" value={newPin} autoFocus
                onChange={e => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))} />
            </div>
            <div>
              <label className="text-xs text-stone-500 block mb-1">Confirm new PIN</label>
              <input className="w-full border-2 border-stone-800 rounded-xl px-3 py-2.5 text-xl tracking-[0.5em] text-center outline-none focus:border-[#2f5b9c] font-mono"
                type="password" maxLength={6} placeholder="••••••" value={newPinConfirm}
                onChange={e => setNewPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 6))}
                onKeyDown={e => { if (e.key === "Enter" && newPin.length === 6 && newPinConfirm.length === 6) saveMyPin(); }} />
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={saveMyPin} disabled={savingPin || newPin.length < 6 || newPinConfirm.length < 6}
                className="flex-1 py-3 rounded-xl bg-[#4a6da7] hover:bg-[#3d5a8e] text-white font-semibold text-sm transition-colors disabled:opacity-40">
                {savingPin ? "Saving…" : "Save PIN"}
              </button>
              <button onClick={() => setShowPinChange(false)}
                className="px-4 py-3 rounded-xl border border-stone-200 text-stone-600 text-sm hover:bg-stone-50 transition-colors">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paid vouchers are the one set that only grows, so they get folders
          rather than a list — the same component Finance Activity uses, which
          fetches a month's rows only when its folder is opened. */}
      {isPaidView && <PaidArchive ministries={ministries} defaultGrouping="month" />}

      {/* Count */}
      {!isPaidView && !loading && (
        <p className="text-[11px] text-stone-400">
          {filteredStandalones.length + filteredBulkGroups.reduce((s, g) => s + g.pvs.length, 0)} PVs
        </p>
      )}
      </div>

      {/* List */}
      {isPaidView ? null : loading ? (
        <div className="text-center py-12 text-stone-400 text-sm">Loading…</div>
      ) : (filteredStandalones.length === 0 && filteredBulkGroups.length === 0) ? (
        <div className="py-8 text-center text-stone-400 text-sm bg-white border border-stone-200 rounded-2xl">
          {statusFilter === "pending"           ? (isGM ? "No PVs pending your verification" : "No PVs awaiting your signature") :
           statusFilter === "pending_signatory" ? "No PVs pending signatory approval" :
           statusFilter === "rejected"          ? "Nothing has been turned down" :
           statusFilter === "approved"          ? "No approved PVs" :
           "No paid PVs"}
        </div>
      ) : (
        <div className="space-y-2" data-queue-list>
          {/* ── Master containers (Master → Bulk PVs → individual PVs) ── */}
          {masterContainers.map(mc => {
            const isExpanded = expandedBulk.has(mc.masterRunId);
            const masterTotal = mc.groups.reduce((s, g) => s + g.pvs.reduce((a, p) => a + (p.amount ?? 0), 0), 0);
            const masterPvCount = mc.groups.reduce((s, g) => s + g.pvs.length, 0);
            return (
              <PVGroupSummary
                key={mc.masterRunId}
                kind="MASTER"
                name={mc.masterName}
                total={masterTotal}
                countLabel={`${mc.groups.length} batches · ${masterPvCount} PVs`}
                expanded={isExpanded}
                onToggle={() => setExpandedBulk(prev => {
                  const n = new Set(prev);
                  if (n.has(mc.masterRunId)) n.delete(mc.masterRunId); else n.add(mc.masterRunId);
                  return n;
                })}
                href={`/bulk-pvs/${mc.masterRunId}`}
                hrefLabel="View master"
              >
                {isExpanded && (
                  <div className="ml-4 space-y-2 border-l-2 border-violet-200 pb-2 pl-4 pr-2 pt-2">
                    {mc.groups.map(group => renderBulkGroup(group))}
                  </div>
                )}
              </PVGroupSummary>
            );
          })}

          {/* ── Standalone Bulk PV batches (not part of a master) ── */}
          {orphanBulkGroups.map(group => renderBulkGroup(group))}

          {/* ── Standalone PVs ── */}
          {filteredStandalones.map(pv => (
            <PVCard key={pv.id} pv={pv} />
          ))}
        </div>
      )}

      {/* Tells the signatory how many vouchers are still under the fold. The
          queue scrolls inside the main pane, so there is no window scrollbar
          to hint at it, and a card now fills enough of the screen that the
          third one is easy to miss entirely. */}
      {!isPaidView && !loading && <ScrollMoreHint listSelector="[data-queue-list]" noun="more" />}

      {/* Ministry Budget Popup (rendered at page level, overlaps everything) */}
      {ministryPopup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={() => setMinistryPopup(null)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 size={18} className="text-[#4a6da7]" />
                <div>
                  <div className="font-bold text-stone-800">{ministryPopup.ministry}</div>
                  <div className="text-xs text-stone-400">Budget summary</div>
                </div>
              </div>
              <button onClick={() => setMinistryPopup(null)} className="text-stone-400 hover:text-stone-600"><X size={18} /></button>
            </div>
            {budgetLoading ? (
              <div className="text-center py-6 text-stone-400 text-sm">Loading budget…</div>
            ) : budgetRows.length === 0 ? (
              <div className="text-center py-6 text-stone-400 text-sm">No budget set for this ministry</div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: "Total Budget",    value: formatCurrency(totalBudget),    color: "text-stone-800" },
                    { label: "Paid / Approved", value: formatCurrency(totalSpent),     color: "text-stone-600" },
                    { label: "In Progress",     value: formatCurrency(budgetRows.reduce((s, r) => s + r.pending, 0)), color: "text-amber-600" },
                    { label: "Current Balance", value: formatCurrency(currentBalance), color: currentBalance < 0 ? "text-red-600" : currentBalance < 500 ? "text-amber-600" : "text-green-600" },
                  ].map(s => (
                    <div key={s.label} className="bg-stone-50 rounded-xl p-3">
                      <div className="text-[10px] text-stone-400 uppercase tracking-wider mb-0.5">{s.label}</div>
                      <div className={`text-sm font-bold ${s.color}`}>{s.value}</div>
                    </div>
                  ))}
                </div>
                <div className={`rounded-xl p-3 border-2 space-y-1 ${afterBalance < 0 ? "border-red-300 bg-red-50" : afterBalance < 500 ? "border-amber-300 bg-amber-50" : "border-green-300 bg-green-50"}`}>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-600">
                    <TrendingDown size={13} /> Balance after approving this PV
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-stone-500">{formatCurrency(currentBalance)} − {formatCurrency(ministryPopup.pvAmount)}</div>
                    <div className={`text-base font-bold ${afterBalance < 0 ? "text-red-600" : afterBalance < 500 ? "text-amber-600" : "text-green-700"}`}>{formatCurrency(afterBalance)}</div>
                  </div>
                  {afterBalance < 0 && <div className="text-xs text-red-600 font-medium">⚠ This will put the ministry over budget</div>}
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-stone-500 uppercase tracking-wider">Projects</div>
                  {budgetRows.map(row => {
                    const bal = row.estimated_income - row.spent;
                    return (
                      <div key={row.project_name} className="flex items-center justify-between text-xs py-1 border-b border-stone-100 last:border-0">
                        <div className="text-stone-700 font-medium">{row.project_name}</div>
                        <div className="flex items-center gap-3">
                          <span className="text-stone-400">Budget {formatCurrency(row.estimated_income)}</span>
                          <span className="text-stone-400">Spent {formatCurrency(row.spent)}</span>
                          <span className={`font-semibold ${bal < 0 ? "text-red-600" : bal < 500 ? "text-amber-600" : "text-green-600"}`}>{formatCurrency(bal)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            <button onClick={() => setMinistryPopup(null)}
              className="w-full py-2 rounded-xl border border-stone-200 text-stone-600 text-sm hover:bg-stone-50 transition-colors">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
