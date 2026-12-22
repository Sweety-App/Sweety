import React from 'react';
import { type Tabs } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Home,
  MessageCircle,
  Mic,
  Plus,
  Sparkles,
  User,
} from 'lucide-react-native';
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
  const color = focused ? colors.brand.primary : colors.text.navInactive;
  const size = 20;
  const strokeWidth = focused ? 2.2 : iconTokens.strokeWidth;

  switch (routeName) {
    case 'index':
    case 'discover':
      return <Home size={size} strokeWidth={strokeWidth} color={color} />;
    case 'party':
      return <Sparkles size={size} strokeWidth={strokeWidth} color={color} />;
    case 'chat':
    case 'messages':
      return <MessageCircle size={size} strokeWidth={strokeWidth} color={color} />;
    case 'mine':
    case 'profile':
    default:
      return <User size={size} strokeWidth={strokeWidth} color={color} />;
  }
}

export type StudioTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0] & {
  onPressCreate?: () => void;
};

export function StudioTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
  onPressCreate,
}: StudioTabBarProps) {
  const bottomPad = Math.max(insets.bottom, spacing[1]);
  const splitIndex = Math.ceil(state.routes.length / 2);
  const leftRoutes = state.routes.slice(0, splitIndex);
  const rightRoutes = state.routes.slice(splitIndex);

  const renderRouteTab = (route: (typeof state.routes)[number], index: number) => {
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
  };

  return (
    <View style={[styles.dock, { paddingBottom: bottomPad }]}>
      <View style={styles.topGlowHairline} />
      <View style={styles.row}>
        {leftRoutes.map((route, i) => renderRouteTab(route, i))}

        <Pressable
          onPress={onPressCreate}
          accessibilityRole="button"
          accessibilityLabel="Create Space or Voice Session"
          style={({ pressed }) => [styles.tabButton, pressed && styles.pressedTab]}
        >
          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.md}
            style={styles.centerCapsule}
          >
            <View style={styles.micPlusCluster}>
              <Mic size={19} strokeWidth={2.25} color={colors.brand.onPrimary} />
              <Plus
                size={11}
                strokeWidth={2.8}
                color={colors.brand.onPrimary}
                style={styles.plusCorner}
              />
            </View>
          </SoftGradientSurface>
          <Text numberOfLines={1} style={[styles.tabLabel, styles.createLabel]}>
            Create
          </Text>
        </Pressable>

        {rightRoutes.map((route, i) => renderRouteTab(route, splitIndex + i))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    backgroundColor: colors.bg.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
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
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: colors.border.subtle,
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
    borderRadius: radii.md,
    backgroundColor: 'transparent',
    marginBottom: 1,
  },
  topIndicatorActive: {
    width: 24,
    backgroundColor: colors.brand.primary,
  },
  iconCapsule: {
    minWidth: 46,
    height: 32,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
    position: 'relative',
  },
  iconCapsuleActive: {
    backgroundColor: colors.brand.secondaryBg,
    borderColor: colors.brand.secondaryBorder,
  },
  centerCapsule: {
    width: 50,
    height: 44,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    marginTop: -16,
    shadowColor: shadows.glowBerry.shadowColor,
    shadowOffset: shadows.glowBerry.shadowOffset,
    shadowOpacity: shadows.glowBerry.shadowOpacity,
    shadowRadius: shadows.glowBerry.shadowRadius,
    elevation: shadows.glowBerry.androidElevation,
  },
  micPlusCluster: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  plusCorner: {
    marginLeft: -2,
    marginTop: -2,
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: 2,
    minWidth: 18,
    height: 18,
    borderRadius: radii.md,
    backgroundColor: colors.brand.primary,
    borderWidth: 1.5,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    color: colors.brand.onPrimary,
    fontSize: 10,
    fontWeight: fontWeights.extrabold,
  },
  tabLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: fontWeights.medium,
    color: colors.text.navInactive,
  },
  tabLabelActive: {
    fontWeight: fontWeights.bold,
    color: colors.brand.primary,
  },
  createLabel: {
    fontWeight: fontWeights.bold,
    color: colors.brand.primary,
  },
});
