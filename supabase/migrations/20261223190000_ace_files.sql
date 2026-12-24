-- Private file storage for staff documents such as the training binder (PDF).
-- Files are not public: signed-in staff can open them; only supervisors can upload, replace or remove them.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ace-files', 'ace-files', false, 20971520, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "ACE staff read files" on storage.objects;
create policy "ACE staff read files" on storage.objects for select to authenticated
  using (bucket_id = 'ace-files' and public.ace_is_staff());

drop policy if exists "ACE supervisors add files" on storage.objects;
create policy "ACE supervisors add files" on storage.objects for insert to authenticated
  with check (bucket_id = 'ace-files' and public.ace_is_supervisor());

drop policy if exists "ACE supervisors change files" on storage.objects;
create policy "ACE supervisors change files" on storage.objects for update to authenticated
  using (bucket_id = 'ace-files' and public.ace_is_supervisor())
  with check (bucket_id = 'ace-files' and public.ace_is_supervisor());

drop policy if exists "ACE supervisors remove files" on storage.objects;
create policy "ACE supervisors remove files" on storage.objects for delete to authenticated
  using (bucket_id = 'ace-files' and public.ace_is_supervisor());
