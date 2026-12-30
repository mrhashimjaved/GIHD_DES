-- Apply after the Stream A lookup and updated forms have been deployed.
begin;
set local lock_timeout = '3s';

do $$
begin
  if to_regprocedure('public.des_stream_a_exists(text,text,text,text)') is null then
    raise exception 'Deploy the Stream A lookup before restricting submission access.';
  end if;
  if 2 <> (
    select count(*) from pg_catalog.pg_trigger
    where tgrelid in ('public.records'::regclass, 'public.nsmhp_records'::regclass)
      and tgname = 'require_stream_a' and not tgisinternal and tgenabled in ('O', 'A')
  ) then
    raise exception 'Both Stream A integrity triggers must be installed and enabled.';
  end if;
end
$$;

-- The API role may evaluate this limited identity helper from RLS.
-- The full account-row function stays private.
create or replace function des_private.current_deo_identity()
returns table (id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select account.id, account.name
  from des_private.current_user_row() account
  where account.role = 'DEO' and not account.must_change_password
$$;

revoke all on function des_private.current_deo_identity() from public, anon, authenticated;
grant execute on function des_private.current_deo_identity() to anon;

alter policy project_read on public.records using (
  (select des_private.can_access('gihd', array['QC', 'Admin']))
  or (
    (select des_private.can_access('gihd', array['DEO']))
    and deo_id = (select id from des_private.current_deo_identity())
  )
);
alter policy project_read on public.nsmhp_records using (
  (select des_private.can_access('nsmhp', array['QC', 'Admin']))
  or (
    (select des_private.can_access('nsmhp', array['DEO']))
    and deo_id = (select id from des_private.current_deo_identity())
  )
);

alter policy entry_insert on public.records with check (
  (select des_private.can_access('gihd', array['DEO']))
  and deo_id = (select id from des_private.current_deo_identity())
  and deo_name = (select name from des_private.current_deo_identity())
);
alter policy entry_insert on public.nsmhp_records with check (
  (select des_private.can_access('nsmhp', array['DEO']))
  and deo_id = (select id from des_private.current_deo_identity())
  and deo_name = (select name from des_private.current_deo_identity())
);

-- Older deployments may still allow own-row updates until insert-only cutover.
do $$
begin
  if exists (select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'records' and policyname = 'entry_update') then
    alter policy entry_update on public.records using (
      (select des_private.can_access('gihd', array['DEO']))
      and deo_id = (select id from des_private.current_deo_identity())
    ) with check (
      (select des_private.can_access('gihd', array['DEO']))
      and deo_id = (select id from des_private.current_deo_identity())
      and deo_name = (select name from des_private.current_deo_identity())
    );
  end if;
end
$$;

commit;
