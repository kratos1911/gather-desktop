begin;

-- The server validates the URL before calling this user-scoped save wrapper.
-- Stored URLs are data. Neither RPC makes a network request to a saved URL.
create function public.save_library_bookmark(
  p_request uuid, p_title text, p_url text, p_notes text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
  if auth.uid() is null or not public.gather_current_trial_allowed() then
    raise exception 'authentication_required' using errcode='42501';
  end if;
  if p_url is null or length(p_url)>4096 or p_notes is null
      or length(p_notes)>2048 or octet_length(p_notes)>8192 then
    raise exception 'invalid_bookmark' using errcode='22023';
  end if;
  saved:=public.save_source(p_request,'bookmark',p_title,p_notes,p_url);
  return jsonb_build_object('source_id',saved);
exception when raise_exception then
  if sqlerrm='source_quota_exceeded' then
    return jsonb_build_object('error','source_quota_exceeded');
  end if;
  raise;
end $$;

create function public.list_library_bookmarks(p_sources uuid[])
returns table(source_id uuid,url text,notes text)
language sql stable security invoker set search_path='' as $$
  select s.id,s.original_url,left(s.notes,2048)
  from public.sources s
  where s.owner_id=auth.uid() and public.gather_current_trial_allowed()
    and s.deleted_at is null and s.kind='bookmark'
    and cardinality(p_sources) between 1 and 20 and s.id=any(p_sources)
$$;

revoke all on function public.save_library_bookmark(uuid,text,text,text),
  public.list_library_bookmarks(uuid[]) from public,anon,authenticated;
grant execute on function public.save_library_bookmark(uuid,text,text,text),
  public.list_library_bookmarks(uuid[]) to authenticated;

commit;
