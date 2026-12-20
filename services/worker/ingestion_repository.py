"""Internal function-only PostgreSQL adapter. Supply a fresh DB-API connection.

No driver, credentials or authentication is selected here. Context ownership must
come from a verified server session, never a field in a desktop submission.
"""
import json
import re


class RepositoryError(Exception):
    def __init__(self, code, *, reason=None):
        self.code = code
        self.reason = reason if isinstance(reason,str) and (
            reason=='operation_deadline_exceeded' or re.fullmatch(r'sqlstate_[0-9A-Z]{5}',reason)) else None
        super().__init__(code)


FUNCTIONS = {
    'submit_text': 10, 'claim_text_job': 0, 'read_job_original': 2,
    'renew_text_job': 2, 'fail_text_job': 3, 'stage_text': 5,
    'stage_vectors': 6, 'publish_text': 2,
    'completed_passages': 2,
    'claim_target_text_job': 1,
    'submit_automatic_text': 10, 'next_automatic_text_job': 0,
    'submit_retrying_text': 10, 'automatic_retry_delay': 0,
    'claim_automatic_text_job': 1,
    'stage_pdf': 6, 'stage_docx': 6, 'stage_image': 6,
    'stage_photo_visual': 4,
    'read_photo_description': 2, 'stage_photo_description': 3,
    'stage_photo_description_versioned': 4,
    'stage_photo_description_embedding': 3,
    'submit_bookmark_snapshot': 8,
    'submit_social_snapshot': 9,
    'submit_enriched_bookmark_snapshot': 10,
    'trial_query_usage': 1, 'charge_trial_document': 2,
    'authorize_trial_job': 2, 'pause_trial_job': 3,
}


class PostgresRepository:
    def __init__(self, connect, *, close_connection=True, context_limits_set=False):
        if type(close_connection) is not bool or type(context_limits_set) is not bool:
            raise ValueError('invalid_connection_policy')
        self.connect = connect
        self.close_connection = close_connection
        self.context_limits_set = context_limits_set

    def call(self, function, *args):
        if function not in FUNCTIONS or len(args) != FUNCTIONS[function]:
            raise ValueError('unsupported_repository_operation')
        connection = None
        try:
            # Factory configures restricted role and verified session identity.
            # Each call has its own transaction/connection, including heartbeats.
            connection = self.connect()
            if connection.autocommit:
                raise ValueError('transaction_required')
            with connection.cursor() as cursor:
                if not self.context_limits_set:
                    cursor.execute("set local statement_timeout='5s'")
                    cursor.execute("set local lock_timeout='3s'")
                params = tuple(json.dumps(a, allow_nan=False) if isinstance(a, (list, dict)) else a for a in args)
                cursor.execute(f"select gather_private.{function}({','.join(['%s']*len(args))})", params)
                result = cursor.fetchone()[0]
            connection.commit()
            return result
        except Exception as error:
            if connection is not None:
                try:
                    connection.rollback()
                except Exception:
                    pass
            state = getattr(error, 'sqlstate', None) or getattr(error, 'pgcode', None)
            message = getattr(getattr(error, 'diag', None), 'message_primary', None)
            code = 'stale_lease' if state == '55000' else (
                'invalid_input' if state and state[:2] in ('22', '23', '42') else 'temporarily_unavailable')
            if state == 'P0001' and message in ('trial_storage_exhausted','source_quota_exceeded'):
                code = message
            raise RepositoryError(code,reason='sqlstate_'+state if isinstance(state,str) else None) from None
        finally:
            if connection is not None and self.close_connection:
                try:
                    connection.close()
                except Exception:
                    pass
