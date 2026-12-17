begin;

create table gather_private.dismissed_image_tags (
  source_id uuid not null references public.sources(id) on delete cascade,
  tag_key text not null check(length(tag_key) between 1 and 48),
  primary key(source_id,tag_key)
);
alter table gather_private.dismissed_image_tags enable row level security;
alter table gather_private.dismissed_image_tags force row level security;
revoke all on gather_private.dismissed_image_tags from public,anon,authenticated,
  gather_ingestion_worker,gather_ingestion_coordinator;

create function gather_private.image_tag_candidates(p_labels jsonb,p_caption text)
returns table(tag_key text,label text,corroborated boolean,priority integer)
language sql immutable set search_path='' as $$
  with rules(tag_key,label,phrase,priority) as (values
    ('two people','Two people','(two|2) (people|persons|men|women)',1),
    ('red car','Red car','red (car|cars|automobile|automobiles)',2),
    ('blue car','Blue car','blue (car|cars|automobile|automobiles)',3),
    ('red bicycle','Red bicycle','red (bike|bikes|bicycle|bicycles)',4),
    ('blue bicycle','Blue bicycle','blue (bike|bikes|bicycle|bicycles)',5),
    ('dog','Dog','dogs?',6),
    ('cats','Cats','cats?',7),
    ('bee','Bee','(bee|bees|honeybee|honeybees)',8),
    ('bus','Bus','(bus|buses)',9),
    ('invoice','Invoice','invoices?',10),
    ('beach','Beach','(beach|beaches)',11),
    ('portrait','Portrait','portraits?',12),
    ('cartoon','Cartoon','cartoons?',13),
    ('illustration','Illustration','(illustration|illustrations|drawing|drawings)',14),
    ('animation','Animation','(animation|animations|animated)',15),
    ('screenshot','Screenshot','(screenshots?|screen shot)',16),
    ('painting','Painting','paintings?',17),
    ('person','Person','person',18),
    ('people','People','people',19)
  ), evidence as (
    select r.*, p_labels ? r.tag_key as visual_match,
      case when coalesce(p_caption,'') ~* '\m(not|no|without|neither|instead)\M' then false
        else coalesce(p_caption ~* ('\m'||r.phrase||'\M'),false) end as caption_match
    from rules r
  )
  select e.tag_key,e.label,e.visual_match and e.caption_match,e.priority
  from evidence e
  where e.visual_match or e.caption_match
$$;

create function gather_private.effective_library_tags(p_source uuid)
returns jsonb language sql stable set search_path='' as $$
  with manual as (
    select tag_key,label from gather_private.source_tags where source_id=p_source
  ), automatic as (
    select c.tag_key,c.label
    from gather_private.published_sources p
    join gather_private.photo_visuals v on v.version_id=p.version_id
    left join gather_private.photo_descriptions d on d.version_id=p.version_id
    cross join lateral gather_private.image_tag_candidates(v.labels,d.description) c
    where p.source_id=p_source and c.corroborated
      and not exists(select 1 from manual m where m.tag_key=c.tag_key)
      and not exists(select 1 from gather_private.dismissed_image_tags x
        where x.source_id=p_source and x.tag_key=c.tag_key)
    order by c.priority
    limit least(4,greatest(0,16-(select count(*) from manual)))
  )
  select coalesce(jsonb_agg(label order by tag_key),'[]'::jsonb)
  from (select * from manual union all select * from automatic) tags
$$;

create or replace function public.list_library_tags(p_sources uuid[])
returns table(source_id uuid,tags jsonb)
language sql stable security definer set search_path='' as $$
  with owned as materialized (
    select s.id,gather_private.effective_library_tags(s.id) as tags
    from public.sources s
    where s.owner_id=auth.uid() and public.gather_current_trial_allowed()
      and s.deleted_at is null and cardinality(p_sources) between 1 and 20 and s.id=any(p_sources)
  )
  select owned.id,owned.tags from owned where jsonb_array_length(owned.tags)>0
$$;

create or replace function public.change_library_tag(p_source uuid,p_label text,p_add boolean)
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
    delete from gather_private.dismissed_image_tags where source_id=p_source and tag_key=normalized;
  else
    delete from gather_private.source_tags where source_id=p_source and tag_key=normalized;
    insert into gather_private.dismissed_image_tags(source_id,tag_key)
      select p_source,c.tag_key
      from gather_private.published_sources p
      join gather_private.photo_visuals v on v.version_id=p.version_id
      left join gather_private.photo_descriptions d on d.version_id=p.version_id
      cross join lateral gather_private.image_tag_candidates(v.labels,d.description) c
      where p.source_id=p_source and c.tag_key=normalized and c.corroborated
      on conflict do nothing;
  end if;
  return jsonb_build_object('tags',gather_private.effective_library_tags(p_source));
end $$;

create or replace function public.list_published_photo_visuals(p_versions uuid[])
returns jsonb language sql security definer stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('version_id',v.version_id,'labels',v.labels,
    'thumbnail_base64',v.thumbnail_base64,'has_text',t.expected_count>0,
    'suggested_tags',coalesce((
      select jsonb_agg(proposed.label order by proposed.priority)
      from (
        select c.label,c.priority from gather_private.image_tag_candidates(v.labels,d.description) c
        where public.gather_current_trial_allowed() and not c.corroborated
          and not exists(select 1 from gather_private.dismissed_image_tags x
          where x.source_id=s.id and x.tag_key=c.tag_key)
        order by c.priority limit 6
      ) proposed
    ),'[]'::jsonb))), '[]'::jsonb)
  from gather_private.published_sources p
  join gather_private.photo_visuals v on v.version_id=p.version_id
  join public.sources s on s.id=p.source_id
  join gather_private.staged_text t on t.version_id=p.version_id
  left join gather_private.photo_descriptions d on d.version_id=p.version_id
  where s.owner_id=auth.uid() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and v.version_id=any(p_versions)
$$;

revoke all on function gather_private.image_tag_candidates(jsonb,text),
  gather_private.effective_library_tags(uuid) from public,anon,authenticated,
  gather_ingestion_worker,gather_ingestion_coordinator;

commit;
