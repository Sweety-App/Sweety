import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Headphones, Lock, Mic, ShieldCheck } from 'lucide-react-native';
import { getPresetRoomCover } from '@/constants/covers';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { getRoomAvailability } from '@/types/api';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  Avatar,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function ResolveRoomInvitationScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { token = '' } = useLocalSearchParams<{ token: string }>();
  const { isAuthenticated, isHydrated, setActiveRoom } = useSession();

  const inviteQuery = useQuery({
    queryKey: ['room-invitation-resolve', token],
    queryFn: () => api.resolveRoomInvitation(token),
    enabled: Boolean(token) && isHydrated && isAuthenticated,
    retry: false,
  });

  const joinMutation = useMutation({
    mutationFn: (roomId: string) => api.joinRoom(roomId, { invitationToken: token }),
    onSuccess: ({ room, rtcToken, rtcUrl }) => {
      setActiveRoom({
        id: room.id,
        title: room.title,
        role: room.myRole ?? 'listener',
        isMuted: room.myMuted,
        livekitRoomName: room.livekitRoomName,
        rtcToken,
        rtcUrl,
      });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.setQueryData(['room', room.id], { room });
      router.replace({ pathname: '/room/[id]', params: { id: room.id } });
    },
  });

  const data = inviteQuery.data;
  const room = data?.room;
  const invitation = data?.invitation;
  const availability = room ? getRoomAvailability(room) : null;
  const cover = room ? getPresetRoomCover(room.coverImageId) : null;
  const errorCode = inviteQuery.error instanceof ApiError ? inviteQuery.error.code : undefined;

  if (!isHydrated) {
    return (
      <ScreenShell>
        <ScreenHeader title="Room Invitation" fallbackRoute="/(tabs)/discover" />
        <LoadingState rows={3} />
      </ScreenShell>
    );
  }

  if (!isAuthenticated) {
    return (
      <ScreenShell>
        <ScreenHeader title="Private Room Invite" fallbackRoute="/(auth)/welcome" />
        <EmptyState
          icon={<Lock size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />}
          title="Sign in to accept invitation"
          body="Sign in with your phone number to verify your invitation and join this voice room."
          actionLabel="Sign In"
          onAction={() => router.replace('/(auth)/phone-login')}
        />
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Private Room Invite" fallbackRoute="/(tabs)/discover" />

      {inviteQuery.isPending ? (
        <LoadingState rows={4} />
      ) : inviteQuery.isError ? (
        <EmptyState
          icon={<Lock size={24} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />}
          title={
            errorCode === 'INVITATION_REVOKED'
              ? 'Invitation Revoked'
              : errorCode === 'INVITATION_EXPIRED'
                ? 'Invitation Expired'
                : errorCode === 'INVITATION_EXHAUSTED'
                  ? 'Invitation Limit Reached'
                  : errorCode === 'ROOM_BANNED'
                    ? 'Access Denied'
                    : errorCode === 'ROOM_ENDED' || errorCode === 'ROOM_EXPIRED'
                      ? 'Room Unavailable'
                      : 'Invalid Invitation'
          }
          body={getErrorMessage(inviteQuery.error)}
          actionLabel="Back to Discover"
          onAction={() => router.replace('/(tabs)/discover')}
        />
      ) : !room || !invitation ? (
        <ErrorState
          title="Invitation unavailable"
          message="Could not resolve room invitation details."
          onRetry={() => void inviteQuery.refetch()}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          {cover ? (
            <View style={[styles.coverCard, { backgroundColor: cover.bgColor }]}>
              <Text style={[styles.coverEyebrow, { color: cover.accentColor }]}>
                PRIVATE INVITATION VERIFIED
              </Text>
              <Text style={[styles.coverTitle, { color: cover.textColor }]}>{room.title}</Text>
            </View>
          ) : (
            <StatusBanner
              tone="info"
              message={`Verified invitation · ${invitation.remainingUses} of ${invitation.maxUses} uses remaining.`}
            />
          )}

          {joinMutation.isError ? (
            <StatusBanner tone="danger" message={getErrorMessage(joinMutation.error)} />
          ) : null}

          <View style={styles.card}>
            <View style={styles.badgeRow}>
              <ShieldCheck size={16} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
              <Text style={styles.category}>{room.category.toUpperCase()} · PRIVATE</Text>
            </View>
            <Text style={styles.title}>{room.title}</Text>
            {room.description ? <Text style={styles.description}>{room.description}</Text> : null}

            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Mic size={16} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
                <Text style={styles.statText}>
                  {room.speakerCount}/{room.maxSpeakers} speakers
                </Text>
              </View>
              <View style={styles.statItem}>
                <Headphones
                  size={16}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.secondary}
                />
                <Text style={styles.statText}>
                  {room.participantCount}/{room.maxParticipants} capacity
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.hostCard}>
            <Avatar name={room.host.displayName} avatarId={room.host.avatarId} size={44} />
            <View style={styles.hostCopy}>
              <Text style={styles.hostLabel}>HOST</Text>
              <Text style={styles.hostName}>{room.host.displayName}</Text>
              <Text style={styles.hostHandle}>@{room.host.username}</Text>
            </View>
          </View>

          <AppButton
            label={
              room.status !== 'live'
                ? room.status === 'created'
                  ? 'Waiting for Host to Start'
                  : 'Room Unavailable'
                : availability?.isRoomFull && !room.myRole
                  ? 'Room Full'
                  : room.myRole
                    ? 'Enter Private Room'
                    : 'Accept & Join Room'
            }
            size="lg"
            disabled={
              room.status !== 'live' ||
              room.isBannedFromRoom ||
              (Boolean(availability?.isRoomFull) && !room.myRole) ||
              joinMutation.isPending
            }
            loading={joinMutation.isPending}
            onPress={() => joinMutation.mutate(room.id)}
          />
        </ScrollView>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
  },
  coverCard: {
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: 4,
  },
  coverEyebrow: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    letterSpacing: typography.overline.letterSpacing,
  },
  coverTitle: {
    fontSize: typography.h3.fontSize,
    fontWeight: fontWeights.bold,
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[1],
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  category: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.status.live,
  },
  title: {
    fontSize: typography.h2.fontSize,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  description: {
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
  },
  statsRow: {
    flexDirection: 'row',
    gap: spacing[2],
    marginTop: spacing.xs,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statText: {
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
  hostCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  hostCopy: {
    flex: 1,
  },
  hostLabel: {
    fontSize: typography.overline.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.muted,
  },
  hostName: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  hostHandle: {
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
});
