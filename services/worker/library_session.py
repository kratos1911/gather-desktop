"""Internal authenticated library boundary. No public listener or signup flow.

Trusted server composition supplies SessionClient, admission factory and inference.
The factory binds a restricted admission repository to the verified Auth user;
it must never be supplied by a desktop request. Hosted DB composition is separate.
"""
from datetime import datetime
from hashlib import sha256
from uuid import UUID, NAMESPACE_URL, uuid5
from urllib.parse import urlsplit

from services.worker.ingestion import submit, parse, MODEL, REVISION, DIMENSIONS, VERSION
from services.inference.chunking import chunk_document
from services.worker.search import keyword_previews, search, SearchError
from services.worker.service_clients import SessionClient
from services.worker.service_transport import TransportError
from services.worker.source_listing import known_revisions, parameters, page
from services.worker.model_availability import MODEL_HTTP, status_reply
from services.worker.document_metadata import checked_original, enrich_published
from services.worker.ingestion_repository import RepositoryError
from services.worker.bookmarks import library_bookmark_url, snapshot_text, social_page_metadata
from services.worker.bookmark_insights import bookmark_insights


class LibraryError(Exception):
    """Safe fixed errors; no session token, source bytes or database exception."""


def identifier(value):
    if not isinstance(value, str) or str(UUID(value)) != value:
        raise ValueError('invalid_identifier')
    return value


class LibrarySession:
    def __init__(self, api, admission_factory, provider, *, query_cache=None, search_prepare=None,
                 hybrid_search=False, admitted_extractions=None, photo_indexer=None,
                 document_typeahead=False, bookmarks_enabled=False, bookmark_indexing=False,
                 source_tags=False, photo_descriptions=False, bookmark_enrichment=False,
                 item_annotations=False):
        if not isinstance(api, SessionClient) or not callable(admission_factory):
            raise ValueError('invalid_library_configuration')
        self._api, self._admission, self._provider = api, admission_factory, provider
        self._query_cache = query_cache
        self._admitted_extractions = admitted_extractions
        self._photo_indexer = photo_indexer
        self._document_typeahead = document_typeahead
        self._bookmarks_enabled = bookmarks_enabled
        self._bookmark_indexing = bookmark_indexing
        self._source_tags = source_tags
        self._bookmark_enrichment = bookmark_enrichment
        self._item_annotations = item_annotations
        self._photo_descriptions = photo_descriptions
        if (search_prepare is not None and not callable(search_prepare)) or type(hybrid_search) is not bool:
            raise ValueError('invalid_library_configuration')
        self._search_prepare, self._hybrid_search = search_prepare, hybrid_search

    def _owner(self):
        try:
            # This HTTPS Auth request verifies the bearer; decoding JWT is insufficient.
            return identifier(self._api('GET', '/auth/v1/user')['id'])
        except TransportError as error:
            if str(error)=='busy': raise LibraryError('busy') from None
            raise LibraryError('session_unavailable') from None
        except Exception:
            raise LibraryError('session_unavailable') from None

    def _validate_import_scope(self, original, media, confirm_cloud_storage):
        # A browser acknowledgement cannot activate an operator-only feature.
        if confirm_cloud_storage is not False or media not in ('text/plain','text/markdown'):
            raise LibraryError('file_import_disabled')

    def import_text(self, *, request_id, title, original, media, source_id=None,
                    confirm_cloud_storage=False):
        owner = self._owner()
        document=self._validate_import_scope(original,media,confirm_cloud_storage)
        try:
            # No owner parameter exists on the user-facing method.
            receipt = submit(self._admission(owner), request_id=request_id, title=title,
                          original=original, media=media, source_id=source_id,document=document,
                          visual_only=self._photo_indexer is not None and document is None
                          and media in ('image/jpeg', 'image/png'))
            if self._admitted_extractions is not None:
                self._admitted_extractions.remember(owner, receipt, media, document)
            return receipt
        except RepositoryError as error:
            if error.code in ('trial_storage_exhausted','source_quota_exceeded'):
                raise LibraryError(error.code) from None
            raise LibraryError('import_failed') from None
        except Exception:
            raise LibraryError('import_failed') from None

    def search_previews(self, query, *, limit=20, cancel=None, photo_descriptions=False):
        options = {'photo_descriptions':True} if photo_descriptions else {}
        return self.search(query, limit=limit, cancel=cancel, compact=True, **options)

    def search_keywords(self, query, *, limit=20, photo_descriptions=False):
        self._owner()
        try:
            options = {'photo_descriptions':True} if photo_descriptions and self._photo_descriptions else {}
            return keyword_previews(query, limit, self._api, **options)
        except Exception:
            raise LibraryError('search_failed') from None

    def search(self, query, *, limit=20, cancel=None, compact=False, timing=None, photo_descriptions=False):
        try:
            # Fresh Auth per request; a search scope may reuse its verified ID.
            provider = self._search_model()
            from services.worker.search_startup import SearchStartupProvider
            if self._search_prepare is not None:
                provider = SearchStartupProvider(provider, self._search_prepare, timing=timing)
            options = {'photo_descriptions':True} if photo_descriptions and self._photo_descriptions else {}
            return search(query, api=self._api, provider=provider, limit=limit, cancel=cancel,
                          query_cache=self._query_cache, hybrid=self._hybrid_search, compact=compact,
                          timing=timing, **options)
        except SearchError as error:
            if str(error) in MODEL_HTTP or str(error) in ('cancelled','invalid_query','session_unavailable',
                              'library_unavailable','search_failed'):
                raise LibraryError(str(error)) from None
            raise LibraryError('search_failed') from None
        except Exception:
            raise LibraryError('search_failed') from None

    def _search_model(self):
        return self._provider

    def _rpc(self, name, payload):
        self._owner()
        try:
            for value in payload.values():
                identifier(value)
            # Preserve the original user bearer: PostgREST enforces ownership too.
            return self._api('POST', '/rest/v1/rpc/'+name, payload)
        except Exception:
            raise LibraryError('library_operation_failed') from None

    def status(self, source_id, *, include_health=False):
        name = 'source_processing_health' if include_health else 'source_processing_status_with_recovery'
        return self._rpc(name, {'p_source':source_id})

    def bookmark(self, request_id, title, url, notes):
        self._owner()
        if not self._bookmarks_enabled:
            raise LibraryError('bookmark_disabled')
        try:
            identifier(request_id)
            normalized = library_bookmark_url(url.strip())
            address = urlsplit(normalized)
            if (not isinstance(title, str) or len(title) > 500
                    or not isinstance(notes, str) or len(notes)>2048 or len(notes.encode())>8192):
                raise ValueError()
            if '\0' in title or '\0' in notes:
                raise ValueError()
        except (ValueError, AttributeError, UnicodeError):
            raise LibraryError('bookmark_invalid') from None
        try:
            result = self._api('POST', '/rest/v1/rpc/save_library_bookmark',
                               {'p_request':request_id,'p_title':title.strip() or address.hostname,
                                'p_url':normalized,'p_notes':notes})
            if result == {'error':'source_quota_exceeded'}:
                raise LibraryError('source_quota_exceeded')
            return {'source_id':identifier(result['source_id'])}
        except LibraryError:
            raise
        except Exception:
            raise LibraryError('operation_failed') from None

    def bookmark_index(self, source_id, final_url, content_type, original):
        owner = self._owner()
        if not self._bookmark_indexing:
            raise LibraryError('bookmark_disabled')
        try:
            url = library_bookmark_url(final_url)
            if urlsplit(url).scheme != 'https':
                raise ValueError()
        except ValueError:
            raise LibraryError('bookmark_invalid') from None
        try:
            rows = self._api('POST','/rest/v1/rpc/list_library_bookmarks',{'p_sources':[source_id]})
            if type(rows) is not list or len(rows) != 1 or rows[0]['source_id'] != source_id:
                raise LibraryError('source_unavailable')
            social = social_page_metadata(rows[0]['url'], url, original, content_type) if self._source_tags else None
            body = (snapshot_text(url, original, content_type) if social is None else
                    '\n'.join(filter(None, (social.get('caption'), social.get('creator'),
                                            ' '.join(social.get('tags', ()))))))
            if not body:
                raise LibraryError('bookmark_page_unavailable')
            chunks = chunk_document(body, self._provider.count_tokens)
            if not chunks:
                raise LibraryError('bookmark_page_unavailable')
            raw = body[:chunks[min(2, len(chunks)-1)]['end']].encode()
            parse(raw, 'text/plain')
            arguments = (source_id, str(uuid5(NAMESPACE_URL, 'gather:bookmark-snapshot:'+source_id)),
                         raw, url, VERSION, MODEL, REVISION, DIMENSIONS)
            repository = self._admission(owner)
            insights = None
            if self._bookmark_enrichment:
                stored = raw.decode()
                public_caption = social is not None
                evidence = social['caption'][:len(stored)] if public_caption else stored
                insights = bookmark_insights(evidence, public_caption=public_caption)
            if insights is not None:
                result = repository.call('submit_enriched_bookmark_snapshot', *arguments, social, insights)
            elif social:
                result = repository.call('submit_social_snapshot', *arguments, social)
            else:
                result = repository.call('submit_bookmark_snapshot', *arguments)
            if identifier(result['source_id']) != source_id or result['automatic_processing'] is not True:
                raise ValueError()
            return {'source_id':source_id,'job_id':identifier(result['job_id']),
                    'version_id':identifier(result['version_id']),'automatic_processing':True}
        except LibraryError:
            raise
        except RepositoryError as error:
            if error.code == 'trial_storage_exhausted':
                raise LibraryError(error.code) from None
            raise LibraryError('bookmark_index_failed') from None
        except Exception:
            raise LibraryError('bookmark_index_failed') from None

    def tag(self, source_id, label, add):
        self._owner()
        if not self._source_tags:
            raise LibraryError('tag_disabled')
        if (type(label) is not str or not 1<=len(label.strip())<=48 or type(add) is not bool
            or any(ord(c)<32 or 127<=ord(c)<=159 for c in label)):
            raise LibraryError('tag_invalid')
        try:
            reply = self._api('POST','/rest/v1/rpc/change_library_tag', {
                'p_source':identifier(source_id),'p_label':label.strip(),'p_add':add,
            })
        except Exception:
            raise LibraryError('operation_failed') from None
        if reply == {'error':'tag_limit'}:
            raise LibraryError('tag_limit')
        if reply is None:
            raise LibraryError('source_unavailable')
        return reply

    def model_status(self, *, cancel=None):
        owner = self._owner()  # Verify identity before any cloud probe.
        try:
            return status_reply(self._model_status(owner, cancel=cancel))
        except Exception:
            if cancel is not None and cancel.is_set(): raise LibraryError('cancelled') from None
            raise LibraryError('model_unavailable') from None

    def _model_status(self, owner, *, cancel):
        return self._provider.check_ready(cancel=cancel)

    def item_notes(self, source_id, notes, expected):
        self._owner()
        if not self._item_annotations:
            raise LibraryError('operation_failed')
        try:
            reply = self._api('POST','/rest/v1/rpc/save_library_item_notes',{
                'p_source':identifier(source_id),'p_notes':notes,'p_expected':expected,
            })
            if reply is None:
                raise LibraryError('source_unavailable')
            if (type(reply) is not dict or type(reply.get('notes')) is not str
                or len(reply['notes'])>16000 or type(reply.get('saved')) is not bool):
                raise ValueError('invalid_note_receipt')
            return reply
        except LibraryError:
            raise
        except Exception:
            raise LibraryError('operation_failed') from None

    def _sync_base(self, limit, include_previews, include_health):
        rows = self._api('POST', '/rest/v1/rpc/list_library_sync_page', {
            'p_limit':limit, 'p_include_previews':include_previews, 'p_include_health':include_health,
        })
        if type(rows) is not list or len(rows)>limit+1:
            raise ValueError('invalid_sync_page')
        return rows

    def list_sources(self, *, limit=20, cursor=None, include_previews=False, include_health=False,
                     annotation_query=None, annotation_format='all', annotation_source=None,
                     known_items=None, sync_health=None):
        self._owner()
        try:
            name = 'list_library_file_previews' if include_previews else 'list_library_sources_with_recovery'
            payload = parameters(limit,cursor)
            if include_health:
                name = 'list_library_processing_health'
                payload['p_include_previews'] = include_previews
            if annotation_query is not None or annotation_source is not None:
                if not self._item_annotations:
                    raise ValueError('item_annotations_disabled')
                name = 'find_library_annotation_sources'
                payload.pop('p_include_previews',None)
                payload.update(p_query=annotation_query,p_format=annotation_format,p_source=annotation_source)
            if known_items is None:
                rows = self._api('POST','/rest/v1/rpc/'+name,payload)
                result = page(rows,limit,cursor)
            else:
                known_revisions(known_items)
                if cursor is not None or annotation_query is not None or annotation_source is not None:
                    raise ValueError('invalid_sync_page')
                manifest = self._sync_base(limit,include_previews,include_health)
                revisions = known_revisions({row['source_id']:row['revision'] for row in manifest[:limit]})
                result = page([{key:value for key,value in row.items() if key!='revision'}
                               for row in manifest],limit)
                if sync_health is not None:
                    sync_health(result['items'])
                # Include the active presentation options and any worker capacity
                # signal the operator wrapper added to its base rows.
                options = (1, self._source_tags,self._item_annotations,self._bookmarks_enabled,
                           self._bookmark_indexing,self._bookmark_enrichment,self._document_typeahead,
                           self._photo_indexer is not None,self._photo_descriptions)
                revisions = {
                    row['source_id']:sha256(repr((options,revisions[row['source_id']],
                                                 row.get('processing_health'),row.get('can_resume'))).encode()).hexdigest()
                    for row in result['items']
                }
                result['sync_keys'] = [{'source_id':source,'revision':revision} for source,revision in revisions.items()]
                result['items'] = [row for row in result['items']
                                   if known_items.get(row['source_id'])!=revisions[row['source_id']]]
            if self._photo_descriptions:
                result['photo_descriptions_enabled'] = True
            if self._source_tags:
                result['source_tags_enabled'] = True
                owning = {item['source_id']:item for item in result['items']}
                if owning and not self._item_annotations:
                    tag_rows = self._api('POST','/rest/v1/rpc/list_library_tags',{'p_sources':list(owning)})
                    if type(tag_rows) is not list or len(tag_rows)>len(owning):
                        raise ValueError('invalid_source_tags')
                    for row in tag_rows:
                        owning.pop(identifier(row['source_id']))['tags'] = row['tags']
            if self._item_annotations:
                result['item_annotations_enabled'] = True
                owning = {item['source_id']:item for item in result['items']}
                if owning:
                    annotations = self._api('POST','/rest/v1/rpc/list_library_item_annotations',
                                            {'p_sources':list(owning)})
                    if type(annotations) is not list or len(annotations)>len(owning):
                        raise ValueError('invalid_item_annotations')
                    for row in annotations:
                        item = owning.pop(identifier(row['source_id']))
                        notes = row['notes']
                        if type(notes) is not str or len(notes)>16000:
                            raise ValueError('invalid_item_notes')
                        item['notes'] = notes
                        if self._source_tags and row.get('tags') is not None:
                            item['tags'] = row['tags']
                        if row.get('summary') is not None and row['version_id']==item['published_version_id']:
                            if (type(row['summary']) is not str or not 1<=len(row['summary'])<=440
                                or row['summary_origin'] not in ('document','page','caption','photo')):
                                raise ValueError('invalid_item_summary')
                            item['summary'] = {'text':row['summary'],'origin':row['summary_origin']}
            if self._bookmarks_enabled:
                result['bookmarks_enabled'] = True
                result['bookmark_indexing_enabled'] = self._bookmark_indexing
                bookmarks = {item['source_id']:item for item in result['items'] if item['kind']=='bookmark'}
                if bookmarks:
                    metadata = self._api('POST','/rest/v1/rpc/list_library_bookmarks',{'p_sources':list(bookmarks)})
                    if type(metadata) is not list or len(metadata) > len(bookmarks):
                        raise ValueError('invalid_bookmark_listing')
                    for row in metadata:
                        bookmark = bookmarks.pop(identifier(row['source_id']))
                        try:
                            url = library_bookmark_url(row['url'])
                        except ValueError:
                            continue  # Earlier direct saves can contain an invalid address.
                        notes = row['notes']
                        if not isinstance(notes,str) or len(notes.encode()) > 8192:
                            raise ValueError('invalid_bookmark_listing')
                        bookmark['bookmark'] = {'url':url,'notes':notes}
                if self._bookmark_indexing:
                    versions = {item['published_version_id']:item['bookmark'] for item in result['items']
                                if 'bookmark' in item and item['published_version_id'] is not None}
                    if versions:
                        snapshot_rpc = ('list_published_bookmark_details' if self._bookmark_enrichment
                                        else 'list_published_bookmark_snapshots')
                        snapshots = self._api('POST','/rest/v1/rpc/'+snapshot_rpc, {'p_versions':list(versions)})
                        if type(snapshots) is not list or len(snapshots) > len(versions):
                            raise ValueError('invalid_bookmark_snapshots')
                        for row in snapshots:
                            destination = versions.pop(identifier(row['version_id']))
                            captured_at = row['captured_at']
                            datetime.strptime(captured_at, '%Y-%m-%dT%H:%M:%S.%fZ')
                            destination['snapshot'] = {'captured_at':captured_at,
                                'final_url':library_bookmark_url(row['final_url'])}
                            if self._bookmark_enrichment:
                                for key in ('social', 'insights'):
                                    if row.get(key) is not None:
                                        destination[key] = row[key]
                        if self._source_tags and not self._bookmark_enrichment:
                            by_version = {item['published_version_id']:item['bookmark']
                                          for item in result['items']
                                          if 'bookmark' in item and item['published_version_id'] is not None}
                            social = self._api('POST','/rest/v1/rpc/list_published_social_metadata',
                                               {'p_versions':list(by_version)})
                            if type(social) is not list or len(social)>len(by_version):
                                raise ValueError('invalid_social_metadata')
                            for row in social:
                                by_version.pop(identifier(row['version_id']))['social'] = row['social']
            items = {item['published_version_id']: item for item in result['items']
                     if item['published_version_id'] is not None}
            if items and self._photo_indexer is not None:
                photos = self._api('POST','/rest/v1/rpc/list_published_photo_visuals',
                                   {'p_versions':list(items)})
                if type(photos) is not list or len(photos) > len(items):
                    raise ValueError('invalid_photo_listing')
                for photo in photos:
                    item = items[photo['version_id']]
                    if 'photo' in item:
                        raise ValueError('invalid_photo_listing')
                    metadata = {key: photo[key] for key in ('labels','thumbnail_base64','has_text')}
                    if self._source_tags and 'suggested_tags' in photo:
                        metadata['suggested_tags'] = photo['suggested_tags']
                    item['photo'] = metadata
                if photos and self._photo_descriptions:
                    owned = {item['version_id'] for item in photos}
                    descriptions = self._api('POST','/rest/v1/rpc/list_published_photo_descriptions',
                                             {'p_versions':sorted(owned)})
                    if type(descriptions) is not list or len(descriptions)>len(owned):
                        raise ValueError('invalid_photo_descriptions')
                    for row in descriptions:
                        version = identifier(row['version_id'])
                        owned.remove(version)
                        description = row['description']
                        if not isinstance(description,str) or not 1<=len(description)<=240:
                            raise ValueError('invalid_photo_description')
                        items[version]['photo']['description'] = description
            if items and self._document_typeahead:
                documents = self._api('POST', '/rest/v1/rpc/list_published_document_terms',
                                      {'p_versions':list(items)})
                if type(documents) is not list or len(documents) > len(items):
                    raise ValueError('invalid_document_terms')
                for document in documents:
                    item = items.pop(document['version_id'])
                    if item['kind'] == 'bookmark':
                        # Older Windows clients accept document_terms only on files.
                        if 'bookmark' in item:
                            item['bookmark']['terms'] = document['terms']
                    else:
                        item['document_terms'] = document['terms']
            if known_items is not None and result['items'] and self._sync_base(limit,include_previews,include_health)!=manifest:
                # Enrichment and the manifest use separate reads. Never cache
                # metadata under a revision captured before a concurrent edit.
                raise LibraryError('sync_changed')
            return result
        except LibraryError:
            raise
        except Exception:
            raise LibraryError('library_unavailable') from None

    def open(self, source_id, version_id):
        documents=self._rpc('open_published_text', {'p_source':source_id,'p_version':version_id})
        try:
            from services.worker.image_processing import attach_original
            return attach_original(self._api,source_id,version_id,
                enrich_published(self._api,source_id,version_id,documents))
        except Exception: raise LibraryError('library_operation_failed') from None

    def open_original(self, source_id, version_id, known_sha256=None):
        payload = {'p_source': source_id, 'p_version': version_id}
        if known_sha256 is not None:
            identity = self._rpc('published_original_identity', payload)
            if identity is None:
                return None
            if identity.get('source_sha256') == known_sha256:
                return {'unchanged': True, 'source_sha256': known_sha256, 'title': identity['title']}
        original = self._rpc('read_published_original', payload)
        try:
            return checked_original(source_id, version_id, original)
        except Exception:
            raise LibraryError('library_operation_failed') from None

    def delete(self, source_id):
        # Tombstone now; durable cleanup removes original/derivatives separately.
        return self._rpc('request_source_deletion', {'p_source_id':source_id})

    def cleanup(self, source_id):
        return self._rpc('complete_source_cleanup',{'p_source':source_id})

    def process(self, source_id, job_id, expected_attempts):
        self._owner()
        self._validate_process_scope()
        try:
            if type(expected_attempts) is not int or not 0<=expected_attempts<=2:
                raise ValueError()
            return self._api('POST','/rest/v1/rpc/request_automatic_processing',
                {'p_source':identifier(source_id),'p_job':identifier(job_id),'p_attempts':expected_attempts})
        except Exception:
            raise LibraryError('library_operation_failed') from None

    def _validate_process_scope(self):
        """Trusted composition may refuse work before changing durable intent."""
