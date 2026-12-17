import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Flag, ShieldBan, User, X } from 'lucide-react-native';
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
import type { RoomChatMessage } from '@/types/api';

export function RoomMessageActionSheet({
  message,
  blocking,
  onClose,
  onViewProfile,
  onReportMessage,
  onBlockSender,
}: {
  message: RoomChatMessage | null;
  blocking: boolean;
  onClose: () => void;
  onViewProfile: (userId: string) => void;
  onReportMessage: (message: RoomChatMessage) => void;
  onBlockSender: (message: RoomChatMessage) => void;
}) {
  return (
    <Modal visible={Boolean(message)} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text numberOfLines={1} style={styles.title}>
                {message?.sender.displayName ?? 'Message Actions'}
              </Text>
              {message ? (
                <Text numberOfLines={2} style={styles.preview}>
                  &ldquo;{message.body}&rdquo;
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close message actions"
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <X size={18} strokeWidth={iconTokens.strokeWidth} color={colors.text.secondary} />
            </Pressable>
          </View>

          {message ? (
            <View style={styles.actions}>
              <Pressable
                onPress={() => onViewProfile(message.sender.id)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
              >
                <View style={styles.iconOrb}>
                  <User size={18} color={colors.accent.primaryText} />
                </View>
                <View style={styles.actionCopy}>
                  <Text style={styles.actionTitle}>View Profile</Text>
                  <Text style={styles.actionDesc}>Open @{message.sender.username}</Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => onReportMessage(message)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.actionRow, pressed && styles.pressed]}
              >
                <View style={[styles.iconOrb, styles.warnOrb]}>
                  <Flag size={18} color={colors.accent.highlight} />
                </View>
                <View style={styles.actionCopy}>
                  <Text style={styles.actionTitle}>Report Message</Text>
                  <Text style={styles.actionDesc}>Send this message to safety moderators</Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => onBlockSender(message)}
                disabled={blocking}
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
                    {blocking ? 'Blocking...' : `Block @${message.sender.username}`}
                  </Text>
                  <Text style={styles.actionDesc}>
                    Hide all messages and prevent direct messages from this user
                  </Text>
                </View>
              </Pressable>
            </View>
          ) : null}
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
    gap: 2,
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
    backgroundColor: 'rgba(255, 79, 109, 0.16)',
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
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
