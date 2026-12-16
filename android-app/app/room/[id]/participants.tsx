import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, RefreshCw, Users, WifiOff } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { ParticipantActionModal } from '@/screens/room-participants/ParticipantActionModal';
import { ParticipantDirectoryRow } from '@/screens/room-participants/ParticipantDirectoryRow';
import {
  type ParticipantFilterTab,
  ParticipantsHeaderFilter,
} from '@/screens/room-participants/ParticipantsHeaderFilter';
import { api, getErrorMessage } from '@/services/api';
import { colors, fontWeights, iconTokens, layoutTokens, motion, radii, spacing, typography } from '@/theme';
import type { RoomParticipant } from '@/types/api';

export default function RoomParticipantsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();

  const [tab, setTab] = useState<ParticipantFilterTab>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<RoomParticipant | null>(null);
  const [confirmAction, setConfirmAction] = useState<'kick' | 'ban' | 'block' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const participantsQuery = useQuery({
    queryKey: ['room', id, 'participants'],
    queryFn: () => api.listRoomParticipants(id),
    enabled: Boolean(id),
    refetchInterval: 6000,
  });

  const speakers = participantsQuery.data?.speakers ?? [];
  const listeners = participantsQuery.data?.listeners ?? [];
  const myRole = participantsQuery.data?.myRole ?? null;

  const listData = useMemo(() => {
    const base =
      tab === 'speakers' ? speakers : tab === 'listeners' ? listeners : [...speakers, ...listeners];
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (p) => p.displayName.toLowerCase().includes(q) || p.username.toLowerCase().includes(q),
    );
  }, [listeners, search, speakers, tab]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['room', id] });
    void queryClient.invalidateQueries({ queryKey: ['room', id, 'participants'] });
    void queryClient.invalidateQueries({ queryKey: ['room', id, 'requests'] });
  };

  const approveRequestMutation = useMutation({
    mutationFn: (requestId: string) => api.approveSpeakerRequest(id, requestId),
    onSuccess: () => {
      setSelected(null);
      invalidateAll();
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const rejectRequestMutation = useMutation({
    mutationFn: (requestId: string) => api.rejectSpeakerRequest(id, requestId),
    onSuccess: () => {
      setSelected(null);
      invalidateAll();
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const roleMutation = useMutation({
    mutationFn: ({
      targetId,
      role,
    }: {
      targetId: string;
      role: 'moderator' | 'speaker' | 'listener';
    }) => api.setParticipantRole(id, targetId, role),
    onSuccess: () => {
      setSelected(null);
      invalidateAll();
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const muteMutation = useMutation({
    mutationFn: ({ targetId, isMuted }: { targetId: string; isMuted: boolean }) =>
      api.setParticipantMute(id, targetId, isMuted),
    onSuccess: () => {
      setSelected(null);
      invalidateAll();
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (!selected || !confirmAction) return;
      if (confirmAction === 'kick') await api.kickParticipant(id, selected.userId);
      else if (confirmAction === 'ban') await api.banParticipant(id, selected.userId);
      else await api.blockUser(selected.userId);
    },
    onSuccess: () => {
      setConfirmAction(null);
      setSelected(null);
      invalidateAll();
    },
    onError: (e) => {
      setConfirmAction(null);
      setActionError(getErrorMessage(e));
    },
  });

  return (
    <StudioBackdrop>
      <ParticipantsHeaderFilter
        totalCount={speakers.length + listeners.length}
        speakersCount={speakers.length}
        listenersCount={listeners.length}
        activeTab={tab}
        searchQuery={search}
        onChangeTab={setTab}
        onChangeSearch={setSearch}
        onClearSearch={() => setSearch('')}
        onBack={() =>
          router.canGoBack()
            ? router.back()
            : router.replace({ pathname: '/room/[id]', params: { id } })
        }
      />

      {actionError ? (
        <View style={styles.errorBanner}>
          <AlertCircle size={15} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
          <Text style={styles.errorBannerText}>{actionError}</Text>
        </View>
      ) : null}

      {participantsQuery.isPending ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.accent.primaryText} />
          <Text style={styles.loadingHint}>Loading stage & audience...</Text>
        </View>
      ) : participantsQuery.isError ? (
        <View style={styles.stateWrap}>
          <View style={styles.errorCard}>
            <WifiOff size={24} color={colors.status.danger} />
            <Text style={styles.stateTitle}>Could not load participants</Text>
            <Text style={styles.stateBody}>{getErrorMessage(participantsQuery.error)}</Text>
            <Pressable
              onPress={() => void participantsQuery.refetch()}
              accessibilityRole="button"
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <RefreshCw size={15} color={colors.text.primary} />
              <Text style={styles.retryBtnText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <FlatList
          data={listData}
          keyExtractor={(item) => item.userId}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.listContent,
            listData.length === 0 && styles.emptyGrow,
          ]}
          renderItem={({ item }) => (
            <ParticipantDirectoryRow
              item={item}
              isSelf={item.userId === user?.id}
              onPress={() => {
                setActionError(null);
                setSelected(item);
              }}
            />
          )}
          refreshControl={
            <RefreshControl
              refreshing={participantsQuery.isRefetching}
              onRefresh={invalidateAll}
              tintColor={colors.accent.primaryText}
              colors={[colors.accent.primary, colors.accent.secondary]}
              progressBackgroundColor={colors.bg.elevated}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <View style={styles.emptyOrb}>
                <Users size={24} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
              </View>
              <Text style={styles.stateTitle}>No participants found</Text>
              <Text style={styles.stateBody}>
                {search.trim()
                  ? 'No member matched your filter query.'
                  : 'No members in this group yet.'}
              </Text>
              {search.trim() ? (
                <Pressable
                  onPress={() => setSearch('')}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.clearFilterBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.clearFilterText}>Clear Filter</Text>
                </Pressable>
              ) : null}
            </View>
          }
        />
      )}

      <ParticipantActionModal
        selected={selected}
        confirmAction={confirmAction}
        currentUserId={user?.id}
        myRole={myRole}
        approving={approveRequestMutation.isPending}
        rejecting={rejectRequestMutation.isPending}
        updatingRole={roleMutation.isPending}
        updatingMute={muteMutation.isPending}
        confirmingAction={confirmMutation.isPending}
        onCloseSheet={() => setSelected(null)}
        onViewProfile={(uid) => {
          setSelected(null);
          router.push({ pathname: '/users/[id]', params: { id: uid } });
        }}
        onSendGift={(uid) => {
          setSelected(null);
          router.push({
            pathname: '/room/[id]/gifts',
            params: { id, recipientId: uid },
          });
        }}
        onReportUser={(target) => {
          setSelected(null);
          router.push({
            pathname: '/settings/report',
            params: {
              targetType: 'user',
              targetId: target.userId,
              targetLabel: `@${target.username}`,
            },
          });
        }}
        onRequestConfirm={(action) => setConfirmAction(action)}
        onApproveSpeakerRequest={(requestId) => approveRequestMutation.mutate(requestId)}
        onRejectSpeakerRequest={(requestId) => rejectRequestMutation.mutate(requestId)}
        onPromoteSpeaker={(targetId) => roleMutation.mutate({ targetId, role: 'speaker' })}
        onToggleMute={(targetId, isMuted) => muteMutation.mutate({ targetId, isMuted })}
        onDemoteListener={(targetId) => roleMutation.mutate({ targetId, role: 'listener' })}
        onToggleModerator={(targetId, nextRole) => roleMutation.mutate({ targetId, role: nextRole })}
        onConfirmAction={() => confirmMutation.mutate()}
        onCancelConfirm={() => setConfirmAction(null)}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  errorBanner: {
    marginHorizontal: layoutTokens.mobile.screenGutter,
    marginBottom: spacing[1],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 9,
  },
  errorBannerText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.compact,
  },
  loadingHint: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing[6],
    gap: spacing[1],
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  stateWrap: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[3],
  },
  errorCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  emptyOrb: {
    width: 56,
    height: 56,
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  stateBody: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  clearFilterBtn: {
    minHeight: 42,
    paddingHorizontal: spacing[2],
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    justifyContent: 'center',
  },
  clearFilterText: {
    ...typography.label,
    color: colors.text.primary,
  },
  retryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
  },
  retryBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
