-- 319: the five vouchers that claimed a review they had also recorded.
--
-- Reported as "what is it pending?" against LCM-2026-029, which showed a
-- "Finance Reviewed" badge and a GM Verification panel, then refused the
-- signature with "Cannot act on PV with status PENDING".
--
-- Both halves were reading honestly; they were reading different fields.
--
-- submit-pv stamps finance_verified_by/at and writes a FINANCE_ADMIN approval
-- entry in the SAME insert that sets the status, whenever the person raising
-- the voucher signs the Finance slot. On LCM-2026-029 you can see it in the
-- timestamps: finance_verified_at 05:49:43.351 is 138ms BEFORE created_at
-- 05:49:43.489. It was never a review performed later -- it happened at
-- submission. But initialStatus stayed PENDING, so:
--
--   * the detail page, whose computedBadgeStatus() infers the badge from the
--     approval trail, promoted it to REVIEWED, showed "Finance Reviewed" and
--     turned on gmCanAct -- offering the General Manager "Verify & Sign"; and
--   * signatory-action, which guards on this status column, refused, because
--     PENDING is deliberately absent from its allowed list to stop a GM
--     approving a voucher Finance had not reviewed.
--
-- So the page offered a button the endpoint was certain to reject.
--
-- The cause is fixed in submit-pv, which now records the review it performed.
-- This is the backfill for the five raised before that.
--
-- Keyed on default_role, NOT role. The LCM branch of submit-pv admits
-- GENERAL_MANAGER alongside the three Finance desks, so "a Finance desk
-- signed this" has to be established rather than assumed -- a GM who stamped
-- Finance's review and then verified it as GM would be one person over the
-- whole chain. The approval entry cannot answer it: submit-pv hardcodes
-- role: "FINANCE_ADMIN" on that entry whoever signed. The signer's live role
-- cannot answer it either -- finance@lcm.org.my currently reads
-- GENERAL_MANAGER because of a /switch-role test still in effect, which would
-- wrongly disqualify all five. default_role is the account's substantive desk
-- and is what a role switch does not touch.
--
-- Narrow on purpose:
--
--   * status = 'PENDING' only. PENDING_CHECK and PENDING_HEAD are stages that
--     come BEFORE Finance; skipping them is not this migration's business.
--   * a FINANCE_ADMIN% APPROVED entry must be in the trail.
--   * finance_verified_at must be set, so the review is attested twice.
--   * the signer's default_role must be one of the three Finance desks.
--   * nothing else is touched -- not the payee, the amount, the approvals
--     trail, or finance_verified_by/at, which already say the right thing.

BEGIN;

CREATE TEMP TABLE promoted AS
SELECT v.id, v.pv_no, v.amount, v.payee_name, v.finance_verified_by,
       sig.signer, sig.default_role
  FROM pvs v
  CROSS JOIN LATERAL (
    SELECT a->>'email' AS signer, ur.default_role
      FROM jsonb_array_elements(COALESCE(v.approvals,'[]'::jsonb)) a
      JOIN user_roles ur ON lower(ur.email) = lower(a->>'email')
     WHERE a->>'role' LIKE 'FINANCE_ADMIN%' AND a->>'action' = 'APPROVED'
     LIMIT 1
  ) sig
 WHERE v.status = 'PENDING'
   AND v.finance_verified_at IS NOT NULL
   AND sig.default_role IN ('FINANCE_ADMIN','FINANCE_ADMIN_2','FINANCE_ADMIN_3');

UPDATE pvs v
   SET status = 'REVIEWED', updated_at = NOW()
  FROM promoted p
 WHERE v.id = p.id;

DO $$
DECLARE n INT; wrong INT; moved INT;
BEGIN
  SELECT count(*) INTO n FROM promoted;
  IF n = 0 THEN
    RAISE EXCEPTION 'Nothing was promoted. Expected at least LCM-2026-029.';
  END IF;

  SELECT count(*) INTO wrong FROM pvs v JOIN promoted p ON p.id = v.id
   WHERE v.status <> 'REVIEWED';
  IF wrong <> 0 THEN
    RAISE EXCEPTION '% voucher(s) did not reach REVIEWED.', wrong;
  END IF;

  -- Nothing about the payment may have moved.
  SELECT count(*) INTO moved FROM pvs v JOIN promoted p ON p.id = v.id
   WHERE v.amount IS DISTINCT FROM p.amount
      OR COALESCE(v.payee_name,'') IS DISTINCT FROM COALESCE(p.payee_name,'')
      OR COALESCE(v.finance_verified_by,'') IS DISTINCT FROM COALESCE(p.finance_verified_by,'');
  IF moved <> 0 THEN
    RAISE EXCEPTION '% voucher(s) had payee, amount or verifier changed. Nothing should have.', moved;
  END IF;

  -- Nobody may have been promoted on a General Manager's signature.
  SELECT count(*) INTO wrong FROM promoted
   WHERE default_role NOT IN ('FINANCE_ADMIN','FINANCE_ADMIN_2','FINANCE_ADMIN_3');
  IF wrong <> 0 THEN
    RAISE EXCEPTION '% voucher(s) promoted on a non-Finance signature.', wrong;
  END IF;
END $$;

SELECT pv_no, payee_name AS pays, amount,
       signer || ' (' || default_role || ')' AS finance_review_signed_by
  FROM promoted ORDER BY pv_no;

DROP TABLE promoted;

COMMIT;
