-- Deploy before switching the browser forms to this lookup.
begin;

create or replace function public.des_stream_a_exists(
  selected_project text, case_serial text, selected_route text default null,
  selected_wave text default null
) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if selected_project is null or selected_project not in ('gihd', 'nsmhp')
    or not coalesce(des_private.can_access(selected_project, array['DEO']), false) then
    raise exception 'DEO project access required' using errcode = '42501';
  end if;

  if selected_project = 'gihd' then
    return exists (select 1 from public.records r
      where r.serial_no = case_serial and r.stream = 'A');
  end if;

  return exists (select 1 from public.nsmhp_records r
    where r.serial_no = case_serial and r.route = selected_route
      and r.wave = selected_wave and r.stream = 'A');
end
$$;

revoke all on function public.des_stream_a_exists(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.des_stream_a_exists(text, text, text, text) to anon;
notify pgrst, 'reload schema';
commit;
