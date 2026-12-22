-- 313: withdraws the Head Quarters verifier that 312 appointed.
--
-- 312 gave the General Manager's office the HQ verification stage, to unstick
-- PR-2026-007. It worked, and it was the wrong shape. The system had already
-- decided this question: isHqOffice() in supabase/functions/_shared/ministries.ts
-- and lib/ministries.ts says HQ answers to no EXCO, because it is the church
-- office itself rather than a committee spending its own budget -- "there is no
-- committee above it, and routing its stationery and utilities through one only
-- added a signature nobody was placed to give".
--
-- That rule was already honoured in three places and missing from a fourth:
-- submit-pv skips the EXCO and checker stages for an HQ voucher, pv-html drops
-- the "Verified by" box rather than print one nobody can sign, and the checker
-- panel leaves HQ out of the ministries wanting a checker. submit-pr alone
-- never asked, so an HQ request waited at SUBMITTED for a committee the rest of
-- the system knows does not exist.
--
-- The fix belongs in submit-pr, where the omission is, and is in this branch.
-- Appointing a verifier instead reinstated precisely the signature the rule
-- removed -- and put it on the one person who approves the next stage, so an HQ
-- claim would have met no second pair of eyes before the signatories either
-- way. Withdrawn, on the user's decision, once they had the whole picture.
--
-- 312's RENAME STANDS. The register says "Head Quarters (HQ)", the spelling the
-- frontend, the payroll runs and every HQ record already used, and isHqOffice
-- recognises it (it matches three spellings, this among them). That fault was
-- real and separate: nothing joined the register's old "HQ" to any claim.
--
-- Deactivated rather than deleted. The appointment did exist, for about an
-- hour, and ministry_verifiers keeps its ended appointments -- both Education
-- rows sit inactive. Nothing was verified under it. active = FALSE is a full
-- withdrawal: ministry_has_verifier and is_delegated_verifier both require it.

BEGIN;

UPDATE ministry_verifiers v
   SET active = FALSE,
       ends_on = CURRENT_DATE,
       note = COALESCE(v.note, '') ||
              ' — Withdrawn by migration 313: Head Quarters answers to no EXCO (isHqOffice), so the stage it was appointed to does not exist. submit-pr now honours that rule, as submit-pv always has.',
       updated_at = NOW()
  FROM offices o
 WHERE o.id = v.office_id
   AND o.name = 'General Manager'
   AND lower(v.ministry) = 'head quarters (hq)'
   AND v.active;

DO $$
DECLARE staffed BOOL; gm_may BOOL; register TEXT; still_active INT;
BEGIN
  SELECT count(*) INTO still_active
    FROM ministry_verifiers WHERE lower(ministry) = 'head quarters (hq)' AND active;
  IF still_active <> 0 THEN
    RAISE EXCEPTION 'Head Quarters still has % active verifier appointment(s).', still_active;
  END IF;

  staffed := ministry_has_verifier(ARRAY['Head Quarters (HQ)'], 'EXCO Meeting');
  gm_may  := is_delegated_verifier('jeff.koit@lcm.org.my', 'Head Quarters (HQ)', 'EXCO Meeting');
  IF staffed OR gm_may THEN
    RAISE EXCEPTION 'The appointment was not withdrawn: staffed=%, gm_may_verify=%.', staffed, gm_may;
  END IF;

  -- The rename must survive this, or the original fault comes back.
  SELECT name INTO register FROM ministries WHERE name = 'Head Quarters (HQ)';
  IF register IS NULL THEN
    RAISE EXCEPTION 'The register no longer holds "Head Quarters (HQ)" -- 312s rename must stand.';
  END IF;
END $$;

SELECT (SELECT name FROM ministries WHERE name ILIKE '%head quarters%')              AS register_entry,
       ministry_has_verifier(ARRAY['Head Quarters (HQ)'], 'EXCO Meeting')            AS stage_staffed,
       (SELECT count(*) FROM ministry_verifiers
         WHERE lower(ministry) = 'head quarters (hq)' AND active)                     AS active_appointments;

COMMIT;
