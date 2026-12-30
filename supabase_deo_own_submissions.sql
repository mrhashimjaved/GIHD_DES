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

alter policy project_read on public.records using (
  (select des_private.can_access('gihd', array['QC', 'Admin']))
  or (
    (select des_private.can_access('gihd', array['DEO']))
    and deo_id = (select (des_private.current_user_row()).id)
  )
);
alter policy project_read on public.nsmhp_records using (
  (select des_private.can_access('nsmhp', array['QC', 'Admin']))
  or (
    (select des_private.can_access('nsmhp', array['DEO']))
    and deo_id = (select (des_private.current_user_row()).id)
  )
);

alter policy entry_insert on public.records with check (
  (select des_private.can_access('gihd', array['DEO']))
  and deo_id = (select (des_private.current_user_row()).id)
  and deo_name = (select (des_private.current_user_row()).name)
);
alter policy entry_insert on public.nsmhp_records with check (
  (select des_private.can_access('nsmhp', array['DEO']))
  and deo_id = (select (des_private.current_user_row()).id)
  and deo_name = (select (des_private.current_user_row()).name)
);

alter policy entry_update on public.records using (
  (select des_private.can_access('gihd', array['DEO']))
  and deo_id = (select (des_private.current_user_row()).id)
) with check (
  (select des_private.can_access('gihd', array['DEO']))
  and deo_id = (select (des_private.current_user_row()).id)
  and deo_name = (select (des_private.current_user_row()).name)
);

commit;
