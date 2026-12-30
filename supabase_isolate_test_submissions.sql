-- GIHD-DES. Deploy before the forms that route test submissions here.
begin;
set local lock_timeout = '3s';

create table if not exists des_private.test_deos (
  deo_id uuid primary key references public.users(id)
);
create table if not exists des_private.test_submissions (
  project text not null check (project in ('gihd', 'nsmhp')),
  deo_id uuid not null references public.users(id),
  serial_no text not null,
  route text not null,
  wave text not null,
  stream text not null check (stream in ('A', 'B')),
  record_data jsonb not null,
  numeric_data jsonb not null,
  created_at timestamptz not null default now(),
  primary key (project, deo_id, serial_no, route, wave, stream)
);
alter table des_private.test_deos enable row level security;
alter table des_private.test_submissions enable row level security;
revoke all on des_private.test_deos, des_private.test_submissions from public, anon, authenticated;

-- The production review found no existing submissions for this account.
-- Abort if that has changed, so no historical or paired rows are moved implicitly.
lock table public.records, public.nsmhp_records in share row exclusive mode;
do $$
declare
  test_id uuid;
begin
  select u.id into strict test_id from public.users u
  where lower(btrim(u.username)) = 'test-user' and u.role = 'DEO';
  if exists (select 1 from public.records where deo_id = test_id)
     or exists (select 1 from public.nsmhp_records where deo_id = test_id) then
    raise exception 'Existing production submissions require review before isolating this test account.';
  end if;
  insert into des_private.test_deos (deo_id) values (test_id) on conflict do nothing;
end
$$;

create or replace function des_private.current_deo_is_test()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from des_private.current_user_row() account
    join des_private.test_deos t on t.deo_id = account.id
  )
$$;
revoke all on function des_private.current_deo_is_test() from public, anon, authenticated;
grant execute on function des_private.current_deo_is_test() to anon;

drop policy if exists production_entry_only on public.records;
create policy production_entry_only on public.records as restrictive for insert to anon
  with check (not (select des_private.current_deo_is_test()));
drop policy if exists production_entry_only on public.nsmhp_records;
create policy production_entry_only on public.nsmhp_records as restrictive for insert to anon
  with check (not (select des_private.current_deo_is_test()));

create or replace function public.des_save_test_submission(selected_project text, submission jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  account public.users;
  case_serial text := btrim(submission->>'serial_no');
  case_route text := coalesce(submission->>'route', '');
  case_wave text := coalesce(submission->>'wave', '');
  case_stream text := submission->>'stream';
begin
  if selected_project is null or selected_project not in ('gihd', 'nsmhp')
    or not coalesce(des_private.can_access(selected_project, array['DEO']), false) then
    raise exception 'DEO project access required' using errcode = '42501';
  end if;
  if not des_private.current_deo_is_test() then return false; end if;
  account := des_private.current_user_row();

  if nullif(case_serial, '') is null or case_stream is null or case_stream not in ('A', 'B')
     or jsonb_typeof(submission->'record_data') is distinct from 'object'
     or jsonb_typeof(submission->'numeric_data') is distinct from 'object'
     or (selected_project = 'nsmhp' and (
       case_route not in ('mmf_boys', 'mmf_girls', 'ease') or case_wave not in ('t0', 't1')
     )) or (selected_project = 'gihd' and (case_route <> '' or case_wave <> '')) then
    raise exception 'A valid test submission is required' using errcode = '22023';
  end if;

  if case_stream = 'B' and not exists (
    select 1 from des_private.test_submissions t
    where (t.project, t.deo_id, t.serial_no, t.route, t.wave, t.stream)
      = (selected_project, account.id, case_serial, case_route, case_wave, 'A')
  ) then
    raise exception 'No Stream A test entry exists for this case.'
      using errcode = 'P0001', detail = 'DES_TEST_STREAM_A_REQUIRED';
  end if;

  insert into des_private.test_submissions
    (project, deo_id, serial_no, route, wave, stream, record_data, numeric_data)
  values (selected_project, account.id, case_serial, case_route, case_wave, case_stream,
    (submission->'record_data') || jsonb_build_object('deo_id', account.id, 'deo', account.name),
    submission->'numeric_data');
  return true;
end
$$;
revoke all on function public.des_save_test_submission(text, jsonb) from public, anon, authenticated;
grant execute on function public.des_save_test_submission(text, jsonb) to anon;

-- Keep assignments usable by test DEOs and visible in Admin, but out of live reporting.
create or replace function public.des_reporting_case_files(selected_project text)
returns table (id uuid, project text, assigned_date date, assessment_wave text,
  deo_id uuid, deo_name text, sections jsonb, manual_total integer,
  active boolean, created_at timestamptz, updated_at timestamptz, assigned_stream text)
language sql stable security definer set search_path = '' as $$
  select f.* from public.des_case_file_list(selected_project) f
  where not exists (select 1 from des_private.test_deos t where t.deo_id = f.deo_id)
$$;
revoke all on function public.des_reporting_case_files(text) from public, anon, authenticated;
grant execute on function public.des_reporting_case_files(text) to anon;

create or replace function public.des_project_deos(project text)
returns table (id uuid, name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if project is null or project not in ('gihd', 'nsmhp')
     or not coalesce(des_private.can_access(project, array['QC', 'Admin']), false) then
    raise exception 'QC or Admin project access required' using errcode = '42501';
  end if;
  return query select u.id, u.name from public.users u
    where u.active and u.role = 'DEO' and project = any(u.projects)
      and not exists (select 1 from des_private.test_deos t where t.deo_id = u.id)
    order by u.name, u.id;
end
$$;
revoke all on function public.des_project_deos(text) from public, anon, authenticated;
grant execute on function public.des_project_deos(text) to anon;

-- Test serial flags must not create real correction requests.
create or replace function des_private.block_test_serial_request()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from des_private.test_deos t where t.deo_id = new.requested_by) then
    raise exception 'Test accounts cannot create live serial correction requests.' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function des_private.block_test_serial_request() from public, anon, authenticated;
drop trigger if exists test_serial_request_guard on des_private.nsmhp_serial_requests;
create trigger test_serial_request_guard before insert on des_private.nsmhp_serial_requests
  for each row execute function des_private.block_test_serial_request();

notify pgrst, 'reload schema';
commit;
