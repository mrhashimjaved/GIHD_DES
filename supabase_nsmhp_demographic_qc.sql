-- Apply after NSMHP verified export, QC schedule and Overview KPI migrations.
begin;
create or replace function des_private.nsmhp_comparison(raw jsonb, numeric_values jsonb, wave text)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(numeric_values, '{}'::jsonb) || coalesce((
    select jsonb_object_agg(scoped.key,
      case when f.field in ('School_ID', 'Section') then to_jsonb(upper(scoped.value))
        when scoped.value ~ '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)$' and length(scoped.value) <= 64 then to_jsonb(scoped.value::numeric)
        else to_jsonb(scoped.value) end)
    from (values ('School_ID'), ('Class_Num'), ('Section'), ('Child_gender'), ('Child_age'), ('Child_Roll_num'), ('Number_of_siblings')) f(field)
    cross join lateral (select wave || '_' || f.field as key,
      coalesce(nullif(btrim(numeric_values->>(wave || '_' || f.field)), ''),
               nullif(btrim(raw->>(wave || '_' || f.field)), ''),
               nullif(btrim(raw->>f.field), '')) as value) scoped
    where scoped.value is not null and (wave <> 't1' or f.field not in ('Child_age', 'Number_of_siblings'))
  ), '{}'::jsonb)
$$;

create or replace function des_private.nsmhp_school_display(code text)
returns text language sql immutable set search_path = '' as $$
  select labels.name from (values
    ('B01', 'GHS KANOHA'),
    ('G01', 'GGHS KANOHA No. 1'),
    ('G02', 'GGES KANOHA'),
    ('B02', 'GBHS CHANAM'),
    ('G03', 'GGHSS CHANAM'),
    ('B03', 'GHS BHAKRAL'),
    ('G04', 'GGHS NUMBAL'),
    ('G05', 'GGHS KAHLIAN'),
    ('B04', 'GHS KAHLIAN SIAHLIAN'),
    ('G06', 'GGHS SAINTHA'),
    ('B05', 'GHSS SAMOTE'),
    ('B06', 'GHS DOBERAN KALAN'),
    ('G07', 'GGHSS DOBERAN KALLAN'),
    ('G08', 'GGHS NALA MUSLMANA JANOBI'),
    ('G09', 'GGHSS NALA MUSLMANA SHUMALI'),
    ('B07', 'GHS BANAHAL'),
    ('B08', 'GHS NALA MUSALMANA'),
    ('B09', 'GES KHAD'),
    ('G10', 'GGES BANAHAL'),
    ('G11', 'GGES PIND BAINSO'),
    ('B10', 'GHS PIND BAINSO'),
    ('B11', 'GHS SIR SUBA SHAH'),
    ('B12', 'GHS MIRGALA KHALSA'),
    ('B13', 'GHSS CHOHA KHALSA'),
    ('G12', 'GGHS SAR SUBA SHAH'),
    ('G13', 'GGHSS CHOA KHALSA'),
    ('B14', 'GHS TAKAL'),
    ('G14', 'GGHS TAKAL'),
    ('B15', 'GHS DANGALI'),
    ('G15', 'GGHS FAIZBUX'),
    ('B16', 'GES NUMBLE'),
    ('G16', 'GGHS WALAYATABAD'),
    ('B17', 'GHS KALLAR SYEDAN'),
    ('G17', 'GGHS KALLAR SYEDAN No. 2'),
    ('B18', 'GES KALLAR SYEDAN'),
    ('B19', 'GHS BAGH JAMERI')
  ) labels(id, name) where labels.id = upper(btrim(code))
$$;
revoke all on function des_private.nsmhp_comparison(jsonb,jsonb,text), des_private.nsmhp_school_display(text)
  from public, anon, authenticated;


create or replace view des_private.nsmhp_verified_export as
select a.id as sort_id, a.serial_no, a.route, a.wave, a.deo_name, a.created_at,
  (a.record_data - 'stream') || edits.values ||
  case when edits.values ? (a.wave || '_School_ID') then
    jsonb_build_object(a.wave || '_School_Name', des_private.nsmhp_school_display(edits.values->>(a.wave || '_School_ID')))
  else '{}'::jsonb end || case
    when edits.values ? (a.wave || '_Class_Num') or edits.values ? (a.wave || '_Section')
    then jsonb_build_object(a.wave || '_Class_Section',
      concat_ws('-', nullif(coalesce(edits.values->>(a.wave || '_Class_Num'), a.record_data->>(a.wave || '_Class_Num'),
        a.record_data->>'Class_Num'), ''),
        nullif(coalesce(edits.values->>(a.wave || '_Section'), a.record_data->>(a.wave || '_Section'),
          a.record_data->>'Section'), '')))
    else '{}'::jsonb end as record_data,
  a.numeric_data || edits.values as numeric_data
from public.nsmhp_records a
join public.nsmhp_records b on (b.serial_no, b.route, b.wave) = (a.serial_no, a.route, a.wave) and b.stream = 'B'
cross join lateral (
  select des_private.nsmhp_comparison(a.record_data,a.numeric_data,a.wave) as stream_a,
         des_private.nsmhp_comparison(b.record_data,b.numeric_data,b.wave) as stream_b
) compared
cross join lateral (
  select coalesce(jsonb_object_agg(c.field_name, case
    when c.field_name in (a.wave || '_School_ID', a.wave || '_Section') then to_jsonb(upper(btrim(c.correct_value)))
    when a.numeric_data->>c.field_name = c.correct_value then a.numeric_data->c.field_name
    when b.numeric_data->>c.field_name = c.correct_value then b.numeric_data->c.field_name
    when length(c.correct_value) <= 64 and c.correct_value ~ '^[+-]?(\d+(\.\d*)?|\.\d+)$'
      then to_jsonb(c.correct_value::numeric)
    else to_jsonb(c.correct_value) end), '{}'::jsonb) as values
  from public.nsmhp_corrections c
  where (c.serial_no, c.route, c.wave) = (a.serial_no, a.route, a.wave)
) edits
where a.stream = 'A'
  and not exists (
    select 1
    from jsonb_each(compared.stream_a) ea full join jsonb_each(compared.stream_b) eb on ea.key = eb.key
    where coalesce(ea.value #>> '{}', '') <> coalesce(eb.value #>> '{}', '')
      and not (edits.values ? coalesce(ea.key, eb.key))
  );

revoke all on des_private.nsmhp_verified_export from public, anon, authenticated;

create or replace function public.des_qc_case_complete(
  selected_batch uuid, case_serial text, case_route text, case_wave text
)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  account public.users := des_private.current_user_row();
  project_key text;
  completed timestamptz;
  data_a jsonb;
  data_b jsonb;
begin
  if account.id is null or account.role is distinct from 'QC' or account.must_change_password then
    raise exception 'QC access required' using errcode = '42501';
  end if;
  select b.project, c.reviewed_at into project_key, completed
  from des_private.qc_batches b
  join des_private.qc_batch_cases c on c.batch_id = b.id
  where b.reviewer_id = account.id and b.project = any(account.projects)
    and b.id = selected_batch and (c.serial_no, c.route, c.wave) = (case_serial, case_route, case_wave)
  for update of c;
  if not found then raise exception 'This case is outside your QC assignment' using errcode = '42501'; end if;
  if completed is not null then return completed; end if;

  if project_key = 'gihd' then
    select a.numeric_data, b.numeric_data into data_a, data_b from public.records a
    join public.records b on b.serial_no = a.serial_no and b.stream = 'B'
    where a.serial_no = case_serial and a.stream = 'A' for share of a, b;
  else
    select des_private.nsmhp_comparison(a.record_data,a.numeric_data,a.wave),
      des_private.nsmhp_comparison(b.record_data,b.numeric_data,b.wave) into data_a, data_b from public.nsmhp_records a
    join public.nsmhp_records b on (b.serial_no, b.route, b.wave) = (a.serial_no, a.route, a.wave) and b.stream = 'B'
    where (a.serial_no, a.route, a.wave) = (case_serial, case_route, case_wave) and a.stream = 'A' for share of a, b;
  end if;
  if not found then raise exception 'Both streams must be present before completing review'; end if;
  if exists (
    select 1
    from jsonb_each(data_a) a full join jsonb_each(data_b) b on a.key = b.key
    where case when project_key = 'gihd'
        then coalesce(a.value #>> '{}', case when a.value is null then 'undefined' else 'null' end)
          <> coalesce(b.value #>> '{}', case when b.value is null then 'undefined' else 'null' end)
        else coalesce(a.value #>> '{}', '') <> coalesce(b.value #>> '{}', '') end
      and not (
        (project_key = 'gihd' and exists (select 1 from public.qc_corrections q
          where q.serial_no = case_serial and q.field_name = coalesce(a.key, b.key)))
        or (project_key = 'nsmhp' and exists (select 1 from public.nsmhp_corrections q
          where (q.serial_no, q.route, q.wave) = (case_serial, case_route, case_wave)
            and q.field_name = coalesce(a.key, b.key)))
      )
  ) then raise exception 'Resolve and save the remaining differences before completing review'; end if;

  update des_private.qc_batch_cases c set reviewed_at = now()
  where c.batch_id = selected_batch and (c.serial_no, c.route, c.wave) = (case_serial, case_route, case_wave)
  returning c.reviewed_at into completed;
  return completed;
end
$$;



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
    select 'nsmhp', r.wave, r.route, r.serial_no, r.stream, des_private.nsmhp_comparison(r.record_data,r.numeric_data,r.wave), r.created_at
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
