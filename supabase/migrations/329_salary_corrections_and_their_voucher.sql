-- 329: a salary correction, and the voucher that pays it
--
-- A salary revision agreed later than the month it should have run from
-- underpays every month in between. Until now that was found by hand and paid
-- on a voucher typed from scratch, which left the arrears attached to nothing:
-- not to the person, not to the revision that caused it, and not to the months
-- it covered. The next person to ask "why did we pay him RM 1,222.60 in
-- February?" had a voucher and nothing behind it.
--
-- This is that record. One row per correction, carrying the whole breakdown
-- rather than a single figure, because the gross is not what the payment costs
-- and the net is not what the employee is owed before deductions -- and
-- because EPF, PERKESO and LHDN each need their own part of it.
--
-- The figures are not entered. They are the difference between the year as it
-- stands and the year as it should have stood, both built through the engine
-- that prints the statement, so a correction cannot disagree with the
-- statement it corrects. See lib/payroll/salary-arrears.
--
-- These post to LCM HQ: ministry "Head Quarters (HQ)", dept "Payroll" -- the
-- same posting the monthly payroll vouchers already use.

CREATE TABLE IF NOT EXISTS payroll_salary_corrections (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   UUID NOT NULL REFERENCES payroll_employees(id) ON DELETE CASCADE,

  -- What it covers.
  year          INTEGER NOT NULL,
  from_month    INTEGER NOT NULL CHECK (from_month BETWEEN 1 AND 12),
  period_label  TEXT,

  -- Why, and on what basis it was worked out.
  reason        TEXT NOT NULL,
  basis         TEXT,
  -- The revision that caused it, where there is one. ON DELETE SET NULL: the
  -- correction was still paid even if the row it came from is later replaced.
  salary_id     UUID REFERENCES payroll_salary(id) ON DELETE SET NULL,

  -- The whole breakdown. The employer parts are LCM's cost, not deductions.
  gross         NUMERIC(12,2) NOT NULL DEFAULT 0,
  epf_ee        NUMERIC(12,2) NOT NULL DEFAULT 0,
  epf_er        NUMERIC(12,2) NOT NULL DEFAULT 0,
  socso_ee      NUMERIC(12,2) NOT NULL DEFAULT 0,
  socso_er      NUMERIC(12,2) NOT NULL DEFAULT 0,
  skbbk         NUMERIC(12,2) NOT NULL DEFAULT 0,
  eis_ee        NUMERIC(12,2) NOT NULL DEFAULT 0,
  eis_er        NUMERIC(12,2) NOT NULL DEFAULT 0,
  pcb           NUMERIC(12,2) NOT NULL DEFAULT 0,
  net           NUMERIC(12,2) NOT NULL DEFAULT 0,
  cost          NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Each month it covers and the thirteenth, as the sheet lists them.
  lines         JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- The voucher it is paid on, once one is raised.
  pv_id         UUID,
  pv_no         TEXT,
  pv_status     TEXT,
  raised_at     TIMESTAMPTZ,
  raised_by     TEXT,

  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE payroll_salary_corrections IS
  'Money owed to somebody because their salary was revised later than it '
  'should have run from. One row per correction, with the breakdown each '
  'statutory body needs, and the voucher it was paid on.';

COMMENT ON COLUMN payroll_salary_corrections.lines IS
  'The months it covers and the thirteenth, each with the same figures as the '
  'row. The difference for that month, not that month''s pay.';

CREATE INDEX IF NOT EXISTS payroll_salary_corrections_employee_idx
  ON payroll_salary_corrections (employee_id, year);
CREATE INDEX IF NOT EXISTS payroll_salary_corrections_pv_idx
  ON payroll_salary_corrections (pv_id) WHERE pv_id IS NOT NULL;

ALTER TABLE payroll_salary_corrections ENABLE ROW LEVEL SECURITY;

-- Read: whoever runs or oversees payroll, and the person it is about. Seeing
-- what you were underpaid is not a privilege.
DROP POLICY IF EXISTS psc_read ON payroll_salary_corrections;
CREATE POLICY psc_read ON payroll_salary_corrections FOR SELECT
  USING (can_manage_payroll() OR can_oversee_payroll()
         OR employee_id = my_payroll_employee_id());

-- Write: the same hands that may change a payroll figure, because that is
-- what this is -- a figure that should have been paid and was not.
DROP POLICY IF EXISTS psc_write ON payroll_salary_corrections;
CREATE POLICY psc_write ON payroll_salary_corrections FOR ALL
  USING (can_edit_payroll_figures()) WITH CHECK (can_edit_payroll_figures());
