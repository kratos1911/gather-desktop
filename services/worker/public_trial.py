"""Verified-session admission for the separately configured public trial."""
from scripts.operator_library import PilotSession
from services.worker.library_session import LibrarySession, LibraryError


class PublicTrialSession(PilotSession):
    def _owner(self):
        scope = self._api._search_binding()
        if scope is not None and scope is getattr(self, '_trial_scope', None):
            return self._trial_owner
        owner = LibrarySession._owner(self)
        result = self._api('POST', '/rest/v1/rpc/enroll_public_trial', {})
        if result != {'enabled': True}:
            raise LibraryError('trial_access_denied')
        if scope is not None:
            self._trial_scope, self._trial_owner = scope, owner
        return owner
