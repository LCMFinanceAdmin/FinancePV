-- 309: the Treasurer's account answers to an address he can actually reach.
--
-- treasurer@lcm.org.my cannot be signed in to. Its second factor goes to a
-- phone belonging to somebody who is no longer contactable, so the mailbox is
-- not a primary login that is merely inconvenient -- it is a dead one, and the
-- Treasurer has no way into the app at all. Three vouchers are sitting at
-- PENDING_SIGNATORY and he is the only officer with a PIN set.
--
-- 308 registered hclowe@gmail.com on his directory record, on the strength of
-- resolve_role_email(): an address holding no account of its own resolves to
-- the single account of the person the directory knows it by. That is real and
-- it works in three places out of four -- the sign-in trigger, the frontend
-- profile and getProfileByEmail() all call it. It does not work in the fourth.
-- Every RLS predicate identifies the caller as
--
--     ur.email = (auth.jwt() ->> 'email')
--
-- straight off the token, with no resolution: 39 functions across 66 places,
-- and 22 further policies naming it directly. Tested rather than assumed --
-- signed in as the office address the database offers 29 vouchers and 3
-- awaiting signature; signed in as the gmail, nothing at all. So an alias alone
-- buys him an app that greets him as Treasurer, lists his queue in the nav, and
-- shows an empty page behind it, with writes failing silently.
--
-- Teaching all 66 places to resolve is the right fix and is worth doing: 82
-- active people have a second address on their record that RLS cannot see, so
-- any of them signing in with their personal address meets the same empty app.
-- It is also a rewrite of the identity layer behind all 240 policies, which is
-- not something to hurry while somebody is locked out.
--
-- So the account answers to his address instead. Not a second account -- the
-- same one, reached by a different name. The role, the PIN, the lockout
-- counters, the saved signatures and the office holding all stay exactly where
-- they are, because only the name they are filed under changes.
--
-- What makes this cheap: the office address is referenced in three rows and
-- nowhere in the code. No dean assignment, no ministry checker, no leave
-- chain, and no PV history -- he has never signed anything, so no audit trail
-- is being rewritten. Both foreign keys onto user_roles.email are ON UPDATE
-- CASCADE, so the PIN row in user_security_credentials and any role-switch
-- grant follow the rename themselves rather than being moved by hand.
--
-- The office address is kept on his record as work_email, so the register
-- still shows which mailbox the office nominally carries, and
-- resolve_role_email() still answers for it -- it simply cannot be
-- authenticated with, which was already true before this ran.
--
-- To undo, or to hand the office to the next Treasurer: set user_roles.email
-- and people.user_email to their address. Two fields, and the PIN cascades
-- again. Note that the new holder's PIN is inherited along with the row and
-- should be reset by Finance before they use it.

BEGIN;

CREATE TEMP TABLE move AS
SELECT p.id AS person_id, ur.id AS account_id
  FROM people p
  JOIN office_holdings oh ON oh.person_id = p.id AND oh.term_end IS NULL
  JOIN offices o ON o.id = oh.office_id AND o.name = 'Treasurer'
  JOIN user_roles ur ON lower(ur.email) = 'treasurer@lcm.org.my'
 WHERE p.full_name = 'Low Hong Ceong'
   AND p.status = 'ACTIVE'
   AND lower(p.user_email) = 'treasurer@lcm.org.my'
   AND ur.role = 'TREASURER';

DO $$
DECLARE n INT; taken INT; pin BOOLEAN;
BEGIN
  SELECT count(*) INTO n FROM move;
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected 1 sitting Treasurer on treasurer@lcm.org.my holding the account, found %. Check the register before forcing this.', n;
  END IF;

  SELECT count(*) INTO taken FROM user_roles WHERE lower(email) = 'hclowe@gmail.com';
  IF taken <> 0 THEN
    RAISE EXCEPTION 'hclowe@gmail.com is already an account. Nothing has been changed.';
  END IF;

  -- The PIN is the thing most easily lost here, and losing it would leave him
  -- able to reach the queue and not to sign anything in it.
  SELECT has_pin INTO pin FROM user_security_credentials
   WHERE lower(email) = 'treasurer@lcm.org.my';
  IF pin IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'The Treasurer account has no PIN to carry across. Set one first, or this hands him a queue he cannot sign.';
  END IF;
END $$;

-- 1. The account answers to his address. user_security_credentials.email and
--    role_switch_grants.user_email are ON UPDATE CASCADE and follow this.
UPDATE user_roles ur
   SET email = 'hclowe@gmail.com', updated_at = NOW()
  FROM move m
 WHERE ur.id = m.account_id;

-- 2. And the directory agrees which address signs in. work_email keeps the
--    office mailbox, so the record still shows what the office carries.
UPDATE people p
   SET user_email = 'hclowe@gmail.com',
       work_email = COALESCE(NULLIF(p.work_email, ''), 'treasurer@lcm.org.my'),
       updated_at = NOW()
  FROM move m
 WHERE p.id = m.person_id;

-- 3. The post-condition is that the role, the PIN and the office all arrived
--    together under the new name -- any one of them left behind is a Treasurer
--    who can log in and not work.
DO $$
DECLARE r TEXT; pin BOOLEAN; office INT; strays INT;
BEGIN
  SELECT role INTO r FROM user_roles WHERE lower(email) = 'hclowe@gmail.com';
  IF r IS DISTINCT FROM 'TREASURER' THEN
    RAISE EXCEPTION 'The account did not arrive as TREASURER (got %). Nothing has been changed.', COALESCE(r,'nothing');
  END IF;

  SELECT has_pin INTO pin FROM user_security_credentials WHERE lower(email) = 'hclowe@gmail.com';
  IF pin IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'The PIN did not cascade with the rename. Nothing has been changed.';
  END IF;

  SELECT count(*) INTO office
    FROM people p
    JOIN office_holdings oh ON oh.person_id = p.id AND oh.term_end IS NULL
    JOIN offices o ON o.id = oh.office_id AND o.name = 'Treasurer'
   WHERE lower(p.user_email) = 'hclowe@gmail.com';
  IF office <> 1 THEN
    RAISE EXCEPTION 'The office holding no longer lines up with the signing address. Nothing has been changed.';
  END IF;

  -- Nothing may still be filed under the dead address, or a lookup that found
  -- it would hand somebody a half-configured account.
  SELECT count(*) INTO strays FROM user_roles WHERE lower(email) = 'treasurer@lcm.org.my';
  IF strays <> 0 THEN
    RAISE EXCEPTION 'An account is still filed under the office address. Nothing has been changed.';
  END IF;
END $$;

DROP TABLE move;

SELECT ur.email AS signs_in_as, ur.role,
       c.has_pin AS pin_carried,
       p.work_email AS office_address_kept,
       (SELECT count(*) FROM user_roles WHERE role = 'TREASURER') AS treasurer_rows
  FROM user_roles ur
  JOIN people p ON lower(p.user_email) = lower(ur.email)
  LEFT JOIN user_security_credentials c ON lower(c.email) = lower(ur.email)
 WHERE lower(ur.email) = 'hclowe@gmail.com';

COMMIT;
