-- Employer EPF at the bare statutory rate, without LCM's top-up.
--
-- Past retirement age the employer rate is `epf_er_over60`, which is 7%: the
-- 4% statute requires and 3% LCM adds of its own accord. Every one of the
-- eleven people past that age gets the 7%, and the rule gives it to them
-- without asking -- there is no way to say that an engagement carries only
-- the statutory part.
--
-- One engagement appears to. It was recorded as thirteen keyed adjustments
-- for one year, reason "Employer 4%", landing within RM 41.60 of an exact 4%
-- across the year -- somebody computing a rate, not making a slip. Being
-- keyed against months of a single year, it does not carry, so the following
-- year silently reverts to 7%.
--
-- Two columns, because both figures are policy and neither should be derived
-- from the other: the rate itself on the schedule, and who it applies to on
-- the person.

alter table payroll_statutory_rates
  add column if not exists epf_er_over60_statutory numeric(6,4);

comment on column payroll_statutory_rates.epf_er_over60_statutory is
  'The employer EPF rate past retirement age WITHOUT LCM''s top-up -- the '
  'part the statute requires. Read only for somebody whose record says the '
  'top-up is not part of their engagement; everybody else gets '
  'epf_er_over60. Null means the schedule does not distinguish the two, and '
  'the rule then falls back to epf_er_over60 so nobody silently loses it.';

-- 4% is the statutory employer rate for a member past 60 and is unchanged
-- between the two years keyed. Set only where it is still null, so a figure
-- somebody has revised by hand is never overwritten by a re-run.
update payroll_statutory_rates
   set epf_er_over60_statutory = 0.0400
 where epf_er_over60_statutory is null;

alter table payroll_employees
  add column if not exists epf_employer_statutory_only boolean not null default false;

comment on column payroll_employees.epf_employer_statutory_only is
  'This engagement carries the statutory employer EPF only, not LCM''s 3% '
  'top-up. Read past retirement age, where the top-up is what separates the '
  '7% from the 4%; below it the rate is the rate and this does nothing. '
  'Does not touch the employee''s own contribution, SOCSO, EIS or SKBBK.';

-- False for everybody, so no figure moves until somebody is ticked. Who is
-- ticked is data, set from the employee's record, and deliberately not
-- written here: this repository is public.
