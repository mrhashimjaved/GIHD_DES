-- Apply after supabase_data_export.sql and supabase_super_user.sql.
begin;

create or replace function public.des_admin_users()
returns table (id uuid, name text, role text, projects text[], active boolean, can_export boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  viewer_role text := (des_private.current_user_row()).role;
begin
  perform des_private.require_admin();
  return query select u.id, u.name, u.role, u.projects, u.active, u.can_export
    from public.users u
    where u.role <> 'Super User' or viewer_role = 'Super User'
    order by u.name, u.id;
end
$$;

notify pgrst, 'reload schema';
commit;
