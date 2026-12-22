// The GM claim a Payment Request becomes.
//
// Kept here rather than in one function because two paths now create it, and a
// claim built differently by each is worse than no sharing at all: /gm-claims
// is the ONLY page that can approve a request, it reads the gm_claims table
// alone, and a request stamped EXCO_VERIFIED without a row here is invisible
// there -- verified, awaiting the General Manager, and absent from his inbox.
// That is how PR-2026-007 came to sit for seventeen days.
//
//   * pr-action, when a committee verifies a request, or when the General
//     Manager approves one whose stage has nobody in it.
//   * submit-pr, when a request is stamped EXCO_VERIFIED at submission --
//     either raised by the EXCO of its own ministry, or booked to Head
//     Quarters, which answers to no EXCO.

export interface RequestRow {
  id: string;
  submitted_by_name: string | null;
  submitted_by_email: string;
  ministry: string | null;
  project: string | null;
  title: string | null;
  purpose: string | null;
  estimated_amount: number | null;
  line_items: unknown[] | null;
  attachments: unknown[] | null;
  payee_bank_name: string | null;
  payee_bank_acct: string | null;
  vendor_name: string | null;
  is_fixed_asset: boolean | null;
  asset_description: string | null;
  exco_signature: string | null;
  exco_verified_by: string | null;
  exco_verified_at: string | null;
}

export function claimFromRequest(
  pr: RequestRow, createdByEmail: string, claimNo: string,
  excoName: string, now: string, excoSignature: string | null = null,
) {
  return {
    claim_no: claimNo,
    claimant_name: pr.submitted_by_name || pr.submitted_by_email,
    claimant_email: pr.submitted_by_email,
    ministry: pr.ministry,
    project: pr.project,
    amount: pr.estimated_amount || 0,
    purpose: pr.title,
    description: pr.purpose || "",
    line_items: pr.line_items || [],
    attachments: pr.attachments || [],
    payee_bank: pr.payee_bank_name || null,
    payee_bank_acct: pr.payee_bank_acct || null,
    supplier_name: pr.vendor_name || null,
    is_fixed_asset: !!pr.is_fixed_asset,
    asset_description: pr.asset_description || null,
    request_id: pr.id,
    exco_signature: pr.exco_signature || excoSignature || null,
    exco_verified_by: pr.exco_verified_by || excoName || null,
    // Only when somebody actually verified. This used to fall back to `now`,
    // which was harmless while the only route here was EXCO verification —
    // there was always a verifier. Now that the General Manager can approve a
    // vacant ministry's request, the fallback would stamp a verification date
    // against a blank verifier, and a date in that column is exactly what a
    // reader takes as proof the committee signed.
    exco_verified_at: (pr.exco_verified_by || excoName)
      ? (pr.exco_verified_at || now)
      : null,
    created_by_email: createdByEmail,
    received_at: now,
  };
}
