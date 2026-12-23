-- Apply after supabase_portal_access.sql and supabase_super_user.sql.
begin;

create table if not exists public.des_case_files (
  id uuid primary key default gen_random_uuid(),
  project text not null check (project in ('gihd', 'nsmhp')),
  assigned_date date not null,
  assessment_wave text check (assessment_wave in ('Pre', 'Post')),
  deo_id uuid not null references public.users(id),
  sections jsonb not null,
  manual_total integer check (manual_total between 1 and 100000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (jsonb_typeof(sections) = 'array')
);
create index if not exists des_case_files_project_date_idx on public.des_case_files (project, assigned_date desc);
alter table public.des_case_files add column if not exists assessment_wave text check (assessment_wave in ('Pre', 'Post'));
alter table public.des_case_files add column if not exists manual_total integer check (manual_total between 1 and 100000);
alter table public.des_case_files add column if not exists assigned_stream text check (assigned_stream in ('A', 'B'));
alter table public.des_case_files enable row level security;
revoke all on public.des_case_files from public, anon, authenticated;

create or replace function des_private.case_file_row_total(assignment_sections jsonb)
returns bigint language sql immutable set search_path = '' as $$
  select case when count(*) = count(cases) then sum(cases) end
  from (
    select case when jsonb_typeof(item->'cases') = 'number' and item->>'cases' ~ '^[0-9]{1,6}$'
      then (item->>'cases')::integer end as cases
    from jsonb_array_elements(assignment_sections) as parts(item)
  ) counts
$$;
revoke all on function des_private.case_file_row_total(jsonb) from public, anon, authenticated;

drop function if exists public.des_case_file_list(text);
create function public.des_case_file_list(selected_project text)
returns table (id uuid, project text, assigned_date date, assessment_wave text,
  deo_id uuid, deo_name text, sections jsonb, manual_total integer,
  active boolean, created_at timestamptz, updated_at timestamptz, assigned_stream text)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
begin
  if selected_project not in ('gihd', 'nsmhp') or
     not coalesce(des_private.can_access(selected_project, array['QC', 'Admin']), false) then
    raise exception 'QC or Admin project access required' using errcode = '42501';
  end if;
  return query select f.id, f.project, f.assigned_date, f.assessment_wave, f.deo_id, u.name,
    f.sections, f.manual_total, f.active, f.created_at, f.updated_at, f.assigned_stream
  from public.des_case_files f join public.users u on u.id = f.deo_id
  where f.project = selected_project order by f.assigned_date desc, f.created_at desc;
end $$;

create or replace function public.des_case_file_save(file_id uuid, selected_project text,
  assignment_date date, assigned_deo uuid, assignment_sections jsonb,
  selected_wave text, total_override integer, selected_stream text)
returns uuid language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  result_id uuid;
  entry jsonb;
  seen text[] := '{}';
  location_key text;
  row_total bigint;
begin
  if selected_project not in ('gihd', 'nsmhp') or
     not coalesce(des_private.can_access(selected_project, array['Admin']), false) then
    raise exception 'Admin project access required' using errcode = '42501';
  end if;
  if assignment_date is null or not exists (
    select 1 from public.users u where u.id = assigned_deo and u.active
      and u.role = 'DEO' and selected_project = any(u.projects)) then
    raise exception 'Choose a date and an active DEO assigned to this project';
  end if;
  if coalesce(selected_stream, '') not in ('A', 'B') then
    raise exception 'Choose Stream A or Stream B';
  end if;
  if selected_project = 'nsmhp' and coalesce(selected_wave, '') not in ('Pre', 'Post') then
    raise exception 'Choose Pre or Post for an NSMHP file';
  end if;
  if total_override is not null and total_override not between 1 and 100000 then
    raise exception 'Manual total must be 1 to 100000 cases';
  end if;
  if jsonb_typeof(assignment_sections) is distinct from 'array'
     or jsonb_array_length(assignment_sections) not between 1 and 20 then
    raise exception 'Enter between 1 and 20 class/section rows';
  end if;
  for entry in select value from jsonb_array_elements(assignment_sections) loop
    if jsonb_typeof(entry) is distinct from 'object'
       or length(btrim(coalesce(entry->>'school', ''))) not between 1 and 150
       or coalesce(entry->>'class', '') not in ('6','7','8')
       or length(btrim(coalesce(entry->>'section', ''))) > 40 then
      raise exception 'Each row needs a school and class 6–8. Section is optional.';
    end if;
    if entry->'cases' is not null and entry->'cases' <> 'null'::jsonb then
      if jsonb_typeof(entry->'cases') <> 'number' or entry->>'cases' !~ '^[0-9]{1,6}$' then
        raise exception 'Cases must be a whole number from 0 to 100000';
      end if;
      if (entry->>'cases')::integer > 100000
         or coalesce(entry->>'cases_source', '') not in ('manual', 'assessment_log')
         or (selected_project <> 'nsmhp' and entry->>'cases_source' = 'assessment_log') then
        raise exception 'Enter valid cases and a valid count source for each row';
      end if;
    elsif entry->>'cases_source' is not null then
      raise exception 'A row count source requires a number of cases';
    end if;
    location_key := lower(btrim(entry->>'school')) || '|' || (entry->>'class') || '|' || lower(btrim(coalesce(entry->>'section', '')));
    if location_key = any(seen) then raise exception 'A class and section is repeated in this file'; end if;
    if exists (
      select 1 from public.des_case_files f, jsonb_array_elements(f.sections) existing
      where f.project = selected_project and f.deo_id = assigned_deo and f.active
        and f.assessment_wave is not distinct from selected_wave
        and (f.assigned_stream is null or f.assigned_stream = selected_stream)
        and (file_id is null or f.id <> file_id)
        and (lower(btrim(existing->>'school')) || '|' || (existing->>'class') || '|' || lower(btrim(coalesce(existing->>'section', '')))) = location_key
    ) then raise exception 'This DEO already has an active file for that school, class and section'; end if;
    seen := array_append(seen, location_key);
  end loop;
  row_total := des_private.case_file_row_total(assignment_sections);
  if row_total > 100000 then raise exception 'The sum of row counts must be 100000 or less'; end if;
  if selected_project = 'gihd' and total_override is null and row_total is null then
    raise exception 'Enter Cases on every row or provide a manual file total';
  end if;
  if file_id is null then
    insert into public.des_case_files(project, assigned_date, assessment_wave, deo_id, sections, manual_total, assigned_stream)
    values (selected_project, assignment_date, selected_wave, assigned_deo, assignment_sections, total_override, selected_stream)
    returning id into result_id;
  else
    update public.des_case_files f set assigned_date = assignment_date, deo_id = assigned_deo,
      assessment_wave = selected_wave, sections = assignment_sections,
      manual_total = total_override, assigned_stream = selected_stream, updated_at = now()
    where f.id = file_id and f.project = selected_project and f.active returning f.id into result_id;
    if result_id is null then raise exception 'Active case file not found'; end if;
  end if;
  return result_id;
end $$;

create or replace function public.des_case_file_archive(file_id uuid, selected_project text)
returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if selected_project not in ('gihd', 'nsmhp') or
     not coalesce(des_private.can_access(selected_project, array['Admin']), false) then
    raise exception 'Admin project access required' using errcode = '42501';
  end if;
  update public.des_case_files f set active = false, updated_at = now()
    where f.id = file_id and f.project = selected_project and f.active;
  if not found then raise exception 'Active case file not found'; end if;
end $$;

revoke all on function public.des_case_file_list(text),
  public.des_case_file_save(uuid,text,date,uuid,jsonb,text,integer,text),
  public.des_case_file_archive(uuid,text) from public, anon, authenticated;
grant execute on function public.des_case_file_list(text),
  public.des_case_file_save(uuid,text,date,uuid,jsonb,text,integer,text),
  public.des_case_file_archive(uuid,text) to anon;
notify pgrst, 'reload schema';
commit;
