begin;

alter table gather_private.public_trial_members
  add column expires_at timestamptz,
  add column extension_requested_at timestamptz;

-- Existing self-signup members receive one full window from rollout.
update gather_private.public_trial_members m
set expires_at=statement_timestamp()+interval '24 hours'
where exists (select 1 from gather_private.trial_eligibility e where e.owner_id=m.owner_id);

create function public.gather_trial_window_allows(p_owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select p_owner is not null and (
    not exists (select 1 from gather_private.trial_eligibility where owner_id=p_owner)
    or exists (select 1 from gather_private.public_trial_members
      where owner_id=p_owner and expires_at>statement_timestamp()))
$$;
revoke all on function public.gather_trial_window_allows(uuid) from public,anon,authenticated;

create function public.gather_current_trial_allowed() returns boolean
language sql stable security definer set search_path='' as $$
  select public.gather_trial_window_allows(auth.uid())
$$;
revoke all on function public.gather_current_trial_allowed() from public,anon,authenticated;
grant execute on function public.gather_current_trial_allowed() to authenticated;

create function public.gather_trial_access(p_request_extension boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_owner uuid:=auth.uid();
  v_member gather_private.public_trial_members%rowtype;
  v_policy gather_private.public_trial_policy%rowtype;
  v_now timestamptz;
begin
  if v_owner is null then raise exception 'authentication_required' using errcode='42501'; end if;
  select * into v_member from gather_private.public_trial_members where owner_id=v_owner;
  if not found then
    select * into v_policy from gather_private.public_trial_policy where singleton for update;
    if not found then return jsonb_build_object('state','unavailable'); end if;
    select * into v_member from gather_private.public_trial_members where owner_id=v_owner;
    if not found then
      if p_request_extension is not false or not v_policy.signup_enabled or not exists (
        select 1 from auth.users u join gather_private.trial_eligibility e on e.owner_id=u.id
        where u.id=v_owner and u.email_confirmed_at is not null
      ) or (select count(*) from gather_private.public_trial_members)>=v_policy.account_limit then
        return jsonb_build_object('state','unavailable');
      end if;
      insert into gather_private.public_trial_members(owner_id,expires_at)
        values(v_owner,clock_timestamp()+interval '24 hours') returning * into v_member;
      insert into gather_private.source_quotas(owner_id,source_limit,used)
        values(v_owner,v_policy.source_limit,0) on conflict do nothing;
    end if;
  end if;

  if v_member.expires_at is null then return jsonb_build_object('state','pilot'); end if;
  v_now:=clock_timestamp();
  if v_member.expires_at>v_now then
    return jsonb_build_object('state','active','expires_at',v_member.expires_at,'server_at',v_now);
  end if;
  if p_request_extension is true and v_member.extension_requested_at is null then
    update gather_private.public_trial_members set extension_requested_at=v_now
      where owner_id=v_owner and expires_at<=v_now and extension_requested_at is null;
    select * into v_member from gather_private.public_trial_members where owner_id=v_owner;
    if v_member.expires_at>v_now then
      return jsonb_build_object('state','active','expires_at',v_member.expires_at,'server_at',v_now);
    end if;
  end if;
  return jsonb_build_object('state',case when v_member.extension_requested_at is null
    then 'expired' else 'pending' end);
end $$;
revoke all on function public.gather_trial_access(boolean) from public,anon,authenticated;
grant execute on function public.gather_trial_access(boolean) to authenticated;

-- Preserve the response shape expected by existing desktop/API revisions.
create or replace function public.enroll_public_trial() returns jsonb
language sql security definer set search_path='' as $$
  select jsonb_build_object('enabled',(public.gather_trial_access(false)->>'state') in ('active','pilot'))
$$;

create function gather_private.approve_trial_extension(p_owner uuid,p_requested_at timestamptz)
returns timestamptz language sql set search_path='' as $$
  update gather_private.public_trial_members
  set expires_at=statement_timestamp()+interval '24 hours', extension_requested_at=null
  where owner_id=p_owner and extension_requested_at=p_requested_at and expires_at<=statement_timestamp()
  returning expires_at
$$;
revoke all on function gather_private.approve_trial_extension(uuid,timestamptz)
  from public,anon,authenticated,gather_ingestion_coordinator,gather_ingestion_worker;

create function public.gather_check_trial_request() returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or trim(both '/' from current_setting('request.path',true)) in
      ('rpc/gather_trial_access','rpc/enroll_public_trial') then
    return;
  end if;
  if not public.gather_current_trial_allowed() then
    raise exception 'trial_expired' using errcode='42501';
  end if;
end $$;
revoke all on function public.gather_check_trial_request() from public,anon,authenticated;
grant execute on function public.gather_check_trial_request() to anon,authenticated,service_role;

-- A project can register one Data API hook. Leave any existing hook intact.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_db_role_setting s, unnest(s.setconfig) c
    where s.setrole='authenticator'::regrole and c like 'pgrst.db_pre_request=%'
  ) then
    raise exception 'existing_data_api_pre_request';
  end if;
end $$;
alter role authenticator set pgrst.db_pre_request to 'public.gather_check_trial_request';
notify pgrst,'reload config';
notify pgrst,'reload schema';

-- Storage does not execute the Data API's hook.
create policy gather_trial_original_window on storage.objects
  as restrictive for select to authenticated
  using (bucket_id<>'gather-originals' or (select public.gather_current_trial_allowed()));

create or replace function gather_private.automatic_text_actions()
returns table(job_id uuid,due timestamptz,created_at timestamptz)
language sql set search_path='' as $$
  select j.id,case when j.state='processing' then j.lease_expires_at else j.next_attempt_at end,j.created_at
  from gather_private.automatic_text_jobs a join gather_private.ingestion_jobs j on j.id=a.job_id
  join gather_private.ingestion_targets t on t.version_id=j.version_id
  join public.sources s on s.id=j.source_id
  where s.deleted_at is null and j.state in ('queued','processing')
    and public.gather_trial_window_allows(j.owner_id)
    and (j.attempts<a.requested_attempt or a.quota_resume or (a.auto_retry and j.attempts=3 and j.state='processing'))
$$;

create or replace function gather_private.authorize_trial_job(p_job uuid,p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare job gather_private.ingestion_jobs;
begin
  job:=gather_private.lock_live_job(p_job,p_token);
  return exists (select 1 from gather_private.public_trial_members where owner_id=job.owner_id)
    and public.gather_trial_window_allows(job.owner_id);
end $$;

create or replace function gather_private.claim_automatic_text_job(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
  if p_job is null or not pg_try_advisory_xact_lock(714011,1) then return null; end if;
  select j.source_id into sid from gather_private.ingestion_jobs j where j.id=p_job;
  perform 1 from public.sources where id=sid for update;
  perform 1 from gather_private.ingestion_jobs j join gather_private.automatic_text_jobs a on a.job_id=j.id
    where j.id=p_job and public.gather_trial_window_allows(j.owner_id)
      and (j.attempts<a.requested_attempt or (a.quota_resume and j.next_attempt_at<=clock_timestamp()) or
        (a.auto_retry and j.attempts=3 and j.state='processing'
          and j.lease_expires_at<=clock_timestamp())) for update of j;
  if not found then return null; end if;
  return gather_private.claim_text_job_internal(p_job);
end $$;

create or replace function gather_private.trial_query_usage(p_charge boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.gather_trial_window_allows(auth.uid()) then
    raise exception 'trial_expired' using errcode='42501';
  end if;
  return gather_private.trial_model_usage(auth.uid(), p_charge);
end $$;

create or replace function gather_private.charge_trial_document(p_job uuid,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job gather_private.ingestion_jobs; result jsonb;
begin
  job:=gather_private.lock_live_job(p_job,p_token);
  if not public.gather_trial_window_allows(job.owner_id) then
    raise exception 'trial_expired' using errcode='42501';
  end if;
  result:=gather_private.trial_model_usage(job.owner_id,true);
  if job.lease_expires_at<=clock_timestamp() then
    raise exception 'stale_lease' using errcode='55000';
  end if;
  return result;
end $$;

commit;
