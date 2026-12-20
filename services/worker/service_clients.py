"""Server-only fixed-service adapters; never expose service credentials to UI."""
import base64
from contextlib import contextmanager
import threading
import time
from uuid import UUID

from services.inference.runtime import validate_request, InferenceError
from services.worker.service_transport import (
    TransportError, SESSION_SLOTS, credential, origin, request_json, strict_json,
)
from services.worker.model_availability import ModelServiceError, transport_failure
from services.worker.search_http import SearchHTTP, SEARCH_PATHS


def _claims(token, role):
    # Local rejection of privileged/wrong-shaped credentials, NOT verification.
    # Supabase Auth/PostgREST still verifies signatures, expiry and ownership.
    try:
        parts = token.split('.')
        if len(parts) != 3:
            raise ValueError()
        claims = strict_json(base64.urlsafe_b64decode(parts[1]+'='*((-len(parts[1])) % 4)))
        if claims['role'] != role:
            raise ValueError()
        if role == 'authenticated':
            UUID(claims['sub'])
    except Exception:
        raise TransportError('invalid_configuration') from None


class SessionClient:
    """One bearer session, fixed owner-scoped routes, five-second I/O deadline."""
    def __init__(self, base, public_key, token, *, cancel=None, reuse_search_http=False, _test_loopback=False):
        self._base = origin(base, test_loopback=_test_loopback)
        credential(public_key)
        credential(token)
        if not public_key.startswith('sb_publishable_'):
            _claims(public_key, 'anon')
        _claims(token, 'authenticated')
        self._headers = {'apikey': public_key, 'Authorization': 'Bearer '+token}
        self._cancel = cancel
        self._search_auth = None
        self._search_auth_lock = threading.Lock()
        self._reuse_search_http = reuse_search_http
        self._test_loopback = _test_loopback

    @contextmanager
    def search_authentication(self):
        """Share one fresh Auth response within this synchronous search only.

        Bound to this immutable bearer/origin and thread, cleared on every exit.
        This is not an identity/authorization cache between requests.
        """
        if not self._search_auth_lock.acquire(blocking=False):
            raise TransportError('busy')
        transport = None
        try:
            if self._reuse_search_http:
                transport = SearchHTTP(self._base, self._headers, self._cancel,
                                       test_loopback=self._test_loopback)
            self._search_auth = dict(thread=threading.get_ident(),base=self._base,
                                     headers=dict(self._headers),user=None,http=transport)
            yield
        finally:
            try:
                if transport is not None:
                    transport.close()
            finally:
                self._search_auth = None
                self._search_auth_lock.release()

    def _search_binding(self):
        scope = self._search_auth
        if scope is not None:
            if scope['thread'] != threading.get_ident():
                raise TransportError('busy')
            if scope['base'] != self._base or scope['headers'] != self._headers:
                raise TransportError('invalid_configuration')
        if self._cancel is not None and self._cancel.is_set():
            raise TransportError('cancelled')
        return scope

    def __call__(self, method, path, payload=None):
        routes = {
            '/auth/v1/user': ('GET', None),
            '/rest/v1/rpc/enroll_public_trial': ('POST', set()),
            '/rest/v1/rpc/search_published_text': ('POST',
                {'p_query','p_model','p_revision','p_dimensions','p_limit'}),
            '/rest/v1/rpc/search_published_keywords': ('POST',
                {'p_text','p_query','p_model','p_revision','p_dimensions','p_limit'}),
            '/rest/v1/rpc/search_published_previews': ('POST',
                {'p_text','p_query','p_model','p_revision','p_dimensions','p_limit'}),
            '/rest/v1/rpc/search_published_previews_with_photo_descriptions': ('POST',
                {'p_text','p_query','p_model','p_revision','p_dimensions','p_limit'}),
            '/rest/v1/rpc/list_published_photo_descriptions': ('POST', {'p_versions'}),
            '/rest/v1/rpc/open_published_text': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/read_published_docx': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/read_published_image': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/read_published_image_original': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/read_published_original': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/published_original_identity': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/read_published_pdf': ('POST', {'p_source','p_version'}),
            '/rest/v1/rpc/source_processing_status': ('POST', {'p_source'}),
            '/rest/v1/rpc/source_processing_status_with_recovery': ('POST', {'p_source'}),
            '/rest/v1/rpc/source_processing_health': ('POST', {'p_source'}),
            '/rest/v1/rpc/list_library_sources': ('POST', {'p_limit','p_before_created_at','p_before_id'}),
            '/rest/v1/rpc/list_library_sources_with_recovery': ('POST', {'p_limit','p_before_created_at','p_before_id'}),
            '/rest/v1/rpc/list_library_file_previews': ('POST', {'p_limit','p_before_created_at','p_before_id'}),
            '/rest/v1/rpc/list_published_photo_visuals': ('POST', {'p_versions'}),
            '/rest/v1/rpc/list_published_document_terms': ('POST', {'p_versions'}),
            '/rest/v1/rpc/list_library_processing_health': ('POST', {'p_limit','p_before_created_at','p_before_id','p_include_previews'}),
            '/rest/v1/rpc/list_library_sync_page': ('POST', {'p_limit','p_include_previews','p_include_health'}),
            '/rest/v1/rpc/request_source_deletion': ('POST', {'p_source_id'}),
            '/rest/v1/rpc/request_automatic_processing': ('POST', {'p_source','p_job','p_attempts'}),
            '/rest/v1/rpc/list_source_cleanup': ('POST', set()),
            '/rest/v1/rpc/save_library_bookmark': ('POST', {'p_request','p_title','p_url','p_notes'}),
            '/rest/v1/rpc/list_library_bookmarks': ('POST', {'p_sources'}),
            '/rest/v1/rpc/list_published_bookmark_snapshots': ('POST', {'p_versions'}),
            '/rest/v1/rpc/list_published_bookmark_details': ('POST', {'p_versions'}),
            '/rest/v1/rpc/list_library_item_annotations': ('POST', {'p_sources'}),
            '/rest/v1/rpc/save_library_item_notes': ('POST', {'p_source','p_notes','p_expected'}),
            '/rest/v1/rpc/find_library_annotation_sources': ('POST', {
                'p_query','p_format','p_limit','p_before_created_at','p_before_id','p_source'}),
            '/rest/v1/rpc/list_library_tags': ('POST', {'p_sources'}),
            '/rest/v1/rpc/change_library_tag': ('POST', {'p_source','p_label','p_add'}),
            '/rest/v1/rpc/list_published_social_metadata': ('POST', {'p_versions'}),
            '/rest/v1/rpc/complete_source_cleanup': ('POST', {'p_source'}),
        }
        if path not in routes:
            raise TransportError('invalid_request')
        expected, fields = routes[path]
        if method != expected or (payload is not None if fields is None else
                not isinstance(payload, dict) or set(payload) != fields):
            raise TransportError('invalid_request')
        scope = self._search_binding()
        if path == '/auth/v1/user' and scope is not None and scope['user'] is not None:
            return dict(scope['user'])
        if scope is not None and scope['http'] is not None and path in SEARCH_PATHS:
            result = scope['http'].request(path, payload)
        else:
            result = request_json(self._base, path, self._headers, payload,
                                  timeout=5, cancel=self._cancel, slot=SESSION_SLOTS)
        self._search_binding()
        if path == '/auth/v1/user' and scope is not None:
            # Retain only a canonical verified user ID, never Auth profile data.
            try:
                owner = result['id']
                if type(owner) is str and str(UUID(owner)) == owner:
                    scope['user'] = {'id':owner}
            except (KeyError,TypeError,ValueError,AttributeError):
                pass  # Existing caller validation rejects malformed Auth replies.
        return result


class InferenceClient:
    """Client for the trusted /embed endpoint using Runtime's JSON.

    count_tokens must use the pinned tokenizer, supplied by trusted server code.
    Local handler verified; managed identity, TLS and deployment remain separate.
    """
    def __init__(self, base, credential_value, count_tokens, *, _test_loopback=False):
        self._base = origin(base, test_loopback=_test_loopback)
        self._headers = {'Authorization': 'Bearer '+credential(credential_value)}
        if not callable(count_tokens):
            raise TransportError('invalid_configuration')
        self.count_tokens = count_tokens

    def infer(self, request, *, cancel):
        texts = validate_request(request)
        try:
            counts = [self.count_tokens(text) for text in texts]
            if any(type(n) is not int or not 0 < n <= 2048 for n in counts) or sum(counts) > 4096:
                raise InferenceError('token_limit')
            return self._send(request,cancel=cancel)
        except InferenceError:
            raise
        except TransportError as error:
            raise transport_failure(str(error)) from None
        except Exception:
            raise InferenceError('service_unavailable') from None

    def _send(self, request, *, cancel):
        return request_json(self._base, '/embed', self._headers, request,
                            timeout=15,cancel=cancel)


class CloudInferenceClient(InferenceClient):
    """Explicit managed identity client; no local secret or credential fallback."""
    def __init__(self, identity, count_tokens, *, token_provider=None):
        from services.worker.cloud_identity import IdentityConfig, MetadataTokenProvider
        if not isinstance(identity,IdentityConfig) or not callable(count_tokens):
            raise TransportError('invalid_identity_configuration')
        self._base = identity.audience
        self.count_tokens = count_tokens
        if token_provider is not None and (
                getattr(token_provider, 'config', None) != identity
                or not callable(getattr(token_provider, 'get', None))
                or not callable(getattr(token_provider, 'invalidate', None))):
            raise TransportError('invalid_identity_configuration')
        # Trusted composition only; never select credentials from request data.
        self._identity = token_provider if token_provider is not None else MetadataTokenProvider(identity)

    def _send(self, request, *, cancel):
        return self._authorized_request('/embed',request,cancel=cancel)

    def _authorized_request(self, path, payload, *, cancel):
        if path not in ('/embed','/ready'):
            raise TransportError('invalid_request')
        deadline = time.monotonic()+15
        if cancel is not None and cancel.is_set(): raise InferenceError('cancelled')
        try:
            token = self._identity.get(cancel=cancel,timeout=5)
            if len(credential(token)) > 7168:
                raise ValueError()
        except Exception as error:
            if cancel is not None and cancel.is_set(): raise InferenceError('cancelled') from None
            legacy = 'deadline_exceeded' if str(error)=='timeout' else 'service_unavailable'
            raise ModelServiceError(legacy,'model_identity_unavailable') from None
        # Two copies must fit the receiver's unchanged 16 KiB header budget,
        # leaving room for Host, content framing and platform forwarding headers.
        remaining = deadline-time.monotonic()
        if remaining <= 0:
            raise TransportError('timeout')
        try:
            headers = {'Authorization':'Bearer '+token,
                       'X-Serverless-Authorization':'Bearer '+token}
            return request_json(self._base,path,headers,
                                payload,timeout=remaining,cancel=cancel,wait_for_slot=True)
        except TransportError as error:
            if str(error)=='authentication_failed':
                self._identity.invalidate()
            raise

    def check_ready(self, *, cancel):
        try:
            value = self._authorized_request('/ready',None,cancel=cancel)
            if type(value) is not dict or set(value)!={'ready'} or type(value['ready']) is not bool:
                return 'model_unavailable'
            return 'ready' if value['ready'] else 'model_not_ready'
        except ModelServiceError as error:
            return error.reason
        except TransportError as error:
            failure = transport_failure(str(error))
            if str(failure)=='cancelled': raise failure from None
            return failure.reason
        except InferenceError:
            raise
        except Exception:
            return 'model_unavailable'
