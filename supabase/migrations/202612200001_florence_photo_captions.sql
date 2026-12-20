begin;

alter table gather_private.photo_descriptions drop constraint photo_descriptions_model_revision_check;
alter table gather_private.photo_descriptions add constraint photo_descriptions_model_revision_check
  check(model_revision in ('077550ae0729f9af280c9d885ea9b0380fc8e815',
                          'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f'));

create function gather_private.stage_photo_description_versioned(
  p_job uuid,p_token uuid,p_description text,p_revision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j gather_private.ingestion_jobs;
begin
  j:=gather_private.lock_live_job(p_job,p_token);
  if j.media_type not in ('image/png','image/jpeg') or p_revision is null or
    p_revision not in ('077550ae0729f9af280c9d885ea9b0380fc8e815',
                      'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f') then
    raise exception 'invalid_photo_description' using errcode='22023';
  end if;
  insert into gather_private.photo_descriptions(version_id,model_revision,description)
  values(j.version_id,p_revision,p_description) on conflict(version_id) do nothing;
  return gather_private.read_photo_description(p_job,p_token);
end $$;

create or replace function gather_private.stage_photo_description(p_job uuid,p_token uuid,p_description text)
returns jsonb language sql security definer set search_path='' as $$
  select gather_private.stage_photo_description_versioned(p_job,p_token,p_description,
    '077550ae0729f9af280c9d885ea9b0380fc8e815')
$$;

revoke all on function gather_private.stage_photo_description_versioned(uuid,uuid,text,text)
  from public,anon,authenticated,gather_ingestion_coordinator,gather_ingestion_worker;
grant execute on function gather_private.stage_photo_description_versioned(uuid,uuid,text,text)
  to gather_ingestion_worker;

commit;
