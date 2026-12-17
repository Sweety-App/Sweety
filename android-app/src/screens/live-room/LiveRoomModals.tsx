import React from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Check,
  Crown,
  Flag,
  Gift,
  Hand,
  Link2,
  LogOut,
  Mic,
  MicOff,
  Share2,
  Shield,
  User,
  UserMinus,
  Users,
  X,
} from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { getPresetAvatar } from '@/constants/avatars';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import type { FriendItem, RoomInviteLinkSummary, RoomParticipant } from '@/types/api';

function SheetActionButton({
  label,
  icon,
  tone = 'default',
  loading = false,
  disabled = false,
  onPress,
}: {
  label: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'primary' | 'danger' | 'accent';
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const isDisabled = disabled || loading;

  if (tone === 'primary') {
    return (
      <Pressable
        onPress={onPress}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={({ pressed }) => [pressed && !isDisabled && styles.pressed, isDisabled && styles.disabled]}
      >
        <SoftGradientSurface
          colors={gradients.brandPulse.colors}
          start={gradients.brandPulse.start}
          end={gradients.brandPulse.end}
          borderRadius={radii.md}
          style={styles.sheetBtn}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <>
              {icon}
              <Text style={styles.sheetBtnTextPrimary}>{label}</Text>
            </>
          )}
        </SoftGradientSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.sheetBtn,
        tone === 'danger'
          ? styles.sheetBtnDanger
          : tone === 'accent'
            ? styles.sheetBtnAccent
            : styles.sheetBtnDefault,
        pressed && !isDisabled && styles.pressed,
        isDisabled && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={tone === 'danger' ? colors.status.danger : colors.text.primary}
        />
      ) : (
        <>
          {icon}
          <Text
            style={[
              styles.sheetBtnText,
              tone === 'danger' && { color: colors.status.danger },
            ]}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

export interface ParticipantActionSheetProps {
  participant: RoomParticipant | null;
  currentUserId?: string;
  isHost: boolean;
  canModerate: boolean;
  roomEnded: boolean;
  approving: boolean;
  rejecting: boolean;
  moderating: boolean;
  confirmingMod: boolean;
  onClose: () => void;
  onViewProfile: (userId: string) => void;
  onSendGift: (userId: string) => void;
  onApproveSpeakerRequest: (requestId: string) => void;
  onRejectSpeakerRequest: (requestId: string) => void;
  onPromoteSpeaker: (userId: string) => void;
  onToggleRemoteMute: (userId: string, nextMuted: boolean) => void;
  onDemoteListener: (userId: string) => void;
  onToggleModerator: (userId: string, grant: boolean) => void;
  onRequestConfirmAction: (
    type: 'kick' | 'ban' | 'transferHost',
    participant: RoomParticipant,
  ) => void;
}

export function ParticipantActionSheet({
  participant,
  currentUserId,
  isHost,
  canModerate,
  roomEnded,
  approving,
  rejecting,
  moderating,
  confirmingMod,
  onClose,
  onViewProfile,
  onSendGift,
  onApproveSpeakerRequest,
  onRejectSpeakerRequest,
  onPromoteSpeaker,
  onToggleRemoteMute,
  onDemoteListener,
  onToggleModerator,
  onRequestConfirmAction,
}: ParticipantActionSheetProps) {
  const showModControls = Boolean(
    participant &&
      canModerate &&
      participant.userId !== currentUserId &&
      participant.role !== 'host' &&
      (isHost || participant.role !== 'moderator'),
  );

  return (
    <Modal
      visible={Boolean(participant)}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handleBar} />
          {participant ? (
            <>
              <View style={styles.sheetHeader}>
                <View style={styles.userIdentity}>
                  <Image
                    source={getPresetAvatar(participant.avatarId).image}
                    style={styles.sheetAvatar}
                  />
                  <View style={styles.userCopy}>
                    <Text numberOfLines={1} style={styles.sheetTitle}>
                      {participant.displayName}
                    </Text>
                    <Text numberOfLines={1} style={styles.sheetSubtitle}>
                      @{participant.username} · {participant.role.toUpperCase()}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close participant actions"
                  style={({ pressed }) => [styles.closeOrb, pressed && styles.pressed]}
                >
                  <X size={19} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
                </Pressable>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.actionsScroll}
              >
                <SheetActionButton
                  label="View Profile"
                  icon={<User size={16} color={colors.accent.primaryText} />}
                  onPress={() => onViewProfile(participant.userId)}
                />

                {participant.userId !== currentUserId ? (
                  <SheetActionButton
                    label="Send Virtual Gift"
                    tone="accent"
                    disabled={roomEnded}
                    icon={<Gift size={16} color={colors.accent.highlight} />}
                    onPress={() => onSendGift(participant.userId)}
                  />
                ) : null}

                {showModControls ? (
                  <View style={styles.modGroup}>
                    <Text style={styles.groupEyebrow}>STAGE MODERATION</Text>

                    {participant.role === 'listener' &&
                    participant.hasPendingSpeakerRequest &&
                    participant.pendingSpeakerRequestId ? (
                      <>
                        <SheetActionButton
                          label="Approve Speaker Request"
                          tone="primary"
                          loading={approving}
                          icon={<Check size={16} color={colors.text.primary} />}
                          onPress={() =>
                            onApproveSpeakerRequest(participant.pendingSpeakerRequestId!)
                          }
                        />
                        <SheetActionButton
                          label="Decline Speaker Request"
                          loading={rejecting}
                          onPress={() =>
                            onRejectSpeakerRequest(participant.pendingSpeakerRequestId!)
                          }
                        />
                      </>
                    ) : participant.role === 'listener' ? (
                      <SheetActionButton
                        label="Promote to Speaker"
                        tone="primary"
                        loading={moderating}
                        icon={<Mic size={16} color={colors.text.primary} />}
                        onPress={() => onPromoteSpeaker(participant.userId)}
                      />
                    ) : (
                      <>
                        <SheetActionButton
                          label={participant.isMuted ? 'Allow Mic / Unmute' : 'Mute Mic'}
                          loading={moderating}
                          icon={
                            participant.isMuted ? (
                              <Mic size={16} color={colors.status.live} />
                            ) : (
                              <MicOff size={16} color={colors.accent.highlight} />
                            )
                          }
                          onPress={() =>
                            onToggleRemoteMute(participant.userId, !participant.isMuted)
                          }
                        />
                        <SheetActionButton
                          label="Move to Audience"
                          loading={moderating}
                          icon={<UserMinus size={16} color={colors.text.secondary} />}
                          onPress={() => onDemoteListener(participant.userId)}
                        />
                      </>
                    )}

                    {isHost ? (
                      <>
                        <SheetActionButton
                          label={
                            participant.role === 'moderator'
                              ? 'Revoke Moderator'
                              : 'Make Moderator'
                          }
                          loading={moderating}
                          icon={<Shield size={16} color={colors.status.live} />}
                          onPress={() =>
                            onToggleModerator(
                              participant.userId,
                              participant.role !== 'moderator',
                            )
                          }
                        />
                        <SheetActionButton
                          label="Transfer Host Ownership"
                          tone="accent"
                          loading={confirmingMod}
                          icon={<Crown size={16} color={colors.accent.highlight} />}
                          onPress={() => onRequestConfirmAction('transferHost', participant)}
                        />
                      </>
                    ) : null}

                    <SheetActionButton
                      label="Kick from Room"
                      tone="danger"
                      loading={confirmingMod}
                      onPress={() => onRequestConfirmAction('kick', participant)}
                    />
                    <SheetActionButton
                      label="Ban from Room"
                      tone="danger"
                      loading={confirmingMod}
                      onPress={() => onRequestConfirmAction('ban', participant)}
                    />
                  </View>
                ) : null}
              </ScrollView>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

export interface InviteBackstageSheetProps {
  visible: boolean;
  canModerate: boolean;
  roomTitle: string;
  latestInviteUrl: string | null;
  invitations: RoomInviteLinkSummary[];
  creatingLink: boolean;
  revokingLink: boolean;
  friendsPending: boolean;
  friendsError: string | null;
  friends: FriendItem[];
  invitingFriend: boolean;
  onClose: () => void;
  onCreateInviteLink: () => void;
  onRevokeInviteLink: (invitationId: string) => void;
  onInviteFriend: (friendId: string) => void;
  onRetryFriends: () => void;
}

export function InviteBackstageSheet({
  visible,
  canModerate,
  roomTitle,
  latestInviteUrl,
  invitations,
  creatingLink,
  revokingLink,
  friendsPending,
  friendsError,
  friends,
  invitingFriend,
  onClose,
  onCreateInviteLink,
  onRevokeInviteLink,
  onInviteFriend,
  onRetryFriends,
}: InviteBackstageSheetProps) {
  const handleNativeShare = async () => {
    const shareMsg = latestInviteUrl
      ? `Join me live in "${roomTitle}" on Sweety: ${latestInviteUrl}`
      : `Join me live in "${roomTitle}" on Sweety.`;
    await Share.share({ title: roomTitle, message: shareMsg }).catch(() => {});
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handleBar} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Invite to Stage</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close invite sheet"
              style={({ pressed }) => [styles.closeOrb, pressed && styles.pressed]}
            >
              <X size={19} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.inviteScroll}
          >
            {canModerate ? (
              <View style={styles.linkPanel}>
                <View style={styles.linkHeader}>
                  <Text style={styles.groupEyebrow}>INVITATION LINKS</Text>
                  <View style={styles.linkBtns}>
                    <Pressable
                      onPress={() => void handleNativeShare()}
                      style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                    >
                      <Share2 size={13} color={colors.accent.primaryText} />
                      <Text style={styles.smallPillText}>Share</Text>
                    </Pressable>
                    <Pressable
                      onPress={onCreateInviteLink}
                      disabled={creatingLink}
                      style={({ pressed }) => [
                        styles.smallPillPrimary,
                        pressed && styles.pressed,
                      ]}
                    >
                      {creatingLink ? (
                        <ActivityIndicator size="small" color={colors.text.primary} />
                      ) : (
                        <Text style={styles.smallPillPrimaryText}>New Link</Text>
                      )}
                    </Pressable>
                  </View>
                </View>

                {latestInviteUrl ? (
                  <View style={styles.createdLinkCard}>
                    <Text numberOfLines={2} style={styles.createdLinkText}>
                      Share link (shown once): {latestInviteUrl}
                    </Text>
                  </View>
                ) : null}

                {invitations.slice(0, 2).map((inv) => (
                  <View key={inv.id} style={styles.inviteLinkRow}>
                    <Text style={styles.inviteMeta}>
                      {inv.usedCount}/{inv.maxUses} used · {inv.revokedAt ? 'Revoked' : 'Active'}
                    </Text>
                    {!inv.revokedAt ? (
                      <Pressable
                        onPress={() => onRevokeInviteLink(inv.id)}
                        disabled={revokingLink}
                        style={({ pressed }) => [styles.revokePill, pressed && styles.pressed]}
                      >
                        <Text style={styles.revokeText}>Revoke</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}

            <Text style={styles.groupEyebrow}>INVITE FRIENDS</Text>

            {friendsPending ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="small" color={colors.accent.primaryText} />
              </View>
            ) : friendsError ? (
              <View style={styles.inlineErrorBox}>
                <Text style={styles.inlineErrorText}>{friendsError}</Text>
                <Pressable onPress={onRetryFriends} style={styles.smallPillBtn}>
                  <Text style={styles.smallPillText}>Retry</Text>
                </Pressable>
              </View>
            ) : friends.length === 0 ? (
              <View style={styles.emptyFriendsBox}>
                <Users size={22} color={colors.text.muted} />
                <Text style={styles.emptyTitle}>No friends to invite</Text>
                <Text style={styles.emptyBody}>
                  Add friends first to send direct room invitations.
                </Text>
              </View>
            ) : (
              friends.map((friend) => (
                <View key={friend.id} style={styles.friendInviteRow}>
                  <Image
                    source={getPresetAvatar(friend.avatarId).image}
                    style={styles.friendAvatar}
                  />
                  <View style={styles.userCopy}>
                    <Text numberOfLines={1} style={styles.friendName}>
                      {friend.displayName}
                    </Text>
                    <Text numberOfLines={1} style={styles.friendHandle}>
                      @{friend.username}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => onInviteFriend(friend.id)}
                    disabled={invitingFriend}
                    style={({ pressed }) => [
                      styles.smallPillPrimary,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.smallPillPrimaryText}>Invite</Text>
                  </Pressable>
                </View>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function RoomMenuSheet({
  visible,
  participantCount,
  pendingSpeakerRequestCount,
  canModerate,
  roomEnded,
  isHost,
  onClose,
  onOpenInvite,
  onOpenParticipants,
  onOpenRequests,
  onOpenGifts,
  onReportRoom,
  onLeaveOrEnd,
}: {
  visible: boolean;
  participantCount: number;
  pendingSpeakerRequestCount: number;
  canModerate: boolean;
  roomEnded: boolean;
  isHost: boolean;
  onClose: () => void;
  onOpenInvite: () => void;
  onOpenParticipants: () => void;
  onOpenRequests: () => void;
  onOpenGifts: () => void;
  onReportRoom: () => void;
  onLeaveOrEnd: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handleBar} />
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Room Studio Menu</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close room menu"
              style={({ pressed }) => [styles.closeOrb, pressed && styles.pressed]}
            >
              <X size={19} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
            </Pressable>
          </View>

          <View style={styles.actionsScroll}>
            <SheetActionButton
              label="Share Invite & Invite Friends"
              icon={<Link2 size={16} color={colors.accent.primaryText} />}
              onPress={onOpenInvite}
            />
            <SheetActionButton
              label={`Manage Participants (${participantCount})`}
              icon={<Users size={16} color={colors.text.primary} />}
              onPress={onOpenParticipants}
            />
            {canModerate ? (
              <SheetActionButton
                label={`Speaker Requests (${pendingSpeakerRequestCount})`}
                icon={<Hand size={16} color={colors.accent.primaryText} />}
                onPress={onOpenRequests}
              />
            ) : null}
            <SheetActionButton
              label="Send Virtual Gift"
              tone="accent"
              disabled={roomEnded}
              icon={<Gift size={16} color={colors.accent.highlight} />}
              onPress={onOpenGifts}
            />
            <SheetActionButton
              label="Report Room"
              icon={<Flag size={16} color={colors.text.secondary} />}
              onPress={onReportRoom}
            />
            <SheetActionButton
              label={isHost ? 'End Room for Everyone' : 'Leave Room'}
              tone="danger"
              icon={<LogOut size={16} color={colors.status.danger} />}
              onPress={onLeaveOrEnd}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function RoomConfirmModal({
  visible,
  title,
  body,
  confirmLabel,
  loading,
  destructive = true,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  loading: boolean;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.confirmOverlay}>
        <View style={styles.confirmCard}>
          <Text style={styles.confirmTitle}>{title}</Text>
          <Text style={styles.confirmBody}>{body}</Text>
          <View style={styles.confirmActions}>
            <Pressable
              onPress={onCancel}
              disabled={loading}
              style={({ pressed }) => [styles.confirmCancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.confirmCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={loading}
              style={({ pressed }) => [
                styles.confirmGoBtn,
                destructive ? styles.confirmGoDanger : styles.confirmGoPurple,
                pressed && styles.pressed,
              ]}
            >
              {loading ? (
                <ActivityIndicator size="small" color={colors.text.primary} />
              ) : (
                <Text style={styles.confirmGoText}>{confirmLabel}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderColor: colors.border.glass,
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    paddingBottom: spacing[4],
    gap: spacing.compact,
    maxHeight: '82%',
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: colors.border.default,
    alignSelf: 'center',
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  userIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  sheetAvatar: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    backgroundColor: colors.bg.elevated,
  },
  userCopy: {
    flex: 1,
  },
  sheetTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  sheetSubtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  closeOrb: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsScroll: {
    gap: 8,
    paddingBottom: spacing[1],
  },
  modGroup: {
    marginTop: 4,
    paddingTop: spacing.compact,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    gap: 8,
  },
  groupEyebrow: {
    ...typography.overline,
    color: colors.text.muted,
  },
  sheetBtn: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
  },
  sheetBtnDefault: {
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  sheetBtnAccent: {
    backgroundColor: colors.accent.highlightSubtle,
    borderWidth: 1,
    borderColor: colors.accent.highlightBorder,
  },
  sheetBtnDanger: {
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
  },
  sheetBtnText: {
    ...typography.label,
    color: colors.text.primary,
  },
  sheetBtnTextPrimary: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  inviteScroll: {
    gap: spacing.compact,
    paddingBottom: spacing[2],
  },
  linkPanel: {
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing.compact,
    gap: 8,
  },
  linkHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  linkBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  smallPillBtn: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  smallPillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  smallPillPrimary: {
    minHeight: 34,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  smallPillPrimaryText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  createdLinkCard: {
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  createdLinkText: {
    ...typography.caption,
    color: colors.accent.primaryText,
  },
  inviteLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  inviteMeta: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  revokePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
  },
  revokeText: {
    ...typography.micro,
    color: colors.status.danger,
  },
  centerBox: {
    paddingVertical: spacing[3],
    alignItems: 'center',
  },
  inlineErrorBox: {
    backgroundColor: colors.status.dangerSubtle,
    borderRadius: radii.md,
    padding: spacing.compact,
    gap: 8,
    alignItems: 'flex-start',
  },
  inlineErrorText: {
    ...typography.caption,
    color: colors.status.danger,
  },
  emptyFriendsBox: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing[3],
  },
  emptyTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  emptyBody: {
    ...typography.caption,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  friendInviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingVertical: 6,
  },
  friendAvatar: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
  },
  friendName: {
    ...typography.label,
    color: colors.text.primary,
  },
  friendHandle: {
    ...typography.caption,
    color: colors.text.muted,
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'center',
    padding: spacing[3],
  },
  confirmCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.glass,
    borderRadius: radii.xl,
    padding: spacing[3],
    gap: spacing.compact,
  },
  confirmTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  confirmBody: {
    ...typography.body,
    color: colors.text.secondary,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: spacing.compact,
    marginTop: 6,
  },
  confirmCancelBtn: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancelText: {
    ...typography.label,
    color: colors.text.primary,
  },
  confirmGoBtn: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmGoDanger: {
    backgroundColor: colors.status.danger,
  },
  confirmGoPurple: {
    backgroundColor: colors.accent.primary,
  },
  confirmGoText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabled: {
    opacity: 0.5,
  },
});
