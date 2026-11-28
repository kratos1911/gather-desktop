begin;
alter table gather_private.automatic_text_jobs add column quota_resume boolean not null default false;
alter table gather_private.automatic_text_jobs add column quota_state text
  check(quota_state in ('trial_quota_exhausted','trial_capacity_exhausted'));

create function gather_private.authorize_trial_job(p_job uuid,p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare job gather_private.ingestion_jobs;
begin
  job:=gather_private.lock_live_job(p_job,p_token);
  return exists(select 1 from gather_private.public_trial_members where owner_id=job.owner_id);
end $$;

create function gather_private.pause_trial_job(p_job uuid,p_token uuid,p_reason text) returns text
language plpgsql security definer set search_path='' as $$
declare job gather_private.ingestion_jobs; reset_at timestamptz;
begin
  if p_reason is null or p_reason not in ('trial_quota_exhausted','trial_capacity_exhausted') then
    raise exception 'invalid_quota_pause' using errcode='22023'; end if;
  job:=gather_private.lock_live_job(p_job,p_token);
  reset_at:=(date_trunc(case when p_reason='trial_quota_exhausted' then 'day' else 'month' end,
    clock_timestamp() at time zone 'UTC')+
    case when p_reason='trial_quota_exhausted' then interval '1 day' else interval '1 month' end) at time zone 'UTC';
  update gather_private.automatic_text_jobs set quota_resume=true,quota_state=p_reason where job_id=p_job;
  if not found then raise exception 'automatic_job_required' using errcode='22023'; end if;
  update gather_private.ingestion_jobs set state='queued',error_code='temporarily_unavailable',
    next_attempt_at=reset_at,lease_token=null,lease_started_at=null,lease_expires_at=null where id=p_job;
  return 'queued';
end $$;

create or replace function gather_private.automatic_text_actions()
returns table(job_id uuid,due timestamptz,created_at timestamptz)
language sql set search_path='' as $$
  select j.id,case when j.state='processing' then j.lease_expires_at else j.next_attempt_at end,j.created_at
  from gather_private.automatic_text_jobs a join gather_private.ingestion_jobs j on j.id=a.job_id
  join gather_private.ingestion_targets t on t.version_id=j.version_id
  join public.sources s on s.id=j.source_id
  where s.deleted_at is null and j.state in ('queued','processing') and
    (j.attempts<a.requested_attempt or a.quota_resume or (a.auto_retry and j.attempts=3 and j.state='processing'))
$$;

create or replace function gather_private.processing_health(p_job uuid) returns text
language sql set search_path='' as $$
  select case
    when j.state='processing' and j.lease_expires_at>clock_timestamp() then 'active'
    when j.state='queued' and a.quota_resume then 'quota'
    when j.state in ('queued','processing') and j.attempts>=3 then 'exhausted'
    when j.state in ('queued','processing') and a.auto_retry then 'scheduled'
    when j.state='processing' then 'interrupted' else null end
  from gather_private.ingestion_jobs j left join gather_private.automatic_text_jobs a on a.job_id=j.id
  where j.id=p_job and j.owner_id=auth.uid()
$$;

revoke all on function gather_private.authorize_trial_job(uuid,uuid),gather_private.pause_trial_job(uuid,uuid,text)
  from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;
grant execute on function gather_private.authorize_trial_job(uuid,uuid),gather_private.pause_trial_job(uuid,uuid,text)
  to gather_ingestion_worker;

create or replace function gather_private.claim_text_job_internal(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_source uuid; v_job gather_private.ingestion_jobs%rowtype; v_now timestamptz; quota_resume boolean;
begin
  if not pg_try_advisory_xact_lock(714011,1) then return null; end if;
  v_now:=clock_timestamp();
  if exists(select 1 from gather_private.ingestion_jobs where state='processing' and lease_expires_at>v_now) then return null; end if;
  select s.id into v_source from public.sources s
    join gather_private.ingestion_targets t on t.source_id=s.id
    join gather_private.ingestion_jobs j on j.version_id=t.version_id
    where s.deleted_at is null and (p_job is null or j.id=p_job)
      and ((j.state='queued' and j.next_attempt_at<=v_now)
        or (j.state='processing' and j.lease_expires_at<=v_now))
    order by j.next_attempt_at,j.created_at,j.id limit 1 for update of s skip locked;
  if not found then return null; end if;
  select j.* into v_job from gather_private.ingestion_jobs j
    join gather_private.ingestion_targets t on t.version_id=j.version_id
    where t.source_id=v_source and (p_job is null or j.id=p_job) for update of j;
  v_now:=clock_timestamp();
  if v_job.id is null or not ((v_job.state='queued' and v_job.next_attempt_at<=v_now)
    or (v_job.state='processing' and v_job.lease_expires_at<=v_now)) then return null; end if;
  select a.quota_resume into quota_resume from gather_private.automatic_text_jobs a where a.job_id=v_job.id;
  if v_job.attempts>=3 and quota_resume is not true then
    update gather_private.ingestion_jobs set state='failed',error_code='lease_expired',
      lease_token=null,lease_started_at=null,lease_expires_at=null where id=v_job.id;
    return null;
  end if;
  update gather_private.ingestion_jobs set state='processing',attempts=attempts+case when quota_resume then 0 else 1 end,
    lease_token=gen_random_uuid(),lease_started_at=v_now,lease_expires_at=v_now+interval '60 seconds',
    error_code=case when state='processing' then 'lease_expired' else error_code end
    where id=v_job.id returning * into v_job;
  update gather_private.automatic_text_jobs set quota_resume=false,quota_state=null where job_id=v_job.id;
  return (to_jsonb(v_job)-'fingerprint') || (select jsonb_build_object(
    'content_sha256',content_sha256,'parser_version',parser_version)
    from public.source_versions where id=v_job.version_id);
end $$;

create or replace function gather_private.claim_automatic_text_job(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
  if p_job is null or not pg_try_advisory_xact_lock(714011,1) then return null; end if;
  select j.source_id into sid from gather_private.ingestion_jobs j where j.id=p_job;
  perform 1 from public.sources where id=sid for update;
  perform 1 from gather_private.ingestion_jobs j join gather_private.automatic_text_jobs a on a.job_id=j.id
    where j.id=p_job and (j.attempts<a.requested_attempt or (a.quota_resume and j.next_attempt_at<=clock_timestamp()) or
      (a.auto_retry and j.attempts=3 and j.state='processing'
        and j.lease_expires_at<=clock_timestamp())) for update of j;
  if not found then return null; end if;
  return gather_private.claim_text_job_internal(p_job);
end $$;

commit;
