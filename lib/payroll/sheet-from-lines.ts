// The yearly salary statement, assembled from what was actually paid.
//
// The Finance payroll page works a year out from scratch: the salary record,
// the rate tables, the increment calendar, every correction keyed against the
// person. This does none of that. It reads the finalised run lines — the
// figures as they were paid — and lays them out.
//
// That is the whole point. The copy an employee prints cannot disagree with
// the one Finance prints, because it is not a second opinion about the same
// year; it is the same rows. And it moves the moment Finance re-finalises a
// month, with nothing to regenerate and nothing to keep in step.
//
// Every figure the sheet puts in the monthly table has a column on the line —
// gross, pcb, epf_ee, epf_er, socso_ee, socso_er, skbbk, eis_ee, eis_er, epl,
// ptptn, net, total_lcm, unpaid_days, unpaid_amount — so not one of them is
// derived here. The only thing computed is the gross make-up block underneath
// the table, which is not stored on the line and comes from the salary row
// that was in force, through the same shared function the Finance page calls.
//
// A month with no finalised run is left out rather than estimated. A statement
// is a record of what was paid, and a month that has not been paid has nothing
// to state.

import {
  grossBreakdownForMonth,
  incrementEffectiveMonth,
  type CalcAdjustment,
  type CalcLine,
  type GrossBreakdown,
  type StatPortion,
} from "@/lib/payroll/calc";
import type {
  PayrollEmployee,
  PayrollEmployeeCustomItem,
  PayrollSalary,
} from "@/lib/types";
import { otherInGrossByMonth } from "@/lib/payroll/gross-make-up";

const n = (v: unknown): number => Number(v ?? 0) || 0;
const round2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;

/** A row of payroll_lines, as a self-read returns it. */
export interface StoredLine {
  run_id: string;
  gross: number | string;
  pcb: number | string;
  epf_ee: number | string;
  epf_er: number | string;
  socso_ee: number | string;
  socso_er: number | string;
  eis_ee: number | string;
  eis_er: number | string;
  skbbk?: number | string | null;
  epl: number | string;
  ptptn?: number | string | null;
  net: number | string;
  total_lcm?: number | string | null;
  unpaid_days?: number | string | null;
  unpaid_amount?: number | string | null;
  custom_items?: unknown;
  adjustments?: unknown;
}

/** A row of payroll_runs. Only finalised runs reach an employee under RLS. */
export interface StoredRun {
  id: string;
  year: number;
  /** 1-12, or 13 for the thirteenth month. */
  month: number;
  status: string;
}

interface StoredCustomItem {
  label: string;
  type: "allowance" | "deduction";
  amount: number;
  inGross: boolean;
  inThirteenth: boolean;
}

const FINALISED = "FINALIZED";

/** The custom items as the run froze them, which may differ from the item rows today. */
function itemsOf(raw: unknown): StoredCustomItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((i) => {
    if (!i || typeof i !== "object") return [];
    const o = i as Record<string, unknown>;
    return [{
      label: typeof o.label === "string" ? o.label : "",
      type: o.type === "deduction" ? "deduction" as const : "allowance" as const,
      amount: n(o.amount),
      inGross: o.inGross === true,
      inThirteenth: o.inThirteenth === true,
    }];
  });
}

function adjustmentsOf(raw: unknown): CalcAdjustment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((a) => {
    if (!a || typeof a !== "object") return [];
    const o = a as Record<string, unknown>;
    if (typeof o.category !== "string") return [];
    return [{
      category: o.category as CalcAdjustment["category"],
      amount: n(o.amount),
      reason: typeof o.reason === "string" ? o.reason : undefined,
    }];
  });
}

const portion = (ee: number, er: number): StatPortion => ({ ee, er, total: round2(ee + er) });

/**
 * One finalised line, in the shape the sheet reads.
 *
 * Nothing is recalculated. Where a figure is absent on the row — skbbk and
 * ptptn predate their columns, total_lcm is nullable — it reads as zero
 * rather than being inferred, because a statement that quietly invents a
 * contribution is worse than one showing none.
 */
export function calcLineFromStored(l: StoredLine): CalcLine {
  const epf = portion(n(l.epf_ee), n(l.epf_er));
  const eis = portion(n(l.eis_ee), n(l.eis_er));
  const socso = portion(n(l.socso_ee), n(l.socso_er));
  const items = itemsOf(l.custom_items);
  const adjustments = adjustmentsOf(l.adjustments);

  const outside = items.filter((i) => !i.inGross);
  const customAllowances = round2(
    outside.filter((i) => i.type === "allowance").reduce((s, i) => s + i.amount, 0));
  const customDeductions = round2(
    outside.filter((i) => i.type === "deduction").reduce((s, i) => s + i.amount, 0));
  const customInGross = round2(items
    .filter((i) => i.inGross)
    .reduce((s, i) => s + (i.type === "allowance" ? i.amount : -i.amount), 0));

  const days = n(l.unpaid_days);
  const amount = n(l.unpaid_amount);

  return {
    gross: n(l.gross),
    pcb: n(l.pcb),
    epf,
    eis,
    socso,
    skbbk: n(l.skbbk),
    totalContrib: portion(
      round2(epf.ee + eis.ee + socso.ee),
      round2(epf.er + eis.er + socso.er)),
    eplDeduction: n(l.epl),
    ptptnDeduction: n(l.ptptn),
    // The rate is only ever shown beside the days, so it is derived from the
    // two figures that were paid rather than from a month length this does
    // not know. No days, no rate, and no division by zero.
    unpaidLeave: { days, amount, dayRate: days > 0 ? round2(amount / days) : 0 },
    net: n(l.net),
    totalLcmPayment: n(l.total_lcm),
    customAllowances,
    customDeductions,
    customItems: items,
    customInGross,
    adjustments,
    netAdjustment: round2(adjustments
      .filter((a) => a.category === "NET")
      .reduce((s, a) => s + a.amount, 0)),
    hasAdjustments: adjustments.length > 0,
  };
}

/** The years this person has a finalised run for, newest first. */
export function yearsWithStatement(
  runs: readonly StoredRun[],
  lines: readonly StoredLine[],
): number[] {
  const paid = new Set(lines.map((l) => l.run_id));
  const years = new Set(
    runs.filter((r) => r.status === FINALISED && paid.has(r.id)).map((r) => r.year));
  return [...years].sort((a, b) => b - a);
}

/** The salary row in force on a date. */
export function salaryInForceOn(
  salaries: readonly PayrollSalary[],
  on: Date,
): PayrollSalary | null {
  const ordered = [...salaries].sort((a, b) =>
    String(b.effective_from).localeCompare(String(a.effective_from)));
  return ordered.find((s) => new Date(s.effective_from) <= on)
    ?? ordered[ordered.length - 1]
    ?? null;
}

export interface YearSheet {
  year: number;
  /** The salary in force at the end of the year, for the make-up block. */
  salary: PayrollSalary;
  /** Twelve entries. A month with no finalised run is a zeroed line. */
  monthLines: CalcLine[];
  /** Present only where a thirteenth month was run. */
  thirteenth: CalcLine | null;
  /** Thirteen entries - twelve months and the thirteenth. */
  pcbArr: number[];
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  /** Last year's in-gross items, or undefined where last year was never finalised. */
  otherLastYear: number[] | undefined;
  effMonth: number;
  grossParts: (GrossBreakdown | null)[];
  /** The months actually paid, so the sheet can say which part of the year it covers. */
  monthsPaid: number[];
}

const EMPTY_LINE: CalcLine = calcLineFromStored({
  run_id: "", gross: 0, pcb: 0, epf_ee: 0, epf_er: 0, socso_ee: 0, socso_er: 0,
  eis_ee: 0, eis_er: 0, epl: 0, net: 0,
});

/**
 * Everything the statement needs for one year, or null where nothing was paid.
 *
 * The runs and lines passed in are the whole history as the page already holds
 * them, so this picks a year out rather than asking for another round trip.
 */
export function buildYearSheet(args: {
  emp: Pick<PayrollEmployee, "date_commenced" | "increment_month_override">;
  salaries: readonly PayrollSalary[];
  lines: readonly StoredLine[];
  runs: readonly StoredRun[];
  year: number;
}): YearSheet | null {
  const { emp, salaries, lines, runs, year } = args;

  const lineIn = (y: number, month: number): StoredLine | null => {
    const run = runs.find((r) => r.year === y && r.month === month && r.status === FINALISED);
    if (!run) return null;
    return lines.find((l) => l.run_id === run.id) ?? null;
  };
  const lineFor = (month: number): StoredLine | null => lineIn(year, month);

  const monthsPaid = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => lineFor(m));
  const thirteenthLine = lineFor(13);
  if (monthsPaid.length === 0 && !thirteenthLine) return null;

  const salary = salaryInForceOn(salaries, new Date(year, 11, 31));
  if (!salary) return null;

  const customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]> = {};
  for (let m = 1; m <= 13; m++) {
    customItemsByMonth[m] = itemsOf(lineFor(m)?.custom_items) as unknown as PayrollEmployeeCustomItem[];
  }

  // Last year's in-gross items, read from last year's own finalised lines.
  // Only the make-up block's subtotal uses it, to decide whether this year's
  // figure is evidence of last year's -- an item that ran through last year
  // and stopped would otherwise have the subtotal named for a year in which
  // a different figure was paid.
  //
  // Left undefined where last year was never finalised: a row of zeroes
  // would claim there were no items, which is not the same as not knowing,
  // and the block is careful with the difference.
  const lastYearPaid = Array.from({ length: 12 }, (_, i) => i + 1).some((m) => lineIn(year - 1, m));
  const otherLastYearMap: Record<number, PayrollEmployeeCustomItem[]> = {};
  for (let m = 1; m <= 12; m++) {
    otherLastYearMap[m] = itemsOf(lineIn(year - 1, m)?.custom_items) as unknown as PayrollEmployeeCustomItem[];
  }
  const otherLastYear = lastYearPaid ? otherInGrossByMonth(otherLastYearMap as never) : undefined;

  // The one thing not on the line. Worked out from the salary row in force for
  // that month, through the same function the Finance sheet calls, so the
  // block underneath the table is arrived at the same way in both.
  const grossParts = Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    if (!monthsPaid.includes(month)) return null;
    const inForce = salaryInForceOn(salaries, new Date(year, month - 1, 28));
    if (!inForce) return null;
    return grossBreakdownForMonth(
      inForce, emp.date_commenced, month, false, emp.increment_month_override, null,
      { year, effectiveFrom: inForce.effective_from },
    );
  });

  return {
    year,
    salary,
    monthLines: Array.from({ length: 12 }, (_, i) => {
      const stored = lineFor(i + 1);
      return stored ? calcLineFromStored(stored) : EMPTY_LINE;
    }),
    thirteenth: thirteenthLine ? calcLineFromStored(thirteenthLine) : null,
    pcbArr: Array.from({ length: 13 }, (_, i) => n(lineFor(i + 1)?.pcb)),
    customItemsByMonth,
    otherLastYear,
    effMonth: incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override),
    grossParts,
    monthsPaid,
  };
}
