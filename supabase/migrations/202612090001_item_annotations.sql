begin;

create table gather_private.item_summaries (
  version_id uuid primary key references public.source_versions(id) on delete cascade,
  summary text not null check (length(summary) between 1 and 440),
  origin text not null check (origin in ('document','page','caption','photo'))
);
alter table gather_private.item_summaries enable row level security;
alter table gather_private.item_summaries force row level security;
revoke all on gather_private.item_summaries from public,anon,authenticated,
  gather_ingestion_worker,gather_ingestion_coordinator;

create index item_summaries_keywords on gather_private.item_summaries
  using gin (to_tsvector('simple'::regconfig,summary));
create index source_notes_keywords on public.sources
  using gin (to_tsvector('simple'::regconfig,notes)) where deleted_at is null and notes<>'';

create function gather_private.saved_text_summary(p_text text)
returns text language sql immutable set search_path='' as $$
  with cleaned as (
    select btrim(regexp_replace(left(p_text,8192),'[[:space:]]+',' ','g')) body
  ), sentences as (
    select btrim(s.text) piece,s.position
    from cleaned cross join lateral
      regexp_split_to_table(body,'(?<=[.!?…]) +') with ordinality s(text,position)
    where length(btrim(s.text)) between 24 and 440 and s.text ~ '[.!?…]$'
    order by s.position limit 2
  ), bounded as (
    select piece,position,sum(length(piece)+1) over(order by position) used from sentences
  )
  select coalesce(
    (select string_agg(piece,' ' order by position) from bounded where used<=441),
    nullif(case when length(body)<=440 then body
      else btrim(regexp_replace(left(body,439),'[^ ]+$',''))||'…' end,''))
  from cleaned
$$;

create function gather_private.summarize_item_version(p_version uuid)
returns void language sql security definer set search_path='' as $$
  insert into gather_private.item_summaries(version_id,summary,origin)
    select t.version_id,coalesce(photo.description,
        nullif(bookmark.insights->>'summary',''),
        case when bookmark.social is not null
          then gather_private.saved_text_summary(nullif(bookmark.social->>'caption',''))
          else gather_private.saved_text_summary(t.body) end),
      case when photo.description is not null then 'photo'
           when bookmark.social is not null then 'caption'
           when bookmark.version_id is not null then 'page' else 'document' end
    from gather_private.staged_text t
    left join gather_private.bookmark_snapshots bookmark on bookmark.version_id=t.version_id
    left join gather_private.photo_descriptions photo on photo.version_id=t.version_id
    where t.version_id=p_version and (photo.description is not null or
      nullif(bookmark.insights->>'summary','') is not null or
      (bookmark.social is not null and nullif(btrim(bookmark.social->>'caption'),'') is not null) or
      (bookmark.social is null and nullif(btrim(regexp_replace(left(t.body,8192),'[[:space:]]+',' ','g')),'') is not null))
  on conflict (version_id) do nothing
$$;

create function gather_private.capture_item_summary()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform gather_private.summarize_item_version(new.version_id);
  return new;
end $$;

create trigger capture_item_summary after insert or update of version_id
  on gather_private.published_sources for each row
  execute function gather_private.capture_item_summary();
select gather_private.summarize_item_version(p.version_id) from gather_private.published_sources p;

create function public.list_library_item_annotations(p_sources uuid[])
returns table(source_id uuid,version_id uuid,notes text,summary text,summary_origin text,tags jsonb)
language sql stable security definer set search_path='' as $$
  select s.id,p.version_id,s.notes,m.summary,m.origin,tags.tags
  from public.sources s
  left join gather_private.published_sources p on p.source_id=s.id
  left join gather_private.item_summaries m on m.version_id=p.version_id
  left join public.list_library_tags(p_sources) tags on tags.source_id=s.id
  where s.owner_id=auth.uid() and s.deleted_at is null and public.gather_current_trial_allowed()
    and cardinality(p_sources) between 1 and 20 and s.id=any(p_sources)
$$;

create function public.save_library_item_notes(p_source uuid,p_notes text,p_expected text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original text;
begin
  if auth.uid() is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  if p_notes is null or p_expected is null or length(p_notes)>2048 or length(p_expected)>16000
    or regexp_replace(p_notes,E'[\t\r\n]','','g') ~ '[[:cntrl:]]' then
    raise exception 'invalid_item_notes' using errcode='22023';
  end if;
  select s.notes into original from public.sources s
  where s.id=p_source and s.owner_id=auth.uid() and s.deleted_at is null for update;
  if not found then return null; end if;
  if original=p_notes then return jsonb_build_object('notes',original,'saved',true); end if;
  if original<>p_expected then return jsonb_build_object('notes',original,'saved',false); end if;
  update public.sources set notes=p_notes where id=p_source and owner_id=auth.uid();
  return jsonb_build_object('notes',p_notes,'saved',true);
end $$;

create function public.find_library_annotation_sources(p_query text,p_format text,p_limit integer,
  p_before_created_at timestamptz,p_before_id uuid,p_source uuid)
returns table(source_id uuid,title text,kind text,created_at text,published_version_id uuid,
  processing_version_id uuid,job_id uuid,state text,attempts integer,error_code text,
  can_resume boolean,preview text,processing_health text)
language plpgsql stable security definer set search_path='' as $$
declare owner uuid:=auth.uid(); words tsquery; tokens text[];
begin
  if owner is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  if (p_query is null)=(p_source is null) or octet_length(p_query)>8192 or p_limit is null or p_limit not between 1 and 20
    or p_format is null or p_format not in ('all','bookmark','image','pdf','docx','markdown','text')
    or (p_before_created_at is null)<>(p_before_id is null)
    or (p_before_created_at is not null and not isfinite(p_before_created_at)) then
    raise exception 'invalid_annotation_search' using errcode='22023';
  end if;
  if p_query is not null then
    tokens:=tsvector_to_array(to_tsvector('simple',p_query));
    if cardinality(tokens) not between 1 and 32 then return; end if;
    select to_tsquery('simple',string_agg(quote_literal(token)||':*',' & '))
      into words from unnest(tokens) token;
  end if;
  return query
    with found as (
      select s.id from public.sources s where s.owner_id=owner and s.deleted_at is null and s.id=p_source
      union
      select s.id from public.sources s where s.owner_id=owner and s.deleted_at is null
        and words is not null and s.notes<>'' and to_tsvector('simple',s.notes) @@ words
      union
      select p.source_id from gather_private.item_summaries m
      join gather_private.published_sources p on p.version_id=m.version_id
      join public.sources s on s.id=p.source_id
      where s.owner_id=owner and s.deleted_at is null and words is not null and to_tsvector('simple',m.summary) @@ words
    )
    select s.id,s.title,s.kind,
      to_char(s.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      p.version_id,t.version_id,j.id,j.state,j.attempts,j.error_code,
      gather_private.can_resume_text_job(j.id),nullif(left(btrim(b.body,E'\t\r\n '),240),''),
      gather_private.processing_health(j.id)
    from found f join public.sources s on s.id=f.id
    left join gather_private.published_sources p on p.source_id=s.id
    left join gather_private.staged_text b on b.version_id=p.version_id
    left join gather_private.ingestion_targets t on t.source_id=s.id and t.owner_id=s.owner_id
    left join gather_private.ingestion_jobs j on j.version_id=t.version_id
      and j.source_id=s.id and j.owner_id=s.owner_id
    where (p_before_created_at is null or (s.created_at,s.id)<(p_before_created_at,p_before_id))
      and (p_format='all' or p_format=case when s.kind='bookmark' then 'bookmark'
        when s.title ~* '\.(png|jpe?g)$' then 'image' when s.title ~* '\.pdf$' then 'pdf'
        when s.title ~* '\.docx$' then 'docx' when s.title ~* '\.(md|markdown)$' then 'markdown'
        else 'text' end)
    order by s.created_at desc,s.id desc limit p_limit+1;
end $$;

revoke all on function gather_private.saved_text_summary(text),
  gather_private.summarize_item_version(uuid),gather_private.capture_item_summary(),
  public.list_library_item_annotations(uuid[]),public.save_library_item_notes(uuid,text,text),
  public.find_library_annotation_sources(text,text,integer,timestamptz,uuid,uuid)
  from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;
grant execute on function public.list_library_item_annotations(uuid[]),
  public.save_library_item_notes(uuid,text,text),
  public.find_library_annotation_sources(text,text,integer,timestamptz,uuid,uuid) to authenticated;
commit;
