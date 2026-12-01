-- Where somebody's increment count starts, when it is not where they joined.
--
-- The scale counts awards from the commencement date: first award the year
-- after, then one a year up the bands. That is right for almost everybody and
-- wrong for anybody who has crossed between scales. A parish worker who
-- becomes a pastor starts again at year 1 of the pastors' scale — Finance
-- settled that on 1 December 2026 — and nothing in the record could say so,
-- because `date_commenced` is still the day they joined as a parish worker
-- and has to stay that way: four other things read it, and moving it takes
-- months off the yearly sheet and can cancel a thirteenth month.
--
-- So: one nullable date meaning "count the current scale's awards from here".
-- Null, which is almost every row, means count from the commencement date and
-- nothing changes. It is read by the increment scale shown on the employee
-- form; the payroll arithmetic itself reads `increment_month_override` for
-- the cycle, and the two must agree where both are set.

alter table payroll_employees
  add column if not exists increment_count_from date;

comment on column payroll_employees.increment_count_from is
  'Where the current scale''s increment count starts, when that is not the '
  'commencement date — somebody who has crossed between the pastors'' scale '
  'and another begins again at year 1 from here. Null means count from '
  'date_commenced.';

-- The pastor reassigned from a parish-worker post on 1 November 2026. His
-- commencement date stays at 2023 for the sheet's sake; his pastor count
-- starts here, which puts his first award in July 2027 — the row migration
-- 296 already wrote.
update payroll_employees
   set increment_count_from = date '2026-11-01'
 where emp_no = 'EMP-038'
   and increment_count_from is distinct from date '2026-11-01';
