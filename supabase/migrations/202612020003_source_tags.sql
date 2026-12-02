begin;

create table gather_private.source_tags (
  source_id uuid not null references public.sources(id) on delete cascade,
  tag_key text not null,
  label text not null check(length(label) between 1 and 48),
  primary key(source_id,tag_key)
);
alter table gather_private.source_tags enable row level security;
alter table gather_private.source_tags force row level security;
revoke all on gather_private.source_tags from public,anon,authenticated,
  gather_ingestion_coordinator,gather_ingestion_worker;

create function public.change_library_tag(p_source uuid,p_label text,p_add boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare label_text text:=btrim(p_label); normalized text:=lower(label_text);
begin
  if auth.uid() is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  if label_text is null or length(label_text) not between 1 and 48 or
      label_text ~ '[[:cntrl:]]' or p_add is null then
    raise exception 'invalid_tag' using errcode='22023';
  end if;
  perform 1 from public.sources s where s.id=p_source and s.owner_id=auth.uid()
    and s.deleted_at is null for update;
  if not found then return null; end if;
  if p_add then
    if not exists(select 1 from gather_private.source_tags where source_id=p_source and tag_key=normalized) then
      if (select count(*) from gather_private.source_tags where source_id=p_source)>=16 then
        return jsonb_build_object('error','tag_limit');
      end if;
      insert into gather_private.source_tags values(p_source,normalized,label_text);
    end if;
  else
    delete from gather_private.source_tags where source_id=p_source and tag_key=normalized;
  end if;
  return jsonb_build_object('tags',(select coalesce(jsonb_agg(label order by tag_key),'[]'::jsonb)
    from gather_private.source_tags where source_id=p_source));
end $$;

create function public.list_library_tags(p_sources uuid[])
returns table(source_id uuid,tags jsonb)
language sql stable security definer set search_path='' as $$
  select s.id,jsonb_agg(t.label order by t.tag_key)
  from public.sources s join gather_private.source_tags t on t.source_id=s.id
  where s.owner_id=auth.uid() and public.gather_current_trial_allowed()
    and s.deleted_at is null and cardinality(p_sources) between 1 and 20 and s.id=any(p_sources)
  group by s.id
$$;

alter table gather_private.bookmark_snapshots add column social jsonb
  check(social is null or (jsonb_typeof(social)='object' and octet_length(social::text)<=8192));

create function gather_private.submit_social_snapshot(
  p_source uuid,p_request uuid,p_original bytea,p_final_url text,
  p_chunker text,p_model text,p_revision text,p_dimensions integer,p_social jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if jsonb_typeof(p_social) is distinct from 'object' or octet_length(p_social::text)>8192 then
    raise exception 'invalid_social_snapshot' using errcode='22023';
  end if;
  result:=gather_private.submit_bookmark_snapshot(p_source,p_request,p_original,p_final_url,
    p_chunker,p_model,p_revision,p_dimensions);
  update gather_private.bookmark_snapshots b set social=p_social
    where b.version_id=(result->>'version_id')::uuid and b.social is null
    and exists(select 1 from public.source_versions v where v.id=b.version_id
      and v.content_sha256=encode(sha256(p_original),'hex'));
  return result;
end $$;

create function public.list_published_social_metadata(p_versions uuid[])
returns table(version_id uuid,social jsonb)
language sql stable security definer set search_path='' as $$
  select b.version_id,b.social from gather_private.bookmark_snapshots b
  join gather_private.published_sources p on p.version_id=b.version_id
  join public.sources s on s.id=p.source_id
  where s.owner_id=auth.uid() and public.gather_current_trial_allowed() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and b.version_id=any(p_versions)
    and b.social is not null
$$;

revoke all on function public.change_library_tag(uuid,text,boolean),
  public.list_library_tags(uuid[]),public.list_published_social_metadata(uuid[]) from public,anon,authenticated;
grant execute on function public.change_library_tag(uuid,text,boolean),
  public.list_library_tags(uuid[]),public.list_published_social_metadata(uuid[]) to authenticated;
revoke all on function gather_private.submit_social_snapshot(uuid,uuid,bytea,text,text,text,text,integer,jsonb)
  from public,anon,authenticated,gather_ingestion_worker;
grant execute on function gather_private.submit_social_snapshot(uuid,uuid,bytea,text,text,text,text,integer,jsonb)
  to gather_ingestion_coordinator;

commit;
