-- Apply after publishing the insert-only Usual Imp. form.
begin;
set local lock_timeout = '3s';

drop policy if exists entry_update on public.records;
revoke update on table public.records, public.nsmhp_records from anon, authenticated;

commit;
