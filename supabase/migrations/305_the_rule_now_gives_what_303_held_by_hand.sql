-- Remove the 2026 bonus hold, because the rule now gives the same figure.
--
-- Migration 303 held one pastor's 2026 thirteenth month at RM 3,450 with a
-- GROSS adjustment of RM 450, plus the EPF the rule puts on each half. It was
-- right at the time: 2026 bonuses were averaged over the months served,
-- migration 302 corrected her salary history, and the averaging read the
-- corrected rows and produced less than the December rate she was promised.
--
-- On 14 December 2026 Finance read the 2026 sheet and said the averaged
-- figures were wrong for everybody, not only for her -- a thirteenth month is
-- a thirteenth payment of the salary somebody is ON. The last-month rule now
-- starts in 2026 rather than 2027 (THIRTEENTH_BASE_FROM_YEAR), so her bonus
-- computes to RM 3,450 on its own.
--
-- Leaving the adjustment would pay the hold twice: RM 3,450 from the rule plus
-- RM 450 from the adjustment is RM 3,900, a bonus nobody decided. The EPF rows
-- would double in the same way, on both halves.
--
-- Checked before writing this: the rule gives 3,450.00 exactly, which is the
-- figure 303 set out to hold. Nothing else is removed -- the two hand-keyed
-- EPF_ER corrections on other people, and the 33 sen rounding on a third, are
-- Finance's own and have nothing to do with the rule.
--
-- Re-runnable: it deletes by the marker 303 wrote, so a second run finds
-- nothing and changes nothing.

begin;

delete from payroll_adjustments
 where year = 2026
   and month = 13
   and created_by = 'migration 303'
   and employee_id = (select id from payroll_employees where emp_no = 'EMP-194');

-- What is left on month 13 of 2026. Every row here should be Finance's own,
-- and none should say 'migration 303'.
select e.emp_no, a.category, a.amount, a.created_by
  from payroll_adjustments a
  join payroll_employees e on e.id = a.employee_id
 where a.year = 2026 and a.month = 13
 order by e.emp_no, a.category;

commit;
