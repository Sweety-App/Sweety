import React from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Ban,
  Check,
  Flag,
  Gift,
  Mic,
  MicOff,
  Shield,
  User,
  UserMinus,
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
import type { RoomParticipant, RoomRole } from '@/types/api';

function ActionRowBtn({
  label,
  icon,
  tone = 'default',
  loading = false,
  onPress,
}: {
  label: string;
  icon?: React.ReactNode;
  tone?: 'default' | 'primary' | 'accent' | 'danger';
  loading?: boolean;
  onPress: () => void;
}) {
  if (tone === 'primary') {
    return (
      <Pressable
        onPress={onPress}
        disabled={loading}
        accessibilityRole="button"
        style={({ pressed }) => [pressed && styles.pressed, loading && styles.disabled]}
      >
        <SoftGradientSurface
          colors={gradients.brandPulse.colors}
          start={gradients.brandPulse.start}
          end={gradients.brandPulse.end}
          borderRadius={radii.md}
          style={styles.actionBtn}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <>
              {icon}
              <Text style={styles.actionTextPrimary}>{label}</Text>
            </>
          )}
        </SoftGradientSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.actionBtn,
        tone === 'danger'
          ? styles.actionDanger
          : tone === 'accent'
            ? styles.actionAccent
            : styles.actionDefault,
        pressed && styles.pressed,
        loading && styles.disabled,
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
              styles.actionText,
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

export interface ParticipantActionModalProps {
  selected: RoomParticipant | null;
  confirmAction: 'kick' | 'ban' | 'block' | null;
  currentUserId?: string;
  myRole: RoomRole | null;
  approving: boolean;
  rejecting: boolean;
  updatingRole: boolean;
  updatingMute: boolean;
  confirmingAction: boolean;
  onCloseSheet: () => void;
  onViewProfile: (userId: string) => void;
  onSendGift: (userId: string) => void;
  onReportUser: (participant: RoomParticipant) => void;
  onRequestConfirm: (action: 'kick' | 'ban' | 'block') => void;
  onApproveSpeakerRequest: (requestId: string) => void;
  onRejectSpeakerRequest: (requestId: string) => void;
  onPromoteSpeaker: (userId: string) => void;
  onToggleMute: (userId: string, nextMuted: boolean) => void;
  onDemoteListener: (userId: string) => void;
  onToggleModerator: (userId: string, nextRole: 'moderator' | 'speaker') => void;
  onConfirmAction: () => void;
  onCancelConfirm: () => void;
}

export function ParticipantActionModal({
  selected,
  confirmAction,
  currentUserId,
  myRole,
  approving,
  rejecting,
  updatingRole,
  updatingMute,
  confirmingAction,
  onCloseSheet,
  onViewProfile,
  onSendGift,
  onReportUser,
  onRequestConfirm,
  onApproveSpeakerRequest,
  onRejectSpeakerRequest,
  onPromoteSpeaker,
  onToggleMute,
  onDemoteListener,
  onToggleModerator,
  onConfirmAction,
  onCancelConfirm,
}: ParticipantActionModalProps) {
  const canModerate = myRole === 'host' || myRole === 'moderator';
  const showModeration = Boolean(
    selected &&
    canModerate &&
    selected.userId !== currentUserId &&
    selected.role !== 'host' &&
    (myRole === 'host' || selected.role !== 'moderator'),
  );

  return (
    <>
      <Modal
        visible={Boolean(selected) && !confirmAction}
        transparent
        animationType="slide"
        onRequestClose={onCloseSheet}
      >
        <View style={styles.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onCloseSheet} />
          <View style={styles.sheet}>
            <View style={styles.handleBar} />
            {selected ? (
              <>
                <View style={styles.sheetHeader}>
                  <View style={styles.identityRow}>
                    <Image
                      source={getPresetAvatar(selected.avatarId).image}
                      style={styles.sheetAvatar}
                    />
                    <View style={styles.copy}>
                      <Text numberOfLines={1} style={styles.sheetTitle}>
                        {selected.displayName}
                      </Text>
                      <Text numberOfLines={1} style={styles.sheetSub}>
                        @{selected.username} · {selected.role.toUpperCase()}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={onCloseSheet}
                    accessibilityRole="button"
                    accessibilityLabel="Close participant sheet"
                    style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                  >
                    <X size={19} strokeWidth={iconTokens.strokeWidth} color={colors.stage.textPrimary} />
                  </Pressable>
                </View>

                <ScrollView
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.actionsList}
                >
                  <ActionRowBtn
                    label="View Profile"
                    icon={<User size={16} color={colors.brand.accent} />}
                    onPress={() => onViewProfile(selected.userId)}
                  />

                  {selected.userId !== currentUserId ? (
                    <>
                      <ActionRowBtn
                        label="Send Gift"
                        tone="accent"
                        icon={<Gift size={16} color={colors.status.coins} />}
                        onPress={() => onSendGift(selected.userId)}
                      />
                      <ActionRowBtn
                        label="Report User"
                        icon={<Flag size={16} color={colors.stage.textSecondary} />}
                        onPress={() => onReportUser(selected)}
                      />
                      <ActionRowBtn
                        label="Block User"
                        tone="danger"
                        icon={<Ban size={16} color="#FCA5A5" />}
                        onPress={() => onRequestConfirm('block')}
                      />
                    </>
                  ) : null}

                  {showModeration ? (
                    <View style={styles.modGroup}>
                      <Text style={styles.modEyebrow}>MODERATION</Text>

                      {selected.role === 'listener' &&
                        selected.hasPendingSpeakerRequest &&
                        selected.pendingSpeakerRequestId ? (
                        <>
                          <ActionRowBtn
                            label="Approve Speaker Request"
                            tone="primary"
                            loading={approving}
                            icon={<Check size={16} color={colors.brand.onPrimary} />}
                            onPress={() =>
                              onApproveSpeakerRequest(selected.pendingSpeakerRequestId!)
                            }
                          />
                          <ActionRowBtn
                            label="Decline Speaker Request"
                            loading={rejecting}
                            onPress={() =>
                              onRejectSpeakerRequest(selected.pendingSpeakerRequestId!)
                            }
                          />
                        </>
                      ) : selected.role === 'listener' ? (
                        <ActionRowBtn
                          label="Promote to Speaker"
                          tone="primary"
                          loading={updatingRole}
                          icon={<Mic size={16} color={colors.brand.onPrimary} />}
                          onPress={() => onPromoteSpeaker(selected.userId)}
                        />
                      ) : (
                        <>
                          <ActionRowBtn
                            label={selected.isMuted ? 'Unmute Mic' : 'Mute Mic'}
                            loading={updatingMute}
                            icon={
                              selected.isMuted ? (
                                <Mic size={16} color={colors.status.live} />
                              ) : (
                                <MicOff size={16} color={colors.accent.highlight} />
                              )
                            }
                            onPress={() => onToggleMute(selected.userId, !selected.isMuted)}
                          />
                          <ActionRowBtn
                            label="Move to Audience"
                            loading={updatingRole}
                            icon={<UserMinus size={16} color={colors.text.secondary} />}
                            onPress={() => onDemoteListener(selected.userId)}
                          />
                        </>
                      )}

                      {myRole === 'host' ? (
                        <ActionRowBtn
                          label={
                            selected.role === 'moderator' ? 'Remove Moderator' : 'Assign Moderator'
                          }
                          loading={updatingRole}
                          icon={<Shield size={16} color={colors.status.live} />}
                          onPress={() =>
                            onToggleModerator(
                              selected.userId,
                              selected.role === 'moderator' ? 'speaker' : 'moderator',
                            )
                          }
                        />
                      ) : null}

                      <ActionRowBtn
                        label="Kick from Room"
                        tone="danger"
                        onPress={() => onRequestConfirm('kick')}
                      />
                      <ActionRowBtn
                        label="Ban from Room"
                        tone="danger"
                        onPress={() => onRequestConfirm('ban')}
                      />
                    </View>
                  ) : null}
                </ScrollView>
              </>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(confirmAction && selected)}
        transparent
        animationType="fade"
        onRequestClose={onCancelConfirm}
      >
        <View style={styles.confirmOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>
              {confirmAction === 'ban'
                ? `Ban @${selected?.username ?? ''} from room?`
                : confirmAction === 'kick'
                  ? `Kick @${selected?.username ?? ''}?`
                  : `Block @${selected?.username ?? ''}?`}
            </Text>
            <Text style={styles.confirmBody}>
              {confirmAction === 'ban'
                ? 'They will be removed immediately and prevented from rejoining this room.'
                : confirmAction === 'kick'
                  ? 'They will be removed from this room immediately.'
                  : 'They will no longer be able to message you, send friend requests, or discover rooms you host.'}
            </Text>
            <View style={styles.confirmActions}>
              <Pressable
                onPress={onCancelConfirm}
                disabled={confirmingAction}
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={onConfirmAction}
                disabled={confirmingAction}
                style={({ pressed }) => [styles.dangerConfirmBtn, pressed && styles.pressed]}
              >
                {confirmingAction ? (
                  <ActivityIndicator size="small" color={colors.text.primary} />
                ) : (
                  <Text style={styles.confirmText}>
                    {confirmAction === 'ban'
                      ? 'Ban from Room'
                      : confirmAction === 'kick'
                        ? 'Kick User'
                        : 'Block User'}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.stage.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.stage.elevated,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderColor: colors.stage.border,
    paddingHorizontal: spacing[2],
    paddingTop: spacing[1],
    paddingBottom: spacing[4],
    gap: spacing.compact,
    maxHeight: '82%',
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: radii.md,
    backgroundColor: colors.stage.border,
    alignSelf: 'center',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.compact,
  },
  identityRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
  },
  sheetAvatar: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.brand.primary,
    backgroundColor: colors.stage.chip,
  },
  copy: {
    flex: 1,
  },
  sheetTitle: {
    ...typography.h3,
    color: colors.stage.textPrimary,
  },
  sheetSub: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsList: {
    gap: 8,
    paddingBottom: spacing[1],
  },
  modGroup: {
    marginTop: 4,
    paddingTop: spacing.compact,
    borderTopWidth: 1,
    borderTopColor: colors.stage.border,
    gap: 8,
  },
  modEyebrow: {
    ...typography.overline,
    color: colors.stage.textMuted,
  },
  actionBtn: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing[2],
  },
  actionDefault: {
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
  },
  actionAccent: {
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.36)',
  },
  actionDanger: {
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.42)',
  },
  actionText: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  actionTextPrimary: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: colors.stage.overlay,
    justifyContent: 'center',
    padding: spacing[3],
  },
  confirmCard: {
    backgroundColor: colors.stage.elevated,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.xl,
    padding: spacing[3],
    gap: spacing.compact,
  },
  confirmTitle: {
    ...typography.h3,
    color: colors.stage.textPrimary,
  },
  confirmBody: {
    ...typography.body,
    color: colors.stage.textSecondary,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: spacing.compact,
    marginTop: 6,
  },
  cancelBtn: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    ...typography.label,
    color: colors.stage.textPrimary,
  },
  dangerConfirmBtn: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.status.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.brand.onPrimary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabled: {
    opacity: 0.5,
  },
});
