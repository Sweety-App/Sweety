import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, Gift, Headphones, MessageSquare } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { ParticipantList } from '@/components/voice/ParticipantList';
import { VoiceControlBar } from '@/components/voice/VoiceControlBar';
import { VoiceRoomHeader } from '@/components/voice/VoiceRoomHeader';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { useVoiceRoom } from '@/hooks/useVoiceRoom';
import {
  InviteBackstageSheet,
  ParticipantActionSheet,
  RoomConfirmModal,
  RoomMenuSheet,
} from '@/screens/live-room/LiveRoomModals';
import { LiveRoomGiftToast } from '@/screens/live-room/LiveRoomGiftToast';
import {
  LiveRoomEndedOverlayCard,
  LiveRoomLoadingView,
  LiveRoomNoticeBanner,
  LiveRoomUnavailableView,
} from '@/screens/live-room/LiveRoomStatusStack';
import { api, getErrorMessage } from '@/services/api';
import type { VoiceDirectoryParticipant, VoiceParticipantState } from '@/services/voice/voice.types';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import { type RoomParticipant } from '@/types/api';

export default function LiveVoiceRoomScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { user, activeRoom, setActiveRoom, updateActiveRoomMute } = useSession();
  const {
    connectionState,
    roomGiftAlerts,
    dismissRoomGiftAlert,
    subscribeRoom,
    unsubscribeRoom,
    updateRoomSyncCursor,
  } = useMessaging();

  const [selectedParticipant, setSelectedParticipant] = useState<RoomParticipant | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [confirmModAction, setConfirmModAction] = useState<{
    type: 'kick' | 'ban' | 'transferHost';
    participant: RoomParticipant;
  } | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [latestCreatedInviteUrl, setLatestCreatedInviteUrl] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [roleNotice, setRoleNotice] = useState<string | null>(null);

  const prevServerRoleRef = useRef<string | null | undefined>(undefined);
  const prevPendingRequestRef = useRef<boolean>(false);
  const activeRoomRef = useRef(activeRoom);
  activeRoomRef.current = activeRoom;

  const roomQuery = useQuery({
    queryKey: ['room', id],
    queryFn: () => api.getRoom(id),
    enabled: Boolean(id),
    refetchInterval: 8000,
  });

  const participantsQuery = useQuery({
    queryKey: ['room', id, 'participants'],
    queryFn: () => api.listRoomParticipants(id),
    enabled: Boolean(id),
    refetchInterval: 8000,
  });

  useEffect(() => {
    const r = roomQuery.data?.room;
    if (!r) return;
    if (r.status === 'live' && r.myRole) {
      const existing = activeRoomRef.current;
      setActiveRoom({
        ...(existing?.id === r.id ? existing : {}),
        id: r.id,
        title: r.title,
        role: r.myRole,
        isMuted: r.myMuted,
        livekitRoomName: r.livekitRoomName ?? existing?.livekitRoomName,
      });
    } else if (
      r.status === 'ended' ||
      r.status === 'expired' ||
      (activeRoomRef.current?.id === r.id && r.myRole === null)
    ) {
      setActiveRoom(null);
    }
  }, [roomQuery.data?.room, setActiveRoom]);

  const isRoomMemberActive = Boolean(id && (roomQuery.data?.room?.myRole || activeRoom?.id === id));

  const messagesQuery = useQuery({
    queryKey: ['room', id, 'messages'],
    queryFn: () => api.listRoomMessages(id),
    enabled: isRoomMemberActive,
    refetchInterval: connectionState === 'connected' ? false : 8000,
  });

  useEffect(() => {
    if (!id || !isRoomMemberActive) return;
    subscribeRoom(id, messagesQuery.data?.syncCursor ?? null);
    return () => {
      unsubscribeRoom(id);
    };
  }, [id, isRoomMemberActive, subscribeRoom, unsubscribeRoom]);

  useEffect(() => {
    if (id && messagesQuery.data?.syncCursor) {
      updateRoomSyncCursor(id, messagesQuery.data.syncCursor);
    }
  }, [id, messagesQuery.data?.syncCursor, updateRoomSyncCursor]);

  const friendsQuery = useQuery({
    queryKey: ['friends'],
    queryFn: () => api.listFriends(),
    enabled: inviteModalOpen,
  });

  const room = roomQuery.data?.room;
  const isHost = room?.myRole === 'host' || Boolean(user && room && room.host.id === user.id);

  const directoryParticipants = useMemo<VoiceDirectoryParticipant[]>(() => {
    const speakers = participantsQuery.data?.speakers ?? room?.speakers ?? [];
    const listeners = participantsQuery.data?.listeners ?? [];
    const seen = new Set<string>();
    const combined: VoiceDirectoryParticipant[] = [];
    for (const p of [...speakers, ...listeners]) {
      if (seen.has(p.userId)) continue;
      seen.add(p.userId);
      combined.push({
        userId: p.userId,
        livekitIdentity: p.livekitIdentity,
        username: p.username,
        displayName: p.displayName,
        avatarId: p.avatarId,
        role: p.role,
        seatIndex: p.seatIndex,
        isMuted: p.isMuted,
      });
    }
    return combined;
  }, [participantsQuery.data, room?.speakers]);

  const initialVoiceCredentials = useMemo(() => {
    const current = activeRoom;
    if (current && current.id === id && current.rtcToken && current.rtcUrl && current.livekitRoomName) {
      return {
        roomId: current.id,
        livekitRoomName: current.livekitRoomName,
        rtcToken: current.rtcToken,
        rtcUrl: current.rtcUrl,
        participantId: current.participantId,
        role: current.role,
      };
    }
    return null;
  }, [activeRoom, id]);

  const refreshRoom = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['room', id] });
    void queryClient.invalidateQueries({ queryKey: ['room', id, 'participants'] });
  }, [id, queryClient]);

  const voice = useVoiceRoom({
    roomId: id,
    enabled: Boolean(room && room.status === 'live' && room.myRole),
    initialCredentials: initialVoiceCredentials,
    directoryParticipants,
    onRoomEnded: refreshRoom,
  });

  const effectiveRole = voice.myRole ?? room?.myRole ?? null;
  const canModerate = isHost || effectiveRole === 'moderator';
  const canPublishEffective =
    effectiveRole === 'host' || effectiveRole === 'moderator' || effectiveRole === 'speaker';

  const inviteLinksQuery = useQuery({
    queryKey: ['room', id, 'invite-links'],
    queryFn: () => api.listRoomInviteLinks(id),
    enabled: inviteModalOpen && canModerate,
  });

  const requestMicMutation = useMutation({
    mutationFn: async (cancel: boolean) => {
      if (cancel) await api.cancelSpeakerRequest(id);
      else await api.requestToSpeak(id);
    },
    onSuccess: refreshRoom,
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const stepDownMutation = useMutation({
    mutationFn: () => api.setParticipantRole(id, user?.id ?? '', 'listener'),
    onSuccess: refreshRoom,
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const modActionMutation = useMutation({
    mutationFn: async (action: {
      type: 'mute' | 'promoteSpeaker' | 'demote' | 'makeMod' | 'removeMod';
      targetId: string;
      isMuted?: boolean;
    }) => {
      if (action.type === 'mute') {
        return api.moderateRoom(id, {
          action: action.isMuted ? 'mute' : 'unmute',
          targetUserId: action.targetId,
        });
      }
      if (action.type === 'promoteSpeaker') {
        return api.moderateRoom(id, { action: 'promote_speaker', targetUserId: action.targetId });
      }
      if (action.type === 'demote') {
        return api.moderateRoom(id, { action: 'demote_listener', targetUserId: action.targetId });
      }
      if (action.type === 'makeMod') {
        return api.moderateRoom(id, { action: 'grant_moderator', targetUserId: action.targetId });
      }
      return api.moderateRoom(id, { action: 'revoke_moderator', targetUserId: action.targetId });
    },
    onSuccess: () => {
      setSelectedParticipant(null);
      refreshRoom();
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const inviteMutation = useMutation({
    mutationFn: (friendId: string) => api.inviteToRoom(id, friendId),
    onSuccess: () => {
      setInviteModalOpen(false);
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const createLinkMutation = useMutation({
    mutationFn: () => api.createRoomInviteLink(id, { maxUses: 10, expiresInMinutes: 1440 }),
    onSuccess: (res) => {
      setLatestCreatedInviteUrl(res.inviteUrl);
      void queryClient.invalidateQueries({ queryKey: ['room', id, 'invite-links'] });
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const revokeLinkMutation = useMutation({
    mutationFn: (invitationId: string) => api.revokeRoomInviteLink(id, invitationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['room', id, 'invite-links'] });
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const approveRequestMutation = useMutation({
    mutationFn: (requestId: string) => api.approveSpeakerRequest(id, requestId),
    onSuccess: () => {
      setSelectedParticipant(null);
      refreshRoom();
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const rejectRequestMutation = useMutation({
    mutationFn: (requestId: string) => api.rejectSpeakerRequest(id, requestId),
    onSuccess: () => {
      setSelectedParticipant(null);
      refreshRoom();
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const confirmModMutation = useMutation({
    mutationFn: async (pending: {
      type: 'kick' | 'ban' | 'transferHost';
      participant: RoomParticipant;
    }) => {
      if (pending.type === 'transferHost') {
        return api.transferHost(id, pending.participant.userId);
      }
      return api.moderateRoom(id, {
        action: pending.type === 'ban' ? 'room_ban' : 'kick',
        targetUserId: pending.participant.userId,
      });
    },
    onSuccess: () => {
      setConfirmModAction(null);
      setSelectedParticipant(null);
      refreshRoom();
    },
    onError: (err) => {
      setConfirmModAction(null);
      setActionError(getErrorMessage(err));
    },
  });

  const leaveMutation = useMutation({
    mutationFn: async (closeAll: boolean) => {
      await voice.leaveVoiceRoom();
      if (closeAll) {
        await api.closeRoom(id);
      } else {
        await api.leaveRoom(id).catch(() => { });
      }
    },
    onSuccess: () => {
      setActiveRoom(null);
      setLeaveConfirmOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      router.replace('/(tabs)/discover');
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const handleToggleVoiceMic = useCallback(async () => {
    setActionError(null);
    const micOn = await voice.toggleMicrophone();
    updateActiveRoomMute(!micOn);
    if (user?.id) {
      void api.setParticipantMute(id, user.id, !micOn).then(refreshRoom).catch(() => { });
    }
  }, [id, refreshRoom, updateActiveRoomMute, user?.id, voice]);

  const handleRequestMicPermission = useCallback(async () => {
    setActionError(null);
    if (voice.micPermission === 'blocked') {
      await Linking.openSettings().catch(() => { });
      return;
    }
    const perm = await voice.requestMicrophoneAccess();
    if (perm === 'granted' && voice.canPublishAudio && !voice.isMicrophoneEnabled) {
      const enabled = await voice.setMicrophoneEnabled(true);
      updateActiveRoomMute(!enabled);
    }
  }, [updateActiveRoomMute, voice]);

  useEffect(() => {
    if (!room || room.status === 'ended' || room.status === 'expired') {
      return;
    }
    const prevRole = prevServerRoleRef.current;
    if (prevRole !== undefined && prevRole !== room.myRole) {
      void voice.syncServerRole(room.myRole);
      if (prevRole === 'listener' && (room.myRole === 'speaker' || room.myRole === 'moderator')) {
        setRoleNotice('You were promoted to Speaker — tap Unmute to talk.');
      } else if (prevRole && prevRole !== 'listener' && room.myRole === 'listener') {
        setRoleNotice('You were moved back to the audience.');
      }
    }
    prevServerRoleRef.current = room.myRole;

    if (
      prevPendingRequestRef.current &&
      !room.hasPendingSpeakerRequest &&
      room.lastSpeakerRequestStatus === 'rejected'
    ) {
      setRoleNotice('Your request to speak was declined for now.');
    }
    prevPendingRequestRef.current = room.hasPendingSpeakerRequest;
  }, [room, voice]);

  const directoryByUserId = useMemo(() => {
    const map = new Map<string, RoomParticipant>();
    const all = [
      ...(participantsQuery.data?.speakers ?? room?.speakers ?? []),
      ...(participantsQuery.data?.listeners ?? []),
    ];
    for (const p of all) {
      map.set(p.userId, p);
    }
    return map;
  }, [participantsQuery.data, room?.speakers]);

  const voiceByIdentity = useMemo(() => {
    const map = new Map<string, VoiceParticipantState>();
    for (const vp of voice.participants) {
      map.set(vp.identity, vp);
    }
    return map;
  }, [voice.participants]);

  const stageParticipants = useMemo<VoiceParticipantState[]>(() => {
    const speakers = participantsQuery.data?.speakers ?? room?.speakers ?? [];
    if (speakers.length === 0 && voice.participants.length > 0) {
      return voice.participants.filter((p) => p.canPublish || p.role !== 'listener');
    }
    return speakers.map((sp) => {
      const live = sp.livekitIdentity ? voiceByIdentity.get(sp.livekitIdentity) : undefined;
      const isLocal = Boolean(user && sp.userId === user.id);
      return {
        identity: sp.livekitIdentity ?? sp.userId,
        userId: sp.userId,
        username: sp.username,
        displayName: sp.displayName,
        avatarId: sp.avatarId,
        role: isLocal && voice.myRole ? voice.myRole : (live?.role ?? sp.role),
        seatIndex: sp.seatIndex,
        isLocal,
        isMuted: isLocal ? !voice.isMicrophoneEnabled : (live ? live.isMuted : sp.isMuted),
        isSpeaking: live?.isSpeaking ?? sp.isSpeaking,
        canPublish: (live?.role ?? sp.role) !== 'listener',
        audioLevel: live?.audioLevel ?? 0,
        networkQuality: live?.networkQuality ?? 'unknown',
        isConnectedOnRtc: Boolean(live?.isConnectedOnRtc),
      };
    });
  }, [
    participantsQuery.data?.speakers,
    room?.speakers,
    voice.participants,
    voice.isMicrophoneEnabled,
    voice.myRole,
    voiceByIdentity,
    user,
  ]);

  const listenerParticipants = useMemo<VoiceParticipantState[]>(() => {
    const listeners = participantsQuery.data?.listeners ?? [];
    if (listeners.length > 0) {
      return listeners.map((ls) => ({
        identity: ls.livekitIdentity ?? ls.userId,
        userId: ls.userId,
        username: ls.username,
        displayName: ls.displayName,
        avatarId: ls.avatarId,
        role: ls.role,
        seatIndex: null,
        isLocal: Boolean(user && ls.userId === user.id),
        isMuted: true,
        isSpeaking: false,
        hasRaisedHand: Boolean(ls.hasPendingSpeakerRequest),
        canPublish: false,
        audioLevel: 0,
        networkQuality: 'unknown',
        isConnectedOnRtc: false,
      }));
    }
    return voice.participants.filter((p) => !p.canPublish && p.role === 'listener');
  }, [participantsQuery.data?.listeners, voice.participants, user]);

  const handleSelectVoiceParticipant = useCallback(
    (vp: VoiceParticipantState) => {
      setActionError(null);
      const resolved = vp.userId ? directoryByUserId.get(vp.userId) : undefined;
      if (resolved) {
        setSelectedParticipant(resolved);
        return;
      }
      if (vp.userId) {
        setSelectedParticipant({
          userId: vp.userId,
          username: vp.username,
          displayName: vp.displayName,
          avatarId: vp.avatarId,
          role: vp.role,
          seatIndex: vp.seatIndex,
          isMuted: vp.isMuted,
          isSpeaking: vp.isSpeaking,
          joinedAt: new Date().toISOString(),
          livekitIdentity: vp.identity,
        });
      }
    },
    [directoryByUserId],
  );

  const handleMinimize = () => {
    if (room && room.status === 'live' && effectiveRole) {
      voice.markMinimized(room.id);
      const existing = activeRoomRef.current;
      setActiveRoom({
        ...(existing?.id === room.id ? existing : {}),
        id: room.id,
        title: room.title,
        role: effectiveRole,
        isMuted: !voice.isMicrophoneEnabled,
        livekitRoomName: room.livekitRoomName ?? existing?.livekitRoomName,
      });
    }
    router.replace('/(tabs)/discover');
  };

  if (roomQuery.isPending) {
    return (
      <StudioBackdrop variant="stage">
        <StatusBar style="light" />
        <LiveRoomLoadingView onBack={() => router.back()} />
      </StudioBackdrop>
    );
  }

  if (roomQuery.isError || !room) {
    return (
      <StudioBackdrop variant="stage">
        <StatusBar style="light" />
        <LiveRoomUnavailableView
          message={
            roomQuery.error ? getErrorMessage(roomQuery.error) : 'This room could not be found.'
          }
          onDiscover={() => router.replace('/(tabs)/discover')}
          onRetry={() => void roomQuery.refetch()}
        />
      </StudioBackdrop>
    );
  }

  const roomEnded =
    room.status === 'ended' || room.status === 'expired' || voice.connectionState === 'ended';
  const headerModerators = stageParticipants.filter((p) => p.role === 'moderator');
  const recentMessages = (messagesQuery.data?.messages ?? []).slice(-3);
  const activeGiftAlert = (roomGiftAlerts[id] ?? [])[0] ?? null;

  return (
    <StudioBackdrop variant="stage">
      <StatusBar style="light" />
      <VoiceRoomHeader
        title={room.title}
        category={room.category}
        isPublic={room.isPublic}
        roomStatus={room.status}
        participantCount={room.participantCount}
        maxParticipants={room.maxParticipants}
        isHost={Boolean(isHost)}
        host={room.host}
        moderators={headerModerators}
        connectionState={roomEnded ? 'ended' : voice.connectionState}
        networkQuality={voice.localParticipant?.networkQuality}
        audioOutput={voice.audioOutput}
        onBack={handleMinimize}
        onInvite={() => setInviteModalOpen(true)}
        onOpenMenu={() => setRoomMenuOpen(true)}
        onPressHost={() => router.push({ pathname: '/users/[id]', params: { id: room.host.id } })}
        onEndOrLeave={() => setLeaveConfirmOpen(true)}
        onCycleAudioOutput={() => void voice.cycleAudioOutput()}
        onRetryConnect={() => void voice.retryConnect()}
      />

      <View style={styles.bannerStack}>
        {roomEnded ? (
          <LiveRoomEndedOverlayCard
            message={
              voice.endedReason ??
              (room.status === 'expired'
                ? 'This room expired due to inactivity. You can return to Discover.'
                : 'This room has ended. You can return to Discover.')
            }
            onReturnDiscover={() => {
              setActiveRoom(null);
              router.replace('/(tabs)/discover');
            }}
          />
        ) : room.status === 'created' ? (
          <LiveRoomNoticeBanner
            tone="info"
            message="This room is in draft state until the host activates it."
          />
        ) : null}

        {!roomEnded && voice.connectionState === 'reconnecting' ? (
          <LiveRoomNoticeBanner
            tone="warning"
            message="Network interruption detected — reconnecting your live audio session..."
          />
        ) : null}

        {!roomEnded && voice.connectionState === 'failed' ? (
          <LiveRoomNoticeBanner
            tone="danger"
            message={
              voice.lastError ?? 'Unable to connect to audio server. Check your network and retry.'
            }
            actionLabel="Retry Audio"
            onAction={() => void voice.retryConnect()}
          />
        ) : null}

        {roleNotice ? (
          <LiveRoomNoticeBanner
            tone="info"
            message={roleNotice}
            onDismiss={() => setRoleNotice(null)}
          />
        ) : null}

        {actionError || (voice.connectionState !== 'failed' && voice.lastError) ? (
          <LiveRoomNoticeBanner
            tone="danger"
            message={actionError ?? voice.lastError ?? ''}
            onDismiss={actionError ? () => setActionError(null) : undefined}
          />
        ) : null}

        <LiveRoomGiftToast
          gift={activeGiftAlert}
          onDismiss={(giftTxId) => dismissRoomGiftAlert(id, giftTxId)}
          onPressGift={() =>
            router.push({ pathname: '/room/[id]/gifts', params: { id: room.id } })
          }
        />
      </View>

      <View style={styles.mainStageWrap}>
        <ParticipantList
          stageParticipants={stageParticipants}
          listeners={listenerParticipants}
          listenersCount={room.listenersCount}
          onSelectParticipant={handleSelectVoiceParticipant}
          ListFooterComponent={
            <View style={styles.footerSections}>
              <View style={styles.utilityCard}>
                <Pressable
                  onPress={() =>
                    router.push({ pathname: '/room/[id]/participants', params: { id: room.id } })
                  }
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.audienceTrigger, pressed && styles.pressed]}
                >
                  <Headphones
                    size={15}
                    strokeWidth={iconTokens.strokeWidth}
                    color={colors.brand.accent}
                  />
                  <Text style={styles.audienceAction}>All participants</Text>
                </Pressable>

                <View style={styles.footerActionPills}>
                  <Pressable
                    onPress={() =>
                      router.push({ pathname: '/room/[id]/gifts', params: { id: room.id } })
                    }
                    disabled={roomEnded}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.footerChipBtn,
                      styles.footerGiftBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Gift size={13} color={colors.status.coins} />
                    <Text style={[styles.footerChipText, { color: '#FDE68A' }]}>
                      Gift
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: '/settings/report',
                        params: { targetType: 'room', targetId: room.id, targetLabel: room.title },
                      })
                    }
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.footerChipBtn, pressed && styles.pressed]}
                  >
                    <Flag size={13} color={colors.stage.textSecondary} />
                    <Text style={styles.footerChipText}>Report</Text>
                  </Pressable>
                </View>
              </View>

              <Pressable
                onPress={() => router.push({ pathname: '/room/[id]/chat', params: { id: room.id } })}
                accessibilityRole="button"
                accessibilityLabel="Open full room chat"
                style={({ pressed }) => [styles.chatPreviewCard, pressed && styles.pressed]}
              >
                <View style={styles.chatHeaderRow}>
                  <View style={styles.chatTitleLeft}>
                    <MessageSquare
                      size={14}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.brand.accent}
                    />
                    <Text style={styles.sectionLabel}>ROOM CHAT</Text>
                  </View>
                  <Text style={styles.inlineLinkText}>Open Chat</Text>
                </View>

                {recentMessages.length === 0 ? (
                  <Text style={styles.emptyChatText}>
                    No messages yet — open chat to break the ice.
                  </Text>
                ) : (
                  <View style={styles.previewMsgList}>
                    {recentMessages.map((msg) => (
                      <Text key={msg.id} numberOfLines={2} style={styles.previewMsgText}>
                        <Text
                          style={[
                            styles.previewSender,
                            msg.kind === 'gift' && { color: '#FDE68A' },
                          ]}
                        >
                          {msg.sender.displayName}:{' '}
                        </Text>
                        {msg.body}
                      </Text>
                    ))}
                  </View>
                )}
              </Pressable>
            </View>
          }
        />
      </View>

      <VoiceControlBar
        myRole={effectiveRole}
        canPublishAudio={!roomEnded && canPublishEffective && voice.canPublishAudio}
        isMicrophoneEnabled={voice.isMicrophoneEnabled}
        micPermission={voice.micPermission}
        hasPendingSpeakerRequest={room.hasPendingSpeakerRequest}
        pendingSpeakerRequestCount={room.pendingSpeakerRequestCount}
        isBusy={roomEnded || requestMicMutation.isPending || stepDownMutation.isPending}
        onToggleMic={() => void handleToggleVoiceMic()}
        onRequestMic={() => {
          setRoleNotice(null);
          requestMicMutation.mutate(false);
        }}
        onCancelMicRequest={() => requestMicMutation.mutate(true)}
        onRequestMicPermission={() => void handleRequestMicPermission()}
        onStepDown={() => stepDownMutation.mutate()}
        onOpenChat={() => router.push({ pathname: '/room/[id]/chat', params: { id: room.id } })}
        onOpenGifts={() => router.push({ pathname: '/room/[id]/gifts', params: { id: room.id } })}
        onOpenRequests={() =>
          router.push({ pathname: '/room/[id]/requests', params: { id: room.id } })
        }
        onOpenParticipants={() =>
          router.push({ pathname: '/room/[id]/participants', params: { id: room.id } })
        }
        onLeaveOrEnd={() => setLeaveConfirmOpen(true)}
      />

      <RoomConfirmModal
        visible={leaveConfirmOpen}
        title={isHost ? 'End this room for everyone?' : 'Leave this voice room?'}
        body={
          isHost
            ? 'Closing the room will disconnect all speakers and listeners immediately.'
            : 'You will stop receiving live audio and leave your current seat.'
        }
        confirmLabel={isHost ? 'End Room' : 'Leave Room'}
        loading={leaveMutation.isPending}
        onConfirm={() => leaveMutation.mutate(Boolean(isHost))}
        onCancel={() => setLeaveConfirmOpen(false)}
      />

      <ParticipantActionSheet
        participant={selectedParticipant}
        currentUserId={user?.id}
        isHost={Boolean(isHost)}
        canModerate={canModerate}
        roomEnded={roomEnded}
        approving={approveRequestMutation.isPending}
        rejecting={rejectRequestMutation.isPending}
        moderating={modActionMutation.isPending}
        confirmingMod={confirmModMutation.isPending}
        onClose={() => setSelectedParticipant(null)}
        onViewProfile={(targetId) => {
          setSelectedParticipant(null);
          router.push({ pathname: '/users/[id]', params: { id: targetId } });
        }}
        onSendGift={(targetId) => {
          setSelectedParticipant(null);
          router.push({
            pathname: '/room/[id]/gifts',
            params: { id: room.id, recipientId: targetId },
          });
        }}
        onApproveSpeakerRequest={(requestId) => approveRequestMutation.mutate(requestId)}
        onRejectSpeakerRequest={(requestId) => rejectRequestMutation.mutate(requestId)}
        onPromoteSpeaker={(targetId) =>
          modActionMutation.mutate({ type: 'promoteSpeaker', targetId })
        }
        onToggleRemoteMute={(targetId, nextMuted) =>
          modActionMutation.mutate({ type: 'mute', targetId, isMuted: nextMuted })
        }
        onDemoteListener={(targetId) => modActionMutation.mutate({ type: 'demote', targetId })}
        onToggleModerator={(targetId, grant) =>
          modActionMutation.mutate({
            type: grant ? 'makeMod' : 'removeMod',
            targetId,
          })
        }
        onRequestConfirmAction={(type, participantTarget) => {
          setSelectedParticipant(null);
          setConfirmModAction({ type, participant: participantTarget });
        }}
      />

      <InviteBackstageSheet
        visible={inviteModalOpen}
        canModerate={canModerate}
        roomTitle={room.title}
        latestInviteUrl={latestCreatedInviteUrl}
        invitations={inviteLinksQuery.data?.invitations ?? []}
        creatingLink={createLinkMutation.isPending}
        revokingLink={revokeLinkMutation.isPending}
        friendsPending={friendsQuery.isPending}
        friendsError={friendsQuery.isError ? getErrorMessage(friendsQuery.error) : null}
        friends={friendsQuery.data?.friends ?? []}
        invitingFriend={inviteMutation.isPending}
        onClose={() => setInviteModalOpen(false)}
        onCreateInviteLink={() => createLinkMutation.mutate()}
        onRevokeInviteLink={(invitationId) => revokeLinkMutation.mutate(invitationId)}
        onInviteFriend={(friendId) => inviteMutation.mutate(friendId)}
        onRetryFriends={() => void friendsQuery.refetch()}
      />

      <RoomMenuSheet
        visible={roomMenuOpen}
        participantCount={room.participantCount}
        pendingSpeakerRequestCount={room.pendingSpeakerRequestCount}
        canModerate={canModerate}
        roomEnded={roomEnded}
        isHost={Boolean(isHost)}
        onClose={() => setRoomMenuOpen(false)}
        onOpenInvite={() => {
          setRoomMenuOpen(false);
          setInviteModalOpen(true);
        }}
        onOpenParticipants={() => {
          setRoomMenuOpen(false);
          router.push({ pathname: '/room/[id]/participants', params: { id: room.id } });
        }}
        onOpenRequests={() => {
          setRoomMenuOpen(false);
          router.push({ pathname: '/room/[id]/requests', params: { id: room.id } });
        }}
        onOpenGifts={() => {
          setRoomMenuOpen(false);
          router.push({ pathname: '/room/[id]/gifts', params: { id: room.id } });
        }}
        onReportRoom={() => {
          setRoomMenuOpen(false);
          router.push({
            pathname: '/settings/report',
            params: { targetType: 'room', targetId: room.id, targetLabel: room.title },
          });
        }}
        onLeaveOrEnd={() => {
          setRoomMenuOpen(false);
          setLeaveConfirmOpen(true);
        }}
      />

      <RoomConfirmModal
        visible={Boolean(confirmModAction)}
        title={
          confirmModAction?.type === 'ban'
            ? `Ban @${confirmModAction.participant.username} from room?`
            : confirmModAction?.type === 'kick'
              ? `Kick @${confirmModAction.participant.username}?`
              : `Transfer host ownership to @${confirmModAction?.participant.username ?? ''}?`
        }
        body={
          confirmModAction?.type === 'ban'
            ? 'They will be removed immediately and blocked from rejoining this room.'
            : confirmModAction?.type === 'kick'
              ? 'They will be removed from this voice room immediately.'
              : 'You will become a stage speaker and they will control host permissions for this room.'
        }
        confirmLabel={
          confirmModAction?.type === 'ban'
            ? 'Ban User'
            : confirmModAction?.type === 'kick'
              ? 'Kick User'
              : 'Transfer Host'
        }
        destructive={confirmModAction?.type !== 'transferHost'}
        loading={confirmModMutation.isPending}
        onConfirm={() => {
          if (confirmModAction && !confirmModMutation.isPending) {
            confirmModMutation.mutate(confirmModAction);
          }
        }}
        onCancel={() => setConfirmModAction(null)}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  bannerStack: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    gap: 6,
  },
  mainStageWrap: {
    flex: 1,
  },
  footerSections: {
    gap: spacing.compact,
  },
  utilityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
    backgroundColor: colors.stage.elevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.stage.border,
    gap: spacing[1],
  },
  audienceTrigger: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  audienceAction: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.stage.textPrimary,
  },
  footerActionPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerChipBtn: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  footerGiftBtn: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderColor: 'rgba(245, 158, 11, 0.36)',
  },
  footerChipText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.stage.textSecondary,
  },
  chatPreviewCard: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: 8,
  },
  chatHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chatTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.stage.textSecondary,
  },
  inlineLinkText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.brand.accent,
  },
  emptyChatText: {
    ...typography.caption,
    color: colors.stage.textMuted,
  },
  previewMsgList: {
    gap: 4,
  },
  previewMsgText: {
    ...typography.caption,
    fontSize: 13,
    lineHeight: 18,
    color: colors.stage.textSecondary,
  },
  previewSender: {
    fontWeight: fontWeights.bold,
    color: colors.stage.textPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
