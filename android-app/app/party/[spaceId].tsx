import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Crown,
  Globe,
  History,
  Link2,
  Lock,
  Mic,
  Radio,
  Settings,
  Share2,
  Shield,
  Sliders,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  radii,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';
import {
  SPACE_CATEGORIES,
  type HostLeavePolicy,
  type SpaceCategory,
  type SpaceJoinPolicy,
  type SpaceMemberItem,
  type SpaceRole,
  type SpaceVisibility,
} from '@/types/api';

type SpaceSectionTab = 'about' | 'members' | 'requests' | 'history';

export default function SpaceProfileScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { spaceId = '' } = useLocalSearchParams<{ spaceId: string }>();
  const { user } = useSession();
  const { subscribeSpace, unsubscribeSpace } = useMessaging();

  const [activeTab, setActiveTab] = useState<SpaceSectionTab>('about');
  const [feedbackBanner, setFeedbackBanner] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const [memberActionTarget, setMemberActionTarget] = useState<SpaceMemberItem | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [joinReqModalOpen, setJoinReqModalOpen] = useState(false);
  const [joinReqMessage, setJoinReqMessage] = useState('');
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [generatedInviteToken, setGeneratedInviteToken] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Settings form draft state
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftCategory, setDraftCategory] = useState<SpaceCategory>('general');
  const [draftVisibility, setDraftVisibility] = useState<SpaceVisibility>('PUBLIC');
  const [draftJoinPolicy, setDraftJoinPolicy] = useState<SpaceJoinPolicy>('OPEN');
  const [draftHostPolicy, setDraftHostPolicy] = useState<HostLeavePolicy>('transfer');
  const [draftAllowGuests, setDraftAllowGuests] = useState(true);

  useEffect(() => {
    if (!spaceId) return;
    subscribeSpace(spaceId);
    return () => unsubscribeSpace(spaceId);
  }, [spaceId, subscribeSpace, unsubscribeSpace]);

  const spaceQuery = useQuery({
    queryKey: ['space', spaceId],
    queryFn: () => api.getSpace(spaceId),
    enabled: Boolean(spaceId),
  });

  const space = spaceQuery.data?.space;
  const permissions = useMemo(() => new Set(space?.permissions ?? []), [space?.permissions]);
  const canApproveRequests = permissions.has('space.members.approve_requests');
  const canInvite = permissions.has('space.members.invite');
  const canManageSettings = permissions.has('space.update');
  const canArchive = permissions.has('space.archive');
  const canStartSession = permissions.has('space.session.start');

  const membersQuery = useQuery({
    queryKey: ['space', spaceId, 'members'],
    queryFn: () => api.listSpaceMembers(spaceId, { limit: 50 }),
    enabled: Boolean(spaceId && space && activeTab === 'members'),
  });

  const historyQuery = useQuery({
    queryKey: ['space', spaceId, 'sessions'],
    queryFn: () => api.listSpaceSessions(spaceId, { limit: 30 }),
    enabled: Boolean(spaceId && space && activeTab === 'history'),
  });

  const activityQuery = useQuery({
    queryKey: ['space', spaceId, 'activity'],
    queryFn: () => api.listSpaceActivity(spaceId, { limit: 20 }),
    enabled: Boolean(spaceId && space && activeTab === 'about'),
  });

  const joinRequestsQuery = useQuery({
    queryKey: ['space', spaceId, 'join-requests'],
    queryFn: () => api.listSpaceJoinRequests(spaceId),
    enabled: Boolean(spaceId && canApproveRequests && activeTab === 'requests'),
  });

  const spaceInvitesQuery = useQuery({
    queryKey: ['space', spaceId, 'invitations'],
    queryFn: () => api.listSpaceInvitations(spaceId),
    enabled: Boolean(spaceId && (canApproveRequests || canInvite) && (activeTab === 'requests' || inviteOpen)),
  });

  const friendsQuery = useQuery({
    queryKey: ['friends'],
    queryFn: () => api.listFriends({ limit: 40 }),
    enabled: inviteOpen,
  });

  const invalidateSpaceAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId] });
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId, 'members'] });
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId, 'sessions'] });
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId, 'join-requests'] });
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId, 'invitations'] });
    void queryClient.invalidateQueries({ queryKey: ['space', spaceId, 'activity'] });
    void queryClient.invalidateQueries({ queryKey: ['spaces'] });
  }, [queryClient, spaceId]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        spaceQuery.refetch(),
        activeTab === 'members' ? membersQuery.refetch() : Promise.resolve(),
        activeTab === 'history' ? historyQuery.refetch() : Promise.resolve(),
        activeTab === 'requests' && canApproveRequests ? joinRequestsQuery.refetch() : Promise.resolve(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [activeTab, canApproveRequests, historyQuery, joinRequestsQuery, membersQuery, spaceQuery]);

  const joinSpaceMutation = useMutation({
    mutationFn: () => api.joinSpace(spaceId),
    onSuccess: () => {
      setFeedbackBanner({ tone: 'ok', text: 'Joined permanent Space!' });
      invalidateSpaceAll();
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const leaveSpaceMutation = useMutation({
    mutationFn: () => api.leaveSpace(spaceId),
    onSuccess: () => {
      setSettingsOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      router.replace('/(tabs)/party');
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const requestJoinMutation = useMutation({
    mutationFn: () => api.createSpaceJoinRequest(spaceId, joinReqMessage.trim() || undefined),
    onSuccess: () => {
      setJoinReqModalOpen(false);
      setJoinReqMessage('');
      setFeedbackBanner({ tone: 'ok', text: 'Join request submitted for review.' });
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const startSessionMutation = useMutation({
    mutationFn: () =>
      api.startSpaceSession(spaceId, {
        title: space?.name,
        // maxSpeakers: space?.defaultMaxSpeakers ?? 8,
        // maxParticipants: space?.defaultMaxParticipants ?? 50,
        hostLeavePolicy: space?.defaultHostLeavePolicy ?? 'transfer',
      }),
    onSuccess: (res) => {
      invalidateSpaceAll();
      router.push({
        pathname: '/room/[sessionId]',
        params: { sessionId: res.session.id, spaceId },
      });
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const memberRoleMutation = useMutation({
    mutationFn: ({ targetUserId, role }: { targetUserId: string; role: Exclude<SpaceRole, 'OWNER'> }) =>
      api.changeSpaceMemberRole(spaceId, targetUserId, role),
    onSuccess: () => {
      setMemberActionTarget(null);
      setFeedbackBanner({ tone: 'ok', text: 'Permanent Space role updated.' });
      invalidateSpaceAll();
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({ targetUserId, ban }: { targetUserId: string; ban: boolean }) =>
      api.removeSpaceMember(spaceId, targetUserId, { ban, reason: ban ? 'Banned by Space mod' : undefined }),
    onSuccess: (_, vars) => {
      setMemberActionTarget(null);
      setFeedbackBanner({
        tone: 'ok',
        text: vars.ban ? 'Member banned from Space.' : 'Member removed from Space.',
      });
      invalidateSpaceAll();
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const transferOwnerMutation = useMutation({
    mutationFn: (targetUserId: string) => api.transferSpaceOwnership(spaceId, targetUserId),
    onSuccess: () => {
      setMemberActionTarget(null);
      setFeedbackBanner({ tone: 'ok', text: 'Space ownership transferred cleanly.' });
      invalidateSpaceAll();
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const reviewRequestMutation = useMutation({
    mutationFn: async ({ requestId, approve }: { requestId: string; approve: boolean }) => {
      if (approve) {
        await api.approveSpaceJoinRequest(requestId);
      } else {
        await api.rejectSpaceJoinRequest(requestId);
      }
    },
    onSuccess: () => {
      invalidateSpaceAll();
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const createInviteMutation = useMutation({
    mutationFn: (targetUserId?: string) =>
      api.createSpaceInvitation(spaceId, {
        ...(targetUserId ? { targetUserId } : { maxUses: 25, expiresInMinutes: 1440 }),
      }),
    onSuccess: (res, targetUserId) => {
      invalidateSpaceAll();
      if (res.invitationToken) {
        setGeneratedInviteToken(res.invitationToken);
      } else if (targetUserId) {
        setFeedbackBanner({ tone: 'ok', text: 'Space invitation sent.' });
      }
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const updateSettingsMutation = useMutation({
    mutationFn: () =>
      api.updateSpace(spaceId, {
        name: draftName.trim(),
        description: draftDesc.trim() || null,
        category: draftCategory,
        visibility: draftVisibility,
        defaultHostLeavePolicy: draftHostPolicy,
        settings: {
          joinPolicy: draftJoinPolicy,
          discoverable: draftVisibility === 'PUBLIC',
          allowGuestSessionJoin: draftAllowGuests,
        },
      }),
    onSuccess: () => {
      setSettingsOpen(false);
      setFeedbackBanner({ tone: 'ok', text: 'Space settings updated.' });
      invalidateSpaceAll();
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const archiveMutation = useMutation({
    mutationFn: () => api.archiveSpace(spaceId),
    onSuccess: () => {
      setConfirmArchiveOpen(false);
      setSettingsOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      router.replace('/(tabs)/party');
    },
    onError: (err) => setFeedbackBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const openSettingsSheet = () => {
    if (!space) return;
    setDraftName(space.name);
    setDraftDesc(space.description ?? '');
    setDraftCategory(space.category);
    setDraftVisibility(space.visibility);
    setDraftJoinPolicy(space.settings.joinPolicy);
    setDraftHostPolicy(space.defaultHostLeavePolicy);
    setDraftAllowGuests(space.settings.allowGuestSessionJoin);
    setSettingsOpen(true);
  };

  const handleShareSpace = async () => {
    if (!space) return;
    await Share.share({
      message: `Join my Tweo Space "${space.name}"!${generatedInviteToken ? `\nInvite link: tweo://join/${generatedInviteToken}` : ''}`,
    }).catch(() => { });
  };

  if (spaceQuery.isPending) {
    return (
      <StudioBackdrop>
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
          <Pressable onPress={() => router.back()} style={styles.circleBtn}>
            <ArrowLeft size={20} color={colors.text.primary} />
          </Pressable>
          <Text style={styles.topTitle}>Space</Text>
        </View>
        <View style={styles.pad}>
          <StateView kind="loading" rows={4} />
        </View>
      </StudioBackdrop>
    );
  }

  if (spaceQuery.isError || !space) {
    const isPrivErr =
      spaceQuery.error instanceof ApiError &&
      spaceQuery.error.code === 'PRIVATE_SPACE_FORBIDDEN';

    return (
      <StudioBackdrop>
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/party'))}
            style={styles.circleBtn}
          >
            <ArrowLeft size={20} color={colors.text.primary} />
          </Pressable>
          <Text style={styles.topTitle}>Private Space</Text>
        </View>
        <View style={styles.pad}>
          {isPrivErr ? (
            <View style={styles.privateGateCard}>
              <Lock size={28} color={brandColors.primary} />
              <Text style={styles.privateTitle}>Private Community Space</Text>
              <Text style={styles.privateBody}>
                You need membership approval or an invitation from the Space host to view details or join voice sessions.
              </Text>
              <TextInput
                value={joinReqMessage}
                onChangeText={setJoinReqMessage}
                placeholder="Optional note to the Space owner..."
                placeholderTextColor={colors.text.muted}
                style={styles.reqNoteInput}
              />
              <Pressable
                disabled={requestJoinMutation.isPending}
                onPress={() => requestJoinMutation.mutate()}
                style={styles.reqSubmitBtn}
              >
                <Text style={styles.reqSubmitText}>
                  {requestJoinMutation.isPending ? 'Sending...' : 'Request to Join'}
                </Text>
              </Pressable>
              {feedbackBanner ? <Text style={styles.okNotice}>{feedbackBanner.text}</Text> : null}
            </View>
          ) : (
            <StateView
              kind="error"
              title="Space unavailable"
              body={getErrorMessage(spaceQuery.error)}
              actionLabel="Retry"
              onAction={() => void spaceQuery.refetch()}
            />
          )}
        </View>
      </StudioBackdrop>
    );
  }

  const members = membersQuery.data?.members ?? [];
  const sessionsHistory = historyQuery.data?.sessions ?? [];
  const pendingRequests = joinRequestsQuery.data?.requests ?? [];
  const spaceInvites = spaceInvitesQuery.data?.invitations ?? [];
  const isOwner = space.myRole === 'OWNER';

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/party'))}
          style={styles.circleBtn}
        >
          <ArrowLeft size={20} color={colors.text.primary} />
        </Pressable>
        <Text style={styles.topTitle} numberOfLines={1}>
          {space.name}
        </Text>
        <View style={styles.topRightRow}>
          {canInvite ? (
            <Pressable onPress={() => setInviteOpen(true)} style={styles.circleBtn}>
              <UserPlus size={18} color={brandColors.primary} />
            </Pressable>
          ) : null}
          <Pressable onPress={() => void handleShareSpace()} style={styles.circleBtn}>
            <Share2 size={18} color={colors.text.primary} />
          </Pressable>
          {space.myRole ? (
            <Pressable onPress={openSettingsSheet} style={styles.circleBtn}>
              <Settings size={18} color={colors.text.primary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {feedbackBanner ? (
        <Pressable
          onPress={() => setFeedbackBanner(null)}
          style={[
            styles.bannerStrip,
            feedbackBanner.tone === 'error' ? styles.bannerError : styles.bannerOk,
          ]}
        >
          <Text
            style={[
              styles.bannerText,
              { color: feedbackBanner.tone === 'error' ? colors.status.danger : colors.status.success },
            ]}
          >
            {feedbackBanner.text}
          </Text>
        </Pressable>
      ) : null}

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={brandColors.primary}
          />
        }
      >
        {/* Community Identity Header Card */}
        <SoftGradientSurface
          colors={gradients.heroBerry.colors}
          start={gradients.heroBerry.start}
          end={gradients.heroBerry.end}
          borderRadius={radii.lg}
          style={styles.heroBanner}
        >
          <View style={styles.heroPills}>
            <View style={styles.heroPill}>
              {space.visibility === 'PUBLIC' ? (
                <Globe size={12} color="#FFFFFF" />
              ) : (
                <Lock size={12} color="#FFFFFF" />
              )}
              <Text style={styles.heroPillText}>{space.visibility}</Text>
            </View>
            <View style={styles.heroPill}>
              <Text style={styles.heroPillText}>#{space.category}</Text>
            </View>
            {space.myRole ? (
              <View style={styles.roleBadgeHero}>
                <Text style={styles.roleBadgeHeroText}>SPACE ROLE: {space.myRole}</Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.heroName}>{space.name}</Text>
          {space.description ? (
            <Text style={styles.heroDesc}>{space.description}</Text>
          ) : null}

          <View style={styles.ownerBar}>
            <Pressable
              onPress={() => router.push({ pathname: '/users/[id]', params: { id: space.owner.id } })}
              style={styles.ownerLink}
            >
              <AvatarWithPresence name={space.owner.displayName} avatarId={space.owner.avatarId} size={34} />
              <Text style={styles.ownerText}>
                Owner @{space.owner.username || space.owner.displayName}
              </Text>
            </Pressable>
            <Text style={[styles.memberStat, tabularNums]}>{space.memberCount} members</Text>
          </View>
        </SoftGradientSurface>

        {/* Active Voice Session or Start Session CTA */}
        {space.activeSession ? (
          <SoftGradientSurface
            colors={gradients.stagePlum.colors}
            start={gradients.stagePlum.start}
            end={gradients.stagePlum.end}
            borderRadius={radii.lg}
            style={styles.liveSessionCard}
          >
            <View style={styles.liveSessionTop}>
              <View style={styles.liveIndicator}>
                <AudioWaveform
                  active
                  barCount={4}
                  height={14}
                  barWidth={2.5}
                  gap={2}
                  activeColor={colors.status.live}
                />
                <Text style={styles.liveIndicatorText}>
                  LIVE VOICE SESSION · {space.activeSession.status}
                </Text>
              </View>
              <Text style={[styles.liveListenersCount, tabularNums]}>
                {space.activeSession.participantCount} inside
              </Text>
            </View>

            <Text style={styles.liveSessionTitle}>
              {space.activeSession.title || space.name}
            </Text>

            <Pressable
              onPress={() =>
                router.push({
                  pathname: '/room/preview',
                  params: { sessionId: space.activeSession!.id, spaceId: space.id },
                })
              }
              style={({ pressed }) => [styles.joinLiveBtn, pressed && styles.btnPressed]}
            >
              <Radio size={17} color="#FFFFFF" />
              <Text style={styles.joinLiveBtnText}>Preview & Join Live Audio</Text>
            </Pressable>
          </SoftGradientSurface>
        ) : (
          <View style={styles.noLiveCard}>
            <View style={styles.noLiveCopy}>
              <Text style={styles.noLiveTitle}>No Live Audio Session Right Now</Text>
              <Text style={styles.noLiveDesc}>
                This permanent Space stays open anytime. Start a fresh voice session or explore members below.
              </Text>
            </View>
            <View style={styles.noLiveActions}>
              {canStartSession ? (
                <Pressable
                  disabled={startSessionMutation.isPending}
                  onPress={() => startSessionMutation.mutate()}
                  style={({ pressed }) => [styles.startSessionWrap, pressed && styles.btnPressed]}
                >
                  <SoftGradientSurface
                    colors={gradients.heroBerry.colors}
                    start={gradients.heroBerry.start}
                    end={gradients.heroBerry.end}
                    borderRadius={radii.md}
                    style={styles.startSessionBtn}
                  >
                    {startSessionMutation.isPending ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Mic size={16} color="#FFFFFF" />
                        <Text style={styles.startSessionText}>Start Voice Session</Text>
                      </>
                    )}
                  </SoftGradientSurface>
                </Pressable>
              ) : null}

              {!space.myRole ? (
                space.settings.joinPolicy === 'OPEN' ? (
                  <Pressable
                    disabled={joinSpaceMutation.isPending}
                    onPress={() => joinSpaceMutation.mutate()}
                    style={styles.joinSpaceBtn}
                  >
                    <Users size={15} color={brandColors.secondaryText} />
                    <Text style={styles.joinSpaceText}>
                      {joinSpaceMutation.isPending ? 'Joining...' : 'Join Permanent Space'}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => setJoinReqModalOpen(true)}
                    style={styles.joinSpaceBtn}
                  >
                    <UserPlus size={15} color={brandColors.secondaryText} />
                    <Text style={styles.joinSpaceText}>Request to Join</Text>
                  </Pressable>
                )
              ) : null}
            </View>
          </View>
        )}

        {/* Section Tabs */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.secTabRow}>
          {(
            [
              { key: 'about', label: 'About' },
              { key: 'members', label: `Members (${space.memberCount})` },
              { key: 'history', label: 'Session History' },
              ...(canApproveRequests || canInvite ? [{ key: 'requests', label: 'Requests & Invites' }] : []),
            ] as ReadonlyArray<{ key: SpaceSectionTab; label: string }>
          ).map((t) => {
            const selected = activeTab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setActiveTab(t.key)}
                style={[styles.secTabChip, selected && styles.secTabChipActive]}
              >
                <Text style={[styles.secTabText, selected && styles.secTabTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Tab Body */}
        {activeTab === 'about' ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Community Rules & Defaults</Text>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Join Policy</Text>
              <Text style={styles.kvVal}>{space.settings.joinPolicy}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Guest Voice Access</Text>
              <Text style={styles.kvVal}>
                {space.settings.allowGuestSessionJoin ? 'Allowed in public sessions' : 'Members only'}
              </Text>
            </View>
            {/* <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Speaker Stage</Text>
              <Text style={styles.kvVal}>{space.defaultMaxSpeakers} microphone seats</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={styles.kvKey}>Host Leave Policy</Text>
              <Text style={styles.kvVal}>{space.defaultHostLeavePolicy}</Text>
            </View> */}
            {space.language ? (
              <View style={styles.kvRow}>
                <Text style={styles.kvKey}>Primary Language</Text>
                <Text style={styles.kvVal}>{space.language}</Text>
              </View>
            ) : null}

            {(activityQuery.data?.events ?? []).length > 0 ? (
              <View style={styles.activityList}>
                <Text style={styles.subHeading}>RECENT SPACE TIMELINE</Text>
                {(activityQuery.data?.events ?? []).slice(0, 6).map((evt) => (
                  <View key={evt.id} style={styles.activityItem}>
                    <Text style={styles.activityEvent}>{evt.eventType}</Text>
                    <Text style={styles.activityTime}>
                      {new Date(evt.createdAt).toLocaleDateString()}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {activeTab === 'members' ? (
          <View style={styles.sectionCard}>
            {membersQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : (
              members.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    if (
                      m.userId !== user?.id &&
                      (permissions.has('space.members.change_role') ||
                        permissions.has('space.members.remove'))
                    ) {
                      setMemberActionTarget(m);
                    } else {
                      router.push({ pathname: '/users/[id]', params: { id: m.userId } });
                    }
                  }}
                  style={styles.memberRow}
                >
                  <AvatarWithPresence name={m.displayName} avatarId={m.avatarId} size={42} online={m.isOnline} />
                  <View style={styles.memberCopy}>
                    <Text style={styles.memberName}>{m.displayName || m.username}</Text>
                    <Text style={styles.memberHandle}>@{m.username}</Text>
                  </View>
                  <View style={styles.memberRoleBadge}>
                    <Text style={styles.memberRoleText}>{m.role}</Text>
                  </View>
                </Pressable>
              ))
            )}
          </View>
        ) : null}

        {activeTab === 'history' ? (
          <View style={styles.sectionCard}>
            {historyQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : sessionsHistory.length === 0 ? (
              <Text style={styles.emptySectionText}>
                No voice sessions recorded yet. Start the first live session above!
              </Text>
            ) : (
              sessionsHistory.map((sess) => (
                <View key={sess.id} style={styles.historyRow}>
                  <History size={16} color={brandColors.primary} />
                  <View style={styles.historyCopy}>
                    <Text style={styles.historyTitle}>{sess.title || space.name}</Text>
                    <Text style={styles.historyMeta}>
                      Status: {sess.status} · {sess.participantCount} active ·{' '}
                      {new Date(sess.createdAt).toLocaleDateString()}
                    </Text>
                  </View>
                  {sess.status !== 'CLOSED' ? (
                    <Pressable
                      onPress={() =>
                        router.push({
                          pathname: '/room/preview',
                          params: { sessionId: sess.id, spaceId: space.id },
                        })
                      }
                      style={styles.smallPrimaryPill}
                    >
                      <Text style={styles.smallPrimaryText}>Join</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))
            )}
          </View>
        ) : null}

        {activeTab === 'requests' ? (
          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Pending Join Requests</Text>
            {joinRequestsQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : pendingRequests.length === 0 ? (
              <Text style={styles.emptySectionText}>No pending join requests right now.</Text>
            ) : (
              pendingRequests.map((req) => (
                <View key={req.id} style={styles.reqItemRow}>
                  <AvatarWithPresence name={req.user.displayName} avatarId={req.user.avatarId} size={40} />
                  <View style={styles.memberCopy}>
                    <Text style={styles.memberName}>{req.user.displayName}</Text>
                    <Text style={styles.memberHandle}>
                      @{req.user.username}
                      {req.message ? ` · "${req.message}"` : ''}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => reviewRequestMutation.mutate({ requestId: req.id, approve: true })}
                    style={styles.approveCircle}
                  >
                    <Check size={15} color="#FFFFFF" />
                  </Pressable>
                  <Pressable
                    onPress={() => reviewRequestMutation.mutate({ requestId: req.id, approve: false })}
                    style={styles.rejectCircle}
                  >
                    <X size={15} color={colors.status.danger} />
                  </Pressable>
                </View>
              ))
            )}

            <Text style={[styles.sectionTitle, { marginTop: spacing[2] }]}>Active Space Invitations</Text>
            {spaceInvites.length === 0 ? (
              <Text style={styles.emptySectionText}>No pending invitations.</Text>
            ) : (
              spaceInvites.map((inv) => (
                <View key={inv.id} style={styles.reqItemRow}>
                  <Link2 size={16} color={brandColors.primary} />
                  <View style={styles.memberCopy}>
                    <Text style={styles.memberName}>
                      {inv.inviteeUserId ? 'Direct invite' : 'Shareable invite link'} ({inv.proposedRole})
                    </Text>
                    <Text style={styles.memberHandle}>
                      Uses: {inv.usedCount}/{inv.maxUses} · {inv.status}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => void api.deleteSpaceInvitation(inv.id).then(invalidateSpaceAll)}
                    style={styles.rejectCircle}
                  >
                    <Trash2 size={14} color={colors.status.danger} />
                  </Pressable>
                </View>
              ))
            )}
          </View>
        ) : null}
      </ScrollView>

      {/* Member Moderation / Permanent Role Modal */}
      <Modal
        visible={Boolean(memberActionTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setMemberActionTarget(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setMemberActionTarget(null)}>
          <Pressable style={styles.bottomSheet} onPress={() => { }}>
            {memberActionTarget ? (
              <>
                <Text style={styles.sheetTitle}>
                  Manage @{memberActionTarget.username} ({memberActionTarget.role})
                </Text>
                <Pressable
                  onPress={() => {
                    const targetId = memberActionTarget.userId;
                    setMemberActionTarget(null);
                    router.push({ pathname: '/users/[id]', params: { id: targetId } });
                  }}
                  style={styles.sheetActionBtn}
                >
                  <Text style={styles.sheetActionText}>View Full Profile</Text>
                </Pressable>

                {isOwner && memberActionTarget.role !== 'OWNER' ? (
                  <Pressable
                    onPress={() => transferOwnerMutation.mutate(memberActionTarget.userId)}
                    style={styles.sheetActionBtn}
                  >
                    <Crown size={16} color={colors.status.coins} />
                    <Text style={styles.sheetActionText}>Transfer Space Ownership</Text>
                  </Pressable>
                ) : null}

                {permissions.has('space.members.change_role') && memberActionTarget.role !== 'OWNER' ? (
                  <View style={styles.roleChipsGrid}>
                    {(['ADMIN', 'MODERATOR', 'MEMBER', 'GUEST'] as const)
                      .filter((r) => isOwner || r !== 'ADMIN')
                      .map((roleOpt) => (
                        <Pressable
                          key={roleOpt}
                          onPress={() =>
                            memberRoleMutation.mutate({
                              targetUserId: memberActionTarget.userId,
                              role: roleOpt,
                            })
                          }
                          style={[
                            styles.rolePickChip,
                            memberActionTarget.role === roleOpt && styles.rolePickChipActive,
                          ]}
                        >
                          <Shield size={13} color={brandColors.secondaryText} />
                          <Text style={styles.rolePickText}>{roleOpt}</Text>
                        </Pressable>
                      ))}
                  </View>
                ) : null}

                {permissions.has('space.members.remove') && memberActionTarget.role !== 'OWNER' ? (
                  <View style={styles.dangerRow}>
                    <Pressable
                      onPress={() =>
                        removeMemberMutation.mutate({ targetUserId: memberActionTarget.userId, ban: false })
                      }
                      style={styles.removeBtn}
                    >
                      <Text style={styles.removeBtnText}>Remove</Text>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        removeMemberMutation.mutate({ targetUserId: memberActionTarget.userId, ban: true })
                      }
                      style={styles.banBtn}
                    >
                      <Text style={styles.banBtnText}>Ban from Space</Text>
                    </Pressable>
                  </View>
                ) : null}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Invite Friend or Create Link Modal */}
      <Modal
        visible={inviteOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setInviteOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setInviteOpen(false)}>
          <Pressable style={styles.bottomSheet} onPress={() => { }}>
            <Text style={styles.sheetTitle}>Invite to {space.name}</Text>

            <Pressable
              onPress={() => createInviteMutation.mutate(undefined)}
              style={styles.inviteLinkBtn}
            >
              <Link2 size={16} color="#FFFFFF" />
              <Text style={styles.inviteLinkBtnText}>Generate Shareable Invite Link</Text>
            </Pressable>

            {generatedInviteToken ? (
              <Pressable onPress={() => void handleShareSpace()} style={styles.generatedTokenBox}>
                <Text style={styles.generatedTokenText}>tweo://join/{generatedInviteToken}</Text>
                <Share2 size={15} color={brandColors.primary} />
              </Pressable>
            ) : null}

            <Text style={styles.subHeading}>INVITE FRIENDS DIRECTLY</Text>
            <ScrollView style={styles.friendsScroll}>
              {(friendsQuery.data?.friends ?? []).map((fr) => (
                <View key={fr.id} style={styles.reqItemRow}>
                  <AvatarWithPresence name={fr.displayName} avatarId={fr.avatarId} size={36} online={fr.isOnline} />
                  <View style={styles.memberCopy}>
                    <Text style={styles.memberName}>{fr.displayName}</Text>
                    <Text style={styles.memberHandle}>@{fr.username}</Text>
                  </View>
                  <Pressable
                    onPress={() => createInviteMutation.mutate(fr.id)}
                    style={styles.smallPrimaryPill}
                  >
                    <Text style={styles.smallPrimaryText}>Invite</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Request Join Message Modal */}
      <Modal
        visible={joinReqModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setJoinReqModalOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setJoinReqModalOpen(false)}>
          <Pressable style={styles.bottomSheet} onPress={() => { }}>
            <Text style={styles.sheetTitle}>Request Membership</Text>
            <TextInput
              value={joinReqMessage}
              onChangeText={setJoinReqMessage}
              placeholder="Introduce yourself to the host (optional)"
              placeholderTextColor={colors.text.muted}
              style={styles.reqNoteInput}
            />
            <Pressable
              onPress={() => requestJoinMutation.mutate()}
              style={styles.reqSubmitBtn}
            >
              <Text style={styles.reqSubmitText}>Send Request</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Settings & Archive Sheet */}
      <Modal
        visible={settingsOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSettingsOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSettingsOpen(false)}>
          <Pressable style={styles.bottomSheet} onPress={() => { }}>
            <View style={styles.sheetHeaderRow}>
              <Sliders size={18} color={brandColors.primary} />
              <Text style={styles.sheetTitle}>Space Management</Text>
            </View>

            {canManageSettings ? (
              <ScrollView style={styles.settingsScroll} contentContainerStyle={styles.settingsBody}>
                <Text style={styles.inputLabel}>Space Name</Text>
                <TextInput value={draftName} onChangeText={setDraftName} style={styles.sheetInput} />

                <Text style={styles.inputLabel}>Description</Text>
                <TextInput
                  value={draftDesc}
                  onChangeText={setDraftDesc}
                  multiline
                  style={[styles.sheetInput, { minHeight: 70 }]}
                />

                <Text style={styles.inputLabel}>Category</Text>
                <View style={styles.roleChipsGrid}>
                  {SPACE_CATEGORIES.map((c) => (
                    <Pressable
                      key={c}
                      onPress={() => setDraftCategory(c)}
                      style={[styles.rolePickChip, draftCategory === c && styles.rolePickChipActive]}
                    >
                      <Text style={styles.rolePickText}>#{c}</Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.inputLabel}>Visibility & Join Policy</Text>
                <View style={styles.roleChipsGrid}>
                  {(['PUBLIC', 'PRIVATE'] as const).map((v) => (
                    <Pressable
                      key={v}
                      onPress={() => setDraftVisibility(v)}
                      style={[styles.rolePickChip, draftVisibility === v && styles.rolePickChipActive]}
                    >
                      <Text style={styles.rolePickText}>{v}</Text>
                    </Pressable>
                  ))}
                  {(['OPEN', 'APPROVAL', 'INVITE_ONLY'] as const).map((jp) => (
                    <Pressable
                      key={jp}
                      onPress={() => setDraftJoinPolicy(jp)}
                      style={[styles.rolePickChip, draftJoinPolicy === jp && styles.rolePickChipActive]}
                    >
                      <Text style={styles.rolePickText}>{jp}</Text>
                    </Pressable>
                  ))}
                </View>

                <View style={styles.switchLine}>
                  <Text style={styles.sheetActionText}>Allow Guest Listeners</Text>
                  <Switch
                    value={draftAllowGuests}
                    onValueChange={setDraftAllowGuests}
                    trackColor={{ false: colors.border.default, true: brandColors.secondaryBorder }}
                    thumbColor={draftAllowGuests ? brandColors.primary : '#F4F4F5'}
                  />
                </View>

                <Pressable
                  disabled={updateSettingsMutation.isPending}
                  onPress={() => updateSettingsMutation.mutate()}
                  style={styles.reqSubmitBtn}
                >
                  <Text style={styles.reqSubmitText}>
                    {updateSettingsMutation.isPending ? 'Saving...' : 'Save Space Settings'}
                  </Text>
                </Pressable>
              </ScrollView>
            ) : null}

            <View style={styles.dangerRow}>
              <Pressable onPress={() => leaveSpaceMutation.mutate()} style={styles.removeBtn}>
                <Text style={styles.removeBtnText}>Leave Space</Text>
              </Pressable>
              {canArchive ? (
                <Pressable onPress={() => setConfirmArchiveOpen(true)} style={styles.banBtn}>
                  <Text style={styles.banBtnText}>Archive Space</Text>
                </Pressable>
              ) : null}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={confirmArchiveOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmArchiveOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setConfirmArchiveOpen(false)}>
          <Pressable style={styles.bottomSheet} onPress={() => { }}>
            <Text style={styles.sheetTitle}>Archive "{space.name}"?</Text>
            <Text style={styles.emptySectionText}>
              Archiving closes any live session immediately and hides this Space from discovery.
            </Text>
            <View style={styles.dangerRow}>
              <Pressable onPress={() => setConfirmArchiveOpen(false)} style={styles.removeBtn}>
                <Text style={styles.removeBtnText}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => archiveMutation.mutate()} style={styles.banBtn}>
                <Text style={styles.banBtnText}>
                  {archiveMutation.isPending ? 'Archiving...' : 'Confirm Archive'}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: {
    flex: 1,
    ...typography.h3,
    color: colors.text.primary,
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pad: { padding: spacing[2] },
  bannerStrip: {
    marginHorizontal: spacing[2],
    marginTop: spacing[1],
    padding: spacing.compact,
    borderRadius: radii.sm,
  },
  bannerError: { backgroundColor: colors.status.dangerBg },
  bannerOk: { backgroundColor: colors.status.successBg },
  bannerText: { ...typography.caption, fontWeight: fontWeights.semibold },
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
    paddingBottom: spacing[5],
  },
  heroBanner: {
    padding: spacing[2],
    gap: spacing[1],
  },
  heroPills: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.sm,
  },
  heroPillText: {
    ...typography.micro,
    color: '#FFFFFF',
  },
  roleBadgeHero: {
    backgroundColor: 'rgba(20, 11, 18, 0.38)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radii.sm,
  },
  roleBadgeHeroText: {
    ...typography.micro,
    color: '#FFFFFF',
  },
  heroName: {
    ...typography.h1,
    color: '#FFFFFF',
  },
  heroDesc: {
    ...typography.body,
    color: 'rgba(255,255,255,0.9)',
  },
  ownerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  ownerLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ownerText: {
    ...typography.label,
    color: '#FFFFFF',
  },
  memberStat: {
    ...typography.caption,
    color: 'rgba(255,255,255,0.88)',
  },
  liveSessionCard: {
    padding: spacing[2],
    gap: spacing.compact,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  liveSessionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveIndicatorText: {
    ...typography.micro,
    color: colors.status.live,
    letterSpacing: 0.7,
  },
  liveListenersCount: {
    ...typography.caption,
    color: stageColors.textSecondary,
  },
  liveSessionTitle: {
    ...typography.h2,
    color: stageColors.textPrimary,
  },
  joinLiveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: brandColors.primary,
    height: 46,
    borderRadius: radii.md,
  },
  joinLiveBtnText: {
    ...typography.label,
    color: '#FFFFFF',
  },
  noLiveCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
  },
  noLiveCopy: { gap: 3 },
  noLiveTitle: { ...typography.h3, color: colors.text.primary },
  noLiveDesc: { ...typography.caption, color: colors.text.secondary },
  noLiveActions: { gap: spacing[1] },
  startSessionWrap: { width: '100%' },
  startSessionBtn: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  startSessionText: { ...typography.label, color: '#FFFFFF' },
  joinSpaceBtn: {
    height: 44,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  joinSpaceText: { ...typography.label, color: brandColors.secondaryText },
  btnPressed: { opacity: 0.85 },
  secTabRow: { gap: 8 },
  secTabChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  secTabChipActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  secTabText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  secTabTextActive: { color: '#FFFFFF' },
  sectionCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
  },
  sectionTitle: { ...typography.h3, color: colors.text.primary },
  subHeading: { ...typography.micro, color: colors.text.muted, letterSpacing: 0.7, marginTop: 6 },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.bg.subtle,
  },
  kvKey: { ...typography.caption, color: colors.text.secondary },
  kvVal: { ...typography.label, color: colors.text.primary },
  activityList: { gap: 6 },
  activityItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  activityEvent: { ...typography.caption, color: colors.text.primary },
  activityTime: { ...typography.micro, color: colors.text.muted },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingVertical: 6,
  },
  memberCopy: { flex: 1, gap: 1 },
  memberName: { ...typography.label, color: colors.text.primary },
  memberHandle: { ...typography.caption, color: colors.text.secondary },
  memberRoleBadge: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.sm,
  },
  memberRoleText: { ...typography.micro, color: brandColors.secondaryText },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.bg.subtle,
  },
  historyCopy: { flex: 1, gap: 2 },
  historyTitle: { ...typography.label, color: colors.text.primary },
  historyMeta: { ...typography.caption, color: colors.text.secondary },
  emptySectionText: { ...typography.body, color: colors.text.secondary },
  smallPrimaryPill: {
    backgroundColor: brandColors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  smallPrimaryText: { ...typography.caption, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  reqItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    paddingVertical: 6,
  },
  approveCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.status.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.status.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privateGateCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  privateTitle: { ...typography.h2, color: colors.text.primary },
  privateBody: { ...typography.body, color: colors.text.secondary, textAlign: 'center' },
  reqNoteInput: {
    width: '100%',
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...typography.body,
    color: colors.text.primary,
  },
  reqSubmitBtn: {
    width: '100%',
    backgroundColor: brandColors.primary,
    height: 46,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqSubmitText: { ...typography.label, color: '#FFFFFF' },
  okNotice: { ...typography.caption, color: colors.status.success },
  modalBackdrop: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing[2],
    gap: spacing.compact,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitle: { ...typography.h3, color: colors.text.primary },
  sheetActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: radii.md,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  sheetActionText: { ...typography.label, color: colors.text.primary },
  roleChipsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rolePickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
  },
  rolePickChipActive: { borderColor: brandColors.primary },
  rolePickText: { ...typography.caption, fontWeight: fontWeights.bold, color: brandColors.secondaryText },
  dangerRow: { flexDirection: 'row', gap: spacing[1], marginTop: 4 },
  removeBtn: {
    flex: 1,
    height: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtnText: { ...typography.label, color: colors.text.primary },
  banBtn: {
    flex: 1,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  banBtnText: { ...typography.label, color: colors.status.danger },
  inviteLinkBtn: {
    height: 44,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  inviteLinkBtnText: { ...typography.label, color: '#FFFFFF' },
  generatedTokenBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
    borderWidth: 1,
    padding: 10,
    borderRadius: radii.sm,
  },
  generatedTokenText: { ...typography.caption, color: brandColors.secondaryText, flex: 1 },
  friendsScroll: { maxHeight: 220 },
  settingsScroll: { maxHeight: 360 },
  settingsBody: { gap: spacing[1], paddingBottom: spacing[1] },
  inputLabel: { ...typography.caption, fontWeight: fontWeights.semibold, color: colors.text.secondary },
  sheetInput: {
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...typography.body,
    color: colors.text.primary,
  },
  switchLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
});
