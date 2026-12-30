// Pinned to an exact version, for the reason set out in _shared/push.ts.
//
// "@2" means whatever esm.sh resolves it to on the day of the deploy, so
// two functions deployed months apart run different libraries and a
// deploy can pick up a release that does not boot. That is precisely how
// web-push took admin-action down for a week, and there is no reason this
// import is safer — it was only luckier.
//
// 2.119.2 is what "@2" resolved to on 30 November 2026, so pinning it
// changes nothing about what runs today. Verified on a throwaway function
// before being committed: it boots, and createClient is a function.
//
// Moving this is a deliberate upgrade. Deploy one function first and check
// it answers before deploying the rest.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";
import { seriesYear } from "./series-year.ts";

export function getServiceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );
}

export function getUserClient(jwt: string) {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: `Bearer ${jwt}` } } }
  );
}

// Tolerates duplicate user_roles rows for the same email — .single() errors
// and silently returns null in that case, which surfaces as a misleading 403.
/**
 * A directory profile with the signing credentials attached.
 *
 * The directory half is whatever `columns` asked for — ask for "role" alone
 * and full_name is genuinely not there — so those fields are optional. The
 * credential half is added by the helper itself and is always present.
 */
export interface Profile {
  role?: string | null;
  full_name?: string | null;
  email?: string | null;
  ministries?: string[] | null;
  pin_hash: string | null;
  has_pin: boolean;
  saved_signature: null;
  saved_signatures: Record<string, string>;
  pin_failed_attempts: number;
  pin_last_failed_at: string | null;
  pin_locked_until: string | null;
}

/** The credential columns, as they come back — the lockout three may not exist yet. */
interface CredentialRow {
  pin_hash?: string | null;
  has_pin?: boolean | null;
  saved_signatures?: Record<string, string> | null;
  pin_failed_attempts?: number | null;
  pin_last_failed_at?: string | null;
  pin_locked_until?: string | null;
}

export async function getProfileByEmail(
  db: ReturnType<typeof getServiceClient>,
  email: string,
  columns = "role,full_name",
  // Set on the one retry below, so a directory fault can never loop.
  aliased = false,
): Promise<Profile | null> {
  const { data } = await db.from("user_roles").select(columns).eq("email", email).limit(1);
  // `columns` is a runtime string, so the client cannot type the row. It is
  // whatever was asked for, which is exactly what Partial<Profile> says.
  const profile = (data as Partial<Profile>[] | null)?.[0];

  // An office account and a personal address can belong to the same person, and
  // only one of them carries the role. Signing in with the other found nothing
  // here and came back as a 403 — indistinguishable, from the outside, from not
  // being allowed to do the thing.
  if (!profile && !aliased) {
    const { data: alias } = await db.rpc("resolve_role_email", { p_login: email });
    if (typeof alias === "string" && alias && alias.toLowerCase() !== email.toLowerCase()) {
      return await getProfileByEmail(db, alias, columns, true);
    }
  }
  if (!profile) return null;

  // PIN hashes and reusable signatures intentionally live outside the broadly
  // readable directory profile. This helper runs only in service-role actions.
  // The lockout columns arrive with migration 111. A function deploy and a
  // migration are two separate acts and will not land in the same instant, so
  // this asks for them and falls back to the columns that have always been
  // there if they are not present yet. Without that, the gap between deploying
  // and migrating is a gap in which no signatory can approve anything — the
  // failed select returns no credentials at all, and every PIN reads as unset.
  const withLockout = await db
    .from("user_security_credentials")
    .select("pin_hash,has_pin,saved_signatures,pin_failed_attempts,pin_last_failed_at,pin_locked_until")
    .eq("email", email)
    .maybeSingle();
  let credentials = withLockout.data as CredentialRow | null;

  // Only retry when the *query* failed — which, before migration 111 landed,
  // meant the lockout columns were not there yet. Most people have no
  // credentials row at all (no PIN, no saved signature), and retrying for them
  // would be a second round trip on every action for nothing.
  if (withLockout.error) {
    const fallback = await db
      .from("user_security_credentials")
      .select("pin_hash,has_pin,saved_signatures")
      .eq("email", email)
      .maybeSingle();
    credentials = fallback.data as CredentialRow | null;
  }

  return {
    ...profile,
    pin_hash: credentials?.pin_hash ?? null,
    has_pin: credentials?.has_pin ?? false,
    saved_signature: null,
    saved_signatures: credentials?.saved_signatures ?? {},
    pin_failed_attempts: credentials?.pin_failed_attempts ?? 0,
    pin_last_failed_at: credentials?.pin_last_failed_at ?? null,
    pin_locked_until: credentials?.pin_locked_until ?? null,
  };
}

export function getLOATier(amount: number, paymentType = "GENERAL") {
  if (paymentType === "ASSET_PURCHASE" && amount > 100000) {
    return { required: 2, roles: ["BISHOP", "SECRETARY", "TREASURER"] };
  }
  if (amount <= 30000) return { required: 1, roles: ["TREASURER"] };
  return { required: 2, roles: ["BISHOP", "SECRETARY", "TREASURER"] };
}

const OFFICER_ROLES = ["BISHOP", "TREASURER", "SECRETARY"];

/**
 * Who must sign, given the amount and who is being paid.
 *
 * Normally the amount decides: the Treasurer alone up to RM 30,000, any two
 * officers above it. But nobody signs their own payment, so when the person
 * being paid holds one of the three offices, that office is taken out and the
 * other two must both sign — whatever the amount.
 *
 * That is not a new rule so much as the existing one applied honestly: two
 * independent officers. It just happens that below RM 30,000 the Treasurer is
 * normally both of them, and when the money is going to the Treasurer he is
 * neither.
 */
export function signatoryPlan(amount: number, paymentType = "GENERAL", excludeRole?: string | null) {
  const base = getLOATier(amount, paymentType);
  if (!excludeRole || !OFFICER_ROLES.includes(excludeRole)) return base;
  return { required: 2, roles: OFFICER_ROLES.filter((r) => r !== excludeRole) };
}

export function isSignatoryApprovalFinal(
  approvals: { role: string; action: string }[],
  amount: number,
  paymentType = "GENERAL",
  excludeRole?: string | null,
) {
  const plan = signatoryPlan(amount, paymentType, excludeRole);
  const officerApprovals = approvals.filter(
    (a) => plan.roles.includes(a.role) && a.action === "APPROVED"
  );
  if (plan.required === 1) return officerApprovals.some((a) => a.role === "TREASURER");
  // Two *different* officers, not two signatures — one person signing twice is
  // not a second approval.
  return new Set(officerApprovals.map((approval) => approval.role)).size >= 2;
}

/**
 * The office held by whoever this voucher pays, if any.
 *
 * Read from the applicant first and the submitter second: a voucher raised by
 * Finance on the Treasurer's behalf still pays the Treasurer, and it is the
 * payee whose signature would be self-approval.
 */
// One person may sign in under more than one address: an office account and a
// personal one. resolve_role_email() is the directory's answer to "whose
// account is this address?", and for an address holding no account of its own
// it answers by looking the person up in the directory. An address that IS an
// account resolves to itself, so this is safe to call on anything.
//
// Both guards below compared raw strings, which held only while every officer
// had exactly one address. A voucher raised under one of an officer's
// addresses and signed under another matches neither guard: the signer does
// not look like the payee, and the payee does not look like an officer. Below
// the two-signature threshold those two guards are the whole control, so every
// address is resolved to the account behind it before anything is compared.
async function accountFor(
  db: ReturnType<typeof getServiceClient>,
  email?: string | null,
): Promise<string> {
  const raw = (email ?? "").trim().toLowerCase();
  if (!raw) return "";
  const { data } = await db.rpc("resolve_role_email", { p_login: raw });
  // No answer means the directory does not know the address at all. The raw
  // address is then all that is known of it, and is what was compared before.
  return typeof data === "string" && data ? data.trim().toLowerCase() : raw;
}

export async function beneficiaryRole(
  db: ReturnType<typeof getServiceClient>,
  pv: { applicant_email?: string | null; submitted_by_email?: string | null },
): Promise<string | null> {
  // The applicant is the record of who is paid; the submitter is only who
  // keyed it in. Both were consulted here, which meant a Treasurer who raised
  // a voucher for somebody else was read as its beneficiary and struck from
  // its own signature plan -- a signature requirement quietly changing because
  // of who did the typing.
  //
  // The submitter is still the answer when no applicant is recorded, which is
  // what the older vouchers look like and is the conservative reading.
  const paid = (await accountFor(db, pv.applicant_email))
    || (await accountFor(db, pv.submitted_by_email));
  if (!paid) return null;
  // ilike, not in(): accountFor lowercases, user_roles.email does not have to.
  const { data } = await db.from("user_roles").select("email,role").ilike("email", paid);
  const hit = (data ?? [])[0] as { email: string; role: string } | undefined;
  return hit && OFFICER_ROLES.includes(hit.role) ? hit.role : null;
}

/** Whether this caller is the person the voucher pays. */
export async function isBeneficiary(
  db: ReturnType<typeof getServiceClient>,
  email: string,
  pv: { applicant_email?: string | null; submitted_by_email?: string | null },
): Promise<boolean> {
  const me = await accountFor(db, email);
  if (!me) return false;
  // Same rule as beneficiaryRole, and for the same reason. This used to be
  // true if the caller matched EITHER the applicant or the submitter, which
  // does not match what this function is called or what the dialog it drives
  // says. Finance raises nearly every voucher from a claim, so on each of them
  // it told the Finance Executive "This voucher pays you" about a payment to
  // somebody else -- reported on LCM-2026-029, which pays Joel Liew.
  //
  // Whether keying a voucher should bar you from approving it is a real
  // question, but it is segregation of duties and not self-payment, and it
  // would want its own check and its own wording.
  const paid = (await accountFor(db, pv.applicant_email))
    || (await accountFor(db, pv.submitted_by_email));
  return !!paid && paid === me;
}


/**
 * Take a number released by a deleted cancelled voucher, if there is one.
 *
 * Reusing a freed number keeps the series unbroken, which is what an auditor
 * expects to see. Marking it reissued in the same step is what stops it being
 * handed to two vouchers — the check-then-use is deliberately narrow.
 */
/**
 * Take a cancelled voucher's number back out of the pool, if one is waiting.
 *
 * `seriesPrefix` is year-qualified — "LCM-2026-", not "LCM". That matters: the
 * pool's own `prefix` column holds only the base, so filtering on it alone
 * would hand a number left over from a closed year to the first voucher
 * submitted in the next one. With the pool ordered oldest-first, that is not
 * an unlucky edge case but the guaranteed outcome every 1 January. A number
 * from a closed year now simply expires unused, which is the right trade: a
 * gap in last year's sequence is a normal thing that reconciles, and a 2026
 * number on a 2027 voucher is not.
 */
async function takeReclaimedNo(db: ReturnType<typeof getServiceClient>, seriesPrefix: string): Promise<string | null> {
  const { data: free } = await db
    .from("pv_number_pool")
    .select("id,pv_no")
    .eq("prefix", seriesPrefix.split("-")[0])
    .like("pv_no", `${seriesPrefix}%`)
    .is("reissued_at", null)
    .order("pv_no", { ascending: true })
    .limit(1);

  const row = free?.[0];
  if (!row) return null;

  // Only claim it if it is still unclaimed at the moment of writing.
  const { data: claimed } = await db
    .from("pv_number_pool")
    .update({ reissued_at: new Date().toISOString() })
    .eq("id", row.id)
    .is("reissued_at", null)
    .select("pv_no");

  return claimed?.[0]?.pv_no ?? null;
}

/**
 * The next number in a series.
 *
 * Six copies of this existed — one per prefix — differing only in the string
 * and the table. That is why the cross-year reclaim bug in 230955f had to be
 * fixed six times, and why one of the six had drifted into a slightly
 * different shape than its siblings. One function now; the prefix and the
 * column are arguments.
 *
 * Text-sorted with three digits, so a series is capped at 999 a year: at 1000
 * the string "999" still sorts highest and the counter sticks. Left as it is
 * because the busiest series here has reached 24, and widening it would
 * renumber every voucher on file — but it is a wall, not a slope.
 */
async function nextInSeries(
  db: ReturnType<typeof getServiceClient>,
  opts: { table: string; column: string; prefix: string; reclaim?: boolean },
): Promise<string> {
  const { table, column, prefix, reclaim = true } = opts;

  // A cancelled voucher's number goes back in the pool and is handed out again
  // before a fresh one is drawn, so the series has no gaps.
  if (reclaim) {
    const reclaimed = await takeReclaimedNo(db, prefix);
    if (reclaimed) return reclaimed;
  }

  const { data } = await db
    .from(table)
    .select(column)
    .like(column, `${prefix}%`)
    .order(column, { ascending: false })
    .limit(1);

  const last = (data?.[0] as Record<string, string> | undefined)?.[column];
  const lastSeq = last ? parseInt(last.replace(prefix, ""), 10) : 0;
  return `${prefix}${String(lastSeq + 1).padStart(3, "0")}`;
}

/**
 * The year a new number belongs to when nothing dates it.
 *
 * Purchase requests carry no date the requester sets, so theirs is simply the
 * year it is now. Vouchers do carry one, and take their year from it --
 * see seriesYear in ./series-year.ts.
 */
const thisYear = () => new Date().getFullYear();

/** What a draw takes: the database, and the date the voucher will carry. */
export type DrawNo = (
  db: ReturnType<typeof getServiceClient>, onDate?: string | null,
) => Promise<string>;

/**
 * Payment requests. No reclaim pool: a withdrawn request keeps its number and
 * the gap is part of the record, unlike a cancelled voucher.
 */
export const nextPrNo = (db: ReturnType<typeof getServiceClient>) =>
  nextInSeries(db, { table: "purchase_requests", column: "request_no", prefix: `PR-${thisYear()}-`, reclaim: false });

export const nextPvNo: DrawNo = (db, onDate) =>
  nextInSeries(db, { table: "pvs", column: "pv_no", prefix: `LCM-${seriesYear(onDate)}-` });

export const nextBamPvNo: DrawNo = (db, onDate) =>
  nextInSeries(db, { table: "pvs", column: "pv_no", prefix: `BAM-${seriesYear(onDate)}-` });

export const nextLscPvNo: DrawNo = (db, onDate) =>
  nextInSeries(db, { table: "pvs", column: "pv_no", prefix: `LSC-${seriesYear(onDate)}-` });

/** Lutheran Garden Berhad — its own series, paid from Hong Leong. */
export const nextLgbPvNo: DrawNo = (db, onDate) =>
  nextInSeries(db, { table: "pvs", column: "pv_no", prefix: `LGB-${seriesYear(onDate)}-` });

export const nextHlePvNo: DrawNo = (db, onDate) =>
  nextInSeries(db, { table: "pvs", column: "pv_no", prefix: `HLE-${seriesYear(onDate)}-` });


/**
 * Insert a voucher, re-drawing its number if that one was just taken.
 *
 * pvs.pv_no is the primary key, so two submissions racing cannot both land —
 * which is the good news, since it means a race can never produce two vouchers
 * sharing a number. The bad news was the loser's experience: the number is
 * read and written in separate statements, so the second insert failed on the
 * unique violation and the submitter saw a raw database error with nothing to
 * do about it but try again by hand.
 *
 * Retrying is safe precisely because the key rejects the duplicate: we are not
 * papering over a lost update, we are asking for the next free number now that
 * we know the one we held is gone.
 */
export async function insertPvWithNumber(
  db: ReturnType<typeof getServiceClient>,
  pvRow: Record<string, unknown>,
  nextNo: DrawNo,
): Promise<{ id: string | null; pvNo: string }> {
  // Three attempts: enough for a genuine collision, few enough that a real
  // fault surfaces as itself rather than as a timeout.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await db.from("pvs").insert(pvRow).select("id").single();
    if (!error) return { id: data?.id ?? null, pvNo: String(pvRow.pv_no) };

    const collided = error.code === "23505"
      && /pv_no|pvs_pkey/i.test(`${error.message} ${error.details ?? ""}`);
    if (!collided) throw new Error(error.message);

    // Re-drawn against the row's own date, so a retry cannot land the
    // replacement in a different year's series from the one it collided in.
    pvRow.pv_no = await nextNo(db, pvRow.date as string | null);
  }
  throw new Error(
    "Could not allocate a voucher number — three attempts were taken by other submissions. Please try again.",
  );
}
