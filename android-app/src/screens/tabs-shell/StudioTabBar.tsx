import React from 'react';
import { type Tabs } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Bell, Compass, MessageSquare, Mic, Plus, User } from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  tabularNums,
} from '@/theme';

export const STUDIO_TAB_BAR_HEIGHT = layoutTokens.mobile.bottomNavHeight;

function renderStandardIcon(routeName: string, focused: boolean) {
  const color = focused ? colors.text.primary : colors.text.muted;
  const size = 20;
  const strokeWidth = focused ? 2.15 : iconTokens.strokeWidth;

  switch (routeName) {
    case 'discover':
      return <Compass size={size} strokeWidth={strokeWidth} color={color} />;
    case 'messages':
      return <MessageSquare size={size} strokeWidth={strokeWidth} color={color} />;
    case 'activity':
      return <Bell size={size} strokeWidth={strokeWidth} color={color} />;
    case 'profile':
    default:
      return <User size={size} strokeWidth={strokeWidth} color={color} />;
  }
}

/**
 * Custom Midnight Velvet studio bottom navigation bar with glowing active pill indicator,
 * gradient center studio Create Room orb, and Activity unread counter badge.
 */
export type StudioTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

export function StudioTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: StudioTabBarProps) {
  const bottomPad = Math.max(insets.bottom, spacing[1]);

  return (
    <View style={[styles.dock, { paddingBottom: bottomPad }]}>
      <View style={styles.topGlowHairline} />
      <View style={styles.row}>
        {state.routes.map((route, index) => {
          const descriptor = descriptors[route.key];
          const options = descriptor?.options ?? {};
          const isFocused = state.index === index;
          const label =
            typeof options.title === 'string' && options.title.length > 0
              ? options.title
              : route.name;
          const badgeCount =
            typeof options.tabBarBadge === 'number' && options.tabBarBadge > 0
              ? options.tabBarBadge
              : null;

          const onPress = () => {
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          const onLongPress = () => {
            emitter.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          if (route.name === 'create-room') {
            return (
              <Pressable
                key={route.key}
                onPress={onPress}
                onLongPress={onLongPress}
                accessibilityRole="tab"
                accessibilityState={{ selected: isFocused }}
                accessibilityLabel={label}
                style={({ pressed }) => [styles.tabButton, pressed && styles.pressedTab]}
              >
                <SoftGradientSurface
                  colors={
                    isFocused
                      ? gradients.partyAura.colors
                      : gradients.brandPulse.colors
                  }
                  start={gradients.brandPulse.start}
                  end={gradients.brandPulse.end}
                  borderRadius={radii.full}
                  style={[
                    styles.centerOrb,
                    isFocused && styles.centerOrbFocused,
                  ]}
                >
                  {isFocused ? (
                    <Mic size={20} strokeWidth={2.2} color={colors.text.primary} />
                  ) : (
                    <Plus size={22} strokeWidth={2.3} color={colors.text.primary} />
                  )}
                </SoftGradientSurface>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  style={[styles.tabLabel, isFocused && styles.tabLabelActive]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          }

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={onLongPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: isFocused }}
              accessibilityLabel={label}
              style={({ pressed }) => [styles.tabButton, pressed && styles.pressedTab]}
            >
              <View style={[styles.topIndicator, isFocused && styles.topIndicatorActive]} />
              <View style={[styles.iconCapsule, isFocused && styles.iconCapsuleActive]}>
                {renderStandardIcon(route.name, isFocused)}
                {badgeCount !== null ? (
                  <View style={styles.badge}>
                    <Text style={[styles.badgeText, tabularNums]}>
                      {badgeCount > 99 ? '99+' : String(badgeCount)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[styles.tabLabel, isFocused && styles.tabLabelActive]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.glass,
    paddingTop: 6,
    shadowColor: shadows.sheet.shadowColor,
    shadowOffset: shadows.sheet.shadowOffset,
    shadowOpacity: shadows.sheet.shadowOpacity,
    shadowRadius: shadows.sheet.shadowRadius,
    elevation: shadows.sheet.androidElevation,
  },
  topGlowHairline: {
    position: 'absolute',
    top: 0,
    left: spacing[4],
    right: spacing[4],
    height: 1,
    backgroundColor: colors.accent.border,
    opacity: 0.65,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
    paddingHorizontal: spacing[1],
    minHeight: STUDIO_TAB_BAR_HEIGHT - spacing[1],
  },
  tabButton: {
    flex: 1,
    minHeight: layoutTokens.mobile.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 2,
  },
  pressedTab: {
    opacity: motion.pressFeedback.opacity,
    transform: [{ scale: 0.96 }],
  },
  topIndicator: {
    width: 18,
    height: 3,
    borderRadius: radii.full,
    backgroundColor: 'transparent',
    marginBottom: 1,
  },
  topIndicatorActive: {
    width: 24,
    backgroundColor: colors.accent.secondary,
  },
  iconCapsule: {
    minWidth: 46,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
    position: 'relative',
  },
  iconCapsuleActive: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.border,
  },
  centerOrb: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    marginTop: -12,
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
    elevation: shadows.glowPurple.androidElevation,
  },
  centerOrbFocused: {
    borderColor: colors.accent.highlight,
    transform: [{ scale: 1.04 }],
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: 2,
    minWidth: 18,
    height: 18,
    borderRadius: radii.full,
    backgroundColor: colors.accent.secondary,
    borderWidth: 1.5,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    color: colors.text.primary,
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
  },
  tabLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: fontWeights.medium,
    color: colors.text.muted,
  },
  tabLabelActive: {
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
});
