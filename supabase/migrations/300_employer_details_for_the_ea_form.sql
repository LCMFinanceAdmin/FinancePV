-- What Form EA needs about the employer, which nothing held.
--
-- The EA form (C.P. 8A) carries the employer's tax reference, the LHDN branch,
-- the postal address and telephone number, and the name and designation of
-- whoever signs it. payroll_employers held the name and an employer_tax_ref
-- column that was never filled; the rest had nowhere to live. organisations
-- holds outside bodies -- partner churches, the Trustees -- not the church as
-- an employer, and every address in it is null.
--
-- These are letterhead details, printed on every EA form the church issues.
-- They are set here so the form works out of the box, and can be edited later
-- without a developer.

BEGIN;

ALTER TABLE payroll_employers
  ADD COLUMN IF NOT EXISTS address             TEXT,
  ADD COLUMN IF NOT EXISTS phone               TEXT,
  ADD COLUMN IF NOT EXISTS lhdn_branch         TEXT,
  ADD COLUMN IF NOT EXISTS ea_officer_name     TEXT,
  ADD COLUMN IF NOT EXISTS ea_officer_role     TEXT;

COMMENT ON COLUMN payroll_employers.employer_tax_ref IS
  'The E number on Form EA, without the leading E -- for example 0292037204.';
COMMENT ON COLUMN payroll_employers.lhdn_branch IS
  'The LHDNM state or branch the employer files under, printed on Form EA.';
COMMENT ON COLUMN payroll_employers.ea_officer_name IS
  'Who signs Form EA on the employer''s behalf. Blank leaves the line to be '
  'signed by hand, which is what the printed form expects anyway.';

-- The church's own details, from the EA form it already issues.
UPDATE payroll_employers
   SET employer_tax_ref = COALESCE(NULLIF(employer_tax_ref, ''), 'E0292037204'),
       address = COALESCE(NULLIF(address, ''),
                 'Luther Centre, Level 6, No. 6, Jalan Utara, '
              || '46200 Petaling Jaya, Selangor, Malaysia'),
       updated_at = NOW()
 WHERE code = 'LCM';

-- The Trustees employ nobody today. The columns exist for them; the values are
-- not invented, because an EA form carrying a guessed tax reference is worse
-- than one that visibly needs filling in.

DO $$
DECLARE v INT;
BEGIN
  SELECT COUNT(*) INTO v FROM payroll_employers
   WHERE code = 'LCM' AND employer_tax_ref IS NOT NULL AND address IS NOT NULL;
  IF v <> 1 THEN
    RAISE EXCEPTION 'LCM employer details did not take.';
  END IF;
  RAISE NOTICE 'Employer EA details in place.';
END $$;

COMMIT;
