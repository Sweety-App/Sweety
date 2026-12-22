import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Headphones } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  gradients,
  iconTokens,
  radii,
  spacing,
  typography,
} from '@/theme';
import { mapSessionRoleToRoomRole } from '@/types/api';

export default function RoomPreviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();
  const { sessionId = '', roomId: legacyRoomId = '' } = useLocalSearchParams<{
    sessionId?: string;
    roomId?: string;
    spaceId?: string;
  }>();
  const targetId = sessionId || legacyRoomId;
  const attemptKey = useRef(`join_${targetId}_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  const joinMutation = useMutation({
    mutationFn: () => api.joinSession(targetId, {
      deviceLabel: 'Android Mobile',
      idempotencyKey: attemptKey.current,
    }),
    onSuccess: (joined) => {
      const session = joined.session;
      setActiveRoom({
        id: session.id,
        spaceId: joined.spaceId || session.spaceId,
        apiMode: 'session',
        title: session.title || session.spaceName,
        role: mapSessionRoleToRoomRole(joined.role ?? session.myRole ?? 'LISTENER'),
        isMuted: session.myMuted,
        livekitRoomName: joined.livekitRoomName || session.livekitRoomName,
        rtcToken: joined.rtcToken || joined.token,
        rtcUrl: joined.rtcUrl || joined.livekitUrl,
        participantId: joined.participantIdentity || joined.participantId,
        tokenExpiresAt: joined.expiresAt,
      });
      queryClient.setQueryData(['session', session.id], { session });
      router.replace({
        pathname: '/room/[sessionId]',
        params: { sessionId: session.id, spaceId: joined.spaceId || session.spaceId },
      });
    },
  });

  const started = useRef(false);
  useEffect(() => {
    if (!targetId || started.current) return;
    started.current = true;
    joinMutation.mutate();
  }, [joinMutation.mutate, targetId]);

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/party')}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          style={styles.backBtn}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <Text style={styles.topTitle}>Joining Live Room</Text>
      </View>
      <View style={styles.content}>
        {joinMutation.isError ? (
          <>
            <Text style={styles.title}>Could not join this room</Text>
            <Text style={styles.message}>{getErrorMessage(joinMutation.error)}</Text>
            <Pressable
              onPress={() => joinMutation.mutate()}
              accessibilityRole="button"
              style={styles.actionWrap}
            >
              <SoftGradientSurface
                colors={gradients.heroBerry.colors}
                start={gradients.heroBerry.start}
                end={gradients.heroBerry.end}
                borderRadius={radii.lg}
                style={styles.action}
              >
                <Text style={styles.actionText}>Try again</Text>
              </SoftGradientSurface>
            </Pressable>
          </>
        ) : (
          <>
            <View style={styles.icon}>
              {joinMutation.isPending ? <ActivityIndicator color="#FFFFFF" /> : <Headphones size={23} color="#FFFFFF" />}
            </View>
            <Text style={styles.title}>Connecting you to the room</Text>
            <Text style={styles.message}>Your room details and audio credentials are loading together.</Text>
          </>
        )}
      </View>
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
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[3] },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[2],
  },
  title: { ...typography.h2, color: colors.text.primary, textAlign: 'center' },
  message: { ...typography.body, color: colors.text.secondary, textAlign: 'center', marginTop: spacing[1] },
  actionWrap: { width: '100%', marginTop: spacing[2] },
  action: { minHeight: 52, alignItems: 'center', justifyContent: 'center' },
  actionText: { ...typography.label, color: '#FFFFFF' },
});
