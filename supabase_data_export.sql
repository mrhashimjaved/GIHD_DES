-- Apply supabase_nsmhp_verified_export.sql after this migration and supabase_super_user.sql.
begin;

alter table public.users add column if not exists can_export boolean not null default false;

create or replace function des_private.clear_inapplicable_export_permission()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.role <> 'QC' or not new.active or old.role <> new.role then
    new.can_export := false;
  end if;
  return new;
end
$$;

revoke all on function des_private.clear_inapplicable_export_permission() from public, anon, authenticated;
drop trigger if exists clear_inapplicable_export_permission on public.users;
create trigger clear_inapplicable_export_permission before update of role, active, can_export on public.users
for each row execute function des_private.clear_inapplicable_export_permission();

drop function if exists public.des_admin_users();
create function public.des_admin_users()
returns table (id uuid, name text, role text, projects text[], active boolean, can_export boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform des_private.require_admin();
  return query select u.id, u.name, u.role, u.projects, u.active, u.can_export
    from public.users u
    where u.role <> 'Super User' or (des_private.current_user_row()).role = 'Super User'
    order by u.name, u.id;
end
$$;

create or replace function public.des_admin_set_qc_export(user_id uuid, permitted boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform des_private.require_admin();
  if permitted is null then raise exception 'Specify whether this account can export'; end if;
  update public.users set can_export = permitted
  where id = user_id and active and role = 'QC';
  if not found then raise exception 'Select an active QC account'; end if;
end
$$;

create or replace function public.des_export_allowed(project text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    project in ('gihd','nsmhp') and project = any(u.projects)
    and not u.must_change_password and (u.role = 'Admin' or (u.role = 'QC' and u.can_export)),
    false)
  from des_private.current_user_row() u
$$;

create or replace function des_private.require_nsmhp_export()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.des_export_allowed('nsmhp') then
    raise exception 'You do not have permission to export NSMHP data' using errcode = '42501';
  end if;
end
$$;

create or replace function des_private.clean_export_field(value text)
returns text language sql immutable set search_path = '' as $$
  select case when upper(btrim(value)) in ('', '222', '777', '888', '999', 'N/A', '--', '-') then null
    else btrim(regexp_replace(value, '[[:space:]]+', ' ', 'g')) end
$$;

create or replace function des_private.nsmhp_export_group(payload jsonb, wave text)
returns table (school_key text, school_label text, class_key text, section_key text)
language sql immutable set search_path = '' as $$
  with fields as (
    select
      des_private.clean_export_field(coalesce(payload ->> (wave || '_School_ID'), payload ->> 'School_ID')) as school_id,
      des_private.clean_export_field(coalesce(payload ->> (wave || '_School_Name'), payload ->> 'School_Name')) as school_name,
      des_private.clean_export_field(coalesce(payload ->> (wave || '_Class_Num'), payload ->> 'Class_Num')) as class,
      des_private.clean_export_field(coalesce(payload ->> (wave || '_Section'), payload ->> 'Section')) as section,
      regexp_match(des_private.clean_export_field(coalesce(payload ->> (wave || '_Class_Section'), payload ->> 'Class_Section')),
        '^(?:class[[:space:]]*)?([0-9]{1,2}|[ivx]{1,4})(?:[[:space:]/-]*(?:section[[:space:]]*)?([a-z]))?$', 'i') as combined
  )
  select lower(coalesce(school_id, school_name)),
    coalesce(school_name || ' (' || school_id || ')', school_name, school_id),
    lower(coalesce(class, combined[1])), lower(coalesce(section, combined[2]))
  from fields
$$;

create or replace function public.des_nsmhp_export_options()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform des_private.require_nsmhp_export();
  return coalesce((
    select jsonb_agg(to_jsonb(groups))
    from (
      select distinct m.*
      from public.nsmhp_records r
      cross join lateral des_private.nsmhp_export_group(r.record_data, r.wave) m
    ) groups
  ), '[]'::jsonb);
end
$$;

create or replace function public.des_nsmhp_export_rows(
  include_pre boolean, include_post boolean, school text default null,
  class text default null, section text default null, after_id bigint default 0
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform des_private.require_nsmhp_export();
  if include_pre is distinct from true or include_post is distinct from true then
    raise exception 'Select both Pre and Post before exporting';
  end if;
  if (class is not null and school is null) or (section is not null and class is null) then
    raise exception 'Select school, then class, then section';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(page) - 'sort_id' order by page.sort_id)
    from (
      select r.id as sort_id, r.id::text as cursor, r.serial_no, r.route, r.wave, r.stream,
        r.deo_name, r.created_at, r.record_data, r.numeric_data
      from public.nsmhp_records r
      cross join lateral des_private.nsmhp_export_group(r.record_data, r.wave) m
      where r.id > coalesce(after_id, 0)
        and (school is null or m.school_key = school)
        and (class is null or m.class_key = class)
        and (section is null or m.section_key = section)
      order by r.id
      limit 500
    ) page
  ), '[]'::jsonb);
end
$$;

revoke all on function des_private.require_nsmhp_export(), des_private.clean_export_field(text),
  des_private.nsmhp_export_group(jsonb,text) from public, anon, authenticated;
revoke all on function public.des_admin_users(), public.des_admin_set_qc_export(uuid,boolean),
  public.des_export_allowed(text), public.des_nsmhp_export_options(),
  public.des_nsmhp_export_rows(boolean,boolean,text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.des_admin_users(), public.des_admin_set_qc_export(uuid,boolean),
  public.des_export_allowed(text), public.des_nsmhp_export_options(),
  public.des_nsmhp_export_rows(boolean,boolean,text,text,text,bigint) to anon;

notify pgrst, 'reload schema';

commit;
