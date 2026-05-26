-- Fix users-table RLS for the static DES frontend.
-- Run this in the Supabase SQL Editor.
--
-- Allows:
-- - frontend login lookup
-- - frontend DEO registration
-- - frontend reset/sync of DEO default password
--
-- Does not allow:
-- - frontend creation of QC users

alter table public.users enable row level security;

drop policy if exists "users_can_register_and_login" on public.users;
drop policy if exists "users_anon_select_for_login" on public.users;
drop policy if exists "users_anon_insert_deo_registration" on public.users;
drop policy if exists "users_anon_update_deo_default_password" on public.users;
drop policy if exists "users_anon_delete_deo_admin_flow" on public.users;

create policy "users_anon_select_for_login"
on public.users
for select
to anon
using (true);

create policy "users_anon_insert_deo_registration"
on public.users
for insert
to anon
with check (role = 'DEO');

create policy "users_anon_update_deo_default_password"
on public.users
for update
to anon
using (role = 'DEO')
with check (role = 'DEO');

create policy "users_anon_delete_deo_admin_flow"
on public.users
for delete
to anon
using (role = 'DEO');
