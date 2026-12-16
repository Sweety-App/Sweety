import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AlertCircle, ArrowUp } from 'lucide-react-native';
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

export function RoomChatComposer({
  draft,
  canSend,
  sending,
  errorText,
  onChangeDraft,
  onSend,
}: {
  draft: string;
  canSend: boolean;
  sending: boolean;
  errorText: string | null;
  onChangeDraft: (value: string) => void;
  onSend: () => void;
}) {
  const insets = useSafeAreaInsets();
  const trimmedLen = draft.trim().length;
  const isDisabled = !canSend || sending;

  return (
    <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, spacing.compact) }]}>
      {errorText ? (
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
            placeholder="Write a message to the room..."
            placeholderTextColor={colors.text.muted}
            multiline
            maxLength={500}
            style={styles.input}
            accessibilityLabel="Room chat message input"
          />
          {trimmedLen > 380 ? (
            <Text style={[styles.counter, tabularNums]}>{trimmedLen}/500</Text>
          ) : null}
        </View>

        <Pressable
          onPress={onSend}
          disabled={isDisabled}
          accessibilityRole="button"
          accessibilityLabel="Send room message"
          style={({ pressed }) => [
            pressed && !isDisabled && styles.pressed,
            isDisabled && styles.disabled,
          ]}
        >
          <SoftGradientSurface
            colors={
              isDisabled
                ? [colors.bg.elevated, colors.bg.elevated]
                : gradients.brandPulse.colors
            }
            start={gradients.brandPulse.start}
            end={gradients.brandPulse.end}
            borderRadius={radii.full}
            style={styles.sendBtn}
          >
            {sending ? (
              <ActivityIndicator size="small" color={colors.text.primary} />
            ) : (
              <ArrowUp
                size={20}
                strokeWidth={2.4}
                color={isDisabled ? colors.text.muted : colors.text.primary}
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
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.glass,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
    gap: 8,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 7,
  },
  errorText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing[1],
  },
  inputShell: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    maxHeight: 112,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: radii.xl,
    paddingHorizontal: spacing[2],
    paddingVertical: 8,
    justifyContent: 'center',
  },
  input: {
    ...typography.body,
    color: colors.text.primary,
    paddingVertical: 2,
  },
  counter: {
    ...typography.micro,
    color: colors.text.muted,
    alignSelf: 'flex-end',
    marginTop: 2,
  },
  sendBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: motion.pressFeedback.scale }],
  },
  disabled: {
    opacity: 0.55,
  },
});
