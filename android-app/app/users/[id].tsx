import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Flag, MessageSquare, Radio, UserMinus, UserPlus, Users } from 'lucide-react-native';
import { colors, fontWeights, iconTokens, radii, spacing, typography } from '@/constants/theme';
import { api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function UserProfileScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { activeRoom } = useSession();

  const [confirmKind, setConfirmKind] = useState<'block' | 'unblock' | 'unfriend' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const profileQuery = useQuery({
    queryKey: ['users', id],
    queryFn: () => api.getUserProfile(id),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['users', id] });
    void queryClient.invalidateQueries({ queryKey: ['friends'] });
    void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] });
    void queryClient.invalidateQueries({ queryKey: ['blocks'] });
  };

  const addFriendMutation = useMutation({
    mutationFn: () => api.sendFriendRequest(id),
    onSuccess: invalidate,
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const dmMutation = useMutation({
    mutationFn: () => api.openDmThread(id),
    onSuccess: ({ thread }) => {
      router.push({ pathname: '/dm/[threadId]', params: { threadId: thread.id } });
    },
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const inviteMutation = useMutation({
    mutationFn: () => api.inviteToRoom(activeRoom?.id ?? '', id),
    onError: (e) => setActionError(getErrorMessage(e)),
  });

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (confirmKind === 'block') await api.blockUser(id);
      else if (confirmKind === 'unblock') await api.unblockUser(id);
      else if (confirmKind === 'unfriend') await api.removeFriend(id);
    },
    onSuccess: () => {
      setConfirmKind(null);
      invalidate();
    },
    onError: (e) => {
      setConfirmKind(null);
      setActionError(getErrorMessage(e));
    },
  });

  const profile = profileQuery.data;

  return (
    <ScreenShell>
      <ScreenHeader
        title={profile ? `@${profile.username}` : 'Profile'}
        fallbackRoute="/(tabs)/discover"
        right={
          profile && profile.relationship !== 'self' ? (
            <AppButton
              label="Report"
              variant="ghost"
              size="sm"
              icon={
                <Flag
                  size={16}
                  strokeWidth={iconTokens.strokeWidth}
                  color={colors.text.secondary}
                />
              }
              onPress={() =>
                router.push({
                  pathname: '/settings/report',
                  params: {
                    targetType: 'user',
                    targetId: profile.id,
                    targetLabel: `@${profile.username}`,
                  },
                })
              }
            />
          ) : null
        }
      />

      {profileQuery.isPending ? (
        <LoadingState rows={3} />
      ) : profileQuery.isError ? (
        <ErrorState
          title="Profile unavailable"
          message={getErrorMessage(profileQuery.error)}
          onRetry={() => void profileQuery.refetch()}
        />
      ) : !profile ? (
        <EmptyState
          icon={<Users size={24} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />}
          title="User not found"
          body="This account does not exist or is unavailable."
        />
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          {actionError ? <StatusBanner tone="danger" message={actionError} /> : null}
          {inviteMutation.isSuccess ? (
            <StatusBanner tone="live" message="Room invitation sent." />
          ) : null}

          <View style={styles.identitySection}>
            <Avatar name={profile.displayName} avatarId={profile.avatarId} size={72} />
            <Text style={styles.displayName}>{profile.displayName}</Text>
            <Text style={styles.username}>@{profile.username}</Text>

            {profile.relationship === 'blocked' ? (
              <StatusBanner
                tone="warning"
                message={
                  profile.blockedByViewer === false
                    ? 'You cannot message or connect with this user due to privacy settings.'
                    : 'You have blocked this user. Unblock them to reconnect or message.'
                }
              />
            ) : null}

            {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}

            <Text style={styles.statsLine}>
              {profile.friendCount} {profile.friendCount === 1 ? 'Friend' : 'Friends'}
              {profile.isOnline ? ' · Online now' : ''}
            </Text>
          </View>

          {profile.relationship === 'self' ? (
            <AppButton
              label="Edit Profile"
              variant="secondary"
              size="lg"
              onPress={() => router.push('/profile/edit')}
            />
          ) : profile.relationship === 'blocked' ? (
            profile.blockedByViewer !== false ? (
              <AppButton
                label="Unblock User"
                variant="secondary"
                size="lg"
                onPress={() => setConfirmKind('unblock')}
              />
            ) : null
          ) : (
            <View style={styles.actionStack}>
              <View style={styles.primaryPair}>
                {profile.relationship === 'none' ? (
                  <AppButton
                    label="Add Friend"
                    variant="primary"
                    size="md"
                    loading={addFriendMutation.isPending}
                    icon={
                      <UserPlus
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={colors.text.inverse}
                      />
                    }
                    onPress={() => addFriendMutation.mutate()}
                    style={styles.flexBtn}
                  />
                ) : profile.relationship === 'outgoing_pending' ? (
                  <AppButton
                    label="Request Sent"
                    variant="subtle"
                    size="md"
                    disabled
                    onPress={() => {}}
                    style={styles.flexBtn}
                  />
                ) : profile.relationship === 'incoming_pending' ? (
                  <AppButton
                    label="Respond to Request"
                    variant="primary"
                    size="md"
                    onPress={() => router.push('/friends/requests')}
                    style={styles.flexBtn}
                  />
                ) : (
                  <AppButton
                    label="Remove Friend"
                    variant="secondary"
                    size="md"
                    icon={
                      <UserMinus
                        size={18}
                        strokeWidth={iconTokens.strokeWidth}
                        color={colors.text.primary}
                      />
                    }
                    onPress={() => setConfirmKind('unfriend')}
                    style={styles.flexBtn}
                  />
                )}

                <AppButton
                  label="Message"
                  variant="secondary"
                  size="md"
                  disabled={!profile.canMessage}
                  loading={dmMutation.isPending}
                  icon={
                    <MessageSquare
                      size={18}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.text.primary}
                    />
                  }
                  onPress={() => dmMutation.mutate()}
                  style={styles.flexBtn}
                />
              </View>

              {!profile.canMessage ? (
                <Text style={styles.privacyHint}>Only friends can message this user.</Text>
              ) : null}

              {profile.activeRoomId ? (
                <AppButton
                  label="Join Their Active Room"
                  variant="subtle"
                  size="md"
                  icon={
                    <Radio
                      size={18}
                      strokeWidth={iconTokens.strokeWidth}
                      color={colors.status.live}
                    />
                  }
                  onPress={() =>
                    router.push({
                      pathname: '/room/[id]/preview',
                      params: { id: profile.activeRoomId! },
                    })
                  }
                />
              ) : null}

              {activeRoom ? (
                <AppButton
                  label={`Invite to "${activeRoom.title}"`}
                  variant="subtle"
                  size="md"
                  disabled={!profile.canInviteToRoom}
                  loading={inviteMutation.isPending}
                  onPress={() => inviteMutation.mutate()}
                />
              ) : null}

              <AppButton
                label="Block User"
                variant="destructive"
                size="md"
                icon={
                  <Ban size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.inverse} />
                }
                onPress={() => setConfirmKind('block')}
              />
            </View>
          )}
        </ScrollView>
      )}

      <ConfirmDialog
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
        confirmVariant={confirmKind === 'unblock' ? 'primary' : 'destructive'}
        loading={confirmMutation.isPending}
        onConfirm={() => confirmMutation.mutate()}
        onCancel={() => setConfirmKind(null)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing[2],
    gap: spacing[3],
  },
  identitySection: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing[1],
  },
  displayName: {
    fontSize: typography.h2.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
    marginTop: spacing[1],
  },
  username: {
    fontSize: typography.body.fontSize,
    color: colors.text.secondary,
  },
  bio: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
    textAlign: 'center',
    marginTop: spacing[1],
  },
  statsLine: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    marginTop: spacing.xs,
    fontVariant: ['tabular-nums'],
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
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    textAlign: 'center',
  },
});
