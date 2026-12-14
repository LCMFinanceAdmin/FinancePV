-- The salary she was actually on, instead of corrections standing in for it.
--
-- WHAT WAS WRONG. Two pastors aged 60 to 69 were having their EPF counted
-- twice. Until 1 December 2026 the EPF tier was chosen by employment type, so
-- a pastor on a contract computed at nil from the employee and 7% from the
-- church whatever their age. Somebody keyed the difference onto the yearly
-- sheet by hand, month after month -- "Changed on the yearly sheet from 0.00
-- to 231.00" -- and the sheet read correctly.
--
-- Then the rule was repaired: a pastor under 70 is now computed at the full
-- 11% and 16% by the formula itself. Corrections are applied AFTER the
-- formulas and never fed back into them, which is the right design and the
-- reason this landed as a double count rather than as nothing. Across 2026
-- one was over by RM4,953 and RM4,043, the other by RM5,693 and RM4,652.
--
-- Nobody else carries an EPF correction of this kind. The five who do are
-- either under 60 or past 70, so the rule change did not touch them and
-- their corrections still mean what they meant.
--
-- WHAT THIS DOES. It removes the need for the corrections rather than
-- re-pointing them, which Finance chose on 14 December 2026.
--
-- EMP-194's salary row begins in August and is read backwards over the whole
-- year, so January to April showed a gross she was never on. A GROSS
-- correction patched the figure and -- deliberately -- did not move EPF with
-- it, which is why EPF had to be keyed by hand as well, and SOCSO after it.
-- Give her the two salary rows she was really on and all four categories of
-- correction become unnecessary at once: every statutory figure then falls
-- out of the formulas, and the record says what she earned instead of saying
-- something else with a note underneath.
--
-- NO FIGURE IS TYPED HERE. The rows are derived from what is already on the
-- record -- the imported row, and the GROSS correction that says how much
-- lower January was -- because this repository is public and a salary keyed
-- into a migration would stay in its history.
--
-- Applied 14 December 2026. Numbered 299 when it was run and renumbered to
-- 302 on merge, another session having taken 299 to 301 the same week; the
-- statements are unchanged and are guarded, so the number is a filename and
-- nothing more.
--
-- Re-runnable: each insert is guarded on its own effective date.

-- 1. The salary from May, which is the imported row under its real date ──
insert into payroll_salary (
  employee_id, effective_from, base_salary, increment_carried, increment_current,
  experience_bonus, family_allowance, stm_allowance, reason, created_by)
select s.employee_id, date '2026-05-01', s.base_salary,
       s.increment_carried, s.increment_current, s.experience_bonus,
       s.family_allowance, s.stm_allowance,
       'The salary in force from May 2026, recorded against its own date rather '
         || 'than left to a row dated August read backwards',
       'migration 299'
  from payroll_salary s
 where s.employee_id = (select id from payroll_employees where emp_no = 'EMP-194')
   and s.effective_from = date '2026-08-01'
   and not exists (
     select 1 from payroll_salary x
      where x.employee_id = s.employee_id and x.effective_from = date '2026-05-01');

-- 2. The salary from January, lower by exactly what the correction said ──
insert into payroll_salary (
  employee_id, effective_from, base_salary, increment_carried, increment_current,
  experience_bonus, family_allowance, stm_allowance, reason, created_by)
select s.employee_id, date '2026-01-01',
       s.base_salary + a.amount,          -- the GROSS correction is negative
       s.increment_carried, s.increment_current, s.experience_bonus,
       s.family_allowance, s.stm_allowance,
       'The salary in force from January 2026, taken from the gross correction '
         || 'that stood in for it',
       'migration 299'
  from payroll_salary s
  join payroll_adjustments a
    on a.employee_id = s.employee_id and a.year = 2026 and a.month = 1
   and a.category = 'GROSS'
 where s.employee_id = (select id from payroll_employees where emp_no = 'EMP-194')
   and s.effective_from = date '2026-08-01'
   and not exists (
     select 1 from payroll_salary x
      where x.employee_id = s.employee_id and x.effective_from = date '2026-01-01');

-- 3. Every correction on her 2026 sheet, which now has nothing to correct ─
delete from payroll_adjustments
 where employee_id = (select id from payroll_employees where emp_no = 'EMP-194')
   and year = 2026;

-- 4. And the other pastor's, where the formula alone is now right ────────
delete from payroll_adjustments
 where employee_id = (select id from payroll_employees where emp_no = 'EMP-015')
   and year = 2026
   and category in ('EPF_EE', 'EPF_ER');

-- The trail, so two sheets do not change overnight without a reason.
insert into payroll_audit_log (action, entity, employee_id, detail, actor)
select 'SALARY_CHANGE', e.full_name, e.id,
       case when e.emp_no = 'EMP-194'
            then 'Salary rows recorded for January and May 2026; the gross, EPF '
              || 'and SOCSO corrections that stood in for them removed.'
            else 'EPF corrections for 2026 removed -- the rate rule now produces '
              || 'the same figures unaided.' end,
       'migration 299'
  from payroll_employees e
 where e.emp_no in ('EMP-194', 'EMP-015')
   and not exists (
     select 1 from payroll_audit_log a
      where a.employee_id = e.id and a.actor = 'migration 299');
