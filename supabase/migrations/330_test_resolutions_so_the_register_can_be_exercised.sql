-- 330: test entries in the EXCO register, so the citation flows can be tried.
--
-- TEST DATA. Not a record of anything that happened. Every reference begins
-- with TEST/ and every subject with [TEST] so that nobody reading the register,
-- or a budget decision citing one of these, can mistake it for a decision the
-- EXCO took. recorded_by says "seed (test data)" rather than naming a person,
-- because no person recorded them.
--
-- Why they exist: approving a budget, deciding a budget change request and
-- opening an edit window (migration 329) all require a resolution to cite, and
-- the register was empty. The picker can record one inline at the moment it is
-- needed -- which is how this is meant to work in earnest -- but there was no
-- way to exercise those paths without creating a real-looking entry first.
--
-- REMOVING THEM, once the real minute book goes in:
--
--   DELETE FROM exco_resolutions WHERE ref LIKE 'TEST/%';
--   DELETE FROM exco_meetings    WHERE ref LIKE 'TEST/%';
--
-- Run the resolutions line first; the meeting cannot go while its resolutions
-- are still there. And note that a resolution ANY decision has cited will
-- refuse to be deleted at all -- the foreign keys are ON DELETE RESTRICT, by
-- design, so that a budget decision can never end up pointing at nothing. If
-- that delete fails, the test entry has been used in earnest and is now part
-- of the record. Decide what the real citation should have been and correct
-- the decision, rather than trying to force the row out.
--
-- Fixed ids (7e57 = "test") so this is safe to run twice and simple to find.

BEGIN;

INSERT INTO exco_meetings (id, ref, kind, meeting_date, venue, chaired_by, notes, recorded_by)
VALUES (
  '7e570000-0000-4000-8000-000000000001',
  'TEST/EXCO/2026-12',
  'EXCO',
  DATE '2026-12-30',
  'Test data — no such meeting was held',
  'Test data',
  'Seeded so the budget approval, change-request and edit-window flows can be tried end to end. Delete once the real minute book is entered. See migration 330.',
  'seed (test data)'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO exco_resolutions (id, meeting_id, ref, subject, detail, ministry, amount, recorded_by)
VALUES
  ('7e570000-0000-4000-8000-000000000101',
   '7e570000-0000-4000-8000-000000000001',
   'TEST/EXCO/2026-12/01',
   '[TEST] Education 2027 budget approved',
   'Test entry. Cite this only while trying the budget approval flow.',
   'Education', 50000,
   'seed (test data)'),

  ('7e570000-0000-4000-8000-000000000102',
   '7e570000-0000-4000-8000-000000000001',
   'TEST/EXCO/2026-12/02',
   '[TEST] Young Adults & Youth (YAY) 2027 budget approved',
   'Test entry. Cite this only while trying the budget approval flow.',
   'Young Adults & Youth (YAY)', NULL,
   'seed (test data)'),

  ('7e570000-0000-4000-8000-000000000103',
   '7e570000-0000-4000-8000-000000000001',
   'TEST/EXCO/2026-12/03',
   '[TEST] A budget in force opened to its ministry for revision',
   'Test entry for the edit window added in migration 329.',
   NULL, NULL,
   'seed (test data)'),

  ('7e570000-0000-4000-8000-000000000104',
   '7e570000-0000-4000-8000-000000000001',
   'TEST/EXCO/2026-12/04',
   '[TEST] Budget change requests decided',
   'Test entry for deciding a budget_change_requests row.',
   NULL, NULL,
   'seed (test data)'),

  ('7e570000-0000-4000-8000-000000000105',
   '7e570000-0000-4000-8000-000000000001',
   'TEST/EXCO/2026-12/05',
   '[TEST] A budget sent back for revision',
   'Test entry for the Send back decision on a submitted budget.',
   NULL, NULL,
   'seed (test data)')
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE n INT; untagged INT;
BEGIN
  SELECT count(*) INTO n FROM exco_resolutions WHERE ref LIKE 'TEST/%';
  IF n < 5 THEN
    RAISE EXCEPTION 'Expected 5 test resolutions, found %.', n;
  END IF;

  -- Nothing may have been seeded that does not announce itself as test data.
  SELECT count(*) INTO untagged
    FROM exco_resolutions
   WHERE recorded_by = 'seed (test data)' AND (ref NOT LIKE 'TEST/%' OR subject NOT LIKE '[TEST]%');
  IF untagged <> 0 THEN
    RAISE EXCEPTION '% seeded resolution(s) are not marked as test data.', untagged;
  END IF;
END $$;

SELECT m.ref AS meeting, r.ref AS resolution, r.subject
  FROM exco_resolutions r JOIN exco_meetings m ON m.id = r.meeting_id
 WHERE r.ref LIKE 'TEST/%' ORDER BY r.ref;

COMMIT;
