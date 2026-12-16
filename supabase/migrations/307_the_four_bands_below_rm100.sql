-- 307: add PERKESO's four lowest contribution bands, which we never had.
--
-- payroll_contribution_bands starts at "exceeding RM100 but not exceeding
-- RM140". PERKESO's schedule starts four rows earlier: wages up to RM30,
-- then 30-50, 50-70 and 70-100. A wage in that range found no band at all,
-- and findBand returning null is what sends calcLine to flat percentages --
-- the same silent fallback that produced a whole year of wrong SOCSO and no
-- SKBBK until lib/payroll/statutory-year was written. This closes the last
-- hole it can still fall through.
--
-- NOBODY IS AFFECTED TODAY. The lowest salary on record is RM300, the next
-- RM500, and the band is looked up on full monthly gross -- partial unpaid
-- leave does not reduce it, and a whole month unpaid zeroes every
-- contribution before the lookup happens. This is a latent gap, not a
-- correction to anybody's pay. It is worth closing because the failure it
-- enables is invisible: percentages produce figures that look ordinary.
--
-- WHERE THE FIGURES COME FROM
--
-- Employer, employee and SKBBK are read from PERKESO's own published
-- schedule, "New Contribution Rate Including The Non-Employment Injury
-- Security Scheme (SKBBK)", Employees' Social Security Act 1969 (Act 4):
--
--   https://perkeso.gov.my/images/lindung/lindung-24-jam/NewContributionRateIncludingSKBBK.pdf
--
-- Rows 1 to 4, each printed as employer / employee-invalidity / employee-
-- SKBBK / total, then Second Category employer / SKBBK / total:
--
--   1. Wages up to RM30            0.40  0.10  0.20  0.70    0.30  0.20  0.50
--   2. Exceeding RM30 to RM50      0.70  0.20  0.30  1.20    0.50  0.30  0.80
--   3. Exceeding RM50 to RM70      1.10  0.30  0.50  1.90    0.80  0.50  1.30
--   4. Exceeding RM70 to RM100     1.50  0.40  0.65  2.55    1.10  0.65  1.75
--
-- Every row's parts were checked against its own printed total before being
-- written here, and row 5 of that schedule (2.10 / 0.60 / 0.90 / 1.50) is
-- exactly the 100-140 band already stored, so these four join onto it with
-- no gap. The other 60 bands were compared against the same document at the
-- same time: all 60 identical, no differences on any column.
--
-- EIS IS DERIVED, NOT READ. The schedule above is Act 4 and carries no EIS
-- column; EIS is Act 800 and I could not reach its official table for bands
-- this low. The figure below is 0.2% of the band midpoint, which is exactly
-- what all 60 existing rows hold to the sen, and exactly what the percentage
-- fallback would have produced anyway -- so it is no worse than today and
-- consistent with the rest of the column. Replace it if PERKESO's Act 800
-- schedule says otherwise:
--
--   up to RM30   midpoint 15   0.03        RM50-70    midpoint 60   0.12
--   RM30-50      midpoint 40   0.08        RM70-100   midpoint 85   0.17
--
-- 2026 only. 2025 predates SKBBK and its low bands would be the old
-- schedule, which this document is not. 2027 and later inherit 2026 through
-- lib/payroll/statutory-year, so they are covered without their own rows.
--
-- Re-runnable: unique on (year, wage_from), so a second run inserts nothing
-- and cannot overwrite a figure keyed by hand.

begin;

insert into payroll_contribution_bands
  (year, wage_from, wage_to, socso_ee, socso_er, socso_er_over60, skbbk, eis)
values
  (2026,   0,  30, 0.10, 0.40, 0.30, 0.20, 0.03),
  (2026,  30,  50, 0.20, 0.70, 0.50, 0.30, 0.08),
  (2026,  50,  70, 0.30, 1.10, 0.80, 0.50, 0.12),
  (2026,  70, 100, 0.40, 1.50, 1.10, 0.65, 0.17)
on conflict (year, wage_from) do nothing;

-- Verification. Expect 64 bands for 2026, running from 0 with no gap, and
-- the four new rows reading exactly as the schedule prints them.
select year, count(*) as bands, min(wage_from) as lowest
  from payroll_contribution_bands group by year order by year;

select wage_from, wage_to, socso_er as employer, socso_ee as employee,
       skbbk, socso_er_over60 as employer_cat2, eis
  from payroll_contribution_bands
 where year = 2026 and wage_from < 200
 order by wage_from;

-- Contiguity: every band must start where the one before it ended.
select a.wage_from, a.wage_to, b.wage_from as next_starts_at
  from payroll_contribution_bands a
  join payroll_contribution_bands b
    on b.year = a.year and b.wage_from = (
      select min(c.wage_from) from payroll_contribution_bands c
       where c.year = a.year and c.wage_from > a.wage_from)
 where a.year = 2026 and a.wage_to is distinct from b.wage_from;

commit;
