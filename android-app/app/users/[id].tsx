import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  Check,
  Clock,
  Flag,
  Gift,
  Heart,
  MessageSquare,
  MoreVertical,
  Radio,
  ShieldBan,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarWithPresence,
  BottomSheet,
  ConfirmSheet,
  PrimaryButton,
  SecondaryButton,
  StateView,
  Toast,
} from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { joinAndEnterLiveSession } from '@/services/directJoin';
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
  tabularNums,
  typography,
} from '@/theme';

export default function UserProfileScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { activeRoom, setActiveRoom } = useSession();

  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'block' | 'unblock' | 'unfriend' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const profileQuery = useQuery({
    queryKey: ['users', id],
    queryFn: () => api.getUserProfile(id),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['users', id] });
    void queryClient.invalidateQueries({ queryKey: ['friends'] });
    void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
    void queryClient.invalidateQueries({ queryKey: ['search', 'users'] });
    void queryClient.invalidateQueries({ queryKey: ['blocks'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const addFriendMutation = useMutation({
    mutationFn: () => api.sendFriendRequest(id),
    onSuccess: (res) => {
      setActionError(null);
      setActionSuccess(
        res.crossedRequestAccepted
          ? 'Friend request accepted — you are now friends!'
          : 'Friend request sent.',
      );
      invalidate();
    },
    onError: (e) => {
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const acceptMutation = useMutation({
    mutationFn: (requestId: string) => api.acceptFriendRequest(requestId),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Friend request accepted.');
      invalidate();
    },
    onError: (e) => {
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (requestId: string) => api.rejectFriendRequest(requestId),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Friend request rejected.');
      invalidate();
    },
    onError: (e) => {
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (requestId: string) => api.cancelFriendRequest(requestId),
    onSuccess: () => {
      setActionError(null);
      setActionSuccess('Friend request cancelled.');
      invalidate();
    },
    onError: (e) => {
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const dmMutation = useMutation({
    mutationFn: () => api.openDmThread(id),
    onSuccess: ({ thread }) => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      router.push({ pathname: '/dm/[threadId]', params: { threadId: thread.id } });
    },
    onError: (e) => {
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const inviteMutation = useMutation({
    mutationFn: () => api.inviteToRoom(activeRoom?.id ?? '', id),
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const followMutation = useMutation({
    mutationFn: async (currentlyFollowing: boolean) => {
      if (currentlyFollowing) await api.unfollowUser(id);
      else await api.followUser(id);
      return !currentlyFollowing;
    },
    onSuccess: (nowFollowing) => {
      setActionError(null);
      setActionSuccess(nowFollowing ? 'Following user.' : 'Unfollowed user.');
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (confirmKind === 'block') await api.blockUser(id);
      else if (confirmKind === 'unblock') await api.unblockUser(id);
      else if (confirmKind === 'unfriend') await api.removeFriend(id);
    },
    onSuccess: () => {
      const doneKind = confirmKind;
      setConfirmKind(null);
      setActionError(null);
      setActionSuccess(
        doneKind === 'block'
          ? 'User blocked.'
          : doneKind === 'unblock'
            ? 'User unblocked.'
            : 'Removed from friends.',
      );
      invalidate();
    },
    onError: (e) => {
      setConfirmKind(null);
      setActionSuccess(null);
      setActionError(getErrorMessage(e));
    },
  });

  const profile = profileQuery.data;
  const anyFriendshipMutationPending =
    addFriendMutation.isPending ||
    acceptMutation.isPending ||
    rejectMutation.isPending ||
    cancelMutation.isPending ||
    confirmMutation.isPending;

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <Pressable
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(tabs)')
          }
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>

        <Text numberOfLines={1} style={styles.headerTitle}>
          {profile ? `@${profile.username}` : 'Profile'}
        </Text>

        {profile && profile.relationship !== 'self' ? (
          <Pressable
            onPress={() => setMoreOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="More member options"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <MoreVertical
              size={20}
              strokeWidth={iconTokens.strokeWidth}
              color={colors.text.primary}
            />
          </Pressable>
        ) : (
          <View style={styles.iconSpacer} />
        )}
      </View>

      {profileQuery.isPending ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={3} />
        </View>
      ) : profileQuery.isError ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Profile unavailable"
            body={getErrorMessage(profileQuery.error)}
            actionLabel="Retry"
            onAction={() => void profileQuery.refetch()}
          />
        </View>
      ) : !profile ? (
        <View style={styles.statePad}>
          <StateView
            kind="empty"
            icon={<Users size={26} strokeWidth={iconTokens.strokeWidth} color={brandColors.primary} />}
            title="User not found"
            body="This account does not exist or is unavailable."
          />
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
          {actionError ? (
            <Toast tone="error" message={actionError} onDismiss={() => setActionError(null)} />
          ) : null}
          {actionSuccess ? (
            <Toast tone="success" message={actionSuccess} onDismiss={() => setActionSuccess(null)} />
          ) : null}
          {inviteMutation.isSuccess ? (
            <Toast tone="success" message="Room invitation sent." />
          ) : null}

          <View style={styles.identitySection}>
            <AvatarWithPresence
              name={profile.displayName}
              avatarId={profile.avatarId}
              size="xl"
              online={profile.isOnline}
              ringColor={profile.isOnline ? colors.status.live : brandColors.secondaryBorder}
            />
            <Text style={styles.displayName}>{profile.displayName}</Text>
            <Text style={styles.username}>@{profile.username}</Text>
            {profile.publicProfileId ? (
              <Text style={styles.publicIdText}>ID: {profile.publicProfileId}</Text>
            ) : null}

            {profile.relationship === 'blocked' ? (
              <Toast
                tone="warning"
                message={
                  profile.blockedByViewer === false
                    ? 'You cannot message or connect with this user due to privacy settings.'
                    : 'You have blocked this user. Unblock them to reconnect or message.'
                }
                style={styles.blockedToast}
              />
            ) : null}

            {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

            <Text style={[styles.statsLine, tabularNums]}>
              {profile.friendCount} {profile.friendCount === 1 ? 'Friend' : 'Friends'}
              {' · '}
              {profile.followersCount ?? 0} Followers
              {' · '}
              {profile.followingCount ?? 0} Following
              {profile.isOnline ? ' · Online now' : ''}
            </Text>

            {profile.closeFriend && profile.closeFriend.score > 0 ? (
              <Pressable
                onPress={() => router.push('/close-friends')}
                style={[
                  styles.closeFriendBadge,
                  { borderColor: profile.closeFriend.badgeColor || '#EC4899' },
                ]}
              >
                <Heart size={12} color={profile.closeFriend.badgeColor || '#EC4899'} />
                <Text
                  style={[
                    styles.closeFriendText,
                    { color: profile.closeFriend.badgeColor || '#EC4899' },
                  ]}
                >
                  {profile.closeFriend.levelName} · {profile.closeFriend.score} pts
                </Text>
              </Pressable>
            ) : null}

            {profile.relationship === 'friends' ? (
              <View style={styles.statusChipLive}>
                <UserCheck size={13} color={colors.status.success} />
                <Text style={styles.statusChipLiveText}>Friends</Text>
              </View>
            ) : profile.relationship === 'outgoing_pending' ? (
              <View style={styles.statusChipPending}>
                <Clock size={13} color={brandColors.secondaryText} />
                <Text style={styles.statusChipPendingText}>Request Sent</Text>
              </View>
            ) : profile.relationship === 'incoming_pending' ? (
              <View style={styles.statusChipPending}>
                <UserPlus size={13} color={brandColors.secondaryText} />
                <Text style={styles.statusChipPendingText}>Sent you a friend request</Text>
              </View>
            ) : null}
          </View>

          {profile.relationship === 'self' ? (
            <SecondaryButton
              label="Edit Profile"
              size="lg"
              onPress={() => router.push('/profile/edit')}
            />
          ) : profile.relationship === 'blocked' ? (
            profile.blockedByViewer !== false ? (
              <SecondaryButton
                label="Unblock User"
                size="lg"
                onPress={() => setConfirmKind('unblock')}
              />
            ) : null
          ) : (
            <View style={styles.actionStack}>
              {profile.relationship === 'incoming_pending' && profile.friendRequestId ? (
                <View style={styles.primaryPair}>
                  <PrimaryButton
                    label="Accept"
                    size="md"
                    disabled={anyFriendshipMutationPending}
                    loading={acceptMutation.isPending}
                    icon={
                      <Check
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={brandColors.onPrimary}
                      />
                    }
                    onPress={() => acceptMutation.mutate(profile.friendRequestId!)}
                    style={styles.flexBtn}
                  />
                  <SecondaryButton
                    label="Reject"
                    size="md"
                    disabled={anyFriendshipMutationPending}
                    loading={rejectMutation.isPending}
                    icon={
                      <X
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={brandColors.secondaryText}
                      />
                    }
                    onPress={() => rejectMutation.mutate(profile.friendRequestId!)}
                    style={styles.flexBtn}
                  />
                </View>
              ) : null}

              <View style={styles.primaryPair}>
                {profile.relationship === 'none' ? (
                  <PrimaryButton
                    label="Add Friend"
                    size="md"
                    disabled={anyFriendshipMutationPending}
                    loading={addFriendMutation.isPending}
                    icon={
                      <UserPlus
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={brandColors.onPrimary}
                      />
                    }
                    onPress={() => addFriendMutation.mutate()}
                    style={styles.flexBtn}
                  />
                ) : profile.relationship === 'outgoing_pending' ? (
                  profile.friendRequestId ? (
                    <SecondaryButton
                      label="Cancel Request"
                      size="md"
                      disabled={anyFriendshipMutationPending}
                      loading={cancelMutation.isPending}
                      icon={
                        <X
                          size={16}
                          strokeWidth={iconTokens.strokeWidth}
                          color={brandColors.secondaryText}
                        />
                      }
                      onPress={() => cancelMutation.mutate(profile.friendRequestId!)}
                      style={styles.flexBtn}
                    />
                  ) : (
                    <SecondaryButton
                      label="Request Sent"
                      size="md"
                      disabled
                      onPress={() => { }}
                      style={styles.flexBtn}
                    />
                  )
                ) : profile.relationship === 'incoming_pending' && !profile.friendRequestId ? (
                  <PrimaryButton
                    label="Respond to Request"
                    size="md"
                    onPress={() => router.push('/friends/requests')}
                    style={styles.flexBtn}
                  />
                ) : profile.relationship === 'friends' ? (
                  <SecondaryButton
                    label="Remove Friend"
                    size="md"
                    disabled={anyFriendshipMutationPending}
                    icon={
                      <UserMinus
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={brandColors.secondaryText}
                      />
                    }
                    onPress={() => setConfirmKind('unfriend')}
                    style={styles.flexBtn}
                  />
                ) : null}

                {profile.relationship === 'friends' ? (
                  <PrimaryButton
                    label="Message"
                    size="md"
                    disabled={!profile.canMessage || dmMutation.isPending}
                    loading={dmMutation.isPending}
                    icon={
                      <MessageSquare
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={brandColors.onPrimary}
                      />
                    }
                    onPress={() => dmMutation.mutate()}
                    style={styles.flexBtn}
                  />
                ) : (
                  <SecondaryButton
                    label="Message"
                    size="md"
                    disabled={!profile.canMessage || dmMutation.isPending}
                    loading={dmMutation.isPending}
                    icon={
                      <MessageSquare
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={brandColors.secondaryText}
                      />
                    }
                    onPress={() => dmMutation.mutate()}
                    style={styles.flexBtn}
                  />
                )}
              </View>

              <View style={styles.primaryPair}>
                <SecondaryButton
                  label={profile.isFollowing ? 'Following' : 'Follow'}
                  size="md"
                  loading={followMutation.isPending}
                  onPress={() => followMutation.mutate(Boolean(profile.isFollowing))}
                  style={styles.flexBtn}
                />
                <SecondaryButton
                  label="Send Gift"
                  size="md"
                  icon={<Gift size={16} strokeWidth={iconTokens.strokeWidth} color={brandColors.secondaryText} />}
                  onPress={() =>
                    router.push({
                      pathname: '/gifts',
                      params: { recipientId: profile.id, recipientName: profile.displayName },
                    })
                  }
                  style={styles.flexBtn}
                />
              </View>

              {!profile.canMessage ? (
                <Text style={styles.privacyHint}>Only friends can message this user.</Text>
              ) : null}

              {profile.activeRoomId ? (
                <SecondaryButton
                  label="Join Their Active Room"
                  size="md"
                  icon={
                    <Radio
                      size={18}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.status.live}
                    />
                  }
                  onPress={() =>
                    void joinAndEnterLiveSession({
                      sessionId: profile.activeRoomId!,
                      router,
                      queryClient,
                      setActiveRoom,
                      onError: (msg) => {
                        setActionSuccess(null);
                        setActionError(msg);
                      },
                    })
                  }
                />
              ) : null}

              {activeRoom ? (
                <SecondaryButton
                  label={`Invite to "${activeRoom.title}"`}
                  size="md"
                  disabled={!profile.canInviteToRoom}
                  loading={inviteMutation.isPending}
                  onPress={() => inviteMutation.mutate()}
                />
              ) : null}

              <SecondaryButton
                label="Block User"
                tone="danger"
                size="md"
                icon={
                  <Ban size={18} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
                }
                onPress={() => setConfirmKind('block')}
              />
            </View>
          )}
        </ScrollView>
      )}

      <BottomSheet
        visible={moreOpen && Boolean(profile)}
        onClose={() => setMoreOpen(false)}
        title="Member Options"
        subtitle={profile ? `@${profile.username}` : undefined}
      >
        <View style={styles.sheetList}>
          {profile ? (
            <>
              <Pressable
                onPress={() => {
                  setMoreOpen(false);
                  router.push({
                    pathname: '/settings/report',
                    params: {
                      targetType: 'user',
                      targetId: profile.id,
                      targetLabel: `@${profile.username}`,
                    },
                  });
                }}
                accessibilityRole="button"
                style={({ pressed }) => [styles.sheetRow, pressed && styles.pressed]}
              >
                <View style={[styles.sheetOrb, { backgroundColor: colors.status.warningBg }]}>
                  <Flag size={18} color={colors.status.warning} />
                </View>
                <View style={styles.sheetCopy}>
                  <Text style={styles.sheetTitle}>Report User</Text>
                  <Text style={styles.sheetDesc}>Send account details to safety moderators</Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => {
                  setMoreOpen(false);
                  setConfirmKind(profile.relationship === 'blocked' ? 'unblock' : 'block');
                }}
                accessibilityRole="button"
                style={({ pressed }) => [styles.sheetRow, styles.sheetDangerRow, pressed && styles.pressed]}
              >
                <View style={[styles.sheetOrb, { backgroundColor: 'rgba(185, 28, 28, 0.14)' }]}>
                  <ShieldBan size={18} color={colors.status.danger} />
                </View>
                <View style={styles.sheetCopy}>
                  <Text style={[styles.sheetTitle, { color: colors.status.danger }]}>
                    {profile.relationship === 'blocked' ? 'Unblock User' : 'Block User'}
                  </Text>
                  <Text style={styles.sheetDesc}>
                    {profile.relationship === 'blocked'
                      ? 'Allow direct messages and connection requests again'
                      : 'Prevent messages, friend requests, and room invites'}
                  </Text>
                </View>
              </Pressable>
            </>
          ) : null}
        </View>
      </BottomSheet>

      <ConfirmSheet
        visible={Boolean(confirmKind && profile)}
        title={
          confirmKind === 'block'
            ? `Block @${profile?.username ?? ''}?`
            : confirmKind === 'unblock'
              ? `Unblock @${profile?.username ?? ''}?`
              : `Remove @${profile?.username ?? ''} from friends?`
        }
        body={
          confirmKind === 'block'
            ? 'Any existing friendship will be removed and you will no longer exchange DMs or see rooms they host.'
            : confirmKind === 'unblock'
              ? 'They will be able to find your profile and send friend requests again.'
              : 'You can always send a new friend request later.'
        }
        confirmLabel={
          confirmKind === 'block'
            ? 'Block User'
            : confirmKind === 'unblock'
              ? 'Unblock'
              : 'Remove Friend'
        }
        destructive={confirmKind !== 'unblock'}
        loading={confirmMutation.isPending}
        onConfirm={() => confirmMutation.mutate()}
        onCancel={() => setConfirmKind(null)}
      />
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  iconBtn: {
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
  iconSpacer: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    ...typography.h3,
    color: colors.text.primary,
  },
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing[3],
    paddingBottom: spacing[6],
  },
  identitySection: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing[1],
    ...shadows.card,
  },
  displayName: {
    ...typography.h2,
    color: colors.text.primary,
    marginTop: spacing[1],
  },
  username: {
    ...typography.label,
    color: brandColors.primary,
  },
  publicIdText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  blockedToast: {
    width: '100%',
    marginTop: spacing[1],
  },
  bio: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
    marginTop: spacing[1],
  },
  statsLine: {
    ...typography.caption,
    color: colors.text.muted,
    marginTop: spacing.xs,
  },
  statusChipLive: {
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.successBg,
    borderWidth: 1,
    borderColor: colors.status.successBorder,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  statusChipLiveText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.status.success,
  },
  statusChipPending: {
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  statusChipPendingText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: brandColors.secondaryText,
  },
  actionStack: {
    gap: spacing.compact,
  },
  primaryPair: {
    flexDirection: 'row',
    gap: spacing.compact,
  },
  flexBtn: {
    flex: 1,
  },
  privacyHint: {
    ...typography.caption,
    color: colors.text.muted,
    textAlign: 'center',
  },
  sheetList: {
    gap: spacing[1],
  },
  sheetRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    padding: spacing.compact,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.subtle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  sheetDangerRow: {
    backgroundColor: colors.status.dangerBg,
    borderColor: colors.status.dangerBorder,
  },
  sheetOrb: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCopy: {
    flex: 1,
    gap: 2,
  },
  sheetTitle: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  sheetDesc: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  closeFriendBadge: {
    marginTop: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFF1F5',
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  closeFriendText: {
    fontSize: 12,
    fontWeight: fontWeights.extrabold,
  },
});
