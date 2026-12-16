import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  type ViewStyle,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AlertCircle, Check, ChevronLeft, MicOff, Search, User, X } from 'lucide-react-native';
import {
  buttonTokens,
  colors,
  fontWeights,
  iconTokens,
  inputTokens,
  layoutTokens,
  radii,
  shadows,
  spacing,
  typography,
} from '@/constants/theme';
import { type AvatarId, PRESET_AVATARS, getPresetAvatar } from '@/constants/avatars';
import { type RoomRole } from '@/types/api';

export function ScreenShell({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return (
    <SafeAreaView style={[styles.screenShell, style]} edges={['top', 'left', 'right']}>
      {children}
    </SafeAreaView>
  );
}

export function ScreenHeader({
  title,
  showBack = true,
  fallbackRoute = '/(tabs)/discover',
  onBack,
  leading,
  right,
  subtitle,
}: {
  title: string;
  showBack?: boolean;
  fallbackRoute?: Href;
  onBack?: () => void;
  leading?: React.ReactNode;
  right?: React.ReactNode;
  subtitle?: string;
}) {
  const router = useRouter();

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(fallbackRoute);
    }
  };

  return (
    <View style={styles.header}>
      <View style={styles.headerLeft}>
        {showBack ? (
          <Pressable
            onPress={handleBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={({ pressed }) => [styles.iconHitTarget, pressed && styles.pressedSubtle]}
          >
            <ChevronLeft
              size={iconTokens.sizes.lg}
              strokeWidth={iconTokens.strokeWidth}
              color={colors.text.primary}
            />
          </Pressable>
        ) : null}
        {leading}
        <View style={styles.headerTitleWrap}>
          <Text numberOfLines={1} style={styles.headerTitle}>
            {title}
          </Text>
          {subtitle ? (
            <Text numberOfLines={1} style={styles.headerSubtitle}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

export type ButtonVariant = keyof typeof buttonTokens.variants;
export type ButtonSize = keyof typeof buttonTokens.sizes;

export function AppButton({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  icon,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
  accessibilityLabel?: string;
}) {
  const palette = buttonTokens.variants[variant];
  const sizing = buttonTokens.sizes[size];
  const isBlocked = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isBlocked}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isBlocked, busy: loading }}
      style={({ pressed }) => [
        styles.buttonBase,
        {
          height: sizing.height,
          paddingHorizontal: sizing.paddingHorizontal,
          borderRadius: size === 'sm' ? radii.sm : radii.md,
          backgroundColor: pressed && !isBlocked ? palette.bgPressed : palette.bg,
          borderColor: palette.border,
          borderWidth: palette.border === 'transparent' ? 0 : 1,
          opacity: isBlocked ? 0.48 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={
            variant === 'secondary' || variant === 'subtle' || variant === 'ghost'
              ? colors.accent.primary
              : colors.text.inverse
          }
        />
      ) : (
        <View style={styles.buttonContent}>
          {icon}
          <Text
            numberOfLines={1}
            style={[
              styles.buttonText,
              {
                fontSize: sizing.fontSize,
                color: palette.text,
              },
            ]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function AppInput({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  helperText,
  maxLength,
  multiline = false,
  isSearch = false,
  onClear,
  style,
  ...rest
}: Omit<TextInputProps, 'style'> & {
  label?: string;
  error?: string | null;
  helperText?: string;
  isSearch?: boolean;
  onClear?: () => void;
  style?: ViewStyle;
}) {
  const [focused, setFocused] = useState(false);

  const borderColor = error
    ? inputTokens.errorBorderColor
    : focused
      ? inputTokens.focusBorderColor
      : inputTokens.borderColor;

  return (
    <View style={[styles.inputGroup, style]}>
      {label ? <Text style={styles.inputLabel}>{label}</Text> : null}
      <View
        style={[
          styles.inputContainer,
          {
            minHeight: multiline ? inputTokens.textareaMinHeight : inputTokens.heightMd,
            backgroundColor:
              rest.editable === false
                ? colors.bg.subtle
                : isSearch
                  ? inputTokens.searchBg
                  : inputTokens.bg,
            borderColor: isSearch && !focused && !error ? colors.border.subtle : borderColor,
            borderWidth: focused || error ? inputTokens.focusBorderWidth : inputTokens.borderWidth,
            alignItems: multiline ? 'flex-start' : 'center',
            paddingVertical: multiline ? spacing[1] : 0,
          },
        ]}
      >
        {isSearch ? (
          <Search
            size={iconTokens.sizes.md}
            strokeWidth={iconTokens.strokeWidth}
            color={colors.text.muted}
            style={styles.searchLeadingIcon}
          />
        ) : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.text.muted}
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
          style={[styles.inputField, multiline && styles.inputMultiline]}
          {...rest}
        />
        {isSearch && value && value.length > 0 && onClear ? (
          <Pressable
            onPress={onClear}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            style={styles.clearButton}
          >
            <X
              size={iconTokens.sizes.sm}
              strokeWidth={iconTokens.strokeWidth}
              color={colors.text.muted}
            />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.inputFooter}>
        {error ? (
          <Text style={styles.inputError}>{error}</Text>
        ) : helperText ? (
          <Text style={styles.inputHelper}>{helperText}</Text>
        ) : (
          <View />
        )}
        {maxLength ? (
          <Text style={styles.charCounter}>
            {(value ?? '').length}/{maxLength}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function Avatar({
  name,
  avatarId,
  size = 44,
  isSpeaking = false,
  isMuted = false,
}: {
  name: string;
  avatarId?: string | null;
  size?: number;
  isSpeaking?: boolean;
  isMuted?: boolean;
}) {
  const preset = getPresetAvatar(avatarId);

  return (
    <View
      style={[
        styles.avatarOuter,
        {
          width: size + (isSpeaking ? 6 : 0),
          height: size + (isSpeaking ? 6 : 0),
          borderRadius: radii.full,
          borderWidth: isSpeaking ? 2 : 0,
          borderColor: isSpeaking ? colors.status.live : 'transparent',
        },
      ]}
    >
      <View
        style={[
          styles.avatarCircle,
          {
            width: size,
            height: size,
            borderRadius: radii.full,
            backgroundColor: colors.bg.subtle,
            overflow: 'hidden',
          },
        ]}
      >
        <Image
          source={preset.image}
          resizeMode="cover"
          accessibilityLabel={`${name} avatar`}
          style={{ width: size, height: size, borderRadius: radii.full }}
        />
      </View>
      {isMuted ? (
        <View style={styles.mutedBadge}>
          <MicOff size={10} strokeWidth={2} color={colors.text.inverse} />
        </View>
      ) : null}
    </View>
  );
}

export function AvatarSelector({
  value,
  onChange,
  previewName = 'Your profile',
  requiredHint = 'Select one of the five avatars below',
}: {
  value: AvatarId | null;
  onChange: (avatarId: AvatarId) => void;
  previewName?: string;
  requiredHint?: string;
}) {
  const selectedPreset = value ? getPresetAvatar(value) : null;

  return (
    <View style={styles.avatarSelectorCard}>
      <View style={styles.avatarPreviewWrap}>
        {selectedPreset ? (
          <View style={styles.avatarPreviewRing}>
            <Image
              source={selectedPreset.image}
              resizeMode="cover"
              accessibilityLabel={`${previewName} selected ${selectedPreset.label}`}
              style={styles.avatarPreviewImg}
            />
          </View>
        ) : (
          <View style={styles.avatarPreviewPlaceholder}>
            <User size={28} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
          </View>
        )}
        <Text style={styles.avatarPreviewTitle}>
          {selectedPreset ? `${selectedPreset.label} selected` : 'Choose your avatar'}
        </Text>
        <Text style={styles.avatarPreviewSubtitle}>
          {selectedPreset ? 'Tap any portrait below to switch' : requiredHint}
        </Text>
      </View>

      <View style={styles.avatarOptionRow} accessibilityRole="radiogroup">
        {PRESET_AVATARS.map((item) => {
          const selected = item.id === value;
          return (
            <Pressable
              key={item.id}
              onPress={() => onChange(item.id)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`Select ${item.label}`}
              style={({ pressed }) => [
                styles.avatarOptionTile,
                selected && styles.avatarOptionTileSelected,
                pressed && !selected && styles.pressedSubtle,
              ]}
            >
              <Image
                source={item.image}
                resizeMode="cover"
                style={styles.avatarOptionImage}
                accessibilityIgnoresInvertColors
              />
              {selected ? (
                <View style={styles.avatarCheckBadge}>
                  <Check size={12} strokeWidth={2.5} color={colors.text.inverse} />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function RoleBadge({ role }: { role: RoomRole }) {
  if (role === 'listener') return null;
  const label = role === 'host' ? 'HOST' : role === 'moderator' ? 'MOD' : 'SPEAKER';
  const isHost = role === 'host';
  return (
    <View
      style={[
        styles.roleBadge,
        {
          backgroundColor: isHost ? colors.accent.subtle : colors.bg.subtle,
          borderColor: isHost ? colors.accent.border : colors.border.subtle,
        },
      ]}
    >
      <Text
        style={[
          styles.roleBadgeText,
          { color: isHost ? colors.accent.primary : colors.text.secondary },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

export function LoadingState({ rows = 4 }: { rows?: number }) {
  return (
    <View style={styles.loadingWrap}>
      {Array.from({ length: rows }).map((_, idx) => (
        <View key={idx} style={styles.skeletonCard}>
          <View style={styles.skeletonTitle} />
          <View style={styles.skeletonSub} />
        </View>
      ))}
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.emptyWrap}>
      <View style={styles.emptyIconCircle}>{icon}</View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {actionLabel && onAction ? (
        <AppButton label={actionLabel} onPress={onAction} variant="secondary" size="md" />
      ) : null}
    </View>
  );
}

export function ErrorState({
  title = 'Unable to load',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <View style={styles.errorCard}>
      <View style={styles.errorHeader}>
        <AlertCircle
          size={iconTokens.sizes.md}
          strokeWidth={iconTokens.strokeWidth}
          color={colors.status.danger}
        />
        <Text style={styles.errorTitle}>{title}</Text>
      </View>
      <Text style={styles.errorBody}>{message}</Text>
      {onRetry ? (
        <AppButton label="Try Again" onPress={onRetry} variant="secondary" size="sm" />
      ) : null}
    </View>
  );
}

export function StatusBanner({
  tone,
  message,
}: {
  tone: 'warning' | 'danger' | 'info' | 'live';
  message: string;
}) {
  const map = {
    warning: {
      bg: colors.status.warningSubtle,
      border: colors.status.warningBorder,
      text: colors.status.warning,
    },
    danger: {
      bg: colors.status.dangerSubtle,
      border: colors.status.dangerBorder,
      text: colors.status.danger,
    },
    info: {
      bg: colors.status.infoSubtle,
      border: colors.status.infoBorder,
      text: colors.status.info,
    },
    live: {
      bg: colors.status.liveSubtle,
      border: colors.status.liveBorder,
      text: colors.status.live,
    },
  }[tone];

  return (
    <View style={[styles.banner, { backgroundColor: map.bg, borderColor: map.border }]}>
      <Text style={[styles.bannerText, { color: map.text }]}>{message}</Text>
    </View>
  );
}

export function ConfirmDialog({
  visible,
  title,
  body,
  confirmLabel,
  confirmVariant = 'destructive',
  loading = false,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  confirmVariant?: 'destructive' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{title}</Text>
          <Text style={styles.modalBody}>{body}</Text>
          <View style={styles.modalActions}>
            <AppButton
              label="Cancel"
              variant="secondary"
              size="md"
              disabled={loading}
              onPress={onCancel}
              style={styles.modalActionBtn}
            />
            <AppButton
              label={confirmLabel}
              variant={confirmVariant}
              size="md"
              loading={loading}
              onPress={onConfirm}
              style={styles.modalActionBtn}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screenShell: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
  },
  header: {
    height: layoutTokens.mobile.topBarHeight,
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  iconHitTarget: {
    width: iconTokens.touchTarget.mobileMin,
    height: iconTokens.touchTarget.mobileMin,
    marginLeft: -spacing.compact,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  pressedSubtle: {
    backgroundColor: colors.bg.subtle,
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: typography.h2.fontSize,
    lineHeight: typography.h2.lineHeight,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  headerSubtitle: {
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    color: colors.text.muted,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  buttonBase: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[1],
  },
  buttonText: {
    fontWeight: fontWeights.medium,
  },
  inputGroup: {
    gap: spacing.xs,
  },
  inputLabel: {
    fontSize: typography.label.fontSize,
    lineHeight: typography.label.lineHeight,
    fontWeight: fontWeights.medium,
    color: colors.text.primary,
  },
  inputContainer: {
    flexDirection: 'row',
    borderRadius: inputTokens.borderRadius,
    paddingHorizontal: inputTokens.paddingHorizontal,
  },
  searchLeadingIcon: {
    marginRight: spacing[1],
  },
  inputField: {
    flex: 1,
    fontSize: typography.body.fontSize,
    color: colors.text.primary,
    paddingVertical: spacing[1],
  },
  inputMultiline: {
    minHeight: inputTokens.textareaMinHeight - spacing[2],
  },
  clearButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 16,
  },
  inputError: {
    flex: 1,
    fontSize: typography.caption.fontSize,
    color: colors.status.danger,
  },
  inputHelper: {
    flex: 1,
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
  },
  charCounter: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    fontVariant: ['tabular-nums'],
  },
  avatarOuter: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  avatarCircle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: radii.full,
    backgroundColor: colors.status.danger,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.bg.surface,
  },
  roleBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.sm,
    borderWidth: 1,
  },
  roleBadgeText: {
    fontSize: 10,
    fontWeight: fontWeights.semibold,
    letterSpacing: 0.4,
  },
  loadingWrap: {
    padding: spacing[2],
    gap: spacing.compact,
  },
  skeletonCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[1],
  },
  skeletonTitle: {
    height: 16,
    width: '62%',
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.sm,
  },
  skeletonSub: {
    height: 12,
    width: '38%',
    backgroundColor: colors.bg.subtle,
    borderRadius: radii.sm,
  },
  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[4],
    paddingHorizontal: spacing[3],
    gap: spacing.compact,
  },
  emptyIconCircle: {
    width: spacing[6],
    height: spacing[6],
    borderRadius: radii.full,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: typography.h3.fontSize,
    lineHeight: typography.h3.lineHeight,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  errorCard: {
    margin: spacing[2],
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing.compact,
    alignItems: 'flex-start',
  },
  errorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  errorTitle: {
    fontSize: typography.h3.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.status.danger,
  },
  errorBody: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.primary,
  },
  banner: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: spacing[1],
  },
  bannerText: {
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    fontWeight: fontWeights.medium,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[3],
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.bg.elevated,
    borderRadius: radii.lg,
    padding: spacing[3],
    gap: spacing[2],
    borderWidth: 1,
    borderColor: colors.border.subtle,
    ...shadows.md,
  },
  modalTitle: {
    fontSize: typography.h3.fontSize,
    lineHeight: typography.h3.lineHeight,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },
  modalBody: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.compact,
    marginTop: spacing[1],
  },
  modalActionBtn: {
    flex: 1,
  },
  avatarSelectorCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[2],
  },
  avatarPreviewWrap: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  avatarPreviewRing: {
    width: 82,
    height: 82,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.accent.primary,
    padding: 3,
    backgroundColor: colors.accent.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarPreviewImg: {
    width: 72,
    height: 72,
    borderRadius: radii.full,
  },
  avatarPreviewPlaceholder: {
    width: 78,
    height: 78,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.border.strong,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarPreviewTitle: {
    fontSize: typography.label.fontSize,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
    marginTop: spacing.xs,
  },
  avatarPreviewSubtitle: {
    fontSize: typography.caption.fontSize,
    color: colors.text.muted,
    textAlign: 'center',
  },
  avatarOptionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing[1],
  },
  avatarOptionTile: {
    position: 'relative',
    width: 56,
    height: 56,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.subtle,
    padding: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarOptionTileSelected: {
    borderColor: colors.accent.primary,
    backgroundColor: colors.accent.subtle,
  },
  avatarOptionImage: {
    width: '100%',
    height: '100%',
    borderRadius: radii.full,
  },
  avatarCheckBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: colors.accent.primary,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
