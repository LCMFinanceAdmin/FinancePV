-- 332: a bucket budget papers can actually be written to.
--
-- Found while giving budget decisions somewhere to keep their minutes: the
-- budget page has offered "PDF, Word or image" against every budget line for
-- as long as it has existed, and uploads them to the 'signatures' bucket under
-- a budget-docs/ prefix. That bucket has no INSERT policy, so every one of
-- those uploads has been refused. It holds zero objects; nothing has ever
-- landed under budget-docs/. The control looked like it worked and did not.
--
-- It then called getPublicUrl() on a private bucket, so even a file that had
-- somehow arrived would not have opened. Both halves are fixed here and in the
-- page: a bucket that accepts the write, and signed URLs to read it back.
--
-- Private, like every other bucket holding real papers. Minutes of an EXCO
-- meeting and a screenshot of a WhatsApp thread are not things to hand out to
-- anyone who guesses a URL, which is what 'public' means.
--
-- Who may read and write it: Finance, the senior officers and EXCO members --
-- the people who have budgets to answer for. Deliberately not every signed-in
-- account, because correspondence attached to a budget decision can carry
-- anything the sender happened to write. Deleting stays with Finance and the
-- senior officers, so a ministry cannot remove the paper it filed.

BEGIN;

INSERT INTO storage.buckets (id, name, public)
VALUES ('budget-evidence', 'budget-evidence', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS budget_evidence_read   ON storage.objects;
DROP POLICY IF EXISTS budget_evidence_insert ON storage.objects;
DROP POLICY IF EXISTS budget_evidence_update ON storage.objects;
DROP POLICY IF EXISTS budget_evidence_delete ON storage.objects;

CREATE POLICY budget_evidence_read ON storage.objects FOR SELECT
  USING (bucket_id = 'budget-evidence'
         AND (is_finance_admin_or_senior() OR is_exco_member()));

CREATE POLICY budget_evidence_insert ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'budget-evidence'
              AND (is_finance_admin_or_senior() OR is_exco_member()));

CREATE POLICY budget_evidence_update ON storage.objects FOR UPDATE
  USING (bucket_id = 'budget-evidence' AND is_finance_admin_or_senior());

CREATE POLICY budget_evidence_delete ON storage.objects FOR DELETE
  USING (bucket_id = 'budget-evidence' AND is_finance_admin_or_senior());

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM storage.buckets WHERE id='budget-evidence' AND public = false;
  IF n <> 1 THEN RAISE EXCEPTION 'The budget-evidence bucket is missing or is public.'; END IF;

  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname='storage' AND tablename='objects' AND policyname LIKE 'budget_evidence_%';
  IF n <> 4 THEN RAISE EXCEPTION 'Expected 4 policies on the bucket, found %.', n; END IF;
END $$;

COMMIT;
