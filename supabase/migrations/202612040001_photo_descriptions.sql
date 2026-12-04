begin;

create table gather_private.photo_descriptions (
  version_id uuid primary key references public.source_versions(id) on delete cascade,
  model_revision text not null check(model_revision='077550ae0729f9af280c9d885ea9b0380fc8e815'),
  description text check(description is null or
    (length(description) between 1 and 240 and description !~ '[[:cntrl:]]')),
  embedding extensions.vector(512),
  check(description is not null or embedding is null)
);
alter table gather_private.photo_descriptions enable row level security;
alter table gather_private.photo_descriptions force row level security;
revoke all on gather_private.photo_descriptions from public,anon,authenticated,
  gather_ingestion_worker,gather_ingestion_coordinator;

create function gather_private.read_photo_description(p_job uuid,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j gather_private.ingestion_jobs;
begin
  j:=gather_private.lock_live_job(p_job,p_token);
  return (select jsonb_build_object('description',description,'embedded',embedding is not null)
          from gather_private.photo_descriptions where version_id=j.version_id);
end $$;

create function gather_private.stage_photo_description(p_job uuid,p_token uuid,p_description text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j gather_private.ingestion_jobs;
begin
  j:=gather_private.lock_live_job(p_job,p_token);
  if j.media_type not in ('image/png','image/jpeg') then
    raise exception 'invalid_photo_description' using errcode='22023';
  end if;
  insert into gather_private.photo_descriptions(version_id,model_revision,description)
  values(j.version_id,'077550ae0729f9af280c9d885ea9b0380fc8e815',p_description)
  on conflict(version_id) do nothing;
  return gather_private.read_photo_description(p_job,p_token);
end $$;

create function gather_private.stage_photo_description_embedding(p_job uuid,p_token uuid,p_embedding jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare j gather_private.ingestion_jobs; v extensions.vector(512);
begin
  j:=gather_private.lock_live_job(p_job,p_token);
  if j.media_type not in ('image/png','image/jpeg') or j.dimensions<>512 or
      jsonb_typeof(p_embedding) is distinct from 'array' then
    raise exception 'invalid_description_embedding' using errcode='22023';
  end if;
  if jsonb_array_length(p_embedding)<>512 or exists(
      select 1 from jsonb_array_elements(p_embedding) x where jsonb_typeof(x)<>'number') then
    raise exception 'invalid_description_embedding' using errcode='22023';
  end if;
  v:=p_embedding::text::extensions.vector(512);
  if abs(extensions.vector_norm(v)-1)>0.001 then
    raise exception 'invalid_description_embedding' using errcode='22023';
  end if;
  update gather_private.photo_descriptions set embedding=v
    where version_id=j.version_id and description is not null and embedding is null;
  return found;
end $$;

create function public.list_published_photo_descriptions(p_versions uuid[])
returns jsonb language sql security definer stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('version_id',d.version_id,'description',d.description)), '[]'::jsonb)
  from gather_private.photo_descriptions d
  join gather_private.published_sources p on p.version_id=d.version_id
  join public.sources s on s.id=p.source_id
  where s.owner_id=auth.uid() and public.gather_current_trial_allowed() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and d.version_id=any(p_versions)
    and d.description is not null
$$;

-- Opt-in preview contract. The existing RPC and its OCR citation offsets stay intact.
create function public.search_published_previews_with_photo_descriptions(
  p_text text, p_query jsonb, p_model text, p_revision text, p_dimensions integer, p_limit integer
) returns jsonb language plpgsql security definer stable set search_path='' as $$
declare existing jsonb; query_vector extensions.vector(512);
begin
  if auth.uid() is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  existing:=public.search_published_previews(p_text,p_query,p_model,p_revision,p_dimensions,p_limit);
  if p_query is not null then
    query_vector:=p_query::text::extensions.vector(512);
  end if;
  return (
    with owned as (
      select s.id source_id,s.title,d.version_id,d.description text,v.content_sha256,
             j.model_id,j.model_revision,j.dimensions,
             case when query_vector is not null and d.embedding is not null
                  then 1-(d.embedding operator(extensions.<=>) query_vector) else 0 end similarity,
             to_tsvector('english',d.description) @@ plainto_tsquery('english',p_text) keyword
      from gather_private.photo_descriptions d
      join gather_private.published_sources p on p.version_id=d.version_id
      join gather_private.ingestion_jobs j on j.id=p.job_id
      join public.source_versions v on v.id=d.version_id
      join public.sources s on s.id=p.source_id
      where s.owner_id=auth.uid() and s.deleted_at is null and d.description is not null
        and j.model_id=p_model and j.model_revision=p_revision and j.dimensions=p_dimensions
    ), captions as (
      select *,jsonb_build_object(
        'source_id',source_id,'version_id',version_id,'title',title,'source_sha256',content_sha256,
        'model_id',model_id,'model_revision',model_revision,'dimensions',dimensions,
        'passage_id','photo-description','similarity',similarity,'media_type','photo-description',
        'body',text,'start_offset',0,'end_offset',length(text),'locations','[]'::jsonb
      ) item from owned
    ), ranked_semantic as (
      select a.item,(a.item->>'similarity')::double precision score
      from jsonb_array_elements(existing->'semantic') a(item)
      union all
      select item,similarity from captions where similarity>=0.35 and query_vector is not null
    ), ranked_keywords as (
      select a.item,a.ordinality rank
      from jsonb_array_elements(existing->'keywords') with ordinality a(item,ordinality)
      union all
      select item,row_number() over(order by similarity desc,source_id) from captions where keyword
    )
    select jsonb_build_object(
      'semantic',coalesce((select jsonb_agg(item order by score desc) from
        (select * from ranked_semantic order by score desc limit p_limit) q),'[]'::jsonb),
      'keywords',coalesce((select jsonb_agg(item order by rank) from
        (select * from ranked_keywords order by rank limit p_limit) q),'[]'::jsonb)
    )
  );
end $$;

revoke all on function gather_private.read_photo_description(uuid,uuid),
  gather_private.stage_photo_description(uuid,uuid,text),
  gather_private.stage_photo_description_embedding(uuid,uuid,jsonb)
  from public,anon,authenticated,gather_ingestion_coordinator;
grant execute on function gather_private.read_photo_description(uuid,uuid),
  gather_private.stage_photo_description(uuid,uuid,text),
  gather_private.stage_photo_description_embedding(uuid,uuid,jsonb) to gather_ingestion_worker;
revoke all on function public.list_published_photo_descriptions(uuid[]),
  public.search_published_previews_with_photo_descriptions(text,jsonb,text,text,integer,integer) from public,anon;
grant execute on function public.list_published_photo_descriptions(uuid[]),
  public.search_published_previews_with_photo_descriptions(text,jsonb,text,text,integer,integer) to authenticated;

commit;
