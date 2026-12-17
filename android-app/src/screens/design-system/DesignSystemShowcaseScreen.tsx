import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, Crown, Mic, MicOff, Sparkles, Volume2 } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PRESET_AVATARS } from '@/constants/avatars';
import { PRESET_ROOM_COVERS } from '@/constants/covers';
import {
  categoryPalette,
  colors,
  glass,
  gradients,
  layoutTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';

const SWATCHES = [
  { label: 'Background', hex: colors.bg.canvas, darkText: false },
  { label: 'Surface', hex: colors.bg.surface, darkText: false },
  { label: 'Elevated', hex: colors.bg.elevated, darkText: false },
  { label: 'Primary', hex: colors.accent.primary, darkText: false },
  { label: 'Secondary', hex: colors.accent.secondary, darkText: false },
  { label: 'Highlight', hex: colors.accent.highlight, darkText: true },
  { label: 'Live Mint', hex: colors.status.live, darkText: true },
  { label: 'Secondary Text', hex: colors.text.secondary, darkText: true },
] as const;

export function DesignSystemShowcaseScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [liveWave, setLiveWave] = useState(true);
  const [selectedAvatar, setSelectedAvatar] = useState<string>(PRESET_AVATARS[0].id);

  return (
    <StudioBackdrop>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/dev-diagnostics'))}
          style={({ pressed }) => [styles.backOrb, pressed && styles.pressedSoft]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerEyebrow}>DEV DESIGN FOUNDATION</Text>
          <Text style={styles.headerTitle}>Sweety Studio System</Text>
        </View>
        <View style={styles.liveTag}>
          <View style={styles.liveDot} />
          <Text style={styles.liveTagText}>DARK UI</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(insets.bottom, spacing[3]) + spacing[2] },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <SoftGradientSurface
          colors={gradients.brandPulse.colors}
          start={gradients.brandPulse.start}
          end={gradients.brandPulse.end}
          borderRadius={radii.xl}
          style={styles.heroBanner}
        >
          <View style={styles.heroBadgeRow}>
            <View style={styles.heroBadge}>
              <Sparkles size={13} color={colors.accent.highlight} />
              <Text style={styles.heroBadgeText}>MIDNIGHT VELVET · AUDIO FIRST</Text>
            </View>
          </View>
          <Text style={styles.heroTitle}>Drop in. Speak loud. Glow clean.</Text>
          <Text style={styles.heroBody}>
            Modular visual tokens powering screen-owned controls across voice stages, discovery,
            social threads, and gifting.
          </Text>
        </SoftGradientSurface>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>PALETTE & SURFACES</Text>
          <View style={styles.swatchGrid}>
            {SWATCHES.map((item) => (
              <View key={item.label} style={styles.swatchCard}>
                <View style={[styles.swatchChip, { backgroundColor: item.hex }]} />
                <Text style={styles.swatchName}>{item.label}</Text>
                <Text style={[styles.swatchHex, tabularNums]}>{item.hex}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>GLASSMORPHISM & VOICE TELEMETRY</Text>
          <View style={[styles.glassPanel, glass.card, styles.glassPanelElevation]}>
            <View style={styles.waveHeader}>
              <View style={styles.waveCopy}>
                <Text style={styles.glassTitle}>Stage Waveform & Telemetry</Text>
                <Text style={styles.glassSubtitle}>
                  Native-driver scaleY animation · Zero layout thrash
                </Text>
              </View>
              <Pressable
                onPress={() => setLiveWave((v) => !v)}
                style={[styles.waveToggle, liveWave ? styles.waveToggleOn : styles.waveToggleOff]}
                accessibilityRole="button"
                accessibilityLabel={liveWave ? 'Mute waveform preview' : 'Activate waveform preview'}
              >
                {liveWave ? (
                  <Mic size={16} color={colors.text.inverse} />
                ) : (
                  <MicOff size={16} color={colors.text.primary} />
                )}
                <Text style={liveWave ? styles.waveToggleTextOn : styles.waveToggleTextOff}>
                  {liveWave ? 'Speaking' : 'Muted'}
                </Text>
              </Pressable>
            </View>

            <View style={styles.waveStageStrip}>
              <Volume2 size={18} color={liveWave ? colors.status.live : colors.text.muted} />
              <AudioWaveform active={liveWave} muted={!liveWave} barCount={7} height={26} />
              <Text style={[styles.waveStat, tabularNums]}>
                {liveWave ? '48 kHz Opus · Active' : 'Listener standby'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>TYPOGRAPHY SCALE</Text>
          <View style={styles.typePanel}>
            <Text style={styles.typeHero}>Hero 32/38 ExtraBold</Text>
            <Text style={styles.typeH1}>H1 24/30 Display Bold</Text>
            <Text style={styles.typeH2}>H2 20/26 Section Header</Text>
            <Text style={styles.typeH3}>H3 17/23 Room Card Title</Text>
            <Text style={styles.typeBody}>Body 14/20 readable dark-surface copy (#FFFFFF).</Text>
            <Text style={styles.typeSecondary}>Secondary 14/20 lavender-muted copy (#B9AECF).</Text>
            <Text style={[styles.typeNumbers, tabularNums]}>1,250 Coins · 14/50 Speakers</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>PROFILE AVATARS & STAGE RINGS</Text>
          <View style={styles.avatarRow}>
            {PRESET_AVATARS.map((item, idx) => {
              const isSelected = selectedAvatar === item.id;
              const isHost = idx === 0;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setSelectedAvatar(item.id)}
                  style={styles.avatarTile}
                  accessibilityRole="button"
                  accessibilityLabel={`Preview ${item.label}`}
                >
                  <View
                    style={[
                      styles.avatarRing,
                      isHost && styles.avatarRingHost,
                      isSelected && styles.avatarRingLive,
                    ]}
                  >
                    <Image source={item.image} style={styles.avatarImg} resizeMode="cover" />
                    {isHost ? (
                      <View style={styles.hostCrownBadge}>
                        <Crown size={10} color={colors.text.inverse} />
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.avatarLabel}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>CATEGORY PALETTE & ROOM COVERS</Text>
          <View style={styles.categoryWrap}>
            {Object.entries(categoryPalette).map(([name, meta]) => (
              <View
                key={name}
                style={[
                  styles.categoryPill,
                  { backgroundColor: meta.tint, borderColor: meta.border },
                ]}
              >
                <View style={[styles.categoryDot, { backgroundColor: meta.accent }]} />
                <Text style={[styles.categoryText, { color: meta.accent }]}>
                  {name.toUpperCase()}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.coverRow}>
            {PRESET_ROOM_COVERS.map((cover) => (
              <SoftGradientSurface
                key={cover.id}
                colors={cover.gradient}
                borderRadius={radii.lg}
                style={[styles.coverSwatch, { borderColor: cover.borderColor }]}
              >
                <Text style={[styles.coverName, { color: cover.accentColor }]}>{cover.label}</Text>
                <Text style={styles.coverId}>{cover.id}</Text>
              </SoftGradientSurface>
            ))}
          </View>
        </View>
      </ScrollView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  topBar: {
    height: layoutTokens.mobile.topBarHeight + 6,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  backOrb: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.full,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.default,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressedSoft: {
    opacity: 0.8,
  },
  headerCopy: {
    flex: 1,
  },
  headerEyebrow: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  liveTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.compact,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: radii.full,
    backgroundColor: colors.status.live,
  },
  liveTagText: {
    ...typography.micro,
    color: colors.status.live,
  },
  scroll: {
    padding: spacing[2],
    gap: spacing[3],
  },
  heroBanner: {
    padding: spacing[3],
    gap: spacing.compact,
    elevation: shadows.glowPurple.androidElevation,
    shadowColor: shadows.glowPurple.shadowColor,
    shadowOffset: shadows.glowPurple.shadowOffset,
    shadowOpacity: shadows.glowPurple.shadowOpacity,
    shadowRadius: shadows.glowPurple.shadowRadius,
  },
  heroBadgeRow: {
    flexDirection: 'row',
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: 'rgba(11, 7, 21, 0.45)',
  },
  heroBadgeText: {
    ...typography.micro,
    color: colors.accent.highlight,
  },
  heroTitle: {
    ...typography.display,
    color: colors.text.primary,
  },
  heroBody: {
    ...typography.body,
    color: 'rgba(255, 255, 255, 0.88)',
  },
  section: {
    gap: spacing.compact,
  },
  sectionTitle: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  swatchCard: {
    width: '48%',
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing.compact,
    gap: 4,
  },
  swatchChip: {
    height: 28,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  swatchName: {
    ...typography.label,
    color: colors.text.primary,
  },
  swatchHex: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  glassPanel: {
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[2],
  },
  glassPanelElevation: {
    elevation: shadows.md.androidElevation,
    shadowColor: shadows.md.shadowColor,
    shadowOffset: shadows.md.shadowOffset,
    shadowOpacity: shadows.md.shadowOpacity,
    shadowRadius: shadows.md.shadowRadius,
  },
  waveHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
  },
  waveCopy: {
    flex: 1,
    gap: 2,
  },
  glassTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  glassSubtitle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  waveToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: spacing.compact,
    borderRadius: radii.full,
  },
  waveToggleOn: {
    backgroundColor: colors.status.live,
  },
  waveToggleOff: {
    backgroundColor: colors.bg.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  waveToggleTextOn: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.text.inverse,
  },
  waveToggleTextOff: {
    ...typography.caption,
    fontWeight: '700',
    color: colors.text.primary,
  },
  waveStageStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    padding: spacing.compact,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  waveStat: {
    ...typography.caption,
    color: colors.text.secondary,
    marginLeft: 'auto',
  },
  typePanel: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing[1],
  },
  typeHero: {
    ...typography.hero,
    color: colors.text.primary,
  },
  typeH1: {
    ...typography.h1,
    color: colors.text.primary,
  },
  typeH2: {
    ...typography.h2,
    color: colors.text.primary,
  },
  typeH3: {
    ...typography.h3,
    color: colors.text.primary,
  },
  typeBody: {
    ...typography.body,
    color: colors.text.primary,
  },
  typeSecondary: {
    ...typography.body,
    color: colors.text.secondary,
  },
  typeNumbers: {
    ...typography.label,
    color: colors.accent.highlight,
  },
  avatarRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.compact,
  },
  avatarTile: {
    alignItems: 'center',
    gap: 6,
  },
  avatarRing: {
    width: 62,
    height: 62,
    borderRadius: radii.full,
    padding: 3,
    borderWidth: 2,
    borderColor: colors.border.default,
    backgroundColor: colors.bg.surface,
    position: 'relative',
  },
  avatarRingHost: {
    borderColor: colors.accent.highlight,
  },
  avatarRingLive: {
    borderColor: colors.status.live,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: radii.full,
  },
  hostCrownBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlight,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.bg.canvas,
  },
  avatarLabel: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  categoryWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.compact,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  categoryDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
  },
  categoryText: {
    ...typography.micro,
  },
  coverRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  coverSwatch: {
    width: '48%',
    padding: spacing.compact,
    borderWidth: 1,
    gap: 2,
  },
  coverName: {
    ...typography.label,
  },
  coverId: {
    ...typography.caption,
    color: colors.text.secondary,
  },
});
