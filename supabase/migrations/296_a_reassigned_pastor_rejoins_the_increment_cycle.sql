-- A pastor reassigned from a contract to a permanent post.
--
-- Three things, for one person, decided by Finance on 1 December 2026.
--
-- 1. The record still said CONTRACT. It is a permanent post now. Employment
--    type no longer enters the payroll arithmetic at all — the EPF tier
--    stopped reading it in the same week as this — so the column is a record
--    of fact and a badge on the page, and it was wrong.
--
-- 2. The reassignment is treated as a new engagement for the purpose of the
--    annual increment, so the first award falls in July rather than January:
--    the letter of employment is dated in the second half of the year, and
--    that is the half the cycle follows. `increment_month_override` is the
--    column written for exactly this — a cycle carved by hand against what
--    the commencement date would otherwise give.
--
--    WHAT THIS DELIBERATELY DOES NOT DO. The obvious way to get a July cycle
--    is to move `date_commenced` to the reassignment. That date is read by
--    four other things, and moving it would take ten months of 2026 off the
--    yearly sheet and cancel the 2026 thirteenth month outright — six months
--    of service are needed before it is pro-rated, and a November start
--    leaves two. He worked all twelve. The override moves the cycle and
--    nothing else, so it is the one to use.
--
--    `previous_service_to` on this record is set to the day before the
--    reassignment while `date_commenced` is still the original date, which
--    cannot both be the current engagement. It is left as it is: there was
--    no break in service to record, so the right repair is to clear it, and
--    that is a decision about the record rather than about this change.
--
-- 3. The first award itself, dated 1 July 2027 and worth RM90 a month —
--    years one to seven of the scale. Written against whatever the salary
--    row in force says rather than a figure typed in here, so this file
--    carries the policy and not a person's pay.
--
-- Re-runnable: each statement is guarded on what it is about to write.

-- 1 ─────────────────────────────────────────────────────────────────────
update payroll_employees
   set employment_type = 'PERMANENT'
 where emp_no = 'EMP-038' and employment_type <> 'PERMANENT';

-- 2 ─────────────────────────────────────────────────────────────────────
update payroll_employees
   set increment_month_override = 7
 where emp_no = 'EMP-038'
   and increment_month_override is distinct from 7;

-- 3 ─────────────────────────────────────────────────────────────────────
insert into payroll_salary (
  employee_id, effective_from, base_salary,
  increment_carried, increment_current,
  experience_bonus, family_allowance, stm_allowance,
  reason, created_by)
select s.employee_id, date '2027-07-01', s.base_salary,
       s.increment_carried, s.increment_current + 90,
       s.experience_bonus, s.family_allowance, s.stm_allowance,
       'First annual increment after reassignment to a permanent post — '
         || 'RM90, years 1-7 of the scale, on the July cycle',
       'migration 296'
  from payroll_salary s
  join payroll_employees e on e.id = s.employee_id
 where e.emp_no = 'EMP-038'
   and s.effective_from <= date '2027-07-01'
   and not exists (
     select 1 from payroll_salary x
      where x.employee_id = s.employee_id
        and x.effective_from = date '2027-07-01')
 order by s.effective_from desc, s.created_at desc
 limit 1;

-- The trail, so the revision does not appear from nowhere.
insert into payroll_audit_log (action, entity, employee_id, detail, actor)
select 'SALARY_CHANGE', e.full_name, e.id,
       'Reassigned from contract to a permanent post. Increment cycle set to '
         || 'July by hand; first award RM90 effective 01 Jul 2027.',
       'migration 296'
  from payroll_employees e
 where e.emp_no = 'EMP-038'
   and not exists (
     select 1 from payroll_audit_log a
      where a.employee_id = e.id and a.actor = 'migration 296');
