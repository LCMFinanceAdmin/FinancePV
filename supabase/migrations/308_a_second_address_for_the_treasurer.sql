-- 308: the Treasurer signs in from his own address as well as the office one.
--
-- Asked for: give hclowe@gmail.com access to the Treasurer's functions. He is
-- Low Hong Ceong, who holds the Treasurer office; the address is his own.
--
-- The obvious way to do this would be a second user_roles row carrying role
-- TREASURER. That is the wrong way, and the app already has the right one.
--
-- A second account row would be a second identity for one man, and almost
-- everything here is keyed on the office rather than the person: approvals are
-- recorded as role TREASURER, "you have already acted on this PV" compares
-- roles, and a revert strips the entries matching your role. Two rows with the
-- same role means either could undo or impersonate the other's signature, and
-- the PIN, the saved signature and the lockout counters would all be separate —
-- two half-configured signatories instead of one working one.
--
-- Instead: resolve_role_email() exists for exactly this. An address holding no
-- account of its own resolves to the single account of the person the directory
-- knows it by. handle_new_auth_user() calls it, so signing in with this address
-- creates no GUEST row; getProfileByEmail() calls it, so the action functions
-- serve him the Treasurer profile — one role, one PIN, one signature, one
-- lockout counter, whichever address he signed in with.
--
-- All that is required for that is for the directory to know the address. It
-- reads three slots, and both of his said the same thing while his real
-- personal address was recorded nowhere:
--
--   before                              after
--   user_email  treasurer@lcm.org.my    treasurer@lcm.org.my   (the account)
--   work_email  (empty)                 treasurer@lcm.org.my   (his work address)
--   email       treasurer@lcm.org.my    hclowe@gmail.com       (his own)
--
-- Both slots now say what they mean and no address is lost. Note that the
-- directory card shows work_email and email and searches on both, so his
-- personal address becomes visible to whoever can read the directory. There is
-- no slot that resolve_role_email() reads and the card does not show, so this
-- is a property of the mechanism, not a choice made here.
--
-- What the second address does NOT get: payslips. my_payroll_employee_id() and
-- my_verifier_scopes() match user_email alone, so they stay with the office
-- account. my_leave_entitlements(), my_claim_entitlements() and my_employer()
-- do match the other two slots — checked, and he has no payroll record and no
-- claim entitlements, so there is nothing behind them today. That is a
-- different case from migration 270 in any event: 270 was a shared office
-- mailbox carrying one person's confidential records, where anyone holding the
-- seat would have read them. This is one man's own second address reaching his
-- own records, which is the point of it.

BEGIN;

CREATE TEMP TABLE him AS
SELECT p.id AS person_id
  FROM people p
  JOIN office_holdings oh ON oh.person_id = p.id AND oh.term_end IS NULL
  JOIN offices o ON o.id = oh.office_id AND o.name = 'Treasurer'
 WHERE p.full_name = 'Low Hong Ceong'
   AND p.status = 'ACTIVE'
   AND lower(p.user_email) = 'treasurer@lcm.org.my';

DO $$
DECLARE n INT; taken INT; acct INT;
BEGIN
  SELECT count(*) INTO n FROM him;
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected 1 sitting Treasurer named Low Hong Ceong on treasurer@lcm.org.my, found %. Check the register before forcing this.', n;
  END IF;

  -- The address must belong to nobody else, or resolve_role_email() would see
  -- two people for one login and refuse to answer -- which fails closed, but
  -- silently, as a 403 that looks like "not allowed".
  SELECT count(*) INTO taken
    FROM people p
   WHERE lower(COALESCE(p.user_email,'')) = 'hclowe@gmail.com'
      OR lower(COALESCE(p.work_email,'')) = 'hclowe@gmail.com'
      OR lower(COALESCE(p.email,''))      = 'hclowe@gmail.com';
  IF taken <> 0 THEN
    RAISE EXCEPTION 'hclowe@gmail.com is already on % directory record(s). Nothing has been changed.', taken;
  END IF;

  -- And it must not be an account in its own right: an address that is one
  -- resolves to itself, which would hand him a bare row instead of the office.
  SELECT count(*) INTO acct FROM user_roles WHERE lower(email) = 'hclowe@gmail.com';
  IF acct <> 0 THEN
    RAISE EXCEPTION 'hclowe@gmail.com already has an account row. Remove it first, or it will outrank the office.';
  END IF;
END $$;

-- The work address into the slot that means it, and his own into the slot that
-- means that. COALESCE so a value typed in between this being written and run
-- is not overwritten.
UPDATE people p
   SET work_email = COALESCE(NULLIF(p.work_email, ''), 'treasurer@lcm.org.my'),
       email      = 'hclowe@gmail.com',
       updated_at = NOW()
  FROM him h
 WHERE p.id = h.person_id;

-- The post-condition is not "the field is set" but "the login lands on the
-- office", which is a different claim and the one that matters. It also proves
-- the two counts inside resolve_role_email() still come out at one apiece.
DO $$
DECLARE resolved TEXT; office_still TEXT;
BEGIN
  SELECT resolve_role_email('hclowe@gmail.com') INTO resolved;
  IF resolved IS DISTINCT FROM 'treasurer@lcm.org.my' THEN
    RAISE EXCEPTION 'Signing in as hclowe@gmail.com resolves to %, not the Treasurer account. Nothing has been changed.', COALESCE(resolved, 'nothing');
  END IF;

  -- The office address must still find its own row, untouched by any of this.
  SELECT resolve_role_email('treasurer@lcm.org.my') INTO office_still;
  IF office_still IS DISTINCT FROM 'treasurer@lcm.org.my' THEN
    RAISE EXCEPTION 'The office address now resolves to %. Nothing has been changed.', COALESCE(office_still, 'nothing');
  END IF;
END $$;

DROP TABLE him;

SELECT p.full_name, p.user_email, p.work_email, p.email,
       resolve_role_email('hclowe@gmail.com') AS gmail_signs_in_as,
       (SELECT ur.role FROM user_roles ur
         WHERE lower(ur.email) = resolve_role_email('hclowe@gmail.com')) AS with_role,
       (SELECT c.has_pin FROM user_security_credentials c
         WHERE lower(c.email) = resolve_role_email('hclowe@gmail.com')) AS pin_ready
  FROM people p
 WHERE p.full_name = 'Low Hong Ceong';

COMMIT;
