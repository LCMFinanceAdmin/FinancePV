-- 334: a correction stops keeping its own copy of the voucher's status.
--
-- 329 gave payroll_salary_corrections a snapshot of the voucher it is paid
-- on: pv_id, pv_no, pv_status, raised_at, raised_by. Four of those five are
-- facts about the raising, fixed the moment it happened. pv_status is not.
-- It is the voucher's, and the voucher moves -- GM review, the signatories,
-- paid -- while the copy sits where it was written.
--
-- The first correction raised in production proved it goes stale on the same
-- afternoon, not eventually: the row stored PENDING while the pvs row for the
-- same voucher already read REVIEWED, because a Finance Executive raised it
-- and Finance Review passes straight through. Nothing refreshed it, and
-- nothing ever would have.
--
-- Nothing reads it today, which is the only reason this was never visible and
-- exactly why it is worth taking out now: a column that lies is harmless only
-- until somebody believes it. The Corrections page now reads the status from
-- pvs on pv_id when it loads the list, which is where every other page in the
-- app gets a voucher's state from.
--
-- pv_id and pv_no both stay. pv_id is what the page joins on; pv_no is what
-- keeps the voucher identifiable in words if the pvs row is ever hard-deleted
-- and the join has nothing left to find.
--
-- Reversible: re-adding the column is one ALTER. Re-populating it is not, and
-- would not be worth doing -- the figures it would be filled from are the live
-- ones it was supposed to be a copy of.

ALTER TABLE IF EXISTS payroll_salary_corrections
  DROP COLUMN IF EXISTS pv_status;

-- COMMENT ON has no IF EXISTS of its own, so the same guard the ALTER above
-- carries is spelled out here rather than left to luck on a fresh database.
DO $$
BEGIN
  IF to_regclass('public.payroll_salary_corrections') IS NOT NULL THEN
    COMMENT ON COLUMN payroll_salary_corrections.pv_id IS
      'The voucher this correction is paid on. The status is NOT copied here: '
      'read it from pvs on this id, which is the only place it is current. '
      'NULL until a voucher is raised, and after a hard delete of one.';

    COMMENT ON COLUMN payroll_salary_corrections.pv_no IS
      'The voucher''''s number as it was raised. Kept beside pv_id so a '
      'correction still names its voucher in words if the pvs row is ever '
      'deleted.';
  END IF;
END $$;
