-- Apply after supabase_data_export.sql and supabase_super_user.sql.
begin;

create or replace view des_private.nsmhp_verified_export as
select a.id as sort_id, a.serial_no, a.route, a.wave, a.deo_name, a.created_at,
  (a.record_data - 'stream') || edits.values || case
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
  select coalesce(jsonb_object_agg(c.field_name, case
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
    from jsonb_each(a.numeric_data) ea full join jsonb_each(b.numeric_data) eb on ea.key = eb.key
    where coalesce(ea.value #>> '{}', '') <> coalesce(eb.value #>> '{}', '')
      and not (edits.values ? coalesce(ea.key, eb.key))
  );

revoke all on des_private.nsmhp_verified_export from public, anon, authenticated;

create or replace function public.des_nsmhp_export_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if public.des_export_allowed('nsmhp') is distinct from true then
    raise exception 'You do not have permission to export NSMHP data' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(groups))
    from (
      select distinct r.wave, m.*
      from des_private.nsmhp_verified_export r
      cross join lateral des_private.nsmhp_export_group(r.record_data || r.numeric_data, r.wave) m
    ) groups
  ), '[]'::jsonb);
end
$$;

create or replace function public.des_nsmhp_export_rows(
  include_pre boolean, include_post boolean, school text default null,
  class text default null, section text default null, after_id bigint default 0
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pre_selected boolean := coalesce(include_pre, false);
  post_selected boolean := coalesce(include_post, false);
begin
  if public.des_export_allowed('nsmhp') is distinct from true then
    raise exception 'You do not have permission to export NSMHP data' using errcode = '42501';
  end if;
  if (class is not null and school is null) or (section is not null and class is null) then
    raise exception 'Select school, then class, then section';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(page) - 'sort_id' order by page.sort_id)
    from (
      select r.sort_id, r.sort_id::text as cursor, r.serial_no, r.route, r.wave,
        r.deo_name, r.created_at, r.record_data, r.numeric_data
      from des_private.nsmhp_verified_export r
      cross join lateral des_private.nsmhp_export_group(r.record_data || r.numeric_data, r.wave) m
      where r.sort_id > coalesce(after_id, 0)
        and ((not pre_selected and not post_selected)
          or (pre_selected and r.wave = 't0') or (post_selected and r.wave = 't1'))
        and (school is null or m.school_key = school)
        and (class is null or m.class_key = class)
        and (section is null or m.section_key = section)
      order by r.sort_id
      limit 500
    ) page
  ), '[]'::jsonb);
end
$$;

revoke all on function public.des_nsmhp_export_options(),
  public.des_nsmhp_export_rows(boolean,boolean,text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.des_nsmhp_export_options(),
  public.des_nsmhp_export_rows(boolean,boolean,text,text,text,bigint) to anon;
notify pgrst, 'reload schema';
commit;
