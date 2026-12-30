-- 328: a ministry may edit its own budget while it waits on the Treasurer,
--      and editing it reopens it as a draft.
--
-- Asked for directly: "when an EXCO member submits the budget ... please allow
-- them to edit it without any hassle or processes."
--
-- Until now, submitting froze it. Migration 248 gave a ministry the lines of
-- its own budget "while it is a draft and not after", and both the page and
-- these policies stopped at DRAFT/REJECTED. So an EXCO member who spotted a
-- mistake a minute after submitting had no way back: the lines were locked,
-- and the only route to a correction was a change request decided by somebody
-- else -- for a budget that was not yet in force and that nobody had approved.
--
-- What changes: SUBMITTED joins DRAFT and REJECTED, for the ministry that
-- holds the budget, on lines that still carry a proposal_id.
--
-- What does NOT change: a budget already in force. approve_budget_proposal
-- clears proposal_id when it approves, so a live line fails the
-- "proposal_id IS NOT NULL" test here and is untouchable by a ministry
-- whatever its status says. Changing a live budget remains a
-- budget_change_requests row that an officer decides, citing a resolution from
-- the EXCO register. That was the explicit choice when this was asked: the
-- lock that was unhelpful is the one before the budget is in force.
--
-- The catch this has to answer: the Treasurer is reading the package while the
-- ministry is editing it. Left alone, they would approve figures that moved
-- after they read them, with nothing saying so. So editing a SUBMITTED
-- proposal returns it to DRAFT -- the submission is withdrawn by the act of
-- changing it, and the ministry submits again when they are done. No button to
-- find and nothing to ask for, which is what "without any hassle" has to mean
-- if it is also to mean the Treasurer approves what they actually read.
--
-- And the guard that makes that real: approve_budget_proposal did not check
-- the status at all. It would happily approve a DRAFT -- and since it begins
-- by deleting the live lines for that ministry and year before promoting the
-- proposal's, approving a reopened draft would have destroyed a live budget
-- and installed half-finished figures in its place. Harmless while the page
-- only ever offered the button on a submitted proposal; not harmless once a
-- proposal can leave SUBMITTED while that page is open. It now refuses
-- anything but SUBMITTED and says why.

BEGIN;

-- ── 1. SUBMITTED joins the statuses a ministry may write ──────────────────
-- Written out one policy at a time rather than patched by regex: these are
-- security predicates, and a pattern that matched the wrong sub-expression
-- would look exactly like one that worked.

ALTER POLICY budget_items_insert ON budget_items
  WITH CHECK (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    )
  );

-- Both halves. budget_items_update carries a USING and a WITH CHECK, and
-- changing only one of them refuses the save with no error at all.
ALTER POLICY budget_items_update ON budget_items
  USING (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    )
  )
  WITH CHECK (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    )
  );

ALTER POLICY budget_items_delete ON budget_items
  USING (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    )
  );

-- ── 2. Editing a submitted budget withdraws the submission ────────────────
CREATE OR REPLACE FUNCTION public.reopen_proposal_on_ministry_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_proposal uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_proposal := OLD.proposal_id;
  ELSE                     v_proposal := NEW.proposal_id;
  END IF;

  -- A live line carries no proposal, and there is nothing to withdraw.
  IF v_proposal IS NULL THEN RETURN NULL; END IF;

  -- Finance editing the package as part of reviewing it is not the ministry
  -- changing its mind, and their edits leave the submission standing, exactly
  -- as before this migration. Only the ministry's own edit withdraws it.
  IF can_write_money() THEN RETURN NULL; END IF;

  UPDATE budget_proposals
     SET status = 'DRAFT', submitted_at = NULL
   WHERE id = v_proposal AND status = 'SUBMITTED';

  RETURN NULL;
END;
$fn$;

DROP TRIGGER IF EXISTS budget_items_reopen_proposal ON budget_items;
CREATE TRIGGER budget_items_reopen_proposal
  AFTER INSERT OR UPDATE OR DELETE ON budget_items
  FOR EACH ROW EXECUTE FUNCTION reopen_proposal_on_ministry_edit();

-- ── 3. Approval refuses anything that is not submitted ────────────────────
-- Body unchanged but for the status check and the variable it reads.
CREATE OR REPLACE FUNCTION public.approve_budget_proposal(
  proposal uuid, decided_by_email text, p_resolution uuid, note text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  target_ministry TEXT;
  target_year     INT;
  target_status   TEXT;
  v_ref           TEXT;
  v_date          DATE;
BEGIN
  IF NOT can_record_budget_decision() THEN
    RAISE EXCEPTION 'Only the Treasurer or a Finance Executive may record a budget decision';
  END IF;

  SELECT c.v_ref, c.v_date INTO v_ref, v_date FROM cite_resolution(p_resolution) c;

  SELECT ministry, year, status INTO target_ministry, target_year, target_status
    FROM budget_proposals WHERE id = proposal;
  IF target_ministry IS NULL THEN
    RAISE EXCEPTION 'Budget proposal not found';
  END IF;

  -- Everything below deletes the ministry's live lines for that year before
  -- promoting this proposal's. On anything but a submitted proposal that is
  -- not an approval, it is a replacement of a budget nobody asked to replace.
  IF target_status <> 'SUBMITTED' THEN
    RAISE EXCEPTION
      'This budget is no longer submitted — it is now %. The ministry reopened it to make changes, so it has to be submitted again before it can be approved. Reload the page.',
      target_status;
  END IF;

  -- Replace any live lines for that ministry/year, so approving a revised
  -- proposal doesn't leave superseded lines behind alongside it.
  DELETE FROM budget_items
   WHERE ministry = target_ministry AND year = target_year AND proposal_id IS NULL;

  UPDATE budget_items SET proposal_id = NULL WHERE proposal_id = proposal;

  UPDATE budget_proposals
     SET status = 'APPROVED', decided_by = decided_by_email,
         decided_at = NOW(), decision_note = note,
         resolution_id = p_resolution,
         resolution_ref = v_ref, resolution_date = v_date
   WHERE id = proposal;
END;
$fn$;

COMMIT;
