-- Apply after supabase_case_file_assignments.sql.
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
  assignments bigint;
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
  select count(*) into assignments from public.des_case_files;
  return jsonb_build_object('phase', state, 'remaining', remaining, 'assignments', assignments,
    'clears_test_data', true);
end
$$;

drop function if exists public.des_admin_go_live();
create or replace function public.des_admin_go_live(confirm_cleanup boolean)
returns void language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare
  account public.users := des_private.current_user_row();
begin
  perform des_private.require_admin();
  if confirm_cleanup is distinct from true then
    raise exception 'Confirm permanent removal of test data and case-file assignments' using errcode = '22023';
  end if;

  -- Claim the one-time transition before clearing tables, so a retry can never clear live data.
  update des_private.portal_phase
  set phase = 'live', activated_at = now(), activated_by = account.id
  where singleton and phase = 'testing';
  if not found then raise exception 'The portal is already Live' using errcode = '23505'; end if;

  -- QC batches, when installed, contain references to the same test submissions.
  if to_regclass('des_private.qc_batches') is not null then
    truncate table des_private.qc_batch_cases, des_private.qc_batches continue identity restrict;
  end if;
  truncate table public.records, public.nsmhp_records,
    public.qc_corrections, public.nsmhp_corrections,
    public.deo_errors, public.nsmhp_deo_errors, public.des_case_files
    continue identity restrict;
end
$$;

revoke all on function public.des_portal_phase(), public.des_admin_phase_status(),
  public.des_admin_go_live(boolean) from public, anon, authenticated;
grant execute on function public.des_portal_phase(), public.des_admin_phase_status(),
  public.des_admin_go_live(boolean) to anon;

notify pgrst, 'reload schema';
commit;
