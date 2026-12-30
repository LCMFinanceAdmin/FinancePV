"use client";
// Your own pay, without asking anybody.
//
// Payslips used to be pushed out by Finance from the run page — email or
// WhatsApp — which meant a lost payslip was a favour to ask for, and an
// employee with no email on file simply never got one. The figures were always
// readable to them (migration 108 said an employee may read their own record,
// their own salary history and their own lines); nothing had ever put those on
// a page.
//
// Everything here is read through the employee's own session, so the row-level
// policies are the access control and this page adds no rules of its own. It
// still has to ask which record is its own, though: the policy admits a Finance
// Executive or the GM to every row, so "whatever the policy leaves visible" is
// only the right record for people who cannot see anybody else's.
//
// The other thing it must do is fail kindly: an account not yet linked to a
// payroll record sees an explanation rather than an empty screen, because that
// is the common case until Finance finishes adding logins.

import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { inForceFor, inForceOrEarliest } from "@/lib/payroll/salary-in-force";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Wallet, Download, Loader2, TrendingUp, Landmark, HandCoins, Info, ReceiptText, FileSpreadsheet, FileText } from "lucide-react";
import { buildYearSheet, yearsWithStatement } from "@/lib/payroll/sheet-from-lines";
import { buildEaForm, eaYears, type EaEmployer } from "@/lib/payroll/ea-form";
import { openEaForms } from "@/components/payroll/ea-form-html";
import { salaryProgression, progressionSummary } from "@/lib/payroll/salary-progression";
import { SalaryHistory } from "@/components/payroll/salary-history";
import { thirteenthMonthFor } from "@/lib/payroll/thirteenth-month";
import Link from "next/link";
import type { PayrollEmployee, PayrollSalary } from "@/lib/types";

interface Run {
  id: string; year: number; month: number; status: string; finalized_at: string | null;
}
interface Entitlement {
  code: string; name: string; basis: string;
  percent_covered: number; cap_amount: number | null;
  used: number | null; remaining: number | null;
  unit_rate: number | null; unit_label: string | null;
  source: string | null; note: string | null;
  // CATEGORY for the ordinary terms of your category, PERSONAL where something
  // was agreed for you alone.
  scope: string | null;
}
interface Line {
  id: string; run_id: string; employee_id: string; employee_name: string;
  gross: number; pcb: number; epf_ee: number; epf_er: number;
  socso_ee: number; socso_er: number; eis_ee: number; eis_er: number;
  epl: number; ptptn?: number; net: number; skbbk: number; total_lcm?: number;
  /** Unpaid leave as the run finalised it — migration 258. */
  unpaid_days?: number; unpaid_amount?: number;
  custom_items: unknown; adjustments: unknown;
}

const MONTHS = ["", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
const monthLabel = (m: number) => (m === 13 ? "13th Month" : MONTHS[m] ?? String(m));

export default function MySalaryPage() {
  // Not StaffOnly, which asks whether LCM's *entitlements* apply to you. Your
  // own pay is not an entitlement — it is a record of what you were paid, and
  // the Trustees' employees (194) have one without having any claim on LCM's
  // leave or allowances. The page already refuses anybody with no payroll
  // record, kindly and by name, and the row-level policy refuses them the data
  // regardless, so this gate would only have turned away the people it exists
  // to serve.
  return <MySalaryInner />;
}

function MySalaryInner() {
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [emp, setEmp] = useState<PayrollEmployee | null>(null);
  const [salaries, setSalaries] = useState<PayrollSalary[]>([]);
  /** `people.category` — sets the 13th-month floor. */
  const [payrollCategory, setPayrollCategory] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [buildingYear, setBuildingYear] = useState<number | null>(null);
  const [entitlements, setEntitlements] = useState<Entitlement[]>([]);
  /** Letterhead for Form EA: the tax reference, address and telephone. */
  const [employer, setEmployer] = useState<EaEmployer | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      // Ask the database which record is mine, rather than assuming the policy
      // narrows the table to it. It does for an ordinary employee, but a
      // Finance Executive or the GM may read every row, so an unfiltered
      // select returns eighty-odd of them and maybeSingle() fails — which read
      // as "you have no payroll record" to exactly the people who can see all
      // of them. The id is the same one the policy itself uses.
      const { data: myId } = await supabase.rpc("my_payroll_employee_id");

      if (!myId) { setLoading(false); return; }

      const { data: me } = await supabase
        .from("payroll_employees")
        .select("*")
        .eq("id", myId)
        .maybeSingle();

      if (!me) { setLoading(false); return; }
      setEmp(me as PayrollEmployee);

      const [{ data: sal }, { data: ln }] = await Promise.all([
        supabase.from("payroll_salary").select("*")
          .eq("employee_id", me.id).order("effective_from", { ascending: false }),
        supabase.from("payroll_lines").select("*").eq("employee_id", me.id),
      ]);
      setSalaries((sal ?? []) as PayrollSalary[]);
      // The directory category, which sets the 13th-month floor. Read rather
      // than assumed: a payslip that guessed it would print a different
      // itemisation from the run that paid the bonus.
      const personId = (me as PayrollEmployee).person_id;
      if (personId) {
        const { data: person } = await supabase
          .from("people").select("category").eq("id", personId).maybeSingle();
        setPayrollCategory((person as { category: string | null } | null)?.category ?? null);
      }
      setLines((ln ?? []) as Line[]);

      const { data: ents } = await supabase.rpc("my_claim_entitlements");
      setEntitlements((ents ?? []) as Entitlement[]);

      if (me?.employer_id) {
        const { data: er } = await supabase
          .from("payroll_employers")
          .select("name,employer_tax_ref,address,phone,lhdn_branch,ea_officer_name,ea_officer_role")
          .eq("id", me.employer_id)
          .maybeSingle();
        if (er) setEmployer(er as EaEmployer);
      }

      const runIds = [...new Set((ln ?? []).map(l => l.run_id))];
      if (runIds.length) {
        const { data: rn } = await supabase.from("payroll_runs")
          .select("id,year,month,status,finalized_at")
          .in("id", runIds)
          .order("year", { ascending: false }).order("month", { ascending: false });
        setRuns((rn ?? []) as Run[]);
      }
      setLoading(false);
    })().catch(e => { setError(String(e)); setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The salary that was in force for a given run, not today's. */
  function salaryFor(run: Run): PayrollSalary | null {
    // Was three separate near-misses of the shared rule: the 28th stood in for
    // the month's end, so a rise dated the 29th was invisible; the fallback
    // leant on the query's own order to mean "the earliest"; and two rows
    // dated the same day were settled by whichever came back first. One
    // person's own page and the yearly statement could differ on the same
    // month, from the same rows.
    return inForceOrEarliest(salaries, run.year, run.month);
  }

  async function downloadPayslip(run: Run) {
    const line = lines.find(l => l.run_id === run.id);
    if (!line || !emp) return;
    setDownloading(run.id);
    try {
      // Loaded on demand: the PDF renderer is large and most visits never
      // download anything.
      const [{ pdf }, { PayslipPDF }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("@/components/payroll/payslip-pdf"),
      ]);
      const blob = await pdf(
        <PayslipPDF
          emp={emp}
          monthLabel={monthLabel(run.month)}
          year={run.year}
          salary={salaryFor(run)}
          thirteenth={run.month === 13 ? thirteenthMonthFor(
            { payrollCategory, is_orang_asli: emp.is_orang_asli,
              date_commenced: emp.date_commenced, resigned_date: emp.resigned_date },
            run.year, salaries) : null}
          gross={Number(line.gross)}
          pcbVal={Number(line.pcb)}
          epfEe={Number(line.epf_ee)} epfEr={Number(line.epf_er)}
          socsoEe={Number(line.socso_ee)} socsoEr={Number(line.socso_er)}
          eisEe={Number(line.eis_ee)} eisEr={Number(line.eis_er)}
          skbbk={Number(line.skbbk) || 0}
          eplDeduction={Number(line.epl)}
          ptptnDeduction={Number(line.ptptn ?? 0)}
          // From the finalised line, so somebody's own payslip says what it
          // said when it was issued — see migration 258.
          unpaidLeave={{ days: Number(line.unpaid_days ?? 0), amount: Number(line.unpaid_amount ?? 0) }}
          net={Number(line.net)}
          month={run.month}
          is13thMonth={run.month === 13}
          customItems={line.custom_items as never}
          adjustments={line.adjustments as never}
        />
      ).toBlob();

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Payslip_${emp.full_name.replace(/\s+/g, "_")}_${monthLabel(run.month)}_${run.year}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the payslip");
    } finally {
      setDownloading(null);
    }
  }

  /**
   * The statement for one year, as Finance finalised it.
   *
   * Not recomputed: buildYearSheet reads the finalised run lines, so this
   * is the same arithmetic Finance printed and not a second opinion about
   * it. Re-finalise a month and the next download says so.
   */
  async function downloadStatement(year: number) {
    if (!emp) return;
    const sheet = buildYearSheet({ emp, salaries, lines, runs, year });
    if (!sheet) return;
    setBuildingYear(year);
    try {
      const [{ renderOnOnePage }, { YearlySheetPDF }] = await Promise.all([
        import("@/lib/payroll/pdf-scale"),
        import("@/components/payroll/yearly-sheet-pdf"),
      ]);
      // Shrunk to one page where it has to be, as the printed sheet is.
      const { blob } = await renderOnOnePage(scale => (
        <YearlySheetPDF
          emp={emp}
          year={year}
          monthLines={sheet.monthLines}
          thirteenth={sheet.thirteenth}
          pcbArr={sheet.pcbArr}
          customItemsByMonth={sheet.customItemsByMonth}
          otherLastYear={sheet.otherLastYear}
          effMonth={sheet.effMonth}
          grossParts={sheet.grossParts}
          scale={scale}
        />
      ));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `Salary_Statement_${emp.full_name.replace(/\s+/g, "_")}_${year}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not build the statement");
    } finally {
      setBuildingYear(null);
    }
  }

  /**
   * Form EA for one year.
   *
   * Built from the finalised run lines, the same rows the yearly statement
   * reads, so the form an employee files from and the statement they hold
   * cannot disagree about a year. Opens in a window with the print dialog
   * set up to save it as a PDF, the way the leave form already does.
   */
  function openEa(year: number) {
    if (!emp || !employer) return;
    const form = buildEaForm({ year, employer, employee: emp, lines, runs });
    if (!form) return;
    openEaForms([form]);
  }

  if (loading) {
    return <div className="cloudlight-page"><p className="py-16 text-center text-sm text-stone-400">Loading…</p></div>;
  }

  // Not linked to a payroll record. Says why, and who fixes it.
  if (!emp) {
    return (
      <div className="cloudlight-page max-w-2xl">
        <Card>
          <CardBody className="px-6 py-10 text-center">
            <Wallet size={24} className="mx-auto mb-3 text-stone-300" />
            <h1 className="text-base font-bold text-stone-800">No payroll record is linked to this login</h1>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-stone-500">
              Your salary details exist, but your sign-in address hasn&apos;t been matched to them yet,
              so nothing can be shown here. Ask a Finance Executive to link your People Directory
              record to your payroll record — it takes them one edit.
            </p>
            <Link href="/dashboard"
              className="mt-4 inline-block rounded-xl border border-stone-200 px-4 py-2 text-sm font-medium text-stone-600 transition-colors hover:bg-stone-50">
              Back to dashboard
            </Link>
          </CardBody>
        </Card>
      </div>
    );
  }

  // In force today -- not simply the newest row on file. Two people carry a
  // 2027 row already, and showing a rise that has not started as what they
  // are paid now is the same mistake the registers page carried.
  const now = new Date();
  const current = inForceFor(salaries, now.getFullYear(), now.getMonth() + 1);
  const currentTotal = current
    ? Number(current.base_salary) + Number(current.stm_allowance ?? 0)
      + Number(current.experience_bonus ?? 0) + Number(current.family_allowance ?? 0)
      + Number(current.increment_carried ?? 0) + Number(current.increment_current ?? 0)
    : 0;

  // The history as a progression of the GROSS. Printing base_salary under a
  // heading of "Salary" told one employee "no change" across a RM260 rise,
  // because his base was RM4,000 at both ends.
  const steps = salaryProgression(salaries);
  const summary = progressionSummary(salaries);

  const finalized = runs.filter(r => r.status === "FINALIZED");
  // A year is on offer when a finalised run in it paid this person.
  const statementYears = yearsWithStatement(runs, lines);
  // A Form EA is offered for the same years, for the same reason.
  const eaList = eaYears(runs, lines);

  return (
    <div className="cloudlight-page max-w-5xl">
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-xl font-bold text-stone-800">
          <Wallet size={20} className="text-[#4a6da7]" /> My Salary
        </h1>
        <p className="mt-0.5 text-sm text-stone-500">
          {emp.full_name} · {emp.emp_no} · {emp.department || "—"}
        </p>
      </header>

      {error && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {/* ── Current pay ─────────────────────────────────────────────────── */}
      <Card className="mb-4">
        <CardHeader className="flex items-center justify-between">
          <span className="text-sm font-bold text-stone-800">Current monthly pay</span>
          {current && (
            <span className="text-xs text-stone-400">
              Effective {formatDate(current.effective_from)}
            </span>
          )}
        </CardHeader>
        <CardBody>
          {!current ? (
            <p className="text-sm text-stone-500">No salary has been recorded yet.</p>
          ) : (
            <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
              <div>
                <div className="text-xs text-stone-400">Total monthly</div>
                <div className="text-2xl font-bold tabular-nums text-stone-800">{formatCurrency(currentTotal)}</div>
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
                <Component label="Starting Base Salary" value={current.base_salary} />
                <Component label="STM allowance" value={current.stm_allowance} />
                <Component label="Experience" value={current.experience_bonus} />
                <Component label="Family allowance" value={current.family_allowance} />
                <Component label="Increment carried" value={current.increment_carried} />
                <Component label="Increment this year" value={current.increment_current} />
              </dl>
            </div>
          )}
        </CardBody>
      </Card>

      {/* ── Every change, so an increment is checkable ──────────────────── */}
      <Card className="mb-4">
        <CardHeader className="flex items-center gap-2">
          <TrendingUp size={15} className="text-[#4a6da7]" />
          <span className="text-sm font-bold text-stone-800">Salary history</span>
        </CardHeader>
        <SalaryHistory steps={steps} summary={summary} />
      </Card>

      {/* ── Payslips ────────────────────────────────────────────────────── */}
      <Card className="mb-4">
        <CardHeader className="flex items-center gap-2">
          <Download size={15} className="text-[#4a6da7]" />
          <span className="text-sm font-bold text-stone-800">Payslips</span>
        </CardHeader>
        {finalized.length === 0 ? (
          <CardBody>
            <p className="text-sm text-stone-500">
              No payslip is available yet. One appears here as soon as Finance finalises each month&apos;s payroll.
            </p>
          </CardBody>
        ) : (
          <div className="divide-y divide-[#eef4fc]">
            {finalized.map(run => {
              const line = lines.find(l => l.run_id === run.id);
              return (
                <div key={run.id} className="flex items-center gap-4 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-stone-800">
                      {monthLabel(run.month)} {run.year}
                    </div>
                    {line && (
                      <div className="text-xs text-stone-500 tabular-nums">
                        Net {formatCurrency(line.net)} · gross {formatCurrency(line.gross)}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => downloadPayslip(run)}
                    disabled={downloading === run.id || !line}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#4a6da7] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3d5a8f] disabled:opacity-40">
                    {downloading === run.id
                      ? <><Loader2 size={13} className="animate-spin" /> Building…</>
                      : <><Download size={13} /> Download</>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── Yearly salary statement ─────────────────────────────────────── */}
      {/* One sheet a year, the same one Finance prints. It is built from the
          finalised lines rather than worked out again here, so the two cannot
          drift apart, and a month Finance re-finalises shows through on the
          next download. */}
      <Card className="mb-4">
        <CardHeader className="flex items-center gap-2">
          <FileSpreadsheet size={15} className="text-[#4a6da7]" />
          <span className="text-sm font-bold text-stone-800">Yearly Salary Statement</span>
        </CardHeader>
        {statementYears.length === 0 ? (
          <CardBody>
            <p className="text-sm text-stone-500">
              A statement appears here for each year, as soon as Finance finalises any payroll run
              in that year &mdash; the Finalize button on the run itself. Nothing is released or sent:
              the statement is built from the finalised figures the moment you ask for it, so it
              always matches what Finance holds.
            </p>
          </CardBody>
        ) : (
          <div className="divide-y divide-[#eef4fc]">
            {statementYears.map(y => {
              const paid = finalized.filter(r => r.year === y && r.month <= 12).length;
              return (
                <div key={y} className="flex items-center gap-4 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-stone-800">Year {y}</div>
                    <div className="text-xs text-stone-500">
                      {paid === 12 ? "All twelve months" : `${paid} month${paid === 1 ? "" : "s"} finalised`}
                      {finalized.some(r => r.year === y && r.month === 13) ? " · includes the 13th month" : ""}
                    </div>
                  </div>
                  <button
                    onClick={() => downloadStatement(y)}
                    disabled={buildingYear === y}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#4a6da7] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3d5a8f] disabled:opacity-40">
                    {buildingYear === y
                      ? <><Loader2 size={13} className="animate-spin" /> Building…</>
                      : <><Download size={13} /> Download</>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── Form EA ─────────────────────────────────────────────────────── */}
      {/* The statement of remuneration the church must give every employee by
          28 February, and the document an employee files their return from.
          Same source as the payslips and the yearly statement above: what was
          finalised and remitted, never a projection. */}
      <Card className="mb-4">
        <CardHeader className="flex items-center gap-2">
          <FileText size={15} className="text-[#4a6da7]" />
          <span className="text-sm font-bold text-stone-800">Form EA</span>
          <span className="text-xs text-stone-400">statement of remuneration</span>
        </CardHeader>
        {eaList.length === 0 ? (
          <CardBody>
            <p className="text-sm text-stone-500">
              A Form EA appears here for each year once Finance has finalised that
              year&apos;s payroll. It is the statement you file your tax return from.
            </p>
          </CardBody>
        ) : (
          <div className="divide-y divide-[#eef4fc]">
            {eaList.map(y => (
              <div key={y} className="flex items-center gap-4 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-stone-800">Year ended 31 December {y}</div>
                  <div className="text-xs text-stone-500">C.P. 8A &middot; for your income tax return</div>
                </div>
                <button
                  onClick={() => openEa(y)}
                  disabled={!employer}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#4a6da7] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#3d5a8f] disabled:opacity-40">
                  <FileText size={13} /> Open
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* ── What you may claim ──────────────────────────────────────────── */}
      {entitlements.length > 0 && (
        <Card className="mb-4">
          <CardHeader className="flex items-center gap-2">
            <ReceiptText size={15} className="text-[#4a6da7]" />
            <span className="text-sm font-bold text-stone-800">What you may claim</span>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="border-b border-[#e3edf9] bg-[#f5f9ff]">
                <tr>
                  <th className="px-5 py-2 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">Claim</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">Allowance</th>
                  <th className="px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-stone-500">Used</th>
                  <th className="px-5 py-2 text-right text-xs font-semibold uppercase tracking-wide text-stone-500">Left</th>
                </tr>
              </thead>
              <tbody>
                {entitlements.map(e => (
                  <tr key={e.code} className="border-b border-[#eef4fc] last:border-0">
                    <td className="px-5 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-stone-800">{e.name}</span>
                        {/* Says why this line differs from a colleague's. Without
                            it, an agreed allowance reads as an error in the table. */}
                        {e.scope === "PERSONAL" && (
                          <span className="rounded-full bg-[#eef4ff] px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-wide text-[#3d5a8f]">
                            Agreed for you
                          </span>
                        )}
                      </div>
                      {e.note && <div className="text-[11px] text-stone-400">{e.note}</div>}
                    </td>
                    <td className="px-3 py-2 text-stone-600">
                      {e.unit_rate
                        ? `${formatCurrency(e.unit_rate)} per ${e.unit_label ?? "unit"}`
                        : e.basis === "YEARLY" ? `${formatCurrency(e.cap_amount ?? 0)} a year`
                        : e.basis === "PER_EVENT" ? `${formatCurrency(e.cap_amount ?? 0)} per occasion`
                        : "No ceiling"}
                      {e.percent_covered < 100 && (
                        <span className="text-stone-400"> · {e.percent_covered}% of the bill</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right text-stone-600">
                      {e.used == null ? <span className="text-stone-300">&mdash;</span> : formatCurrency(e.used)}
                    </td>
                    <td className="px-5 py-2 text-right font-semibold text-stone-800">
                      {e.remaining == null ? <span className="text-stone-300">&mdash;</span> : formatCurrency(e.remaining)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <CardBody className="pt-3">
            <p className="text-xs leading-relaxed text-stone-500">
              Counted from your own vouchers once they are approved or paid, so a claim still
              working its way through the chain has not been taken off yet. Amounts without a
              yearly ceiling, and those allowed per occasion rather than per year, show no
              running total &mdash; the church has no way to tell which occasion a voucher belongs to.
            </p>
          </CardBody>
        </Card>
      )}

      {/* ── What the church holds about you ─────────────────────────────── */}
      <Card className="mb-4">
        <CardHeader className="flex items-center gap-2">
          <Landmark size={15} className="text-[#4a6da7]" />
          <span className="text-sm font-bold text-stone-800">Details on file</span>
        </CardHeader>
        <CardBody>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-2.5 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Bank" value={emp.bank_name} />
            <Detail label="Account number" value={emp.bank_acct} mono />
            <Detail label="EPF number" value={emp.epf_no} mono />
            <Detail label="Tax number" value={emp.tin} mono />
            <Detail label="Designation" value={emp.designation} />
            <Detail label="Date commenced" value={emp.date_commenced ? formatDate(emp.date_commenced) : ""} />
          </dl>
          <div className="mt-4 flex gap-2 rounded-xl border border-[#dce9fb] bg-[#f5f9ff] px-3.5 py-2.5">
            <Info size={15} className="mt-0.5 shrink-0 text-[#4a6da7]" />
            <p className="text-xs leading-relaxed text-stone-600">
              Check the bank account number above. It is the one your salary is paid into, and
              a wrong digit is the single most common reason a payment fails. If anything here
              is out of date, tell a Finance Executive — this page is read-only on purpose,
              so that a change to your own pay details always passes through them.
            </p>
          </div>
        </CardBody>
      </Card>

      <Link href="/my-loans"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4a6da7] hover:underline">
        <HandCoins size={15} /> My staff loan (EPL)
      </Link>
    </div>
  );
}

function Component({ label, value }: { label: string; value: number | null | undefined }) {
  const n = Number(value ?? 0);
  return (
    <div className={n === 0 ? "opacity-40" : ""}>
      <dt className="text-xs text-stone-400">{label}</dt>
      <dd className="tabular-nums font-medium text-stone-700">{formatCurrency(n)}</dd>
    </div>
  );
}

function Detail({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-stone-400">{label}</dt>
      <dd className={`font-medium text-stone-700 ${mono ? "tabular-nums" : ""}`}>{value || "—"}</dd>
    </div>
  );
}
