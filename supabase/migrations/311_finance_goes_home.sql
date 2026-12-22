-- 311: the finance desk stops standing in for a YAY committee member.
--
-- Reported as "the YAY EXCO made a claim but the GM and finance side don't
-- receive it". Two separate causes; this is the finance half.
--
-- finance@lcm.org.my is sitting on MINISTRY_HEAD with the portfolio
-- "Young Adults & Youth (YAY)". Its default_role is FINANCE_ADMIN. That is a
-- role switch, from /switch-role, which was never switched back -- somebody
-- was exercising the EXCO path as a YAY committee member and left the finance
-- desk wearing that hat.
--
-- The consequence is not a permissions refusal, which is why it does not look
-- like a fault. RLS lets the account read every request either way -- checked.
-- What changes is the page: /payment-requests lifts its "only the ones I
-- raised" filter for GENERAL_MANAGER and the three FINANCE_ADMIN roles, and
-- MINISTRY_HEAD is not among them. So the finance desk was shown only the
-- requests it had raised itself, and PR-2026-007 was not one of them. Finance
-- was not refused the claim; it was never put in front of them.
--
-- accountsgl@lcm.org.my is FINANCE_ADMIN_2 and could see it throughout, which
-- is why this reads as "finance" being blind rather than finance being broken.
--
-- Does exactly what revert_to_default_role() does, because that is the
-- supported way home and any other definition of "back to normal" would be a
-- second one: role from default_role, and ministries cleared, since a
-- portfolio belongs to an EXCO role and FINANCE_ADMIN is not one. It is not
-- called directly only because it reads auth.jwt() and would revert whoever
-- ran this file rather than the account named in it.
--
-- Reversible the same way it was caused: Administration → switch role.

BEGIN;

CREATE TEMP TABLE going_home AS
SELECT ur.id, ur.default_role
  FROM user_roles ur
 WHERE lower(ur.email) = 'finance@lcm.org.my'
   AND ur.role <> ur.default_role
   AND ur.default_role IS NOT NULL;

DO $$
DECLARE n INT; home TEXT;
BEGIN
  SELECT count(*) INTO n FROM going_home;
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected finance@lcm.org.my to be away from its default role, found % such row(s). It may already be home.', n;
  END IF;

  SELECT default_role INTO home FROM going_home;
  IF home <> 'FINANCE_ADMIN' THEN
    RAISE EXCEPTION 'Its default role is %, not FINANCE_ADMIN. Nothing has been changed -- check why before sending it there.', home;
  END IF;
END $$;

UPDATE user_roles ur
   SET role       = g.default_role,
       ministries = CASE WHEN is_exco_role(g.default_role) THEN ur.ministries ELSE ARRAY[]::TEXT[] END,
       updated_at = NOW()
  FROM going_home g
 WHERE ur.id = g.id;

DO $$
DECLARE r TEXT; m INT;
BEGIN
  SELECT role, COALESCE(array_length(ministries, 1), 0) INTO r, m
    FROM user_roles WHERE lower(email) = 'finance@lcm.org.my';
  IF r <> 'FINANCE_ADMIN' THEN
    RAISE EXCEPTION 'It did not arrive as FINANCE_ADMIN (got %). Nothing has been changed.', r;
  END IF;
  IF m <> 0 THEN
    RAISE EXCEPTION 'It still carries % portfolio(s). A finance role holds none. Nothing has been changed.', m;
  END IF;
END $$;

DROP TABLE going_home;

SELECT email, role, default_role, ministries,
       role = default_role AS is_home
  FROM user_roles WHERE lower(email) = 'finance@lcm.org.my';

COMMIT;
