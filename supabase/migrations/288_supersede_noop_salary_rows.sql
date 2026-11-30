-- Salary rows that revised nothing.
--
-- 49 of the 66 rows on record for active staff change no figure and no
-- qualification against the row before them: one per person from the
-- September 2026 import, and more from the employee-edit path before it
-- learned to refuse a no-op. The Revision History reads as a year of activity
-- that did not happen.
--
-- They are not merely untidy. A row dated into a later increment period makes
-- the app believe an award was made in that period, which puts last year's
-- increment under this year's heading — the fault 287's sibling in page.tsx
-- had just been fixed. Two rows are in that state today.
--
-- Not deleted: moved. A salary row is a payroll record and the church may be
-- asked about one years from now, so these go to an archive table that keeps
-- every column, with the date and the reason. Putting them back is an INSERT
-- ... SELECT away, and the comment below says so.
--
-- Checked before writing this: nothing in the database references
-- payroll_salary — no foreign key, and no column anywhere holding a salary id
-- — and across 1,451 employee-months of 2026 and 2027 not one month's pay
-- changes when these rows are removed. The figures are identical to the row
-- before them by definition; what changes is only which effective date is in
-- force, and that was checked against the increment period month by month.

BEGIN;

CREATE TABLE IF NOT EXISTS payroll_salary_superseded (
  LIKE payroll_salary INCLUDING DEFAULTS INCLUDING COMMENTS
);

ALTER TABLE payroll_salary_superseded
  ADD COLUMN IF NOT EXISTS archived_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS archived_reason TEXT;

COMMENT ON TABLE payroll_salary_superseded IS
  'Salary rows removed from payroll_salary because they revised nothing. Kept '
  'whole so a payroll question years from now can still be answered. To put one '
  'back: INSERT INTO payroll_salary SELECT <columns> FROM payroll_salary_superseded '
  'WHERE id = ...;';

ALTER TABLE payroll_salary_superseded ENABLE ROW LEVEL SECURITY;

-- The same people who may read a salary row may read one that was taken out,
-- minus the employee's own view: this is bookkeeping about the record rather
-- than a figure anybody was paid, and an archived duplicate of their own
-- salary appearing on their page would raise a question with no answer.
DROP POLICY IF EXISTS pss_read ON payroll_salary_superseded;
CREATE POLICY pss_read ON payroll_salary_superseded
  FOR SELECT TO authenticated
  USING (can_manage_payroll() OR can_oversee_payroll());

DROP POLICY IF EXISTS pss_write ON payroll_salary_superseded;
CREATE POLICY pss_write ON payroll_salary_superseded
  FOR ALL TO authenticated
  USING (can_manage_payroll()) WITH CHECK (can_manage_payroll());

GRANT SELECT, INSERT, UPDATE, DELETE ON payroll_salary_superseded TO authenticated;

-- ---------------------------------------------------------------------------
-- The rows themselves
-- ---------------------------------------------------------------------------
-- A row is superseded when every figure and the qualification match the row
-- immediately before it for the same employee. The earlier row is the one that
-- introduced those figures, so the earlier row is the one that stays.
--
-- Active employees only. A leaver's history is closed and is left exactly as
-- it was found.
CREATE TEMP TABLE noop_rows ON COMMIT DROP AS
WITH r AS (
  SELECT s.id, s.employee_id, s.effective_from,
         s.base_salary, s.increment_carried, s.increment_current,
         s.experience_bonus, s.family_allowance, s.stm_allowance, s.qualification_code,
         LAG(s.base_salary)        OVER w AS p_base,
         LAG(s.increment_carried)  OVER w AS p_carried,
         LAG(s.increment_current)  OVER w AS p_current,
         LAG(s.experience_bonus)   OVER w AS p_exp,
         LAG(s.family_allowance)   OVER w AS p_fam,
         LAG(s.stm_allowance)      OVER w AS p_stm,
         LAG(s.qualification_code) OVER w AS p_qual
    FROM payroll_salary s
    JOIN payroll_employees e ON e.id = s.employee_id
   WHERE e.status = 'ACTIVE'
  WINDOW w AS (PARTITION BY s.employee_id ORDER BY s.effective_from)
)
SELECT id FROM r
 WHERE p_base IS NOT NULL
   AND base_salary       = p_base
   AND increment_carried = p_carried
   AND increment_current = p_current
   AND experience_bonus  = p_exp
   AND family_allowance  = p_fam
   AND stm_allowance     = p_stm
   AND COALESCE(qualification_code, '') = COALESCE(p_qual, '');

-- Nobody is left without a salary. A superseded row has a predecessor by
-- definition, so every employee keeps at least the row that set their figures
-- — but the cost of being wrong about that is somebody with no pay on record,
-- so it is checked rather than reasoned about.
DO $$
DECLARE orphaned INT;
BEGIN
  SELECT count(*) INTO orphaned
    FROM payroll_employees e
   WHERE e.status = 'ACTIVE'
     AND EXISTS (SELECT 1 FROM payroll_salary s WHERE s.employee_id = e.id)
     AND NOT EXISTS (
       SELECT 1 FROM payroll_salary s
        WHERE s.employee_id = e.id
          AND s.id NOT IN (SELECT id FROM noop_rows));
  IF orphaned > 0 THEN
    RAISE EXCEPTION 'Refusing: % active employees would be left with no salary row', orphaned;
  END IF;
END;
$$;

INSERT INTO payroll_salary_superseded
SELECT s.*, NOW(),
       'Revised nothing against the row before it — tidied 30 November 2026.'
  FROM payroll_salary s
 WHERE s.id IN (SELECT id FROM noop_rows);

DELETE FROM payroll_salary WHERE id IN (SELECT id FROM noop_rows);

COMMIT;
