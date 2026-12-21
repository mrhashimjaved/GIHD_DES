begin;

create or replace function des_private.require_stream_a()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.stream <> 'B' then return new; end if;

  if tg_table_name = 'records' then
    perform 1 from public.records
    where serial_no = new.serial_no and stream = 'A'
    for key share;
    if not found then
      raise exception 'No Stream A record exists for this serial.'
        using errcode = 'P0001', detail = 'DES_STREAM_A_REQUIRED';
    end if;
  else
    perform 1 from public.nsmhp_records
    where serial_no = new.serial_no and route = new.route and wave = new.wave and stream = 'A'
    for key share;
    if not found then
      raise exception 'No Stream A record exists for this serial, route and assessment wave.'
        using errcode = 'P0001', detail = 'DES_STREAM_A_REQUIRED';
    end if;
  end if;
  return new;
end
$$;

revoke all on function des_private.require_stream_a() from public, anon, authenticated;

drop trigger if exists require_stream_a on public.records;
create trigger require_stream_a before insert or update on public.records
for each row execute function des_private.require_stream_a();

drop trigger if exists require_stream_a on public.nsmhp_records;
create trigger require_stream_a before insert or update on public.nsmhp_records
for each row execute function des_private.require_stream_a();

commit;
