import React, { useState } from 'react';
import { RefreshControl, ScrollView, Share, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import {
  RoomPreviewCoverHero,
  RoomPreviewTopBar,
} from '@/screens/room-preview/RoomPreviewCoverHero';
import {
  ConfirmEndDraftModal,
  RoomPreviewFooterCta,
  RoomPreviewNotice,
} from '@/screens/room-preview/RoomPreviewFooterCta';
import { RoomPreviewPeopleSection } from '@/screens/room-preview/RoomPreviewPeopleSection';
import {
  RoomPreviewBlockedState,
  RoomPreviewErrorState,
  RoomPreviewSkeleton,
} from '@/screens/room-preview/RoomPreviewStates';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { colors, layoutTokens, spacing } from '@/theme';
import { getRoomAvailability } from '@/types/api';

export default function RoomPreviewScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '', token } = useLocalSearchParams<{ id: string; token?: string }>();
  const { user, setActiveRoom } = useSession();
  const [confirmEndDraft, setConfirmEndDraft] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const roomQuery = useQuery({
    queryKey: ['room', id, token ?? null],
    queryFn: () => api.getRoom(id, token),
    enabled: Boolean(id),
  });

  const activateMutation = useMutation({
    mutationFn: () => api.activateRoom(id),
    onSuccess: ({ room }) => {
      setActiveRoom({
        id: room.id,
        title: room.title,
        role: room.myRole ?? 'host',
        isMuted: room.myMuted,
        livekitRoomName: room.livekitRoomName,
      });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.setQueryData(['room', room.id], { room });
      void queryClient.setQueryData(['room', room.id, token ?? null], { room });
      router.replace({ pathname: '/room/[id]', params: { id: room.id } });
    },
  });

  const joinMutation = useMutation({
    mutationFn: () => api.joinRoom(id, token ? { invitationToken: token } : undefined),
    onSuccess: ({ room, rtcToken, rtcUrl, participantId, expiresAt }) => {
      setActiveRoom({
        id: room.id,
        title: room.title,
        role: room.myRole ?? 'listener',
        isMuted: room.myMuted,
        livekitRoomName: room.livekitRoomName,
        rtcToken,
        rtcUrl,
        participantId,
        tokenExpiresAt: expiresAt,
      });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.setQueryData(['room', room.id], { room });
      void queryClient.setQueryData(['room', room.id, token ?? null], { room });
      router.replace({ pathname: '/room/[id]', params: { id: room.id } });
    },
  });

  const closeMutation = useMutation({
    mutationFn: () => api.closeRoom(id),
    onSuccess: () => {
      setConfirmEndDraft(false);
      setActiveRoom(null);
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['room', id] });
      router.replace('/(tabs)/discover');
    },
  });

  const room = roomQuery.data?.room;
  const errorCode = roomQuery.error instanceof ApiError ? roomQuery.error.code : undefined;
  const isAccessDenied =
    errorCode === 'PRIVATE_ROOM_FORBIDDEN' ||
    errorCode === 'ROOM_BANNED' ||
    errorCode === 'ROOM_BLOCKED';

  const availability = room ? getRoomAvailability(room) : null;
  const isHost = Boolean(room && user && room.host.id === user.id);
  const isClosed = room?.status === 'ended' || room?.status === 'expired';
  const isDraft = room?.status === 'created';
  const alreadyParticipating = Boolean(room?.myRole);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await roomQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleShareRoom = async () => {
    if (!room) return;
    const message = room.isPublic
      ? `Join "${room.title}" hosted by ${room.host.displayName} live on Sweety.`
      : `Hosted by ${room.host.displayName}: "${room.title}" is a private Sweety voice room.`;
    await Share.share({ title: room.title, message }).catch(() => {});
  };

  return (
    <StudioBackdrop>
      <RoomPreviewTopBar
        canShare={Boolean(room && !isDraft)}
        canReport={Boolean(room && !isDraft)}
        onBack={() =>
          router.canGoBack() ? router.back() : router.replace('/(tabs)/discover')
        }
        onShare={() => void handleShareRoom()}
        onReport={() => {
          if (!room) return;
          router.push({
            pathname: '/settings/report',
            params: {
              targetType: 'room',
              targetId: room.id,
              targetLabel: room.title,
            },
          });
        }}
      />

      {roomQuery.isPending ? (
        <RoomPreviewSkeleton />
      ) : isAccessDenied ? (
        <RoomPreviewBlockedState
          variant="locked"
          title={errorCode === 'ROOM_BANNED' ? 'Access Denied' : 'Private Room'}
          body={
            errorCode === 'ROOM_BANNED'
              ? 'You were removed or banned from this voice room by the host or moderators.'
              : 'This room is private. Ask the host for a valid invitation link before viewing or joining.'
          }
          onBackToDiscover={() => router.replace('/(tabs)/discover')}
        />
      ) : roomQuery.isError ? (
        <RoomPreviewErrorState
          message={getErrorMessage(roomQuery.error)}
          onRetry={() => void roomQuery.refetch()}
        />
      ) : !room ? (
        <RoomPreviewBlockedState
          variant="unavailable"
          title="Room unavailable"
          body="This voice room may have ended or is no longer accessible."
          onBackToDiscover={() => router.replace('/(tabs)/discover')}
        />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.accent.primaryText}
              colors={[colors.accent.primary, colors.accent.secondary]}
              progressBackgroundColor={colors.bg.elevated}
            />
          }
        >
          <RoomPreviewCoverHero room={room} />

          {room.status === 'ended' ? (
            <RoomPreviewNotice tone="warning" message="This voice room has ended." />
          ) : room.status === 'expired' ? (
            <RoomPreviewNotice tone="warning" message="This room expired due to inactivity." />
          ) : isDraft ? (
            <RoomPreviewNotice
              tone="info"
              message={
                isHost
                  ? 'Draft mode — Activate when you are ready for participants to join.'
                  : 'Draft mode — Waiting for the host to start the live room.'
              }
            />
          ) : room.isBannedFromRoom ? (
            <RoomPreviewNotice
              tone="danger"
              message="Access denied: you were removed from this room."
            />
          ) : alreadyParticipating ? (
            <RoomPreviewNotice
              tone="info"
              message={`Already participating as ${room.myRole}. Tap below to re-enter.`}
            />
          ) : availability?.isRoomFull ? (
            <RoomPreviewNotice
              tone="warning"
              message={`Room full (${room.participantCount}/${room.maxParticipants} capacity).`}
            />
          ) : null}

          {activateMutation.isError ? (
            <RoomPreviewNotice
              tone="danger"
              message={getErrorMessage(activateMutation.error)}
            />
          ) : null}
          {joinMutation.isError ? (
            <RoomPreviewNotice tone="danger" message={getErrorMessage(joinMutation.error)} />
          ) : null}
          {closeMutation.isError ? (
            <RoomPreviewNotice tone="danger" message={getErrorMessage(closeMutation.error)} />
          ) : null}

          <RoomPreviewPeopleSection
            room={room}
            isDraft={isDraft}
            onOpenUserProfile={(userId) =>
              router.push({ pathname: '/users/[id]', params: { id: userId } })
            }
          />

          <RoomPreviewFooterCta
            isHost={isHost}
            isDraft={isDraft}
            isClosed={isClosed}
            isBannedFromRoom={room.isBannedFromRoom}
            isRoomFull={Boolean(availability?.isRoomFull)}
            alreadyParticipating={alreadyParticipating}
            isPublic={room.isPublic}
            roomStatus={room.status}
            activating={activateMutation.isPending}
            joining={joinMutation.isPending}
            closing={closeMutation.isPending}
            onActivate={() => activateMutation.mutate()}
            onRequestEndDraft={() => setConfirmEndDraft(true)}
            onJoin={() => joinMutation.mutate()}
          />
        </ScrollView>
      )}

      <ConfirmEndDraftModal
        visible={confirmEndDraft}
        loading={closeMutation.isPending}
        onCancel={() => setConfirmEndDraft(false)}
        onConfirm={() => closeMutation.mutate()}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing[6],
    gap: spacing.compact,
  },
});
