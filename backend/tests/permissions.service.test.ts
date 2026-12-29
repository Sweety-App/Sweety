import { describe, expect, it } from 'vitest';
import { resolveSessionLiveKitGrants, resolveSpacePermissions } from '../src/modules/room2/permissions.service.js';
import { SESSION_MANAGEMENT_ROLES, SESSION_ROLES, SPACE_ROLES } from '../src/modules/room2/room2.types.js';

describe('session microphone grants follow seat-backed session role', () => {
  it('exposes only permanent Owner/Admin management roles and seat-based participation roles', () => {
    expect(SESSION_MANAGEMENT_ROLES).toEqual(['OWNER', 'ADMIN', 'MEMBER']);
    expect(SESSION_ROLES).toEqual(['SPEAKER', 'LISTENER']);
    expect(SPACE_ROLES).toEqual(['OWNER', 'ADMIN', 'MEMBER', 'GUEST']);
  });

  it('allows only the Owner and Admin to activate sessions', () => {
    expect(resolveSpacePermissions('OWNER')).toContain('space.session.start');
    expect(resolveSpacePermissions('ADMIN')).toContain('space.session.start');
    expect(resolveSpacePermissions('MEMBER')).not.toContain('space.session.start');
    expect(resolveSpacePermissions('GUEST')).not.toContain('space.session.start');
  });

  it.each(['OWNER', 'ADMIN'] as const)('%s cannot publish without a seat', (spaceRole) => {
    expect(
      resolveSessionLiveKitGrants('LISTENER', {
        spaceRole,
        stagePosition: 'LISTENER',
      }).canPublish,
    ).toBe(false);
  });

  it('allows a seated speaker to publish', () => {
    expect(
      resolveSessionLiveKitGrants('SPEAKER', {
        stagePosition: 'SPEAKER',
      }).canPublish,
    ).toBe(true);
  });

  it('does not allow a speaker role without a confirmed seat', () => {
    expect(
      resolveSessionLiveKitGrants('SPEAKER', {
        stagePosition: 'LISTENER',
      }).canPublish,
    ).toBe(false);
  });
});
