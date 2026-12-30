-- 333: remove the test entries seeded in migration 330.
--
-- They were seeded an hour before this so that the citation flows could be
-- tried. Those flows no longer cite anything: migration 331 made the citation
-- optional and the budget screens now carry the minutes themselves, and the
-- register page has no resolutions on it at all. So the five resolutions have
-- nothing left to do, and the meeting they hang off -- which never happened,
-- and says so in its own venue field -- would otherwise sit in the minutes
-- list looking like a meeting whose minutes nobody has filed.
--
-- Guarded rather than trusted. If any decision has cited one of these in the
-- meantime, it is part of the record now and this refuses instead of quietly
-- stranding a reference: the foreign keys are ON DELETE RESTRICT and would
-- refuse too, but an error naming the problem beats a constraint violation.
--
-- Only the rows migration 330 wrote: keyed on the TEST/ prefix AND the
-- recorded_by it stamped, so a real meeting that happens to be referenced
-- TEST-something cannot be caught by this.

BEGIN;

DO $$
DECLARE cited int;
BEGIN
  SELECT
    (SELECT count(*) FROM budget_proposals       p JOIN exco_resolutions r ON r.id = p.resolution_id WHERE r.ref LIKE 'TEST/%')
  + (SELECT count(*) FROM budget_change_requests c JOIN exco_resolutions r ON r.id = c.resolution_id WHERE r.ref LIKE 'TEST/%')
  + (SELECT count(*) FROM budget_edit_windows    w JOIN exco_resolutions r ON r.id = w.resolution_id WHERE r.ref LIKE 'TEST/%')
    INTO cited;

  IF cited > 0 THEN
    RAISE EXCEPTION
      'A test resolution is cited by % budget decision(s). It is part of the record now — correct the decision rather than removing the row.', cited;
  END IF;
END $$;

DELETE FROM exco_resolutions
 WHERE ref LIKE 'TEST/%' AND recorded_by = 'seed (test data)';

DELETE FROM exco_meetings
 WHERE ref LIKE 'TEST/%' AND recorded_by = 'seed (test data)'
   AND NOT EXISTS (SELECT 1 FROM exco_resolutions r WHERE r.meeting_id = exco_meetings.id);

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM exco_resolutions WHERE recorded_by = 'seed (test data)';
  IF n <> 0 THEN RAISE EXCEPTION '% seeded resolution(s) left behind.', n; END IF;
  SELECT count(*) INTO n FROM exco_meetings WHERE recorded_by = 'seed (test data)';
  IF n <> 0 THEN RAISE EXCEPTION '% seeded meeting(s) left behind.', n; END IF;
END $$;

COMMIT;
