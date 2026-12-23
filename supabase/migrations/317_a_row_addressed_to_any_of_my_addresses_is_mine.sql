-- 317: the ownership policies ask whether a row is mine, not whether it is
--      addressed to the exact address I happened to sign in with.
--
-- 316 taught the can_*() and is_*() predicates to resolve a second address, so
-- a person signing in with theirs is recognised and gets their role. That
-- fixed reading for anyone whose role grants it -- a Finance Executive signing
-- in either way now sees the same 118 directory records, 77 notifications, 30
-- vouchers. It did nothing for the 22 policies that compare a stored address
-- on the row, and those are all an ordinary member of staff has.
--
-- The live failure is on WRITING, and it is worse than a missing row. The
-- frontend resolves the profile (lib/user-profile) and therefore writes the
-- ACCOUNT address into applicant_email, submitted_by_email, created_by. The
-- INSERT policies check the address actually signed in with. The two differ,
-- so the insert is refused. Proven before writing this, as the signed-in role:
--
--   signed in with a member of staff's personal address,
--   INSERT INTO notifications (recipient_email) VALUES (<his own work address>)
--   -> new row violates row-level security policy
--
-- That is his own account address, refused to him. Filing leave, raising a
-- payment request or creating a task fails the same way for all 82 people.
--
-- WHY A SET, AND NOT JUST THE RESOLVED ADDRESS. Resolving one side would fix
-- the write (both sides would read as the account address) and still lose
-- rows addressed to a person's other address. The Treasurer is the proof: 14
-- of his notifications are addressed to treasurer@lcm.org.my, which migration
-- 309 turned from an account into a plain directory address. He reaches them
-- today only because TREASURER satisfies is_finance_admin_or_senior() and that
-- clause hands him every notification in the table. A member of staff has no
-- such clause. my_email_addresses() answers the question actually being asked:
-- a row addressed to any address of mine is mine.
--
-- my_email_addresses() is narrow on purpose -- the account address always, the
-- person's other addresses only when exactly one person holds that account,
-- and never an address that is somebody else's account. See 316.
--
-- The address test is `IN (SELECT unnest(my_email_addresses()))`. Postgres
-- evaluates a bare STABLE function per row inside a policy; as an
-- uncorrelated subquery it becomes an InitPlan and runs once for the whole
-- statement. Supabase document the same trick for auth.uid(), and these
-- predicates sit on tables read on every page. (`= ANY ((SELECT ...))` reads
-- as a subquery-as-set and fails on text = text[]; the unnest form is the one
-- that both type-checks and folds.)
--
-- Written out one policy at a time rather than rewritten by pattern. The
-- function bodies in 316 were all the identical literal and safe to replace
-- mechanically; these are twenty-two different expressions, and a regex over a
-- security boundary that silently matched the wrong sub-expression would be
-- indistinguishable from one that worked. ALTER POLICY, so the command, the
-- roles and any clause not named here are left exactly as they are.

BEGIN;

-- ── leave_applications ────────────────────────────────────────────────────
ALTER POLICY la_insert ON leave_applications
  WITH CHECK (lower(applicant_email) IN (SELECT unnest(my_email_addresses())));

ALTER POLICY la_read ON leave_applications
  USING (
    lower(applicant_email) IN (SELECT unnest(my_email_addresses()))
    OR is_finance_admin_or_senior()
    OR can_oversee_leave()
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(leave_applications.required_approvers) ra(value)
       WHERE lower(ra.value ->> 'email') IN (SELECT unnest(my_email_addresses()))
    )
  );

ALTER POLICY la_update ON leave_applications
  USING (
    lower(applicant_email) IN (SELECT unnest(my_email_addresses()))
    OR is_finance_admin_or_senior()
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(leave_applications.required_approvers) ra(value)
       WHERE lower(ra.value ->> 'email') IN (SELECT unnest(my_email_addresses()))
    )
  );

-- ── leave_approval_tokens ─────────────────────────────────────────────────
ALTER POLICY lat_insert_own ON leave_approval_tokens
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM leave_applications la
       WHERE la.id = leave_approval_tokens.leave_id
         AND lower(la.applicant_email) IN (SELECT unnest(my_email_addresses()))
    )
  );

-- ── loan_applications ─────────────────────────────────────────────────────
ALTER POLICY lapp_insert ON loan_applications
  WITH CHECK (lower(applicant_email) IN (SELECT unnest(my_email_addresses())));

ALTER POLICY lapp_read ON loan_applications
  USING (lower(applicant_email) IN (SELECT unnest(my_email_addresses()))
         OR is_finance_admin_or_senior());

-- ── notifications ─────────────────────────────────────────────────────────
ALTER POLICY notifications_insert_self ON notifications
  WITH CHECK (lower(recipient_email) IN (SELECT unnest(my_email_addresses())));

ALTER POLICY notifications_select ON notifications
  USING (lower(recipient_email) IN (SELECT unnest(my_email_addresses()))
         OR is_finance_admin_or_senior());

ALTER POLICY notifications_update ON notifications
  USING (lower(recipient_email) IN (SELECT unnest(my_email_addresses())));

-- ── people ────────────────────────────────────────────────────────────────
-- Already asked about all three columns, which is why a person signing in
-- with a second address could at least see their own record and nothing else.
ALTER POLICY people_read ON people
  USING (
    can_manage_people()
    OR lower(COALESCE(user_email, '')) IN (SELECT unnest(my_email_addresses()))
    OR lower(COALESCE(work_email, '')) IN (SELECT unnest(my_email_addresses()))
    OR lower(COALESCE(email, ''))      IN (SELECT unnest(my_email_addresses()))
  );

-- ── person_involvements ───────────────────────────────────────────────────
ALTER POLICY pi_read ON person_involvements
  USING (
    can_manage_people()
    OR EXISTS (
      SELECT 1 FROM people p
       WHERE p.id = person_involvements.person_id
         AND lower(COALESCE(p.user_email, '')) IN (SELECT unnest(my_email_addresses()))
    )
  );

-- ── purchase_requests ─────────────────────────────────────────────────────
ALTER POLICY pr_delete_own_while_submitted ON purchase_requests
  USING (lower(submitted_by_email) IN (SELECT unnest(my_email_addresses()))
         AND status = 'SUBMITTED');

ALTER POLICY pr_insert ON purchase_requests
  WITH CHECK (lower(submitted_by_email) IN (SELECT unnest(my_email_addresses())));

ALTER POLICY pr_select ON purchase_requests
  USING (NOT is_guest()
         OR lower(submitted_by_email) IN (SELECT unnest(my_email_addresses())));

ALTER POLICY pr_update_own_while_submitted ON purchase_requests
  USING      (lower(submitted_by_email) IN (SELECT unnest(my_email_addresses()))
              AND status = 'SUBMITTED')
  WITH CHECK (lower(submitted_by_email) IN (SELECT unnest(my_email_addresses()))
              AND status = 'SUBMITTED');

-- ── pv_number_pool ── a role lookup, not an ownership test ────────────────
ALTER POLICY pvpool_insert ON pv_number_pool
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_roles ur
       WHERE lower(ur.email) = lower((SELECT current_account_email()))
         AND ur.role = ANY (ARRAY['FINANCE_ADMIN', 'FINANCE_ADMIN_2', 'FINANCE_ADMIN_3'])
    )
  );

-- ── pvs ───────────────────────────────────────────────────────────────────
ALTER POLICY pvs_bam_roles_read ON pvs
  USING (
    pv_type = 'BAM'
    AND EXISTS (
      SELECT 1 FROM user_roles
       WHERE lower(user_roles.email) = lower((SELECT current_account_email()))
         AND user_roles.role = ANY (ARRAY['BUILDING_MANAGER', 'BAM_COMMITTEE'])
    )
  );

ALTER POLICY pvs_submitter_read ON pvs
  USING (lower(submitted_by_email) IN (SELECT unnest(my_email_addresses())));

-- ── replacement_days_earned ───────────────────────────────────────────────
ALTER POLICY rde_read ON replacement_days_earned
  USING (lower(employee_email) IN (SELECT unnest(my_email_addresses()))
         OR is_finance_admin_or_senior()
         OR can_oversee_leave());

-- ── role_switch_grants ────────────────────────────────────────────────────
ALTER POLICY role_switch_grants_own_read ON role_switch_grants
  USING (lower(user_email) IN (SELECT unnest(my_email_addresses()))
         OR is_finance_admin_or_senior());

-- ── tasks ─────────────────────────────────────────────────────────────────
ALTER POLICY tasks_delete ON tasks
  USING (lower(created_by) IN (SELECT unnest(my_email_addresses())));

ALTER POLICY tasks_insert ON tasks
  WITH CHECK (lower(created_by) IN (SELECT unnest(my_email_addresses())));

-- ── Proof ─────────────────────────────────────────────────────────────────
DO $do$
DECLARE still_raw INT;
BEGIN
  SELECT count(*) INTO still_raw
    FROM pg_policies
   WHERE schemaname = 'public'
     AND (COALESCE(qual, '') LIKE '%auth.jwt()%' OR COALESCE(with_check, '') LIKE '%auth.jwt()%');
  IF still_raw <> 0 THEN
    RAISE EXCEPTION '% policy/policies still read the login address raw.', still_raw;
  END IF;
END $do$;

SELECT (SELECT count(*) FROM pg_policies WHERE schemaname='public'
          AND (COALESCE(qual,'') LIKE '%auth.jwt()%' OR COALESCE(with_check,'') LIKE '%auth.jwt()%'))
         AS policies_still_raw,
       (SELECT count(*) FROM pg_policies WHERE schemaname='public'
          AND (COALESCE(qual,'') LIKE '%my_email_addresses%' OR COALESCE(with_check,'') LIKE '%my_email_addresses%'))
         AS policies_on_the_address_set,
       (SELECT count(*) FROM pg_policies WHERE schemaname='public'
          AND (COALESCE(qual,'') LIKE '%current_account_email%' OR COALESCE(with_check,'') LIKE '%current_account_email%'))
         AS policies_on_the_resolved_account;

COMMIT;
