import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getActiveSharedVoiceService } from '@/services/voice/VoiceSessionManager';
import type { ActiveSpeakerState, VoiceRoomSnapshot } from '@/services/voice/voice.types';

const SPEAKER_THROTTLE_MS = 120;

/**
 * Isolated active-speaker subscription hook so rapid speaking-level transitions
 * do not force full-screen re-renders when only stage indicators need updates.
 */
export function useActiveSpeakers() {
  const [speakers, setSpeakers] = useState<ActiveSpeakerState[]>(() => {
    const svc = getActiveSharedVoiceService();
    return svc?.getSnapshot().activeSpeakers ?? [];
  });

  const lastKeyRef = useRef<string>('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<ActiveSpeakerState[] | null>(null);

  useEffect(() => {
    const svc = getActiveSharedVoiceService();
    if (!svc) return;

    const flush = (nextList: ActiveSpeakerState[]) => {
      const nextKey = nextList
        .map((s) => `${s.participantId}:${s.isSpeaking ? 1 : 0}`)
        .join('|');
      if (nextKey === lastKeyRef.current) return;
      lastKeyRef.current = nextKey;
      setSpeakers(nextList);
    };

    const unsub = svc.subscribe((snap: VoiceRoomSnapshot) => {
      pendingRef.current = snap.activeSpeakers;
      if (snap.activeSpeakers.length === 0) {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        flush([]);
        return;
      }
      if (!timerRef.current) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          if (pendingRef.current) {
            flush(pendingRef.current);
          }
        }, SPEAKER_THROTTLE_MS);
      }
    });

    return () => {
      unsub();
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const speakingIdentitySet = useMemo(
    () => new Set(speakers.filter((s) => s.isSpeaking).map((s) => s.participantId)),
    [speakers],
  );

  const isParticipantSpeaking = useCallback(
    (identity?: string | null) => Boolean(identity && speakingIdentitySet.has(identity)),
    [speakingIdentitySet],
  );

  return {
    activeSpeakers: speakers,
    activeSpeakerIdentities: speakers.map((s) => s.participantId),
    isParticipantSpeaking,
  };
}
