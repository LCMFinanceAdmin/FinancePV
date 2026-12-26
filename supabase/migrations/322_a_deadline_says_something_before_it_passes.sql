-- A deadline that says something before it passes.
--
-- The list has shown how close a task is since the day it had deadlines; what
-- it could not do was tell anybody who was not looking at it. This is the
-- nightly job that does.
--
-- IN-APP, NOT PUSH. The house pattern for a scheduled reminder is a plpgsql
-- function on pg_cron writing to `notifications` -- fn_fd_maturity_reminders
-- is the one that already exists -- and SQL cannot reach the push service
-- without pg_net, which this project does not have installed. A notification
-- in the bell is what a reminder is here. Adding push later means pg_net and
-- an edge function; the rule below would not change.
--
-- THE THREE-DAY WINDOW IS WRITTEN TWICE. Once here and once as SOON_DAYS in
-- lib/tasks.ts, which colours the row and counts what needs attention on the
-- dashboard. They must move together: a list that turns a task amber while
-- the reminder stays quiet about the same date is two opinions about one
-- deadline, and the one nobody checks is the one that is wrong.

-- Which task a notification is about. `pv_id` beside it is a voucher's, and
-- borrowing it would give the bell a link to a payment that does not exist.
alter table notifications
  add column if not exists task_id uuid references tasks(id) on delete cascade;

create index if not exists notifications_task_idx on notifications (task_id, created_at);

create or replace function fn_task_deadline_reminders()
returns void
language plpgsql
security definer
set search_path = public
as $fn$
DECLARE
  -- Keep in step with SOON_DAYS in lib/tasks.ts.
  v_soon_days CONSTANT INT := 3;
  v_task   RECORD;
  v_person TEXT;
  v_days   INT;
  v_when   TEXT;
BEGIN
  FOR v_task IN
    SELECT t.id, t.description, t.due_date, t.assigned_to, t.created_by, t.shared_with,
           (t.due_date - CURRENT_DATE)::INT AS days_left
      FROM tasks t
     WHERE t.done = false
       AND t.due_date IS NOT NULL
       -- Overdue included: a deadline that has passed is the one worth
       -- saying most, and it keeps being said until the task is ticked.
       AND t.due_date <= CURRENT_DATE + v_soon_days
  LOOP
    v_days := v_task.days_left;
    v_when := CASE
      WHEN v_days < -1 THEN 'is ' || (-v_days) || ' days overdue'
      WHEN v_days = -1 THEN 'was due yesterday'
      WHEN v_days = 0  THEN 'is due today'
      WHEN v_days = 1  THEN 'is due tomorrow'
      ELSE 'is due in ' || v_days || ' days'
    END;

    -- Everybody the task is on: whoever it was given to, whoever raised it,
    -- and anybody it was shared with. The same people the list shows it to.
    FOR v_person IN
      SELECT DISTINCT lower(trim(e))
        FROM unnest(
               ARRAY[v_task.assigned_to, v_task.created_by]
               || COALESCE(v_task.shared_with, '{}'::text[])
             ) AS e
       WHERE COALESCE(trim(e), '') <> ''
    LOOP
      -- Once a day per person per task. Twenty hours rather than
      -- twenty-four, so a job that runs a few minutes late one night does
      -- not skip that day altogether.
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM notifications n
         WHERE n.type = 'task_due'
           AND n.task_id = v_task.id
           AND lower(n.recipient_email) = v_person
           AND n.created_at > NOW() - INTERVAL '20 hours'
      );

      INSERT INTO notifications (recipient_email, type, task_id, message, read, created_at)
      VALUES (v_person, 'task_due', v_task.id,
              '"' || v_task.description || '" ' || v_when
                || ' (' || TO_CHAR(v_task.due_date, 'DD Mon') || ').',
              false, NOW());
    END LOOP;
  END LOOP;
END;
$fn$;

-- Half past midnight UTC, which is half past eight in the morning here: the
-- reminder is waiting when somebody opens the app, rather than arriving in
-- the middle of their night.
SELECT cron.unschedule('task-deadline-reminders')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'task-deadline-reminders');

SELECT cron.schedule('task-deadline-reminders', '30 0 * * *',
                     $job$SELECT fn_task_deadline_reminders()$job$);
