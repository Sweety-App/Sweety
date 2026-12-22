import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Clock, Compass, Gift, Radio, ShieldCheck, Users } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { api } from '@/services/api';
import {
  brandColors,
  colors,
  gradients,
  radii,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';

function formatDuration(secondsTotal: number): string {
  const safe = Math.max(0, Math.floor(secondsTotal));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export default function SessionEndedScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    sessionId = '',
    spaceId = '',
    title = '',
    reason = '',
    durationSeconds = '0',
    participantCount = '0',
  } = useLocalSearchParams<{
    sessionId?: string;
    spaceId?: string;
    title?: string;
    reason?: string;
    durationSeconds?: string;
    participantCount?: string;
  }>();

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => api.getSession(sessionId),
    enabled: Boolean(sessionId),
  });

  const giftFeedQuery = useQuery({
    queryKey: ['session', sessionId, 'gifts'],
    queryFn: () => api.listSessionGiftFeed(sessionId),
    enabled: Boolean(sessionId),
  });

  const session = sessionQuery.data?.session;
  const gifts = giftFeedQuery.data?.gifts ?? [];
  const totalGiftCoins = gifts.reduce((sum, g) => sum + g.totalCoinCost, 0);

  const resolvedSpaceId = session?.spaceId || spaceId;
  const resolvedTitle = session?.title || title || session?.spaceName || 'Voice Session';
  const computedDuration =
    session?.startedAt && session?.endedAt
      ? Math.round(
          (new Date(session.endedAt).getTime() - new Date(session.startedAt).getTime()) / 1000,
        )
      : Number(durationSeconds) || 0;
  const summaryParticipants = Math.max(
    Number(participantCount) || 0,
    session?.participants?.length ?? 0,
  );

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: Math.max(insets.top, spacing[2]) + spacing[2],
            paddingBottom: Math.max(insets.bottom, spacing[2]) + spacing[3],
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <SoftGradientSurface
          colors={gradients.stagePlum.colors}
          start={gradients.stagePlum.start}
          end={gradients.stagePlum.end}
          borderRadius={radii.lg}
          style={styles.hero}
        >
          <View style={styles.endedPill}>
            <Radio size={13} color="#FFFFFF" />
            <Text style={styles.endedPillText}>SESSION ENDED</Text>
          </View>
          <Text style={styles.heroTitle}>{resolvedTitle}</Text>
          <Text style={styles.heroSub}>
            {reason || 'Thanks for tuning in cleanly with this community.'}
          </Text>
        </SoftGradientSurface>

        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Clock size={18} color={brandColors.primary} />
            <Text style={[styles.statVal, tabularNums]}>{formatDuration(computedDuration)}</Text>
            <Text style={styles.statLabel}>Duration</Text>
          </View>

          <View style={styles.statBox}>
            <Users size={18} color={brandColors.primary} />
            <Text style={[styles.statVal, tabularNums]}>{summaryParticipants}</Text>
            <Text style={styles.statLabel}>Participants</Text>
          </View>

          <View style={styles.statBox}>
            <Gift size={18} color={colors.status.coins} />
            <Text style={[styles.statVal, { color: colors.status.coins }, tabularNums]}>
              {totalGiftCoins}
            </Text>
            <Text style={styles.statLabel}>Gift Coins</Text>
          </View>
        </View>

        <View style={styles.infoBanner}>
          <ShieldCheck size={20} color={colors.status.success} />
          <View style={styles.infoCopy}>
            <Text style={styles.infoTitle}>Permanent Space Remains Active</Text>
            <Text style={styles.infoDesc}>
              Members, chat history, roles, and invitations inside this Space stay saved so hosts can launch another voice session anytime.
            </Text>
          </View>
        </View>

        <View style={styles.actions}>
          {resolvedSpaceId ? (
            <Pressable
              onPress={() =>
                router.replace({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } })
              }
              style={({ pressed }) => [pressed && styles.pressed]}
            >
              <SoftGradientSurface
                colors={gradients.heroBerry.colors}
                start={gradients.heroBerry.start}
                end={gradients.heroBerry.end}
                borderRadius={radii.lg}
                style={styles.returnBtn}
              >
                <Text style={styles.returnBtnText}>Return to Space</Text>
              </SoftGradientSurface>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => router.replace('/(tabs)/party')}
            style={({ pressed }) => [styles.exploreBtn, pressed && styles.pressed]}
          >
            <Compass size={17} color={brandColors.secondaryText} />
            <Text style={styles.exploreBtnText}>Explore Other Spaces</Text>
          </Pressable>
        </View>
      </ScrollView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: spacing[2], gap: spacing[2] },
  hero: {
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing[1],
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  endedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: brandColors.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.md,
  },
  endedPillText: { ...typography.micro, color: '#FFFFFF' },
  heroTitle: { ...typography.h1, color: stageColors.textPrimary, textAlign: 'center' },
  heroSub: { ...typography.body, color: stageColors.textSecondary, textAlign: 'center' },
  statsRow: { flexDirection: 'row', gap: spacing[1] },
  statBox: {
    flex: 1,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing.compact,
    alignItems: 'center',
    gap: 4,
  },
  statVal: { ...typography.h2, color: colors.text.primary },
  statLabel: { ...typography.micro, color: colors.text.secondary },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.compact,
    backgroundColor: colors.status.successBg,
    borderColor: colors.status.successBorder,
    borderWidth: 1,
    borderRadius: radii.lg,
    padding: spacing[2],
  },
  infoCopy: { flex: 1, gap: 3 },
  infoTitle: { ...typography.h3, color: colors.status.success },
  infoDesc: { ...typography.body, color: colors.text.secondary },
  actions: { gap: spacing[1], marginTop: spacing[1] },
  pressed: { opacity: 0.88 },
  returnBtn: { height: 52, alignItems: 'center', justifyContent: 'center' },
  returnBtnText: { ...typography.h3, color: '#FFFFFF' },
  exploreBtn: {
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
  exploreBtnText: { ...typography.label, color: brandColors.secondaryText },
});
