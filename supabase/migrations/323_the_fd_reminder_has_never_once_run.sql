-- The FD maturity reminder has never once run.
--
-- fn_fd_maturity_reminders() is scheduled nightly and cron has recorded 187
-- successes. It has never sent anything, and could not have:
--
--   It reads `profiles`, which does not exist in this database. Six runs in
--   2026 failed with exactly that error; the rest "succeeded" because the
--   outer loop matched no certificate, so the statement that would have
--   thrown was never reached. plpgsql does not check a query it does not run.
--
--   It writes `user_email`, `title` and `link` to `notifications`, which has
--   none of those columns. It has `recipient_email`, `type`, `pv_no`,
--   `pv_id`, `message`, `read` and `created_at`.
--
-- So the first time a fixed deposit came within seven days of maturing, the
-- job would have thrown and nobody would have been told. A nightly job
-- reporting success while being incapable of its job is worse than one that
-- is plainly switched off.
--
-- WHAT IS FIXED HERE is the code: the roles come from `user_roles`, and the
-- notification is written to the columns that exist, with the title folded
-- into the message because there is nowhere else for it. The certificate
-- number stays in the text, which is what the twenty-hour guard matches on
-- and what makes the reminder readable.
--
-- WHAT IS NOT FIXED, because it is not code: none of the nine active
-- certificates has a maturity date in the future. The outer loop will go on
-- matching nothing until Finance records them, and this job will go on
-- quietly doing nothing — correctly, now, but still nothing.

create or replace function fn_fd_maturity_reminders()
returns void
language plpgsql
security definer
set search_path = public
as $fn$
DECLARE
  v_cert   RECORD;
  v_admin  RECORD;
  v_label  TEXT;
  v_days   INT;
  v_amt    NUMERIC;
BEGIN
  FOR v_cert IN
    SELECT
      c.id, c.certificate_no, c.new_certificate_no,
      c.maturity_date, c.principal, c.new_principal,
      ba.name AS account_name, ba.bank_name,
      (c.maturity_date - CURRENT_DATE)::INT AS days_left
    FROM fd_certificates c
    JOIN bank_accounts ba ON ba.id = c.account_id
    WHERE c.status = 'ACTIVE'
      AND c.maturity_date BETWEEN CURRENT_DATE + 1 AND CURRENT_DATE + 7
      AND NOT EXISTS (
        SELECT 1 FROM notifications
         WHERE type = 'fd_maturity'
           AND message ILIKE '%' || COALESCE(c.new_certificate_no, c.certificate_no) || '%'
           AND created_at > NOW() - INTERVAL '20 hours'
      )
  LOOP
    v_label := COALESCE(v_cert.new_certificate_no, v_cert.certificate_no);
    v_amt   := COALESCE(v_cert.new_principal, v_cert.principal);
    v_days  := v_cert.days_left;

    FOR v_admin IN
      SELECT email FROM user_roles
       WHERE role IN ('FINANCE_ADMIN', 'FINANCE_ADMIN_2')
         AND COALESCE(TRIM(email), '') <> ''
    LOOP
      INSERT INTO notifications (recipient_email, type, pv_no, message, read, created_at)
      VALUES (
        v_admin.email,
        'fd_maturity',
        v_label,
        'FD maturity in ' || v_days || ' day' || CASE WHEN v_days = 1 THEN '' ELSE 's' END
          || ' — ' || v_cert.bank_name
          || ' | ' || v_cert.account_name
          || ' | Cert ' || v_label
          || ' matures ' || TO_CHAR(v_cert.maturity_date, 'DD Mon YYYY')
          || ' | Principal RM ' || TO_CHAR(v_amt, 'FM999,999,990.00')
          || '. Please arrange renewal with the bank.',
        false, NOW()
      );
    END LOOP;
  END LOOP;
END;
$fn$;
