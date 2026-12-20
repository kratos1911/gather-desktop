do $$
declare
  owner_id uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid();
  edited uuid; unchanged uuid; original jsonb; changed jsonb;
  old_edit text; old_unchanged text;
begin
  if has_function_privilege('anon','public.list_library_sync_page(integer,boolean,boolean)','execute') then
    raise exception 'Anonymous sync route exposed';
  end if;
  insert into auth.users values(owner_id),(other_id);
  insert into gather_private.source_quotas values(owner_id,3,0),(other_id,1,0);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  edited:=public.save_source(gen_random_uuid(),'file','Editable image.png');
  unchanged:=public.save_source(gen_random_uuid(),'file','Unchanged image.png');
  original:=public.list_library_sync_page(20,true,true);
  if jsonb_array_length(original)<>2 or original is distinct from public.list_library_sync_page(20,true,true) then
    raise exception 'Unchanged library revisions changed';
  end if;
  select item->>'revision' into old_edit from jsonb_array_elements(original) item where item->>'source_id'=edited::text;
  select item->>'revision' into old_unchanged from jsonb_array_elements(original) item where item->>'source_id'=unchanged::text;
  perform public.change_library_tag(edited,'Cartoon',true);
  changed:=public.list_library_sync_page(20,true,true);
  if not exists(select 1 from jsonb_array_elements(changed) item where item->>'source_id'=edited::text
    and item->>'revision'<>old_edit) or not exists(select 1 from jsonb_array_elements(changed) item where item->>'source_id'=unchanged::text
    and item->>'revision'=old_unchanged) then raise exception 'Tag edit did not invalidate just one item'; end if;
  perform public.save_library_item_notes(edited,'Caption review','');
  if changed is not distinct from public.list_library_sync_page(20,true,true) then
    raise exception 'Note edit did not change the revision';
  end if;
  raise notice 'PASS: stable revisions for unchanged rows and new revisions for tag and note edits';

  if not public.request_source_deletion(edited) then raise exception 'Fixture deletion failed'; end if;
  changed:=public.list_library_sync_page(20,true,true);
  if jsonb_array_length(changed)<>1 or changed->0->>'source_id'<>unchanged::text
    or changed->0->>'revision'<>old_unchanged then raise exception 'Deleted source did not leave the manifest'; end if;
  perform set_config('request.jwt.claim.sub',other_id::text,true);
  if public.list_library_sync_page(20,true,true)<>'[]'::jsonb then raise exception 'Foreign metadata visible'; end if;
  raise notice 'PASS: sync manifests omit deleted and foreign items';
end $$;
