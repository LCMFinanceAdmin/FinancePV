-- Everything a year of the salary sheet is worked out from, for every active
-- employee, in one object. Read by scripts/verify-year-sheet.ts.
select json_build_object(
  -- Everybody, including the people who have left.
  --
  -- This said status = 'ACTIVE', so somebody who resigned in April had their
  -- January-to-April pay checked by nothing at all -- the verifier reported
  -- that every sheet added up while silently holding three people out of the
  -- population it was adding up. A statement nobody checks is not honoured,
  -- it is unexamined, and a leaver's is the one most likely to be wrong.
  'employees',   (select coalesce(json_agg(to_jsonb(e)),'[]') from payroll_employees e),
  'salaries',    (select coalesce(json_agg(to_jsonb(s) order by s.effective_from desc, s.created_at desc),'[]') from payroll_salary s),
  'loans',       (select coalesce(json_agg(to_jsonb(l)),'[]') from employee_loans l),
  'repayments',  (select coalesce(json_agg(to_jsonb(r)),'[]') from loan_repayments r),
  'items',       (select coalesce(json_agg(to_jsonb(i) order by i.created_at),'[]') from payroll_employee_custom_items i),
  'adjustments', (select coalesce(json_agg(to_jsonb(a)),'[]') from payroll_adjustments a),
  'unpaid',      (select coalesce(json_agg(to_jsonb(u)),'[]') from payroll_unpaid_leave u),
  'sheet_pcb',   (select coalesce(json_agg(to_jsonb(p)),'[]') from payroll_sheet_pcb p),
  'ptptn',       (select coalesce(json_agg(to_jsonb(p)),'[]') from employee_ptptn p),
  'ptptn_taken', (select coalesce(json_agg(to_jsonb(d)),'[]') from ptptn_deductions d),
  'people',      (select coalesce(json_agg(json_build_object('id',pe.id,'category',pe.category)),'[]') from people pe),
  'rates',       (select coalesce(json_agg(to_jsonb(r)),'[]') from payroll_statutory_rates r),
  'bands',       (select coalesce(json_agg(to_jsonb(b) order by b.wage_from),'[]') from payroll_contribution_bands b),
  'pcb_bands',   (select coalesce(json_agg(to_jsonb(b) order by b.from_amount),'[]') from payroll_pcb_bands b),
  'pcb_reliefs', (select coalesce(json_agg(to_jsonb(r)),'[]') from payroll_pcb_reliefs r)
) as dump;
