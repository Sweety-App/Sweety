import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Globe, Lock, Users, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { api, getErrorMessage } from '@/services/api';
import { calculateLevelProgression } from '@/utils/xp';
import {
  brandColors,
  colors,
  fontWeights,
  radii,
  spacing,
  typography,
} from '@/theme';

type ProfileTab = 'profile' | 'following';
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

/**
 * Persistent Space profile screen.
 * This screen intentionally does not start/join voice sessions and does not
 * contain session controls, moderation, join approvals, or room management.
 */
export default function SpaceProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { spaceId = '' } = useLocalSearchParams<{ spaceId: string }>();
  const [activeTab, setActiveTab] = useState<ProfileTab>('profile');

  const spaceQuery = useQuery({
    queryKey: ['space', spaceId],
    queryFn: () => api.getSpace(spaceId),
    enabled: Boolean(spaceId),
  });

  const space = spaceQuery.data?.space;

  const followersQuery = useQuery({
    queryKey: ['space', spaceId, 'followers'],
    queryFn: () => api.listSpaceFollowers(spaceId, { limit: 50 }),
    enabled: Boolean(spaceId && space && activeTab === 'following'),
  });

  const followers = useMemo<Follower[]>(() => {
    return followersQuery.data?.followers ?? [];
  }, [followersQuery.data]);

  const handleRefresh = async () => {
    await Promise.all([
      spaceQuery.refetch(),
      activeTab === 'following' ? followersQuery.refetch() : Promise.resolve(),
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
  const followerCount = (space as typeof space & { followerCount?: number }).followerCount;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} style={styles.closeButton}>
          <X size={21} color={colors.text.primary} />
        </Pressable>
        <View style={styles.tabs}>
          <Pressable onPress={() => setActiveTab('profile')} style={styles.tabButton}>
            <Text style={[styles.tabText, activeTab === 'profile' && styles.tabTextActive]}>Profile</Text>
            {activeTab === 'profile' ? <View style={styles.tabUnderline} /> : null}
          </Pressable>
          <Pressable onPress={() => setActiveTab('following')} style={styles.tabButton}>
            <Text style={[styles.tabText, activeTab === 'following' && styles.tabTextActive]}>
              Following{typeof followerCount === 'number' ? ` (${followerCount})` : ''}
            </Text>
            {activeTab === 'following' ? <View style={styles.tabUnderline} /> : null}
          </Pressable>
        </View>
        <View style={styles.headerSpacer} />
      </View>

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
                const userId = person.userId || person.id;
                const name = person.displayName || person.username || 'Tweo user';
                return (
                  <Pressable
                    key={userId || `${name}-${index}`}
                    style={styles.followerRow}
                    onPress={() => userId ? router.push({ pathname: '/users/[id]', params: { id: userId } }) : undefined}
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
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#1A1116',
  },
  closeButton: { width: 34, height: 36, alignItems: 'flex-start', justifyContent: 'center' },
  tabs: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'stretch', gap: 28 },
  tabButton: { minWidth: 62, alignItems: 'center', justifyContent: 'center', paddingTop: 3 },
  tabText: { ...typography.label, color: colors.text.secondary, fontWeight: fontWeights.medium },
  tabTextActive: { color: colors.text.primary, fontWeight: fontWeights.bold },
  tabUnderline: { position: 'absolute', bottom: 0, width: 25, height: 2.5, borderRadius: 2, backgroundColor: brandColors.primary },
  headerSpacer: { width: 34 },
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
  followerRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.subtle },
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
});
