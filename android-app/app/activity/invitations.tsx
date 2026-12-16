import React, { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { type RoomInvitationItem } from '@/types/api';
import { api, getErrorMessage } from '@/services/api';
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

export default function InvitationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();
  const [actionError, setActionError] = useState<string | null>(null);

  const invitationsQuery = useQuery({
    queryKey: ['invitations'],
    queryFn: api.listInvitations,
  });

  const joinMutation = useMutation({
    mutationFn: (roomId: string) => api.joinRoom(roomId),
    onSuccess: ({ room }) => {
      setActiveRoom({
        id: room.id,
        title: room.title,
        role: room.myRole ?? 'listener',
        isMuted: room.myMuted,
      });
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
      router.replace({ pathname: '/room/[id]', params: { id: room.id } });
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const dismissMutation = useMutation({
    mutationFn: (id: string) => api.dismissInvitation(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['invitations'] });
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const invitations = invitationsQuery.data?.invitations ?? [];

  const renderItem = ({ item }: { item: RoomInvitationItem }) => {
    const isEnded = item.roomStatus === 'ended';
    return (
      <View style={styles.card}>
        <View style={styles.inviterRow}>
          <Avatar name={item.inviter.displayName} avatarId={item.inviter.avatarId} size={32} />
          <Text style={styles.inviterText}>
            <Text style={styles.bold}>{item.inviter.displayName}</Text> invited you to join
          </Text>
        </View>
        <Text style={styles.roomTitle}>{item.roomTitle}</Text>
        <Text style={styles.roomMeta}>
          {item.roomCategory.toUpperCase()} ·{' '}
          {isEnded ? 'Ended' : `${item.participantCount} in room`}
        </Text>
        <View style={styles.actions}>
          <AppButton
            label="Dismiss"
            variant="secondary"
            size="sm"
            loading={dismissMutation.isPending}
            onPress={() => dismissMutation.mutate(item.id)}
            style={styles.flexBtn}
          />
          <AppButton
            label={isEnded ? 'Room Ended' : 'Join Room'}
            variant="primary"
            size="sm"
            disabled={isEnded}
            loading={joinMutation.isPending}
            onPress={() => joinMutation.mutate(item.roomId)}
            style={styles.flexBtn}
          />
        </View>
      </View>
    );
  };

  return (
    <ScreenShell>
      <ScreenHeader title="Room Invitations" fallbackRoute="/(tabs)/activity" />

      {actionError ? (
        <View style={styles.bannerWrap}>
          <StatusBanner tone="danger" message={actionError} />
        </View>
      ) : null}

      {invitationsQuery.isPending ? (
        <LoadingState rows={4} />
      ) : invitationsQuery.isError ? (
        <ErrorState
          title="Could not load invitations"
          message={getErrorMessage(invitationsQuery.error)}
          onRetry={() => void invitationsQuery.refetch()}
        />
      ) : (
        <FlatList
          data={invitations}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={invitations.length === 0 ? styles.emptyGrow : styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={invitationsQuery.isRefetching}
              onRefresh={() => void invitationsQuery.refetch()}
              tintColor={colors.accent.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon={
                <Mail size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
              }
              title="No room invitations"
              body="When friends invite you into an active voice room, those invitations appear here."
              actionLabel="Browse Live Rooms"
              onAction={() => router.replace('/(tabs)/discover')}
            />
          }
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  bannerWrap: {
    padding: spacing[2],
    paddingBottom: 0,
  },
  listContent: {
    padding: spacing[2],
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
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[1],
  },
  inviterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  inviterText: {
    flex: 1,
    fontSize: typography.caption.fontSize,
    color: colors.text.secondary,
  },
  bold: {
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  roomTitle: {
    fontSize: typography.h3.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  roomMeta: {
    fontSize: typography.caption.fontSize,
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
});
