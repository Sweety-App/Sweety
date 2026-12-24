import type { SessionParticipantItem } from '@/types/api';
import { normalizeVoiceRole } from '../core/VoiceState';
import type { VoiceDirectoryEntry } from '../core/VoiceTypes';

export function mapSessionParticipantsToDirectory(
  participants: readonly SessionParticipantItem[],
  pendingRequestUserIds?: ReadonlySet<string>,
): VoiceDirectoryEntry[] {
  return participants.map((p) => ({
    userId: p.userId,
    livekitIdentity: p.livekitIdentity ?? null,
    username: p.username ?? '',
    displayName: p.displayName ?? 'User',
    avatarId: p.avatarId ?? null,
    role: normalizeVoiceRole(p.role) ?? 'LISTENER',
    seatIndex: p.seatNumber ?? null,
    isMuted: Boolean(p.isMuted),
    isOnline: Boolean(p.isOnline),
    isDisconnected: p.status === 'DISCONNECTED',
    hasRaisedHand: Boolean(pendingRequestUserIds?.has(p.userId)),
  }));
}
