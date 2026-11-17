begin;

alter table gather_private.automatic_text_jobs add column auto_retry boolean not null default false;

create function gather_private.submit_retrying_text(p_request uuid,p_title text,p_original bytea,
  p_media text,p_parser text,p_chunker text,p_model text,p_revision text,p_dimensions integer,
  p_source uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); result jsonb; existed boolean;
begin
  if v_owner is null then raise exception 'authentication_required' using errcode='42501'; end if;
  perform 1 from gather_private.source_quotas where owner_id=v_owner for update;
  select exists(select 1 from gather_private.ingestion_jobs where owner_id=v_owner and request_key=p_request) into existed;
  result:=gather_private.submit_automatic_text(p_request,p_title,p_original,p_media,p_parser,p_chunker,p_model,p_revision,p_dimensions,p_source);
  if not existed then
    update gather_private.automatic_text_jobs set auto_retry=true,requested_attempt=3
    where job_id=(result->>'job_id')::uuid;
  end if;
  return result;
end $$;

create function gather_private.automatic_text_actions()
returns table(job_id uuid,due timestamptz,created_at timestamptz)
language sql set search_path='' as $$
  select j.id,case when j.state='processing' then j.lease_expires_at else j.next_attempt_at end,j.created_at
  from gather_private.automatic_text_jobs a
  join gather_private.ingestion_jobs j on j.id=a.job_id
  join gather_private.ingestion_targets t on t.version_id=j.version_id
  join public.sources s on s.id=j.source_id
  where s.deleted_at is null and j.state in ('queued','processing') and
    (j.attempts<a.requested_attempt or (a.auto_retry and j.attempts=3 and j.state='processing'))
$$;

create or replace function gather_private.next_automatic_text_job() returns uuid
language sql security definer set search_path='' as $$
  select a.job_id from gather_private.automatic_text_actions() a
  where a.due<=clock_timestamp() and not exists(select 1 from gather_private.ingestion_jobs live
    where live.state='processing' and live.lease_expires_at>clock_timestamp())
  order by a.due,a.created_at,a.job_id limit 1
$$;

create function gather_private.automatic_retry_delay() returns integer
language sql security definer set search_path='' as $$
  with next_action as (select min(due) as at from gather_private.automatic_text_actions()),
  active as (select max(lease_expires_at) as until_at from gather_private.ingestion_jobs
    where state='processing' and lease_expires_at>clock_timestamp())
  select case when n.at is not null then
    least(60,greatest(1,ceil(extract(epoch from greatest(n.at,a.until_at)-clock_timestamp()))::integer)) end
  from next_action n cross join active a
$$;

create or replace function gather_private.claim_automatic_text_job(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
  if p_job is null or not pg_try_advisory_xact_lock(714011,1) then return null; end if;
  select j.source_id into sid from gather_private.ingestion_jobs j where j.id=p_job;
  perform 1 from public.sources where id=sid for update;
  perform 1 from gather_private.ingestion_jobs j join gather_private.automatic_text_jobs a on a.job_id=j.id
    where j.id=p_job and (j.attempts<a.requested_attempt or
      (a.auto_retry and j.attempts=3 and j.state='processing'
        and j.lease_expires_at<=clock_timestamp())) for update of j;
  if not found then return null; end if;
  return gather_private.claim_text_job_internal(p_job);
end $$;

create or replace function public.request_automatic_processing(p_source uuid,p_job uuid,p_attempts integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); j gather_private.ingestion_jobs%rowtype;
begin
  if v_owner is null then raise exception 'authentication_required' using errcode='42501'; end if;
  if p_source is null or p_job is null or p_attempts is null or p_attempts not between 0 and 2 then return false; end if;
  perform 1 from public.sources s where s.id=p_source and s.owner_id=v_owner
    and s.deleted_at is null for update;
  if not found then return false; end if;
  select jobs.* into j from gather_private.ingestion_jobs jobs
    join gather_private.ingestion_targets t on t.version_id=jobs.version_id
    join gather_private.automatic_text_jobs a on a.job_id=jobs.id
    where t.source_id=p_source and jobs.id=p_job for update of jobs;
  if not found or j.attempts<>p_attempts or not ((j.state='queued' and j.next_attempt_at<=clock_timestamp())
    or (j.state='processing' and j.lease_expires_at<=clock_timestamp())) then return false; end if;
  update gather_private.automatic_text_jobs set requested_attempt=greatest(requested_attempt,j.attempts+1) where job_id=j.id;
  return true;
end $$;

create function gather_private.processing_health(p_job uuid) returns text
language sql set search_path='' as $$
  select case
    when j.state='processing' and j.lease_expires_at>clock_timestamp() then 'active'
    when j.state in ('queued','processing') and j.attempts>=3 then 'exhausted'
    when j.state in ('queued','processing') and a.auto_retry then 'scheduled'
    when j.state='processing' then 'interrupted'
    else null end
  from gather_private.ingestion_jobs j
  left join gather_private.automatic_text_jobs a on a.job_id=j.id
  where j.id=p_job and j.owner_id=auth.uid()
$$;

create function public.list_library_processing_health(p_limit integer default 20,
  p_before_created_at timestamptz default null,p_before_id uuid default null,p_include_previews boolean default false)
returns table(source_id uuid,title text,kind text,created_at text,published_version_id uuid,
  processing_version_id uuid,job_id uuid,state text,attempts integer,error_code text,
  can_resume boolean,preview text,processing_health text)
language sql security definer stable set search_path='' as $$
  select l.*,case when p_include_previews then nullif(left(btrim(t.body,E'\t\r\n '),240),'') end,
    gather_private.processing_health(l.job_id)
  from public.list_library_sources_with_recovery(p_limit,p_before_created_at,p_before_id) l
  left join gather_private.staged_text t on p_include_previews and t.version_id=l.published_version_id
  order by l.created_at desc,l.source_id desc
$$;

create function public.source_processing_health(p_source uuid)
returns table(job_id uuid,version_id uuid,state text,attempts integer,error_code text,can_resume boolean,
  processing_health text)
language sql security definer stable set search_path='' as $$
  select j.*,gather_private.processing_health(j.job_id) from public.source_processing_status_with_recovery(p_source) j
$$;

revoke all on function gather_private.submit_retrying_text(uuid,text,bytea,text,text,text,text,text,integer,uuid),
  gather_private.automatic_text_actions(),gather_private.automatic_retry_delay(),gather_private.processing_health(uuid),
  public.list_library_processing_health(integer,timestamptz,uuid,boolean),public.source_processing_health(uuid)
  from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;
grant execute on function gather_private.submit_retrying_text(uuid,text,bytea,text,text,text,text,text,integer,uuid)
  to gather_ingestion_coordinator;
grant execute on function gather_private.automatic_retry_delay() to gather_ingestion_worker;
grant execute on function public.list_library_processing_health(integer,timestamptz,uuid,boolean),
  public.source_processing_health(uuid) to authenticated;
commit;
