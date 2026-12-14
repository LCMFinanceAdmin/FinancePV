-- Holding one 2026 thirteenth month at the figure it was going to be paid.
--
-- Migration 302 gave a pastor the salary rows she was really on, so that her
-- EPF would stop being counted twice. It worked, and it had a consequence
-- nobody asked for: the 2026 thirteenth month is averaged over the months
-- served, the averaging reads salary rows, and rows that had become true
-- averaged to less than the December rate the bonus was going to be paid at.
-- Her bonus fell by RM450.
--
-- The church's position, December 2026, is that 2026 bonuses do not move --
-- see THIRTEENTH_RULES_FROM_YEAR, set when two other faults were found with
-- the December run already in flight. A correction to a salary HISTORY is not
-- a rule change and slips past that gate, which is how this got through.
-- Finance asked for it to be held. So it is held.
--
-- THREE CORRECTIONS, NOT ONE. A GROSS correction deliberately does not move
-- EPF with it, which is the whole lesson of the fault 302 was repairing: the
-- last person to hold a figure this way moved the gross, keyed EPF to match,
-- and left a pair that came apart the moment the rate rule beneath them
-- changed. So the statutory figures are carried explicitly, and they are
-- carried to what the RULE gives on the held gross -- 11% and 16% of it --
-- rather than to a number chosen by hand. `npm run audit:adjustments` checks
-- exactly that, and stays quiet on these three.
--
-- SOCSO, EIS and SKBBK need nothing: none is contributed on a bonus. PCB
-- needs nothing either; bonus tax begins in 2027 with the rest of the rules.
--
-- This is a 2026 row and 2026 only. Her 2027 bonus is the December rate under
-- the current-rate rule, which is the same figure by a different route.
--
-- Re-runnable: each correction is guarded on its own category.

insert into payroll_adjustments (employee_id, year, month, category, amount, reason, created_by)
select e.id, 2026, 13, v.category, v.amount, v.reason, 'migration 303'
  from payroll_employees e
  cross join (values
    ('GROSS'::text, 450.00,
     'Bonus held at the December rate. The salary history was corrected after '
       || 'the fact and 2026 bonuses do not move.'),
    ('EPF_EE', 51.00,
     'EPF onto the held bonus — 11% of it, as the rule gives, not a figure '
       || 'chosen by hand.'),
    ('EPF_ER', 74.00,
     'EPF onto the held bonus — 16% of it, as the rule gives, not a figure '
       || 'chosen by hand.')
  ) as v(category, amount, reason)
 where e.emp_no = 'EMP-194'
   and not exists (
     select 1 from payroll_adjustments a
      where a.employee_id = e.id and a.year = 2026 and a.month = 13
        and a.category = v.category);

insert into payroll_audit_log (action, entity, employee_id, detail, actor)
select 'SALARY_CHANGE', e.full_name, e.id,
       'The 2026 thirteenth month held at the December rate after the salary '
         || 'history was corrected. EPF carried with it at the rule''s rates.',
       'migration 303'
  from payroll_employees e
 where e.emp_no = 'EMP-194'
   and not exists (
     select 1 from payroll_audit_log a
      where a.employee_id = e.id and a.actor = 'migration 303');
