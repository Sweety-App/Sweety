import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Svg, { Defs, RadialGradient as SvgRadialGradient, Rect, Stop } from 'react-native-svg';
import {
  Check,
  ChevronDown,
  Coins,
  Crown,
  Flag,
  Gift,
  Hand,
  Headphones,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Share2,
  Shield,
  Sliders,
  Smile,
  UserMinus,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import { useVoiceRoom } from '@/hooks/useVoiceRoom';
import { api, getErrorMessage } from '@/services/api';
import type { VoiceDirectoryParticipant, VoiceParticipantState } from '@/services/voice/voice.types';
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
  GIFT_CATEGORIES,
  type GiftCatalogItem,
  type GiftCategory,
  type RoomChatMessage,
  type RoomGiftDeliveredEvent,
  type RoomGiftFeedItem,
  type SessionParticipantItem,
  type SessionSeatItem,
  type VoiceSessionDetail,
  mapSessionRoleToRoomRole,
} from '@/types/api';
import GradientBackground from '@/components/tweo/GradientBackground';

type ActiveModalSheet =
  | null
  | 'participants'
  | 'chat'
  | 'gifts'
  | 'requests'
  | 'management'
  | 'settings';

const QUICK_REACTIONS = ['❤️', '🔥', '👏', '✨', '💎'] as const;
const GIFT_QUANTITIES = [1, 5, 10] as const;

interface SpeakerStageProps {
  session: VoiceSessionDetail;
  voiceByUserId: Map<string, VoiceParticipantState>;
  pendingRequestUserIds: Set<string>;
  canManageRequests: boolean;
  onSelectParticipant: (p: SessionParticipantItem) => void;
  onPressEmptySeat: (seatNumber: number) => void;
}

const SpeakingPulseHalo = React.memo(function SpeakingPulseHalo({
  active,
  size,
  color = colors.status.speakingCrimson,
}: {
  active: boolean;
  size: number;
  color?: string;
}) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 620,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 620,
          easing: Easing.in(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulse]);

  if (!active) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.speakingRing,
        {
          width: size + 12,
          height: size + 12,
          borderRadius: (size + 12) / 2,
          borderColor: color,
          transform: [
            {
              scale: pulse.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 1.15],
              }),
            },
          ],
          opacity: pulse.interpolate({
            inputRange: [0, 1],
            outputRange: [0.85, 0.2],
          }),
        },
      ]}
    />
  );
});

const SpeakerStageSection = React.memo(function SpeakerStageSection({
  session,
  voiceByUserId,
  pendingRequestUserIds,
  canManageRequests,
  onSelectParticipant,
  onPressEmptySeat,
}: SpeakerStageProps) {
  const participantByUserId = useMemo(() => {
    const m = new Map<string, SessionParticipantItem>();
    for (const p of session.participants) {
      m.set(p.userId, p);
    }
    return m;
  }, [session.participants]);

  const seats = useMemo(
    () => [...session.seats].sort((a, b) => a.seatNumber - b.seatNumber),
    [session.seats],
  );

  const hostSeat = seats[0];
  const guestSeats = seats.slice(1);
  const hostOccupant = hostSeat?.occupant ? participantByUserId.get(hostSeat.occupant.id) : undefined;
  const hostVoice = hostOccupant ? voiceByUserId.get(hostOccupant.userId) : undefined;
  const hostSpeaking = Boolean(hostVoice?.isSpeaking && !(hostOccupant?.isMuted ?? hostVoice?.isMuted));
  const hostMuted = hostVoice ? hostVoice.isMuted : (hostOccupant?.isMuted ?? false);

  const listeners = useMemo(
    () => session.participants.filter((p) => p.role === 'LISTENER'),
    [session.participants],
  );

  const renderSeatSlot = (seat: SessionSeatItem) => {
    const occupant = seat.occupant ? participantByUserId.get(seat.occupant.id) : undefined;
    const rtc = occupant ? voiceByUserId.get(occupant.userId) : undefined;
    const muted = rtc ? rtc.isMuted : (seat.occupant?.isMuted ?? true);
    const speaking = Boolean(rtc?.isSpeaking && !muted);
    const seatRole = occupant?.role ?? seat.occupant?.role;

    if (!seat.occupant || !occupant) {
      return (
        <Pressable
          key={seat.id}
          onPress={() => onPressEmptySeat(seat.seatNumber)}
          accessibilityRole="button"
          accessibilityLabel={`Seat ${seat.seatNumber + 1} empty`}
          style={({ pressed }) => [styles.seatCell, pressed && styles.seatPressed]}
        >
          <View style={styles.seatNumberBadge}>
            <Text style={[styles.seatNumberText, tabularNums]}>{seat.seatNumber + 1}</Text>
          </View>
          <View style={[styles.emptySeatCircle, seat.isLocked && styles.lockedSeatCircle]}>
            {seat.isLocked ? (
              <Lock size={17} color={stageColors.textMuted} />
            ) : (
              <Plus size={18} color={stageColors.navInactive} />
            )}
          </View>
          <Text style={styles.seatEmptyLabel} numberOfLines={1}>
            {seat.isLocked ? 'Locked' : canManageRequests ? `Seat ${seat.seatNumber + 1}` : 'Tap Mic'}
          </Text>
        </Pressable>
      );
    }

    return (
      <Pressable
        key={seat.id}
        onPress={() => onSelectParticipant(occupant)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.seatCell, pressed && styles.seatPressed]}
      >
        <View style={styles.seatNumberBadge}>
          <Text style={[styles.seatNumberText, tabularNums]}>{seat.seatNumber + 1}</Text>
        </View>

        <View style={styles.avatarWrap}>
          <SpeakingPulseHalo
            active={speaking}
            size={60}
            color={seatRole === 'CO_HOST' ? colors.status.speakingCrimson : colors.status.live}
          />
          <AvatarWithPresence
            name={occupant.displayName}
            avatarId={occupant.avatarId}
            size={60}
            speaking={speaking}
            muted={muted}
            tone="stage"
            roleBadge={mapSessionRoleToRoomRole(occupant.role)}
          />
        </View>

        <View style={styles.seatLabelRow}>
          {seatRole === 'CO_HOST' ? (
            <View style={styles.coHostChip}>
              <Text style={styles.roleTinyText}>CO</Text>
            </View>
          ) : seatRole === 'MODERATOR' ? (
            <View style={styles.modChip}>
              <Text style={styles.roleTinyText}>MOD</Text>
            </View>
          ) : null}
          <Text style={styles.seatName} numberOfLines={1}>
            {occupant.displayName || occupant.username}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.stageContainer}>
      {/* Host Stage Spotlight + 18% radial #B80D48 glow behind Host seat */}
      <View style={styles.hostZone}>
        <Svg
          pointerEvents="none"
          width={220}
          height={150}
          style={styles.hostRadialGlow}
        >
          <Defs>
            <SvgRadialGradient id="tweoHostGlow" cx="50%" cy="46%" r="50%">
              <Stop offset="0%" stopColor={brandColors.primary} stopOpacity="0.18" />
              <Stop offset="55%" stopColor={brandColors.primary} stopOpacity="0.09" />
              <Stop offset="100%" stopColor={brandColors.primary} stopOpacity="0" />
            </SvgRadialGradient>
          </Defs>
          <Rect x="0" y="0" width="220" height="150" fill="url(#tweoHostGlow)" />
        </Svg>

        <Pressable
          onPress={() => hostOccupant && onSelectParticipant(hostOccupant)}
          style={({ pressed }) => [styles.hostCardBtn, pressed && styles.seatPressed]}
        >
          <View style={styles.hostAvatarWrap}>
            <SpeakingPulseHalo
              active={hostSpeaking}
              size={78}
              color={colors.status.speakingCrimson}
            />
            <AvatarWithPresence
              name={session.host.displayName}
              avatarId={session.host.avatarId}
              size={78}
              speaking={hostSpeaking}
              muted={hostMuted}
              tone="stage"
              roleBadge="host"
              ringColor={brandColors.primary}
            />
          </View>
          <View style={styles.hostBadgeRow}>
            <Crown size={12} color={colors.status.coins} />
            <Text style={styles.hostBadgeText}>HOST</Text>
            {hostMuted ? <MicOff size={11} color="#FCA5A5" /> : null}
          </View>
          <Text style={styles.hostDisplayName} numberOfLines={1}>
            {session.host.displayName || session.host.username}
          </Text>
        </Pressable>
      </View>

      {/* Dynamic Numbered Speaker Seats (adapts to backend maxSpeakers 2..8) */}
      <View style={styles.speakerGrid}>
        {guestSeats.map(renderSeatSlot)}
      </View>

      {/* Horizontal Listeners Strip */}
      <View style={styles.audienceSection}>
        <View style={styles.audienceHeader}>
          <Headphones size={13} color={stageColors.textSecondary} />
          <Text style={[styles.audienceHeading, tabularNums]}>
            Audience ({listeners.length})
          </Text>
        </View>
        {listeners.length === 0 ? (
          <Text style={styles.audienceEmptyText}>Listeners who join appear here cleanly</Text>
        ) : (
          <FlatList
            horizontal
            data={listeners}
            keyExtractor={(l) => l.userId}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.audienceStrip}
            renderItem={({ item }) => {
              const raised = pendingRequestUserIds.has(item.userId);
              return (
                <Pressable
                  onPress={() => onSelectParticipant(item)}
                  style={({ pressed }) => [styles.listenerItem, pressed && styles.seatPressed]}
                >
                  <View style={styles.listenerAvatarBox}>
                    <AvatarWithPresence
                      name={item.displayName}
                      avatarId={item.avatarId}
                      size={40}
                      tone="stage"
                    />
                    {raised ? (
                      <View style={styles.raisedHandBadge}>
                        <Hand size={10} color="#FFFFFF" />
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.listenerName} numberOfLines={1}>
                    {item.displayName || item.username}
                  </Text>
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </View>
  );
});

export default function LiveRoomScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { sessionId = '', spaceId: paramSpaceId = '' } = useLocalSearchParams<{
    sessionId: string;
    spaceId?: string;
  }>();

  const { user, activeRoom, setActiveRoom, updateActiveRoomMute } = useSession();
  const {
    subscribedSessionIds,
    outbox,
    roomGiftAlerts,
    dismissRoomGiftAlert,
    subscribeSpace,
    unsubscribeSpace,
    subscribeSession,
    unsubscribeSession,
    sendSessionMessageOptimistic,
    retrySessionMessage,
    dismissFailedSessionMessage,
  } = useMessaging();

  const [openSheet, setOpenSheet] = useState<ActiveModalSheet>(null);
  const [exitOverlayOpen, setExitOverlayOpen] = useState(false);
  const [selectedParticipant, setSelectedParticipant] = useState<SessionParticipantItem | null>(null);
  const [chatText, setChatText] = useState('');
  const [selectedGiftCategory, setSelectedGiftCategory] = useState<GiftCategory>('appreciation');
  const [selectedGift, setSelectedGift] = useState<GiftCatalogItem | null>(null);
  const [selectedGiftRecipientId, setSelectedGiftRecipientId] = useState<string>('');
  const [selectedGiftQty, setSelectedGiftQty] = useState<number>(1);
  const [participantFilter, setParticipantFilter] = useState<'all' | 'speakers' | 'audience'>('all');
  const [participantSearch, setParticipantSearch] = useState('');
  const [isExiting, setIsExiting] = useState(false);
  const [feedbackToast, setFeedbackToast] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [followedInOverlay, setFollowedInOverlay] = useState<Set<string>>(() => new Set());
  const [olderMessages, setOlderMessages] = useState<RoomChatMessage[]>([]);
  const [olderChatCursor, setOlderChatCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlderChat, setLoadingOlderChat] = useState(false);

  const activeRoomRef = useRef(activeRoom);
  activeRoomRef.current = activeRoom;
  const sessionStartTimestampRef = useRef(Date.now());

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => api.getSession(sessionId),
    initialData: () => queryClient.getQueryData<{ session: VoiceSessionDetail }>(['session', sessionId]),
    enabled: Boolean(sessionId),
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000,
    refetchInterval: false,
    refetchIntervalInBackground: false,
  });

  const session = sessionQuery.data?.session;
  const resolvedSpaceId = session?.spaceId || paramSpaceId;
  const permissions = useMemo(() => new Set(session?.permissions ?? []), [session?.permissions]);

  const canManageRequests = permissions.has('session.speakers.approve');
  const canModerate = permissions.has('session.participants.mute') || permissions.has('session.participants.remove');
  const canManageCoHosts = permissions.has('session.co_hosts.manage');
  const canTransferHost = permissions.has('session.host.transfer');
  const canEndSession = permissions.has('space.session.end');
  const canModerateChat = permissions.has('session.chat.moderate');

  const speakerRequestsQuery = useQuery({
    queryKey: ['session', sessionId, 'speaker-requests'],
    queryFn: () => api.listSessionSpeakerRequests(sessionId),
    enabled: Boolean(sessionId && session && canManageRequests && openSheet === 'requests'),
    refetchInterval: subscribedSessionIds.has(sessionId) ? false : 15_000,
  });

  const messagesQuery = useQuery({
    queryKey: ['session', sessionId, 'messages'],
    queryFn: () => api.listSessionMessages(sessionId, { limit: 40 }),
    enabled: Boolean(sessionId && session && openSheet === 'chat'),
    refetchInterval: subscribedSessionIds.has(sessionId) ? false : 15_000,
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
    enabled: openSheet === 'gifts',
  });

  const giftCatQuery = useQuery({
    queryKey: ['gifts', 'categories'],
    queryFn: api.listGiftCategories,
    enabled: openSheet === 'gifts',
  });

  const giftCatalogQuery = useQuery({
    queryKey: ['gifts', 'catalog', selectedGiftCategory],
    queryFn: () => api.listGiftCatalog(selectedGiftCategory),
    enabled: openSheet === 'gifts',
  });

  const giftRecipientsQuery = useQuery({
    queryKey: ['session', sessionId, 'gift-recipients'],
    queryFn: () => api.listSessionGiftRecipients(sessionId),
    enabled: Boolean(sessionId && openSheet === 'gifts'),
  });

  const giftFeedQuery = useQuery({
    queryKey: ['session', sessionId, 'gifts'],
    queryFn: () => api.listSessionGiftFeed(sessionId),
    enabled: Boolean(sessionId && openSheet === 'gifts'),
  });

  const suggestedUsersQuery = useQuery({
    queryKey: ['discovery', 'people', 'suggested'],
    queryFn: () => api.listDiscoveryPeople({ tab: 'suggested', limit: 6 }),
    enabled: exitOverlayOpen,
  });

  // Subscribe WebSocket channels on mount; never disconnect when opening bottom sheets
  useEffect(() => {
    if (!sessionId) return;
    subscribeSession(sessionId);
    return () => unsubscribeSession(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (!resolvedSpaceId) return;
    subscribeSpace(resolvedSpaceId);
    return () => unsubscribeSpace(resolvedSpaceId);
  }, [resolvedSpaceId]);

  // Directory participant sync for LiveKit voice engine
  const participants = Array.isArray(session?.participants)
    ? session.participants
    : [];

  const directoryParticipants = useMemo(() => {
    return (Array.isArray(session?.participants) ? session.participants : []).map((p) => ({
      userId: p.userId,
      livekitIdentity: p.livekitIdentity,
      username: p.username ?? '',
      displayName: p.displayName ?? 'User',
      avatarId: p.avatarId ?? null,
      role: mapSessionRoleToRoomRole(p.role),
      seatIndex: p.seatNumber ?? null,
      isMuted: Boolean(p.isMuted),
      isOnline: Boolean(p.isOnline),
      isDisconnected: p.status === 'DISCONNECTED',
    }));
  }, [participants]);

  const initialCredentials = useMemo(() => {
    if (!activeRoom || activeRoom.id !== sessionId || !activeRoom.rtcToken || !activeRoom.rtcUrl) {
      return null;
    }
    return {
      roomId: activeRoom.id,
      livekitRoomName: activeRoom.livekitRoomName ?? session?.livekitRoomName ?? sessionId,
      rtcToken: activeRoom.rtcToken,
      rtcUrl: activeRoom.rtcUrl,
      participantId: activeRoom.participantId,
      role: activeRoom.role,
      expiresAt: activeRoom.tokenExpiresAt,
    };
  }, [activeRoom, session?.livekitRoomName, sessionId]);

  const navigateToEndedScreen = useCallback(
    (reason?: string) => {
      setActiveRoom(null);
      const elapsedSec = session?.startedAt
        ? Math.round((Date.now() - new Date(session.startedAt).getTime()) / 1000)
        : Math.round((Date.now() - sessionStartTimestampRef.current) / 1000);
      router.replace({
        pathname: '/room/ended',
        params: {
          sessionId,
          ...(resolvedSpaceId ? { spaceId: resolvedSpaceId } : {}),
          title: session?.title || session?.spaceName || 'Voice Session',
          durationSeconds: String(Math.max(0, elapsedSec)),
          participantCount: String(session?.participantCount ?? 0),
          ...(reason ? { reason } : {}),
        },
      });
    },
    [resolvedSpaceId, router, session?.participantCount, session?.spaceName, session?.startedAt, session?.title, sessionId, setActiveRoom],
  );

  const voice = useVoiceRoom({
    roomId: sessionId,
    mode: 'session',
    enabled: Boolean(sessionId && session && session.status !== 'CLOSED'),
    initialCredentials,
    directoryParticipants,
    onRoomEnded: (reason) => {
      if (!isExiting) {
        navigateToEndedScreen(reason);
      }
    },
  });

  console.log('[LIVE ROOM RENDER]', {
    sessionId: session?.id,
    sessionStatus: session?.status,
    myRole: session?.myRole,
    participantCount: session?.participants?.length,
    activeRoomId: activeRoom?.id,
    connectionState: voice.connectionState,
  });
  // Sync Session context MiniBar and server role transitions cleanly
  useEffect(() => {
    console.log('[SESSION SYNC EFFECT]', {
      sessionId: session?.id,
      role: session?.myRole,
      activeRoomId: activeRoomRef.current?.id,
    });
    if (!session || session.status === 'CLOSED' || !session.myRole) {
      return;
    }

    const nextVoiceRole = mapSessionRoleToRoomRole(session.myRole);

    // Synchronize the server role with the voice connection.
    void voice.syncServerRole(session.myRole);

    // Update the active room only when its values actually change.
    const prev = activeRoomRef.current;

    const nextActiveRoom = {
      ...(prev?.id === session.id ? prev : {}),
      id: session.id,
      spaceId: session.spaceId,
      apiMode: 'session' as const,
      title: session.title || session.spaceName,
      role: nextVoiceRole,
      isMuted:
        voice.connectionState === 'connected'
          ? !voice.isMicrophoneEnabled
          : session.myMuted,
      livekitRoomName: session.livekitRoomName,
    };

    if (
      prev?.id === nextActiveRoom.id &&
      prev?.role === nextActiveRoom.role &&
      prev?.isMuted === nextActiveRoom.isMuted &&
      prev?.title === nextActiveRoom.title &&
      prev?.spaceId === nextActiveRoom.spaceId &&
      prev?.livekitRoomName === nextActiveRoom.livekitRoomName
    ) {
      return;
    }

    setActiveRoom(nextActiveRoom);
  }, [
    session?.id,
    session?.status,
    session?.myRole,
    session?.spaceId,
    session?.title,
    session?.spaceName,
    session?.myMuted,
    session?.livekitRoomName,
    voice.connectionState,
    voice.isMicrophoneEnabled,
    voice.syncServerRole,
    setActiveRoom,
  ]);

  useEffect(() => {
    if (session?.status === 'CLOSED' && !isExiting) {
      navigateToEndedScreen('This live session has ended. The Space remains open.');
    }
  }, [isExiting, navigateToEndedScreen, session?.status]);

  const voiceByUserId = useMemo(() => {
    const map = new Map<string, VoiceParticipantState>();
    for (const vp of voice.participants) {
      if (vp.userId) map.set(vp.userId, vp);
    }
    return map;
  }, [voice.participants]);

  const followSpaceMutation = useMutation({
    mutationFn: () => api.joinSpace(resolvedSpaceId),
    onSuccess: () => {
      setFeedbackToast({ tone: 'ok', text: 'Following permanent Space!' });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
    },
    onError: (err) => setFeedbackToast({ tone: 'error', text: getErrorMessage(err) }),
  });

  const raiseHandMutation = useMutation({
    mutationFn: () => api.requestSessionSpeaker(sessionId),
    onSuccess: () => {
      setFeedbackToast({ tone: 'ok', text: 'Hand raised! Waiting for Host or Moderator approval.' });
      if (openSheet === 'requests' && canManageRequests) {
        void queryClient.invalidateQueries({ queryKey: ['session', sessionId, 'speaker-requests'] });
      }
    },
    onError: (err) => setFeedbackToast({ tone: 'error', text: getErrorMessage(err) }),
  });

  const reviewRequestMutation = useMutation({
    mutationFn: ({ requestId, approve }: { requestId: string; approve: boolean }) =>
      approve
        ? api.approveSessionSpeakerRequest(sessionId, requestId)
        : api.rejectSessionSpeakerRequest(sessionId, requestId),
    onSuccess: (_, vars) => {
      setFeedbackToast({
        tone: 'ok',
        text: vars.approve ? 'Speaker promoted onto stage!' : 'Request declined.',
      });
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      if (openSheet === 'requests') {
        void queryClient.invalidateQueries({ queryKey: ['session', sessionId, 'speaker-requests'] });
      }
    },
    onError: (err) => setFeedbackToast({ tone: 'error', text: getErrorMessage(err) }),
  });

  const sendGiftMutation = useMutation({
    mutationFn: async () => {
      if (!selectedGift || !selectedGiftRecipientId) {
        throw new Error('Select a recipient and gift first.');
      }
      const key = `gift_${sessionId}_${selectedGift.id}_${selectedGiftRecipientId}_${selectedGiftQty}_${Date.now()}`;
      return api.sendSessionGift(sessionId, {
        recipientUserId: selectedGiftRecipientId,
        giftId: selectedGift.id,
        quantity: selectedGiftQty,
        idempotencyKey: key,
      });
    },
    onSuccess: (res) => {
      setOpenSheet(null);
      setFeedbackToast({
        tone: 'ok',
        text: `Sent ${selectedGiftQty}x ${res.giftName} (${res.totalCost} coins)!`,
      });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId, 'gifts'] });
    },
    onError: (err) => setFeedbackToast({ tone: 'error', text: getErrorMessage(err) }),
  });

  const followSingleUserMutation = useMutation({
    mutationFn: async ({ userId, requestId, incoming }: { userId: string; requestId?: string | null; incoming?: boolean }) => {
      if (incoming && requestId) {
        await api.acceptFriendRequest(requestId);
      } else {
        await api.sendFriendRequest(userId);
      }
      return userId;
    },
    onSuccess: (uid) => {
      setFollowedInOverlay((prev) => new Set(prev).add(uid));
      void queryClient.invalidateQueries({ queryKey: ['discovery', 'people'] });
      void queryClient.invalidateQueries({ queryKey: ['friends'] });
    },
  });

  const followAllMutation = useMutation({
    mutationFn: async () => {
      const candidates = (suggestedUsersQuery.data?.people ?? []).filter(
        (p) => p.relationship === 'none' && !followedInOverlay.has(p.id),
      );
      await Promise.allSettled(
        candidates.map((p) => api.sendFriendRequest(p.id)),
      );
      return candidates.map((c) => c.id);
    },
    onSuccess: (ids) => {
      setFollowedInOverlay((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
      setFeedbackToast({ tone: 'ok', text: `Sent follow requests to ${ids.length} members!` });
    },
  });

  const handleToggleMic = async () => {
    if (!session || !user) return;
    if (!voice.canPublishAudio) {
      raiseHandMutation.mutate();
      return;
    }
    try {
      const nextEnabled = await voice.toggleMicrophone();
      const nextMuted = !nextEnabled;
      updateActiveRoomMute(nextMuted);
      if (nextMuted) {
        await api.muteSessionParticipant(sessionId, user.id).catch(() => { });
      } else {
        await api.unmuteSessionParticipant(sessionId, user.id).catch(() => { });
      }
    } catch (err) {
      setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
    }
  };

  const handleSendReaction = async (emoji: string) => {
    const ok = await sendSessionMessageOptimistic(sessionId, emoji);
    if (!ok) {
      setFeedbackToast({ tone: 'error', text: 'Failed to send reaction.' });
    }
  };

  const handleSendChat = async () => {
    const trimmed = chatText.trim();
    if (!trimmed) return;
    setChatText('');
    await sendSessionMessageOptimistic(sessionId, trimmed);
  };

  const handleEndSessionHost = async () => {
    setIsExiting(true);
    try {
      await voice.leaveVoiceRoom().catch(() => { });
      await api.endSession(sessionId);
      setOpenSheet(null);
      navigateToEndedScreen('Session ended by host. Permanent Space remains open.');
    } catch (err) {
      setIsExiting(false);
      setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
    }
  };

  const handleConfirmExit = async () => {
    setIsExiting(true);
    setExitOverlayOpen(false);
    try {
      await voice.leaveVoiceRoom();
      setActiveRoom(null);
      if (session?.hostLeavePolicy === 'end' && session.myRole === 'HOST') {
        navigateToEndedScreen('Host exited session. Permanent Space stays active.');
      } else if (resolvedSpaceId) {
        router.replace({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } });
      } else {
        router.replace('/(tabs)/party');
      }
    } catch {
      setActiveRoom(null);
      if (resolvedSpaceId) {
        router.replace({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } });
      } else {
        router.replace('/(tabs)/party');
      }
    }
  };

  const handleMinimize = () => {
    voice.markMinimized(sessionId);
    setOpenSheet(null);
    router.replace('/(tabs)');
  };

  const pendingRequests = speakerRequestsQuery.data?.requests ?? [];
  const pendingRequestUserIds = useMemo(
    () => new Set(pendingRequests.map((r) => r.userId)),
    [pendingRequests],
  );
  const myHandRaised = Boolean(user?.id && pendingRequestUserIds.has(user.id));

  const effectiveChatCursor =
    olderChatCursor !== undefined ? olderChatCursor : (messagesQuery.data?.nextCursor ?? null);

  const handleLoadEarlierChat = async () => {
    if (!effectiveChatCursor || loadingOlderChat) return;
    setLoadingOlderChat(true);
    try {
      const page = await api.listSessionMessages(sessionId, { cursor: effectiveChatCursor, limit: 30 });
      setOlderMessages((prev) => [...page.messages, ...prev]);
      setOlderChatCursor(page.nextCursor ?? null);
    } catch (err) {
      setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
    } finally {
      setLoadingOlderChat(false);
    }
  };

  const messages = useMemo(() => {
    const seen = new Set<string>();
    const combined: RoomChatMessage[] = [];
    for (const m of [...olderMessages, ...(messagesQuery.data?.messages ?? [])]) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        combined.push(m);
      }
    }
    const pendingMsgs = (outbox.room[sessionId] ?? []).map<RoomChatMessage>((p) => ({
      id: p.idempotencyKey,
      roomId: sessionId,
      kind: 'text',
      sender: p.sender,
      body: p.body,
      createdAt: p.createdAt,
      clientStatus: p.status,
      localError: p.errorMessage,
      idempotencyKey: p.idempotencyKey,
    }));
    return [...combined, ...pendingMsgs];
  }, [messagesQuery.data?.messages, olderMessages, outbox.room, sessionId]);

  const floatingMessages = useMemo(() => messages.slice(-4), [messages]);
  const activeGiftAlert: RoomGiftDeliveredEvent | undefined = (roomGiftAlerts[sessionId] ?? [])[0];

  useEffect(() => {
    if (!activeGiftAlert) return;
    const t = setTimeout(() => {
      dismissRoomGiftAlert(sessionId, activeGiftAlert.giftTransactionId);
    }, 4500);
    return () => clearTimeout(t);
  }, [activeGiftAlert, dismissRoomGiftAlert, sessionId]);

  const filteredParticipants = useMemo(() => {
    const list = session?.participants ?? [];
    const q = participantSearch.trim().toLowerCase();
    return list.filter((p) => {
      if (participantFilter === 'speakers' && p.role === 'LISTENER') return false;
      if (participantFilter === 'audience' && p.role !== 'LISTENER') return false;
      const displayName = (p.displayName ?? '').toLowerCase();
      const username = (p.username ?? '').toLowerCase();

      if (q && !displayName.includes(q) && !username.includes(q)) {
        return false;
      }
      return true;
    });
  }, [participantFilter, participantSearch, session?.participants]);

  const openParticipantSheetAction = useCallback(
    async (action: () => Promise<unknown>, okMsg: string) => {
      try {
        await action();
        setFeedbackToast({ tone: 'ok', text: okMsg });
        setSelectedParticipant(null);
        void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      } catch (err) {
        setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
      }
    },
    [queryClient, sessionId],
  );

  if (sessionQuery.isPending) {
    return (
      <View style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        gap: 12
      }}
      >
        <StatusBar style="light" />
        <ActivityIndicator size="large" color={brandColors.primary} />
        <Text style={styles.loadingStageText}>Joining Audio Stage...</Text>
      </View>
    );
  }

  if (sessionQuery.isError || !session) {
    return (
      <SoftGradientSurface
        colors={gradients.stagePlum.colors}
        start={gradients.stagePlum.start}
        end={gradients.stagePlum.end}
        style={styles.fullCenter}
      >
        <StatusBar style="light" />
        <StateView
          kind="error"
          title="Cannot enter voice session"
          body={getErrorMessage(sessionQuery.error)}
          actionLabel="Go Back"
          onAction={() =>
            resolvedSpaceId
              ? router.replace({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } })
              : router.replace('/(tabs)/party')
          }
        />
      </SoftGradientSurface>
    );
  }

  const walletBalance = walletQuery.data?.availableDiamonds ?? user?.coinBalance ?? 0;
  const giftRecipients = giftRecipientsQuery.data?.recipients ?? [];
  const giftCatalog = giftCatalogQuery.data?.gifts ?? [];
  const giftFeed: RoomGiftFeedItem[] = giftFeedQuery.data?.gifts ?? [];
  const isListener = session.myRole === 'LISTENER';
  console.log('[LIVE ROOM UI]', {
    hasSession: !!session,
    hasActiveRoom: !!activeRoom,
    status: session?.status,
    role: session?.myRole,
    connectionState: voice.connectionState,
  });
  return (
    <View
      style={{
        flex: 1,
        width: '100%',
        backgroundColor: '#FFD6DC',
      }}
    >

      <StatusBar style="light" />
      {/* Compact Live Room Header */}
      <View style={[styles.headerBar, { paddingTop: Math.max(insets.top, spacing[1]) + 4 }]}>
        <Pressable
          onPress={handleMinimize}
          accessibilityRole="button"
          accessibilityLabel="Minimize voice room"
          style={styles.headerDarkBtn}
        >
          <ChevronDown size={19} color={stageColors.textPrimary} />
        </Pressable>

        <AvatarWithPresence
          name={session.spaceName}
          avatarId={session.host?.avatarId ?? null}
          size={36}
          online
          tone="stage"
        />

        <View style={styles.headerTitleCol}>
          <Text style={styles.roomTitleText} numberOfLines={1}>
            {session.title || session.spaceName}
          </Text>
          <View style={styles.roomMetaLine}>
            <Text style={styles.roomIdTag}>ID {session.id.slice(0, 6).toUpperCase()}</Text>
            <Text style={styles.metaDot}>·</Text>
            <Users size={11} color={stageColors.textSecondary} />
            <Text style={[styles.metaCountText, tabularNums]}>{session.participantCount}</Text>
            {session.mySpaceRole === null ? (
              <Pressable
                onPress={() => followSpaceMutation.mutate()}
                style={styles.followSpaceChip}
              >
                <Text style={styles.followSpaceText}>+ Follow Room</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={() =>
              void Share.share({
                message: `Join us live in "${session.title || session.spaceName}" on Tweo!`,
              })
            }
            accessibilityLabel="Share room"
            style={styles.headerDarkBtn}
          >
            <Share2 size={17} color={stageColors.textPrimary} />
          </Pressable>
          <Pressable
            onPress={() => setOpenSheet('settings')}
            accessibilityLabel="More options"
            style={styles.headerDarkBtn}
          >
            <MoreHorizontal size={17} color={stageColors.textPrimary} />
          </Pressable>
          <Pressable
            onPress={() => setExitOverlayOpen(true)}
            accessibilityLabel="Exit room"
            style={styles.exitHeaderBtn}
          >
            <LogOut size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>

      {/* Reconnection / Role Notice Bar */}
      {voice.connectionState === 'reconnecting' || voice.connectionState === 'failed' ? (
        <Pressable onPress={() => void voice.retryConnect()} style={styles.reconnectBar}>
          <RefreshCw size={14} color="#FFFFFF" />
          <Text style={styles.reconnectText}>
            {voice.lastError || 'Audio reconnecting... Tap to retry LiveKit'}
          </Text>
        </Pressable>
      ) : null}

      {feedbackToast ? (
        <Pressable
          onPress={() => setFeedbackToast(null)}
          style={[
            styles.toastBar,
            { backgroundColor: feedbackToast.tone === 'error' ? colors.status.danger : 'rgba(21, 128, 61, 0.92)' },
          ]}
        >
          <Text style={styles.toastText}>{feedbackToast.text}</Text>
        </Pressable>
      ) : null}

      {/* Animated Gift Delivery Toast */}
      {activeGiftAlert ? (
        <Pressable
          onPress={() => dismissRoomGiftAlert(sessionId, activeGiftAlert.giftTransactionId)}
          style={styles.giftAlertBanner}
        >
          <Gift size={18} color={colors.status.coins} />
          <View style={styles.giftAlertCopy}>
            <Text style={styles.giftAlertTitle} numberOfLines={1}>
              {activeGiftAlert.sender.displayName} sent {activeGiftAlert.quantity}x {activeGiftAlert.giftName}
            </Text>
            <Text style={styles.giftAlertSub} numberOfLines={1}>
              to {activeGiftAlert.recipient.displayName} · {activeGiftAlert.totalCoinCost} coins
            </Text>
          </View>
        </Pressable>
      ) : null}

      {/* Scrollable Stage + Non-Blocking Activity Feed */}
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.stageScrollContent}
        showsVerticalScrollIndicator={false}
      >
        <SpeakerStageSection
          session={session}
          voiceByUserId={voiceByUserId}
          pendingRequestUserIds={pendingRequestUserIds}
          canManageRequests={canManageRequests}
          onSelectParticipant={setSelectedParticipant}
          onPressEmptySeat={() => {
            if (isListener) {
              raiseHandMutation.mutate();
            } else if (canManageRequests) {
              setOpenSheet('requests');
            }
          }}
        />


        <View style={styles.floatingFeedBox}>
          {floatingMessages.map((msg) => (
            <Pressable
              key={msg.id}
              onPress={() => setOpenSheet('chat')}
              style={[styles.floatingMsgRow, msg.kind === 'gift' && styles.floatingGiftMsg]}
            >
              <AvatarWithPresence name={msg.sender.displayName} avatarId={msg.sender.avatarId} size={22} tone="stage" />
              <Text style={styles.floatingMsgText} numberOfLines={2}>
                <Text style={styles.floatingMsgName}>{msg.sender.displayName}: </Text>
                {msg.body}
              </Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {/* Compact Bottom Controls Bar: Mic / Reactions / Chat / Gifts / More */}
      <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, spacing[1]) + 4 }]}>
        <Pressable
          onPress={() => void handleToggleMic()}
          accessibilityRole="button"
          accessibilityLabel={
            voice.canPublishAudio
              ? voice.isMicrophoneEnabled
                ? 'Mute microphone'
                : 'Unmute microphone'
              : myHandRaised
                ? 'Hand raised'
                : 'Raise hand'
          }
          style={[
            styles.ctrlBtn,
            voice.canPublishAudio
              ? voice.isMicrophoneEnabled
                ? styles.ctrlMicLive
                : styles.ctrlDark
              : myHandRaised
                ? styles.ctrlHandActive
                : styles.ctrlDark,
          ]}
        >
          {voice.canPublishAudio ? (
            voice.isMicrophoneEnabled ? (
              <Mic size={20} color="#FFFFFF" />
            ) : (
              <MicOff size={20} color="#FCA5A5" />
            )
          ) : (
            <Hand size={20} color={myHandRaised ? '#FFFFFF' : stageColors.navInactive} />
          )}
          <Text style={styles.ctrlLabel}>
            {voice.canPublishAudio ? (voice.isMicrophoneEnabled ? 'Mic On' : 'Muted') : myHandRaised ? 'Requested' : 'Speak'}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => void handleSendReaction(QUICK_REACTIONS[Math.floor(Math.random() * QUICK_REACTIONS.length)] ?? '❤️')}
          style={[styles.ctrlBtn, styles.ctrlDark]}
        >
          <Smile size={20} color={stageColors.navInactive} />
          <Text style={styles.ctrlLabel}>React</Text>
        </Pressable>

        <Pressable
          onPress={() => setOpenSheet('chat')}
          style={[styles.ctrlBtn, styles.ctrlDark]}
        >
          <MessageSquare size={20} color={stageColors.navInactive} />
          <Text style={styles.ctrlLabel}>Chat</Text>
        </Pressable>

        <Pressable
          onPress={() => setOpenSheet('gifts')}
          style={[styles.ctrlBtn, styles.ctrlGiftBtn]}
        >
          <Gift size={20} color={colors.status.coins} />
          <Text style={[styles.ctrlLabel, { color: colors.status.coins }]}>Gifts</Text>
        </Pressable>

        <Pressable
          onPress={() => setOpenSheet(canManageRequests ? 'management' : 'participants')}
          style={[styles.ctrlBtn, styles.ctrlDark]}
        >
          <Sliders size={20} color={stageColors.navInactive} />
          <Text style={styles.ctrlLabel}>More</Text>
          {pendingRequests.length > 0 && canManageRequests ? (
            <View style={styles.moreBadge}>
              <Text style={styles.moreBadgeText}>{pendingRequests.length}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* --- IN-SCREEN BOTTOM SHEETS (ZERO EXTRA ROUTES!) --- */}

      {/* 1. Participants Sheet */}
      <Modal
        visible={openSheet === 'participants'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenSheet(null)}>
          <Pressable style={styles.darkSheet} onPress={() => { }}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Participants ({session.participants.length})</Text>
              <Pressable onPress={() => setOpenSheet(null)}>
                <X size={20} color={stageColors.textSecondary} />
              </Pressable>
            </View>

            <TextInput
              value={participantSearch}
              onChangeText={setParticipantSearch}
              placeholder="Search participants..."
              placeholderTextColor={stageColors.textMuted}
              style={styles.darkInput}
            />

            <View style={styles.filterPillsRow}>
              {(['all', 'speakers', 'audience'] as const).map((tab) => (
                <Pressable
                  key={tab}
                  onPress={() => setParticipantFilter(tab)}
                  style={[styles.sheetTabPill, participantFilter === tab && styles.sheetTabPillActive]}
                >
                  <Text style={styles.sheetTabText}>{tab.toUpperCase()}</Text>
                </Pressable>
              ))}
            </View>

            <FlatList
              data={filteredParticipants}
              keyExtractor={(item) => item.userId}
              style={{ maxHeight: 330 }}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    setOpenSheet(null);
                    setSelectedParticipant(item);
                  }}
                  style={styles.partRow}
                >
                  <AvatarWithPresence name={item.displayName} avatarId={item.avatarId} size={40} tone="stage" />
                  <View style={styles.partInfo}>
                    <Text style={styles.partName}>{item.displayName}</Text>
                    <Text style={styles.partMeta}>
                      @{item.username} · {item.role}
                      {item.seatNumber !== null ? ` · Seat ${item.seatNumber + 1}` : ''}
                    </Text>
                  </View>
                  {item.isMuted ? <MicOff size={15} color="#FCA5A5" /> : <Mic size={15} color={colors.status.live} />}
                </Pressable>
              )}
            />
          </Pressable>
        </Pressable>
      </Modal>

      {/* 2. Chat Sheet */}
      <Modal
        visible={openSheet === 'chat'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.sheetBackdrop}
        >
          <Pressable style={styles.flex} onPress={() => setOpenSheet(null)} />
          <View style={styles.darkSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Session Chat</Text>
              <Pressable onPress={() => setOpenSheet(null)}>
                <X size={20} color={stageColors.textSecondary} />
              </Pressable>
            </View>

            <View style={styles.reactionBar}>
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => void handleSendReaction(emoji)}
                  style={styles.reactionChip}
                >
                  <Text style={styles.reactionEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>

            <FlatList
              data={messages}
              keyExtractor={(m) => m.id}
              style={{ maxHeight: 280 }}
              contentContainerStyle={{ gap: 8 }}
              ListHeaderComponent={
                effectiveChatCursor ? (
                  <Pressable
                    onPress={() => void handleLoadEarlierChat()}
                    disabled={loadingOlderChat}
                    style={[styles.menuRowDark, { justifyContent: 'center', marginBottom: 4 }]}
                  >
                    <Text style={styles.chatTime}>
                      {loadingOlderChat ? 'Loading...' : 'Load earlier messages'}
                    </Text>
                  </Pressable>
                ) : undefined
              }
              renderItem={({ item }) => (
                <Pressable
                  onLongPress={() => {
                    if (canModerateChat || item.sender.id === user?.id) {
                      void api.deleteSessionMessage(sessionId, item.id).then(() => {
                        queryClient.setQueryData<{ messages: RoomChatMessage[]; nextCursor?: string | null }>(
                          ['session', sessionId, 'messages'],
                          (old) => old
                            ? { ...old, messages: old.messages.filter((message) => message.id !== item.id) }
                            : old,
                        );
                      });
                    }
                  }}
                  style={styles.chatBubble}
                >
                  <View style={styles.chatRowTop}>
                    <Text style={styles.chatSender}>{item.sender.displayName}</Text>
                    <Text style={styles.chatTime}>
                      {item.clientStatus === 'sending'
                        ? 'Sending...'
                        : item.clientStatus === 'failed'
                          ? 'Failed (tap)'
                          : new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                  </View>
                  <Text style={styles.chatBody}>{item.body}</Text>
                  {item.clientStatus === 'failed' && item.idempotencyKey ? (
                    <View style={styles.retryRow}>
                      <Pressable onPress={() => void retrySessionMessage(sessionId, item.idempotencyKey!)}>
                        <Text style={styles.retryText}>Retry</Text>
                      </Pressable>
                      <Pressable onPress={() => dismissFailedSessionMessage(sessionId, item.idempotencyKey!)}>
                        <Text style={styles.dismissText}>Dismiss</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </Pressable>
              )}
            />

            <View style={styles.composerRow}>
              <TextInput
                value={chatText}
                onChangeText={setChatText}
                placeholder="Say something live (type @name to mention)..."
                placeholderTextColor={stageColors.textMuted}
                style={[styles.darkInput, { flex: 1 }]}
                onSubmitEditing={() => void handleSendChat()}
              />
              <Pressable onPress={() => void handleSendChat()} style={styles.sendChatBtn}>
                <Send size={17} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* 3. Gifts Sheet */}
      <Modal
        visible={openSheet === 'gifts'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenSheet(null)}>
          <Pressable style={styles.darkSheet} onPress={() => { }}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Send Virtual Gift</Text>
              <View style={styles.walletPill}>
                <Coins size={14} color={colors.status.coins} />
                <Text style={[styles.walletBalanceText, tabularNums]}>{walletBalance}</Text>
              </View>
            </View>

            <Text style={styles.subLabel}>RECIPIENT</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {giftRecipients.map((r) => {
                const chosen = selectedGiftRecipientId === r.userId;
                return (
                  <Pressable
                    key={r.userId}
                    onPress={() => setSelectedGiftRecipientId(r.userId)}
                    style={[styles.recipientChip, chosen && styles.recipientChipActive]}
                  >
                    <AvatarWithPresence name={r.displayName} avatarId={r.avatarId} size={24} tone="stage" />
                    <Text style={styles.recipientChipText}>{r.displayName}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 6 }}>
              {(giftCatQuery.data?.categories.map((c) => c.category) ?? GIFT_CATEGORIES).map((cat) => (
                <Pressable
                  key={cat}
                  onPress={() => setSelectedGiftCategory(cat)}
                  style={[styles.sheetTabPill, selectedGiftCategory === cat && styles.sheetTabPillActive]}
                >
                  <Text style={styles.sheetTabText}>{cat}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <ScrollView style={{ maxHeight: 190 }} contentContainerStyle={styles.giftsGrid}>
              {giftCatalog.map((g) => {
                const chosen = selectedGift?.id === g.id;
                return (
                  <Pressable
                    key={g.id}
                    onPress={() => setSelectedGift(g)}
                    style={[styles.giftCard, chosen && styles.giftCardActive]}
                  >
                    <Gift size={22} color={colors.status.coins} />
                    <Text style={styles.giftName} numberOfLines={1}>{g.name}</Text>
                    <Text style={[styles.giftCost, tabularNums]}>{g.coinCost} coins</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.qtyRow}>
              <Text style={styles.subLabel}>QTY:</Text>
              {GIFT_QUANTITIES.map((q) => (
                <Pressable
                  key={q}
                  onPress={() => setSelectedGiftQty(q)}
                  style={[styles.qtyChip, selectedGiftQty === q && styles.qtyChipActive]}
                >
                  <Text style={styles.qtyText}>x{q}</Text>
                </Pressable>
              ))}
              {giftFeed.length > 0 ? (
                <Text style={styles.recentFeedMini}>Recent: {giftFeed[0]!.giftName}</Text>
              ) : null}
            </View>

            <Pressable
              disabled={!selectedGift || !selectedGiftRecipientId || sendGiftMutation.isPending}
              onPress={() => sendGiftMutation.mutate()}
              style={[
                styles.sendGiftBtn,
                (!selectedGift || !selectedGiftRecipientId) && { opacity: 0.45 },
              ]}
            >
              <Text style={styles.sendGiftBtnText}>
                {sendGiftMutation.isPending
                  ? 'Sending Gift...'
                  : selectedGift
                    ? `Send ${selectedGiftQty}x ${selectedGift.name} (${selectedGift.coinCost * selectedGiftQty} coins)`
                    : 'Choose Gift & Recipient'}
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* 4. Speaker Requests Sheet */}
      <Modal
        visible={openSheet === 'requests'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenSheet(null)}>
          <Pressable style={styles.darkSheet} onPress={() => { }}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Speaker Requests ({pendingRequests.length})</Text>
              <Pressable onPress={() => setOpenSheet(null)}>
                <X size={20} color={stageColors.textSecondary} />
              </Pressable>
            </View>

            {pendingRequests.length === 0 ? (
              <Text style={styles.emptySheetCopy}>No listeners waiting for a speaker mic right now.</Text>
            ) : (
              pendingRequests.map((req) => (
                <View key={req.id} style={styles.partRow}>
                  <AvatarWithPresence name={req.displayName} avatarId={req.avatarId} size={38} tone="stage" />
                  <View style={styles.partInfo}>
                    <Text style={styles.partName}>{req.displayName}</Text>
                    <Text style={styles.partMeta}>@{req.username} wants a mic</Text>
                  </View>
                  <Pressable
                    onPress={() => reviewRequestMutation.mutate({ requestId: req.id, approve: true })}
                    style={styles.acceptPill}
                  >
                    <Check size={14} color="#FFFFFF" />
                  </Pressable>
                  <Pressable
                    onPress={() => reviewRequestMutation.mutate({ requestId: req.id, approve: false })}
                    style={styles.declinePill}
                  >
                    <X size={14} color="#FCA5A5" />
                  </Pressable>
                </View>
              ))
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* 5. Management Hub Sheet */}
      <Modal
        visible={openSheet === 'management'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenSheet(null)}>
          <Pressable style={styles.darkSheet} onPress={() => { }}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Stage & Session Controls</Text>
              <Pressable onPress={() => setOpenSheet(null)}>
                <X size={20} color={stageColors.textSecondary} />
              </Pressable>
            </View>

            <Pressable
              onPress={() => setOpenSheet('participants')}
              style={styles.menuRowDark}
            >
              <Users size={18} color={stageColors.textPrimary} />
              <Text style={styles.menuDarkText}>Participants & Moderation ({session.participants.length})</Text>
            </Pressable>

            {canManageRequests ? (
              <Pressable
                onPress={() => setOpenSheet('requests')}
                style={styles.menuRowDark}
              >
                <Hand size={18} color={colors.status.live} />
                <Text style={styles.menuDarkText}>Speaker Queue ({pendingRequests.length})</Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => setOpenSheet('settings')}
              style={styles.menuRowDark}
            >
              <Settings size={18} color={stageColors.textPrimary} />
              <Text style={styles.menuDarkText}>Audio Output, Minimize & Report</Text>
            </Pressable>

            {canEndSession ? (
              <Pressable onPress={() => void handleEndSessionHost()} style={styles.endRoomBtn}>
                <Text style={styles.endRoomBtnText}>End Voice Session (Keep Space Active)</Text>
              </Pressable>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* 6. Settings Sheet */}
      <Modal
        visible={openSheet === 'settings'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenSheet(null)}>
          <Pressable style={styles.darkSheet} onPress={() => { }}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Audio & Room Preferences</Text>
              <Pressable onPress={() => setOpenSheet(null)}>
                <X size={20} color={stageColors.textSecondary} />
              </Pressable>
            </View>

            <Pressable onPress={() => void voice.cycleAudioOutput()} style={styles.menuRowDark}>
              <Volume2 size={18} color={colors.status.live} />
              <Text style={styles.menuDarkText}>Audio Output: {voice.audioOutput.toUpperCase()}</Text>
            </Pressable>

            <Pressable onPress={handleMinimize} style={styles.menuRowDark}>
              <ChevronDown size={18} color={stageColors.textPrimary} />
              <Text style={styles.menuDarkText}>Minimize Room (Keep Audio Alive)</Text>
            </Pressable>

            {resolvedSpaceId ? (
              <Pressable
                onPress={() => {
                  voice.markMinimized(sessionId);
                  setOpenSheet(null);
                  router.push({ pathname: '/party/[spaceId]', params: { spaceId: resolvedSpaceId } });
                }}
                style={styles.menuRowDark}
              >
                <Shield size={18} color={stageColors.textPrimary} />
                <Text style={styles.menuDarkText}>View Permanent Space Profile</Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => {
                setOpenSheet(null);
                router.push({ pathname: '/settings/report', params: { targetType: 'room', targetId: sessionId } });
              }}
              style={styles.menuRowDark}
            >
              <Flag size={18} color="#FCA5A5" />
              <Text style={[styles.menuDarkText, { color: '#FCA5A5' }]}>Report Session</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* 7. Participant Action Sheet (Strictly Permission-Gated) */}
      <Modal
        visible={Boolean(selectedParticipant)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedParticipant(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSelectedParticipant(null)}>
          <Pressable style={styles.darkSheet} onPress={() => { }}>
            {selectedParticipant ? (
              <>
                <View style={styles.sheetHeader}>
                  <AvatarWithPresence
                    name={selectedParticipant.displayName}
                    avatarId={selectedParticipant.avatarId}
                    size={44}
                    tone="stage"
                  />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={styles.sheetTitle}>{selectedParticipant.displayName}</Text>
                    <Text style={styles.partMeta}>
                      @{selectedParticipant.username} · Session {selectedParticipant.role}
                      {selectedParticipant.spaceRole ? ` · Space ${selectedParticipant.spaceRole}` : ''}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={() => {
                    const targetId = selectedParticipant.userId;
                    setSelectedParticipant(null);
                    router.push({ pathname: '/users/[id]', params: { id: targetId } });
                  }}
                  style={styles.menuRowDark}
                >
                  <Users size={17} color={stageColors.textPrimary} />
                  <Text style={styles.menuDarkText}>View Profile</Text>
                </Pressable>

                {selectedParticipant.userId !== user?.id ? (
                  <>
                    <Pressable
                      onPress={() =>
                        void openParticipantSheetAction(
                          () => api.sendFriendRequest(selectedParticipant.userId),
                          `Sent follow request to ${selectedParticipant.displayName}`,
                        )
                      }
                      style={styles.menuRowDark}
                    >
                      <UserPlus size={17} color={brandColors.primary} />
                      <Text style={styles.menuDarkText}>Follow</Text>
                    </Pressable>

                    <Pressable
                      onPress={() => {
                        setSelectedGiftRecipientId(selectedParticipant.userId);
                        setSelectedParticipant(null);
                        setOpenSheet('gifts');
                      }}
                      style={styles.menuRowDark}
                    >
                      <Gift size={17} color={colors.status.coins} />
                      <Text style={styles.menuDarkText}>Send Virtual Gift</Text>
                    </Pressable>
                  </>
                ) : null}

                {canModerate && selectedParticipant.role !== 'HOST' ? (
                  <Pressable
                    onPress={() =>
                      void openParticipantSheetAction(
                        () =>
                          selectedParticipant.isMuted
                            ? api.unmuteSessionParticipant(sessionId, selectedParticipant.userId)
                            : api.muteSessionParticipant(sessionId, selectedParticipant.userId),
                        selectedParticipant.isMuted ? 'Unmuted participant' : 'Muted participant',
                      )
                    }
                    style={styles.menuRowDark}
                  >
                    {selectedParticipant.isMuted ? (
                      <Mic size={17} color={colors.status.live} />
                    ) : (
                      <MicOff size={17} color="#FCA5A5" />
                    )}
                    <Text style={styles.menuDarkText}>
                      {selectedParticipant.isMuted ? 'Unmute Mic' : 'Mute Mic'}
                    </Text>
                  </Pressable>
                ) : null}

                {canManageRequests && selectedParticipant.role === 'LISTENER' ? (
                  <Pressable
                    onPress={() =>
                      void openParticipantSheetAction(
                        () => api.promoteSessionParticipant(sessionId, selectedParticipant.userId),
                        'Promoted to speaker stage',
                      )
                    }
                    style={styles.menuRowDark}
                  >
                    <Mic size={17} color={colors.status.success} />
                    <Text style={styles.menuDarkText}>Invite to Speaker Stage</Text>
                  </Pressable>
                ) : null}

                {canManageRequests &&
                  (selectedParticipant.role === 'SPEAKER' || selectedParticipant.role === 'MODERATOR') &&
                  selectedParticipant.userId !== user?.id ? (
                  <Pressable
                    onPress={() =>
                      void openParticipantSheetAction(
                        () => api.demoteSessionParticipant(sessionId, selectedParticipant.userId),
                        'Moved back to audience',
                      )
                    }
                    style={styles.menuRowDark}
                  >
                    <Headphones size={17} color={stageColors.textSecondary} />
                    <Text style={styles.menuDarkText}>Move to Audience</Text>
                  </Pressable>
                ) : null}

                {canManageCoHosts && selectedParticipant.role !== 'HOST' ? (
                  <Pressable
                    onPress={() =>
                      void openParticipantSheetAction(
                        () =>
                          selectedParticipant.role === 'CO_HOST'
                            ? api.removeSessionCoHost(sessionId, selectedParticipant.userId)
                            : api.assignSessionCoHost(sessionId, selectedParticipant.userId),
                        selectedParticipant.role === 'CO_HOST' ? 'Removed Co-Host' : 'Assigned as Co-Host',
                      )
                    }
                    style={styles.menuRowDark}
                  >
                    <Crown size={17} color={colors.status.coins} />
                    <Text style={styles.menuDarkText}>
                      {selectedParticipant.role === 'CO_HOST' ? 'Remove Co-Host' : 'Assign Temporary Co-Host'}
                    </Text>
                  </Pressable>
                ) : null}

                {canTransferHost && selectedParticipant.userId !== user?.id ? (
                  <Pressable
                    onPress={() =>
                      void openParticipantSheetAction(
                        () => api.transferSessionHost(sessionId, selectedParticipant.userId),
                        'Transferred Session Host',
                      )
                    }
                    style={styles.menuRowDark}
                  >
                    <Crown size={17} color={brandColors.primary} />
                    <Text style={styles.menuDarkText}>Transfer Session Host</Text>
                  </Pressable>
                ) : null}

                {canModerate && selectedParticipant.userId !== user?.id && selectedParticipant.role !== 'HOST' ? (
                  <Pressable
                    onPress={() =>
                      void openParticipantSheetAction(
                        () => api.removeSessionParticipant(sessionId, selectedParticipant.userId, 'Removed by host/mod'),
                        'Participant removed from session',
                      )
                    }
                    style={[styles.menuRowDark, { backgroundColor: 'rgba(185, 28, 28, 0.2)' }]}
                  >
                    <UserMinus size={17} color="#FCA5A5" />
                    <Text style={[styles.menuDarkText, { color: '#FCA5A5' }]}>Remove from Session</Text>
                  </Pressable>
                ) : null}

                {selectedParticipant.userId !== user?.id ? (
                  <View style={styles.dangerActionsRow}>
                    <Pressable
                      onPress={() => {
                        const targetId = selectedParticipant.userId;
                        setSelectedParticipant(null);
                        router.push({ pathname: '/settings/report', params: { targetType: 'user', targetId } });
                      }}
                      style={styles.halfDangerBtn}
                    >
                      <Text style={styles.halfDangerText}>Report</Text>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        void openParticipantSheetAction(
                          () => api.blockUser(selectedParticipant.userId),
                          'User blocked',
                        )
                      }
                      style={styles.halfDangerBtn}
                    >
                      <Text style={styles.halfDangerText}>Block</Text>
                    </Pressable>
                  </View>
                ) : null}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* 8. Full-Screen Dark Exit Overlay (Reference #2: Keep, Exit, Suggested Users, Follow All) */}
      <Modal
        visible={exitOverlayOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setExitOverlayOpen(false)}
      >
        <View style={[styles.exitOverlay, { paddingTop: Math.max(insets.top, spacing[2]) + 16, paddingBottom: Math.max(insets.bottom, spacing[2]) + 16 }]}>
          <View style={styles.exitHeroBlock}>
            <Text style={styles.exitTitle}>Leaving Live Room?</Text>
            <Text style={styles.exitSub}>
              {session.myRole === 'HOST'
                ? session.hostLeavePolicy === 'transfer'
                  ? 'Hosting transfers automatically if others remain, and the permanent Space stays open.'
                  : 'This voice session closes cleanly while the permanent Space community stays open.'
                : 'Your audio connection will close cleanly while you can revisit this Space anytime.'}
            </Text>

            <View style={styles.exitMainButtons}>
              <Pressable
                onPress={() => setExitOverlayOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Keep listening in room"
                style={({ pressed }) => [styles.keepBtn, pressed && styles.seatPressed]}
              >
                <Text style={styles.keepBtnText}>Keep</Text>
              </Pressable>

              <Pressable
                disabled={isExiting}
                onPress={() => void handleConfirmExit()}
                accessibilityRole="button"
                accessibilityLabel="Exit voice room"
                style={({ pressed }) => [styles.exitConfirmOuter, pressed && styles.seatPressed]}
              >
                <SoftGradientSurface
                  colors={gradients.heroBerry.colors}
                  start={gradients.heroBerry.start}
                  end={gradients.heroBerry.end}
                  borderRadius={radii.lg}
                  style={styles.exitConfirmGrad}
                >
                  {isExiting ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.exitConfirmText}>Exit</Text>
                  )}
                </SoftGradientSurface>
              </Pressable>
            </View>
          </View>

          <View style={styles.suggestedSection}>
            <View style={styles.suggestedHeader}>
              <Text style={styles.suggestedHeading}>People You May Want to Follow</Text>
              {(suggestedUsersQuery.data?.people ?? []).length > 0 ? (
                <Pressable
                  disabled={followAllMutation.isPending}
                  onPress={() => followAllMutation.mutate()}
                  style={styles.followAllBtn}
                >
                  <Text style={styles.followAllText}>
                    {followAllMutation.isPending ? 'Following...' : 'Follow All'}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 10 }}>
              {suggestedUsersQuery.isPending ? (
                <ActivityIndicator color={brandColors.primary} />
              ) : (suggestedUsersQuery.data?.people ?? []).length === 0 ? (
                <Text style={styles.noSuggestionsText}>
                  No new suggested profiles right now. Explore Discover for more creators!
                </Text>
              ) : (
                (suggestedUsersQuery.data?.people ?? []).map((person) => {
                  const alreadyFollowed =
                    followedInOverlay.has(person.id) ||
                    person.relationship === 'friends' ||
                    person.relationship === 'outgoing_pending';
                  return (
                    <View key={person.id} style={styles.suggestRow}>
                      <AvatarWithPresence
                        name={person.displayName}
                        avatarId={person.avatarId}
                        size={42}
                        online={person.isOnline}
                        tone="stage"
                      />
                      <View style={styles.partInfo}>
                        <Text style={styles.partName} numberOfLines={1}>
                          {person.displayName}
                        </Text>
                        <Text style={styles.partMeta} numberOfLines={1}>
                          @{person.username}
                        </Text>
                      </View>
                      <Pressable
                        disabled={alreadyFollowed}
                        onPress={() =>
                          followSingleUserMutation.mutate({
                            userId: person.id,
                            requestId: person.friendRequestId,
                            incoming: person.relationship === 'incoming_pending',
                          })
                        }
                        style={[
                          styles.suggestFollowBtn,
                          alreadyFollowed && styles.suggestFollowedBtn,
                        ]}
                      >
                        <Text style={styles.suggestFollowText}>
                          {alreadyFollowed ? 'Requested' : 'Follow'}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stageScreen: { flex: 1 },
  fullCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[3], gap: spacing[2] },
  loadingStageText: { ...typography.h3, color: stageColors.textPrimary },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    gap: 8,
  },
  headerDarkBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exitHeaderBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleCol: { flex: 1, gap: 2 },
  roomTitleText: { ...typography.h3, color: stageColors.textPrimary },
  roomMetaLine: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  roomIdTag: { ...typography.micro, color: stageColors.textSecondary },
  metaDot: { ...typography.micro, color: stageColors.textMuted },
  metaCountText: { ...typography.micro, color: stageColors.textSecondary },
  followSpaceChip: {
    backgroundColor: brandColors.primary,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.sm,
    marginLeft: 4,
  },
  followSpaceText: { fontSize: 10, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reconnectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.status.warning,
    paddingVertical: 6,
    paddingHorizontal: spacing[2],
  },
  reconnectText: { ...typography.caption, color: '#FFFFFF', fontWeight: fontWeights.semibold },
  toastBar: {
    marginHorizontal: spacing[2],
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  toastText: { ...typography.caption, color: '#FFFFFF', fontWeight: fontWeights.semibold },
  giftAlertBanner: {
    marginHorizontal: spacing[2],
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderWidth: 1,
    borderColor: colors.status.coins,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  giftAlertCopy: { flex: 1 },
  giftAlertTitle: { ...typography.label, color: colors.status.coins },
  giftAlertSub: { ...typography.caption, color: stageColors.textPrimary },
  stageScrollContent: {
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    paddingBottom: spacing[2],
    gap: spacing[2],
  },
  stageContainer: { gap: spacing[2] },
  hostZone: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    position: 'relative',
  },
  hostRadialGlow: {
    position: 'absolute',
    top: -12,
  },
  hostCardBtn: { alignItems: 'center', gap: 5 },
  hostAvatarWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  avatarWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  speakingRing: {
    position: 'absolute',
    borderWidth: 2.5,
  },
  hostBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(184, 13, 72, 0.35)',
    borderColor: brandColors.primary,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  hostBadgeText: { ...typography.micro, color: '#FFFFFF' },
  hostDisplayName: { ...typography.label, color: stageColors.textPrimary, maxWidth: 140 },
  speakerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.compact,
  },
  seatCell: {
    width: '28%',
    minWidth: 92,
    alignItems: 'center',
    gap: 4,
    position: 'relative',
    paddingVertical: 4,
  },
  seatPressed: { opacity: 0.8 },
  seatNumberBadge: {
    position: 'absolute',
    top: 2,
    left: 10,
    zIndex: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatNumberText: { fontSize: 10, fontWeight: fontWeights.bold, color: stageColors.textSecondary },
  emptySeatCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: stageColors.border,
    backgroundColor: 'rgba(46, 26, 41, 0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedSeatCircle: { opacity: 0.45 },
  seatEmptyLabel: { ...typography.micro, color: stageColors.textMuted },
  seatLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: 98 },
  coHostChip: {
    backgroundColor: colors.status.speakingCrimson,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  modChip: {
    backgroundColor: colors.status.live,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  roleTinyText: { fontSize: 8, fontWeight: fontWeights.extrabold, color: '#FFFFFF' },
  seatName: { ...typography.caption, color: stageColors.textPrimary, fontWeight: fontWeights.semibold },
  audienceSection: { gap: 6, marginTop: 4 },
  audienceHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  audienceHeading: { ...typography.micro, color: stageColors.textSecondary, letterSpacing: 0.5 },
  audienceEmptyText: { ...typography.caption, color: stageColors.textMuted },
  audienceStrip: { gap: 10, paddingVertical: 2 },
  listenerItem: { width: 56, alignItems: 'center', gap: 3 },
  listenerAvatarBox: { position: 'relative' },
  raisedHandBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.status.live,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: stageColors.background,
  },
  listenerName: { fontSize: 11, color: stageColors.textSecondary, maxWidth: 54 },
  floatingFeedBox: { gap: 6, marginTop: spacing[1] },
  floatingMsgRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(34, 19, 30, 0.72)',
    borderWidth: 1,
    borderColor: stageColors.border,
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
    maxWidth: '94%',
  },
  floatingGiftMsg: {
    borderColor: colors.status.coins,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
  },
  floatingMsgText: { ...typography.caption, color: stageColors.textPrimary, flexShrink: 1 },
  floatingMsgName: { fontWeight: fontWeights.bold, color: stageColors.textSecondary },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: spacing[2],
    paddingTop: 10,
    backgroundColor: 'rgba(20, 11, 18, 0.94)',
    borderTopWidth: 1,
    borderTopColor: stageColors.border,
    gap: 8,
  },
  ctrlBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    position: 'relative',
  },
  ctrlDark: { backgroundColor: stageColors.chip, borderWidth: 1, borderColor: stageColors.border },
  ctrlMicLive: { backgroundColor: colors.status.speakingCrimson },
  ctrlHandActive: { backgroundColor: colors.status.live },
  ctrlGiftBtn: { backgroundColor: 'rgba(245, 158, 11, 0.18)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.45)' },
  ctrlLabel: { fontSize: 10, fontWeight: fontWeights.semibold, color: stageColors.textSecondary },
  moreBadge: {
    position: 'absolute',
    top: -4,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  moreBadgeText: { fontSize: 10, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  sheetBackdrop: { flex: 1, backgroundColor: stageColors.overlay, justifyContent: 'flex-end' },
  darkSheet: {
    backgroundColor: stageColors.elevated,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderColor: stageColors.border,
    padding: spacing[2],
    gap: spacing.compact,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { ...typography.h3, color: stageColors.textPrimary },
  darkInput: {
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...typography.body,
    color: stageColors.textPrimary,
  },
  filterPillsRow: { flexDirection: 'row', gap: 8 },
  sheetTabPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.md,
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  sheetTabPillActive: { backgroundColor: brandColors.primary, borderColor: brandColors.primary },
  sheetTabText: { ...typography.micro, color: stageColors.textPrimary },
  partRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  partInfo: { flex: 1, gap: 1 },
  partName: { ...typography.label, color: stageColors.textPrimary },
  partMeta: { ...typography.caption, color: stageColors.textSecondary },
  reactionBar: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  reactionChip: {
    flex: 1,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: stageColors.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reactionEmoji: { fontSize: 17 },
  chatBubble: {
    backgroundColor: stageColors.chip,
    borderRadius: radii.md,
    padding: 10,
    gap: 3,
  },
  chatRowTop: { flexDirection: 'row', justifyContent: 'space-between' },
  chatSender: { ...typography.caption, fontWeight: fontWeights.bold, color: stageColors.textSecondary },
  chatTime: { ...typography.micro, color: stageColors.textMuted },
  chatBody: { ...typography.body, color: stageColors.textPrimary },
  retryRow: { flexDirection: 'row', gap: 12, marginTop: 4 },
  retryText: { ...typography.caption, color: colors.status.coins, fontWeight: fontWeights.bold },
  dismissText: { ...typography.caption, color: '#FCA5A5' },
  composerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sendChatBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderColor: colors.status.coins,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.md,
  },
  walletBalanceText: { ...typography.label, color: colors.status.coins },
  subLabel: { ...typography.micro, color: stageColors.textMuted },
  recipientChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.lg,
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  recipientChipActive: { borderColor: colors.status.coins, backgroundColor: 'rgba(245, 158, 11, 0.18)' },
  recipientChipText: { ...typography.caption, color: stageColors.textPrimary },
  giftsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  giftCard: {
    width: '31%',
    backgroundColor: stageColors.chip,
    borderWidth: 1,
    borderColor: stageColors.border,
    borderRadius: radii.md,
    padding: 10,
    alignItems: 'center',
    gap: 4,
  },
  giftCardActive: { borderColor: colors.status.coins, backgroundColor: 'rgba(245, 158, 11, 0.16)' },
  giftName: { ...typography.caption, fontWeight: fontWeights.semibold, color: stageColors.textPrimary },
  giftCost: { ...typography.micro, color: colors.status.coins },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.sm,
    backgroundColor: stageColors.chip,
  },
  qtyChipActive: { backgroundColor: colors.status.coins },
  qtyText: { ...typography.caption, fontWeight: fontWeights.bold, color: stageColors.textPrimary },
  recentFeedMini: { flex: 1, ...typography.micro, color: stageColors.textMuted, textAlign: 'right' },
  sendGiftBtn: {
    height: 46,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendGiftBtnText: { ...typography.label, color: '#FFFFFF' },
  emptySheetCopy: { ...typography.body, color: stageColors.textSecondary, paddingVertical: 12 },
  acceptPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.status.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  declinePill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(185, 28, 28, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuRowDark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radii.md,
    backgroundColor: stageColors.chip,
  },
  menuDarkText: { ...typography.label, color: stageColors.textPrimary },
  endRoomBtn: {
    height: 46,
    borderRadius: radii.md,
    backgroundColor: colors.status.danger,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  endRoomBtnText: { ...typography.label, color: '#FFFFFF' },
  dangerActionsRow: { flexDirection: 'row', gap: 8 },
  halfDangerBtn: {
    flex: 1,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: 'rgba(185, 28, 28, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  halfDangerText: { ...typography.label, color: '#FCA5A5' },
  exitOverlay: {
    flex: 1,
    backgroundColor: 'rgba(14, 7, 12, 0.96)',
    paddingHorizontal: spacing[2],
    justifyContent: 'space-between',
  },
  exitHeroBlock: { gap: spacing[2], marginTop: spacing[2] },
  exitTitle: { ...typography.h1, color: stageColors.textPrimary, textAlign: 'center' },
  exitSub: { ...typography.body, color: stageColors.textSecondary, textAlign: 'center' },
  exitMainButtons: { flexDirection: 'row', gap: spacing.compact, marginTop: spacing[1] },
  keepBtn: {
    flex: 1,
    height: 54,
    borderRadius: radii.lg,
    backgroundColor: stageColors.elevated,
    borderWidth: 1.5,
    borderColor: stageColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keepBtnText: { ...typography.h3, color: stageColors.textPrimary },
  exitConfirmOuter: { flex: 1 },
  exitConfirmGrad: { height: 54, alignItems: 'center', justifyContent: 'center' },
  exitConfirmText: { ...typography.h3, color: '#FFFFFF' },
  suggestedSection: {
    backgroundColor: stageColors.elevated,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: stageColors.border,
    padding: spacing[2],
    gap: spacing.compact,
  },
  suggestedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  suggestedHeading: { ...typography.label, color: stageColors.textPrimary, flex: 1 },
  followAllBtn: {
    backgroundColor: brandColors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  followAllText: { ...typography.caption, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  noSuggestionsText: { ...typography.body, color: stageColors.textSecondary },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  suggestFollowBtn: {
    backgroundColor: brandColors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  suggestFollowedBtn: { backgroundColor: stageColors.chip, borderWidth: 1, borderColor: stageColors.border },
  suggestFollowText: { ...typography.caption, fontWeight: fontWeights.bold, color: '#FFFFFF' },
});
