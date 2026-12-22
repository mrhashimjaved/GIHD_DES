-- Apply after supabase_admin_add_user.sql.
begin;

create or replace function public.des_entry_progress_by_wave()
returns table (
  project text, assessment_wave text, stream_a bigint, stream_b bigint,
  paired bigint, missing_a bigint, missing_b bigint, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if des_private.can_access('gihd', array['QC', 'Admin']) then
    return query
      select 'gihd'::text, null::text,
        count(*) filter (where records.has_a),
        count(*) filter (where records.has_b),
        count(*) filter (where records.has_a and records.has_b),
        count(*) filter (where not records.has_a),
        count(*) filter (where not records.has_b),
        count(*)
      from (
        select bool_or(r.stream = 'A') as has_a, bool_or(r.stream = 'B') as has_b
        from public.records r
        group by r.serial_no
      ) records;
  end if;

  if des_private.can_access('nsmhp', array['QC', 'Admin']) then
    return query
      select 'nsmhp'::text, waves.label,
        count(*) filter (where records.has_a),
        count(*) filter (where records.has_b),
        count(*) filter (where records.has_a and records.has_b),
        count(*) filter (where not records.has_a),
        count(*) filter (where not records.has_b),
        count(records.wave)
      from (values ('t0', 'Pre'), ('t1', 'Post')) waves(code, label)
      left join (
        select r.wave, bool_or(r.stream = 'A') as has_a, bool_or(r.stream = 'B') as has_b
        from public.nsmhp_records r
        group by r.serial_no, r.route, r.wave
      ) records on records.wave = waves.code
      group by waves.label
      order by case waves.label when 'Pre' then 0 else 1 end;
  end if;
end
$$;

revoke all on function public.des_entry_progress_by_wave() from public, anon, authenticated;
grant execute on function public.des_entry_progress_by_wave() to anon;
notify pgrst, 'reload schema';

commit;
