-- 318: puts the claimant back on the vouchers raised from their claims.
--
-- Reported as "Why can't verify, it doesn't pay me, it pays to another party"
-- against LCM-2026-029: Applicant "Jermaine Aaron", Payable to "Joel Liew",
-- and a dialog refusing the signature with "This voucher pays you, so it needs
-- the other officers' signatures rather than yours."
--
-- The dialog was reading the field correctly. The field was wrong.
--
-- applicant_email is the person the voucher PAYS, not whoever keyed it. The
-- guard that reads it says so in as many words -- "a voucher raised by Finance
-- on the Treasurer's behalf still pays the Treasurer, and it is the payee
-- whose signature would be self-approval". But /submit defaults the applicant
-- to whoever is signed in, and the claim prefill set payee_name from the
-- claimant while leaving the applicant alone. So every voucher Finance raised
-- from a claim named Finance as the applicant and somebody else as the payee.
--
-- That is not a cosmetic fault on the printed voucher, though it is that too.
-- beneficiaryRole() and isBeneficiary() are the control that stops an officer
-- approving a payment to themselves below the two-signature threshold, and
-- pointed at the keyer it fails in BOTH directions:
--
--   * it blocks the Finance Executive from signing a voucher that pays
--     somebody else, which is what was reported; and
--   * it would NOT block the actual payee from signing their own, because the
--     voucher no longer records them anywhere the guard looks. That is the
--     half nobody would have reported.
--
-- The cause is fixed in app/(app)/submit/page.tsx, which now carries
-- claimant_name and claimant_email through as the applicant. This is the
-- backfill for vouchers already raised.
--
-- Narrow on purpose:
--
--   * Only vouchers linked to a gm_claim whose claimant_email is known.
--   * Only where the applicant disagrees with that claimant.
--   * Only PENDING. LCM-2026-003 is PAID and LCM-2026-005 is CANCELLED; both
--     are settled records with no claimant_email recorded against them
--     anyway, and rewriting the applicant on a paid voucher would change a
--     document somebody has already signed and filed. They keep their history
--     and are listed at the end so the fault is on record.
--   * payee_name, payee_bank_acct and the amount are not touched. Who is paid
--     and how much was never in doubt; only who the voucher said was asking.

BEGIN;

CREATE TEMP TABLE corrected AS
SELECT v.id, v.pv_no, v.applicant_name AS was_name, v.applicant_email AS was_email,
       c.claimant_name AS now_name, c.claimant_email AS now_email, v.payee_name
  FROM pvs v
  JOIN gm_claims c ON c.pv_id = v.id
 WHERE v.status = 'PENDING'
   AND NULLIF(trim(COALESCE(c.claimant_email, '')), '') IS NOT NULL
   AND lower(COALESCE(v.applicant_email, '')) <> lower(c.claimant_email);

UPDATE pvs v
   SET applicant_email = k.now_email,
       applicant_name  = COALESCE(NULLIF(k.now_name, ''), v.applicant_name),
       updated_at      = NOW()
  FROM corrected k
 WHERE v.id = k.id;

DO $$
DECLARE n INT; wrong INT; payee_changed INT;
BEGIN
  SELECT count(*) INTO n FROM corrected;
  IF n = 0 THEN
    RAISE EXCEPTION 'No pending voucher had the wrong applicant. Expected at least LCM-2026-029.';
  END IF;

  SELECT count(*) INTO wrong
    FROM pvs v JOIN corrected k ON k.id = v.id
   WHERE lower(COALESCE(v.applicant_email, '')) <> lower(k.now_email);
  IF wrong <> 0 THEN
    RAISE EXCEPTION '% voucher(s) did not take the claimant as applicant.', wrong;
  END IF;

  -- Who gets the money must not have moved.
  SELECT count(*) INTO payee_changed
    FROM pvs v JOIN corrected k ON k.id = v.id
   WHERE COALESCE(v.payee_name, '') IS DISTINCT FROM COALESCE(k.payee_name, '');
  IF payee_changed <> 0 THEN
    RAISE EXCEPTION '% voucher(s) had their payee changed. Nothing should have touched it.', payee_changed;
  END IF;
END $$;

SELECT pv_no, was_name || ' (' || was_email || ')' AS applicant_was,
       now_name || ' (' || now_email || ')' AS applicant_now,
       payee_name AS pays
  FROM corrected ORDER BY pv_no;

-- Left as they are, and why.
SELECT v.pv_no, v.status, v.applicant_name AS applicant_says, v.payee_name AS pays,
       'settled, and no claimant_email on the claim' AS left_alone_because
  FROM pvs v JOIN gm_claims c ON c.pv_id = v.id
 WHERE v.status <> 'PENDING'
   AND lower(COALESCE(v.applicant_email,'')) <> lower(COALESCE(c.claimant_email,''))
 ORDER BY v.pv_no;

DROP TABLE corrected;

COMMIT;
