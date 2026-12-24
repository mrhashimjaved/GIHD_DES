-- Apply after supabase_nsmhp_verified_export.sql.
begin;
create or replace view des_private.nsmhp_school_export as
select r.*, m.school_key, raw.school_label, m.class_key, m.section_key,
  m.school_gender,
  case when r.route = 'ease' then 'ease' else 'mmf' end as programme
from des_private.nsmhp_verified_export r
cross join lateral des_private.nsmhp_export_group(r.record_data || r.numeric_data, r.wave) raw
cross join lateral (
  select des_private.clean_export_field(coalesce(
    (r.record_data || r.numeric_data)->>(r.wave || '_School_ID'),
    (r.record_data || r.numeric_data)->>'School_ID')) as value
) school_code
cross join lateral (
  select coalesce(raw.school_key, '(not recorded)') as school_key,
    case when school_code.value ~* '^[bg]' then lower(left(school_code.value, 1))
      when raw.school_key ~ '^[bg][0-9]+$' then left(raw.school_key, 1) else '' end as school_gender,
    case regexp_replace(raw.class_key, '^class[[:space:]]*', '')
      when 'vi' then '6' when 'vii' then '7' when 'viii' then '8'
      else regexp_replace(raw.class_key, '^class[[:space:]]*', '') end as class_key,
    case when raw.section_key in ('one section only', 'only one section', 'no section') then '(not recorded)'
      else coalesce(nullif(regexp_replace(raw.section_key, '^section[[:space:]]*', ''), ''), '(not recorded)') end as section_key
) m
where (r.route in ('mmf_boys', 'mmf_girls') and m.class_key in ('6', '7'))
   or (r.route = 'ease' and m.class_key = '8');
revoke all on des_private.nsmhp_school_export from public, anon, authenticated;

create or replace function public.des_nsmhp_school_export_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if public.des_export_allowed('nsmhp') is distinct from true then
    raise exception 'You do not have permission to export NSMHP data' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(groups)) from (
      select programme, wave, school_key, max(school_label) as school_label,
        school_gender, class_key, section_key, count(*) as case_count
      from des_private.nsmhp_school_export
      group by programme, wave, school_key, school_gender, class_key, section_key
    ) groups
  ), '[]'::jsonb);
end
$$;

create or replace function public.des_nsmhp_school_export_rows(
  selected_programme text, selected_gender text, include_pre boolean, include_post boolean,
  school text, class text, section text, after_id bigint
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pre_selected boolean := coalesce(include_pre, false);
  post_selected boolean := coalesce(include_post, false);
begin
  if public.des_export_allowed('nsmhp') is distinct from true then
    raise exception 'You do not have permission to export NSMHP data' using errcode = '42501';
  end if;
  if selected_programme is null or selected_programme not in ('mmf', 'ease')
    or (selected_gender is not null and (selected_programme <> 'mmf' or selected_gender not in ('b', 'g')))
    or (class is not null and school is null) or (section is not null and class is null) then
    raise exception 'Invalid NSMHP export filters';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(page) - 'sort_id' order by page.sort_id)
    from (
      select r.sort_id, r.sort_id::text as cursor, r.serial_no, r.route, r.wave,
        r.deo_name, r.created_at, r.record_data, r.numeric_data
      from des_private.nsmhp_school_export r
      where r.sort_id > coalesce(after_id, 0) and r.programme = selected_programme
        and (selected_gender is null or r.school_gender = selected_gender)
        and ((not pre_selected and not post_selected)
          or (pre_selected and r.wave = 't0') or (post_selected and r.wave = 't1'))
        and (school is null or r.school_key = school)
        and (class is null or r.class_key = class)
        and (section is null or r.section_key = section)
      order by r.sort_id limit 500
    ) page
  ), '[]'::jsonb);
end
$$;
revoke all on function public.des_nsmhp_school_export_counts(),
  public.des_nsmhp_school_export_rows(text,text,boolean,boolean,text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.des_nsmhp_school_export_counts(),
  public.des_nsmhp_school_export_rows(text,text,boolean,boolean,text,text,text,bigint) to anon;
notify pgrst, 'reload schema';
commit;
