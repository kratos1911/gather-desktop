begin;

create table gather_private.photo_visuals (
  version_id uuid primary key references public.source_versions(id) on delete cascade,
  revision text not null check(revision='75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2'),
  labels jsonb not null check(jsonb_typeof(labels)='array' and jsonb_array_length(labels)<=10),
  thumbnail_base64 text not null check(length(thumbnail_base64) between 4 and 10924
    and thumbnail_base64 ~ '^[A-Za-z0-9+/]+={0,2}$')
);
alter table gather_private.photo_visuals enable row level security;
alter table gather_private.photo_visuals force row level security;
revoke all on gather_private.photo_visuals from public, anon, authenticated,
  gather_ingestion_worker, gather_ingestion_coordinator;

alter table gather_private.staged_text drop constraint staged_text_expected_count_check;
alter table gather_private.staged_text add constraint staged_text_expected_count_check
  check(expected_count between 1 and 256 or (expected_count=0 and body=''));

create function gather_private.stage_photo_visual(p_job uuid, p_token uuid, p_photo jsonb, p_visual_only boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare j gather_private.ingestion_jobs%rowtype; raw bytea; metadata gather_private.photo_visuals%rowtype;
begin
  j:=gather_private.lock_live_job(p_job,p_token);
  if j.media_type not in ('image/jpeg','image/png') or p_visual_only is null
    or jsonb_typeof(p_photo->'labels') is distinct from 'array' then
    raise exception 'invalid_input' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(p_photo->'labels') as elem(value)
      where jsonb_typeof(elem.value)<>'string' or length(elem.value #>> '{}') not between 1 and 48) then
    raise exception 'invalid_input' using errcode='22023';
  end if;
  insert into gather_private.photo_visuals values(j.version_id,p_photo->>'revision',
    p_photo->'labels',p_photo->>'thumbnail_base64') on conflict(version_id) do nothing;
  select * into metadata from gather_private.photo_visuals where version_id=j.version_id;
  if (metadata.revision,metadata.labels,metadata.thumbnail_base64)
      is distinct from (p_photo->>'revision',p_photo->'labels',p_photo->>'thumbnail_base64') then
    raise exception 'invalid_input' using errcode='22023';
  end if;
  if p_visual_only then
    select original into strict raw from gather_private.job_originals where version_id=j.version_id;
    insert into gather_private.staged_text values(j.version_id,raw,'',sha256(convert_to('[]','UTF8')),0)
      on conflict(version_id) do nothing;
    if not exists(select 1 from gather_private.staged_text s where s.version_id=j.version_id and s.expected_count=0) then
      raise exception 'invalid_input' using errcode='22023';
    end if;
  end if;
  return j.version_id;
end $$;
revoke all on function gather_private.stage_photo_visual(uuid,uuid,jsonb,boolean)
  from public,anon,authenticated,gather_ingestion_coordinator;
grant execute on function gather_private.stage_photo_visual(uuid,uuid,jsonb,boolean) to gather_ingestion_worker;

create function public.list_published_photo_visuals(p_versions uuid[])
returns jsonb language sql security definer stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('version_id', v.version_id, 'labels', v.labels,
    'thumbnail_base64',v.thumbnail_base64,'has_text',t.expected_count>0)), '[]'::jsonb)
  from gather_private.published_sources p
  join gather_private.photo_visuals v on v.version_id=p.version_id
  join public.sources s on s.id=p.source_id
  join gather_private.staged_text t on t.version_id=p.version_id
  where s.owner_id=auth.uid() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and v.version_id=any(p_versions)
$$;
revoke all on function public.list_published_photo_visuals(uuid[]) from public,anon;
grant execute on function public.list_published_photo_visuals(uuid[]) to authenticated;

create or replace function public.open_published_text(p_source uuid,p_version uuid)
returns table(source_id uuid,version_id uuid,title text,source_sha256 text,
  parser_version text,chunker_version text,model_id text,model_revision text,
  dimensions integer,body text,passages jsonb)
language sql security definer set search_path='' stable as $$
  select s.id,p.version_id,s.title,v.content_sha256,v.parser_version,j.chunker_version,
    j.model_id,j.model_revision,j.dimensions,t.body,
    (select jsonb_agg(jsonb_build_object('id',c.passage_id,'start',c.start_offset,'end',c.end_offset)
      order by c.ordinal) from gather_private.staged_passages c where c.version_id=p.version_id)
  from gather_private.published_sources p
  join public.sources s on s.id=p.source_id
  join public.source_versions v on v.id=p.version_id
  join gather_private.ingestion_jobs j on j.id=p.job_id
  join gather_private.staged_text t on t.version_id=p.version_id
  where s.id=p_source and p.version_id=p_version and s.owner_id=auth.uid() and s.deleted_at is null and t.expected_count>0
$$;

commit;
