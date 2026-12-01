-- Accounts for the remaining twenty-four Pastors in Charge.
--
-- 292 created the twelve whose missing signature was already stopping an
-- application. These twenty-four stop nothing yet, for a reason that is only
-- a matter of time: their congregations have no SECOND pastor with a people
-- record, so no chain points at them. The day one of those pastors is given
-- an account, their leave routes to a Pastor in Charge who cannot open it.
--
-- Together with 292 this clears the whole set: every Pastor in Charge the
-- directory names can now sign. Twenty-four accounts, twenty-six
-- congregations, because two of them lead more than one.
--
-- Checked before writing: each has an ACTIVE people record, a congregation
-- of their own, posting CONGREGATION, and no RETIRED status. Anyone failing
-- one of those is not in here — an account that lands on the congregational
-- chain for somebody the directory has retired would route their leave to a
-- church they no longer serve.
--
-- TWO RECORDS DISAGREE WITH THEMSELVES, and are left as the directory has
-- them rather than corrected here:
--
--   Bah Jamal Bin Ngah   leads Baling, his people record says Pengkalan Hulu
--   Khiew Sak Joon       leads Penang Faith, his record says Petros
--
-- congregation_id is taken from the people record, so each of those two is
-- routed as an ordinary pastor of the congregation his record names — Bah
-- Jamal under Kuang Kar Loong, Khiew under Kuan Poy Onn — rather than as a
-- head pastor going straight to his Dean. It affects only where THEIR OWN
-- leave goes; both can sign for their congregations either way, which is
-- what these accounts are for.
--
-- Which of the two columns is stale is a question for whoever keeps the
-- directory, not for a migration to decide. Guessing the other way would
-- route a man's leave past the person who actually oversees him.
--
-- Same shape as 292, and the same caveat: no password is set, nothing is
-- created in auth.users, and signing in is a magic link to the address
-- below. Each of these people still has to be told the account exists.
--
-- Safe to re-run: email is UNIQUE and a clash does nothing.

BEGIN;

INSERT INTO user_roles (email, full_name, role, is_pastor, congregation_id)
SELECT v.email, v.full_name, 'STAFF', true, v.congregation_id
  FROM (VALUES
  ('audrey.tay@lcm.org.my', 'Audrey Tay Swee Lin', '055143cb-047f-43b0-834d-c3c2c6c709d1'::uuid),   -- Sunway Community Lutheran Church
  ('jamal.ngah@lcm.org.my', 'Bah Jamal Bin Ngah', 'ba270790-6654-4535-8cd4-aa41a029f9ca'::uuid),   -- Baling Lutheran Church
  ('catherine.teo@lcm.org.my', 'Catherine Teo Ai Szu', 'bd0c8b70-7566-435a-aa24-d68eaa61e373'::uuid),   -- Kuching Lutheran Church
  ('lydia.chai@lcm.org.my', 'Chai Suit Fong', '8587b57d-84b1-4661-9141-9631bc044e30'::uuid),   -- Bukit Merah Lutheran Church
  ('linda.chan@lcm.org.my', 'Chan Lien Thai (Linda)', '25698cfd-f04e-484d-90ef-ebd55803f173'::uuid),   -- New Life Lutheran Church
  ('jeannie.chee@lcm.org.my', 'Chee Pee Lee (Jeannie)', '691dcde8-e463-43c9-8088-b235c201451b'::uuid),   -- Puchong Lutheran Church
  ('andrew.chong@lcm.org.my', 'Chong Ci En (Andrew)', 'f536c128-b81e-4a2f-b50c-93eae92d6ae9'::uuid),   -- Harvest Lutheran Church
  ('peter.chua@lcm.org.my', 'Chua Toh Teck (Peter)', '45bc220e-a7e2-4b8e-be10-9da0c0943dd3'::uuid),   -- Jelapang Lutheran Church
  ('benedict.muthusamy@lcm.org.my', 'Ebenezer Benedict Muthusamy', 'd20b40f1-08b0-4202-93d5-b17d60abd166'::uuid),   -- Luther House Chapel
  ('francis.ho@lcm.org.my', 'Ho Chee Fatt (Francis)', 'c3e95f14-5e20-49c5-b3a1-fda3d0b231f4'::uuid),   -- Air Kala Lutheran Church, Lenggong Lutheran Church, Selat Pagar Luther
  ('joshua.khiew@lcm.org.my', 'Khiew Sak Joon', 'a6c4c699-91db-4386-98c2-9f01b414c542'::uuid),   -- Penang Faith Lutheran Church
  ('paul.raj@lcm.org.my', 'Kunasekar Palras A/L Samuel (Paul Raj)', '6e396ed5-ee54-4996-92c0-d2cb86b44edf'::uuid),   -- Morning Star Lutheran Church
  ('tonghoong.lau@lcm.org.my', 'Lau Tong Hoong', 'fe8e2888-ae9a-4fa0-9b28-8510b766df20'::uuid),   -- Holy Trinity Lutheran Church
  ('chinkhiang.lee@lcm.org.my', 'Lee Chin Khiang', '5b69240a-34a9-4a4c-95c8-e45c21ae2dd7'::uuid),   -- Grace Lutheran Church
  ('seowpin.lim@lcm.org.my', 'Lim Seow Pin', 'e9b2831d-de44-473e-b302-2e35b6d9bb75'::uuid),   -- Sunway Lutheran Church
  ('fongkeng.liong@lcm.org.my', 'Liong Fong Keng', '7837d490-48e3-4b44-9cd7-124f9b7d3f77'::uuid),   -- Malacca Lutheran Church
  ('kanhooi.loh@lcm.org.my', 'Loh Kan Hooi', '43240e76-7830-4819-ba93-5897c521fb1c'::uuid),   -- Kuala Kangsar Lutheran Church
  ('richard.aimaung@lcm.org.my', 'Richard Ai Maung', '0b4dd703-409b-474e-a3fe-bf059a135037'::uuid),   -- Myanmar Ministry
  ('rosmah.bahhau@lcm.org.my', 'Rosmah A/P Bah Hau', 'b717e3a9-313e-4353-a1d9-33fc106e3c3b'::uuid),   -- Sg Jor Lutheran Church
  ('artoe.saeming@lcm.org.my', 'Sae- Ming Artoe', '0185efff-7610-42d5-b3ee-dc066fe809d3'::uuid),   -- Seremban Lutheran Church
  ('sujan.khadka@lcm.org.my', 'Sujan Khadka', '93ffbbfd-064c-4baf-9140-27818478d1b3'::uuid),   -- Nepal Ministry
  ('laverne.wong@lcm.org.my', 'Wong Keun Yiau (Laverne)', '55c77b8b-d083-4c40-a27c-ea1de2d7e0e1'::uuid),   -- Holy Cross Lutheran Church
  ('lydia.wong@lcm.org.my', 'Wong Su Charn (Lydia)', 'ecf33a9d-a92a-4d76-9791-0154adf61f0c'::uuid),   -- Gurun Lutheran Church
  ('aaron.yap@lcm.org.my', 'Yap Chuan Ching (Aaron)', '4d9059e3-70fd-4de0-9553-3a5cb3b42374'::uuid)   -- Life Lutheran Church Semenyih
  ) AS v(email, full_name, congregation_id)
 WHERE EXISTS (SELECT 1 FROM congregations c WHERE c.id = v.congregation_id)
ON CONFLICT (email) DO NOTHING;

-- Nothing should be left. Counted from the congregations table rather than
-- from the list above, so this is the question that matters -- is there a
-- Pastor in Charge anywhere who still cannot sign -- and not merely whether
-- the rows in this file went in.
DO $$
DECLARE n INT;
BEGIN
  SELECT count(DISTINCT lower(trim(c.head_pastor_email))) INTO n
    FROM congregations c
   WHERE coalesce(trim(c.head_pastor_email), '') <> ''
     AND NOT EXISTS (SELECT 1 FROM user_roles u
                      WHERE lower(u.email) = lower(trim(c.head_pastor_email)));
  RAISE NOTICE 'Pastors in Charge still without an account: %', n;
END $$;

COMMIT;
