-- 308: the YA2027 income tax table and the RM12,000 individual relief.
--
-- NOT APPLIED BY CLAUDE. Finance decides this one, for a reason set out
-- below: LHDN has not published the 2027 PCB schedule, so the B constants
-- here are DERIVED, not copied from an official table.
--
-- WHAT CHANGED IN LAW
--
-- Budget 2027 was tabled on 9 October 2026 and the Finance Bill 2026 passed
-- the Dewan Rakyat on 30 November 2026, so these are law and not proposals:
--
--   individual relief     RM 9,000  ->  RM 12,000   (first rise since 2010)
--   70,001 - 100,000           19%  ->  18%
--   100,001 - 150,000          25%  ->  24%         (a NEW band boundary)
--   150,001 - 400,000          25%      unchanged, but now its own row
--   top rate of 30% starts at RM 1,000,000 instead of RM 2,000,000,
--   so 600,001 - 1,000,000 is 28% and everything above is 30%
--
-- The table therefore has TEN bands where 2026 has nine.
--
-- WHY IT IS NOT APPLIED
--
-- LHDN's own calculator still reads "Calculator 2026" and no 2027 PCB
-- schedule has been published. The B column is the cumulative tax at each
-- band floor, less the RM400 individual rebate (RM800 category 2) on the two
-- bands below RM35,000. That arithmetic reproduces ALL NINE stored 2026 rows
-- exactly, which is why the figures below are trustworthy as arithmetic --
-- but arithmetic is not the same as LHDN's published schedule, and PCB that
-- is withheld short is the employer's liability, not the employee's.
--
-- Applying this REDUCES withholding. If the derivation is wrong, the error
-- falls on LCM. That is the whole reason this file waits for a decision.
--
-- WHAT IT IS WORTH, on the 21 employees with PCB keyed for 2027:
--
--   withheld under the stored table   RM 28,992.00
--   due under the YA2027 law          RM 22,960.50
--   over-withheld across the year     RM  6,031.50
--
-- Every one of the 21 pays less. Four of them -- EMP-059, EMP-019, EMP-026
-- and EMP-073 -- fall below RM35,000 chargeable once the relief rises, which
-- drops them from the 6% band to 3% AND restores the RM400 rebate, so their
-- individual savings are much larger than the rest.
--
-- AFTER APPLYING, THE KEYED PCB MUST BE RE-SEEDED. payroll_sheet_pcb holds
-- 252 rows for 2027 (21 people x 12 months) worked out on the OLD table.
-- Rates flow into the yearly sheet automatically; a keyed figure does not.
-- Until those rows are re-seeded this migration changes nothing anybody is
-- actually paid, and the sheet will disagree with the table behind it.
--
-- Not re-runnable as a no-op: it replaces the 2027 band rows outright,
-- because the band BOUNDARIES move and an upsert keyed on wage floors would
-- leave the old 100,001-400,000 row behind. Scoped strictly to 2027; 2025
-- and 2026 are untouched.

begin;

delete from payroll_pcb_bands where year = 2027;

insert into payroll_pcb_bands (year, from_amount, to_amount, m, rate_pct, b_cat_1_3, b_cat_2)
values
  (2027,       5001,     20000,       5000,  1,   -400,   -800),
  (2027,      20001,     35000,      20000,  3,   -250,   -650),
  (2027,      35001,     50000,      35000,  6,    600,    600),
  (2027,      50001,     70000,      50000, 11,   1500,   1500),
  (2027,      70001,    100000,      70000, 18,   3700,   3700),
  (2027,     100001,    150000,     100000, 24,   9100,   9100),
  (2027,     150001,    400000,     150000, 25,  21100,  21100),
  (2027,     400001,    600000,     400000, 26,  83600,  83600),
  (2027,     600001,   1000000,     600000, 28, 135600, 135600),
  (2027,    1000001,      null,    1000000, 30, 247600, 247600);

update payroll_pcb_reliefs
   set individual = 12000,
       updated_by = 'migration 308 - Finance Act 2026, B constants DERIVED not published'
 where year = 2027;

-- Spouse, child, college, the EPF cap and the RM10 floor are left alone:
-- Budget 2027 raised the individual relief only. Confirm against the Finance
-- Act before relying on that.

-- Verification. Expect ten bands for 2027, nine for 2026, and relief 12000.
select year, count(*) as bands from payroll_pcb_bands group by year order by year;
select year, individual, spouse, per_child, epf_cap, updated_by
  from payroll_pcb_reliefs order by year;

commit;
