-- Synthetic labels and captions exercise the published tags contract.
do $$
declare
  owner_id uuid:=gen_random_uuid(); foreign_owner uuid:=gen_random_uuid();
  receipt jsonb; sid uuid; vid uuid; jid uuid; token uuid;
  tags jsonb; visuals jsonb; index integer;
  refused boolean:=false;
begin
  if has_table_privilege('authenticated','gather_private.dismissed_image_tags','select')
    or has_function_privilege('authenticated','gather_private.effective_library_tags(uuid)','execute') then
    raise exception 'Image tag internals exposed';
  end if;
  if exists(select 1 from gather_private.image_tag_candidates('["dog"]','A painting without a dog.') c
    where c.corroborated or c.tag_key='painting') then raise exception 'Negated caption promoted'; end if;
  if not exists(select 1 from gather_private.image_tag_candidates('["cats"]','Two cartoon cats with eyes and noses on a yellow background.') c
    where c.tag_key='cats' and c.corroborated) or not exists(
      select 1 from gather_private.image_tag_candidates('["cats"]','Two cartoon cats with eyes and noses on a yellow background.') c
      where c.tag_key='cartoon' and not c.corroborated) then
    raise exception 'Florence cartoon caption does not feed the current image tags';
  end if;
  if (select count(*) from gather_private.image_tag_candidates('["cats"]','Two cartoon faces with eyes and noses on a yellow background.') c
      where c.tag_key in ('cats','cartoon') and not c.corroborated)<>2 then
    raise exception 'Optimized Florence caption and classifier suggestions missing';
  end if;
  insert into auth.users values(owner_id),(foreign_owner);
  insert into gather_private.source_quotas values(owner_id,2,0);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);

  set local role gather_ingestion_coordinator;
  receipt:=gather_private.submit_automatic_text(gen_random_uuid(),'image-tags.png',decode('89504e470d0a1a0a00ff','hex'),
    'image/png','image-tesseract-5.5.0-eng-v1','token-512-overlap64-v1',
    'Qwen/Qwen3-Embedding-0.6B','pinned-test-revision',512,null);
  sid:=(receipt->>'source_id')::uuid;
  vid:=(receipt->>'version_id')::uuid;
  jid:=(receipt->>'job_id')::uuid;
  set local role gather_ingestion_worker;
  token:=(gather_private.claim_target_text_job(jid)->>'lease_token')::uuid;
  perform gather_private.stage_photo_visual(jid,token,
    '{"revision":"75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2","labels":["dog","beach"],"thumbnail_base64":"/9j/AA=="}',true);
  begin
    perform gather_private.stage_photo_description_versioned(jid,token,'Unknown model','unverified');
  exception when sqlstate '22023' then refused:=true;
  end;
  if not refused then raise exception 'Unpinned caption revision accepted'; end if;
  perform gather_private.stage_photo_description_versioned(jid,token,'A cartoon showing two dogs beside a bus.',
    'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f');
  reset role;
  if (select model_revision from gather_private.photo_descriptions where version_id=vid)
    is distinct from 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f' then
    raise exception 'New caption model provenance incorrect';
  end if;
  set local role gather_ingestion_worker;
  if gather_private.stage_photo_description(jid,token,'Stale legacy retry')->>'description'
    is distinct from 'A cartoon showing two dogs beside a bus.' then
    raise exception 'Legacy retry overwrote the new caption';
  end if;
  raise notice 'PASS: a new caption records its pinned model and a legacy retry preserves it';
  set local role authenticated;
  if exists(select 1 from public.list_library_tags(array[sid])) or
    public.list_published_photo_visuals(array[vid])<>'[]'::jsonb then
    raise exception 'Staged tags or suggestions exposed';
  end if;
  set local role gather_ingestion_worker;
  perform gather_private.publish_text(jid,token);
  set local role authenticated;
  tags:=(select a.tags from public.list_library_item_annotations(array[sid]) a);
  visuals:=public.list_published_photo_visuals(array[vid]);
  if tags is distinct from '["Dog"]'::jsonb or
    (visuals->0->'suggested_tags') is distinct from '["Bus","Beach","Cartoon"]'::jsonb then
    raise exception 'Corroborated or suggested tags incorrect';
  end if;
  raise notice 'PASS: published image gains corroborated tags and single-signal suggestions';

  perform set_config('request.jwt.claim.sub',foreign_owner::text,true);
  if exists(select 1 from public.list_library_tags(array[sid])) or
    public.list_published_photo_visuals(array[vid])<>'[]'::jsonb or
    public.change_library_tag(sid,'Dog',false) is not null then
    raise exception 'Foreign image metadata exposed';
  end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  tags:=public.change_library_tag(sid,'Dog',false)->'tags';
  if tags is distinct from '[]'::jsonb or
    exists(select 1 from public.list_library_tags(array[sid])) then
    raise exception 'Removed automatic tag reappeared';
  end if;
  if public.change_library_tag(sid,'dog',true)->'tags' is distinct from '["dog"]'::jsonb or
    public.change_library_tag(sid,'Cartoon',true)->'tags' is distinct from '["Cartoon","dog"]'::jsonb then
    raise exception 'Manual and restored tags incorrect';
  end if;
  raise notice 'PASS: removal persists across reads and users can restore or add tags';

  for index in 1..14 loop
    perform public.change_library_tag(sid,'custom '||index,true);
  end loop;
  if public.change_library_tag(sid,'overflow',true) is distinct from '{"error":"tag_limit"}'::jsonb or
    (select jsonb_array_length(item.tags) from public.list_library_tags(array[sid]) item) is distinct from 16 then
    raise exception 'Tag count contract changed';
  end if;
  perform public.change_library_tag(sid,'dog',false);
  if not public.request_source_deletion(sid) then raise exception 'Deletion failed'; end if;
  if exists(select 1 from public.list_library_tags(array[sid]))
    or public.list_published_photo_visuals(array[vid])<>'[]'::jsonb then
    raise exception 'Deleted tags visible';
  end if;
  if not public.complete_source_cleanup(sid) then raise exception 'Cleanup failed'; end if;
  reset role;
  if exists(select 1 from gather_private.dismissed_image_tags where source_id=sid) then
    raise exception 'Image tag override survived source cleanup';
  end if;
  raise notice 'PASS: tag limits, source deletion and cleanup remain enforced';
end $$;
