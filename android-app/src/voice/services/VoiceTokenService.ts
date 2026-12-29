import { Platform } from 'react-native';
import { api } from '@/services/api';
import type { SpaceRole } from '@/types/api';
import { normalizeVoiceRole } from '../core/VoiceState';
import type { VoiceAnyRoleInput, VoiceCredentials, VoiceRole, VoiceTokenClient } from '../core/VoiceTypes';
import { logVoiceV2 } from '../utils/voiceLogger';

const DEFAULT_TOKEN_TTL_SECONDS = 600;

export function resolveCredentialsVoiceRole(input: {
  role?: VoiceAnyRoleInput;
  managementRole?: VoiceAnyRoleInput;
  spaceRole?: SpaceRole | null;
  canPublishAudio?: boolean;
}): VoiceRole {
  if (input.canPublishAudio === false) return 'LISTENER';
  const upperSpace = input.spaceRole?.toUpperCase();
  if (upperSpace === 'OWNER') return 'HOST';
  if (input.managementRole) {
    const mgmt = String(input.managementRole).toUpperCase();
    if (mgmt === 'HOST') return 'HOST';
    if (mgmt === 'CO_HOST' || mgmt === 'MODERATOR') return 'MODERATOR';
  }
  if (upperSpace === 'ADMIN') return 'SPEAKER';
  if (upperSpace === 'MODERATOR' && input.canPublishAudio === true) return 'MODERATOR';
  const direct = normalizeVoiceRole(input.role);
  if (direct && direct !== 'LISTENER') return direct;
  if (input.canPublishAudio === true) return 'SPEAKER';
  return direct ?? 'LISTENER';
}

export function createVoiceTokenService(): VoiceTokenClient {
  return {
    async joinSession(sessionId, options): Promise<VoiceCredentials> {
      const mode = options?.mode ?? 'session';
      const startedAt = Date.now();

      if (mode === 'legacy') {
        const joined = await api.joinRoom(sessionId, {
          invitationToken: options?.invitationToken,
        });
        const role = normalizeVoiceRole(joined.role ?? joined.room.myRole ?? 'listener') ?? 'LISTENER';
        const ttl = joined.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
        logVoiceV2(
          'info',
          'token_acquired_join',
          { sessionId, mode, role, expiresInSeconds: ttl, durationMs: Date.now() - startedAt },
          options?.connectionId,
        );
        return {
          sessionId: joined.room.id,
          livekitRoomName: joined.livekitRoomName ?? joined.room.livekitRoomName ?? sessionId,
          rtcToken: joined.token ?? joined.rtcToken,
          rtcUrl: joined.livekitUrl ?? joined.rtcUrl,
          participantIdentity: joined.participantId,
          role,
          expiresInSeconds: ttl,
          expiresAt: joined.expiresAt,
        };
      }

      const joined = await api.joinSession(sessionId, {
        connectionId: options?.connectionId,
        deviceLabel:
          Platform.OS === 'ios'
            ? 'iOS Mobile'
            : Platform.OS === 'android'
              ? 'Android Mobile'
              : 'Tweo App',
      });
      const spaceRole = joined.spaceRole ?? joined.session.mySpaceRole ?? null;
      const managementRole = joined.managementRole ?? joined.session.myManagementRole ?? null;
      const stagePosition = joined.stagePosition ?? joined.session.myStagePosition ?? null;
      const canPublishAudio =
        joined.canPublishAudio ?? joined.session.myCanPublishAudio;
      const role = resolveCredentialsVoiceRole({
        role: joined.role ?? joined.session.myRole ?? 'LISTENER',
        managementRole,
        spaceRole,
        canPublishAudio,
      });
      const ttl = joined.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
      console.info('[MIC_AUTH_DIAG]', {
        stage: 'ANDROID_TOKEN_RESPONSE',
        source: 'VoiceTokenService.joinSession',
        sessionId,
        spaceId: joined.spaceId ?? joined.session.spaceId ?? null,
        spaceRole,
        sessionRole: joined.role ?? joined.session.myRole ?? null,
        stagePosition,
        managementRole,
        canPublish: canPublishAudio ?? null,
      });
      logVoiceV2(
        'info',
        'token_acquired_join',
        {
          sessionId,
          mode,
          role,
          spaceRole,
          managementRole,
          stagePosition,
          canPublishAudio,
          expiresInSeconds: ttl,
          durationMs: Date.now() - startedAt,
        },
        options?.connectionId,
      );
      return {
        sessionId: joined.session.id,
        livekitRoomName: joined.livekitRoomName ?? joined.session.livekitRoomName ?? sessionId,
        rtcToken: joined.rtcToken ?? joined.token,
        rtcUrl: joined.rtcUrl ?? joined.livekitUrl,
        participantIdentity: joined.participantIdentity ?? joined.participantId,
        role,
        spaceRole,
        managementRole,
        stagePosition,
        canPublishAudio,
        expiresInSeconds: ttl,
        expiresAt: joined.expiresAt,
      };
    },

    async refreshToken(sessionId, options): Promise<VoiceCredentials> {
      const mode = options?.mode ?? 'session';
      const startedAt = Date.now();

      if (mode === 'legacy') {
        const refreshed = await api.refreshRoomToken(sessionId);
        const spaceRole = refreshed.spaceRole ?? null;
        const canPublishAudio = refreshed.canPublishAudio;
        const role = resolveCredentialsVoiceRole({
          role: refreshed.role,
          spaceRole,
          canPublishAudio,
        });
        const ttl = refreshed.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
        console.info('[MIC_AUTH_DIAG]', {
          stage: 'ANDROID_TOKEN_RESPONSE',
          source: 'VoiceTokenService.refreshToken(legacy)',
          sessionId,
          spaceRole,
          sessionRole: refreshed.role ?? null,
          canPublish: canPublishAudio ?? null,
        });
        logVoiceV2('info', 'token_refreshed', {
          sessionId,
          mode,
          role,
          spaceRole,
          canPublishAudio,
          expiresInSeconds: ttl,
          durationMs: Date.now() - startedAt,
        });
        return {
          sessionId,
          livekitRoomName: refreshed.livekitRoomName,
          rtcToken: refreshed.token ?? refreshed.rtcToken,
          rtcUrl: refreshed.livekitUrl ?? refreshed.rtcUrl,
          participantIdentity: refreshed.participantId,
          role,
          spaceRole,
          canPublishAudio,
          expiresInSeconds: ttl,
          expiresAt: refreshed.expiresAt,
        };
      }

      const refreshed = await api.refreshSessionToken(sessionId);
      const spaceRole = refreshed.spaceRole ?? null;
      const managementRole = refreshed.managementRole ?? null;
      const stagePosition = refreshed.stagePosition ?? null;
      const canPublishAudio = refreshed.canPublishAudio;
      const role = resolveCredentialsVoiceRole({
        role: refreshed.role,
        managementRole,
        spaceRole,
        canPublishAudio,
      });
      const ttl = refreshed.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
      console.info('[MIC_AUTH_DIAG]', {
        stage: 'ANDROID_TOKEN_RESPONSE',
        source: 'VoiceTokenService.refreshToken',
        sessionId,
        spaceId: refreshed.spaceId ?? null,
        spaceRole,
        sessionRole: refreshed.role ?? null,
        stagePosition,
        managementRole,
        canPublish: canPublishAudio ?? null,
      });
      logVoiceV2('info', 'token_refreshed', {
        sessionId,
        mode,
        role,
        spaceRole,
        managementRole,
        stagePosition,
        canPublishAudio,
        expiresInSeconds: ttl,
        durationMs: Date.now() - startedAt,
      });
      return {
        sessionId,
        livekitRoomName: refreshed.livekitRoomName,
        rtcToken: refreshed.rtcToken ?? refreshed.token,
        rtcUrl: refreshed.rtcUrl ?? refreshed.livekitUrl,
        participantIdentity: refreshed.participantIdentity ?? refreshed.participantId,
        role,
        spaceRole,
        managementRole,
        stagePosition,
        canPublishAudio,
        expiresInSeconds: ttl,
        expiresAt: refreshed.expiresAt,
      };
    },

    async leaveSession(sessionId, options): Promise<void> {
      const mode = options?.mode ?? 'session';
      if (mode === 'legacy') {
        await api.leaveRoom(sessionId).catch(() => { });
        return;
      }
      await api.leaveSession(sessionId, options?.connectionId).catch(() => { });
    },

    async sendHeartbeat(sessionId, options): Promise<void> {
      if ((options?.mode ?? 'session') !== 'session') return;
      if (typeof api.sendSessionHeartbeat !== 'function') return;
      await api.sendSessionHeartbeat(sessionId, {
        connectionId: options?.connectionId,
        isBackgrounded: options?.isBackgrounded,
      }).catch(() => { });
    },

    async setBackgroundState(sessionId, options): Promise<void> {
      if ((options.mode ?? 'session') !== 'session') return;
      if (typeof api.setSessionBackgroundState !== 'function') return;
      await api.setSessionBackgroundState(sessionId, {
        isBackgrounded: options.isBackgrounded,
        connectionId: options.connectionId,
      }).catch(() => { });
    },
  };
}
