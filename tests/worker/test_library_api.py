"""Synthetic ASGI requests; no network, models or hosted database."""
import asyncio
import base64
import json
import threading
import unittest
from unittest.mock import Mock

from services.worker.library_api import LibraryAPI
from services.worker.library_session import LibrarySession, LibraryError

ID = '00000000-0000-0000-0000-000000000001'


class APITests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.session = Mock(spec=LibrarySession)
        for name in ('import_text', 'search', 'status', 'open', 'delete', 'list_sources','model_status'):
            getattr(self.session, name).return_value = {'ok': True}
        self.factory = Mock(return_value=self.session)
        self.app = LibraryAPI(self.factory)

    async def request(self, path='/v1/status', value=None, raw=None, headers=None, method='POST'):
        raw = raw if raw is not None else json.dumps(value if value is not None else {'source_id': ID}).encode()
        scope = {'type':'http','path':path,'method':method,'query_string':b'',
                 'headers':headers if headers is not None else [
                     (b'authorization', b'Bearer synthetic-token'),
                     (b'content-type', b'application/json'),
                     (b'content-length', str(len(raw)).encode())]}
        queue = asyncio.Queue()
        await queue.put({'type':'http.request','body':raw})
        output = []
        async def send(event): output.append(event)
        await self.app(scope, queue.get, send)
        await asyncio.sleep(0)
        return output

    async def test_all_library_routes(self):
        cases = [('/v1/import', {'request_id':ID,'title':'Note','media':'text/plain',
                  'content_base64':base64.b64encode(b'hello').decode()},202),
                 ('/v1/search',{'query':'security'},200),
                 ('/v1/status',{'source_id':ID},200),
                 ('/v1/open',{'source_id':ID,'version_id':ID},200),
                 ('/v1/delete',{'source_id':ID},200),
                 ('/v1/list',{'limit':20,'cursor':None},200),
                 ('/v1/model-status',{},200)]
        for path, value, status in cases:
            with self.subTest(path=path):
                result = await self.request(path,value)
                self.assertEqual(result[0]['status'],status)
        self.assertEqual(self.session.import_text.call_args.kwargs['original'], b'hello')
        self.assertIn('cancel',self.session.search.call_args.kwargs)
        self.assertIn('cancel',self.session.model_status.call_args.kwargs)

    async def test_search_previews_advertised_only_when_enabled(self):
        path = '/v1/search-previews'
        self.assertEqual((await self.request(path, {'query': 'cedar'}))[0]['status'], 404)
        self.factory.assert_not_called()
        self.app = LibraryAPI(self.factory, search_previews=True)
        listing = await self.request('/v1/list', {})
        self.assertIs(json.loads(listing[1]['body'])['search_previews_enabled'], True)
        self.session.search_previews.return_value = {'version': 'search-previews-v1', 'windows': []}
        self.assertEqual((await self.request(path, {'query': 'cedar'}))[0]['status'], 200)
        self.session.search_previews.assert_called_once()
        self.assertIn('cancel', self.session.search_previews.call_args.kwargs)
        self.session.search.assert_not_called()

    async def test_incremental_first_page_validates_revisions_and_preserves_conflict(self):
        current = {ID:'a'*64}
        for value in ({'known_items':{ID:'bad'}}, {'known_items':[]},
                      {'known_items':current,'annotation_query':'photo'}):
            self.assertEqual((await self.request('/v1/list',value))[0]['status'],400)
        self.factory.assert_not_called()
        self.session.list_sources.return_value = {
            'items':[], 'next_cursor':None, 'sync_keys':[{'source_id':ID,'revision':'a'*64}],
        }
        output = await self.request('/v1/list',{'known_items':current})
        self.assertEqual(output[0]['status'],200)
        self.assertEqual(json.loads(output[1]['body'])['items'],[])
        self.session.list_sources.assert_called_once_with(known_items=current)
        self.session.list_sources.side_effect = LibraryError('sync_changed')
        output = await self.request('/v1/list',{'known_items':current})
        self.assertEqual(output[0]['status'],409)
        self.assertEqual(json.loads(output[1]['body']),{'error':'sync_changed'})

    async def test_owned_reads_can_finish_while_another_account_waits_for_search(self):
        started, finish = threading.Event(), threading.Event()
        self.session.search.side_effect = lambda **kwargs: (
            started.set(), finish.wait(2), {'windows': []})[-1]
        self.session.search_keywords.return_value = {'windows': []}
        self.app = LibraryAPI(self.factory, search_previews=True)
        searching = asyncio.create_task(self.request('/v1/search', {'query': 'archive queue'}))
        try:
            self.assertTrue(await asyncio.to_thread(started.wait, 1))
            raw = b'{"query":"Cedar"}'
            result = await self.request('/v1/search-keywords', raw=raw, headers=[
                (b'authorization', b'Bearer other-synthetic-token'),
                (b'content-type', b'application/json'),
                (b'content-length', str(len(raw)).encode()),
            ])
            self.assertEqual(result[0]['status'], 200)
            self.assertFalse(searching.done())
            self.assertEqual(self.factory.call_args.args[0], 'other-synthetic-token')
            self.session.search.assert_called_once()
            self.assertEqual((await self.request('/v1/search', {'query': 'new work'}))[0]['status'], 429)
        finally:
            finish.set()
            await searching

    async def test_listing_rejects_invalid_cursor_limits_and_owner_before_work(self):
        for value in ({'owner':ID},{'limit':True},{'limit':21},{'cursor':'x'*257},{'cursor':'not-json'}):
            self.assertEqual((await self.request('/v1/list',value=value))[0]['status'],400)
        self.factory.assert_not_called()

    async def test_reject_owner_override_and_invalid_inputs_before_factory(self):
        cases = [('/v1/status',{'source_id':ID,'user_id':ID}),
                 ('/v1/open',{'source_id':ID}),
                 ('/v1/delete',{'source_id':'invalid'}),
                 ('/v1/search',{'query':'x','limit':True}),
                 ('/v1/import',{'request_id':ID,'title':'x','media':'text/html','content_base64':'eA=='})]
        for path,value in cases:
            self.assertEqual((await self.request(path,value))[0]['status'],400)
        self.factory.assert_not_called()

    async def test_file_confirmation_is_a_strict_optional_boolean(self):
        body = {'request_id':ID,'title':'note.md','media':'text/markdown','content_base64':'eA=='}
        for value in ('true',1,None):
            self.assertEqual((await self.request('/v1/import',dict(body,confirm_cloud_storage=value)))[0]['status'],400)
        self.factory.assert_not_called()
        self.assertEqual((await self.request('/v1/import',dict(body,confirm_cloud_storage=True)))[0]['status'],202)
        self.assertIs(self.session.import_text.call_args.kwargs['confirm_cloud_storage'],True)
        for code,status in (('file_import_disabled',403),('file_confirmation_required',403),('file_invalid',400),('file_exceeds_pilot_budget',400)):
            self.session.import_text.side_effect = LibraryError(code)
            result = await self.request('/v1/import',dict(body,confirm_cloud_storage=True))
            self.assertEqual(result[0]['status'],status)
            self.assertNotIn(code,result[1]['body'].decode())

    async def test_missing_and_duplicate_auth(self):
        for headers in ([],[(b'authorization',b'Bearer a'),(b'authorization',b'Bearer b')]):
            self.assertEqual((await self.request(headers=headers))[0]['status'],401)
        self.factory.assert_not_called()

    async def test_strict_json_and_size(self):
        for raw in (b'{"source_id":"a","source_id":"b"}',b'{"limit":NaN}',b'x'*98305):
            self.assertEqual((await self.request(raw=raw))[0]['status'],400)
        self.factory.assert_not_called()

    async def test_errors_are_redacted_and_no_store(self):
        self.session.status.side_effect = RuntimeError('secret password')
        output = await self.request()
        self.assertEqual(output[0]['status'],503)
        self.assertNotIn(b'secret',output[1]['body'])
        self.assertIn((b'cache-control',b'no-store'),output[0]['headers'])
        self.session.status.side_effect = LibraryError('session_unavailable')
        self.assertEqual((await self.request())[0]['status'],401)

    async def test_search_dependency_failures_use_safe_distinct_statuses(self):
        for code,status in (('session_unavailable',401),('model_unavailable',502),
                            ('library_unavailable',503),('search_failed',503)):
            self.session.search.side_effect = LibraryError(code)
            result = await self.request('/v1/search',{'query':'synthetic'})
            self.assertEqual(result[0]['status'],status)
            self.assertEqual(json.loads(result[1]['body']),{'error':code if code in ('session_unavailable','model_unavailable') else 'operation_failed'})
            if code not in ('session_unavailable','model_unavailable'):
                self.assertNotIn(code,result[1]['body'].decode())

    async def test_model_failure_codes_are_fixed_and_readiness_has_no_input_target(self):
        from services.worker.model_availability import MODEL_HTTP
        for code,status in MODEL_HTTP.items():
            self.session.search.side_effect = LibraryError(code)
            output = await self.request('/v1/search',{'query':'fixture'})
            self.assertEqual(output[0]['status'],status)
            self.assertEqual(json.loads(output[1]['body']),{'error':code})
        self.assertEqual((await self.request('/v1/model-status',{'url':'https://untrusted.invalid'}))[0]['status'],400)

    async def test_unknown_route_and_method(self):
        self.assertEqual((await self.request('/nope'))[0]['status'],404)
        self.assertEqual((await self.request(method='GET'))[0]['status'],405)
        self.factory.assert_not_called()

    async def test_invalid_output_hidden(self):
        self.session.status.return_value = {'bad':float('nan')}
        self.assertEqual((await self.request())[0]['status'],503)

    async def test_disconnect_cancels_and_holds_slot_until_thread_returns(self):
        started, finish = threading.Event(), threading.Event()
        def work(**kwargs):
            started.set()
            finish.wait(2)
            return {'ok':True}
        self.session.status.side_effect = work
        queue = asyncio.Queue()
        raw = json.dumps({'source_id':ID}).encode()
        await queue.put({'type':'http.request','body':raw})
        scope = {'type':'http','method':'POST','path':'/v1/status','query_string':b'',
                 'headers':[(b'authorization',b'Bearer test'),(b'content-type',b'application/json'),
                            (b'content-length',str(len(raw)).encode())]}
        async def send(event): pass
        task = asyncio.create_task(self.app(scope,queue.get,send))
        try:
            for _ in range(100):
                if started.is_set(): break
                await asyncio.sleep(.005)
            self.assertTrue(started.is_set())
            await queue.put({'type':'http.disconnect'})
            await task
            self.assertTrue(self.factory.call_args.args[1].is_set())
            self.assertEqual((await self.request())[0]['status'],429)
        finally:
            finish.set()
            await asyncio.sleep(.05)
        self.session.status.side_effect = None
        self.assertEqual((await self.request())[0]['status'],200)

    async def test_real_library_boundary_keeps_each_bearer_owner_isolated(self):
        from services.worker.service_clients import SessionClient
        calls = []
        def factory(token, cancel):
            api = Mock(spec=SessionClient)
            def call(method, path, payload=None):
                calls.append((token,path))
                if path == '/auth/v1/user':
                    if token == 'forged': raise RuntimeError('invalid JWT')
                    return {'id':ID}
                # Simulate authoritative SQL/RLS refusal for another owner.
                return [] if token == 'other' else [{'source_id':ID}]
            api.side_effect = call
            return LibrarySession(api,Mock(),Mock())
        self.app = LibraryAPI(factory)
        for token, expected in (('owner',200),('other',200),('forged',401)):
            raw = json.dumps({'source_id':ID}).encode()
            result = await self.request(raw=raw,headers=[
                (b'authorization',('Bearer '+token).encode()),
                (b'content-type',b'application/json'),(b'content-length',str(len(raw)).encode())])
            self.assertEqual(result[0]['status'],expected)
            if token == 'other': self.assertEqual(json.loads(result[1]['body']),[])
        self.assertNotIn(('forged','/rest/v1/rpc/source_processing_status'),calls)

    async def test_response_deadline_cancels_without_releasing_active_worker(self):
        from unittest.mock import patch
        finish = threading.Event()
        self.session.status.side_effect = lambda **kwargs: finish.wait(2)
        async def deadline(*args, **kwargs):
            await asyncio.sleep(.01)
            return set(), set(args[0])
        try:
            with patch('services.worker.library_api.asyncio.wait',side_effect=deadline):
                result = await self.request()
            self.assertEqual(result[0]['status'],504)
            self.assertTrue(self.factory.call_args.args[1].is_set())
            self.assertEqual((await self.request())[0]['status'],429)
        finally:
            finish.set()
            await asyncio.sleep(.05)

    async def test_deep_json_and_invalid_base64_are_rejected(self):
        raw = b'['*1500+b'0'+b']'*1500
        self.assertEqual((await self.request(raw=raw))[0]['status'],400)
        result = await self.request('/v1/import', {'request_id':ID,'title':'x',
                     'media':'text/plain','content_base64':'%%%invalid'})
        self.assertEqual(result[0]['status'],400)
        self.factory.assert_not_called()

    async def test_only_search_has_separate_startup_allowance(self):
        from unittest.mock import patch
        original=asyncio.wait
        allowances=[]
        async def observe(*args,**kwargs):
            allowances.append(kwargs['timeout'])
            return await original(*args,**kwargs)
        with patch('services.worker.library_api.asyncio.wait',side_effect=observe):
            self.assertEqual((await self.request('/v1/search',{'query':'cedar'}))[0]['status'],200)
            self.assertEqual((await self.request())[0]['status'],200)
        self.assertEqual(allowances,[90,30])
