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
on conflict (name) do nothing;

alter table public.users enable row level security;
alter table public.records enable row level security;
alter table public.qc_corrections enable row level security;
alter table public.deo_errors enable row level security;
