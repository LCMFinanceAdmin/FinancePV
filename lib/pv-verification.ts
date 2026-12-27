// What the ministry verification on a voucher actually says.
//
// The block on the voucher used to show a name and a date, or — far more
// often — an empty ruled line. An empty line is the problem: it cannot tell
// you whether the claim is waiting on somebody, whether verification was
// never required, or whether it has already been given. Three quite
// different situations that all look like a blank.
//
// So this names the state in words. And where it is verified, it says HOW,
// because "verified" covers three things that a reader checking a voucher
// needs to tell apart: somebody signed it, somebody recorded it on another's
// behalf, or it was given on submission because the person raising the claim
// was the only person who could have verified it.
//
// THE REASON IS NOT WRITTEN HERE. Each approval entry carries its own
// `remarks`, written by the edge function at the moment it decided. Showing
// those words rather than re-deriving them here keeps one account of why,
// instead of two that can drift apart.

export interface VerificationApproval {
  role?: string | null;
  email?: string | null;
  name?: string | null;
  action?: string | null;
  timestamp?: string | null;
  remarks?: string | null;
}

export interface VerifiablePv {
  ministry_verified?: string | null;
  head_verified?: string | null;
  ministry_verified_by?: string | null;
  ministry_verified_at?: string | null;
  ministry_verified_on_behalf_by?: string | null;
  ministry_verified_basis?: string | null;
  submitted_by_email?: string | null;
  dept_head_name?: string | null;
  ministry?: string | null;
}

/** How the verification came to be there. */
export type VerifiedHow =
  /** Somebody verified it in the ordinary way. */
  | "signed"
  /** Finance recorded it for somebody who verified away from the system. */
  | "on-behalf"
  /** Given when the claim was raised, by the only person who could verify it. */
  | "on-submission";

export type Verification =
  | {
      kind: "verified";
      how: VerifiedHow;
      /** Who it is attributed to. Never empty on a verified voucher. */
      name: string;
      at: string | null;
      /** The verification's own account of itself, where it gave one. */
      because: string;
    }
  | { kind: "awaiting"; because: string }
  | { kind: "not-required"; because: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const yes = (v: unknown) => text(v).toUpperCase() === "YES";
const na = (v: unknown) => text(v).toUpperCase() === "N/A";
const email = (v: unknown) => text(v).toLowerCase();

/**
 * A remark with any leading restatement of its own heading removed.
 *
 * The edge function writes "Verified on submission — raised by the
 * ministry's own EXCO member…", which is right in an approval trail read on
 * its own, and repeats itself when shown directly beneath a heading that
 * already says "Verified on submission". The half after the dash is the
 * same sentence, laid out for where it sits.
 */
const reasonOf = (remark: string) => {
  const at = remark.indexOf("\u2014");
  const r = at >= 0 ? remark.slice(at + 1).trim() : remark;
  // What followed a dash was a clause; standing alone it is a sentence.
  return r ? r[0].toUpperCase() + r.slice(1) : r;
};

/**
 * What to show in the verification block.
 *
 * `approvals` is the voucher's approval trail; the newest MINISTRY_HEAD
 * entry marked VERIFIED is the one that speaks for this block.
 */
export function verificationOf(
  pv: VerifiablePv,
  approvals: readonly VerificationApproval[] = [],
): Verification {
  const entry = approvals.find(a =>
    ["MINISTRY_HEAD", "DEPT_HEAD"].includes(text(a.role).toUpperCase())
    && text(a.action).toUpperCase() === "VERIFIED") ?? null;

  const verified = yes(pv.ministry_verified) || yes(pv.head_verified);

  if (!verified) {
    // Both marked N/A is the voucher saying this route has no ministry step
    // — a head-office claim belongs to no ministry and has nobody to verify
    // it. That is settled, not pending, and must not read as a missing
    // signature.
    if (na(pv.ministry_verified) && na(pv.head_verified)) {
      return {
        kind: "not-required",
        because: "This claim does not belong to a ministry, so there is no ministry verification step.",
      };
    }
    const who = text(pv.dept_head_name);
    return {
      kind: "awaiting",
      because: who
        ? `Waiting for ${who} to verify it for ${text(pv.ministry) || "the ministry"}.`
        : `Waiting for the ministry's EXCO member to verify it.`,
    };
  }

  // Verified on submission: the entry names an email, and it is the person
  // who raised the claim. Nobody else's verification carries the applicant's
  // own address, so this does not need the remarks to be phrased any
  // particular way.
  const by = email(entry?.email);
  const raiser = email(pv.submitted_by_email);
  const onSubmission = !!by && !!raiser && by === raiser;

  const onBehalf = text(pv.ministry_verified_on_behalf_by);

  const how: VerifiedHow = onSubmission ? "on-submission" : onBehalf ? "on-behalf" : "signed";

  const because =
    how === "on-behalf"
      ? `Recorded by ${onBehalf}${text(pv.ministry_verified_basis) ? ` — ${text(pv.ministry_verified_basis)}` : ""}.`
      : reasonOf(text(entry?.remarks));

  return {
    kind: "verified",
    how,
    name: text(pv.ministry_verified_by) || text(entry?.name) || text(pv.dept_head_name) || "EXCO Member",
    at: text(pv.ministry_verified_at) || text(entry?.timestamp) || null,
    because,
  };
}

/** The short words for the badge beside the name. */
export function verificationLabel(v: Verification): string {
  if (v.kind === "awaiting") return "Not yet verified";
  if (v.kind === "not-required") return "No ministry verification needed";
  return v.how === "on-submission" ? "Verified on submission"
       : v.how === "on-behalf" ? "Verified — recorded by Finance"
       : "Verified";
}
