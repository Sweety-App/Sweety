import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AlertCircle, AlertTriangle, Inbox, RefreshCw, WifiOff, X } from 'lucide-react-native';
import {
  brandColors,
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  shadows,
  spacing,
  stageColors,
  typography,
} from '@/theme';
import { PrimaryButton, SecondaryButton } from './Buttons';

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  tone?: 'light' | 'stage';
  children: React.ReactNode;
}

/**
 * Rounded 28dp modal bottom sheet supporting both Light Mode and Dark Voice Stage overlays.
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  tone = 'light',
  children,
}: BottomSheetProps) {
  const isStage = tone === 'stage';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.overlay, isStage && { backgroundColor: stageColors.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Dismiss sheet" />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: isStage ? stageColors.elevated : colors.bg.surface,
              borderColor: isStage ? stageColors.border : colors.border.subtle,
            },
          ]}
        >
          <View
            style={[
              styles.handle,
              { backgroundColor: isStage ? stageColors.border : colors.border.default },
            ]}
          />
          {title ? (
            <View style={styles.sheetHeader}>
              <View style={styles.sheetTitleWrap}>
                <Text style={[styles.sheetTitle, isStage && { color: stageColors.textPrimary }]}>
                  {title}
                </Text>
                {subtitle ? (
                  <Text style={[styles.sheetSub, isStage && { color: stageColors.textSecondary }]}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
                style={[
                  styles.closeBtn,
                  { backgroundColor: isStage ? stageColors.chip : colors.bg.subtle },
                ]}
              >
                <X
                  size={18}
                  color={isStage ? stageColors.textSecondary : colors.text.secondary}
                />
              </Pressable>
            </View>
          ) : null}
          {children}
        </View>
      </View>
    </Modal>
  );
}

export interface ConfirmSheetProps {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  tone?: 'light' | 'stage';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation modal sheet for Leave/End Room, Remove Friend, Block User, or Delete Account.
 */
export function ConfirmSheet({
  visible,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = true,
  tone = 'light',
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmSheetProps) {
  const isStage = tone === 'stage';

  return (
    <BottomSheet visible={visible} onClose={onCancel} tone={tone}>
      <View style={styles.confirmBodyWrap}>
        <View
          style={[
            styles.confirmIconOrb,
            {
              backgroundColor: destructive
                ? isStage
                  ? 'rgba(185, 28, 28, 0.24)'
                  : colors.status.dangerBg
                : isStage
                  ? stageColors.chip
                  : brandColors.secondaryBg,
            },
          ]}
        >
          <AlertTriangle
            size={22}
            color={destructive ? (isStage ? '#FCA5A5' : colors.status.danger) : brandColors.primary}
          />
        </View>
        <Text style={[styles.confirmTitle, isStage && { color: stageColors.textPrimary }]}>
          {title}
        </Text>
        <Text style={[styles.confirmBody, isStage && { color: stageColors.textSecondary }]}>
          {body}
        </Text>
        <View style={styles.confirmActions}>
          <SecondaryButton
            label={cancelLabel}
            surface={tone}
            disabled={loading}
            onPress={onCancel}
            style={styles.flexBtn}
          />
          <PrimaryButton
            label={confirmLabel}
            tone={destructive ? 'danger' : 'berry'}
            loading={loading}
            onPress={onConfirm}
            style={styles.flexBtn}
          />
        </View>
      </View>
    </BottomSheet>
  );
}

export interface StateViewProps {
  kind: 'loading' | 'empty' | 'error' | 'offline';
  tone?: 'light' | 'stage';
  title?: string;
  body?: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  rows?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Unified Loading Skeleton / Empty / Error / Offline state presenter.
 */
export function StateView({
  kind,
  tone = 'light',
  title,
  body,
  icon,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondaryAction,
  rows = 3,
  style,
}: StateViewProps) {
  const isStage = tone === 'stage';
  const pulse = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    if (kind !== 'loading') return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: motion.durations.shimmer * 0.55,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: motion.durations.shimmer * 0.55,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [kind, pulse]);

  if (kind === 'loading') {
    return (
      <View style={[styles.loadingWrap, style]}>
        {Array.from({ length: rows }).map((_, i) => (
          <Animated.View
            key={i}
            style={[
              styles.skeletonCard,
              {
                opacity: pulse,
                backgroundColor: isStage ? stageColors.elevated : colors.bg.surface,
                borderColor: isStage ? stageColors.border : colors.border.subtle,
              },
            ]}
          >
            <View
              style={[
                styles.skeletonBarLg,
                { backgroundColor: isStage ? stageColors.chip : colors.bg.subtle },
              ]}
            />
            <View
              style={[
                styles.skeletonBarSm,
                { backgroundColor: isStage ? stageColors.chip : colors.bg.subtle },
              ]}
            />
          </Animated.View>
        ))}
      </View>
    );
  }

  const isError = kind === 'error' || kind === 'offline';
  const DefaultIcon = kind === 'offline' ? WifiOff : kind === 'error' ? AlertCircle : Inbox;
  const resolvedTitle =
    title ??
    (kind === 'offline'
      ? 'You appear offline'
      : kind === 'error'
        ? 'Something went wrong'
        : 'Nothing here yet');

  return (
    <View
      style={[
        styles.stateCard,
        {
          backgroundColor: isStage ? stageColors.elevated : colors.bg.surface,
          borderColor: isError
            ? isStage
              ? 'rgba(248, 113, 113, 0.34)'
              : colors.status.dangerBorder
            : isStage
              ? stageColors.border
              : colors.border.subtle,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.stateOrb,
          {
            backgroundColor: isError
              ? isStage
                ? 'rgba(185, 28, 28, 0.22)'
                : colors.status.dangerBg
              : isStage
                ? stageColors.chip
                : brandColors.secondaryBg,
          },
        ]}
      >
        {icon ?? (
          <DefaultIcon
            size={24}
            strokeWidth={iconTokens.strokeWidth}
            color={
              isError
                ? isStage
                  ? '#FCA5A5'
                  : colors.status.danger
                : brandColors.primary
            }
          />
        )}
      </View>

      <Text style={[styles.stateTitle, isStage && { color: stageColors.textPrimary }]}>
        {resolvedTitle}
      </Text>
      {body ? (
        <Text style={[styles.stateBody, isStage && { color: stageColors.textSecondary }]}>
          {body}
        </Text>
      ) : null}

      {actionLabel && onAction ? (
        <View style={styles.stateBtnWrap}>
          <PrimaryButton
            label={actionLabel}
            onPress={onAction}
            icon={isError ? <RefreshCw size={15} color={brandColors.onPrimary} /> : undefined}
          />
        </View>
      ) : null}
      {secondaryLabel && onSecondaryAction ? (
        <SecondaryButton
          label={secondaryLabel}
          surface={tone}
          size="sm"
          onPress={onSecondaryAction}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.bg.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: spacing[2],
    paddingTop: spacing.compact,
    paddingBottom: spacing[4],
    gap: spacing[2],
    maxHeight: '85%',
    ...shadows.sheet,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: radii.md,
    marginBottom: 4,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  sheetTitleWrap: {
    flex: 1,
    gap: 2,
  },
  sheetTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  sheetSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBodyWrap: {
    alignItems: 'center',
    gap: spacing.compact,
    paddingTop: 4,
  },
  confirmIconOrb: {
    width: 52,
    height: 52,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTitle: {
    ...typography.h2,
    color: colors.text.primary,
    textAlign: 'center',
  },
  confirmBody: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: spacing.compact,
    width: '100%',
    marginTop: spacing[1],
  },
  flexBtn: {
    flex: 1,
  },
  loadingWrap: {
    gap: spacing.compact,
  },
  skeletonCard: {
    borderRadius: radii.md,
    borderWidth: 1,
    padding: spacing[2],
    gap: spacing[1],
  },
  skeletonBarLg: {
    height: 16,
    width: '68%',
    borderRadius: radii.xs,
  },
  skeletonBarSm: {
    height: 12,
    width: '42%',
    borderRadius: radii.xs,
  },
  stateCard: {
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[3],
    alignItems: 'center',
    gap: spacing.compact,
  },
  stateOrb: {
    width: 54,
    height: 54,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stateTitle: {
    ...typography.h3,
    color: colors.text.primary,
    textAlign: 'center',
    fontWeight: fontWeights.bold,
  },
  stateBody: {
    ...typography.body,
    color: colors.text.secondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  stateBtnWrap: {
    minWidth: 180,
    marginTop: 4,
  },
});
