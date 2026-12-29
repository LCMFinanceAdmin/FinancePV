-- EIS, stopped on its own.
--
-- EIS covers citizens and permanent residents; a foreign national is outside
-- the scheme. The rule already knows that -- `inEis = !over60 &&
-- !isForeigner` -- but reaching it through `is_foreigner` switches off three
-- things at once, because a foreign national is also not an EPF member by
-- default and is covered by SOCSO for employment injury only.
--
-- Two of our pastors are foreign nationals whom LCM nonetheless pays full
-- EPF, 13% plus 3%, as a matter of church policy. Setting `is_foreigner` on
-- them would have taken RM 6,000 a year of employer EPF off one and RM 5,880
-- off the other. So the EIS part is separated out and can be set by itself.
--
-- Until now it was done with twelve keyed adjustments a year, one a month,
-- which is why 2027 charged EIS again: the corrections were for 2026 and
-- nothing carried them forward. A fact about a person belongs on the person.

alter table payroll_employees
  add column if not exists eis_exempt boolean not null default false;

comment on column payroll_employees.eis_exempt is
  'Outside the EIS scheme although not flagged is_foreigner -- a foreign '
  'national whose EPF and SOCSO are to be left as they are. Stops EIS for '
  'both sides, in every year, without touching anything else.';

-- Nobody is exempt by default, so this adds nothing to anybody's statement
-- until somebody is ticked. Who is exempt is data, set from the employee's
-- record, and is deliberately not written here: the repository is public.
