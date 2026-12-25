import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  ImageBackground,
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
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  RadialGradient as SvgRadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import {
  ArrowUp,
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
import { AvatarWithPresence, GiftArtwork, StateView } from '@/components/tweo';
import { LiveRoomBackgroundPicker } from '@/components/room/LiveRoomBackgroundPicker';
import { RoomBackgroundVisual } from '@/constants/backgrounds';
import { useMessaging } from '@/context/messaging';
import { useSession } from '@/context/session';
import {
  normalizeVoiceRole,
  useVoiceRoomV2,
  type VoiceCredentials,
  type VoiceDirectoryEntry,
  type VoiceParticipant,
} from '@/voice';
import { api, getErrorMessage } from '@/services/api';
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

import roomBackgroundImage from '../../assets/images/room-background.png';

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
const MAX_FLOATING_CHAT_ITEMS = 4;
const FLOATING_CHAT_TTL_MS = 7500;
const JOIN_NOTICE_TTL_MS = 5000;
const GIFT_NOTICE_TTL_MS = 4500;

interface FloatingChatEntry {
  id: string;
  message: RoomChatMessage;
}

interface SpeakerStageProps {
  session: VoiceSessionDetail;
  voiceByUserId: Map<string, VoiceParticipant>;
  pendingRequestUserIds: Set<string>;
  canManageRequests: boolean;
  compactStage: boolean;
  onSelectParticipant: (p: SessionParticipantItem) => void;
  onPressEmptySeat: (seatNumber: number) => void;
}

/**
 * Non-interactive atmospheric layer: renders user's `room-background.png` at natural cover aspect
 * ratio underneath a dark rose-red (`#140B12` -> `#2A0B1B`) SVG scrim + subtle crimson/gold aura.
 */
const RoomAtmosphericBackdrop = React.memo(function RoomAtmosphericBackdrop() {
  return (
    <View pointerEvents="none" style={styles.backdropContainer}>
      <ImageBackground
        source={roomBackgroundImage}
        resizeMode="cover"
        blurRadius={3}
        style={StyleSheet.absoluteFill}
      />
      <Svg
        pointerEvents="none"
        width="100%"
        height="100%"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <SvgLinearGradient id="tweoRoomScrim" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#2A0B1B" stopOpacity="0.62" />
            <Stop offset="34%" stopColor="#140B12" stopOpacity="0.32" />
            <Stop offset="68%" stopColor="#140B12" stopOpacity="0.60" />
            <Stop offset="100%" stopColor="#140B12" stopOpacity="0.90" />
          </SvgLinearGradient>
          <SvgRadialGradient id="tweoRoseAura" cx="50%" cy="22%" r="54%">
            <Stop offset="0%" stopColor="#B80D48" stopOpacity="0.28" />
            <Stop offset="48%" stopColor="#D9385A" stopOpacity="0.12" />
            <Stop offset="100%" stopColor="#140B12" stopOpacity="0" />
          </SvgRadialGradient>
          <SvgRadialGradient id="tweoHostGoldGlow" cx="22%" cy="25%" r="28%">
            <Stop offset="0%" stopColor="#F5C75E" stopOpacity="0.16" />
            <Stop offset="55%" stopColor="#D6A63D" stopOpacity="0.06" />
            <Stop offset="100%" stopColor="#140B12" stopOpacity="0" />
          </SvgRadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#tweoRoomScrim)" />
        <Circle cx="50" cy="22" r="54" fill="url(#tweoRoseAura)" />
        <Circle cx="24" cy="26" r="28" fill="url(#tweoHostGoldGlow)" />
      </Svg>
    </View>
  );
});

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

/**
 * Ephemeral animated floating chat bubble: enters smoothly from lower-left, stays readable,
 * fades out cleanly, and opens the full chat sheet when tapped.
 */
const FloatingChatBubble = React.memo(function FloatingChatBubble({
  entry,
  onExpire,
  onOpenChat,
}: {
  entry: FloatingChatEntry;
  onExpire: (id: string) => void;
  onOpenChat: () => void;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const expiredRef = useRef(false);

  useEffect(() => {
    expiredRef.current = false;
    progress.setValue(0);

    const enterAnim = Animated.timing(progress, {
      toValue: 1,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    enterAnim.start();

    let exitAnim: Animated.CompositeAnimation | null = null;
    const holdTimer = setTimeout(() => {
      exitAnim = Animated.timing(progress, {
        toValue: 0,
        duration: 380,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      });
      exitAnim.start(({ finished }) => {
        if (finished && !expiredRef.current) {
          expiredRef.current = true;
          onExpire(entry.id);
        }
      });
    }, FLOATING_CHAT_TTL_MS);

    return () => {
      clearTimeout(holdTimer);
      enterAnim.stop();
      exitAnim?.stop();
    };
  }, [entry.id, onExpire, progress]);

  const { message } = entry;
  const senderLabel = message.sender.displayName || message.sender.username || 'User';

  return (
    <Animated.View
      pointerEvents="box-none"
      style={{
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.15, 1] }),
        transform: [
          { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) },
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
        ],
      }}
    >
      <Pressable
        onPress={onOpenChat}
        accessibilityRole="button"
        accessibilityLabel={`${senderLabel}: ${message.body}. Tap to open room chat`}
        style={({ pressed }) => [
          styles.floatingMsgRow,
          message.kind === 'gift' && styles.floatingGiftMsg,
          pressed && styles.seatPressed,
        ]}
      >
        <AvatarWithPresence name={senderLabel} avatarId={message.sender.avatarId} size={22} tone="stage" />
        <Text style={styles.floatingMsgText} numberOfLines={2}>
          <Text style={styles.floatingMsgName}>{senderLabel}: </Text>
          {message.body}
        </Text>
      </Pressable>
    </Animated.View>
  );
});

const FloatingChatFeed = React.memo(function FloatingChatFeed({
  entries,
  onExpire,
  onOpenChat,
}: {
  entries: FloatingChatEntry[];
  onExpire: (id: string) => void;
  onOpenChat: () => void;
}) {
  if (entries.length === 0) return null;

  return (
    <View pointerEvents="box-none" style={styles.floatingChatZone}>
      {entries.map((entry) => (
        <FloatingChatBubble
          key={entry.id}
          entry={entry}
          onExpire={onExpire}
          onOpenChat={onOpenChat}
        />
      ))}
    </View>
  );
});

/**
 * Floating participant joined card positioned between stage and floating chat.
 * Renders the upward-arrow speaker promotion button ONLY when `isHostViewer` (`session.myRole === 'HOST'`)
 * is true and the joined participant is currently a `LISTENER`.
 */
const FloatingJoinNoticeCard = React.memo(function FloatingJoinNoticeCard({
  participant,
  isHostViewer,
  hasAvailableSpeakerSeat,
  isPromoting,
  onPromote,
  onDismiss,
}: {
  participant: SessionParticipantItem;
  isHostViewer: boolean;
  hasAvailableSpeakerSeat: boolean;
  isPromoting: boolean;
  onPromote: (target: SessionParticipantItem) => void;
  onDismiss: (userId: string) => void;
}) {
  const anim = useRef(new Animated.Value(0)).current;
  const dismissedRef = useRef(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const animateOut = useCallback(
    (uid: string) => {
      if (dismissedRef.current) return;
      dismissedRef.current = true;
      Animated.timing(anim, {
        toValue: 0,
        duration: 240,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        onDismissRef.current(uid);
      });
    },
    [anim],
  );

  useEffect(() => {
    dismissedRef.current = false;
    anim.setValue(0);
    const enter = Animated.spring(anim, {
      toValue: 1,
      damping: 18,
      stiffness: 170,
      useNativeDriver: true,
    });
    enter.start();

    return () => {
      enter.stop();
    };
  }, [anim, participant.userId]);

  useEffect(() => {
    if (isPromoting) return;
    const timer = setTimeout(() => {
      animateOut(participant.userId);
    }, JOIN_NOTICE_TTL_MS);
    return () => clearTimeout(timer);
  }, [animateOut, isPromoting, participant.userId]);

  const showPromoteArrow = isHostViewer && participant.role === 'LISTENER';
  const displayName = participant.displayName || participant.username || 'Member';

  return (
    <Animated.View
      pointerEvents="box-none"
      style={{
        alignSelf: 'flex-start',
        maxWidth: '94%',
        opacity: anim,
        transform: [
          { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.93, 1] }) },
          { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
        ],
      }}
    >
      <View style={styles.joinNoticeCard}>
        <AvatarWithPresence name={displayName} avatarId={participant.avatarId} size={38} tone="stage" />
        <View style={styles.joinNoticeCopy}>
          <View style={styles.joinNoticeMetaRow}>
            <Text style={styles.joinNoticeEyebrow}>JOINED THE ROOM</Text>
            <View style={styles.joinRoleTag}>
              <Text style={styles.joinRoleTagText}>{participant.role}</Text>
            </View>
          </View>
          <Text style={styles.joinNoticeText} numberOfLines={1}>
            <Text style={styles.joinNoticeName}>{displayName}</Text> joined the room
          </Text>
        </View>
        {showPromoteArrow ? (
          <Pressable
            disabled={isPromoting}
            onPress={() => onPromote(participant)}
            accessibilityRole="button"
            accessibilityState={{ disabled: isPromoting || !hasAvailableSpeakerSeat, busy: isPromoting }}
            accessibilityLabel={`Promote ${displayName} to speaker`}
            style={({ pressed }) => [
              styles.promoteJoinButton,
              !hasAvailableSpeakerSeat && styles.promoteJoinButtonDisabled,
              isPromoting && styles.promoteJoinButtonBusy,
              pressed && hasAvailableSpeakerSeat && !isPromoting && styles.promoteJoinButtonPressed,
            ]}
          >
            {isPromoting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <ArrowUp size={17} color="#FFFFFF" />
            )}
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => animateOut(participant.userId)}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${displayName} join notification`}
          style={styles.joinNoticeClose}
        >
          <X size={15} color="#E9DCE3" />
        </Pressable>
      </View>
    </Animated.View>
  );
});

/**
 * Right-side gold/amber floating gift notification displaying the true gift sender identity.
 */
const FloatingGiftToast = React.memo(function FloatingGiftToast({
  alert,
  currentUserId,
  onDismiss,
}: {
  alert: RoomGiftDeliveredEvent;
  currentUserId?: string | null;
  onDismiss: (giftTransactionId: string) => void;
}) {
  const anim = useRef(new Animated.Value(0)).current;
  const dismissedRef = useRef(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const animateDismiss = useCallback(
    (txId: string) => {
      if (dismissedRef.current) return;
      dismissedRef.current = true;
      Animated.timing(anim, {
        toValue: 0,
        duration: 240,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        onDismissRef.current(txId);
      });
    },
    [anim],
  );

  useEffect(() => {
    dismissedRef.current = false;
    anim.setValue(0);
    const enter = Animated.spring(anim, {
      toValue: 1,
      damping: 17,
      stiffness: 165,
      useNativeDriver: true,
    });
    enter.start();

    const timer = setTimeout(() => {
      animateDismiss(alert.giftTransactionId);
    }, GIFT_NOTICE_TTL_MS);

    return () => {
      clearTimeout(timer);
      enter.stop();
    };
  }, [alert.giftTransactionId, anim, animateDismiss]);

  const senderName = alert.sender.displayName || alert.sender.username || 'Guest';
  const recipientIsMe = Boolean(currentUserId && alert.recipient.id === currentUserId);
  const recipientLabel = recipientIsMe
    ? 'you'
    : alert.recipient.displayName || alert.recipient.username || 'the host';
  const qtyText = alert.quantity > 1 ? `${alert.quantity}× ` : 'a ';

  return (
    <Animated.View
      pointerEvents="box-none"
      style={{
        alignSelf: 'flex-end',
        maxWidth: '88%',
        opacity: anim,
        transform: [
          { translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [44, 0] }) },
          { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) },
        ],
      }}
    >
      <Pressable
        onPress={() => animateDismiss(alert.giftTransactionId)}
        accessibilityRole="button"
        accessibilityLabel={`${senderName} sent ${recipientLabel} ${qtyText}${alert.giftName}`}
        style={({ pressed }) => [styles.giftAlertBanner, pressed && styles.seatPressed]}
      >
        <AvatarWithPresence name={senderName} avatarId={alert.sender.avatarId} size={34} tone="stage" />
        <View style={styles.giftAlertCopy}>
          <Text style={styles.giftAlertTitle} numberOfLines={2}>
            {senderName}{' '}
            <Text style={styles.giftAlertVerb}>
              sent {recipientLabel} {qtyText}{alert.giftName}
            </Text>
          </Text>
          <Text style={[styles.giftAlertSub, tabularNums]} numberOfLines={1}>
            {alert.quantity > 1 ? `×${alert.quantity} · ` : ''}{alert.totalCoinCost} coins
          </Text>
        </View>
        <GiftArtwork iconKey={alert.iconKey || 'gift'} tier="featured" size={34} />
      </Pressable>
    </Animated.View>
  );
});

const SpeakerStageSection = React.memo(function SpeakerStageSection({
  session,
  voiceByUserId,
  pendingRequestUserIds,
  canManageRequests,
  compactStage,
  onSelectParticipant,
  onPressEmptySeat,
}: SpeakerStageProps) {
  const participantByUserId = useMemo(() => {
    const map = new Map<string, SessionParticipantItem>();
    for (const participant of session.participants) map.set(participant.userId, participant);
    return map;
  }, [session.participants]);

  const seats = useMemo(
    () => [...session.seats].sort((a, b) => a.seatNumber - b.seatNumber),
    [session.seats],
  );

  // Use authoritative backend host identity (`session.hostUserId` / `session.host`) instead of
  // assuming array index 0 is always the host seat; guarantee the single Gold Host seat stays
  // permanently reserved, locked, and never assigned to or duplicated among non-Host seats.
  const authoritativeHostId = session.hostUserId || session.host.id;
  const hostOccupant = useMemo(
    () =>
      participantByUserId.get(authoritativeHostId) ??
      session.participants.find((p) => p.userId === authoritativeHostId || p.role === 'HOST') ??
      null,
    [authoritativeHostId, participantByUserId, session.participants],
  );

  const hostVoice = voiceByUserId.get(authoritativeHostId);
  const hostMuted = hostVoice ? hostVoice.isMuted : (hostOccupant?.isMuted ?? false);
  const hostSpeaking = Boolean(hostVoice?.isSpeaking && !hostMuted);
  const hostDisplayName =
    session.host.displayName || hostOccupant?.displayName || session.host.username || 'Host';
  const hostAvatarId = session.host.avatarId ?? hostOccupant?.avatarId ?? null;

  const hostSeatId = useMemo(() => {
    const explicitHostSeat = seats.find(
      (s) => s.occupantUserId === authoritativeHostId || s.occupant?.id === authoritativeHostId,
    );
    if (explicitHostSeat) return explicitHostSeat.id;
    const firstSeat = seats[0];
    if (firstSeat && !firstSeat.occupantUserId && !firstSeat.occupant) {
      return firstSeat.id;
    }
    return null;
  }, [authoritativeHostId, seats]);

  const guestSeats = useMemo(
    () =>
      seats.filter(
        (seat) =>
          seat.id !== hostSeatId &&
          seat.occupantUserId !== authoritativeHostId &&
          seat.occupant?.id !== authoritativeHostId,
      ),
    [authoritativeHostId, hostSeatId, seats],
  );

  const listeners = useMemo(
    () =>
      session.participants.filter(
        (participant) =>
          participant.role === 'LISTENER' && participant.userId !== authoritativeHostId,
      ),
    [authoritativeHostId, session.participants],
  );

  const avatarSize = compactStage ? 54 : 60;

  const renderSeat = (seat: SessionSeatItem, displayIndex: number) => {
    const occupant = seat.occupant ? participantByUserId.get(seat.occupant.id) : undefined;
    const rtc = occupant ? voiceByUserId.get(occupant.userId) : undefined;
    const muted = rtc ? rtc.isMuted : (seat.occupant?.isMuted ?? true);
    const speaking = Boolean(rtc?.isSpeaking && !muted);
    const role = occupant?.role ?? seat.occupant?.role;

    if (!seat.occupant || !occupant) {
      return (
        <Pressable
          key={seat.id}
          onPress={() => onPressEmptySeat(seat.seatNumber)}
          accessibilityRole="button"
          accessibilityLabel={seat.isLocked ? `Seat ${displayIndex} locked` : `Seat ${displayIndex} available`}
          style={({ pressed }) => [styles.seatCell, pressed && styles.seatPressed]}
        >
          <View style={styles.seatNumberBadge}>
            <Text style={[styles.seatNumberText, tabularNums]}>{displayIndex}</Text>
          </View>
          <View
            style={[
              styles.emptySeatCircle,
              { width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2 },
              seat.isLocked && styles.lockedSeatCircle,
            ]}
          >
            {seat.isLocked ? (
              <Lock size={17} color={stageColors.textMuted} />
            ) : (
              <Plus size={18} color={stageColors.navInactive} />
            )}
          </View>
          <Text style={styles.seatEmptyLabel} numberOfLines={1}>
            {seat.isLocked ? 'Locked' : canManageRequests ? `Seat ${displayIndex}` : 'Tap Mic'}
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
          <Text style={[styles.seatNumberText, tabularNums]}>{displayIndex}</Text>
        </View>
        <View style={styles.avatarWrap}>
          <SpeakingPulseHalo
            active={speaking}
            size={avatarSize}
            color={role === 'CO_HOST' ? colors.status.speakingCrimson : colors.status.live}
          />
          <AvatarWithPresence
            name={occupant.displayName}
            avatarId={occupant.avatarId}
            size={avatarSize}
            speaking={false}
            muted={muted}
            tone="stage"
            roleBadge={mapSessionRoleToRoomRole(occupant.role)}
          />
        </View>
        <View style={styles.seatLabelRow}>
          {role === 'CO_HOST' ? (
            <View style={styles.coHostChip}>
              <Text style={styles.roleTinyText}>CO</Text>
            </View>
          ) : null}
          {role === 'MODERATOR' ? (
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
      <View style={styles.stageHeadingRow}>
        <View>
          <Text style={styles.stageEyebrow}>LIVE VOICE ROOM</Text>
          <Text style={styles.stageHeading}>On the stage</Text>
        </View>
        <View style={styles.livePill}>
          <View style={styles.liveDot} />
          <Text style={styles.livePillText}>LIVE</Text>
        </View>
      </View>

      <View style={styles.speakerGrid}>
        {/* Single permanent locked Gold Host Seat reserved exclusively for the authoritative session Host. */}
        <Pressable
          onPress={() => {
            if (hostOccupant) {
              onSelectParticipant(hostOccupant);
            }
          }}
          accessibilityRole="button"
          accessibilityLabel={`${hostDisplayName}, Host`}
          style={({ pressed }) => [
            styles.seatCell,
            pressed && styles.seatPressed,
          ]}
        >
          <View style={styles.avatarWrap}>
            <SpeakingPulseHalo
              active={hostSpeaking}
              size={avatarSize + 6}
              color="#F5C75E"
            />
            <AvatarWithPresence
              name={hostDisplayName}
              avatarId={hostAvatarId}
              size={avatarSize}
              speaking={false}
              muted={hostMuted}
              tone="stage"
              roleBadge="host"
              ringColor="#E6BD61"
            />
          </View>

          <Text style={styles.hostGoldName} numberOfLines={1}>
            {hostDisplayName}
          </Text>

          <Text style={styles.hostGoldBadgeText}>
            HOST
          </Text>
        </Pressable>

        {guestSeats.map((seat, idx) => renderSeat(seat, idx + 2))}
      </View>

      <View style={styles.audienceSection}>
        <View style={styles.audienceHeader}>
          <Headphones size={13} color={stageColors.textSecondary} />
          <Text style={[styles.audienceHeading, tabularNums]}>Audience ({listeners.length})</Text>
        </View>
        {listeners.length === 0 ? (
          <Text style={styles.audienceEmptyText}>Listeners who join appear here</Text>
        ) : (
          <FlatList
            horizontal
            data={listeners}
            keyExtractor={(item) => item.userId}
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
                    <AvatarWithPresence name={item.displayName} avatarId={item.avatarId} size={40} tone="stage" />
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
  const { height: windowHeight } = useWindowDimensions();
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
  const [reactionTrayOpen, setReactionTrayOpen] = useState(false);
  const [exitOverlayOpen, setExitOverlayOpen] = useState(false);
  const [selectedParticipant, setSelectedParticipant] = useState<SessionParticipantItem | null>(null);
  const [chatText, setChatText] = useState('');
  const [selectedGiftCategory, setSelectedGiftCategory] = useState<GiftCategory>('appreciation');
  const [selectedGift, setSelectedGift] = useState<GiftCatalogItem | null>(null);
  const [selectedGiftRecipientId, setSelectedGiftRecipientId] = useState<string>('');
  const [selectedGiftQty, setSelectedGiftQty] = useState<number>(1);
  const [giftPaymentSource, setGiftPaymentSource] = useState<'diamonds' | 'inventory'>('diamonds');
  const [participantFilter, setParticipantFilter] = useState<'all' | 'speakers' | 'audience'>('all');
  const [participantSearch, setParticipantSearch] = useState('');
  const [isExiting, setIsExiting] = useState(false);
  const [promotingUserId, setPromotingUserId] = useState<string | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<{ tone: 'ok' | 'error'; text: string; action?: 'open_settings' } | null>(null);
  const [followedInOverlay, setFollowedInOverlay] = useState<Set<string>>(() => new Set());
  const [olderMessages, setOlderMessages] = useState<RoomChatMessage[]>([]);
  const [olderChatCursor, setOlderChatCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlderChat, setLoadingOlderChat] = useState(false);
  const [joinQueue, setJoinQueue] = useState<SessionParticipantItem[]>([]);
  const [floatingEntries, setFloatingEntries] = useState<FloatingChatEntry[]>([]);

  const previousParticipantIdsRef = useRef<Set<string> | null>(null);
  const seenParticipantSessionRef = useRef<string>('');
  const seenFloatingMsgIdsRef = useRef<Set<string>>(new Set());
  const seededFloatingSessionRef = useRef<string>('');

  const activeRoomRef = useRef(activeRoom);
  activeRoomRef.current = activeRoom;
  const sessionStartTimestampRef = useRef(Date.now());
  const prevBackendMutedRef = useRef<boolean | null>(null);

  const lastSyncedVoiceRoleRef = useRef<string | null>(null);

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => api.getSession(sessionId),
    initialData: () => queryClient.getQueryData<{ session: VoiceSessionDetail }>(['session', sessionId]),
    enabled: Boolean(sessionId),
    // enabled: false,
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
  const canManageBackground =
    session?.myRole === 'HOST' ||
    session?.myRole === 'CO_HOST' ||
    session?.myRole === 'MODERATOR' ||
    session?.mySpaceRole === 'OWNER' ||
    session?.mySpaceRole === 'ADMIN' ||
    session?.mySpaceRole === 'MODERATOR';

  type RoomPanel = 'chat' | 'gifts' | 'requests' | null;

  const [openPanel, setOpenPanel] = useState<RoomPanel>(null);

  const speakerRequestsQuery = useQuery({
    queryKey: ['session', sessionId, 'speaker-requests'],
    queryFn: () => api.listSessionSpeakerRequests(sessionId),
    enabled: Boolean(sessionId && session && canManageRequests),
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    refetchInterval: subscribedSessionIds.has(sessionId) ? false : 15_000,
  });

  const messagesQuery = useQuery({
    queryKey: ['session', sessionId, 'messages'],
    queryFn: () => api.listSessionMessages(sessionId, { limit: 40 }),
    enabled: Boolean(sessionId && session),
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    refetchInterval: subscribedSessionIds.has(sessionId) ? false : 15_000,
  });

  const walletQuery = useQuery({
    queryKey: ['wallet'],
    queryFn: api.getWallet,
    enabled: Boolean(sessionId && openSheet === 'gifts'),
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

  const giftInventoryQuery = useQuery({
    queryKey: ['wallet', 'gifts', 'inventory'],
    queryFn: api.listWalletGiftInventory,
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

  // Reset ephemeral room queues cleanly when switching sessions
  useEffect(() => {
    if (seenParticipantSessionRef.current !== sessionId) {
      seenParticipantSessionRef.current = sessionId;
      previousParticipantIdsRef.current = null;
      seenFloatingMsgIdsRef.current.clear();
      seededFloatingSessionRef.current = '';
      setJoinQueue([]);
      setFloatingEntries([]);
      setReactionTrayOpen(false);
    }
  }, [sessionId]);

  // Directory participant sync for LiveKit voice engine
  const participants = useMemo(
    () => (Array.isArray(session?.participants) ? session.participants : []),
    [session?.participants],
  );

  // Enqueue real newly joined participants (ignoring initial snapshot, self, and ordinary refreshes)
  useEffect(() => {
    if (!session?.id) return;
    const activeJoiners = participants.filter((p) => p.status === 'JOINED');
    const currentIds = new Set(activeJoiners.map((p) => p.userId));
    const previousIds = previousParticipantIdsRef.current;

    if (!previousIds) {
      previousParticipantIdsRef.current = currentIds;
      return;
    }

    const newlyJoined = activeJoiners.filter(
      (participant) =>
        !previousIds.has(participant.userId) &&
        participant.userId !== user?.id,
    );

    if (newlyJoined.length > 0) {
      setJoinQueue((prev) => {
        const existingIds = new Set(prev.map((p) => p.userId));
        const additions = newlyJoined.filter((p) => !existingIds.has(p.userId));
        if (additions.length === 0) return prev;
        return [...prev, ...additions].slice(-6);
      });
    }

    previousParticipantIdsRef.current = currentIds;
  }, [participants, session?.id, user?.id]);

  // Auto-select Host / first gift recipient when Gifts sheet opens without one chosen
  useEffect(() => {
    if (openSheet !== 'gifts' || selectedGiftRecipientId) return;
    const hostId = session?.hostUserId || session?.host?.id;
    const recipients = giftRecipientsQuery.data?.recipients ?? [];
    if (hostId && recipients.some((r) => r.userId === hostId)) {
      setSelectedGiftRecipientId(hostId);
      return;
    }
    if (recipients[0]?.userId) {
      setSelectedGiftRecipientId(recipients[0].userId);
    }
  }, [giftRecipientsQuery.data?.recipients, openSheet, selectedGiftRecipientId, session?.host?.id, session?.hostUserId]);

  // Keep queued join notice synced if that user's role/seat changed via backend confirmation
  const activeJoinNotice = useMemo(() => {
    const first = joinQueue[0];
    if (!first) return null;
    return participants.find((p) => p.userId === first.userId) ?? first;
  }, [joinQueue, participants]);

  const dismissJoinNotice = useCallback((uid: string) => {
    setJoinQueue((prev) => prev.filter((item) => item.userId !== uid));
  }, []);


  const directoryParticipants = useMemo<VoiceDirectoryEntry[]>(() => {
    return participants.map((p) => ({
      userId: p.userId,
      livekitIdentity: p.livekitIdentity,
      username: p.username ?? '',
      displayName: p.displayName ?? 'User',
      avatarId: p.avatarId ?? null,
      role: normalizeVoiceRole(p.role) ?? 'LISTENER',
      seatIndex: p.seatNumber ?? null,
      isMuted: Boolean(p.isMuted),
      isOnline: Boolean(p.isOnline),
      isDisconnected: p.status === 'DISCONNECTED',
    }));
  }, [participants]);

  const initialCredentials = useMemo<VoiceCredentials | null>(() => {
    if (!activeRoom || activeRoom.id !== sessionId || !activeRoom.rtcToken || !activeRoom.rtcUrl) {
      return null;
    }
    return {
      sessionId: activeRoom.id,
      livekitRoomName: activeRoom.livekitRoomName ?? session?.livekitRoomName ?? sessionId,
      rtcToken: activeRoom.rtcToken,
      rtcUrl: activeRoom.rtcUrl,
      participantIdentity: activeRoom.participantId,
      role: normalizeVoiceRole(session?.myRole ?? activeRoom.role) ?? 'LISTENER',
      expiresAt: activeRoom.tokenExpiresAt,
    };
  }, [
    activeRoom?.id,
    activeRoom?.rtcToken,
    activeRoom?.rtcUrl,
    activeRoom?.livekitRoomName,
    activeRoom?.participantId,
    activeRoom?.role,
    activeRoom?.tokenExpiresAt,
    session?.livekitRoomName,
    session?.myRole,
    sessionId,
  ]);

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


  const voiceEnabled = Boolean(
    sessionId && session && session.status !== 'CLOSED'
  );

  const voice = useVoiceRoomV2({
    sessionId,
    roomTitle: session?.title || session?.spaceName,
    mode: 'session',
    enabled: voiceEnabled,
    // enabled: false,
    initialCredentials,
    directoryParticipants,
    autoEnableMicIfAllowed: Boolean(
      session?.myRole === 'HOST' && session?.myMuted === false
    ),
    isBackendMuted: Boolean(session?.myMuted),
    onRoomEnded: (reason) => {
      if (!isExiting) {
        navigateToEndedScreen(reason);
      }
    },
  });

  const prevVoiceConnectionStateRef = useRef(voice.connectionState);
  const voiceConnRef = useRef(voice.connectionState);
  voiceConnRef.current = voice.connectionState;
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;
  const rootLayoutSizeRef = useRef('');

  const logButtonStage = useCallback(
    (
      button: string,
      stage: 'touch_start' | 'press_in' | 'press' | 'handler_enter' | 'handler_complete',
      extra?: Record<string, unknown>,
    ) => {
      console.log('[LIVEROOM DIAG] btn', {
        button,
        stage,
        connectionState: voiceConnRef.current,
        sessionId,
        ...(extra ?? {}),
      });
    },
    [sessionId],
  );

  useEffect(() => {
    const previousState = prevVoiceConnectionStateRef.current;
    if (previousState !== voice.connectionState) {
      prevVoiceConnectionStateRef.current = voice.connectionState;
      console.log('[LIVEROOM DIAG] voice_connection_state_changed', {
        previousState,
        nextState: voice.connectionState,
        sessionId,
        audioOutput: voice.audioOutput,
        canPublishAudio: voice.canPublishAudio,
      });
    }
    if (voice.connectionState !== 'connected') {
      return;
    }
    const connectRenderBaseline = renderCountRef.current;
    console.log('[LIVEROOM DIAG] post_connect_effect_commit', {
      connectionState: voice.connectionState,
      renderCount: connectRenderBaseline,
      sessionId,
    });
    const probeTimer = setTimeout(() => {
      console.log('[LIVEROOM DIAG] js_thread_probe_post_connect', {
        connectionState: voiceConnRef.current,
        rendersSinceConnected: renderCountRef.current - connectRenderBaseline,
        sessionId,
      });
    }, 1200);
    return () => {
      clearTimeout(probeTimer);
    };
  }, [sessionId, voice.audioOutput, voice.canPublishAudio, voice.connectionState]);

  // Enforce remote moderator mute transitions onto local hardware microphone even without SFU push
  useEffect(() => {
    if (!session) return;
    const prevMuted = prevBackendMutedRef.current;
    prevBackendMutedRef.current = session.myMuted;
    if (prevMuted === false && session.myMuted === true && voice.isMicrophoneEnabled) {
      void voice.disableMicrophone();
    }
  }, [session, voice.disableMicrophone, voice.isMicrophoneEnabled]);

  useEffect(() => {
    if (!voiceEnabled || !session || session.status === 'CLOSED' || !session.myRole) {
      if (!voiceEnabled) {
        lastSyncedVoiceRoleRef.current = null;
      }
      return;
    }

    const syncKey = `${session.id}:${session.myRole}`;

    if (lastSyncedVoiceRoleRef.current === syncKey) {
      return;
    }

    lastSyncedVoiceRoleRef.current = syncKey;

    void voice.syncBackendRole(session.myRole).catch((error) => {
      console.error('[VOICE V2 ROLE SYNC ERROR]', error);
      lastSyncedVoiceRoleRef.current = null;
    });
  }, [
    voiceEnabled,
    session?.id,
    session?.status,
    session?.myRole,
    voice.syncBackendRole,
  ]);

  // Sync Session context MiniBar and server role transitions cleanly
  useEffect(() => {
    if (!session || session.status === 'CLOSED' || !session.myRole) {
      return;
    }

    const nextActiveRoom = {
      ...(activeRoomRef.current?.id === session.id ? activeRoomRef.current : {}),
      id: session.id,
      spaceId: session.spaceId,
      apiMode: 'session' as const,
      title: session.title || session.spaceName,
      role: mapSessionRoleToRoomRole(session.myRole),
      isMuted:
        voice.connectionState === 'connected'
          ? !voice.isMicrophoneEnabled
          : session.myMuted,
      livekitRoomName: session.livekitRoomName,
    };

    const prev = activeRoomRef.current;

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
    setActiveRoom,
  ]);

  useEffect(() => {
    if (session?.status === 'CLOSED' && !isExiting) {
      navigateToEndedScreen('This live session has ended. The Space remains open.');
    }
  }, [isExiting, navigateToEndedScreen, session?.status]);

  const voiceByUserId = useMemo(() => {
    const map = new Map<string, VoiceParticipant>();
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
        paymentSource: giftPaymentSource,
      });
    },
    onSuccess: (res) => {
      setOpenSheet(null);
      setFeedbackToast({
        tone: 'ok',
        text: `Sent ${selectedGiftQty}x ${res.giftName} (${res.totalCost} diamonds)!`,
      });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId, 'gifts'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['close-friends'] });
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
    logButtonStage('mic', 'handler_enter', {
      canControlMic,
      canPublishAudio: voice.canPublishAudio,
      isMicrophoneEnabled: voice.isMicrophoneEnabled,
    });
    let outcome = 'ignored';
    try {
      if (!session || !user) {
        outcome = 'no_session_or_user';
        return;
      }

      // A listener without publishing permission must request the speaker role.
      if (!canControlMic || !voice.canPublishAudio) {
        if (!myHandRaised) {
          raiseHandMutation.mutate();
          outcome = 'raise_hand_requested';
        } else {
          outcome = 'hand_already_raised';
        }
        return;
      }

      if (voice.connectionState === 'connecting' || voice.connectionState === 'reconnecting') {
        setFeedbackToast({
          tone: 'ok',
          text: 'Connecting voice audio, please wait...',
        });
        outcome = 'connecting_guard';
        return;
      }

      const targetEnable = !voice.isMicrophoneEnabled;
      const nextEnabled = await voice.toggleMicrophone();

      if (targetEnable && !nextEnabled) {
        if (voice.micPermission === 'blocked') {
          setFeedbackToast({
            tone: 'error',
            text: 'Microphone permission is blocked. Open App Settings.',
            action: 'open_settings',
          });
          outcome = 'mic_permission_blocked';
        } else if (voice.lastError) {
          setFeedbackToast({
            tone: 'error',
            text: voice.lastError,
          });
          outcome = 'mic_error_toast';
        } else {
          outcome = 'mic_enable_failed';
        }
        return;
      }

      updateActiveRoomMute(!nextEnabled);

      if (nextEnabled) {
        await api.unmuteSessionParticipant(sessionId, user.id).catch((error) => {
          console.error('[SESSION UNMUTE ERROR]', error);
        });
      } else {
        await api.muteSessionParticipant(sessionId, user.id).catch((error) => {
          console.error('[SESSION MUTE ERROR]', error);
        });
      }
      outcome = nextEnabled ? 'mic_enabled' : 'mic_muted';
    } catch (err) {
      outcome = 'error';
      setFeedbackToast({
        tone: 'error',
        text: getErrorMessage(err),
      });
    } finally {
      logButtonStage('mic', 'handler_complete', { outcome });
    }
  };

  const handleSendReaction = useCallback(
    async (emoji: string) => {
      setReactionTrayOpen(false);
      const ok = await sendSessionMessageOptimistic(sessionId, emoji);
      if (!ok) {
        setFeedbackToast({ tone: 'error', text: 'Failed to send reaction.' });
      }
    },
    [sendSessionMessageOptimistic, sessionId],
  );

  const handleSendChat = async () => {
    const trimmed = chatText.trim();
    if (!trimmed) return;
    setChatText('');
    await sendSessionMessageOptimistic(sessionId, trimmed);
  };

  // Determine whether an unlocked non-Host guest seat is genuinely available
  const hasAvailableSpeakerSeat = useMemo(() => {
    if (!session) return false;
    const hostId = session.hostUserId || session.host.id;
    const sorted = [...(session.seats ?? [])].sort((a, b) => a.seatNumber - b.seatNumber);
    const hostSeatId =
      sorted.find((s) => s.occupantUserId === hostId || s.occupant?.id === hostId)?.id ??
      (sorted[0] && !sorted[0].occupantUserId && !sorted[0].occupant ? sorted[0].id : null);
    return sorted.some(
      (seat) =>
        seat.id !== hostSeatId &&
        seat.occupantUserId !== hostId &&
        seat.occupant?.id !== hostId &&
        !seat.occupant &&
        !seat.occupantUserId &&
        !seat.isLocked,
    );
  }, [session]);

  const handlePromoteJoinedUser = useCallback(
    async (targetParticipant?: SessionParticipantItem | null) => {
      const target = targetParticipant ?? activeJoinNotice;
      if (!target || !session || session.myRole !== 'HOST') return;
      if (target.role !== 'LISTENER') {
        setFeedbackToast({ tone: 'error', text: `${target.displayName} is already on the speaker stage.` });
        return;
      }
      if (!hasAvailableSpeakerSeat) {
        setFeedbackToast({
          tone: 'error',
          text: 'All speaker seats are full. Free a speaker seat before promoting.',
        });
        return;
      }
      if (promotingUserId) return;

      setPromotingUserId(target.userId);
      try {
        await api.promoteSessionParticipant(sessionId, target.userId);
        dismissJoinNotice(target.userId);
        setFeedbackToast({
          tone: 'ok',
          text: `${target.displayName || target.username} is now on the speaker stage.`,
        });
        await queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      } catch (err) {
        setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
      } finally {
        setPromotingUserId(null);
      }
    },
    [
      activeJoinNotice,
      dismissJoinNotice,
      hasAvailableSpeakerSeat,
      promotingUserId,
      queryClient,
      session,
      sessionId,
    ],
  );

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
    logButtonStage('minimize', 'handler_enter');
    voice.markMinimized(sessionId);
    setOpenSheet(null);
    router.replace('/(tabs)');
    logButtonStage('minimize', 'handler_complete');
  };

  const pendingRequests = speakerRequestsQuery.data?.requests ?? [];
  const pendingRequestUserIds = useMemo(
    () => new Set(pendingRequests.map((r) => r.userId)),
    [pendingRequests],
  );
  const myHandRaised = Boolean(user?.id && pendingRequestUserIds.has(user.id));

  const hasStagePermission =
    ['HOST', 'MODERATOR', 'SPEAKER', 'CO_HOST'].includes(
      session?.myRole ?? '',
    );

  const canControlMic =
    voice.canPublishAudio || hasStagePermission;

  const isSpeakingActively =
    canControlMic &&
    voice.isMicrophoneEnabled &&
    voice.connectionState === 'connected' &&
    !isExiting;

  useEffect(() => {
    if (!sessionId || !isSpeakingActively) return;
    void api.recordSpeakerHeartbeat(sessionId).catch(() => undefined);
    const timer = setInterval(() => {
      void api.recordSpeakerHeartbeat(sessionId).catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [isSpeakingActively, sessionId]);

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
    const seenIds = new Set<string>();
    const seenIdemKeys = new Set<string>();
    const combined: RoomChatMessage[] = [];
    for (const m of [...olderMessages, ...(messagesQuery.data?.messages ?? [])]) {
      if (seenIds.has(m.id)) continue;
      if (m.idempotencyKey && seenIdemKeys.has(m.idempotencyKey)) continue;
      seenIds.add(m.id);
      if (m.idempotencyKey) seenIdemKeys.add(m.idempotencyKey);
      combined.push(m);
    }
    const pendingMsgs = (outbox.room[sessionId] ?? [])
      .filter((p) => !seenIds.has(p.idempotencyKey) && !seenIdemKeys.has(p.idempotencyKey))
      .map<RoomChatMessage>((p) => ({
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

  const maxVisibleFloating = windowHeight < 700 ? 3 : MAX_FLOATING_CHAT_ITEMS;

  // Deduplicate incoming chat messages by ID / idempotencyKey into animated floating items
  useEffect(() => {
    if (!sessionId || messages.length === 0) return;

    if (seededFloatingSessionRef.current !== sessionId) {
      seededFloatingSessionRef.current = sessionId;
      for (const m of messages.slice(0, -2)) {
        seenFloatingMsgIdsRef.current.add(m.id);
        if (m.idempotencyKey) seenFloatingMsgIdsRef.current.add(m.idempotencyKey);
      }
      const recentSeed = messages.slice(-2);
      const seededEntries: FloatingChatEntry[] = [];
      for (const m of recentSeed) {
        seenFloatingMsgIdsRef.current.add(m.id);
        if (m.idempotencyKey) seenFloatingMsgIdsRef.current.add(m.idempotencyKey);
        seededEntries.push({ id: m.id, message: m });
      }
      if (seededEntries.length > 0) {
        setFloatingEntries(seededEntries.slice(-maxVisibleFloating));
      }
      return;
    }

    const fresh: FloatingChatEntry[] = [];
    for (const m of messages) {
      const idemMatch = m.idempotencyKey && seenFloatingMsgIdsRef.current.has(m.idempotencyKey);
      if (seenFloatingMsgIdsRef.current.has(m.id) || idemMatch) {
        seenFloatingMsgIdsRef.current.add(m.id);
        if (m.idempotencyKey) seenFloatingMsgIdsRef.current.add(m.idempotencyKey);
        continue;
      }
      seenFloatingMsgIdsRef.current.add(m.id);
      if (m.idempotencyKey) seenFloatingMsgIdsRef.current.add(m.idempotencyKey);
      fresh.push({ id: m.id, message: m });
    }

    if (seenFloatingMsgIdsRef.current.size > 400) {
      const keep = new Set(messages.slice(-50).map((m) => m.id));
      seenFloatingMsgIdsRef.current = keep;
    }

    if (fresh.length > 0) {
      setFloatingEntries((prev) => [...prev, ...fresh].slice(-maxVisibleFloating));
    }
  }, [maxVisibleFloating, messages, sessionId]);

  const handleExpireFloatingChat = useCallback((id: string) => {
    setFloatingEntries((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleOpenChatSheet = useCallback(() => {
    setReactionTrayOpen(false);
    setOpenPanel((current) => current === 'chat' ? null : 'chat');
  }, []);

  const handleSelectEmptySeat = useCallback(() => {
    if (!session) return;
    if (session.myRole === 'LISTENER') {
      raiseHandMutation.mutate();
    } else if (canManageRequests) {
      setOpenSheet('requests');
    }
  }, [canManageRequests, raiseHandMutation, session]);

  const activeGiftAlert: RoomGiftDeliveredEvent | undefined = (roomGiftAlerts[sessionId] ?? [])[0];

  const handleDismissGiftAlert = useCallback(
    (txId: string) => {
      dismissRoomGiftAlert(sessionId, txId);
    },
    [dismissRoomGiftAlert, sessionId],
  );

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
      <View style={styles.loadingScreen}>
        <RoomAtmosphericBackdrop />
        <RoomBackgroundVisual code={session?.backgroundCode} idSuffix={sessionId || 'live'} />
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
  const compactStage = windowHeight < 710;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        style={styles.roomRoot}
        onLayout={(event) => {
          const { width, height, x, y } = event.nativeEvent.layout;
          const sizeKey = `${Math.round(width)}x${Math.round(height)}@${Math.round(x)},${Math.round(y)}`;
          if (rootLayoutSizeRef.current !== sizeKey) {
            rootLayoutSizeRef.current = sizeKey;
          }
        }}
      >
        <RoomAtmosphericBackdrop />
        <RoomBackgroundVisual code={session?.backgroundCode} idSuffix={sessionId || 'live'} />
        <StatusBar style="light" />

        {/* Compact Live Room Header */}
        <View style={[styles.headerBar, { paddingTop: Math.max(insets.top, spacing[1]) + 4 }]}>
          <Pressable
            onPress={() => {
              handleMinimize();
            }}
            accessibilityRole="button"
            accessibilityLabel="Minimize voice room"
            style={({ pressed }) => [styles.headerDarkBtn, pressed && styles.seatPressed]}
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
                  style={({ pressed }) => [styles.followSpaceChip, pressed && styles.seatPressed]}
                >
                  <Text style={styles.followSpaceText}>+ Follow Room</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              onPress={() => {
                void voice.cycleAudioOutput().catch(() => undefined);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Audio output ${voice.audioOutput}`}
              style={({ pressed }) => [styles.headerDarkBtn, pressed && styles.seatPressed]}
            >
              {voice.audioOutput === 'bluetooth' || voice.audioOutput === 'headset' ? (
                <Headphones size={17} color={colors.status.live} />
              ) : (
                <Volume2 size={17} color={stageColors.textPrimary} />
              )}
            </Pressable>
            <Pressable
              onPress={() => {
                void (async () => {
                  try {
                    const result = await Share.share({
                      message: `Join us live in "${session.title || session.spaceName}" on Tweo!`,
                    });
                    if (result.action !== Share.dismissedAction) {
                      await api.recordShareAction({
                        targetType: 'session',
                        targetId: sessionId,
                        channel: 'system_share',
                        idempotencyKey: `share-ses-${sessionId}-${Date.now()}`,
                      }).catch(() => undefined);
                    }
                  } catch {
                    // ignore share cancellation
                  }
                })();
              }}
              accessibilityRole="button"
              accessibilityLabel="Share room"
              style={({ pressed }) => [styles.headerDarkBtn, pressed && styles.seatPressed]}
            >
              <Share2 size={17} color={stageColors.textPrimary} />
            </Pressable>
            <Pressable
              onPress={() => {
                setOpenSheet('settings');
              }}
              accessibilityRole="button"
              accessibilityLabel="More options"
              style={({ pressed }) => [styles.headerDarkBtn, pressed && styles.seatPressed]}
            >
              <MoreHorizontal size={17} color={stageColors.textPrimary} />
            </Pressable>
            <Pressable
              onPress={() => {
                setExitOverlayOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Exit room"
              style={({ pressed }) => [styles.exitHeaderBtn, pressed && styles.seatPressed]}
            >
              <LogOut size={16} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        {/* Reconnection / Audio Interruption Notice Bar */}
        {voice.connectionState === 'reconnecting' || voice.connectionState === 'failed' || voice.audioInterruptionActive ? (
          <Pressable onPress={() => void voice.retryConnect()} style={styles.reconnectBar}>
            <RefreshCw size={14} color="#FFFFFF" />
            <Text style={styles.reconnectText}>
              {voice.audioInterruptionActive
                ? 'Audio paused during phone interruption · Will resume automatically'
                : voice.lastError ||
                (voice.connectionState === 'reconnecting'
                  ? 'Reconnecting voice audio...'
                  : 'Audio connection interrupted · Tap to reconnect')}
            </Text>
          </Pressable>
        ) : null}

        {feedbackToast ? (
          <Pressable
            onPress={() => {
              if (feedbackToast.action === 'open_settings') {
                void voice.openPermissionSettings();
              }
              setFeedbackToast(null);
            }}
            style={[
              styles.toastBar,
              { backgroundColor: feedbackToast.tone === 'error' ? colors.status.danger : 'rgba(21, 128, 61, 0.92)' },
            ]}
          >
            <Text style={styles.toastText}>{feedbackToast.text}</Text>
          </Pressable>
        ) : null}

        {/* Right-Side Animated Gift Toast Overlay (non-blocking wrapper so touches below/left pass cleanly) */}
        {activeGiftAlert ? (
          <View
            pointerEvents="box-none"
            style={[styles.floatingGiftOverlay, { top: Math.max(insets.top, spacing[1]) + 54 }]}
          >
            <FloatingGiftToast
              key={activeGiftAlert.giftTransactionId}
              alert={activeGiftAlert}
              currentUserId={user?.id}
              onDismiss={handleDismissGiftAlert}
            />
          </View>
        ) : null}

        {/* Scrollable Stage (cleanly separated above Activity Stack & Bottom Dock) */}
        <ScrollView
          style={styles.stageScroll}
          contentContainerStyle={styles.stageScrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <SpeakerStageSection
            session={session}
            voiceByUserId={voiceByUserId}
            pendingRequestUserIds={pendingRequestUserIds}
            canManageRequests={canManageRequests}
            compactStage={compactStage}
            onSelectParticipant={setSelectedParticipant}
            onPressEmptySeat={handleSelectEmptySeat}
          />
        </ScrollView>

        {/* Non-Blocking Activity Stack Between Stage & Bottom Dock:
          1. Floating Join Notification (with Host-only promotion arrow)
          2. Animated Floating Chat Messages */}
        {(activeJoinNotice || floatingEntries.length > 0 || reactionTrayOpen || openPanel === 'chat') ? (
          <View pointerEvents="box-none" style={styles.activityStackDock}>
            {activeJoinNotice ? (
              <FloatingJoinNoticeCard
                key={activeJoinNotice.userId}
                participant={activeJoinNotice}
                isHostViewer={session.myRole === 'HOST'}
                hasAvailableSpeakerSeat={hasAvailableSpeakerSeat}
                isPromoting={promotingUserId === activeJoinNotice.userId}
                onPromote={(target) => void handlePromoteJoinedUser(target)}
                onDismiss={dismissJoinNotice}
              />
            ) : null}

            <FloatingChatFeed
              entries={floatingEntries}
              onExpire={handleExpireFloatingChat}
              onOpenChat={handleOpenChatSheet}
            />

            {openPanel === 'chat' ? (
              <View style={styles.floatingComposer}>
                <TextInput
                  value={chatText}
                  onChangeText={setChatText}
                  placeholder="Say something live..."
                  placeholderTextColor="rgba(255,255,255,0.62)"
                  style={styles.floatingComposerInput}
                  returnKeyType="send"
                  onSubmitEditing={() => void handleSendChat()}
                />
                <Pressable
                  onPress={() => void handleSendChat()}
                  accessibilityRole="button"
                  accessibilityLabel="Send chat message"
                  style={styles.floatingSendButton}
                >
                  <Send size={17} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  onPress={() => setOpenPanel(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Close chat composer"
                  style={styles.floatingCloseButton}
                >
                  <X size={16} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : null}

            {reactionTrayOpen ? (
              <View style={styles.reactionTrayFloat}>
                {QUICK_REACTIONS.map((emoji) => (
                  <Pressable
                    key={emoji}
                    onPress={() => void handleSendReaction(emoji)}
                    accessibilityRole="button"
                    accessibilityLabel={`Send reaction ${emoji}`}
                    style={({ pressed }) => [styles.reactionChipFloat, pressed && styles.seatPressed]}
                  >
                    <Text style={styles.reactionEmoji}>{emoji}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Compact Bottom Controls Bar: Mic / React / Chat / Gifts / More */}
        <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, spacing[1]) + 4 }]}>
          <Pressable
            onPress={() => {
              void handleToggleMic();
            }}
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
            style={({ pressed }) => [
              styles.ctrlBtn,
              voice.canPublishAudio
                ? voice.isMicrophoneEnabled
                  ? styles.ctrlMicLive
                  : styles.ctrlDark
                : myHandRaised
                  ? styles.ctrlHandActive
                  : styles.ctrlDark,
              pressed && styles.seatPressed,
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
            onPress={() => {
              setReactionTrayOpen((prev) => !prev);
            }}
            accessibilityRole="button"
            accessibilityState={{ expanded: reactionTrayOpen }}
            accessibilityLabel="Quick reactions"
            style={({ pressed }) => [
              styles.ctrlBtn,
              reactionTrayOpen ? styles.ctrlReactActive : styles.ctrlDark,
              pressed && styles.seatPressed,
            ]}
          >
            <Smile size={20} color={reactionTrayOpen ? '#FFFFFF' : stageColors.navInactive} />
            <Text style={[styles.ctrlLabel, reactionTrayOpen && { color: '#FFFFFF' }]}>React</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setReactionTrayOpen(false);
              setOpenPanel((current) => (current === 'chat' ? null : 'chat'));
            }}
            accessibilityRole="button"
            accessibilityLabel="Open room chat"
            style={({ pressed }) => [styles.ctrlBtn, styles.ctrlDark, pressed && styles.seatPressed]}
          >
            <MessageSquare size={20} color={stageColors.navInactive} />
            <Text style={styles.ctrlLabel}>Chat</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setReactionTrayOpen(false);
              setOpenSheet('gifts');
            }}
            accessibilityRole="button"
            accessibilityLabel="Send gifts"
            style={({ pressed }) => [styles.ctrlBtn, styles.ctrlGiftBtn, pressed && styles.seatPressed]}
          >
            <Gift size={20} color={colors.status.coins} />
            <Text style={[styles.ctrlLabel, { color: colors.status.coins }]}>Gifts</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              const targetSheet = canManageRequests ? 'management' : 'participants';
              setReactionTrayOpen(false);
              setOpenSheet(targetSheet);
            }}
            accessibilityRole="button"
            accessibilityLabel="More room options"
            style={({ pressed }) => [styles.ctrlBtn, styles.ctrlDark, pressed && styles.seatPressed]}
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
        {openSheet === 'participants' ? (
        <Modal
          visible={openSheet === 'participants'}
          transparent
          animationType="slide"
          onRequestClose={() => setOpenSheet(null)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable style={styles.flex} onPress={() => setOpenSheet(null)} />
            <View style={styles.darkSheet}>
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
            </View>
          </View>
        </Modal>
        ) : null}

        {/* 2. Chat Sheet */}
        {openSheet === 'chat' ? (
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
        ) : null}

        {/* 3. Gifts Sheet */}
        {openSheet === 'gifts' ? (
        <Modal
          visible={openSheet === 'gifts'}
          transparent
          animationType="slide"
          onRequestClose={() => setOpenSheet(null)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable style={styles.flex} onPress={() => setOpenSheet(null)} />
            <View style={styles.darkSheet}>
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
                  const ownedQty =
                    (giftInventoryQuery.data?.inventory ?? []).find((inv) => inv.giftId === g.id)
                      ?.ownedQuantity ?? 0;
                  return (
                    <Pressable
                      key={g.id}
                      onPress={() => {
                        setSelectedGift(g);
                        setGiftPaymentSource(ownedQty > 0 ? 'inventory' : 'diamonds');
                      }}
                      style={[styles.giftCard, chosen && styles.giftCardActive]}
                    >
                      <Gift size={22} color={colors.status.coins} />
                      <Text style={styles.giftName} numberOfLines={1}>{g.name}</Text>
                      <Text style={[styles.giftCost, tabularNums]}>
                        {ownedQty > 0 ? `${ownedQty} owned · ` : ''}
                        {g.coinCost} ◆
                      </Text>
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
                {selectedGift ? (
                  <Pressable
                    onPress={() =>
                      setGiftPaymentSource((src) =>
                        src === 'inventory' ? 'diamonds' : 'inventory',
                      )
                    }
                    style={[
                      styles.qtyChip,
                      giftPaymentSource === 'inventory' && styles.qtyChipActive,
                    ]}
                  >
                    <Text style={styles.qtyText}>
                      {giftPaymentSource === 'inventory' ? 'Using Bag' : 'Use Diamonds'}
                    </Text>
                  </Pressable>
                ) : giftFeed.length > 0 ? (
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
                      ? giftPaymentSource === 'inventory'
                        ? `Send ${selectedGiftQty}x ${selectedGift.name} (From Gift Bag)`
                        : `Send ${selectedGiftQty}x ${selectedGift.name} (${selectedGift.coinCost * selectedGiftQty} diamonds)`
                      : 'Choose Gift & Recipient'}
                </Text>
              </Pressable>
            </View>
          </View>
        </Modal>
        ) : null}

        {/* 4. Speaker Requests Sheet */}
        {openSheet === 'requests' ? (
        <Modal
        visible={openSheet === 'requests'}
        transparent
        animationType="slide"
        onRequestClose={() => setOpenSheet(null)}
      >
        <View style={styles.sheetBackdrop}>
          <Pressable style={styles.flex} onPress={() => setOpenSheet(null)} />
          <View style={styles.darkSheet}>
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
          </View>
        </View>
      </Modal>
        ) : null}

        {/* 5. Management Hub Sheet */}
        {openSheet === 'management' ? (
        <Modal
          visible={openSheet === 'management'}
          transparent
          animationType="slide"
          onRequestClose={() => setOpenSheet(null)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable style={styles.flex} onPress={() => setOpenSheet(null)} />
            <View style={styles.darkSheet}>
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
                <Text style={styles.menuDarkText}>Audio Output, Background & Report</Text>
              </Pressable>

              {canEndSession ? (
                <Pressable onPress={() => void handleEndSessionHost()} style={styles.endRoomBtn}>
                  <Text style={styles.endRoomBtnText}>End Voice Session (Keep Space Active)</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Modal>
        ) : null}

        {/* 6. Settings Sheet */}
        {openSheet === 'settings' ? (
        <Modal
          visible={openSheet === 'settings'}
          transparent
          animationType="slide"
          onRequestClose={() => setOpenSheet(null)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable style={styles.flex} onPress={() => setOpenSheet(null)} />
            <View style={styles.darkSheet}>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>Audio & Room Preferences</Text>
                <Pressable onPress={() => setOpenSheet(null)}>
                  <X size={20} color={stageColors.textSecondary} />
                </Pressable>
              </View>

              <View style={styles.menuRowDark}>
                <Volume2 size={18} color={colors.status.live} />
                <Text style={styles.menuDarkText}>Audio Output ({voice.audioOutput.toUpperCase()})</Text>
              </View>
              <View style={styles.audioRouteChipsRow}>
                {voice.availableAudioOutputs.map((route) => {
                  const selected = voice.audioOutput === route;
                  return (
                    <Pressable
                      key={route}
                      onPress={() => void voice.selectAudioOutput(route)}
                      accessibilityRole="button"
                      accessibilityLabel={`Select ${route} audio output`}
                      style={[styles.audioRouteChip, selected && styles.audioRouteChipActive]}
                    >
                      <Text style={[styles.audioRouteChipText, selected && styles.audioRouteChipTextActive]}>
                        {route.toUpperCase()}
                      </Text>
                    </Pressable>
                  );
                })}
                {Platform.OS === 'ios' ? (
                  <Pressable
                    onPress={() => void voice.openAudioRoutePicker()}
                    accessibilityRole="button"
                    accessibilityLabel="Open iOS audio route picker"
                    style={styles.audioRouteChip}
                  >
                    <Text style={styles.audioRouteChipText}>DEVICES</Text>
                  </Pressable>
                ) : null}
              </View>

              <LiveRoomBackgroundPicker
                sessionId={sessionId}
                currentBackgroundCode={session.backgroundCode}
                canManageBackground={canManageBackground}
                onApplied={(msg) => setFeedbackToast({ tone: 'ok', text: msg })}
                onError={(msg) => setFeedbackToast({ tone: 'error', text: msg })}
              />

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
            </View>
          </View>
        </Modal>
        ) : null}

        {/* 7. Participant Action Sheet (Strictly Permission-Gated) */}
        {selectedParticipant ? (
        <Modal
          visible={Boolean(selectedParticipant)}
          transparent
          animationType="slide"
          onRequestClose={() => setSelectedParticipant(null)}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable style={styles.flex} onPress={() => setSelectedParticipant(null)} />
            <View style={styles.darkSheet}>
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
                            () => api.followUser(selectedParticipant.userId),
                            `Followed ${selectedParticipant.displayName}`,
                          )
                        }
                        style={styles.menuRowDark}
                      >
                        <UserPlus size={17} color={brandColors.primary} />
                        <Text style={styles.menuDarkText}>Follow</Text>
                      </Pressable>

                      <Pressable
                        onPress={() =>
                          void openParticipantSheetAction(
                            () => api.sendFriendRequest(selectedParticipant.userId),
                            `Sent friend request to ${selectedParticipant.displayName}`,
                          )
                        }
                        style={styles.menuRowDark}
                      >
                        <UserPlus size={17} color="#F472B6" />
                        <Text style={styles.menuDarkText}>Add Friend</Text>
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

                  {session.myRole === 'HOST' &&
                    selectedParticipant.role === 'LISTENER' &&
                    hasAvailableSpeakerSeat ? (
                    <Pressable
                      disabled={Boolean(promotingUserId)}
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

                  {session.myRole === 'HOST' &&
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
            </View>
          </View>
        </Modal>
        ) : null}

        {/* 8. Full-Screen Dark Exit Overlay (Reference #2: Keep, Exit, Suggested Users, Follow All) */}
        {exitOverlayOpen ? (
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
                  onPress={() => {
                    void handleConfirmExit();
                  }}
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
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}


const styles = StyleSheet.create({
  flex: { flex: 1 },
  roomRoot: {
    flex: 1,
    width: '100%',
    backgroundColor: '#140B12',
  },
  loadingScreen: {
    flex: 1,
    width: '100%',
    backgroundColor: '#140B12',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  backdropContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 0,
  },
  stageScreen: { flex: 1 },
  fullCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[3], gap: spacing[2] },
  loadingStageText: { ...typography.h3, color: stageColors.textPrimary },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    gap: 8,
    zIndex: 5,
  },
  headerDarkBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(34, 19, 30, 0.86)',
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
    zIndex: 10,
  },
  reconnectText: { ...typography.caption, color: '#FFFFFF', fontWeight: fontWeights.semibold },
  toastBar: {
    marginHorizontal: spacing[2],
    marginTop: 4,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    zIndex: 12,
  },
  toastText: { ...typography.caption, color: '#FFFFFF', fontWeight: fontWeights.semibold },
  floatingGiftOverlay: {
    position: 'absolute',
    right: spacing[2],
    left: spacing[2],
    zIndex: 18,
  },
  giftAlertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(26, 15, 10, 0.90)',
    borderWidth: 1.25,
    borderColor: 'rgba(245, 199, 94, 0.72)',
    borderRadius: radii.lg,
    paddingHorizontal: 11,
    paddingVertical: 8,
    shadowColor: '#F59E0B',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
  },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.10)',
  },
  giftAlertCopy: { flex: 1, minWidth: 0, gap: 1 },
  giftAlertTitle: { ...typography.label, color: '#F5C75E' },
  giftAlertVerb: { fontWeight: fontWeights.semibold, color: '#FFF6E0' },
  giftAlertSub: { ...typography.micro, color: '#FDE68A' },
  stageScroll: {
    flex: 1,
    zIndex: 2,
  },
  stageScrollContent: {
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    paddingBottom: spacing[2],
    gap: spacing[2],
  },
  activityStackDock: {
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    gap: 8,
    zIndex: 10,
  },
  floatingComposer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    padding: 6,
    borderRadius: 24,
    backgroundColor: 'rgba(20, 11, 18, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    maxWidth: '92%',
    alignSelf: 'flex-start',
  },
  floatingComposerInput: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: '#FFFFFF',
    fontSize: 13,
  },
  floatingSendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingCloseButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageContainer: { gap: spacing[2] },
  stageHeadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 2 },
  stageEyebrow: { fontSize: 9, letterSpacing: 1.5, fontWeight: fontWeights.bold, color: '#E86A8A' },
  stageHeading: { ...typography.h3, color: '#FFF4F7', marginTop: 1 },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: 'rgba(184,13,72,0.24)', borderWidth: 1, borderColor: 'rgba(232,106,138,0.45)' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#D9385A' },
  livePillText: { fontSize: 9, letterSpacing: 1, fontWeight: fontWeights.extrabold, color: '#FFD9E5' },
  hostSeatCell: { borderWidth: 1.5, borderColor: '#D6A63D', borderRadius: 18, backgroundColor: 'rgba(84,52,16,0.34)', paddingHorizontal: 8, paddingTop: 12, paddingBottom: 9, minWidth: 104, shadowColor: '#F5C75E', shadowOpacity: 0.28, shadowRadius: 12, elevation: 5 },
  hostGoldAvatarWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#E6BD61', borderRadius: 38, padding: 3, backgroundColor: 'rgba(245,199,94,0.12)' },
  hostSeatLock: { position: 'absolute', zIndex: 5, top: 5, right: 7, width: 21, height: 21, borderRadius: 11, backgroundColor: '#8D6425', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#F5C75E' },
  hostGoldBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: '#F5C75E', marginTop: 5 },
  hostGoldBadgeText: { fontSize: 9, letterSpacing: 0.8, fontWeight: fontWeights.extrabold, color: '#4A2C08' },
  hostGoldName: { ...typography.caption, fontWeight: fontWeights.bold, color: '#FFE8B0', maxWidth: 100, marginTop: 4 },
  avatarWrap: { position: 'relative', alignItems: 'center', justifyContent: 'center' },
  speakingRing: {
    position: 'absolute',
    borderWidth: 2.5,
  },
  speakerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    alignItems: 'flex-start',
    width: '100%',
  },
  seatCell: {
    width: '20%',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingVertical: 10,
    paddingHorizontal: 2,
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
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: stageColors.border,
    backgroundColor: 'rgba(255,255,255,0.06)',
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
  joinNoticeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 9,
    borderRadius: 16,
    backgroundColor: 'rgba(42, 11, 27, 0.90)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.48)',
    shadowColor: '#000000',
    shadowOpacity: 0.24,
    shadowRadius: 10,
    elevation: 6,
  },
  joinNoticeCopy: { flex: 1, minWidth: 0, gap: 2 },
  joinNoticeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  joinNoticeEyebrow: { fontSize: 8, letterSpacing: 1.1, fontWeight: fontWeights.extrabold, color: '#E86A8A' },
  joinRoleTag: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: 'rgba(184, 13, 72, 0.28)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.35)',
  },
  joinRoleTagText: { fontSize: 8, fontWeight: fontWeights.bold, color: '#FFD9E5' },
  joinNoticeText: { ...typography.caption, color: '#DFC7D2' },
  joinNoticeName: { ...typography.label, color: '#FFFFFF' },
  promoteJoinButton: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E86A8A',
  },
  promoteJoinButtonDisabled: { opacity: 0.42, backgroundColor: stageColors.chip, borderColor: stageColors.border },
  promoteJoinButtonBusy: { opacity: 0.72 },
  promoteJoinButtonPressed: { opacity: 0.75, transform: [{ scale: 0.96 }] },
  joinNoticeClose: { padding: 4 },
  floatingChatZone: {
    gap: 5,
    alignItems: 'flex-start',
    maxWidth: '78%',
  },
  floatingMsgRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(20, 11, 18, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.22)',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  floatingGiftMsg: {
    borderColor: 'rgba(245, 199, 94, 0.65)',
    backgroundColor: 'rgba(34, 20, 12, 0.84)',
  },
  floatingMsgText: { ...typography.caption, color: stageColors.textPrimary, flexShrink: 1 },
  floatingMsgName: { fontWeight: fontWeights.bold, color: '#E86A8A' },
  reactionTrayFloat: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(34, 19, 30, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.36)',
    borderRadius: radii.lg,
    paddingVertical: 6,
    paddingHorizontal: 8,
    gap: 6,
  },
  reactionChipFloat: {
    width: 42,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: stageColors.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
    zIndex: 12,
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
  ctrlReactActive: { backgroundColor: brandColors.primary },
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
  audioRouteChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 4,
  },
  audioRouteChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: stageColors.elevated,
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  audioRouteChipActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  audioRouteChipText: { ...typography.caption, fontWeight: fontWeights.bold, color: stageColors.textSecondary },
  audioRouteChipTextActive: { color: '#FFFFFF' },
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

