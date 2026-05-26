-- GIHD DES Supabase schema
-- Run this in the Supabase SQL editor before using registration, DES submission, or QC.

create extension if not exists pgcrypto;

create table if not exists public.users (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    password_hash text not null,
    role text check (role in ('DEO','QC')) not null,
    created_at timestamp default now()
);

-- If users were inserted before the unique name rule existed, keep one row per
-- exact name and repoint dependent rows before adding the unique constraint.
do $$
declare
  duplicate record;
begin
  for duplicate in
    with ranked as (
      select
        id,
        name,
        first_value(id) over (
          partition by name
          order by
            case
              when role = 'QC' and name in ('Arsalan', 'Fatima') then 0
              else 1
            end,
            created_at nulls last,
            id
        ) as keep_id,
        row_number() over (
          partition by name
          order by
            case
              when role = 'QC' and name in ('Arsalan', 'Fatima') then 0
              else 1
            end,
            created_at nulls last,
            id
        ) as rn
      from public.users
    )
    select id, keep_id
    from ranked
    where rn > 1
  loop
    if to_regclass('public.records') is not null then
      update public.records
      set deo_id = duplicate.keep_id
      where deo_id = duplicate.id;
    end if;

    if to_regclass('public.qc_corrections') is not null then
      update public.qc_corrections
      set qc_user_id = duplicate.keep_id
      where qc_user_id = duplicate.id;
    end if;

    if to_regclass('public.deo_errors') is not null then
      update public.deo_errors
      set deo_id = duplicate.keep_id
      where deo_id = duplicate.id;
    end if;

    delete from public.users
    where id = duplicate.id;
  end loop;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'users_name_key'
      and conrelid = 'public.users'::regclass
  ) then
    alter table public.users add constraint users_name_key unique (name);
  end if;
end $$;

create table if not exists public.records (
    id serial primary key,
    serial_no text not null,
    stream text check (stream in ('A','B')) not null,
    deo_id uuid references public.users(id),
    deo_name text,
    timestamp timestamp default now(),
    record_data jsonb not null default '{}'::jsonb,
    numeric_data jsonb not null default '{}'::jsonb,
    unique(serial_no, stream)
);

alter table public.records add column if not exists deo_name text;
alter table public.records add column if not exists record_data jsonb not null default '{}'::jsonb;
alter table public.records add column if not exists numeric_data jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'records_serial_no_stream_key'
      and conrelid = 'public.records'::regclass
  ) then
    alter table public.records add constraint records_serial_no_stream_key unique (serial_no, stream);
  end if;
end $$;

-- Add var1..var104 columns requested for numeric questionnaire variables.
do $$
declare
  i integer;
begin
  for i in 1..104 loop
    execute format('alter table public.records add column if not exists var%s integer', i);
  end loop;
end $$;

create table if not exists public.qc_corrections (
    id serial primary key,
    serial_no text not null,
    field_name text not null,
    correct_value text not null,
    qc_user_id uuid references public.users(id),
    timestamp timestamp default now(),
    unique(serial_no, field_name)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'qc_corrections_serial_no_field_name_key'
      and conrelid = 'public.qc_corrections'::regclass
  ) then
    alter table public.qc_corrections
    add constraint qc_corrections_serial_no_field_name_key unique (serial_no, field_name);
  end if;
end $$;

create table if not exists public.deo_errors (
    id serial primary key,
    deo_id uuid references public.users(id),
    serial_no text not null,
    field_name text not null,
    wrong_value text,
    timestamp timestamp default now()
);

-- Seed fixed QC users. Password hash is SHA-256("qc@gihd").
insert into public.users (name, password_hash, role)
values
  ('Arsalan', '59bd962dd9ec11afd5d0a432a4b2787ef68b2f8c0013467cf5f46713b0fcdb81', 'QC'),
  ('Fatima',  '59bd962dd9ec11afd5d0a432a4b2787ef68b2f8c0013467cf5f46713b0fcdb81', 'QC')
on conflict (name) do update
set password_hash = excluded.password_hash,
    role = excluded.role;

alter table public.users enable row level security;
alter table public.records enable row level security;
alter table public.qc_corrections enable row level security;
alter table public.deo_errors enable row level security;

-- IMPORTANT:
-- The current static frontend uses a custom users table rather than Supabase Auth.
-- Strict per-user RLS needs authenticated JWT claims or server-side RPCs.
-- The policies below are development-friendly for the anon key and should be
-- tightened before production deployment.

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

drop policy if exists "records_insert_update_from_des" on public.records;
create policy "records_insert_update_from_des"
on public.records
for all
to anon
using (true)
with check (true);

drop policy if exists "qc_corrections_from_dashboard" on public.qc_corrections;
create policy "qc_corrections_from_dashboard"
on public.qc_corrections
for all
to anon
using (true)
with check (true);

drop policy if exists "deo_errors_from_dashboard" on public.deo_errors;
create policy "deo_errors_from_dashboard"
on public.deo_errors
for all
to anon
using (true)
with check (true);

-- Production RLS direction:
-- Use Supabase Auth or Edge Functions so JWT claims contain:
--   des_user_id: users.id
--   des_role: 'DEO' or 'QC'
-- Then replace the development policies with patterns like:
--
-- create policy "deo_own_records"
-- on public.records
-- for select
-- using (
--   current_setting('request.jwt.claims', true)::jsonb ->> 'des_role' = 'QC'
--   or deo_id::text = current_setting('request.jwt.claims', true)::jsonb ->> 'des_user_id'
-- );
--
-- create policy "qc_all_corrections"
-- on public.qc_corrections
-- for all
-- using (current_setting('request.jwt.claims', true)::jsonb ->> 'des_role' = 'QC')
-- with check (current_setting('request.jwt.claims', true)::jsonb ->> 'des_role' = 'QC');
