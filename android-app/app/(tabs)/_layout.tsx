import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Redirect, Tabs, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudioTabBar, STUDIO_TAB_BAR_HEIGHT } from '@/screens/tabs-shell/StudioTabBar';
import { VinylMiniBar } from '@/screens/tabs-shell/VinylMiniBar';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  leaveSharedVoiceSession,
  toggleMinimizedVoiceMicrophone,
} from '@/services/voice/VoiceSessionManager';
import { colors, spacing } from '@/theme';

export default function TabsLayout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { activeRoom, hasStoredCredentials, isAuthenticated, isHydrated, setActiveRoom, updateActiveRoomMute, user } =
    useSession();
  const [miniBusy, setMiniBusy] = useState(false);
  const [miniError, setMiniError] = useState<string | null>(null);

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

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const dmUnreadCount = (dmThreadsQuery.data?.threads ?? []).reduce(
    (sum, thread) => sum + thread.unreadCount,
    0,
  );
  const bottomOffset = STUDIO_TAB_BAR_HEIGHT + Math.max(insets.bottom, spacing[1]) + spacing[1];

  if (isHydrated && !hasStoredCredentials) {
    return <Redirect href="/(auth)" />;
  }

  const handleToggleMic = async () => {
    if (!activeRoom || !user || miniBusy) return;
    setMiniBusy(true);
    setMiniError(null);
    try {
      const nextMicEnabled = await toggleMinimizedVoiceMicrophone();
      const nextMuted = !nextMicEnabled;
      await api.setParticipantMute(activeRoom.id, user.id, nextMuted);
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
    setMiniBusy(true);
    setMiniError(null);
    try {
      await leaveSharedVoiceSession({ skipBackendReport: true });
      try {
        await api.leaveRoom(roomId);
      } catch (leaveError) {
        if (
          !(leaveError instanceof ApiError) ||
          (leaveError.status !== 404 && leaveError.code !== 'ROOM_ENDED')
        ) {
          throw leaveError;
        }
      }
      setActiveRoom(null);
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['room', roomId] });
    } catch (error) {
      setMiniError(getErrorMessage(error));
    } finally {
      setMiniBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <Tabs
        tabBar={(props) => <StudioTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: colors.bg.canvas },
        }}
      >
        <Tabs.Screen name="discover" options={{ title: 'Discover' }} />
        <Tabs.Screen
          name="messages"
          options={{
            title: 'Messages',
            tabBarBadge: dmUnreadCount > 0 ? dmUnreadCount : undefined,
          }}
        />
        <Tabs.Screen name="create-room" options={{ title: 'Create Room' }} />
        <Tabs.Screen
          name="activity"
          options={{
            title: 'Activity',
            tabBarBadge: unreadCount > 0 ? unreadCount : undefined,
          }}
        />
        <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
      </Tabs>

      {activeRoom ? (
        <VinylMiniBar
          room={activeRoom}
          bottomOffset={bottomOffset}
          isBusy={miniBusy}
          errorText={miniError}
          onOpenRoom={() =>
            router.push({ pathname: '/room/[id]', params: { id: activeRoom.id } })
          }
          onToggleMic={() => void handleToggleMic()}
          onLeaveRoom={() => void handleLeaveActiveRoom()}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
  },
});
