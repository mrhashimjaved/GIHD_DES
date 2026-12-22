begin;

create or replace function public.des_project_deos(project text)
returns table (id uuid, name text)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp as $$
begin
  if project not in ('gihd', 'nsmhp')
     or not des_private.can_access(project, array['QC', 'Admin']) then
    raise exception 'QC or Admin project access required' using errcode = '42501';
  end if;
  return query
    select u.id, u.name from public.users u
    where u.active and u.role = 'DEO' and project = any(u.projects)
    order by u.name, u.id;
end
$$;

revoke all on function public.des_project_deos(text) from public, anon, authenticated;
grant execute on function public.des_project_deos(text) to anon;
notify pgrst, 'reload schema';

commit;
