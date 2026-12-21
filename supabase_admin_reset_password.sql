begin;

create or replace function public.des_admin_reset_password(user_id uuid)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
begin
  perform des_private.require_admin();
  update public.users
  set password_hash = crypt('gihd', gen_salt('bf', 12)),
      must_change_password = true
  where id = user_id and role in ('DEO', 'QC');
  if not found then
    raise exception 'Only DEO and QC passwords can be reset here' using errcode = '42501';
  end if;
  delete from des_private.sessions where des_private.sessions.user_id = des_admin_reset_password.user_id;
end
$$;

revoke all on function public.des_admin_reset_password(uuid) from public, anon, authenticated;
grant execute on function public.des_admin_reset_password(uuid) to anon;
notify pgrst, 'reload schema';

commit;
