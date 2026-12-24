-- Apply after NSMHP, portal access, Stream A pairing and QC assignment migrations.
begin;
create table if not exists des_private.nsmhp_serial_requests (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid not null references public.users(id),
  route text not null check (route in ('mmf_boys','mmf_girls','ease')),
  wave text not null check (wave in ('t0','t1')),
  correct_serial text not null,
  suspected_serial text,
  note text not null,
  status text not null default 'open' check (status in ('open','needs_review','corrected')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.users(id),
  resolution jsonb
);
create unique index if not exists nsmhp_serial_open_request
  on des_private.nsmhp_serial_requests(requested_by,route,wave,correct_serial) where status <> 'corrected';
alter table des_private.nsmhp_serial_requests enable row level security;
revoke all on des_private.nsmhp_serial_requests from public, anon, authenticated;

create or replace function public.des_nsmhp_flag_serial(
  selected_route text, selected_wave text, correct text, suspected text, explanation text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(des_private.can_access('nsmhp',array['DEO']),false) then
    raise exception 'NSMHP DEO access required' using errcode='42501';
  end if;
  if coalesce(correct,'') !~ '^[0-9]{1,40}$' or
     (nullif(suspected,'') is not null and (suspected !~ '^[0-9]{1,40}$' or suspected=correct)) or
     length(btrim(coalesce(explanation,''))) not between 1 and 500 then
    raise exception 'Enter the correct serial and what you checked.';
  end if;
  insert into des_private.nsmhp_serial_requests(requested_by,route,wave,correct_serial,suspected_serial,note)
  values ((des_private.current_user_row()).id,selected_route,selected_wave,correct,nullif(suspected,''),btrim(explanation))
  on conflict (requested_by,route,wave,correct_serial) where status <> 'corrected' do nothing;
end $$;

create or replace function public.des_nsmhp_serial_requests()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(des_private.can_access('nsmhp',array['Admin','Super User']),false) then
    raise exception 'NSMHP Admin access required' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(r) - 'requested_by' || jsonb_build_object('requester',u.name)
    order by (r.status='corrected'),r.created_at desc)
    from des_private.nsmhp_serial_requests r join public.users u on u.id=r.requested_by),'[]'::jsonb);
end $$;

create or replace function des_private.nsmhp_serial_case(serial text, selected_route text, selected_wave text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id',a.id::text, 'serial',a.serial_no,
    'participant',coalesce(a.record_data->>(a.wave||'_Child_Name'),a.record_data->>'Child_Name'),
    'father',coalesce(a.record_data->>(a.wave||'_Father_Name'),a.record_data->>'Father_Name'),
    'school_id',coalesce(a.record_data->>(a.wave||'_School_ID'),a.record_data->>'School_ID'),
    'school',coalesce(a.record_data->>(a.wave||'_School_Name'),a.record_data->>'School_Name'),
    'class',coalesce(a.record_data->>(a.wave||'_Class_Num'),a.record_data->>'Class_Num'),
    'section',coalesce(a.record_data->>(a.wave||'_Section'),a.record_data->>'Section'),
    'stream_b',(select count(*) from public.nsmhp_records b where (b.serial_no,b.route,b.wave)=(a.serial_no,a.route,a.wave) and b.stream='B'),
    'qc',(select count(*) from public.nsmhp_corrections c where (c.serial_no,c.route,c.wave)=(a.serial_no,a.route,a.wave)),
    'errors',(select count(*) from public.nsmhp_deo_errors e where (e.serial_no,e.route,e.wave)=(a.serial_no,a.route,a.wave)),
    'batches',(select count(*) from des_private.qc_batch_cases b where b.project='nsmhp' and (b.serial_no,b.route,b.wave)=(a.serial_no,a.route,a.wave)))
  from public.nsmhp_records a where (a.serial_no,a.route,a.wave)=(serial,selected_route,selected_wave) and a.stream='A'
$$;

create or replace function public.des_nsmhp_serial_inspect(request_id uuid, current_serial text, proposed_serial text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare req des_private.nsmhp_serial_requests;
begin
  if not coalesce(des_private.can_access('nsmhp',array['Admin','Super User']),false) then
    raise exception 'NSMHP Admin access required' using errcode='42501';
  end if;
  select * into strict req from des_private.nsmhp_serial_requests where id=request_id;
  return jsonb_build_object('current',des_private.nsmhp_serial_case(current_serial,req.route,req.wave),
    'collision',des_private.nsmhp_serial_case(proposed_serial,req.route,req.wave));
end $$;

create or replace function public.des_nsmhp_serial_hold(request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(des_private.can_access('nsmhp',array['Admin','Super User']),false) then
    raise exception 'NSMHP Admin access required' using errcode='42501';
  end if;
  update des_private.nsmhp_serial_requests set status='needs_review' where id=request_id and status<>'corrected';
end $$;

create or replace function des_private.nsmhp_move_serial(old_serial text,new_serial text,selected_route text,selected_wave text)
returns void language plpgsql set search_path = '' as $$
begin
  -- Move A first so an updated B always passes the existing A prerequisite.
  update public.nsmhp_records set serial_no=new_serial, record_data=record_data || jsonb_build_object('Serial_No',new_serial)
    where (serial_no,route,wave)=(old_serial,selected_route,selected_wave) and stream='A';
  update public.nsmhp_records set serial_no=new_serial, record_data=record_data || jsonb_build_object('Serial_No',new_serial)
    where (serial_no,route,wave)=(old_serial,selected_route,selected_wave) and stream='B';
  update public.nsmhp_corrections set serial_no=new_serial where (serial_no,route,wave)=(old_serial,selected_route,selected_wave);
  update public.nsmhp_deo_errors set serial_no=new_serial where (serial_no,route,wave)=(old_serial,selected_route,selected_wave);
  update des_private.qc_batch_cases set serial_no=new_serial where project='nsmhp'
    and (serial_no,route,wave)=(old_serial,selected_route,selected_wave);
end $$;

create or replace function public.des_nsmhp_serial_apply(
  request_id uuid, old_a text, new_a text, old_b text, new_b text, reviewed_a jsonb, reviewed_b jsonb, reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  req des_private.nsmhp_serial_requests;
  a jsonb; b jsonb;
  two_cases boolean := old_b is not null;
  temp_a text := '~serial-correction-' || gen_random_uuid()::text;
  temp_b text := '~serial-correction-' || gen_random_uuid()::text;
begin
  if not coalesce(des_private.can_access('nsmhp',array['Admin','Super User']),false) then
    raise exception 'NSMHP Admin access required' using errcode='42501';
  end if;
  select * into strict req from des_private.nsmhp_serial_requests where id=request_id for update;
  if req.status='corrected' then raise exception 'This request is already corrected.'; end if;
  if coalesce(old_a,'') !~ '^[0-9]{1,40}$' or coalesce(new_a,'') !~ '^[0-9]{1,40}$' or new_a=old_a or
     length(btrim(coalesce(reason,''))) not between 1 and 500 or
     (two_cases and (old_b <> new_a or coalesce(new_b,'') !~ '^[0-9]{1,40}$' or new_b in (new_a,old_b))) or
     (not two_cases and (new_b is not null or reviewed_b is not null)) then
    raise exception 'Enter distinct, valid serials and a correction reason.';
  end if;
  lock table public.nsmhp_records, public.nsmhp_corrections, public.nsmhp_deo_errors, des_private.qc_batch_cases
    in share row exclusive mode;
  a := des_private.nsmhp_serial_case(old_a,req.route,req.wave);
  b := des_private.nsmhp_serial_case(new_a,req.route,req.wave);
  if a is null or a is distinct from reviewed_a or b is distinct from reviewed_b or (b is not null) <> two_cases then
    raise exception 'The records changed or the proposed serial is already in use. Check both cases again.';
  end if;
  if exists (
    select 1 from (
      select serial_no from public.nsmhp_records where route=req.route and wave=req.wave
      union all select serial_no from public.nsmhp_corrections where route=req.route and wave=req.wave
      union all select serial_no from public.nsmhp_deo_errors where route=req.route and wave=req.wave
      union all select serial_no from des_private.qc_batch_cases where project='nsmhp' and route=req.route and wave=req.wave
    ) occupied where occupied.serial_no in (new_a,new_b)
      and occupied.serial_no <> old_a and occupied.serial_no is distinct from old_b
  ) then raise exception 'A destination serial already has a submission or QC link. No records were moved.'; end if;
  perform des_private.nsmhp_move_serial(old_a,temp_a,req.route,req.wave);
  if two_cases then perform des_private.nsmhp_move_serial(old_b,temp_b,req.route,req.wave); end if;
  perform des_private.nsmhp_move_serial(temp_a,new_a,req.route,req.wave);
  if two_cases then perform des_private.nsmhp_move_serial(temp_b,new_b,req.route,req.wave); end if;
  update des_private.nsmhp_serial_requests set status='corrected', resolved_at=now(),
    resolved_by=(des_private.current_user_row()).id,
    resolution=jsonb_build_object('old_a',old_a,'new_a',new_a,'old_b',old_b,'new_b',new_b,'reason',btrim(reason),
      'record_a',a->'id','record_b',b->'id') where id=request_id;
end $$;

revoke all on function des_private.nsmhp_serial_case(text,text,text), des_private.nsmhp_move_serial(text,text,text,text),
  public.des_nsmhp_flag_serial(text,text,text,text,text), public.des_nsmhp_serial_requests(),
  public.des_nsmhp_serial_inspect(uuid,text,text), public.des_nsmhp_serial_hold(uuid),
  public.des_nsmhp_serial_apply(uuid,text,text,text,text,jsonb,jsonb,text) from public, anon, authenticated;
grant execute on function public.des_nsmhp_flag_serial(text,text,text,text,text), public.des_nsmhp_serial_requests(),
  public.des_nsmhp_serial_inspect(uuid,text,text), public.des_nsmhp_serial_hold(uuid),
  public.des_nsmhp_serial_apply(uuid,text,text,text,text,jsonb,jsonb,text) to anon;
notify pgrst, 'reload schema';
commit;
