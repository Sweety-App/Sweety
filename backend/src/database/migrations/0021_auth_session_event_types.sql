-- 0021_auth_session_event_types.sql
-- Forward-only migration extending auth_session_events event_type check constraint
-- to include account deletion and administrative revocation events.

ALTER TABLE auth_session_events
  DROP CONSTRAINT IF EXISTS auth_session_events_event_type_check,
  ADD CONSTRAINT auth_session_events_event_type_check CHECK (
    event_type IN (
      'session_created',
      'token_refreshed',
      'token_reuse_detected',
      'session_revoked',
      'logout',
      'logout_all',
      'account_deleted',
      'admin_action',
      'expired_cleaned'
    )
  );
