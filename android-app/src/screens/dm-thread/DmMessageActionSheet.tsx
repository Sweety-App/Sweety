import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Flag, ShieldBan, ShieldCheck, User, X } from 'lucide-react-native';
import {
  colors,
  fontWeights,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import type { DmMessage, UserSummary } from '@/types/api';

export function DmMessageActionSheet({
  visible,
  peer,
  targetMessage,
  isBlocked,
  confirmingBlock,
  blocking,
  onClose,
  onViewProfile,
  onReportMessage,
  onReportUser,
  onRequestBlockConfirm,
  onConfirmBlock,
  onCancelBlockConfirm,
  onManageBlocks,
}: {
  visible: boolean;
  peer?: UserSummary;
  targetMessage: DmMessage | null;
  isBlocked: boolean;
  confirmingBlock: boolean;
  blocking: boolean;
  onClose: () => void;
  onViewProfile: () => void;
  onReportMessage: (msg: DmMessage) => void;
  onReportUser: () => void;
  onRequestBlockConfirm: () => void;
  onConfirmBlock: () => void;
  onCancelBlockConfirm: () => void;
  onManageBlocks: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text numberOfLines={1} style={styles.title}>
                {confirmingBlock
                  ? `Block @${peer?.username ?? 'user'}?`
                  : targetMessage
                    ? 'Message Options'
                    : (peer?.displayName ?? 'Conversation Options')}
              </Text>
              {targetMessage && !confirmingBlock ? (
                <Text numberOfLines={2} style={styles.preview}>
                  &ldquo;{targetMessage.body}&rdquo;
                </Text>
              ) : confirmingBlock ? (
                <Text style={styles.preview}>
                  Blocked users cannot send you direct messages, join your private threads, or see your online status.
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close options"
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <X size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
            </Pressable>
          </View>

          {confirmingBlock ? (
            <View style={styles.confirmRow}>
              <Pressable
                onPress={onCancelBlockConfirm}
                disabled={blocking}
                accessibilityRole="button"
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={onConfirmBlock}
                disabled={blocking}
                accessibilityRole="button"
                style={({ pressed }) => [styles.dangerConfirmBtn, pressed && styles.pressed]}
              >
                <Text style={styles.dangerConfirmText}>
                  {blocking ? 'Blocking...' : 'Confirm Block'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.actions}>
              {peer ? (
                <Pressable
                  onPress={onViewProfile}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
                >
                  <View style={styles.iconOrb}>
                    <User size={18} color={colors.accent.primaryText} />
                  </View>
                  <View style={styles.actionCopy}>
                    <Text style={styles.actionTitle}>View Profile</Text>
                    <Text style={styles.actionDesc}>Open @{peer.username}</Text>
                  </View>
                </Pressable>
              ) : null}

              {targetMessage ? (
                <Pressable
                  onPress={() => onReportMessage(targetMessage)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
                >
                  <View style={[styles.iconOrb, styles.warnOrb]}>
                    <Flag size={18} color={colors.accent.highlight} />
                  </View>
                  <View style={styles.actionCopy}>
                    <Text style={styles.actionTitle}>Report Message</Text>
                    <Text style={styles.actionDesc}>Submit this direct message for moderation</Text>
                  </View>
                </Pressable>
              ) : peer ? (
                <Pressable
                  onPress={onReportUser}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
                >
                  <View style={[styles.iconOrb, styles.warnOrb]}>
                    <Flag size={18} color={colors.accent.highlight} />
                  </View>
                  <View style={styles.actionCopy}>
                    <Text style={styles.actionTitle}>Report User</Text>
                    <Text style={styles.actionDesc}>Report harassment, spam, or abuse</Text>
                  </View>
                </Pressable>
              ) : null}

              {isBlocked ? (
                <Pressable
                  onPress={onManageBlocks}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
                >
                  <View style={styles.iconOrb}>
                    <ShieldCheck size={18} color={colors.status.live} />
                  </View>
                  <View style={styles.actionCopy}>
                    <Text style={styles.actionTitle}>Manage Blocked Users</Text>
                    <Text style={styles.actionDesc}>Review or unblock users in Settings</Text>
                  </View>
                </Pressable>
              ) : peer ? (
                <Pressable
                  onPress={onRequestBlockConfirm}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.actionRow,
                    styles.dangerRow,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[styles.iconOrb, styles.dangerOrb]}>
                    <ShieldBan size={18} color={colors.status.danger} />
                  </View>
                  <View style={styles.actionCopy}>
                    <Text style={[styles.actionTitle, { color: colors.status.danger }]}>
                      Block @{peer.username}
                    </Text>
                    <Text style={styles.actionDesc}>Stop direct messages immediately</Text>
                  </View>
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 3, 12, 0.78)',
    justifyContent: 'flex-end',
    padding: layoutTokens.mobile.screenGutter,
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[2],
    gap: spacing.compact,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.compact,
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  headerCopy: {
    flex: 1,
    gap: 4,
  },
  title: {
    ...typography.h3,
    color: colors.text.primary,
  },
  preview: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    gap: 8,
  },
  actionRow: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    padding: spacing.compact,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  dangerRow: {
    backgroundColor: colors.status.dangerSubtle,
    borderColor: colors.status.dangerBorder,
  },
  iconOrb: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    backgroundColor: colors.accent.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  warnOrb: {
    backgroundColor: colors.accent.highlightSubtle,
  },
  dangerOrb: {
    backgroundColor: 'rgba(255, 77, 109, 0.16)',
  },
  actionCopy: {
    flex: 1,
    gap: 2,
  },
  actionTitle: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  actionDesc: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  confirmRow: {
    flexDirection: 'row',
    gap: spacing.compact,
    paddingTop: spacing[1],
  },
  cancelBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.secondary,
  },
  dangerConfirmBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: colors.status.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerConfirmText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
