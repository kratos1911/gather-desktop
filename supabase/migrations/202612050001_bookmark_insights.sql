begin;

alter table gather_private.bookmark_snapshots add column insights jsonb
  check(insights is null or (jsonb_typeof(insights)='object' and octet_length(insights::text)<=4096));

create function gather_private.submit_enriched_bookmark_snapshot(
  p_source uuid,p_request uuid,p_original bytea,p_final_url text,
  p_chunker text,p_model text,p_revision text,p_dimensions integer,p_social jsonb,p_insights jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if jsonb_typeof(p_insights) is distinct from 'object' or octet_length(p_insights::text)>4096
    or jsonb_typeof(p_insights->'summary') is distinct from 'string'
    or length(p_insights->>'summary') not between 1 and 440
    or p_insights->>'summary' ~ '[[:cntrl:]]'
    or jsonb_typeof(p_insights->'suggested_tags') is distinct from 'array' then
    raise exception 'invalid_bookmark_insights' using errcode='22023';
  end if;
  if jsonb_array_length(p_insights->'suggested_tags')>5 or exists (
    select 1 from jsonb_array_elements(p_insights->'suggested_tags') tag
    where jsonb_typeof(tag)<>'string' or length(tag #>> '{}') not between 1 and 48
      or (tag #>> '{}') ~ '[[:cntrl:]]'
  ) then
    raise exception 'invalid_bookmark_insights' using errcode='22023';
  end if;
  if p_social is null then
    result:=gather_private.submit_bookmark_snapshot(p_source,p_request,p_original,p_final_url,
      p_chunker,p_model,p_revision,p_dimensions);
  else
    result:=gather_private.submit_social_snapshot(p_source,p_request,p_original,p_final_url,
      p_chunker,p_model,p_revision,p_dimensions,p_social);
  end if;
  update gather_private.bookmark_snapshots b set insights=p_insights
    where b.version_id=(result->>'version_id')::uuid and b.insights is null
    and b.final_url=p_final_url
    and exists(select 1 from public.source_versions v where v.id=b.version_id
      and v.content_sha256=encode(sha256(p_original),'hex'));
  return result;
end $$;

create function public.list_published_bookmark_details(p_versions uuid[])
returns table(version_id uuid,final_url text,captured_at text,social jsonb,insights jsonb)
language sql stable security definer set search_path='' as $$
  select b.version_id,b.final_url,
    to_char(b.captured_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),b.social,b.insights
  from gather_private.bookmark_snapshots b
  join gather_private.published_sources p on p.version_id=b.version_id
  join public.sources s on s.id=p.source_id
  where s.owner_id=auth.uid() and public.gather_current_trial_allowed() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and b.version_id=any(p_versions)
$$;

revoke all on function gather_private.submit_enriched_bookmark_snapshot(uuid,uuid,bytea,text,text,text,text,integer,jsonb,jsonb)
  from public,anon,authenticated,gather_ingestion_worker;
grant execute on function gather_private.submit_enriched_bookmark_snapshot(uuid,uuid,bytea,text,text,text,text,integer,jsonb,jsonb)
  to gather_ingestion_coordinator;
revoke all on function public.list_published_bookmark_details(uuid[]) from public,anon,authenticated;
grant execute on function public.list_published_bookmark_details(uuid[]) to authenticated;

commit;
