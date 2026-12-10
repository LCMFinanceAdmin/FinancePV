-- Top up the three 2027 PCB figures the audit found short.
--
-- npm run audit:pcb for 2027 found three people withholding less than the
-- year owes. The figures keyed are raised to the audit's recommendation,
-- which is the next whole ringgit above the exact monthly figure plus one:
-- over-withholding is refunded to the employee, under-withholding is charged
-- to the church.
--
--   EMP-059   56 -> 63    exact 61.20   was short RM 62.40 over the year
--   EMP-063   70 -> 77    exact 75.60   was short RM 67.20
--   EMP-181  200 -> 211   exact 209.70  was short RM 116.40
--
-- ONLY 2027. The 2026 book is closed, by the church's decision -- the year
-- was being finalised when these were found, and a figure that moves under a
-- run in progress is a surprise in somebody's pay rather than a correction.
-- So every statement here carries `year = 2027`, and one of these three has a
-- 2026 row that must not move.
--
-- fixed_pcb is NOT touched, deliberately. It is the standing monthly figure
-- and it carries no year, so writing to it would reach back into 2026 and
-- forward into every year after. That mistake was made once already on this
-- payroll. The year's figures live in payroll_sheet_pcb, which is keyed by
-- year and month, and that is the only table this migration writes to.
--
-- Month 13 is deliberately left unkeyed. From 2027 the tax a bonus carries is
-- computed -- see THIRTEENTH_RULES_FROM_YEAR in lib/payroll/calc.ts -- and a
-- figure keyed against the month would win over the computation.
--
-- Safe to re-run: it sets an absolute amount rather than adding to one.

begin;

update payroll_sheet_pcb p
   set amount = v.amount
  from (values
          ('EMP-059',  63::numeric),
          ('EMP-063',  77::numeric),
          ('EMP-181', 211::numeric)
       ) as v(emp_no, amount)
  join payroll_employees e on e.emp_no = v.emp_no
 where p.employee_id = e.id
   and p.year = 2027
   and p.month between 1 and 12;

-- What moved, and proof nothing else did. A count other than 36 here, or any
-- 2026 row in the second block, means stop and look before committing.
select 'changed' as check, p.year, count(*) as rows,
       string_agg(distinct e.emp_no || '=' || p.amount, ', ' order by e.emp_no || '=' || p.amount) as amounts
  from payroll_sheet_pcb p
  join payroll_employees e on e.id = p.employee_id
 where e.emp_no in ('EMP-059','EMP-063','EMP-181')
   and p.year = 2027
 group by p.year;

select 'untouched 2026' as check, p.year, count(*) as rows,
       string_agg(e.emp_no || '=' || p.amount, ', ') as amounts
  from payroll_sheet_pcb p
  join payroll_employees e on e.id = p.employee_id
 where e.emp_no in ('EMP-059','EMP-063','EMP-181')
   and p.year <> 2027
 group by p.year;

commit;
