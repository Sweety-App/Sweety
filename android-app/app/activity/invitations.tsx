import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Mail, Sparkles, Users } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarWithPresence,
  PrimaryButton,
  SecondaryButton,
  StateView,
  Toast,
} from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';
import { type RoomInvitationItem, type SpaceInvitationItem } from '@/types/api';

type CombinedInviteEntry =
  | { kind: 'space'; item: SpaceInvitationItem }
  | { kind: 'room'; item: RoomInvitationItem };

export default function InvitationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyInvite, setBusyInvite] = useState<{
    id: string;
    kind: 'accept' | 'decline' | 'join' | 'dismiss';
  } | null>(null);

  const invitationsQuery = useQuery({
    queryKey: ['invitations'],
    queryFn: api.listInvitations,
  });

  const acceptSpaceMutation = useMutation({
    mutationFn: async (item: SpaceInvitationItem) => {
      setBusyInvite({ id: item.id, kind: 'accept' });
      const res = await api.acceptSpaceInvitation(item.id);
      const canStartRole =
        res.role === 'OWNER' || res.role === 'ADMIN' || res.role === 'MODERATOR';
      const outcome = await openSpaceVoiceSession({
        spaceId: res.spaceId || item.spaceId,
        startIfIdle: canStartRole,
        router,
        queryClient,
        setActiveRoom,
        replaceRoute: true,
      });
      return { res, outcome };
    },
    onSuccess: ({ outcome }) => {
      setBusyInvite(null);
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      if (outcome.status === 'entered') {
        setActionError(null);
      } else {
        setActionError(outcome.message);
      }
    },
    onError: (e) => {
      setBusyInvite(null);
      setActionError(getErrorMessage(e));
    },
  });

  const rejectSpaceMutation = useMutation({
    mutationFn: async (id: string) => {
      setBusyInvite({ id, kind: 'decline' });
      return api.rejectSpaceInvitation(id);
    },
    onSuccess: () => {
      setBusyInvite(null);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
    onError: (e) => {
      setBusyInvite(null);
      setActionError(getErrorMessage(e));
    },
  });

  const joinRoomMutation = useMutation({
    mutationFn: async (item: RoomInvitationItem) => {
      setBusyInvite({ id: item.id, kind: 'join' });
      return api.joinRoom(item.roomId);
    },
    onSuccess: ({ room, rtcToken, rtcUrl }) => {
      setBusyInvite(null);
      setActionError(null);
      setActiveRoom({
        id: room.id,
        title: room.title,
        role: room.myRole ?? 'listener',
        isMuted: room.myMuted,
        apiMode: 'legacy',
        livekitRoomName: room.livekitRoomName,
        rtcToken,
        rtcUrl,
      });
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
      router.replace({ pathname: '/room/[sessionId]', params: { sessionId: room.id } });
    },
    onError: (e) => {
      setBusyInvite(null);
      setActionError(getErrorMessage(e));
    },
  });

  const dismissMutation = useMutation({
    mutationFn: async (id: string) => {
      setBusyInvite({ id, kind: 'dismiss' });
      return api.dismissInvitation(id);
    },
    onSuccess: () => {
      setBusyInvite(null);
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
    onError: (e) => {
      setBusyInvite(null);
      setActionError(getErrorMessage(e));
    },
  });

  const combined = useMemo<CombinedInviteEntry[]>(() => {
    const spaces = (invitationsQuery.data?.spaceInvitations ?? []).map((item) => ({
      kind: 'space' as const,
      item,
    }));
    const rooms = (invitationsQuery.data?.invitations ?? []).map((item) => ({
      kind: 'room' as const,
      item,
    }));
    return [...spaces, ...rooms];
  }, [invitationsQuery.data?.invitations, invitationsQuery.data?.spaceInvitations]);

  const renderItem = ({ item: entry }: { item: CombinedInviteEntry }) => {
    if (entry.kind === 'space') {
      const { item } = entry;
      const isRowBusy = busyInvite?.id === item.id;
      const isAccepting = isRowBusy && busyInvite?.kind === 'accept';
      const isDeclining = isRowBusy && busyInvite?.kind === 'decline';
      return (
        <View style={styles.card}>
          <View style={styles.inviterRow}>
            <AvatarWithPresence
              name={item.inviter.displayName}
              avatarId={item.inviter.avatarId}
              size="sm"
            />
            <Text style={styles.inviterText}>
              <Text style={styles.bold}>{item.inviter.displayName}</Text> invited you to join Space as{' '}
              <Text style={styles.bold}>{item.proposedRole}</Text>
            </Text>
            <View style={styles.catBadge}>
              <Text style={styles.catBadgeText}>{item.spaceType.replace(/_/g, ' ')}</Text>
            </View>
          </View>

          <Text style={styles.roomTitle}>{item.spaceName}</Text>
          {item.message ? <Text style={styles.roomMeta}>{item.message}</Text> : null}
          <View style={styles.metaRow}>
            <Sparkles size={13} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
            <Text style={styles.roomMeta}>Permanent Tweo Space invitation</Text>
          </View>

          <View style={styles.actions}>
            <SecondaryButton
              label="Decline"
              size="sm"
              disabled={isRowBusy}
              loading={isDeclining}
              onPress={() => rejectSpaceMutation.mutate(item.id)}
              style={styles.flexBtn}
            />
            <PrimaryButton
              label="Accept & Enter"
              size="sm"
              disabled={isRowBusy}
              loading={isAccepting}
              onPress={() => acceptSpaceMutation.mutate(item)}
              style={styles.flexBtn}
            />
          </View>
        </View>
      );
    }

    const { item } = entry;
    const isEnded = item.roomStatus === 'ended';
    const isRowBusy = busyInvite?.id === item.id;
    const isJoining = isRowBusy && busyInvite?.kind === 'join';
    const isDismissing = isRowBusy && busyInvite?.kind === 'dismiss';

    return (
      <View style={styles.card}>
        <View style={styles.inviterRow}>
          <AvatarWithPresence
            name={item.inviter.displayName}
            avatarId={item.inviter.avatarId}
            size="sm"
          />
          <Text style={styles.inviterText}>
            <Text style={styles.bold}>{item.inviter.displayName}</Text> invited you to join
          </Text>
          <View style={[styles.catBadge, isEnded && styles.catBadgeEnded]}>
            <Text style={[styles.catBadgeText, isEnded && styles.catBadgeTextEnded]}>
              {isEnded ? 'ENDED' : item.roomCategory.toUpperCase()}
            </Text>
          </View>
        </View>

        <Text style={styles.roomTitle}>{item.roomTitle}</Text>
        <View style={styles.metaRow}>
          <Users size={13} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
          <Text style={styles.roomMeta}>
            {isEnded ? 'Room has ended' : `${item.participantCount} in room right now`}
          </Text>
        </View>

        <View style={styles.actions}>
          <SecondaryButton
            label="Dismiss"
            size="sm"
            disabled={isRowBusy}
            loading={isDismissing}
            onPress={() => dismissMutation.mutate(item.id)}
            style={styles.flexBtn}
          />
          <PrimaryButton
            label={isEnded ? 'Room Ended' : 'Join Room'}
            size="sm"
            disabled={isEnded || isRowBusy}
            loading={isJoining}
            onPress={() => joinRoomMutation.mutate(item)}
            style={styles.flexBtn}
          />
        </View>
      </View>
    );
  };

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(tabs)/profile')
          }
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Invitations</Text>
          <Text style={styles.headerSub}>Space & live session invites</Text>
        </View>
      </View>

      {actionError ? (
        <View style={styles.bannerWrap}>
          <Toast tone="error" message={actionError} onDismiss={() => setActionError(null)} />
        </View>
      ) : null}

      {invitationsQuery.isPending ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : invitationsQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load invitations"
            body={getErrorMessage(invitationsQuery.error)}
            actionLabel="Retry"
            onAction={() => void invitationsQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={combined}
          keyExtractor={(entry) => `${entry.kind}:${entry.item.id}`}
          renderItem={renderItem}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={combined.length === 0 ? styles.emptyGrow : styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={invitationsQuery.isRefetching}
              onRefresh={() => void invitationsQuery.refetch()}
              tintColor={brandColors.primary}
              colors={[brandColors.primary, brandColors.accent]}
              progressBackgroundColor={colors.bg.surface}
            />
          }
          ListEmptyComponent={
            <View style={styles.statePad}>
              <StateView
                kind="empty"
                icon={
                  <Mail size={26} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />
                }
                title="No invitations"
                body="When friends invite you to a permanent Party Space or live voice session, those invitations appear here."
                actionLabel="Browse Discover"
                onAction={() => router.replace('/(tabs)')}
              />
            </View>
          }
        />
      )}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.card,
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  bannerWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
  },
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  listContent: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing.compact,
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing[1],
    ...shadows.card,
  },
  inviterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  inviterText: {
    flex: 1,
    ...typography.caption,
    color: colors.text.secondary,
  },
  bold: {
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
  },
  catBadgeEnded: {
    backgroundColor: colors.bg.subtle,
  },
  catBadgeText: {
    ...typography.micro,
    color: brandColors.secondaryText,
  },
  catBadgeTextEnded: {
    color: colors.text.muted,
  },
  roomTitle: {
    ...typography.h3,
    color: colors.text.primary,
    marginTop: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  roomMeta: {
    ...typography.caption,
    color: colors.text.muted,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing[1],
    marginTop: spacing[1],
  },
  flexBtn: {
    flex: 1,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
