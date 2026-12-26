-- 316: row-level security learns what the rest of the system already knows.
--
-- A person can be on the directory under more than one address -- an office
-- address and a personal one, typically. resolve_role_email() maps an address
-- that holds no account of its own to the single account of the person the
-- directory knows it by, and it is careful: an address that IS an account
-- always resolves to itself, so it can never redirect somebody away from their
-- own row, and it refuses to answer at all unless exactly one person matches
-- and exactly one account sits among that person's addresses.
--
-- Three of the four places that ask "who is this?" use it: handle_new_auth_user
-- (so signing in with a second address does not mint a GUEST), lib/user-profile
-- (the frontend's profile) and getProfileByEmail (the edge functions).
--
-- Row-level security does not. Every predicate reads auth.jwt() ->> 'email'
-- raw and compares it to user_roles.email, so a person signing in with their
-- second address is nobody as far as the database is concerned. The app greets
-- them correctly and then every table returns nothing -- not a refusal, which
-- would at least say something, but empty pages.
--
-- Measured, as the signed-in role, before this migration:
--
--                            accountsgl@lcm.org.my   kimfung.liew@lcm.org.my
--   is_guest()                     false                   false
--   notifications                     77                       0
--   leave_applications                10                       0
--   pvs                               30                       0
--   people                           118                       1
--
-- One person, two of her own addresses. is_guest() already resolves, which is
-- why she is not even told she is a guest. 82 active people are on the
-- directory with an address that holds no account; 88 such addresses in all,
-- and every one of them resolves cleanly -- none ambiguous.
--
-- TWO QUESTIONS, NOT ONE. The 60 raw reads are not all asking the same thing,
-- and a single answer would get one of them wrong:
--
--   * "Which account am I?" -- the can_*() and is_*() predicates, which look
--     the caller up in user_roles. current_account_email() answers this.
--
--   * "Is this row mine?" -- the ownership policies, which compare a stored
--     address on the row. Resolving only the caller's side is not enough here,
--     because the row may have been addressed to any of the person's
--     addresses. The Treasurer is the live proof: 14 of his notifications are
--     addressed to treasurer@lcm.org.my, which migration 309 turned from an
--     account into a plain directory address, and he cannot see one of them.
--     my_email_addresses() answers this, and the policies move to set
--     membership. That is migration 317.
--
-- This migration is the first question. The policies follow in 317, and the
-- two are separable: nothing here widens what anybody can reach except through
-- the resolution resolve_role_email was already trusted to make everywhere
-- else.

BEGIN;

-- ── Which account am I? ───────────────────────────────────────────────────
--
-- Falls back to the raw address rather than NULL, so every case that resolves
-- to nothing behaves exactly as it does today: a guest, an unknown address, or
-- an ambiguous one still matches no account and is still refused. The shape is
-- lifted from is_guest(), which has been doing this correctly on its own.
CREATE OR REPLACE FUNCTION public.current_account_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT COALESCE(
           NULLIF(resolve_role_email(auth.jwt() ->> 'email'), ''),
           auth.jwt() ->> 'email'
         );
$fn$;

COMMENT ON FUNCTION public.current_account_email() IS
  'The account the caller is acting as: their own address when it holds an account, otherwise the single account of the person the directory knows that address by. Falls back to the raw address, so anything that does not resolve is refused exactly as before.';

GRANT EXECUTE ON FUNCTION public.current_account_email() TO authenticated, anon, service_role;

-- ── Every address that is mine ────────────────────────────────────────────
--
-- For "is this row mine?", where the row carries an address rather than a
-- reference. Three safeguards, each load-bearing:
--
--   * The account address is always in the set, even when nothing else is.
--   * The person's other addresses join it only when EXACTLY ONE person holds
--     the account address. Two people sharing it and this would hand each the
--     other's post, which is the failure resolve_role_email refuses for the
--     same reason.
--   * An address that is somebody ELSE'S account is dropped. Without that, a
--     stray work_email on my record that happens to be another person's login
--     would read as mine, and set membership would quietly become a way into
--     their rows.
CREATE OR REPLACE FUNCTION public.my_email_addresses()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  WITH acct AS (
    SELECT NULLIF(lower(trim(COALESCE(current_account_email(), ''))), '') AS a
  ),
  owners AS (
    SELECT p.user_email, p.work_email, p.email
      FROM people p, acct
     WHERE acct.a IS NOT NULL
       AND (lower(COALESCE(p.user_email, '')) = acct.a
         OR lower(COALESCE(p.work_email, '')) = acct.a
         OR lower(COALESCE(p.email, ''))      = acct.a)
  ),
  expanded AS (
    SELECT lower(trim(x)) AS addr
      FROM owners o, LATERAL unnest(ARRAY[o.user_email, o.work_email, o.email]) AS x
     WHERE (SELECT count(*) FROM owners) = 1
       AND NULLIF(trim(COALESCE(x, '')), '') IS NOT NULL
  ),
  mine AS (
    SELECT e.addr
      FROM expanded e, acct
     WHERE e.addr = acct.a
        OR NOT EXISTS (SELECT 1 FROM user_roles u WHERE lower(u.email) = e.addr)
  )
  SELECT COALESCE(
           (SELECT array_agg(DISTINCT s.addr)
              FROM (SELECT a AS addr FROM acct WHERE a IS NOT NULL
                    UNION
                    SELECT addr FROM mine) s),
           ARRAY[]::text[]
         );
$fn$;

COMMENT ON FUNCTION public.my_email_addresses() IS
  'Every address belonging to the caller: their account address, plus the other addresses on their directory record when exactly one person holds that account and the address is not somebody else''s account. For policies asking whether a row addressed to an email is the caller''s.';

GRANT EXECUTE ON FUNCTION public.my_email_addresses() TO authenticated, anon, service_role;

-- ── is_guest, tidied ──────────────────────────────────────────────────────
-- It already resolved, by hand. Left to the rewrite below it would end up
-- resolving an address that is already resolved, which works and reads badly.
CREATE OR REPLACE FUNCTION public.is_guest()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM user_roles ur
     WHERE lower(ur.email) = lower(current_account_email())
       AND ur.role = 'GUEST'
  );
$fn$;

-- ── The 38 predicates ─────────────────────────────────────────────────────
--
-- Rewritten from their own definitions rather than retyped. Every one of the
-- 60 reads is the identical literal -- checked: no function reads any other
-- JWT claim anywhere, so there is nothing else a blanket replacement could
-- catch. Retyping 38 security predicates by hand is the more dangerous option,
-- since a transcription slip in a permission check does not announce itself.
--
-- pg_get_functiondef returns a complete CREATE OR REPLACE statement, and
-- CREATE OR REPLACE keeps the existing grants, so nothing is regranted here.
-- Re-running finds nothing left to replace.
DO $do$
DECLARE r RECORD; src TEXT; fixed TEXT; n INT := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname
      FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.prokind = 'f'
       AND p.proname NOT IN ('current_account_email', 'resolve_role_email')
       AND pg_get_functiondef(p.oid) LIKE '%auth.jwt() ->> ''email''%'
     ORDER BY p.proname
  LOOP
    src   := pg_get_functiondef(r.oid);
    fixed := replace(src, 'auth.jwt() ->> ''email''', 'current_account_email()');
    IF fixed <> src THEN
      EXECUTE fixed;
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '316: rewrote % function(s)', n;
END $do$;

-- ── Proof ─────────────────────────────────────────────────────────────────
DO $do$
DECLARE left_raw INT; before_n BOOL; after_n BOOL;
BEGIN
  SELECT count(*) INTO left_raw
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.prokind = 'f'
     AND p.proname NOT IN ('current_account_email', 'resolve_role_email')
     AND pg_get_functiondef(p.oid) LIKE '%auth.jwt() ->> ''email''%';
  IF left_raw <> 0 THEN
    RAISE EXCEPTION '% function(s) still read the login address raw.', left_raw;
  END IF;

  -- The account address must behave exactly as it did.
  PERFORM set_config('request.jwt.claims',
    '{"email":"accountsgl@lcm.org.my","role":"authenticated"}', true);
  after_n := is_finance_admin_or_senior();
  IF NOT after_n THEN
    RAISE EXCEPTION 'The account address lost its own rights. Nothing has been changed.';
  END IF;

  -- And her second address must now behave the same way.
  PERFORM set_config('request.jwt.claims',
    '{"email":"kimfung.liew@lcm.org.my","role":"authenticated"}', true);
  IF NOT is_finance_admin_or_senior() THEN
    RAISE EXCEPTION 'The second address still resolves to nobody.';
  END IF;
  IF is_guest() THEN
    RAISE EXCEPTION 'The second address still reads as a guest.';
  END IF;

  -- An address belonging to nobody must still be nobody.
  PERFORM set_config('request.jwt.claims',
    '{"email":"nobody-at-all@example.invalid","role":"authenticated"}', true);
  IF is_finance_admin_or_senior() THEN
    RAISE EXCEPTION 'An unknown address was granted finance rights.';
  END IF;

  PERFORM set_config('request.jwt.claims', '', true);
END $do$;

SELECT (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
         WHERE ns.nspname='public' AND p.prokind='f'
           AND pg_get_functiondef(p.oid) LIKE '%current_account_email()%')     AS functions_resolving,
       (SELECT count(*) FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
         WHERE ns.nspname='public' AND p.prokind='f'
           AND p.proname NOT IN ('current_account_email','resolve_role_email')
           AND pg_get_functiondef(p.oid) LIKE '%auth.jwt() ->> ''email''%')    AS functions_still_raw;

COMMIT;
