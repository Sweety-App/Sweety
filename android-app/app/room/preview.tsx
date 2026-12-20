import React from 'react';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Headphones, Lock, Mic, ShieldCheck, Users } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';
import { mapSessionRoleToRoomRole } from '@/types/api';

export default function RoomPreviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();
  const { sessionId: paramSessionId = '', spaceId: paramSpaceId = '', roomId: legacyRoomId = '' } =
    useLocalSearchParams<{ sessionId?: string; spaceId?: string; roomId?: string }>();

  const targetId = paramSessionId || legacyRoomId;

  const sessionQuery = useQuery({
    queryKey: ['session', targetId || paramSpaceId, 'preview'],
    queryFn: async () => {
      if (targetId) {
        try {
          const res = await api.getSession(targetId);
          return res.session;
        } catch (err) {
          // Graceful fallback if deep link referenced a legacy roomId paired with a Space/Session
          if (err instanceof ApiError && err.status === 404 && legacyRoomId) {
            const legacy = await api.getRoom(legacyRoomId);
            if (legacy.room.spaceId) {
              const activeRes = await api.getSpaceActiveSession(legacy.room.spaceId);
              if (activeRes.session) return activeRes.session;
            }
          }
          throw err;
        }
      }
      if (paramSpaceId) {
        const res = await api.getSpaceActiveSession(paramSpaceId);
        if (!res.session) {
          throw new ApiError(404, 'SESSION_NOT_FOUND', 'No active voice session in this Space.');
        }
        return res.session;
      }
      throw new ApiError(404, 'SESSION_NOT_FOUND', 'Voice session not specified.');
    },
    enabled: Boolean(targetId || paramSpaceId),
  });

  const session = sessionQuery.data;
  const resolvedSpaceId = session?.spaceId || paramSpaceId;

  const spaceQuery = useQuery({
    queryKey: ['space', resolvedSpaceId],
    queryFn: () => api.getSpace(resolvedSpaceId),
    enabled: Boolean(resolvedSpaceId),
  });

  const joinMutation = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error('Session unavailable.');
      return api.joinSession(session.id, { deviceLabel: 'Android Mobile' });
    },
    onSuccess: (joined) => {
      const s = joined.session;
      setActiveRoom({
        id: s.id,
        spaceId: s.spaceId,
        apiMode: 'session',
        title: s.title || s.spaceName,
        role: mapSessionRoleToRoomRole(joined.role ?? s.myRole ?? 'LISTENER'),
        isMuted: s.myMuted,
        livekitRoomName: joined.livekitRoomName ?? s.livekitRoomName,
        rtcToken: joined.rtcToken ?? joined.token,
        rtcUrl: joined.rtcUrl ?? joined.livekitUrl,
        participantId: joined.participantIdentity ?? joined.participantId,
        tokenExpiresAt: joined.expiresAt,
      });
      void queryClient.setQueryData(['session', s.id], { session: s });
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      router.replace({
        pathname: '/room/[sessionId]',
        params: { sessionId: s.id, spaceId: s.spaceId },
      });
    },
  });

  const space = spaceQuery.data?.space;
  const speakersOnStage = (session?.seats ?? []).filter((s) => Boolean(s.occupant));
  const openSeatsCount = (session?.seats ?? []).filter((s) => !s.occupant && !s.isLocked).length;

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable
          onPress={() =>
            resolvedSpaceId
              ? router.replace({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } })
              : router.canGoBack()
                ? router.back()
                : router.replace('/(tabs)/party')
          }
          accessibilityRole="button"
          accessibilityLabel="Back to Space"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <Text style={styles.topTitle}>Session Preview</Text>
      </View>

      {sessionQuery.isPending ? (
        <View style={styles.pad}>
          <StateView kind="loading" rows={4} />
        </View>
      ) : sessionQuery.isError || !session ? (
        <View style={styles.pad}>
          <StateView
            kind="error"
            icon={<Lock size={24} color={colors.status.danger} />}
            title="Cannot preview this session"
            body={getErrorMessage(sessionQuery.error)}
            actionLabel={resolvedSpaceId ? 'Back to Space' : 'Explore Spaces'}
            onAction={() =>
              resolvedSpaceId
                ? router.replace({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } })
                : router.replace('/(tabs)/party')
            }
          />
        </View>
      ) : session.status === 'CLOSED' ? (
        <View style={styles.pad}>
          <StateView
            kind="empty"
            title="Voice Session Already Ended"
            body="This temporary session has finished, while its permanent Space community remains active."
            actionLabel="Return to Space"
            onAction={() =>
              router.replace({ pathname: '/party/[spaceId]', params: { spaceId: session.spaceId } })
            }
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={sessionQuery.isRefetching}
              onRefresh={() => {
                void sessionQuery.refetch();
                if (resolvedSpaceId) void spaceQuery.refetch();
              }}
              tintColor={brandColors.primary}
            />
          }
        >
          <SoftGradientSurface
            colors={gradients.stagePlum.colors}
            start={gradients.stagePlum.start}
            end={gradients.stagePlum.end}
            borderRadius={radii.lg}
            style={styles.previewHero}
          >
            <View style={styles.liveRow}>
              <View style={styles.liveBadge}>
                <AudioWaveform
                  active
                  barCount={4}
                  height={12}
                  barWidth={2}
                  gap={2}
                  activeColor="#FFFFFF"
                />
                <Text style={styles.liveBadgeText}>LIVE IN SPACE</Text>
              </View>
              <Text style={[styles.countPill, tabularNums]}>
                {session.participantCount}/{session.maxParticipants} listening
              </Text>
            </View>

            <Text style={styles.spaceEyebrow}>{session.spaceName}</Text>
            <Text style={styles.sessionTitle}>{session.title || session.spaceName}</Text>

            <View style={styles.hostRow}>
              <AvatarWithPresence
                name={session.host.displayName}
                avatarId={session.host.avatarId}
                size={46}
                online
                tone="stage"
                ringColor={brandColors.primary}
              />
              <View style={styles.hostCopy}>
                <Text style={styles.hostLabel}>HOST</Text>
                <Text style={styles.hostName}>{session.host.displayName}</Text>
                <Text style={styles.hostHandle}>@{session.host.username}</Text>
              </View>
            </View>
          </SoftGradientSurface>

          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardHeading}>Speakers on Stage ({speakersOnStage.length})</Text>
              <Text style={[styles.seatsAvailText, tabularNums]}>{openSeatsCount} open seats</Text>
            </View>

            {speakersOnStage.length === 0 ? (
              <Text style={styles.emptySpeakers}>No speakers on mic yet.</Text>
            ) : (
              <View style={styles.speakersGrid}>
                {speakersOnStage.map((seat) => (
                  <View key={seat.id} style={styles.speakerChip}>
                    <AvatarWithPresence
                      name={seat.occupant!.displayName}
                      avatarId={seat.occupant!.avatarId}
                      size={40}
                      muted={seat.occupant!.isMuted}
                    />
                    <Text style={styles.speakerName} numberOfLines={1}>
                      {seat.occupant!.displayName}
                    </Text>
                    <Text style={styles.speakerRole}>{seat.occupant!.role}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardHeading}>Room Guidelines</Text>
            <View style={styles.ruleItem}>
              <Headphones size={16} color={brandColors.primary} />
              <Text style={styles.ruleText}>
                You enter muted as a Listener — no microphone audio publishes until you raise your hand and get approved.
              </Text>
            </View>
            <View style={styles.ruleItem}>
              <Mic size={16} color={brandColors.primary} />
              <Text style={styles.ruleText}>
                Stage capacity: {session.maxSpeakers} speaker seats · Host leave policy: {session.hostLeavePolicy}.
              </Text>
            </View>
            <View style={styles.ruleItem}>
              <ShieldCheck size={16} color={brandColors.primary} />
              <Text style={styles.ruleText}>
                {space?.settings.allowGuestSessionJoin === false
                  ? 'Space members only · Stay respectful and follow host moderation.'
                  : 'Open to listeners · LiveKit connects only when you tap Join below.'}
              </Text>
            </View>
          </View>

          {joinMutation.isError ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorCardText}>{getErrorMessage(joinMutation.error)}</Text>
            </View>
          ) : null}

          <View style={styles.ctaGroup}>
            <Pressable
              disabled={joinMutation.isPending}
              onPress={() => joinMutation.mutate()}
              accessibilityRole="button"
              style={({ pressed }) => [pressed && styles.pressed]}
            >
              <SoftGradientSurface
                colors={gradients.heroBerry.colors}
                start={gradients.heroBerry.start}
                end={gradients.heroBerry.end}
                borderRadius={radii.lg}
                style={styles.joinPrimaryBtn}
              >
                {joinMutation.isPending ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Headphones size={18} color="#FFFFFF" />
                    <Text style={styles.joinPrimaryText}>
                      {session.myRole && session.myRole !== 'LISTENER'
                        ? `Rejoin as ${session.myRole}`
                        : 'Join as Listener'}
                    </Text>
                  </>
                )}
              </SoftGradientSurface>
            </Pressable>

            <Pressable
              onPress={() =>
                router.push({ pathname: '/party/[spaceId]', params: { spaceId: session.spaceId } })
              }
              style={({ pressed }) => [styles.backSpaceBtn, pressed && styles.pressed]}
            >
              <Users size={16} color={brandColors.secondaryText} />
              <Text style={styles.backSpaceText}>Back to Space</Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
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
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { ...typography.h2, color: colors.text.primary },
  pad: { padding: spacing[2] },
  scroll: { padding: spacing[2], gap: spacing[2], paddingBottom: spacing[4] },
  previewHero: {
    padding: spacing[2],
    gap: spacing.compact,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.live,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.md,
  },
  liveBadgeText: { ...typography.micro, color: '#FFFFFF' },
  countPill: { ...typography.caption, color: stageColors.textSecondary },
  spaceEyebrow: { ...typography.caption, color: stageColors.textSecondary },
  sessionTitle: { ...typography.h1, color: stageColors.textPrimary },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.compact, marginTop: 4 },
  hostCopy: { flex: 1 },
  hostLabel: { ...typography.micro, color: brandColors.primary },
  hostName: { ...typography.h3, color: stageColors.textPrimary },
  hostHandle: { ...typography.caption, color: stageColors.textSecondary },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardHeading: { ...typography.h3, color: colors.text.primary },
  seatsAvailText: { ...typography.caption, color: colors.status.success, fontWeight: fontWeights.semibold },
  emptySpeakers: { ...typography.body, color: colors.text.secondary },
  speakersGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
  speakerChip: {
    width: '30%',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.bg.canvas,
    borderRadius: radii.md,
    padding: 8,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  speakerName: { ...typography.caption, fontWeight: fontWeights.semibold, color: colors.text.primary },
  speakerRole: { ...typography.micro, color: brandColors.secondaryText },
  ruleItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  ruleText: { flex: 1, ...typography.body, color: colors.text.secondary },
  errorCard: {
    backgroundColor: colors.status.dangerBg,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  errorCardText: { ...typography.caption, color: colors.status.danger },
  ctaGroup: { gap: spacing[1], marginTop: 4 },
  pressed: { opacity: 0.88 },
  joinPrimaryBtn: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  joinPrimaryText: { ...typography.h3, color: '#FFFFFF' },
  backSpaceBtn: {
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: brandColors.secondaryBg,
    borderWidth: 1,
    borderColor: brandColors.secondaryBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  backSpaceText: { ...typography.label, color: brandColors.secondaryText },
});
