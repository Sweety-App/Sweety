import type { LiveKitParticipantHandle, LiveKitPublicationHandle, LiveKitRoomHandle, LiveKitTrackHandle } from '../core/VoiceTypes';
import { logVoiceV2 } from '../utils/voiceLogger';
import { LIVEKIT_EVENTS } from './livekitEvents';

export interface LiveKitConnectionCallbacks {
  onConnectionStateChanged: (rawState: string) => void;
  onSignalReconnecting: () => void;
  onMediaReconnecting: () => void;
  onReconnected: () => void;
  onDisconnected: (reason: unknown) => void;
  onParticipantJoined: (participant: LiveKitParticipantHandle) => void;
  onParticipantLeft: (identity: string) => void;
  onTrackMuted: (identity: string, muted: boolean) => void;
  onTracksChanged: () => void;
  onActiveSpeakersChanged: (speakerIdentities: string[]) => void;
  onLocalPermissionsChanged: (canPublish: boolean) => void;
  onMediaDevicesError: (error: unknown) => void;
}

export class LiveKitConnection {
  private room: LiveKitRoomHandle | null = null;
  private cleanups: Array<() => void> = [];

  getRoom(): LiveKitRoomHandle | null {
    return this.room;
  }

  getListenerCount(): number {
    return this.cleanups.length;
  }

  async open(
    roomFactory: () => LiveKitRoomHandle,
    rtcUrl: string,
    rtcToken: string,
    callbacks: LiveKitConnectionCallbacks,
    isStale: () => boolean,
    connectionId: string,
  ): Promise<LiveKitRoomHandle | null> {
    await this.close(connectionId);
    if (isStale()) return null;

    const room = roomFactory();
    this.room = room;
    this.attachListeners(room, callbacks);

    logVoiceV2('info', 'livekit_connect_start', { listenerCount: this.cleanups.length }, connectionId);
    await room.connect(rtcUrl, rtcToken, { autoSubscribe: true });

    if (isStale() || this.room !== room) {
      logVoiceV2('warn', 'livekit_connect_stale_discarded', undefined, connectionId);
      await this.teardownRoomInstance(room);
      if (this.room === room) {
        this.room = null;
      }
      return null;
    }

    if (typeof room.startAudio === 'function') {
      await room.startAudio().catch(() => { });
    }
    this.reconcileRemoteTracks(room);
    return room;
  }

  async close(connectionId?: string): Promise<void> {
    const room = this.room;
    this.room = null;

    const unsubs = this.cleanups.splice(0, this.cleanups.length);
    for (const unsub of unsubs) {
      try {
        unsub();
      } catch {
        // Ignore cleanup failure
      }
    }

    if (room) {
      await this.teardownRoomInstance(room);
      logVoiceV2('info', 'livekit_disconnected', { removedListeners: unsubs.length }, connectionId);
    }
  }

  private async teardownRoomInstance(room: LiveKitRoomHandle): Promise<void> {
    try {
      if (room.localParticipant?.isMicrophoneEnabled && room.localParticipant.setMicrophoneEnabled) {
        await room.localParticipant.setMicrophoneEnabled(false).catch(() => { });
      }
    } catch {
      // Ignore unpublish error on teardown
    }
    try {
      await room.disconnect(true);
    } catch {
      // Ignore already-disconnected socket errors
    }
  }

  private attachListeners(room: LiveKitRoomHandle, callbacks: LiveKitConnectionCallbacks): void {
    const register = (event: string, fn: (...args: unknown[]) => void) => {
      room.on(event, fn);
      this.cleanups.push(() => {
        room.off(event, fn);
      });
    };

    register(LIVEKIT_EVENTS.ConnectionStateChanged, (rawState) => {
      if (this.room !== room) return;
      if (typeof rawState === 'string') {
        callbacks.onConnectionStateChanged(rawState);
      }
    });

    register(LIVEKIT_EVENTS.SignalReconnecting, () => {
      if (this.room !== room) return;
      callbacks.onSignalReconnecting();
    });

    register(LIVEKIT_EVENTS.Reconnecting, () => {
      if (this.room !== room) return;
      callbacks.onMediaReconnecting();
    });

    register(LIVEKIT_EVENTS.Reconnected, () => {
      if (this.room !== room) return;
      this.reconcileRemoteTracks(room);
      callbacks.onReconnected();
    });

    register(LIVEKIT_EVENTS.Disconnected, (reason) => {
      if (this.room !== room) return;
      callbacks.onDisconnected(reason);
    });

    register(LIVEKIT_EVENTS.ParticipantConnected, (participant) => {
      if (this.room !== room) return;
      const p = participant as LiveKitParticipantHandle | undefined;
      if (p?.identity) callbacks.onParticipantJoined(p);
    });

    register(LIVEKIT_EVENTS.ParticipantDisconnected, (participant) => {
      if (this.room !== room) return;
      const p = participant as LiveKitParticipantHandle | undefined;
      if (p?.identity) callbacks.onParticipantLeft(p.identity);
    });

    register(LIVEKIT_EVENTS.TrackPublished, () => {
      if (this.room !== room) return;
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.TrackUnpublished, () => {
      if (this.room !== room) return;
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.TrackSubscribed, (track, pub) => {
      if (this.room !== room) return;
      const tr = track as LiveKitTrackHandle | undefined;
      const publication = pub as LiveKitPublicationHandle | undefined;
      if ((tr?.kind && tr.kind !== 'audio') || (publication?.kind && publication.kind !== 'audio')) {
        return;
      }
      tr?.setVolume?.(1.0);
      if (tr?.mediaStreamTrack && tr.mediaStreamTrack.enabled === false) {
        tr.mediaStreamTrack.enabled = true;
      }
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.TrackUnsubscribed, () => {
      if (this.room !== room) return;
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.LocalTrackPublished, () => {
      if (this.room !== room) return;
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.LocalTrackUnpublished, () => {
      if (this.room !== room) return;
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.TrackMuted, (pub, participant) => {
      if (this.room !== room) return;
      const p = participant as LiveKitParticipantHandle | undefined;
      const publication = pub as LiveKitPublicationHandle | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      callbacks.onTrackMuted(p.identity, true);
    });

    register(LIVEKIT_EVENTS.TrackUnmuted, (pub, participant) => {
      if (this.room !== room) return;
      const p = participant as LiveKitParticipantHandle | undefined;
      const publication = pub as LiveKitPublicationHandle | undefined;
      if (!p?.identity || (publication?.kind && publication.kind !== 'audio')) return;
      callbacks.onTrackMuted(p.identity, false);
    });

    register(LIVEKIT_EVENTS.ActiveSpeakersChanged, (speakers) => {
      if (this.room !== room) return;
      const list = Array.isArray(speakers) ? (speakers as LiveKitParticipantHandle[]) : [];
      const ids: string[] = [];
      for (const s of list) {
        if (s?.identity && s.isMicrophoneEnabled) {
          ids.push(s.identity);
        }
      }
      callbacks.onActiveSpeakersChanged(ids);
    });

    register(LIVEKIT_EVENTS.ConnectionQualityChanged, () => {
      if (this.room !== room) return;
      callbacks.onTracksChanged();
    });

    register(LIVEKIT_EVENTS.ParticipantPermissionsChanged, (_prev, participant) => {
      if (this.room !== room) return;
      const p = (participant as LiveKitParticipantHandle | undefined) ?? room.localParticipant;
      if (p?.identity && p.identity === room.localParticipant?.identity) {
        callbacks.onLocalPermissionsChanged(Boolean(p.permissions?.canPublish));
      } else {
        callbacks.onTracksChanged();
      }
    });

    let audioStartInFlight = false;

    register(LIVEKIT_EVENTS.AudioPlaybackStatusChanged, () => {
      if (this.room !== room) return;
      if (room.canPlaybackAudio !== false) return;
      if (typeof room.startAudio !== 'function') return;
      if (audioStartInFlight) return;

      audioStartInFlight = true;

      void room.startAudio()
        .catch(() => { })
        .finally(() => {
          audioStartInFlight = false;
        });
    });

    register(LIVEKIT_EVENTS.MediaDevicesError, (err) => {
      if (this.room !== room) return;
      callbacks.onMediaDevicesError(err);
    });
  }

  private reconcileRemoteTracks(room: LiveKitRoomHandle): void {
    for (const remote of room.remoteParticipants.values()) {
      const pubs = remote.audioTrackPublications ?? remote.trackPublications;
      if (!pubs) continue;
      for (const pub of pubs.values()) {
        if (pub.kind && pub.kind !== 'audio') continue;
        if (pub.track) {
          pub.track.setVolume?.(1.0);
          if (pub.track.mediaStreamTrack && pub.track.mediaStreamTrack.enabled === false) {
            pub.track.mediaStreamTrack.enabled = true;
          }
        }
      }
    }
  }
}
