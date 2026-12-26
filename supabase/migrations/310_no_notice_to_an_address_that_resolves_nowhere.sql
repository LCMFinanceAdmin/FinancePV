-- 310: a notice addressed nowhere is not a notice.
--
-- Reported as a stray row to clean up: test-treasurer@unset.invalid holds
-- TREASURER and collects signatory notifications. It is not stray. Migration
-- 130 created it on request, as a test PERSON holding a REAL role -- the
-- reasoning there is worth keeping: a TEST_TREASURER role key would have had to
-- be added to the 97 places TREASURER appears, and would grant nothing until it
-- was. Signing resolves by role with `.some`, so a second account holding the
-- real role behaves identically to the first and cannot drift out of step. The
-- address is unset deliberately, to be filled in from Access & Roles, and
-- `.invalid` is reserved by RFC 2606 so it resolves nowhere and nobody can sign
-- in with it. Both fixtures are flagged is_test_account and sit on no directory
-- record, so they do not disturb resolve_role_email() either.
--
-- So the row stays. This is migration 201's judgement and it was right: a test
-- fixture is deliberate, and the mistake is never the fixture's existence, it
-- is letting a fixture answer a question it should not. 201 made one such
-- question precise -- whether a ministry really has a verifier -- and named the
-- other in passing without fixing it:
--
--   "Every Education notification is addressed to unset.invalid and goes
--    nowhere, while the sender is told the committee was notified."
--
-- That second one is still true, now for the Treasurer as well. Thirteen places
-- across nine edge functions select recipients as "every account holding role
-- X" and hand the list straight to the notifier, so each picks up whichever
-- fixtures hold that role. The false assurance is the real cost; the clutter
-- is small, 2 rows of 76 since September.
--
-- Fixing it at all thirteen would be thirteen edits, nine function deploys, and
-- no protection at all for the fourteenth place somebody writes next month --
-- which is how this one survived 201. So the rule goes where the rows land, as
-- a rule about what a notification IS: one addressed to an address that cannot
-- receive it is not written.
--
-- Keyed on the unreachable address, NOT on is_test_account. That distinction is
-- the whole point. A fixture is meant to be given a real address from Access &
-- Roles, and the moment it has one it should be notified like anybody else --
-- that is what it is for. What is suppressed here is not "test accounts", it is
-- undeliverable post.
--
-- Push needs nothing: it is keyed on push_subscriptions, and an address that
-- has never signed in has none, so it was already a no-op.

BEGIN;

CREATE OR REPLACE FUNCTION skip_unreachable_notification()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- RFC 2606 reserves .invalid permanently: an address there resolves nowhere,
  -- by construction and for good. Returning NULL skips this row and leaves the
  -- rest of the insert alone, which matters because these arrive in batches --
  -- one per officer. Refusing instead would mean a fixture holding a role could
  -- stop the real holders being told anything.
  IF lower(COALESCE(NEW.recipient_email, '')) LIKE '%@unset.invalid' THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION skip_unreachable_notification() IS
  'Drops notifications addressed to the reserved .invalid TLD, which cannot receive them. Keyed on the address, not on is_test_account: a fixture given a real login from Access & Roles is notified normally.';

DROP TRIGGER IF EXISTS trg_skip_unreachable_notification ON notifications;
CREATE TRIGGER trg_skip_unreachable_notification
  BEFORE INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION skip_unreachable_notification();

-- The ones already written. Nobody has read them and nobody can.
DELETE FROM notifications WHERE lower(COALESCE(recipient_email, '')) LIKE '%@unset.invalid';

-- Prove the rule holds both ways: the unreachable row is dropped and a real one
-- beside it in the same statement still lands. Done against a real recipient
-- inside a transaction that is checked and then undone.
DO $$
DECLARE real_recipient TEXT; planted INT; junk INT;
BEGIN
  SELECT email INTO real_recipient FROM user_roles
   WHERE email NOT LIKE '%@unset.invalid' AND role = 'TREASURER' LIMIT 1;
  IF real_recipient IS NULL THEN
    RAISE EXCEPTION 'No real Treasurer to test delivery against. Nothing has been changed.';
  END IF;

  INSERT INTO notifications (recipient_email, type, message, read, created_at)
  VALUES (real_recipient,                   'TEST_310', 'reachable',   FALSE, NOW()),
         ('test-treasurer@unset.invalid',   'TEST_310', 'unreachable', FALSE, NOW());

  SELECT count(*) INTO planted FROM notifications
   WHERE type = 'TEST_310' AND recipient_email = real_recipient;
  SELECT count(*) INTO junk FROM notifications
   WHERE type = 'TEST_310' AND lower(recipient_email) LIKE '%@unset.invalid';

  IF planted <> 1 THEN
    RAISE EXCEPTION 'The trigger dropped a deliverable notification (% kept). Nothing has been changed.', planted;
  END IF;
  IF junk <> 0 THEN
    RAISE EXCEPTION 'The trigger let through % undeliverable notification(s). Nothing has been changed.', junk;
  END IF;

  DELETE FROM notifications WHERE type = 'TEST_310';
END $$;

SELECT (SELECT count(*) FROM notifications WHERE lower(recipient_email) LIKE '%@unset.invalid') AS undeliverable_left,
       (SELECT count(*) FROM notifications)                                                     AS notifications_total,
       (SELECT count(*) FROM notifications WHERE type = 'TEST_310')                             AS test_rows_left,
       (SELECT count(*) FROM user_roles WHERE lower(email) LIKE '%@unset.invalid')              AS fixtures_still_here;

COMMIT;
