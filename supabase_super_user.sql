begin;

alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check
  check (role in ('DEO', 'QC', 'Admin', 'Super User'));

do $$
declare
  matching_count integer;
  existing_role text;
begin
  select count(*) into matching_count from public.users where lower(name) = 'hashim';
  if matching_count > 1 then
    raise exception 'Multiple Hashim accounts exist; resolve them before enabling Super User';
  end if;
  if matching_count = 1 then
    select role into existing_role from public.users where lower(name) = 'hashim';
    if existing_role <> 'Super User' then
      update public.users
      set role = 'Super User', active = true, projects = array['gihd', 'nsmhp'],
          password_hash = 'super-user-setup-required', must_change_password = false
      where lower(name) = 'hashim';
    end if;
  else
    insert into public.users (name, role, projects, active, password_hash, must_change_password)
    values ('Hashim', 'Super User', array['gihd', 'nsmhp'], true,
            'super-user-setup-required', false);
  end if;
  delete from des_private.sessions s using public.users u
  where s.user_id = u.id and u.role = 'Super User';
end
$$;

create or replace function des_private.set_super_user_password(new_password text)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
begin
  if new_password is null or new_password !~ '[^[:space:]]'
      or lower(btrim(new_password)) in ('gihd', 'qc@gihd', 'admin@gihd')
      or octet_length(new_password) > 72 then
    raise exception 'Choose a unique nonblank password of at most 72 bytes';
  end if;
  update public.users set password_hash = crypt(new_password, gen_salt('bf', 12))
  where lower(name) = 'hashim' and role = 'Super User' and active;
  if not found then raise exception 'Active Hashim Super User account not found'; end if;
  delete from des_private.sessions s using public.users u
  where s.user_id = u.id and lower(u.name) = 'hashim' and u.role = 'Super User';
end
$$;
revoke all on function des_private.set_super_user_password(text) from public, anon, authenticated;

create or replace function des_private.require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (des_private.current_user_row()).role is distinct from 'Admin'
     and (des_private.current_user_row()).role is distinct from 'Super User' then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
end
$$;

create or replace function des_private.can_access(project text, roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(project = any(u.projects) and not u.must_change_password
    and (u.role = any(roles) or (u.role = 'Super User' and 'Admin' = any(roles))), false)
  from des_private.current_user_row() u
$$;

create or replace function public.des_login(login_name text, login_password text)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  account public.users;
  token text;
begin
  select * into account from public.users
  where lower(name) = lower(btrim(login_name)) and active
  order by (name = btrim(login_name)) desc, id limit 1 for share;
  if account.id is null or login_password is null or login_password = '' or not coalesce(
    case
      when account.password_hash like '$2a$%' then
        octet_length(login_password) <= 72 and crypt(login_password, account.password_hash) = account.password_hash
      when account.role in ('Admin', 'Super User') then false
      when account.password_hash ~ '^[0-9a-f]{64}$' then
        encode(digest(login_password, 'sha256'), 'hex') = account.password_hash
      else account.password_hash = login_password
    end, false
  ) then
    raise exception 'Invalid name or password';
  end if;
  token := encode(gen_random_bytes(32), 'hex');
  delete from des_private.sessions where expires_at <= now();
  insert into des_private.sessions values (digest(token, 'sha256'), account.id, now() + interval '8 hours');
  return jsonb_build_object('token', token);
end
$$;

create or replace function public.des_super_user_update(
  user_id uuid, new_role text, new_projects text[], enabled boolean)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  target public.users;
begin
  if (des_private.current_user_row()).role is distinct from 'Super User' then
    raise exception 'Super User access required' using errcode = '42501';
  end if;
  if new_role is null or new_role not in ('DEO', 'QC', 'Admin') or enabled is null
     or new_projects is null or not (new_projects <@ array['gihd', 'nsmhp']) then
    raise exception 'Invalid role, account status, or project assignment';
  end if;
  select * into target from public.users where id = user_id for update;
  if target.id is null or target.role = 'Super User' then
    raise exception 'This account cannot be changed' using errcode = '42501';
  end if;
  if new_role = 'Admin' and target.role <> 'Admin' then
    if target.must_change_password or target.password_hash not like '$2a$%' then
      raise exception 'The user must set a personal password before becoming Admin';
    end if;
    if crypt('gihd', target.password_hash) = target.password_hash then
      raise exception 'The user must set a personal password before becoming Admin';
    end if;
  end if;
  update public.users set role = new_role, projects = new_projects, active = enabled
  where id = target.id;
  delete from des_private.sessions where des_private.sessions.user_id = target.id;
end
$$;

create or replace function public.des_export_allowed(project text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    project in ('gihd', 'nsmhp') and project = any(u.projects)
    and not u.must_change_password
    and (u.role in ('Admin', 'Super User') or (u.role = 'QC' and u.can_export)),
    false)
  from des_private.current_user_row() u
$$;

revoke all on function public.des_super_user_update(uuid,text,text[],boolean)
  from public, anon, authenticated;
grant execute on function public.des_super_user_update(uuid,text,text[],boolean) to anon;
notify pgrst, 'reload schema';
commit;
