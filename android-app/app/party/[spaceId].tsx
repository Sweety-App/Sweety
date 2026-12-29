import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Ban,
  Check,
  ChevronRight,
  Globe,
  Heart,
  Lock,
  Mic,
  ShieldCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ParticipantRoleBadge } from '@/components/room/ParticipantRoleBadge';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  colors,
  fontWeights,
  radii,
  spacing,
  typography,
} from '@/theme';
import type { SpaceBannedMemberItem, SpaceMemberItem } from '@/types/api';
import { canKickOrBlockSpaceMember } from '@/utils/roomModeration';
import { calculateLevelProgression } from '@/utils/xp';

export { canKickOrBlockSpaceMember };

type ProfileTab = 'profile' | 'members' | 'following' | 'blocked';
type Follower = {
  id?: string;
  userId?: string;
  publicProfileId?: string;
  username?: string | null;
  displayName?: string | null;
  avatarId?: string | null;
  isOnline?: boolean;
  level?: number;
};

export default function SpaceProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user, setActiveRoom } = useSession();
  const { spaceId = '' } = useLocalSearchParams<{ spaceId: string }>();
  const [activeTab, setActiveTab] = useState<ProfileTab>('profile');
  const [kickTarget, setKickTarget] = useState<SpaceMemberItem | null>(null);
  const [permanentBlockChecked, setPermanentBlockChecked] = useState(false);
  const [enteringVoice, setEnteringVoice] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const spaceQuery = useQuery({
    queryKey: ['space', spaceId],
    queryFn: () => api.getSpace(spaceId),
    enabled: Boolean(spaceId),
  });

  const space = spaceQuery.data?.space;
  const resolvedSpaceId = space?.id || spaceId;
  const canManageModeration =
    space?.myRole === 'OWNER' || space?.myRole === 'ADMIN' || space?.myRole === 'MODERATOR';
  const isOwner = space?.myRole === 'OWNER';

  const membersQuery = useQuery({
    queryKey: ['space', resolvedSpaceId, 'members'],
    queryFn: () => api.listSpaceMembers(resolvedSpaceId, { limit: 50 }),
    enabled: Boolean(resolvedSpaceId && space && activeTab === 'members'),
  });

  const followersQuery = useQuery({
    queryKey: ['space', resolvedSpaceId, 'followers'],
    queryFn: () => api.listSpaceFollowers(resolvedSpaceId, { limit: 50 }),
    enabled: Boolean(resolvedSpaceId && space && activeTab === 'following'),
  });

  const bansQuery = useQuery({
    queryKey: ['space', resolvedSpaceId, 'bans'],
    queryFn: () => api.listSpaceBans(resolvedSpaceId),
    enabled: Boolean(resolvedSpaceId && space && canManageModeration && activeTab === 'blocked'),
  });

  const followMutation = useMutation({
    mutationFn: async () => {
      return space?.isFollowing
        ? api.unfollowSpace(resolvedSpaceId)
        : api.followSpace(resolvedSpaceId);
    },
    onSuccess: (res) => {
      setFeedback({
        tone: 'ok',
        text: res.isFollowing ? 'Following this room.' : 'Unfollowed room.',
      });
      void queryClient.invalidateQueries({ queryKey: ['space', spaceId] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'followers'] });
      void queryClient.invalidateQueries({ queryKey: ['session'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
    },
    onError: (err) => setFeedback({ tone: 'error', text: getErrorMessage(err) }),
  });

  const changeRoleMutation = useMutation({
    mutationFn: ({ targetUserId, nextRole }: { targetUserId: string; nextRole: 'ADMIN' | 'MEMBER' }) =>
      api.changeSpaceMemberRole(resolvedSpaceId, targetUserId, nextRole),
    onSuccess: (_res, vars) => {
      setFeedback({
        tone: 'ok',
        text: vars.nextRole === 'ADMIN' ? 'Member promoted to Admin.' : 'Admin role removed.',
      });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'members'] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
      void queryClient.invalidateQueries({ queryKey: ['session'] });
    },
    onError: (err) => setFeedback({ tone: 'error', text: getErrorMessage(err) }),
  });

  const kickMutation = useMutation({
    mutationFn: (vars: { targetUserId: string; permanentBlock: boolean }) =>
      api.removeSpaceMember(resolvedSpaceId, vars.targetUserId, {
        permanentBlock: vars.permanentBlock,
        ban: vars.permanentBlock,
      }),
    onSuccess: (_res, vars) => {
      const targetName = kickTarget?.displayName || kickTarget?.username || 'User';
      setKickTarget(null);
      setPermanentBlockChecked(false);
      setFeedback({
        tone: 'ok',
        text: vars.permanentBlock
          ? `${targetName} permanently blocked from this room.`
          : `${targetName} kicked out for 24 hours.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'members'] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'bans'] });
      void queryClient.invalidateQueries({ queryKey: ['session'] });
    },
    onError: (err) => {
      setKickTarget(null);
      setPermanentBlockChecked(false);
      setFeedback({ tone: 'error', text: getErrorMessage(err) });
    },
  });

  const unbanMutation = useMutation({
    mutationFn: (targetUserId: string) => api.unbanSpaceMember(resolvedSpaceId, targetUserId),
    onSuccess: () => {
      setFeedback({ tone: 'ok', text: 'User unblocked. They can rejoin this room again.' });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'bans'] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'members'] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
    },
    onError: (err) => setFeedback({ tone: 'error', text: getErrorMessage(err) }),
  });

  const archiveMutation = useMutation({
    mutationFn: () => api.archiveSpace(resolvedSpaceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
      router.back();
    },
    onError: (err) => setFeedback({ tone: 'error', text: getErrorMessage(err) }),
  });

  const startSessionFlow = async () => {
    if (!space) return;
    const outcome = await openSpaceVoiceSession({
      spaceId: resolvedSpaceId,
      space,
      activeSessionId: space.activeSessionId,
      startIfIdle: Boolean(
        space.myRole === 'OWNER' || space.myRole === 'ADMIN' || space.myRole === 'MODERATOR',
      ),
      router,
      queryClient,
      setActiveRoom,
      onBusyChange: setEnteringVoice,
      onError: (msg) => setFeedback({ tone: 'error', text: msg }),
    });
    if (outcome.status !== 'entered' && outcome.status !== 'failed') {
      setFeedback({ tone: 'error', text: outcome.message });
    }
  };

  const followers = useMemo<Follower[]>(() => followersQuery.data?.followers ?? [], [followersQuery.data]);
  const members = useMemo<SpaceMemberItem[]>(() => membersQuery.data?.members ?? [], [membersQuery.data]);
  const admins = useMemo(() => members.filter((m) => m.role === 'ADMIN'), [members]);
  const bannedMembers = useMemo<SpaceBannedMemberItem[]>(
    () => bansQuery.data?.bannedMembers ?? [],
    [bansQuery.data],
  );

  const handleRefresh = async () => {
    await Promise.all([
      spaceQuery.refetch(),
      activeTab === 'members' ? membersQuery.refetch() : Promise.resolve(),
      activeTab === 'following' ? followersQuery.refetch() : Promise.resolve(),
      activeTab === 'blocked' && canManageModeration ? bansQuery.refetch() : Promise.resolve(),
    ]);
  };

  if (spaceQuery.isPending) {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={() => router.back()} style={styles.closeButton}>
            <X size={21} color={colors.text.primary} />
          </Pressable>
          <Text style={styles.headerTitle}>Profile</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.loadingWrap}><StateView kind="loading" rows={4} /></View>
      </View>
    );
  }

  if (spaceQuery.isError || !space) {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={() => router.back()} style={styles.closeButton}>
            <X size={21} color={colors.text.primary} />
          </Pressable>
          <Text style={styles.headerTitle}>Profile</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.loadingWrap}>
          <StateView
            kind="error"
            title="Room unavailable"
            body={getErrorMessage(spaceQuery.error)}
            actionLabel="Retry"
            onAction={() => void spaceQuery.refetch()}
          />
        </View>
      </View>
    );
  }

  const progression = calculateLevelProgression(space.xpTotal ?? 0);
  const level = spaceLevel(space.level, progression.level);
  const memberCount = space.memberCount ?? 0;
  const ownerName = space.owner?.displayName || space.owner?.username || 'Room owner';
  const joinPolicy = space.settings?.joinPolicy ?? 'OPEN';
  const visibility = space.visibility ?? 'PUBLIC';
  const followerCount = space.followerCount;

  const visibleTabs: Array<{ key: ProfileTab; label: string }> = [
    { key: 'profile', label: 'Profile' },
    { key: 'members', label: `Members (${memberCount})` },
    {
      key: 'following',
      label: `Following${typeof followerCount === 'number' ? ` (${followerCount})` : ''}`,
    },
    ...(canManageModeration ? [{ key: 'blocked' as const, label: 'Blocked' }] : []),
  ];

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} style={styles.closeButton}>
          <X size={21} color={colors.text.primary} />
        </Pressable>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {visibleTabs.map((t) => (
            <Pressable key={t.key} onPress={() => setActiveTab(t.key)} style={styles.tabButton}>
              <Text style={[styles.tabText, activeTab === t.key && styles.tabTextActive]}>
                {t.label}
              </Text>
              {activeTab === t.key ? <View style={styles.tabUnderline} /> : null}
            </Pressable>
          ))}
        </ScrollView>
        <Pressable
          disabled={followMutation.isPending}
          onPress={() => followMutation.mutate()}
          accessibilityRole="button"
          accessibilityLabel={space.isFollowing ? 'Unfollow room' : 'Follow room'}
          style={styles.followHeaderBtn}
        >
          <Heart
            size={18}
            color={space.isFollowing ? brandColors.primary : colors.text.secondary}
            fill={space.isFollowing ? brandColors.primary : 'transparent'}
          />
        </Pressable>
      </View>

      {feedback ? (
        <Pressable
          onPress={() => setFeedback(null)}
          style={[
            styles.feedbackStrip,
            {
              backgroundColor:
                feedback.tone === 'error' ? colors.status.dangerBg : colors.status.successBg,
            },
          ]}
        >
          <Text
            style={[
              styles.feedbackText,
              { color: feedback.tone === 'error' ? colors.status.danger : colors.status.success },
            ]}
          >
            {feedback.text}
          </Text>
        </Pressable>
      ) : null}

      {activeTab === 'profile' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={<RefreshControl refreshing={spaceQuery.isRefetching} onRefresh={() => void handleRefresh()} tintColor={brandColors.primary} />}
        >
          <View style={styles.identityBlock}>
            <View style={styles.roomAvatar}>
              <Text style={styles.roomAvatarText}>{(space.name || 'R').trim().charAt(0).toUpperCase()}</Text>
            </View>
            <View style={styles.identityCopy}>
              <Text style={styles.roomName}>{space.name}</Text>
              <Text style={styles.roomId}>ID: {space.publicSpaceId ?? space.id}</Text>
              <Text style={styles.ownerName}>
                {`Owner: ${ownerName}${space.owner?.publicProfileId ? ` · ID ${space.owner.publicProfileId}` : ''}`}
              </Text>
            </View>
          </View>

          <View style={styles.levelBlock}>
            <View style={styles.levelTopRow}>
              <Text style={styles.rowLabel}>Level</Text>
              <Text style={styles.levelValue}>LV.{level}</Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.max(0, Math.min(100, progression.progressPercent))}%` }]} />
            </View>
            <View style={styles.levelBottomRow}>
              <Text style={styles.progressText}>{progression.currentLevelXp.toLocaleString()} XP</Text>
              <Text style={styles.progressText}>{progression.xpToNextLevel.toLocaleString()} XP</Text>
            </View>
          </View>

          <View style={styles.detailsList}>
            <DetailRow label="Description" value={space.description?.trim() || 'No description'} muted={!space.description} />
            <DetailRow label="Tag" value={space.category ? `#${space.category}` : 'General'} />
            <DetailRow label="Announcement" value="—" muted />
            <DetailRow label="Following" value={typeof followerCount === 'number' ? String(followerCount) : '—'} />
            <DetailRow label="Members" value={String(memberCount)} />
            <DetailRow label="Country" value={(space as typeof space & { country?: string }).country || '—'} />
            <DetailRow label="Room entry permission" value={joinPolicyLabel(joinPolicy)} chevron />
            <DetailRow label="Visibility" value={visibility === 'PUBLIC' ? 'Everyone' : 'Private'} icon={visibility === 'PUBLIC' ? 'globe' : 'lock'} />
            <DetailRow label="Mic seats" value={`${space.unlockedSeats ?? 5} / 10`} />
            <DetailRow label="Mode" value="Voice room" />
          </View>

          <View style={styles.profileActionsBlock}>
            <Pressable
              disabled={enteringVoice}
              onPress={() => void startSessionFlow()}
              accessibilityRole="button"
              accessibilityLabel={space.hasActiveSession ? 'Enter live voice room' : 'Start voice session'}
              style={styles.voiceCtaBtn}
            >
              {enteringVoice ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Mic size={16} color="#FFFFFF" />
                  <Text style={styles.voiceCtaText}>
                    {space.hasActiveSession ? 'Enter Live Voice Room' : 'Open Voice Session'}
                  </Text>
                </>
              )}
            </Pressable>

            {isOwner ? (
              <Pressable
                disabled={archiveMutation.isPending}
                onPress={() =>
                  Alert.alert(
                    'Archive Space',
                    'Archiving closes this permanent Space and removes it from active discovery.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Archive',
                        style: 'destructive',
                        onPress: () => archiveMutation.mutate(),
                      },
                    ],
                  )
                }
                style={styles.archiveCtaBtn}
              >
                <Archive size={15} color={colors.status.danger} />
                <Text style={styles.archiveCtaText}>Archive Space</Text>
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
      ) : activeTab === 'members' ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.followingContent, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={<RefreshControl refreshing={membersQuery.isRefetching} onRefresh={() => void handleRefresh()} tintColor={brandColors.primary} />}
        >
          {membersQuery.isPending ? (
            <View style={styles.centerState}><ActivityIndicator color={brandColors.primary} /></View>
          ) : membersQuery.isError ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>Couldn't load members</Text>
              <Text style={styles.emptyBody}>{getErrorMessage(membersQuery.error)}</Text>
              <Pressable onPress={() => void membersQuery.refetch()} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
            </View>
          ) : members.length === 0 ? (
            <View style={styles.emptyState}>
              <Users size={28} color={colors.text.muted} />
              <Text style={styles.emptyTitle}>No members yet</Text>
              <Text style={styles.emptyBody}>Room members and Admins will appear here.</Text>
            </View>
          ) : (
            <View style={styles.followerList}>
              <View style={styles.adminSummaryBar}>
                <ShieldCheck size={15} color="#4F46E5" />
                <Text style={styles.adminSummaryText}>
                  Admins in room: {admins.length} · Owner & Co-hosts stay distinct from Admins
                </Text>
              </View>
              {members.map((member) => {
                const isSelf = Boolean(user?.id && member.userId === user.id);
                const canKick = canKickOrBlockSpaceMember(space.myRole, member.role, isSelf);
                const canToggleAdmin = isOwner && !isSelf && member.role !== 'OWNER';
                return (
                  <View key={member.id} style={styles.memberRow}>
                    <Pressable
                      style={styles.memberIdentityTap}
                      onPress={() =>
                        router.push({ pathname: '/users/[id]', params: { id: member.userId } })
                      }
                    >
                      <AvatarWithPresence
                        name={member.displayName}
                        avatarId={member.avatarId}
                        size={43}
                        online={member.isOnline}
                      />
                      <View style={styles.followerCopy}>
                        <View style={styles.memberNameRow}>
                          <Text style={styles.followerName} numberOfLines={1}>
                            {member.displayName}
                          </Text>
                          <ParticipantRoleBadge
                            spaceRole={member.role}
                            managementRole={
                              member.role === 'OWNER'
                                ? 'HOST'
                                : member.role === 'MODERATOR'
                                  ? 'MODERATOR'
                                  : 'MEMBER'
                            }
                            compact
                          />
                        </View>
                        <Text style={styles.followerHandle} numberOfLines={1}>
                          @{member.username}
                          {member.publicProfileId ? ` · ID: ${member.publicProfileId}` : ''}
                        </Text>
                      </View>
                    </Pressable>

                    <View style={styles.memberActionsCol}>
                      {canToggleAdmin ? (
                        <Pressable
                          disabled={changeRoleMutation.isPending}
                          onPress={() =>
                            changeRoleMutation.mutate({
                              targetUserId: member.userId,
                              nextRole: member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN',
                            })
                          }
                          style={styles.roleActionBtn}
                        >
                          <Text style={styles.roleActionText}>
                            {member.role === 'ADMIN' ? 'Remove Admin' : 'Make Admin'}
                          </Text>
                        </Pressable>
                      ) : null}

                      {canKick ? (
                        <Pressable
                          disabled={kickMutation.isPending}
                          onPress={() => {
                            setPermanentBlockChecked(false);
                            setKickTarget(member);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Kick out ${member.displayName}`}
                          style={styles.kickActionBtn}
                        >
                          <UserMinus size={13} color={colors.status.danger} />
                          <Text style={styles.kickActionText}>Kick Out</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      ) : activeTab === 'blocked' && canManageModeration ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.followingContent, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={<RefreshControl refreshing={bansQuery.isRefetching} onRefresh={() => void handleRefresh()} tintColor={brandColors.primary} />}
        >
          {bansQuery.isPending ? (
            <View style={styles.centerState}><ActivityIndicator color={brandColors.primary} /></View>
          ) : bansQuery.isError ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>Couldn't load blocked users</Text>
              <Text style={styles.emptyBody}>{getErrorMessage(bansQuery.error)}</Text>
              <Pressable onPress={() => void bansQuery.refetch()} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
            </View>
          ) : bannedMembers.length === 0 ? (
            <View style={styles.emptyState}>
              <Ban size={28} color={colors.text.muted} />
              <Text style={styles.emptyTitle}>No blocked users</Text>
              <Text style={styles.emptyBody}>
                Users kicked for 24 hours or permanently blocked from this room will appear here.
              </Text>
            </View>
          ) : (
            <View style={styles.followerList}>
              {bannedMembers.map((item) => (
                <View key={item.id} style={styles.memberRow}>
                  <View style={styles.memberIdentityTap}>
                    <AvatarWithPresence name={item.displayName} avatarId={item.avatarId} size={43} />
                    <View style={styles.followerCopy}>
                      <Text style={styles.followerName} numberOfLines={1}>
                        {item.displayName}
                      </Text>
                      <Text style={styles.followerHandle} numberOfLines={1}>
                        @{item.username}
                        {item.bannedByName ? ` · By ${item.bannedByName}` : ''}
                      </Text>
                      <Text style={item.isPermanent ? styles.permBanTag : styles.tempBanTag}>
                        {item.isPermanent
                          ? 'Permanent block'
                          : item.banExpiresAt
                            ? `Block for 24 hours · Expires ${new Date(item.banExpiresAt).toLocaleString()}`
                            : 'Block for 24 hours'}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    disabled={unbanMutation.isPending}
                    onPress={() => unbanMutation.mutate(item.userId)}
                    style={styles.unblockBtn}
                  >
                    <Text style={styles.unblockText}>Unblock</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.followingContent, { paddingBottom: insets.bottom + 24 }]}
          refreshControl={<RefreshControl refreshing={followersQuery.isRefetching} onRefresh={() => void handleRefresh()} tintColor={brandColors.primary} />}
        >
          {followersQuery.isPending ? (
            <View style={styles.centerState}><ActivityIndicator color={brandColors.primary} /></View>
          ) : followersQuery.isError ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>Couldn't load followers</Text>
              <Text style={styles.emptyBody}>{getErrorMessage(followersQuery.error)}</Text>
              <Pressable onPress={() => void followersQuery.refetch()} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
            </View>
          ) : followers.length === 0 ? (
            <View style={styles.emptyState}>
              <Users size={28} color={colors.text.muted} />
              <Text style={styles.emptyTitle}>No followers yet</Text>
              <Text style={styles.emptyBody}>People who follow this room will appear here.</Text>
            </View>
          ) : (
            <View style={styles.followerList}>
              {followers.map((person, index) => {
                const uid = person.userId || person.id;
                const name = person.displayName || person.username || 'Tweo user';
                return (
                  <Pressable
                    key={uid || `${name}-${index}`}
                    style={styles.followerRow}
                    onPress={() => uid ? router.push({ pathname: '/users/[id]', params: { id: uid } }) : undefined}
                  >
                    <AvatarWithPresence name={name} avatarId={person.avatarId ?? undefined} size={43} online={person.isOnline} />
                    <View style={styles.followerCopy}>
                      <Text style={styles.followerName} numberOfLines={1}>{name}</Text>
                      {person.username || person.publicProfileId ? (
                        <Text style={styles.followerHandle}>
                          {person.username ? `@${person.username}` : ''}
                          {person.publicProfileId ? `${person.username ? ' · ' : ''}ID: ${person.publicProfileId}` : ''}
                        </Text>
                      ) : null}
                    </View>
                    {typeof person.level === 'number' ? <Text style={styles.followerLevel}>Lv.{person.level}</Text> : null}
                    <ChevronRight size={16} color={colors.text.muted} />
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}

      {/* Kick Out Confirmation Modal with Permanent Block vs 24h Temporary Block Checkbox */}
      <Modal
        visible={Boolean(kickTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setKickTarget(null);
          setPermanentBlockChecked(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Kick Out User</Text>
            <Text style={styles.confirmTarget}>
              {kickTarget?.displayName} (@{kickTarget?.username})
            </Text>

            <Pressable
              onPress={() => setPermanentBlockChecked((prev) => !prev)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: permanentBlockChecked }}
              accessibilityLabel="Permanently block this user"
              style={styles.checkboxRow}
            >
              <View style={[styles.checkboxBox, permanentBlockChecked && styles.checkboxBoxChecked]}>
                {permanentBlockChecked ? <Check size={14} color="#FFFFFF" strokeWidth={2.8} /> : null}
              </View>
              <Text style={styles.checkboxLabel}>Permanently block this user</Text>
            </Pressable>

            <View
              style={[
                styles.modeCallout,
                permanentBlockChecked ? styles.modeCalloutPermanent : styles.modeCalloutTemp,
              ]}
            >
              <Text
                style={[
                  styles.modeTitle,
                  { color: permanentBlockChecked ? colors.status.danger : colors.text.primary },
                ]}
              >
                {permanentBlockChecked ? 'Permanent block' : 'Block for 24 hours'}
              </Text>
              <Text style={styles.modeBody}>
                {permanentBlockChecked
                  ? 'Checked: permanently prevents rejoining this Space, future voice sessions, invitations, and room links until unblocked.'
                  : 'Unchecked: kicks the user out and blocks rejoining for 24 hours using server time.'}
              </Text>
            </View>

            <View style={styles.modalButtons}>
              <Pressable
                disabled={kickMutation.isPending}
                onPress={() => {
                  setKickTarget(null);
                  setPermanentBlockChecked(false);
                }}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={kickMutation.isPending || !kickTarget}
                onPress={() => {
                  if (!kickTarget) return;
                  kickMutation.mutate({
                    targetUserId: kickTarget.userId,
                    permanentBlock: permanentBlockChecked,
                  });
                }}
                style={styles.confirmBtn}
              >
                {kickMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.confirmBtnText}>Confirm</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function spaceLevel(value: number | undefined, fallback: number) {
  return typeof value === 'number' && value > 0 ? value : fallback;
}

function joinPolicyLabel(value: string) {
  if (value === 'OPEN') return 'Everyone';
  if (value === 'APPROVAL') return 'Approval required';
  if (value === 'INVITE_ONLY') return 'Invite only';
  return value;
}

function DetailRow({
  label,
  value,
  muted,
  chevron,
  icon,
}: {
  label: string;
  value: string;
  muted?: boolean;
  chevron?: boolean;
  icon?: 'globe' | 'lock';
}) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.detailValueWrap}>
        {icon === 'globe' ? <Globe size={13} color={colors.text.secondary} /> : null}
        {icon === 'lock' ? <Lock size={13} color={colors.text.secondary} /> : null}
        <Text style={[styles.rowValue, muted && styles.mutedValue]} numberOfLines={2}>{value}</Text>
        {chevron ? <ChevronRight size={15} color={colors.text.muted} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg.canvas },
  header: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
    gap: 8,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#1A1116',
  },
  closeButton: { width: 34, height: 36, alignItems: 'flex-start', justifyContent: 'center' },
  followHeaderBtn: {
    width: 34,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabs: { flexDirection: 'row', alignItems: 'stretch', gap: 18, paddingHorizontal: 4 },
  tabButton: { minWidth: 58, alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
  tabText: { ...typography.label, color: colors.text.secondary, fontWeight: fontWeights.medium },
  tabTextActive: { color: colors.text.primary, fontWeight: fontWeights.bold },
  tabUnderline: { position: 'absolute', bottom: 0, width: 25, height: 2.5, borderRadius: 2, backgroundColor: brandColors.primary },
  headerSpacer: { width: 34 },
  feedbackStrip: {
    paddingHorizontal: spacing[2],
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  feedbackText: { ...typography.caption, fontWeight: fontWeights.semibold },
  content: { paddingTop: 14 },
  loadingWrap: { padding: spacing[3] },
  identityBlock: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing[2], paddingVertical: 12, gap: 13 },
  roomAvatar: { width: 76, height: 76, borderRadius: 12, backgroundColor: '#E8E5E6', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border.subtle },
  roomAvatarText: { fontSize: 30, fontWeight: '700', color: '#81777C' },
  identityCopy: { flex: 1, gap: 5 },
  roomName: { ...typography.h3, color: colors.text.primary },
  roomId: { ...typography.caption, color: colors.text.muted },
  ownerName: { ...typography.caption, color: colors.text.secondary },
  levelBlock: { paddingHorizontal: spacing[2], paddingTop: 10, paddingBottom: 18, gap: 7 },
  levelTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  levelValue: { ...typography.label, color: brandColors.primary, fontWeight: fontWeights.bold },
  progressTrack: { height: 5, backgroundColor: colors.border.subtle, borderRadius: 5, overflow: 'hidden' },
  progressFill: { height: 5, backgroundColor: brandColors.primary, borderRadius: 5 },
  levelBottomRow: { flexDirection: 'row', justifyContent: 'space-between' },
  progressText: { ...typography.micro, color: colors.text.muted },
  detailsList: { borderTopWidth: 1, borderTopColor: colors.border.subtle },
  detailRow: { minHeight: 51, paddingHorizontal: spacing[2], paddingVertical: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.border.subtle, gap: 12 },
  rowLabel: { ...typography.body, color: colors.text.secondary, flexShrink: 1 },
  detailValueWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, maxWidth: '58%' },
  rowValue: { ...typography.label, color: colors.text.primary, textAlign: 'right' },
  mutedValue: { color: colors.text.muted, fontWeight: fontWeights.regular },
  followingContent: { paddingHorizontal: spacing[2], paddingTop: 8, flexGrow: 1 },
  followerList: { gap: 0 },
  adminSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: 'rgba(79, 70, 229, 0.08)',
    marginBottom: 8,
  },
  adminSummaryText: { ...typography.caption, color: '#3730A3', fontWeight: fontWeights.semibold, flex: 1 },
  followerRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.subtle },
  memberRow: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  memberIdentityTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minWidth: 0,
  },
  memberNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  memberActionsCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  roleActionBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radii.md,
    backgroundColor: 'rgba(79, 70, 229, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(79, 70, 229, 0.25)',
  },
  roleActionText: { ...typography.micro, color: '#4338CA', fontWeight: fontWeights.bold },
  kickActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerBg,
    borderWidth: 1,
    borderColor: 'rgba(185, 28, 28, 0.22)',
  },
  kickActionText: { ...typography.micro, color: colors.status.danger, fontWeight: fontWeights.bold },
  unblockBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
  },
  unblockText: { ...typography.caption, color: brandColors.secondaryText, fontWeight: fontWeights.bold },
  permBanTag: { ...typography.micro, color: colors.status.danger, fontWeight: fontWeights.bold, marginTop: 2 },
  tempBanTag: { ...typography.micro, color: colors.status.warning, fontWeight: fontWeights.semibold, marginTop: 2 },
  followerCopy: { flex: 1, gap: 3 },
  followerName: { ...typography.label, color: colors.text.primary },
  followerHandle: { ...typography.caption, color: colors.text.secondary },
  followerLevel: { ...typography.micro, color: brandColors.secondaryText, backgroundColor: brandColors.secondaryBg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.md },
  centerState: { paddingTop: 40 },
  emptyState: { flex: 1, minHeight: 250, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 30, gap: 10 },
  emptyTitle: { ...typography.h3, color: colors.text.primary, textAlign: 'center' },
  emptyBody: { ...typography.caption, color: colors.text.secondary, textAlign: 'center', lineHeight: 19 },
  retryButton: { marginTop: 5, paddingHorizontal: 18, paddingVertical: 9, borderRadius: radii.md, backgroundColor: brandColors.primary },
  retryText: { ...typography.label, color: '#FFFFFF' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(14, 7, 12, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[3],
  },
  confirmCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: 12,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  confirmTitle: { ...typography.h2, color: colors.text.primary },
  confirmTarget: { ...typography.label, color: colors.text.secondary },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.text.muted,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.canvas,
  },
  checkboxBoxChecked: {
    backgroundColor: colors.status.danger,
    borderColor: colors.status.danger,
  },
  checkboxLabel: { ...typography.body, color: colors.text.primary, fontWeight: fontWeights.semibold },
  modeCallout: {
    borderRadius: radii.md,
    padding: 11,
    borderWidth: 1,
    gap: 4,
  },
  modeCalloutPermanent: {
    backgroundColor: colors.status.dangerBg,
    borderColor: 'rgba(185, 28, 28, 0.25)',
  },
  modeCalloutTemp: {
    backgroundColor: colors.bg.canvas,
    borderColor: colors.border.subtle,
  },
  modeTitle: { ...typography.label, fontWeight: fontWeights.bold },
  modeBody: { ...typography.caption, color: colors.text.secondary, lineHeight: 18 },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  cancelBtnText: { ...typography.label, color: colors.text.primary },
  confirmBtn: {
    minWidth: 96,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.status.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnText: { ...typography.label, color: '#FFFFFF', fontWeight: fontWeights.bold },
  profileActionsBlock: { marginTop: 18, gap: 10 },
  voiceCtaBtn: {
    minHeight: 46,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  voiceCtaText: { ...typography.label, color: '#FFFFFF', fontWeight: fontWeights.bold },
  archiveCtaBtn: {
    minHeight: 42,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerBg,
    borderWidth: 1,
    borderColor: 'rgba(185, 28, 28, 0.25)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  archiveCtaText: { ...typography.label, color: colors.status.danger, fontWeight: fontWeights.semibold },
});
