// What goes on a payslip, worked out once.
//
// There are three payslips in this app: the modal Finance reads on screen, the
// React-PDF document Share attaches, and now the standalone page that prints.
// They show the same figures and they derived them separately, which is how
// the modal came to list an in-gross allowance twice — paid on top of a gross
// it was already inside — while the PDF had been corrected weeks earlier. The
// comment left behind in the modal says exactly that: "the same two faults
// were fixed in components/payroll/payslip-pdf and this slip, which Finance
// prints and emails, did not get the fix."
//
// A third copy would have been the third chance to make it. So the lists live
// here, and the one sum anybody reading a payslip actually checks — that the
// earnings add up to the gross, and gross less deductions plus allowances is
// the net — is checked by the tests beside this file rather than by whoever
// notices.

import { grossComponentsForMonth } from "@/lib/payroll/calc";
import type { CalcLine } from "@/lib/payroll/calc";
import type { PayrollEmployee, PayrollSalary } from "@/lib/types";

export interface PayslipLine {
  label: string;
  amount: number;
}

export interface PayslipParts {
  /** The earnings that make up the gross, in the order they are shown. */
  earnings: PayslipLine[];
  /** Everything withheld from the pay. */
  deductions: PayslipLine[];
  /**
   * Paid on top of the wage rather than forming part of it.
   *
   * Only the items outside the gross. calcLine adds these to net without
   * adding them to gross, because gross is what the statutory contributions
   * are computed on — so they belong below the gross line, and an item marked
   * as part of the salary is already inside it and must not appear here.
   */
  allowances: PayslipLine[];
  totalDeductions: number;
  totalAllowances: number;
}

/**
 * Every line on one month's payslip.
 *
 * `line` is the calculated month. `salary` may be absent for a record with no
 * salary history, and then the gross stands alone as the single earning —
 * which is wrong to show as "Basic Salary" if it is a bonus, but it is what
 * the figure is and there is nothing else to break it into.
 */
export function payslipParts(args: {
  emp: Pick<PayrollEmployee, "date_commenced" | "increment_month_override">;
  salary: PayrollSalary | null;
  line: CalcLine;
  /** The month as a number, 1-12. */
  monthNum: number;
  year: number;
}): PayslipParts {
  const { emp, salary, line, monthNum, year } = args;

  const earnings: PayslipLine[] = [];
  if (salary) {
    // From calc.ts, so the items listed are exactly the ones inside the gross
    // shown below them — including whether this month's gross carries the
    // current year's increment yet.
    earnings.push(...grossComponentsForMonth(
      salary, emp.date_commenced, monthNum, false, emp.increment_month_override, null,
      { year, effectiveFrom: salary.effective_from }));
    // A gross correction, so the earnings listed still add up to GROSS PAY.
    for (const a of line.adjustments.filter(a => a.category === "GROSS")) {
      earnings.push({ label: a.reason || "Adjustment", amount: Number(a.amount) });
    }
    // And an item that is part of the salary — back pay, a salary difference —
    // for the same reason: it is inside the gross, so it is one of the things
    // that add up to it. A deduction inside the gross subtracts.
    for (const i of line.customItems.filter(i => i.inGross)) {
      earnings.push({
        label: i.label,
        amount: i.type === "allowance" ? Number(i.amount) : -Number(i.amount),
      });
    }
  } else {
    earnings.push({ label: "Basic Salary", amount: line.gross });
  }

  const deductions: PayslipLine[] = [
    { label: "Employee EPF", amount: line.epf.ee },
    { label: "Employee SOCSO", amount: line.socso.ee },
    ...(line.skbbk !== 0 ? [{ label: "SKBBK (Lindung 24)", amount: line.skbbk }] : []),
    { label: "Employee EIS", amount: line.eis.ee },
    ...(line.pcb > 0 ? [{ label: "PCB (Income Tax)", amount: line.pcb }] : []),
    ...(line.eplDeduction > 0 ? [{ label: "Deduction (EPL)", amount: line.eplDeduction }] : []),
    // Named in full, because the statement the borrower gets from PTPTN calls
    // it that and the two have to be matchable.
    ...(line.ptptnDeduction > 0 ? [{ label: "PTPTN", amount: line.ptptnDeduction }] : []),
    ...line.customItems.filter(i => i.type === "deduction" && !i.inGross)
      .map(i => ({ label: i.label, amount: Number(i.amount) })),
    ...line.adjustments.filter(a => a.category === "NET")
      .map(a => ({ label: a.reason || "Adjustment", amount: -Number(a.amount) })),
    // Unpaid leave comes out of the pay and the modal never listed it, so a
    // month with any did not add up: gross less the deductions shown came to
    // more than the net printed beneath them, by exactly the absence. The
    // React-PDF payslip has carried this row for some time. Third copy, same
    // omission, which is the argument for there being one list.
    ...(line.unpaidLeave.amount > 0
      ? [{ label: `Unpaid leave (${line.unpaidLeave.days} day${line.unpaidLeave.days === 1 ? "" : "s"})`,
           amount: line.unpaidLeave.amount }]
      : []),
  ];

  const allowances: PayslipLine[] = line.customItems
    .filter(i => i.type === "allowance" && !i.inGross)
    .map(i => ({ label: i.label, amount: Number(i.amount) }));

  return {
    earnings,
    deductions,
    allowances,
    // Reads line.pcb rather than the figure Finance keyed: once a correction
    // lands on PCB the two differ, and the slip must show what is actually
    // being withheld. The net-only adjustment sits outside every figure here,
    // so it is folded in with its sign flipped — which is what keeps
    // gross − deductions + allowances = net.
    totalDeductions: line.epf.ee + line.socso.ee + line.skbbk + line.eis.ee
      + line.pcb + line.eplDeduction + line.ptptnDeduction
      + line.customDeductions + line.unpaidLeave.amount - line.netAdjustment,
    totalAllowances: allowances.reduce((t, i) => t + i.amount, 0),
  };
}

/** How the department line reads: a posting for a pastor, a desk for anybody else. */
export function payslipDept(
  emp: Pick<PayrollEmployee, "posting_type" | "designation" | "church_name" | "department">,
): string {
  return emp.posting_type === "CHURCH"
    ? `${emp.designation || "PASTOR"} - ${(emp.church_name || "").toUpperCase()}`
    : emp.department || emp.designation || "—";
}
