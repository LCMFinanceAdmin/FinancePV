-- Restore one salary row to the base on the appointment row.
--
-- A base salary is the figure somebody was appointed on. It does not move;
-- what accumulates on top of it is the increment. This row held a base above
-- the appointment figure on the same employee's earliest row, because an
-- import split a single gross back into components and left part of the
-- accumulated increment in the base.
--
-- The difference moves to increment_carried, which is where increments
-- awarded in earlier years live. The gross is untouched -- this moves an
-- amount between two columns of one row and changes nothing anybody is paid,
-- and the block below refuses to commit if that stops being true.
--
-- Scoped to this one row deliberately. Other rows in the table also differ
-- from their earliest base and are not this problem: mostly the earliest row
-- is itself the bad record, an undecomposed import or a zero placeholder,
-- with a later row already holding the correct split. A blanket rule would
-- write negative increments onto those. They go to Finance as a worksheet to
-- be read one at a time -- scripts/salary-split-worksheet.ts.
BEGIN;

DO $$
DECLARE
  v_id        UUID;
  v_base      NUMERIC;
  v_carried   NUMERIC;
  v_gross_was NUMERIC;
  v_gross_now NUMERIC;
BEGIN
  SELECT s.id, s.base_salary, s.increment_carried,
         s.base_salary + s.increment_carried + s.increment_current
           + s.experience_bonus + s.family_allowance + s.stm_allowance
    INTO v_id, v_base, v_carried, v_gross_was
    FROM payroll_salary s
    JOIN payroll_employees e ON e.id = s.employee_id
   WHERE e.emp_no = 'EMP-001'
     AND s.effective_from = DATE '2026-01-01';

  IF v_id IS NULL THEN
    RAISE NOTICE 'EMP-001 has no row effective 2026-01-01; nothing to do.';
    RETURN;
  END IF;

  -- Already done, or already moved on. Either way this is not the row the
  -- figures above describe, so it is left alone rather than adjusted blind.
  IF v_base <> 4100 OR v_carried <> 160 THEN
    RAISE NOTICE 'EMP-001 2026-01-01 reads base % / carried %, not 4100 / 160. Left alone.',
      v_base, v_carried;
    RETURN;
  END IF;

  UPDATE payroll_salary
     SET base_salary       = 4000,
         increment_carried = increment_carried + 100,
         reason            = 'Base restored to the 2023 appointment figure of '
                          || 'RM4,000; the RM100 the September import had left in '
                          || 'the base moved to accumulated increments. Gross '
                          || 'unchanged at RM4,340.'
   WHERE id = v_id;

  SELECT s.base_salary + s.increment_carried + s.increment_current
           + s.experience_bonus + s.family_allowance + s.stm_allowance
    INTO v_gross_now
    FROM payroll_salary s WHERE s.id = v_id;

  -- The one thing that must not have happened. A correction to how a salary is
  -- described is not a correction to what somebody is paid, and if those two
  -- have come apart the whole transaction goes back.
  IF v_gross_now <> v_gross_was THEN
    RAISE EXCEPTION 'Gross changed from % to %. Refusing.', v_gross_was, v_gross_now;
  END IF;

  RAISE NOTICE 'EMP-001 2026-01-01: base 4100 -> 4000, carried 160 -> 260, gross % unchanged.',
    v_gross_now;
END $$;

COMMIT;
