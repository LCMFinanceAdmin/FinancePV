// The tax a thirteenth month carries, worked out once for both places.
//
// A bonus is additional remuneration: LHDN works the year out without it,
// works it out again with it, and the difference is withheld in the month the
// bonus is paid. That needs the whole year, not the month -- which is why it
// cannot live in `calcLine`, and why the yearly sheet and the payroll run have
// to ask the same function rather than each build their own.
//
// They had drifted apart here before. The run used to seed its PCB boxes
// straight from the standing monthly figure, so a bonus was taxed at the
// monthly rate; `pcbForMonth` was made the shared rule to stop that. This is
// the same lesson one step further on: the sheet can show a computed figure
// all it likes, but the run is what withholds, and a figure the two disagree
// about is a figure that does not reach LHDN.
//
// THE TAX BASE IS THE SALARY RECORD PLUS THE STANDING ITEMS IN THE GROSS.
// An item marked in_gross IS wage -- back pay, a salary difference, an
// arrears payment -- and leaving it out understated the year for anybody who
// had one. That is the expensive direction: LHDN charges for a shortfall.
// One person here carries a cost-of-living allowance and a salary difference
// worth RM 15,840 across the year, and the tax on their bonus came out RM
// 316 under what Finance had rightly keyed by hand.
//
// So the items go through calcLine, which is what folds in_gross into the
// gross before the statutory formulas -- the same path the yearly sheet
// takes. The rule for WHICH months an item is paid in is itemsForRun, shared
// for the same reason: lib/payroll/custom-items says what happened the last
// time a page kept its own copy of it.
//
// Month-by-month GROSS corrections are NOT in the base. The run holds only
// its own month of them, so including them would make the two pages disagree
// -- and since corrections here are overwhelmingly negative, leaving them
// out leans the tax high, which is the safe side to lean. A correction big
// enough to matter is keyed against the 13th month by hand, and a keyed
// figure wins over this one.

import {
  ageAt, perkesoAgeAt, calcLine, grossForMonth, thirteenthMonthItems,
  type ContributionBand, type RateConfig, type SalaryComponents,
} from "@/lib/payroll/calc";
import { inForceOrEarliest } from "@/lib/payroll/salary-in-force";
import { BONUS_PCB_FROM_YEAR } from "@/lib/payroll/thirteenth-month";
import { itemsForRun, toCalcItem, type ItemPeriod } from "@/lib/payroll/custom-items";
import { bonusPcb, categoryFor, type PcbBand, type PcbReliefs } from "@/lib/payroll/pcb-suggest";

const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** What the calculation needs to know about somebody. */
export interface BonusTaxEmployee {
  dob: string | null;
  date_commenced: string | null;
  increment_month_override?: number | null;
  is_orang_asli?: boolean | null;
  skbbk_opted_out?: boolean | null;
  is_foreigner?: boolean | null;
  eis_exempt?: boolean | null;
  epf_employer_statutory_only?: boolean | null;
  epf_foreigner_elected?: boolean | null;
  epf_over60_contributing?: boolean | null;
  epf_retiree_contract?: boolean | null;
  marital_status?: string | null;
  spouse_working?: boolean | null;
  children_under_18?: number | null;
  children_in_college?: number | null;
}

/** A standing item, with the columns that say which months it is paid in. */
export interface BonusTaxItem extends ItemPeriod {
  label: string;
  type: "allowance" | "deduction";
  amount: number;
  in_gross?: boolean;
  in_thirteenth?: boolean;
}

export interface BonusTaxArgs {
  emp: BonusTaxEmployee;
  payrollCategory: string | null;
  /** Every salary row for this person. The caller supplies whatever rows its
   *  own year is built from -- the sheet includes a projected increment, the
   *  run does not, and each is right for what it is showing. */
  salaryRows: readonly (SalaryComponents & { effective_from: string })[];
  year: number;
  /** The salary part of the bonus: the base times the part-year fraction.
   *  Items that earn a thirteenth payment are added to it here, so pass
   *  the salary figure and not the line total. */
  bonusGross: number;
  /** The part-year fraction, which scales the items the bonus pays too. */
  bonusFraction?: number;
  /** Every standing item for this person, unfiltered. */
  customItems?: readonly BonusTaxItem[];
  rates?: RateConfig;
  bands?: ContributionBand[];
  pcbBands: readonly PcbBand[];
  pcbReliefs: PcbReliefs | null;
}

/** The year's ordinary pay and the EPF taken on it, from the salary record. */
export function yearOfOrdinaryPay(
  args: Pick<BonusTaxArgs,
    "emp" | "payrollCategory" | "salaryRows" | "year" | "rates" | "bands" | "customItems">,
): { annualGross: number; annualEpf: number } {
  const { emp, payrollCategory, salaryRows, year, rates, bands, customItems } = args;
  let annualGross = 0, annualEpf = 0;
  for (let m = 1; m <= 12; m++) {
    const sal = inForceOrEarliest(salaryRows, year, m);
    if (!sal) continue;
    const gross = grossForMonth(
      sal, emp.date_commenced, m, false, emp.increment_month_override ?? null, null,
      { year, effectiveFrom: sal.effective_from });
    if (gross <= 0) continue;
    const line = calcLine({
      gross, age: ageAt(emp.dob, year, m),
      perkesoAge: perkesoAgeAt(emp.dob, year, m),
      payrollCategory, isOrangAsli: !!emp.is_orang_asli,
      voluntaryEpf: 0, manualPcb: 0, eplDeduction: 0, is13thMonth: false, month: m,
      skbbkOptedOut: !!emp.skbbk_opted_out, isForeigner: !!emp.is_foreigner,
    eisExempt: !!emp.eis_exempt,
    epfEmployerStatutoryOnly: !!emp.epf_employer_statutory_only,
      epfForeignerElected: !!emp.epf_foreigner_elected,
      epfOver60Contributing: !!emp.epf_over60_contributing,
      epfRetireeContract: !!emp.epf_retiree_contract,
      customItems: itemsForRun(customItems ?? [], year, m).map(toCalcItem),
      rates, bands,
    });
    // The line's own gross, not the salary figure: calcLine has folded the
    // in_gross items into it, and that is the figure LHDN taxes.
    annualGross = round2(annualGross + line.gross);
    annualEpf = round2(annualEpf + line.epf.ee);
  }
  return { annualGross, annualEpf };
}

/**
 * PCB on a thirteenth month, or 0 where there is nothing to work from.
 *
 * Returns 0 rather than throwing where the tax tables are not loaded for the
 * year: a missing schedule means nothing can be said, and inventing a tax
 * deduction is worse than showing none. The caller says so on screen.
 */
export function bonusPcbForYear(args: BonusTaxArgs): number {
  const { emp, bonusGross, pcbBands, pcbReliefs, customItems } = args;
  // 2026 and earlier withhold what was keyed against the month and nothing
  // else -- see BONUS_PCB_FROM_YEAR for whose decision that is. Both
  // the sheet and the run come through here, so the boundary holds for both.
  if (args.year < BONUS_PCB_FROM_YEAR) return 0;
  if (!pcbReliefs || pcbBands.length === 0) return 0;
  if (!(bonusGross > 0)) return 0;

  const { annualGross, annualEpf } = yearOfOrdinaryPay(args);
  if (annualGross <= 0) return 0;

  // The bonus line, for the gross it really pays and the EPF that follows.
  // Items that earn a thirteenth payment are part of it; the EPF joins the
  // year's total before the cap.
  const bonusLine = calcLine({
    gross: bonusGross, age: ageAt(emp.dob, args.year, 12),
    perkesoAge: perkesoAgeAt(emp.dob, args.year, 12),
    payrollCategory: args.payrollCategory, isOrangAsli: !!emp.is_orang_asli,
    voluntaryEpf: 0, manualPcb: 0, eplDeduction: 0, is13thMonth: true,
    skbbkOptedOut: !!emp.skbbk_opted_out, isForeigner: !!emp.is_foreigner,
    eisExempt: !!emp.eis_exempt,
    epfEmployerStatutoryOnly: !!emp.epf_employer_statutory_only,
    epfForeignerElected: !!emp.epf_foreigner_elected,
    epfOver60Contributing: !!emp.epf_over60_contributing,
    epfRetireeContract: !!emp.epf_retiree_contract,
    customItems: thirteenthMonthItems(
      itemsForRun(customItems ?? [], args.year, 13).map(toCalcItem),
      args.bonusFraction ?? 1),
    rates: args.rates, bands: args.bands,
  });

  return bonusPcb({
    category: categoryFor(emp.marital_status, emp.spouse_working),
    childrenUnder18: Number(emp.children_under_18) || 0,
    childrenInCollege: Number(emp.children_in_college) || 0,
    annualGross, annualEpf,
    bonusGross: bonusLine.gross, bonusEpf: bonusLine.epf.ee,
  }, pcbBands, pcbReliefs).amount;
}
