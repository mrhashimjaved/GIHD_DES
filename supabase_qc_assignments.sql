-- Apply after supabase_qc_readiness.sql.
begin;

create table if not exists des_private.qc_batches (
  id uuid primary key default gen_random_uuid(),
  project text not null check (project in ('gihd', 'nsmhp')),
  reviewer_id uuid not null references public.users(id),
  scheduled_date date not null,
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique (id, project)
);

create table if not exists des_private.qc_batch_cases (
  batch_id uuid not null,
  project text not null,
  serial_no text not null,
  route text not null,
  wave text not null,
  primary key (project, serial_no, route, wave),
  foreign key (batch_id, project) references des_private.qc_batches(id, project)
);
create index if not exists qc_batch_cases_batch_idx on des_private.qc_batch_cases(batch_id);
alter table des_private.qc_batches enable row level security;
alter table des_private.qc_batch_cases enable row level security;
revoke all on des_private.qc_batches, des_private.qc_batch_cases from public, anon, authenticated;

create or replace function des_private.qc_location_text(value text)
returns text language sql immutable set search_path = '' as $$
  select case when cleaned in ('222','777','888','999','--','-','n/a') then '' else cleaned end
  from (select lower(regexp_replace(btrim(coalesce(value, '')), '\s+', ' ', 'g')) as cleaned) normalized
$$;
revoke all on function des_private.qc_location_text(text) from public, anon, authenticated;

create or replace function public.des_qc_batch_list(selected_project text)
returns table (id uuid, reviewer_name text, scheduled_date date, cases jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(des_private.can_access(selected_project, array['Admin']), false) then
    raise exception 'Admin project access required' using errcode = '42501';
  end if;
  return query
    select b.id, u.name, b.scheduled_date,
      jsonb_agg(jsonb_build_object('serial', c.serial_no, 'route', c.route, 'wave', c.wave)
        order by c.serial_no, c.route, c.wave)
    from des_private.qc_batches b
    join public.users u on u.id = b.reviewer_id
    join des_private.qc_batch_cases c on c.batch_id = b.id
    where b.project = selected_project
    group by b.id, u.name
    order by b.scheduled_date desc, b.created_at desc;
end
$$;

create or replace function public.des_qc_batch_create(
  selected_project text, reviewer uuid, review_date date, selected_cases jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  batch uuid;
  inserted integer;
  account public.users := des_private.current_user_row();
begin
  if selected_project not in ('gihd', 'nsmhp')
    or not coalesce(des_private.can_access(selected_project, array['Admin']), false) then
    raise exception 'Admin project access required' using errcode = '42501';
  end if;
  if review_date is null or jsonb_typeof(selected_cases) is distinct from 'array' then
    raise exception 'Choose a review date and at least one case';
  end if;
  if jsonb_array_length(selected_cases) not between 1 and 500 then
    raise exception 'Choose between 1 and 500 cases';
  end if;
  perform 1 from public.users u where u.id = reviewer and u.active and u.role = 'QC'
    and selected_project = any(u.projects) for share;
  if not found then raise exception 'Choose an active QC user assigned to this project'; end if;
  if selected_project = 'gihd' then
    lock table public.records in share mode;
  else
    lock table public.nsmhp_records in share mode;
  end if;

  insert into des_private.qc_batches(project, reviewer_id, scheduled_date, created_by)
  values (selected_project, reviewer, review_date, account.id) returning id into batch;

  with requested as (
    select distinct x.serial, x.route, x.wave
    from jsonb_to_recordset(selected_cases) as x(serial text, route text, wave text)
  ), records as (
    select r.serial_no, r.route, r.wave, r.stream,
      des_private.qc_location_text(r.school_id) as school_id,
      des_private.qc_location_text(r.school_name) as school_name,
      regexp_replace(coalesce(nullif(des_private.qc_location_text(r.class_name), ''),
        substring(des_private.qc_location_text(r.class_section) from '^(?:class\s*)?(\d{1,2}|[ivx]{1,4})'), ''),
        '^class\s*', '') as class_name,
      regexp_replace(regexp_replace(coalesce(nullif(des_private.qc_location_text(r.section), ''),
        substring(des_private.qc_location_text(r.class_section) from '^(?:class\s*)?(?:\d{1,2}|[ivx]{1,4})[\s/–-]*(?:section\s*)?([a-z])$'), ''),
        '^(one section only|only one section|no section)$', ''), '^section\s*', '') as section
    from public.des_qc_readiness_rows(selected_project) r
  ), normalized as (
    select r.*, regexp_replace(r.school_name, '^[bg][0-9]+\.\s*', '') as school_label
    from records r
  )
  insert into des_private.qc_batch_cases(batch_id, project, serial_no, route, wave)
    select batch, selected_project, a.serial_no, a.route, a.wave
    from requested x
    join normalized a on (a.serial_no, a.route, a.wave) = (x.serial, x.route, x.wave) and a.stream = 'A'
    join normalized b on (b.serial_no, b.route, b.wave) = (x.serial, x.route, x.wave) and b.stream = 'B'
    where a.class_name <> '' and a.class_name = b.class_name and a.section = b.section
      and case when a.school_id <> '' and b.school_id <> '' then a.school_id = b.school_id
        else a.school_label <> '' and a.school_label = b.school_label end
      and (a.section <> '' or not exists (
        select 1 from normalized n
        where n.wave = a.wave and n.class_name = a.class_name and n.section <> ''
          and ((a.school_id <> '' and n.school_id = a.school_id)
            or (a.school_label <> '' and n.school_label = a.school_label))
      ))
    on conflict do nothing;
  get diagnostics inserted = row_count;
  if inserted <> jsonb_array_length(selected_cases) then
    raise exception 'At least one case is already assigned, duplicated, or no longer ready for QC. Refresh and select the cases again.';
  end if;
  return batch;
end
$$;

revoke all on function public.des_qc_batch_list(text),
  public.des_qc_batch_create(text,uuid,date,jsonb) from public, anon, authenticated;
grant execute on function public.des_qc_batch_list(text),
  public.des_qc_batch_create(text,uuid,date,jsonb) to anon;
notify pgrst, 'reload schema';
commit;
