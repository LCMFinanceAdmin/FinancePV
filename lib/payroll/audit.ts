// Append-only payroll audit logging. Fire-and-forget: an audit failure must
// never block the underlying operation, so errors are swallowed after a
// console warning.
import type { SupabaseClient } from "@supabase/supabase-js";

export type PayrollAuditAction =
  | "EMPLOYEE_CREATED" | "EMPLOYEE_UPDATED" | "EMPLOYEE_DELETED" | "SALARY_CHANGE"
  | "DOC_UPLOAD" | "DOC_UPDATE" | "DOC_DELETE"
  | "LOAN_APPLIED" | "LOAN_SIGNED" | "LOAN_REJECTED" | "LOAN_APPROVED_LEGACY"
  // A loan's own terms corrected after it was recorded. The yearly sheet
  // builds the instalments from the schedule rather than from what was
  // repaid, so a changed term restates months already past — which makes the
  // before-and-after the only record of what those sheets used to say.
  | "LOAN_UPDATED"
  | "RUN_FINALIZED" | "VOUCHER_PAID" | "BANK_EXPORT" | "PAYSLIPS_SENT"
  // Raising the run's payment vouchers for approval, and unwinding a run —
  // both change what has been committed, so both belong in the trail.
  | "PVS_GENERATED" | "RUN_REVERTED"
  // Corrections to a payroll year. They move money and they override what the
  // rate table produced, which is exactly the kind of change somebody will want
  // an account of later — and the adjustment row itself is editable, so it
  // cannot be its own history.
  | "ADJUSTMENT_ADDED" | "ADJUSTMENT_UPDATED" | "ADJUSTMENT_DELETED"
  // Arrears owed because a salary revision ran from later than it should
  // have. The money leaves on its own voucher rather than through a run, so
  // without this the trail for the largest single payment somebody may ever
  // receive is a voucher and nothing behind it.
  | "SALARY_CORRECTION"
  // Unpaid leave, keyed as days. It reduces somebody's pay without any rate
  // table saying so, which makes who keyed it and when the whole of its
  // justification — see migration 258.
  | "UNPAID_LEAVE_SET" | "UNPAID_LEAVE_UPDATED" | "UNPAID_LEAVE_CLEARED"
  // A finalised run's stored figures edited outside the app. Rare, and the
  // reason never survives in the row itself — see migration 134, where August
  // 2026 was finalised before the SKBBK rate existed.
  | "LINE_CORRECTED"
  // Standing allowances and deductions. A recurring one keeps taking money
  // every month long after the decision behind it has been forgotten, so who
  // set it up, and when, is worth keeping.
  | "PAY_ITEM_ADDED" | "PAY_ITEM_UPDATED" | "PAY_ITEM_DELETED"
  // PCB keyed on the yearly sheet for a month not yet run — migration 283. It
  // is a figure nobody computes: no rate table produces it, it is what Finance
  // expects LHDN to be owed, and it goes into the run as the month's PCB. So
  // who said so, and when, is the whole of its justification. A month already
  // run shows what was withheld and cannot be keyed, so nothing here can
  // restate a month that has been paid.
  | "PCB_SET" | "PCB_CLEARED"
  // The run taken off to be checked. Worth a line because it marks the moment
  // a set of figures left Finance and went to the people who approve it — and
  // because a draft keeps moving, so which version was reviewed is a real
  // question afterwards. The entry carries the net total of what was printed.
  | "RUN_REVIEWED";

export async function logPayrollAudit(
  supabase: SupabaseClient,
  entry: {
    action: PayrollAuditAction;
    entity?: string;      // human-readable target — employee name, loan no, run period
    employeeId?: string;
    detail?: string;
  },
): Promise<void> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.from("payroll_audit_log").insert({
      action: entry.action,
      entity: entry.entity ?? "",
      employee_id: entry.employeeId ?? null,
      detail: entry.detail ?? "",
      actor: session?.user?.email ?? "",
    });
    if (error) console.warn("payroll audit log failed:", error.message);
  } catch (e) {
    console.warn("payroll audit log failed:", e);
  }
}
