begin;
create or replace function public.des_admin_edit_account(
  target_id uuid, revised_name text, revised_role text, revised_projects text[]
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor public.users := des_private.current_user_row();
  target public.users;
  clean_name text := btrim(revised_name);
begin
  perform des_private.require_account_admin();
  if length(coalesce(clean_name,'')) not between 1 and 100 then
    raise exception 'Enter a name between 1 and 100 characters.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(lower(clean_name),0));
  select * into target from public.users where id=target_id for update;
  if not found or target.role='Super User' or (target.role='Admin' and actor.role<>'Super User') then
    raise exception 'This account is protected.' using errcode='42501';
  end if;
  if exists (select 1 from public.users u where u.id<>target_id and
      (lower(u.name)=lower(clean_name) or u.username=lower(clean_name))) then
    raise exception 'That name is already used by another account.';
  end if;
  if actor.role='Super User' then
    perform public.des_super_user_update(target_id,revised_role,revised_projects,target.active);
  else
    perform public.des_admin_update(target_id,revised_role,revised_projects,target.active);
  end if;
  update public.users set name=clean_name where id=target_id;
end
$$;
revoke all on function public.des_admin_edit_account(uuid,text,text,text[]) from public, anon, authenticated;
grant execute on function public.des_admin_edit_account(uuid,text,text,text[]) to anon;
notify pgrst, 'reload schema';
commit;
