begin;

create or replace function des_private.set_admin_password(new_password text)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
begin
  if new_password is null or new_password !~ '[^[:space:]]' or lower(btrim(new_password)) in ('gihd', 'qc@gihd', 'admin@gihd') then
    raise exception 'Choose a nonblank password different from the shared portal passwords';
  end if;
  if octet_length(new_password) > 72 then
    raise exception 'Use a password of at most 72 bytes';
  end if;
  update public.users set password_hash = crypt(new_password, gen_salt('bf', 12))
  where name = 'Arsalan' and role = 'Admin';
  delete from des_private.sessions s using public.users u
  where s.user_id = u.id and u.name = 'Arsalan' and u.role = 'Admin';
end
$$;

create or replace function public.des_set_initial_password(new_password text)
returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  account public.users := des_private.current_user_row();
begin
  if account.id is null or not account.must_change_password then
    raise exception 'No initial password change is pending' using errcode = '42501';
  end if;
  if new_password is null or new_password !~ '[^[:space:]]' or lower(btrim(new_password)) = 'gihd' then
    raise exception 'Choose a nonblank password different from the initial password';
  end if;
  if octet_length(new_password) > 72 then
    raise exception 'Use a password of at most 72 bytes';
  end if;
  update public.users set password_hash = crypt(new_password, gen_salt('bf', 12)), must_change_password = false
  where id = account.id and active and must_change_password;
  if not found then raise exception 'No initial password change is pending' using errcode = '42501'; end if;
  delete from des_private.sessions
  where user_id = account.id and token_hash <> digest(des_private.request_token(), 'sha256');
end
$$;

revoke all on function des_private.set_admin_password(text) from public, anon, authenticated;
revoke all on function public.des_set_initial_password(text) from public, anon, authenticated;
grant execute on function public.des_set_initial_password(text) to anon;

notify pgrst, 'reload schema';

commit;
