-- Apply after the NSMHP demographic comparison migration.
begin;

create or replace function public.des_qc_save_case(
  selected_project text, case_serial text, selected_route text,
  selected_wave text, decisions jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  reviewer_id uuid;
  entry_a record;
  entry_b record;
  choice jsonb;
  field text;
  source text;
  value_a text;
  value_b text;
  verified_value text;
  previous_value text;
begin
  if selected_project is null or selected_project not in ('gihd', 'nsmhp')
    or not coalesce(des_private.can_access(selected_project, array['QC', 'Admin']), false) then
    raise exception 'QC project access required' using errcode = '42501';
  end if;
  reviewer_id := (des_private.current_user_row()).id;

  if nullif(case_serial, '') is null or jsonb_typeof(decisions) is distinct from 'array' then
    raise exception 'Select a case and provide its QC decisions.' using errcode = '22023';
  end if;
  if jsonb_array_length(decisions) not between 1 and 500 or
    (select count(distinct item->>'field') from jsonb_array_elements(decisions) as choices(item))
      <> jsonb_array_length(decisions) then
    raise exception 'Provide one QC decision per field.' using errcode = '22023';
  end if;

  -- Lock the source pair in a consistent stream order. This serializes case saves
  -- and prevents source values or case keys from changing mid-save.
  if selected_project = 'nsmhp' then
    select r.id::bigint as id, r.deo_id, r.deo_name,
           des_private.nsmhp_comparison(r.record_data, r.numeric_data, r.wave) as values
      into entry_a from public.nsmhp_records r
      where r.serial_no = case_serial and r.route = selected_route
        and r.wave = selected_wave and r.stream = 'A' for update;
    select r.id::bigint as id, r.deo_id, r.deo_name,
           des_private.nsmhp_comparison(r.record_data, r.numeric_data, r.wave) as values
      into entry_b from public.nsmhp_records r
      where r.serial_no = case_serial and r.route = selected_route
        and r.wave = selected_wave and r.stream = 'B' for update;
  else
    select r.id::bigint as id, r.deo_id, r.deo_name, r.numeric_data as values into entry_a from public.records r
      where r.serial_no = case_serial and r.stream = 'A' for update;
    select r.id::bigint as id, r.deo_id, r.deo_name, r.numeric_data as values into entry_b from public.records r
      where r.serial_no = case_serial and r.stream = 'B' for update;
  end if;
  if entry_a.id is null or entry_b.id is null then
    raise exception 'Both streams must still exist. Refresh the case before saving.' using errcode = '40001';
  end if;

  for choice in select item from jsonb_array_elements(decisions) as choices(item) loop
    field := choice->>'field';
    source := choice->>'source';
    if nullif(btrim(field), '') is null or source is null or source not in ('A', 'B', 'manual') then
      raise exception 'Choose a valid resolution for every field.' using errcode = '22023';
    end if;

    value_a := case when jsonb_typeof(entry_a.values->field) = 'number'
      then trim_scale((entry_a.values->>field)::numeric)::text else entry_a.values->>field end;
    value_b := case when jsonb_typeof(entry_b.values->field) = 'number'
      then trim_scale((entry_b.values->>field)::numeric)::text else entry_b.values->>field end;
    if value_a is distinct from (choice->>'observed_a')
       or value_b is distinct from (choice->>'observed_b')
       or value_a is not distinct from value_b then
      raise exception 'The source comparison changed. Refresh the case before saving.' using errcode = '40001';
    end if;

    verified_value := case source when 'A' then value_a when 'B' then value_b
      else btrim(choice->>'manual_value') end;
    if nullif(verified_value, '') is null
       or (source = 'manual' and (verified_value is not distinct from value_a or verified_value is not distinct from value_b)) then
      raise exception 'Choose a valid verified value for each difference.' using errcode = '22023';
    end if;

    if selected_project = 'nsmhp' then
      if field in (selected_wave || '_School_ID', selected_wave || '_Section') then
        verified_value := upper(btrim(verified_value));
      end if;
      if field = selected_wave || '_School_ID'
        and des_private.nsmhp_school_display(verified_value) is null then
        raise exception 'Enter a School ID from the NSMHP school list.' using errcode = '22023';
      end if;
      if field = selected_wave || '_Class_Num'
        and not (case when selected_route = 'ease' then verified_value = '8'
                      else verified_value in ('6', '7') end) then
        raise exception 'Select a valid class for this programme.' using errcode = '22023';
      end if;

      select c.correct_value into previous_value from public.nsmhp_corrections c
      where c.serial_no = case_serial and c.route = selected_route
        and c.wave = selected_wave and c.field_name = field;
      if previous_value is distinct from (choice->>'previous_value') then
        raise exception 'Another review changed this case. Refresh it before saving.' using errcode = '40001';
      end if;

      insert into public.nsmhp_corrections
        (serial_no, route, wave, field_name, correct_value, qc_user_id)
      values (case_serial, selected_route, selected_wave, field, verified_value, reviewer_id)
      on conflict (serial_no, route, wave, field_name) do update
        set correct_value = excluded.correct_value, qc_user_id = excluded.qc_user_id, created_at = now();

      delete from public.nsmhp_deo_errors e
      where e.serial_no = case_serial and e.route = selected_route
        and e.wave = selected_wave and e.field_name = field;
      insert into public.nsmhp_deo_errors
        (serial_no, route, wave, stream, field_name, wrong_value, deo_id, deo_name)
      select case_serial, selected_route, selected_wave, wrong.stream, field,
             coalesce(wrong.value, ''), wrong.deo_id, wrong.deo_name
      from (values ('A', value_a, entry_a.deo_id, entry_a.deo_name),
                   ('B', value_b, entry_b.deo_id, entry_b.deo_name)) wrong(stream, value, deo_id, deo_name)
      where wrong.value is distinct from verified_value;
    else
      select c.correct_value into previous_value from public.qc_corrections c
      where c.serial_no = case_serial and c.field_name = field;
      if previous_value is distinct from (choice->>'previous_value') then
        raise exception 'Another review changed this case. Refresh it before saving.' using errcode = '40001';
      end if;

      insert into public.qc_corrections (serial_no, field_name, correct_value, qc_user_id)
      values (case_serial, field, verified_value, reviewer_id)
      on conflict (serial_no, field_name) do update
        set correct_value = excluded.correct_value, qc_user_id = excluded.qc_user_id, "timestamp" = now();

      delete from public.deo_errors e where e.serial_no = case_serial and e.field_name = field;
      insert into public.deo_errors (serial_no, field_name, wrong_value, deo_id)
      select case_serial, field, coalesce(wrong.value, ''), wrong.deo_id
      from (values (value_a, entry_a.deo_id), (value_b, entry_b.deo_id)) wrong(value, deo_id)
      where wrong.value is distinct from verified_value;
    end if;
  end loop;
end
$$;

revoke all on function public.des_qc_save_case(text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.des_qc_save_case(text, text, text, text, jsonb) to anon;
notify pgrst, 'reload schema';
commit;
