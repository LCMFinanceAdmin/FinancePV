-- 335: a correction records the two basics it was worked out from.
--
-- 329 stored the answer and the prose explaining it, and not the question. The
-- figures come from the engine, built twice over the same records -- but the
-- only trace of what the second build was told is `basis`, a sentence written
-- for a human: "Basic RM 2,150.00 -> RM 2,500.00 from October 2026."
--
-- That was enough while a correction could only be raised. It is not enough to
-- amend one, which is the whole of this change: to put a correction back in
-- front of the person who raised it, the page has to re-ask the engine the
-- same question, and the question is the employee, the year, the month it runs
-- from and the basic it should have been. Three of those are columns. The
-- fourth was a sentence, and reading a number back out of a sentence is how a
-- figure comes to be re-typed, which is the one thing this table was built to
-- avoid.
--
-- So: the two basics, as numbers. was_basic is what the records carried,
-- should_be is what they should have carried. Nullable, because every row
-- written before today has neither -- the page asks for the basic again when
-- it finds none rather than guessing at one.
--
-- They are inputs, not results: nothing is derived from them and no total
-- depends on them. The breakdown in `lines` remains the engine's own output
-- and the only authority for what is owed.

ALTER TABLE IF EXISTS payroll_salary_corrections
  ADD COLUMN IF NOT EXISTS was_basic NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS should_be NUMERIC(12,2);

DO $$
BEGIN
  IF to_regclass('public.payroll_salary_corrections') IS NOT NULL THEN
    COMMENT ON COLUMN payroll_salary_corrections.was_basic IS
      'The basic the records carried when this was worked out. An input to the '
      'engine, not a figure derived from one. NULL on rows raised before 335.';
    COMMENT ON COLUMN payroll_salary_corrections.should_be IS
      'The basic that should have applied from from_month. The second build '
      'was given this; the breakdown in lines is what came back. NULL on rows '
      'raised before 335.';
  END IF;
END $$;

-- Corrections raised before these columns existed, so they can be amended like
-- any other rather than being the rows the page cannot reopen.
--
-- Read off their own basis line rather than written in here. basis is
-- generated and not typed -- "Basic RM ... -> RM ... from <month> <year>." --
-- so both figures are already on the row and this only moves them into
-- columns. Nobody's pay is spelled out in a migration to do it: this file
-- lives in the repository, and the repository is public.
--
-- Guarded on both columns being empty, so it is safe to re-run and cannot
-- touch a correction that has since been amended. A row whose basis does not
-- carry two figures in that shape is left alone, and the form asks for its
-- basic again rather than guessing at one.
WITH parsed AS (
  SELECT id,
         regexp_match(basis, 'Basic RM ([0-9,]+\.[0-9]{2}).*? RM ([0-9,]+\.[0-9]{2}) from ') AS m
    FROM payroll_salary_corrections
   WHERE was_basic IS NULL AND should_be IS NULL AND basis IS NOT NULL
)
UPDATE payroll_salary_corrections c
   SET was_basic = replace(p.m[1], ',', '')::numeric,
       should_be = replace(p.m[2], ',', '')::numeric
  FROM parsed p
 WHERE c.id = p.id AND p.m IS NOT NULL;
