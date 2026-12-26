-- 312: Head Quarters is spelled one way, and somebody checks what it books.
--
-- Two faults behind PR-2026-007, Joel Liew's RM321.61 travel claim to attend
-- an EXCO meeting, submitted 5 December and still at SUBMITTED.
--
-- THE NAME. The register held "HQ". Everything else in the system says
-- "Head Quarters (HQ)": the hardcoded MINISTRIES list behind /submit, /budget
-- and /payments, the ministry stamped on payroll PVs, all eleven existing HQ
-- vouchers, and the claim itself. Nothing joined the two spellings, and nothing
-- anywhere stored the short one -- checked across user_roles.ministries,
-- ministry_verifiers, ministry_projects, budget_items, budget_proposals,
-- budget_change_requests, pvs, purchase_requests and gm_claims, all zero. So
-- the register entry was unreachable from any claim ever booked to HQ, and a
-- verifier appointed against "HQ" could never have covered one. Renamed to the
-- spelling the data uses, not the other way about, because a rename of one
-- unreferenced row beats rewriting the ministry on every HQ record.
--
-- No foreign key references ministries.name -- the ministry columns elsewhere
-- are free text -- and the two triggers on the table guard checker_email and
-- checker_name only, neither of which this touches.
--
-- THE VERIFIER. Travel claims and personal entitlements both start at Head
-- Quarters by design. It is the church centre, not a ministry with a standing
-- committee, so no EXCO has ever held it and no representative was named: the
-- stage had nobody, and a request waiting on nobody waits forever. pr-action
-- puts it plainly -- twelve of the fourteen ministries are in this position.
--
-- The General Manager is appointed, by the user's decision, with the
-- consequence stated to them and accepted: he approves the stage immediately
-- after this one, so an HQ claim now rests on him for both checks and meets no
-- second pair of eyes until the signatories sign the voucher.
--
-- Tied to the OFFICE and not to Jeffrey Koit, so the right follows whoever is
-- General Manager rather than needing a migration when the post changes.
-- is_delegated_verifier resolves an office row through office_holdings with
-- term_end IS NULL to people.user_email, which for the sitting holder is
-- jeff.koit@lcm.org.my, the address on his account -- checked, because the
-- match is on that column and an office whose holder has no user_email would
-- grant nothing.
--
-- projects is left to its default '{}' deliberately: the whole ministry, every
-- budget line. The column is NOT NULL DEFAULT '{}', which matters more than it
-- looks -- ministry_has_verifier asks cardinality(COALESCE(projects, '{}')) = 0
-- but is_delegated_verifier asks bare cardinality(projects) = 0, so a NULL here
-- would report the stage staffed while granting the right to nobody, closing
-- the General Manager's vacancy escape hatch and putting nothing in its place.

BEGIN;

-- ── The name ──────────────────────────────────────────────────────────────
UPDATE ministries
   SET name = 'Head Quarters (HQ)'
 WHERE name = 'HQ'
   AND NOT EXISTS (SELECT 1 FROM ministries WHERE name = 'Head Quarters (HQ)');

DO $$
DECLARE long_n INT; short_n INT;
BEGIN
  SELECT count(*) FILTER (WHERE name = 'Head Quarters (HQ)'),
         count(*) FILTER (WHERE name = 'HQ')
    INTO long_n, short_n FROM ministries;
  IF long_n <> 1 OR short_n <> 0 THEN
    RAISE EXCEPTION 'Register should hold exactly one "Head Quarters (HQ)" and no "HQ"; found % and %.', long_n, short_n;
  END IF;
END $$;

-- ── The verifier ──────────────────────────────────────────────────────────
INSERT INTO ministry_verifiers (ministry, office_id, granted_by, note, starts_on, active)
SELECT 'Head Quarters (HQ)', o.id, 'migration_312',
       'The General Manager checks what the church centre books. Travel claims and personal entitlements start here and HQ has no standing committee, so without this the stage has nobody in it. Tied to the office so it follows the post.',
       CURRENT_DATE, TRUE
  FROM offices o
 WHERE o.name = 'General Manager'
   AND NOT EXISTS (
     SELECT 1 FROM ministry_verifiers v
      WHERE lower(v.ministry) = 'head quarters (hq)' AND v.office_id = o.id AND v.active
   );

-- ── Proof, against the claim that prompted this ───────────────────────────
DO $$
DECLARE staffed BOOL; gm_may BOOL; stranger_may BOOL; holder TEXT;
BEGIN
  SELECT user_email INTO holder
    FROM people p
    JOIN office_holdings h ON h.person_id = p.id AND h.term_end IS NULL
    JOIN offices o ON o.id = h.office_id AND o.name = 'General Manager';
  IF holder IS NULL OR holder = '' THEN
    RAISE EXCEPTION 'The General Manager office has no holder with a user_email, so this appointment would grant nothing.';
  END IF;

  staffed      := ministry_has_verifier(ARRAY['Head Quarters (HQ)'], 'EXCO Meeting');
  gm_may       := is_delegated_verifier(holder, 'Head Quarters (HQ)', 'EXCO Meeting');
  stranger_may := is_delegated_verifier('yay@lcm.org.my', 'Head Quarters (HQ)', 'EXCO Meeting');

  IF NOT staffed THEN
    RAISE EXCEPTION 'The stage still reports nobody in it.';
  END IF;
  IF NOT gm_may THEN
    RAISE EXCEPTION 'The stage reports staffed but % may not verify it -- the worst of both, since this closes the vacancy hatch.', holder;
  END IF;
  IF stranger_may THEN
    RAISE EXCEPTION 'The appointment granted the right too widely: the claimant may verify his own claim.';
  END IF;
END $$;

SELECT (SELECT name FROM ministries WHERE name ILIKE '%head quarters%')        AS register_entry,
       ministry_has_verifier(ARRAY['Head Quarters (HQ)'], 'EXCO Meeting')      AS stage_staffed,
       is_delegated_verifier('jeff.koit@lcm.org.my', 'Head Quarters (HQ)', 'EXCO Meeting') AS gm_may_verify,
       is_delegated_verifier('yay@lcm.org.my', 'Head Quarters (HQ)', 'EXCO Meeting')       AS claimant_may_verify;

COMMIT;
