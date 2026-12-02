-- A transfer the directory had not been told about.
--
-- Payroll recorded a reassignment on 1 November 2026 and the salary moved
-- with it. The directory still had the pastor at his previous congregation,
-- with no dates on the posting at all — so the statement printed one church
-- and the People Directory another, and the only reason anybody noticed is
-- that the statement started reading both.
--
-- Three writes, for one person.
--
--   1. The old posting is ENDED, not deleted. A posting is a period; ending
--      it keeps the fact that it happened, which is the whole point of
--      holding postings as periods rather than as a tick against a church.
--      Its start date stays empty because nobody has said what it is, and a
--      date invented here would be indistinguishable from a recorded one.
--
--   2. The new posting is added, from the day the reassignment took effect.
--      The previous one ends the day before it, so the two do not overlap.
--
--   3. `people.congregation_id` follows. It is the field the rest of the
--      app reads — the directory pages, and the leave chain, which sends a
--      pastor's leave to the Pastor in Charge of the congregation he serves.
--      His leave will now go to the new church's; he is Pastor in Charge of
--      neither, so nothing else moves with him.
--
-- Re-runnable: every statement is guarded on what it is about to write.

-- 1 ─────────────────────────────────────────────────────────────────────
update person_congregations
   set end_date = date '2026-10-31',
       is_primary = false
 where person_id = (select p.id from people p
                     where p.payroll_employee_id =
                       (select id from payroll_employees where emp_no = 'EMP-038'))
   and congregation_id = (select id from congregations where name = 'Kajang Lutheran Church')
   and end_date is null;

-- 2 ─────────────────────────────────────────────────────────────────────
insert into person_congregations (person_id, congregation_id, is_primary, start_date)
select p.id,
       (select id from congregations where name = 'Permai Lutheran Church'),
       true, date '2026-11-01'
  from people p
 where p.payroll_employee_id = (select id from payroll_employees where emp_no = 'EMP-038')
   and not exists (
     select 1 from person_congregations x
      where x.person_id = p.id
        and x.congregation_id = (select id from congregations where name = 'Permai Lutheran Church')
        and x.start_date = date '2026-11-01');

-- 3 ─────────────────────────────────────────────────────────────────────
update people
   set congregation_id = (select id from congregations where name = 'Permai Lutheran Church')
 where payroll_employee_id = (select id from payroll_employees where emp_no = 'EMP-038')
   and congregation_id is distinct from
       (select id from congregations where name = 'Permai Lutheran Church');
