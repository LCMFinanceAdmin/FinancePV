-- 314: moves HQ requests stranded at SUBMITTED to the stage the rule gives them.
--
-- 313 withdrew the HQ verifier and submit-pr now honours isHqOffice, so a NEW
-- request booked to Head Quarters is stamped EXCO_VERIFIED at submission and
-- goes to the General Manager. Neither does anything for a request already
-- raised, and there is one: PR-2026-007, Joel Liew's RM321.61 travel claim to
-- attend an EXCO meeting, submitted 5 December, which has been waiting since
-- for a committee that does not exist.
--
-- This is the backfill, and it is narrow by design:
--
--   * HQ only, by isHqOffice's own three spellings, so it cannot touch a
--     request belonging to a real committee.
--   * SUBMITTED only. A request already verified, approved, raised as a
--     voucher, rejected or cancelled is left exactly where it is.
--   * Nothing is approved. EXCO_VERIFIED is the stage after verification, not
--     an approval: the General Manager still has to accept the claim and
--     instruct Finance, and the signatories still sign the voucher. The money
--     is no closer to moving than the rule always said it was.
--   * exco_verified_by, exco_verified_at and exco_signature stay NULL. No
--     person verified this and the record must not say one did -- pr-action
--     and submit-pv both re-derive the exemption from the ministry, and the
--     printed voucher drops the signature box rather than ask for one nobody
--     can give.
--
-- An approvals entry is appended saying why the stage was passed, attributed to
-- the rule rather than to anybody. Without it the jump from SUBMITTED to
-- EXCO_VERIFIED is a status that changed with nothing to explain it, which is
-- the sort of thing an auditor is right to ask about.
--
-- The General Manager is notified, because not being told is half of what went
-- wrong here: submit-pr tells the ministry's EXCO and nobody else, and HQ has
-- none, so this request was announced to no one for seventeen days.

BEGIN;

CREATE TEMP TABLE stranded AS
SELECT id, request_no, ministry, title, estimated_amount, submitted_by_name
  FROM purchase_requests
 WHERE status = 'SUBMITTED'
   AND lower(trim(COALESCE(ministry, ''))) IN ('hq', 'head quarters (hq)', 'lcm hq office');

UPDATE purchase_requests pr
   SET status = 'EXCO_VERIFIED',
       approvals = COALESCE(pr.approvals, '[]'::jsonb) || jsonb_build_object(
         'role',      'RULE',
         'action',    'VERIFICATION_NOT_REQUIRED',
         'timestamp', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'remarks',   'Head Quarters answers to no EXCO — there is no committee above the church office, so no committee verification is required. Stage passed by rule, not by a person; no signature was given or asked for. Applied by migration 314.'
       ),
       updated_at = NOW()
  FROM stranded s
 WHERE pr.id = s.id;

-- Tell the General Manager, once per holder of the office.
INSERT INTO notifications (recipient_email, type, pv_no, pv_id, message, read, created_at)
SELECT u.email, 'PR_REVIEW', s.request_no, s.id,
       'Payment Request ' || s.request_no || ' raised by ' || COALESCE(s.submitted_by_name, 'a claimant')
         || ' for ' || s.ministry || ' — ' || s.title || ' (RM '
         || to_char(COALESCE(s.estimated_amount, 0), 'FM999G999G990D00')
         || '). Head Quarters answers to no EXCO, so it needs no committee verification; awaiting your approval. It had been waiting since it was raised.',
       FALSE, NOW()
  FROM stranded s
  CROSS JOIN user_roles u
 WHERE u.role = 'GENERAL_MANAGER'
   AND NOT COALESCE(u.is_test_account, FALSE);

DO $$
DECLARE moved INT; left_behind INT; fabricated INT;
BEGIN
  SELECT count(*) INTO moved FROM stranded;
  IF moved = 0 THEN
    RAISE EXCEPTION 'No HQ request was stranded at SUBMITTED. Expected at least PR-2026-007 -- check whether something else already moved it.';
  END IF;

  SELECT count(*) INTO left_behind
    FROM purchase_requests
   WHERE status = 'SUBMITTED'
     AND lower(trim(COALESCE(ministry, ''))) IN ('hq', 'head quarters (hq)', 'lcm hq office');
  IF left_behind <> 0 THEN
    RAISE EXCEPTION '% HQ request(s) are still stranded at SUBMITTED.', left_behind;
  END IF;

  -- Nothing may have been credited to a person who never verified it.
  SELECT count(*) INTO fabricated
    FROM purchase_requests pr JOIN stranded s ON s.id = pr.id
   WHERE pr.exco_verified_by IS NOT NULL
      OR pr.exco_verified_at IS NOT NULL
      OR pr.exco_signature   IS NOT NULL;
  IF fabricated <> 0 THEN
    RAISE EXCEPTION '% request(s) now name a verifier. Nobody verified these.', fabricated;
  END IF;
END $$;

SELECT pr.request_no, pr.status, pr.ministry, pr.estimated_amount,
       pr.exco_verified_by IS NULL AS no_verifier_named,
       (SELECT count(*) FROM notifications n WHERE n.pv_id = pr.id AND n.created_at > NOW() - INTERVAL '1 minute') AS notices_sent
  FROM purchase_requests pr JOIN stranded s ON s.id = pr.id;

DROP TABLE stranded;

COMMIT;
