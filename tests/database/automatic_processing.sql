-- Synthetic SQL fixtures; no real Auth session, inference or hosted data.
begin;
create function pg_temp.check_it(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end $$;
insert into auth.users values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
insert into gather_private.source_quotas values('00000000-0000-0000-0000-000000000001',4,0),('00000000-0000-0000-0000-000000000002',2,0);
set local role gather_ingestion_coordinator;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select gather_private.submit_text('11111111-1111-1111-1111-111111111111','Old',convert_to('Old note','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256) as item \gset old_
select gather_private.submit_automatic_text('11111111-1111-1111-1111-111111111111','Old',convert_to('Old note','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256) as item \gset replay_
select pg_temp.check_it(not (:'replay_item'::jsonb->>'automatic_processing')::boolean,'retrying an older manual import does not enroll it');
select gather_private.submit_automatic_text('22222222-2222-2222-2222-222222222222','New',convert_to('New note','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256) as item \gset new_
select pg_temp.check_it(gather_private.submit_automatic_text('22222222-2222-2222-2222-222222222222','New',convert_to('New note','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256)=:'new_item'::jsonb,'duplicate import returns the same automatic job');
reset role;
select pg_temp.check_it((select count(*)=1 from gather_private.automatic_text_jobs),'one durable intent and no legacy sweep');
select pg_temp.check_it((select relrowsecurity from pg_class where oid='gather_private.automatic_text_jobs'::regclass)
  and not exists(select 1 from pg_policy where polrelid='gather_private.automatic_text_jobs'::regclass),'RLS enabled with no client policies');
select pg_temp.check_it(not has_table_privilege('authenticated','gather_private.automatic_text_jobs','SELECT')
  and not has_table_privilege('gather_ingestion_worker','gather_private.automatic_text_jobs','UPDATE'),'intent table is private');
select pg_temp.check_it(not has_function_privilege('authenticated','gather_private.claim_automatic_text_job(uuid)','execute')
  and not has_function_privilege('gather_ingestion_coordinator','gather_private.next_automatic_text_job()','execute')
  and not has_function_privilege('gather_ingestion_worker','gather_private.submit_automatic_text(uuid,text,bytea,text,text,text,text,text,integer,uuid)','execute'),'role separation');
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job()=(:'new_item'::jsonb->>'job_id')::uuid,'durable new job recoverable after reconnect');
select gather_private.claim_automatic_text_job((:'new_item'::jsonb->>'job_id')::uuid) as value \gset claim_
select pg_temp.check_it(gather_private.claim_automatic_text_job((:'new_item'::jsonb->>'job_id')::uuid) is null,'second claim cannot consume another attempt');
select gather_private.fail_text_job((:'claim_value'::jsonb->>'id')::uuid,(:'claim_value'::jsonb->>'lease_token')::uuid,'timeout');
reset role;
update gather_private.ingestion_jobs set next_attempt_at=clock_timestamp()-interval '1 second' where id=(:'new_item'::jsonb->>'job_id')::uuid;
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job() is null,'no automatic retry after failed inference');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
select pg_temp.check_it(not public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,1),'another user cannot trigger recovery');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select pg_temp.check_it(not public.request_automatic_processing((:'old_item'::jsonb->>'source_id')::uuid,(:'old_item'::jsonb->>'job_id')::uuid,0),'old manual source cannot enter automatic recovery');
select pg_temp.check_it(not public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'old_item'::jsonb->>'job_id')::uuid,1),'wrong displayed job cannot recover a replacement');
select pg_temp.check_it(public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,1),'owner can explicitly authorize one retry');
select pg_temp.check_it(public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,1),'retrying the recovery request is idempotent');
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'new_item'::jsonb->>'job_id')::uuid) as value \gset second_
select pg_temp.check_it((:'second_value'::jsonb->>'attempts')::integer=2,'only one additional attempt authorized');
reset role;
update gather_private.ingestion_jobs set lease_started_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute'
  where id=(:'new_item'::jsonb->>'job_id')::uuid;
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job() is null,'expired interrupted attempt requires explicit recovery');
set local role authenticated;
select pg_temp.check_it(not public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,1),'late duplicate recovery cannot authorize a later attempt');
select pg_temp.check_it(public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,2),'owner authorizes recovery after lease expiry');
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'new_item'::jsonb->>'job_id')::uuid) as value \gset third_
select pg_temp.check_it((:'third_value'::jsonb->>'attempts')::integer=3,'three-attempt ceiling retained');
select gather_private.fail_text_job((:'third_value'::jsonb->>'id')::uuid,(:'third_value'::jsonb->>'lease_token')::uuid,'timeout');
set local role authenticated;
select pg_temp.check_it(not public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,3),'exhausted job cannot be reset');
select public.request_source_deletion((:'new_item'::jsonb->>'source_id')::uuid);
select pg_temp.check_it(not public.request_automatic_processing((:'new_item'::jsonb->>'source_id')::uuid,(:'new_item'::jsonb->>'job_id')::uuid,2),'deleted source cannot be restarted');
reset role;
select pg_temp.check_it((select attempts=0 from gather_private.ingestion_jobs where id=(:'old_item'::jsonb->>'job_id')::uuid),'older job attempt count untouched');
select gather_private.finish_source_cleanup((:'new_item'::jsonb->>'source_id')::uuid);
select pg_temp.check_it((select count(*)=0 from gather_private.automatic_text_jobs),'cleanup removes intent through existing cascade');

set local role gather_ingestion_coordinator;
select pg_temp.check_it(not (gather_private.submit_retrying_text('11111111-1111-1111-1111-111111111111','Old',convert_to('Old note','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256)->>'automatic_processing')::boolean,
  'new retry policy does not enroll a legacy replay');
select gather_private.submit_retrying_text('33333333-3333-3333-3333-333333333333','Retry',convert_to('Retry note','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256) as item \gset retry_
reset role;
select pg_temp.check_it((select auto_retry and requested_attempt=3 from gather_private.automatic_text_jobs
  where job_id=(:'retry_item'::jsonb->>'job_id')::uuid),'new opted-in upload durably schedules the existing attempt allowance');
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'retry_item'::jsonb->>'job_id')::uuid) as value \gset retry_first_
select pg_temp.check_it(gather_private.fail_text_job((:'retry_first_value'::jsonb->>'id')::uuid,
  (:'retry_first_value'::jsonb->>'lease_token')::uuid,'timeout')='queued','transient failure queues the same job');
select pg_temp.check_it(gather_private.next_automatic_text_job() is null and gather_private.automatic_retry_delay() between 1 and 10,
  'dispatcher gets a bounded wake time while the retry backs off');
reset role;
update gather_private.ingestion_jobs set next_attempt_at=clock_timestamp()-interval '1 second'
  where id=(:'retry_item'::jsonb->>'job_id')::uuid;
set local role authenticated;
select pg_temp.check_it((select processing_health='scheduled' from public.source_processing_health((:'retry_item'::jsonb->>'source_id')::uuid)),
  'owner can see the scheduled retry');
select pg_temp.check_it(public.request_automatic_processing((:'retry_item'::jsonb->>'source_id')::uuid,
  (:'retry_item'::jsonb->>'job_id')::uuid,1),'older client recovery can wake a due retry');
reset role;
select pg_temp.check_it((select requested_attempt=3 from gather_private.automatic_text_jobs
  where job_id=(:'retry_item'::jsonb->>'job_id')::uuid),'older client cannot lower durable retry intent');
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job()=(:'retry_item'::jsonb->>'job_id')::uuid,'due retry is selected without an owner click');
select gather_private.claim_automatic_text_job((:'retry_item'::jsonb->>'job_id')::uuid) as value \gset retry_second_
reset role;
update gather_private.ingestion_jobs set lease_started_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute'
  where id=(:'retry_item'::jsonb->>'job_id')::uuid;
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job()=(:'retry_item'::jsonb->>'job_id')::uuid,'expired worker claim is automatically recoverable');
select gather_private.claim_automatic_text_job((:'retry_item'::jsonb->>'job_id')::uuid) as value \gset retry_third_
select pg_temp.check_it((:'retry_third_value'::jsonb->>'attempts')::integer=3 and
  (:'retry_third_value'::jsonb->>'lease_token')<>(:'retry_second_value'::jsonb->>'lease_token'),'retry claims a new lease on the same job');
reset role;
update gather_private.ingestion_jobs set lease_started_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute'
  where id=(:'retry_item'::jsonb->>'job_id')::uuid;
set local role authenticated;
select pg_temp.check_it((select processing_health='exhausted' from public.source_processing_health((:'retry_item'::jsonb->>'source_id')::uuid)),
  'a final expired attempt displays exhausted immediately');
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.claim_automatic_text_job((:'retry_item'::jsonb->>'job_id')::uuid) is null,
  'final expired attempt is finalized without a fourth claim');
select pg_temp.check_it(gather_private.automatic_retry_delay() is null,'exhausted jobs stop the retry timer');
reset role;
select pg_temp.check_it((select state='failed' and attempts=3 and error_code='lease_expired'
  from gather_private.ingestion_jobs where id=(:'retry_item'::jsonb->>'job_id')::uuid),'exhausted lease is durably failed');
update gather_private.ingestion_jobs set state='processing',attempts=2,lease_token=gen_random_uuid(),
  lease_started_at=clock_timestamp()-interval '2 minutes',lease_expires_at=clock_timestamp()-interval '1 minute'
  where id=(:'old_item'::jsonb->>'job_id')::uuid;
set local role authenticated;
select pg_temp.check_it((select processing_health='interrupted' and not can_resume
  from public.source_processing_health((:'old_item'::jsonb->>'source_id')::uuid)),
  'expired legacy job reports interrupted with recovery unavailable');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
select pg_temp.check_it(not exists(select 1 from public.source_processing_health((:'retry_item'::jsonb->>'source_id')::uuid)),
  'processing health is owner-scoped');
reset role;
select pg_temp.check_it(not has_function_privilege('authenticated','gather_private.automatic_retry_delay()','execute'),
  'clients cannot inspect global retry times');

set local role gather_ingestion_coordinator;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select gather_private.submit_retrying_text('44444444-4444-4444-4444-444444444444','Recoverable',convert_to('Recovered text','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256) as item \gset recover_
select gather_private.submit_retrying_text('55555555-5555-5555-5555-555555555555','Invalid',convert_to('Rejected text','UTF8'),
  'text/plain','utf8-plain-v1','fixture','synthetic','v1',256) as item \gset invalid_
set local role gather_ingestion_worker;
select gather_private.claim_automatic_text_job((:'invalid_item'::jsonb->>'job_id')::uuid) as value \gset invalid_first_
select pg_temp.check_it(gather_private.fail_text_job((:'invalid_first_value'::jsonb->>'id')::uuid,
  (:'invalid_first_value'::jsonb->>'lease_token')::uuid,'invalid_input')='failed','permanent failure is terminal on its first attempt');
select gather_private.claim_automatic_text_job((:'recover_item'::jsonb->>'job_id')::uuid) as value \gset recover_first_
select gather_private.fail_text_job((:'recover_first_value'::jsonb->>'id')::uuid,
  (:'recover_first_value'::jsonb->>'lease_token')::uuid,'temporarily_unavailable');
reset role;
update gather_private.ingestion_jobs set next_attempt_at=clock_timestamp()-interval '1 second'
  where id=(:'recover_item'::jsonb->>'job_id')::uuid;
set local role gather_ingestion_worker;
select pg_temp.check_it(gather_private.next_automatic_text_job()=(:'recover_item'::jsonb->>'job_id')::uuid,
  'temporary failure recovers while permanent input stays out of the queue');
select gather_private.claim_automatic_text_job((:'recover_item'::jsonb->>'job_id')::uuid) as value \gset recover_second_
select gather_private.stage_text((:'recover_second_value'::jsonb->>'id')::uuid,
  (:'recover_second_value'::jsonb->>'lease_token')::uuid,convert_to('Recovered text','UTF8'),'text/plain',
  jsonb_build_array(jsonb_build_object('id',repeat('b',64),'start',0,'end',14)));
select gather_private.stage_vectors((:'recover_second_value'::jsonb->>'id')::uuid,
  (:'recover_second_value'::jsonb->>'lease_token')::uuid,'synthetic','v1',256,
  jsonb_build_array(jsonb_build_object('id',repeat('b',64),'vector',to_jsonb(array[1]||array_fill(0,array[255])))));
select gather_private.publish_text((:'recover_second_value'::jsonb->>'id')::uuid,
  (:'recover_second_value'::jsonb->>'lease_token')::uuid);
select pg_temp.check_it(gather_private.automatic_retry_delay() is null,'publication stops the automatic timer');
set local role authenticated;
select pg_temp.check_it(exists(select 1 from public.search_published_text(to_jsonb(array[1]||array_fill(0,array[255])),
  'synthetic','v1',256) where source_id=(:'recover_item'::jsonb->>'source_id')::uuid and body='Recovered text'),
  'retried job reaches searchable publication under its original source');
rollback;
