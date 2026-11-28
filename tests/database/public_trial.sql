begin;
create function pg_temp.check_it(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',label;end if;raise notice 'PASS: %',label;end $$;
create function pg_temp.denied(statement text,label text) returns void language plpgsql as $$
begin begin execute statement;exception when others then raise notice 'PASS: %',label;return;end;
raise exception 'FAIL: missing denial %',label;end $$;

select pg_temp.check_it((select count(*)=5 and bool_and(relrowsecurity) from pg_class
  where oid in ('gather_private.public_trial_policy'::regclass,'gather_private.trial_eligibility'::regclass,
    'gather_private.public_trial_members'::regclass,'gather_private.trial_model_policy'::regclass,
    'gather_private.trial_model_accounts'::regclass)),'trial account and quota tables enable row-level security');

insert into auth.users(id) values('00000000-0000-0000-0000-000000000801');
update gather_private.public_trial_policy set signup_enabled=true,account_limit=2;
select pg_temp.denied($sql$insert into auth.users(id,raw_user_meta_data) values('00000000-0000-0000-0000-000000000802',
  jsonb_build_object('date_of_birth',((clock_timestamp() at time zone 'UTC')::date-interval '18 years'+interval '1 day')::date::text))$sql$,
  'server rejects a signup one day below the minimum age');
select pg_temp.denied($sql$insert into auth.users(id) values('00000000-0000-0000-0000-000000000802')$sql$,
  'direct Auth creation cannot skip the age check');
insert into auth.users(id,raw_user_meta_data) values('00000000-0000-0000-0000-000000000802',
  jsonb_build_object('date_of_birth',((clock_timestamp() at time zone 'UTC')::date-interval '18 years')::date::text));
select pg_temp.check_it((select not raw_user_meta_data?'date_of_birth' from auth.users
  where id='00000000-0000-0000-0000-000000000802'),'birthday removed from the stored profile');
insert into auth.identities(user_id,identity_data)
  values('00000000-0000-0000-0000-000000000802','{"date_of_birth":"2000-01-01","email_verified":false}');
select pg_temp.check_it((select identity_data='{"email_verified":false}'::jsonb from auth.identities
  where user_id='00000000-0000-0000-0000-000000000802'),'signup identity retains other fields and strips the birthday');
update auth.identities set identity_data=identity_data||'{"date_of_birth":"2000-01-01","email_verified":true}'::jsonb
  where user_id='00000000-0000-0000-0000-000000000802';
select pg_temp.check_it((select identity_data='{"email_verified":true}'::jsonb from auth.identities
  where user_id='00000000-0000-0000-0000-000000000802'),'identity update cannot restore the birthday');
update auth.users set raw_user_meta_data='{"date_of_birth":"2000-01-01","display_name":"Fixture"}'
  where id='00000000-0000-0000-0000-000000000802';
select pg_temp.check_it((select raw_user_meta_data='{"display_name":"Fixture"}'::jsonb from auth.users
  where id='00000000-0000-0000-0000-000000000802'),'Auth profile update does not restore the birthday');
update auth.users set raw_user_meta_data='{"date_of_birth":"2000-01-01"}'
  where id='00000000-0000-0000-0000-000000000801';
select pg_temp.check_it((select raw_user_meta_data?'date_of_birth' from auth.users
  where id='00000000-0000-0000-0000-000000000801'),'non-trial Auth profile is outside the minimization scope');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000802',true);
set local role authenticated;
select pg_temp.check_it(public.enroll_public_trial()='{"enabled":false}'::jsonb,'unconfirmed email has no trial admission');
reset role;
update auth.users set email_confirmed_at=clock_timestamp() where id='00000000-0000-0000-0000-000000000802';
set local role authenticated;
select pg_temp.check_it(public.enroll_public_trial()='{"enabled":true}'::jsonb,'confirmed eligible account receives its own trial');
select pg_temp.check_it(public.enroll_public_trial()='{"enabled":true}'::jsonb,'trial admission is idempotent');
reset role;
select pg_temp.check_it((select source_limit=5 and used=0 from gather_private.source_quotas
  where owner_id='00000000-0000-0000-0000-000000000802'),'new account receives bounded source capacity');
insert into gather_private.trial_model_policy(singleton,daily_account_limit,monthly_service_limit) values(true,2,5);
set local role gather_ingestion_coordinator;
select gather_private.submit_retrying_text(gen_random_uuid(),'Large synthetic PDF',
  convert_to('%PDF-1.4'||repeat(' ',70000)||E'\n%%EOF','UTF8'),'application/pdf','pdf-pypdf6.21.4-text-v1',
  'fixture','synthetic','v1',256) as item \gset saved_
reset role;
select pg_temp.check_it((select input_bytes>65536 from gather_private.ingestion_jobs
  where id=(:'saved_item'::jsonb->>'job_id')::uuid),'trial stores a PDF beyond the private 64 KiB limit');
select pg_temp.denied($sql$select gather_private.check_trial_storage('00000000-0000-0000-0000-000000000802',8388608)$sql$,
  'retained original bytes count against the account storage limit');
update gather_private.public_trial_policy set service_bytes=2097152;
select pg_temp.denied($sql$select gather_private.check_trial_storage('00000000-0000-0000-0000-000000000802',2097152)$sql$,
  'shared storage limit is enforced independently of account space');
update gather_private.public_trial_policy set service_bytes=67108864,account_limit=1;
select pg_temp.denied($sql$insert into auth.users(id,raw_user_meta_data) values('00000000-0000-0000-0000-000000000803','{"date_of_birth":"2000-01-01"}')$sql$,
  'registration capacity rejects further accounts at the server');
select pg_temp.check_it(gather_private.import_size_limit('00000000-0000-0000-0000-000000000801','application/pdf')=65536,
  'unenrolled account keeps the private size limit');
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'saved_item'::jsonb->>'job_id')::uuid) as item \gset claim_
select pg_temp.check_it(gather_private.authorize_trial_job((:'claim_item'::jsonb->>'id')::uuid,
  (:'claim_item'::jsonb->>'lease_token')::uuid),'worker authorization binds the trial to a current lease');
select gather_private.charge_trial_document((:'claim_item'::jsonb->>'id')::uuid,(:'claim_item'::jsonb->>'lease_token')::uuid);
select gather_private.charge_trial_document((:'claim_item'::jsonb->>'id')::uuid,(:'claim_item'::jsonb->>'lease_token')::uuid);
select pg_temp.check_it(gather_private.charge_trial_document((:'claim_item'::jsonb->>'id')::uuid,
  (:'claim_item'::jsonb->>'lease_token')::uuid)->>'state'='trial_quota_exhausted','model charging stops at the durable account allowance');
select gather_private.pause_trial_job((:'claim_item'::jsonb->>'id')::uuid,
  (:'claim_item'::jsonb->>'lease_token')::uuid,'trial_quota_exhausted');
select pg_temp.check_it(gather_private.next_automatic_text_job() is null,'quota pause respects its future reset deadline');
set local role authenticated;
select pg_temp.check_it((select processing_health='quota' from public.source_processing_health((:'saved_item'::jsonb->>'source_id')::uuid)),
  'owner sees a quota pause instead of a processing failure');
reset role;
update gather_private.ingestion_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=(:'saved_item'::jsonb->>'job_id')::uuid;
update gather_private.trial_model_accounts set usage_date=current_date-1 where owner_id='00000000-0000-0000-0000-000000000802';
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'saved_item'::jsonb->>'job_id')::uuid) as item \gset resumed_
select pg_temp.check_it((:'resumed_item'::jsonb->>'attempts')::integer=1,'quota resumption preserves the attempt count');
select pg_temp.check_it(gather_private.charge_trial_document((:'resumed_item'::jsonb->>'id')::uuid,
  (:'resumed_item'::jsonb->>'lease_token')::uuid)->>'state'='available','the reset allowance permits continued processing');
reset role;
update gather_private.ingestion_jobs set attempts=3 where id=(:'saved_item'::jsonb->>'job_id')::uuid;
set local role gather_ingestion_worker;
select gather_private.pause_trial_job((:'resumed_item'::jsonb->>'id')::uuid,
  (:'resumed_item'::jsonb->>'lease_token')::uuid,'trial_capacity_exhausted');
reset role;
select pg_temp.check_it((select next_attempt_at=(date_trunc('month',clock_timestamp() at time zone 'UTC')+interval '1 month') at time zone 'UTC'
  from gather_private.ingestion_jobs where id=(:'saved_item'::jsonb->>'job_id')::uuid),'shared allowance pause uses the next UTC month');
update gather_private.ingestion_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=(:'saved_item'::jsonb->>'job_id')::uuid;
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'saved_item'::jsonb->>'job_id')::uuid) as item \gset final_
select pg_temp.check_it((:'final_item'::jsonb->>'attempts')::integer=3,'quota reset resumes the final attempt without creating attempt four');
reset role;
select pg_temp.check_it(not has_function_privilege('anon','public.enroll_public_trial()','execute')
  and not has_function_privilege('authenticated','gather_private.pause_trial_job(uuid,uuid,text)','execute'),
  'anonymous admission and direct client quota changes denied');

select pg_temp.check_it((select expires_at>clock_timestamp()+interval '23 hours 59 minutes'
    and expires_at<=clock_timestamp()+interval '24 hours' from gather_private.public_trial_members
    where owner_id='00000000-0000-0000-0000-000000000802'),'first enrollment starts a bounded 24-hour window');
update gather_private.public_trial_members set expires_at=statement_timestamp()-interval '1 second'
  where owner_id='00000000-0000-0000-0000-000000000802';
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job() is null
    and gather_private.claim_automatic_text_job((:'saved_item'::jsonb->>'job_id')::uuid) is null
    and not gather_private.authorize_trial_job((:'final_item'::jsonb->>'id')::uuid,
      (:'final_item'::jsonb->>'lease_token')::uuid),
  'expired owners cannot start new worker work');
select pg_temp.denied(format('select gather_private.charge_trial_document(%L,%L)',
    :'final_item'::jsonb->>'id',:'final_item'::jsonb->>'lease_token'),
  'a live lease cannot spend on behalf of an expired owner');
reset role;
set local role authenticated;
select pg_temp.check_it(public.enroll_public_trial()='{"enabled":false}'::jsonb,
  'old clients cannot use an expired trial');
select set_config('request.path','/rpc/read_published_original',true);
select pg_temp.denied('select public.gather_check_trial_request()','Data API rejects expired access with the same identity');
select pg_temp.check_it(not public.gather_current_trial_allowed(),'Storage access predicate denies expired owners');
select set_config('request.path','/rpc/gather_trial_access',true);
select public.gather_check_trial_request();
select pg_temp.check_it(public.gather_trial_access(false)->>'state'='expired','expiry status remains available');
select pg_temp.check_it(public.gather_trial_access(true)->>'state'='pending','expired user can request an extension');
select pg_temp.check_it(public.gather_trial_access(true)->>'state'='pending',
  'duplicate requests stay pending');
select pg_temp.denied(
  $$select gather_private.approve_trial_extension('00000000-0000-0000-0000-000000000802',clock_timestamp())$$,
  'approval is operator-only');
reset role;
select extension_requested_at as at from gather_private.public_trial_members
  where owner_id='00000000-0000-0000-0000-000000000802' \gset extension_
select pg_temp.check_it(gather_private.approve_trial_extension(
  '00000000-0000-0000-0000-000000000802',(:'extension_at')::timestamptz-interval '1 second') is null,
  'stale approval cannot renew an account');
select pg_temp.check_it(gather_private.approve_trial_extension(
  '00000000-0000-0000-0000-000000000802',:'extension_at') is not null,'operator can approve a pending request');
select pg_temp.check_it(gather_private.approve_trial_extension(
  '00000000-0000-0000-0000-000000000802',:'extension_at') is null,'replaying approval cannot extend the window');
set local role authenticated;
select pg_temp.check_it(public.enroll_public_trial()='{"enabled":true}'::jsonb
    and public.gather_current_trial_allowed(),'same owner regains access after approval');
reset role;
insert into gather_private.public_trial_members(owner_id) values('00000000-0000-0000-0000-000000000801');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000801',true);
set local role authenticated;
select pg_temp.check_it(public.gather_trial_access(false)='{"state":"pilot"}'::jsonb
    and public.gather_current_trial_allowed(),'existing pilot accounts remain eligible without an expiry');
reset role;
rollback;
