"""Explicit operator-only pilot entry points. Preview by default; no model loads.

The server binds loopback and accepts only the existing two synthetic Auth users.
An opt-in dispatcher processes only durably enrolled new imports outside HTTP requests.
"""
import argparse
from dataclasses import replace
from importlib.metadata import version
import signal
import json
from uuid import uuid4

from scripts.check_hosted_flow import configuration, google_token, wait_for_startup, wait_for_automatic_startup, PilotFailure, BASE, RAW, QUERY, ExpectedWorker
from scripts.pilot_capacity import warm_instance, CapacityError
from scripts.check_cloud_ingestion import IDENTITY, BoundedProvider
from services.worker.cloud_provider import cloud_provider
from services.worker.cloud_identity import MetadataTokenProvider
from services.worker.database_transport import DatabaseRepository, ROOT
from services.worker.local_credentials import database_config
from services.worker.library_api import LibraryAPI
from services.worker.library_session import LibrarySession, LibraryError, identifier
from services.worker.service_clients import SessionClient
from services.worker.worker_lifecycle import WorkerRun, WorkerStartError
from services.worker.ingestion import AdmittedExtractions, parse
from services.inference.chunking import chunk_document
from services.worker.automatic_processing import AutomaticAdmission, AutomaticDispatcher, StartupProvider
from services.worker.pdf_processing import PDFError
from services.worker.docx_processing import DOCXError, MEDIA as DOCX_MEDIA
from services.worker.image_processing import ImageError, MEDIA as IMAGE_MEDIA
from services.worker.trial_usage import TrialModel
from services.worker.search_timing import SearchTiming, timed
from services.worker.upload_limits import file_limit

PILOT_USERS = frozenset(('8b8de9a3-6600-465d-9ae6-8a0f2271c1dc',
                         '903b7ed0-9d21-467c-907a-4032d589f4c4'))


class PilotSession(LibrarySession):
    def __init__(self, *args, text_files=False, dispatcher=None,pdf_files=False,docx_files=False,image_files=False,cancel=None,query_cache=None,search_prepare=None,hybrid_search=False,record_search=None,public_trial=False,admitted_extractions=None,photo_indexer=None,document_typeahead=False,bookmarks_enabled=False,bookmark_indexing=False,source_tags=False,photo_descriptions=False,bookmark_enrichment=False,item_annotations=False):
        super().__init__(*args,query_cache=query_cache,search_prepare=search_prepare,hybrid_search=hybrid_search,
                         admitted_extractions=admitted_extractions, photo_indexer=photo_indexer,
                         document_typeahead=document_typeahead, bookmarks_enabled=bookmarks_enabled,
                         bookmark_indexing=bookmark_indexing,source_tags=source_tags,
                         photo_descriptions=photo_descriptions,bookmark_enrichment=bookmark_enrichment,
                         item_annotations=item_annotations)
        self.text_files = text_files
        self.dispatcher = dispatcher
        self.pdf_files=pdf_files
        self.docx_files=docx_files
        self.image_files=image_files
        self.cancel=cancel
        self.record_search=record_search
        self.public_trial=public_trial

    def import_text(self, **values):
        try:
            return super().import_text(**values)
        finally:
            # Even an uncertain response may have committed its durable marker.
            if self.dispatcher is not None and getattr(self,'verified_pilot',False): self.dispatcher.wake()

    def process(self, source_id, job_id, expected_attempts):
        if self.dispatcher is None: raise LibraryError('operation_failed')
        result = super().process(source_id,job_id,expected_attempts)
        if result: self.dispatcher.wake()
        return result

    def bookmark_index(self, **values):
        result = super().bookmark_index(**values)
        self.dispatcher.wake()
        return result

    def _validate_process_scope(self):
        calls=getattr(self._provider,'calls',None)
        if type(calls) is int and calls>=3: raise LibraryError('model_budget_exhausted')

    def _retry_health(self, rows):
        for row in rows:
            if row.get('processing_health') == 'scheduled':
                row['can_resume'] = False
                if self.dispatcher.available():
                    self.dispatcher.wake()
                else:
                    row['processing_health'] = 'capacity'

    def status(self, source_id):
        enabled = self.dispatcher is not None and self.dispatcher.auto_retry is True
        result = super().status(source_id, include_health=enabled)
        if enabled:
            self._retry_health(result)
        return result

    def list_sources(self, **values):
        enabled = self.dispatcher is not None and self.dispatcher.auto_retry is True
        incremental = values.get('known_items') is not None
        result=super().list_sources(**values,include_health=enabled,
                                    **({'sync_health':self._retry_health} if enabled and incremental else {}))
        if enabled and not incremental:
            self._retry_health(result['items'])
        if self.pdf_files: result=dict(result,pdf_enabled=True)
        if getattr(self,'docx_files',False): result=dict(result,docx_enabled=True)
        if getattr(self,'image_files',False):
            result=dict(result,image_enabled=True,photo_search_enabled=self._photo_indexer is not None)
        if self.dispatcher is not None:
            try:
                pending=self._api('POST','/rest/v1/rpc/list_source_cleanup',{})
                if type(pending) is not list or len(pending)>20: raise ValueError()
                ids=[identifier(row['source_id']) for row in pending if type(row) is dict and set(row)=={'source_id'}]
                if len(ids)!=len(pending) or len(set(ids))!=len(ids): raise ValueError()
                return dict(result,cleanup_source_ids=ids)
            except Exception: raise LibraryError('library_unavailable') from None
        return result

    def _owner(self):
        owner = super()._owner()
        if owner not in PILOT_USERS:
            raise LibraryError('session_unavailable')
        self.verified_pilot = True
        return owner

    def _validate_import_scope(self, original, media, confirm_cloud_storage):
        trial=getattr(self,'public_trial',False)
        if len(original)>file_limit(media,trial=trial):
            raise LibraryError('upload_size')
        if original == RAW and media == 'text/plain' and confirm_cloud_storage is False:
            return
        if not self.text_files:
            raise LibraryError('file_import_disabled')
        if confirm_cloud_storage is not True:
            raise LibraryError('file_confirmation_required')
        if media==DOCX_MEDIA and not getattr(self,'docx_files',False): raise LibraryError('file_import_disabled')
        if media=='application/pdf' and not self.pdf_files: raise LibraryError('file_import_disabled')
        if media in IMAGE_MEDIA and not getattr(self,'image_files',False): raise LibraryError('file_import_disabled')
        try:
            document=parse(original,media,cancel=self.cancel)
            text=document['body'] if media in ('application/pdf',DOCX_MEDIA,*IMAGE_MEDIA) else original.decode('utf-8')
            chunks = chunk_document(text,self._provider.count_tokens)
        except (PDFError,DOCXError,ImageError) as error:
            if isinstance(error, ImageError) and str(error) == 'image_text_required' and self._photo_indexer is not None:
                return None
            raise LibraryError(str(error)) from None
        except Exception:
            raise LibraryError('file_invalid') from None
        # The operator provider already permits only three calls per process.
        # Reject before storing a file that cannot fit a fresh worker's budget.
        if len(chunks)>(16 if trial else 3):
            raise LibraryError('file_exceeds_pilot_budget')
        calls=getattr(self._provider,'calls',None)
        if type(calls) is int and len(chunks)>3-calls:
            raise LibraryError('model_budget_exhausted')
        return document

    def search_keywords(self, query, *, limit=20, photo_descriptions=False):
        with self._api.search_authentication():
            if not self.text_files and query != QUERY:
                self._owner()
                raise LibraryError('pilot_fixture_only')
            options = {'photo_descriptions':True} if photo_descriptions else {}
            return super().search_keywords(query, limit=limit, **options)

    def search(self, query, *, limit=20, cancel=None, compact=False, photo_descriptions=False):
        timing = SearchTiming() if self.record_search is not None else None
        succeeded = False
        try:
            with self._api.search_authentication():
                timed(timing, 'auth', self._owner)  # Verify the private-user allowlist.
                if not self.text_files and query != QUERY:
                    raise LibraryError('pilot_fixture_only')
                options = {'photo_descriptions':True} if photo_descriptions else {}
                result = super().search(query,limit=limit,cancel=cancel,compact=compact,timing=timing,**options)
            succeeded = True
            return result
        finally:
            if timing is not None:
                try:
                    self.record_search(timing.receipt(succeeded=succeeded,compact=compact))
                except Exception:
                    pass  # Diagnostics must not change the search response.

    def _search_model(self):
        if isinstance(self._provider, TrialModel):
            repository = self._admission(self._owner())
            return self._provider.bind(lambda: repository.call('trial_query_usage', True))
        return super()._search_model()

    def _model_status(self, owner, *, cancel):
        if isinstance(self._provider, TrialModel):
            return self._provider.status(
                lambda: self._admission(owner).call('trial_query_usage', False), cancel=cancel)
        return super()._model_status(owner, cancel=cancel)


class PilotWorker(ExpectedWorker):
    def __init__(self, *args, text_files=False, automatic=False, public_trial=False):
        super().__init__(*args)
        self.text_files = text_files
        self.automatic = automatic
        self.public_trial = public_trial
        self.cleanup_wait_seconds = getattr(self.worker,'cleanup_wait_seconds',6)
        self._trial_ticket = None

    def call(self, function, *args):
        if function == 'claim_text_job':
            self._trial_ticket = None
        value = (self.worker.call('claim_automatic_text_job' if self.automatic else 'claim_target_text_job',self.job_id)
                 if function == 'claim_text_job' else self.worker.call(function,*args))
        if function == 'claim_text_job':
            if value is None:
                return None  # No eligible claim is idle, not a transport error.
            if value.get('id') != self.job_id:
                raise WorkerStartError('different_job_claimed')
            if value.get('owner_id') not in PILOT_USERS:
                if not self.public_trial or self.worker.call('authorize_trial_job',value['id'],value['lease_token']) is not True:
                    raise WorkerStartError('pilot_user_only')
            self._trial_ticket = (value['id'], value['lease_token'])
        if function == 'read_job_original' and not self.text_files and value != RAW.hex():
            raise ValueError('pilot_fixture_only')
        return value

    def charge_trial_document(self):
        if self._trial_ticket is None:
            raise WorkerStartError('trial_claim_required')
        return self.worker.call('charge_trial_document', *self._trial_ticket)

    def job_scope(self):
        from contextlib import nullcontext
        return self.worker.job_scope() if isinstance(self.worker,DatabaseRepository) else nullcontext()

    @property
    def last_job_metrics(self):
        return getattr(self.worker,'last_job_metrics',None)


class RefreshingPilotToken(MetadataTokenProvider):
    """Reuse the existing expiry/skew/locking cache with a pinned operator mint.

    Short-lived tokens remain only in memory, expire early and are discarded on
    authentication rejection/shutdown. HTTP refresh still has its five-second cap.
    """
    def __init__(self):
        super().__init__(IDENTITY)

    def _request_token(self, *, cancel=None, timeout=5):
        if cancel is not None and cancel.is_set():
            raise PilotFailure('cancelled')
        token = google_token(timeout=timeout)
        try:
            return token.get(cancel=cancel,timeout=timeout)
        finally:
            token.invalidate()

def run_ready_worker(worker, identity):
    """Use the approved run-scoped capacity guard before spending a job attempt."""
    with warm_instance():
        wait_for_startup(identity,wait_for_capacity=True)
        return worker.run()


def compose_pilot(config,worker_config,provider,identity,key,*,text_files=False,automatic=False,record=None,pdf_files=False,
                  reuse_worker=False,early_prepare=False,record_timings=False,docx_files=False,image_files=False,
                  query_cache=None,search_previews=False,reuse_search_http=False,record_search=None,file_previews=False,
                  auto_retry=False,public_trial=False,photo_indexer=None,document_typeahead=False,
                  bookmarks_enabled=False,bookmark_indexing=False,source_tags=False,photo_captioner=None,
                  bookmark_enrichment=False,item_annotations=False):
    """Shared trusted composition for operator and explicit managed-cloud startup."""
    if public_trial and (not isinstance(provider,TrialModel) or not automatic or not auto_retry or not file_previews):
        raise ValueError('public_trial_requires_complete_metered_pipeline')
    if photo_indexer is not None and not (automatic and image_files and file_previews):
        raise ValueError('photo_search_requires_image_worker_and_originals')
    if photo_captioner is not None and not (photo_indexer is not None and search_previews and public_trial):
        raise ValueError('photo_descriptions_require_metered_photo_search')
    if bookmark_indexing and not (bookmarks_enabled and automatic and auto_retry and public_trial):
        raise ValueError('bookmark_indexing_requires_metered_bookmarks')
    if bookmark_enrichment and not (bookmark_indexing and source_tags):
        raise ValueError('bookmark_enrichment_requires_indexing_and_tags')
    dispatcher=None
    admitted_extractions = AdmittedExtractions() if automatic else None
    if automatic:
        repository=DatabaseRepository(worker_config,operation_timeout=15,reuse_worker=reuse_worker)
        def create_worker(job):
            worker = PilotWorker(repository,job,text_files=text_files,automatic=True,public_trial=public_trial)
            model = provider.bind(worker.charge_trial_document) if isinstance(provider, TrialModel) else provider
            return WorkerRun(worker,
                StartupProvider(model,lambda cancel:wait_for_automatic_startup(identity,cancel=cancel),
                                background=early_prepare),record_timings=record_timings,
                admitted_extractions=admitted_extractions, photo_indexer=photo_indexer,
                photo_captioner=photo_captioner)
        def local_record(job,result):
            target=ROOT/'output/operator-pilot'/('automatic-'+uuid4().hex+'.json')
            target.parent.mkdir(parents=True,exist_ok=True)
            target.write_text(json.dumps({'job_id':job,'result':result,
                'process_model_requests':getattr(provider,'calls',None)},indent=2),encoding='utf-8')
            print('Automatic processing: '+','.join(r['state'] for r in result['outcomes']),flush=True)
        dispatcher=AutomaticDispatcher(repository,create_worker,
            lambda: isinstance(provider, TrialModel) or provider.calls < 3, record or local_record,auto_retry=auto_retry)
    def session(token,cancel):
        def admission(owner):
            repo=DatabaseRepository(config,owner=owner,operation_timeout=15)
            return AutomaticAdmission(repo,auto_retry=auto_retry) if dispatcher is not None else repo
        session_type=PilotSession
        if public_trial:
            from services.worker.public_trial import PublicTrialSession
            session_type=PublicTrialSession
        return session_type(SessionClient(BASE,key,token,cancel=cancel,reuse_search_http=reuse_search_http),admission,provider,
            text_files=text_files,dispatcher=dispatcher,pdf_files=pdf_files,docx_files=docx_files,image_files=image_files,cancel=cancel,query_cache=query_cache,
            search_prepare=lambda cancelled:wait_for_automatic_startup(identity,cancel=cancelled),
            hybrid_search=True,record_search=record_search,public_trial=public_trial,
            admitted_extractions=admitted_extractions, photo_indexer=photo_indexer,
            document_typeahead=document_typeahead,bookmarks_enabled=bookmarks_enabled,
            bookmark_indexing=bookmark_indexing,source_tags=source_tags,
            photo_descriptions=photo_captioner is not None,bookmark_enrichment=bookmark_enrichment,
            item_annotations=item_annotations)
    return LibraryAPI(session,dispatcher=dispatcher,search_previews=search_previews,file_previews=file_previews,public_trial=public_trial)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--serve',action='store_true')
    action.add_argument('--work',action='store_true')
    parser.add_argument('--job-id')
    parser.add_argument('--text-files',action='store_true',help='Private two-account TXT/Markdown pilot; explicit storage confirmation, no automatic worker.')
    parser.add_argument('--auto-process',action='store_true',help='Process new imports using durable opt-in markers. Requires migrations 10/11; no automatic inference retries.')
    parser.add_argument('--bookmarks',action='store_true',help='Allow private bookmark metadata after its database migration is installed.')
    args = parser.parse_args()
    if args.work:
        identifier(args.job_id)
    elif args.job_id:
        parser.error('--job-id requires --work')
    if args.auto_process and args.work:
        parser.error('--auto-process is a server option')
    if args.bookmarks and not args.serve:
        parser.error('--bookmarks is a server option')
    if not args.serve and not args.work:
        print('Preview: --serve binds 127.0.0.1:8765; --work --job-id UUID warms and checks readiness before claiming one exact pilot job, then restores minimum zero. Two pilot accounts only; fixed synthetic content by default. --text-files enables reviewed TXT/Markdown and custom queries. --auto-process enrolls only new imports; migration 10 required. At most 3 real model calls per process, shared by automatic processing and search. No automatic retry.')
        return
    # Fail before secrets or cloud identity if the runtime is unsuitable.
    if args.serve and (version('uvicorn')!='0.54.0' or version('h11')!='0.16.0'):
        raise ValueError('unverified_server_dependencies')
    import psycopg2  # noqa: F401: installed driver prerequisite, no connection.
    role = 'gather_worker' if args.work else 'gather_admission'
    config = replace(database_config(role),connect_timeout=10)
    key = configuration()
    identity = RefreshingPilotToken() if args.serve else google_token()
    try:
        if args.serve and args.auto_process:
            # Existing operator setup budget, before accepting HTTP requests.
            # Subsequent HTTP identity operations still get at most five seconds.
            identity.get(timeout=15)
        provider = BoundedProvider(cloud_provider(IDENTITY,ROOT/'output/inference-model',token_provider=identity))
        if args.work:
            repository = PilotWorker(DatabaseRepository(config,operation_timeout=15),args.job_id,text_files=args.text_files)
            worker = WorkerRun(repository,provider)
            previous = {sig:signal.getsignal(sig) for sig in (signal.SIGINT,signal.SIGTERM)}
            try:
                for sig in previous:
                    signal.signal(sig,lambda *_:worker.stop())
                result = run_ready_worker(worker,identity)
                print('Worker states: '+','.join(r['state'] for r in result['outcomes']))
                receipt = {'requested_job_id':args.job_id, 'result':result,
                           'real_model_requests':provider.calls}
                target = ROOT/'output/operator-pilot'/('worker-'+args.job_id+'-'+uuid4().hex+'.json')
                target.parent.mkdir(parents=True,exist_ok=True)
                with target.open('x',encoding='utf-8') as stream:
                    json.dump(receipt,stream,indent=2)
                print(json.dumps(receipt))
                print('Safe worker receipt: '+str(target))
                return 0 if result['outcomes'] and result['outcomes'][-1]['state']=='ready' else 1
            finally:
                for sig,handler in previous.items(): signal.signal(sig,handler)
        else:
            from services.worker.library_server import create_server
            worker_config=replace(database_config('gather_worker'),connect_timeout=10) if args.auto_process else None
            app=compose_pilot(config,worker_config,provider,identity,key,text_files=args.text_files,
                              automatic=args.auto_process,bookmarks_enabled=args.bookmarks)
            mode = 'reviewed private TXT/Markdown' if args.text_files else 'fixed synthetic pilot content'
            print('Operator API: http://127.0.0.1:8765; '+mode+' only. '+
                ('New imports process automatically; 3 shared model attempts, no capacity changes.' if app.dispatcher else 'Worker is a separate command.'),flush=True)
            create_server(app,operator_origin='http://localhost:1420').run()
    finally:
        identity.invalidate()


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit('Operator process stopped.') from None
    except Exception as error:
        code = str(error) if isinstance(error,(CapacityError,PilotFailure)) else 'operator_library_failed'
        raise SystemExit(code+'. No automatic retry; no secrets or provider details printed.') from None
