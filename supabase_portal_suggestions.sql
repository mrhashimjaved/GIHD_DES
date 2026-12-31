-- Apply after the portal account and Super User migrations.
begin;

create table if not exists des_private.portal_suggestions (
  id uuid primary key default gen_random_uuid(),
  submitted_at timestamptz not null default now(),
  sender_name text not null,
  sender_role text not null check (sender_role in ('DEO', 'QC')),
  subject text not null check (char_length(subject) between 1 and 120),
  message text not null check (char_length(message) between 1 and 2000)
);

alter table des_private.portal_suggestions enable row level security;
revoke all on des_private.portal_suggestions from public, anon, authenticated;

create or replace function public.des_submit_suggestion(suggestion_subject text, suggestion_message text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor public.users := des_private.current_user_row();
  clean_subject text := btrim(coalesce(suggestion_subject, ''), E' \t\n\r');
  clean_message text := btrim(coalesce(suggestion_message, ''), E' \t\n\r');
begin
  if actor.id is null or actor.role not in ('DEO', 'QC') or actor.must_change_password then
    raise exception 'DEO or QC access required' using errcode = '42501';
  end if;

  if char_length(clean_subject) not between 1 and 120 or char_length(clean_message) not between 1 and 2000 then
    raise exception 'Enter a subject and a suggestion within the field limits' using errcode = '22023';
  end if;

  insert into des_private.portal_suggestions (sender_name, sender_role, subject, message)
  values (actor.name, actor.role, clean_subject, clean_message);
end;
$$;

create or replace function public.des_suggestion_inbox()
returns table (submitted_at timestamptz, sender_name text, sender_role text, subject text, message text)
language plpgsql stable security definer set search_path = '' as $$
declare actor public.users := des_private.current_user_row();
begin
  if actor.id is null or actor.role not in ('Admin', 'Super User') or actor.must_change_password then
    raise exception 'Admin or Super User access required' using errcode = '42501';
  end if;

  return query
    select s.submitted_at, s.sender_name, s.sender_role, s.subject, s.message
    from des_private.portal_suggestions s
    order by s.submitted_at desc, s.id;
end;
$$;

revoke all on function public.des_submit_suggestion(text, text), public.des_suggestion_inbox()
  from public, anon, authenticated;
grant execute on function public.des_submit_suggestion(text, text), public.des_suggestion_inbox() to anon;

notify pgrst, 'reload schema';
commit;
