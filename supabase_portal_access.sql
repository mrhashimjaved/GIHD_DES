begin;

create schema if not exists des_private;
revoke all on schema des_private from public;
grant usage on schema des_private to anon;
set local search_path = public, extensions;

alter table public.users drop constraint if exists users_role_check;
alter table public.users add constraint users_role_check check (role in ('DEO', 'QC', 'Admin'));
alter table public.users
  add column if not exists active boolean not null default true,
  add column if not exists projects text[] not null default array['gihd', 'nsmhp'];

-- The existing shared QC credential must never grant Admin access.
update public.users
set role = 'Admin', password_hash = 'admin-setup-required'
where name = 'Arsalan' and role <> 'Admin';
do $$
begin
  if not exists (select 1 from public.users where name = 'Arsalan' and role = 'Admin' and active) then
    raise exception 'Resolve the existing Arsalan account before running this migration';
  end if;
end $$;

create table if not exists des_private.sessions (
  token_hash bytea primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  expires_at timestamptz not null
);

create or replace function des_private.request_token()
returns text language sql stable set search_path = '' as $$
  select nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-des-session'
$$;

create or replace function des_private.current_user_row()
returns public.users language sql stable security definer
set search_path = public, extensions, pg_temp as $$
  select u.* from des_private.sessions s join public.users u on u.id = s.user_id
  where s.token_hash = digest(des_private.request_token(), 'sha256')
    and s.expires_at > now() and u.active
$$;

create or replace function des_private.can_access(project text, roles text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(project = any(u.projects) and u.role = any(roles), false)
  from des_private.current_user_row() u
$$;

create or replace function des_private.require_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (des_private.current_user_row()).role is distinct from 'Admin' then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
end
$$;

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
      when account.role = 'Admin' then false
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

create or replace function public.des_session()
returns table (id uuid, name text, role text, projects text[])
language sql stable security definer set search_path = '' as $$
  select u.id, u.name, u.role, u.projects from des_private.current_user_row() u where u.id is not null
$$;

create or replace function public.des_logout()
returns void language sql security definer set search_path = public, extensions, pg_temp as $$
  delete from des_private.sessions where token_hash = digest(des_private.request_token(), 'sha256')
$$;

create or replace function public.des_admin_users()
returns table (id uuid, name text, role text, projects text[], active boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform des_private.require_admin();
  return query select u.id, u.name, u.role, u.projects, u.active from public.users u order by u.name, u.id;
end
$$;

create or replace function public.des_admin_update(user_id uuid, new_role text, new_projects text[], enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform des_private.require_admin();
  if new_role is null or new_role not in ('DEO', 'QC') or enabled is null
     or new_projects is null or not (new_projects <@ array['gihd', 'nsmhp']) then
    raise exception 'Invalid role, account status, or project assignment';
  end if;
  update public.users set role = new_role, projects = new_projects, active = enabled
  where id = user_id and role in ('DEO', 'QC');
  if not found then raise exception 'Account cannot be changed'; end if;
  delete from des_private.sessions where des_private.sessions.user_id = des_admin_update.user_id;
end
$$;

revoke all on all functions in schema des_private from public, anon, authenticated;
grant execute on function des_private.can_access(text, text[]) to anon;
revoke all on function public.des_login(text,text), public.des_session(), public.des_logout(),
  public.des_admin_users(), public.des_admin_update(uuid,text,text[],boolean) from public, anon, authenticated;
grant execute on function public.des_login(text,text), public.des_session(), public.des_logout(),
  public.des_admin_users(), public.des_admin_update(uuid,text,text[],boolean) to anon;

-- Replace development policies, including policies from the older fix scripts.
do $$
declare
  policy record;
  project_table record;
begin
  for policy in select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'users', 'records', 'qc_corrections', 'deo_errors',
      'nsmhp_records', 'nsmhp_corrections', 'nsmhp_deo_errors'
    )
  loop
    execute format('drop policy %I on public.%I', policy.policyname, policy.tablename);
  end loop;

  for project_table in select * from (values
    ('records', 'gihd', true), ('qc_corrections', 'gihd', false), ('deo_errors', 'gihd', false),
    ('nsmhp_records', 'nsmhp', true), ('nsmhp_corrections', 'nsmhp', false), ('nsmhp_deo_errors', 'nsmhp', false)
  ) as t(table_name, project, entry_table)
  loop
    execute format('alter table public.%I enable row level security', project_table.table_name);
    if project_table.entry_table then
      execute format('create policy project_read on public.%I for select to anon using
        (des_private.can_access(%L, array[''DEO'', ''QC'', ''Admin'']))',
        project_table.table_name, project_table.project);
      execute format('create policy entry_insert on public.%I for insert to anon with check
        (des_private.can_access(%L, array[''DEO'']))', project_table.table_name, project_table.project);
      if project_table.table_name = 'records' then
        execute 'create policy entry_update on public.records for update to anon
          using (des_private.can_access(''gihd'', array[''DEO'']))
          with check (des_private.can_access(''gihd'', array[''DEO'']))';
      end if;
    else
      execute format('create policy qc_access on public.%I for all to anon
        using (des_private.can_access(%L, array[''QC'', ''Admin'']))
        with check (des_private.can_access(%L, array[''QC'', ''Admin'']))',
        project_table.table_name, project_table.project, project_table.project);
    end if;
  end loop;
end $$;

alter table public.users enable row level security;
revoke all on public.users from public, anon, authenticated;
grant select (id, name) on public.users to anon;
create policy qc_user_names on public.users for select to anon
using (des_private.can_access('gihd', array['QC', 'Admin']));

commit;
