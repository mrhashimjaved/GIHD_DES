-- Apply after supabase_portal_suggestions.sql.
begin;

create table if not exists des_private.portal_suggestion_reads (
  reader_id uuid not null references public.users(id) on delete cascade,
  suggestion_id uuid not null references des_private.portal_suggestions(id) on delete cascade,
  primary key (reader_id, suggestion_id)
);
alter table des_private.portal_suggestion_reads enable row level security;
revoke all on des_private.portal_suggestion_reads from public, anon, authenticated;

create or replace function public.des_suggestion_headers()
returns table (id uuid, sender_name text, subject text, unread boolean)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.users := des_private.current_user_row();
begin
  if actor.id is null or actor.role not in ('Admin', 'Super User') or actor.must_change_password then
    raise exception 'Admin or Super User access required' using errcode = '42501';
  end if;
  return query
    select s.id, s.sender_name, s.subject, r.reader_id is null
    from des_private.portal_suggestions s
    left join des_private.portal_suggestion_reads r on r.reader_id = actor.id and r.suggestion_id = s.id
    order by s.submitted_at desc, s.id;
end;
$$;

create or replace function public.des_suggestion_unread_count()
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare actor public.users := des_private.current_user_row();
begin
  if actor.id is null or actor.role not in ('Admin', 'Super User') or actor.must_change_password then
    raise exception 'Admin or Super User access required' using errcode = '42501';
  end if;
  return (
    select count(*) from des_private.portal_suggestions s
    where not exists (
      select 1 from des_private.portal_suggestion_reads r
      where r.reader_id = actor.id and r.suggestion_id = s.id
    )
  );
end;
$$;

create or replace function public.des_open_suggestion(selected_id uuid)
returns table (submitted_at timestamptz, sender_name text, sender_role text, subject text, message text)
language plpgsql security definer set search_path = '' as $$
declare actor public.users := des_private.current_user_row();
begin
  if actor.id is null or actor.role not in ('Admin', 'Super User') or actor.must_change_password then
    raise exception 'Admin or Super User access required' using errcode = '42501';
  end if;

  insert into des_private.portal_suggestion_reads (reader_id, suggestion_id)
    select actor.id, s.id from des_private.portal_suggestions s where s.id = selected_id
    on conflict do nothing;

  return query select s.submitted_at, s.sender_name, s.sender_role, s.subject, s.message
    from des_private.portal_suggestions s where s.id = selected_id;
end;
$$;

revoke all on function public.des_suggestion_headers(), public.des_suggestion_unread_count(),
  public.des_open_suggestion(uuid) from public, anon, authenticated;
grant execute on function public.des_suggestion_headers(), public.des_suggestion_unread_count(),
  public.des_open_suggestion(uuid) to anon;
notify pgrst, 'reload schema';
commit;
