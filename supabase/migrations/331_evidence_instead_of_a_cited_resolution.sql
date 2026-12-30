-- 331: a budget decision carries the paper behind it, instead of a reference
--      somebody typed in.
--
-- Asked for, and the reasoning is sound: the Secretary already writes the
-- minutes on paper. Citing the register meant somebody re-keying a pointer to
-- a document that already existed, and the pointer was only ever as true as
-- the typing. The minutes are the evidence. A change agreed after the meeting
-- has its own evidence -- an email, a WhatsApp screenshot -- and that is worth
-- more than a resolution number invented to satisfy a field.
--
-- Two things change.
--
-- 1. CITING BECOMES OPTIONAL. cite_resolution() refused a NULL outright, and
--    every budget decision went through it, so "no citation" was impossible.
--    It now returns nothing for a NULL and keeps every check for a resolution
--    that IS given: still has to be in the register, still cannot be dated in
--    the future. So the four older decision functions need no edit at all --
--    pass NULL and they record no citation; pass one and it is verified as
--    before. Nothing that has already cited a resolution is affected, and in
--    this database nothing has: all three decision tables hold zero citations.
--
-- 2. A DECISION CAN CARRY A DOCUMENT. Minutes filed against a meeting, or a
--    piece of correspondence uploaded on the spot.
--
-- Attaching is deliberately NOT required, which was the explicit choice when
-- this was asked. Worth being plain about what that means: a budget in force
-- can now be changed with nothing at all recording what authorised it. The
-- screens put the attach control in front of whoever decides; nothing stops
-- them past it.

BEGIN;

-- ── 1. A decision may stand on no resolution at all ───────────────────────
CREATE OR REPLACE FUNCTION public.cite_resolution(p_resolution uuid, OUT v_ref text, OUT v_date date)
RETURNS record
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
BEGIN
  -- No resolution cited. The decision records the document attached to it
  -- instead, or nothing. Every caller writes v_ref/v_date straight onto its
  -- decision row, so NULLs here mean "no citation" and read as blank.
  IF p_resolution IS NULL THEN
    v_ref := NULL; v_date := NULL;
    RETURN;
  END IF;

  -- Cite one and it is still checked exactly as it was. A reference that
  -- points nowhere is worse than none, because it looks like authority.
  SELECT r.ref, m.meeting_date INTO v_ref, v_date
    FROM exco_resolutions r
    JOIN exco_meetings m ON m.id = r.meeting_id
   WHERE r.id = p_resolution;

  IF v_ref IS NULL THEN
    RAISE EXCEPTION 'That resolution is not in the EXCO register';
  END IF;
  IF v_date > CURRENT_DATE THEN
    RAISE EXCEPTION 'That meeting is in the future. A decision is recorded after the EXCO has met.';
  END IF;
END;
$fn$;

-- Migration 329 made this NOT NULL when a citation was compulsory.
ALTER TABLE budget_edit_windows ALTER COLUMN resolution_id DROP NOT NULL;

-- ── 2. Where the document goes ────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['budget_proposals','budget_change_requests','budget_edit_windows'] LOOP
    EXECUTE format('ALTER TABLE %I
      ADD COLUMN IF NOT EXISTS evidence_kind       text,
      ADD COLUMN IF NOT EXISTS evidence_meeting_id uuid REFERENCES exco_meetings(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS evidence_url        text,
      ADD COLUMN IF NOT EXISTS evidence_name       text,
      ADD COLUMN IF NOT EXISTS evidence_note       text,
      ADD COLUMN IF NOT EXISTS evidence_added_by   text,
      ADD COLUMN IF NOT EXISTS evidence_added_at   timestamptz', t);

    -- MINUTES: what the meeting agreed. CORRESPONDENCE: the email or message
    -- showing a change after the meeting was allowed.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_evidence_kind_check') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK
        (evidence_kind IS NULL OR evidence_kind IN (''MINUTES'',''CORRESPONDENCE''))',
        t, t || '_evidence_kind_check');
    END IF;
  END LOOP;
END $$;

-- ── 3. Attaching it ───────────────────────────────────────────────────────
-- One function rather than a new overload of each decision, so that evidence
-- can also be added after the fact -- somebody who approves on the day and
-- files the minutes the following week should not have to undo anything.
CREATE OR REPLACE FUNCTION public.attach_budget_evidence(
  p_target text, p_id uuid, p_evidence_kind text,
  p_meeting uuid, p_url text, p_name text, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_ministry text;
  me         text := COALESCE(current_account_email(), 'unknown');
BEGIN
  IF p_evidence_kind IS NOT NULL AND p_evidence_kind NOT IN ('MINUTES','CORRESPONDENCE') THEN
    RAISE EXCEPTION 'Evidence is either MINUTES or CORRESPONDENCE, not %', p_evidence_kind;
  END IF;

  -- Whose budget this concerns, so the ministry itself can attach the
  -- correspondence that lets it ask -- which is the case this was asked for.
  CASE p_target
    WHEN 'proposal'       THEN SELECT ministry INTO v_ministry FROM budget_proposals       WHERE id = p_id;
    WHEN 'change_request' THEN SELECT ministry INTO v_ministry FROM budget_change_requests WHERE id = p_id;
    WHEN 'edit_window'    THEN SELECT ministry INTO v_ministry FROM budget_edit_windows    WHERE id = p_id;
    ELSE RAISE EXCEPTION 'Unknown target %', p_target;
  END CASE;

  IF v_ministry IS NULL THEN
    RAISE EXCEPTION 'There is no % with that id', p_target;
  END IF;

  IF NOT (can_record_budget_decision() OR can_decide_budget_change() OR holds_ministry(v_ministry)) THEN
    RAISE EXCEPTION 'You may not attach papers to this budget decision';
  END IF;

  CASE p_target
    WHEN 'proposal' THEN
      UPDATE budget_proposals SET evidence_kind = p_evidence_kind,
        evidence_meeting_id = p_meeting, evidence_url = p_url, evidence_name = p_name,
        evidence_note = p_note, evidence_added_by = me, evidence_added_at = NOW()
       WHERE id = p_id;
    WHEN 'change_request' THEN
      UPDATE budget_change_requests SET evidence_kind = p_evidence_kind,
        evidence_meeting_id = p_meeting, evidence_url = p_url, evidence_name = p_name,
        evidence_note = p_note, evidence_added_by = me, evidence_added_at = NOW()
       WHERE id = p_id;
    WHEN 'edit_window' THEN
      UPDATE budget_edit_windows SET evidence_kind = p_evidence_kind,
        evidence_meeting_id = p_meeting, evidence_url = p_url, evidence_name = p_name,
        evidence_note = p_note, evidence_added_by = me, evidence_added_at = NOW()
       WHERE id = p_id;
  END CASE;
END;
$fn$;

-- ── 4. Proof, before this commits ─────────────────────────────────────────
DO $$
DECLARE v record; n int;
BEGIN
  -- A NULL citation is now simply no citation.
  SELECT * INTO v FROM cite_resolution(NULL);
  IF v.v_ref IS NOT NULL OR v.v_date IS NOT NULL THEN
    RAISE EXCEPTION 'cite_resolution(NULL) should return nothing at all';
  END IF;

  -- A bad one is still refused, or the field would be worse than useless.
  BEGIN
    SELECT * INTO v FROM cite_resolution('00000000-0000-0000-0000-00000000dead'::uuid);
    RAISE EXCEPTION 'cite_resolution accepted a resolution that is not in the register';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%not in the EXCO register%' THEN RAISE; END IF;
  END;

  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema='public' AND column_name='evidence_url'
     AND table_name IN ('budget_proposals','budget_change_requests','budget_edit_windows');
  IF n <> 3 THEN
    RAISE EXCEPTION 'Expected all three decision tables to take evidence, got %', n;
  END IF;
END $$;

COMMIT;
