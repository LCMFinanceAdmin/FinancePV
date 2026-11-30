-- A personal claim's lines may each draw on a different entitlement.
--
-- Until now a claim drew on exactly one. `pvs.claim_category` held it and
-- my_claim_entitlements() counted the WHOLE voucher amount against it, which
-- was right while the form only let you pick one. The form now puts the
-- entitlement on the line, so somebody can put a dental bill and a book
-- receipt in one envelope instead of filing two claims for one errand.
--
-- Counted the old way, that claim would charge the whole amount to whichever
-- single code the voucher carried: one allowance overstated, the other
-- untouched, and the claimant told they had RM120 of a cap they had actually
-- spent. So `spent` now reads the lines.
--
-- WHAT THIS DOES NOT CHANGE. Vouchers filed before today have no claim_code
-- on any line, and they keep being counted exactly as they were — the whole
-- amount against pvs.claim_category. That falls out of one rule rather than
-- being a second branch: the coded lines are counted where they say, and
-- WHATEVER THEY DO NOT ACCOUNT FOR is counted against the voucher's own
-- category. An old voucher codes nothing, so all of it lands there; a claim
-- filed today codes everything, so none of it does. Written as two exclusive
-- branches instead, a half-coded voucher's uncoded money would have been
-- counted nowhere at all — the claimant quietly given back cap they had
-- spent. The form will not produce one, but a cap calculation should not
-- depend on that.
--
-- Everything else about the function — who is entitled, the gender
-- restriction, the employer scope, the personal-over-category precedence —
-- is carried over untouched.
--
-- Safe to re-run: CREATE OR REPLACE, and it reads a column that already
-- exists.

CREATE OR REPLACE FUNCTION public.my_claim_entitlements(p_year integer DEFAULT NULL::integer)
 RETURNS TABLE(code text, name text, basis text, percent_covered numeric, cap_amount numeric,
               used numeric, remaining numeric, unit_rate numeric, unit_label text,
               source text, note text, scope text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (
    SELECT lower(auth.jwt() ->> 'email') AS email,
           claim_category_for(auth.jwt() ->> 'email') AS category,
           COALESCE(p_year, EXTRACT(YEAR FROM CURRENT_DATE)::INT) AS yr,
           payroll_employer_for(auth.jwt() ->> 'email') AS employer,
           has_employment_entitlements(auth.jwt() ->> 'email') AS entitled,
           (SELECT p.id FROM people p
             WHERE lower(p.user_email) = lower(auth.jwt() ->> 'email')
                OR lower(COALESCE(p.work_email, '')) = lower(auth.jwt() ->> 'email')
             LIMIT 1) AS person_id,
           (SELECT NULLIF(p.gender, '') FROM people p
             WHERE lower(p.user_email) = lower(auth.jwt() ->> 'email')
                OR lower(COALESCE(p.work_email, '')) = lower(auth.jwt() ->> 'email')
             LIMIT 1) AS gender
  ),
  -- Every voucher of mine that counts against an allowance this year.
  mine_pvs AS (
    SELECT v.id, v.amount, v.claim_category, v.line_items
      FROM pvs v, me
     WHERE lower(v.applicant_email) = me.email
       AND v.status IN ('APPROVED', 'PAID')
       AND EXTRACT(YEAR FROM v.date)::INT = me.yr
  ),
  -- Each line that names its own entitlement, counted against that one.
  line_spend AS (
    SELECT li ->> 'claim_code' AS code,
           COALESCE((li ->> 'amount')::numeric, 0) AS amount
      FROM mine_pvs v,
           LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(v.line_items) = 'array'
                  THEN v.line_items ELSE '[]'::jsonb END) li
     WHERE COALESCE(li ->> 'claim_code', '') <> ''
  ),
  -- What the coded lines came to, per voucher. Zero for one filed before
  -- the codes existed, and for one whose line_items is not an array.
  coded AS (
    SELECT v.id, v.claim_category, v.amount,
           COALESCE(SUM(COALESCE((li ->> 'amount')::numeric, 0))
                    FILTER (WHERE COALESCE(li ->> 'claim_code', '') <> ''), 0) AS coded_total
      FROM mine_pvs v
      LEFT JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(v.line_items) = 'array'
                  THEN v.line_items ELSE '[]'::jsonb END) li ON TRUE
     GROUP BY v.id, v.claim_category, v.amount
  ),
  -- And everything the coded lines did not account for, against the code the
  -- voucher itself carries. The whole amount of an old claim; nothing of a
  -- claim filed today. Never negative, so coded lines adding up to more than
  -- the voucher cannot credit an allowance back.
  remainder_spend AS (
    SELECT c.claim_category AS code, c.amount - c.coded_total AS amount
      FROM coded c
     WHERE c.claim_category IS NOT NULL
       AND c.amount - c.coded_total > 0
  ),
  spent AS (
    SELECT code, COALESCE(SUM(amount), 0) AS total
      FROM (SELECT code, amount FROM line_spend
            UNION ALL
            SELECT code, amount FROM remainder_spend) x
     GROUP BY code
  ),
  mine AS (
    SELECT DISTINCT ON (e.claim_code) e.*,
           CASE WHEN e.person_id IS NOT NULL THEN 'PERSONAL' ELSE 'CATEGORY' END AS scope
      FROM claim_entitlements e, me
     WHERE e.active
       AND me.entitled
       AND e.employer_id = me.employer
       AND (e.person_id = me.person_id OR e.person_category = me.category)
     ORDER BY e.claim_code, (e.person_id IS NULL)
  )
  SELECT ct.code, ct.name, m.basis, m.percent_covered, m.cap_amount,
         CASE WHEN m.basis = 'YEARLY' THEN COALESCE(s.total, 0) ELSE NULL END,
         CASE WHEN m.basis = 'YEARLY' THEN GREATEST(m.cap_amount - COALESCE(s.total, 0), 0) ELSE NULL END,
         ct.unit_rate, ct.unit_label, m.source, m.note, m.scope
    FROM mine m
    JOIN claim_types ct ON ct.code = m.claim_code AND ct.active
    LEFT JOIN spent s ON s.code = ct.code
   WHERE (ct.restricted_to_gender IS NULL
          OR (SELECT gender FROM me) IS NULL
          OR ct.restricted_to_gender = (SELECT gender FROM me))
   ORDER BY ct.sort_order;
$function$;

GRANT EXECUTE ON FUNCTION public.my_claim_entitlements(integer) TO authenticated;
