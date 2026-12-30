-- The salary scale, from the policy document
--
-- Migration 252 built the scale and 255 added the dates behind it, and both
-- have stood empty ever since: no rung, no figure, and so a qualification
-- code nobody could set. Every statement prints "Qualification not recorded",
-- including the one belonging to a pastor whose basic was raised precisely
-- because he had gained a new qualification.
--
-- These are the seven rungs and their figures, with effect from 1 January
-- 2026, as section 4.1 Basic Monthly Salary sets them out.
--
-- Seeding only. Nobody's pay is derived from this: no employee carries a
-- qualification code yet, so filling the table changes no figure on any
-- sheet. What it does is make it possible to record what somebody holds, and
-- to read a basic set in 2026 against the scale that was in force in 2026 --
-- which is the whole point of a scale point being effective-dated.
--
-- Note for whoever reads this next: forty-one pastors sit exactly RM 50 above
-- one of these rungs (1,750 / 1,950 / 2,150 / 2,350). Every one of those
-- figures arrived whole in the September 2026 import, so nothing on record
-- says whether the RM 50 is a deliberate premium or a scale that had moved on
-- without them. It is left alone here, and should be settled before anyone
-- derives a basic from this table rather than reading it.
--
-- Re-runnable: the rungs upsert on code, the figures on (code, date).

BEGIN;

INSERT INTO qualifications (code, label, rank, note, created_by) VALUES
  ('CERT_THEOLOGY', 'Certificate in Theology',  1, 'Scale 4.1', 'migration 327'),
  ('DIP_THEOLOGY',  'Diploma in Theology/MCS',  2, 'Scale 4.1', 'migration 327'),
  ('BTH',           'B.Th./B.Div',              3, 'Scale 4.1', 'migration 327'),
  ('MDIV',          'M.Div./M.Min.',            4, 'Scale 4.1', 'migration 327'),
  ('MTH',           'M.Th./M.A. in Theology',   5, 'Scale 4.1', 'migration 327'),
  ('DMIN',          'D.Min./D.Miss',            6, 'Scale 4.1', 'migration 327'),
  ('PHD',           'Ph.D./Th.D.',              7, 'Scale 4.1', 'migration 327')
ON CONFLICT (code) DO UPDATE
  SET label = EXCLUDED.label, rank = EXCLUDED.rank;

INSERT INTO qualification_salary_points
    (qualification_code, base_salary, effective_from, note, created_by) VALUES
  ('CERT_THEOLOGY', 1700.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327'),
  ('DIP_THEOLOGY',  1900.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327'),
  ('BTH',           2100.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327'),
  ('MDIV',          2300.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327'),
  ('MTH',           2500.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327'),
  ('DMIN',          2700.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327'),
  ('PHD',           2900.00, '2026-01-01', 'Scale 4.1, w.e.f. 1 Jan 2026', 'migration 327')
ON CONFLICT (qualification_code, effective_from) DO UPDATE
  SET base_salary = EXCLUDED.base_salary, note = EXCLUDED.note;

COMMIT;
