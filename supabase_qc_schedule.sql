-- Apply after supabase_qc_assignments.sql.
begin;

alter table des_private.qc_batch_cases add column if not exists reviewed_at timestamptz;

create or replace function public.des_my_qc_schedule(selected_batch uuid default null)
returns table (id uuid, project text, scheduled_date date, cases jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare account public.users := des_private.current_user_row();
begin
  if account.id is null or account.role is distinct from 'QC' or account.must_change_password then
    raise exception 'QC access required' using errcode = '42501';
  end if;
  return query
    select b.id, b.project, b.scheduled_date,
      jsonb_agg(jsonb_build_object('serial', c.serial_no, 'route', c.route, 'wave', c.wave,
        'reviewed_at', c.reviewed_at) order by c.serial_no, c.route, c.wave)
    from des_private.qc_batches b
    join des_private.qc_batch_cases c on c.batch_id = b.id
    where b.reviewer_id = account.id and b.project = any(account.projects)
      and (selected_batch is null or b.id = selected_batch)
    group by b.id
    order by b.scheduled_date, b.created_at;
end
$$;

create or replace function public.des_qc_case_complete(
  selected_batch uuid, case_serial text, case_route text, case_wave text
)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  account public.users := des_private.current_user_row();
  project_key text;
  completed timestamptz;
  data_a jsonb;
  data_b jsonb;
begin
  if account.id is null or account.role is distinct from 'QC' or account.must_change_password then
    raise exception 'QC access required' using errcode = '42501';
  end if;
  select b.project, c.reviewed_at into project_key, completed
  from des_private.qc_batches b
  join des_private.qc_batch_cases c on c.batch_id = b.id
  where b.reviewer_id = account.id and b.project = any(account.projects)
    and b.id = selected_batch and (c.serial_no, c.route, c.wave) = (case_serial, case_route, case_wave)
  for update of c;
  if not found then raise exception 'This case is outside your QC assignment' using errcode = '42501'; end if;
  if completed is not null then return completed; end if;

  if project_key = 'gihd' then
    select a.numeric_data, b.numeric_data into data_a, data_b from public.records a
    join public.records b on b.serial_no = a.serial_no and b.stream = 'B'
    where a.serial_no = case_serial and a.stream = 'A' for share of a, b;
  else
    select a.numeric_data, b.numeric_data into data_a, data_b from public.nsmhp_records a
    join public.nsmhp_records b on (b.serial_no, b.route, b.wave) = (a.serial_no, a.route, a.wave) and b.stream = 'B'
    where (a.serial_no, a.route, a.wave) = (case_serial, case_route, case_wave) and a.stream = 'A' for share of a, b;
  end if;
  if not found then raise exception 'Both streams must be present before completing review'; end if;
  if exists (
    select 1
    from jsonb_each(data_a) a full join jsonb_each(data_b) b on a.key = b.key
    where case when project_key = 'gihd'
        then coalesce(a.value #>> '{}', case when a.value is null then 'undefined' else 'null' end)
          <> coalesce(b.value #>> '{}', case when b.value is null then 'undefined' else 'null' end)
        else coalesce(a.value #>> '{}', '') <> coalesce(b.value #>> '{}', '') end
      and not (
        (project_key = 'gihd' and exists (select 1 from public.qc_corrections q
          where q.serial_no = case_serial and q.field_name = coalesce(a.key, b.key)))
        or (project_key = 'nsmhp' and exists (select 1 from public.nsmhp_corrections q
          where (q.serial_no, q.route, q.wave) = (case_serial, case_route, case_wave)
            and q.field_name = coalesce(a.key, b.key)))
      )
  ) then raise exception 'Resolve and save the remaining differences before completing review'; end if;

  update des_private.qc_batch_cases c set reviewed_at = now()
  where c.batch_id = selected_batch and (c.serial_no, c.route, c.wave) = (case_serial, case_route, case_wave)
  returning c.reviewed_at into completed;
  return completed;
end
$$;

revoke all on function public.des_my_qc_schedule(uuid),
  public.des_qc_case_complete(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.des_my_qc_schedule(uuid),
  public.des_qc_case_complete(uuid,text,text,text) to anon;
notify pgrst, 'reload schema';
commit;
