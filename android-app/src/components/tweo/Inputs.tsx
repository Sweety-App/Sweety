import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Search, X } from 'lucide-react-native';
import {
  brandColors,
  colors,
  iconTokens,
  layoutTokens,
  radii,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';

export interface InputFieldProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  error?: string | null;
  helperText?: string;
  leadingIcon?: React.ReactNode;
  trailingAction?: React.ReactNode;
  tone?: 'light' | 'stage';
  style?: StyleProp<ViewStyle>;
}

/**
 * Tactile rounded text input matching Tweo subtle light (#F3ECEF) and dark stage (#2E1A29) surfaces.
 */
export function InputField({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  helperText,
  leadingIcon,
  trailingAction,
  tone = 'light',
  maxLength,
  multiline = false,
  style,
  ...rest
}: InputFieldProps) {
  const [focused, setFocused] = useState(false);
  const isStage = tone === 'stage';

  const bg = isStage ? stageColors.chip : rest.editable === false ? colors.bg.elevated : colors.bg.subtle;
  const textColor = isStage ? stageColors.textPrimary : colors.text.primary;
  const placeholderColor = isStage ? stageColors.textMuted : colors.text.muted;
  const borderColor = error
    ? colors.status.danger
    : focused
      ? brandColors.primary
      : isStage
        ? stageColors.border
        : colors.border.subtle;

  return (
    <View style={[styles.group, style]}>
      {label ? (
        <Text style={[styles.label, isStage && { color: stageColors.textSecondary }]}>{label}</Text>
      ) : null}

      <View
        style={[
          styles.box,
          {
            minHeight: multiline ? 96 : layoutTokens.mobile.minTouchTarget,
            backgroundColor: bg,
            borderColor,
            borderWidth: focused || error ? 1.5 : 1,
            alignItems: multiline ? 'flex-start' : 'center',
            paddingVertical: multiline ? spacing[1] : 0,
          },
        ]}
      >
        {leadingIcon ? <View style={styles.leadingWrap}>{leadingIcon}</View> : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={placeholderColor}
          maxLength={maxLength}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          style={[styles.input, { color: textColor }, multiline && styles.inputMultiline]}
          {...rest}
        />
        {trailingAction ? <View style={styles.trailingWrap}>{trailingAction}</View> : null}
      </View>

      {error || helperText || maxLength ? (
        <View style={styles.footer}>
          {error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : helperText ? (
            <Text style={[styles.helperText, isStage && { color: stageColors.textMuted }]}>
              {helperText}
            </Text>
          ) : (
            <View />
          )}
          {maxLength ? (
            <Text style={[styles.counter, tabularNums, isStage && { color: stageColors.textMuted }]}>
              {(value ?? '').length}/{maxLength}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export interface SearchBarProps extends Omit<TextInputProps, 'style'> {
  value: string;
  onChangeText: (text: string) => void;
  onClear?: () => void;
  tone?: 'light' | 'stage';
  style?: StyleProp<ViewStyle>;
}

/**
 * Rounded search input bar with 48dp touch clear target.
 */
export function SearchBar({
  value,
  onChangeText,
  onClear,
  placeholder = 'Search rooms or friends...',
  tone = 'light',
  style,
  ...rest
}: SearchBarProps) {
  const [focused, setFocused] = useState(false);
  const isStage = tone === 'stage';

  return (
    <View
      style={[
        styles.searchBar,
        {
          backgroundColor: isStage ? stageColors.chip : colors.bg.surface,
          borderColor: focused
            ? brandColors.primary
            : isStage
              ? stageColors.border
              : colors.border.subtle,
        },
        style,
      ]}
    >
      <Search
        size={iconTokens.sizes.sm}
        strokeWidth={iconTokens.strokeWidth}
        color={focused ? brandColors.primary : isStage ? stageColors.textMuted : colors.text.muted}
      />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={isStage ? stageColors.textMuted : colors.text.muted}
        returnKeyType="search"
        onFocus={(e) => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          rest.onBlur?.(e);
        }}
        style={[
          styles.searchInput,
          { color: isStage ? stageColors.textPrimary : colors.text.primary },
        ]}
        {...rest}
      />
      {value.length > 0 && onClear ? (
        <Pressable
          onPress={onClear}
          accessibilityRole="button"
          accessibilityLabel="Clear search query"
          style={styles.clearBtn}
        >
          <X
            size={iconTokens.sizes.sm}
            strokeWidth={iconTokens.strokeWidth}
            color={isStage ? stageColors.textSecondary : colors.text.secondary}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: 6,
  },
  label: {
    ...typography.label,
    color: colors.text.primary,
  },
  box: {
    flexDirection: 'row',
    borderRadius: radii.sm,
    paddingHorizontal: spacing.compact,
  },
  leadingWrap: {
    marginRight: spacing[1],
  },
  trailingWrap: {
    marginLeft: spacing.xs,
  },
  input: {
    flex: 1,
    ...typography.body,
    paddingVertical: spacing[1],
  },
  inputMultiline: {
    minHeight: 80,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  errorText: {
    flex: 1,
    ...typography.caption,
    color: colors.status.danger,
  },
  helperText: {
    flex: 1,
    ...typography.caption,
    color: colors.text.muted,
  },
  counter: {
    ...typography.caption,
    color: colors.text.muted,
  },
  searchBar: {
    minHeight: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    borderWidth: 1,
    paddingLeft: spacing[2],
    paddingRight: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  searchInput: {
    flex: 1,
    ...typography.bodyLg,
    paddingVertical: spacing[1],
  },
  clearBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
});
