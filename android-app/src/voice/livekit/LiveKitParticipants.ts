import type {
  LiveKitParticipantHandle,
  LiveKitPublicationHandle,
  LiveKitRoomHandle,
  VoiceActiveSpeaker,
  VoiceDirectoryEntry,
  VoiceNetworkQuality,
  VoiceParticipant,
  VoiceRole,
} from '../core/VoiceTypes';
import { normalizeVoiceRole } from '../core/VoiceState';

function mapNetworkQuality(raw?: string): VoiceNetworkQuality {
  if (raw === 'excellent' || raw === 'good' || raw === 'poor' || raw === 'lost') {
    return raw;
  }
  return 'unknown';
}

function parseRoleFromMetadata(metadata?: string, canPublish?: boolean): VoiceRole {
  if (metadata) {
    try {
      const parsed = JSON.parse(metadata) as { role?: string };
      const normalized = normalizeVoiceRole(parsed.role);
      if (normalized) return normalized;
    } catch {
      // Ignore malformed metadata
    }
  }
  return canPublish ? 'SPEAKER' : 'LISTENER';
}

export function extractAudioPublication(p: LiveKitParticipantHandle): {
  isTrackPublished: boolean;
  isTrackSubscribed: boolean;
  trackSid: string | null;
  pubMuted: boolean | null;
} {
  const pubs = p.audioTrackPublications ?? p.trackPublications;
  if (pubs) {
    for (const pub of pubs.values()) {
      if (pub.kind && pub.kind !== 'audio') continue;
      const trackSid = pub.trackSid ?? pub.track?.sid ?? null;
      return {
        isTrackPublished: true,
        isTrackSubscribed: Boolean(pub.isSubscribed ?? pub.track),
        trackSid,
        pubMuted: typeof pub.isMuted === 'boolean' ? pub.isMuted : null,
      };
    }
  }

  const fallbackPub: LiveKitPublicationHandle | undefined = p.getTrackPublication?.('microphone');
  if (fallbackPub) {
    return {
      isTrackPublished: true,
      isTrackSubscribed: Boolean(fallbackPub.isSubscribed ?? fallbackPub.track),
      trackSid: fallbackPub.trackSid ?? fallbackPub.track?.sid ?? null,
      pubMuted: typeof fallbackPub.isMuted === 'boolean' ? fallbackPub.isMuted : null,
    };
  }

  return {
    isTrackPublished: false,
    isTrackSubscribed: false,
    trackSid: null,
    pubMuted: null,
  };
}

export function mapLiveKitParticipant(
  p: LiveKitParticipantHandle,
  isLocal: boolean,
  directoryByIdentity: ReadonlyMap<string, VoiceDirectoryEntry>,
  directoryByUserId: ReadonlyMap<string, VoiceDirectoryEntry>,
  activeSpeakerSet: ReadonlySet<string>,
): VoiceParticipant {
  const dir = directoryByIdentity.get(p.identity) ?? directoryByUserId.get(p.identity);
  const canPublish = Boolean(p.permissions?.canPublish);
  const role = dir?.role ?? parseRoleFromMetadata(p.metadata, canPublish);
  const pubInfo = extractAudioPublication(p);

  const isMuted = !canPublish
    ? true
    : typeof p.isMicrophoneEnabled === 'boolean'
      ? !p.isMicrophoneEnabled
      : (pubInfo.pubMuted ?? true);

  const isSpeaking = !isMuted && (activeSpeakerSet.has(p.identity) || Boolean(p.isSpeaking));

  return {
    identity: p.identity,
    userId: dir?.userId,
    username: dir?.username ?? p.name ?? p.identity,
    displayName: dir?.displayName ?? p.name ?? (isLocal ? 'You' : 'Speaker'),
    avatarId: dir?.avatarId ?? null,
    role,
    seatIndex: dir?.seatIndex ?? null,
    isLocal,
    isMuted,
    isSpeaking,
    hasRaisedHand: Boolean(dir?.hasRaisedHand),
    isOnline: dir?.isOnline ?? true,
    isDisconnected: Boolean(dir?.isDisconnected),
    canPublish,
    isTrackPublished: pubInfo.isTrackPublished,
    isTrackSubscribed: pubInfo.isTrackSubscribed,
    trackSid: pubInfo.trackSid,
    audioLevel: typeof p.audioLevel === 'number' ? p.audioLevel : 0,
    networkQuality: mapNetworkQuality(p.connectionQuality),
    isConnectedOnRtc: true,
  };
}

export function buildParticipantSnapshot(
  room: LiveKitRoomHandle | null,
  directoryByIdentity: ReadonlyMap<string, VoiceDirectoryEntry>,
  directoryByUserId: ReadonlyMap<string, VoiceDirectoryEntry>,
  activeSpeakerSet: ReadonlySet<string>,
): {
  participants: VoiceParticipant[];
  localParticipant: VoiceParticipant | null;
  remoteParticipants: VoiceParticipant[];
  activeSpeakers: VoiceActiveSpeaker[];
  activeSpeakerIdentities: string[];
  subscribedAudioTrackCount: number;
  localTrackPublished: boolean;
} {
  const participants: VoiceParticipant[] = [];
  const seenIdentities = new Set<string>();
  let localParticipant: VoiceParticipant | null = null;
  const remoteParticipants: VoiceParticipant[] = [];
  const activeSpeakers: VoiceActiveSpeaker[] = [];
  const activeSpeakerIdentities: string[] = [];
  let subscribedAudioTrackCount = 0;
  let localTrackPublished = false;

  if (room) {
    const local = room.localParticipant;
    if (local?.identity) {
      const mappedLocal = mapLiveKitParticipant(
        local,
        true,
        directoryByIdentity,
        directoryByUserId,
        activeSpeakerSet,
      );
      participants.push(mappedLocal);
      localParticipant = mappedLocal;
      localTrackPublished = mappedLocal.isTrackPublished;
      seenIdentities.add(local.identity);
      if (mappedLocal.isSpeaking) {
        activeSpeakerIdentities.push(mappedLocal.identity);
        activeSpeakers.push({
          participantId: mappedLocal.identity,
          isSpeaking: true,
          audioLevel: mappedLocal.audioLevel,
        });
      }
    }

    for (const remote of room.remoteParticipants.values()) {
      if (!remote?.identity || seenIdentities.has(remote.identity)) continue;
      const mapped = mapLiveKitParticipant(
        remote,
        false,
        directoryByIdentity,
        directoryByUserId,
        activeSpeakerSet,
      );
      participants.push(mapped);
      remoteParticipants.push(mapped);
      seenIdentities.add(remote.identity);
      if (mapped.isTrackSubscribed) {
        subscribedAudioTrackCount += 1;
      }
      if (mapped.isSpeaking) {
        activeSpeakerIdentities.push(mapped.identity);
        activeSpeakers.push({
          participantId: mapped.identity,
          isSpeaking: true,
          audioLevel: mapped.audioLevel,
        });
      }
    }
  }

  return {
    participants,
    localParticipant,
    remoteParticipants,
    activeSpeakers,
    activeSpeakerIdentities,
    subscribedAudioTrackCount,
    localTrackPublished,
  };
}
