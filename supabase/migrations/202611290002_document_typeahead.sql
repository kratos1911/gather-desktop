begin;

create table gather_private.document_typeahead (
  version_id uuid primary key references gather_private.staged_text(version_id) on delete cascade,
  terms text[] not null check(cardinality(terms)<=512)
);
alter table gather_private.document_typeahead enable row level security;
alter table gather_private.document_typeahead force row level security;
revoke all on gather_private.document_typeahead from public,anon,authenticated,gather_ingestion_worker,gather_ingestion_coordinator;

create function gather_private.document_typeahead_terms(p_body text)
returns text[] language sql immutable set search_path='' as $$
  with unique_terms as (
    select word,min(position) as first_position
    from regexp_split_to_table(lower(p_body),'[^[:alnum:]]+') with ordinality as w(word,position)
    where length(word) between 2 and 48
    group by word
    order by first_position
    limit 512
  ), bounded as (
    select word,first_position,
      sum(octet_length(word)+1) over(order by first_position) as bytes
    from unique_terms
  )
  select coalesce(array_agg(word order by first_position) filter(where bytes<=8192),array[]::text[])
  from bounded
$$;
revoke all on function gather_private.document_typeahead_terms(text) from public,anon,authenticated;

create function gather_private.index_document_typeahead()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into gather_private.document_typeahead(version_id,terms)
  select new.version_id,gather_private.document_typeahead_terms(new.body)
  where exists(
    select 1 from gather_private.ingestion_jobs j where j.version_id=new.version_id
      and j.media_type in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                           'text/plain','text/markdown')
  );
  return new;
end $$;
revoke all on function gather_private.index_document_typeahead() from public,anon,authenticated;
create trigger index_document_typeahead after insert on gather_private.staged_text
  for each row execute function gather_private.index_document_typeahead();

insert into gather_private.document_typeahead(version_id,terms)
select t.version_id,gather_private.document_typeahead_terms(t.body)
from gather_private.staged_text t
join gather_private.ingestion_jobs j on j.version_id=t.version_id
where j.media_type in ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                       'text/plain','text/markdown');

create function public.list_published_document_terms(p_versions uuid[])
returns jsonb language sql security definer stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('version_id', d.version_id,'terms',d.terms)), '[]'::jsonb)
  from gather_private.document_typeahead d
  join gather_private.published_sources p on p.version_id=d.version_id
  join public.sources s on s.id=p.source_id
  where s.owner_id=auth.uid() and s.deleted_at is null
    and cardinality(p_versions) between 1 and 20 and d.version_id=any(p_versions)
$$;
revoke all on function public.list_published_document_terms(uuid[]) from public,anon;
grant execute on function public.list_published_document_terms(uuid[]) to authenticated;
commit;
