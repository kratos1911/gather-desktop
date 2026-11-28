"""Synthetic request boundaries for the compact search path."""
import unittest
from unittest.mock import Mock

from services.worker.search import SearchError, keyword_previews, search
from tests.worker.test_search import Provider, Session


class SearchPreviewTests(unittest.TestCase):
    def setUp(self):
        self.session = Session(2)
        self.provider = Provider()
        first, second = self.session.rows
        first = dict(first, media_type='application/pdf', locations=[2], similarity=.1)
        second = dict(second, media_type='text/plain', locations=[], similarity=.2)
        self.batch = {'semantic': [second, first], 'keywords': [first]}

    def api(self, method, path, payload=None):
        if path.endswith('search_published_previews'):
            self.session.calls.append((method, path, payload))
            return self.batch
        if path != '/auth/v1/user' and not path.endswith('/list_library_sources'):
            raise AssertionError('unexpected remote read')
        return self.session(method, path, payload)

    def test_one_database_ranking_request_with_no_reader_reads(self):
        result = search('cedar', api=self.api, provider=self.provider, compact=True)
        self.assertEqual([call[1].rsplit('/', 1)[-1] for call in self.session.calls],
                         ['user', 'list_library_sources', 'search_published_previews'])
        self.assertEqual(len(self.provider.calls), 1)
        self.assertEqual(result['version'], 'search-previews-v1')
        self.assertEqual(len(result['windows']), 1)
        hit = result['windows'][0]
        self.assertEqual((hit['pages'], hit['start'], hit['end']), ([2], 8, 17))
        self.assertEqual(hit['text'], self.batch['keywords'][0]['body'])
        self.assertEqual(result['utf8_bytes'], len(hit['text'].encode('utf-8')))
        self.assertNotIn('owner_id', hit)

    def test_keyword_previews_preserve_citations_across_file_formats(self):
        from services.worker.docx_processing import MEDIA as DOCX_MEDIA
        for media, citation in (('application/pdf', 'pages'),
                                (DOCX_MEDIA, 'paragraphs'), ('image/png', 'ocr_regions')):
            with self.subTest(media=media):
                first = dict(self.batch['keywords'][0], media_type=media, locations=[2], similarity=0)
                self.batch = {'semantic': [], 'keywords': [first]}
                result = keyword_previews('cedar', 12, self.api)
                self.assertEqual(result['windows'][0][citation], [2])
                self.assertIsNone(self.session.calls[-1][2]['p_query'])
                self.assertEqual(result['windows'][0]['similarity'], 0)
        self.assertEqual(self.provider.calls, [])

    def test_invalid_citation_does_not_return_a_partial_response(self):
        self.batch['keywords'][0]['locations'] = [2, 2]
        with self.assertRaisesRegex(SearchError, '^library_unavailable$'):
            search('cedar', api=self.api, provider=self.provider, compact=True)

    def test_unsupported_highest_score_does_not_push_out_a_supported_preview(self):
        unrelated, relevant = self.batch['semantic']
        irrelevant_body = 'The Orchard team stores project backups for fourteen days.'
        relevant_body = 'Send archive requests to the Cedar queue.'
        unrelated = dict(unrelated, similarity=.62, body=irrelevant_body,
                         end_offset=unrelated['start_offset'] + len(irrelevant_body))
        relevant = dict(relevant, similarity=.42, body=relevant_body,
                        end_offset=relevant['start_offset'] + len(relevant_body))
        self.batch = {'semantic': [unrelated, relevant], 'keywords': []}
        query = 'Where should I send an archive request?'
        result = search(query, api=self.api, provider=self.provider, compact=True)
        self.assertEqual([window['text'] for window in result['windows']], [relevant_body])

    def test_unrelated_compact_search_returns_empty_using_cached_vector(self):
        unrelated = self.batch['semantic'][0]
        body = 'The Orchard team stores project backups for fourteen days.'
        self.batch = {'semantic': [dict(unrelated, similarity=.54, body=body,
                        end_offset=unrelated['start_offset'] + len(body))], 'keywords': []}
        cache = Mock()
        cache.get.return_value = [1.] + [0.] * 511
        query = 'When do leatherback turtles come ashore to lay eggs?'
        result = search(query, api=self.api, provider=self.provider, query_cache=cache, compact=True)
        self.assertEqual(result['windows'], [])
        self.assertEqual(result['utf8_bytes'], 0)
        self.assertEqual(self.provider.calls, [])

    def test_empty_library_keeps_compact_version_and_skips_inference(self):
        self.session.listing = []
        result = search('cedar', api=self.api, provider=self.provider, compact=True)
        self.assertEqual(result['version'], 'search-previews-v1')
        self.assertEqual(result['windows'], [])
        self.assertEqual(self.provider.calls, [])
        self.assertEqual(len(self.session.calls), 2)

    def test_cached_query_reads_current_rankings_after_the_matching_source_disappears(self):
        cache = Mock()
        cache.get.return_value = [1.] + [0.] * 511
        query = 'NLP'

        first_result = search(query, api=self.api, provider=self.provider, query_cache=cache, compact=True)
        deleted_source = first_result['windows'][0]['source_id']
        self.session.listing = [row for row in self.session.listing if row['source_id'] != deleted_source]
        # The remaining published source is below the relevance floor, with no keyword match.
        self.batch = {'semantic': [self.batch['semantic'][0]], 'keywords': []}
        repeated = search(query, api=self.api, provider=self.provider, query_cache=cache, compact=True)

        self.assertTrue(self.session.listing)
        self.assertEqual(repeated, {'version': 'search-previews-v1', 'windows': [],
                                    'omitted_sources': [], 'utf8_bytes': 0})
        self.assertEqual(self.provider.calls, [])
        self.assertEqual(cache.get.call_count, 2)
        self.assertEqual(sum(path.endswith('search_published_previews') for _, path, _ in self.session.calls), 2)
