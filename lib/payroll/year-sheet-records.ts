// A year of somebody's salary sheet, worked out from the records.
//
// The other builder — sheet-from-lines — reads finalised run lines and lays
// out what was actually paid. This one is the Finance view: the salary record,
// the rate tables, the increment calendar and every correction keyed against
// the person, worked forward month by month. It is what the payroll page has
// always done inside its own component, and the reason it is out here now is
// that it needs to be done for eighty-four people at once as well as for one.
//
// Nothing in it is new. The derivations below were moved out of
// app/(app)/payroll/[id]/page.tsx a line at a time, and that page calls this
// rather than keeping a second copy — because the whole point of printing a
// stack of statements from the directory is that each one is the statement
// that employee's own page prints.
//
// It is a plain function over records, so a script can run it against
// production without a browser, which is how it is checked.

import {
  ageAt, perkesoAgeAt, calcLine, grossBreakdownForMonth, grossForMonth, incrementAwardYear,
  incrementEffectiveMonth, monthDays, thirteenthMonthItems,
  type CalcAdjustment, type CalcLine, type ContributionBand, type GrossBreakdown,
  type RateConfig,
} from "@/lib/payroll/calc";
import { itemsForRun, toCalcItem } from "@/lib/payroll/custom-items";
import { installmentForMonth } from "@/lib/payroll/loan";
import { pcbForMonth } from "@/lib/payroll/pcb";
import { bonusPcbForYear } from "@/lib/payroll/bonus-tax";
import { inForceOrEarliest } from "@/lib/payroll/salary-in-force";
import { incrementSchedule } from "@/lib/payroll/increment-scale";
import {
  thirteenthMonthFor, thirteenthMonthPartsForYear, THIRTEENTH_BASE_FROM_YEAR,
} from "@/lib/payroll/thirteenth-month";
import type { PcbBand, PcbReliefs } from "@/lib/payroll/pcb-suggest";
import type {
  EmployeeLoan, PayrollEmployee, PayrollEmployeeCustomItem, PayrollSalary,
  PayrollUnpaidLeave,
} from "@/lib/types";

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * The components a revision has to move to count as one.
 *
 * 49 of the 66 salary rows on record change no figure at all — the September
 * import left one per person and the employee-edit path added more — so a row
 * on its own does not mean the year was revised.
 */
const COMPONENTS: (keyof PayrollSalary)[] = [
  "base_salary", "increment_carried", "increment_current",
  "experience_bonus", "family_allowance", "stm_allowance",
];

/** Everything a year of the sheet is worked out from. */
export interface YearSheetSource {
  emp: PayrollEmployee;
  /** Newest first, as the page and the directory both read them. */
  salaries: PayrollSalary[];
  year: number;
  rates: RateConfig | undefined;
  bands: ContributionBand[];
  /** The role the person's payroll category gives them, from `people`. */
  payrollCategory: string | null;
  /** Every custom item on the person, unexpanded; recurrence is applied here. */
  customItems: PayrollEmployeeCustomItem[];
  /** The same items expanded across the months, as the sheet holds them. */
  customItemsByMonth: Record<number, PayrollEmployeeCustomItem[]>;
  adjustments: { month: number; category: string; amount: number | string; reason?: string | null }[];
  loans: EmployeeLoan[];
  unpaidByMonth: Record<number, PayrollUnpaidLeave>;
  /** PTPTN due each month, index 0 = January, 13 entries. */
  ptptnAmounts: number[];
  /** What a finalised run already withheld, by month. */
  paidPcb: Record<number, number>;
  /** What Finance keyed against a month that has not been run. */
  keyedPcb: Record<number, number>;
  pcbBands: PcbBand[];
  pcbReliefs: PcbReliefs | null;
}

export interface YearSheetEngine {
  /** Whether a revision belonging to this year was recorded. */
  revisionForYear: boolean;
  /** The revision these figures are continuing, when it belongs to an earlier year. */
  continuingFrom: PayrollSalary | null;
  /** The increment assumed for a year nobody has revised yet. */
  projectedIncrement: number;
  /** The salary each month is computed from. */
  salaryForMonth: (m: number) => PayrollSalary | null;
  /** Whether a thirteenth month is due, and how much of one. */
  thirteenthDue: ReturnType<typeof thirteenthMonthFor>;
  /** One month's arithmetic, with whatever corrections are handed to it. */
  lineForMonth: (m: number, adj: CalcAdjustment[]) => CalcLine | null;
  /** January to December. */
  monthLines: CalcLine[];
  /** Null where nothing is due. */
  thirteenth: CalcLine | null;
  /** The tax the bonus adds to the year. */
  bonusPcb: number;
  /** Thirteen figures: the twelve months and the bonus. */
  pcbFinal: number[];
  /** The gross on a row, in the parts the sheet shows. */
  grossPartsFor: (m: number, line: CalcLine) => GrossBreakdown | null;
  /** Twelve entries, for the make-up block. */
  grossParts: (GrossBreakdown | null)[];
  effMonth: number;
}

/** The corrections of one month, in the shape calcLine wants. */
export function adjustmentsForMonth(
  adjustments: YearSheetSource["adjustments"], m: number,
): CalcAdjustment[] {
  return adjustments
    .filter(a => a.month === m)
    .map(a => ({
      category: a.category as CalcAdjustment["category"],
      amount: Number(a.amount),
      reason: a.reason ?? undefined,
    }));
}

/**
 * The first year increments are projected by the rule below rather than by
 * copying the stored column once.
 *
 * 2027, because 2026 is paid, filed and closed: the figures in it are what
 * went out, and a later reading of the rules does not get to revise them. Any
 * correction lands in 2027 and after. The same reason and the same year as
 * BONUS_PCB_FROM_YEAR.
 */
export const INCREMENT_PROJECTION_FROM_YEAR = 2027;

export function yearSheetEngine(src: YearSheetSource): YearSheetEngine {
  const {
    emp, salaries, year, rates, bands, payrollCategory, customItems,
    customItemsByMonth, adjustments, loans, unpaidByMonth, ptptnAmounts,
    paidPcb, keyedPcb, pcbBands, pcbReliefs,
  } = src;

  const effMonth = incrementEffectiveMonth(emp.date_commenced, emp.increment_month_override);
  const salaryInForceFor = (m: number): PayrollSalary | null =>
    inForceOrEarliest(salaries, year, m);

  // A row on its own is not a revision; see COMPONENTS above.
  const changedSomething = (i: number): boolean => {
    const s = salaries[i];
    const prev = salaries[i + 1];               // salaries run newest first
    if (!prev) return true;                     // the first record is a change from nothing
    return COMPONENTS.some(k => Number(s[k]) !== Number(prev[k]));
  };
  const revisionForYear = salaries.some((s, i) =>
    incrementAwardYear(s.effective_from, emp.date_commenced, emp.increment_month_override) === year
    && changedSomething(i));
  const continuingFrom = revisionForYear ? null
    : salaries.find(s => {
        const y = incrementAwardYear(s.effective_from, emp.date_commenced, emp.increment_month_override);
        return y !== null && y < year;
      }) ?? null;

  /**
   * The awards that have fallen due since the row in force was keyed.
   *
   * This used to read the stored `increment_current` and add it once. That was
   * wrong twice over. Somebody never yet awarded has nought in that column, so
   * nought was projected and they never received a first increment at all --
   * seventeen people, in 2027 and in every year after it. And because the
   * figure came off the stored row rather than off the years elapsed, it added
   * exactly ONE award however many periods had opened: everybody's sheet was
   * identical from 2028 to 2030, increments having silently stopped.
   *
   * What it does now, in the order the church's own rules put it:
   *
   *   1. SOMEBODY ALREADY ON AN AMOUNT KEEPS IT. Whatever is in the column is
   *      what they go on receiving, once per period. Most parish workers are
   *      on RM 15, 20, 25, 27 or 35 against a scale that says 60 -- the keyed
   *      figure came off the paper record and the scale must not overwrite it.
   *      `increment_carried` stands in where `increment_current` is empty but
   *      awards were plainly made before: that is the amount they got last
   *      time.
   *   2. SOMEBODY NEVER AWARDED FOLLOWS THE SCALE. Only then is
   *      `incrementSchedule` consulted, which is the written policy by
   *      category and year of service, counting from `increment_count_from`
   *      where the record carries one.
   *   3. EVERY PERIOD SINCE THE ROW GETS ONE. Three years unrevised is three
   *      awards, not one.
   *
   * increment-scale.ts says it awards nothing, and means it: an increment is
   * the church's decision, not an arithmetic consequence. That still holds for
   * anybody with a figure on file, because theirs wins here. The scale is
   * reached for only where the alternative is printing nothing at all.
   */
  const projection = (() => {
    if (revisionForYear) return null;
    const base = salaryInForceFor(1) ?? salaryInForceFor(12);
    if (!base) return null;
    const awardedFor = incrementAwardYear(
      base.effective_from, emp.date_commenced, emp.increment_month_override);
    if (awardedFor === null) return null;
    const due = year - awardedFor;              // periods opened since the row
    if (due <= 0) return null;

    // A closed book does not move. Before 2027 the older reading stands, in
    // full: one award, taken from the stored column, and only where a revision
    // from an earlier year is being continued. Measured -- without this, two
    // people's 2026 rose, one of them by RM 4,320, because their rows predate
    // 2026 and the rule below would compound awards backwards into a year
    // already paid and filed. See BONUS_PCB_FROM_YEAR, the same decision.
    if (year < INCREMENT_PROJECTION_FROM_YEAR) {
      if (!continuingFrom) return null;
      const stored = Number(base.increment_current) || 0;
      return stored > 0 ? { current: stored, earlier: 0 } : null;
    }

    // Their own figure, if they have one. Carried stands in for current.
    const own = Number(base.increment_current) || Number(base.increment_carried) || 0;
    const amounts: number[] = [];
    if (own > 0) {
      for (let i = 0; i < due; i++) amounts.push(own);
    } else if (emp.employment_type === "CONTRACT") {
      // NOBODY ON A CONTRACT RECEIVES ONE. increment-scale.ts states it:
      // "an increment is a decision the church makes, not an arithmetic
      // consequence -- somebody on a contract does not receive one at all".
      //
      // This guard is the whole reason that sentence is in the codebase. All
      // eleven contract workers on the live payroll have empty increment
      // columns, and without this the rule above read those eleven empty
      // records as a gap to be filled and awarded every one of them from the
      // scale. The columns were not a gap. They were the policy, recorded
      // correctly, and the fix mistook one for the other.
      //
      // A contract worker who HAS a figure on file still continues it -- that
      // branch is above this one, because a figure somebody keyed is a
      // decision somebody made, and this is only about what to do in the
      // absence of one.
      return null;
    } else {
      const schedule = incrementSchedule(emp.date_commenced, { year, month: effMonth }, {
        category: payrollCategory,
        incrementMonthOverride: emp.increment_month_override,
        countFrom: emp.increment_count_from,
      });
      if (!schedule) return null;               // no scale, no commencement: silence
      amounts.push(...schedule.awards.slice(-due).map(a => a.amount));
    }
    if (!amounts.length) return null;
    return {
      current: amounts[amounts.length - 1]!,
      earlier: round2(amounts.slice(0, -1).reduce((a, b) => a + b, 0)),
    };
  })();

  /**
   * This period's assumed award on its own, for the note on the employee page
   * and for deciding whether a December row is worth synthesising. Nought
   * where nothing is being projected, which is what both readers expect.
   */
  const projectedIncrement = projection?.current ?? 0;

  /**
   * The salary each month is computed from — the stored row, or the assumed
   * one for a year nobody has revised. Everything downstream reads this: the
   * gross, the statutory contributions, the net, the PCB suggestion and the
   * printed sheet, so the projection cannot show in one and not another.
   */
  const salaryForMonth = (m: number): PayrollSalary | null => {
    const s = salaryInForceFor(m);
    if (!s || !projection) return s;
    return {
      ...s,
      // Every award before this period has become part of what has
      // accumulated, and this period's sits on top of it.
      increment_carried: round2(
        Number(s.increment_carried) + Number(s.increment_current) + projection.earlier),
      increment_current: projection.current,
      // Dated to the increment month, so a July-cycle award is still withheld
      // in the January to June before its period opens.
      effective_from: `${year}-${String(effMonth).padStart(2, "0")}-01`,
    } as PayrollSalary;
  };

  const eplForMonth = (m: number) => loans.reduce((s, ln) => s + installmentForMonth(ln, year, m), 0);
  const ptptnForMonth = (m: number) => ptptnAmounts[m - 1] ?? 0;

  /**
   * The rows the bonus is worked out from.
   *
   * The stored rows know nothing about a projected increment, so on a year
   * with no revision of its own the twelve lines carried the projection and
   * the bonus did not — a thirteenth month quietly short by the increment.
   * Handing it the projected December puts the two back in step. From 2027
   * only, for the reason given at THIRTEENTH_BASE_FROM_YEAR.
   */
  const salariesForThirteenth = (() => {
    if (year < THIRTEENTH_BASE_FROM_YEAR) return salaries;
    const december = salaryForMonth(12);
    return december && projectedIncrement > 0 ? [...salaries, december] : salaries;
  })();

  const thirteenthDue = thirteenthMonthFor(
    {
      payrollCategory, is_orang_asli: emp.is_orang_asli,
      date_commenced: emp.date_commenced, resigned_date: emp.resigned_date,
    },
    year, salariesForThirteenth);

  const pcb = Array.from({ length: 13 }, (_, i) =>
    pcbForMonth(i + 1, paidPcb[i + 1], keyedPcb[i + 1], Number(emp.fixed_pcb ?? 0)).amount);

  /**
   * The tax the bonus adds to the year.
   *
   * A bonus is additional remuneration: LHDN works the year out without it,
   * works it out again with it, and the difference is withheld in the month it
   * is paid. A figure keyed against the month still wins.
   */
  const bonusPcb = ((): number => {
    if (!thirteenthDue.entitled || !rates || pcbBands.length === 0 || !pcbReliefs) return 0;
    return bonusPcbForYear({
      emp, payrollCategory, salaryRows: salariesForThirteenth, year,
      bonusGross: round2(thirteenthDue.base * thirteenthDue.fraction),
      bonusFraction: thirteenthDue.fraction, customItems,
      rates, bands, pcbBands, pcbReliefs,
    });
  })();

  /**
   * One month's arithmetic. Taken apart from the sheet so it can be asked a
   * second question — what would this figure be without the adjustment being
   * written — which is what somebody typing a figure rather than a difference
   * needs to see.
   */
  const lineForMonth = (m: number, adj: CalcAdjustment[]): CalcLine | null => {
    const sal = salaryForMonth(m);
    if (!sal) return null;
    // The 13th month is a payment of its own: no loan instalment, and paid
    // only to those entitled to it. Nothing entitled is an empty row, not a
    // zero one.
    if (m === 13) {
      if (!thirteenthDue.entitled) return null;
      return calcLine({
        // One month's pay averaged over the months served, times the fraction
        // earned — 1 for anybody here the whole year. Without the STM
        // allowance: a 13th month is a thirteenth of the wage, and a
        // secondment allowance is not wage.
        gross: round2(thirteenthDue.base * thirteenthDue.fraction),
        // The standing items that earn a thirteenth payment, at the fraction
        // being paid. Selected through itemsForRun rather than by joining
        // December's list with the 13th's: an item running "until the 13th
        // month" is in both, and joining them paid it twice.
        customItems: thirteenthMonthItems(
          itemsForRun(customItems, year, 13).map(toCalcItem),
          thirteenthDue.fraction,
        ),
        age: ageAt(emp.dob, year, 12),
        perkesoAge: perkesoAgeAt(emp.dob, year, 12),
        payrollCategory, isOrangAsli: emp.is_orang_asli,
        voluntaryEpf: Number(emp.epf_voluntary_ee_amount) || 0,
        skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner, eisExempt: emp.eis_exempt, epfEmployerStatutoryOnly: emp.epf_employer_statutory_only,
        epfForeignerElected: emp.epf_foreigner_elected,
        epfOver60Contributing: emp.epf_over60_contributing,
        epfRetireeContract: emp.epf_retiree_contract,
        manualPcb: pcb[12] || bonusPcb,
        eplDeduction: 0,
        is13thMonth: true,
        rates,
        bands,
        adjustments: adj,
      });
    }
    const days = monthDays(emp.date_commenced, emp.resigned_date, year, m);
    return calcLine({
      // The sheet is the same arithmetic as a run, so a month somebody joined
      // or left part-way through is pro-rated here too. The salary row's own
      // effective date says which increment period the month belongs to.
      gross: grossForMonth(sal, emp.date_commenced, m, false, emp.increment_month_override, days,
        { year, effectiveFrom: sal.effective_from }),
      // Unpaid days come off after the statutory figures, so they are passed
      // rather than folded into the gross above. See calc.ts.
      unpaidLeave: { days: Number(unpaidByMonth[m]?.days) || 0, daysInMonth: days.daysInMonth },
      age: ageAt(emp.dob, year, m),
      perkesoAge: perkesoAgeAt(emp.dob, year, m),
      month: m,
      bands,
      payrollCategory, isOrangAsli: emp.is_orang_asli,
      voluntaryEpf: Number(emp.epf_voluntary_ee_amount) || 0,
      skbbkOptedOut: emp.skbbk_opted_out, isForeigner: emp.is_foreigner, eisExempt: emp.eis_exempt, epfEmployerStatutoryOnly: emp.epf_employer_statutory_only,
      epfForeignerElected: emp.epf_foreigner_elected,
      epfOver60Contributing: emp.epf_over60_contributing,
      epfRetireeContract: emp.epf_retiree_contract,
      manualPcb: pcb[m - 1] || 0,
      eplDeduction: eplForMonth(m),
      // Withheld and remitted to PTPTN. Off take-home after the statutory
      // figures, exactly as a loan instalment is.
      ptptnDeduction: ptptnForMonth(m),
      is13thMonth: false,
      rates,
      customItems: (customItemsByMonth[m] ?? []).map(toCalcItem),
      adjustments: adj,
    });
  };

  const current = salaries[0] ?? null;
  const monthLines: CalcLine[] = current
    ? Array.from({ length: 12 }, (_, i) => lineForMonth(i + 1, adjustmentsForMonth(adjustments, i + 1))!)
        .filter(Boolean)
    : [];
  const thirteenth: CalcLine | null = lineForMonth(13, adjustmentsForMonth(adjustments, 13));

  /**
   * The thirteen figures everything downstream reads, with the bonus folded
   * into the last of them.
   */
  const pcbFinal = pcb.map((v, i) => (i === 12 ? (v || bonusPcb) : v));

  /**
   * The gross on a row, in the parts the sheet shows.
   *
   * Taken from grossBreakdownForMonth so the increment timing is decided in
   * one place, then reconciled to the figure the row actually prints. Three
   * things move it, and each is put where it belongs rather than wherever
   * makes the total work: the fraction a 13th month pays, a custom item that
   * is part of the gross, and anything left over, which is a correction
   * Finance keyed against the month and lands on Basic because a correction
   * is a sum of money and not a share of one.
   */
  const grossPartsFor = (m: number, line: CalcLine): GrossBreakdown | null => {
    const sal = salaryForMonth(m === 13 ? 12 : m) ?? salaryForMonth(m);
    if (!sal) return null;
    const is13 = m === 13;
    // A bonus averaged over the year needs its parts averaged the same way,
    // or they do not add up to the figure beside them.
    const averaged = is13
      ? thirteenthMonthPartsForYear(
          salaries,
          { date_commenced: emp.date_commenced, resigned_date: emp.resigned_date },
          year, emp.increment_month_override)
      : null;
    const base = averaged ?? grossBreakdownForMonth(
      sal, emp.date_commenced, is13 ? 12 : m, is13, emp.increment_month_override,
      is13 ? null : monthDays(emp.date_commenced, emp.resigned_date, year, m),
      { year, effectiveFrom: sal.effective_from },
    );
    const fraction = is13 ? thirteenthDue.fraction : 1;
    const scaled: GrossBreakdown = fraction === 1 ? base : {
      basic: round2(base.basic * fraction),
      experience: round2(base.experience * fraction),
      carried: round2(base.carried * fraction),
      current: round2(base.current * fraction),
      allowances: round2(base.allowances * fraction),
      gross: round2(base.gross * fraction),
    };
    // Allowances up, deductions down — the figure calcLine actually moved the
    // gross by, already at the fraction a 13th month pays.
    const items = round2(line.customInGross);
    const withItems: GrossBreakdown = items === 0 ? scaled : {
      ...scaled,
      allowances: round2(scaled.allowances + items),
      gross: round2(scaled.gross + items),
    };
    if (round2(line.gross) === round2(withItems.gross)) return withItems;
    return {
      ...withItems,
      basic: round2(withItems.basic + (line.gross - withItems.gross)),
      gross: round2(line.gross),
    };
  };

  const grossParts = monthLines.map((l, i) => grossPartsFor(i + 1, l));

  return {
    revisionForYear, continuingFrom, projectedIncrement, salaryForMonth,
    thirteenthDue, lineForMonth, monthLines, thirteenth, bonusPcb, pcbFinal,
    grossPartsFor, grossParts, effMonth,
  };
}
