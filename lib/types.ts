export type UserRole =
  | "FINANCE_ADMIN"
  | "GENERAL_MANAGER"
  | "BISHOP"
  | "TREASURER"
  | "SECRETARY"
  | "MINISTRY_HEAD"
  | "BUILDING_MANAGER"
  | "BAM_COMMITTEE"
  | "STAFF"
  // Owed money by the church and nothing else — see isGuest below.
  | "GUEST";

export type PVStatus =
  | "PENDING_HEAD"
  // With the person the ministry's EXCO Member appointed to check the
  // particulars. Comes before PENDING_HEAD is answered, not instead of it —
  // the voucher goes back to the EXCO once the checker is satisfied.
  | "PENDING_CHECK"
  | "PENDING"
  | "REVIEWED"
  | "MINISTRY_VERIFIED"
  | "PENDING_SIGNATORY"
  | "APPROVED"
  | "PAID"
  | "REJECTED"
  | "REJECTED_HEAD"
  | "CANCELLED"
  // BAM PV statuses
  | "BAM_COMMITTEE_REVIEW" // waiting for BAM Committee PIC verification (BM-created PVs)
  | "BAM_REVIEW"      // waiting for Building Manager review
  | "FINANCE_REVIEW"  // waiting for Finance Executive review
  | "GM_REVIEW";      // waiting for General Manager approval

export type PVType = "LCM" | "BAM";

export type PaymentType = "GENERAL" | "ASSET_PURCHASE";

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  ministries: string[];
  isFinanceAdmin: boolean;
  /**
   * The Accounts Executive (FINANCE_ADMIN_2). She sits inside isFinanceAdmin —
   * she reaches the same finance pages — but she does not decide vouchers. She
   * records payments and keeps the reference series, runs payroll, and keeps
   * the church records. Read this wherever a page offers approve, reject or
   * verify, and hide those.
   */
  isAccountsExec?: boolean;
  isSignatory: boolean;
  signatoryRole: string;
  isMinistryHead: boolean;
  /**
   * Verifies for an EXCO member who asked them to, without holding a portfolio.
   * Deliberately not folded into isMinistryHead: that flag also *withholds*
   * things (My PVs is hidden from committee members, who see their vouchers in
   * the EXCO queue instead), and a delegate is usually ordinary staff who still
   * submits their own.
   */
  isMinistryVerifier?: boolean;
  /**
   * Appointed by an EXCO Member to check their ministry's vouchers.
   *
   * Carries no portfolio and no role of its own: what they may do comes from
   * ministries.checker_email, and what they may verify outright comes from a
   * delegation in ministry_verifiers, if the EXCO has given them one.
   */
  isMinistryChecker?: boolean;
  /**
   * A Ministry Desk — appointed by an EXCO member to run a desk.
   *
   * Deliberately NOT folded into isMinistryHead: a desk holds no portfolio and
   * ranks below the EXCO who appointed it. What it may verify comes entirely
   * from ministry_verifiers, which is what isMinistryVerifier reflects.
   */
  isMinistrySupport?: boolean;
  isGeneralManager: boolean;
  isBuildingManager: boolean;
  isBamCommittee?: boolean;
  isAdministrator?: boolean;
  /**
   * Owed money by the church, and nothing else.
   *
   * Not employed by LCM and not on the EXCO — a volunteer, a vendor, a
   * council member out of pocket. A guest may raise a payment request,
   * follow it, and read the church's structure. Everything else in the
   * app is withheld by omission: GUEST appears in no permission list, so
   * a feature has to name it before a guest can reach it.
   */
  isGuest?: boolean;
  isTestAdmin: boolean;
  // Church directory. Position and employment sit alongside the system role
  // above rather than replacing it: an EXCO member who is also a pastor is
  // MINISTRY_HEAD with isPastor true, and keeps every EXCO permission.
  // Optional because several pages build a profile inline from user_roles
  // without the directory join. Treat an absent isLcmStaff as employed (see
  // isStaffMember below) so nothing is locked out before the directory is
  // filled in; absent isPastor/isDean simply grant nothing extra.
  /**
   * Whether a user_roles row actually exists for this login.
   *
   * Sign-up is self-serve — the login page will send a magic link to any
   * address — so being authenticated says only that somebody controls an
   * inbox. Without this the profile fell back to STAFF, and STAFF may submit
   * payment vouchers.
   */
  /** Title and the one name they go by — "Rev Reena", "Bishop Thomas". */
  displayName?: string;
  hasRoleRow?: boolean;
  isLcmStaff?: boolean;  // employed by LCM — gates leave, staff loans, payroll
  /**
   * LCM administers this person's leave although it does not employ them.
   *
   * A Trustees employee at HQ — see migration 241. It grants leave and nothing
   * else: no claim entitlement, no staff loan, no salary. Kept separate from
   * isLcmStaff for that reason, and because isLcmStaff is derived from payroll
   * on every write and would not hold a hand-set value anyway.
   */
  leaveUnderLcm?: boolean;
  isPastor?: boolean;
  isDean?: boolean;      // derived: leads a district
  /**
   * Named on somebody's leave chain by an explicit assignment, without holding
   * a role that implies it. A department head signing for the person under them
   * is ordinary staff, and the leave queue was missing from their nav entirely —
   * they could approve, and had nowhere to go to do it.
   */
  isLeaveApprover?: boolean;
  congregation?: string;
  district?: string;
  designation?: string;
  /**
   * A test identity rather than a person.
   *
   * Grants and withholds nothing — a test account holds a real role with the
   * real permissions attached to it, which is the entire point of having one.
   * All this drives is the banner, so a session that can clear a real voucher
   * can never be mistaken for an ordinary one.
   */
  isTestAccount?: boolean;
}

/**
 * Whether someone is employed by LCM, for gating leave, staff loans and
 * payroll. Absent means "not yet recorded", which must read as employed — the
 * directory is populated gradually and nobody should lose access meanwhile.
 * Only an explicit false locks a feature.
 */
export function isStaffMember(u: Pick<UserProfile, "isLcmStaff">): boolean {
  return u.isLcmStaff !== false;
}

/**
 * May this person file leave through LCM?
 *
 * Employment is the usual answer, and for a Trustees employee at HQ it is not
 * the only one: migration 241 separated "does LCM employ you" from "does LCM
 * administer your leave" precisely so those two could file. StaffOnly has
 * honoured that since, and the sidebar did not — so Sean Cham and Eddie Kwan
 * were admitted by the page and never shown the way to it, which left the
 * migration doing nothing for the two men it was written for.
 *
 * Only leave. Salary and the staff loan stay on isStaffMember, because neither
 * is LCM's to give somebody it does not employ.
 */
export function administersLeave(
  u: Pick<UserProfile, "isLcmStaff" | "leaveUnderLcm">,
): boolean {
  return isStaffMember(u) || u.leaveUnderLcm === true;
}

export interface PV {
  id: string;
  pv_no: string;
  status: PVStatus;
  dept: string;
  payment_type: PaymentType;
  payee_name: string;
  payee_bank: string;
  payee_bank_name: string;
  payee_bank_acct: string;
  payee_account: string;
  amount: number;
  ministry: string;
  project: string;
  purpose: string;
  line_items: PVLineItem[];
  attachments: string[];
  submitted_by: string;
  submitted_by_email: string;
  submitted_by_role: string | null;
  submitted_at: string;
  date: string;
  applicant_name: string;
  applicant_email: string;
  approvals: PVApproval[];
  loa_required: number;
  loa_label: string;
  paid_at: string | null;
  paid_by: string | null;
  payment_ref: string | null;
  payment_date: string | null;
  payment_method: string | null;
  payment_receipt_url: string | null;
  exco_resolution_ref: string;
  exco_resolution_date: string;
  // An earlier voucher this one corrects, tops up or otherwise follows from.
  // The number is kept alongside the id so the printed PV still reads correctly
  // even if the referenced row is gone.
  reference_pv_id?: string | null;
  reference_pv_no?: string | null;
  reference_note?: string | null;
  favourite_id: string;
  pv_label: string;
  pv_type: PVType;
  admin_comment: string;
  ministry_verified: string;
  /** Whose decision it was — the committee member, always. */
  ministry_verified_by: string;
  ministry_verified_at: string;
  /** Who recorded it, when the member did not press the button themselves —
   *  they approved in a meeting, by email, or on the paper form (196). Null
   *  means the member did it here. */
  ministry_verified_on_behalf_by?: string | null;
  /** How that decision reached Finance, specific enough to go and check. */
  ministry_verified_basis?: string | null;
  /**
   * The check on the particulars, when the EXCO Member asked for one.
   *
   * Separate from the verification above and not a substitute for it: the
   * checker says the figures and particulars are right, the EXCO Member says
   * the church should pay. Null throughout on a voucher the EXCO was content
   * to verify unaided, which is theirs to decide voucher by voucher.
   */
  checked_by_email?: string | null;
  checked_by_name?: string | null;
  checked_at?: string | null;
  checked_signature_data?: string | null;
  check_requested_by?: string | null;
  check_requested_at?: string | null;
  head_verified: string;
  head_verified_at: string;
  finance_verified_by: string;
  finance_verified_at: string;
  sig_applicant_name: string;
  sig_applicant_confirm: string;
  applicant_signature_data: string | null;
  biller_code: string;
  cheque_no: string;
  ref_no: string;
  ref_no_2: string;
  dept_head_name: string;
  dept_head_email: string;
  updated_at: string | null;
  tracking_token: string | null;
  signed_pdf_url: string | null;
  accounting_code: string;
  office_ref: string;
}

export interface PVLineItem {
  description: string;
  amount: number;
  date?: string;
  /**
   * For a personal claim, the entitlement THIS LINE draws on — one claim may
   * hold a dental bill and a book receipt, and each comes off its own cap.
   * Absent on every other kind of line, and on claims filed before migration
   * 290, which are still counted against pvs.claim_category as a whole.
   */
  claim_code?: string;
}

export interface PVApproval {
  role: string;
  email: string;
  name: string;
  action: "APPROVED" | "REJECTED" | "COMMENT" | "EDIT_COMMENT" | "REVERT";
  timestamp: string;
  remarks: string;
  signature_data?: string;
}

export interface Lookup {
  ministries: string[];
  departments: string[];
  projects: string[];
  ministry_heads: MinistryHead[];
}

export interface MinistryHead {
  ministry: string;
  email: string;
  name: string;
}

export interface Payee {
  id: string;
  name: string;
  bank: string;
  account_no: string;
  ic_no: string;
  address: string;
  email: string;
  phone: string;
}

// Payment Request lifecycle. A ministry's own standing committee (EXCO) must
// verify an expense before it reaches the finance desk, then the General
// Manager approves and instructs Finance to raise the PV.
export type PRStatus =
  | "SUBMITTED"      // awaiting that ministry's EXCO
  | "EXCO_VERIFIED"  // awaiting the General Manager
  | "GM_APPROVED"    // GM has instructed Finance to raise the PV
  | "PV_RAISED"
  | "REJECTED"
  | "CANCELLED";

export type RecurrenceFrequency = "WEEKLY" | "MONTHLY" | "QUARTERLY" | "ANNUAL";

export interface PurchaseRequest {
  id: string;
  request_no: string;
  title: string;
  ministry: string;
  project: string | null;
  submitted_by_email: string;
  submitted_by_name: string | null;
  purpose: string | null;
  estimated_amount: number;
  vendor_name: string | null;
  line_items: { description: string; amount: number; vendor?: string }[];
  attachments: string[];
  status: PRStatus;
  approvals: PVApproval[];
  admin_comment: string | null;
  pv_id: string | null;
  submitted_at: string;
  updated_at: string | null;
  // Payment details, carried onto the PV so Finance never re-keys them.
  payee_name?: string | null;
  payee_bank_name?: string | null;
  payee_bank_acct?: string | null;
  payment_method?: string | null;
  jompay_biller_code?: string | null;
  jompay_ref?: string | null;
  budget_item_id?: string | null;
  dept?: string | null;
  payment_type?: PaymentType | null;
  is_fixed_asset?: boolean;
  asset_description?: string | null;
  applicant_signature?: string | null;
  // Recurring commitments: approved once, then run for the stated term.
  is_recurring?: boolean;
  recurrence_frequency?: RecurrenceFrequency | null;
  recurrence_start?: string | null;
  recurrence_end?: string | null;
  recurring_pv_id?: string | null;
  // Stage audit. exco_signature is affixed to the PV as proof of verification.
  exco_verified_by?: string | null;
  exco_verified_at?: string | null;
  exco_signature?: string | null;
  gm_approved_by?: string | null;
  gm_approved_at?: string | null;
  gm_claim_id?: string | null;
}

export type LOATier = {
  required: 1 | 2;
  roles: string[];
  label: string;
};

export interface BookingItem {
  facility_id: string;
  facility_name: string;
  rate_label: string;
  sessions: number;          // = dates.length (one session per booked date)
  dates?: string[];          // specific session dates (yyyy-mm-dd) for THIS facility
  times?: Record<string, { start: number; end: number }>; // per-date hour block (0-23), keyed by date
  rate_per_session: number;
  is_concurrent: boolean;
  subtotal: number;
}

export type BookingEventType = "WEDDING" | "TRAINING_WORKSHOP" | "WORSHIP_SERVICE" | "FELLOWSHIP_EVENT" | "OTHER";

export interface FacilityBooking {
  id: string;
  booking_no: string;
  booker_name: string;
  booker_email: string;
  booker_phone: string;
  booker_org: string;
  booker_type: "PUBLIC" | "MEMBER" | "CONGREGATION" | "HQ";
  event_type: BookingEventType;
  event_name: string;
  start_date: string;
  start_time: string;
  end_date: string | null;
  end_time: string;
  booking_items: BookingItem[];
  total_amount: number;
  status: "ENQUIRY" | "CONFIRMED" | "INVOICED" | "PAID" | "CANCELLED";
  payment_method: string;
  payment_ref: string;
  payment_date: string | null;
  receipt_no: string;
  purpose: string;
  notes: string;
  internal_notes: string;
  attachments: string[];
  booker_signature: string | null;
  booker_signed_at: string | null;
  bem_signature: string | null;
  bem_signed_by: string | null;
  bem_signed_at: string | null;
  invoice_sent_at: string | null;
  invoice_sent_via: string | null;
  invoice_voided_at: string | null;
  invoice_voided_by: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type WorkerType = "PA_PERSONNEL" | "BUILDING_CARE_TAKER" | "RELA_PERSONNEL";
export type WorksheetPeriodType = "MONTH" | "DAYS";
export type WorksheetStatus = "DRAFT" | "SIGNED" | "PV_RAISED";

export interface WorksheetEntry {
  date: string;        // yyyy-mm-dd
  start_time?: string; // "HH:MM" — hours is derived from start_time/end_time when both are set
  end_time?: string;   // "HH:MM"
  hours: number;        // computed from start_time/end_time; kept for older rows entered as a raw number
  purpose?: string;    // optional remarks for that day (e.g. "Easter service security cover")
  // RELA Personnel only: each entry is a named person (no date/time), paid the
  // flat session rate, who signs their own line on the worksheet.
  name?: string;
  signature?: string;
}

export interface WorkerWorksheet {
  id: string;
  worksheet_no: string;
  worker_type: WorkerType;
  worker_name: string;
  bank_name: string | null;
  bank_account_no: string | null;
  period_type: WorksheetPeriodType;
  period_label: string;
  entries: WorksheetEntry[];
  rate_per_hour: number;
  total_hours: number;
  total_amount: number;
  worker_signature: string | null;
  worker_signed_at: string | null;
  bem_signature: string | null;
  bem_signed_by: string | null;
  bem_signed_at: string | null;
  status: WorksheetStatus;
  pdf_url: string | null;
  pv_id: string | null;
  notes: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type FacilityBlockReason = "REHEARSAL" | "EVENT_HOLD" | "MAINTENANCE" | "OTHER";

export interface FacilityBlock {
  id: string;
  facility_id: string | null; // null = all facilities / whole venue
  start_date: string;
  end_date: string;
  reason: FacilityBlockReason;
  notes: string;
  created_by: string;
  created_at: string;
}

export interface IncomeRecord {
  id: string;
  record_no: string;
  income_type: "ELECTRICITY" | "DONATION" | "OTHER";
  payer_name: string;
  payer_org: string;
  description: string;
  amount: number;
  payment_date: string;
  payment_method: string;
  payment_ref: string;
  period_covered: string;
  notes: string;
  created_by: string;
  created_at: string;
}

// ─── Payroll ────────────────────────────────────────────────────────────────

export type EmploymentType = "PERMANENT" | "CONTRACT";
export type PostingType = "CHURCH" | "OFFICE" | "OTHER";
export type PayrollEmployeeStatus = "ACTIVE" | "RESIGNED";

/**
 * Days of unpaid leave in one month — see migration 258.
 *
 * Days, not an amount: the amount is derived from the salary in force when the
 * sheet is drawn, so a later revision cannot leave it stale.
 */
export interface PayrollUnpaidLeave {
  id: string;
  employee_id: string;
  year: number;
  month: number;
  days: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface PayrollEmployee {
  // The body that employs them (194). Defaults to LCM.
  employer_id: string;
  id: string;
  emp_no: string;
  /** The People Directory record this employee is — see migration 157. The
      link is written here; people.payroll_employee_id follows by trigger. */
  person_id: string | null;
  full_name: string;
  ic_no: string;
  dob: string | null;
  designation: string;
  /**
   * The highest qualification held, which sets base salary — migration 252.
   * Null where none has been recorded.
   */
  qualification_code?: string | null;
  /** When that qualification was attained — see migration 255. */
  qualification_on?: string | null;
  employment_type: EmploymentType;
  is_pastor: boolean;
  is_staff: boolean;
  /**
   * SUPERSEDED by `first_joined` — migration 266. Written since 2021 and read
   * by nothing; zero for every employee. Kept so no historic row loses a
   * value, but nothing writes it any more.
   */
  prior_experience_years: number;
  /**
   * When they first joined LCM, across every engagement — migration 266.
   *
   * Null means this is the only one and `date_commenced` is the whole story.
   * Read by the leave service band and by the display of total service, and
   * deliberately by nothing the payroll computes: the increment cycle, the
   * 13th month, the pro-rating of a joining month and the first month of the
   * yearly sheet all belong to the current engagement.
   */
  first_joined?: string | null;
  /** When the earlier engagement ended, so the break is recorded not guessed. */
  previous_service_to?: string | null;
  is_orang_asli: boolean;
  date_commenced: string | null;
  /**
   * The date confirmation takes effect — migration 261.
   *
   * Salary rows effective before it are the probation salary; the row from it
   * is the confirmed one. The amounts are not stored here, because the salary
   * history already holds them and two records of the same figure drift. What
   * was missing was the line between them: without it a sheet that steps up
   * mid-year reads as a mistake.
   *
   * May be dated ahead — it is the date on the letter, not the day it was
   * keyed. Null where confirmation does not apply or was never recorded.
   */
  confirmed_on?: string | null;
  increment_month_override: number | null;
  /**
   * Where the current scale's increment count starts — migration 297.
   *
   * Null, which is nearly every row, means count from `date_commenced`. Set
   * for somebody who has crossed between scales: a parish worker who becomes
   * a pastor begins again at year 1 of the pastors' scale, and the
   * commencement date has to stay where it is because the yearly sheet, the
   * thirteenth month and the joining month all read it.
   */
  increment_count_from: string | null; // NULL = automatic (join-date rule); else 1 or 7
  /**
   * Standing monthly PCB in RM, or null when there is none.
   *
   * Pre-fills the run rather than deciding it: the box stays editable and
   * the run stores what was actually used, so a month that differs is typed
   * over the top exactly as before.
   */
  fixed_pcb: number | null;
  commencement_base: number;
  posting_type: PostingType;
  church_name: string;
  department: string;
  marital_status: string;
  spouse_working: boolean;
  children_under_18: number;
  children_in_college: number;
  epf_voluntary_ee_amount: number;
  /** Opted out of SKBBK (Lindung 24). False — in the scheme — is the default. */
  skbbk_opted_out: boolean;
  /**
   * Neither a Malaysian citizen nor a permanent resident — migration 263.
   *
   * EIS (Act 800) covers citizens and PRs, so nothing is contributed either
   * side for somebody flagged here. A permanent resident is NOT a foreigner
   * for this purpose.
   *
   * IT DOES NOT GOVERN EIS ALONE, whatever this comment used to say. Read
   * calc.ts: a foreign national is not an EPF member unless they have
   * elected, so setting this stops EPF on both sides; and SOCSO drops to
   * employment injury only, which removes the employee's share. On one of
   * our pastors that is RM 6,000 a year of employer EPF.
   *
   * Somebody who is outside EIS and whose EPF and SOCSO are to be left alone
   * wants `eis_exempt` below, not this.
   */
  is_foreigner?: boolean;
  /**
   * A foreign national who has elected to contribute to EPF — migration 264.
   *
   * Read only alongside `is_foreigner`. A foreign employee is not an EPF
   * member by default, so without this neither side contributes; with it the
   * employee pays a rate and the employer a flat monthly sum in ringgit.
   */
  epf_foreigner_elected?: boolean;
  /**
   * Outside EIS, and nothing else follows — migration 324.
   *
   * For a foreign national whom LCM pays full EPF as a matter of church
   * policy: `is_foreigner` would be true of them and would also stop that
   * EPF, so the EIS part is separated out and set on its own.
   *
   * It was twelve keyed adjustments a year until 2027 charged the EIS again,
   * because the corrections belonged to 2026 and nothing carried them
   * forward. A fact about a person belongs on the person.
   */
  eis_exempt?: boolean;
  /**
   * The statutory employer EPF only, without LCM's 3% top-up — migration 325.
   *
   * Read past retirement age, where the top-up is what separates the 7% from
   * the 4%. Below it the rate is the rate and this does nothing. Does not
   * touch the employee's own contribution, SOCSO, EIS or SKBBK.
   */
  epf_employer_statutory_only?: boolean;
  /** Aged 60+ and still making their own EPF contribution. Ignored below 60 and from 75. */
  epf_over60_contributing: boolean;
  /**
   * Engaged on a retired pastor's contract — migration 304.
   *
   * The nominal EPF rates whatever their age: nil from the employee, 4% + 3%
   * from the church. Distinct from `employment_type`, which says only that
   * the engagement is a contract — a pastor still serving can be on one too.
   */
  epf_retiree_contract: boolean;
  epf_no: string;
  tin: string;
  revised_note: string;
  employer_tax_ref: string;
  bank_name: string;
  bank_acct: string;
  phone_no: string;
  email: string;
  status: PayrollEmployeeStatus;
  resigned_date: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface PayrollStatutoryRates {
  year: number;
  epf_ee_under60: number; epf_er_under60: number;
  epf_ee_over60: number; epf_er_over60: number;
  /** The employer rate past retirement age without LCM's top-up — migration 325. */
  epf_er_over60_statutory: number | null;
  epf_ee_orang_asli: number; epf_er_orang_asli: number;
  /** Above this wage EPF's table steps in RM100 and the employer rate drops a point. */
  epf_wage_threshold: number;
  epf_er_under60_over_threshold: number;
  epf_er_orang_asli_over_threshold: number;
  socso_ee: number; socso_er: number; socso_er_over60: number; socso_ceiling: number;
  eis_rate: number; eis_ceiling: number;
  // SKBBK (Lindung 24) — employee side only, so no employer rate.
  skbbk_ee: number; skbbk_ceiling: number;
  /** First month SKBBK applies. 1 = all year; 2026 = 6. See migration 133. */
  skbbk_from_month: number;
  /**
   * Last month SKBBK is compulsory for everybody, opt-out or not. 2026 = 6 —
   * the scheme opened in June with everyone enrolled. Null = an opt-out is
   * honoured all year. See migration 261.
   */
  skbbk_mandatory_to_month: number | null;
  /**
   * EPF for a contributing foreign national — migration 264. The employee
   * pays a rate; the employer pays the flat sum, in ringgit, not a
   * percentage. Null until Finance confirms them against KWSP's schedule.
   */
  epf_ee_foreigner: number | null;
  epf_ee_foreigner_over60: number | null;
  epf_er_foreigner_flat: number | null;
  updated_by: string;
  updated_at: string;
}

export interface PayrollSalary {
  id: string;
  employee_id: string;
  effective_from: string;
  base_salary: number;
  stm_allowance: number;
  experience_bonus: number;
  family_allowance: number;
  increment_carried: number;
  increment_current: number;
  reason: string;
  /**
   * The qualification this salary was set against — see migration 252.
   *
   * LCM sets base salary by the qualification somebody holds, so recording it
   * on the salary row makes the salary history double as the record of when
   * somebody's qualification changed and what it did to their pay. Null for
   * rows written before the scale existed, and for salaries not set this way.
   */
  qualification_code?: string | null;
  /** The date behind this salary row: when the qualification was attained. */
  qualification_on?: string | null;
  created_by: string;
  created_at: string;
}

export type PayrollRunStatus = "DRAFT" | "FINALIZED" | "PAID";
// PERKESO covers SOCSO + EIS on one remittance. SOCSO/EIS remain for runs
// finalized before they were merged.
export type PayrollVoucherKind = "SALARY" | "EPF" | "PERKESO" | "PCB" | "SOCSO" | "EIS";

export interface PayrollRun {
  id: string;
  // Which employer this run pays. LCM or the Trustees (194) — a period is now
  // unique per employer, not per church.
  employer_id: string;
  year: number;
  month: number; // 1-12, or 13 = 13th month
  status: PayrollRunStatus;
  total_gross: number;
  total_net: number;
  total_employer: number;
  total_lcm: number;
  created_by: string;
  finalized_at: string | null;
  created_at: string;
  // Set once the run's payment vouchers have been raised for approval.
  pvs_generated_at?: string | null;
  pvs_generated_by?: string | null;
  reverted_at?: string | null;
  reverted_by?: string | null;
  revert_reason?: string | null;
}

export interface CustomPayrollItem {
  label: string;
  type: "allowance" | "deduction";
  amount: number;
  /**
   * Part of the salary, and therefore of the gross — see migration 280.
   *
   * False, and absent on anything stored before that migration, means money
   * outside the salary: COLA is the case these were built for, and it is
   * deliberately not subject to EPF, SOCSO or PCB. True is back pay, a salary
   * difference, an arrears payment — wages, late — which move the gross
   * before any contribution is worked out.
   *
   * Two spellings, because this shape is read from two places. `in_gross` is
   * the database column. `inGross` is what calcLine returns and what a
   * finalised run stores in custom_items, so a payslip reprinted from a run
   * reads that one. Both optional, and both absent means outside the gross —
   * which is what every item recorded before 280 is.
   */
  in_gross?: boolean;
  inGross?: boolean;
  /**
   * Whether this item earns a thirteenth payment at the end of the year.
   *
   * A separate question from `in_gross`, and not answered by it. Both the
   * secondment allowance and a cost-of-living allowance are part of the gross
   * and neither is paid a thirteenth time: they pay for an arrangement while
   * it lasts. A salary difference is wages owed for an earlier period, so a
   * thirteenth of the wage it corrects was owed too.
   *
   * Two spellings for the same two reasons as `in_gross`: `in_thirteenth` is
   * the column, `inThirteenth` is what a run stores on its line. Absent means
   * no, which is what every item recorded before migration 282 means.
   */
  in_thirteenth?: boolean;
  inThirteenth?: boolean;
}

export interface PayrollEmployeeCustomItem {
  id: string;
  employee_id: string;
  year: number;
  month: number; // 1-13 — "from" month when is_recurring = true
  label: string;
  type: "allowance" | "deduction";
  amount: number;
  is_recurring: boolean;
  recur_until_year: number | null;  // null = no end date
  recur_until_month: number | null; // 1-13
  /** Part of the gross, and so subject to EPF, SOCSO, EIS and PCB — see 280. */
  in_gross?: boolean;
  /** Also earns a thirteenth payment — see 282. Only meaningful with in_gross. */
  in_thirteenth?: boolean;
  created_by: string | null;
  created_at: string;
}

/** A PCB figure keyed on the yearly sheet for a month not yet run — see 283. */
export interface PayrollSheetPcb {
  id: string;
  employee_id: string;
  year: number;
  /** 1-13, 13 being the bonus. */
  month: number;
  amount: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface PayrollLine {
  id: string;
  run_id: string;
  employee_id: string;
  employee_name: string;
  gross: number;
  pcb: number;
  epf_ee: number; epf_er: number;
  skbbk: number;
  socso_ee: number; socso_er: number;
  eis_ee: number; eis_er: number;
  epl: number;
  /** PTPTN withheld and remitted — see migration 253. */
  ptptn?: number;
  net: number;
  total_lcm: number;
  custom_items: CustomPayrollItem[];
  /** Corrections as they stood when the run was finalized — see migration 131. */
  adjustments: PayrollAdjustmentSnapshot[];
  created_at: string;
  /** Days of unpaid leave this payslip was finalised with — migration 258. */
  unpaid_days?: number;
  /** What those days came to, deducted after the statutory figures. */
  unpaid_amount?: number;
}

/**
 * One named payroll figure an adjustment can move.
 *
 * Defined here rather than in lib/payroll/calc.ts because calc.ts already
 * imports from this module; the other direction would make the two circular.
 * Every value is a column of the yearly sheet, so an adjustment always has
 * somewhere to show itself — and always lands in the right box on the
 * statutory return. See migration 131.
 */
export type AdjustmentCategory =
  | "GROSS" | "PCB"
  | "EPF_EE" | "EPF_ER"
  | "SOCSO_EE" | "SOCSO_ER"
  | "SKBBK"
  | "EIS_EE" | "EIS_ER"
  | "NET";

/** What each category is called on screen, and which side of the pay it sits. */
export const ADJUSTMENT_CATEGORIES: {
  key: AdjustmentCategory; label: string; group: string; side: "employee" | "employer" | "pay";
}[] = [
  { key: "GROSS",    label: "Gross / back pay", group: "Pay",    side: "pay" },
  { key: "NET",      label: "Net pay only",     group: "Pay",    side: "pay" },
  { key: "PCB",      label: "PCB (tax)",        group: "LHDN",   side: "employee" },
  { key: "EPF_EE",   label: "EPF — employee",   group: "EPF",    side: "employee" },
  { key: "EPF_ER",   label: "EPF — employer",   group: "EPF",    side: "employer" },
  { key: "SOCSO_EE", label: "SOCSO — employee", group: "SOCSO",  side: "employee" },
  { key: "SKBBK",    label: "SKBBK (Lindung 24)", group: "SOCSO", side: "employee" },
  { key: "SOCSO_ER", label: "SOCSO — employer", group: "SOCSO",  side: "employer" },
  { key: "EIS_EE",   label: "EIS — employee",   group: "EIS",    side: "employee" },
  { key: "EIS_ER",   label: "EIS — employer",   group: "EIS",    side: "employer" },
];

export const adjustmentLabel = (c: AdjustmentCategory): string =>
  ADJUSTMENT_CATEGORIES.find(x => x.key === c)?.label ?? c;

/**
 * A correction to one named payroll figure, landing in one month.
 *
 * `amount` is signed and always means "add this to the named figure", whatever
 * the category. What that does to take-home follows from what the figure is:
 * more SKBBK is less in hand, more GROSS is more.
 */
export interface PayrollAdjustment {
  id: string;
  employee_id: string;
  year: number;
  month: number;
  category: AdjustmentCategory;
  amount: number;
  reason: string;
  /** The period being corrected, when it is not the month this lands in. */
  origin_year: number | null;
  origin_month: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** What a finalized line keeps: enough to itemise, without the row's identity. */
export interface PayrollAdjustmentSnapshot {
  category: AdjustmentCategory;
  amount: number;
  reason?: string;
}

/**
 * Money owed because a salary revision ran from later than it should have.
 *
 * The figures are a difference, not a month's pay: the year as it should
 * have stood less the year as it stands. See lib/payroll/salary-arrears.
 */
export interface PayrollSalaryCorrection {
  id: string;
  employee_id: string;
  year: number;
  /** First month the correction covers. */
  from_month: number;
  period_label: string | null;
  reason: string;
  /** How it was worked out, in words, for whoever reads this later. */
  basis: string | null;
  /** The revision that caused it, where one is on record. */
  salary_id: string | null;
  /**
   * The two basics this was worked out from: what the records carried, and
   * what they should have carried from `from_month`.
   *
   * Inputs, not results -- nothing is derived from them. They are here so the
   * question can be put to the engine again when a correction is amended,
   * rather than read back out of the `basis` sentence. Null on rows raised
   * before migration 335, where the page asks for the basic again.
   */
  was_basic: number | null;
  should_be: number | null;
  gross: number;
  epf_ee: number; epf_er: number;
  socso_ee: number; socso_er: number; skbbk: number;
  eis_ee: number; eis_er: number;
  pcb: number;
  net: number;
  /** Gross plus LCM's own contributions. */
  cost: number;
  /** ArrearsLine[] as stored. */
  lines: unknown;
  pv_id: string | null;
  /**
   * The voucher's number as it was raised, kept beside pv_id so a correction
   * still names its voucher in words after a hard delete of the pvs row.
   */
  pv_no: string | null;
  /*
   * No pv_status. The status belongs to the voucher and moves with it, so a
   * copy written when the voucher was raised was stale by the same afternoon
   * -- PENDING on the row, REVIEWED on the voucher, because a Finance
   * Executive raised it. Migration 334 dropped it; the page reads the live
   * one. See PayrollSalaryCorrectionWithVoucher.
   */
  raised_at: string | null;
  raised_by: string | null;
  created_by: string | null;
  created_at: string;
}

/**
 * A correction as the Corrections page lists it: the row, with the status of
 * the voucher paying it read from `pvs` rather than stored on the row.
 *
 * `pv` is null when no voucher was raised, when one was raised and has since
 * been deleted, and when the reader may see the correction but not the
 * voucher -- an employee may read their own arrears, and nothing in the pvs
 * policies shows them a voucher Finance submitted on their behalf. An RLS
 * refusal returns no row rather than an error, so there is nothing here that
 * tells those apart: the page shows the voucher number without a status
 * rather than inventing one.
 */
export interface PayrollSalaryCorrectionWithVoucher extends PayrollSalaryCorrection {
  /**
   * `amount` comes along because a correction and its voucher can fall out of
   * step: amending a correction changes what is owed, and the voucher is
   * amended separately on its own page so that the change is recorded against
   * it. Between the two, the row says one figure and the voucher another, and
   * the page is the only thing that can notice.
   */
  pv: { id: string; status: PVStatus; amount: number } | null;
}

export interface PayrollVoucher {
  id: string;
  run_id: string;
  kind: PayrollVoucherKind;
  payee: string;
  total_amount: number;
  status: "PENDING" | "PAID";
  paid_at: string | null;
  payment_ref: string;
  created_at: string;
  // The payment voucher raised from this payroll voucher, so the run can be
  // reverted and its PVs cancelled rather than left orphaned mid-approval.
  pv_id?: string | null;
  pv_no?: string | null;
  pv_status?: string | null;
  generated_at?: string | null;
  generated_by?: string | null;
}

export type LoanStatus = "PENDING" | "ACTIVE" | "SETTLED" | "REJECTED" | "CANCELLED";

export interface LoanSignature {
  name: string;
  email: string;
  role: string;
  signature: string; // PNG data URL drawn on the signature pad
  signed_at: string;
}

export interface LoanSignatures {
  applicant?: LoanSignature;
  bishop?: LoanSignature;
  treasurer?: LoanSignature;
}

export interface EmployeeLoan {
  id: string;
  loan_no: string;
  employee_id: string;
  principal: number;
  monthly_installment: number;
  term_months: number;
  final_installment: number;
  start_month: string | null;
  purpose: string;
  agreement_url: string;
  status: LoanStatus;
  approvals: PVApproval[];
  signatures: LoanSignatures | null;
  /**
   * Approved on paper, before this system — see migration 259.
   *
   * Such a loan has NO in-app signatures and must never be shown as though it
   * had. The two fields below carry the only trail it has.
   */
  approved_outside?: boolean;
  approved_outside_on?: string | null;
  approved_outside_by?: string | null;
  /**
   * When the loan was settled ahead of its term — see migration 262.
   *
   * A loan that runs its course is closed by the run that takes the last
   * ringgit. This is every other ending: a lump sum, a balance cleared from a
   * bonus, or a loan recorded late and brought forward as already repaid. That
   * last one touches no payroll run at all, so nothing was ever going to close
   * it on its own.
   *
   * Instalments from this month on were never taken, and the schedule stops
   * here. Null while the loan is still running.
   */
  settled_on?: string | null;
  /** How it was settled. The only account of it there will be. */
  settled_note?: string | null;
  attachment_path: string;
  attachment_name: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface LoanRepayment {
  id: string;
  loan_id: string;
  payroll_run_id: string | null;
  year: number;
  month: number;
  amount: number;
  balance_after: number;
  /**
   * The one brought-forward row standing for everything repaid before this
   * system tracked the loan — see migration 260. At most one per loan, and
   * never produced by a payroll run.
   */
  is_opening?: boolean;
  /**
   * The one payment that closed the loan ahead of its term — migration 262.
   *
   * Counts towards the balance exactly like any other repayment. The flag is
   * so the schedule can draw it as the closing line rather than as an
   * instalment that was never due.
   */
  is_settlement?: boolean;
  /** Why this repayment exists, where no run made it. */
  note?: string | null;
  created_at: string;
}

export interface BulkRun {
  id: string;
  group_name: string;
  run_by: string;
  run_date: string;
  pv_ids: string[];
  pv_nos: string[];
  total_amount: number;
  pv_count: number;
  ministry: string;
  created_at: string;
  is_master?: boolean;
  master_name?: string;
  child_group_names?: string[];
  approvals?: PVApproval[];
}
