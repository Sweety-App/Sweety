
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  Bell,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Coins,
  Crown,
  Gem,
  Gift,
  Heart,
  History,
  Mail,
  Pencil,
  Plus,
  Radio,
  Settings,
  Shield,
  Sparkles,
  Store,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarWithPresence,
  CoinBalancePill,
  StateView,
} from '@/components/tweo';

import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';

import {
  layoutTokens,
  spacing,
  tabularNums,
} from '@/theme';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

const BRAND = {
  primary: '#B80D48',
  pressed: '#8F0736',
  secondary: '#4A1942',
  accent: '#E86A4A',
  onPrimary: '#FFFFFF',
  background: '#FFF9FB',
  card: '#FFFFFF',
  lightRose: '#FBEAF0',
  border: '#F0DCE4',
  muted: '#9A8791',
  text: '#21151B',
  secondaryText: '#806C77',
};

type ProfileTab = 'moment' | 'gift' | 'honor' | 'profile';

const PROFILE_TABS: {
  id: ProfileTab;
  label: string;
  icon: typeof Gift;
}[] = [
    { id: 'moment', label: 'Moment', icon: Sparkles },
    { id: 'gift', label: 'Gift', icon: Gift },
    { id: 'honor', label: 'Honor', icon: Award },
    { id: 'profile', label: 'Profile', icon: UserRound },
  ];

function ProfileGradient() {
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 400 300"
      preserveAspectRatio="xMidYMid slice"
      style={StyleSheet.absoluteFill}
    >
      <Defs>
        <LinearGradient id="profileGradient" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#F8B9CD" />
          <Stop offset="0.48" stopColor="#E88BAE" />
          <Stop offset="1" stopColor="#B80D48" />
        </LinearGradient>

        <LinearGradient id="profileGlow" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.65" />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </LinearGradient>
      </Defs>

      <Rect
        x="0"
        y="0"
        width="400"
        height="300"
        fill="url(#profileGradient)"
      />

      <Circle
        cx="40"
        cy="30"
        r="145"
        fill="url(#profileGlow)"
      />

      <Circle
        cx="355"
        cy="5"
        r="115"
        fill="#FFFFFF"
        fillOpacity="0.15"
      />

      <Circle
        cx="320"
        cy="245"
        r="115"
        fill="#4A1942"
        fillOpacity="0.13"
      />

      <Circle
        cx="110"
        cy="270"
        r="95"
        fill="#FFFFFF"
        fillOpacity="0.12"
      />
    </Svg>
  );
}

function SectionTitle({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>

      {action && onAction ? (
        <Pressable
          onPress={onAction}
          style={styles.sectionAction}
          accessibilityRole="button"
        >
          <Text style={styles.sectionActionText}>{action}</Text>
          <ChevronRight size={15} color={BRAND.primary} />
        </Pressable>
      ) : null}
    </View>
  );
}

function StatItem({
  value,
  label,
  onPress,
}: {
  value: string | number;
  label: string;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={styles.statItem}
    >
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Pressable>
  );
}

export default function MineProfileTabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { activeRoom, user, setUser } = useSession();

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedTab, setSelectedTab] = useState<ProfileTab>('moment');

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: api.getMe,
  });

  const mySpacesQuery = useQuery({
    queryKey: ['spaces', 'mine'],
    queryFn: () => api.listMySpaces({ limit: 12 }),
    staleTime: 25_000,
  });

  const historyQuery = useQuery({
    queryKey: ['sessions', 'my-history'],
    queryFn: () => api.listMyRoomHistory({ limit: 6 }),
    staleTime: 25_000,
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: api.listNotifications,
    staleTime: 20_000,
  });

  const invitationsQuery = useQuery({
    queryKey: ['invitations'],
    queryFn: api.listInvitations,
    staleTime: 25_000,
  });

  useEffect(() => {
    if (meQuery.data) {
      setUser(meQuery.data);
    }
  }, [meQuery.data, setUser]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);

    try {
      await Promise.all([
        meQuery.refetch(),
        mySpacesQuery.refetch(),
        historyQuery.refetch(),
        notificationsQuery.refetch(),
        invitationsQuery.refetch(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [
    meQuery,
    mySpacesQuery,
    historyQuery,
    notificationsQuery,
    invitationsQuery,
  ]);

  const profile = meQuery.data ?? user;

  const mySpaces = mySpacesQuery.data?.spaces ?? [];
  const historyItems = historyQuery.data?.sessions ?? [];

  const unreadNotifs = notificationsQuery.data?.unreadCount ?? 0;

  const pendingInvites =
    (invitationsQuery.data?.invitations.length ?? 0) +
    (invitationsQuery.data?.spaceInvitations?.length ?? 0);

  // Additional profile statistics are read safely when supplied by the API.
  const profileData = profile as any;

  const followingCount =
    profileData?.followingCount ??
    profileData?.following?.length ??
    0;

  const followersCount =
    profileData?.followersCount ??
    profileData?.followers?.length ??
    0;

  const visitorsCount = profileData?.visitorCount ?? 0;

  const menuItems = useMemo(
    () => [
      {
        label: 'VIP',
        icon: Gem,
        color: BRAND.primary,
        background: '#FBEAF0',
        route: '/vip',
      },
      {
        label: 'Premium',
        icon: Crown,
        color: '#9B651B',
        background: '#FFF4DF',
        route: '/premium',
      },
      {
        label: 'Store',
        icon: Store,
        color: BRAND.secondary,
        background: '#F1EAF3',
        route: '/store',
      },
      {
        label: 'Level',
        icon: Award,
        color: BRAND.accent,
        background: '#FFF0E9',
        route: '/level',
      },
      // {
      //   label: 'Facebook',
      //   icon: "",
      //   color: '#4267B2',
      //   background: '#EDF2FF',
      //   route: '/settings',
      // },

      {
        label: 'Task',
        icon: ClipboardList,
        color: BRAND.primary,
        background: '#FBEAF0',
        route: '/tasks',
      },
      {
        label: 'Wallet',
        icon: Wallet,
        color: '#9B651B',
        background: '#FFF4DF',
        route: '/wallet',
      },
      {
        label: 'Backpack',
        icon: BriefcaseBusiness,
        color: BRAND.secondary,
        background: '#F1EAF3',
        route: '/backpack',
      },
    ],
    [],
  );

  const handleMenuPress = useCallback(
    (route: string) => {
      if (route === '/settings') {
        router.push('/settings');
        return;
      }

      if (route === '/wallet') {
        router.push('/wallet');
        return;
      }

      // Add the corresponding destination when its screen is implemented.
      router.push(route as any);
    },
    [router],
  );

  const handleProfileTab = useCallback(
    (tab: ProfileTab) => {
      setSelectedTab(tab);
    },
    [],
  );

  const renderTabContent = () => {
    switch (selectedTab) {
      case 'moment':
        return (
          <View style={styles.emptyContent}>
            <View style={styles.emptyIllustration}>
              <Sparkles
                size={38}
                color={BRAND.primary}
                strokeWidth={1.5}
              />
            </View>

            <Text style={styles.emptyTitle}>
              Share your moment
            </Text>

            <Text style={styles.emptyDescription}>
              Your stories and moments will appear here.
              Start sharing your experiences with friends.
            </Text>

            <Pressable
              style={styles.createMomentButton}
              onPress={() => router.push('/moment' as any)}
            >
              <Plus size={17} color={BRAND.onPrimary} />
              <Text style={styles.createMomentText}>
                Create Moment
              </Text>
            </Pressable>
          </View>
        );

      case 'gift':
        return (
          <View style={styles.emptyContent}>
            <View style={styles.emptyIllustration}>
              <Gift
                size={38}
                color={BRAND.primary}
                strokeWidth={1.5}
              />
            </View>

            <Text style={styles.emptyTitle}>
              Your gifts will appear here
            </Text>

            <Text style={styles.emptyDescription}>
              Gifts you receive from friends and room members
              will be collected here.
            </Text>

            <Pressable
              onPress={() => router.push('/gifts' as any)}
              style={styles.outlineAction}
            >
              <Text style={styles.outlineActionText}>
                Explore Gifts
              </Text>
            </Pressable>
          </View>
        );

      case 'honor':
        return (
          <View style={styles.emptyContent}>
            <View style={styles.emptyIllustration}>
              <Award
                size={38}
                color={BRAND.primary}
                strokeWidth={1.5}
              />
            </View>

            <Text style={styles.emptyTitle}>
              Your achievements
            </Text>

            <Text style={styles.emptyDescription}>
              Your badges, achievements and honors
              will appear here.
            </Text>
          </View>
        );

      case 'profile':
        return (
          <View style={styles.profileDetails}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Username</Text>
              <Text style={styles.detailValue}>
                @{profile?.username ?? 'username'}
              </Text>
            </View>

            <View style={styles.detailDivider} />

            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Email</Text>
              <Text style={styles.detailValue}>
                {profile?.email ?? 'Not provided'}
              </Text>
            </View>

            <View style={styles.detailDivider} />

            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Bio</Text>
              <Text style={styles.detailValue}>
                {profile?.bio || 'No bio added yet'}
              </Text>
            </View>

            <Pressable
              onPress={() => router.push('/profile/edit')}
              style={styles.editDetailsButton}
            >
              <Pencil size={15} color={BRAND.primary} />
              <Text style={styles.editDetailsText}>
                Edit Profile
              </Text>
            </Pressable>
          </View>
        );

      default:
        return null;
    }
  };

  return (
    <StudioBackdrop style={{ flex: 1, backgroundColor: BRAND.background }}>
      <StatusBar style="dark" />

      {meQuery.isPending && !profile ? (
        <View style={styles.statePad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : meQuery.isError && !profile ? (
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="Could not load profile"
            body={getErrorMessage(meQuery.error)}
            actionLabel="Retry"
            onAction={() => void meQuery.refetch()}
          />
        </View>
      ) : profile ? (
        <>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.scroll,
              {
                paddingBottom: activeRoom
                  ? layoutTokens.mobile.tabScrollWithMiniBarClearance
                  : layoutTokens.mobile.tabScrollBottomClearance,
              },
            ]}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => void handleRefresh()}
                tintColor={BRAND.primary}
              />
            }
          >
            {/* PROFILE HERO */}

            <View style={styles.hero}>
              <ProfileGradient />

              <View
                style={[
                  styles.topControls,
                  { paddingTop: Math.max(insets.top, 10) + 6 },
                ]}
              >
                <CoinBalancePill
                  balance={profile.coinBalance ?? 0}
                  compact
                  onPress={() => router.push('/wallet')}
                />

                <Pressable
                  onPress={() => router.push('/settings')}
                  accessibilityRole="button"
                  accessibilityLabel="Settings"
                  style={styles.settingsButton}
                >
                  <Settings
                    size={21}
                    color={BRAND.secondary}
                    strokeWidth={2}
                  />
                </Pressable>
              </View>

              <View style={styles.heroDecoration}>
                <CircleHelp
                  size={15}
                  color="#FFFFFF"
                  strokeWidth={1.8}
                />
              </View>
            </View>

            {/* IDENTITY CARD */}

            <View style={styles.identityCard}>
              <View style={styles.identityTop}>
                <View style={styles.avatarContainer}>
                  <AvatarWithPresence
                    name={profile.displayName}
                    avatarId={profile.avatarId}
                    size="xl"
                    online
                    ringColor={BRAND.primary}
                  />
                </View>

                <Pressable
                  onPress={() => router.push('/profile/edit')}
                  style={styles.verifyButton}
                >
                  <CheckCircle2
                    size={15}
                    color={BRAND.primary}
                  />
                  <Text style={styles.verifyText}>
                    Verify profile
                  </Text>
                </Pressable>
              </View>

              <View style={styles.identityInfo}>
                <View style={styles.nameLine}>
                  <Text
                    style={styles.displayName}
                    numberOfLines={1}
                  >
                    {profile.displayName}
                  </Text>

                  <Pressable
                    onPress={() => router.push('/profile/edit')}
                    hitSlop={8}
                  >
                    <Pencil size={15} color={BRAND.muted} />
                  </Pressable>
                </View>

                <Text style={styles.username}>
                  @{profile.username}
                </Text>

                {profile.bio ? (
                  <Text style={styles.bioText} numberOfLines={2}>
                    {profile.bio}
                  </Text>
                ) : null}

                <View style={styles.userMeta}>
                  {/* <Text style={styles.userId}>
                    ID: {profile.id ?? profile._id ?? '—'}
                  </Text> */}

                  <View style={styles.metaDot} />

                  <Text style={styles.userMetaText}>
                    Tweo Member
                  </Text>
                </View>

                <View style={styles.badges}>
                  <View style={styles.levelBadge}>
                    <Text style={styles.levelBadgeText}>
                      LV.1
                    </Text>
                  </View>

                  <View style={styles.badge}>
                    <Coins size={11} color="#9B651B" />
                    <Text style={styles.badgeText}>
                      {profile.coinBalance ?? 0}
                    </Text>
                  </View>

                  <View style={styles.badge}>
                    <Heart size={11} color={BRAND.primary} />
                    <Text style={styles.badgeText}>
                      Tweo
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            {/* STATISTICS */}

            <View style={styles.statsCard}>
              <StatItem
                value={followingCount}
                label="Following"
                onPress={() => router.push('/friends' as any)}
              />

              <View style={styles.statDivider} />

              <StatItem
                value={followersCount}
                label="Followers"
                onPress={() => router.push('/friends' as any)}
              />

              <View style={styles.statDivider} />

              <StatItem
                value={visitorsCount}
                label="Visitors"
              />
            </View>

            {/* CLOSE FRIENDS */}

            <View style={styles.closeFriendsCard}>
              <Pressable
                onPress={() => router.push('/friends' as any)}
                style={styles.closeFriendsHeader}
              >
                <View style={styles.closeFriendsTitleRow}>
                  <Text style={styles.closeFriendsTitle}>
                    Close Friends
                  </Text>

                  <Text style={styles.closeFriendsCount}>
                    (0/3)
                  </Text>

                  <CircleHelp
                    size={16}
                    color={BRAND.muted}
                  />
                </View>

                <ChevronRight
                  size={19}
                  color={BRAND.muted}
                />
              </Pressable>

              <View style={styles.closeFriendsEmpty}>
                <Users
                  size={19}
                  color={BRAND.muted}
                />

                <Text style={styles.closeFriendsEmptyText}>
                  No soulmate or bestie yet, go invite your friends
                </Text>

                <Plus
                  size={15}
                  color={BRAND.primary}
                />
              </View>
            </View>

            {/* MENU GRID */}

            <View style={styles.menuSection}>
              <SectionTitle title="Menu" />
              <View style={styles.menuCard}>
                <View style={styles.menuGrid}>
                  {menuItems.map((item) => {
                    const Icon = item.icon;

                    return (
                      <Pressable
                        key={item.label}
                        onPress={() => handleMenuPress(item.route)}
                        style={({ pressed }) => [
                          styles.menuItem,
                          pressed && styles.menuItemPressed,
                        ]}
                      >
                        <View
                          style={[
                            styles.menuIconBox,
                            { backgroundColor: item.background },
                          ]}
                        >
                          <Icon
                            size={21}
                            color={item.color}
                            strokeWidth={1.9}
                          />
                        </View>

                        <Text style={styles.menuItemLabel}>
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>

            {/* MY SPACES */}

            <View style={styles.spacesSection}>
              <SectionTitle
                title="My Spaces"
                action="See all"
                onAction={() => router.push('/party/create')}
              />

              {mySpaces.length === 0 ? (
                <Pressable
                  onPress={() => router.push('/party/create')}
                  style={styles.emptySpaceCard}
                >
                  <View style={styles.emptySpaceIcon}>
                    <Radio size={22} color={BRAND.primary} />
                  </View>

                  <View style={styles.emptySpaceCopy}>
                    <Text style={styles.emptySpaceTitle}>
                      Create your first Space
                    </Text>

                    <Text style={styles.emptySpaceSub}>
                      Build your own community and bring
                      your friends together.
                    </Text>
                  </View>

                  <ChevronRight
                    size={19}
                    color={BRAND.primary}
                  />
                </Pressable>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.spacesRail}
                >
                  {mySpaces.map((space) => (
                    <Pressable
                      key={space.id}
                      onPress={() =>
                        router.push({
                          pathname: '/party/[spaceId]',
                          params: { spaceId: space.id },
                        })
                      }
                      style={({ pressed }) => [
                        styles.miniSpaceCard,
                        pressed && styles.cardPressed,
                      ]}
                    >
                      <View style={styles.miniSpaceTop}>
                        <Text style={styles.miniRolePill}>
                          {space.myRole ?? 'MEMBER'}
                        </Text>

                        {space.hasActiveSession ? (
                          <View style={styles.liveBadge}>
                            <View style={styles.liveDot} />
                            <Text style={styles.liveText}>
                              LIVE
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text
                        style={styles.miniSpaceName}
                        numberOfLines={1}
                      >
                        {space.name}
                      </Text>

                      <Text style={styles.miniSpaceMeta}>
                        {space.memberCount} members
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </View>

            {/* CONTENT TABS */}

            <View style={styles.contentSection}>
              <View style={styles.tabsContainer}>
                {PROFILE_TABS.map((tab) => {
                  const active = selectedTab === tab.id;

                  return (
                    <Pressable
                      key={tab.id}
                      onPress={() => handleProfileTab(tab.id)}
                      style={styles.tabItem}
                    >
                      <Text
                        style={[
                          styles.tabText,
                          active && styles.tabTextActive,
                        ]}
                      >
                        {tab.label}
                      </Text>

                      {active ? (
                        <View style={styles.tabIndicator} />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>

              {renderTabContent()}
            </View>

            {/* SESSION HISTORY */}

            {historyItems.length > 0 ? (
              <View style={styles.historySection}>
                <SectionTitle title="Recent Sessions" />

                <View style={styles.historyCard}>
                  {historyItems.slice(0, 4).map((hist, idx) => (
                    <Pressable
                      key={hist.sessionId}
                      onPress={() =>
                        router.push({
                          pathname: '/party/[spaceId]',
                          params: { spaceId: hist.spaceId },
                        })
                      }
                      style={[
                        styles.historyRow,
                        idx > 0 && styles.historyDivider,
                      ]}
                    >
                      <View style={styles.historyIcon}>
                        <Radio
                          size={17}
                          color={BRAND.primary}
                        />
                      </View>

                      <View style={styles.historyCopy}>
                        <Text
                          style={styles.historyTitle}
                          numberOfLines={1}
                        >
                          {hist.title || hist.spaceName}
                        </Text>

                        <Text
                          style={styles.historySub}
                          numberOfLines={1}
                        >
                          {hist.spaceName} · {hist.myRole}
                        </Text>
                      </View>

                      <ChevronRight
                        size={17}
                        color={BRAND.muted}
                      />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {/* ACCOUNT SHORTCUTS */}

            <View style={styles.accountSection}>
              <SectionTitle title="Account & Activity" />

              <View style={styles.accountCard}>
                {[
                  {
                    label: 'Notifications & Invites',
                    meta:
                      unreadNotifs + pendingInvites > 0
                        ? `${unreadNotifs + pendingInvites} updates`
                        : 'Inbox clear',
                    icon: Bell,
                    route: '/activity/invitations',
                  },
                  {
                    label: 'Families',
                    meta: 'Community squads',
                    icon: Shield,
                    route: '/family',
                  },
                  {
                    label: 'Transaction History',
                    meta: 'Diamond transactions',
                    icon: History,
                    route: '/wallet/transactions',
                  },
                  {
                    label: 'Friends & Requests',
                    meta: 'Your connections',
                    icon: Users,
                    route: '/friends',
                  },
                  {
                    label: 'Invitations',
                    meta: `${pendingInvites} pending`,
                    icon: Mail,
                    route: '/activity/invitations',
                  },
                ].map((item, index) => {
                  const Icon = item.icon;

                  return (
                    <Pressable
                      key={item.label}
                      onPress={() => router.push(item.route as any)}
                      style={[
                        styles.accountRow,
                        index > 0 && styles.accountDivider,
                      ]}
                    >
                      <View style={styles.accountLeft}>
                        <View style={styles.accountIcon}>
                          <Icon
                            size={18}
                            color={BRAND.primary}
                          />
                        </View>

                        <Text style={styles.accountLabel}>
                          {item.label}
                        </Text>
                      </View>

                      <View style={styles.accountRight}>
                        <Text style={styles.accountMeta}>
                          {item.meta}
                        </Text>

                        <ChevronRight
                          size={17}
                          color={BRAND.muted}
                        />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>

          </ScrollView>
        </>
      ) : null}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  statePad: {
    padding: spacing[2],
  },

  scroll: {
    paddingBottom: spacing[4],
  },

  // HERO

  hero: {
    height: 218,
    overflow: 'hidden',
    position: 'relative',
  },

  topControls: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 2,
  },

  settingsButton: {
    width: 39,
    height: 39,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.65)',
  },

  heroDecoration: {
    position: 'absolute',
    right: 30,
    bottom: 65,
    width: 31,
    height: 31,
    borderRadius: 16,
    backgroundColor: 'rgba(74,25,66,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // PROFILE CARD

  identityCard: {
    marginHorizontal: 14,
    marginTop: -75,
    paddingHorizontal: 17,
    paddingTop: 0,
    paddingBottom: 18,
    backgroundColor: BRAND.card,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: '#F8EDF1',
    elevation: 3,
    shadowColor: '#6A183B',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    zIndex: 2,
  },

  identityTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    minHeight: 88,
  },

  avatarContainer: {
    marginTop: -23,
    padding: 3,
    borderRadius: 45,
    backgroundColor: '#FFFFFF',
  },

  verifyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: BRAND.lightRose,
    marginTop: 13,
  },

  verifyText: {
    fontSize: 11,
    color: BRAND.primary,
    fontWeight: '700',
  },

  identityInfo: {
    gap: 5,
    marginTop: 3,
  },

  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },

  displayName: {
    fontSize: 21,
    fontWeight: '800',
    color: BRAND.text,
  },

  username: {
    fontSize: 13,
    fontWeight: '600',
    color: BRAND.primary,
  },

  bioText: {
    fontSize: 12,
    lineHeight: 18,
    color: BRAND.secondaryText,
    marginTop: 3,
  },

  userMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 11,
  },

  userId: {
    fontSize: 11,
    color: BRAND.muted,
    fontWeight: '500',
  },

  userMetaText: {
    fontSize: 11,
    color: BRAND.muted,
  },

  metaDot: {
    height: 3,
    width: 3,
    borderRadius: 2,
    backgroundColor: BRAND.muted,
  },

  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 7,
  },

  levelBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: '#FFF0D8',
  },

  levelBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#A56B1C',
  },

  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: '#FBEAF0',
  },

  badgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: BRAND.secondary,
  },

  // STATISTICS

  statsCard: {
    marginHorizontal: 14,
    marginTop: 12,
    paddingVertical: 15,
    paddingHorizontal: 7,
    borderRadius: 17,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BRAND.border,
    flexDirection: 'row',
    alignItems: 'center',
    elevation: 1,
  },

  statItem: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },

  statValue: {
    fontSize: 20,
    fontWeight: '800',
    color: BRAND.text,
    ...tabularNums,
  },

  statLabel: {
    fontSize: 11,
    color: BRAND.muted,
    fontWeight: '500',
  },

  statDivider: {
    width: 1,
    height: 30,
    backgroundColor: BRAND.border,
  },

  // CLOSE FRIENDS

  closeFriendsCard: {
    marginHorizontal: 14,
    marginTop: 13,
    padding: 15,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BRAND.border,
  },

  closeFriendsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  closeFriendsTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },

  closeFriendsTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: BRAND.text,
  },

  closeFriendsCount: {
    fontSize: 11,
    color: BRAND.muted,
    fontWeight: '600',
  },

  closeFriendsEmpty: {
    marginTop: 13,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: BRAND.border,
    backgroundColor: '#FFFBFC',
    padding: 12,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },

  closeFriendsEmptyText: {
    flex: 1,
    fontSize: 11,
    color: BRAND.muted,
    lineHeight: 16,
  },

  // SECTIONS

  menuSection: {
    marginTop: 23,
    marginHorizontal: 14,
  },

  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },

  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: BRAND.text,
  },

  sectionAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },

  sectionActionText: {
    fontSize: 12,
    color: BRAND.primary,
    fontWeight: '700',
  },

  // MENU GRID

  menuCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 17,
    borderWidth: 1,
    borderColor: BRAND.border,
    paddingHorizontal: 9,
    paddingVertical: 17,
  },

  menuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    rowGap: 19,
  },

  menuItem: {
    width: '25%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },

  menuItemPressed: {
    opacity: 0.65,
    transform: [{ scale: 0.96 }],
  },

  menuIconBox: {
    width: 43,
    height: 43,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },

  menuItemLabel: {
    fontSize: 11,
    color: BRAND.text,
    fontWeight: '600',
  },

  // SPACES

  spacesSection: {
    marginTop: 23,
    marginHorizontal: 14,
  },

  emptySpaceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: BRAND.border,
    padding: 14,
  },

  emptySpaceIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: BRAND.lightRose,
    alignItems: 'center',
    justifyContent: 'center',
  },

  emptySpaceCopy: {
    flex: 1,
    gap: 4,
  },

  emptySpaceTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: BRAND.text,
  },

  emptySpaceSub: {
    fontSize: 11,
    lineHeight: 16,
    color: BRAND.secondaryText,
  },

  spacesRail: {
    gap: 10,
  },

  miniSpaceCard: {
    width: 165,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BRAND.border,
    padding: 12,
    gap: 8,
  },

  cardPressed: {
    borderColor: BRAND.primary,
    opacity: 0.85,
  },

  miniSpaceTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  miniRolePill: {
    fontSize: 9,
    fontWeight: '800',
    color: BRAND.secondary,
    backgroundColor: BRAND.lightRose,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 6,
  },

  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },

  liveDot: {
    height: 6,
    width: 6,
    borderRadius: 4,
    backgroundColor: BRAND.accent,
  },

  liveText: {
    fontSize: 9,
    fontWeight: '800',
    color: BRAND.accent,
  },

  miniSpaceName: {
    fontSize: 13,
    fontWeight: '800',
    color: BRAND.text,
  },

  miniSpaceMeta: {
    fontSize: 11,
    color: BRAND.muted,
  },

  // CONTENT TABS

  contentSection: {
    marginTop: 25,
    marginHorizontal: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 17,
    borderWidth: 1,
    borderColor: BRAND.border,
    overflow: 'hidden',
  },

  tabsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingTop: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#F5E9EE',
  },

  tabItem: {
    minWidth: 65,
    alignItems: 'center',
    gap: 9,
  },

  tabText: {
    fontSize: 13,
    color: '#A99AA1',
    fontWeight: '500',
  },

  tabTextActive: {
    color: BRAND.primary,
    fontWeight: '800',
  },

  tabIndicator: {
    width: 27,
    height: 3,
    backgroundColor: BRAND.primary,
    borderRadius: 3,
  },

  // EMPTY CONTENT

  emptyContent: {
    alignItems: 'center',
    paddingHorizontal: 25,
    paddingVertical: 28,
  },

  emptyIllustration: {
    width: 76,
    height: 76,
    borderRadius: 25,
    backgroundColor: BRAND.lightRose,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 15,
  },

  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: BRAND.text,
    textAlign: 'center',
  },

  emptyDescription: {
    fontSize: 12,
    lineHeight: 19,
    color: BRAND.muted,
    textAlign: 'center',
    marginTop: 7,
  },

  createMomentButton: {
    marginTop: 17,
    backgroundColor: BRAND.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 17,
    paddingVertical: 11,
    borderRadius: 22,
  },

  createMomentText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },

  outlineAction: {
    marginTop: 15,
    paddingHorizontal: 17,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: BRAND.primary,
    borderRadius: 20,
  },

  outlineActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: BRAND.primary,
  },

  // PROFILE DETAILS TAB

  profileDetails: {
    padding: 16,
  },

  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 15,
    paddingVertical: 12,
  },

  detailLabel: {
    fontSize: 12,
    color: BRAND.muted,
    fontWeight: '600',
  },

  detailValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: 12,
    color: BRAND.text,
    fontWeight: '600',
  },

  detailDivider: {
    height: 1,
    backgroundColor: '#F5E9EE',
  },

  editDetailsButton: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    padding: 12,
    backgroundColor: BRAND.lightRose,
    borderRadius: 12,
  },

  editDetailsText: {
    fontSize: 12,
    color: BRAND.primary,
    fontWeight: '800',
  },

  // HISTORY

  historySection: {
    marginTop: 23,
    marginHorizontal: 14,
  },

  historyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: BRAND.border,
    overflow: 'hidden',
  },

  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 13,
    gap: 11,
  },

  historyDivider: {
    borderTopWidth: 1,
    borderTopColor: '#F5E9EE',
  },

  historyIcon: {
    width: 35,
    height: 35,
    borderRadius: 11,
    backgroundColor: BRAND.lightRose,
    alignItems: 'center',
    justifyContent: 'center',
  },

  historyCopy: {
    flex: 1,
    gap: 4,
  },

  historyTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: BRAND.text,
  },

  historySub: {
    fontSize: 10,
    color: BRAND.muted,
  },

  // ACCOUNT

  accountSection: {
    marginTop: 23,
    marginHorizontal: 14,
  },

  accountCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BRAND.border,
    overflow: 'hidden',
  },

  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 13,
    paddingVertical: 13,
    gap: 8,
  },

  accountDivider: {
    borderTopWidth: 1,
    borderTopColor: '#F5E9EE',
  },

  accountLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },

  accountIcon: {
    width: 35,
    height: 35,
    borderRadius: 11,
    backgroundColor: BRAND.lightRose,
    alignItems: 'center',
    justifyContent: 'center',
  },

  accountLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: BRAND.text,
  },

  accountRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },

  accountMeta: {
    fontSize: 10,
    color: BRAND.muted,
  },
});
