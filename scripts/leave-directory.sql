-- serves_a_congregation() is granted to `authenticated`, not to the role the
-- CLI runs as, so its body is reproduced here from migration 287 verbatim.
select json_build_object(
  'user_roles', coalesce((select json_agg(json_build_object(
      'email', u.email, 'full_name', u.full_name, 'role', u.role,
      'is_pastor', u.is_pastor, 'congregation_id', u.congregation_id,
      'reports_to', u.reports_to) order by u.full_name) from user_roles u), '[]'::json),
  'congregations', coalesce((select json_agg(json_build_object(
      'id', c.id, 'name', c.name, 'head_pastor_email', c.head_pastor_email,
      'district_id', c.district_id,
      'council_president_name', c.council_president_name,
      'council_president_email', c.council_president_email) order by c.name) from congregations c), '[]'::json),
  'districts', coalesce((select json_agg(json_build_object(
      'id', d.id, 'name', d.name, 'dean_email', d.dean_email) order by d.name) from districts d), '[]'::json),
  'leave_approver_assignments', coalesce((select json_agg(json_build_object(
      'employee_email', a.employee_email, 'approver_email', a.approver_email,
      'approver_name', a.approver_name, 'sort_order', a.sort_order)
      order by a.employee_email, a.sort_order) from leave_approver_assignments a), '[]'::json),
  'postings', coalesce((select json_agg(json_build_object('email', u.email, 'serves', (
      select case
               when p.ministry_status like 'RETIRED%' then false
               when p.posting = 'HQ'           then false
               when p.posting = 'CONGREGATION' then true
               else null
             end
        from people p
       where p.status = 'ACTIVE'
         and (lower(coalesce(p.user_email,'')) = lower(u.email)
           or lower(coalesce(p.work_email,'')) = lower(u.email))
       limit 1))) from user_roles u), '[]'::json),
  'people', coalesce((select json_agg(json_build_object(
      'email', lower(coalesce(p.user_email, p.work_email, '')),
      'name', p.full_name, 'posting', p.posting,
      'ministry_status', p.ministry_status, 'status', p.status,
      'ordination', p.ordination, 'category', p.category, 'congregation_id', p.congregation_id)
      order by p.full_name) from people p
      where p.status = 'ACTIVE'
        and (p.ordination is not null or p.posting = 'CONGREGATION'
             or p.ministry_status like 'RETIRED%')), '[]'::json)
) as payload;
