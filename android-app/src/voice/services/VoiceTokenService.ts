import { Platform } from 'react-native';
import { api } from '@/services/api';
import { normalizeVoiceRole } from '../core/VoiceState';
import type { VoiceCredentials, VoiceTokenClient } from '../core/VoiceTypes';
import { logVoiceV2 } from '../utils/voiceLogger';

const DEFAULT_TOKEN_TTL_SECONDS = 600;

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
      const role = normalizeVoiceRole(joined.role ?? joined.session.myRole ?? 'LISTENER') ?? 'LISTENER';
      const ttl = joined.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
      logVoiceV2(
        'info',
        'token_acquired_join',
        { sessionId, mode, role, expiresInSeconds: ttl, durationMs: Date.now() - startedAt },
        options?.connectionId,
      );
      return {
        sessionId: joined.session.id,
        livekitRoomName: joined.livekitRoomName ?? joined.session.livekitRoomName ?? sessionId,
        rtcToken: joined.rtcToken ?? joined.token,
        rtcUrl: joined.rtcUrl ?? joined.livekitUrl,
        participantIdentity: joined.participantIdentity ?? joined.participantId,
        role,
        expiresInSeconds: ttl,
        expiresAt: joined.expiresAt,
      };
    },

    async refreshToken(sessionId, options): Promise<VoiceCredentials> {
      const mode = options?.mode ?? 'session';
      const startedAt = Date.now();

      if (mode === 'legacy') {
        const refreshed = await api.refreshRoomToken(sessionId);
        const role = normalizeVoiceRole(refreshed.role) ?? 'LISTENER';
        const ttl = refreshed.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
        logVoiceV2('info', 'token_refreshed', {
          sessionId,
          mode,
          role,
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
          expiresInSeconds: ttl,
          expiresAt: refreshed.expiresAt,
        };
      }

      const refreshed = await api.refreshSessionToken(sessionId);
      const role = normalizeVoiceRole(refreshed.role) ?? 'LISTENER';
      const ttl = refreshed.expiresInSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
      logVoiceV2('info', 'token_refreshed', {
        sessionId,
        mode,
        role,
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
