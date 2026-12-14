-- A retiree's contract is a retirement, whatever the birthday says.
--
-- LCM re-engages pastors who have retired. The engagement is a contract on a
-- retired pastor's terms: the church pays the nominal EPF -- 4% statutory and
-- its own three -- and the pastor contributes nothing. That is the point of
-- the arrangement, and it has nothing to do with how old they are.
--
-- Until 1 December the payroll got this right by accident. The EPF tier was
-- chosen by employment type, so every contract landed on the nominal rates;
-- a retired pastor re-engaged on a contract was correct, and so was nobody
-- else. Fixing that -- the tier follows retirement age now, 70 in ministry
-- and 60 at HQ -- moved the retirees onto the full rates along with everyone
-- else under 70, which is right for the pastors still serving and wrong for
-- the ones who have retired.
--
-- Nothing on the record could tell them apart. `employment_type` says
-- CONTRACT for both, which is what made the old rule look like it worked.
-- `people.ministry_status` has the right word in it -- RETIRED_CONTRACT --
-- and carries it for exactly one of the ninety-four, being blank for
-- seventy-four; a payroll rule reading a field that empty would be guessing
-- at everybody else.
--
-- So: one flag, on the payroll record, meaning what it says. False for
-- everyone until somebody sets it, which is the safe direction -- the full
-- rates are the ordinary case and the nominal ones are the exception.
--
-- It is read as "this person has retired", so everything downstream already
-- knows what to do with it, including the standing election to keep
-- contributing after retirement, which still overrides it.

alter table payroll_employees
  add column if not exists epf_retiree_contract boolean not null default false;

comment on column payroll_employees.epf_retiree_contract is
  'Engaged on a retired pastor''s contract: the nominal EPF rates -- nil from '
  'the employee, 4% + 3% from the church -- whatever their age. Distinct from '
  'employment_type, which says only that the engagement is a contract.';

-- The pastor this was raised for: 69, re-engaged on a retiree's contract.
update payroll_employees
   set epf_retiree_contract = true
 where emp_no = 'EMP-190'
   and epf_retiree_contract is distinct from true;
