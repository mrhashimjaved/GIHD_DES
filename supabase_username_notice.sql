-- Run after supabase_account_onboarding.sql.
begin;

-- The initial default applies to existing accounts. Accounts created afterward
-- receive their username during setup and do not need the transition notice.
alter table public.users add column if not exists username_notice_pending boolean not null default true;
alter table public.users alter column username_notice_pending set default false;

create or replace function public.des_username_notice(acknowledge boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare account public.users := des_private.current_user_row();
begin
  if account.id is null or account.must_change_password or account.setup_pending then
    raise exception 'Sign in and complete password setup first.' using errcode='42501';
  end if;
  if acknowledge is true then
    update public.users set username_notice_pending=false
      where id=account.id and active and username_notice_pending;
  end if;
  return jsonb_build_object('username', account.username,
    'pending', account.username_notice_pending and (acknowledge is distinct from true));
end
$$;
revoke all on function public.des_username_notice(boolean) from public, anon, authenticated;
grant execute on function public.des_username_notice(boolean) to anon;
notify pgrst, 'reload schema';
commit;
