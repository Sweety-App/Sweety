import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Crown, Megaphone, Mic, Radio, Shield, Trash2, UserPlus, Users } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { FamilyMemberItem, FamilyRole } from '@/types/api';

export default function FamilyDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { familyId = '' } = useLocalSearchParams<{ familyId: string }>();
  const { user, setActiveRoom } = useSession();

  const [banner, setBanner] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [enteringVoice, setEnteringVoice] = useState(false);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [targetMember, setTargetMember] = useState<FamilyMemberItem | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const familyQuery = useQuery({
    queryKey: ['family', familyId],
    queryFn: () => api.getFamily(familyId),
    enabled: Boolean(familyId),
  });

  const membersQuery = useQuery({
    queryKey: ['family', familyId, 'members'],
    queryFn: () => api.listFamilyMembers(familyId),
    enabled: Boolean(familyId && familyQuery.data?.family),
  });

  const friendsQuery = useQuery({
    queryKey: ['friends'],
    queryFn: () => api.listFriends({ limit: 40 }),
    enabled: inviteOpen,
  });

  const family = familyQuery.data?.family;
  const members = membersQuery.data?.members ?? [];

  const canManage =
    family?.myRole === 'OWNER' || family?.myRole === 'ADMIN' || family?.myRole === 'MODERATOR';
  const isOwner = family?.myRole === 'OWNER';

  const invalidateFamilyAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['family', familyId] });
    void queryClient.invalidateQueries({ queryKey: ['family', familyId, 'members'] });
    void queryClient.invalidateQueries({ queryKey: ['families'] });
  }, [familyId, queryClient]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([familyQuery.refetch(), membersQuery.refetch()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [familyQuery, membersQuery]);

  const joinMutation = useMutation({
    mutationFn: () => api.joinFamily(familyId),
    onSuccess: () => {
      setBanner({ tone: 'ok', text: 'Welcome to the Family!' });
      invalidateFamilyAll();
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const leaveMutation = useMutation({
    mutationFn: () => api.leaveFamily(familyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['families'] });
      router.replace('/family');
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const startSessionMutation = useMutation({
    mutationFn: async () => {
      const outcome = await openSpaceVoiceSession({
        spaceId: family?.spaceId || '',
        familyId,
        title: family?.name,
        startIfIdle: true,
        router,
        queryClient,
        setActiveRoom,
      });
      if (outcome.status !== 'entered') {
        throw new Error(outcome.message);
      }
      return outcome;
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const announceMutation = useMutation({
    mutationFn: () =>
      api.createFamilyAnnouncement(familyId, {
        title: annTitle.trim(),
        body: annBody.trim(),
        isPinned: true,
      }),
    onSuccess: () => {
      setAnnounceOpen(false);
      setAnnTitle('');
      setAnnBody('');
      setBanner({ tone: 'ok', text: 'Family announcement published.' });
      invalidateFamilyAll();
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const roleMutation = useMutation({
    mutationFn: ({ targetUserId, role }: { targetUserId: string; role: FamilyRole }) =>
      api.changeFamilyMemberRole(familyId, targetUserId, role),
    onSuccess: () => {
      setTargetMember(null);
      invalidateFamilyAll();
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const removeMutation = useMutation({
    mutationFn: (targetUserId: string) => api.removeFamilyMember(familyId, targetUserId),
    onSuccess: () => {
      setTargetMember(null);
      invalidateFamilyAll();
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const transferOwnerMutation = useMutation({
    mutationFn: (targetUserId: string) => api.transferFamilyOwnership(familyId, targetUserId),
    onSuccess: () => {
      setTargetMember(null);
      setBanner({ tone: 'ok', text: 'Family ownership transferred.' });
      invalidateFamilyAll();
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  const inviteFriendMutation = useMutation({
    mutationFn: (targetUserId: string) =>
      api.inviteFamilyMember(familyId, { targetUserId, proposedRole: 'MEMBER' }),
    onSuccess: () => {
      setBanner({ tone: 'ok', text: 'Family invitation sent.' });
      invalidateFamilyAll();
    },
    onError: (err) => setBanner({ tone: 'error', text: getErrorMessage(err) }),
  });

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/family'))}
          style={styles.iconBtn}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {family?.name ?? 'Family'}
        </Text>
        {canManage ? (
          <View style={styles.rightBtns}>
            <Pressable onPress={() => setAnnounceOpen(true)} style={styles.iconBtn}>
              <Megaphone size={18} color={brandColors.primary} />
            </Pressable>
            <Pressable onPress={() => setInviteOpen(true)} style={styles.iconBtn}>
              <UserPlus size={18} color={brandColors.primary} />
            </Pressable>
          </View>
        ) : (
          <View style={{ width: 40 }} />
        )}
      </View>

      {banner ? (
        <Pressable
          onPress={() => setBanner(null)}
          style={[
            styles.bannerStrip,
            { backgroundColor: banner.tone === 'error' ? colors.status.dangerBg : colors.status.successBg },
          ]}
        >
          <Text
            style={[
              styles.bannerText,
              { color: banner.tone === 'error' ? colors.status.danger : colors.status.success },
            ]}
          >
            {banner.text}
          </Text>
        </Pressable>
      ) : null}

      {familyQuery.isPending ? (
        <View style={styles.pad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : familyQuery.isError || !family ? (
        <View style={styles.pad}>
          <StateView
            kind="error"
            title="Family unavailable"
            body={getErrorMessage(familyQuery.error)}
            actionLabel="Retry"
            onAction={() => void familyQuery.refetch()}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={brandColors.primary}
            />
          }
        >
          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.lg}
            style={styles.heroCard}
          >
            <View style={styles.pillRow}>
              {family.tag ? (
                <View style={styles.tagPill}>
                  <Text style={styles.tagText}>#{family.tag}</Text>
                </View>
              ) : null}
              {family.myRole ? (
                <View style={styles.tagPill}>
                  <Text style={styles.tagText}>{family.myRole}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.heroName}>{family.name}</Text>
            {family.description ? <Text style={styles.heroDesc}>{family.description}</Text> : null}
            <Text style={[styles.heroMeta, tabularNums]}>
              Owner @{family.owner.username} · {family.memberCount}/{family.maxMembers} members
            </Text>
          </SoftGradientSurface>

          <View style={styles.actionsCard}>
            {family.hasActiveSession && family.activeSessionId ? (
              <Pressable
                disabled={enteringVoice}
                onPress={() =>
                  void openSpaceVoiceSession({
                    spaceId: family.spaceId,
                    familyId: family.id,
                    activeSessionId: family.activeSessionId,
                    router,
                    queryClient,
                    setActiveRoom,
                    onBusyChange: setEnteringVoice,
                    onError: (text) => setBanner({ tone: 'error', text }),
                  })
                }
                style={[styles.liveBtn, enteringVoice && { opacity: 0.72 }]}
              >
                {enteringVoice ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Radio size={17} color="#FFFFFF" />
                )}
                <Text style={styles.liveBtnText}>
                  {enteringVoice ? 'Entering Voice Room...' : 'Join Live Family Session'}
                </Text>
              </Pressable>
            ) : canManage ? (
              <Pressable
                disabled={startSessionMutation.isPending}
                onPress={() => startSessionMutation.mutate()}
                style={[styles.primaryBtn, startSessionMutation.isPending && { opacity: 0.72 }]}
              >
                {startSessionMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Mic size={17} color="#FFFFFF" />
                )}
                <Text style={styles.liveBtnText}>
                  {startSessionMutation.isPending ? 'Starting...' : 'Start Family Voice Session'}
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.rowBtns}>
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/party/[spaceId]', params: { spaceId: family.spaceId } })
                }
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>Manage Space Settings</Text>
              </Pressable>

              {!family.myRole ? (
                <Pressable onPress={() => joinMutation.mutate()} style={styles.joinPillBtn}>
                  <Users size={15} color="#FFFFFF" />
                  <Text style={styles.liveBtnText}>Join</Text>
                </Pressable>
              ) : !isOwner ? (
                <Pressable onPress={() => leaveMutation.mutate()} style={styles.ghostLeaveBtn}>
                  <Text style={styles.ghostLeaveText}>Leave</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={styles.membersCard}>
            <Text style={styles.sectionHeading}>FAMILY ROSTER ({members.length})</Text>
            {membersQuery.isPending ? (
              <ActivityIndicator color={brandColors.primary} />
            ) : (
              members.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    if (canManage && m.userId !== user?.id) {
                      setTargetMember(m);
                    } else {
                      router.push({ pathname: '/users/[id]', params: { id: m.userId } });
                    }
                  }}
                  style={styles.memberRow}
                >
                  <AvatarWithPresence name={m.displayName} avatarId={m.avatarId} size={40} />
                  <View style={styles.memberCopy}>
                    <Text style={styles.memberName}>{m.displayName || m.username}</Text>
                    <Text style={styles.memberHandle}>@{m.username}</Text>
                  </View>
                  <View style={styles.memberRole}>
                    <Text style={styles.memberRoleText}>{m.role}</Text>
                  </View>
                </Pressable>
              ))
            )}
          </View>
        </ScrollView>
      )}

      {/* Announcement Modal */}
      <Modal
        visible={announceOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setAnnounceOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setAnnounceOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Post Family Announcement</Text>
            <TextInput
              value={annTitle}
              onChangeText={setAnnTitle}
              placeholder="Announcement title"
              placeholderTextColor={colors.text.muted}
              style={styles.input}
            />
            <TextInput
              value={annBody}
              onChangeText={setAnnBody}
              placeholder="Write update for Family members..."
              multiline
              placeholderTextColor={colors.text.muted}
              style={[styles.input, { minHeight: 80 }]}
            />
            <Pressable
              disabled={!annTitle.trim() || !annBody.trim() || announceMutation.isPending}
              onPress={() => announceMutation.mutate()}
              style={styles.primaryBtn}
            >
              <Text style={styles.liveBtnText}>Publish Pinned Notice</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Invite Friends Modal */}
      <Modal
        visible={inviteOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setInviteOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setInviteOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Invite Friends to Family</Text>
            <ScrollView style={{ maxHeight: 260 }}>
              {(friendsQuery.data?.friends ?? []).map((f) => (
                <View key={f.id} style={styles.memberRow}>
                  <AvatarWithPresence name={f.displayName} avatarId={f.avatarId} size={36} online={f.isOnline} />
                  <View style={styles.memberCopy}>
                    <Text style={styles.memberName}>{f.displayName}</Text>
                    <Text style={styles.memberHandle}>@{f.username}</Text>
                  </View>
                  <Pressable onPress={() => inviteFriendMutation.mutate(f.id)} style={styles.smallInvitePill}>
                    <Text style={styles.smallInviteText}>Invite</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Member Actions Modal */}
      <Modal
        visible={Boolean(targetMember)}
        transparent
        animationType="slide"
        onRequestClose={() => setTargetMember(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setTargetMember(null)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            {targetMember ? (
              <>
                <Text style={styles.sheetTitle}>
                  Manage @{targetMember.username} ({targetMember.role})
                </Text>
                {isOwner && targetMember.role !== 'OWNER' ? (
                  <Pressable
                    onPress={() => transferOwnerMutation.mutate(targetMember.userId)}
                    style={styles.actionItem}
                  >
                    <Crown size={16} color={colors.status.coins} />
                    <Text style={styles.actionText}>Transfer Family Ownership</Text>
                  </Pressable>
                ) : null}
                {targetMember.role !== 'OWNER' ? (
                  <View style={styles.roleChips}>
                    {(['ADMIN', 'MODERATOR', 'MEMBER'] as const)
                      .filter((r) => isOwner || r !== 'ADMIN')
                      .map((r) => (
                        <Pressable
                          key={r}
                          onPress={() => roleMutation.mutate({ targetUserId: targetMember.userId, role: r })}
                          style={styles.roleChip}
                        >
                          <Shield size={13} color={brandColors.secondaryText} />
                          <Text style={styles.roleChipText}>{r}</Text>
                        </Pressable>
                      ))}
                  </View>
                ) : null}
                {targetMember.role !== 'OWNER' ? (
                  <Pressable
                    onPress={() => removeMutation.mutate(targetMember.userId)}
                    style={styles.removeMemberBtn}
                  >
                    <Trash2 size={15} color={colors.status.danger} />
                    <Text style={styles.removeMemberText}>Remove from Family</Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
    gap: spacing[1],
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { flex: 1, ...typography.h2, color: colors.text.primary },
  rightBtns: { flexDirection: 'row', gap: 6 },
  pad: { padding: spacing[2] },
  bannerStrip: {
    marginHorizontal: spacing[2],
    marginTop: spacing[1],
    padding: spacing.compact,
    borderRadius: radii.sm,
  },
  bannerText: { ...typography.caption, fontWeight: fontWeights.semibold },
  scroll: { padding: spacing[2], gap: spacing[2], paddingBottom: spacing[4] },
  heroCard: { padding: spacing[2], gap: spacing[1] },
  pillRow: { flexDirection: 'row', gap: 6 },
  tagPill: {
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.sm,
  },
  tagText: { ...typography.micro, color: '#FFFFFF' },
  heroName: { ...typography.h1, color: '#FFFFFF' },
  heroDesc: { ...typography.body, color: 'rgba(255,255,255,0.9)' },
  heroMeta: { ...typography.caption, color: 'rgba(255,255,255,0.88)' },
  actionsCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
  },
  liveBtn: {
    height: 46,
    borderRadius: radii.md,
    backgroundColor: colors.status.live,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtn: {
    height: 46,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  liveBtnText: { ...typography.label, color: '#FFFFFF' },
  rowBtns: { flexDirection: 'row', gap: spacing[1] },
  secondaryBtn: {
    flex: 1,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { ...typography.caption, fontWeight: fontWeights.bold, color: brandColors.secondaryText },
  joinPillBtn: {
    paddingHorizontal: 18,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  ghostLeaveBtn: {
    paddingHorizontal: 18,
    height: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostLeaveText: { ...typography.caption, fontWeight: fontWeights.semibold, color: colors.text.primary },
  membersCard: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
  },
  sectionHeading: { ...typography.micro, color: colors.text.muted, letterSpacing: 0.7 },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.compact, paddingVertical: 5 },
  memberCopy: { flex: 1, gap: 1 },
  memberName: { ...typography.label, color: colors.text.primary },
  memberHandle: { ...typography.caption, color: colors.text.secondary },
  memberRole: {
    backgroundColor: brandColors.secondaryBg,
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  memberRoleText: { ...typography.micro, color: brandColors.secondaryText },
  modalBackdrop: { flex: 1, backgroundColor: colors.bg.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing[2],
    gap: spacing.compact,
  },
  sheetTitle: { ...typography.h3, color: colors.text.primary },
  input: {
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...typography.body,
    color: colors.text.primary,
  },
  smallInvitePill: {
    backgroundColor: brandColors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  smallInviteText: { ...typography.caption, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: radii.md,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  actionText: { ...typography.label, color: colors.text.primary },
  roleChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: brandColors.secondaryBg,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  roleChipText: { ...typography.caption, fontWeight: fontWeights.bold, color: brandColors.secondaryText },
  removeMemberBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerBg,
  },
  removeMemberText: { ...typography.label, color: colors.status.danger },
});
