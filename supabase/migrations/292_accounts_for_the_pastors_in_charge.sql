-- Accounts for the twelve Pastors in Charge whose signature nothing can reach.
--
-- A leave chain can be correct by the rules and still go nowhere. The rules
-- read congregations.head_pastor_email, which is a column somebody typed; it
-- does not mean that person can open the application. Thirty-six of the
-- Pastors in Charge the directory names hold no account at all.
--
-- These twelve are the ones it costs something TODAY. Run
-- `npm run verify:leave` and it projects an account for each of the 66
-- ordained people who have none, then runs the real rules: 19 of those
-- chains name one of these twelve as the first signature. Until they can
-- sign in, those applications stop at step one — and show it only as
-- cosmetics, the form reading "pending karloong.kuang@lcm.org.my", because
-- nameFor() has no directory row to resolve.
--
-- The other 24 block nothing yet. Their congregations have no other pastor
-- with a people record to route, so nothing points at them. They are worth
-- creating too, and are deliberately not in here: this migration does what
-- was asked and no more.
--
-- WHAT THIS IS NOT. It sets no password and creates nothing in auth.users.
-- Signing in is a magic link or Google to the address below, and Supabase
-- makes the auth user on first use. This row is the authorisation: who they
-- are, that they are a pastor, and which congregation is theirs.
--
-- Fields chosen to match Reena Lew, the one existing account that is a
-- pastor serving a congregation and holds no other office:
--   role             STAFF          -- no finance rights; the chain reads is_pastor
--   is_pastor        true           -- puts them on the congregational chain
--   congregation_id  theirs         -- or their OWN leave falls back to the Bishop
--   reports_to       GM_AND_BISHOP  -- the default; unused on a pastoral chain
--   staff_category   GENERAL        -- the default. PASTOR_IN_CHARGE exists in the
--                                   -- CHECK from migration 073 and is read by
--                                   -- nothing; every account is GENERAL today.
--   is_lcm_staff     left alone     -- trigger-derived, never set by hand
--
-- Safe to re-run: email is UNIQUE and a clash does nothing. It will not
-- revive an account somebody has since changed.

BEGIN;

INSERT INTO user_roles (email, full_name, role, is_pastor, congregation_id)
SELECT v.email, v.full_name, 'STAFF', true, v.congregation_id
  FROM (VALUES
  ('elijah.ting@lcm.org.my', 'Elijah Ting Moi Kieng', '52cf1be0-7f9f-45c3-9f7d-6028b358206e'::uuid),   -- leads Nang Sang Lutheran Church, Sibu Lutheran Church; blocks 3
  ('terence.foo@lcm.org.my', 'Foo Sin Leong (Terence)', '9597c701-7578-4d08-85da-a4f0c03ebde2'::uuid),   -- leads Kota Lutheran Church; blocks 1
  ('myron.goh@lcm.org.my', 'Goh Hooi Pin (Myron)', '76ec382d-57ce-43d2-affa-37a9e249d0ba'::uuid),   -- leads Damansara Utama Lutheran Church; blocks 1
  ('poyonn.kuan@lcm.org.my', 'Kuan Poy Onn', 'a6c4c699-91db-4386-98c2-9f01b414c542'::uuid),   -- leads Chempaka Lutheran Church, Permai Lutheran Church, Petros Lutheran Church; blocks 2
  ('karloong.kuang@lcm.org.my', 'Kuang Kar Loong', '31a634da-8d86-4a77-b0a7-37a16327a370'::uuid),   -- leads Pengkalan Hulu Lutheran Church, Truth Lutheran Church; blocks 2
  ('marcus.leong@lcm.org.my', 'Leong Kam Kong (Marcus)', 'e64148db-0ddd-4a04-a06d-5be46c86e335'::uuid),   -- leads Crossway Community Lutheran Church; blocks 1
  ('calvin.lim@lcm.org.my', 'Lim Shih Han (Calvin)', '9d64f837-b802-414d-a8af-5e08ba394e44'::uuid),   -- leads Good Shepherd Lutheran Church; blocks 1
  ('wengseng.liow@lcm.org.my', 'Liow Weng Seng (Wilson)', 'a895d64e-605c-413f-94a7-03b612692e04'::uuid),   -- leads Kajang Lutheran Church; blocks 3
  ('beeleng.lui@lcm.org.my', 'Lui Bee Leng', '755f2042-eb22-4b33-a5f9-d35241a5252c'::uuid),   -- leads Holy Light Lutheran Church; blocks 1
  ('daniel.mualip@lcm.org.my', 'Mualip Bin Ismail', '62f558c0-d515-4970-b010-b53b0c8c057f'::uuid),   -- leads Cameron Highland Lutheran Church, Pos Betau; blocks 1
  ('kampoh.tang@lcm.org.my', 'Tang Kam Poh', '34020def-6def-44aa-9728-0f1b85086a90'::uuid),   -- leads Taman Midah Lutheran Church; blocks 2
  ('ezra.yew@lcm.org.my', 'Yew Sie Ming (Ezra)', 'aacbbf19-59a0-459c-bc6b-9857056ee9ea'::uuid)   -- leads 9th Miles Lutheran Church; blocks 1
  ) AS v(email, full_name, congregation_id)
 WHERE EXISTS (SELECT 1 FROM congregations c WHERE c.id = v.congregation_id)
ON CONFLICT (email) DO NOTHING;

-- Twelve rows, each a pastor with a congregation against their name. If this
-- reports fewer, a congregation_id has moved since the list was computed and
-- the rest of the statement has done nothing for that person.
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM user_roles u
   WHERE u.email IN ('elijah.ting@lcm.org.my', 'terence.foo@lcm.org.my', 'myron.goh@lcm.org.my', 'poyonn.kuan@lcm.org.my', 'karloong.kuang@lcm.org.my', 'marcus.leong@lcm.org.my', 'calvin.lim@lcm.org.my', 'wengseng.liow@lcm.org.my', 'beeleng.lui@lcm.org.my', 'daniel.mualip@lcm.org.my', 'kampoh.tang@lcm.org.my', 'ezra.yew@lcm.org.my')
     AND u.is_pastor AND u.congregation_id IS NOT NULL;
  RAISE NOTICE 'Pastors in Charge with an account and a congregation: % of 12', n;
END $$;

COMMIT;
