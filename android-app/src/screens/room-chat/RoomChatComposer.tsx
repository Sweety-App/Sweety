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
          <AlertCircle size={14} strokeWidth={iconTokens.strokeWidth} color="#FCA5A5" />
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : null}

      <View style={styles.composerRow}>
        <View style={styles.inputShell}>
          <TextInput
            value={draft}
            onChangeText={onChangeDraft}
            placeholder="Write a message to the room..."
            placeholderTextColor={colors.stage.textMuted}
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
                ? [colors.stage.chip, colors.stage.chip]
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
                color={isDisabled ? colors.stage.textMuted : colors.brand.onPrimary}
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
    backgroundColor: colors.stage.elevated,
    borderTopWidth: 1,
    borderTopColor: colors.stage.border,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing.compact,
    gap: 8,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 7,
  },
  errorText: {
    flex: 1,
    ...typography.caption,
    color: '#FCA5A5',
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
    backgroundColor: colors.stage.chip,
    borderWidth: 1,
    borderColor: colors.stage.border,
    borderRadius: radii.xl,
    paddingHorizontal: spacing[2],
    paddingVertical: 8,
    justifyContent: 'center',
  },
  input: {
    ...typography.body,
    color: colors.stage.textPrimary,
    paddingVertical: 2,
  },
  counter: {
    ...typography.micro,
    color: colors.stage.textMuted,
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
