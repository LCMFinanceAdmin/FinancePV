-- Accounts for the twenty-two ordained pastors who still have none.
--
-- 292 and 293 covered the Pastors in Charge, because theirs was the signature
-- other people's leave was waiting on. These are the rest of the clergy: they
-- block nobody, they simply cannot file.
--
-- WHO IS IN. Everyone the directory records as ACTIVE with category PASTOR
-- and an ordination. Eighteen are posted to a congregation and carry it, so
-- their leave climbs to their Pastor in Charge and then their Dean. Four are
-- posted to HQ and carry no congregation: serves_a_congregation() returns
-- false for them, so is_pastor is true and accurate and they are still routed
-- as office staff, to the General Manager and then the Bishop. That is
-- migration 287 doing exactly what it was written for.
--
-- WHO IS OUT, and why each is a decision rather than an oversight:
--
--   Ngiam Sai Yin -- an ordained pastor at Chempaka with NO EMAIL ADDRESS on
--   record. email is the login identity here; there is nothing to create an
--   account against. Somebody has to find the address.
--
--   Seven parish workers -- Brandon Wong, Damian Loke Weng Yew, Mary Lim,
--   Moh Chiou Ing, Nelly Chong Lee Nei, Summer Chan Kim Hung, Wong See Wei.
--   Category PARISH_WORKER, no ordination. They are not pastors, so
--   is_pastor would be false, and rule 3 would send their leave to the
--   General Manager rather than to the Pastor in Charge they work beside.
--   Whether that is right is a question about how the church handles them,
--   not one a migration should settle by picking a flag.
--
-- Same as 292 and 293: role STAFF, no finance rights, no password, nothing
-- in auth.users. Signing in is a magic link to the address below, and every
-- one of these people still has to be told the account exists.
--
-- Safe to re-run: email is UNIQUE and a clash does nothing.

BEGIN;

INSERT INTO user_roles (email, full_name, role, is_pastor, congregation_id)
SELECT v.email, v.full_name, 'STAFF', true, v.congregation_id
  FROM (VALUES
  ('adeline.low@lcm.org.my', 'Adeline Low Hui Ching', 'ca8733d1-01b7-4114-a06e-d198db14d9e3'::uuid),   -- Bangsar Lutheran Church
  ('annam.kopi@lcm.org.my', 'Annam Bin Kopi', 'ba270790-6654-4535-8cd4-aa41a029f9ca'::uuid),   -- Pengkalan Hulu Lutheran Church
  ('joshua.chong@lcm.org.my', 'Chong Kok Wai (Joshua)', '3efad2d7-4c83-412c-ad11-d823ffe35a34'::uuid),   -- Balakong Lutheran Church
  ('siawfung.chong@lcm.org.my', 'Chong Siaw Fung', NULL::uuid),   -- HQ — office chain
  ('jegadass.krisnan@lcm.org.my', 'Jegadass A/L Kuvala Krisnan', 'e0c87529-07e7-493e-a4a7-bb5ba543d056'::uuid),   -- Christ Lutheran Church
  ('jelinson.aginggo@lcm.org.my', 'Jelinson Aginggo', 'a66b9af6-2953-405c-a0b4-83ed9d155337'::uuid),   -- Pos Betau
  ('kathrin.zahalee@lcm.org.my', 'Kathrin Eva Zaha', '76ec382d-57ce-43d2-affa-37a9e249d0ba'::uuid),   -- Damansara Utama Lutheran Church
  ('kym.yap@lcm.org.my', 'Kym Yap Kim Fah', 'a895d64e-605c-413f-94a7-03b612692e04'::uuid),   -- Kajang Lutheran Church
  ('chuiwoo.lee@lcm.org.my', 'Lee Chul Woo', '34020def-6def-44aa-9728-0f1b85086a90'::uuid),   -- Taman Midah Lutheran Church
  ('choohua.lew@lcm.org.my', 'Lew Choo Hua', 'a895d64e-605c-413f-94a7-03b612692e04'::uuid),   -- Kajang Lutheran Church
  ('caleb.lim@lcm.org.my', 'Lim Thein Chee (Caleb)', 'e0c87529-07e7-493e-a4a7-bb5ba543d056'::uuid),   -- Christ Lutheran Church
  ('konghoon.ling@lcm.org.my', 'Ling Kong Hoon', 'a895d64e-605c-413f-94a7-03b612692e04'::uuid),   -- Kajang Lutheran Church
  ('alec.ling@lcm.org.my', 'Ling Sow Wan (Alec)', '70a46f33-fcaf-4952-b093-72489f98a338'::uuid),   -- 11th Mile Cheras Lutheran Church
  ('saikiew.lock@lcm.org.my', 'Lock Sai Kiew', 'e0c87529-07e7-493e-a4a7-bb5ba543d056'::uuid),   -- Christ Lutheran Church
  ('pamela.jau@lcm.org.my', 'Pamela Jau', '70a46f33-fcaf-4952-b093-72489f98a338'::uuid),   -- 11th Mile Cheras Lutheran Church
  ('philip.lok@lcm.org.my', 'Philip Lok Oi Peng', NULL::uuid),   -- HQ — office chain
  ('kelvin.sia@lcm.org.my', 'Sia Yew Wee, Kelvin', '70a46f33-fcaf-4952-b093-72489f98a338'::uuid),   -- 11th Mile Cheras Lutheran Church
  ('sivin.kit@lcm.org.my', 'Sivin Kit', NULL::uuid),   -- HQ — office chain
  ('eeyan.tan@lcm.org.my', 'Tan Ee Yan', 'e64148db-0ddd-4a04-a06d-5be46c86e335'::uuid),   -- Crossway Community Lutheran Church
  ('hooilip.tan@lcm.org.my', 'Tan Hooi Lip', NULL::uuid),   -- HQ — office chain
  ('soolee.tan@lcm.org.my', 'Tan Soo Lee', 'aacbbf19-59a0-459c-bc6b-9857056ee9ea'::uuid),   -- 9th Miles Lutheran Church
  ('david.tham@lcm.org.my', 'Tham Wai Hon (David)', '755f2042-eb22-4b33-a5f9-d35241a5252c'::uuid)   -- Holy Light Lutheran Church
  ) AS v(email, full_name, congregation_id)
 WHERE v.congregation_id IS NULL
    OR EXISTS (SELECT 1 FROM congregations c WHERE c.id = v.congregation_id)
ON CONFLICT (email) DO NOTHING;

-- Counted from the directory, not from the list above: who is still ACTIVE,
-- ordained, and unable to sign in at all.
DO $$
DECLARE n INT;
BEGIN
  SELECT count(*) INTO n FROM people p
   WHERE p.status = 'ACTIVE' AND p.category = 'PASTOR'
     AND NOT EXISTS (
       SELECT 1 FROM user_roles u
        WHERE lower(u.email) = lower(coalesce(nullif(trim(p.user_email), ''),
                                              nullif(trim(p.work_email), ''), '~none~'))
           OR lower(u.full_name) = lower(p.full_name));
  RAISE NOTICE 'Ordained pastors still without an account: % (expected 1, who has no email)', n;
END $$;

COMMIT;
