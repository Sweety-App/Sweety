-- 0002_seed_defaults.sql
-- Idempotent baseline platform configuration, RBAC permissions, and starter virtual gift catalog.

INSERT INTO platform_settings (
  id,
  welcome_demo_coins,
  demo_refill_amount,
  demo_refill_cooldown_hours,
  default_max_speakers,
  room_chat_messages_per_10s
) VALUES (
  1,
  1000,
  500,
  12,
  8,
  5
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO admin_permissions (role, permission, description) VALUES
  ('admin', 'users.read', 'View user directory and profile details'),
  ('admin', 'users.status.write', 'Suspend, ban, or restore user accounts'),
  ('admin', 'users.role.write', 'Update platform roles'),
  ('admin', 'users.wallet.adjust', 'Credit or debit user demo coin balances'),
  ('admin', 'rooms.read', 'Inspect live and historical voice rooms'),
  ('admin', 'rooms.moderate', 'Kick participants or force-close active rooms'),
  ('admin', 'gifts.read', 'View virtual gift catalog'),
  ('admin', 'gifts.write', 'Create or edit virtual gifts and demo coin prices'),
  ('admin', 'transactions.read', 'Inspect demo coin transaction ledger'),
  ('admin', 'reports.read', 'View safety reports queue'),
  ('admin', 'reports.resolve', 'Resolve reports and apply enforcement actions'),
  ('admin', 'audit_logs.read', 'View immutable administrative audit logs'),
  ('admin', 'settings.read', 'View platform defaults'),
  ('admin', 'settings.write', 'Update platform defaults'),
  ('moderator', 'users.read', 'View user directory and profile details'),
  ('moderator', 'users.status.write', 'Suspend, ban, or restore user accounts'),
  ('moderator', 'rooms.read', 'Inspect live and historical voice rooms'),
  ('moderator', 'rooms.moderate', 'Kick participants or force-close active rooms'),
  ('moderator', 'gifts.read', 'View virtual gift catalog'),
  ('moderator', 'transactions.read', 'Inspect demo coin transaction ledger'),
  ('moderator', 'reports.read', 'View safety reports queue'),
  ('moderator', 'reports.resolve', 'Resolve reports and apply enforcement actions'),
  ('moderator', 'audit_logs.read', 'View immutable administrative audit logs'),
  ('moderator', 'settings.read', 'View platform defaults')
ON CONFLICT (role, permission) DO NOTHING;

INSERT INTO gifts (name, description, icon_key, coin_cost, tier, active) VALUES
  ('Applause', 'Show appreciation after a great point', 'sparkles', 10, 'standard', TRUE),
  ('Warm Coffee', 'Treat the host or speaker to a coffee', 'coffee', 25, 'standard', TRUE),
  ('Spotlight', 'Highlight a thoughtful voice on stage', 'sun', 50, 'standard', TRUE),
  ('Studio Mic', 'Salute a standout speaker', 'mic', 100, 'featured', TRUE),
  ('Encore Trophy', 'Celebrate an unforgettable live session', 'award', 250, 'featured', TRUE)
ON CONFLICT (name) DO NOTHING;
