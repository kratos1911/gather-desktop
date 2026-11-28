"""Synthetic sessions for trial admission and metered worker boundaries."""
import unittest
import asyncio
from unittest.mock import Mock, patch
from services.worker.public_trial import PublicTrialSession
from services.worker.library_session import LibraryError
from services.worker.model_availability import ModelServiceError
from services.worker.ingestion import run_once
from services.worker.library_api import LibraryAPI
from scripts.operator_library import PilotWorker
from tests.worker.test_search_auth import client
from tests.worker.test_search import Provider
from tests.worker.test_ingestion import MemoryRepository, SyntheticProvider

OWNER='00000000-0000-0000-0000-000000000801'


class PublicTrialTests(unittest.TestCase):
    def test_public_download_cancels_the_completed_request_body_deadline_before_streaming(self):
        factory=Mock()
        app=LibraryAPI(factory,public_trial=True)
        complete=Mock()
        async def download(scope,send,**kwargs):
            complete.assert_called_once_with()
            return True
        scope={'type':'http','method':'GET','path':'/download/Gather-Setup.exe',
               'query_string':b'','gather.body_complete':complete}
        with patch('services.worker.trial_distribution.serve_download',side_effect=download):
            asyncio.run(app(scope,Mock(),Mock()))
        factory.assert_not_called()

    def test_verified_membership_is_not_reused_on_the_next_search(self):
        api=client(OWNER)
        provider=Provider()
        allowed=[True]
        checks=[]
        def remote(base,path,headers,payload,**options):
            checks.append(path)
            if path=='/auth/v1/user': return {'id':OWNER}
            if path.endswith('enroll_public_trial'): return {'enabled':allowed[0]}
            if path.endswith('list_library_sources'): return []
            raise AssertionError('unexpected remote operation')
        session=PublicTrialSession(api,Mock(),provider,text_files=True,public_trial=True)
        with patch('services.worker.service_clients.request_json',side_effect=remote):
            self.assertEqual(session.search('synthetic')['windows'],[])
            allowed[0]=False
            with self.assertRaisesRegex(LibraryError,'trial_access_denied'):
                session.search('synthetic')
        self.assertEqual(checks.count('/auth/v1/user'),2)
        self.assertEqual(sum(path.endswith('enroll_public_trial') for path in checks),2)
        self.assertFalse(provider.calls)

    def test_nonpilot_worker_requires_trial_authorization_under_its_lease(self):
        repository=Mock()
        repository.call.side_effect=[{'id':'target','owner_id':OWNER,'lease_token':'lease'},True]
        worker=PilotWorker(repository,'target',automatic=True,text_files=True,public_trial=True)
        self.assertEqual(worker.call('claim_text_job')['owner_id'],OWNER)
        repository.call.assert_called_with('authorize_trial_job','target','lease')

    def test_model_allowance_pauses_the_original_job_instead_of_failing_it(self):
        repository=MemoryRepository()
        original=repository.call
        def call(name,*args):
            if name=='pause_trial_job':
                repository.calls.append((name,args))
                return 'queued'
            return original(name,*args)
        repository.call=call
        provider=SyntheticProvider()
        provider.infer=Mock(side_effect=ModelServiceError('service_unavailable','trial_quota_exhausted'))
        result=run_once(repository,provider)
        self.assertEqual(result['state'],'queued')
        self.assertTrue(any(name=='pause_trial_job' for name,_ in repository.calls))
        self.assertFalse(any(name=='fail_text_job' for name,_ in repository.calls))
        provider.infer.assert_called_once()
