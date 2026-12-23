-- Apply after the project and portal access migrations.
begin;

create or replace function public.des_overview_qc_kpis(age_days integer default 3)
returns table (project text, assessment_wave text, received bigint, validated bigint, open_backlog bigint,
  aging_unpaired bigint, unpaired bigint, age_unknown bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if age_days is null or age_days not between 1 and 365 then
    raise exception 'Enter an aging threshold from 1 to 365 days';
  end if;
  return query
  with access as (
    select coalesce(des_private.can_access('gihd', array['QC', 'Admin']), false) as gihd,
      coalesce(des_private.can_access('nsmhp', array['QC', 'Admin']), false) as nsmhp
  ), entries as (
    select 'gihd'::text as project, ''::text as wave, ''::text as route, r.serial_no, r.stream,
      r.numeric_data, r.timestamp at time zone 'UTC' as saved_at
    from public.records r cross join access a where a.gihd
    union all
    select 'nsmhp', r.wave, r.route, r.serial_no, r.stream, r.numeric_data, r.created_at
    from public.nsmhp_records r cross join access a where a.nsmhp
  ), pairs as (
    select e.project, e.wave, e.route, e.serial_no,
      count(*) filter (where e.stream='A') > 0 and count(*) filter (where e.stream='B') > 0 as paired,
      min(e.saved_at) as first_saved,
      (jsonb_agg(e.numeric_data) filter (where e.stream='A'))->0 as numeric_a,
      (jsonb_agg(e.numeric_data) filter (where e.stream='B'))->0 as numeric_b
    from entries e group by e.project, e.wave, e.route, e.serial_no
  ), status as (
    select p.*, p.paired and exists (
      select 1
      from jsonb_each(p.numeric_a) a full join jsonb_each(p.numeric_b) b on a.key = b.key
      where case when p.project = 'gihd'
        then coalesce(a.value #>> '{}', case when a.value is null then 'undefined' else 'null' end)
          <> coalesce(b.value #>> '{}', case when b.value is null then 'undefined' else 'null' end)
        else coalesce(a.value #>> '{}', '') <> coalesce(b.value #>> '{}', '') end
      and not (
        (p.project = 'gihd' and exists (select 1 from public.qc_corrections q
          where q.serial_no = p.serial_no and q.field_name = coalesce(a.key, b.key)))
        or (p.project = 'nsmhp' and exists (select 1 from public.nsmhp_corrections q
          where (q.serial_no, q.route, q.wave) = (p.serial_no, p.route, p.wave)
            and q.field_name = coalesce(a.key, b.key)))
      )
    ) as unresolved
    from pairs p
  ), scopes as (
    select 'gihd'::text as project, ''::text as wave from access a where a.gihd
    union all
    select 'nsmhp', w.wave from access a cross join (values ('t0'),('t1')) as w(wave) where a.nsmhp
  )
  select s.project, case s.wave when 't0' then 'Pre' when 't1' then 'Post' end,
    count(p.serial_no), count(*) filter (where p.paired and not p.unresolved),
    count(*) filter (where p.unresolved),
    count(*) filter (where not p.paired and p.first_saved < now() - age_days * interval '24 hours'),
    count(*) filter (where not p.paired),
    count(*) filter (where not p.paired and p.first_saved is null)
  from scopes s left join status p on (p.project, p.wave) = (s.project, s.wave)
  group by s.project, s.wave
  order by s.project, s.wave;
end
$$;

revoke all on function public.des_overview_qc_kpis(integer) from public, anon, authenticated;
grant execute on function public.des_overview_qc_kpis(integer) to anon;
notify pgrst, 'reload schema';
commit;
