"""Internal ASGI library adapter. No listener, deployment, signup or credentials.

Trusted composition constructs a fresh LibrarySession for (bearer, cancel).
All remote dependencies must retain their existing bounded transports.
"""
import asyncio
import base64
import binascii
import json
import re
import sys
import threading
import time

from services.worker.library_session import LibrarySession, LibraryError, identifier
from services.worker.service_transport import strict_json, credential
from services.worker.ingestion import parse
from services.worker.text_processing import MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES
from services.worker.source_listing import known_revisions, parameters
from services.worker.model_availability import MODEL_HTTP
from services.worker.pdf_processing import validate_bytes as validate_pdf_bytes
from services.worker.docx_processing import MEDIA as DOCX_MEDIA, validate_bytes as validate_docx_bytes, ERRORS as DOCX_ERRORS
from services.worker.image_processing import MEDIA as IMAGE_MEDIA, validate_bytes as validate_image_bytes, ERRORS as IMAGE_ERRORS
from services.worker.upload_limits import REQUEST_BYTES
from services.worker.trial_distribution import PUBLIC_PATHS
from services.worker.bookmarks import MAX_SNAPSHOT_BYTES

ROUTES = {
    '/v1/import': ({'request_id', 'title', 'media', 'content_base64'}, {'source_id','confirm_cloud_storage'}),
    '/v1/bookmark': ({'request_id', 'title', 'url', 'notes'}, set()),
    '/v1/bookmark-index': ({'source_id', 'final_url', 'content_type', 'content_base64'}, set()),
    '/v1/tag': ({'source_id','label','add'}, set()),
    '/v1/item-notes': ({'source_id','notes','expected'}, set()),
    '/v1/search': ({'query'}, {'limit'}),
    '/v1/search-previews': ({'query'}, {'limit','photo_descriptions'}),
    '/v1/search-keywords': ({'query'}, {'limit','photo_descriptions'}),
    '/v1/status': ({'source_id'}, set()),
    '/v1/open': ({'source_id', 'version_id'}, set()),
    '/v1/open-original': ({'source_id', 'version_id'}, {'known_sha256'}),
    '/v1/delete': ({'source_id'}, set()),
    '/v1/list': (set(), {'limit','cursor','annotation_query','annotation_format','annotation_source','known_items'}),
    '/v1/model-status': (set(), set()),
    '/v1/process': ({'source_id','job_id','expected_attempts'}, set()),
    '/v1/cleanup': ({'source_id'}, set()),
}
SEARCH_ROUTES = ('/v1/search','/v1/search-previews')
PREVIEW_ROUTES = ('/v1/search-previews', '/v1/search-keywords')
READ_ROUTES = frozenset(('/v1/list', '/v1/status', '/v1/open', '/v1/open-original', '/v1/search-keywords'))


def validate(path, value):
    required, optional = ROUTES[path]
    if type(value) is not dict or not required <= value.keys() or value.keys()-required-optional:
        raise ValueError()
    for key in ('request_id', 'source_id', 'version_id', 'job_id'):
        if key in value:
            identifier(value[key])
    if path == '/v1/process' and (type(value['expected_attempts']) is not int or not 0<=value['expected_attempts']<=2):
        raise ValueError()
    if path == '/v1/list':
        parameters(value.get('limit',20),value.get('cursor'))
        if 'known_items' in value:
            if value.get('cursor') is not None or any(key in value for key in ('annotation_source','annotation_query','annotation_format')):
                raise ValueError()
            known_revisions(value['known_items'])
        if 'annotation_source' in value:
            identifier(value['annotation_source'])
            if 'annotation_query' in value or value.get('cursor') is not None:
                raise ValueError()
        if 'annotation_format' in value and 'annotation_query' not in value:
            raise ValueError()
        if 'annotation_query' in value and (
            type(value['annotation_query']) is not str or not value['annotation_query'].strip()
            or len(value['annotation_query'].encode())>8192 or value.get('annotation_format','all')
            not in ('all','bookmark','image','pdf','docx','markdown','text')):
            raise ValueError()
    if path == '/v1/item-notes' and (
        type(value['notes']) is not str or len(value['notes'])>2048
        or type(value['expected']) is not str or len(value['expected'])>16000):
        raise ValueError()
    if path == '/v1/import':
        if 'confirm_cloud_storage' in value and type(value['confirm_cloud_storage']) is not bool:
            raise ValueError()
        title = value['title']
        if not isinstance(title, str) or not title.strip() or len(title) > 500:
            raise ValueError()
        raw = base64.b64decode(value.pop('content_base64'), validate=True)
        # Heavy PDF parsing belongs after real Auth, not in frame validation.
        if value['media'] in IMAGE_MEDIA:
            if validate_image_bytes(raw) != value['media']: raise ValueError()
        elif value['media']==DOCX_MEDIA: validate_docx_bytes(raw)
        elif value['media']=='application/pdf': validate_pdf_bytes(raw)
        else: parse(raw, value['media'])
        value['original'] = raw
    if path == '/v1/bookmark' and any(
        type(value[k]) is not str or len(value[k].encode()) > maximum
        for k, maximum in (('title',2000),('url',16384),('notes',8192))
    ):
        raise ValueError()
    if path == '/v1/bookmark-index':
        if (type(value['final_url']) is not str or len(value['final_url'])>4096
            or value['content_type'] not in ('text/html','application/xhtml+xml','text/plain')
            or type(value['content_base64']) is not str
            or len(value['content_base64'])>4*((MAX_SNAPSHOT_BYTES+2)//3)):
            raise ValueError()
        value['original'] = base64.b64decode(value.pop('content_base64'), validate=True)
        if not 0 < len(value['original']) <= MAX_SNAPSHOT_BYTES:
            raise ValueError()
    if 'known_sha256' in value and (type(value['known_sha256']) is not str
            or not re.fullmatch('[0-9a-f]{64}', value['known_sha256'])):
        raise ValueError()
    if path in (*SEARCH_ROUTES, '/v1/search-keywords'):
        if (not isinstance(value['query'], str) or not value['query'].strip()
                or len(value['query'].encode('utf-8')) > 8192
                or type(value.get('limit', 20)) is not int
                or not 1 <= value.get('limit', 20) <= 20):
            raise ValueError()
    if 'photo_descriptions' in value and type(value['photo_descriptions']) is not bool:
        raise ValueError()
    return value


class LibraryAPI:
    """Bounded read and work admission with an optional background dispatcher."""
    def __init__(self, session_factory, *, dispatcher=None, search_previews=False, file_previews=False,public_trial=False):
        if not callable(session_factory) or type(search_previews) is not bool or type(file_previews) is not bool:
            raise ValueError('invalid_configuration')
        self.factory = session_factory
        self.dispatcher = dispatcher
        self.search_previews = search_previews
        self.file_previews = file_previews
        self.public_trial=public_trial
        self.max_request_bytes=REQUEST_BYTES if public_trial else MAX_REQUEST_BYTES
        self.max_response_bytes=4*1024*1024 if public_trial else MAX_RESPONSE_BYTES
        self.slot = threading.BoundedSemaphore(1)
        self.read_slot = threading.BoundedSemaphore(1)
        self.stopping = threading.Event()
        self._active = set()
        self._operations = set()

    def stop(self):
        """Called on the server event loop; retain slots until work returns."""
        self.stopping.set()
        if self.dispatcher is not None: self.dispatcher.stop()
        for event in tuple(self._active):
            event.set()

    async def drain(self):
        self.stop()
        if self.dispatcher is not None:
            await asyncio.to_thread(self.dispatcher.join)
        if self._operations:
            _, pending = await asyncio.wait(tuple(self._operations), timeout=17)
            if pending:
                raise RuntimeError('library_shutdown_incomplete')

    async def __call__(self, scope, receive, send):
        if scope['type'] == 'lifespan':
            while True:
                event = await receive()
                if event['type'] == 'lifespan.startup':
                    if self.dispatcher is not None: self.dispatcher.start()
                    await send({'type':'lifespan.startup.complete'})
                elif event['type'] == 'lifespan.shutdown':
                    try:
                        await self.drain()
                        await send({'type':'lifespan.shutdown.complete'})
                    except RuntimeError:
                        await send({'type':'lifespan.shutdown.failed', 'message':'library_shutdown_incomplete'})
                    return
        if scope['type'] != 'http':
            raise ValueError('http_only')

        async def reply(status, value):
            try:
                raw = json.dumps(value, allow_nan=False).encode('utf-8')
                if len(raw) > self.max_response_bytes:
                    raise ValueError()
            except (ValueError, TypeError, RecursionError):
                status, raw = 503, b'{"error":"invalid_service_output"}'
            await send({'type':'http.response.start', 'status':status, 'headers':[
                (b'content-type', b'application/json'), (b'cache-control', b'no-store'),
                (b'x-content-type-options', b'nosniff')]})
            await send({'type':'http.response.body', 'body':raw})

        path = scope.get('path')
        if self.public_trial and path in PUBLIC_PATHS:
            from services.worker.trial_distribution import serve_download
            if scope['method']=='GET' and not scope.get('query_string'):
                scope.get('gather.body_complete',lambda:None)()
            if await serve_download(scope,send,support=getattr(self,'support_email','')):
                return
        if self.public_trial and path == '/reset-password':
            from services.worker.password_reset import serve_password_reset
            if await serve_password_reset(scope,send,getattr(self,'password_reset_key',None)):
                return
        if self.public_trial and path == '/confirmed' and scope['method']=='GET' and not scope.get('query_string'):
            scope.get('gather.body_complete',lambda:None)()
            from hashlib import sha256
            script=b"history.replaceState(null,'','/confirmed')"
            policy=b"default-src 'none'; frame-ancestors 'none'; script-src 'sha256-"+base64.b64encode(sha256(script).digest())+b"'"
            html=b'<!doctype html><html lang="en"><meta charset="utf-8"><title>Gather</title><script>'+script+b'</script><h1>Return to Gather</h1><p>You can now return to the app and sign in with your confirmed email.</p></html>'
            await send({'type':'http.response.start','status':200,'headers':[
                (b'content-type',b'text/html; charset=utf-8'),(b'cache-control',b'no-store'),
                (b'content-security-policy',policy),
                (b'referrer-policy',b'no-referrer'),(b'x-content-type-options',b'nosniff')]})
            await send({'type':'http.response.body','body':html})
            return
        if self.stopping.is_set():
            return await reply(503, {'error':'server_stopping'})
        if (path not in ROUTES or (path in PREVIEW_ROUTES and not self.search_previews)
                or (path == '/v1/open-original' and not self.file_previews)):
            return await reply(404, {'error':'not_found'})
        if scope['method'] != 'POST':
            return await reply(405, {'error':'method_not_allowed'})
        headers = {}
        for key, value in scope.get('headers', []):
            headers.setdefault(key.lower(), []).append(value)
        auth = headers.get(b'authorization', [])
        try:
            if len(auth) != 1 or not auth[0].startswith(b'Bearer '):
                raise ValueError()
            token = auth[0][7:].decode('ascii')
            credential(token)
        except (ValueError, UnicodeError):
            return await reply(401, {'error':'authentication_required'})
        except Exception:
            return await reply(401, {'error':'authentication_required'})
        try:
            lengths = headers.get(b'content-length', [])
            if (scope.get('query_string') or len(lengths) != 1
                    or len(lengths[0]) > 7 or not lengths[0].isdigit()
                    or not 0 < int(lengths[0]) <= self.max_request_bytes
                    or headers.get(b'content-type') != [b'application/json']
                    or headers.get(b'content-encoding', []) not in ([], [b'identity'])
                    or b'transfer-encoding' in headers
                    or sum(len(k)+len(v) for k,v in scope['headers']) > 16384):
                raise ValueError()
            expected = int(lengths[0])
        except (ValueError, TypeError, RecursionError):
            return await reply(400, {'error':'invalid_request'})
        slot = self.read_slot if path in READ_ROUTES else self.slot
        if not slot.acquire(blocking=False):
            return await reply(429, {'error':'busy'})
        cancel = threading.Event()
        self._active.add(cancel)
        operation = watcher = None
        try:
            async def read():
                raw = bytearray()
                while True:
                    event = await receive()
                    if event['type'] != 'http.request':
                        raise ValueError()
                    raw.extend(event.get('body', b''))
                    if len(raw) > expected:
                        raise ValueError()
                    if not event.get('more_body', False):
                        break
                if len(raw) != expected:
                    raise ValueError()
                return validate(path, strict_json(bytes(raw)))
            try:
                remaining = min(5, scope.get('gather.deadline', time.monotonic()+5)-time.monotonic())
                value = await asyncio.wait_for(read(), max(.001, remaining))
                scope.get('gather.body_complete', lambda: None)()
            except (ValueError, TypeError, KeyError, binascii.Error, UnicodeError, RecursionError):
                return await reply(400, {'error':'invalid_request'})
            except asyncio.TimeoutError:
                return await reply(408, {'error':'request_timeout'})

            def invoke():
                session = self.factory(token, cancel)
                if not isinstance(session, LibrarySession):
                    raise ValueError('invalid_configuration')
                if cancel.is_set():
                    raise LibraryError('cancelled')
                method = getattr(session, {'/v1/import':'import_text','/v1/list':'list_sources',
                    '/v1/model-status':'model_status','/v1/search-previews':'search_previews',
                    '/v1/search-keywords':'search_keywords',
                    '/v1/open-original':'open_original','/v1/bookmark-index':'bookmark_index',
                    '/v1/item-notes':'item_notes'}.get(path, path[4:]))
                if path in (*SEARCH_ROUTES,'/v1/model-status'):
                    return method(**value, cancel=cancel)
                if path == '/v1/list' and self.file_previews:
                    return method(**value, include_previews=True)
                return method(**value)

            async def disconnected():
                while (await receive())['type'] != 'http.disconnect':
                    pass
                cancel.set()

            operation = asyncio.create_task(asyncio.to_thread(invoke))
            self._operations.add(operation)
            watcher = asyncio.create_task(disconnected())
            # Search alone may spend 60s in the existing startup gate, followed
            # by its existing 30s operation allowance. Inference stays at 15s.
            operation_timeout = 90 if path in SEARCH_ROUTES else 5 if path == '/v1/search-keywords' else 30
            done, _ = await asyncio.wait([operation, watcher], timeout=operation_timeout,
                                         return_when=asyncio.FIRST_COMPLETED)
            if watcher in done:
                return
            if operation not in done:
                return await reply(504, {'error':'operation_timeout'})
            try:
                result = operation.result()
            except LibraryError as error:
                code = str(error)
                status = 401 if code == 'session_unavailable' else 503
                if code=='trial_access_denied': status=403
                if code=='upload_size': status=400
                if code in ('trial_storage_exhausted','source_quota_exceeded'): status=429
                if code in MODEL_HTTP: status = MODEL_HTTP[code]
                elif code == 'library_unavailable': status = 503
                elif code == 'busy': status = 429
                elif code == 'sync_changed': status = 409
                elif code in ('file_import_disabled','file_confirmation_required'): status = 403
                elif code in ('file_invalid','file_exceeds_pilot_budget'): status = 400
                elif code == 'bookmark_invalid': status = 400
                elif code in ('bookmark_disabled','tag_disabled'): status = 403
                elif code in ('tag_invalid','tag_limit'): status = 400
                elif code == 'bookmark_page_unavailable': status = 422
                elif code == 'source_unavailable': status = 404
                elif code in DOCX_ERRORS:
                    status=504 if code=='docx_timeout' else 429 if code=='docx_busy' else 503 if code=='docx_parser_unavailable' else 400
                elif code in IMAGE_ERRORS:
                    status=504 if code=='image_timeout' else 429 if code=='image_busy' else 503 if code=='image_parser_unavailable' else 400
                elif code.startswith('pdf_'):
                    status=504 if code=='pdf_timeout' else 429 if code=='pdf_busy' else 503 if code=='pdf_parser_unavailable' else 400
                safe_codes = {'session_unavailable','library_unavailable',
                              'search_failed','invalid_query','cancelled','operation_failed'} | MODEL_HTTP.keys()
                print('Operator request failed: '+(code if code in safe_codes else 'operation_failed'),file=sys.stderr,flush=True)
                pdf_codes={'pdf_size','pdf_invalid','pdf_invalid_output','pdf_encrypted','pdf_active_content','pdf_page_limit',
                    'pdf_text_required','pdf_stream_limit','pdf_text_limit','pdf_parser_unavailable','pdf_busy','pdf_timeout','pdf_cancelled'}
                return await reply(status, {'error': code if code in MODEL_HTTP or code in pdf_codes or code in DOCX_ERRORS or code in IMAGE_ERRORS or code in ('session_unavailable','busy','trial_access_denied','upload_size','trial_storage_exhausted','source_quota_exceeded','bookmark_invalid','bookmark_disabled','bookmark_page_unavailable','bookmark_index_failed','source_unavailable','tag_disabled','tag_invalid','tag_limit','sync_changed') else 'operation_failed'})
            except Exception:
                return await reply(503, {'error':'operation_failed'})
            if path == '/v1/list' and self.search_previews:
                result = dict(result, search_previews_enabled=True, keyword_search_enabled=True)
            if path == '/v1/list' and self.file_previews:
                result = dict(result, original_open_enabled=True, original_revalidation_enabled=True)
            await reply(202 if path in ('/v1/import','/v1/bookmark-index') else 200, result)
        finally:
            cancel.set()
            if watcher:
                watcher.cancel()
            if operation:
                # Cancelling a thread await does not kill its thread. Retain the
                # slot until the bounded dependency has actually returned.
                def release(task):
                    self._operations.discard(task)
                    self._active.discard(cancel)
                    if not task.cancelled():
                        task.exception()
                    slot.release()
                operation.add_done_callback(release)
            else:
                self._active.discard(cancel)
                slot.release()



def create_app(*, supabase_url, publishable_key, admission_factory, provider):
    """Trusted server composition only; never take these values from a request.

    Worker scheduling, secret loading, listening and TLS are separate gates.
    """
    from services.worker.service_clients import SessionClient
    def session(token, cancel):
        api = SessionClient(supabase_url, publishable_key, token, cancel=cancel)
        return LibrarySession(api, admission_factory, provider)
    return LibraryAPI(session)
