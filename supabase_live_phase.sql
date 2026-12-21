begin;

create table if not exists des_private.portal_phase (
  singleton boolean primary key default true check (singleton),
  phase text not null default 'testing' check (phase in ('testing', 'live')),
  activated_at timestamptz,
  activated_by uuid references public.users(id)
);
revoke all on des_private.portal_phase from public, anon, authenticated;
insert into des_private.portal_phase (singleton, phase) values (true, 'testing')
on conflict (singleton) do nothing;

create or replace function public.des_portal_phase()
returns text language sql stable security definer
set search_path = '' as $$
  select phase from des_private.portal_phase where singleton
$$;

create or replace function public.des_admin_phase_status()
returns jsonb language plpgsql stable security definer
set search_path = public, extensions, pg_temp as $$
declare
  state text;
  remaining bigint;
begin
  perform des_private.require_admin();
  select phase into state from des_private.portal_phase where singleton;
  select
    (select count(*) from public.records) +
    (select count(*) from public.nsmhp_records) +
    (select count(*) from public.qc_corrections) +
    (select count(*) from public.nsmhp_corrections) +
    (select count(*) from public.deo_errors) +
    (select count(*) from public.nsmhp_deo_errors)
  into remaining;
  return jsonb_build_object('phase', state, 'remaining', remaining);
end
$$;

create or replace function public.des_admin_go_live()
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  account public.users := des_private.current_user_row();
begin
  perform des_private.require_admin();
  lock table public.records, public.nsmhp_records, public.qc_corrections,
    public.nsmhp_corrections, public.deo_errors, public.nsmhp_deo_errors
    in share row exclusive mode;
  if exists (select 1 from public.records) or exists (select 1 from public.nsmhp_records)
     or exists (select 1 from public.qc_corrections) or exists (select 1 from public.nsmhp_corrections)
     or exists (select 1 from public.deo_errors) or exists (select 1 from public.nsmhp_deo_errors) then
    raise exception 'Clear test entries and QC artifacts before switching to Live';
  end if;
  update des_private.portal_phase
  set phase = 'live', activated_at = now(), activated_by = account.id
  where singleton and phase = 'testing';
  if not found then raise exception 'The portal is already Live' using errcode = '23505'; end if;
end
$$;

revoke all on function public.des_portal_phase(), public.des_admin_phase_status(),
  public.des_admin_go_live() from public, anon, authenticated;
grant execute on function public.des_portal_phase(), public.des_admin_phase_status(),
  public.des_admin_go_live() to anon;

notify pgrst, 'reload schema';
commit;
