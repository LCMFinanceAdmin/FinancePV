-- Accounts for the seven parish workers.
--
-- They go to their Pastor in Charge, the church says, not to the General
-- Manager. That was a rule to change, not a flag to falsify.
--
-- The easy way would have been is_pastor = true on seven people who are not
-- ordained. user_roles.is_pastor answers "is ordained"; the leave chain was
-- asking a different question and reading that flag for the answer. Migration
-- 287 already had to prise the two apart at the other end, for an ordained
-- pastor posted to HQ. This is the same seam from the other side, so
-- lib/leave-approvers.ts now turns on WHERE SOMEBODY SERVES:
--
--   the directory says congregation -> the congregational chain
--   the directory says HQ or retired -> the office chain
--   the directory is silent          -> is_pastor stands in, as before
--
-- is_pastor stays false on all seven, because it is false. Their posting is
-- CONGREGATION, so they climb to their Pastor in Charge and then their Dean.
--
-- Nobody already holding an account changes chain: checked before the rule
-- was altered, and there were none -- every account with is_pastor false is
-- either posted to HQ or has no directory record at all.
--
-- Same as 292-294: role STAFF, no finance rights, no password, nothing in
-- auth.users, and each of these people still has to be told.
--
-- Safe to re-run: email is UNIQUE and a clash does nothing.

BEGIN;

INSERT INTO user_roles (email, full_name, role, is_pastor, congregation_id)
SELECT v.email, v.full_name, 'STAFF', false, v.congregation_id
  FROM (VALUES
  ('brandon.wong@lcm.org.my', 'Brandon Wong', '34020def-6def-44aa-9728-0f1b85086a90'::uuid),   -- Taman Midah Lutheran Church
  ('damian.loke@lcm.org.my', 'Damian Loke Weng Yew', '9d64f837-b802-414d-a8af-5e08ba394e44'::uuid),   -- Good Shepherd Lutheran Church
  ('mary.lim@lcm.org.my', 'Mary Lim', '9597c701-7578-4d08-85da-a4f0c03ebde2'::uuid),   -- Kota Lutheran Church
  ('chiouing.moh@lcm.org.my', 'Moh Chiou Ing', '52cf1be0-7f9f-45c3-9f7d-6028b358206e'::uuid),   -- Sibu Lutheran Church
  ('nelly.chong@lcm.org.my', 'Nelly Chong Lee Nei', '70a46f33-fcaf-4952-b093-72489f98a338'::uuid),   -- 11th Mile Cheras Lutheran Church
  ('summer.chan@lcm.org.my', 'Summer Chan Kim Hung', '52cf1be0-7f9f-45c3-9f7d-6028b358206e'::uuid),   -- Sibu Lutheran Church
  ('seewei.wong@lcm.org.my', 'Wong See Wei', '52cf1be0-7f9f-45c3-9f7d-6028b358206e'::uuid)   -- Sibu Lutheran Church
  ) AS v(email, full_name, congregation_id)
 WHERE EXISTS (SELECT 1 FROM congregations c WHERE c.id = v.congregation_id)
ON CONFLICT (email) DO NOTHING;

-- Everyone the directory has as ACTIVE and serving a congregation, who still
-- cannot sign in. Counted from people rather than from the list above.
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM people p
   WHERE p.status = 'ACTIVE' AND p.posting = 'CONGREGATION'
     AND coalesce(p.ministry_status, '') NOT LIKE 'RETIRED%'
     AND NOT EXISTS (
       SELECT 1 FROM user_roles u
        WHERE lower(u.email) = lower(coalesce(nullif(trim(p.user_email), ''),
                                              nullif(trim(p.work_email), ''), '~none~'))
           OR lower(u.full_name) = lower(p.full_name));
  RAISE NOTICE 'Serving a congregation and still unable to sign in: % (expected 1, who has no email)', n;
END $$;

COMMIT;
