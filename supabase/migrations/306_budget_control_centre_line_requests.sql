-- Budget Control Centre: controlled line requests, Treasurer decision, and
-- private supporting papers.
--
-- A budget is a ministry's working plan, but the allocation is a decision of
-- the EXCO.  This migration keeps those two facts separate:
--
-- * Finance, the Treasurer, General Manager, Bishop, Secretary and the
--   Administrator may see the management-wide control centre.
-- * A Ministry Head can only read the budget papers for a ministry assigned to
--   them.
-- * A change to a live budget is submitted as a request and only the Treasurer
--   can decide it. The existing annual-proposal workflow is intentionally not
--   changed: ministries may still prepare their own future-year draft before
--   the whole proposal is submitted.
-- * The request captures the allocation and outline position at submission,
--   while approval re-checks the live position inside one transaction.  The
--   warning is evidence for the Treasurer, not a client-side assertion.
--
-- It is safe to re-run: columns, indexes, the bucket, policies and functions
-- are all replaced or guarded.

BEGIN;

-- ---------------------------------------------------------------------------
-- Access vocabulary used by the UI and RLS.  The broad control-centre role is
-- deliberately not an approval role.  Visibility and decision authority are
-- different duties.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_manage_budget_control()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT EXISTS (
    SELECT 1
      FROM user_roles u
     WHERE lower(u.email) = lower(auth.jwt() ->> 'email')
       AND u.role::text IN (
         'FINANCE_ADMIN', 'FINANCE_ADMIN_2', 'FINANCE_ADMIN_3',
         'TREASURER', 'GENERAL_MANAGER', 'BISHOP', 'SECRETARY',
         'ADMINISTRATOR'
       )
  );
$fn$;

CREATE OR REPLACE FUNCTION public.can_approve_budget_line_request()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT EXISTS (
    SELECT 1
      FROM user_roles u
     WHERE lower(u.email) = lower(auth.jwt() ->> 'email')
       AND u.role::text = 'TREASURER'
  );
$fn$;

CREATE OR REPLACE FUNCTION public.can_submit_budget_line_request(p_ministry text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
  SELECT can_write_money() OR holds_ministry(p_ministry);
$fn$;

REVOKE ALL ON FUNCTION public.can_manage_budget_control() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_approve_budget_line_request() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_submit_budget_line_request(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_budget_control() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_approve_budget_line_request() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_submit_budget_line_request(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.can_manage_budget_control() IS
  'Management-wide Budget Control Centre access: Finance, Treasurer, GM, Bishop, Secretary and Administrator.';
COMMENT ON FUNCTION public.can_approve_budget_line_request() IS
  'Treasurer-only decision authority for a requested change to a live budget line.';

-- A Ministry Head sees only their assigned ministries; management sees the
-- whole control centre.  The previous shared read policy was too broad for a
-- portfolio budget.
DROP POLICY IF EXISTS budget_items_read ON public.budget_items;
CREATE POLICY budget_items_read ON public.budget_items FOR SELECT TO authenticated
  USING (can_manage_budget_control() OR holds_ministry(ministry));

DROP POLICY IF EXISTS budget_proposals_read ON public.budget_proposals;
CREATE POLICY budget_proposals_read ON public.budget_proposals FOR SELECT TO authenticated
  USING (can_manage_budget_control() OR holds_ministry(ministry));

DROP POLICY IF EXISTS budget_change_requests_read ON public.budget_change_requests;
CREATE POLICY budget_change_requests_read ON public.budget_change_requests FOR SELECT TO authenticated
  USING (
    can_manage_budget_control()
    OR holds_ministry(ministry)
    OR lower(requested_by) = lower(auth.jwt() ->> 'email')
  );

-- A requester can only create or amend their own still-pending request.  A
-- SECURITY DEFINER decision function records approval/rejection, so no browser
-- UPDATE policy can be used to promote its own request.
DROP POLICY IF EXISTS budget_change_requests_insert ON public.budget_change_requests;
CREATE POLICY budget_change_requests_insert ON public.budget_change_requests FOR INSERT TO authenticated
  WITH CHECK (
    can_submit_budget_line_request(ministry)
    AND lower(requested_by) = lower(auth.jwt() ->> 'email')
    AND status = 'pending'
  );

DROP POLICY IF EXISTS budget_change_requests_update ON public.budget_change_requests;
CREATE POLICY budget_change_requests_update ON public.budget_change_requests FOR UPDATE TO authenticated
  USING (
    lower(requested_by) = lower(auth.jwt() ->> 'email')
    AND status = 'pending'
  )
  WITH CHECK (
    lower(requested_by) = lower(auth.jwt() ->> 'email')
    AND status = 'pending'
  );

DROP POLICY IF EXISTS budget_change_requests_delete ON public.budget_change_requests;
CREATE POLICY budget_change_requests_delete ON public.budget_change_requests FOR DELETE TO authenticated
  USING (
    lower(requested_by) = lower(auth.jwt() ->> 'email')
    AND status = 'pending'
  );

-- ---------------------------------------------------------------------------
-- Request facts and attachments
-- ---------------------------------------------------------------------------
ALTER TABLE public.budget_change_requests
  ADD COLUMN IF NOT EXISTS budget_year integer,
  ADD COLUMN IF NOT EXISTS requested_amount numeric,
  ADD COLUMN IF NOT EXISTS allocation_at_request numeric,
  ADD COLUMN IF NOT EXISTS planned_at_request numeric,
  ADD COLUMN IF NOT EXISTS over_allocation_by numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS budget_change_requests_client_request_id_key
  ON public.budget_change_requests(client_request_id)
  WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS budget_change_requests_ministry_year_pending_idx
  ON public.budget_change_requests(ministry, budget_year, requested_at DESC)
  WHERE status = 'pending';

ALTER TABLE public.budget_change_requests
  DROP CONSTRAINT IF EXISTS budget_change_requests_over_allocation_non_negative;
ALTER TABLE public.budget_change_requests
  ADD CONSTRAINT budget_change_requests_over_allocation_non_negative
  CHECK (over_allocation_by >= 0);

COMMENT ON COLUMN public.budget_change_requests.over_allocation_by IS
  'The amount by which this request would take the ministry outline above its approved allocation. A warning for the Treasurer, not a client-only calculation.';

CREATE TABLE IF NOT EXISTS public.budget_request_attachments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  uuid NOT NULL REFERENCES public.budget_change_requests(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  file_name   text NOT NULL,
  mime_type   text,
  size_bytes  bigint,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, storage_path)
);

ALTER TABLE public.budget_request_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS budget_request_attachments_read ON public.budget_request_attachments;
CREATE POLICY budget_request_attachments_read ON public.budget_request_attachments FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.budget_change_requests r
       WHERE r.id = request_id
         AND (
           can_manage_budget_control()
           OR holds_ministry(r.ministry)
           OR lower(r.requested_by) = lower(auth.jwt() ->> 'email')
         )
    )
  );

-- Supporting papers live in a private bucket. Files are staged under the
-- uploader's own UUID and attached to a request atomically by the RPC below.
INSERT INTO storage.buckets (id, name, public)
VALUES ('budget-request-attachments', 'budget-request-attachments', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS budget_request_attachments_upload ON storage.objects;
CREATE POLICY budget_request_attachments_upload ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'budget-request-attachments'
    AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
  );

DROP POLICY IF EXISTS budget_request_attachments_delete_own ON storage.objects;
CREATE POLICY budget_request_attachments_delete_own ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'budget-request-attachments'
    AND owner_id = auth.uid()
  );

-- Read is deliberately conservative. The application creates a short-lived
-- signed URL after reading the attachment record; raw object access remains
-- with the uploader or the management control-centre roles.
DROP POLICY IF EXISTS budget_request_attachments_read ON storage.objects;
CREATE POLICY budget_request_attachments_read ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'budget-request-attachments'
    AND (owner_id = auth.uid() OR can_manage_budget_control())
  );

-- ---------------------------------------------------------------------------
-- One atomic submission. The server recalculates the impact from the live
-- budget, checks staged attachment ownership, writes the request and links
-- its evidence together. A repeated browser click returns the original id.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_budget_line_request(
  p_ministry text,
  p_year integer,
  p_payload jsonb,
  p_attachments jsonb DEFAULT '[]'::jsonb,
  p_client_request_id uuid DEFAULT gen_random_uuid()
)
RETURNS TABLE (
  request_id uuid,
  allocation numeric,
  planned numeric,
  requested_amount numeric,
  over_allocation_by numeric
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'storage'
AS $fn$
DECLARE
  v_me          text := lower(auth.jwt() ->> 'email');
  v_amount      numeric := 0;
  v_income      numeric := 0;
  v_expense     numeric := 0;
  v_allocation  numeric := 0;
  v_planned     numeric := 0;
  v_over        numeric := 0;
  v_request     uuid;
  v_attachment  jsonb;
  v_path        text;
  v_name        text;
  v_mime        text;
  v_size        bigint;
  v_prefix      text;
BEGIN
  IF v_me IS NULL OR v_me = '' THEN
    RAISE EXCEPTION 'You must be signed in to request a budget line';
  END IF;
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2200 THEN
    RAISE EXCEPTION 'Choose a valid budget year';
  END IF;
  IF NOT can_submit_budget_line_request(p_ministry) THEN
    RAISE EXCEPTION 'You may request a line only for a ministry assigned to you';
  END IF;
  IF COALESCE(btrim(p_payload->>'project_name'), '') = '' THEN
    RAISE EXCEPTION 'Give the budget line a name';
  END IF;
  IF COALESCE(p_payload->>'project_type', 'expense') NOT IN ('income', 'expense') THEN
    RAISE EXCEPTION 'The budget line type must be income or expenditure';
  END IF;

  BEGIN
    v_income := COALESCE(NULLIF(btrim(p_payload->>'estimated_income'), '')::numeric, 0);
    v_expense := COALESCE(NULLIF(btrim(p_payload->>'estimated_expenses'), '')::numeric, 0);
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'The requested amount must be a number';
  END;
  IF v_income < 0 OR v_expense < 0 THEN
    RAISE EXCEPTION 'The requested amount cannot be negative';
  END IF;
  v_amount := v_income + v_expense;
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Enter an amount greater than zero';
  END IF;

  -- Serialise submissions for the same ministry/year so the stored impact is
  -- reproducible even when two people submit from separate browser tabs.
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(btrim(p_ministry)) || ':' || p_year::text, 0));

  SELECT COALESCE(bp.allocation, 0)
    INTO v_allocation
    FROM public.budget_proposals bp
   WHERE bp.ministry = p_ministry
     AND bp.year = p_year
     AND bp.status = 'APPROVED'
   ORDER BY bp.decided_at DESC NULLS LAST
   LIMIT 1;

  SELECT COALESCE(SUM(b.estimated_income + b.estimated_expenses), 0)
    INTO v_planned
    FROM public.budget_items b
   WHERE b.ministry = p_ministry
     AND b.year = p_year
     AND b.proposal_id IS NULL;

  -- Older budgets without an explicit allocation retain their historic
  -- behaviour: the existing outline is the current total, so a new line is
  -- flagged in full instead of silently inventing an approved allocation.
  IF v_allocation = 0 AND NOT EXISTS (
    SELECT 1 FROM public.budget_proposals bp
     WHERE bp.ministry = p_ministry AND bp.year = p_year
       AND bp.status = 'APPROVED' AND bp.allocation IS NOT NULL
  ) THEN
    v_allocation := v_planned;
  END IF;
  v_over := GREATEST(v_planned + v_amount - v_allocation, 0);

  SELECT r.id INTO v_request
    FROM public.budget_change_requests r
   WHERE r.client_request_id = p_client_request_id
     AND lower(r.requested_by) = v_me;
  IF v_request IS NOT NULL THEN
    RETURN QUERY SELECT v_request, v_allocation, v_planned, v_amount, v_over;
    RETURN;
  END IF;

  INSERT INTO public.budget_change_requests (
    ministry, change_type, proposed_data, requested_by, status,
    budget_year, requested_amount, allocation_at_request, planned_at_request,
    over_allocation_by, client_request_id
  ) VALUES (
    p_ministry, 'add',
    jsonb_build_object(
      'project_name', btrim(p_payload->>'project_name'),
      'project_type', COALESCE(p_payload->>'project_type', 'expense'),
      'description', COALESCE(p_payload->>'description', ''),
      'estimated_income', v_income,
      'estimated_expenses', v_expense,
      'special_notes', COALESCE(p_payload->>'special_notes', ''),
      'breakdown', COALESCE(p_payload->'breakdown', '[]'::jsonb)
    ),
    v_me, 'pending', p_year, v_amount, v_allocation, v_planned, v_over,
    p_client_request_id
  ) RETURNING id INTO v_request;

  v_prefix := auth.uid()::text || '/' || p_client_request_id::text || '/';
  FOR v_attachment IN SELECT value FROM jsonb_array_elements(COALESCE(p_attachments, '[]'::jsonb))
  LOOP
    v_path := btrim(v_attachment->>'storage_path');
    v_name := left(COALESCE(NULLIF(btrim(v_attachment->>'file_name'), ''), split_part(v_path, '/', array_length(string_to_array(v_path, '/'), 1))), 255);
    IF v_path = '' OR v_path NOT LIKE v_prefix || '%' THEN
      RAISE EXCEPTION 'An attachment is outside your secure upload area';
    END IF;
    SELECT COALESCE(o.metadata->>'mimetype', v_attachment->>'mime_type'),
           NULLIF(o.metadata->>'size', '')::bigint
      INTO v_mime, v_size
      FROM storage.objects o
     WHERE o.bucket_id = 'budget-request-attachments'
       AND o.name = v_path
       AND o.owner_id = auth.uid();
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An attachment was not found in your secure upload area';
    END IF;
    INSERT INTO public.budget_request_attachments(request_id, storage_path, file_name, mime_type, size_bytes)
    VALUES (v_request, v_path, v_name, v_mime, v_size)
    ON CONFLICT (request_id, storage_path) DO NOTHING;
  END LOOP;

  RETURN QUERY SELECT v_request, v_allocation, v_planned, v_amount, v_over;
END;
$fn$;

REVOKE ALL ON FUNCTION public.submit_budget_line_request(text, integer, jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_budget_line_request(text, integer, jsonb, jsonb, uuid)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Treasurer-only decision. Existing requests are kept compatible; requests
-- created by the new form additionally carry the year and impact snapshot.
-- Approval re-checks the total at the instant it writes the live line.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_budget_change_request(
  request uuid, p_year int, p_resolution uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  r          record;
  me         text := auth.jwt() ->> 'email';
  v_ref       text;
  v_date      date;
  moved       int;
  v_amount    numeric := 0;
  v_planned   numeric := 0;
  v_alloc     numeric := 0;
  v_over      numeric := 0;
BEGIN
  IF NOT can_approve_budget_line_request() THEN
    RAISE EXCEPTION 'Only the Treasurer may decide a budget line request';
  END IF;
  SELECT c.v_ref, c.v_date INTO v_ref, v_date FROM cite_resolution(p_resolution) c;

  SELECT * INTO r FROM budget_change_requests WHERE id = request FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Change request not found'; END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'That request has already been %', r.status;
  END IF;
  IF r.budget_year IS NOT NULL AND r.budget_year <> p_year THEN
    RAISE EXCEPTION 'This request belongs to budget year %, not %', r.budget_year, p_year;
  END IF;

  -- The same lock is used at submission. It prevents two approvals from both
  -- looking at the same remaining headroom and recording incompatible facts.
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(btrim(r.ministry)) || ':' || p_year::text, 0));

  IF r.change_type = 'add' THEN
    IF COALESCE(btrim(r.proposed_data->>'project_name'), '') = '' THEN
      RAISE EXCEPTION 'That request does not name the line to add';
    END IF;
    v_amount := COALESCE((r.proposed_data->>'estimated_income')::numeric, 0)
              + COALESCE((r.proposed_data->>'estimated_expenses')::numeric, 0);
    IF v_amount <= 0 THEN RAISE EXCEPTION 'That request has no positive amount'; END IF;

    SELECT COALESCE(bp.allocation, 0) INTO v_alloc
      FROM budget_proposals bp
     WHERE bp.ministry = r.ministry AND bp.year = p_year
       AND bp.status = 'APPROVED'
     ORDER BY bp.decided_at DESC NULLS LAST LIMIT 1;
    SELECT COALESCE(SUM(b.estimated_income + b.estimated_expenses), 0) INTO v_planned
      FROM budget_items b
     WHERE b.ministry = r.ministry AND b.year = p_year AND b.proposal_id IS NULL;
    IF v_alloc = 0 AND NOT EXISTS (
      SELECT 1 FROM budget_proposals bp
       WHERE bp.ministry = r.ministry AND bp.year = p_year
         AND bp.status = 'APPROVED' AND bp.allocation IS NOT NULL
    ) THEN v_alloc := v_planned; END IF;
    v_over := GREATEST(v_planned + v_amount - v_alloc, 0);

    INSERT INTO budget_items(
      ministry, year, project_name, project_type, description,
      estimated_income, estimated_expenses, special_notes,
      parent_id, created_by
    ) VALUES (
      r.ministry, p_year, r.proposed_data->>'project_name',
      COALESCE(r.proposed_data->>'project_type', 'expense'),
      r.proposed_data->>'description',
      COALESCE((r.proposed_data->>'estimated_income')::numeric, 0),
      COALESCE((r.proposed_data->>'estimated_expenses')::numeric, 0),
      r.proposed_data->>'special_notes',
      NULLIF(r.proposed_data->>'parent_id', '')::uuid, r.requested_by
    );

  ELSIF r.change_type = 'edit' THEN
    IF r.budget_item_id IS NULL THEN RAISE EXCEPTION 'The budget line was deleted'; END IF;
    UPDATE budget_items b SET
      project_name       = COALESCE(r.proposed_data->>'project_name', b.project_name),
      project_type       = COALESCE(r.proposed_data->>'project_type', b.project_type),
      description        = COALESCE(r.proposed_data->>'description', b.description),
      estimated_income   = COALESCE((r.proposed_data->>'estimated_income')::numeric, b.estimated_income),
      estimated_expenses = COALESCE((r.proposed_data->>'estimated_expenses')::numeric, b.estimated_expenses),
      special_notes      = COALESCE(r.proposed_data->>'special_notes', b.special_notes),
      document_url       = COALESCE(r.proposed_data->>'document_url', b.document_url),
      document_name      = COALESCE(r.proposed_data->>'document_name', b.document_name),
      updated_at         = now()
     WHERE b.id = r.budget_item_id;
    GET DIAGNOSTICS moved = ROW_COUNT;
    IF moved = 0 THEN RAISE EXCEPTION 'That budget line no longer exists'; END IF;

  ELSIF r.change_type = 'delete' THEN
    IF r.budget_item_id IS NULL THEN RAISE EXCEPTION 'That budget line was already deleted'; END IF;
    DELETE FROM budget_items WHERE id = r.budget_item_id;
    GET DIAGNOSTICS moved = ROW_COUNT;
    IF moved = 0 THEN RAISE EXCEPTION 'That budget line no longer exists'; END IF;

  ELSIF r.change_type = 'allocation' THEN
    -- Keep the earlier allocation decision semantics, but now the authority is
    -- explicitly the Treasurer and its EXCO citation is still compulsory.
    IF COALESCE(btrim(r.proposed_data->>'allocation'), '') = '' THEN
      RAISE EXCEPTION 'That request does not state the allocation';
    END IF;
    PERFORM set_config('lcm.budget_resolution', 'on', true);
    UPDATE budget_proposals
       SET allocation = (r.proposed_data->>'allocation')::numeric
     WHERE ministry = r.ministry AND year = p_year AND status = 'APPROVED';
    GET DIAGNOSTICS moved = ROW_COUNT;
    IF moved = 0 THEN RAISE EXCEPTION 'There is no approved budget to re-allocate'; END IF;
  ELSE
    RAISE EXCEPTION 'Unknown change type %', r.change_type;
  END IF;

  UPDATE budget_change_requests
     SET status = 'approved', approved_by = me, approved_at = now(),
         applied_by = me, applied_at = now(), resolution_id = p_resolution,
         resolution_ref = v_ref, resolution_date = v_date,
         over_allocation_by = CASE WHEN r.change_type = 'add' THEN v_over ELSE over_allocation_by END
   WHERE id = request;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.decline_budget_change_request(
  request uuid, reason text, p_resolution uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  me text := auth.jwt() ->> 'email';
  v_why text := NULLIF(btrim(COALESCE(reason, '')), '');
  v_stat text;
  v_ref text;
  v_date date;
BEGIN
  IF NOT can_approve_budget_line_request() THEN
    RAISE EXCEPTION 'Only the Treasurer may decide a budget line request';
  END IF;
  IF v_why IS NULL THEN RAISE EXCEPTION 'Give a reason so the requester can revise it'; END IF;
  SELECT c.v_ref, c.v_date INTO v_ref, v_date FROM cite_resolution(p_resolution) c;
  SELECT status INTO v_stat FROM budget_change_requests WHERE id = request FOR UPDATE;
  IF v_stat IS NULL THEN RAISE EXCEPTION 'Change request not found'; END IF;
  IF v_stat <> 'pending' THEN RAISE EXCEPTION 'That request has already been %', v_stat; END IF;
  UPDATE budget_change_requests
     SET status = 'rejected', rejected_by = me, rejected_at = now(),
         rejection_reason = v_why, resolution_id = p_resolution,
         resolution_ref = v_ref, resolution_date = v_date
   WHERE id = request;
END;
$fn$;

REVOKE ALL ON FUNCTION public.apply_budget_change_request(uuid, int, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decline_budget_change_request(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_budget_change_request(uuid, int, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decline_budget_change_request(uuid, text, uuid) TO authenticated, service_role;

-- The notification route uses this narrow, public-information result instead
-- of broadcasting a financial request to the whole EXCO.
CREATE OR REPLACE FUNCTION public.treasurer_budget_contacts()
RETURNS TABLE (name text, email text, office text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  SELECT DISTINCT ON (lower(u.email))
         COALESCE(NULLIF(u.full_name, ''), u.email), lower(u.email), 'Treasurer'
    FROM user_roles u
   WHERE u.role::text = 'TREASURER'
     AND u.email LIKE '%@%'
   ORDER BY lower(u.email), u.email;
$fn$;

REVOKE ALL ON FUNCTION public.treasurer_budget_contacts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasurer_budget_contacts() TO authenticated, service_role;

COMMIT;
