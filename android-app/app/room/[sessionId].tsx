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
  Switch,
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
  ArrowDownToLine,
  ArrowUp,
  Check,
  ChevronDown,
  Coins,
  Crown,
  Flag,
  Gift,
  Headphones,
  Heart,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  Smile,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { AvatarWithPresence, GiftArtwork, StateView } from '@/components/tweo';
import { LiveRoomBackgroundPicker } from '@/components/room/LiveRoomBackgroundPicker';
import {
  ParticipantRoleBadge,
  resolveDisplayManagementRole,
  resolveDisplayStagePosition,
} from '@/components/room/ParticipantRoleBadge';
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
import { ApiError, api, getErrorMessage } from '@/services/api';
import { calculateLevelProgression } from '@/utils/xp';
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
  mapSessionStageToRoomRole,
} from '@/types/api';

import roomBackgroundImage from '../../assets/images/room-background.png';
import { InRoomFriendsChatOverlay } from '@/components/room/InRoomFriendsChatOverlay';

type ActiveModalSheet =
  | null
  | 'participants'
  | 'gifts'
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
  compactStage: boolean;
  busySeatId: string | null;
  mySeatNumber: number | null;
  onPressSeat: (seat: SessionSeatItem, displayIndex: number, occupant?: SessionParticipantItem) => void;
  onLeaveSeat: () => void;
  onOpenParticipants: () => void;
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
 * Renders the upward-arrow speaker promotion button for Owner/Admin viewers
 * is true and the joined participant is currently a `LISTENER`.
 */
const FloatingJoinNoticeCard = React.memo(function FloatingJoinNoticeCard({
  participant,
  isHostViewer,
  isPromoting,
  onPromote,
  onDismiss,
}: {
  participant: SessionParticipantItem;
  isHostViewer: boolean;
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

  const showPromoteArrow =
    isHostViewer && resolveDisplayStagePosition(participant.stagePosition, participant.role) === 'LISTENER';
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
          </View>
          <Text style={styles.joinNoticeText} numberOfLines={1}>
            <Text style={styles.joinNoticeName}>{displayName}</Text> entered the room
          </Text>
        </View>
        {showPromoteArrow ? (
          <Pressable
            disabled={isPromoting}
            onPress={() => onPromote(participant)}
            accessibilityRole="button"
            accessibilityState={{
              disabled: isPromoting,
              busy: isPromoting,
            }}
            accessibilityLabel={`Promote ${displayName} to speaker`}
            style={({ pressed }) => [
              styles.promoteJoinButton,
              isPromoting && styles.promoteJoinButtonBusy,
              pressed &&
              !isPromoting &&
              styles.promoteJoinButtonPressed,
            ]}
          >
            <Svg
              pointerEvents="none"
              width="100%"
              height="100%"
              viewBox="0 0 38 38"
              style={StyleSheet.absoluteFill}
            >
              <Defs>
                <SvgLinearGradient id="promoteArrowGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <Stop offset="0%" stopColor="#D9385A" />
                  <Stop offset="100%" stopColor="#B80D48" />
                </SvgLinearGradient>
              </Defs>
              <Circle cx="19" cy="19" r="19" fill="url(#promoteArrowGrad)" />
            </Svg>
            {isPromoting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <ArrowUp size={18} color="#FFFFFF" strokeWidth={2.6} />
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
    : alert.recipient.displayName || alert.recipient.username || 'the Owner';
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

interface SpeakerStageProps {
  session: VoiceSessionDetail;
  voiceByUserId: Map<string, VoiceParticipant>;
  compactStage: boolean;
  busySeatId: string | null;
  mySeatNumber: number | null;
  onPressSeat: (seat: SessionSeatItem, displayIndex: number, occupant?: SessionParticipantItem) => void;
  onLeaveSeat: () => void;
  onOpenParticipants: () => void;
  onOpenAdmins: () => void;
}

const SpeakerStageSection = React.memo(function SpeakerStageSection({
  session,
  voiceByUserId,
  compactStage,
  busySeatId,
  mySeatNumber,
  onPressSeat,
  onLeaveSeat,
  onOpenParticipants,
  onOpenAdmins,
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

  // Audience displays active listeners (independent of seat occupancy or mic-free stage rights).
  const listeners = useMemo(
    () =>
      session.participants.filter(
        (participant) =>
          resolveDisplayStagePosition(participant.stagePosition, participant.role) === 'LISTENER',
      ),
    [session.participants],
  );

  const adminsInRoom = useMemo(
    () => session.participants.filter((participant) => participant.spaceRole === 'ADMIN'),
    [session.participants],
  );

  const avatarSize = compactStage ? 44 : 48;

  const renderSeat = (seat: SessionSeatItem, displayIndex: number) => {
    const seatOccupant = seat.occupant;
    const directoryMatch = seatOccupant ? participantByUserId.get(seatOccupant.id) : undefined;
    const isBusy = busySeatId === seat.id;

    if (!seatOccupant) {
      return (
        <Pressable
          key={seat.id}
          disabled={busySeatId !== null || seat.isLocked}
          onPress={() => onPressSeat(seat, displayIndex)}
          accessibilityRole="button"
          accessibilityState={{ disabled: busySeatId !== null, busy: isBusy }}
          accessibilityLabel={
            seat.isLocked
              ? `Seat ${displayIndex} locked`
              : mySeatNumber !== null
                ? `Move to Seat ${displayIndex}`
                : `Sit in Seat ${displayIndex}`
          }
          style={({ pressed }) => [
            styles.seatCell,
            pressed && styles.seatPressed,
          ]}
        >
          <View style={styles.seatNumberBadge}>
            <Text style={[styles.seatNumberText, tabularNums]}>
              {displayIndex}
            </Text>
          </View>

          <View
            style={[
              styles.emptySeatCircle,
              {
                width: avatarSize,
                height: avatarSize,
                borderRadius: avatarSize / 2,
              },
              seat.isLocked && styles.lockedSeatCircle,
            ]}
          >
            {isBusy ? (
              <ActivityIndicator size="small" color={brandColors.primary} />
            ) : seat.isLocked ? (
              <Lock size={17} color={stageColors.textMuted} />
            ) : (
              <Mic size={18} color={stageColors.navInactive} />
            )}
          </View>
        </Pressable>
      );
    }

    const effectiveParticipant: SessionParticipantItem = directoryMatch ?? {
      id: seat.occupantParticipantId ?? seatOccupant.id,
      sessionId: seat.sessionId,
      spaceId: session.spaceId,
      userId: seatOccupant.id,
      publicProfileId: seatOccupant.publicProfileId,
      username: seatOccupant.username,
      displayName: seatOccupant.displayName,
      avatarId: seatOccupant.avatarId,
      role: seatOccupant.role,
      managementRole: seatOccupant.managementRole,
      stagePosition: seatOccupant.stagePosition,
      coHostPermissions: seatOccupant.coHostPermissions,
      hostDesignation: seatOccupant.hostDesignation,
      spaceRole: seatOccupant.spaceRole ?? null,
      status: 'JOINED',
      connectionState: 'CONNECTED',
      livekitIdentity: '',
      seatNumber: seat.seatNumber,
      isMuted: seatOccupant.isMuted,
      isOnline: true,
      lastSeenAt: null,
      disconnectedAt: null,
      joinedAt: seat.assignedAt ?? session.createdAt,
      leftAt: null,
    };

    const rtc = voiceByUserId.get(effectiveParticipant.userId);
    const muted = rtc ? rtc.isMuted : (seatOccupant.isMuted ?? effectiveParticipant.isMuted ?? true);
    const speaking = Boolean(rtc?.isSpeaking && !muted);
    return (
      <Pressable
        key={seat.id}
        disabled={busySeatId !== null}
        onPress={() => onPressSeat(seat, displayIndex, effectiveParticipant)}
        accessibilityRole="button"
        accessibilityState={{ disabled: busySeatId !== null, busy: isBusy }}
        accessibilityLabel={`${effectiveParticipant.displayName || effectiveParticipant.username} in Seat ${displayIndex}`}
        style={({ pressed }) => [
          styles.seatCell,
          pressed && styles.seatPressed,
        ]}
      >
        <View style={styles.seatNumberBadge}>
          <Text style={[styles.seatNumberText, tabularNums]}>
            {displayIndex}
          </Text>
        </View>

        <View style={styles.avatarWrap}>
          <SpeakingPulseHalo
            active={speaking}
            size={avatarSize}
            color={colors.status.live}
          />

          <AvatarWithPresence
            name={effectiveParticipant.displayName}
            avatarId={effectiveParticipant.avatarId}
            size={avatarSize}
            speaking={speaking}
            muted={muted || Boolean(effectiveParticipant.isBackgrounded)}
            tone="stage"
          />
        </View>

        <View style={styles.seatLabelRow}>
          <Text style={styles.seatName} numberOfLines={1}>
            {effectiveParticipant.isBackgrounded
              ? `${effectiveParticipant.displayName || effectiveParticipant.username} (BG)`
              : effectiveParticipant.displayName || effectiveParticipant.username}
          </Text>
        </View>
        <View style={styles.seatRoleRow}>
          <ParticipantRoleBadge
            managementRole={effectiveParticipant.managementRole}
            legacyRole={effectiveParticipant.role}
            spaceRole={effectiveParticipant.spaceRole}
            compact
          />
        </View>
      </Pressable>
    );

  };

  const spaceProg = calculateLevelProgression(session.spaceXpTotal ?? 0);
  const displaySpaceLevel = session.spaceLevel ?? spaceProg.level;
  const unlockedSeatsCount = Math.max(
    5,
    Math.min(
      10,
      seats.filter((s) => !s.isLocked).length || session.maxSpeakers || spaceProg.unlockedSeats,
    ),
  );

  return (
    <View style={styles.stageContainer}>
      <View style={styles.stageHeadingRow}>
        <View style={styles.stageRightPills}>
          {adminsInRoom.length > 0 ? (
            <Pressable
              onPress={onOpenAdmins}
              accessibilityRole="button"
              accessibilityLabel={`View ${adminsInRoom.length} admins in room`}
              style={({ pressed }) => [
                styles.adminCountPill,
                pressed && styles.seatPressed,
              ]}
            >
              <ShieldCheck size={11} color="#E0E7FF" />
              <Text style={[styles.adminCountPillText, tabularNums]}>
                Admins ({adminsInRoom.length})
              </Text>
            </Pressable>
          ) : null}
          {mySeatNumber !== null ? (
            <Pressable
              disabled={busySeatId !== null}
              onPress={onLeaveSeat}
              accessibilityRole="button"
              accessibilityLabel="Leave current seat"
              style={({ pressed }) => [
                styles.leaveSeatPill,
                busySeatId !== null && { opacity: 0.5 },
                pressed && styles.seatPressed,
              ]}
            >
              <Text style={styles.leaveSeatPillText}>Leave Seat</Text>
            </Pressable>
          ) : null}
          <View style={styles.spaceLvBadge}>
            <Sparkles size={11} color="#FDE047" />
            <Text style={[styles.spaceLvText, tabularNums]}>Lv. {displaySpaceLevel}</Text>
          </View>
        </View>
      </View>

      <View style={styles.audienceSection}>
        {listeners.length === 0 ? (
          <Text style={styles.audienceEmptyText}>
            Listeners who join appear here
          </Text>
        ) : (
          <Pressable
            onPress={onOpenParticipants}
            accessibilityRole="button"
            accessibilityLabel={`View ${listeners.length} listeners in audience`}
            style={styles.audienceAvatarStack}
          >
            {listeners.slice(0, 4).map((item, index) => (
              <Pressable
                key={item.userId}
                onPress={() => onOpenParticipants()}
                style={[
                  styles.audienceAvatarItem,
                  { zIndex: index + 1 },
                ]}
              >
                <AvatarWithPresence
                  name={item.displayName}
                  avatarId={item.avatarId}
                  size={34}
                  tone="stage"
                />
              </Pressable>
            ))}

            {listeners.length > 4 && (
              <View style={styles.audienceMoreBadge}>
                <Text style={styles.audienceMoreText}>
                  +{listeners.length - 4}
                </Text>
              </View>
            )}

            <Text style={styles.audienceCountLabel}>
              {listeners.length}
            </Text>
          </Pressable>
        )}
      </View>

      <View style={styles.speakerGrid}>
        {seats.map((seat) => renderSeat(seat, seat.seatNumber + 1))}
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
    roomChatClearVersions,
    clearRoomChatState,
    sendSessionMessageOptimistic,
    retrySessionMessage,
    dismissFailedSessionMessage,
  } = useMessaging();

  const [openSheet, setOpenSheet] = useState<ActiveModalSheet>(null);
  const [reactionTrayOpen, setReactionTrayOpen] = useState(false);
  const [exitOverlayOpen, setExitOverlayOpen] = useState(false);
  const [friendsSheetOpen, setFriendsSheetOpen] = useState(false);
  const [selectedDmThreadId, setSelectedDmThreadId] = useState<string | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<SessionParticipantItem | null>(null);
  const [chatText, setChatText] = useState('');
  const [chatClearPending, setChatClearPending] = useState(false);
  const [inlineSearchOpen, setInlineSearchOpen] = useState(false);
  const [selectedGiftCategory, setSelectedGiftCategory] = useState<GiftCategory>('appreciation');
  const [selectedGift, setSelectedGift] = useState<GiftCatalogItem | null>(null);
  const [selectedGiftRecipientId, setSelectedGiftRecipientId] = useState<string>('');
  const [selectedGiftQty, setSelectedGiftQty] = useState<number>(1);
  const [giftPaymentSource, setGiftPaymentSource] = useState<'diamonds' | 'inventory'>('diamonds');
  const [participantFilter, setParticipantFilter] = useState<'all' | 'admins' | 'speakers' | 'audience'>('all');
  const [participantSearch, setParticipantSearch] = useState('');
  const [isExiting, setIsExiting] = useState(false);
  const [promotingUserId, setPromotingUserId] = useState<string | null>(null);
  const [busySeatId, setBusySeatId] = useState<string | null>(null);
  const [feedbackToast, setFeedbackToast] = useState<{ tone: 'ok' | 'error'; text: string; action?: 'open_settings' } | null>(null);
  const [followedInOverlay, setFollowedInOverlay] = useState<Set<string>>(() => new Set());
  const [olderMessages, setOlderMessages] = useState<RoomChatMessage[]>([]);
  const [olderChatCursor, setOlderChatCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlderChat, setLoadingOlderChat] = useState(false);
  const [joinQueue, setJoinQueue] = useState<SessionParticipantItem[]>([]);
  const [floatingEntries, setFloatingEntries] = useState<FloatingChatEntry[]>([]);
  const lastClearVersionSeenRef = useRef(0);

  const previousParticipantIdsRef = useRef<Set<string> | null>(null);
  const seenParticipantSessionRef = useRef<string>('');
  const seenFloatingMsgIdsRef = useRef<Set<string>>(new Set());
  const seededFloatingSessionRef = useRef<string>('');

  const activeRoomRef = useRef(activeRoom);
  activeRoomRef.current = activeRoom;
  const sessionStartTimestampRef = useRef(Date.now());
  const prevBackendMutedRef = useRef<boolean | null>(null);

  const lastSyncedVoiceRoleRef = useRef<string | null>(null);

  const [showShareFriends, setShowShareFriends] = useState(false);

  const sessionQuery = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => api.getSession(sessionId),
    initialData: () => queryClient.getQueryData<{ session: VoiceSessionDetail }>(['session', sessionId]),
    enabled: Boolean(sessionId),
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    staleTime: 10_000,
    refetchInterval: false,
    refetchIntervalInBackground: false,
  });

  const session = sessionQuery.data?.session;
  const resolvedSpaceId = session?.spaceId || paramSpaceId;
  const spaceQuery = useQuery({
    queryKey: ['space', resolvedSpaceId],
    queryFn: () => api.getSpace(resolvedSpaceId),
    enabled: Boolean(resolvedSpaceId),
    staleTime: 20_000,
  });
  const permanentSpace = spaceQuery.data?.space;
  const permissions = useMemo(() => new Set(session?.permissions ?? []), [session?.permissions]);

  const myManagementRole = resolveDisplayManagementRole(session?.myManagementRole, session?.myRole);
  const myStagePosition = resolveDisplayStagePosition(session?.myStagePosition, session?.myRole);
  const myVoiceRole = useMemo(() => {
    if (!session) return null;
    if (session.myCanPublishAudio === false) {
      return 'LISTENER' as const;
    }
    if (session.myCanPublishAudio === true) {
      if (session.mySpaceRole === 'OWNER' || myManagementRole === 'HOST') return 'HOST' as const;
      if (
        myManagementRole === 'CO_HOST' ||
        myManagementRole === 'MODERATOR' ||
        session.mySpaceRole === 'MODERATOR'
      ) {
        return 'MODERATOR' as const;
      }
      return 'SPEAKER' as const;
    }
    if (session.mySpaceRole === 'OWNER' || myManagementRole === 'HOST') return 'HOST' as const;
    if (session.mySpaceRole === 'ADMIN') return 'SPEAKER' as const;
    if (myManagementRole === 'CO_HOST') return 'MODERATOR' as const;
    if (!session.myRole) return null;
    if (myStagePosition === 'LISTENER') return 'LISTENER' as const;
    return session.myRole;
  }, [myManagementRole, myStagePosition, session]);

  const canManageRequests = permissions.has('session.speakers.approve');
  const canModerate = permissions.has('session.participants.mute') || permissions.has('session.participants.remove');
  const canManageAdmins = permissions.has('session.co_hosts.manage');
  const canEndSession = permissions.has('space.session.end');
  const originalOwnerUserId = session?.hostUserId || session?.host?.id || null;
  const canClearChat =
    permissions.has('session.chat.clear') ||
    myManagementRole === 'HOST' ||
    myManagementRole === 'CO_HOST';
  const canManageBackground =
    myManagementRole === 'HOST' ||
    myManagementRole === 'CO_HOST' ||
    myManagementRole === 'MODERATOR' ||
    session?.mySpaceRole === 'OWNER' ||
    session?.mySpaceRole === 'ADMIN' ||
    session?.mySpaceRole === 'MODERATOR';

  type RoomPanel = 'chat' | 'gifts' | null;

  const [openPanel, setOpenPanel] = useState<RoomPanel>(null);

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

  // Auto-select Owner / first gift recipient when Gifts sheet opens without one chosen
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
    return participants.map((p) => {
      const stagePos = resolveDisplayStagePosition(p.stagePosition, p.role);
      const mgmtRole = resolveDisplayManagementRole(p.managementRole, p.role);
      const effectiveVoiceRole =
        mgmtRole === 'HOST'
          ? 'HOST'
          : mgmtRole === 'CO_HOST' || mgmtRole === 'MODERATOR'
            ? 'MODERATOR'
            : stagePos === 'SPEAKER' || p.role === 'SPEAKER'
              ? 'SPEAKER'
              : 'LISTENER';
      return {
        userId: p.userId,
        livekitIdentity: p.livekitIdentity,
        username: p.username ?? '',
        displayName: p.displayName ?? 'User',
        avatarId: p.avatarId ?? null,
        role: normalizeVoiceRole(effectiveVoiceRole) ?? 'LISTENER',
        seatIndex: p.seatNumber ?? null,
        isMuted: Boolean(p.isMuted),
        isOnline: Boolean(p.isOnline),
        isDisconnected: p.status === 'DISCONNECTED',
      };
    });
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
      role: normalizeVoiceRole(activeRoom.role ?? myVoiceRole) ?? 'LISTENER',
      spaceRole: session?.mySpaceRole ?? null,
      managementRole: session?.myManagementRole ?? null,
      stagePosition: myStagePosition,
      canPublishAudio: session?.myCanPublishAudio,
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
    myStagePosition,
    myVoiceRole,
    session?.livekitRoomName,
    session?.myCanPublishAudio,
    session?.myManagementRole,
    session?.mySpaceRole,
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
      myStagePosition === 'SPEAKER' && myManagementRole === 'HOST' && session?.myMuted === false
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
    if (!voiceEnabled || !session || session.status === 'CLOSED' || !myVoiceRole) {
      if (!voiceEnabled) {
        lastSyncedVoiceRoleRef.current = null;
      }
      return;
    }

    const syncKey = `${session.id}:${session.mySpaceRole ?? ''}:${session.myCanPublishAudio ?? ''}:${myStagePosition}:${myVoiceRole}:${voice.connectionState}:${voice.canPublishAudio}`;

    if (lastSyncedVoiceRoleRef.current === syncKey) {
      return;
    }

    lastSyncedVoiceRoleRef.current = syncKey;

    void voice
      .syncServerRole(myVoiceRole, {
        canPublishAudio: session.myCanPublishAudio,
        spaceRole: session.mySpaceRole ?? null,
        managementRole: myManagementRole ?? null,
        stagePosition: myStagePosition,
      })
      .catch((error) => {
        console.error('[VOICE V2 ROLE SYNC ERROR]', error);
        lastSyncedVoiceRoleRef.current = null;
      });
  }, [
    voiceEnabled,
    session?.id,
    session?.status,
    session?.mySpaceRole,
    session?.myCanPublishAudio,
    myManagementRole,
    myStagePosition,
    myVoiceRole,
    voice.connectionState,
    voice.canPublishAudio,
    voice.syncServerRole,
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
      role: mapSessionStageToRoomRole(session.myRole, myStagePosition, {
        spaceRole: session.mySpaceRole,
        canPublishAudio: session.myCanPublishAudio,
      }),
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
    session?.myManagementRole,
    session?.mySpaceRole,
    session?.myCanPublishAudio,
    myStagePosition,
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

  const isFollowingSpace = Boolean(permanentSpace?.isFollowing ?? session?.myIsFollowingSpace);
  const spaceFollowerCount = permanentSpace?.followerCount ?? session?.spaceFollowerCount ?? 0;

  const followSpaceMutation = useMutation({
    mutationFn: async () => {
      if (!resolvedSpaceId) {
        throw new Error('Missing permanent Space identifier.');
      }
      return isFollowingSpace
        ? api.unfollowSpace(resolvedSpaceId)
        : api.followSpace(resolvedSpaceId);
    },
    onSuccess: (res) => {
      setFeedbackToast({
        tone: 'ok',
        text: res.isFollowing ? 'Following this permanent Space!' : 'Unfollowed Space.',
      });
      queryClient.setQueryData<{ space: typeof permanentSpace }>(
        ['space', resolvedSpaceId],
        (old) =>
          old?.space
            ? {
              ...old,
              space: {
                ...old.space,
                isFollowing: res.isFollowing,
                followerCount: res.followerCount,
              },
            }
            : old,
      );
      queryClient.setQueryData<{ session: VoiceSessionDetail }>(
        ['session', sessionId],
        (old) =>
          old?.session
            ? {
              ...old,
              session: {
                ...old.session,
                myIsFollowingSpace: res.isFollowing,
                spaceFollowerCount: res.followerCount,
              },
            }
            : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId] });
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      void queryClient.invalidateQueries({ queryKey: ['space', resolvedSpaceId, 'followers'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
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
    console.info('[MIC_AUTH_DIAG]', {
      stage: 'MIC_BUTTON_DECISION',
      source: 'LiveRoomScreen.handleToggleMic',
      userId: user?.id ?? null,
      sessionId,
      spaceId: resolvedSpaceId ?? null,
      spaceRole: session?.mySpaceRole ?? null,
      sessionRole: session?.myRole ?? null,
      managementRole: myManagementRole,
      stagePosition: myStagePosition,
      backendCanPublish: session?.myCanPublishAudio ?? null,
      hasStagePermission,
      canControlMic,
      livekitCanPublish: voice.livekitCanPublish,
      canPublish: voice.canPublishAudio,
      connectionState: voice.connectionState,
      microphoneEnabled: voice.isMicrophoneEnabled,
      micPermission: voice.micPermission,
    });
    console.log('[MIC_DEBUG] BUTTON PRESSED', {
      userId: user?.id,
      sessionId,
      spaceId: resolvedSpaceId,
      spaceRole: session?.mySpaceRole,
      sessionRole: session?.myRole,
      managementRole: myManagementRole,
      stagePosition: myStagePosition,
      backendCanPublish: session?.myCanPublishAudio,
      hasStagePermission,
      canControlMic,
      livekitCanPublish: voice.livekitCanPublish,
      canPublishAudio: voice.canPublishAudio,
      connectionState: voice.connectionState,
      microphoneEnabled: voice.isMicrophoneEnabled,
      micPermission: voice.micPermission,
      lastError: voice.lastError,
    });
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

      // Only Speakers, Hosts, Co-Hosts, Owners, and Space Admins can publish microphone audio.
      if (!hasStagePermission) {
        console.error('[MIC_DEBUG] BLOCKED BY STAGE PERMISSION', {
          spaceRole: session?.mySpaceRole,
          sessionRole: session?.myRole,
          stagePosition: myStagePosition,
          managementRole: myManagementRole,
          backendCanPublish: session?.myCanPublishAudio,
          hasStagePermission,
        });
        outcome = 'microphone_publish_not_allowed';
        setFeedbackToast({
          tone: 'error',
          text: 'Your current role does not have microphone access.',
        });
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

      if (!voice.canPublishAudio) {
        let granted = false;
        console.log('[MIC_DEBUG] LIVEKIT PUBLISH PERMISSION MISSING', {
          connectionState: voice.connectionState,
          canPublishAudio: voice.canPublishAudio,
          livekitCanPublish: voice.livekitCanPublish,
          micPermission: voice.micPermission,
          lastError: voice.lastError,
        });
        if (voice.connectionState === 'connected') {
          granted = await voice.refreshPermissions('mic_requested');
          console.log('[MIC_DEBUG] PERMISSION REFRESH RESULT', {
            granted,
            canPublishAudio: voice.canPublishAudio,
            livekitCanPublish: voice.livekitCanPublish,
          });
        }
        if (!granted) {
          outcome = 'microphone_publish_not_allowed';
          setFeedbackToast({
            tone: 'error',
            text: 'Microphone permission is not ready for your role. Please reconnect to the room.',
          });
          return;
        }
      }

      const targetEnable = !voice.isMicrophoneEnabled;
      const nextEnabled = await voice.toggleMicrophone();
      console.log('[MIC_DEBUG] MICROPHONE ACTIVATION RESULT', {
        targetEnable,
        nextEnabled,
        microphoneEnabled: voice.isMicrophoneEnabled,
        micPermission: voice.micPermission,
        canPublishAudio: voice.canPublishAudio,
        livekitCanPublish: voice.livekitCanPublish,
        lastError: voice.lastError,
        connectionState: voice.connectionState,
      });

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
          console.error('[Room UNMUTE ERROR]', error);
        });
      } else {
        await api.muteSessionParticipant(sessionId, user.id).catch((error) => {
          console.error('[Room MUTE ERROR]', error);
        });
      }
      outcome = nextEnabled ? 'mic_enabled' : 'mic_muted';
    } catch (err) {
      outcome = 'error';
      console.error('[MIC_DEBUG] MICROPHONE HANDLER ERROR', {
        error: err,
        message: err instanceof Error ? err.message : String(err),
        micPermission: voice.micPermission,
        canPublishAudio: voice.canPublishAudio,
        livekitCanPublish: voice.livekitCanPublish,
        connectionState: voice.connectionState,
      });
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

  const handlePromoteJoinedUser = useCallback(
    async (targetParticipant?: SessionParticipantItem | null) => {
      const target = targetParticipant ?? activeJoinNotice;
      const canPromote =
        myManagementRole === 'HOST' || myManagementRole === 'CO_HOST' || canManageRequests;
      if (!target || !session || !canPromote) return;
      if (resolveDisplayStagePosition(target.stagePosition, target.role) !== 'LISTENER') {
        setFeedbackToast({ tone: 'error', text: `${target.displayName} is on stage.` });
        return;
      }
      if (promotingUserId) return;

      setPromotingUserId(target.userId);
      try {
        await api.promoteSessionParticipant(sessionId, target.userId);
        dismissJoinNotice(target.userId);
        setFeedbackToast({
          tone: 'ok',
          text: `${target.displayName || target.username} can now speak on stage.`,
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
      canManageRequests,
      dismissJoinNotice,
      myManagementRole,
      promotingUserId,
      queryClient,
      session,
      sessionId,
    ],
  );

  const handleEndSession = async () => {
    setIsExiting(true);
    try {
      await api.endSession(sessionId);
      await voice.leaveVoiceRoom().catch(() => undefined);
      setOpenSheet(null);
      navigateToEndedScreen('Session ended. Permanent Space remains open.');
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
      if (resolvedSpaceId) {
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

  const mySeatNumber = useMemo(() => {
    if (!session) return null;
    if (user?.id) {
      const found = session.seats.find((s) => s.occupantUserId === user.id);
      if (found) return found.seatNumber;
    }
    return session.mySeatNumber ?? null;
  }, [session, user?.id]);

  const isOwnerOrAdmin =
    session?.mySpaceRole === 'OWNER' || session?.mySpaceRole === 'ADMIN';

  console.log('[MIC_DEBUG] ROLE RESOLUTION', {
    mySpaceRole: session?.mySpaceRole,
    myRole: session?.myRole,
    myManagementRole,
    myStagePosition,
    myCanPublishAudio: session?.myCanPublishAudio,
  });
  const hasStagePermission =
    typeof session?.myCanPublishAudio === 'boolean'
      ? session.myCanPublishAudio
      : myStagePosition === 'SPEAKER' ||
      myManagementRole === 'HOST' ||
      myManagementRole === 'CO_HOST' ||
      isOwnerOrAdmin;


  const canControlMic =
    hasStagePermission && voice.canPublishAudio;

  const isSpeakingActively =
    canControlMic &&
    voice.isMicrophoneEnabled &&
    voice.connectionState === 'connected' &&
    !isExiting;

  const prevBackgroundedRef = useRef(voice.isBackgrounded);
  useEffect(() => {
    const wasBg = prevBackgroundedRef.current;
    prevBackgroundedRef.current = voice.isBackgrounded;

    if (
      wasBg &&
      !voice.isBackgrounded &&
      voice.isConnected &&
      hasStagePermission &&
      !voice.isMicrophoneEnabled
    ) {
      setFeedbackToast({
        tone: 'ok',
        text: 'Returned to foreground — tap Mic when you want to speak.',
      });
    }
  }, [
    hasStagePermission,
    voice.isBackgrounded,
    voice.isConnected,
    voice.isMicrophoneEnabled,
  ]);

  // Auto-hide feedback toast after 5 seconds
  useEffect(() => {
    if (!feedbackToast) return;

    const timer = setTimeout(() => {
      setFeedbackToast(null);
    }, 5000);

    return () => clearTimeout(timer);
  }, [feedbackToast]);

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

  const activeClearVersion = Math.max(
    messagesQuery.data?.chatClearVersion ?? 0,
    session?.chatClearVersion ?? 0,
    roomChatClearVersions[sessionId] ?? 0,
  );

  // Sync local ephemeral state when Room Chat is cleared by Owner or Admin
  useEffect(() => {
    if (activeClearVersion <= lastClearVersionSeenRef.current) return;
    lastClearVersionSeenRef.current = activeClearVersion;
    setOlderMessages([]);
    setOlderChatCursor(null);
    setFloatingEntries([]);
    seenFloatingMsgIdsRef.current.clear();
  }, [activeClearVersion]);

  const handleClearRoomChat = useCallback(async () => {
    if (!sessionId || !canClearChat || chatClearPending) return;
    setChatClearPending(true);
    try {
      const res = await api.clearSessionChat(sessionId);
      clearRoomChatState(sessionId, res.clearVersion, res.clearedAt);
      lastClearVersionSeenRef.current = Math.max(lastClearVersionSeenRef.current, res.clearVersion);
      setOlderMessages([]);
      setOlderChatCursor(null);
      setFloatingEntries([]);
      seenFloatingMsgIdsRef.current.clear();
      setFeedbackToast({ tone: 'ok', text: 'Room chat cleared for all participants.' });
    } catch (err) {
      setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
    } finally {
      setChatClearPending(false);
    }
  }, [canClearChat, chatClearPending, clearRoomChatState, sessionId]);

  const handleDeleteRoomMessage = useCallback(
    async (messageId: string) => {
      try {
        await api.deleteSessionMessage(sessionId, messageId);
        queryClient.setQueryData<{ messages: RoomChatMessage[]; nextCursor?: string | null }>(
          ['session', sessionId, 'messages'],
          (old) =>
            old ? { ...old, messages: old.messages.filter((m) => m.id !== messageId) } : old,
        );
      } catch (err) {
        setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
      }
    },
    [queryClient, sessionId],
  );

  const handleOpenFriendDmWithUser = useCallback(
    async (targetUserId: string) => {
      try {
        const res = await api.openDmThread(targetUserId);
        setSelectedParticipant(null);
        setSelectedDmThreadId(res.thread.id);
        setFriendsSheetOpen(true);
        void queryClient.invalidateQueries({ queryKey: ['dm', 'threads'] });
      } catch (err) {
        setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
      }
    },
    [queryClient],
  );

  const handleLeaveMySeat = useCallback(async () => {
    if (!session || !user?.id || busySeatId !== null || mySeatNumber === null) return;
    setBusySeatId('leaving-self');
    try {
      await api.leaveSessionSeat(sessionId);
      queryClient.setQueryData<{ session: VoiceSessionDetail }>(
        ['session', sessionId],
        (old) => {
          if (!old?.session) return old;
          return {
            session: {
              ...old.session,
              mySeatNumber: null,
              seats: old.session.seats.map((s) =>
                s.occupantUserId === user.id
                  ? {
                    ...s,
                    occupantUserId: null,
                    occupantParticipantId: null,
                    assignedAt: null,
                    occupant: undefined,
                  }
                  : s,
              ),
              participants: old.session.participants.map((p) =>
                p.userId === user.id ? { ...p, seatNumber: null } : p,
              ),
            },
          };
        },
      );
      setFeedbackToast({ tone: 'ok', text: 'Left your seat.' });
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
    } catch (err) {
      setFeedbackToast({ tone: 'error', text: getErrorMessage(err) });
      void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
    } finally {
      setBusySeatId(null);
    }
  }, [busySeatId, mySeatNumber, queryClient, session, sessionId, user?.id]);

  const handlePressSeat = useCallback(
    async (
      seat: SessionSeatItem,
      displayIndex: number,
      occupant?: SessionParticipantItem,
    ) => {
      if (!session) return;
      if (seat.occupant && occupant) {
        if (user?.id && occupant.userId === user.id) {
          setFeedbackToast({
            tone: 'ok',
            text: `You are currently sitting in Seat ${displayIndex}.`,
          });
          return;
        }
        setSelectedParticipant(occupant);
        return;
      }

      if (seat.isLocked) {
        const prog = calculateLevelProgression(session.spaceXpTotal ?? 0);
        const lv = session.spaceLevel ?? prog.level;
        setFeedbackToast({
          tone: 'ok',
          text: `Seat ${displayIndex} unlocks as this room levels up (Space Lv. ${lv}).`,
        });
        return;
      }

      if (!user?.id || busySeatId !== null) return;
      setBusySeatId(seat.id);
      const isSwitching = mySeatNumber !== null;

      try {
        const res = isSwitching
          ? await api.switchSessionSeat(sessionId, seat.id)
          : await api.claimSessionSeat(sessionId, seat.id);

        if (!res.noop) {
          queryClient.setQueryData<{ session: VoiceSessionDetail }>(
            ['session', sessionId],
            (old) => {
              if (!old?.session) return old;
              return {
                session: {
                  ...old.session,
                  mySeatNumber: res.seatNumber,
                  seats: old.session.seats.map((s) => {
                    if (s.id === seat.id) {
                      return {
                        ...s,
                        occupantUserId: user.id,
                        assignedAt: res.timestamp,
                        ...(res.occupant ? { occupant: res.occupant } : {}),
                      };
                    }
                    if (s.occupantUserId === user.id) {
                      return {
                        ...s,
                        occupantUserId: null,
                        occupantParticipantId: null,
                        assignedAt: null,
                        occupant: undefined,
                      };
                    }
                    return s;
                  }),
                  participants: old.session.participants.map((p) =>
                    p.userId === user.id ? { ...p, seatNumber: res.seatNumber } : p,
                  ),
                },
              };
            },
          );
          setFeedbackToast({
            tone: 'ok',
            text: isSwitching ? 'Seat changed successfully.' : 'Seat occupied successfully.',
          });
        }
        void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      } catch (err) {
        const apiStatus = err instanceof ApiError ? err.status : 0;
        const apiCode = err instanceof ApiError ? err.code : '';
        if (apiStatus === 409 || apiCode === 'SEAT_TAKEN' || apiCode === 'SEAT_LOCKED') {
          setFeedbackToast({ tone: 'error', text: 'This seat is no longer available.' });
        } else {
          setFeedbackToast({
            tone: 'error',
            text: isSwitching
              ? 'Unable to change seat. Please try again.'
              : getErrorMessage(err),
          });
        }
        void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
      } finally {
        setBusySeatId(null);
      }
    },
    [busySeatId, mySeatNumber, queryClient, session, sessionId, user?.id],
  );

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
      const stagePos = resolveDisplayStagePosition(p.stagePosition, p.role);
      if (participantFilter === 'admins' && p.spaceRole !== 'ADMIN') return false;
      if (participantFilter === 'speakers' && stagePos !== 'SPEAKER') return false;
      if (participantFilter === 'audience' && stagePos !== 'LISTENER') return false;
      const displayName = (p.displayName ?? '').toLowerCase();
      const username = (p.username ?? '').toLowerCase();
      const publicProfileId = (p.publicProfileId ?? '').toLowerCase();

      if (q && !displayName.includes(q) && !username.includes(q) && !publicProfileId.includes(q)) {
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
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}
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


        {/* Live Room Header — exactly 4 elements */}
        <View
          style={[
            styles.headerBar,
            { paddingTop: Math.max(insets.top, spacing[1]) + 4 },
          ]}
        >
          {/* 1. Room Details */}
          <Pressable
            onPress={() => {
              if (!resolvedSpaceId) return;
              voice.markMinimized(sessionId);
              router.push({
                pathname: '/party/[spaceId]',
                params: { spaceId: resolvedSpaceId },
              });
            }}
            accessibilityRole="button"
            accessibilityLabel="Room details"
            style={({ pressed }) => [
              styles.headerSpaceIdentityPress,
              pressed && styles.seatPressed,
            ]}
          >
            <AvatarWithPresence
              name={session.spaceName}
              avatarId={session.host?.avatarId ?? null}
              size={36}
              online
              tone="stage"
            />

            <View style={styles.headerTitleCol}>
              <View style={styles.nameSection}>
                <Text style={styles.roomTitleText} numberOfLines={1}>
                  {session.title || session.spaceName}
                </Text>
                <Pressable
                  disabled={followSpaceMutation.isPending || !resolvedSpaceId}
                  onPress={() => followSpaceMutation.mutate()}
                  accessibilityRole="button"
                  accessibilityLabel={isFollowingSpace ? 'Unfollow room' : 'Follow room'}
                  accessibilityState={{
                    selected: isFollowingSpace,
                    disabled: followSpaceMutation.isPending || !resolvedSpaceId,
                  }}
                  style={({ pressed }) => [
                    styles.followSpaceChip,
                    isFollowingSpace && styles.followSpaceChipActive,
                    followSpaceMutation.isPending && { opacity: 0.6 },
                    pressed && styles.seatPressed,
                  ]}
                >
                  <Plus
                    size={14}
                    color={isFollowingSpace ? '#FF5CA8' : '#FFFFFF'}
                    fill={isFollowingSpace ? '#FF5CA8' : 'transparent'}
                    strokeWidth={2.3}
                  />
                  {spaceFollowerCount > 0 ? (
                    <Text style={[styles.followSpaceText, tabularNums]}>{spaceFollowerCount}</Text>
                  ) : null}
                </Pressable>

              </View>

              <View style={styles.roomMetaLine}>
                <Text style={styles.roomIdTag}>
                  ID {session.publicSpaceId ?? permanentSpace?.publicSpaceId ?? session.spaceId.slice(0, 8)}
                </Text>

                <Text style={styles.metaDot}>·</Text>

                <Users size={11} color={stageColors.textSecondary} />

                <Text style={[styles.metaCountText, tabularNums]}>
                  {session.participantCount}
                </Text>

                <Text style={styles.metaDot}>·</Text>

                <Text style={[styles.spaceHeaderLvText, tabularNums]}>
                  Lv.{session.spaceLevel ?? calculateLevelProgression(session.spaceXpTotal ?? 0).level}
                </Text>
              </View>
            </View>
          </Pressable>

          <View style={styles.headerActions}>
            {/* Follow Room */}


            {/* 2. Share */}
            <Pressable
              onPress={() => {
                setOpenSheet(null);
                setSelectedDmThreadId(null);
                setFriendsSheetOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Share room with friends"
              style={({ pressed }) => [
                styles.headerDarkBtn,
                pressed && styles.seatPressed,
              ]}
            >
              <Share2 size={17} color={stageColors.textPrimary} />
            </Pressable>

            {/* 3. Settings */}
            <Pressable
              onPress={() => setOpenSheet('settings')}
              accessibilityRole="button"
              accessibilityLabel="Room settings"
              style={({ pressed }) => [
                styles.headerDarkBtn,
                pressed && styles.seatPressed,
              ]}
            >
              <Settings size={17} color={stageColors.textPrimary} />
            </Pressable>

            {/* 4. Exit */}
            <Pressable
              onPress={() => setExitOverlayOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Exit room"
              style={({ pressed }) => [
                styles.exitHeaderBtn,
                pressed && styles.seatPressed,
              ]}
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

        {/* Live Inline Participant Search Drawer (matches displayName, @username & Profile ID) */}
        {inlineSearchOpen ? (
          <View style={styles.inlineSearchDrawer}>
            <View style={styles.inlineSearchInputRow}>
              <Search size={14} color={stageColors.textMuted} />
              <TextInput
                value={participantSearch}
                onChangeText={setParticipantSearch}
                placeholder="Search participants by name, @handle, or 9-digit ID..."
                placeholderTextColor={stageColors.textMuted}
                style={styles.inlineSearchField}
                autoFocus
              />
              <Pressable
                onPress={() => {
                  setParticipantSearch('');
                  setInlineSearchOpen(false);
                }}
              >
                <X size={16} color={stageColors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.inlineSearchMatchesRow}
            >
              {filteredParticipants.slice(0, 12).map((p) => (
                <Pressable
                  key={p.userId}
                  onPress={() => {
                    setInlineSearchOpen(false);
                    setSelectedParticipant(p);
                  }}
                  style={styles.inlineMatchChip}
                >
                  <AvatarWithPresence name={p.displayName} avatarId={p.avatarId} size={24} tone="stage" />
                  <View style={{ maxWidth: 130, gap: 2 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Text style={styles.inlineMatchName} numberOfLines={1}>
                        {p.displayName}
                      </Text>
                      <ParticipantRoleBadge
                        managementRole={p.managementRole}
                        legacyRole={p.role}
                        spaceRole={p.spaceRole}
                        compact
                      />
                    </View>
                    <Text style={styles.inlineMatchSub} numberOfLines={1}>
                      {p.publicProfileId ? `ID ${p.publicProfileId}` : `@${p.username}`}
                    </Text>
                  </View>
                </Pressable>
              ))}
              {filteredParticipants.length === 0 ? (
                <Text style={styles.inlineEmptyText}>No participants match "{participantSearch}"</Text>
              ) : null}
            </ScrollView>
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
            compactStage={compactStage}
            busySeatId={busySeatId}
            mySeatNumber={mySeatNumber}
            onPressSeat={(seat, idx, occ) => void handlePressSeat(seat, idx, occ)}
            onLeaveSeat={() => void handleLeaveMySeat()}
            onOpenParticipants={() => {
              setParticipantFilter('all');
              setOpenSheet('participants');
            }}
            onOpenAdmins={() => {
              setParticipantFilter('admins');
              setOpenSheet('participants');
            }}
          />
        </ScrollView>

        {/* Inline Room Activity — Persistent Chat + Composer */}
        <View pointerEvents="box-none" style={styles.activityStackDock}>
          {activeJoinNotice ? (
            <FloatingJoinNoticeCard
              key={activeJoinNotice.userId}
              participant={activeJoinNotice}
              isHostViewer={
                myManagementRole === 'HOST' ||
                myManagementRole === 'CO_HOST'
              }
              isPromoting={promotingUserId === activeJoinNotice.userId}
              onPromote={(target) => void handlePromoteJoinedUser(target)}
              onDismiss={dismissJoinNotice}
            />
          ) : null}

          {/* Persistent messages directly on the room screen */}
          {/* Persistent messages directly on the room screen */}
          <View style={styles.inlineRoomChat}>
            {canClearChat ? (
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
                <Pressable
                  onPress={() => void handleClearRoomChat()}
                  disabled={chatClearPending}
                  accessibilityRole="button"
                  accessibilityLabel="Clear room chat for everyone"
                  style={({ pressed }) => [
                    { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, paddingVertical: 4, opacity: chatClearPending ? 0.5 : 1 },
                    pressed && styles.seatPressed,
                  ]}
                >
                  {chatClearPending ? (
                    <ActivityIndicator size="small" color="#FCA5A5" />
                  ) : (
                    <Trash2 size={13} color="#FCA5A5" />
                  )}
                  <Text style={{ color: '#FCA5A5', fontSize: 11, fontWeight: '600' }}>Clear chat</Text>
                </Pressable>
              </View>
            ) : null}
            {messages.slice(-4).map((message) => {
              // System messages: join, leave, kick, Admin assignment
              if (message.kind === 'system') {
                return (
                  <View key={message.id} style={styles.systemMessage}>
                    <Text style={styles.systemMessageText}>
                      {message.body}
                    </Text>
                  </View>
                );
              }

              const senderName =
                message.sender.displayName ||
                message.sender.username ||
                'User';

              return (
                <View key={message.id} style={styles.inlineChatMessage}>
                  <Text style={styles.inlineChatSender}>
                    {senderName}
                  </Text>

                  <Text style={styles.inlineChatBody}>
                    {message.body}
                  </Text>
                </View>
              );
            })}
          </View>

          {/* Composer appears only when Chat icon is clicked */}
          {openPanel === 'chat' ? (
            <View style={styles.inlineChatComposer}>
              <TextInput
                value={chatText}
                onChangeText={setChatText}
                placeholder="Write a message..."
                placeholderTextColor="rgba(255,255,255,0.48)"
                style={styles.inlineChatInput}
                multiline={false}
                maxLength={1000}
                returnKeyType="send"
                blurOnSubmit={false}
                onSubmitEditing={() => {
                  if (chatText.trim()) {
                    void handleSendChat();
                  }
                }}
                autoFocus
              />

              <Pressable
                onPress={() => void handleSendChat()}
                disabled={!chatText.trim()}
                accessibilityRole="button"
                accessibilityLabel="Send message"
                style={({ pressed }) => [
                  styles.inlineChatSend,
                  !chatText.trim() && { opacity: 0.4 },
                  pressed && styles.seatPressed,
                ]}
              >
                <Send size={19} color="#FFFFFF" />
              </Pressable>
            </View>
          ) : null}

          {/* Quick reactions */}
          {reactionTrayOpen ? (
            <View style={styles.reactionTrayFloat}>
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => void handleSendReaction(emoji)}
                  accessibilityRole="button"
                  accessibilityLabel={`Send reaction ${emoji}`}
                  style={styles.reactionChipFloat}
                >
                  <Text style={styles.reactionEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        {/* Minimal Icon-Only Bottom Controls */}
        <View
          style={[
            styles.bottomBar,
            {
              paddingBottom: Math.max(insets.bottom, spacing[1]) + 2,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            },
          ]}
        >
          {/* Left controls */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>

            {/* Microphone — available only when backend & LiveKit permit audio publishing */}
            <Pressable
              onPress={() => void handleToggleMic()}
              accessibilityRole="button"
              accessibilityLabel={
                voice.isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'
              }
              accessibilityState={{ disabled: !canControlMic }}
              style={({ pressed }) => [
                styles.ctrlIconBtn,
                !canControlMic && { opacity: 0.45 },
                pressed && styles.ctrlIconPressed,
              ]}
            >
              {voice.isMicrophoneEnabled ? (
                <Mic size={23} color="#D9385A" />
              ) : (
                <MicOff size={23} color="#FCA5A5" />
              )}
            </Pressable>

            {/* Volume bluetooth/ phone */}
            {/* <Pressable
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
            </Pressable> */}

            {/* Reactions */}
            <Pressable
              onPress={() => setReactionTrayOpen((prev) => !prev)}
              accessibilityRole="button"
              accessibilityState={{ expanded: reactionTrayOpen }}
              accessibilityLabel="Quick reactions"
              style={({ pressed }) => [
                styles.ctrlIconBtn,
                pressed && styles.ctrlIconPressed,
              ]}
            >
              <Smile
                size={23}
                color={reactionTrayOpen ? '#D9385A' : stageColors.textPrimary}
              />
            </Pressable>

            {/* Chat */}
            <Pressable
              onPress={() => {
                setReactionTrayOpen(false);
                setOpenPanel((current) => (current === 'chat' ? null : 'chat'));
              }}
              accessibilityRole="button"
              accessibilityLabel="Open room chat"
              style={({ pressed }) => [
                styles.ctrlIconBtn,
                pressed && styles.ctrlIconPressed,
              ]}
            >
              <MessageSquare
                size={23}
                color={openPanel === 'chat' ? '#D9385A' : stageColors.textPrimary}
              />
            </Pressable>
          </View>

          {/* Gift on the right */}
          <Pressable
            onPress={() => {
              setReactionTrayOpen(false);
              setOpenSheet('gifts');
            }}
            accessibilityRole="button"
            accessibilityLabel="Send gifts"
            style={({ pressed }) => [
              styles.ctrlIconBtn,
              pressed && styles.ctrlIconPressed,
            ]}
          >
            <Gift size={23} color={colors.status.coins} />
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
                  placeholder="Search by name, @username, or ID..."
                  placeholderTextColor={stageColors.textMuted}
                  style={styles.darkInput}
                />

                <View style={styles.filterPillsRow}>
                  {(['all', 'admins', 'speakers', 'audience'] as const).map((tab) => {
                    const adminCount = session.participants.filter((p) => p.spaceRole === 'ADMIN').length;
                    const label = tab === 'admins' ? `ADMINS (${adminCount})` : tab.toUpperCase();
                    return (
                      <Pressable
                        key={tab}
                        onPress={() => setParticipantFilter(tab)}
                        style={[styles.sheetTabPill, participantFilter === tab && styles.sheetTabPillActive]}
                      >
                        <Text style={styles.sheetTabText}>{label}</Text>
                      </Pressable>
                    );
                  })}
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
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <Text style={styles.partName}>{item.displayName}</Text>
                          <ParticipantRoleBadge
                            managementRole={item.managementRole}
                            stagePosition={item.stagePosition}
                            legacyRole={item.role}
                            spaceRole={item.spaceRole}
                            showStageRole
                            compact
                          />
                        </View>
                        <Text style={styles.partMeta}>
                          @{item.username}
                          {item.publicProfileId ? ` · ID ${item.publicProfileId}` : ''}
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

                <Pressable
                  onPress={() => setOpenSheet('settings')}
                  style={styles.menuRowDark}
                >
                  <Settings size={18} color={stageColors.textPrimary} />
                  <Text style={styles.menuDarkText}>Audio Output, Background & Report</Text>
                </Pressable>

                {resolvedSpaceId &&
                  (session.mySpaceRole === 'OWNER' ||
                    session.mySpaceRole === 'ADMIN' ||
                    session.mySpaceRole === 'MODERATOR') ? (
                  <Pressable
                    onPress={() => {
                      voice.markMinimized(sessionId);
                      setOpenSheet(null);
                      router.push({
                        pathname: '/party/[spaceId]',
                        params: { spaceId: resolvedSpaceId },
                      });
                    }}
                    style={styles.menuRowDark}
                  >
                    <ShieldCheck size={18} color="#A5B4FC" />
                    <Text style={styles.menuDarkText}>Manage Members & Blocked Users</Text>
                  </Pressable>
                ) : null}

                {canEndSession ? (
                  <Pressable onPress={() => void handleEndSession()} style={styles.endRoomBtn}>
                    <Text style={styles.endRoomBtnText}>End Voice Session</Text>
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

                {/* <Pressable onPress={handleMinimize} style={styles.menuRowDark}>
                  <ChevronDown size={18} color={stageColors.textPrimary} />
                  <Text style={styles.menuDarkText}>Minimize Room</Text>
                </Pressable> */}

                {/* <Pressable
                  onPress={() => {
                    void (async () => {
                      try {
                        const result = await Share.share({
                          message: `Join us live in "${session.title || session.spaceName}" on Tweo!`,
                        });
                        if (result.action !== Share.dismissedAction) {
                          await api
                            .recordShareAction({
                              targetType: 'session',
                              targetId: sessionId,
                              channel: 'system_share',
                              idempotencyKey: `share-ses-${sessionId}-${Date.now()}`,
                            })
                            .catch(() => undefined);
                        }
                      } catch {
                        // ignore share cancellation
                      }
                    })();
                  }}
                  style={styles.menuRowDark}
                >
                  <Share2 size={18} color={stageColors.textPrimary} />
                  <Text style={styles.menuDarkText}>Invite / Share Room</Text>
                </Pressable> */}

                {/* {resolvedSpaceId ? (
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
                ) : null} */}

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

        {/* 7. Participant Profile Bottom Sheet — inline in LiveRoomScreen */}
        {selectedParticipant ? (() => {
          const targetMgmtRole = resolveDisplayManagementRole(
            selectedParticipant.managementRole,
            selectedParticipant.role,
          );
          const targetStagePos = resolveDisplayStagePosition(
            selectedParticipant.stagePosition,
            selectedParticipant.role,
          );
          const isSelfTarget = selectedParticipant.userId === user?.id;
          const isOriginalOwnerTarget = Boolean(
            originalOwnerUserId && selectedParticipant.userId === originalOwnerUserId,
          );
          const selectedSeat =
            session.seats.find((s) => s.occupantUserId === selectedParticipant.userId) ?? null;
          // SessionParticipantItem may be enriched by the participants API with relationship fields.
          // Show Follow unless the API confirms a mutual relationship (both users follow each other).
          const relationshipInfo = selectedParticipant as SessionParticipantItem & {
            relationship?: string;
            isMutualFollowing?: boolean;
            followsMe?: boolean;
            isFollowingMe?: boolean;
          };
          const isMutualFollowing =
            relationshipInfo.isMutualFollowing === true ||
            relationshipInfo.relationship === 'friends' ||
            (relationshipInfo.followsMe === true && relationshipInfo.isFollowingMe === true);
          const openProfile = () => {
            const targetId = selectedParticipant.userId;
            setSelectedParticipant(null);
            router.push({ pathname: '/users/[id]', params: { id: targetId } });
          };
          const sendGift = () => {
            setSelectedGiftRecipientId(selectedParticipant.userId);
            setSelectedParticipant(null);
            setOpenSheet('gifts');
          };
          return (
            <Modal
              visible={Boolean(selectedParticipant)}
              transparent
              animationType="slide"
              statusBarTranslucent
              onRequestClose={() => setSelectedParticipant(null)}
            >
              <View style={styles.profileSheetBackdrop}>
                <Pressable style={styles.flex} onPress={() => setSelectedParticipant(null)} />
                <View style={[styles.profileSheet, { paddingBottom: Math.max(insets.bottom, 16) + 18 }]}>
                  <View style={styles.profileSheetTopRow}>
                    <Pressable onPress={() => void openParticipantSheetAction(() => api.blockUser(selectedParticipant.userId), 'User blocked')} style={styles.profileRoundIcon}>
                      <Flag size={19} color="#9CA3AF" />
                    </Pressable>
                    <View style={{ flex: 1 }} />
                    <Pressable onPress={openProfile} style={[styles.profileRoundIcon, styles.profileMentionIcon]}>
                      <Text style={styles.profileMentionText}>@</Text>
                    </Pressable>
                  </View>

                  <View style={styles.profileAvatarWrap}>
                    <AvatarWithPresence
                      name={selectedParticipant.displayName}
                      avatarId={selectedParticipant.avatarId}
                      size={112}
                      tone="stage"
                    />
                  </View>

                  <View style={styles.profileNameRow}>
                    <Text numberOfLines={1} style={styles.profileName}>{selectedParticipant.displayName}</Text>
                    <Pressable onPress={openProfile} style={styles.profileIntimacyPill}>
                      <Heart size={20} color="#D85A91" />
                      <View>
                        <Text style={styles.profileIntimacyLabel}>Intimacy</Text>
                        <Text style={styles.profileIntimacyValue}>View</Text>
                      </View>
                    </Pressable>
                  </View>

                  <Text style={styles.profileIdLine}>
                    ID: {selectedParticipant.publicProfileId ?? selectedParticipant.username}
                    {'  '}• Love Planet
                  </Text>

                  <View style={styles.profileBadgesRow}>
                    {targetMgmtRole === 'HOST' || selectedParticipant.spaceRole === 'OWNER' ? (
                      <View style={[styles.profileStatPill, styles.profileOwnerPill]}><Crown size={15} color="#B7791F" /><Text style={styles.profileOwnerText}>Owner</Text></View>
                    ) : selectedParticipant.spaceRole === 'ADMIN' ? (
                      <View style={[styles.profileStatPill, styles.profileAdminPill]}><ShieldCheck size={15} color="#8B5CF6" /><Text style={styles.profileAdminText}>Admin</Text></View>
                    ) : targetStagePos === 'SPEAKER' ? (
                      <View style={[styles.profileStatPill, styles.profileSpeakerPill]}><Mic size={14} color="#1687C9" /><Text style={styles.profileSpeakerText}>Speaker</Text></View>
                    ) : (
                      <View style={styles.profileStatPill}><Headphones size={14} color="#6B7280" /><Text style={styles.profileStatText}>Listener</Text></View>
                    )}
                    {selectedSeat ? <View style={styles.profileStatPill}><Text style={styles.profileStatText}>Seat {selectedSeat.seatNumber + 1}</Text></View> : null}
                  </View>

                  {/* <View style={styles.profileGiftWall}>
                    <Text style={styles.profileGiftWallTitle}>Gift wall</Text>
                    <Text style={styles.profileGiftWallSub}>View gifts</Text>
                    <View style={styles.profileGiftWallArt}><Gift size={26} color="#FFFFFF" /><Sparkles size={20} color="#FFFFFF" /></View>
                    <Pressable onPress={openProfile} style={styles.profileGiftWallArt}><Heart size={25} color="#FFFFFF" /></Pressable>
                    <Pressable onPress={openProfile} style={styles.profileGiftWallArt}><Crown size={24} color="#FFFFFF" /></Pressable>
                  </View> */}

                  {!isSelfTarget ? (
                    <View style={styles.profilePrimaryActions}>
                      {!isMutualFollowing ? (
                        <Pressable
                          onPress={() => void openParticipantSheetAction(
                            () => api.followUser(selectedParticipant.userId).then(() => {
                              void queryClient.invalidateQueries({ queryKey: ['users', selectedParticipant.userId] });
                              void queryClient.invalidateQueries({ queryKey: ['friends'] });
                              void queryClient.invalidateQueries({ queryKey: ['session', sessionId] });
                            }),
                            `Followed ${selectedParticipant.displayName}`,
                          )}
                          style={styles.profileActionOuter}
                        >
                          <SoftGradientSurface colors={['#08BBD5', '#1685F5']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} borderRadius={30} style={styles.profileActionGradient}>
                            <UserPlus size={19} color="#FFFFFF" /><Text style={styles.profileActionText}>Follow</Text>
                          </SoftGradientSurface>
                        </Pressable>
                      ) : null}
                      <Pressable onPress={() => void handleOpenFriendDmWithUser(selectedParticipant.userId)} style={styles.profileActionOuter}>
                        <SoftGradientSurface colors={['#C34CF0', '#7548E8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} borderRadius={30} style={styles.profileActionGradient}>
                          <MessageSquare size={19} color="#FFFFFF" /><Text style={styles.profileActionText}>Chat</Text>
                        </SoftGradientSurface>
                      </Pressable>
                      <Pressable onPress={sendGift} style={styles.profileActionOuter}>
                        <SoftGradientSurface colors={['#FF9A25', '#E52B70']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} borderRadius={30} style={styles.profileActionGradient}>
                          <Gift size={19} color="#FFFFFF" /><Text style={styles.profileActionText}>Send Gifts</Text>
                        </SoftGradientSurface>
                      </Pressable>
                    </View>
                  ) : null}

                  {(canModerate || canManageAdmins || session.mySpaceRole === 'OWNER') ? (
                    <ScrollView style={styles.profileModerationScroll} contentContainerStyle={styles.profileModerationContent} showsVerticalScrollIndicator={false}>
                      {canModerate && !isOriginalOwnerTarget && targetStagePos === 'SPEAKER' ? (
                        <Pressable onPress={() => void openParticipantSheetAction(
                          () => selectedParticipant.isMuted
                            ? api.unmuteSessionParticipant(sessionId, selectedParticipant.userId)
                            : api.muteSessionParticipant(sessionId, selectedParticipant.userId),
                          selectedParticipant.isMuted ? 'Unmuted participant' : 'Muted participant',
                        )} style={styles.profileModerationRow}>
                          {selectedParticipant.isMuted ? <Mic size={17} color="#16A34A" /> : <MicOff size={17} color="#DC2626" />}
                          <Text style={styles.profileModerationText}>{selectedParticipant.isMuted ? 'Unmute microphone' : 'Mute microphone'}</Text>
                        </Pressable>
                      ) : null}
                      {selectedSeat && canModerate && !isSelfTarget && !isOriginalOwnerTarget ? (
                        <Pressable onPress={() => void openParticipantSheetAction(
                          () => api.removeSessionSeatOccupant(sessionId, selectedSeat.id),
                          `Removed ${selectedParticipant.displayName} from Seat ${selectedSeat.seatNumber + 1}`,
                        )} style={styles.profileModerationRow}>
                          <ArrowDownToLine size={17} color="#D97706" /><Text style={styles.profileModerationText}>Remove from Seat {selectedSeat.seatNumber + 1}</Text>
                        </Pressable>
                      ) : null}
                      {session.mySpaceRole === 'OWNER' && !isOriginalOwnerTarget && !isSelfTarget ? (
                        <Pressable onPress={() => void openParticipantSheetAction(
                          () => api.changeSpaceMemberRole(session.spaceId, selectedParticipant.userId, selectedParticipant.spaceRole === 'ADMIN' ? 'MEMBER' : 'ADMIN').then(() => {
                            void queryClient.invalidateQueries({ queryKey: ['space', session.spaceId, 'members'] });
                          }),
                          selectedParticipant.spaceRole === 'ADMIN' ? 'Removed Space Admin role' : 'Promoted to Space Admin',
                        )} style={styles.profileModerationRow}>
                          <ShieldCheck size={17} color="#7C3AED" /><Text style={styles.profileModerationText}>{selectedParticipant.spaceRole === 'ADMIN' ? 'Remove Admin' : 'Make Admin'}</Text>
                        </Pressable>
                      ) : null}
                      {!isSelfTarget ? (
                        <View style={styles.profileModerationActions}>
                          <Pressable onPress={() => {
                            const targetId = selectedParticipant.userId;
                            setSelectedParticipant(null);
                            router.push({ pathname: '/settings/report', params: { targetType: 'user', targetId } });
                          }} style={styles.profileReportButton}><Text style={styles.profileReportText}>Report</Text></Pressable>
                          <Pressable onPress={() => void openParticipantSheetAction(() => api.blockUser(selectedParticipant.userId), 'User blocked')} style={styles.profileReportButton}><Text style={styles.profileReportText}>Block</Text></Pressable>
                        </View>
                      ) : null}
                    </ScrollView>
                  ) : null}
                </View>
              </View>
            </Modal>
          );
        })() : null}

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
                  {myManagementRole === 'HOST'
                    ? 'Leaving will not transfer ownership or end the session while other participants remain. You can rejoin while it is live.'
                    : 'Your audio connection will close cleanly while you can revisit this Space anytime.'}
                </Text>

                <View style={styles.exitMainButtons}>
                  <Pressable
                    onPress={handleMinimize}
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

        <InRoomFriendsChatOverlay
          sheetOpen={friendsSheetOpen}
          onOpenSheet={(threadId) => {
            if (threadId !== undefined) {
              setSelectedDmThreadId(threadId);
            }
            setFriendsSheetOpen(true);
          }}
          onCloseSheet={() => setFriendsSheetOpen(false)}
          selectedThreadId={selectedDmThreadId}
          onSelectThread={setSelectedDmThreadId}
          roomSessionId={sessionId}
          roomName={session?.title || session?.spaceName || 'Live Room'}
          roomHostName={
            session?.host?.displayName ||
            session?.host?.username ||
            'Owner'
          }
          onJoinRoom={(targetSessionId) => {
            setFriendsSheetOpen(false);

            if (targetSessionId === sessionId) return;

            router.push({
              pathname: '/room/[sessionId]',
              params: { sessionId: targetSessionId },
            });
          }}
        />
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
  nameSection: {
    flexDirection: 'row',
    alignContent: 'center',
    gap: 8,
  },
  systemMessage: {
    alignSelf: 'center',
    maxWidth: '90%',
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginVertical: 3,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },

  systemMessageText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 11,
    textAlign: 'center',
    fontWeight: '500',
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 18,
    paddingTop: 8,
    backgroundColor: 'rgba(20, 11, 18, 0.72)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    gap: 12,
    zIndex: 12,
  },


  inlineRoomChat: {
    width: '100%',
    paddingHorizontal: 8,
    gap: 5,
    marginBottom: 6,
  },

  inlineChatMessage: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: 5,
    alignSelf: 'flex-start',
    maxWidth: '94%',
  },

  inlineChatSender: {
    color: '#F7A6C0',
    fontSize: 12,
    fontWeight: '800',
  },

  inlineChatBody: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 18,
    flexShrink: 1,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 4,
  },

  inlineChatComposer: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 24,
    backgroundColor: 'rgba(20,11,18,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },

  inlineChatInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 90,
    color: '#FFFFFF',
    fontSize: 13,
    paddingVertical: 9,
  },

  inlineChatSend: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#B80D48',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  ctrlIconBtn: {
    width: 46,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    backgroundColor: 'transparent',
    borderWidth: 0,
  },

  ctrlIconPressed: {
    opacity: 0.55,
    transform: [{ scale: 0.92 }],
  },

  promoteJoinButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#B80D48',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#D9385A',
    shadowColor: '#B80D48',
    shadowOffset: {
      width: 0,
      height: 3,
    },
    shadowOpacity: 0.22,
    shadowRadius: 5,
    elevation: 3,
  },

  promoteJoinButtonBusy: {
    opacity: 0.8,
  },

  promoteJoinButtonPressed: {
    backgroundColor: '#8F0736',
    transform: [{ scale: 0.92 }],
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
  audienceAvatarStack: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    paddingLeft: 3,
  },

  audienceAvatarItem: {
    width: 38,
    height: 38,
    borderRadius: 19,
    marginLeft: -7,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#211729', // Match your stage background
  },

  audienceMoreBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#454052',
    borderWidth: 2,
    borderColor: '#211729',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -5,
    zIndex: 10,
  },

  audienceMoreText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
  headerDarkBtnActive: {
    borderColor: '#D9385A',
    backgroundColor: 'rgba(184, 13, 72, 0.28)',
  },
  headerSpaceIdentityPress: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },

  followSpaceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: brandColors.primary,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  followSpaceChipActive: {
    backgroundColor: 'rgba(184, 13, 72, 0.34)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.55)',
  },
  followSpaceText: { fontSize: 11, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  inlineSearchDrawer: {
    marginHorizontal: spacing[2],
    marginBottom: 4,
    padding: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(20, 11, 18, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.34)',
    gap: 8,
    zIndex: 11,
  },
  inlineSearchInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  inlineSearchField: {
    flex: 1,
    paddingVertical: 7,
    color: '#FFFFFF',
    fontSize: 12.5,
  },
  inlineSearchMatchesRow: {
    gap: 7,
    alignItems: 'center',
  },
  inlineMatchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(232, 106, 138, 0.25)',
  },
  inlineMatchName: { fontSize: 11.5, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  inlineMatchSub: { fontSize: 9.5, color: '#C7AEB9' },
  inlineEmptyText: { fontSize: 11.5, color: '#B8A0AC', paddingHorizontal: 6 },
  audienceMgmtDot: {
    position: 'absolute',
    left: -2,
    top: -2,
    width: 15,
    height: 15,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#211729',
  },
  audienceMgmtHost: { backgroundColor: '#F5C75E' },
  audienceMgmtCoHost: { backgroundColor: '#B80D48' },
  audienceCountLabel: {
    marginLeft: 10,
    fontSize: 11.5,
    fontWeight: fontWeights.semibold,
    color: '#DFC7D2',
  },

  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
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
  stageRightPills: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  spaceLvBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: 'rgba(250, 204, 21, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(250, 204, 21, 0.38)',
  },
  adminCountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: 'rgba(79, 70, 229, 0.36)',
    borderWidth: 1,
    borderColor: 'rgba(165, 180, 252, 0.55)',
  },
  adminCountPillText: { fontSize: 10, fontWeight: fontWeights.bold, color: '#E0E7FF' },
  spaceLvText: { fontSize: 10, fontWeight: fontWeights.extrabold, color: '#FDE68A' },
  spaceHeaderLvText: { ...typography.micro, fontWeight: fontWeights.bold, color: '#FDE68A' },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: 'rgba(184,13,72,0.24)', borderWidth: 1, borderColor: 'rgba(232,106,138,0.45)' },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#D9385A' },
  livePillText: { fontSize: 9, letterSpacing: 1, fontWeight: fontWeights.extrabold, color: '#FFD9E5' },
  leaveSeatPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1,
    borderColor: stageColors.border,
  },
  leaveSeatPillText: { fontSize: 10, fontWeight: fontWeights.bold, color: stageColors.textPrimary },
  seatRoleRow: { marginTop: 2, alignItems: 'center', justifyContent: 'center' },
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
  seatName: { fontSize: 10, color: stageColors.textPrimary, fontWeight: "normal" },
  audienceSection: { gap: 6, marginTop: 4 },
  audienceHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  audienceHeading: { ...typography.micro, color: stageColors.textSecondary, letterSpacing: 0.5 },
  audienceEmptyText: { ...typography.caption, color: stageColors.textMuted },
  audienceStrip: { gap: 10, paddingVertical: 2 },
  listenerItem: { width: 56, alignItems: 'center', gap: 3 },
  listenerAvatarBox: { position: 'relative' },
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
  profileSheetBackdrop: { flex: 1, backgroundColor: 'rgba(9, 5, 18, 0.78)', justifyContent: 'flex-end' },
  profileSheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 12, gap: 12, minHeight: 430, maxHeight: '84%' },
  profileSheetTopRow: { flexDirection: 'row', alignItems: 'center', minHeight: 34 },
  profileRoundIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F7F8FA' },
  profileMentionIcon: { backgroundColor: '#EAF4FF' },
  profileMentionText: { color: '#1685D5', fontSize: 25, fontWeight: '700' },
  profileAvatarWrap: { alignSelf: 'center', marginTop: -55, borderWidth: 4, borderColor: '#FFFFFF', borderRadius: 60, overflow: 'hidden', backgroundColor: '#FFFFFF' },
  profileNameRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  profileName: { flex: 1, textAlign: 'center', color: '#171717', fontSize: 23, fontWeight: '600' },
  profileIntimacyPill: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 24, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: '#FCEAF2' },
  profileIntimacyLabel: { color: '#B66A91', fontSize: 10 },
  profileIntimacyValue: { color: '#A83B72', fontSize: 12, fontWeight: '700' },
  profileIdLine: { textAlign: 'center', color: '#858585', fontSize: 14, marginVertical: 2 },
  profileBadgesRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  profileStatPill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#F0F1F4' },
  profileStatText: { color: '#6B7280', fontSize: 12, fontWeight: '600' },
  profileOwnerPill: { backgroundColor: '#FFF4D8' },
  profileOwnerText: { color: '#B7791F', fontSize: 13, fontWeight: '700' },
  profileAdminPill: { backgroundColor: '#F1E9FF' },
  profileAdminText: { color: '#8B5CF6', fontSize: 13, fontWeight: '700' },
  profileSpeakerPill: { backgroundColor: '#E4F5FF' },
  profileSpeakerText: { color: '#1687C9', fontSize: 12, fontWeight: '700' },
  profileGiftWall: { minHeight: 76, borderRadius: 17, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#A44BC5', overflow: 'hidden' },
  profileGiftWallTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  profileGiftWallSub: { color: '#FFFFFF', fontSize: 12, flex: 1 },
  profileGiftWallArt: { width: 48, height: 48, borderRadius: 10, backgroundColor: 'rgba(49, 21, 87, 0.35)', alignItems: 'center', justifyContent: 'center' },
  profilePrimaryActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 },
  profileActionOuter: { flex: 1, minWidth: 0 },
  profileActionGradient: { minHeight: 58, borderRadius: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 8 },
  profileActionText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  profileModerationScroll: { maxHeight: 180 },
  profileModerationContent: { gap: 8, paddingTop: 4 },
  profileModerationRow: { minHeight: 42, borderRadius: 12, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#F5F5F7' },
  profileModerationText: { color: '#30323A', fontSize: 13, fontWeight: '600' },
  profileModerationActions: { flexDirection: 'row', gap: 8 },
  profileReportButton: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF0F0' },
  profileReportText: { color: '#C24141', fontSize: 13, fontWeight: '700' },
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

