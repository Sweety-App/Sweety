import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Headphones, Lock, Mic, ShieldCheck } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, PrimaryButton, StateView, Toast } from '@/components/tweo';
import { getPresetRoomCover } from '@/constants/covers';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  shadows,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';
import { getRoomAvailability } from '@/types/api';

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

  const renderTopBar = (titleText: string, fallback: '/(tabs)/discover' | '/(auth)') => (
    <View style={styles.topBar}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
        accessibilityRole="button"
        accessibilityLabel="Go back"
        style={styles.backBtn}
      >
        <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
      </Pressable>
      <Text style={styles.headerTitle}>{titleText}</Text>
    </View>
  );

  if (!isHydrated) {
    return (
      <StudioBackdrop>
        {renderTopBar('Room Invitation', '/(tabs)/discover')}
        <View style={styles.padded}>
          <StateView kind="loading" rows={3} />
        </View>
      </StudioBackdrop>
    );
  }

  if (!isAuthenticated) {
    return (
      <StudioBackdrop>
        {renderTopBar('Private Room Invite', '/(auth)')}
        <View style={styles.padded}>
          <StateView
            kind="empty"
            icon={<Lock size={24} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />}
            title="Sign in to accept invitation"
            body="Sign in with your account to verify your invitation and join this voice room."
            actionLabel="Sign In"
            onAction={() => router.replace('/(auth)')}
          />
        </View>
      </StudioBackdrop>
    );
  }

  return (
    <StudioBackdrop>
      {renderTopBar('Private Room Invite', '/(tabs)/discover')}

      {inviteQuery.isPending ? (
        <View style={styles.padded}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : inviteQuery.isError ? (
        <View style={styles.padded}>
          <StateView
            kind="error"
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
        </View>
      ) : !room || !invitation ? (
        <View style={styles.padded}>
          <StateView
            kind="error"
            title="Invitation unavailable"
            body="Could not resolve room invitation details."
            actionLabel="Try Again"
            onAction={() => void inviteQuery.refetch()}
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <SoftGradientSurface
            colors={cover?.gradient ?? gradients.heroBerry.colors}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            borderRadius={radii.lg}
            style={styles.coverCard}
          >
            <View style={styles.coverPill}>
              <ShieldCheck size={14} strokeWidth={2.1} color="#A7F3D0" />
              <Text style={styles.coverEyebrow}>PRIVATE INVITATION VERIFIED</Text>
            </View>
            <Text style={styles.coverTitle}>{room.title}</Text>
            <Text style={[styles.coverMeta, tabularNums]}>
              {invitation.remainingUses} of {invitation.maxUses} invite uses remaining
            </Text>
          </SoftGradientSurface>

          {joinMutation.isError ? (
            <Toast tone="error" message={getErrorMessage(joinMutation.error)} />
          ) : null}

          <View style={styles.card}>
            <View style={styles.badgeRow}>
              <ShieldCheck size={16} strokeWidth={iconTokens.strokeWidth} color={brandColors.accent} />
              <Text style={styles.category}>{room.category.toUpperCase()} · PRIVATE</Text>
            </View>
            <Text style={styles.title}>{room.title}</Text>
            {room.description ? <Text style={styles.description}>{room.description}</Text> : null}

            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Mic size={16} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.speakerCount}/{room.maxSpeakers} speakers
                </Text>
              </View>
              <View style={styles.statItem}>
                <Headphones size={16} strokeWidth={iconTokens.strokeWidth} color={brandColors.accent} />
                <Text style={[styles.statText, tabularNums]}>
                  {room.participantCount}/{room.maxParticipants} capacity
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.hostCard}>
            <AvatarWithPresence name={room.host.displayName} avatarId={room.host.avatarId} size="md" />
            <View style={styles.hostCopy}>
              <Text style={styles.hostLabel}>HOST</Text>
              <Text style={styles.hostName}>{room.host.displayName}</Text>
              <Text style={styles.hostHandle}>@{room.host.username}</Text>
            </View>
          </View>

          <PrimaryButton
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
            gradient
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
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    gap: spacing.compact,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    ...typography.h2,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  padded: {
    padding: spacing[2],
  },
  scroll: {
    padding: spacing[2],
    gap: spacing.compact,
  },
  coverCard: {
    padding: spacing[2],
    gap: 6,
    ...shadows.elevated,
  },
  coverPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  coverEyebrow: {
    ...typography.overline,
    color: '#A7F3D0',
  },
  coverTitle: {
    ...typography.h2,
    color: stageColors.textPrimary,
    fontWeight: fontWeights.bold,
  },
  coverMeta: {
    ...typography.caption,
    color: 'rgba(255, 249, 251, 0.85)',
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    gap: spacing[1],
    ...shadows.card,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  category: {
    ...typography.overline,
    color: brandColors.accent,
  },
  title: {
    ...typography.h2,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  description: {
    ...typography.body,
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
    ...typography.caption,
    color: colors.text.secondary,
  },
  hostCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    ...shadows.card,
  },
  hostCopy: {
    flex: 1,
  },
  hostLabel: {
    ...typography.overline,
    color: colors.text.muted,
  },
  hostName: {
    ...typography.label,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  hostHandle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
});
