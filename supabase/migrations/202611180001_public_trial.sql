begin;

create table gather_private.public_trial_policy (
  singleton boolean primary key default true check(singleton),
  signup_enabled boolean not null default false,
  account_limit integer not null default 25 check(account_limit between 1 and 1000),
  source_limit integer not null default 5 check(source_limit between 1 and 20),
  account_bytes bigint not null default 8388608 check(account_bytes between 2097152 and 67108864),
  service_bytes bigint not null default 67108864 check(service_bytes between 2097152 and 134217728)
);
insert into gather_private.public_trial_policy(singleton) values(true);
create table gather_private.trial_eligibility (
  owner_id uuid primary key references auth.users(id) on delete cascade deferrable initially deferred,
  checked_at timestamptz not null default clock_timestamp()
);
create table gather_private.public_trial_members (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
alter table gather_private.public_trial_policy enable row level security;
alter table gather_private.trial_eligibility enable row level security;
alter table gather_private.public_trial_members enable row level security;
alter table gather_private.trial_model_policy enable row level security;
alter table gather_private.trial_model_accounts enable row level security;
revoke all on gather_private.public_trial_policy,gather_private.trial_eligibility,gather_private.public_trial_members
  from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;

create function gather_private.validate_trial_signup() returns trigger
language plpgsql security definer set search_path='' as $$
declare policy gather_private.public_trial_policy%rowtype; birth date; today date;
begin
  select * into policy from gather_private.public_trial_policy where singleton for update;
  if not found then raise exception 'trial_configuration_unavailable' using errcode='P0001'; end if;
  if not policy.signup_enabled then
    if coalesce((to_jsonb(new)->'raw_user_meta_data')?'date_of_birth',false) then
      raise exception 'trial_registration_closed' using errcode='P0001'; end if;
    return new;
  end if;
  if (select count(*) from (select owner_id from gather_private.trial_eligibility
      union select owner_id from gather_private.public_trial_members) registered)>=policy.account_limit then
    raise exception 'trial_registration_full' using errcode='P0001'; end if;
  if coalesce(new.raw_user_meta_data->>'date_of_birth','') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'trial_age_required' using errcode='22023'; end if;
  birth:=(new.raw_user_meta_data->>'date_of_birth')::date;
  today:=(clock_timestamp() at time zone 'UTC')::date;
  if birth>today-interval '13 years' then
    raise exception 'trial_age_ineligible' using errcode='22023'; end if;
  -- Retain the server's eligibility result. The birthday leaves the new profile.
  new.raw_user_meta_data:=new.raw_user_meta_data-'date_of_birth';
  insert into gather_private.trial_eligibility(owner_id) values(new.id);
  return new;
end $$;
create trigger gather_trial_signup before insert on auth.users
  for each row execute function gather_private.validate_trial_signup();

create function public.enroll_public_trial() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); policy gather_private.public_trial_policy%rowtype;
begin
  if v_owner is null then raise exception 'authentication_required' using errcode='42501'; end if;
  if exists(select 1 from gather_private.public_trial_members m where m.owner_id=auth.uid()) then
    return jsonb_build_object('enabled',true); end if;
  select * into policy from gather_private.public_trial_policy where singleton for update;
  if not found then return jsonb_build_object('enabled',false); end if;
  if not policy.signup_enabled or not exists(select 1 from auth.users u
      join gather_private.trial_eligibility e on e.owner_id=u.id
      where u.id=v_owner and u.email_confirmed_at is not null)
    or (select count(*) from gather_private.public_trial_members)>=policy.account_limit then
    return jsonb_build_object('enabled',false); end if;
  insert into gather_private.public_trial_members(owner_id) values(v_owner) on conflict do nothing;
  insert into gather_private.source_quotas(owner_id,source_limit,used) values(v_owner,policy.source_limit,0)
    on conflict do nothing;
  return jsonb_build_object('enabled',true);
end $$;

create function gather_private.import_size_limit(p_owner uuid,p_media text) returns integer
language sql stable set search_path='' as $$
  select case when exists(select 1 from gather_private.public_trial_members where owner_id=p_owner) then
    case when p_media in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document') then 2097152
      when p_media in ('image/png','image/jpeg') then 1048576 else 65536 end
    else 65536 end
$$;

alter table gather_private.ingestion_jobs drop constraint ingestion_jobs_input_bytes_check;
alter table gather_private.ingestion_jobs add constraint ingestion_jobs_input_bytes_check check(input_bytes between 1 and 2097152);
alter table gather_private.job_originals drop constraint job_originals_original_check;
alter table gather_private.job_originals add constraint job_originals_original_check check(octet_length(original) between 1 and 2097152);
alter table gather_private.staged_text drop constraint staged_text_original_check;
alter table gather_private.staged_text add constraint staged_text_original_check check(octet_length(original) between 1 and 2097152);

create function gather_private.check_trial_storage(p_owner uuid,p_bytes integer) returns void
language plpgsql security definer set search_path='' as $$
declare policy gather_private.public_trial_policy%rowtype;
begin
  if not exists(select 1 from gather_private.public_trial_members where owner_id=p_owner) then return; end if;
  select * into policy from gather_private.public_trial_policy where singleton for update;
  if not found then raise exception 'trial_configuration_unavailable' using errcode='P0001'; end if;
  if p_bytes+coalesce((select sum(octet_length(o.original)) from gather_private.job_originals o
      join public.source_versions v on v.id=o.version_id where v.owner_id=p_owner),0)>policy.account_bytes
    or p_bytes+coalesce((select sum(octet_length(original)) from gather_private.job_originals),0)>policy.service_bytes then
    raise exception 'trial_storage_exhausted' using errcode='P0001'; end if;
end $$;

revoke all on function gather_private.validate_trial_signup(),gather_private.import_size_limit(uuid,text),
  gather_private.check_trial_storage(uuid,integer),public.enroll_public_trial()
  from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;
grant execute on function public.enroll_public_trial() to authenticated;


create or replace function gather_private.enqueue_text_job(p_owner uuid,p_source uuid,p_request uuid,
  p_sha256 text,p_parser text,p_bytes integer,p_media text,p_chunker text,
  p_model text,p_revision text,p_dimensions integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_fingerprint bytea; v_job gather_private.ingestion_jobs%rowtype; v_version uuid; v_id uuid;
begin
  if p_owner is null or p_source is null or p_request is null or
    p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or
    p_parser is null or length(p_parser) not between 1 and 200 or
    p_bytes is null or p_bytes not between 1 and gather_private.import_size_limit(p_owner,p_media) or
    p_media is null or p_media not in ('text/plain','text/markdown','application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg') or
    (p_media='application/pdf' and p_parser is distinct from 'pdf-pypdf6.21.4-text-v1') or
    (p_media='application/vnd.openxmlformats-officedocument.wordprocessingml.document' and p_parser is distinct from 'docx-ooxml-body-v1') or
    (p_media in ('image/png','image/jpeg') and p_parser is distinct from 'image-tesseract-5.5.0-eng-v1') or
    p_chunker is null or length(p_chunker) not between 1 and 200 or
    p_model is null or length(p_model) not between 1 and 200 or
    p_revision is null or length(p_revision) not between 1 and 200 or
    p_dimensions is null or p_dimensions not in (256,512,1024) then
    raise exception 'invalid_job' using errcode='22023';
  end if;
  -- Same quota -> source -> job lock order as save/delete/cleanup.
  perform 1 from gather_private.source_quotas where owner_id=p_owner for update;
  if not found then raise exception 'quota_not_configured' using errcode='P0001'; end if;
  perform 1 from public.sources where id=p_source and owner_id=p_owner
    and kind='file' and deleted_at is null for update;
  if not found then raise exception 'source_not_writable' using errcode='23503'; end if;
  v_fingerprint := sha256(convert_to(jsonb_build_array(p_source,p_sha256,p_parser,p_bytes,
    p_media,p_chunker,p_model,p_revision,p_dimensions)::text,'UTF8'));
  select * into v_job from gather_private.ingestion_jobs where owner_id=p_owner and request_key=p_request;
  if found then
    if v_job.fingerprint<>v_fingerprint then raise exception 'request_key_conflict' using errcode='22023'; end if;
    return v_job.id;
  end if;
  -- Bound retained scheduling metadata. No eviction or silent receipt loss.
  if (select count(*) from gather_private.ingestion_jobs where source_id=p_source)>=16 then
    raise exception 'version_limit_reached' using errcode='P0001';
  end if;
  insert into public.source_versions(source_id,owner_id,content_sha256,parser_version)
    values(p_source,p_owner,p_sha256,p_parser) returning id into v_version;
  update gather_private.ingestion_jobs set state='cancelled',error_code='superseded',
    lease_token=null,lease_started_at=null,lease_expires_at=null where source_id=p_source;
  insert into gather_private.ingestion_jobs(owner_id,source_id,version_id,request_key,fingerprint,
    input_bytes,media_type,chunker_version,model_id,model_revision,dimensions)
    values(p_owner,p_source,v_version,p_request,v_fingerprint,p_bytes,p_media,p_chunker,p_model,p_revision,p_dimensions)
    returning id into v_id;
  insert into gather_private.ingestion_targets values(p_source,p_owner,v_version)
    on conflict(source_id) do update set version_id=excluded.version_id;
  return v_id;
end $$;

create or replace function gather_private.stage_extracted_document(p_job uuid,p_token uuid,p_original bytea,p_body text,p_locations jsonb,p_manifest jsonb,p_expected_media text)
returns uuid language plpgsql security definer set search_path='' as $$
declare j gather_private.ingestion_jobs%rowtype; v public.source_versions%rowtype;
  body text; m jsonb; n integer; a integer; b integer; prev_a integer:=-1; prev_b integer:=0;
  fingerprint bytea; existing bytea; idx integer:=0;
begin
  j:=gather_private.lock_live_job(p_job,p_token);
  select * into v from public.source_versions where id=j.version_id;
  if p_original is null or octet_length(p_original)<>j.input_bytes or octet_length(p_original)>gather_private.import_size_limit(j.owner_id,j.media_type)
     or j.media_type is distinct from p_expected_media
     or not ((j.media_type='application/pdf' and v.parser_version='pdf-pypdf6.21.4-text-v1')
       or (j.media_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document' and v.parser_version='docx-ooxml-body-v1')
       or (j.media_type in ('image/png','image/jpeg') and v.parser_version='image-tesseract-5.5.0-eng-v1'))
     or encode(sha256(p_original),'hex')<>v.content_sha256 then
    raise exception 'source_integrity' using errcode='22023';
  end if;
  body:=p_body;
  if body is null or octet_length(body) not between 1 and 65536
    or (j.media_type='application/pdf' and substring(p_original from 1 for 5)<>decode('255044462d','hex'))
    or (j.media_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document' and substring(p_original from 1 for 4)<>decode('504b0304','hex'))
    or (j.media_type='image/png' and substring(p_original from 1 for 8)<>decode('89504e470d0a1a0a','hex'))
    or (j.media_type='image/jpeg' and substring(p_original from 1 for 3)<>decode('ffd8ff','hex'))
    or not exists(select 1 from gather_private.job_originals o where o.version_id=j.version_id and o.original=p_original)
    or p_locations is null or jsonb_typeof(p_locations)<>'array' then
    raise exception 'source_integrity' using errcode='22023'; end if;
  if octet_length(p_locations::text)>8192 or jsonb_array_length(p_locations) not between 1 and
    (case when j.media_type='application/pdf' then 20 else 128 end) then
    raise exception 'page_limit' using errcode='22023'; end if;
  for m in select value from jsonb_array_elements(p_locations) loop
    if jsonb_typeof(m)<>'object' or not (m ?& array['number','start','end'])
      or (m-array['number','start','end'])<>'{}'::jsonb
      or jsonb_typeof(m->'number')<>'number' or jsonb_typeof(m->'start')<>'number' or jsonb_typeof(m->'end')<>'number'
      or (m->>'number')!~'^[1-9][0-9]{0,2}$' or (m->>'start')!~'^(0|[1-9][0-9]{0,5})$'
      or (m->>'end')!~'^[1-9][0-9]{0,5}$' then
      raise exception 'page_coverage' using errcode='22023'; end if;
    if (m->>'number')::integer<>idx+1 or (m->>'start')::integer<>prev_b
      or (m->>'end')::integer<=prev_b or (m->>'end')::integer>length(body)
      or btrim(substr(body,prev_b+1,(m->>'end')::integer-prev_b),E' \t\r\n')='' then
      raise exception 'page_coverage' using errcode='22023'; end if;
    prev_b:=(m->>'end')::integer; idx:=idx+1;
  end loop;
  if prev_b<>length(body) then raise exception 'page_coverage' using errcode='22023'; end if;
  idx:=0; prev_b:=0;
  -- Match Python's Unicode whitespace policy without normalizing source bytes.
  if btrim(ltrim(body,chr(65279)),E' \t\r\n'||chr(160)||chr(5760)||
    chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)||
    chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8232)||chr(8233)||chr(8239)||chr(8287)||chr(12288))='' or
    body ~ ('['||chr(1)||'-'||chr(8)||chr(11)||chr(12)||chr(14)||'-'||chr(31)||chr(127)||'-'||chr(159)||']') then
    raise exception 'invalid_text' using errcode='22023';
  end if;
  if p_manifest is null or jsonb_typeof(p_manifest)<>'array' or octet_length(p_manifest::text)>524288 then
    raise exception 'invalid_manifest' using errcode='22023';
  end if;
  n:=jsonb_array_length(p_manifest);
  if n not between 1 and 256 then raise exception 'passage_limit' using errcode='22023'; end if;
  fingerprint:=sha256(convert_to(jsonb_build_array(p_manifest,p_locations,encode(sha256(convert_to(body,'UTF8')),'hex'))::text,'UTF8'));
  select manifest_hash into existing from gather_private.staged_text where version_id=j.version_id;
  if found then
    if existing<>fingerprint then raise exception 'manifest_conflict' using errcode='22023'; end if;
    return j.version_id;
  end if;
  insert into gather_private.staged_text values(j.version_id,p_original,body,fingerprint,n);
  if j.media_type='application/pdf' then
    insert into gather_private.pdf_text values(j.version_id,encode(sha256(convert_to(body,'UTF8')),'hex'),p_locations);
  elsif j.media_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document' then
    insert into gather_private.docx_text values(j.version_id,encode(sha256(convert_to(body,'UTF8')),'hex'),p_locations);
  end if;
  for m in select value from jsonb_array_elements(p_manifest) loop
    if jsonb_typeof(m)<>'object' or not (m ?& array['id','start','end'])
      or (m-array['id','start','end'])<>'{}'::jsonb or jsonb_typeof(m->'id')<>'string'
      or jsonb_typeof(m->'start')<>'number' or jsonb_typeof(m->'end')<>'number'
      or (m->>'id')!~'^[0-9a-f]{64}$' or (m->>'start')!~'^(0|[1-9][0-9]{0,5})$'
      or (m->>'end')!~'^[1-9][0-9]{0,5}$' then
      raise exception 'invalid_passage' using errcode='22023';
    end if;
    a:=(m->>'start')::integer; b:=(m->>'end')::integer;
    if a<=prev_a or a>prev_b or b<=prev_b or b>length(body) or b<=a
      or octet_length(substr(body,a+1,b-a))>8192 then
      raise exception 'passage_coverage' using errcode='22023';
    end if;
    insert into gather_private.staged_passages(version_id,ordinal,passage_id,start_offset,end_offset,body)
      values(j.version_id,idx,m->>'id',a,b,substr(body,a+1,b-a));
    prev_a:=a; prev_b:=b; idx:=idx+1;
  end loop;
  if prev_b<>length(body) then raise exception 'passage_coverage' using errcode='22023'; end if;
  -- Validation may be nontrivial; fence again immediately before returning.
  perform gather_private.lock_live_job(p_job,p_token);
  return j.version_id;
end $$;

create or replace function gather_private.submit_text(p_request uuid,p_title text,p_original bytea,
  p_media text,p_parser text,p_chunker text,p_model text,p_revision text,p_dimensions integer,
  p_source uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare owner_id uuid:=auth.uid(); sid uuid; jid uuid; vid uuid; existing bytea;
begin
  if owner_id is null then raise exception 'authentication_required' using errcode='42501'; end if;
  if p_original is null or octet_length(p_original) not between 1 and gather_private.import_size_limit(owner_id,p_media) then
    raise exception 'invalid_input' using errcode='22023'; end if;
  perform 1 from gather_private.source_quotas q where q.owner_id=auth.uid() for update;
  if not exists(select 1 from gather_private.ingestion_jobs j where j.owner_id=auth.uid() and j.request_key=p_request) then
    perform gather_private.check_trial_storage(owner_id,octet_length(p_original));
  end if;
  sid:=p_source;
  if sid is null then sid:=public.save_source(p_request,'file',p_title); end if;
  jid:=gather_private.enqueue_text_job(owner_id,sid,p_request,encode(sha256(p_original),'hex'),
    p_parser,octet_length(p_original),p_media,p_chunker,p_model,p_revision,p_dimensions);
  select version_id into vid from gather_private.ingestion_jobs where id=jid;
  insert into gather_private.job_originals values(vid,p_original) on conflict do nothing;
  select original into existing from gather_private.job_originals where version_id=vid;
  if existing<>p_original then raise exception 'original_conflict' using errcode='22023'; end if;
  return jsonb_build_object('source_id',sid,'job_id',jid,'version_id',vid);
end $$;

commit;
