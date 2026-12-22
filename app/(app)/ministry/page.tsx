"use client";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/ui/badge";
import { Card, CardBody } from "@/components/ui/card";
import { ApprovalPath } from "@/components/ui/approval-path";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatDate, computedBadgeStatus } from "@/lib/utils";
import { BudgetImpact } from "@/components/budget/budget-impact";
import { SignaturePad } from "@/components/ui/signature-pad";
import { expandMinistries, coveringMinistries } from "@/lib/ministries";
import { loadMyVerifierScopes, coveredByScope, scopedMinistries, type VerifierScope } from "@/lib/verifiers";
import type { PV, PurchaseRequest } from "@/lib/types";
import { statusLabel } from "@/lib/pr-progress";
import type { BudgetImpactResult } from "@/lib/budget-utils";
import {
  CheckCircle, XCircle, ShieldCheck, Eye, EyeOff,
  Paperclip, ChevronDown, ChevronUp, ExternalLink, FileText, UserCog,
  UserRound, Clock, PiggyBank,
} from "lucide-react";

function isImage(url: string) {
  return /\.(jpg|jpeg|png|gif|webp|svg|bmp)(\?.*)?$/i.test(url);
}

type TabKey = "requests" | "pending" | "my_pvs" | "ministry" | "budget";

/**
 * A request to change a budget already in force.
 *
 * It lived only on the budget page, under the ministry it belonged to, so an
 * EXCO member saw a decision on their own request by reopening that page and
 * noticing the panel had changed. The queue is where they already look.
 */
interface BudgetChangeRequest {
  id: string;
  ministry: string;
  change_type: "add" | "edit" | "delete";
  proposed_data: Record<string, unknown>;
  requested_by: string;
  requested_at: string;
  status: "pending" | "approved" | "rejected";
  rejection_reason: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  resolution_ref: string | null;
}

/** Who may decide one — migration 246's can_decide_budget_change. */
const DECIDES_BUDGET = [
  "TREASURER", "BISHOP", "SECRETARY", "GENERAL_MANAGER",
  "FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3",
];

const CHANGE_VERB: Record<string, string> = {
  add: "Add", edit: "Change", delete: "Remove",
};

export default function ExcoPage() {
  const supabase = createClient();
  const [pendingPvs, setPendingPvs] = useState<Partial<PV>[]>([]);
  /**
   * Who each ministry has appointed to check its vouchers.
   *
   * Loaded for every ministry rather than only the caller's, because the
   * person appointed to check usually holds no portfolio of their own — their
   * standing comes from this row and nothing else, so filtering by portfolio
   * would hide the appointment from the one person it names.
   */
  const [checkers, setCheckers] = useState<{ name: string; checker_email: string | null; checker_name: string | null }[]>([]);
  const [myPvs, setMyPvs] = useState<Partial<PV>[]>([]);
  /**
   * The viewer's own role, for the tab that is named after what they raise.
   *
   * An EXCO member cannot raise a payment voucher — the submit form writes
   * them a payment request, which Finance turns into one. "My PVs" named
   * something they are not allowed to do, and the tab was empty for them
   * besides, because the voucher carries the email of whoever raised it.
   */
  const [myRole, setMyRole] = useState("");
  const [myRequests, setMyRequests] = useState<PurchaseRequest[]>([]);
  /** Budget changes waiting on this viewer, and the ones they raised. */
  const [budgetDecisions, setBudgetDecisions] = useState<BudgetChangeRequest[]>([]);
  const [myBudgetRequests, setMyBudgetRequests] = useState<BudgetChangeRequest[]>([]);
  /**
   * What the budget said about each request on screen.
   *
   * Only so the card can offer the way forward when nothing covers it — see
   * the prompt below the budget chip.
   */
  const [prVerdicts, setPrVerdicts] = useState<Record<string, BudgetImpactResult["verdict"]>>({});
  const [ministryPvs, setMinistryPvs] = useState<Partial<PV>[]>([]);
  // Payment Requests awaiting this committee's verification — the first
  // constitutional gate, before anything reaches the finance desk.
  const [pendingRequests, setPendingRequests] = useState<PurchaseRequest[]>([]);
  /** Requests in the list only because their stage has nobody in it. */
  const [emptySeats, setEmptySeats] = useState<Set<string>>(new Set());
  const [reqActing, setReqActing] = useState<string | null>(null);
  const [reqSelected, setReqSelected] = useState<PurchaseRequest | null>(null);
  // Verification must be signed — the signature is affixed to the payment
  // voucher as proof the ministry examined the expense, so a blank one would
  // make the voucher claim a verification it can't evidence.
  const [savedExcoSig, setSavedExcoSig] = useState("");
  const [reqSigDraft, setReqSigDraft] = useState("");
  const [loading, setLoading] = useState(true);
  // Payment Requests lead: they're the first constitutional gate and the most
  // common thing an EXCO Member is here to action. Landing on "Pending
  // Verification" (which lists PVs) made a waiting request look like nothing
  // had arrived, even with a count showing on the other tab.
  const [tab, setTab] = useState<TabKey>("requests");
  const [selected, setSelected] = useState<Partial<PV> | null>(null);
  const [remarks, setRemarks] = useState("");
  const [acting, setActing] = useState(false);
  const [toast, setToast] = useState({ msg: "", ok: true });
  const [expandedDocs, setExpandedDocs] = useState<Set<string>>(new Set());
  // The portfolios this member holds themselves, versus what others have asked
  // them to cover. Kept apart because only the first can be delegated onwards,
  // and because a delegated row should say so on its face.
  // Every ministry whose representatives this account may appoint. The same as
  // myMinistries for a portfolio holder, and all of them for Finance and the GM.
  const [manageableMinistries, setManageableMinistries] = useState<string[]>([]);
  const [myMinistries, setMyMinistries] = useState<string[]>([]);
  const [scopes, setScopes] = useState<VerifierScope[]>([]);
  const [myEmail, setMyEmail] = useState("");
  // What each body may commit on its own, so a voucher over the limit says so
  // on the card rather than after the verify button has been pressed.

  const toggleDocs = useCallback((pvId: string) => {
    setExpandedDocs(prev => {
      const n = new Set(prev);
      n.has(pvId) ? n.delete(pvId) : n.add(pvId);
      return n;
    });
  }, []);

  function showMsg(msg: string, ok = true) {
    setToast({ msg, ok });
    setTimeout(() => setToast({ msg: "", ok: true }), 3000);
  }

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) return;

      setMyEmail(user.email ?? "");
      const [{ data: profile }, { data: security }, myScopes] = await Promise.all([
        supabase.from("user_roles").select("ministries").eq("email", user.email).single(),
        supabase.rpc("get_my_security_context").single(),
        loadMyVerifierScopes(supabase),
      ]);
      setScopes(myScopes);

      const sigs = (security as { saved_signatures?: Record<string, string> | null } | null)?.saved_signatures;
      setSavedExcoSig(sigs?.["MINISTRY_HEAD"] ?? "");
      // A sub-ministry representative also acts for its parent committee — the
      // Education Desk member verifies Education's transactions, since that is
      // where the spending is booked.
      const own: string[] = expandMinistries(profile?.ministries ?? []);
      setMyMinistries(profile?.ministries ?? []);

      // Who may appoint a representative, as opposed to whose queue this is.
      //
      // The policy behind ministry_verifiers lets Finance and the General
      // Manager manage delegates for every ministry — and the panel was being
      // handed only the caller's own portfolios, which for a Finance Executive
      // is none. So the people with the authority had nothing to act on, and
      // the only way to change a delegation was through the database.
      const myRole = (security as { role?: string } | null)?.role ?? "";
      setMyRole(myRole);
      const { data: allMin } = await supabase.from("ministries")
        .select("name,checker_email,checker_name").order("name");
      setCheckers(allMin ?? []);
      if (["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3", "GENERAL_MANAGER"].includes(myRole)) {
        setManageableMinistries((allMin ?? []).map((m: { name: string }) => m.name));
      } else {
        setManageableMinistries(profile?.ministries ?? []);
      }

      // Widen the query to cover delegated ministries, then drop the rows the
      // delegation does not reach. A delegation can be a single budget line, so
      // the ministry filter alone would show far more than was handed over.
      const ministries: string[] = [...new Set([...own, ...scopedMinistries(myScopes)])];
      const inScope = (row: { ministry?: string | null; project?: string | null }) =>
        own.includes(row.ministry ?? "") || coveredByScope(myScopes, row.ministry, row.project);

      const PV_COLS = "id,pv_no,status,amount,payee_name,ministry,dept,project,purpose,submitted_at,submitted_by_email,approvals,attachments";

      const [pendingRes, myRes, ministryRes, requestsRes] = await Promise.all([
        ministries.length
          ? supabase.from("pvs").select(PV_COLS)
              .in("status", ["PENDING_HEAD", "PENDING_CHECK"])
              .in("ministry", ministries)
              .order("submitted_at", { ascending: true })
          : Promise.resolve({ data: [] }),
        supabase.from("pvs").select(PV_COLS)
          .eq("submitted_by_email", user.email)
          .order("submitted_at", { ascending: false }),
        ministries.length
          ? supabase.from("pvs").select(PV_COLS)
              .in("ministry", ministries)
              .order("submitted_at", { ascending: false })
          : Promise.resolve({ data: [] }),
        // Scoped to this member's own ministries — a committee verifies only
        // its own expenses.
        ministries.length
          ? supabase.from("purchase_requests").select("*")
              .eq("status", "SUBMITTED")
              .in("ministry", ministries)
              .order("submitted_at", { ascending: true })
          : Promise.resolve({ data: [] }),
      ]);

      setPendingPvs((pendingRes.data ?? []).filter(inScope));
      setMyPvs(myRes.data ?? []);
      setMinistryPvs((ministryRes.data ?? []).filter(inScope));
      const inScopeRequests = ((requestsRes.data ?? []) as PurchaseRequest[]).filter(inScope);

      // ── An empty seat, as opposed to a slow one ──────────────────────────
      //
      // Five ministries have no portfolio holder and no named representative:
      // Bishop, Building Asset Management, Finance and Development, LCM
      // Congregation and Property. A request booked to one of them waits at
      // SUBMITTED for somebody who does not exist. It is not refused and
      // nobody is notified -- submit-pr tells that ministry's EXCO and no one
      // else -- so it simply never arrives, which is what happened to
      // PR-2026-007 and, before it, to PR-2026-002.
      //
      // pr-action has allowed the General Manager to take such a stage for
      // some time (gmActingForVacancy); nothing ever showed it to him, so the
      // right existed and could not be used. This is that missing half.
      //
      // Only a vacancy. A ministry that HAS somebody still goes through them:
      // asked of an empty seat this is coping, asked of a staffed committee it
      // would be a general power to skip verification, which is a different
      // thing entirely and not his to hold.
      let vacant: PurchaseRequest[] = [];
      if (myRole === "GENERAL_MANAGER") {
        const { data: everySubmitted } = await supabase
          .from("purchase_requests").select("*")
          .eq("status", "SUBMITTED")
          .order("submitted_at", { ascending: true });
        const alreadyListed = new Set(inScopeRequests.map(r => r.id));
        const candidates = ((everySubmitted ?? []) as PurchaseRequest[])
          .filter(r => !alreadyListed.has(r.id));

        // Asked once per stage rather than once per request: a ministry with
        // nine requests on it is still one question. Keyed on the budget line
        // too, since a representative can be scoped to a single one.
        const seatEmpty = new Map<string, boolean>();
        for (const r of candidates) {
          const key = `${r.ministry ?? ""}|${r.project ?? ""}`;
          if (!seatEmpty.has(key)) {
            const { data: staffed, error: staffedErr } = await supabase.rpc(
              "ministry_has_verifier",
              { p_ministries: coveringMinistries(r.ministry ?? ""), p_project: r.project || null },
            );
            // On an error, treat the seat as filled. Showing him a request
            // that is somebody else's is worse than showing him nothing: the
            // first invites him to take a stage he has no business taking,
            // and pr-action would refuse him anyway.
            seatEmpty.set(key, !staffedErr && staffed !== true);
          }
        }
        vacant = candidates.filter(r => seatEmpty.get(`${r.ministry ?? ""}|${r.project ?? ""}`));
      }

      setEmptySeats(new Set(vacant.map(r => r.id)));
      setPendingRequests([...inScopeRequests, ...vacant]);

      // What this person raised themselves. Requests, not vouchers: see myRole.
      const { data: mineRes } = await supabase.from("purchase_requests").select("*")
        .eq("submitted_by_email", user.email)
        .order("submitted_at", { ascending: false });
      setMyRequests((mineRes ?? []) as PurchaseRequest[]);

      // Budget changes. Two different lists out of one read: what is waiting
      // on this viewer to decide, and what they asked for themselves. Not
      // scoped to their portfolios — a budget change is decided by the office,
      // not by whose ministry it is, which is the rule the database already
      // enforces.
      const { data: budgetReqs } = await supabase.from("budget_change_requests")
        .select("id,ministry,change_type,proposed_data,requested_by,requested_at,status,rejection_reason,approved_at,rejected_at,resolution_ref")
        .order("requested_at", { ascending: false });
      const allBudget = (budgetReqs ?? []) as BudgetChangeRequest[];
      const me = (user.email ?? "").trim().toLowerCase();
      const mineOnly = (r: BudgetChangeRequest) => (r.requested_by ?? "").trim().toLowerCase() === me;
      setMyBudgetRequests(allBudget.filter(mineOnly));
      setBudgetDecisions(DECIDES_BUDGET.includes(myRole)
        ? allBudget.filter(r => r.status === "pending" && !mineOnly(r))
        : []);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  /** The appointment standing over this ministry, if there is one. */
  const checkerFor = (ministry: string | null | undefined) =>
    checkers.find(c => norm(c.name) === norm(ministry) && norm(c.checker_email) !== "") ?? null;
  /** Am I the person appointed to check for it? */
  const amCheckerFor = (ministry: string | null | undefined) =>
    norm(checkerFor(ministry)?.checker_email) === norm(myEmail) && norm(myEmail) !== "";

  useEffect(() => { load(); }, [load]);

  async function act(pvId: string, action: "APPROVED" | "REJECTED" | "CHECKED") {
    setActing(true);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/ministry-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ pv_id: pvId, action, remarks }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Action failed");
      showMsg({
        APPROVED: "PV verified",
        REJECTED: "PV rejected",
        CHECKED:  "Particulars confirmed",
      }[action]);
      setSelected(null); setRemarks("");
      await load();
    } catch (err: unknown) {
      showMsg(err instanceof Error ? err.message : "Action failed", false);
    } finally {
      setActing(false);
    }
  }

  // Verify a Payment Request on behalf of the ministry. This is the gate that
  // keeps ministerial expenses from reaching the finance desk unexamined.
  // GM_APPROVE is here for one case only: the General Manager clearing a stage
  // that has nobody in it. He does not verify in the committee's place -- that
  // is what pr-action refuses, and rightly, since a voucher would then carry a
  // verification the committee never gave. He approves straight THROUGH the
  // empty stage, and pr-action writes why onto the approval: "Approved without
  // <ministry> EXCO verification -- no member in office", with
  // no_exco_in_office set on the row. The record says what happened.
  async function actOnRequest(prId: string, action: "EXCO_VERIFY" | "GM_APPROVE" | "REJECT") {
    if (action === "REJECT" && !remarks.trim()) { showMsg("Remarks are required when rejecting", false); return; }
    // Only verification carries a signature onto the voucher; a rejection
    // never reaches one.
    const signature = reqSigDraft || savedExcoSig;
    if (action === "EXCO_VERIFY" && !signature) {
      showMsg("Draw your signature to verify — it is affixed to the payment voucher", false);
      return;
    }
    setReqActing(prId);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/pr-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({
          pr_id: prId, action, remarks,
          ...(action === "EXCO_VERIFY" && reqSigDraft ? { signature_data: reqSigDraft } : {}),
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Action failed");
      showMsg(action === "EXCO_VERIFY"
        ? "Request verified and signed — sent to the General Manager"
        : "Request rejected");
      if (reqSigDraft) setSavedExcoSig(reqSigDraft);
      setReqSelected(null); setRemarks(""); setReqSigDraft("");
      await load();
    } catch (err: unknown) {
      showMsg(err instanceof Error ? err.message : "Action failed", false);
    } finally {
      setReqActing(null);
    }
  }

  const raisesVouchers = ["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3",
                          "GENERAL_MANAGER"].includes(myRole);
  const decidesBudget = DECIDES_BUDGET.includes(myRole);

  /** What a budget request is asking for, in one line. */
  const budgetLineOf = (r: BudgetChangeRequest) => {
    const name = String(r.proposed_data?.project_name ?? "").trim() || "an unnamed line";
    const amount = Number(r.proposed_data?.estimated_expenses ?? 0)
                || Number(r.proposed_data?.estimated_income ?? 0);
    return { name, amount };
  };

  // `short` is what a phone shows. Five tabs sharing 343 pixels gave every
  // label two lines and pushed the fifth clean out of the rounded box, so the
  // Budget tab existed and could not be seen or reached.
  const TABS: { key: TabKey; label: string; short: string; count: number }[] = [
    { key: "requests", label: "Payment Requests",     short: "Requests",  count: pendingRequests.length },
    { key: "pending",  label: "Pending Verification", short: "To verify", count: pendingPvs.length },
    // Named for what this reader actually raises, and carrying what they
    // actually raised. Finance and the GM write vouchers; everybody else
    // writes requests.
    raisesVouchers
      ? { key: "my_pvs" as const, label: "My PVs", short: "My PVs", count: myPvs.length }
      : { key: "my_pvs" as const, label: "My PRs", short: "My PRs", count: myRequests.length },
    { key: "ministry", label: "Ministry PVs",         short: "Ministry", count: ministryPvs.length },
    // Budget changes, for everybody. A decider sees what is waiting on them;
    // everybody else sees their own and what became of it.
    { key: "budget", label: "Budget", short: "Budget",
      count: decidesBudget
        ? budgetDecisions.length
        : myBudgetRequests.filter(r => r.status === "pending").length },
  ];

  const pvList = tab === "pending" ? pendingPvs : tab === "my_pvs" ? myPvs : ministryPvs;
  const isActionTab = tab === "pending" || tab === "requests";

  const ownMinistries = expandMinistries(myMinistries);
  /** True when this is somebody else's ministry that you have been asked to cover. */
  /**
   * When a request arrived, to the minute.
   *
   * A verifier is asked how long something has been sitting with them, and a
   * bare date cannot answer it for anything raised today. The minute is also
   * what makes the record worth anything afterwards.
   */
  const submittedStamp = (iso?: string | null) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("en-MY", {
      day: "numeric", month: "short", year: "numeric",
      hour: "numeric", minute: "2-digit", hour12: true,
    });
  };

  const onBehalf = (ministry?: string | null) =>
    !!ministry && !ownMinistries.includes(ministry);

  return (
    <div className="cloudlight-page max-w-5xl space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[.16em] text-[#5a8bd9] mb-1">Ministry verification</div>
          <h1 className="text-xl font-bold text-stone-800">EXCO Queue</h1>
          <p className="text-sm text-stone-400">
            Ministry PV overview and verification
            {scopes.length > 0 && `, including ${scopes.length === 1 ? "one ministry" : `${scopes.length} ministries`} you verify for`}
          </p>
        </div>
        {/* The standing arrangements — who may verify for you, and who checks
            the particulars — used to sit above the tabs as two open forms, so
            opening your queue meant scrolling past settings to reach the work.
            They are set once a year; they belong behind a button. */}
        <Link href="/ministry/delegates"
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-2 text-[12px] font-semibold text-stone-600 transition-colors hover:border-[#4a6da7]/40 hover:text-[#4a6da7]">
          <UserCog size={14} /> Who may act for me
        </Link>
      </div>

      <ApprovalPath currentIndex={1} />

      {toast.msg && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl text-sm shadow-lg text-white ${toast.ok ? "bg-green-600" : "bg-red-600"}`}>
          {toast.msg}
        </div>
      )}

      {/* Tabs.
          Five of these never fitted a phone in one row. Forced to share the
          width they gave every label two lines and pushed the fifth clean out
          of the rounded box, so the Budget tab existed and could neither be
          seen nor reached. A scrolling strip fixes the clipping and keeps it
          hidden, which for a tab somebody has just been told about is no
          better — so on a phone it is three across and two below, every tab on
          screen, and from 640px up the single row it was built as. */}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-stone-100 p-1 sm:flex">
        {TABS.map(t => (
          <button
            key={t.key}
            onClick={() => { setTab(t.key); setSelected(null); setRemarks(""); }}
            // nowrap holds a short label on one line inside its grid cell, where
            // truncate is there to catch it. Above 640px the label wraps as it
            // always did: "Payment Requests" plus its count is wider than a
            // fifth of a tablet, and forcing one line spills it out of its own
            // highlight and over the tab beside it.
            className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-[13px] font-medium transition-all sm:flex-1 sm:whitespace-normal sm:px-3 sm:text-sm ${
              tab === t.key ? "bg-white text-stone-800 shadow-sm" : "text-stone-500 hover:text-stone-700"
            }`}
          >
            <span className="truncate sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-xs ${
              tab === t.key ? "bg-stone-100 text-stone-600" : "bg-stone-200 text-stone-500"
            }`}>{t.count}</span>
          </button>
        ))}
      </div>

      {/* ── Payment Requests awaiting this committee's verification ────── */}
      {tab === "requests" && (
        loading ? (
          <div className="text-center py-12 text-stone-400 text-sm">Loading…</div>
        ) : pendingRequests.length === 0 ? (
          <Card><CardBody>
            <div className="py-8 text-center text-stone-400 text-sm">
              No payment requests awaiting your verification
            </div>
          </CardBody></Card>
        ) : (
          <div className="space-y-3">
            {pendingRequests.map(pr => {
              const isOpen = reqSelected?.id === pr.id;
              return (
                <Card key={pr.id} className={isOpen ? "border-[#4a6da7]" : "border-amber-200"}>
                  {/* What is being asked of the reader, before anything else.
                      The card used to open with the request and keep the
                      action at the bottom, under a budget panel and a list of
                      attachments, so the one thing the page exists for was the
                      last thing on it. */}
                  <div className={`flex items-center gap-1.5 rounded-t-[inherit] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider ${
                    emptySeats.has(pr.id) ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                    <ShieldCheck size={12} />
                    {emptySeats.has(pr.id)
                      ? "No committee to verify this \u2014 acting for an empty seat"
                      : "Awaiting your verification"}
                  </div>
                  <div className="px-4 py-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="text-xs font-semibold text-stone-500">{pr.request_no}</span>
                          <span className="text-xs bg-[#4a6da7]/10 text-[#4a6da7] px-2 py-0.5 rounded-full font-medium">{pr.ministry}</span>
                          {onBehalf(pr.ministry) && (
                            <span className="text-xs bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full font-medium">
                              on their behalf
                            </span>
                          )}
                          {pr.is_recurring && (
                            <span className="text-xs bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full font-medium">
                              {(pr.recurrence_frequency ?? "MONTHLY").toLowerCase()}
                            </span>
                          )}
                        </div>
                        <div className="text-[15px] font-bold text-stone-800">{pr.title}</div>
                        {/* Said once. The form offers a title and a purpose and
                            people fill both in with the same words, so the card
                            printed the same sentence twice, then a third time as
                            a line item. */}
                        {pr.purpose && pr.purpose.trim() !== (pr.title ?? "").trim() && (
                          <div className="text-xs text-stone-500">{pr.purpose}</div>
                        )}
                        {/* Who asked, and when, as a line of its own. It was
                            grey small print under the title, which is the
                            wrong weight for the two facts a verifier checks
                            first — and it gave a date where the question is
                            usually "since when", so it now carries the time
                            and the address as well. */}
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg bg-stone-50 px-2.5 py-1.5">
                          <span className="flex items-center gap-1.5">
                            <UserRound size={13} className="shrink-0 text-stone-400" />
                            <span className="text-[13px] font-bold text-stone-800">
                              {pr.submitted_by_name || pr.submitted_by_email}
                            </span>
                          </span>
                          {pr.submitted_by_name && pr.submitted_by_email && (
                            <span className="text-[12px] text-stone-500">{pr.submitted_by_email}</span>
                          )}
                          <span className="flex items-center gap-1.5 text-[12px] font-medium text-stone-500">
                            <Clock size={12} className="shrink-0 text-stone-400" />
                            {submittedStamp(pr.submitted_at) || formatDate(pr.submitted_at)}
                          </span>
                        </div>
                      </div>
                      <div className="text-base font-bold text-stone-800 shrink-0">{formatCurrency(pr.estimated_amount)}</div>
                    </div>

                    {/* Is this inside the ministry's approved budget? One
                        fact, so one line — it opens if the verifier wants the
                        workings behind it. As a panel it was the largest thing
                        on the card and outweighed the request itself. */}
                    <BudgetImpact
                      variant="expandable"
                      ministry={pr.ministry}
                      projectName={pr.project}
                      amount={pr.estimated_amount ?? 0}
                      onVerdict={v => setPrVerdicts(prev =>
                        prev[pr.id] === v ? prev : { ...prev, [pr.id]: v })}
                    />

                    {/* Nothing covers this — so say what to do about it.
                        Asking the EXCO to verify a payment with no budget line
                        behind it, and then leaving them to work out that the
                        remedy is on another page under a differently worded
                        button, is how a request sits for a fortnight. The
                        route already existed: /budget offers anyone without
                        direct edit rights "Request a new budget line", which
                        files a change request and notifies the board.

                        It does not block verifying. An unbudgeted payment can
                        still be right, and the chain carries the flag to the
                        GM and the signatories either way. */}
                    {(prVerdicts[pr.id] === "UNPLANNED" || prVerdicts[pr.id] === "EXCEEDS") && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[12px] text-amber-800">
                        <PiggyBank size={13} className="shrink-0 text-amber-600" />
                        <span>
                          {prVerdicts[pr.id] === "EXCEEDS"
                            ? "This goes past what the committee voted."
                            : "No budget line covers this."}
                          {" "}You can still verify it &mdash; or ask for the line first.
                        </span>
                        <Link href="/budget"
                          className="ml-auto shrink-0 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-800 transition-colors hover:bg-amber-100">
                          Request a budget line &rarr;
                        </Link>
                      </div>
                    )}

                    {pr.line_items?.length > 1 && (
                      <div className="border-t border-stone-100 pt-2 space-y-1">
                        {pr.line_items.map((li, i) => (
                          <div key={i} className="flex justify-between text-xs text-stone-700">
                            <span>{li.description}{li.vendor ? <span className="text-stone-400"> · {li.vendor}</span> : null}</span>
                            <span className="font-semibold">{formatCurrency(li.amount)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {pr.attachments?.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {pr.attachments.map((url, i) => (
                          isImage(url)
                            ? <a key={i} href={url} target="_blank" rel="noopener noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={url} alt="" className="h-20 w-20 rounded-lg border border-stone-200 object-cover hover:opacity-80 transition-opacity" />
                              </a>
                            : <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                                className="flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-[#4a6da7] hover:underline">
                                <FileText size={12} /> Doc {i + 1} <ExternalLink size={9} />
                              </a>
                        ))}
                      </div>
                    )}

                    {!isOpen ? (
                      <button type="button"
                        onClick={() => { setReqSelected(pr); setRemarks(""); setReqSigDraft(savedExcoSig); }}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4a6da7] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#3d5a8e]">
                        <ShieldCheck size={15} /> Review &amp; verify this request
                      </button>
                    ) : (
                      <div className="space-y-2 border-t border-stone-100 pt-3">
                        <textarea
                          className="w-full border-2 border-stone-800 rounded-xl px-3 py-2 text-sm outline-none focus:border-[#2f5b9c] resize-none h-16"
                          placeholder="Remarks (required when rejecting)…"
                          value={remarks} onChange={e => setRemarks(e.target.value)} />

                        {/* Signed verification — this signature is printed on
                            the resulting payment voucher. Not asked for on an
                            empty seat: the signature attests that the ministry
                            verified the expense, and on a vacancy no ministry
                            did. pr-action records the absence instead. */}
                        {emptySeats.has(pr.id) ? (
                          <p className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] text-rose-700">
                            <span className="font-semibold">{pr.ministry}</span> has no EXCO member and
                            nobody named to verify for it, so this request cannot be verified by a committee
                            and has been waiting on one since it was raised. Approving it sends it to Finance
                            with the absence recorded on the approval — no signature is taken for a
                            verification that did not happen.
                          </p>
                        ) : (
                        <div>
                          <div className="mb-1 flex items-center justify-between">
                            <span className="text-xs font-semibold text-stone-600">
                              Your signature <span className="text-red-400">*</span>
                            </span>
                            {savedExcoSig && reqSigDraft === savedExcoSig && (
                              <span className="text-[11px] font-medium text-green-600">Using your saved signature</span>
                            )}
                          </div>
                          <SignaturePad value={reqSigDraft} onChange={setReqSigDraft} />
                          <p className="mt-1 text-[11px] text-stone-400">
                            Affixed to the payment voucher as proof {pr.ministry} verified this expense.
                            {savedExcoSig ? " Re-draw to update it." : " It is saved for future verifications."}
                          </p>
                        </div>
                        )}

                        <div className="flex gap-2">
                          {emptySeats.has(pr.id) ? (
                            <Button size="sm" className="flex-1 bg-rose-600 hover:bg-rose-700"
                              loading={reqActing === pr.id}
                              onClick={() => actOnRequest(pr.id, "GM_APPROVE")}>
                              <CheckCircle size={13} /> Approve &amp; send to Finance
                            </Button>
                          ) : (
                            <Button size="sm" className="flex-1 bg-green-600 hover:bg-green-700"
                              loading={reqActing === pr.id}
                              disabled={!reqSigDraft}
                              title={!reqSigDraft ? "Draw your signature to verify" : undefined}
                              onClick={() => actOnRequest(pr.id, "EXCO_VERIFY")}>
                              <CheckCircle size={13} /> Verify &amp; send to GM
                            </Button>
                          )}
                          <Button size="sm" variant="secondary" className="flex-1"
                            loading={reqActing === pr.id}
                            onClick={() => actOnRequest(pr.id, "REJECT")}>
                            <XCircle size={13} /> Reject
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => { setReqSelected(null); setRemarks(""); setReqSigDraft(""); }}>
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      )}

      {/* What this person raised themselves, where what they raise is a
          request. The wording comes from lib/pr-progress, the same call the
          tracker makes, so the two cannot disagree about where something is.
          The voucher is not fetched here — "Track" goes to the page that does
          follow it all the way to paid. */}
      {tab === "my_pvs" && !raisesVouchers && (
        loading ? (
          <div className="text-center py-12 text-stone-400 text-sm">Loading…</div>
        ) : myRequests.length === 0 ? (
          <Card><CardBody>
            <div className="py-8 text-center text-stone-400 text-sm">
              You have not raised any payment requests yet.
            </div>
          </CardBody></Card>
        ) : (
          <div className="space-y-2">
            {myRequests.map(pr => (
              <Card key={pr.id}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-stone-500">{pr.request_no}</span>
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
                        {statusLabel(pr.status, null)}
                      </span>
                      <span className="text-[11px] text-stone-400">{pr.ministry}</span>
                    </div>
                    <div className="mt-0.5 truncate text-sm font-semibold text-stone-800">{pr.title}</div>
                    <div className="text-[11px] text-stone-400">Submitted {formatDate(pr.submitted_at)}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-bold text-stone-800">{formatCurrency(pr.estimated_amount)}</div>
                    <Link href="/payment-requests"
                      className="text-[11px] font-semibold text-[#4a6da7] hover:underline">
                      Track &rarr;
                    </Link>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      )}

      {/* ── Budget changes ───────────────────────────────────────────────
          Deciding one still happens on the budget page, where the figures,
          the ministry's other lines and the resolution fields are. This is
          where you find out there is one to decide, and what happened to
          yours — which is what was missing, not another decision form. */}
      {tab === "budget" && (
        loading ? (
          <div className="text-center py-12 text-stone-400 text-sm">Loading…</div>
        ) : (
          <div className="space-y-4">
            {decidesBudget && budgetDecisions.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  <PiggyBank size={12} /> Awaiting your decision
                </div>
                <div className="space-y-2">
                  {budgetDecisions.map(r => {
                    const { name, amount } = budgetLineOf(r);
                    return (
                      <Card key={r.id} className="border-amber-200">
                        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                                {CHANGE_VERB[r.change_type] ?? "Change"}
                              </span>
                              <span className="text-[11px] font-semibold text-stone-500">{r.ministry}</span>
                            </div>
                            <div className="mt-0.5 truncate text-sm font-bold text-stone-800">{name}</div>
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-stone-500">
                              <span className="font-medium">{r.requested_by}</span>
                              <span className="text-stone-400">{formatDate(r.requested_at)}</span>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            {amount > 0 && (
                              <div className="text-sm font-bold tabular-nums text-stone-800">
                                {formatCurrency(amount)}
                              </div>
                            )}
                            <Link href={`/budget?ministry=${encodeURIComponent(r.ministry)}`}
                              className="text-[11px] font-bold text-[#4a6da7] hover:underline">
                              Review on the budget page &rarr;
                            </Link>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Your budget requests
              </div>
              {myBudgetRequests.length === 0 ? (
                <Card><CardBody>
                  <div className="space-y-2 py-8 text-center">
                    <p className="text-sm text-stone-400">
                      You have not asked for a change to an approved budget.
                    </p>
                    <p className="text-xs text-stone-400">
                      A payment nothing in the budget covers can still be verified &mdash; but if it
                      is going to recur, the line is worth asking for.
                    </p>
                    <Link href="/budget"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-[12px] font-bold text-[#4a6da7] transition-colors hover:border-[#4a6da7]/40 hover:bg-[#f5f9ff]">
                      <PiggyBank size={13} /> Request a budget line &rarr;
                    </Link>
                  </div>
                </CardBody></Card>
              ) : (
                <div className="space-y-2">
                  {myBudgetRequests.map(r => {
                    const { name, amount } = budgetLineOf(r);
                    const decided = r.status !== "pending";
                    return (
                      <Card key={r.id} className={r.status === "rejected" ? "border-red-200" : ""}>
                        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-semibold text-stone-500">
                                {CHANGE_VERB[r.change_type] ?? "Change"} &middot; {r.ministry}
                              </span>
                              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                r.status === "approved" ? "bg-green-100 text-green-800"
                                : r.status === "rejected" ? "bg-red-100 text-red-700"
                                : "bg-amber-100 text-amber-800"}`}>
                                {r.status === "approved" ? "Approved"
                                  : r.status === "rejected" ? "Declined" : "With the board"}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-sm font-bold text-stone-800">{name}</div>
                            <div className="text-[11px] text-stone-400">
                              Asked {formatDate(r.requested_at)}
                              {decided && (r.approved_at || r.rejected_at)
                                ? ` · decided ${formatDate(r.approved_at ?? r.rejected_at ?? "")}` : ""}
                              {r.resolution_ref ? ` · EXCO ${r.resolution_ref}` : ""}
                            </div>
                            {/* The reason is the whole point of being told. */}
                            {r.status === "rejected" && r.rejection_reason && (
                              <div className="mt-1 rounded-lg bg-red-50 px-2.5 py-1.5 text-[12px] text-red-700">
                                {r.rejection_reason}
                              </div>
                            )}
                          </div>
                          {amount > 0 && (
                            <div className="shrink-0 text-sm font-bold tabular-nums text-stone-800">
                              {formatCurrency(amount)}
                            </div>
                          )}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )
      )}

      {tab !== "requests" && tab !== "budget" && !(tab === "my_pvs" && !raisesVouchers) && (
      loading ? (
        <div className="text-center py-12 text-stone-400 text-sm">Loading…</div>
      ) : pvList.length === 0 ? (
        <Card><CardBody>
          <div className="py-8 text-center text-stone-400 text-sm">
            {tab === "pending" ? "No PVs awaiting your verification" : "No PVs found"}
          </div>
        </CardBody></Card>
      ) : (
        <div className="space-y-3">
          {pvList.map((pv) => {
            const attachments = (pv.attachments as string[] | undefined) ?? [];
            const hasAttach = attachments.length > 0;
            const docsOpen = expandedDocs.has(pv.id!);
            return (
            <Card key={pv.id} className={selected?.id === pv.id ? "border-[#4a6da7]" : ""}>
              <div className="px-4 py-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-semibold text-stone-500">{pv.pv_no}</span>
                      <StatusBadge status={computedBadgeStatus(pv)} />
                      {onBehalf(pv.ministry) && (
                        <span className="text-xs bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full font-medium">
                          on their behalf
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-stone-800">{pv.payee_name}</div>
                    <div className="text-xs text-stone-500">{pv.ministry} · {pv.purpose}</div>
                    <div className="text-xs text-stone-400">By {pv.submitted_by_email} · {formatDate(pv.submitted_at!)}</div>
                  </div>
                  <div className="text-base font-bold text-stone-800">{formatCurrency(pv.amount!)}</div>
                </div>

                {isActionTab && (
                  <BudgetImpact ministry={pv.ministry} projectName={pv.project}
                    amount={pv.amount ?? 0} excludePvId={pv.id} date={pv.date} variant="chip" />
                )}

                <div className="flex items-center gap-2">
                  {hasAttach && (
                    <button
                      onClick={() => toggleDocs(pv.id!)}
                      className="flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-stone-600 transition-colors">
                      <Paperclip size={10} />
                      {attachments.length} Doc{attachments.length !== 1 ? "s" : ""}
                      {docsOpen ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                    </button>
                  )}
                  <Link href={`/my-pvs/${pv.id}`}
                    className="flex items-center gap-1 text-[10px] text-stone-400 hover:text-[#4a6da7] transition-colors">
                    <ExternalLink size={10} /> View full PV
                  </Link>
                </div>

                {docsOpen && hasAttach && (
                  <div className="border-t border-stone-100 pt-3">
                    <p className="text-xs font-semibold text-stone-500 mb-2 flex items-center gap-1">
                      <Paperclip size={11} /> Supporting Documents ({attachments.length})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {attachments.map((url, i) => (
                        <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                          className="group relative block">
                          {isImage(url) ? (
                            <div className="w-24 h-24 rounded-lg overflow-hidden border border-stone-200 hover:border-[#4a6da7] transition-colors">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt={`Attachment ${i + 1}`}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-stone-200 hover:border-[#4a6da7] bg-white transition-colors">
                              <FileText size={16} className="text-stone-400" />
                              <span className="text-xs text-stone-600 max-w-[100px] truncate">
                                {url.split("/").pop() ?? `File ${i + 1}`}
                              </span>
                              <ExternalLink size={10} className="text-stone-400 shrink-0" />
                            </div>
                          )}
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {isActionTab && (
                  selected?.id === pv.id ? (
                    <div className="space-y-2 pt-2 border-t border-stone-100">
                      <textarea
                        className="w-full border-2 border-stone-800 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2f5b9c] resize-none h-16"
                        placeholder="Remarks (optional)"
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                      />
                      {onBehalf(pv.ministry) && (
                        <p className="text-[11px] text-stone-500">
                          You are verifying for {pv.ministry}. Your name goes on the voucher,
                          recorded as having signed on their behalf.
                        </p>
                      )}
                      {/* What will actually stop this, said before the button
                          is pressed. The budget line is checked server-side on
                          the same figures BudgetImpact shows above, so the two
                          cannot disagree. */}
                      <div className="flex gap-2">
                        <Button variant="primary" size="sm" loading={acting} onClick={() => act(pv.id!, "APPROVED")} className="flex-1">
                          <CheckCircle size={14} /> Verify
                        </Button>
                        <Button variant="danger" size="sm" loading={acting} onClick={() => act(pv.id!, "REJECTED")} className="flex-1">
                          <XCircle size={14} /> Reject
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => { setSelected(null); setRemarks(""); }}>Cancel</Button>
                      </div>
                    </div>
                  ) : pv.status === "PENDING_CHECK" && amCheckerFor(pv.ministry) ? (
                    /* The checker confirms the figures and particulars. They
                       are not verifying the payment — that stays with the EXCO
                       Member, and the voucher goes back to them. */
                    <Button variant="primary" size="sm" loading={acting} onClick={() => act(pv.id!, "CHECKED")}>
                      <CheckCircle size={14} /> Particulars are correct
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setSelected(pv)}>Review</Button>
                  )
                )}
              </div>
            </Card>
            );
          })}
        </div>
      ))}

      {/* The standing delegations were moved below the queue first, for the
          reason that commit gave: they are set once a year and the queue is
          why anybody opens this page. They have since left the page entirely,
          to /ministry/delegates behind the button in the header, which is the
          same reasoning carried the rest of the way. */}
    </div>
  );
}
