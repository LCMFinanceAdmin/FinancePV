-- The 2027 PCB specification, and what the payroll was withholding instead.
--
-- Migration 299 set the 2027 PCB bands to the schedule then in force -- the
-- 2026 one -- and said so in a note on the relief row, because LHDN had not
-- published a 2027 specification. It said to watch for it around December.
--
-- It landed on 29 December 2026: "Specification for MTD Calculations using
-- Computerized Calculation for 2027", from
-- https://www.hasil.gov.my/en/majikan/majikan-payroll-spesifikasi-pengiraan-pcb/
-- It carries the Budget 2027 changes, with this instruction:
--
--   "All software providers/employers who obtained verification for MTD from
--    year 2012 to 2026 should apply the amendment to the specification for MTD
--    Computerized Calculations pursuant to Budget 2027 to their payroll system
--    without obtaining further verification for MTD 2027 from IRBM."
--
-- So it is neither a proposal any more nor optional. Four things changed:
--
--   1. The 70,001-100,000 band falls from 19% to 18%.
--   2. The 100,001-400,000 band SPLITS: a new 100,001-150,000 at 24%, and
--      150,001-400,000 staying at 25%. Nine bands become ten.
--   3. The top two bands move down -- 600,001-2,000,000 becomes
--      600,001-1,000,000, and "exceeding 2,000,000" becomes
--      "exceeding 1,000,000".
--   4. Every B coefficient from 100,001 up is restated, because B is the
--      accumulated tax on M and the rates beneath it changed.
--
-- And on the relief row: the individual and dependent relatives relief rises
-- from RM 9,000 to RM 12,000 for YA 2027. That one reaches everybody who pays
-- any PCB at all, because it lowers P before a band is ever consulted.
--
-- The EPF cap stays at 4,000. One formula header in the specification reads
-- "RM 6,000.00 (limit)" while every worked computation beneath it, in all
-- eight examples, applies 4,000. Treating the header as the typo it is.
--
-- Table 1 below is transcribed from the specification. B is identical for
-- categories 1 & 3 and category 2 from 35,001 up; they differ only in the two
-- negative bands, where category 2 carries the spouse rebate.
--
-- Re-runnable: the delete and insert together restate the year outright.

delete from payroll_pcb_bands where year = 2027;

insert into payroll_pcb_bands (year, from_amount, to_amount, m, rate_pct, b_cat_1_3, b_cat_2) values
  (2027,    5001,   20000,    5000,  1,   -400,   -800),
  (2027,   20001,   35000,   20000,  3,   -250,   -650),
  (2027,   35001,   50000,   35000,  6,    600,    600),
  (2027,   50001,   70000,   50000, 11,   1500,   1500),
  (2027,   70001,  100000,   70000, 18,   3700,   3700),
  (2027,  100001,  150000,  100000, 24,   9100,   9100),
  (2027,  150001,  400000,  150000, 25,  21100,  21100),
  (2027,  400001,  600000,  400000, 26,  83600,  83600),
  (2027,  600001, 1000000,  600000, 28, 135600, 135600),
  (2027, 1000001,    null, 1000000, 30, 247600, 247600);

update payroll_pcb_reliefs
   set individual = 12000,
       source_url = 'https://www.hasil.gov.my/en/majikan/majikan-payroll-spesifikasi-pengiraan-pcb/',
       note = 'Bands and individual relief set from LHDN''s Specification for MTD Calculations using Computerized Calculation for 2027, published 29 December 2026 (migration 326). Individual relief 9,000 -> 12,000; the 70,001-100,000 band 19% -> 18%; a new 100,001-150,000 band at 24%; the top two bands moved from 2,000,000 down to 1,000,000. EPF cap stays at 4,000 -- one formula header in the specification says 6,000 but every worked example applies 4,000. Supersedes migration 299''s note, which held the 2026 schedule while no 2027 one existed.',
       updated_at = now()
 where year = 2027;
