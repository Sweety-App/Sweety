import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('src/database/migrations/0027_room_roles_seats_and_presence.sql', 'utf8');

describe('room ownership migration 0027', () => {
  it('preserves the permanent session-owner trigger and removes only participant role protection', () => {
    expect(migration).toContain('DROP TRIGGER IF EXISTS trg_session_participant_owner_role');
    expect(migration).toContain('DROP FUNCTION IF EXISTS enforce_session_participant_owner_role()');
    expect(migration).not.toContain('DROP TRIGGER IF EXISTS trg_voice_session_owner_immutable');
    expect(migration).not.toContain('DROP FUNCTION IF EXISTS enforce_voice_session_owner_immutable()');
  });

  it('normalizes membership and session roles without changing ownership columns', () => {
    expect(migration).toContain("sm.role IN ('MODERATOR', 'OWNER')");
    expect(migration).toContain("CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))");
    expect(migration).toContain("CHECK (role IN ('LISTENER', 'SPEAKER'))");
    expect(migration).not.toContain('host_user_id =');
  });
});
