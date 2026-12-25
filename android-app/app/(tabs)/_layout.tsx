import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, Tabs, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, Gamepad2, Mic, Radio, Sparkles, Users, X } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioTabBar, STUDIO_TAB_BAR_HEIGHT } from '@/screens/tabs-shell/StudioTabBar';
import { VinylMiniBar } from '@/screens/tabs-shell/VinylMiniBar';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  leaveActiveVoiceSession,
  toggleMinimizedVoiceMicrophone,
} from '@/voice';
import {
  brandColors,
  colors,
  gradients,
  iconTokens,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';
import { mapSessionRoleToRoomRole, type SpaceSummary } from '@/types/api';

export default function TabsLayout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const {
    activeRoom,
    authState,
    isAuthenticated,
    isHydrated,
    setActiveRoom,
    updateActiveRoomMute,
    user,
  } = useSession();

  const [miniBusy, setMiniBusy] = useState(false);
  const [miniError, setMiniError] = useState<string | null>(null);
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [createPickerMode, setCreatePickerMode] = useState<'menu' | 'pick_space'>('menu');
  const [createError, setCreateError] = useState<string | null>(null);

  const notificationsQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.listNotifications(),
    enabled: isAuthenticated,
    staleTime: 20_000,
  });

  const dmThreadsQuery = useQuery({
    queryKey: ['dm', 'threads'],
    queryFn: () => api.listDmThreads(),
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const mySpacesQuery = useQuery({
    queryKey: ['spaces', 'mine'],
    queryFn: () => api.listMySpaces({ limit: 30 }),
    enabled: isAuthenticated && createSheetOpen,
    staleTime: 20_000,
  });

  const startSessionMutation = useMutation({
    mutationFn: async (space: SpaceSummary) => {
      if (space.activeSessionId) {
        return { sessionId: space.activeSessionId, spaceId: space.id, title: space.name, isExisting: true };
      }
      const res = await api.startSpaceSession(space.id, { title: space.name });
      return {
        sessionId: res.session.id,
        spaceId: res.session.spaceId,
        title: res.session.title ?? space.name,
        isExisting: false,
      };
    },
    onSuccess: ({ sessionId, spaceId }) => {
      setCreateSheetOpen(false);
      setCreatePickerMode('menu');
      setCreateError(null);
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      router.push({ pathname: '/room/[sessionId]', params: { sessionId, spaceId } });
    },
    onError: (err) => {
      setCreateError(getErrorMessage(err));
    },
  });

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const dmUnreadCount = (dmThreadsQuery.data?.threads ?? []).reduce(
    (sum, thread) => sum + thread.unreadCount,
    0,
  );
  const bottomOffset = STUDIO_TAB_BAR_HEIGHT + Math.max(insets.bottom, spacing[1]) + spacing[1];

  if (isHydrated && authState === 'UNAUTHENTICATED') {
    return <Redirect href="/(auth)" />;
  }
  if (isHydrated && authState === 'ONBOARDING_REQUIRED') {
    return <Redirect href="/(auth)/profile-setup" />;
  }

  const hostableSpaces = (mySpacesQuery.data?.spaces ?? []).filter(
    (s) =>
      s.status === 'ACTIVE' &&
      (s.myRole === 'OWNER' || s.myRole === 'ADMIN' || s.myRole === 'MODERATOR'),
  );

  const handleToggleMic = async () => {
    if (!activeRoom || !user || miniBusy) return;
    setMiniBusy(true);
    setMiniError(null);
    try {
      const nextMicEnabled = await toggleMinimizedVoiceMicrophone();
      const nextMuted = !nextMicEnabled;
      if (activeRoom.apiMode === 'session') {
        if (nextMuted) {
          await api.muteSessionParticipant(activeRoom.id, user.id);
        } else {
          await api.unmuteSessionParticipant(activeRoom.id, user.id);
        }
      } else {
        await api.setParticipantMute(activeRoom.id, user.id, nextMuted);
      }
      updateActiveRoomMute(nextMuted);
    } catch (error) {
      setMiniError(getErrorMessage(error));
    } finally {
      setMiniBusy(false);
    }
  };

  const handleLeaveActiveRoom = async () => {
    if (!activeRoom || miniBusy) return;
    const roomId = activeRoom.id;
    const isSessionMode = activeRoom.apiMode === 'session';
    setMiniBusy(true);
    setMiniError(null);
    try {
      await leaveActiveVoiceSession({ skipBackendReport: true });
      try {
        if (isSessionMode) {
          await api.leaveSession(roomId);
        } else {
          await api.leaveRoom(roomId);
        }
      } catch (leaveError) {
        if (
          !(leaveError instanceof ApiError) ||
          (leaveError.status !== 404 &&
            leaveError.status !== 410 &&
            leaveError.code !== 'ROOM_ENDED' &&
            leaveError.code !== 'SESSION_ENDED')
        ) {
          throw leaveError;
        }
      }
      setActiveRoom(null);
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      void queryClient.invalidateQueries({ queryKey: ['session', roomId] });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
    } catch (error) {
      setMiniError(getErrorMessage(error));
    } finally {
      setMiniBusy(false);
    }
  };

  const openCreateLauncher = () => {
    setCreatePickerMode('menu');
    setCreateError(null);
    setCreateSheetOpen(true);
  };

  return (
    <View style={styles.root}>
      <Tabs
        tabBar={(props) => <StudioTabBar {...props} onPressCreate={openCreateLauncher} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: colors.bg.canvas },
        }}
      >
        <Tabs.Screen name="index" options={{ title: 'Home' }} />
        <Tabs.Screen name="party" options={{ title: 'Party' }} />
        <Tabs.Screen
          name="chat"
          options={{
            title: 'Chat',
            tabBarBadge: dmUnreadCount > 0 ? dmUnreadCount : undefined,
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
          }}
        />
      </Tabs>

      {activeRoom ? (
        <VinylMiniBar
          room={{
            ...activeRoom,
            role: mapSessionRoleToRoomRole(activeRoom.role),
          }}
          bottomOffset={bottomOffset}
          isBusy={miniBusy}
          errorText={miniError}
          onOpenRoom={() =>
            router.push({
              pathname: '/room/[sessionId]',
              params: {
                sessionId: activeRoom.id,
                ...(activeRoom.spaceId ? { spaceId: activeRoom.spaceId } : {}),
              },
            })
          }
          onToggleMic={() => void handleToggleMic()}
          onLeaveRoom={() => void handleLeaveActiveRoom()}
        />
      ) : null}

      <Modal
        visible={createSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCreateSheetOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setCreateSheetOpen(false)}>
          <Pressable style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing[2]) }]} onPress={() => {}}>
            <SoftGradientSurface
              colors={gradients.heroBerry.colors}
              start={gradients.heroBerry.start}
              end={gradients.heroBerry.end}
              borderRadius={radii.lg}
              style={styles.sheetHero}
            >
              <View style={styles.sheetHeroCopy}>
                <Text style={styles.sheetHeroEyebrow}>TWEO STUDIO</Text>
                <Text style={styles.sheetHeroTitle}>
                  {createPickerMode === 'menu' ? 'Launch Something Live' : 'Choose Your Space'}
                </Text>
              </View>
              <Pressable
                onPress={() => setCreateSheetOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close create menu"
                style={styles.closeOrb}
              >
                <X size={18} strokeWidth={iconTokens.strokeWidth} color="#FFFFFF" />
              </Pressable>
            </SoftGradientSurface>

            {createError ? <Text style={styles.errorBanner}>{createError}</Text> : null}

            {createPickerMode === 'menu' ? (
              <View style={styles.optionStack}>
                <Pressable
                  onPress={() => {
                    setCreateSheetOpen(false);
                    router.push({ pathname: '/party/create', params: { type: 'PUBLIC_PARTY' } });
                  }}
                  style={({ pressed }) => [styles.optionCard, pressed && styles.optionPressed]}
                >
                  <View style={[styles.optionIcon, { backgroundColor: brandColors.secondaryBg }]}>
                    <Sparkles size={20} color={brandColors.primary} />
                  </View>
                  <View style={styles.optionCopy}>
                    <Text style={styles.optionTitle}>Create Party Space</Text>
                    <Text style={styles.optionDesc}>
                      Build a permanent social community for recurring voice sessions
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.text.muted} />
                </Pressable>

                <Pressable
                  onPress={() => setCreatePickerMode('pick_space')}
                  style={({ pressed }) => [styles.optionCard, pressed && styles.optionPressed]}
                >
                  <View style={[styles.optionIcon, { backgroundColor: colors.status.liveSubtle }]}>
                    <Mic size={20} color={colors.status.live} />
                  </View>
                  <View style={styles.optionCopy}>
                    <Text style={styles.optionTitle}>Start Voice Session</Text>
                    <Text style={styles.optionDesc}>
                      Open a temporary audio stage inside one of your existing Spaces
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.text.muted} />
                </Pressable>

                <Pressable
                  onPress={() => {
                    setCreateSheetOpen(false);
                    router.push({ pathname: '/games', params: { create: '1' } });
                  }}
                  style={({ pressed }) => [styles.optionCard, pressed && styles.optionPressed]}
                >
                  <View style={[styles.optionIcon, { backgroundColor: '#F3E8FF' }]}>
                    <Gamepad2 size={20} color="#7C3AED" />
                  </View>
                  <View style={styles.optionCopy}>
                    <Text style={styles.optionTitle}>Create Game Session</Text>
                    <Text style={styles.optionDesc}>
                      Start a live match of Ludo, Carrom, Dominoes, Snakes & Ladders, or Truth or Dare
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.text.muted} />
                </Pressable>

                <Pressable
                  onPress={() => {
                    setCreateSheetOpen(false);
                    router.push({ pathname: '/family', params: { create: '1' } });
                  }}
                  style={({ pressed }) => [styles.optionCard, pressed && styles.optionPressed]}
                >
                  <View style={[styles.optionIcon, { backgroundColor: colors.status.successBg }]}>
                    <Users size={20} color={colors.status.success} />
                  </View>
                  <View style={styles.optionCopy}>
                    <Text style={styles.optionTitle}>Create Family Space</Text>
                    <Text style={styles.optionDesc}>
                      Start a tagged squad with shared members, announcements & room stage
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.text.muted} />
                </Pressable>
              </View>
            ) : (
              <View style={styles.pickerContainer}>
                {mySpacesQuery.isPending ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator color={brandColors.primary} />
                    <Text style={styles.loadingCopy}>Loading your Spaces...</Text>
                  </View>
                ) : hostableSpaces.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Radio size={24} color={brandColors.primary} />
                    <Text style={styles.emptyTitle}>No Spaces ready yet</Text>
                    <Text style={styles.emptyDesc}>
                      Create your first permanent Space and go live immediately.
                    </Text>
                    <Pressable
                      onPress={() => {
                        setCreateSheetOpen(false);
                        router.push({ pathname: '/party/create', params: { instant: '1' } });
                      }}
                      style={styles.inlineCreateBtn}
                    >
                      <Text style={styles.inlineCreateLabel}>Create Space & Go Live</Text>
                    </Pressable>
                  </View>
                ) : (
                  <ScrollView style={styles.spacePickList} contentContainerStyle={styles.spacePickContent}>
                    {hostableSpaces.map((sp) => (
                      <Pressable
                        key={sp.id}
                        disabled={startSessionMutation.isPending}
                        onPress={() => startSessionMutation.mutate(sp)}
                        style={({ pressed }) => [styles.optionCard, pressed && styles.optionPressed]}
                      >
                        <View style={[styles.optionIcon, { backgroundColor: brandColors.secondaryBg }]}>
                          <Radio size={18} color={brandColors.primary} />
                        </View>
                        <View style={styles.optionCopy}>
                          <Text style={styles.optionTitle} numberOfLines={1}>
                            {sp.name}
                          </Text>
                          <Text style={styles.optionDesc}>
                            {sp.hasActiveSession
                              ? 'Live session running · Tap to enter'
                              : `${sp.memberCount} members · Start fresh voice stage`}
                          </Text>
                        </View>
                        {startSessionMutation.isPending ? (
                          <ActivityIndicator size="small" color={brandColors.primary} />
                        ) : (
                          <ChevronRight size={18} color={colors.text.muted} />
                        )}
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                <Pressable onPress={() => setCreatePickerMode('menu')} style={styles.backMenuBtn}>
                  <Text style={styles.backMenuText}>Back to options</Text>
                </Pressable>
              </View>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingHorizontal: spacing[2],
    paddingTop: spacing[2],
    gap: spacing[2],
    borderTopWidth: 1,
    borderColor: colors.border.subtle,
    shadowColor: shadows.sheet.shadowColor,
    shadowOffset: shadows.sheet.shadowOffset,
    shadowOpacity: shadows.sheet.shadowOpacity,
    shadowRadius: shadows.sheet.shadowRadius,
    elevation: shadows.sheet.androidElevation,
  },
  sheetHero: {
    padding: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  sheetHeroCopy: {
    flex: 1,
    gap: 2,
  },
  sheetHeroEyebrow: {
    ...typography.micro,
    color: 'rgba(255,255,255,0.82)',
    letterSpacing: 1,
  },
  sheetHeroTitle: {
    ...typography.h2,
    color: '#FFFFFF',
  },
  closeOrb: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    backgroundColor: colors.status.dangerBg,
    color: colors.status.danger,
    padding: spacing.compact,
    borderRadius: radii.sm,
    ...typography.caption,
  },
  optionStack: {
    gap: spacing.compact,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing.compact,
    minHeight: 68,
  },
  optionPressed: {
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionCopy: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  optionDesc: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  pickerContainer: {
    gap: spacing.compact,
  },
  spacePickList: {
    maxHeight: 280,
  },
  spacePickContent: {
    gap: spacing[1],
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
    paddingVertical: spacing[3],
  },
  loadingCopy: {
    ...typography.label,
    color: colors.text.secondary,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: spacing[3],
    gap: spacing[1],
  },
  emptyTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  emptyDesc: {
    ...typography.caption,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  inlineCreateBtn: {
    marginTop: spacing[1],
    backgroundColor: brandColors.primary,
    paddingHorizontal: spacing[2],
    paddingVertical: 10,
    borderRadius: radii.md,
  },
  inlineCreateLabel: {
    ...typography.label,
    color: '#FFFFFF',
  },
  backMenuBtn: {
    alignItems: 'center',
    paddingVertical: spacing[1],
  },
  backMenuText: {
    ...typography.label,
    color: brandColors.primary,
  },
});
