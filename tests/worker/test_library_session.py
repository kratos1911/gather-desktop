import unittest
from unittest.mock import Mock, patch

from services.worker.bookmark_insights import bookmark_insights
from services.worker.library_session import LibrarySession, LibraryError
from services.worker.search import SearchError
from services.worker.service_clients import SessionClient

OWNER = '00000000-0000-0000-0000-000000000001'
SOURCE = '00000000-0000-0000-0000-000000000002'


class LibraryTests(unittest.TestCase):
    def test_library_sync_hydrates_only_changed_sources(self):
        session = LibrarySession(self.api, self.factory, self.provider, item_annotations=True,
                                 source_tags=True, photo_indexer=object())
        def row(index, revision):
            source_id = f'00000000-0000-0000-0000-00000000080{index}'
            return dict(source_id=source_id, title=f'photo-{index}.png', kind='file',
                        created_at=f'2026-12-17T00:00:0{index}.000000Z', published_version_id=source_id,
                        processing_version_id=source_id, job_id=source_id, state='ready', attempts=1,
                        error_code=None, revision=revision*64)

        def projections(rows):
            return ([dict(source_id=item['source_id'], version_id=item['published_version_id'],
                          notes='', summary=None, tags=['Cartoon']) for item in rows],
                    [dict(version_id=item['published_version_id'], labels=[], thumbnail_base64='/9j/AA==',
                          has_text=False) for item in rows])

        first = [row(3,'a'),row(2,'b'),row(1,'c')]
        self.api.side_effect = [{'id':OWNER},first,*projections(first),first]
        initial = session.list_sources(known_items={})
        known = {entry['source_id']:entry['revision'] for entry in initial['sync_keys']}
        self.api.reset_mock()
        self.api.side_effect = [{'id':OWNER},first]
        unchanged = session.list_sources(known_items=known)
        self.assertEqual(unchanged['items'], [])
        self.assertEqual(unchanged['sync_keys'],initial['sync_keys'])
        self.assertEqual(self.api.call_count,2)

        self.api.reset_mock()
        edited = row(2,'d')
        updated = [first[0],edited]
        self.api.side_effect = [{'id':OWNER},updated,*projections([edited]),updated]
        delta = session.list_sources(known_items=known)
        self.assertEqual([item['source_id'] for item in delta['items']],[edited['source_id']])
        self.assertEqual([key['source_id'] for key in delta['sync_keys']],
                         [item['source_id'] for item in updated])
        self.assertEqual(self.api.call_args_list[2].args[2],{'p_sources':[edited['source_id']]})
        self.assertEqual(self.api.call_args_list[3].args[2],{'p_versions':[edited['published_version_id']]})
        self.provider.infer.assert_not_called()

        self.api.side_effect = [{'id':OWNER},updated,*projections([edited]),first]
        with self.assertRaisesRegex(LibraryError,'^sync_changed$'):
            session.list_sources(known_items=known)

    def test_photo_tags_use_existing_owned_list_reads(self):
        session = LibrarySession(self.api, self.factory, self.provider, item_annotations=True,
                                 source_tags=True, photo_indexer=object(), photo_descriptions=True)
        version = '00000000-0000-0000-0000-000000000003'
        source = dict(source_id=SOURCE, title='illustration.png', kind='file',
                      created_at='2026-12-17T00:00:00.000000Z', published_version_id=version,
                      processing_version_id=version, job_id=version, state='ready', attempts=1,
                      error_code=None)
        self.api.side_effect = [
            {'id': OWNER}, [source],
            [dict(source_id=SOURCE, version_id=version, notes='', summary=None, tags=['Dog'])],
            [dict(version_id=version, labels=['dog'], thumbnail_base64='/9j/AA==',
                  has_text=False, suggested_tags=['Cartoon'])],
            [dict(version_id=version, description='A cartoon of a dog.')],
        ]
        item = session.list_sources()['items'][0]
        self.assertEqual(item['tags'], ['Dog'])
        self.assertEqual(item['photo']['suggested_tags'], ['Cartoon'])
        self.assertEqual(self.api.call_count, 5)
        self.provider.infer.assert_not_called()

    def test_annotation_search_returns_owned_metadata_without_inference(self):
        session = LibrarySession(self.api, self.factory, self.provider, item_annotations=True)
        timestamp = '2026-12-09T00:00:00.000000Z'
        source = dict(source_id=SOURCE,title='Queued note',kind='file',created_at=timestamp,
                      published_version_id=None,processing_version_id=None,job_id=None,
                      state=None,attempts=None,error_code=None)
        self.api.side_effect = [
            {'id':OWNER}, [source],
            [{'source_id':SOURCE,'version_id':None,'notes':'Passport renewal','summary':None,'tags':None}],
        ]
        page = session.list_sources(annotation_query='renew',annotation_format='text')
        self.assertEqual(page['items'][0]['notes'], 'Passport renewal')
        self.assertTrue(page['item_annotations_enabled'])
        self.assertEqual(self.api.call_args_list[1].args[1],'/rest/v1/rpc/find_library_annotation_sources')
        self.provider.infer.assert_not_called()
        self.factory.assert_not_called()

    def test_article_summary_keeps_complete_saved_sentences_in_order(self):
        first = 'Orchid lighting should be indirect during the summer months.'
        second = 'For orchids, artificial lighting also works during winter.'
        result = bookmark_insights(
            first + '\n' + second + '\nTruncated unrelated passage here',
            public_caption=False,
        )
        self.assertEqual(result['summary'], first + ' ' + second)
        self.assertIn('lighting', result['suggested_tags'])
        self.assertIsNone(bookmark_insights('Log in', public_caption=True))

    def setUp(self):
        self.api = Mock(spec=SessionClient, return_value={'id':OWNER})
        self.factory, self.provider = Mock(), Mock()
        self.session = LibrarySession(self.api, self.factory, self.provider)

    def test_invalid_session_prevents_admission_and_inference(self):
        self.api.side_effect = RuntimeError('private credential details')
        with self.assertRaisesRegex(LibraryError, '^session_unavailable$'):
            self.session.import_text(request_id=SOURCE,title='test',original=b'x',media='text/plain')
        with self.assertRaisesRegex(LibraryError, '^session_unavailable$'):
            self.session.search('query')
        self.factory.assert_not_called()
        self.provider.infer.assert_not_called()

    def test_bookmark_admission_saves_metadata_without_inference(self):
        session = LibrarySession(self.api, self.factory, self.provider, bookmarks_enabled=True)
        self.api.side_effect = [{'id':OWNER}, {'source_id':SOURCE}]
        self.assertEqual(session.bookmark(SOURCE, '', 'HTTPS://Example.org/article?x=1#top', 'Private notes'),
                         {'source_id':SOURCE})
        self.api.assert_called_with('POST', '/rest/v1/rpc/save_library_bookmark', {
            'p_request':SOURCE,'p_title':'example.org',
            'p_url':'https://example.org/article?x=1#top','p_notes':'Private notes',
        })
        self.provider.infer.assert_not_called()
        self.factory.assert_not_called()

    def test_bookmark_rejects_invalid_destinations_after_auth(self):
        session = LibrarySession(self.api, self.factory, self.provider, bookmarks_enabled=True)
        for url in ('file:///example.txt', 'https://user@example.org/', 'https://example.org:444/',
                    'http://127.1/', 'http://192.168.0.1/'):
            with self.subTest(url=url), self.assertRaisesRegex(LibraryError, '^bookmark_invalid$'):
                session.bookmark(SOURCE, 'Test', url, '')
        self.assertEqual({call.args[1] for call in self.api.call_args_list}, {'/auth/v1/user'})

    def test_snapshot_is_owned_bounded_text_and_keeps_the_bookmark_on_denial(self):
        session = LibrarySession(self.api, self.factory, self.provider,
                                 bookmarks_enabled=True, bookmark_indexing=True)
        url = 'https://example.org/public'
        item = {'source_id':SOURCE,'url':url,'notes':''}
        self.provider.count_tokens.side_effect = len
        self.api.side_effect = [{'id':OWNER}, []]
        with self.assertRaisesRegex(LibraryError, '^source_unavailable$'):
            session.bookmark_index(SOURCE, url, 'text/plain', b'Example page')
        self.factory.assert_not_called()
        self.api.side_effect = [{'id':OWNER}, [item]]
        with self.assertRaisesRegex(LibraryError, '^bookmark_page_unavailable$'):
            session.bookmark_index(SOURCE, url, 'text/html',
                b'<head><meta name="robots" content="noarchive"></head><article>Excluded text</article>')
        self.factory.assert_not_called()
        self.api.side_effect = [{'id':OWNER}, [item]]
        receipt = dict(source_id=SOURCE,job_id=SOURCE,version_id=OWNER,automatic_processing=True)
        self.factory.return_value.call.return_value = receipt
        self.assertEqual(session.bookmark_index(SOURCE, url, 'text/html',
            b'<article><p>Public orchid notes.</p><script>invisible</script></article>'), receipt)
        self.factory.assert_called_once_with(OWNER)
        self.assertEqual(self.factory.return_value.call.call_args.args[0:2], ('submit_bookmark_snapshot', SOURCE))
        self.assertEqual(self.factory.return_value.call.call_args.args[3:5], (b'Public orchid notes.', url))
        self.provider.infer.assert_not_called()

    def test_bookmark_terms_keep_old_library_clients_compatible(self):
        session = LibrarySession(self.api, self.factory, self.provider,
                                 bookmarks_enabled=True, bookmark_indexing=True,
                                 document_typeahead=True)
        url = 'https://example.org/public'
        timestamp = '2026-12-02T00:00:00.000000Z'
        row = dict(source_id=SOURCE, title='Test bookmark', kind='bookmark', created_at=timestamp,
                   published_version_id=OWNER, processing_version_id=OWNER, job_id=SOURCE,
                   state='ready', attempts=1, error_code=None)
        self.api.side_effect = [
            {'id':OWNER}, [row], [{'source_id':SOURCE,'url':url,'notes':''}],
            [{'version_id':OWNER,'final_url':url,'captured_at':timestamp}],
            [{'version_id':OWNER,'terms':['orchid']}],
        ]
        result = session.list_sources()
        item, = result['items']
        self.assertNotIn('document_terms', item)
        self.assertEqual(item['bookmark']['terms'], ['orchid'])

    def test_bookmark_enrichment_uses_only_the_stored_caption_and_no_inference(self):
        session = LibrarySession(self.api, self.factory, self.provider, bookmarks_enabled=True,
                                 bookmark_indexing=True, source_tags=True, bookmark_enrichment=True)
        url = 'https://www.instagram.com/reel/Fixture/'
        article = (b'<head><meta property="og:description" content="Balance treble for a clear audio mix. '
                   b'Lower the treble during the final transition. #SoundDesign">'
                   b'<meta name="author" content="Studio Example"></head>'
                   b'<article>Subscribe to see the hidden video.</article>')
        self.api.side_effect = [{'id':OWNER}, [{'source_id':SOURCE,'url':url,'notes':'Private orchard'}]]
        self.provider.count_tokens.side_effect = len
        self.factory.return_value.call.return_value = dict(
            source_id=SOURCE,job_id=SOURCE,version_id=OWNER,automatic_processing=True)
        session.bookmark_index(SOURCE, url, 'text/html', article)
        operation, *args = self.factory.return_value.call.call_args.args
        self.assertEqual(operation, 'submit_enriched_bookmark_snapshot')
        self.assertIn('treble', args[-1]['suggested_tags'])
        self.assertIn('Balance treble', args[-1]['summary'])
        for unrelated in ('Studio Example', 'Subscribe', '#SoundDesign', 'Private orchard'):
            self.assertNotIn(unrelated, args[-1]['summary'])
        self.provider.infer.assert_not_called()

    def test_enriched_list_uses_one_version_scoped_snapshot_lookup(self):
        session = LibrarySession(self.api, self.factory, self.provider, bookmarks_enabled=True,
                                 bookmark_indexing=True, source_tags=True, bookmark_enrichment=True)
        url = 'https://example.org/public'
        timestamp = '2026-12-05T00:00:00.000000Z'
        row = dict(source_id=SOURCE,title='Test bookmark',kind='bookmark',created_at=timestamp,
                   published_version_id=OWNER,processing_version_id=OWNER,job_id=SOURCE,
                   state='ready',attempts=1,error_code=None)
        insights = {'summary':'Orchids grow best with indirect light.', 'suggested_tags':['orchids']}
        self.api.side_effect = [
            {'id':OWNER}, [row], [], [{'source_id':SOURCE,'url':url,'notes':''}],
            [{'version_id':OWNER,'final_url':url,'captured_at':timestamp,'social':None,'insights':insights}],
        ]
        bookmark = session.list_sources()['items'][0]['bookmark']
        self.assertEqual(bookmark['insights'], insights)
        self.assertNotIn('social', bookmark)
        self.api.assert_called_with('POST', '/rest/v1/rpc/list_published_bookmark_details',
                                    {'p_versions':[OWNER]})

    def test_search_preserves_only_allowlisted_dependency_diagnostic(self):
        for code in ('session_unavailable','model_unavailable','library_unavailable','search_failed'):
            with patch('services.worker.library_session.search',side_effect=SearchError(code)):
                with self.assertRaisesRegex(LibraryError,'^'+code+'$'):
                    self.session.search('query')
        with patch('services.worker.library_session.search',side_effect=SearchError('secret document text')):
            with self.assertRaisesRegex(LibraryError,'^search_failed$'):
                self.session.search('query')

    def test_import_owner_comes_from_auth_not_payload(self):
        with patch('services.worker.library_session.submit', return_value={'queued':True}) as submit:
            self.session.import_text(request_id=SOURCE,title='test',original=b'x',media='text/plain')
            self.factory.assert_called_once_with(OWNER)
            self.assertNotIn('owner', submit.call_args.kwargs)
        with self.assertRaises(TypeError):
            self.session.import_text(owner=SOURCE)

    def test_every_operation_rechecks_auth_and_retains_session(self):
        self.session.status(SOURCE)
        self.session.open(SOURCE, OWNER)
        self.session.delete(SOURCE)
        self.assertEqual([call.args[1] for call in self.api.call_args_list], [
            '/auth/v1/user','/rest/v1/rpc/source_processing_status_with_recovery',
            '/auth/v1/user','/rest/v1/rpc/open_published_text',
            '/auth/v1/user','/rest/v1/rpc/request_source_deletion'])
        self.factory.assert_not_called()
        self.provider.infer.assert_not_called()

    def test_malformed_auth_identity_never_reaches_admission(self):
        self.api.return_value = {'id':'invalid'}
        with self.assertRaises(LibraryError):
            self.session.import_text(request_id=SOURCE,title='test',original=b'x',media='text/plain')
        self.factory.assert_not_called()

    def test_invalid_resource_identifier_does_not_reach_rpc(self):
        with self.assertRaisesRegex(LibraryError, '^library_operation_failed$'):
            self.session.delete("'; drop table sources")
        self.assertEqual(self.api.call_count, 1)

    def test_database_failure_is_redacted(self):
        self.factory.side_effect = RuntimeError('secret connection details')
        with self.assertRaisesRegex(LibraryError, '^import_failed$'):
            self.session.import_text(request_id=SOURCE,title='test',original=b'x',media='text/plain')


if __name__ == '__main__':
    unittest.main()
