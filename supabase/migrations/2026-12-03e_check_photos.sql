-- Optional photos on failed check items.
-- Private bucket: pictures open only for signed-in users, through short-lived links.
-- Anyone signed in (tablet logins included) can add a photo; nobody can change one,
-- and only an admin can delete one, so the record stays as it was taken.
-- The photo paths are stored on the failed item inside inspections.answers ("photos": [...]).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('check-photos', 'check-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "check photos read" on storage.objects for select to authenticated
  using (bucket_id = 'check-photos');
create policy "check photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'check-photos');
create policy "check photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'check-photos' and public.is_admin());
