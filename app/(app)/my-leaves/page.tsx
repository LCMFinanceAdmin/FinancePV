"use client";
import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDate, formatDays as tidy } from "@/lib/utils";
import { ApprovalChain } from "@/components/leave/approval-chain";
import { roleLabel } from "@/lib/utils";
import { loadRoles } from "@/lib/roles";
import { leaveRouting, gapReason, type RoutingGap } from "@/lib/leave-approvers";
import { slotsOf, type RequiredApprover } from "@/lib/leave-decision";
import { describeSlots } from "@/lib/approver-label";
import { StaffOnly } from "@/components/auth/staff-only";
import { SignaturePad } from "@/components/ui/signature-pad";
import { openLeaveForm } from "@/components/leave/leave-form-html";
import { openLeaveYear } from "@/components/leave/leave-year-html";
import { CalendarDays, Plus, CheckCircle2, XCircle, Clock, X, Upload, Check, AlertTriangle, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";

interface LeaveType {
  code: string; name: string; days_per_year: number;
  is_replacement: boolean; requires_doc: boolean; sort_order: number; active: boolean;
}
interface LeaveApp {
  id: string; leave_no: string; leave_type_code: string; start_date: string;
  applicant_email?: string; applicant_name?: string; applicant_signature?: string | null;
  /** The post held when the application was made — printed on the filed form. */
  designation?: string | null;
  end_date: string; days: number; reason: string; status: string;
  applied_at: string;
  balance_annual_before?: number | null; balance_medical_before?: number | null;
  approvals: { email?: string; name: string; position?: string; action: string; timestamp: string; remarks?: string; for_email?: string; signature_data?: string }[];
  required_approvers?: { email: string; name: string; position?: string; external?: boolean }[];
}
interface ReplacementDay { id: string; work_date: string; days: number; reason: string; }

const STATUS_COLOR: Record<string, string> = {
  PENDING:  "bg-amber-100 text-amber-700",
  APPROVED: "bg-green-100 text-green-700",
  REJECTED: "bg-red-100 text-red-700",
  CANCELLED:"bg-stone-100 text-stone-500",
};
const STATUS_ICON: Record<string, React.ReactNode> = {
  PENDING:  <Clock size={11} />,
  APPROVED: <CheckCircle2 size={11} />,
  REJECTED: <XCircle size={11} />,
  CANCELLED:<X size={11} />,
};

export default function MyLeavesPage() {
  return <StaffOnly feature="Leave" gate="leave"><MyLeavesInner /></StaffOnly>;
}

function MyLeavesInner() {
  const supabase = createClient();
  const [leaveTypes,       setLeaveTypes]       = useState<LeaveType[]>([]);
  const [offeredCodes,     setOfferedCodes]     = useState<Set<string>>(new Set());
  const [applications,     setApplications]     = useState<LeaveApp[]>([]);
  const [replacementDays,  setReplacementDays]  = useState<ReplacementDay[]>([]);
  const [loading,          setLoading]          = useState(true);
  const [tab,              setTab]              = useState<"balance"|"pending"|"history">("balance");
  // Annual leave rises with service — 14 / 21 / 25 days, per the Terms and
  // Conditions (A9.1, B8.1, C7.1). Worked out by the database, which is the
  // only place that knows the start date, and returned per leave type.
  const [entitlements,     setEntitlements]     = useState<Record<string, number>>({});
  const [yearsOfService,   setYearsOfService]   = useState<number | null>(null);
  // Hospitalisation's 60 days are an aggregate that includes ordinary sick
  // leave — Employment Act s60F. This maps a leave type to the other type whose
  // days also count against its ceiling.
  const [aggregateWith,    setAggregateWith]    = useState<Record<string, string>>({});
  // How each entitlement is arrived at — BANDED, FIXED, EARNED or AS_NEEDED —
  // and which rung of the service ladder this person is on. Zero means two
  // different things (not yet qualified, versus no fixed allowance at all) and
  // the card cannot tell them apart without this.
  const [entMeta, setEntMeta] = useState<Record<string, {
    kind: string; band: string | null; minMonths: number;
  }>>({});
  const [showApply,        setShowApply]        = useState(false);
  const [userEmail,        setUserEmail]        = useState("");
  const [userName,         setUserName]         = useState("");
  const [userDesignation,  setUserDesignation]  = useState("");
  /** Only a pastor is asked to notify a congregation. */
  const [toast,            setToast]            = useState({ msg: "", ok: true });
  const year = new Date().getFullYear();

  // Apply form state
  const [form, setForm] = useState({
    leave_type_code: "ANNUAL", start_date: "", end_date: "", reason: "", attachment_url: "",
    // How the congregation was told. A pastor is expected to notify them; since
    // the General Manager took them off the approval chain there was nothing to
    // show for it, and the person signing had no sight of whether it happened.
    congregation_ack_url: "", congregation_ack_name: "", congregation_ack_note: "",
  });
  const [ackUploading, setAckUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [resending,  setResending]  = useState<string | null>(null);
  const [applicantSig, setApplicantSig] = useState<string | null>(null);
  // Set while amending an existing application rather than making a new one.
  const [editingId, setEditingId] = useState<string | null>(null);
  // When the form was opened — the date printed on it, set by the click.
  const [openedAt, setOpenedAt] = useState<Date | null>(null);
  // email → role, so an application submitted before positions were recorded
  // still names the office rather than showing a bare name.

  function showMsg(msg: string, ok = true) {
    setToast({ msg, ok }); setTimeout(() => setToast({ msg: "", ok: true }), 3000);
  }

  async function load() {
    setLoading(true);
    const { data: { session } } = await supabase.auth.getSession();
    const email = session?.user?.email ?? "";
    setUserEmail(email);

    // The role names come from app_roles, and roleLabel reads them from a cache
    // this page never filled — so a Dean's post would have printed as
    // "DEAN ORANG ASLI DISTRICT" rather than "Dean — Orang Asli District".
    // Cached for the page's lifetime, so this costs one request at most.
    const [{ data: lt }, { data: apps }, { data: rdays }, { data: profile }, { data: ents }] = await Promise.all([
      supabase.from("leave_types").select("*").eq("active", true).order("sort_order"),
      supabase.from("leave_applications").select("*").eq("applicant_email", email)
        .order("applied_at", { ascending: false }),
      supabase.from("replacement_days_earned").select("*").eq("employee_email", email)
        .gte("work_date", `${year}-01-01`).lte("work_date", `${year}-12-31`),
      supabase.from("user_roles").select("full_name,designation,role").eq("email", email).single(),
      supabase.rpc("my_leave_entitlements"),
    ]);
    await loadRoles(supabase);

    const entMap: Record<string, number> = {};
    const aggMap: Record<string, string> = {};
    const metaMap: Record<string, { kind: string; band: string | null; minMonths: number }> = {};
    let yrs: number | null = null;
    for (const e of (ents ?? []) as {
      code: string; days: number; years_of_service: number | null; aggregate_with: string | null;
      kind: string; min_months_service: number; band_label: string | null;
    }[]) {
      entMap[e.code] = Number(e.days);
      if (e.aggregate_with) aggMap[e.code] = e.aggregate_with;
      if (e.years_of_service != null) yrs = e.years_of_service;
      metaMap[e.code] = {
        kind: e.kind, band: e.band_label, minMonths: Number(e.min_months_service ?? 0),
      };
    }
    setEntitlements(entMap);
    setAggregateWith(aggMap);
    setEntMeta(metaMap);
    setYearsOfService(yrs);

    // Which types are offered to me, as opposed to which exist. The entitlement
    // function is the one place that knows a man is not offered maternity leave
    // (181) — and its answer was being discarded here, so the restriction had
    // no effect on anything anybody could see.
    //
    // Kept apart from leaveTypes because that list is also how an application
    // gets its name for display. Filtering it would leave anybody who applied
    // before the rule arrived looking at a bare code in their own history.
    //
    // An empty answer used to mean "the function could not place you", and this
    // showed everything rather than hide an entitlement over a blank field.
    // Since 191 it means something else and stronger: no payroll, no LCM leave.
    // An entitled person always gets rows back — annual leave at the least — so
    // empty now means not entitled, and showing the full list to somebody who
    // may apply for none of it is the worse error. StaffOnly turns those people
    // away first, but it defaults to allowing an account with no directory
    // record at all, and that is the gap this closes.
    setOfferedCodes(new Set(Object.keys(entMap)));

    setLeaveTypes(lt ?? []);
    setApplications(apps ?? []);
    setReplacementDays(rdays ?? []);
    setUserName(profile?.full_name ?? email);
    // The post on the form: a recorded designation where there is one, the
    // role otherwise.
    //
    // It used to be the designation alone, and the form told anybody without
    // one to "ask Finance to add your designation" — which pointed at nothing.
    // Twenty of the twenty-five accounts have no designation, there is no
    // screen anywhere that sets this column, and the Finance Executive reading
    // that sentence was being told to ask herself. The role already carries the
    // title, and carries it more reliably: it is what the rest of the app shows
    // and it changes when the post does. A designation stays as the override
    // for a job title the role does not describe — "LCM Office Staff" against a
    // STAFF role.
    setUserDesignation(profile?.designation?.trim() || roleLabel(profile?.role));
    setLoading(false);
  }

  useEffect(() => { load(); }, []);

  // Calculate leave balance for current year
  function getBalance(typeCode: string, type: LeaveType) {
    const yearApps = applications.filter(a =>
      a.leave_type_code === typeCode && a.status === "APPROVED" &&
      new Date(a.start_date).getFullYear() === year
    );
    const usedDays = yearApps.reduce((s, a) => s + Number(a.days), 0);

    if (type.is_replacement) {
      const earned = replacementDays.reduce((s, r) => s + Number(r.days), 0);
      return { entitlement: earned, used: usedDays, remaining: Math.max(0, earned - usedDays) };
    }
    const entitlement = entitlements[typeCode] ?? type.days_per_year;

    // Where a ceiling is shared, the other type's days come off it too, so
    // eighteen days of ordinary sick leave leave forty-two of hospitalisation
    // rather than sixty. Counting them separately would over-grant by the
    // whole of the smaller entitlement.
    const partner = aggregateWith[typeCode];
    const partnerDays = partner
      ? applications
          .filter(a => a.leave_type_code === partner && a.status === "APPROVED"
                    && new Date(a.start_date).getFullYear() === year)
          .reduce((s, a) => s + Number(a.days), 0)
      : 0;

    const counted = usedDays + partnerDays;
    return {
      entitlement,
      used: counted,
      remaining: Math.max(0, entitlement - counted),
    };
  }

  /** How a leave type's allowance should be described — the one place that
   *  decides it, so the balance card and the apply form cannot disagree.
   *
   *  They did disagree. The card read the service-banded figure from
   *  my_leave_entitlements(); the form printed leave_types.days_per_year, which
   *  is only the base of the ladder. Somebody with seven years of service read
   *  "5 used / 21 total" on the Balance tab, ticked Annual Leave on the next
   *  screen, and was told "Entitlement: 14 days a year". Two clicks apart.
   */
  function describeEntitlement(type: LeaveType) {
    const bal  = getBalance(type.code, type);
    const meta = entMeta[type.code];
    const kind = meta?.kind ?? (type.is_replacement ? "EARNED" : "FIXED");

    // No fixed allowance is not the same as none left, and neither is the same
    // as not yet qualified. All three used to render identically as zero.
    const asNeeded = kind === "AS_NEEDED";
    const notYet = kind === "BANDED" && bal.entitlement === 0 && (meta?.minMonths ?? 0) > 0;

    const subtitle =
      asNeeded ? "No fixed allowance — apply as the need arises"
      : kind === "EARNED" ? "Only what you have earned working rest days"
      : notYet ? `Starts after ${meta!.minMonths} months of service`
      : kind === "BANDED" && meta?.band
        ? `${tidy(bal.entitlement)} days — ${meta.band} of service`
        : `${tidy(bal.entitlement)} days a year`;

    return { bal, meta, kind, asNeeded, notYet, subtitle };
  }

  /** The line under the apply form's tick grid: what this type allows and what
   *  is left of it, from the same figures the Balance tab shows.
   *
   *  The kinds that have no annual figure get the rule instead of a number —
   *  quoting a balance for compassionate leave, or an entitlement for one
   *  earned a day at a time, would be inventing an allowance that isn't there.
   */
  function entitlementLine(type: LeaveType): string {
    const { bal, asNeeded, notYet, kind, subtitle } = describeEntitlement(type);
    if (asNeeded || notYet) return subtitle;
    if (kind === "EARNED") {
      return bal.entitlement === 0
        ? "No replacement days earned yet"
        : `${tidy(bal.entitlement)} day${bal.entitlement === 1 ? "" : "s"} earned — ${tidy(bal.remaining)} left`;
    }
    // A banded type nobody is placed on falls through to here at zero; saying
    // "0 days a year" reads like an allowance spent rather than one absent.
    if (bal.entitlement === 0) return "No entitlement recorded for this type";
    return `Entitlement: ${subtitle} — ${tidy(bal.remaining)} left`;
  }

  // Calculate working days (excl weekends) between two dates
  function calcDays(start: string, end: string): number {
    if (!start || !end) return 0;
    let count = 0;
    const d = new Date(start);
    const e = new Date(end);
    while (d <= e) {
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) count++;
      d.setDate(d.getDate() + 1);
    }
    return count;
  }

  function startEdit(app: LeaveApp) {
    setForm({
      leave_type_code: app.leave_type_code,
      start_date: app.start_date,
      end_date: app.end_date,
      reason: app.reason,
      attachment_url: "",
      congregation_ack_url: "", congregation_ack_name: "", congregation_ack_note: "",
    });
    // A fresh signature is required: the applicant is declaring the amended
    // details, not the ones they signed before.
    setApplicantSig(null);
    setEditingId(app.id);
    setOpenedAt(new Date());
    setShowApply(true);
  }

  function closeApply() {
    setShowApply(false);
    setEditingId(null);
    setOpenedAt(null);
    setApplicantSig(null);
    setForm({ leave_type_code: "ANNUAL", start_date: "", end_date: "", reason: "", attachment_url: "",
      congregation_ack_url: "", congregation_ack_name: "", congregation_ack_note: "" });
  }

  async function amendLeave() {
    const days = calcDays(form.start_date, form.end_date);
    setSubmitting(true);
    const res = await fetch("/api/leave-amend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        leave_id: editingId,
        leave_type_code: form.leave_type_code,
        start_date: form.start_date,
        end_date: form.end_date,
        days,
        reason: form.reason,
        attachment_url: form.attachment_url || null,
        applicant_signature: applicantSig,
      }),
    });
    setSubmitting(false);
    const b = await res.json().catch(() => ({}));
    if (!res.ok) { showMsg(b.error ?? "Could not amend the application", false); return; }
    closeApply();
    showMsg(b.cleared > 0
      ? `Application amended — ${b.cleared} approval${b.cleared === 1 ? "" : "s"} cleared, it needs signing again`
      : "Application amended");
    await load();
  }

  /** Attach the notice the pastor sent their congregation.
   *
   *  Stored under their own address, which is what the bucket policy allows —
   *  a pastor attaches to their own application and nobody else's. Uploaded
   *  before the application exists, so the path is keyed on time rather than
   *  on a leave number that has not been issued yet.
   */
  async function uploadAck(file: File) {
    if (!userEmail) return;
    setAckUploading(true);
    try {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${userEmail.toLowerCase()}/${Date.now()}-${safe}`;
      const { error } = await supabase.storage.from("leave-docs").upload(path, file, { upsert: false });
      if (error) { showMsg(error.message, false); return; }
      setForm(f => ({ ...f, congregation_ack_url: path, congregation_ack_name: file.name }));
    } finally {
      setAckUploading(false);
    }
  }

  async function submitLeave() {
    if (!form.start_date || !form.end_date) {
      showMsg("Please choose your first and last day of leave", false); return;
    }
    // A leave form is signed by the person asking for it — approving officers
    // sign the same sheet, so an unsigned application would be a form with a
    // blank in the first box.
    if (!applicantSig) { showMsg("Please sign the application before submitting", false); return; }
    const days = calcDays(form.start_date, form.end_date);
    if (days <= 0) { showMsg("End date must be after start date", false); return; }

    // Amending an existing application keeps its leave number and its place in
    // the queue; only a brand new one takes a fresh number.
    if (editingId) { await amendLeave(); return; }

    setSubmitting(true);

    // Assigned approvers win; otherwise pastors route through their head pastor
    // or district Dean, and staff through the GM and/or Bishop per their record.
    const routing = await leaveRouting(supabase, userEmail);
    const resolved = routing.approvers;
    if (resolved.length === 0) {
      showMsg("No approver could be worked out for your account — ask Finance to check your record.", false);
      setSubmitting(false);
      return;
    }
    // `external` marks approvers with no account — currently the church council
    // President, who acts through an emailed link rather than signing in.
    // Everything the routing decided, not a hand-picked subset.
    //
    // This used to copy email, name, position and external and drop the rest,
    // which silently threw away both fields that say how the chain is to be
    // read: `group`, which makes several approvers one slot that any of them
    // settles, and `step`, which puts them in order. The pastoral rule of
    // September 2026 — any one of the Bishop, Dean or Pastor in Charge — was
    // written, stored without its group, and so required all three signatures
    // instead of one, which is the very thing it was written to stop.
    const resolvedApprovers = resolved.map(a => ({
      email: a.email, name: a.name, position: a.position ?? "",
      ...(a.external ? { external: true } : {}),
      ...(a.group ? { group: a.group } : {}),
      ...(a.step ? { step: a.step } : {}),
    }));

    // The balances shown on the form are the ones stored, so the record and
    // what the applicant signed can never disagree.
    const balanceAnnual  = annualBalance;
    const balanceMedical = medicalBalance;

    // The number is assigned by a trigger inside this insert (migration 173).
    // Fetching it first was two round trips with a gap between them, and the
    // read could not see other people's applications anyway — which is why an
    // ordinary member of staff was handed a number that already existed.
    const { data: created, error } = await supabase.from("leave_applications").insert({
      applicant_email:    userEmail,
      applicant_name:     userName,
      leave_type_code:    form.leave_type_code,
      start_date:         form.start_date,
      end_date:           form.end_date,
      days,
      reason:             form.reason,
      attachment_url:     form.attachment_url || null,
      // The post as it stands today. Frozen here rather than looked up when
      // the form is opened, so a filed copy keeps reading as it did when it
      // was signed.
      designation:        userDesignation || null,
      congregation_ack_url:  form.congregation_ack_url || null,
      congregation_ack_name: form.congregation_ack_name || null,
      congregation_ack_note: form.congregation_ack_note.trim() || null,
      ...(form.congregation_ack_url || form.congregation_ack_note.trim()
        ? { congregation_ack_at: new Date().toISOString() } : {}),
      applicant_signature: applicantSig,
      required_approvers: resolvedApprovers,
      // Kept, not recomputed later: the chain is a record of what was decided
      // at submission and so is the reason it looks the way it does. Null when
      // there was nothing wrong with it.
      routing_gap: routing.gap,
      // The Bishop's leave needs no approval, so it is not left sitting in a
      // queue nobody can clear — it is granted here and announced below.
      ...(routing.notifyOnly ? { status: "APPROVED" } : {}),
      balance_annual_before:  balanceAnnual,
      balance_medical_before: balanceMedical,
    }).select("id").single();

    if (error) { setSubmitting(false); showMsg("Submission failed: " + error.message, false); return; }

    // Tell the approvers it's waiting on them. Fire-and-forget: the
    // application is already saved, and a mail problem must not read as a
    // failed submission.
    // Telling the approvers is the whole point of submitting: an application
    // nobody is told about waits until the applicant chases it by hand. This
    // used to be fired and forgotten, so a failure was invisible to everyone.
    const warnings: string[] = [];
    if (created?.id) {
      try {
        const res = await fetch("/api/leave-submitted", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leave_id: created.id }),
        });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          warnings.push(b.error ?? "your approvers could not be notified");
        }
      } catch {
        warnings.push("your approvers could not be notified");
      }
    }

    // The church council President can't be notified in-app — they have no
    // account — so their link goes out by email straight away. A failure here
    // must not look like the application failed: it's already saved, and the
    // link can be resent from the pending card.
    if (created?.id && resolvedApprovers.some(a => a.external)) {
      const res = await fetch("/api/leave-council-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leave_id: created.id }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        warnings.push(b.error ?? "the church council link could not be emailed");
      }
    }

    setSubmitting(false);
    closeApply();
    if (warnings.length) {
      // The application itself is saved either way, so say that first — the
      // failure is in telling people, and it is fixable from the pending card.
      showMsg(`Application submitted, but ${warnings.join(" and ")}. Use “Resend council link”, or tell your approvers directly.`, false);
    } else if (routing.notifyOnly) {
      showMsg("Leave recorded — the church has been notified. No approval is needed.");
    } else {
      showMsg("Leave application submitted");
    }
    await load();
  }

  async function resendCouncilLink(leaveId: string) {
    setResending(leaveId);
    const res = await fetch("/api/leave-council-invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leave_id: leaveId }),
    });
    setResending(null);
    const b = await res.json().catch(() => ({}));
    if (!res.ok) { showMsg(b.error ?? "Could not send the link", false); return; }
    showMsg("Approval link emailed to the church council President");
  }

  async function cancelLeave(leaveId: string) {
    setCancelling(leaveId);
    const res = await fetch("/api/leave-action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leave_id: leaveId, action: "CANCELLED" }),
    });
    setCancelling(null);
    if (!res.ok) { const b = await res.json(); showMsg(b.error ?? "Failed", false); return; }
    showMsg("Leave cancelled");
    await load();
  }

  const viewForm = (l: LeaveApp) => openLeaveForm({
    ...l,
    applicant_name: l.applicant_name ?? userName,
    applicant_email: l.applicant_email ?? userEmail,
    leave_type: leaveTypes.find(t => t.code === l.leave_type_code)?.name ?? l.leave_type_code,
    designation: l.designation ?? userDesignation,
    required_approvers: l.required_approvers ?? [],
    approvals: l.approvals ?? [],
  });

  /** The years this person has applied for leave in, newest first. */
  const leaveYears = [...new Set(
    applications.map(a => new Date(a.start_date).getFullYear()).filter(Number.isFinite),
  )].sort((a, b) => b - a);

  /**
   * A year of leave on one sheet.
   *
   * For the year now running the three columns come from getBalance, which
   * is the one place that decides entitlement — so the sheet and the Balance
   * tab cannot disagree, and entitled less taken really does equal the
   * balance even where two types share a ceiling.
   *
   * For an earlier year only the days taken are stated. Entitlement is
   * derived from years of service as they stand today, so quoting it
   * against a past year would print a figure that was never true. The sheet
   * says so on its face rather than leaving two dashes unexplained.
   */
  const viewYear = (y: number) => {
    const inYear = applications.filter(a => new Date(a.start_date).getFullYear() === y);
    const isCurrent = y === year;
    const summary = leaveTypes
      .filter(t => inYear.some(a => a.leave_type_code === t.code))
      .map(t => {
        // Days taken against this type and no other. getBalance folds in a
        // partner type where a ceiling is shared, which is right for the
        // balance and wrong for a column headed Taken: it would tell
        // somebody who took no hospitalisation leave that they took four.
        const taken = inYear
          .filter(a => a.leave_type_code === t.code && a.status === "APPROVED")
          .reduce((s, a) => s + Number(a.days), 0);
        if (!isCurrent) return { name: t.name, taken, entitlement: null, balance: null };
        const b = getBalance(t.code, t);
        return { name: t.name, taken, entitlement: b.entitlement, balance: b.remaining };
      });

    openLeaveYear({
      year: y,
      applicant_name: userName,
      applicant_email: userEmail,
      designation: userDesignation,
      balancesAreCurrent: isCurrent,
      summary,
      rows: [...inYear]
        .sort((a, b) => a.start_date.localeCompare(b.start_date))
        .map(a => ({
          leave_no: a.leave_no,
          type_name: leaveTypes.find(t => t.code === a.leave_type_code)?.name ?? a.leave_type_code,
          start_date: a.start_date,
          end_date: a.end_date,
          days: Number(a.days),
          status: a.status,
          settled_by: (a.approvals ?? [])
            .filter(x => x.action === "APPROVED" || x.action === "REJECTED")
            .map(x => ({ name: x.name, position: x.position, action: x.action })),
        })),
      printed_at: new Date().toISOString(),
    });
  };

  const pending  = applications.filter(a => a.status === "PENDING");
  const history  = applications.filter(a => a.status !== "PENDING");
  const selected = leaveTypes.find(t => t.code === form.leave_type_code);
  const previewDays = calcDays(form.start_date, form.end_date);

  // What the tick grid says about the type now ticked. Worked out from the
  // entitlement the database returned, so it is the same figure as the Balance
  // tab — these two lines are on screen within two clicks of each other.
  const selectedEnt  = selected ? describeEntitlement(selected) : null;
  const selectedLine = selected ? entitlementLine(selected) : null;
  const selectedPartnerCode = selected ? aggregateWith[selected.code] : undefined;
  const selectedPartner = selectedPartnerCode
    ? leaveTypes.find(t => t.code === selectedPartnerCode)?.name.toLowerCase() ?? "sick leave"
    : null;

  // The figures the printed form asks for, worked out once and reused both
  // here and on submission, so what the applicant sees is exactly what is
  // snapshotted onto the record.
  // What I may actually apply for: active, and offered to me by name.
  const offeredTypes = leaveTypes.filter(t => t.active && offeredCodes.has(t.code));

  const annualType   = leaveTypes.find(t => t.code === "ANNUAL");
  const medicalType  = leaveTypes.find(t => t.code === "MEDICAL");
  const annualBalance  = annualType  ? getBalance("ANNUAL", annualType).remaining   : null;
  const medicalBalance = medicalType ? getBalance("MEDICAL", medicalType).remaining : null;

  // Captured when the form is opened rather than read during render: the date
  // on a form is "when it was filled in", and reading the clock while
  // rendering makes the server and the browser disagree.
  const todayLabel = openedAt
    ? openedAt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    : "";

  // Note 1: Annual Leave wants 7 days' notice. Warn rather than block — the
  // rule has exceptions, and the approvers can see the dates for themselves.
  const noticeShort = !!openedAt && form.leave_type_code === "ANNUAL" && !!form.start_date &&
    (new Date(form.start_date).getTime() - openedAt.getTime()) < 7 * 86400_000;

  // Who this will go to, resolved live so the applicant knows before sending.
  const [chainPreview, setChainPreview] = useState("");
  /** Set when the chain is not the one the rules describe — see RoutingGap. */
  const [chainGap, setChainGap] = useState<RoutingGap>(null);
  /**
   * Whether the congregational chain was used — not whether they are ordained.
   *
   * A retired pastor on contract at the office is both a pastor and office
   * staff, and asking him to tell a congregation he does not serve reads as
   * the app not knowing who he is. Null until the routing has answered, so the
   * question is not asked and then withdrawn.
   */
  const [pastoralChain, setPastoralChain] = useState<boolean | null>(null);
  useEffect(() => {
    if (!showApply || !userEmail) return;
    let cancelled = false;
    leaveRouting(supabase, userEmail).then(r => {
      if (cancelled) return;
      setChainGap(r.gap);
      setPastoralChain(r.pastoral);
      // An empty list means two opposite things. Saying the wrong one tells
      // the Bishop his leave is stuck, or tells somebody whose routing is
      // broken that all is well.
      setChainPreview(
        r.notifyOnly
          ? "No approval needed — the church will be notified that you are away."
          : r.approvers.length
            // Slots, so the alternatives read as a choice before it is sent.
            // A pastor shown "the Bishop and the Dean and the Pastor in
            // Charge" is being told their leave needs three signatures, and
            // the rule is that any one of them settles it.
            ? describeSlots(slotsOf(r.approvers as RequiredApprover[]))
            : "No approver could be worked out — ask Finance to check your record.");
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [showApply, userEmail, supabase]);


  if (loading) return <div className="p-8 text-center text-stone-400 text-sm">Loading…</div>;

  return (
    <div className="cloudlight-page max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex justify-between items-start">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-[#4f7fc3]">Staff services</p>
          <h1 className="text-xl font-bold text-stone-800">My Leave</h1>
          <p className="text-sm text-stone-400">{year} leave summary for {userName}</p>
        </div>
        <Button size="sm" onClick={() => { setOpenedAt(new Date()); setShowApply(true); }}>
          <Plus size={13} /> Apply for Leave
        </Button>
      </div>

      {toast.msg && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl text-sm shadow-lg text-white flex items-center gap-2 ${toast.ok ? "bg-green-600" : "bg-red-500"}`}>
          {toast.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {toast.msg}
        </div>
      )}

      {/* Tabs */}
      <div className="flex w-fit gap-1 rounded-2xl border border-[#dbe9fb] bg-[#edf6ff] p-1.5">
        {(["balance", "pending", "history"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors capitalize ${
              tab === t ? "bg-[#2563eb] text-white shadow-sm" : "text-stone-600 hover:bg-white"
            }`}>
            {t === "pending" ? `Pending (${pending.length})` : t === "history" ? "History" : "Balance"}
          </button>
        ))}
      </div>

      {/* ── Balance tab ── */}
      {tab === "balance" && (
        <>
          {yearsOfService != null && (
            <p className="mb-3 text-sm text-stone-500">
              Worked out from your <strong className="text-stone-700">{yearsOfService} year{yearsOfService === 1 ? "" : "s"}</strong> of
              completed service. Annual and sick leave both rise with it.
            </p>
          )}

          {!loading && offeredTypes.length === 0 && (
            <div className="rounded-2xl border border-[#e3edf9] bg-white px-6 py-10 text-center">
              <p className="text-sm font-medium text-stone-600">No leave entitlement on this account</p>
              <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-stone-500">
                LCM&rsquo;s leave belongs to LCM&rsquo;s payroll. If you believe LCM employs you,
                ask a Finance Executive to check your payroll record &mdash; this follows it.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {offeredTypes.map(type => {
              const { bal, kind, asNeeded, notYet, subtitle } = describeEntitlement(type);
              const pct = bal.entitlement > 0 ? Math.min(100, (bal.used / bal.entitlement) * 100) : 0;

              return (
                <Card key={type.code}>
                  <CardBody>
                    <div className="mb-2 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{type.name}</p>
                        <p className="mt-0.5 text-xs text-stone-400">{subtitle}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        {asNeeded ? (
                          <p className="pt-1 text-sm font-semibold text-stone-400">as needed</p>
                        ) : (
                          <>
                            <p className="text-2xl font-bold tabular-nums text-[#4a6da7]">{tidy(bal.remaining)}</p>
                            <p className="text-xs text-stone-400">remaining</p>
                          </>
                        )}
                      </div>
                    </div>

                    {bal.entitlement > 0 && (
                      <div className="mt-2">
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#eaf3ff]">
                          <div className="h-full rounded-full bg-gradient-to-r from-[#60a5fa] to-[#818cf8] transition-all"
                            style={{ width: `${pct}%` }} />
                        </div>
                        <div className="mt-1 flex justify-between text-xs text-stone-400 tabular-nums">
                          <span>{tidy(bal.used)} used</span>
                          <span>{tidy(bal.entitlement)} total</span>
                        </div>
                      </div>
                    )}

                    {/* Hospitalisation's ceiling is shared with sick leave, and
                        somebody reading 60 without knowing that will plan on
                        days they do not have. */}
                    {aggregateWith[type.code] && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500">
                        These {tidy(bal.entitlement)} days include any{" "}
                        {leaveTypes.find(t => t.code === aggregateWith[type.code])?.name.toLowerCase()
                          ?? "sick leave"} you have taken — both draw on the same total.
                      </p>
                    )}

                    {kind === "EARNED" && bal.entitlement === 0 && (
                      <p className="mt-1 text-xs text-stone-400">No replacement days earned yet</p>
                    )}

                    {notYet && (
                      <p className="mt-1 text-xs text-stone-400">
                        You have {yearsOfService === 0 ? "under a year" : `${yearsOfService} years`} recorded.
                      </p>
                    )}

                    {type.requires_doc && (
                      <p className="mt-1.5 text-[10px] text-amber-600">* Supporting document required</p>
                    )}
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* ── Pending tab ── */}
      {tab === "pending" && (
        <div className="space-y-3">
          {pending.length === 0 ? (
            <EmptyState icon={<Clock size={24} />} msg="No pending applications" />
          ) : pending.map(app => (
            <LeaveCard key={app.id} app={app} leaveTypes={leaveTypes}
              onCancel={() => cancelLeave(app.id)} cancelling={cancelling === app.id}
              onResendCouncilLink={() => resendCouncilLink(app.id)} resending={resending === app.id}
              onViewForm={() => viewForm(app)} onEdit={() => startEdit(app)} />
          ))}
        </div>
      )}

      {/* ── History tab ── */}
      {tab === "history" && (
        <div className="space-y-3">
          {/* One sheet a year: every application, what became of it, and who
              settled it. This is the thing somebody is asked for at the end of
              a year and has had to assemble by hand from the cards below. */}
          {leaveYears.length > 0 && (
            <div className="rounded-xl border border-[#dbe6f5] bg-white p-4">
              <div className="mb-2 flex items-center gap-2">
                <FileText size={15} className="text-[#4a6da7]" />
                <span className="text-sm font-bold text-stone-800">Yearly leave record</span>
              </div>
              <p className="mb-3 text-xs text-stone-500">
                A year on one sheet, with the print dialog set up to save it as a PDF.
              </p>
              <div className="flex flex-wrap gap-2">
                {leaveYears.map(y => (
                  <button key={y} onClick={() => viewYear(y)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#4a6da7] px-3 py-1.5 text-xs font-semibold text-[#4a6da7] transition-colors hover:bg-[#4a6da7] hover:text-white">
                    <FileText size={13} /> {y}
                  </button>
                ))}
              </div>
            </div>
          )}
          {history.length === 0 ? (
            <EmptyState icon={<CalendarDays size={24} />} msg="No leave history" />
          ) : history.map(app => (
            <LeaveCard key={app.id} app={app} leaveTypes={leaveTypes} onViewForm={() => viewForm(app)} />
          ))}
        </div>
      )}

      {/* ── Apply Modal ── */}
      {showApply && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
          {/* The paper form, made fillable — the same blocks in the same order,
              so someone who has filled this in by hand recognises it at once
              and nobody has to learn a new layout. */}
          <div className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-t-3xl border border-[#dbe9fb] bg-white shadow-[0_24px_70px_rgba(22,51,94,0.24)] sm:rounded-3xl">

            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-stone-200 bg-white px-6 pb-3 pt-5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#4f7fc3]">
                  Lutheran Church in Malaysia
                </p>
                <h2 className="text-lg font-bold tracking-wide text-stone-800">
                  {editingId ? "AMEND LEAVE APPLICATION" : "LEAVE APPLICATION FORM"}
                </h2>
              </div>
              <button onClick={closeApply} aria-label="Close"
                className="rounded-full p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-600">
                <X size={20} />
              </button>
            </div>

            <div className="px-6 py-5">
              {editingId && (
                <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
                  Amending clears any approval already given — the officers signed the
                  original dates, so they&apos;ll be asked to sign again.
                </p>
              )}

              {/* ── Submitted by ─────────────────────────────────────── */}
              {/* Scrolls sideways rather than crushing its columns: on a phone a wide
                  table otherwise wraps every cell to one word per line. */}
              <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <tbody>
                  <tr>
                    <td rowSpan={3} className="w-[26%] border border-stone-300 bg-stone-50 p-2.5 align-top font-semibold text-stone-700">
                      Submitted by
                    </td>
                    <td className="w-[22%] border border-stone-300 p-2.5 font-medium text-stone-600">Name</td>
                    <td className="border border-stone-300 p-2.5 text-stone-800">{userName}</td>
                  </tr>
                  <tr>
                    <td className="border border-stone-300 p-2.5 font-medium text-stone-600">Position</td>
                    <td className="border border-stone-300 p-2.5 text-stone-800">
                      {userDesignation || <span className="text-stone-400">Not recorded</span>}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-stone-300 p-2.5 font-medium text-stone-600">Date</td>
                    <td className="border border-stone-300 p-2.5 text-stone-800">{todayLabel}</td>
                  </tr>

                  {/* Balances are the system's own figures — shown, not asked
                      for, because the applicant shouldn't have to work them out
                      and shouldn't be able to state them wrongly. */}
                  <tr>
                    <td colSpan={2} className="border border-stone-300 bg-stone-50 p-2.5 font-semibold text-stone-700">
                      Balance Annual Leave <span className="font-normal text-stone-500">(No. of days before this application)</span>
                    </td>
                    <td className="border border-stone-300 p-2.5 font-semibold text-stone-800">
                      {annualBalance ?? "—"}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={2} className="border border-stone-300 bg-stone-50 p-2.5 font-semibold text-stone-700">
                      Balance Medical Leave <span className="font-normal text-stone-500">(No. of days before this application)</span>
                    </td>
                    <td className="border border-stone-300 p-2.5 font-semibold text-stone-800">
                      {medicalBalance ?? "—"}
                    </td>
                  </tr>

                  <tr>
                    <td colSpan={2} className="border border-stone-300 bg-stone-50 p-2.5 align-top font-semibold text-stone-700">
                      Dates and No. of Leave Days applied <span className="text-red-500">*</span>
                    </td>
                    <td className="border border-stone-300 p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input type="date" value={form.start_date}
                          onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))}
                          className="rounded-lg border-2 border-stone-800 px-3 py-2 text-[14px] outline-none focus:border-[#2f5b9c]" />
                        <span className="text-stone-400">to</span>
                        <input type="date" value={form.end_date} min={form.start_date}
                          onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))}
                          className="rounded-lg border-2 border-stone-800 px-3 py-2 text-[14px] outline-none focus:border-[#2f5b9c]" />
                        {previewDays > 0 && (
                          <span className="rounded-full bg-[#eaf2ff] px-3 py-1 text-[13px] font-semibold text-[#1d4ed8]">
                            {previewDays} day{previewDays !== 1 ? "s" : ""}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-stone-400">Weekends are not counted.</p>
                    </td>
                  </tr>
                </tbody>
              </table>
              </div>

              {/* ── Leave type, as the form's tick grid ──────────────── */}
              <p className="mb-1.5 mt-4 text-[13px] font-semibold text-stone-600">
                Tick the type of leave <span className="text-red-500">*</span>
              </p>
              <div className="grid grid-cols-1 gap-px border border-stone-300 bg-stone-300 sm:grid-cols-3">
                {offeredTypes.map(t => {
                  const on = form.leave_type_code === t.code;
                  return (
                    <button key={t.code} type="button"
                      onClick={() => setForm(f => ({ ...f, leave_type_code: t.code }))}
                      className={`flex items-center gap-2.5 px-3 py-3 text-left text-[14px] transition-colors ${
                        on ? "bg-[#eaf2ff] font-semibold text-[#1d4ed8]" : "bg-white text-stone-700 hover:bg-stone-50"
                      }`}>
                      <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center border text-[12px] font-bold ${
                        on ? "border-[#1d4ed8] bg-[#1d4ed8] text-white" : "border-stone-400 bg-white text-transparent"
                      }`}>✓</span>
                      {t.name}
                    </button>
                  );
                })}
              </div>

              {selectedLine && (
                <div className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-stone-400">
                  <p>{selectedLine}</p>
                  {/* A shared ceiling has to be said here as well as on the
                      card: somebody reading 60 days without knowing that sick
                      leave comes off it will plan on days they do not have. */}
                  {selectedPartner && selectedEnt && selectedEnt.bal.entitlement > 0 && (
                    <p>
                      These {tidy(selectedEnt.bal.entitlement)} days include any {selectedPartner} you
                      have taken — both draw on the same total.
                    </p>
                  )}
                </div>
              )}

              {/* Note 1 on the form — surfaced when it actually applies,
                  rather than left for someone to read at the bottom. */}
              {noticeShort && (
                <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
                  Annual Leave should be applied for at least 7 days in advance (note 1).
                  You can still submit — your approvers will see the dates.
                </p>
              )}

              {selected?.requires_doc && (
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-amber-800">
                    <Upload size={13} /> {selected.name} must be supported by a document (note 2)
                  </p>
                  <input type="url" value={form.attachment_url}
                    onChange={e => setForm(f => ({ ...f, attachment_url: e.target.value }))}
                    placeholder="Link to the medical certificate or other document…"
                    className="mt-2 w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#2f5b9c]" />
                </div>
              )}

              {/* ── Telling the congregation ────────────────────────
                  The congregation is told, not asked — so a pastor has an
                  obligation with nothing to show for it, and the Dean or Pastor
                  in Charge signing has no sight of whether it was met. The
                  letter, the filled form or the forwarded email goes here.

                  Never required. A pastor who telephoned the chairman has done
                  what the church asks; the note is for saying so. */}
              {pastoralChain === true && (
                <div className="mt-3 rounded-xl border border-[#dbe9fb] bg-[#f7fbff] p-3">
                  <p className="flex items-center gap-1.5 text-[13px] font-semibold text-stone-700">
                    <Upload size={13} className="text-[#4a6da7]" /> Did you tell your congregation?
                  </p>
                  <p className="mt-0.5 text-[12px] leading-snug text-stone-500">
                    Optional. Attach the letter, form or email you sent them, so whoever approves
                    can see it — the congregation is told rather than asked, so this is the only
                    record that it happened.
                  </p>

                  {form.congregation_ack_name ? (
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5">
                      <Check size={13} className="shrink-0 text-green-700" />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-green-800">
                        {form.congregation_ack_name}
                      </span>
                      <button type="button"
                        onClick={() => setForm(f => ({ ...f, congregation_ack_url: "", congregation_ack_name: "" }))}
                        className="shrink-0 text-[11.5px] font-semibold text-stone-500 hover:text-red-600">
                        Remove
                      </button>
                    </div>
                  ) : (
                    <label className="mt-2 flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#a9c4e8] bg-white px-3 py-2 text-[12.5px] font-medium text-[#3d5a8f] transition-colors hover:bg-[#eaf3ff]">
                      <Upload size={13} />
                      {ackUploading ? "Uploading…" : "Attach the notice you sent"}
                      <input type="file" className="hidden" disabled={ackUploading}
                        accept=".pdf,.doc,.docx,.eml,.txt,image/*"
                        onChange={e => { const f = e.target.files?.[0]; if (f) uploadAck(f); e.target.value = ""; }} />
                    </label>
                  )}

                  <input
                    value={form.congregation_ack_note}
                    onChange={e => setForm(f => ({ ...f, congregation_ack_note: e.target.value }))}
                    placeholder="Or say how you told them — e.g. announced at Sunday service, 7 Sep"
                    className="mt-2 w-full rounded-lg border border-[#dbe9fb] bg-white px-3 py-1.5 text-[12.5px] outline-none focus:border-[#2f5b9c]" />
                </div>
              )}

              {/* ── Who will sign ───────────────────────────────────── */}
              <div className="mt-4 rounded-xl border border-[#dbe9fb] bg-[#f4f9ff] p-3">
                <p className="text-[13px] font-semibold text-stone-600">This form will be sent to</p>
                <p className="mt-0.5 text-[13px] text-stone-600">
                  {chainPreview || "Working out your approvers…"}
                </p>

                {/* A chain that fell back works, and is not the chain the
                    rules describe. Nothing here stops the application — leave
                    must not wait on a directory entry — but the applicant is
                    the person best placed to notice that their own Dean is
                    missing from it. */}
                {chainGap && (
                  <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" />
                    <p className="text-[12px] leading-relaxed text-amber-800">
                      {gapReason(chainGap)}{" "}
                      <span className="font-semibold">
                        You can still send it — but tell Finance, so your record is corrected.
                      </span>
                    </p>
                  </div>
                )}
              </div>

              {/* ── The declaration ─────────────────────────────────
                  A signature sits under what it attests to, not above it. It
                  used to be the second row of the form, drawn before the dates,
                  the type of leave or the reason had been filled in — so the
                  applicant was declaring the details were correct before there
                  were any details. */}
              <div className="mt-4 rounded-xl border border-stone-300 p-3">
                <p className="text-[13px] font-semibold text-stone-700">
                  Applicant&apos;s signature <span className="text-red-500">*</span>
                </p>
                <p className="mt-0.5 mb-2 text-[12px] text-stone-500">
                  {userName}
                  {userDesignation ? ` · ${userDesignation}` : ""} · {todayLabel}
                </p>
                <SignaturePad value={applicantSig ?? ""} onChange={setApplicantSig} />
                <p className="mt-1 text-[11px] text-stone-400">
                  Sign with your finger or mouse. This declares the details above are correct.
                </p>
              </div>

              <details className="mt-4 text-[12px] text-stone-500">
                <summary className="cursor-pointer font-semibold text-stone-600">
                  Notes on the leave form
                </summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  <li>Annual Leave should be submitted at least 7 days before the leave.</li>
                  <li>All other leave must be supported by relevant documents (medical certificate, death certificate, etc.).</li>
                  <li>Emergency Leave must be supported by documents, and is then classified as Annual Leave or Unpaid Leave taken.</li>
                  <li>Pastors and Parish Workers travelling overseas must apply one month in advance, with the Bishop&apos;s approval.</li>
                  <li>Up to 10 unused days may be carried into the next calendar year, and must be used by 30 April.</li>
                  <li>The signed form is filed in your Personal Record File at Head Office.</li>
                </ol>
              </details>
            </div>

            <div className="sticky bottom-0 flex gap-2 border-t border-stone-200 bg-white px-6 py-4">
              <Button className="flex-1 py-3 text-[15px]" loading={submitting}
                disabled={!applicantSig || !form.start_date || !form.end_date}
                onClick={submitLeave}>
                {editingId ? "Save Amendment" : "Submit Application"}
              </Button>
              <Button variant="ghost" onClick={closeApply}>Cancel</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LeaveCard({ app, leaveTypes, onCancel, cancelling, onResendCouncilLink, resending, onViewForm, onEdit }: {
  app: LeaveApp; leaveTypes: LeaveType[];
  onCancel?: () => void; cancelling?: boolean;
  onResendCouncilLink?: () => void; resending?: boolean;
  onViewForm?: () => void;
  onEdit?: () => void;
}) {
  const type = leaveTypes.find(t => t.code === app.leave_type_code);

  // Everyone named has to approve, so say who is still to sign rather than
  // leaving a half-signed application looking stalled for no visible reason.
  const norm = (s?: string | null) => (s ?? "").trim().toLowerCase();
  const required = app.required_approvers ?? [];
  const outstanding = required.filter(r => !app.approvals?.some(
    a => norm(a.email) === norm(r.email) && a.action === "APPROVED",
  ));
  const councilPending = outstanding.some(r => r.external);
  return (
    <div className="cloudlight-card rounded-2xl px-4 py-3.5 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-stone-500">{app.leave_no}</span>
            <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${STATUS_COLOR[app.status]}`}>
              {STATUS_ICON[app.status]} {app.status}
            </span>
            {type && (
              <span className="text-xs bg-[#4a6da7]/10 text-[#4a6da7] px-1.5 py-0.5 rounded-full font-medium">{type.name}</span>
            )}
          </div>
          {/* Whose leave this is. Obvious on your own page and not on a
              printed copy or a screenshot passed to somebody else, which is
              where these cards usually end up being read. */}
          {app.applicant_name && (
            <p className="text-sm font-bold text-stone-900 mt-1">{app.applicant_name}</p>
          )}
          <p className="text-sm font-medium text-stone-800">
            {formatDate(app.start_date)} → {formatDate(app.end_date)}
          </p>
          <p className="text-xs text-stone-400">{app.days} working day{Number(app.days) !== 1 ? "s" : ""} · Applied {formatDate(app.applied_at)}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-xl font-bold text-stone-800">{app.days}d</p>
        </div>
      </div>

      {app.reason && <p className="text-xs text-stone-500 italic">&ldquo;{app.reason}&rdquo;</p>}

      {/* The whole chain, in order: what is signed, what it is with now, and
          what follows. Replaces a list of past approvals above a separate
          "waiting on" line, which said the same thing twice and neither time
          said which of two names was actually being waited on. */}
      {required.length > 0 && (
        <div className="pt-1.5 border-t border-stone-100">
          <ApprovalChain required={required} approvals={app.approvals ?? []} />
        </div>
      )}

      <button onClick={() => onViewForm?.()}
        className="text-xs font-medium text-[#4a6da7] hover:underline">
        View signed form →
      </button>

      {app.status === "PENDING" && onCancel && (
        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-stone-100">
          {onEdit && (
            <button onClick={onEdit}
              className="text-xs font-medium text-[#4a6da7] hover:underline">
              Edit
            </button>
          )}
          <button onClick={onCancel} disabled={cancelling}
            className="text-xs text-red-500 hover:text-red-700 font-medium disabled:opacity-50">
            {cancelling ? "Withdrawing…" : "Withdraw"}
          </button>
          {councilPending && onResendCouncilLink && (
            <button onClick={onResendCouncilLink} disabled={resending}
              className="text-xs font-medium text-[#4a6da7] hover:underline disabled:opacity-50">
              {resending ? "Sending…" : "Resend council link"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function EmptyState({ icon, msg }: { icon: React.ReactNode; msg: string }) {
  return (
    <div className="py-12 text-center text-stone-400 space-y-2">
      <div className="flex justify-center text-stone-300">{icon}</div>
      <p className="text-sm">{msg}</p>
    </div>
  );
}
