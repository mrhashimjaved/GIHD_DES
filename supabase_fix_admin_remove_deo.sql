-- Allows the static DES admin removal flow to delete DEO users.
-- Run this in the Supabase SQL Editor.
--
-- The frontend requires admin password "admin@gihd" and confirmation before
-- calling delete. This RLS policy only permits anon deletes where role = 'DEO',
-- so QC users cannot be removed by this path.

alter table public.users enable row level security;

drop policy if exists "users_anon_delete_deo_admin_flow" on public.users;

create policy "users_anon_delete_deo_admin_flow"
on public.users
for delete
to anon
using (role = 'DEO');
