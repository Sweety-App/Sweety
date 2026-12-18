import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AlertCircle, ArrowUp, ShieldBan } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import { DM_MESSAGE_MAX_LENGTH } from '@/types/api';

export function DmThreadComposer({
  draft,
  canSend,
  isBlocked,
  sending,
  errorText,
  onChangeDraft,
  onSend,
}: {
  draft: string;
  canSend: boolean;
  isBlocked: boolean;
  sending: boolean;
  errorText: string | null;
  onChangeDraft: (value: string) => void;
  onSend: () => void;
}) {
  const insets = useSafeAreaInsets();
  const trimmedLen = draft.trim().length;
  const isDisabled = !canSend || isBlocked || sending;

  return (
    <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, spacing.compact) }]}>
      {isBlocked ? (
        <View style={styles.blockedBanner}>
          <ShieldBan size={15} color={colors.status.danger} />
          <Text style={styles.blockedBannerText}>
            Messaging is blocked between you and this user.
          </Text>
        </View>
      ) : null}

      {errorText && !isBlocked ? (
        <View style={styles.errorRow}>
          <AlertCircle size={14} strokeWidth={iconTokens.strokeWidth} color={colors.status.danger} />
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : null}

      <View style={styles.composerRow}>
        <View style={styles.inputShell}>
          <TextInput
            value={draft}
            onChangeText={onChangeDraft}
            editable={!isBlocked}
            placeholder={isBlocked ? 'Messaging disabled while blocked' : 'Write a direct message...'}
            placeholderTextColor={colors.text.muted}
            multiline
            maxLength={DM_MESSAGE_MAX_LENGTH}
            style={styles.input}
            accessibilityLabel="Direct message input"
          />
          {trimmedLen > DM_MESSAGE_MAX_LENGTH - 150 ? (
            <Text style={[styles.counter, tabularNums]}>
              {trimmedLen}/{DM_MESSAGE_MAX_LENGTH}
            </Text>
          ) : null}
        </View>

        <Pressable
          onPress={onSend}
          disabled={isDisabled}
          accessibilityRole="button"
          accessibilityLabel="Send direct message"
          style={({ pressed }) => [
            pressed && !isDisabled && styles.pressed,
            isDisabled && styles.disabled,
          ]}
        >
          <SoftGradientSurface
            colors={
              isDisabled
                ? [colors.bg.elevated, colors.bg.elevated]
                : gradients.heroBerry.colors
            }
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.md}
            style={styles.sendBtn}
          >
            {sending ? (
              <ActivityIndicator size="small" color={colors.brand.onPrimary} />
            ) : (
              <ArrowUp
                size={20}
                strokeWidth={2.4}
                color={isDisabled ? colors.text.muted : colors.brand.onPrimary}
              />
            )}
          </SoftGradientSurface>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    gap: 8,
  },
  blockedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
  },
  blockedBannerText: {
    ...typography.caption,
    color: colors.status.danger,
    flex: 1,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.md,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
  },
  errorText: {
    ...typography.caption,
    color: colors.status.danger,
    flex: 1,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.compact,
  },
  inputShell: {
    flex: 1,
    minHeight: 46,
    maxHeight: 120,
    borderRadius: radii.xl,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  input: {
    ...typography.body,
    color: colors.text.primary,
    padding: 0,
    maxHeight: 96,
  },
  counter: {
    ...typography.micro,
    color: colors.text.muted,
    alignSelf: 'flex-end',
    marginTop: 2,
  },
  sendBtn: {
    width: 46,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
  disabled: {
    opacity: 0.6,
  },
});
