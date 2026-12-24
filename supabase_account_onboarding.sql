-- Apply once after the existing portal, Super User and account administration migrations.
-- This replaces the standalone DEO password recovery migration.
begin;

alter table public.users add column if not exists username text;
alter table public.users add column if not exists setup_pending boolean not null default false;
create unique index if not exists users_username_unique on public.users(username);

create or replace function des_private.username_base(display_name text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(btrim(left(regexp_replace(lower(btrim(coalesce(display_name,''))),
    '[^a-z0-9]+', '.', 'g'), 48), '.'), ''), 'user')
$$;

create or replace function des_private.allocate_username(display_name text, exclude_user uuid default null)
returns text language plpgsql volatile set search_path = '' as $$
declare
  base text := des_private.username_base(display_name);
  candidate text := base;
  suffix integer := 1;
begin
  perform pg_advisory_xact_lock(147703, 1);
  while exists (
    select 1 from public.users u
    where u.id is distinct from exclude_user and (u.username = candidate
      or lower(btrim(u.name)) = candidate)
  ) loop
    suffix := suffix + 1;
    candidate := base || suffix::text;
  end loop;
  return candidate;
end
$$;

do $$
declare account record;
begin
  perform pg_advisory_xact_lock(147703, 1);
  for account in select id,name from public.users where username is null order by lower(name), id loop
    update public.users set username=des_private.allocate_username(account.name, account.id) where id=account.id;
  end loop;
end
$$;

create or replace function des_private.assign_username()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.username is null then new.username := des_private.allocate_username(new.name, new.id); end if;
  return new;
end
$$;
drop trigger if exists assign_username on public.users;
create trigger assign_username before insert on public.users
for each row execute function des_private.assign_username();
alter table public.users alter column username set not null;

create or replace function des_private.require_account_admin()
returns void language plpgsql stable set search_path = '' as $$
declare actor public.users := des_private.current_user_row();
begin
  if actor.id is null or actor.role not in ('Admin','Super User') or actor.must_change_password then
    raise exception 'Admin access required' using errcode='42501';
  end if;
end
$$;

create table if not exists des_private.account_setup_links (
  user_id uuid primary key references public.users(id),
  token_hash bytea unique not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  issued_by uuid not null references public.users(id),
  used_at timestamptz,
  revoked_at timestamptz
);
alter table des_private.account_setup_links enable row level security;
revoke all on des_private.account_setup_links from public, anon, authenticated;

create or replace function public.des_admin_preview_username(new_name text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform des_private.require_account_admin();
  if length(btrim(coalesce(new_name,''))) not between 1 and 100 then
    raise exception 'Enter a name between 1 and 100 characters.';
  end if;
  return des_private.allocate_username(btrim(new_name));
end
$$;

create or replace function public.des_admin_account_usernames()
returns table (id uuid, username text, setup_pending boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform des_private.require_account_admin();
  return query select u.id, u.username, u.setup_pending from public.users u
    where u.role <> 'Super User' or (des_private.current_user_row()).role = 'Super User';
end
$$;

create or replace function des_private.issue_setup_link(target_id uuid)
returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  account public.users;
  secret text := encode(gen_random_bytes(32),'hex');
  deadline timestamptz := now() + interval '48 hours';
begin
  select * into account from public.users where id=target_id and active and setup_pending
    and role in ('DEO','QC') for update;
  if not found then raise exception 'Only an active account awaiting setup can receive a setup link.'; end if;
  insert into des_private.account_setup_links(user_id,token_hash,expires_at,issued_by)
  values(account.id,digest(secret,'sha256'),deadline,(des_private.current_user_row()).id)
  on conflict(user_id) do update set token_hash=excluded.token_hash, issued_at=now(),
    expires_at=excluded.expires_at, issued_by=excluded.issued_by, used_at=null, revoked_at=null;
  return jsonb_build_object('id',account.id,'name',account.name,'username',account.username,
    'role',account.role,'projects',account.projects,'active',account.active,
    'setup_pending',account.setup_pending,'token',secret,'expires_at',deadline);
end
$$;

create or replace function public.des_admin_add_invited_user(new_name text,new_role text,new_projects text[])
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare clean_name text := btrim(new_name); target_id uuid;
begin
  perform des_private.require_account_admin();
  if length(coalesce(clean_name,'')) not between 1 and 100 then raise exception 'Enter a name between 1 and 100 characters.'; end if;
  if new_role is null or new_role not in ('DEO','QC') or new_projects is null or
    not (new_projects <@ array['gihd','nsmhp']) then raise exception 'Choose a valid role and project assignment.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(lower(clean_name),0));
  if exists(select 1 from public.users where lower(name)=lower(clean_name)) then
    raise exception 'An account with this name already exists. Restore it if it was archived.';
  end if;
  insert into public.users(name,role,projects,password_hash,must_change_password,setup_pending)
  values(clean_name,new_role,new_projects,crypt(encode(gen_random_bytes(32),'hex'),gen_salt('bf',12)),true,true)
  returning id into target_id;
  return des_private.issue_setup_link(target_id);
end
$$;

create or replace function public.des_admin_reissue_setup_link(target_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform des_private.require_account_admin();
  return des_private.issue_setup_link(target_id);
end
$$;

create or replace function public.des_admin_revoke_setup_link(target_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform des_private.require_account_admin();
  update des_private.account_setup_links set revoked_at=now()
  where user_id=target_id and used_at is null and revoked_at is null;
end
$$;

create or replace function des_private.revoke_setup_on_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.active and not new.active then
    update des_private.account_setup_links set revoked_at=now()
    where user_id=new.id and used_at is null and revoked_at is null;
  end if;
  return new;
end
$$;
drop trigger if exists revoke_setup_on_archive on public.users;
create trigger revoke_setup_on_archive after update of active on public.users
for each row execute function des_private.revoke_setup_on_archive();

create or replace function public.des_account_setup_details(setup_token text)
returns jsonb language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('name',u.name,'username',u.username,'expires_at',l.expires_at)
  from des_private.account_setup_links l join public.users u on u.id=l.user_id
  where setup_token ~ '^[a-f0-9]{64}$' and l.token_hash=digest(setup_token,'sha256')
    and l.expires_at>now() and l.used_at is null and l.revoked_at is null
    and u.active and u.setup_pending
$$;

create or replace function public.des_complete_account_setup(setup_token text,confirmed boolean,new_password text)
returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare account public.users; target_id uuid;
begin
  if confirmed is distinct from true then raise exception 'Confirm this is your account.'; end if;
  if coalesce(setup_token,'') !~ '^[a-f0-9]{64}$' then raise exception 'This setup link is unavailable.'; end if;
  if new_password is null or char_length(btrim(new_password)) < 12 or octet_length(new_password)>72 then
    raise exception 'Use at least 12 characters and at most 72 bytes.';
  end if;
  select user_id into target_id from des_private.account_setup_links where token_hash=digest(setup_token,'sha256');
  select * into account from public.users where id=target_id and active and setup_pending for update;
  if not found then raise exception 'This setup link is unavailable.'; end if;
  update des_private.account_setup_links set used_at=now() where user_id=account.id
    and token_hash=digest(setup_token,'sha256') and expires_at>now() and used_at is null and revoked_at is null;
  if not found then raise exception 'This setup link is unavailable.'; end if;
  update public.users set password_hash=crypt(new_password,gen_salt('bf',12)),
    must_change_password=false,setup_pending=false where id=account.id;
  delete from des_private.sessions where user_id=account.id;
  return account.username;
end
$$;

revoke all on function des_private.username_base(text), des_private.allocate_username(text,uuid),
  des_private.assign_username(), des_private.require_account_admin(), des_private.issue_setup_link(uuid),
  des_private.revoke_setup_on_archive() from public, anon, authenticated;
revoke all on function public.des_admin_preview_username(text), public.des_admin_account_usernames(),
  public.des_admin_add_invited_user(text,text,text[]), public.des_admin_reissue_setup_link(uuid),
  public.des_admin_revoke_setup_link(uuid), public.des_account_setup_details(text),
  public.des_complete_account_setup(text,boolean,text) from public, anon, authenticated;
grant execute on function public.des_admin_preview_username(text), public.des_admin_account_usernames(),
  public.des_admin_add_invited_user(text,text,text[]), public.des_admin_reissue_setup_link(uuid),
  public.des_admin_revoke_setup_link(uuid), public.des_account_setup_details(text),
  public.des_complete_account_setup(text,boolean,text) to anon;

create or replace function public.des_login(login_name text, login_password text)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  account public.users;
  token text;
begin
  select * into account from public.users
  where active and not setup_pending and (username = lower(btrim(login_name)) or lower(name) = lower(btrim(login_name)))
  order by (username = lower(btrim(login_name))) desc, (name = btrim(login_name)) desc, id limit 1 for share;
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

create table if not exists des_private.deo_password_reset_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id),
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','reset','dismissed')),
  resolved_at timestamptz,
  resolved_by uuid references public.users(id)
);
create unique index if not exists deo_password_one_pending
  on des_private.deo_password_reset_requests(user_id) where status='pending';
create index if not exists deo_password_recent_request
  on des_private.deo_password_reset_requests(user_id,requested_at desc);
alter table des_private.deo_password_reset_requests enable row level security;
revoke all on des_private.deo_password_reset_requests from public, anon, authenticated;

create or replace function public.des_request_deo_password_reset(login_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if length(btrim(coalesce(login_name,''))) not between 1 and 100 then return; end if;
  insert into des_private.deo_password_reset_requests(user_id)
  select u.id from public.users u
  where u.username = lower(btrim(login_name)) and u.active and not u.setup_pending and u.role='DEO'
    and not exists (
      select 1 from des_private.deo_password_reset_requests r where r.user_id=u.id
      and r.requested_at > now() - interval '15 minutes'
    )
  on conflict (user_id) where status='pending' do nothing;
end
$$;

create or replace function public.des_deo_password_reset_inbox()
returns table (id uuid, name text, requested_at timestamptz, eligible boolean)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.users := des_private.current_user_row();
begin
  if actor.id is null or actor.role not in ('Admin','Super User') or actor.must_change_password then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  return query select r.id, u.name, r.requested_at, u.active and not u.setup_pending and u.role='DEO'
  from des_private.deo_password_reset_requests r join public.users u on u.id=r.user_id
  where r.status='pending' order by r.requested_at, r.id;
end
$$;

create or replace function public.des_resolve_deo_password_reset(request_id uuid, do_reset boolean)
returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  actor public.users := des_private.current_user_row();
  request des_private.deo_password_reset_requests;
  temporary_password text;
begin
  if actor.id is null or actor.role not in ('Admin','Super User') or actor.must_change_password then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  if do_reset is null then raise exception 'Choose Reset or Dismiss.'; end if;
  select * into request from des_private.deo_password_reset_requests where id=request_id for update;
  if not found or request.status <> 'pending' then raise exception 'This request has already been handled. Refresh the inbox.'; end if;
  if do_reset then
    temporary_password := encode(gen_random_bytes(12),'hex');
    update public.users set password_hash=crypt(temporary_password,gen_salt('bf',12)), must_change_password=true
      where id=request.user_id and role='DEO' and active and not setup_pending;
    if not found then raise exception 'This account is no longer an active DEO.'; end if;
    delete from des_private.sessions where user_id=request.user_id;
  end if;
  update des_private.deo_password_reset_requests
    set status=case when do_reset then 'reset' else 'dismissed' end, resolved_at=now(), resolved_by=actor.id
    where id=request_id;
  return temporary_password;
end
$$;

revoke all on function public.des_request_deo_password_reset(text), public.des_deo_password_reset_inbox(),
  public.des_resolve_deo_password_reset(uuid,boolean) from public, anon, authenticated;
grant execute on function public.des_request_deo_password_reset(text), public.des_deo_password_reset_inbox(),
  public.des_resolve_deo_password_reset(uuid,boolean) to anon;
notify pgrst, 'reload schema';
commit;

