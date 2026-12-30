-- 329: the Treasurer may open a live budget to its ministry, for a while.
--
-- Asked for: "allow the treasurer to give access to edit" -- for a budget that
-- is already approved and in force, where until now the only route was a
-- budget_change_requests row that an officer decides line by line. For a
-- ministry reworking several lines after a decision that was already taken at
-- the meeting, that is a lot of process to say one thing.
--
-- A window is deliberately NOT a loosening of who may change a live budget. It
-- is the same decision, taken once instead of per line:
--
--   * only the Treasurer or a Finance Executive may open one, the same test
--     that guards approving a budget (can_record_budget_decision);
--   * it cites a resolution from the EXCO register, like every other budget
--     decision (migration 265), and the register row cannot then be deleted;
--   * it expires by itself. A window nobody closes is the whole risk, so it
--     closes whether or not anybody remembers it;
--   * it reaches exactly one ministry's one year, never "live budget" at large;
--   * and every line changed through it is recorded -- what it was, what it
--     became, who did it. budget_items carries no history of its own, so
--     without this an open window would be strictly less accountable than the
--     change requests it replaces, which at least keep proposed_data.
--
-- Closing it early is a plain UPDATE by the same people who may open one.

BEGIN;

CREATE TABLE IF NOT EXISTS budget_edit_windows (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ministry          text        NOT NULL,
  year              int         NOT NULL,
  opened_by         text        NOT NULL,
  opened_at         timestamptz NOT NULL DEFAULT NOW(),
  expires_at        timestamptz NOT NULL,
  closed_at         timestamptz,
  closed_by         text,
  -- ON DELETE RESTRICT: a resolution something stands on cannot be deleted,
  -- the same rule the other budget decisions follow.
  resolution_id     uuid        NOT NULL REFERENCES exco_resolutions(id) ON DELETE RESTRICT,
  resolution_ref    text,
  resolution_date   date,
  note              text
);

CREATE INDEX IF NOT EXISTS budget_edit_windows_open_idx
  ON budget_edit_windows (ministry, year) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS budget_edit_window_changes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  window_id       uuid        NOT NULL REFERENCES budget_edit_windows(id) ON DELETE RESTRICT,
  budget_item_id  uuid,
  ministry        text        NOT NULL,
  year            int         NOT NULL,
  action          text        NOT NULL,
  project_name    text,
  before_data     jsonb,
  after_data      jsonb,
  changed_by      text,
  changed_at      timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS budget_edit_window_changes_window_idx
  ON budget_edit_window_changes (window_id, changed_at DESC);

-- ── The open window for a ministry and year, if there is one ──────────────
CREATE OR REPLACE FUNCTION public.open_budget_window_for(p_ministry text, p_year int)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT w.id FROM budget_edit_windows w
   WHERE w.ministry = p_ministry AND w.year = p_year
     AND w.closed_at IS NULL AND w.expires_at > NOW()
   ORDER BY w.expires_at DESC
   LIMIT 1;
$fn$;

-- ── Opening one ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.open_budget_edit_window(
  p_ministry text, p_year int, p_resolution uuid, p_days int DEFAULT 3, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_ref  text;
  v_date date;
  v_id   uuid;
BEGIN
  IF NOT can_record_budget_decision() THEN
    RAISE EXCEPTION 'Only the Treasurer or a Finance Executive may open a budget for editing';
  END IF;

  -- A window that never ends is the thing this is built to avoid.
  IF p_days IS NULL OR p_days < 1 OR p_days > 30 THEN
    RAISE EXCEPTION 'An edit window runs between 1 and 30 days; % was asked for', p_days;
  END IF;

  SELECT c.v_ref, c.v_date INTO v_ref, v_date FROM cite_resolution(p_resolution) c;

  -- Asking twice extends rather than stacking, so "is it open?" has one answer.
  UPDATE budget_edit_windows
     SET closed_at = NOW(), closed_by = COALESCE(current_account_email(), 'superseded')
   WHERE ministry = p_ministry AND year = p_year
     AND closed_at IS NULL AND expires_at > NOW();

  INSERT INTO budget_edit_windows
    (ministry, year, opened_by, expires_at, resolution_id, resolution_ref, resolution_date, note)
  VALUES
    (p_ministry, p_year, COALESCE(current_account_email(), 'unknown'),
     NOW() + make_interval(days => p_days), p_resolution, v_ref, v_date, p_note)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$fn$;

-- ── Closing one early ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.close_budget_edit_window(p_window uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  IF NOT can_record_budget_decision() THEN
    RAISE EXCEPTION 'Only the Treasurer or a Finance Executive may close a budget edit window';
  END IF;
  UPDATE budget_edit_windows
     SET closed_at = NOW(), closed_by = COALESCE(current_account_email(), 'unknown')
   WHERE id = p_window AND closed_at IS NULL;
END;
$fn$;

-- ── What the window lets through ──────────────────────────────────────────
-- A live line carries no proposal_id. The three policies keep every branch
-- they had; this adds one, and only for the ministry that holds the budget.
ALTER POLICY budget_items_insert ON budget_items
  WITH CHECK (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    ) OR (
      holds_ministry(ministry) AND proposal_id IS NULL
      AND open_budget_window_for(ministry, year) IS NOT NULL
    )
  );

ALTER POLICY budget_items_update ON budget_items
  USING (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    ) OR (
      holds_ministry(ministry) AND proposal_id IS NULL
      AND open_budget_window_for(ministry, year) IS NOT NULL
    )
  )
  WITH CHECK (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    ) OR (
      holds_ministry(ministry) AND proposal_id IS NULL
      AND open_budget_window_for(ministry, year) IS NOT NULL
    )
  );

ALTER POLICY budget_items_delete ON budget_items
  USING (
    can_write_money() OR (
      holds_ministry(ministry) AND proposal_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM budget_proposals p
                   WHERE p.id = budget_items.proposal_id
                     AND p.status = ANY (ARRAY['DRAFT','REJECTED','SUBMITTED']))
    ) OR (
      holds_ministry(ministry) AND proposal_id IS NULL
      AND open_budget_window_for(ministry, year) IS NOT NULL
    )
  );

-- ── Every line changed through a window is written down ───────────────────
CREATE OR REPLACE FUNCTION public.log_live_budget_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_row      record;
  v_window   uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;

  -- Proposal lines are not live budget; they have their own story.
  IF v_row.proposal_id IS NOT NULL THEN RETURN NULL; END IF;
  -- Finance writing a live line is its ordinary authority, not a window.
  IF can_write_money() THEN RETURN NULL; END IF;

  v_window := open_budget_window_for(v_row.ministry, v_row.year);
  IF v_window IS NULL THEN RETURN NULL; END IF;

  INSERT INTO budget_edit_window_changes
    (window_id, budget_item_id, ministry, year, action, project_name,
     before_data, after_data, changed_by)
  VALUES
    (v_window, v_row.id, v_row.ministry, v_row.year, TG_OP, v_row.project_name,
     CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
     CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
     COALESCE(current_account_email(), 'unknown'));

  RETURN NULL;
END;
$fn$;

DROP TRIGGER IF EXISTS budget_items_log_window_edit ON budget_items;
CREATE TRIGGER budget_items_log_window_edit
  AFTER INSERT OR UPDATE OR DELETE ON budget_items
  FOR EACH ROW EXECUTE FUNCTION log_live_budget_edit();

-- ── Who may read and write the window rows themselves ─────────────────────
ALTER TABLE budget_edit_windows        ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_edit_window_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS budget_edit_windows_read ON budget_edit_windows;
CREATE POLICY budget_edit_windows_read ON budget_edit_windows FOR SELECT
  USING (is_finance_admin_or_senior() OR holds_ministry(ministry));

DROP POLICY IF EXISTS budget_edit_window_changes_read ON budget_edit_window_changes;
CREATE POLICY budget_edit_window_changes_read ON budget_edit_window_changes FOR SELECT
  USING (is_finance_admin_or_senior() OR holds_ministry(ministry));

-- No INSERT/UPDATE/DELETE policy on either: they are written only by the
-- SECURITY DEFINER functions and the trigger above, so a ministry cannot grant
-- itself a window or edit the record of what it changed.

COMMIT;
