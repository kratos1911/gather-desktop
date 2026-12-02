begin;

create table gather_private.bookmark_snapshots (
  version_id uuid primary key references public.source_versions(id) on delete cascade,
  final_url text not null check (length(final_url) between 1 and 4096 and final_url ~ '^https://'),
  captured_at timestamptz not null default clock_timestamp()
);
alter table gather_private.bookmark_snapshots enable row level security;
alter table gather_private.bookmark_snapshots force row level security;
revoke all on gather_private.bookmark_snapshots from public,anon,authenticated,
  gather_ingestion_coordinator,gather_ingestion_worker;

-- The existing enqueue contract remains unchanged for file callers.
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
    and deleted_at is null and (kind='file' or (
      kind='bookmark' and p_media='text/plain' and p_parser='utf8-plain-v1'
      and current_setting('gather.bookmark_source',true)=p_source::text
    )) for update;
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

-- The verified coordinator is the only entry point that sets this scoped marker.
-- Each bookmark gets one immutable snapshot. A lost response can be retried.
create function gather_private.submit_bookmark_snapshot(
  p_source uuid, p_request uuid, p_original bytea, p_final_url text,
  p_chunker text,p_model text,p_revision text,p_dimensions integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare owner uuid:=auth.uid(); saved_title text; result jsonb;
  existing gather_private.ingestion_jobs%rowtype; previous_marker text;
begin
  if owner is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  if p_source is null or p_request is null or p_final_url is null
      or length(p_final_url)>4096 or p_final_url !~ '^https://'
      or p_original is null or octet_length(p_original) not between 1 and 16384 then
    raise exception 'invalid_bookmark_snapshot' using errcode='22023';
  end if;
  perform 1 from gather_private.source_quotas q where q.owner_id=owner for update;
  select s.title into strict saved_title from public.sources s
    where s.id=p_source and s.owner_id=owner and s.kind='bookmark' and s.deleted_at is null for update;
  select j.* into existing from gather_private.ingestion_jobs j
    join gather_private.bookmark_snapshots b on b.version_id=j.version_id
    where j.source_id=p_source and j.owner_id=owner;
  if found then
    return jsonb_build_object('source_id',p_source,'job_id',existing.id,
      'version_id',existing.version_id,'automatic_processing',true);
  end if;
  previous_marker:=current_setting('gather.bookmark_source',true);
  perform set_config('gather.bookmark_source',p_source::text,true);
  result:=gather_private.submit_retrying_text(p_request,saved_title,p_original,
    'text/plain','utf8-plain-v1',p_chunker,p_model,p_revision,p_dimensions,p_source);
  perform set_config('gather.bookmark_source',coalesce(previous_marker,''),true);
  insert into gather_private.bookmark_snapshots(version_id,final_url)
    values((result->>'version_id')::uuid,p_final_url);
  return result;
end $$;
revoke all on function gather_private.submit_bookmark_snapshot(uuid,uuid,bytea,text,text,text,text,integer)
  from public,anon,authenticated,gather_ingestion_worker;
grant execute on function gather_private.submit_bookmark_snapshot(uuid,uuid,bytea,text,text,text,text,integer)
  to gather_ingestion_coordinator;

create function public.list_published_bookmark_snapshots(p_versions uuid[])
returns table(version_id uuid,final_url text,captured_at text)
language sql stable security definer set search_path='' as $$
  select b.version_id,b.final_url,
    to_char(b.captured_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  from gather_private.bookmark_snapshots b
  join gather_private.published_sources p on p.version_id=b.version_id
  join public.sources s on s.id=p.source_id
  where s.owner_id=auth.uid() and public.gather_current_trial_allowed() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and b.version_id=any(p_versions)
$$;
revoke all on function public.list_published_bookmark_snapshots(uuid[]) from public,anon,authenticated;
grant execute on function public.list_published_bookmark_snapshots(uuid[]) to authenticated;

commit;
