"""Trusted, bounded ingestion orchestration. No default embedding provider.

submit() is internal admission, run_once() handles one durable claim. Scheduling,
retry/backoff and publication correctness remain in existing PostgreSQL functions.
"""
import base64
import json
import math
import threading
import time
from collections import OrderedDict
from hashlib import sha256
from uuid import UUID

from services.inference.chunking import chunk_document, VERSION, MAX_TOKENS
from services.inference.runtime import MODEL, REVISION, DIMENSIONS, InferenceError
from services.worker.embedding_client import embed_texts, Limits, EmbeddingError
from services.worker.ingestion_repository import RepositoryError
from services.worker.text_processing import process_request, PARSER_VERSION, MAX_SOURCE_BYTES
from services.worker.model_availability import MODEL_HTTP, TRIAL_EXHAUSTED
from services.worker.pdf_processing import extract_pdf, PDFError, PARSER_VERSION as PDF_PARSER, validate_document
from services.worker.docx_processing import (MEDIA as DOCX_MEDIA, PARSER_VERSION as DOCX_PARSER,
    DOCXError, extract_docx, validate_document as validate_docx)
from services.worker.image_processing import (MEDIA as IMAGE_MEDIA, PARSER_VERSION as IMAGE_PARSER,
    ImageError, extract_image, validate_document as validate_image)
from services.worker.photo_caption import CaptionUnavailable

MAX_JOB_REQUESTS = 16  # Preserve the embedding client's default request budget.
MAX_JOB_TOKENS = MAX_JOB_REQUESTS * MAX_TOKENS


class AdmittedExtractions:
    """Small, one-use process cache for validated binary-file extractions."""

    def __init__(self):
        self._entries = OrderedDict()
        self._lock = threading.Lock()

    def remember(self, owner, receipt, media, document):
        if document is None or media not in ('application/pdf', DOCX_MEDIA, *IMAGE_MEDIA):
            return
        key = (owner, receipt['job_id'], receipt['version_id'], parser_version(media))
        with self._lock:
            self._entries[key] = document
            self._entries.move_to_end(key)
            if len(self._entries) > 4:
                self._entries.popitem(last=False)

    def take(self, job, raw):
        key = (job['owner_id'], job['id'], job['version_id'], job['parser_version'])
        with self._lock:
            document = self._entries.pop(key, None)
        if document is not None and document['source_sha256'] == sha256(raw).hexdigest():
            return document
        return None


class ProviderFailure(EmbeddingError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


class RuntimeProvider:
    """Bridge to an explicitly started Runtime and its pinned tokenizer.

    Does not start/download models. Cloud transport will implement this same
    interface with a hard deadline and cancellation of its active request.
    """
    def __init__(self, runtime, count_tokens):
        if runtime.request_timeout > 15:
            raise ValueError('request_deadline_exceeds_limit')
        self.runtime, self.count_tokens = runtime, count_tokens

    def infer(self, request, *, cancel):
        return self.runtime.infer(request, cancel=cancel)


def parser_version(media):
    return IMAGE_PARSER if media in IMAGE_MEDIA else DOCX_PARSER if media == DOCX_MEDIA else PDF_PARSER if media == 'application/pdf' else PARSER_VERSION


def parse(raw, media, *, cancel=None):
    if media in IMAGE_MEDIA:
        result = extract_image(raw, cancel=cancel)
        if result['media_type'] != media:
            raise ImageError('image_invalid')
        return result
    if media == DOCX_MEDIA:
        return extract_docx(raw, cancel=cancel)
    if media == 'application/pdf':
        return extract_pdf(raw,cancel=cancel)
    if type(raw) is not bytes or not 0 < len(raw) <= MAX_SOURCE_BYTES or media not in ('text/plain','text/markdown'):
        raise ValueError('invalid_input')
    result = process_request(json.dumps(dict(version=1, request_id='ingestion',
        format='txt' if media == 'text/plain' else 'md',
        content_base64=base64.b64encode(raw).decode('ascii'))).encode())
    if result['status'] != 'processed':
        raise ValueError('invalid_input')
    return result['document']


def submit(repository, *, request_id, title, original, media, source_id=None, document=None, visual_only=False):
    """Repository connection supplies verified auth context; payload has no owner."""
    UUID(request_id)
    if source_id is not None:
        UUID(source_id)
    if not isinstance(title, str) or not title.strip() or len(title) > 500:
        raise ValueError('invalid_input')
    if visual_only:
        from services.worker.image_processing import validate_bytes
        if validate_bytes(original) != media:
            raise ValueError('invalid_input')
    else:
        document = parse(original, media) if document is None else document
    if media == 'application/pdf': validate_document(document,original)
    if media == DOCX_MEDIA: validate_docx(document,original)
    if media in IMAGE_MEDIA and not visual_only: validate_image(document,original)
    parser = parser_version(media)
    return repository.call('submit_text', request_id, title, original, media,
                           parser, VERSION, MODEL, REVISION, DIMENSIONS, source_id)


class Cancellation:
    """Combine worker shutdown with lease loss without a forwarding thread."""
    def __init__(self, external=None):
        self.local = threading.Event()
        self.external = external

    def is_set(self):
        return self.local.is_set() or (self.external is not None and self.external.is_set())

    def set(self):
        self.local.set()

    def wait(self, timeout=None):
        deadline = None if timeout is None else time.monotonic()+timeout
        while not self.is_set():
            remaining = .05 if deadline is None else min(.05, deadline-time.monotonic())
            if remaining <= 0:
                break
            self.local.wait(remaining)
        return self.is_set()


class Lease:
    def __init__(self, repository, job, cancel=None):
        self.repository, self.job = repository, job
        self.cancelled = Cancellation(cancel)
        self.failure_reason = None
        self.stopped = threading.Event()
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._heartbeat, daemon=True)

    def check(self):
        if self.cancelled.is_set():
            raise RepositoryError('stale_lease',reason=self.failure_reason)

    def renew(self):
        with self.lock:
            self.check()
            try:
                self.repository.call('renew_text_job', self.job['id'], self.job['lease_token'])
            except Exception as error:
                self.failure_reason = error.reason if isinstance(error,RepositoryError) else None
                self.cancelled.set()
                raise RepositoryError('stale_lease',reason=self.failure_reason) from None

    def _heartbeat(self):
        while not self.stopped.wait(10):
            try:
                self.renew()
            except RepositoryError:
                return

    def __enter__(self):
        self.check()
        self.renew()
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.stopped.set()
        self.cancelled.set()
        if self.thread.ident is not None:
            wait = getattr(self.repository,'cleanup_wait_seconds',6)
            if type(wait) is not int or not 6<=wait<=16:
                wait = 6
            self.thread.join(wait)  # Includes the explicitly selected repository bound.


def index_photo_description(repository, provider, captioner, raw, args, lease, stage, token_budget):
    stage('describe_photo')
    saved = repository.call('read_photo_description', *args)
    if saved is None:
        try:
            description = captioner.describe(raw, cancel=lease.cancelled)
        except (CaptionUnavailable, ImageError):
            description = None
        lease.check()
        revision = getattr(captioner, 'model_revision', None)
        if isinstance(revision, str):
            saved = repository.call('stage_photo_description_versioned', *args, description, revision)
        else:
            saved = repository.call('stage_photo_description', *args, description)
    description = saved['description']
    if not description or saved['embedded'] or token_budget <= 0:
        return

    def send(body):
        lease.check()
        result = provider.infer({'role':'document','texts':body['input']}, cancel=lease.cancelled)
        lease.check()
        if (not isinstance(result, dict) or
            (result.get('model'),result.get('revision'),result.get('dimensions')) != (MODEL,REVISION,DIMENSIONS)):
            raise EmbeddingError('invalid_description_model')
        return result

    stage('embed_photo_description')
    try:
        budget = min(token_budget, MAX_TOKENS)
        result = embed_texts([description], model=MODEL, limits=Limits(DIMENSIONS,budget,budget,1,1),
                            count_tokens=provider.count_tokens, send=send)
    except (EmbeddingError, InferenceError):
        # The caption still supports keyword search if its optional embedding fails.
        lease.check()
        return
    lease.check()
    vector = result['vectors'][0]
    if abs(math.hypot(*vector)-1)<=.001:
        repository.call('stage_photo_description_embedding', *args, vector)


def run_once(repository, provider, *, cancel=None, timing=None, admitted_extractions=None, photo_indexer=None,
             photo_captioner=None):
    """Provider supplies count_tokens(text), infer(request, cancel=event).

    The tokenizer must match the pinned Qwen revision. An already-started Runtime
    can supply infer; a future cloud adapter must honor the same cancellation and
    request deadlines. Test providers are injected only from tests.
    """
    if cancel is not None and cancel.is_set():
        return {'state':'stopped'}
    job = repository.call('claim_text_job')
    if job is None:
        return {'state': 'idle'}
    args = (job['id'], job['lease_token'])
    step = 'renew_lease'
    def stage(name):
        nonlocal step
        step=name
        if timing is not None:timing.enter(name)
    stage(step)
    provider_reason = None
    try:
        with Lease(repository, job, cancel) as lease:
            stage('validate_manifest')
            if (job['parser_version'],job['chunker_version'],job['model_id'],job['model_revision'],job['dimensions']) != (
                    parser_version(job['media_type']),VERSION,MODEL,REVISION,DIMENSIONS):
                raise ValueError('invalid_input')
            # Trusted claim/manifest/lease have passed. Preparation sends no
            # source text; parsing/staging can overlap its bounded readiness GETs.
            visual = photo_indexer is not None and job['media_type'] in IMAGE_MEDIA
            prepare = getattr(provider, 'start_prepare', None) if callable(getattr(type(provider),'start_prepare',None)) else None
            if prepare and not visual:
                prepare(cancel=lease.cancelled)
            stage('read_original')
            raw = bytes.fromhex(repository.call('read_job_original', *args))
            stage('parse_original')
            document = admitted_extractions.take(job, raw) if admitted_extractions is not None else None
            if document is None:
                try:
                    document = parse(raw, job['media_type'], cancel=lease.cancelled)
                except ImageError as error:
                    if not visual or str(error) != 'image_text_required':
                        raise
            if len(raw) != job['input_bytes'] or sha256(raw).hexdigest() != job['content_sha256']:
                raise ValueError('invalid_input')
            if document is not None and document['source_sha256'] != job['content_sha256']:
                raise ValueError('invalid_input')
            if visual:
                stage('index_photo')
                metadata = photo_indexer.index(raw, cancel=lease.cancelled)
                lease.check()
                repository.call('stage_photo_visual', *args, metadata, document is None)
                if document is None:
                    if photo_captioner is not None:
                        index_photo_description(repository, provider, photo_captioner, raw, args,
                                                lease, stage, MAX_TOKENS)
                    with lease.lock:
                        lease.check()
                        stage('publish')
                        version = repository.call('publish_text', *args)
                        lease.stopped.set()
                    return {'state':'ready','job_id':job['id'],'version_id':version}
                if prepare:
                    prepare(cancel=lease.cancelled)

            def count_tokens(text):
                lease.check()
                return provider.count_tokens(text)

            stage('chunk_original')
            text = document['body'] if job['media_type'] in ('application/pdf',DOCX_MEDIA,*IMAGE_MEDIA) else raw.decode('utf-8')
            chunks = chunk_document(text, count_tokens)
            if len(chunks) > MAX_JOB_REQUESTS or sum(c['tokens'] for c in chunks) > MAX_JOB_TOKENS:
                raise ValueError('invalid_input')
            stage('renew_lease')
            lease.renew()
            stage('stage_text')
            manifest = [{k: c[k] for k in ('id','start','end')} for c in chunks]
            if job['media_type'] in IMAGE_MEDIA:
                metadata={k:document[k] for k in ('media_type','width','height','engine','ocr_model_sha256','language','regions')}
                repository.call('stage_image',*args,raw,document['body'],metadata,manifest)
            elif job['media_type']==DOCX_MEDIA:
                repository.call('stage_docx',*args,raw,document['body'],document['paragraphs'],manifest)
            elif job['media_type']=='application/pdf':
                repository.call('stage_pdf',*args,raw,document['body'],document['pages'],manifest)
            else:
                repository.call('stage_text', *args, raw, job['media_type'],manifest)
            stage('read_completed_passages')
            completed = set(repository.call('completed_passages', *args))
            for chunk in chunks:
                if chunk['id'] in completed:
                    continue
                stage('renew_lease')
                lease.renew()

                def send(body):
                    nonlocal provider_reason
                    lease.check()
                    try:
                        result = provider.infer({'role': 'document', 'texts': body['input']}, cancel=lease.cancelled)
                    except InferenceError as error:
                        reason = getattr(error,'reason',None)
                        provider_reason = reason if reason in MODEL_HTTP else None
                        code = 'timeout' if str(error) == 'deadline_exceeded' else (
                            'invalid_input' if str(error) in ('token_limit','invalid_request','invalid_model_output')
                            else 'temporarily_unavailable')
                        raise ProviderFailure(code) from None
                    lease.check()
                    if not isinstance(result, dict) or (result.get('model'),result.get('revision'),result.get('dimensions')) != (MODEL,REVISION,DIMENSIONS):
                        raise EmbeddingError('Invalid provider identity')
                    return result

                stage('embed_passage')
                result = embed_texts([chunk['text']], model=MODEL,
                    limits=Limits(DIMENSIONS,MAX_TOKENS,MAX_TOKENS,1,1), count_tokens=count_tokens, send=send)
                stage('renew_lease')
                lease.renew()
                stage('stage_vectors')
                repository.call('stage_vectors', *args, MODEL, REVISION, DIMENSIONS,
                                [{'id':chunk['id'],'vector':result['vectors'][0]}])
            if visual and photo_captioner is not None:
                budget = MAX_JOB_TOKENS - sum(c['tokens'] for c in chunks) if len(chunks) < MAX_JOB_REQUESTS else 0
                index_photo_description(repository, provider, photo_captioner, raw, args, lease, stage, budget)
            # Prevent heartbeat racing a successful ready transition.
            with lease.lock:
                lease.check()
                stage('publish')
                version = repository.call('publish_text', *args)
                lease.stopped.set()
            return {'state':'ready','job_id':job['id'],'version_id':version}
    except Exception as error:
        diagnostic = {'step':step}
        if provider_reason is not None: diagnostic['model_reason'] = provider_reason
        if cancel is not None and cancel.is_set():
            # Leave an interrupted claim to expire; do not turn shutdown into
            # a provider failure or overwrite an uncertain publication result.
            return {'state':'abandoned','job_id':job['id'],'diagnostic':diagnostic}
        if isinstance(error,RepositoryError) and error.reason is not None:
            diagnostic['reason'] = error.reason
        if isinstance(error, RepositoryError) and error.code == 'stale_lease':
            return {'state':'abandoned','job_id':job['id'],'diagnostic':diagnostic}
        code = 'invalid_input' if isinstance(error, (ValueError, EmbeddingError)) else 'temporarily_unavailable'
        if isinstance(error, RepositoryError):
            code = error.code
        if isinstance(error, ProviderFailure):
            code = error.code
        if isinstance(error,(PDFError,DOCXError,ImageError)) and str(error).endswith(('_timeout','_busy','_cancelled','_parser_unavailable')):
            code = 'timeout' if str(error).endswith('_timeout') else 'temporarily_unavailable'
        if isinstance(error, InferenceError) and str(error) == 'deadline_exceeded':
            code = 'timeout'
        try:
            if provider_reason in TRIAL_EXHAUSTED:
                state = repository.call('pause_trial_job', *args, provider_reason)
                return {'state': state, 'job_id': job['id'], 'error_code':'temporarily_unavailable',
                        'diagnostic': diagnostic}
            state = repository.call('fail_text_job', *args, code)
            return {'state':state,'job_id':job['id'],'error_code':code,'diagnostic':diagnostic}
        except RepositoryError:
            # Unknown commit outcome or lost database connection: lease recovery
            # resolves it. Never overwrite another attempt or report false failure.
            return {'state':'abandoned','job_id':job['id'],'diagnostic':diagnostic}
