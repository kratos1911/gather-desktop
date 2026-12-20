begin;

create function public.list_library_sync_page(p_limit integer,p_include_previews boolean,p_include_health boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  return (
    with first_page as materialized (
      select l.*, case when p_include_health then to_jsonb(l)
        else to_jsonb(l)-'processing_health' end as base
      from public.list_library_processing_health(p_limit,null,null,p_include_previews) l
    ), revisions as (
      select f.source_id,f.created_at,f.base,encode(sha256(convert_to(jsonb_build_array(
        f.base,s.notes,s.original_url,gather_private.effective_library_tags(s.id),
        b.final_url,b.captured_at,b.social,b.insights,m.summary,m.origin,v.labels,v.thumbnail_base64,
        d.description,t.terms,
        (select jsonb_agg(x.tag_key order by x.tag_key) from gather_private.dismissed_image_tags x where x.source_id=s.id)
      )::text,'UTF8')),'hex') as revision
      from first_page f join public.sources s on s.id=f.source_id
      left join gather_private.bookmark_snapshots b on b.version_id=f.published_version_id
      left join gather_private.item_summaries m on m.version_id=f.published_version_id
      left join gather_private.photo_visuals v on v.version_id=f.published_version_id
      left join gather_private.photo_descriptions d on d.version_id=f.published_version_id
      left join gather_private.document_typeahead t on t.version_id=f.published_version_id
      where s.owner_id=auth.uid() and s.deleted_at is null
    )
    select coalesce(jsonb_agg(base||jsonb_build_object('revision',revision)
      order by created_at desc,source_id desc),'[]'::jsonb) from revisions
  );
end $$;

revoke all on function public.list_library_sync_page(integer,boolean,boolean)
  from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;
grant execute on function public.list_library_sync_page(integer,boolean,boolean) to authenticated;

commit;
