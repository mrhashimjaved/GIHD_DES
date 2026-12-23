-- Apply after the portal access and project schema migrations.
begin;

create or replace function public.des_qc_readiness_rows(selected_project text)
returns table (
  row_id bigint, serial_no text, route text, wave text, stream text, deo_id uuid,
  school_id text, school_name text, class_name text, section text, class_section text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if selected_project not in ('gihd', 'nsmhp')
    or not coalesce(des_private.can_access(selected_project, array['QC', 'Admin']), false) then
    raise exception 'QC or Admin project access required' using errcode = '42501';
  end if;
  return query
    with entries as (
      select r.id::bigint as row_id, r.serial_no, ''::text as route, ''::text as wave, r.stream,
        r.deo_id, r.record_data as data, ''::text as prefix
      from public.records r where selected_project = 'gihd'
      union all
      select r.id::bigint, r.serial_no, r.route, r.wave, r.stream, r.deo_id, r.record_data, r.wave || '_'
      from public.nsmhp_records r where selected_project = 'nsmhp'
    )
    select e.row_id, e.serial_no, e.route, e.wave, e.stream, e.deo_id,
      coalesce(nullif(e.data->>(e.prefix || 'School_ID'), ''), e.data->>'School_ID'),
      coalesce(nullif(e.data->>(e.prefix || 'School_Name'), ''), e.data->>'School_Name'),
      coalesce(nullif(e.data->>(e.prefix || 'Class_Num'), ''), e.data->>'Class_Num'),
      coalesce(nullif(e.data->>(e.prefix || 'Section'), ''), e.data->>'Section'),
      coalesce(nullif(e.data->>(e.prefix || 'Class_Section'), ''), e.data->>'Class_Section')
    from entries e order by e.row_id;
end
$$;

revoke all on function public.des_qc_readiness_rows(text) from public, anon, authenticated;
grant execute on function public.des_qc_readiness_rows(text) to anon;
notify pgrst, 'reload schema';
commit;
