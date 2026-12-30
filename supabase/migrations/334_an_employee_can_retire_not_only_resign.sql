-- An employee can retire, not only resign.
--
-- payroll_employees.status has been ACTIVE | RESIGNED since migration 046,
-- with nothing to stop a third value and nothing to say one was allowed. LCM
-- retires its people -- 70 in a ministry role, 60 otherwise -- and recording
-- that as a resignation says something untrue about why they left, which is
-- the one thing a leaving record is for.
--
-- Nothing here changes a figure. The date column already holds the last day
-- worked, the payroll run already stops at it (owedForRunMonth) and the
-- salary statement already prorates the leaving month and pays nothing after
-- (monthDays). All that was missing was a second reason for the same event.
--
-- The CHECK is new, not a tightening: the column never had one. Production
-- holds 85 ACTIVE and 3 RESIGNED, so it admits every row as it stands.
-- Written NOT VALID and validated separately so the table is not rewritten
-- under a lock while a payroll run might be reading it.

BEGIN;

ALTER TABLE payroll_employees
  DROP CONSTRAINT IF EXISTS payroll_employees_status_known;

ALTER TABLE payroll_employees
  ADD CONSTRAINT payroll_employees_status_known
  CHECK (status IN ('ACTIVE', 'RESIGNED', 'RETIRED')) NOT VALID;

ALTER TABLE payroll_employees
  VALIDATE CONSTRAINT payroll_employees_status_known;

COMMENT ON COLUMN payroll_employees.status IS
  'ACTIVE | RESIGNED | RETIRED. The reason somebody left, not the event: '
  'resigned_date is what decides whether they have gone. See '
  'lib/payroll/employment.ts, which every list asking "who is here today" reads.';

-- Named for resignation because that was the only way to leave when migration
-- 046 wrote it, and three records already carry it. Renaming it would touch
-- the run, the statement, the sheet verifier and the arrears script for no
-- change in meaning, so the column keeps its name and states what it holds.
COMMENT ON COLUMN payroll_employees.resigned_date IS
  'The last day worked, whatever the reason -- a retirement date as much as a '
  'resignation one. The day itself is worked, so it is paid. May be in the '
  'future: a leaving date that has not arrived is somebody still on the '
  'payroll, and every list is expected to read it that way.';

COMMIT;

-- What it looks like afterwards.
SELECT status, count(*) AS people,
       count(*) FILTER (WHERE resigned_date IS NOT NULL) AS with_a_last_day,
       count(*) FILTER (WHERE resigned_date > current_date) AS still_to_come
FROM payroll_employees
GROUP BY status
ORDER BY status;
