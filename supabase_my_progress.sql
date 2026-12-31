-- Apply after supabase_admin_add_user.sql and supabase_case_file_assignments.sql.
begin;

create or replace function public.des_my_progress()
returns table (
  project text, assessment_wave text, stream text, submitted bigint, files jsonb,
  ambiguous boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  account public.users;
begin
  account := des_private.current_user_row();
  if account.id is null or account.role is distinct from 'DEO' or account.must_change_password then
    raise exception 'DEO access required' using errcode = '42501';
  end if;

  return query
  with own_entries as (
    select 'gihd'::text as project, ''::text as wave, r.stream, r.serial_no,
      ''::text as route, r.record_data as data, ''::text as prefix
    from public.records r
    where r.deo_id = account.id and 'gihd' = any(account.projects)
    union all
    select 'nsmhp', case r.wave when 't0' then 'Pre' when 't1' then 'Post' end,
      r.stream, r.serial_no, r.route, r.record_data, r.wave || '_'
    from public.nsmhp_records r
    where r.deo_id = account.id and 'nsmhp' = any(account.projects)
  ), own_files as (
    select f.id, f.project, case when f.project = 'gihd' then '' else coalesce(f.assessment_wave, '') end as wave,
      f.assigned_stream as stream,
      coalesce(f.manual_total, des_private.case_file_row_total(f.sections)) as assigned,
      f.manual_total, f.assigned_date, f.sections
    from public.des_case_files f
    where f.deo_id = account.id and f.project = any(account.projects) and f.active
  ), scopes as (
    select e.project, e.wave, e.stream from own_entries e
    union
    select f.project, f.wave, f.stream from own_files f
    where f.stream is not null and (f.project = 'gihd' or f.wave in ('Pre', 'Post'))
  ), locations as (
    select e.*,
      lower(regexp_replace(btrim(coalesce(e.data->>(e.prefix || 'School_Name'), e.data->>'School_Name', '')), '\s+', ' ', 'g')) as school_name,
      lower(btrim(coalesce(e.data->>(e.prefix || 'School_ID'), e.data->>'School_ID', ''))) as school_id,
      regexp_replace(lower(btrim(coalesce(nullif(e.data->>(e.prefix || 'Class_Num'), ''),
        nullif(e.data->>'Class_Num', ''),
        substring(lower(coalesce(e.data->>(e.prefix || 'Class_Section'), e.data->>'Class_Section', ''))
          from '^(?:class\s*)?(\d{1,2})'), ''))), '^class\s*', '') as class_name,
      regexp_replace(regexp_replace(regexp_replace(lower(regexp_replace(btrim(coalesce(nullif(e.data->>(e.prefix || 'Section'), ''),
        nullif(e.data->>'Section', ''),
        substring(lower(coalesce(e.data->>(e.prefix || 'Class_Section'), e.data->>'Class_Section', ''))
          from '^(?:class\s*)?\d{1,2}[\s/–-]*(?:section\s*)?([a-z])$'), '')), '\s+', ' ', 'g')),
        '^(one section only|only one section|no section)$', ''), '^section\s*', ''),
        case when e.project = 'nsmhp' then '^none$' else '(?!)' end, '') as section_name
    from own_entries e
  ), file_locations as (
    select f.id, f.project, f.wave, f.stream,
      lower(regexp_replace(btrim(part->>'school'), '\s+', ' ', 'g')) as school,
      regexp_replace(lower(btrim(part->>'class')), '^class\s*', '') as class_name,
      regexp_replace(regexp_replace(regexp_replace(lower(regexp_replace(btrim(coalesce(part->>'section', '')), '\s+', ' ', 'g')),
        '^(one section only|only one section|no section)$', ''), '^section\s*', ''),
        case when f.project = 'nsmhp' then '^none$' else '(?!)' end, '') as section_name
    from own_files f cross join lateral jsonb_array_elements(f.sections) as parts(part)
  ), normalized_files as (
    select f.*, substring(f.school from '^([bg][0-9]+)\.') as school_code,
      regexp_replace(f.school, '^[bg][0-9]+\.\s*', '') as school_name
    from file_locations f
  ), matches as (
    select distinct f.id, e.project, e.wave, e.stream, e.serial_no, e.route
    from locations e join normalized_files f
      on (f.project, f.wave, f.stream) = (e.project, e.wave, e.stream)
      and f.class_name = e.class_name and f.section_name = e.section_name
      and (f.school in (e.school_name, e.school_id) or f.school_code = e.school_id or f.school_name = e.school_name)
  ), overlapping_locations as (
    select distinct f.project, f.wave, f.stream
    from normalized_files f join normalized_files g
      on f.id < g.id and (f.project, f.wave, f.stream) = (g.project, g.wave, g.stream)
      and f.class_name = g.class_name and f.section_name = g.section_name
      and (f.school = g.school or f.school_code = g.school_code or f.school_name = g.school_name)
    union
    select m.project, m.wave, m.stream from matches m
    group by m.project, m.wave, m.stream, m.serial_no, m.route having count(*) > 1
  ), file_counts as (
    select f.id, f.project, f.wave, f.stream, f.assigned, f.manual_total, f.assigned_date, f.sections,
      (select count(distinct (lower(btrim(m.serial_no)), m.route)) from matches m where m.id = f.id) as submitted
    from own_files f
  )
  select s.project, nullif(s.wave, ''), s.stream,
    (select count(*) from own_entries e where (e.project, e.wave, e.stream) = (s.project, s.wave, s.stream)),
    coalesce((select jsonb_agg(jsonb_build_object(
      'id', f.id, 'assigned', f.assigned, 'manual_total', f.manual_total,
      'assigned_date', f.assigned_date, 'submitted', f.submitted, 'sections', f.sections
    ) order by f.assigned_date desc, f.id) from file_counts f where (f.project, f.wave, f.stream) = (s.project, s.wave, s.stream)), '[]'::jsonb),
    exists (select 1 from overlapping_locations o where (o.project, o.wave, o.stream) = (s.project, s.wave, s.stream))
    or exists (select 1 from own_files f where f.project = s.project
      and (f.wave = s.wave or f.wave = '') and (f.stream = s.stream or f.stream is null)
      and (f.stream is null or (f.project = 'nsmhp' and f.wave = '')))
  from scopes s
  order by s.project, case s.wave when 'Pre' then 1 when 'Post' then 2 else 0 end, s.stream;
end
$$;

revoke all on function public.des_my_progress() from public, anon, authenticated;
grant execute on function public.des_my_progress() to anon;
notify pgrst, 'reload schema';
commit;
