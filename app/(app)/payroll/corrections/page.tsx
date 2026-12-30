"use client";

/**
 * Salary corrections, and the vouchers that pay them.
 *
 * A revision agreed late underpays every month between the date it should
 * have run from and the date it was written. Finding that by hand gets the
 * gross right and everything else wrong, because raising the gross moves EPF,
 * SOCSO, EIS, SKBBK and the tax with it, and the thirteenth month too.
 *
 * So nothing here is typed in. The year is built twice through the engine
 * that prints the statement -- once from the records as they stand, once with
 * the basic the person should have been on -- and the difference IS the
 * arrears. A correction cannot disagree with the statement it corrects.
 *
 * It posts to LCM HQ, the same posting the monthly payroll vouchers use.
 */

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ArrowLeft, Banknote, Calculator, FileText, Loader2, AlertTriangle, Pencil } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/utils";
import { loadYearSheets } from "@/lib/payroll/year-sheet-batch";
import { yearSheetEngine } from "@/lib/payroll/year-sheet-records";
import {
  arrearsBetween, salariesAsRevised, arrearsPeriod, type Arrears,
} from "@/lib/payroll/salary-arrears";
import { logPayrollAudit } from "@/lib/payroll/audit";
import { StatusBadge } from "@/components/ui/badge";
import type {
  PayrollEmployee, PayrollSalary, PayrollSalaryCorrection,
  PayrollSalaryCorrectionWithVoucher, PVStatus,
} from "@/lib/types";

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

const today = () => new Date().toISOString().slice(0, 10);

const FLD = "w-full border-2 border-stone-300 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:border-[#2f5b9c] bg-white";
// At module scope because the worked-out panel labels its date field with it
// too, and two spellings of the same label is how a form starts looking like
// two forms.
const lbl = "block text-[11px] font-semibold text-stone-500 mb-1";
const fmtDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });

/** What a correction is worth once it has been worked out but not yet saved. */
type Worked = {
  emp: PayrollEmployee;
  year: number;
  fromMonth: number;
  wasBasic: number;
  shouldBe: number;
  salaryId: string | null;
  arrears: Arrears;
};

export default function SalaryCorrectionsPage() {
  const supabase = createClient();
  const [canEdit, setCanEdit] = useState(false);
  const [employees, setEmployees] = useState<PayrollEmployee[]>([]);
  const [past, setPast] = useState<PayrollSalaryCorrectionWithVoucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);

  const thisYear = new Date().getFullYear();
  const [empId, setEmpId] = useState("");
  const [year, setYear] = useState(thisYear);
  const [fromMonth, setFromMonth] = useState(1);
  const [shouldBe, setShouldBe] = useState("");
  const [reason, setReason] = useState("");
  /**
   * The date the voucher carries.
   *
   * Not today(), which is what it was. Arrears are paid in a later year than
   * the one they correct -- that is what makes them arrears -- and a closed
   * book is closed. Raised on 30 December, a voucher stamped with the clock
   * fell inside the very year the correction was keeping out of. Finance
   * picks the date; today is only where the field starts.
   */
  const [pvDate, setPvDate] = useState(today());
  const [worked, setWorked] = useState<Worked | null>(null);
  /**
   * The correction being amended, where one is.
   *
   * Amending is not editing the figures. It is putting the same question to
   * the engine again with something changed -- nearly always the month it runs
   * from, which is the thing that goes wrong -- so the form above is the form,
   * and this only says where the answer gets written when it comes back. Null
   * while a new one is being worked out.
   */
  const [amending, setAmending] = useState<PayrollSalaryCorrectionWithVoucher | null>(null);

  const say = (m: string) => { setToast(m); setTimeout(() => setToast(""), 4000); };

  // No setLoading(true) here: the page starts loading, and a reload after a
  // save should refresh the list rather than blank it behind a spinner.
  const load = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data: me } = await supabase.from("user_roles")
      .select("role").eq("email", user?.email ?? "").maybeSingle();
    setCanEdit(["FINANCE_ADMIN", "FINANCE_ADMIN_2", "FINANCE_ADMIN_3"].includes(
      (me as { role?: string } | null)?.role ?? ""));

    const [{ data: emps }, { data: rows }] = await Promise.all([
      supabase.from("payroll_employees").select("*").eq("status", "ACTIVE").order("emp_no"),
      supabase.from("payroll_salary_corrections").select("*").order("created_at", { ascending: false }),
    ]);
    const corrections = (rows ?? []) as PayrollSalaryCorrection[];

    /*
     * The voucher's status is read here rather than stored on the correction.
     * It is the voucher's, and it moves -- GM review, the signatories, paid --
     * so a copy written when the voucher was raised was out of date the same
     * afternoon. One query for all of them rather than one each.
     *
     * A correction whose voucher this reader cannot see comes back without a
     * status, not with a wrong one: pvs is RLS-protected and a refusal there
     * returns no row rather than an error. Finance, the General Manager and
     * the signatories read both tables; an employee reading their own arrears
     * reads the correction and not the voucher Finance raised for it.
     */
    const pvIds = corrections.map(c => c.pv_id).filter((id): id is string => !!id);
    type LiveVoucher = { id: string; status: PVStatus; amount: number };
    const live: Record<string, LiveVoucher> = {};
    if (pvIds.length > 0) {
      const { data: pvRows } = await supabase.from("pvs").select("id,status,amount").in("id", pvIds);
      for (const pv of (pvRows ?? []) as LiveVoucher[]) live[pv.id] = pv;
    }

    setEmployees((emps ?? []) as PayrollEmployee[]);
    setPast(corrections.map(c => ({ ...c, pv: c.pv_id ? live[c.pv_id] ?? null : null })));
    setLoading(false);
  }, [supabase]);

  useEffect(() => { void load(); }, [load]);

  /**
   * Build the year twice and take the difference.
   *
   * The second build is not a copy of the engine with the arithmetic redone:
   * it is the same engine over the same records with one row changed, so
   * anything the statement does -- proration, the thirteenth, a keyed PCB,
   * unpaid leave -- is done identically on both sides and cancels out.
   */
  async function workItOut() {
    setErr(""); setWorked(null);
    const emp = employees.find(e => e.id === empId);
    const target = Number(shouldBe);
    if (!emp) { setErr("Choose whose salary it is."); return; }
    if (!(target > 0)) { setErr("Say what the basic should have been."); return; }

    setBusy(true);
    try {
      const [bundle] = await loadYearSheets([emp], year);
      if (!bundle) { setErr("Nothing on record for that year."); return; }

      const from = `${year}-${String(fromMonth).padStart(2, "0")}-01`;
      const salaries = bundle.source.salaries as PayrollSalary[];
      const asRevised = salariesAsRevised(salaries, from, { base_salary: target });
      if (!asRevised) {
        setErr(`No salary in force at ${fmtDate(from)}, so there is nothing to correct.`);
        return;
      }
      const inForce = asRevised[0]!;
      const wasBasic = Number(
        salaries.filter(s => s.effective_from <= from)
          .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))[0]?.base_salary ?? 0);

      const shouldHave = yearSheetEngine({ ...bundle.source, salaries: asRevised });
      const arrears = arrearsBetween(bundle.sheet, shouldHave, fromMonth);

      if (arrears.lines.length === 0) {
        setErr("Nothing is owed: that basic produces the same year as the records already do.");
        return;
      }
      setWorked({
        emp, year, fromMonth, wasBasic, shouldBe: target,
        salaryId: inForce.id === "would-have-been" ? null : inForce.id,
        arrears,
      });
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Could not work it out.");
    } finally { setBusy(false); }
  }

  /**
   * Record the correction, then raise the voucher that pays it.
   *
   * In that order. A voucher raised against no record is a payment nobody can
   * later explain; a record with no voucher is a note somebody can act on.
   * If the voucher fails the record stays, and the Raise button comes back.
   */
  async function saveAndRaise(w: Worked, raise: boolean) {
    setBusy(true); setErr("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const me = session?.user?.email ?? "";
      const t = w.arrears.total;
      const period = arrearsPeriod(w.arrears.lines, w.year);
      const basis =
        `Basic ${formatCurrency(w.wasBasic)} \u2192 ${formatCurrency(w.shouldBe)} from `
        + `${MONTHS[w.fromMonth - 1]} ${w.year}. The year rebuilt on that basic, less the year as it stands.`;

      const { data: saved, error } = await supabase.from("payroll_salary_corrections").insert({
        employee_id: w.emp.id, year: w.year, from_month: w.fromMonth,
        period_label: period, reason: reason.trim() || basis, basis,
        salary_id: w.salaryId,
        // The inputs, so this can be re-asked of the engine if it is ever
        // amended, rather than read back out of the basis sentence.
        was_basic: w.wasBasic, should_be: w.shouldBe,
        gross: t.gross, epf_ee: t.epfEe, epf_er: t.epfEr,
        socso_ee: t.socsoEe, socso_er: t.socsoEr, skbbk: t.skbbk,
        eis_ee: t.eisEe, eis_er: t.eisEr, pcb: t.pcb, net: t.net, cost: t.cost,
        lines: w.arrears.lines, created_by: me,
      }).select("id").single();
      if (error) { setErr(error.message); return; }

      await logPayrollAudit(supabase, {
        action: "SALARY_CORRECTION", employeeId: w.emp.id, entity: w.emp.full_name,
        detail: `Arrears of ${formatCurrency(t.gross)} gross for ${period} \u2014 ${basis}`,
      });

      if (!raise) { say("Correction recorded. No voucher raised."); setWorked(null); void load(); return; }

      const purpose = `Salary arrears \u2014 ${w.emp.full_name} \u2014 ${period}`;
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/submit-pv`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({
          applicant_email: me, applicant_name: me,
          payee_name: w.emp.full_name, purpose, amount: t.net,
          ministry: "Head Quarters (HQ)", dept: "Payroll",
          payment_type: "GENERAL", pvDate,
          // One line per month it covers, each the net difference for that
          // month, so the voucher adds up to the payment and says what it is.
          line_items: w.arrears.lines.map(l => ({
            date: pvDate,
            description: `${l.label} ${w.year} \u2014 arrears of salary`,
            amount: l.net,
          })),
          sig_applicant_name: me, sig_applicant_confirm: true,
          pv_type: "LCM",
        }),
      });
      const result = await res.json();
      if (!res.ok) { setErr(result.error ?? "The correction was recorded, but the voucher failed."); return; }

      // Only the id. What the voucher is called, when it was raised and by
      // whom are facts about the raising and do not change; its status is not
      // one of them, and is read from pvs each time the list is drawn.
      const { data: pvRow } = await supabase.from("pvs")
        .select("id").eq("pv_no", result.pv_no).maybeSingle();
      await supabase.from("payroll_salary_corrections").update({
        pv_id: pvRow?.id ?? null, pv_no: result.pv_no,
        raised_at: new Date().toISOString(), raised_by: me,
      }).eq("id", saved.id);

      say(`Recorded, and ${result.pv_no} raised for ${formatCurrency(t.net)}.`);
      setWorked(null); setReason(""); setShouldBe("");
      void load();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Could not raise the voucher.");
    } finally { setBusy(false); }
  }

  /** Put a correction back in the form it was worked out in. */
  function beginAmend(c: PayrollSalaryCorrectionWithVoucher) {
    setAmending(c);
    setEmpId(c.employee_id);
    setYear(c.year);
    setFromMonth(c.from_month);
    // Null on anything raised before migration 335, which is asked for again
    // in the header rather than guessed at from the prose.
    setShouldBe(c.should_be == null ? "" : String(Number(c.should_be)));
    setReason(c.reason ?? "");
    setWorked(null); setErr("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function stopAmend() {
    setAmending(null); setWorked(null); setErr("");
    setShouldBe(""); setReason("");
  }

  /**
   * Write a re-worked answer over the correction it replaces.
   *
   * The voucher is deliberately not touched. A voucher's amount is changed on
   * the voucher's own page, where admin-action records the figure that moved
   * against it and clears any signatory's approval if it did -- an amount that
   * moves quietly underneath a signature is the one thing that must not happen
   * from here. So this says what the voucher now has to become, and the list
   * goes on saying so for as long as the two disagree.
   */
  async function saveAmendment(w: Worked, c: PayrollSalaryCorrectionWithVoucher) {
    setBusy(true); setErr("");
    try {
      const t = w.arrears.total;
      const period = arrearsPeriod(w.arrears.lines, w.year);
      const basis =
        `Basic ${formatCurrency(w.wasBasic)} \u2192 ${formatCurrency(w.shouldBe)} from `
        + `${MONTHS[w.fromMonth - 1]} ${w.year}. The year rebuilt on that basic, less the year as it stands.`;

      // .select() rather than a bare update. A row the policy refuses comes
      // back as no error and no rows, which on screen is a save that simply
      // did not happen -- so the rows are counted and the refusal is said.
      const { data: saved, error } = await supabase.from("payroll_salary_corrections").update({
        year: w.year, from_month: w.fromMonth,
        period_label: period, reason: reason.trim() || basis, basis,
        salary_id: w.salaryId, was_basic: w.wasBasic, should_be: w.shouldBe,
        gross: t.gross, epf_ee: t.epfEe, epf_er: t.epfEr,
        socso_ee: t.socsoEe, socso_er: t.socsoEr, skbbk: t.skbbk,
        eis_ee: t.eisEe, eis_er: t.eisEr, pcb: t.pcb, net: t.net, cost: t.cost,
        lines: w.arrears.lines,
      }).eq("id", c.id).select("id");
      if (error) { setErr(error.message); return; }
      if (!saved || saved.length === 0) {
        setErr("Nothing was saved \u2014 the database refused the change, which it does silently. "
          + "Your account may not be allowed to amend a correction.");
        return;
      }

      // The row is not its own history: what it used to say survives only here.
      await logPayrollAudit(supabase, {
        action: "SALARY_CORRECTION", employeeId: w.emp.id, entity: w.emp.full_name,
        detail:
          `Arrears amended to ${period}, was ${c.period_label ?? c.year}. `
          + `Gross ${formatCurrency(Number(c.gross))} \u2192 ${formatCurrency(t.gross)}, `
          + `net ${formatCurrency(Number(c.net))} \u2192 ${formatCurrency(t.net)}, `
          + `cost to LCM ${formatCurrency(Number(c.cost))} \u2192 ${formatCurrency(t.cost)}. `
          + basis
          + (c.pv_no ? ` Voucher ${c.pv_no} to be amended to ${formatCurrency(t.net)}.` : ""),
      });

      say(c.pv_no && Math.abs(Number(c.net) - t.net) > 0.004
        ? `Amended. ${c.pv_no} still pays ${formatCurrency(Number(c.net))} \u2014 amend it to ${formatCurrency(t.net)}.`
        : "Amended.");
      stopAmend();
      void load();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Could not save the amendment.");
    } finally { setBusy(false); }
  }

  /**
   * A correction and its voucher disagreeing about what is owed.
   *
   * Amending one does not amend the other, for the reason above, so the gap
   * between them is real and somebody has to close it. It is said on the row
   * rather than left to be noticed.
   */
  const outOfStep = (c: PayrollSalaryCorrectionWithVoucher) =>
    !!c.pv && Math.abs(Number(c.pv.amount) - Number(c.net)) > 0.004;

  const fld = FLD;
  const empOf = (id: string) => employees.find(e => e.id === id);

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <Link href="/payroll" className="inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-700">
        <ArrowLeft size={15} /> Back to Payroll
      </Link>

      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-stone-800">
          <Banknote size={20} className="text-[#4a6da7]" /> Salary corrections
        </h1>
        <p className="mt-1 text-[12.5px] leading-relaxed text-stone-500">
          What is owed when a revision runs from later than it should have. The year is
          rebuilt on the basic the person should have been on and the difference taken,
          so the statutory parts and the thirteenth month come out right rather than
          being estimated. Posts to LCM HQ.
        </p>
      </div>

      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
          {toast}
        </div>
      )}

      {canEdit && (
        <div className={`rounded-2xl border bg-white p-4 ${
          amending ? "border-[#4a6da7]/40 ring-1 ring-[#4a6da7]/15" : "border-stone-200"}`}>
          {amending ? (
            <div className="mb-3">
              <h2 className="text-sm font-bold text-stone-700">
                Amending a correction — {empOf(amending.employee_id)?.full_name ?? "—"}
              </h2>
              <p className="mt-1 text-[11.5px] leading-relaxed text-stone-500">
                It covers {amending.period_label ?? amending.year} and owes{" "}
                {formatCurrency(Number(amending.net))}. Change what was wrong and work it out
                again — the answer replaces this one, worked through the same engine
                rather than edited figure by figure.
                {amending.pv_no && <> The voucher, <b>{amending.pv_no}</b>, is amended on its own page.</>}
              </p>
              {amending.should_be == null && (
                <p className="mt-1.5 text-[11.5px] font-medium text-amber-700">
                  This one was raised before the basic was kept on the row, so it needs
                  entering again. Its basis reads: {amending.basis ?? "—"}
                </p>
              )}
              <button onClick={stopAmend} disabled={busy}
                className="mt-1.5 text-[11.5px] font-semibold text-stone-500 hover:text-stone-700 disabled:opacity-40">
                Stop amending
              </button>
            </div>
          ) : (
            <h2 className="mb-3 text-sm font-bold text-stone-700">Work out what is owed</h2>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className={lbl}>Whose salary</label>
              {/* Locked while amending: the row belongs to one person, and
                  moving it to another is not an amendment to anything. */}
              <select className={`${fld} disabled:bg-stone-100 disabled:text-stone-500`}
                value={empId} disabled={!!amending}
                onChange={e => { setEmpId(e.target.value); setWorked(null); }}>
                <option value="">Choose somebody…</option>
                {employees.map(e => (
                  <option key={e.id} value={e.id}>{e.emp_no} — {e.full_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={lbl}>Year</label>
              <input type="number" className={fld} value={year}
                onChange={e => { setYear(Number(e.target.value)); setWorked(null); }} />
            </div>
            <div>
              <label className={lbl}>Owed from</label>
              <select className={fld} value={fromMonth}
                onChange={e => { setFromMonth(Number(e.target.value)); setWorked(null); }}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={lbl}>Basic it should have been</label>
              <input type="number" step="0.01" className={fld} value={shouldBe} placeholder="2500.00"
                onChange={e => { setShouldBe(e.target.value); setWorked(null); }} />
            </div>
            <div className="sm:col-span-2">
              <label className={lbl}>Why (optional — the basis is recorded either way)</label>
              <input className={fld} value={reason} placeholder="M.Th. attained October 2026"
                onChange={e => setReason(e.target.value)} />
            </div>
          </div>
          <button onClick={workItOut} disabled={busy}
            className="mt-3 flex items-center gap-1.5 rounded-lg bg-[#4a6da7] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#3d5c8f] disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Calculator size={15} />}
            {busy ? "Working it out…" : "Work it out"}
          </button>
          {err && <p className="mt-2 text-[12.5px] font-medium text-red-600" role="alert">{err}</p>}
        </div>
      )}

      {worked && (
        <WorkedOut w={worked} busy={busy} pvDate={pvDate} onPvDate={setPvDate}
          amending={amending} onSave={saveAndRaise} onAmend={saveAmendment}
          onDiscard={() => (amending ? stopAmend() : setWorked(null))} />
      )}

      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <h2 className="mb-3 text-sm font-bold text-stone-700">
          Corrections on record {past.length > 0 && <span className="text-stone-400">· {past.length}</span>}
        </h2>
        {loading ? (
          <p className="text-[12.5px] text-stone-400">Loading…</p>
        ) : past.length === 0 ? (
          <p className="text-[12.5px] text-stone-500">
            None yet. A correction raised here stays on the employee&rsquo;s record, with the
            months it covered and the voucher it was paid on.
          </p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {past.map(c => (
              <li key={c.id} className="py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-stone-700">
                      {empOf(c.employee_id)?.full_name ?? "—"}
                    </p>
                    <p className="text-[11.5px] text-stone-500">
                      {c.period_label ?? `${c.year}`} · {c.reason}
                    </p>
                    {/* Amending puts this correction back in the form above and
                        asks the engine again. Nothing here edits a figure. */}
                    {canEdit && (
                      <button onClick={() => beginAmend(c)} disabled={busy}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#4a6da7] hover:underline disabled:opacity-40">
                        <Pencil size={11} /> Amend
                      </button>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[13px] font-bold tabular-nums text-stone-800">{formatCurrency(Number(c.net))}</p>
                    <p className="text-[11px] text-stone-500">
                      {/* The number was styled like a link and was not one, so
                          there was no way from a correction to the voucher that
                          pays it -- and amending one is done on the voucher's own
                          page, where the change is recorded against it. A voucher
                          that has been hard-deleted leaves a number with nothing
                          left to open, so that one is not offered. */}
                      {c.pv_no
                        ? c.pv_id
                          ? <Link href={`/my-pvs/${c.pv_id}`}
                              className="font-mono text-[#4a6da7] underline-offset-2 hover:underline">
                              {c.pv_no}
                            </Link>
                          : <span className="font-mono text-stone-400">{c.pv_no}</span>
                        : <span className="text-amber-700">no voucher raised</span>}
                      {" · "}{formatCurrency(Number(c.cost))} to LCM
                    </p>
                    {/* Where the voucher has got to, as it stands rather than as
                        it stood when it was raised. Absent, not guessed, when
                        there is no voucher or none this reader may see. */}
                    {c.pv && (
                      <p className="mt-1 flex justify-end">
                        <StatusBadge status={c.pv.status} />
                      </p>
                    )}
                  </div>
                </div>
                {/* The record and the payment disagreeing about what is owed.
                    Amending a correction does not amend its voucher -- that is
                    done on the voucher, where the change is recorded against it
                    -- so between the two this is the only thing that knows. */}
                {outOfStep(c) && c.pv && (
                  <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber-600" />
                    <p className="text-[11px] leading-relaxed text-amber-900">
                      This says <b>{formatCurrency(Number(c.net))}</b> is owed, and {c.pv_no} pays{" "}
                      <b>{formatCurrency(Number(c.pv.amount))}</b>. Amend the voucher to match.
                    </p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * The breakdown, and what can be done with it.
 *
 * Three things when it is new -- record it with a voucher, record it alone,
 * throw it away -- and one when it is replacing a correction already on
 * record, because the voucher is not this panel's to raise twice.
 */
function WorkedOut({ w, busy, pvDate, onPvDate, amending, onSave, onAmend, onDiscard }: {
  w: Worked; busy: boolean;
  pvDate: string;
  onPvDate: (d: string) => void;
  amending: PayrollSalaryCorrectionWithVoucher | null;
  onSave: (w: Worked, raise: boolean) => void;
  onAmend: (w: Worked, c: PayrollSalaryCorrectionWithVoucher) => void;
  onDiscard: () => void;
}) {
  const t = w.arrears.total;
  // Said rather than prevented. A date inside the corrected year is wrong
  // often enough to warn about and right occasionally enough -- a correction
  // found in March, for March -- that refusing it would be the worse error.
  const inCorrectedYear = pvDate.slice(0, 4) === String(w.year);
  const money = (n: number) => (n === 0 ? "—" : formatCurrency(n));
  const cell = "px-2 py-1.5 text-right tabular-nums";

  return (
    <div className="rounded-2xl border-2 border-[#4a6da7]/30 bg-white p-4">
      <h2 className="text-sm font-bold text-stone-800">
        {w.emp.full_name} is owed {formatCurrency(t.net)}
      </h2>
      <p className="mt-0.5 text-[12px] text-stone-500">
        {arrearsPeriod(w.arrears.lines, w.year)} · basic {formatCurrency(w.wasBasic)} →{" "}
        {formatCurrency(w.shouldBe)} from {MONTHS[w.fromMonth - 1]} · costs LCM{" "}
        {formatCurrency(t.cost)} in all
      </p>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-[11.5px]">
          <thead>
            <tr className="border-b border-stone-200 text-[10.5px] uppercase tracking-wide text-stone-400">
              <th className="px-2 py-1.5 text-left font-semibold">Month</th>
              <th className={cell + " font-semibold"}>Gross</th>
              <th className={cell + " font-semibold"}>EPF ee</th>
              <th className={cell + " font-semibold"}>SOCSO</th>
              <th className={cell + " font-semibold"}>SKBBK</th>
              <th className={cell + " font-semibold"}>EIS</th>
              <th className={cell + " font-semibold"}>PCB</th>
              <th className={cell + " font-semibold"}>Net</th>
            </tr>
          </thead>
          <tbody>
            {w.arrears.lines.map(l => (
              <tr key={l.month} className="border-b border-stone-100 text-stone-600">
                <td className="px-2 py-1.5 text-left">{l.label}</td>
                <td className={cell}>{money(l.gross)}</td>
                <td className={cell}>{money(l.epfEe)}</td>
                <td className={cell}>{money(l.socsoEe)}</td>
                <td className={cell}>{money(l.skbbk)}</td>
                <td className={cell}>{money(l.eisEe)}</td>
                <td className={cell}>{money(l.pcb)}</td>
                <td className={cell}>{money(l.net)}</td>
              </tr>
            ))}
            <tr className="font-bold text-stone-800">
              <td className="px-2 py-1.5 text-left">Owed</td>
              <td className={cell}>{money(t.gross)}</td>
              <td className={cell}>{money(t.epfEe)}</td>
              <td className={cell}>{money(t.socsoEe)}</td>
              <td className={cell}>{money(t.skbbk)}</td>
              <td className={cell}>{money(t.eisEe)}</td>
              <td className={cell}>{money(t.pcb)}</td>
              <td className={cell}>{money(t.net)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* The voucher pays the employee. The rest still has to be remitted, and
          saying so here is cheaper than finding out at the next audit. */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2">
        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" />
        <p className="text-[11.5px] leading-relaxed text-amber-900">
          {amending ? "Once amended the voucher pays " : "The voucher pays "}
          <b>{formatCurrency(t.net)}</b> to {w.emp.full_name}. Still to remit
          on top of it, with the month&rsquo;s normal payments:{" "}
          <b>EPF {formatCurrency(w.arrears.remit.epf)}</b> (employee {money(t.epfEe)}, employer{" "}
          {money(t.epfEr)}), <b>PERKESO {formatCurrency(w.arrears.remit.socso)}</b> (SOCSO and
          SKBBK), <b>EIS {formatCurrency(w.arrears.remit.eis)}</b>
          {t.pcb !== 0 && <>, <b>PCB {formatCurrency(t.pcb)}</b></>}.
        </p>
      </div>

      {/* Beside the buttons rather than up in the form: it says nothing about
          what is owed, only about the voucher that pays it, and changing it
          must not throw away a working-out. Not offered when amending -- the
          voucher exists already and its date is not what is being changed. */}
      {!amending && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label className={lbl} htmlFor="pv-dated">Voucher dated</label>
            <input id="pv-dated" type="date" value={pvDate} disabled={busy}
              onChange={e => onPvDate(e.target.value)}
              className="w-44 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm" />
          </div>
          {inCorrectedYear && (
            <p className="pb-1.5 text-[11.5px] font-medium text-amber-700">
              That date falls inside {w.year}, the year being corrected. Arrears
              are normally paid from the year after.
            </p>
          )}
        </div>
      )}

      {/* What saving will and will not do. The record moves; the payment does
          not, and saying so here is cheaper than finding out at the bank. */}
      {amending?.pv_no && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#4a6da7]/30 bg-blue-50/60 px-3 py-2">
          <FileText size={14} className="mt-0.5 shrink-0 text-[#4a6da7]" />
          <p className="text-[11.5px] leading-relaxed text-stone-700">
            This changes the record, not the payment. <b>{amending.pv_no}</b> pays{" "}
            {formatCurrency(Number(amending.net))} and has to be amended to{" "}
            <b>{formatCurrency(t.net)}</b> on its own page, where the change is recorded
            against it and any signature given for the old figure is cleared.
          </p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {amending ? (
          <button onClick={() => onAmend(w, amending)} disabled={busy}
            className="flex items-center gap-1.5 rounded-lg bg-[#4a6da7] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#3d5c8f] disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Pencil size={15} />}
            Save the amendment
          </button>
        ) : (
          <>
            <button onClick={() => onSave(w, true)} disabled={busy}
              className="flex items-center gap-1.5 rounded-lg bg-[#4a6da7] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#3d5c8f] disabled:opacity-40">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />}
              Record it and raise the voucher
            </button>
            <button onClick={() => onSave(w, false)} disabled={busy}
              className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-50 disabled:opacity-40">
              Record only
            </button>
          </>
        )}
        <button onClick={onDiscard} disabled={busy}
          className="rounded-lg px-3 py-2 text-sm font-semibold text-stone-500 hover:bg-stone-100 disabled:opacity-40">
          Discard
        </button>
      </div>
    </div>
  );
}
