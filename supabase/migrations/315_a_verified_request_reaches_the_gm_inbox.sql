-- 315: gives the stranded HQ request the GM claim it needs to be acted on.
--
-- 314 moved PR-2026-007 to EXCO_VERIFIED, which is the stage the rule gives an
-- HQ request. That was not enough, and finding out why turned up something
-- larger than the claim it was chasing.
--
-- /gm-claims is the only page in the app that can approve a Payment Request --
-- it is where GM_APPROVE is invoked -- and it reads the gm_claims table alone.
-- /ministry queries SUBMITTED only; /payment-requests lists a request without
-- any approval control. So a request at EXCO_VERIFIED with no gm_claims row is
-- verified, waiting on the General Manager, and in no place he can act on it.
-- 314 left PR-2026-007 exactly there: out of one dead end and into another.
--
-- pr-action creates that row as part of verifying (claimFromRequest, gm_status
-- AWAITING_GM, "land it in the GM's inbox straight away"). submit-pr never did
-- -- not on this branch and not on the pre-existing one that stamps a request
-- EXCO_VERIFIED when an EXCO member raises it for their own ministry. That
-- second hole has been there all along and has not bitten only because no
-- account currently holds a saved EXCO signature, which is what that branch
-- requires. Both are fixed in the function in this branch; claimFromRequest
-- now lives in _shared/claims.ts so the two paths cannot drift.
--
-- This migration is only the backfill, for requests already past verification
-- with no claim row. Narrow on purpose:
--
--   * EXCO_VERIFIED only, and only where gm_claim_id IS NULL.
--   * Nothing is approved. gm_status is AWAITING_GM, exactly as pr-action sets
--     it: the General Manager still accepts the claim and instructs Finance.
--   * exco_verified_by and exco_verified_at stay NULL where nobody verified.
--     claimFromRequest is careful about this for the same reason -- a date in
--     that column is what a reader takes as proof the committee signed -- and
--     the backfill copies the request's own values rather than inventing any.
--   * created_by_email names this migration, not a person. No one logged this
--     claim; the rule did.

BEGIN;

CREATE TEMP TABLE needing_a_claim AS
SELECT * FROM purchase_requests
 WHERE status = 'EXCO_VERIFIED' AND gm_claim_id IS NULL;

CREATE TEMP TABLE made AS
WITH inserted AS (
  INSERT INTO gm_claims (
    claim_no, claimant_name, claimant_email, ministry, project, amount,
    purpose, description, line_items, attachments,
    payee_bank, payee_bank_acct, supplier_name,
    is_fixed_asset, asset_description, request_id,
    exco_signature, exco_verified_by, exco_verified_at,
    created_by_email, received_at, gm_status, notes
  )
  SELECT next_claim_no(),
         COALESCE(NULLIF(r.submitted_by_name, ''), r.submitted_by_email),
         r.submitted_by_email, r.ministry, r.project,
         COALESCE(r.estimated_amount, 0),
         r.title, COALESCE(r.purpose, ''),
         COALESCE(r.line_items, '[]'::jsonb), COALESCE(r.attachments, ARRAY[]::text[]),
         r.payee_bank_name, r.payee_bank_acct, r.vendor_name,
         COALESCE(r.is_fixed_asset, FALSE), r.asset_description, r.id,
         r.exco_signature, r.exco_verified_by, r.exco_verified_at,
         'migration_315', NOW(), 'AWAITING_GM',
         'Auto-created from Payment Request ' || r.request_no ||
         CASE WHEN lower(trim(COALESCE(r.ministry, ''))) IN ('hq', 'head quarters (hq)', 'lcm hq office')
              THEN '. ' || r.ministry || ' answers to no EXCO, so no committee verification was required.'
              ELSE ', which was already past verification and had no claim row.' END
    FROM needing_a_claim r
  RETURNING id, request_id, claim_no
)
SELECT * FROM inserted;

UPDATE purchase_requests pr
   SET gm_claim_id = m.id, updated_at = NOW()
  FROM made m WHERE pr.id = m.request_id;

DO $$
DECLARE wanted INT; built INT; linked INT; fabricated INT;
BEGIN
  SELECT count(*) INTO wanted FROM needing_a_claim;
  SELECT count(*) INTO built  FROM made;
  IF wanted = 0 THEN
    RAISE EXCEPTION 'No verified request was missing a claim row. Expected at least PR-2026-007.';
  END IF;
  IF built <> wanted THEN
    RAISE EXCEPTION 'Wanted % claim row(s), built %.', wanted, built;
  END IF;

  SELECT count(*) INTO linked
    FROM purchase_requests pr JOIN made m ON m.request_id = pr.id
   WHERE pr.gm_claim_id IS DISTINCT FROM m.id;
  IF linked <> 0 THEN
    RAISE EXCEPTION '% request(s) are not pointing at the claim built for them.', linked;
  END IF;

  -- Nothing may now name a verifier the request itself does not name.
  SELECT count(*) INTO fabricated
    FROM gm_claims c JOIN made m ON m.id = c.id
    JOIN purchase_requests pr ON pr.id = c.request_id
   WHERE c.exco_verified_by IS DISTINCT FROM pr.exco_verified_by
      OR c.exco_verified_at IS DISTINCT FROM pr.exco_verified_at;
  IF fabricated <> 0 THEN
    RAISE EXCEPTION '% claim(s) disagree with their request about who verified it.', fabricated;
  END IF;
END $$;

SELECT c.claim_no, c.gm_status, pr.request_no, pr.status, c.amount,
       c.exco_verified_by IS NULL AS no_verifier_named,
       pr.gm_claim_id = c.id      AS request_points_at_it
  FROM gm_claims c
  JOIN made m ON m.id = c.id
  JOIN purchase_requests pr ON pr.id = c.request_id;

DROP TABLE made; DROP TABLE needing_a_claim;

COMMIT;
