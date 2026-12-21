begin;

create or replace function public.des_change_password(current_password text, new_password text)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  account public.users := des_private.current_user_row();
  valid_current boolean;
begin
  if account.id is null or account.must_change_password then
    raise exception 'Sign in and complete the initial password change first' using errcode = '42501';
  end if;
  valid_current := coalesce(case
    when account.password_hash like '$2a$%' then
      octet_length(current_password) <= 72 and crypt(current_password, account.password_hash) = account.password_hash
    when account.role = 'Admin' then false
    when account.password_hash ~ '^[0-9a-f]{64}$' then
      encode(digest(current_password, 'sha256'), 'hex') = account.password_hash
    else account.password_hash = current_password
  end, false);
  if not valid_current then
    raise exception 'Current password is incorrect' using errcode = '42501';
  end if;
  if new_password is null or new_password !~ '[^[:space:]]' or lower(btrim(new_password)) = 'gihd'
      or octet_length(new_password) > 72 or new_password = current_password then
    raise exception 'Choose a new password different from your current password and gihd (up to 72 bytes)';
  end if;
  update public.users set password_hash = crypt(new_password, gen_salt('bf', 12))
  where id = account.id and active and password_hash = account.password_hash;
  if not found then raise exception 'Password changed elsewhere; sign in again' using errcode = '42501'; end if;
  delete from des_private.sessions where user_id = account.id;
end
$$;

revoke all on function public.des_change_password(text,text) from public, anon, authenticated;
grant execute on function public.des_change_password(text,text) to anon;
notify pgrst, 'reload schema';

commit;
