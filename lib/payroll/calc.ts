// Payroll calculation engine — Phase 2.
//
// Hybrid statutory model: EPF / SOCSO / EIS are auto-calculated here; PCB is keyed
// manually. Rates are current LCM policy hardcoded for now; Phase 3 moves them into
// admin-editable rate tables. Verified against the TAN EE YAN (2025) reference sheet.
//
// NOTE on exactness: EPF matches KWSP's contribution schedule via the RM20 wage-band
// + round-up method.
//
// SOCSO, EIS and SKBBK come from PERKESO's own contribution schedule when it is
// loaded for the year (payroll_contribution_bands, migration 135). Those figures
// derive from the band's MIDPOINT rather than the wage, which is what PERKESO's
// statement is built from, so a filed summary reconciles against theirs line by
// line.
//
// The straight-percentage method below is the fallback, used when no band covers
// the wage — in practice only below the bottom of the schedule. It is within a
// few sen of the published figures but not identical, and the two are never
// mixed within one payslip: a wage either finds a band or it does not.

import type { AdjustmentCategory } from "@/lib/types";
import { isLeavingStatus } from "@/lib/payroll/employment";

export type { AdjustmentCategory };

// Editable statutory rate config (from payroll_statutory_rates; fractions, 0.11 = 11%).
export interface RateConfig {
  epf_ee_under60: number; epf_er_under60: number;
  epf_ee_over60: number; epf_er_over60: number;
  /** Employer rate past retirement age WITHOUT LCM's top-up. Null: no distinction kept. */
  epf_er_over60_statutory?: number | null;
  epf_ee_orang_asli: number; epf_er_orang_asli: number;
  socso_ee: number; socso_er: number; socso_er_over60: number; socso_ceiling: number;
  eis_rate: number; eis_ceiling: number;
  // SKBBK (Lindung 24) — employee side only, so there is no employer twin here.
  skbbk_ee: number; skbbk_ceiling: number;
  /**
   * First month of the year SKBBK applies. 1 means the whole year.
   *
   * The rate table is keyed by year and this scheme began in June 2026, so
   * without this the rate would reach back to January and deduct five months
   * that were never taken. See migration 133.
   */
  skbbk_from_month?: number;
  /**
   * The last month of the year in which SKBBK is compulsory for everybody,
   * opt-out or not. Undefined means an opt-out is honoured all year.
   *
   * The scheme opened in June 2026 with everyone enrolled, and leaving it
   * takes effect from a later month rather than unwinding the ones already
   * deducted, remitted and filed. Without this, ticking "opted out" emptied
   * June as well and the sheet no longer matched the PERKESO return.
   *
   * Counts from the scheme's start, never before it: see `skbbk_from_month`.
   */
  skbbk_mandatory_to_month?: number;
  /**
   * EPF for a foreign national who has elected to contribute.
   *
   * The employee pays a rate like anybody else; the employer pays a FLAT SUM
   * IN RINGGIT per month, which is the only employer contribution in this
   * payroll that is not a percentage of the wage. Without the election
   * neither side pays at all — a foreign employee is not a member by default.
   *
   * Set from the rate table and editable there. Nothing derives them.
   */
  epf_ee_foreigner?: number;
  epf_ee_foreigner_over60?: number;
  epf_er_foreigner_flat?: number;
  /**
   * The age at which EPF stops accepting contributions altogether.
   *
   * Distinct from 60. At 60 an employee may keep contributing or step out,
   * and the employer pays either way. At this age neither side may pay in,
   * so there is nothing to opt into and nothing for the employer to match.
   */
  epf_ceases_age?: number;
  /**
   * The age at which EPF steps down to the nominal rates — nil from the
   * employee, the employer's 4% and LCM's three.
   *
   * Two of them, because LCM's own contribution follows retirement and a
   * pastor does not retire when a member of staff does. The church pays the
   * full 11% and 16% for anybody who has not reached their own retirement
   * age: 70 for a pastor, 60 for everybody else. SOCSO and EIS are NOT
   * affected — those are PERKESO's schedules and they step at 60 for
   * everyone, pastor or not, which is why they read `60` directly and do not
   * come through here.
   *
   * Like `epf_ceases_age` these are ages rather than rates, so they are not
   * on the editable rate table; change them here.
   */
  epf_step_down_age?: number;
  /**
   * The later age, for a ministry role. Which categories count as ministry
   * is `MINISTRY_CATEGORIES` below — a parish worker retires at 70 like a
   * pastor, so it is not the pastors' age alone.
   */
  epf_step_down_age_ministry?: number;
  /**
   * The wage at which EPF's Third Schedule changes shape.
   *
   * At or below it the table steps in RM20 and the employer's statutory
   * share is 13%. Above it the steps are RM100 and the statutory share is
   * 12%. LCM pays three points above statutory, so its own employer rate
   * steps down with it — 16% to 15% — while the employee's 11% does not
   * move. Getting the step wrong is worth tens of ringgit a month to the
   * handful of people it reaches.
   */
  epf_wage_threshold?: number;
  /** Employer rate above the threshold: statutory 12% plus LCM's three. */
  epf_er_under60_over_threshold?: number;
  /**
   * Orang Asli employer rate above the threshold: plain statutory 12%.
   *
   * Their rate below the threshold is the bare statutory 13% rather than
   * 16%, so the three points are not added here either. Nobody on the
   * current payroll earns above the threshold, so unlike every other rate
   * here this one has never been checked against a real payslip.
   */
  epf_er_orang_asli_over_threshold?: number;
}

// Current LCM defaults — used when no year row is loaded.
export const DEFAULT_RATES: RateConfig = {
  epf_ee_under60: 0.11, epf_er_under60: 0.16,
  epf_ee_over60: 0.0, epf_er_over60: 0.07,
  // The statutory part of that 0.07; LCM adds the other three points.
  epf_er_over60_statutory: 0.04,
  epf_ee_orang_asli: 0.11, epf_er_orang_asli: 0.13,
  socso_ee: 0.005, socso_er: 0.0175, socso_er_over60: 0.0125, socso_ceiling: 6000,
  eis_rate: 0.002, eis_ceiling: 6000,
  // Zero until Finance enters the PERKESO figure. A blank deducts nothing and
  // is visibly unset; a guessed rate would quietly take the wrong amount from
  // every salary, which is the worse failure by far.
  skbbk_ee: 0, skbbk_ceiling: 6000, skbbk_from_month: 1,
  epf_ee_foreigner: 0.11, epf_ee_foreigner_over60: 0.055, epf_er_foreigner_flat: 5,
  epf_ceases_age: 75,
  epf_step_down_age: 60, epf_step_down_age_ministry: 70,
  epf_wage_threshold: 5000,
  epf_er_under60_over_threshold: 0.15,
  epf_er_orang_asli_over_threshold: 0.12,
};

export interface CalcAdjustment {
  category: AdjustmentCategory;
  /** Signed. Always means "add this to the named figure" — see migration 131. */
  amount: number;
  reason?: string;
}

/** What the adjustments come to, per figure. Absent categories are simply 0. */
function sumAdjustments(adj: CalcAdjustment[]): Record<AdjustmentCategory, number> {
  const out = {
    GROSS: 0, PCB: 0, EPF_EE: 0, EPF_ER: 0, SOCSO_EE: 0, SOCSO_ER: 0,
    SKBBK: 0, EIS_EE: 0, EIS_ER: 0, NET: 0,
  } as Record<AdjustmentCategory, number>;
  for (const a of adj) out[a.category] = round2(out[a.category] + Number(a.amount || 0));
  return out;
}

/**
 * One row of PERKESO's contribution schedule. See migration 135.
 *
 * The band is read as PERKESO writes it — "melebihi wage_from tetapi tidak
 * melebihi wage_to" — so it is exclusive at the bottom and inclusive at the top.
 * A salary of exactly 4,200 belongs to the band below the one starting there.
 */
export interface ContributionBand {
  wage_from: number;
  wage_to: number | null;   // null on the open top band, which is the ceiling
  socso_ee: number;
  socso_er: number;
  socso_er_over60: number;
  skbbk: number;
  eis: number;
}

/**
 * The band a wage falls in, or null if the schedule does not cover it.
 *
 * Null is the important case: it is what makes a partly-loaded schedule fall
 * back to the percentage method for everybody rather than apply the table to
 * some wages and the formula to others. Two methods running side by side would
 * be far harder to explain than one that is merely approximate.
 */
export function findBand(bands: ContributionBand[] | undefined, gross: number): ContributionBand | null {
  if (!bands?.length) return null;
  return bands.find(b =>
    gross > b.wage_from && (b.wage_to === null || gross <= b.wage_to)) ?? null;
}

export interface StatPortion {
  ee: number;
  er: number;
  total: number;
}

export interface CalcInput {
  gross: number;
  age: number;                 // age in the month being computed
  /**
   * Age for PERKESO's age-60 boundary only -- `perkesoAgeAt`, which is the
   * age they were LAST month. Omitted, it falls back to `age`, which is the
   * older convention and one month early; every caller that has a date of
   * birth passes it, and tests/age-boundary.test.ts checks that they do.
   *
   * EPF deliberately does NOT read this. The two schemes part company here:
   * see the note on `perkesoAgeAt`.
   */
  perkesoAge?: number;
  /**
   * The directory category — `people.category`, reached through
   * `payroll_employees.person_id`. Sets the EPF retirement age and nothing
   * else here.
   *
   * It has to be the directory's, not the payroll's own flags. `is_pastor`
   * puts parish workers in with the office staff, and they retire at 70 like
   * the pastors; `is_staff` separates neither; `posting_type` and
   * `designation` track nothing at all — all three categories appear under
   * CHURCH, OFFICE and OTHER, and `designation` is free text holding nine
   * spellings of "pastor".
   *
   * Required rather than optional on purpose: left to default, somebody added
   * to a new call site would quietly be treated as HQ staff and have their
   * contribution stopped ten years early.
   */
  payrollCategory: string | null;
  /**
   * Engaged on a retired pastor's contract — migration 304.
   *
   * Read as "this person has retired", whatever their birthday says, so the
   * nominal rates apply and the standing election to keep contributing still
   * overrides it. Distinct from the employment type, which says only that
   * the engagement is a contract: a pastor still serving can be on one too,
   * and the old rule's mistake was treating the two as the same thing.
   */
  epfRetireeContract?: boolean;
  isOrangAsli: boolean;
  voluntaryEpf: number;        // fixed RM, added to employee EPF
  manualPcb: number;           // keyed by Finance
  eplDeduction: number;        // monthly loan installment
  // Directed by PTPTN and remitted to them. A deduction like EPF or SOCSO in
  // handling, but owed by the employee to a third party rather than to LCM,
  // which is why it is its own figure and not an EPL instalment.
  ptptnDeduction?: number;
  is13thMonth: boolean;        // 13th month: EPF + PCB only, no SOCSO/EIS
  skbbkOptedOut?: boolean;     // opted out of SKBBK (Lindung 24) — then nothing is deducted
  /**
   * Neither a Malaysian citizen nor a permanent resident.
   *
   * EIS (Act 800) covers citizens and PRs, so a foreign national is outside
   * the scheme and nothing is contributed either side. A permanent resident
   * is not a foreigner here.
   *
   * Governs EIS alone. SOCSO has covered foreign workers since January 2019
   * on an employment-injury basis, and EPF is an election they may make, but
   * both of those are decisions LCM takes with PERKESO and KWSP rather than
   * consequences of nationality — so neither is touched by this.
   */
  isForeigner?: boolean;
  /**
   * A foreign national who has elected to contribute to EPF.
   *
   * Read only alongside `isForeigner`. A foreign employee is not an EPF
   * member by default, so without this neither side contributes; with it the
   * employee pays a rate and the employer a flat monthly sum.
   */
  epfForeignerElected?: boolean;
  /**
   * Outside EIS, without any of the other consequences of nationality.
   *
   * `isForeigner` stops EIS, but it also stops EPF -- a foreign national is
   * not a member of the scheme by default -- and drops SOCSO to employment
   * injury only. Two of our pastors are foreign nationals whom LCM pays full
   * EPF as a matter of church policy, so reaching for that flag to stop
   * RM 75 of EIS would have taken RM 6,000 a year of employer EPF with it.
   *
   * This stops EIS and nothing else. It was being done with twelve keyed
   * adjustments a year until 2027 charged the EIS again, because the
   * corrections were for 2026 and nothing carried them forward. A fact about
   * a person belongs on the person.
   */
  eisExempt?: boolean;
  /**
   * This engagement carries the statutory employer EPF only, not LCM's 3%.
   *
   * Past retirement age the employer rate is 7% -- the 4% the statute asks
   * for and 3% LCM adds of its own accord -- and every one of the eleven
   * people past that age receives it. One engagement appears to carry only
   * the statutory part, and until migration 325 there was no way to say so:
   * it was thirteen keyed adjustments for a single year, reason
   * "Employer 4%", which is why the next year reverted to 7%.
   *
   * Read only where the person is already past retirement age, or on a
   * retiree's contract. Below that the rate is the rate and this does
   * nothing. It does not touch the employee's own contribution, which past
   * retirement is nil in any case, nor SOCSO, EIS or SKBBK.
   */
  epfEmployerStatutoryOnly?: boolean;
  /**
   * An employee aged 60 or over who has chosen to keep contributing to EPF.
   *
   * Past 60 the employee's own contribution becomes a choice. Step out and
   * only the employer pays, at the over-60 rate — which is what this
   * calculation assumed of everyone, because there was no way to say
   * otherwise. Stay in and both sides carry on at the ordinary rate, the
   * employee's 11% and the employer's 16%; no separate rate exists for a
   * contributing over-60, and inventing one would put a figure on a payslip
   * that no schedule backs.
   *
   * Anything paid ON TOP of that is voluntaryEpf, a flat sum, not a rate.
   */
  epfOver60Contributing?: boolean;
  /**
   * Unpaid leave taken in this month.
   *
   * Deducted AFTER the statutory figures, not before — EPF, SOCSO and EIS are
   * worked out on the full agreed wage and the unpaid days come off take-home
   * alone. That is the General Manager's instruction of November 2026, and it
   * is a choice rather than an oversight: the other reading, where the wage
   * actually payable carries the contributions, is the one this file uses for
   * somebody who joins mid-month (see `monthFraction`). The two now differ on
   * purpose, so a payslip showing full EPF against a short wage is right.
   *
   * A day is worth the month's pay divided by the month's calendar days — the
   * Employment Act's basis for an incomplete month, and the same divisor
   * `monthDays` uses, so February is over 28 and nobody is deducted a 30th of
   * their salary for a day they were not there.
   */
  unpaidLeave?: { days: number; daysInMonth: number };
  /**
   * The month being computed, 1-13. Only SKBBK reads it, to honour a scheme
   * that starts part-way through the year. Optional: a caller that does not
   * pass it gets the rate applied to every month, which is the right answer
   * for any year the scheme ran throughout.
   */
  month?: number;
  rates?: RateConfig;          // editable statutory config; defaults to current rates
  /**
   * Money on top of, or off, the salary — one column each on the sheet.
   *
   * `inGross` decides whether it is salary or not, and that is the whole of
   * the difference. Left false (the default, and what every item keyed before
   * migration 280 means) it is applied after the statutory formulas: COLA is
   * the case these were built for, and COLA is deliberately outside EPF,
   * SOCSO and PCB. Set true it moves the gross BEFORE the contributions are
   * worked out, so every statutory figure follows it — which is what back
   * pay, a salary difference or an arrears payment actually is.
   *
   * `inThirteenth` is a second and separate question: does this item earn a
   * thirteenth payment at the end of the year? Being part of the gross does
   * not answer it. A secondment allowance is in the gross and is not paid a
   * thirteenth time; so is a cost-of-living allowance, which pays for the
   * months it is lived through. A salary difference is wages owed for an
   * earlier period, and a thirteenth of the wage it corrects is part of what
   * was owed. Default false, so nothing joins a bonus by accident.
   */
  customItems?: Array<{
    label?: string;
    type: "allowance" | "deduction";
    amount: number;
    inGross?: boolean;
    inThirteenth?: boolean;
  }>;
  /**
   * Corrections landing in this month.
   *
   * Applied AFTER the statutory formulas, never fed back into them. An
   * adjustment exists precisely because the formula produced the wrong answer,
   * so recomputing from an adjusted figure would re-derive the error it was
   * written to fix — and a GROSS correction that quietly moved EPF, SOCSO and
   * EIS as well would make the one number Finance typed into four they did not.
   * Anything that should move alongside it is its own adjustment, named.
   */
  adjustments?: CalcAdjustment[];
  /**
   * PERKESO's schedule for the year.
   *
   * When a band covers this wage, SOCSO / EIS / SKBBK come from it rather than
   * from a percentage — that is what the filed figures have to match, since
   * PERKESO's own statement is built from the same table. Absent or not
   * covering the wage, the percentage method applies exactly as before.
   */
  bands?: ContributionBand[];
}

export interface CalcLine {
  gross: number;
  pcb: number;
  epf: StatPortion;
  eis: StatPortion;
  socso: StatPortion;
  /**
   * SKBBK (Lindung 24), the employee's alone.
   *
   * Kept out of totalContrib on purpose. That figure means "EPF + EIS + SOCSO"
   * everywhere it is displayed and filed, and folding a fourth scheme into it
   * would overstate SOCSO in the year-end returns. It is subtracted from net
   * in its own right instead.
   */
  skbbk: number;
  totalContrib: StatPortion;   // EPF + EIS + SOCSO, per side
  eplDeduction: number;
  ptptnDeduction: number;
  /** Unpaid leave: the days taken, and what they come to. Both, so a payslip
      can show the working rather than an unexplained deduction. */
  unpaidLeave: { days: number; amount: number; dayRate: number };
  net: number;                 // gross − pcb − employee contributions − SKBBK − EPL − PTPTN − unpaid leave ± custom items
  totalLcmPayment: number;     // gross + employer contributions + custom allowances
  customAllowances: number;
  customDeductions: number;
  /** Every item, with the flags, so a sheet can say which are already in the
      gross and which of those also earn a thirteenth payment. Both are kept
      on a finalised run, so a reprinted payslip reads them rather than the
      item rows, which may have moved on since. */
  customItems: Array<{
    label: string; type: "allowance" | "deduction"; amount: number;
    inGross: boolean; inThirteenth: boolean;
  }>;
  /** What the in-gross items moved the gross by: allowances up, deductions down. */
  customInGross: number;
  /** What was applied, kept so a payslip can itemise it rather than just differ. */
  adjustments: CalcAdjustment[];
  /** The net-only adjustment, separated because it belongs to no scheme. */
  netAdjustment: number;
  /** Whether anything was adjusted at all — cheaper than re-summing at each call site. */
  hasAdjustments: boolean;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** An employee/employer pair with its total, rounded once. */
function portion(ee: number, er: number): StatPortion {
  return { ee: round2(ee), er: round2(er), total: round2(ee + er) };
}

// EPF rate tiers (employee %, employer %), from the editable rate config.
export interface EpfRates {
  ee: number;
  er: number;
  /**
   * A flat monthly sum in ringgit in place of the employer rate.
   *
   * Only a contributing foreign national has one. Present, it is the whole
   * employer contribution and `er` is not consulted — the wage does not enter
   * into it, which is the one case in this payroll where that is true.
   */
  erFlat?: number;
}

/**
 * The directory categories that retire at the later age.
 *
 * A pastor retires at 70 and so does a parish worker, who may take it at 60
 * if they choose — and taking it means leaving, not drawing a smaller
 * contribution, so there is nothing here to express the choice. HQ staff
 * retire at 60. A category not named here takes the earlier age.
 */
export const MINISTRY_CATEGORIES: ReadonlySet<string> = new Set(["PASTOR", "PARISH_WORKER"]);

/** The age EPF steps down at for somebody in this directory category. */
export function epfRetirementAge(
  payrollCategory: string | null,
  rates: RateConfig = DEFAULT_RATES,
): number {
  return MINISTRY_CATEGORIES.has(payrollCategory ?? "")
    ? rates.epf_step_down_age_ministry ?? 70
    : rates.epf_step_down_age ?? 60;
}

export function resolveEpfRates(
  input: {
    gross: number; age: number; isOrangAsli: boolean;
    payrollCategory: string | null; epfRetireeContract?: boolean;
    epfOver60Contributing?: boolean; isForeigner?: boolean; epfForeignerElected?: boolean;
    epfEmployerStatutoryOnly?: boolean;
  },
  rates: RateConfig = DEFAULT_RATES,
): EpfRates {
  // Past the ceasing age the scheme is closed to both sides, whatever else
  // is true of the person. Checked first for that reason: an Orang Asli rate
  // or a standing choice to contribute cannot reopen it.
  if (input.age >= (rates.epf_ceases_age ?? 75)) return { ee: 0, er: 0 };

  // "Exceeding", as the schedule words it — a wage of exactly the threshold
  // is still in the lower table.
  const aboveThreshold = input.gross > (rates.epf_wage_threshold ?? 5000);

  // A foreign national is not an EPF member by default, so this is settled
  // before any of the ordinary rates are reached — none of them apply to
  // somebody the scheme does not cover.
  if (input.isForeigner) {
    if (!input.epfForeignerElected) return { ee: 0, er: 0, erFlat: 0 };
    // Stepping out at 60 works the same way it does for a citizen: the
    // employee stops and the employer does not, which is why the flat sum
    // stands either way.
    const contributing = input.age < 60 || input.epfOver60Contributing === true;
    const eeRate = input.age >= 60
      ? rates.epf_ee_foreigner_over60 ?? 0
      : rates.epf_ee_foreigner ?? 0;
    return {
      ee: contributing ? eeRate : 0,
      er: 0,
      erFlat: rates.epf_er_foreigner_flat ?? 0,
    };
  }

  if (input.isOrangAsli) {
    return {
      ee: rates.epf_ee_orang_asli,
      er: aboveThreshold
        ? rates.epf_er_orang_asli_over_threshold ?? rates.epf_er_orang_asli
        : rates.epf_er_orang_asli,
    };
  }
  // The step down to the nominal rates follows RETIREMENT, not 60, and not
  // the shape of the contract.
  //
  // It used to follow the contract: the test was `employmentType ===
  // "PERMANENT" && stillContributing`, which sent everybody on a contract to
  // the nominal tier whatever their age. A 59-year-old on a contract had no
  // EPF deducted at all while their SOCSO was charged at the full under-60
  // rate — two rules reading one date of birth and disagreeing, because only
  // one of them was looking at it.
  //
  // What it follows now is LCM's policy: the church pays the full 11% and 16%
  // for anybody who has not reached their own retirement age, and a ministry
  // role — pastor or parish worker — retires at 70 where a member of HQ
  // staff retires at 60. Past that age the
  // employee half stops and the employer pays the nominal 4% + 3%, unless the
  // person has elected to keep contributing.
  //
  // SOCSO and EIS do NOT move with this. They are PERKESO's schedules, they
  // step at 60 for everybody, and a pastor of 65 is therefore contributing to
  // EPF at the full rate while paying no SOCSO and no EIS. That is the
  // intended answer, not a disagreement between two rules.
  const retirementAge = epfRetirementAge(input.payrollCategory, rates);
  // Retirement is a fact about the engagement, not only about the birthday.
  // LCM re-engages pastors who have retired, on a retired pastor's terms, and
  // the nominal rates are the point of that arrangement.
  const retired = input.epfRetireeContract === true || input.age >= retirementAge;
  // The election can only ever turn a contribution ON. Before retirement
  // there is nothing to elect: the rate is the rate.
  const stillContributing = !retired || input.epfOver60Contributing === true;
  if (stillContributing) {
    return {
      ee: rates.epf_ee_under60,
      er: aboveThreshold
        ? rates.epf_er_under60_over_threshold ?? rates.epf_er_under60
        : rates.epf_er_under60,
    };
  }
  // Retired, and not contributing. The nominal employer rate is 4% statutory
  // plus LCM's three either side of the threshold, so it does not step.
  //
  // Unless the engagement carries only the statutory part. The fallback is
  // the full rate deliberately: a schedule that does not distinguish the two
  // must not be read as a reason to withhold the top-up from somebody.
  const erRetired = input.epfEmployerStatutoryOnly
    ? rates.epf_er_over60_statutory ?? rates.epf_er_over60
    : rates.epf_er_over60;
  return { ee: rates.epf_ee_over60, er: erRetired };
}

// Annual increment effective month: joined before July → effective Jan; after July → effective July.
// A per-employee override (1 or 7) takes precedence for T&C-carved exceptions.
export function incrementEffectiveMonth(dateCommenced: string | null, override?: number | null): number {
  if (override === 1 || override === 7) return override;
  if (!dateCommenced) return 1;
  const joinMonth = new Date(dateCommenced).getMonth() + 1; // 1-based
  return joinMonth < 7 ? 1 : 7;
}

/**
 * When the current increment starts being paid, as an absolute month.
 *
 * An increment belongs to a twelve-month period, and the period is the thing
 * that decides when it is paid. Somebody taken on between July and December
 * has periods running July to June, so the increment granted for July 2026 to
 * June 2027 is payable in every one of those twelve months — including the
 * January to June at the far end of it.
 *
 * That is what the first version of this got wrong. It asked only "is this
 * month before the cycle month", which is the right question inside the year
 * an increment was granted and the wrong one afterwards: come January the same
 * increment was withheld a second time, and a pastor who had been paid it
 * since July lost RM100 a month for six months, every year, forever.
 *
 * So the period is found from the salary row's own effective date — the row
 * carrying the increment names the period it belongs to — and the increment is
 * paid from the start of that period onwards.
 *
 * Returns null where the row has no effective date, and the caller then falls
 * back to the older reading rather than guessing a period.
 */
export function incrementPaidFrom(
  effectiveFrom: string | null | undefined,
  dateCommenced: string | null,
  incrementMonthOverride?: number | null,
): { year: number; month: number } | null {
  if (!effectiveFrom) return null;
  const d = new Date(effectiveFrom);
  if (Number.isNaN(d.getTime())) return null;
  const eff = incrementEffectiveMonth(dateCommenced, incrementMonthOverride);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  // The period containing the effective date. On a January cycle that is the
  // calendar year; on a July cycle it began in July of this year or last.
  return { year: month >= eff ? year : year - 1, month: eff };
}

/**
 * The increment year the award on a salary row belongs to.
 *
 * Not the year the row was keyed, and not the year being looked at: the
 * twelve-month period the award was made for. A row effective 17 November
 * 2026 on a January cycle belongs to 2026; the same row on a July cycle
 * belongs to the period that opened in July 2026, which is also 2026.
 *
 * Null where the row has no effective date, and then nothing can be said
 * about which year it belongs to and callers leave their behaviour alone.
 */
export function incrementAwardYear(
  effectiveFrom: string | null | undefined,
  dateCommenced: string | null,
  incrementMonthOverride?: number | null,
): number | null {
  return incrementPaidFrom(effectiveFrom, dateCommenced, incrementMonthOverride)?.year ?? null;
}

/** Is `(year, month)` at or after the month an increment starts being paid? */
function atOrAfter(year: number, month: number, from: { year: number; month: number }): boolean {
  return year > from.year || (year === from.year && month >= from.month);
}

// Agreed salary components that build up the gross.
export interface SalaryComponents {
  base_salary: number;
  stm_allowance: number;
  experience_bonus: number;
  family_allowance: number;
  increment_carried: number;
  increment_current: number;
}

/**
 * The first year the corrected thirteenth-month rules apply.
 *
 * Two things changed together in December 2026: a thirteenth month became a
 * thirteenth payment of the salary somebody is actually on, rather than one
 * averaged over the months served, and the tax a bonus carries started being
 * computed instead of left to whatever had been keyed by hand.
 *
 * Both are corrections. Neither reaches 2026, by the church's decision, and
 * the reason is timing rather than doubt: December 2026's payroll was being
 * finalised when they were found. Moving about thirty-five people's bonus and
 * withholding RM 9,827.50 of newly computed tax from twenty-seven of them, in
 * a run already in flight, is not a correction anybody asked for -- it is a
 * surprise in a month's pay. The 2026 book pays what it was always going to
 * pay, including the six thirteenth-month PCB figures Finance keyed by hand.
 *
 * So this is a boundary, not a flag to be tidied away later. The base rule,
 * the tax on the bonus and the payslip's own wording all read it, and a sheet
 * for a past year goes on showing what that year was paid.
 *
 * It lives here because calc is the bottom of this stack -- thirteenth-month
 * reads calc, so the constant cannot live there without a cycle.
 */
/**
 * The first year a thirteenth month is paid at the rate of the last month
 * served, rather than averaged over the months served.
 *
 * 2026, by the church's decision on 14 December 2026. It was held at 2027
 * for four days, on the reasoning that December's payroll was in flight and
 * a figure moving under a run in progress is a surprise rather than a
 * correction. Finance then read the 2026 sheet and said the averaged figures
 * were wrong -- a bonus is a thirteenth payment of the salary somebody is
 * ON. No run has ever been finalised, for any year, so there was no payment
 * to protect: the thing the gate was guarding never existed.
 *
 * Averaging stands for 2025 and earlier, which is what those years' sheets
 * would have shown.
 */
export const THIRTEENTH_BASE_FROM_YEAR = 2026;

/**
 * The first year the tax a bonus carries is computed rather than keyed.
 *
 * Still 2027, and deliberately not moved with the rule above. The two were
 * one constant until the base rule came forward; they are separate because
 * Finance decided them separately. Paying somebody the right bonus is a
 * correction they asked for. Withholding RM 9,827.50 of newly computed tax
 * from twenty-seven people, in a December already being closed, is not --
 * so 2026 withholds what was keyed against the month and nothing else.
 */
export const BONUS_PCB_FROM_YEAR = 2027;

// Full gross = base + carried increment + current increment + experience + family + STM.
export function fullGross(s: SalaryComponents): number {
  return Number(s.base_salary) + Number(s.increment_carried) + Number(s.increment_current)
    + Number(s.experience_bonus) + Number(s.family_allowance) + Number(s.stm_allowance);
}

/**
 * The figure a 13th month is paid on.
 *
 * The whole monthly gross, less the STM allowance.
 *
 * A 13th month is a thirteenth payment of the wage. The STM allowance is not
 * wage: it is a secondment allowance, paid because the person holds a post at
 * STM alongside a pastoral role in LCM. It pays for the secondment while the
 * secondment lasts, so it does not earn a thirteenth of itself at year end.
 * Including it paid a whole extra month of secondment allowance as bonus,
 * every year, to everybody who had one.
 *
 * It stays in the gross in all twelve ordinary months, so the statutory bases
 * (EPF, SOCSO, EIS, PCB) are unchanged. Only the bonus base moves.
 *
 * The family allowance is deliberately still in. It was not asked about, 16
 * people have one, and dropping it would be guessing with their bonus.
 *
 * One function because four places need the answer: the sheet, the run, the
 * itemisation a payslip prints, and the breakdown under the statement.
 */
export function thirteenthMonthBase(s: SalaryComponents): number {
  return round2(fullGross(s) - Number(s.stm_allowance));
}

/**
 * The custom items that join a 13th month, at the amounts it pays them.
 *
 * Two jobs, in one function because the sheet and the payroll run must agree
 * about a figure somebody is paid: pick the items that earn a thirteenth
 * payment, and scale them by the fraction of the bonus being paid. A joiner
 * part-way through the year gets a fraction of the wage, and an item that is
 * part of that wage is a fraction of it too.
 *
 * `items` is December's items — the bonus is paid on December's salary, so it
 * is paid on December's standing items. An item that stops in December
 * therefore leaves the bonus of its own accord the following year, which is
 * the whole of why no end date needs managing twice.
 */
export function thirteenthMonthItems<
  T extends { amount: number; inGross?: boolean; inThirteenth?: boolean },
>(items: readonly T[], fraction: number): T[] {
  return items
    .filter(i => i.inGross && i.inThirteenth && Number(i.amount) > 0)
    .map(i => ({ ...i, amount: round2(Number(i.amount) * fraction) }))
    .filter(i => i.amount > 0);
}

// Gross for a given month, applying increment timing (current-year increment only
// from its effective month). The 13th month always uses the full gross.
export function grossForMonth(
  s: SalaryComponents,
  dateCommenced: string | null,
  month: number,
  is13th: boolean,
  incrementMonthOverride?: number | null,
  /** Optional. Absent means a whole month, which is what it was before this. */
  days?: MonthDays | null,
  /**
   * The year being computed, and the salary row's effective date.
   *
   * Together they say which increment period this month falls in. Absent, the
   * older reading applies — the increment is withheld before the cycle month
   * of every year — which is right within the year an increment was granted
   * and wrong after it. Every caller inside the app passes them.
   */
  period?: { year: number; effectiveFrom: string | null } | null,
): number {
  const full = fullGross(s);
  // A 13th month is a payment, not a month worked, so it is never pro-rated —
  // and it is paid on the wage without the STM allowance, which is a
  // secondment allowance rather than wage. See thirteenthMonthBase.
  if (is13th) return thirteenthMonthBase(s);
  const eff = incrementEffectiveMonth(dateCommenced, incrementMonthOverride);
  const paidFrom = period
    ? incrementPaidFrom(period.effectiveFrom, dateCommenced, incrementMonthOverride)
    : null;
  const hasIncrement = paidFrom
    ? atOrAfter(period!.year, month, paidFrom)
    : month >= eff;
  const earned = hasIncrement ? full : full - Number(s.increment_current);
  return round2(earned * monthFraction(days));
}

/**
 * How much of a month somebody was actually employed for.
 *
 * Calendar days of that particular month, which is the basis the Employment
 * Act uses for an incomplete month — monthly wages, divided by the days in
 * the month, times the days eligible. Not 26 working days, and not a flat
 * 30: February pays a full month at 28 days, and joining on the 1st of any
 * month is a full month whatever its length.
 *
 * Returns the whole month when nothing interrupts it, so the ordinary case
 * costs nothing and reads as untouched.
 */
export interface MonthDays {
  daysInMonth: number;
  daysPaid: number;
  /** Why it is short. Null when the whole month is paid. */
  reason: "joined" | "left" | "joined and left" | null;
}

function dayIfInMonth(iso: string | null, year: number, month: number): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== year || d.getMonth() + 1 !== month) return null;
  return d.getDate();
}

export function monthDays(
  dateCommenced: string | null,
  resignedDate: string | null,
  year: number,
  month: number,
): MonthDays {
  const daysInMonth = new Date(year, month, 0).getDate();
  const whole: MonthDays = { daysInMonth, daysPaid: daysInMonth, reason: null };

  // Employed for none of it: started after this month, or left before it.
  const start = dateCommenced ? new Date(dateCommenced) : null;
  const end = resignedDate ? new Date(resignedDate) : null;
  const monthStart = new Date(year, month - 1, 1);
  const monthEnd = new Date(year, month, 0);
  if (start && !Number.isNaN(start.getTime()) && start > monthEnd) {
    return { daysInMonth, daysPaid: 0, reason: "joined" };
  }
  if (end && !Number.isNaN(end.getTime()) && end < monthStart) {
    return { daysInMonth, daysPaid: 0, reason: "left" };
  }

  const from = dayIfInMonth(dateCommenced, year, month);
  const to = dayIfInMonth(resignedDate, year, month);
  if (from === null && to === null) return whole;

  const firstDay = from ?? 1;
  // The day they leave is worked, so it counts.
  const lastDay = to ?? daysInMonth;
  const daysPaid = Math.max(0, lastDay - firstDay + 1);
  const reason: MonthDays["reason"] =
    from !== null && to !== null ? "joined and left" : from !== null ? "joined" : "left";
  return { daysInMonth, daysPaid, reason };
}

/**
 * Is this person owed pay for the month a run is paying?
 *
 * The run used to ask only whether they were ACTIVE, and that dropped a
 * leaver's final month on the floor. Somebody who left on the 15th is owed
 * half of it — `monthDays` above exists to work out exactly that, and takes a
 * resignation date for no other reason — but the moment the record read
 * RESIGNED they fell out of the run before the question was ever asked. The
 * pay did not come out short; the person simply was not there, and a run that
 * silently omits somebody looks identical to one that paid everybody.
 *
 * So the leaving date decides it rather than the status, with two exceptions.
 *
 * No leaving date is not a claim that they are still here. It is the absence
 * of one, and paying a wage on the strength of a date nobody recorded is the
 * worse mistake of the two — so that one stays out.
 *
 * And the 13th month belongs to the year rather than to a month of it, so
 * somebody who left in April is still in its population. How much of a bonus
 * that earns them is `thirteenthMonthFor`'s question, not this one.
 */
/**
 * A month with no wages at all, as the schemes see it.
 *
 * Exported because the statutory audit has to ask the same question. It fed
 * the unpaid days into the engine, then checked what came back against a
 * schedule applied to the headline gross -- so four months of somebody's
 * full-month unpaid leave came back as sixteen contributions the payroll had
 * "missed", when stopping them is the documented rule. A verifier that does
 * not know the rule it is verifying reports the rule as the fault.
 */
export function isWholeMonthUnpaid(days: number, daysInMonth: number): boolean {
  return days > 0 && daysInMonth > 0 && days >= daysInMonth;
}

export function owedForRunMonth(
  emp: { status: string; date_commenced: string | null; resigned_date: string | null },
  year: number,
  /** 1-12, or 13 for the bonus. */
  month: number,
): boolean {
  if (emp.status === "ACTIVE") return true;
  // Resigned or retired -- the reason differs, the arithmetic does not. Left
  // reading RESIGNED alone, adding retirement to the dropdown would have
  // dropped a retiree out of every run the moment the status was keyed,
  // months before the date they were still being paid to.
  if (!isLeavingStatus(emp.status)) return false;
  if (!emp.resigned_date) return false;
  if (month === 13) return emp.resigned_date >= `${year}-01-01`;
  return monthDays(emp.date_commenced, emp.resigned_date, year, month).daysPaid > 0;
}

/** The fraction to apply, 1 when the whole month is paid. */
export function monthFraction(d?: MonthDays | null): number {
  if (!d || d.daysInMonth <= 0 || d.daysPaid >= d.daysInMonth) return 1;
  return d.daysPaid / d.daysInMonth;
}

/**
 * Which part of the gross a line belongs to.
 *
 * The payslip lists six named components; the yearly sheet has room for four
 * columns. Rather than a second rule deciding which is which — and drifting —
 * each component says what it is as it is built.
 */
// The two increments are kept apart, because they answer different
// questions: "carried" is everything awarded since the year they started,
// and "current" is this increment year's own award — the one that is
// withheld until its effective month and is what somebody asks about when
// their pay changes mid-year.
export type GrossBucket =
  | "basic" | "carried" | "current" | "experience" | "allowance" | "incomplete";

export interface EarningComponent {
  label: string;
  amount: number;
  /** Set by grossComponentsForMonth. Optional, so callers may build their own. */
  bucket?: GrossBucket;
}

/**
 * The same figure as grossForMonth, itemised.
 *
 * A payslip has to show what makes up the gross, and both payslips used to
 * build that list themselves from the salary record. That list included the
 * current year's increment whenever it was non-zero, while grossForMonth leaves
 * it out until its effective month — so for anyone who joined after July, the
 * earnings printed on a January payslip added up to more than the GROSS PAY
 * printed underneath them.
 *
 * Returning the breakdown from the same rule that computes the total is the
 * only version of this that stays fixed. The two cannot disagree, because
 * there is no longer a second copy of the rule to drift.
 */
export function grossComponentsForMonth(
  s: SalaryComponents,
  dateCommenced: string | null,
  month: number,
  is13th: boolean,
  incrementMonthOverride?: number | null,
  days?: MonthDays | null,
  /** As grossForMonth: which increment period this month falls in. */
  period?: { year: number; effectiveFrom: string | null } | null,
  /**
   * How much of a 13th month is being paid, for somebody who was not on the
   * payroll for the whole year — `thirteenthMonthFor(emp, year)`.
   *
   * Absent, or a fraction of 1, means the whole bonus and changes nothing.
   * Below 1 it adds the named line that accounts for the rest, the same way
   * an incomplete month does. Without it the components listed on a part-year
   * bonus payslip add up to a full month's wage while the GROSS PAY printed
   * under them is eight twelfths of it.
   */
  thirteenth?: { fraction: number; monthsInYear: number; base?: number } | null,
): EarningComponent[] {
  const eff = incrementEffectiveMonth(dateCommenced, incrementMonthOverride);
  const paidFrom = period
    ? incrementPaidFrom(period.effectiveFrom, dateCommenced, incrementMonthOverride)
    : null;
  // The 13th month is paid on the full gross, so the increment always counts.
  const incrementApplies = is13th
    || (paidFrom
      ? (period!.year > paidFrom.year
          || (period!.year === paidFrom.year && month >= paidFrom.month))
      : month >= eff);

  const out: EarningComponent[] = [
    // Always listed, even at zero: a payslip with no basic salary line reads as
    // though something failed to load.
    { label: "Basic Salary", amount: Number(s.base_salary), bucket: "basic" },
  ];
  const add = (label: string, amount: number, bucket: GrossBucket) => {
    if (amount > 0) out.push({ label, amount, bucket });
  };
  // An award stops being "this year's" once the year moves past it.
  //
  // The salary row holds one current increment and the years roll on without
  // it. Shown against 2027, a row carrying the award made for 2026 put that
  // 90 under a column headed "Increment 2027", with a tooltip calling it the
  // award for the 2027 increment year — a 2027 award nobody had made — while
  // the accumulated column beside it stayed 90 short. Both columns summed to
  // the right gross, so no figure was wrong and the explanation of the figure
  // was, for every one of the 54 people carrying a current increment on any
  // year after the one their salary row belongs to.
  //
  // So it moves buckets, and nothing else. Same amount, same gross, same
  // statutory contributions, same net — it is simply counted among what has
  // accumulated rather than announced as this year's news. Where there is no
  // period to compare against, nothing is known and nothing changes.
  // The period, not the calendar year. An award for July 2026 runs to June
  // 2027 and is still the current one throughout — calling it accumulated in
  // the January is the same mistake, made at the other end, that withheld it
  // from a pastor for six months a year. It becomes history when the next
  // period opens.
  const awardIsHistoric = !!paidFrom && !!period
    && atOrAfter(period.year, month, { year: paidFrom.year + 1, month: paidFrom.month });
  add("Increment (accumulated)",
      Number(s.increment_carried) + (awardIsHistoric ? Number(s.increment_current) : 0),
      "carried");
  if (!awardIsHistoric && incrementApplies) {
    add("Current year increment", Number(s.increment_current), "current");
  }
  add("Experience bonus", Number(s.experience_bonus), "experience");
  add("Family allowance", Number(s.family_allowance), "allowance");
  // Left off a 13th month, because a secondment allowance is not paid a
  // thirteenth time — see thirteenthMonthBase. Listed here it would make the
  // earnings add up to more than the GROSS PAY printed under them.
  if (!is13th) add("STM / Allowance", Number(s.stm_allowance), "allowance");

  // An incomplete month is shown as what was agreed, less a named deduction,
  // rather than by quietly shrinking every line above. The agreed salary is
  // what the person recognises; scaling each component would leave a payslip
  // where no figure matches their letter of appointment and nothing says why.
  const fraction = monthFraction(days);
  if (!is13th && fraction < 1 && days) {
    const full = out.reduce((t, c) => t + c.amount, 0);
    out.push({
      label: `Incomplete month (${days.daysPaid} of ${days.daysInMonth} days, ${days.reason})`,
      amount: round2(full * fraction) - round2(full),
      bucket: "incomplete",
    });
  }

  // From 2027 the bonus is paid at the rate of the last month served, which
  // for anybody still on the payroll is December — the same figures printed
  // above, so nothing is added and no line appears. It differs only for
  // somebody who left during the year whose salary then moved after they had
  // gone.
  //
  // For 2026 and earlier it is averaged over the months served, so a rise in
  // November earns two months of itself rather than twelve, and the line
  // appears for everybody whose salary moved.
  //
  // Either way one named line carries the difference, rather than every
  // figure above being quietly shrunk — and it says which rule it is under,
  // because somebody reading a 2026 payslip beside a 2027 one deserves to
  // know why the same words would have meant two different sums.
  if (is13th && thirteenth && thirteenth.base != null) {
    const full = round2(out.reduce((t, c) => t + c.amount, 0));
    const averaged = round2(thirteenth.base);
    if (averaged !== full) {
      const m = thirteenth.monthsInYear;
      const plural = m === 1 ? "" : "s";
      // No period means no year to test, which only a caller that skipped it
      // can produce; the current rule is the safer thing to name.
      const averagedRule = period != null && period.year < THIRTEENTH_BASE_FROM_YEAR;
      out.push({
        label: averagedRule
          ? `Averaged over the ${m} month${plural} served`
            + ` — the salary moved during the year`
          : `Paid at the rate of the last of the ${m} month${plural} served`,
        amount: round2(averaged - full),
        bucket: "incomplete",
      });
    }
  }

  // A part-year 13th month, said the same way and for the same reason. The
  // bonus is a fraction of a month's wage for somebody who was on the
  // payroll for part of the year — six months is the floor, see
  // lib/payroll/thirteenth-month — and the person reading the payslip
  // recognises their monthly salary, not eight twelfths of each line of it.
  // So the agreed figures stand and one named line accounts for the rest.
  //
  // Scaling every component would also leave the one question this payslip
  // raises unanswered: not "what is my basic", which they know, but "why is
  // my bonus smaller than my salary".
  if (is13th && thirteenth && thirteenth.fraction < 1) {
    const full = out.reduce((t, c) => t + c.amount, 0);
    const m = thirteenth.monthsInYear;
    out.push({
      label: `13th month pro-rated (${m} of 12 month${m === 1 ? "" : "s"} on the payroll)`,
      amount: round2(full * thirteenth.fraction) - round2(full),
      bucket: "incomplete",
    });
  }
  return out;
}

/** The five figures the gross is built from, in the order they are shown. */
export type GrossPartKey = "basic" | "carried" | "current" | "experience" | "allowances";
export const GROSS_PART_KEYS: readonly GrossPartKey[] =
  ["basic", "carried", "current", "experience", "allowances"] as const;

export interface GrossPartAsAt {
  key: GrossPartKey;
  /** What it stands at by the end of the year. */
  value: number;
  /**
   * The month it reached that figure, 1-12, or null where it never moved.
   *
   * Null is the ordinary case and reads as "this is what it has been all
   * year". A number is the month a revision or a new contract took effect,
   * and it is the only thing on a one-line summary that can say so.
   */
  changedIn: number | null;
}

/**
 * The gross as it stands at the end of the year, and when each part got there.
 *
 * The make-up used to print a row per span of months, which is accurate and
 * says the same five things over and over. This says them once, against the
 * figures in force, and marks the ones that moved with the month they moved
 * in — which is what somebody is asking when a revision or a new contract
 * changed their pay part-way through.
 *
 * Only the latest move is reported. A basic that went up in May and again in
 * November is shown at its November figure, dated November; the step in May is
 * in the table above, month by month, which is where a full history belongs.
 *
 * Months nobody was employed for are skipped rather than counted as zero, so
 * starting in March is not reported as a rise in March.
 */
export function grossPartsAsAt(parts: (GrossBreakdown | null | undefined)[]): GrossPartAsAt[] {
  const live = parts
    .map((g, i) => ({ month: i + 1, g }))
    .filter((x): x is { month: number; g: GrossBreakdown } => !!x.g && x.g.gross > 0);
  if (live.length === 0) return [];
  return GROSS_PART_KEYS.map(key => {
    const value = live[live.length - 1].g[key];
    // Back through the year while the figure is unchanged. Where that reaches
    // the first month they were employed, it never moved.
    let i = live.length - 1;
    while (i > 0 && live[i - 1].g[key] === value) i--;
    return { key, value, changedIn: i === 0 ? null : live[i].month };
  });
}

/** The gross in four figures, as the yearly sheet shows it. */
export interface GrossBreakdown {
  basic: number;
  experience: number;
  /** Increments awarded since the year they commenced. */
  carried: number;
  /** This increment year's own award, once it is in payment. */
  current: number;
  allowances: number;
  /** The four above, added up. Equal to grossForMonth for the same arguments. */
  gross: number;
}

/**
 * The same figure as grossForMonth, in the four parts a sheet has room for.
 *
 * Built from grossComponentsForMonth rather than from the salary record, so
 * the increment timing is decided once. A column that disagreed with the Gross
 * beside it would be worse than no column.
 *
 * The part-month line is folded into basic rather than given a column of its
 * own. The payslip shows the agreed figures and names the shortfall
 * underneath, because that is what somebody checks against their letter of
 * appointment; the sheet is a ledger of what was paid, and a row that does not
 * add up is not a ledger. So a month somebody joined on the 15th shows a basic
 * of half the agreed one, and the Unpaid column — which is a different thing,
 * being leave rather than service — is untouched.
 */
export function grossBreakdownForMonth(
  s: SalaryComponents,
  dateCommenced: string | null,
  month: number,
  is13th: boolean,
  incrementMonthOverride?: number | null,
  days?: MonthDays | null,
  period?: { year: number; effectiveFrom: string | null } | null,
): GrossBreakdown {
  const parts = grossComponentsForMonth(s, dateCommenced, month, is13th, incrementMonthOverride, days, period);
  const of = (b: GrossBucket) => parts.filter(p => p.bucket === b).reduce((t, p) => t + p.amount, 0);
  const out: GrossBreakdown = {
    basic: round2(of("basic") + of("incomplete")),
    experience: round2(of("experience")),
    carried: round2(of("carried")),
    current: round2(of("current")),
    allowances: round2(of("allowance")),
    gross: 0,
  };
  out.gross = round2(out.basic + out.experience + out.carried + out.current + out.allowances);
  return out;
}

// KWSP contribution-schedule approximation: round wage up to the next RM20 band,
// apply the rate, then round the contribution up to the next ringgit.
function epfContribution(gross: number, rate: number, threshold: number): number {
  if (rate === 0) return 0;
  // RM20 steps in the lower table, RM100 in the upper one.
  const step = gross > threshold ? 100 : 20;
  const bandWage = Math.ceil(gross / step) * step;
  // Settle the product to the sixth decimal before rounding up.
  //
  // A rate like 0.07 has no exact binary form, so 3500 * 0.07 comes out as
  // 245.00000000000003 and Math.ceil dutifully returns 246. The church was
  // paying an extra ringgit for every wage where the contribution lands on a
  // whole number — nine people in October alone. Nothing here changes what
  // is owed; it stops a rounding rule from firing on a number that only looks
  // like it has a fraction.
  return Math.ceil(Math.round(bandWage * rate * 1e6) / 1e6);
}

export function calcLine(input: CalcInput): CalcLine {
  const { voluntaryEpf, manualPcb, eplDeduction, is13thMonth } = input;

  // ── Custom items that are part of the salary ──────────────────────────
  //
  // Folded into the gross here, at the top, before a single contribution is
  // worked out — so EPF, SOCSO, EIS, SKBBK and the PCB the gross is declared
  // for all follow them. A deduction marked this way comes off the gross for
  // the same reason: it is less salary, not a payment out of take-home.
  //
  // They are then deliberately NOT added again below. That is the one error
  // this could make which nobody would catch by looking: the sheet would show
  // the right gross and the net would be out by exactly the item.
  //
  // On a 13th month only the items marked as part of it survive. Being part
  // of the gross is not enough — see `inThirteenth` above — and the gate is
  // here rather than only at the call sites so that a caller handing over
  // December's items unfiltered cannot pay a bonus on a COLA.
  const customRaw = (input.customItems ?? [])
    .filter(i => !is13thMonth || (i.inGross && i.inThirteenth));
  const customInGross = round2(customRaw
    .filter(i => i.inGross && i.amount > 0)
    .reduce((t, i) => t + (i.type === "allowance" ? i.amount : -i.amount), 0));
  const gross = round2(Number(input.gross) + customInGross);
  const ptptn = Number(input.ptptnDeduction) || 0;
  const rates = input.rates ?? DEFAULT_RATES;

  // ── Unpaid days, counted before anything is worked out on them ────────
  // The count has to come first because of the whole-month case below. The
  // amount cannot: a day is priced off the corrected gross, which is not
  // known until the corrections are applied further down.
  const unpaidDaysInMonth = Number(input.unpaidLeave?.daysInMonth) || 0;
  const unpaidDays = is13thMonth || unpaidDaysInMonth <= 0
    ? 0
    : Math.min(Math.max(Number(input.unpaidLeave?.days) || 0, 0), unpaidDaysInMonth);

  /**
   * A whole month unpaid: no wages, and so no contributions on them.
   *
   * Part of a month is different and deliberately so — there the schemes are
   * worked out on the full agreed wage and only take-home falls, which is the
   * General Manager's instruction. But a month with no wages at all has
   * nothing for a percentage to apply to, and carrying the contributions
   * anyway produced a NEGATIVE net: the employee owing the church their own
   * SKBBK out of a salary they did not receive.
   *
   * EPF, SOCSO, EIS and SKBBK all stop together. PCB does not: it is keyed by
   * hand, so a figure sitting on a month like this is Finance's to clear, and
   * zeroing what somebody typed would be the system overruling them.
   */
  const wholeMonthUnpaid = isWholeMonthUnpaid(unpaidDays, unpaidDaysInMonth);

  // EPF — applies to both normal and 13th-month
  const epfRates = resolveEpfRates(input, rates);
  // A voluntary sum is still a contribution, so it stops where they all do.
  const epfClosed = input.age >= (rates.epf_ceases_age ?? 75);
  const epfThreshold = rates.epf_wage_threshold ?? 5000;
  const epfEe = wholeMonthUnpaid ? 0
    : epfContribution(gross, epfRates.ee, epfThreshold) + (epfClosed ? 0 : voluntaryEpf || 0);
  // A flat sum is already the answer — it is not a rate, so it is neither
  // banded nor rounded up to the next ringgit. A whole month unpaid still
  // clears it: there is no wage for either side to contribute against.
  const epfEr = wholeMonthUnpaid ? 0
    : epfRates.erFlat != null ? round2(epfRates.erFlat)
    : epfContribution(gross, epfRates.er, epfThreshold);
  const epf: StatPortion = { ee: round2(epfEe), er: round2(epfEr), total: round2(epfEe + epfEr) };

  // SOCSO + EIS + SKBBK — skipped entirely for the 13th month
  let socso: StatPortion = { ee: 0, er: 0, total: 0 };
  let eis: StatPortion = { ee: 0, er: 0, total: 0 };
  let skbbk = 0;
  if (!is13thMonth && !wholeMonthUnpaid) {
    // Category 2 and the end of EIS land the month AFTER the birthday month.
    // `perkesoAge` is the age they were last month; see `perkesoAgeAt`.
    const over60 = (input.perkesoAge ?? input.age) >= 60;
    // PERKESO's schedule where it covers this wage; the percentage otherwise.
    // The band's figures already account for the midpoint and the schedule's
    // own rounding, so nothing here rounds them again.
    const band = findBand(input.bands, gross);

    // EIS covers Malaysian citizens and permanent residents. A foreign
    // national is outside the scheme, so neither side contributes — the same
    // shape as the 60+ rule beside it, for a different reason. SOCSO is
    // untouched by it: foreign workers have been covered there since 2019.
    //
    // `eisExempt` is the third way out, and the only one that leads nowhere
    // else: it says this person is outside EIS while leaving their EPF and
    // their SOCSO exactly as they are. See the field for whose case that is.
    const inEis = !over60 && !input.isForeigner && !input.eisExempt;

    // Category 2 — employment injury only, and no employee share. Two groups
    // reach it for unrelated reasons: anyone of 60, who is past the
    // invalidity scheme, and foreign workers, covered on that basis since
    // January 2019. PERKESO files both off the same column of the schedule,
    // which is why `socso_er_over60` serves for both in spite of its name.
    const injuryOnly = over60 || !!input.isForeigner;

    if (band) {
      socso = portion(injuryOnly ? 0 : band.socso_ee, injuryOnly ? band.socso_er_over60 : band.socso_er);
      if (inEis) eis = portion(band.eis, band.eis);
    } else {
      const socsoBase = Math.min(gross, rates.socso_ceiling);
      const socsoEe = injuryOnly ? 0 : socsoBase * rates.socso_ee;
      const socsoEr = injuryOnly ? socsoBase * rates.socso_er_over60 : socsoBase * rates.socso_er;
      socso = portion(socsoEe, socsoEr);

      if (inEis) {
        const eisBase = Math.min(gross, rates.eis_ceiling);
        const eisAmt = eisBase * rates.eis_rate;
        eis = portion(eisAmt, eisAmt);
      }
    }

    // SKBBK is its own scheme, not a top-up of the SOCSO employee share.
    //
    // This used to carry a `!over60` gate, on the reasoning that SKBBK
    // supplements the employee's SOCSO contribution and somebody with no such
    // contribution has nothing to supplement. That reasoning is wrong, and the
    // church's own payroll says so: in the October 2026 figures, nineteen
    // people pay no employee SOCSO — they are 60 or over, Category 2,
    // employment injury only — and every one of them pays SKBBK at exactly the
    // band figure for their wage. Nineteen people at nineteen different wages
    // is not a coincidence, and it was confirmed against the scheme's own
    // rule before this was changed.
    //
    // Left as it was, each of those nineteen would have been under-deducted by
    // about 0.75% of wages, LCM would have under-remitted PERKESO by the same,
    // and the filing would not have matched the payroll it came from.
    //
    // Two gates remain, and a third. Nothing on the 13th month, which is a
    // payment rather than a month worked. Nothing for anyone who has left the
    // scheme. And a scheme that started in June is not owed for May: recovering
    // the months between its start and the payroll catching up is what an
    // adjustment is for — a debt to a past month, not this month's
    // contribution, and only the two kept apart reconcile against PERKESO's
    // own statement.
    //
    // The opt-out is not absolute, and that is the third gate. A scheme that
    // enrols everybody on day one is compulsory until the month it stops
    // being, so leaving it bites from a later month rather than unwinding the
    // ones already deducted, remitted and filed. Ticking the box used to empty
    // June 2026 along with everything after it, and a sheet that no longer
    // matches the PERKESO return is worse than one that is merely out of date.
    const month = input.month ?? 13;
    const startedByNow = month >= (rates.skbbk_from_month ?? 1);
    const compulsoryNow = rates.skbbk_mandatory_to_month != null
      && month <= rates.skbbk_mandatory_to_month;
    if (startedByNow && (compulsoryNow || !input.skbbkOptedOut)) {
      // From the schedule where it reaches, since SKBBK is a column of the same
      // table and is filed off it. The rate is the fallback, not the source.
      skbbk = band ? band.skbbk : round2(Math.min(gross, rates.skbbk_ceiling) * rates.skbbk_ee);
    }
  }

  // ── Corrections ───────────────────────────────────────────────────────
  // Applied here, between the formulas and the totals. Late enough to override
  // what the rate table produced, early enough that total contributions, net
  // pay and LCM's cost all derive from the corrected figures instead of being
  // patched up afterwards.
  //
  // This is the only place an adjustment has to be understood. The yearly
  // sheet, a run's draft, the finalized line, the payslip and the PERKESO
  // summary all read these totals, so each of them reflects a correction
  // without knowing that corrections exist.
  const adjustments = (input.adjustments ?? []).filter(a => Number(a.amount) !== 0);
  const adj = sumAdjustments(adjustments);

  const grossAdj  = round2(gross + adj.GROSS);
  const pcbAdj    = round2((manualPcb || 0) + adj.PCB);
  const epfAdj    = portion(epf.ee + adj.EPF_EE, epf.er + adj.EPF_ER);
  const socsoAdj  = portion(socso.ee + adj.SOCSO_EE, socso.er + adj.SOCSO_ER);
  const eisAdj    = portion(eis.ee + adj.EIS_EE, eis.er + adj.EIS_ER);
  const skbbkAdj  = round2(skbbk + adj.SKBBK);

  const totalContrib = portion(
    epfAdj.ee + eisAdj.ee + socsoAdj.ee,
    epfAdj.er + eisAdj.er + socsoAdj.er,
  );

  // Only the items that are NOT part of the gross. The in-gross ones have
  // already moved it above, and adding them here as well would pay them twice.
  const outside = customRaw.filter(i => !i.inGross);
  const customAllowances = round2(outside.filter(i => i.type === "allowance").reduce((s, i) => s + i.amount, 0));
  const customDeductions = round2(outside.filter(i => i.type === "deduction").reduce((s, i) => s + i.amount, 0));

  // ── Unpaid leave ──────────────────────────────────────────────────────
  // Taken off here, after the contributions rather than before them, so the
  // statutory columns go on reading the full wage — except where the whole
  // month is unpaid, which has no wage for them to read and is handled at the
  // top. A bonus is not a month worked, so no day of it can be unpaid.
  //
  // The day is priced off the corrected gross: where a correction has moved
  // what this month pays, a day of it is worth more or less accordingly.
  // Clamped at the month's length — somebody absent for all of it is owed
  // nothing, not less than nothing.
  const unpaidDayRate = unpaidDaysInMonth > 0 ? round2(grossAdj / unpaidDaysInMonth) : 0;
  const unpaidAmount = unpaidDays > 0 ? round2(grossAdj / unpaidDaysInMonth * unpaidDays) : 0;

  // adj.NET is money that belongs to no scheme, so it lands straight on take-home
  // and on what the church pays out. Every other category has already moved net
  // by moving the figure it names.
  const net = round2(grossAdj - pcbAdj - totalContrib.ee - skbbkAdj - (eplDeduction || 0)
    - ptptn - customDeductions + customAllowances + adj.NET - unpaidAmount);
  // The church keeps the unpaid days too; its cost falls by the same amount.
  const totalLcmPayment = round2(grossAdj + totalContrib.er + customAllowances + adj.NET - unpaidAmount);

  return {
    gross: grossAdj,
    pcb: pcbAdj,
    epf: epfAdj, eis: eisAdj, socso: socsoAdj, skbbk: skbbkAdj, totalContrib,
    eplDeduction: round2(eplDeduction || 0),
    ptptnDeduction: round2(ptptn),
    unpaidLeave: { days: unpaidDays, amount: unpaidAmount, dayRate: unpaidDayRate },
    net,
    totalLcmPayment,
    customAllowances,
    customDeductions,
    customItems: customRaw.filter(i => i.amount > 0)
      .map(i => ({
        label: i.label ?? "", type: i.type, amount: i.amount,
        inGross: !!i.inGross, inThirteenth: !!i.inThirteenth,
      })),
    customInGross,
    adjustments,
    netAdjustment: adj.NET,
    hasAdjustments: adjustments.length > 0,
  };
}

/**
 * Age at a given year/month (1-based month), from a date-of-birth ISO string.
 *
 * SOMEBODY COUNTS AS THEIR NEW AGE FROM THE FIRST DAY OF THEIR BIRTHDAY
 * MONTH. Born the 7th of October, they are 60 for the whole of October,
 * including the first six days of it. The day of the month is never read.
 *
 * EPF reads this: the month it steps down at the retirement age, and the
 * month it closes at 75. PERKESO NO LONGER DOES -- see `perkesoAgeAt` below,
 * which lags this by a month, and the note there for why the two schemes
 * stopped sharing a boundary.
 */
export function ageAt(dob: string | null, year: number, month: number): number {
  if (!dob) return 0;
  const d = new Date(dob);
  let age = year - d.getFullYear();
  // month is 1-based; birthday not yet reached this month → subtract one
  if (month < d.getMonth() + 1) age--;
  return age;
}

/**
 * Age for PERKESO's age-60 boundary: the age they were LAST month.
 *
 * SOCSO'S CATEGORY 2, AND THE END OF EIS, LAND THE MONTH AFTER THE BIRTHDAY
 * MONTH. Born the 7th of October, the October contribution is still Category
 * 1 -- the employee's share running, EIS running on both sides -- and
 * November is the first month on injury-only with no employee share.
 *
 * DECIDED 31 DECEMBER 2026, AND IT REVERSES WHAT THIS FILE SAID IN DECEMBER.
 * The earlier note recorded the opposite as settled; it was wrong, and the
 * reasoning that produced it is worth keeping because it is the better
 * argument on the statute alone:
 *
 *   - Act 4 s.6(2) and First Schedule (12)(ii) drop an employee from the
 *     invalidity scheme once they have "attained the age of sixty years",
 *     which is what puts them in Category 2. Act 800 First Schedule 8 and
 *     s.20(2) end EIS "when the employee attains the minimum retirement age".
 *   - Neither Act says WHICH MONTH, and neither does anything PERKESO
 *     publishes -- their contributions page, FAQ, rate-of-contribution page
 *     and act-regulation page were all checked.
 *   - Act 800 s.21(2) does distinguish "on the month following the month" from
 *     "for the month in which" in adjacent paragraphs, so the drafters had
 *     both phrases to hand and chose neither here. That reads as the moment of
 *     attaining, inside the birthday month.
 *
 * What settles it instead is the practice this payroll has to agree with.
 * Finance keyed the month-after reading by hand for the one employee who
 * reached 60 partway through a month in 2026 -- three adjustments putting
 * back the EIS, both sides, and the employee's SOCSO share for the birthday
 * month -- and that is what was filed. A church payroll that computes a
 * different boundary from the one its own filings use produces a reconciling
 * item every time somebody turns 60, which is worse than either reading.
 *
 * SO THOSE THREE ADJUSTMENTS WERE RIGHT, not wrong as the old note claimed.
 * One thing about that month still is not: the employer's SOCSO sat at the
 * injury-only rate while the employee's share was back on, and Category 2 is
 * injury-only AND no employee share, so no reading produces that pair. On
 * this rule the employer's share for that month was understated. The 2026
 * book is closed, so it stays as filed and is a matter to raise with PERKESO.
 *
 * EPF IS UNTOUCHED BY THIS. Act 452 is a different statute and LCM's own
 * step-down ages (60, or 70 for ministry) are policy on top of it; nobody has
 * asked for that boundary to move, so it still reads `ageAt`. If it ever
 * should move, it moves here, not in a third copy of the arithmetic.
 *
 * tests/age-boundary.test.ts pins all of this.
 */
export function perkesoAgeAt(dob: string | null, year: number, month: number): number {
  // January looks back to December of the year before; the 13th month looks
  // at December, though SOCSO and EIS are skipped for it either way.
  return month <= 1 ? ageAt(dob, year - 1, 12) : ageAt(dob, year, Math.min(month, 13) - 1);
}

/**
 * The figure an adjustment names, read off a computed line.
 *
 * An adjustment says "this column, this much". Until now only the arithmetic
 * needed to know which column; now the form does too, because somebody typing
 * the figure they want has to be shown the one they have.
 *
 * Kept beside the arithmetic deliberately: if a category is ever added to the
 * list without a column to land in, this is where it fails to compile.
 */
export function figureOf(line: CalcLine, category: AdjustmentCategory): number {
  switch (category) {
    case "GROSS":    return line.gross;
    case "NET":      return line.net;
    case "PCB":      return line.pcb;
    case "EPF_EE":   return line.epf.ee;
    case "EPF_ER":   return line.epf.er;
    case "SOCSO_EE": return line.socso.ee;
    case "SOCSO_ER": return line.socso.er;
    case "SKBBK":    return line.skbbk;
    case "EIS_EE":   return line.eis.ee;
    case "EIS_ER":   return line.eis.er;
  }
}
