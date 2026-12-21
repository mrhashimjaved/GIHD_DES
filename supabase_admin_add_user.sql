begin;

alter table public.users
  add column if not exists must_change_password boolean not null default false;

drop function if exists public.des_admin_add(text,text,text[],text);
create or replace function public.des_admin_add(new_name text, new_role text, new_projects text[])
returns table (id uuid, name text, role text, projects text[], active boolean)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  clean_name text := btrim(new_name);
begin
  perform des_private.require_admin();
  if clean_name is null or length(clean_name) not between 1 and 100 then
    raise exception 'Enter a name between 1 and 100 characters';
  end if;
  if new_role is null or new_role not in ('DEO', 'QC')
     or new_projects is null or not (new_projects <@ array['gihd', 'nsmhp']) then
    raise exception 'Choose a valid role and project assignment';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(lower(clean_name), 0));
  if exists (select 1 from public.users u where lower(u.name) = lower(clean_name)) then
    raise exception 'An account with this name already exists. Restore it if it was removed';
  end if;

  return query
  insert into public.users as u (name, role, projects, password_hash, must_change_password)
  values (clean_name, new_role, new_projects, crypt('gihd', gen_salt('bf', 12)), true)
  returning u.id, u.name, u.role, u.projects, u.active;
end
$$;

drop function if exists public.des_session();
create function public.des_session()
returns table (id uuid, name text, role text, projects text[], must_change_password boolean)
language sql stable security definer set search_path = '' as $$
  select u.id, u.name, u.role, u.projects, u.must_change_password
  from des_private.current_user_row() u where u.id is not null
$$;

create or replace function des_private.can_access(project text, roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(project = any(u.projects) and u.role = any(roles) and not u.must_change_password, false)
  from des_private.current_user_row() u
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

create or replace function public.des_entry_progress()
returns table (
  project text, stream_a bigint, stream_b bigint,
  paired bigint, missing_a bigint, missing_b bigint, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if des_private.can_access('gihd', array['QC', 'Admin']) then
    return query
      select 'gihd'::text, count(*) filter (where a), count(*) filter (where b),
        count(*) filter (where a and b), count(*) filter (where not a),
        count(*) filter (where not b), count(*)
      from (
        select bool_or(stream = 'A') as a, bool_or(stream = 'B') as b
        from public.records group by serial_no
      ) grouped;
  end if;
  if des_private.can_access('nsmhp', array['QC', 'Admin']) then
    return query
      select 'nsmhp'::text, count(*) filter (where a), count(*) filter (where b),
        count(*) filter (where a and b), count(*) filter (where not a),
        count(*) filter (where not b), count(*)
      from (
        select bool_or(stream = 'A') as a, bool_or(stream = 'B') as b
        from public.nsmhp_records group by serial_no, route, wave
      ) grouped;
  end if;
end
$$;

revoke all on function public.des_admin_add(text,text,text[]), public.des_session(),
  public.des_set_initial_password(text), public.des_entry_progress() from public, anon, authenticated;
grant execute on function public.des_admin_add(text,text,text[]), public.des_session(),
  public.des_set_initial_password(text), public.des_entry_progress() to anon;

notify pgrst, 'reload schema';

commit;
