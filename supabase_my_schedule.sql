-- Apply after supabase_case_file_assignments.sql.
begin;

create or replace function public.des_my_schedule(selected_date date)
returns table (
  project text, assessment_wave text, assigned_stream text, sections jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  account public.users;
begin
  account := des_private.current_user_row();
  if account.id is null or account.role is distinct from 'DEO' then
    raise exception 'DEO access required' using errcode = '42501';
  end if;

  return query
    select f.project, f.assessment_wave, f.assigned_stream, f.sections
    from public.des_case_files f
    where f.deo_id = account.id
      and f.project = any(account.projects)
      and f.assigned_date = selected_date
      and f.active
    order by f.project, f.assessment_wave, f.assigned_stream, f.created_at;
end
$$;

revoke all on function public.des_my_schedule(date) from public, anon, authenticated;
grant execute on function public.des_my_schedule(date) to anon;
notify pgrst, 'reload schema';
commit;
