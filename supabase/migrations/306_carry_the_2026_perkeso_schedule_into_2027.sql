-- 306: give 2027 a statutory rates row and a contribution schedule.
--
-- NOT APPLIED BY CLAUDE. Finance checks these figures against PERKESO's own
-- 2027 schedule first, because they are a COPY OF 2026, not a published 2027
-- table. Nothing here was derived, calculated or looked up -- every figure is
-- carried across unchanged, except the one noted below.
--
-- WHY IT IS NEEDED
--
-- payroll_statutory_rates and payroll_contribution_bands hold 2025 and 2026
-- only. The yearly sheet and the payroll run both read them with a strict
-- .eq("year", year) and no fallback, so for 2027 they get an empty rates row
-- and an empty band list. Two things follow, and only one of them is safe:
--
--   SKBBK falls to RM 0, because DEFAULT_RATES.skbbk_ee is 0 on purpose -- a
--   blank deducts nothing and is visibly unset. That failure is loud, which
--   is how it was noticed.
--
--   SOCSO and EIS quietly fall back to flat percentages of actual wage, which
--   is NOT how PERKESO's schedule works: the schedule is keyed on the band
--   midpoint. A wage of 2,800 sits in the band above 2,700 to 2,800, midpoint
--   2,750, so the employee pays 13.75 and the employer 48.15 -- not 14.00 and
--   49.00. The error runs both ways across the staff, 26 people over and 28
--   under, which is why it does not look systematic.
--
-- The schedule is a table and not a formula: band 2,800-2,900 lists employer
-- 49.85 where the midpoint arithmetic gives 49.90. No percentage reproduces
-- it. That is why these 60 rows are stored as data.
--
-- OVER A FULL 2027, across 84 active employees:
--   SOCSO employee   10,616.83 charged against 10,594.25 due   (22.58 over)
--   SOCSO employer   50,730.97 charged against 50,574.05 due  (156.92 over)
--   EIS               4,246.66 charged against  4,237.70 due    (8.96 over)
--   SKBBK                 0.00 charged against 22,839.00 due  (22,839.00 NOT
--                                                              deducted)
--
-- This is not only a display fault. payroll/runs/[id] reads the same tables
-- the same strict way, so a 2027 run would pay these figures.
--
-- THE ONE FIGURE THAT IS NOT A STRAIGHT COPY
--
-- skbbk_from_month becomes 1. The 2026 row carries 6, because the scheme
-- began in June 2026, and skbbk_mandatory_to_month 6 with it. Copying those
-- forward would restart SKBBK in June 2027 and collect 13,420.40 instead of
-- 22,839.00. 2027 is a full year of the scheme, so it runs from January.
--
-- updated_by marks the row as provisional so it is visible on the rates page
-- as something still to be checked, not a keyed-in official figure.
--
-- Re-runnable: payroll_statutory_rates is keyed on (year) and
-- payroll_contribution_bands on (year, wage_from), so both inserts do nothing
-- on a second run and neither can overwrite a figure Finance has since keyed.
--
-- Does not touch payroll_pcb_bands or payroll_pcb_reliefs: both already hold
-- 2027, keyed by hand.

begin;

insert into payroll_statutory_rates (
  year,
  epf_ee_under60, epf_er_under60, epf_ee_over60, epf_er_over60,
  epf_ee_orang_asli, epf_er_orang_asli,
  epf_ee_foreigner, epf_ee_foreigner_over60, epf_er_foreigner_flat,
  epf_wage_threshold, epf_er_under60_over_threshold, epf_er_orang_asli_over_threshold,
  socso_ee, socso_er, socso_er_over60, socso_ceiling,
  eis_rate, eis_ceiling,
  skbbk_ee, skbbk_ceiling, skbbk_from_month, skbbk_mandatory_to_month,
  gazette_url, updated_by)
select
  2027,
  epf_ee_under60, epf_er_under60, epf_ee_over60, epf_er_over60,
  epf_ee_orang_asli, epf_er_orang_asli,
  epf_ee_foreigner, epf_ee_foreigner_over60, epf_er_foreigner_flat,
  epf_wage_threshold, epf_er_under60_over_threshold, epf_er_orang_asli_over_threshold,
  socso_ee, socso_er, socso_er_over60, socso_ceiling,
  eis_rate, eis_ceiling,
  skbbk_ee, skbbk_ceiling,
  1,     -- a full year of the scheme, not June as in 2026
  null,  -- and no mandatory-until month, for the same reason
  gazette_url,
  'migration 306 - copied from 2026, UNVERIFIED against PERKESO 2027'
from payroll_statutory_rates
where year = 2026
on conflict (year) do nothing;

insert into payroll_contribution_bands (
  year, wage_from, wage_to, socso_ee, socso_er, socso_er_over60, skbbk, eis)
select
  2027, wage_from, wage_to, socso_ee, socso_er, socso_er_over60, skbbk, eis
from payroll_contribution_bands
where year = 2026
on conflict (year, wage_from) do nothing;

-- Verification. Expect 2027 alongside 2025 and 2026, 60 bands, and the
-- 2,700-2,800 band reading 13.75 / 48.15 / 5.50 / 20.65.
select year, count(*) as bands from payroll_contribution_bands group by year order by year;

select year, skbbk_ee, skbbk_from_month, skbbk_mandatory_to_month, socso_ceiling, updated_by
  from payroll_statutory_rates order by year;

select year, wage_from, wage_to, socso_ee, socso_er, eis, skbbk
  from payroll_contribution_bands
 where wage_from = 2700 order by year;

commit;

-- APPLIED 18 December 2026, on Finance's instruction.
--
-- Landed as 64 bands, not the 60 this file was written against: migration
-- 307 has since added PERKESO's four bands below RM100 to 2026, and this
-- copies whatever 2026 holds, so 2027 picked them up too. Both years now run
-- 0.00 to 5,900 with no gap.
--
-- Verified after applying:
--   2025 60 bands · 2026 64 · 2027 64
--   2026 vs 2027, every figure compared:  0 differences
--   rates row identical to 2026 but for skbbk_from_month 1 and no
--   mandatory-until month, which is the one change this migration makes
--
-- CHANGED NO FIGURE ANYWHERE, and was not expected to. lib/payroll/
-- statutory-year was already giving 2027 the 2026 schedule with the SKBBK
-- month reset to January, which is exactly the row now stored. The value of
-- applying it is that 2027 is visible on the rates page as a year somebody
-- can check and correct, rather than silently inherited.
--
-- STILL UNVERIFIED against PERKESO's own 2027 schedule. updated_by says so
-- on the row. If PERKESO publishes different figures for 2027, edit that
-- year on the rates page; nothing needs re-running.
