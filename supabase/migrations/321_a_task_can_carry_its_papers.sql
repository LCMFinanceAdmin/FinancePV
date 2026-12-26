-- What a task needs you to look at, kept with the task.
--
-- "Chase the bank about the FD maturity" is not much use without the letter
-- from the bank. The list has had somewhere to say what needs doing and
-- nowhere to put the thing it is about, so the thing arrives by WhatsApp and
-- the task points at a conversation.
--
-- A private bucket, and the files answer to the task rather than to the
-- uploader. The leave and person buckets put each person's files in a folder
-- named after them and let any signed-in account read the lot; that is the
-- older pattern here and it is looser than it needs to be. A task already
-- knows exactly who may see it -- `can_see_task`, which the task's own
-- policies use -- so the attachment asks the same question. Files live under
-- the task's id, and seeing the task is the whole of the right to open them.

create table if not exists task_attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  -- The path inside the bucket. Begins with the task id, which is what the
  -- storage policies below read.
  path text not null,
  /** What it was called on the machine it came from. */
  file_name text not null,
  mime_type text,
  size_bytes bigint,
  uploaded_by text not null,
  created_at timestamptz not null default now()
);

create index if not exists task_attachments_task_idx on task_attachments (task_id);

alter table task_attachments enable row level security;

drop policy if exists task_attachments_read   on task_attachments;
drop policy if exists task_attachments_insert on task_attachments;
drop policy if exists task_attachments_delete on task_attachments;

-- Seeing the task is the right to see what is attached to it. Anybody on the
-- task may attach; only the person who attached it, or the task's author, may
-- take it away -- deleting somebody else's evidence is not a shared power.
create policy task_attachments_read on task_attachments for select
  using (exists (
    select 1 from tasks t where t.id = task_attachments.task_id
      and can_see_task(t.created_by, t.assigned_to, t.shared_with)));

create policy task_attachments_insert on task_attachments for insert
  with check (
    lower(uploaded_by) in (select unnest(my_email_addresses()))
    and exists (
      select 1 from tasks t where t.id = task_attachments.task_id
        and can_see_task(t.created_by, t.assigned_to, t.shared_with)));

create policy task_attachments_delete on task_attachments for delete
  using (
    lower(uploaded_by) in (select unnest(my_email_addresses()))
    or exists (
      select 1 from tasks t where t.id = task_attachments.task_id
        and lower(t.created_by) in (select unnest(my_email_addresses()))));

grant select, insert, delete on task_attachments to authenticated;

-- ── The bucket ──────────────────────────────────────────────────────────
--
-- Private, 20MB a file, the same ceiling the claim and leave buckets use. A
-- scan of a letter or a spreadsheet of figures is well inside it, and a
-- limit stops somebody's phone video becoming the church's storage bill.
insert into storage.buckets (id, name, public, file_size_limit)
values ('task-docs', 'task-docs', false, 20971520)
on conflict (id) do nothing;

drop policy if exists task_docs_select on storage.objects;
drop policy if exists task_docs_insert on storage.objects;
drop policy if exists task_docs_delete on storage.objects;

create policy task_docs_select on storage.objects for select
  using (bucket_id = 'task-docs' and exists (
    select 1 from tasks t
     where t.id::text = (storage.foldername(name))[1]
       and can_see_task(t.created_by, t.assigned_to, t.shared_with)));

create policy task_docs_insert on storage.objects for insert
  with check (bucket_id = 'task-docs' and exists (
    select 1 from tasks t
     where t.id::text = (storage.foldername(name))[1]
       and can_see_task(t.created_by, t.assigned_to, t.shared_with)));

create policy task_docs_delete on storage.objects for delete
  using (bucket_id = 'task-docs' and exists (
    select 1 from tasks t
     where t.id::text = (storage.foldername(name))[1]
       and can_see_task(t.created_by, t.assigned_to, t.shared_with)));
