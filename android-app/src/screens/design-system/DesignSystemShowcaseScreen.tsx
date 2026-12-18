import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, Sparkles } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioWaveform } from '@/components/foundation/AudioWaveform';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarPickerGrid,
  AvatarWithPresence,
  CoinBalancePill,
  FilterChip,
  GhostButton,
  InputField,
  NotificationBadge,
  PrimaryButton,
  SearchBar,
  SeatTile,
  SecondaryButton,
  SectionHeader,
  Toast,
} from '@/components/tweo';
import { PRESET_AVATARS, type AvatarId } from '@/constants/avatars';
import { TWEO_LOGO_SOURCE } from '@/constants/brand';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  radii,
  shadows,
  spacing,
  stageColors,
  tabularNums,
  typography,
} from '@/theme';

const LIGHT_SWATCHES = [
  { label: 'Brand Primary', hex: brandColors.primary },
  { label: 'Brand Secondary', hex: brandColors.secondary },
  { label: 'Coral Accent', hex: brandColors.accent },
  { label: 'Light Canvas', hex: colors.bg.canvas },
  { label: 'Card Surface', hex: colors.bg.surface },
  { label: 'Subtle Fill', hex: colors.bg.subtle },
] as const;

const STAGE_SWATCHES = [
  { label: 'Stage Bg', hex: stageColors.background },
  { label: 'Stage Elevated', hex: stageColors.elevated },
  { label: 'Stage Chip', hex: stageColors.chip },
  { label: 'Stage Border', hex: stageColors.border },
] as const;

export function DesignSystemShowcaseScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [liveWave, setLiveWave] = useState(true);
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarId>(PRESET_AVATARS[0].id);
  const [chipKey, setChipKey] = useState<'all' | 'music' | 'chill'>('all');
  const [sampleInput, setSampleInput] = useState('');

  return (
    <StudioBackdrop>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/dev-diagnostics'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerEyebrow}>DEV DESIGN SYSTEM</Text>
          <Text style={styles.headerTitle}>Tweo Visual Language</Text>
        </View>
        <NotificationBadge count={4} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(insets.bottom, spacing[3]) + spacing[2] },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <SoftGradientSurface
          colors={gradients.heroBerry.colors}
          start={gradients.heroBerry.start}
          end={gradients.heroBerry.end}
          borderRadius={radii.xl}
          style={styles.heroCard}
        >
          <View style={styles.heroTopRow}>
            <Image source={TWEO_LOGO_SOURCE} style={styles.brandBadge} />
            <View style={styles.heroTag}>
              <Sparkles size={12} color="#FFF9FB" />
              <Text style={styles.heroTagText}>BERRY LIGHT + PLUM STAGE</Text>
            </View>
          </View>
          <Text style={styles.heroTitle}>Warm social discovery, deep stage focus.</Text>
          <Text style={styles.heroBody}>
            Light canvas surfaces guide browsing and social discovery, shifting into an obsidian
            berry stage during live audio conversations.
          </Text>
        </SoftGradientSurface>

        <View style={styles.section}>
          <SectionHeader title="Brand & Light Surfaces" subtitle="Default app palette" />
          <View style={styles.swatchGrid}>
            {LIGHT_SWATCHES.map((item) => (
              <View key={item.label} style={styles.swatchCard}>
                <View style={[styles.swatchChip, { backgroundColor: item.hex }]} />
                <Text style={styles.swatchName}>{item.label}</Text>
                <Text style={[styles.swatchHex, tabularNums]}>{item.hex}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <SectionHeader title="Buttons & Pills" subtitle="48dp minimum touch targets" />
          <View style={styles.card}>
            <PrimaryButton label="Start a Voice Room" gradient onPress={() => { }} />
            <SecondaryButton label="Browse Active Friends" onPress={() => { }} />
            <GhostButton label="Room Preferences" onPress={() => { }} />
            <View style={styles.pillRow}>
              <CoinBalancePill balance={2480} onPress={() => { }} />
              <FilterChip
                label="All"
                selected={chipKey === 'all'}
                onPress={() => setChipKey('all')}
              />
              <FilterChip
                label="Music"
                selected={chipKey === 'music'}
                onPress={() => setChipKey('music')}
              />
              <FilterChip
                label="Chill"
                selected={chipKey === 'chill'}
                onPress={() => setChipKey('chill')}
              />
            </View>
            <SearchBar value={sampleInput} onChangeText={setSampleInput} onClear={() => setSampleInput('')} />
            <InputField
              label="Room title"
              placeholder="Late night acoustic stories..."
              value={sampleInput}
              onChangeText={setSampleInput}
              helperText="Readable contrast & berry focus ring"
            />
            <Toast tone="success" message="Microphone & audio session calibrated." />
          </View>
        </View>

        <View style={styles.section}>
          <SectionHeader title="Avatar Presets & Presence" />
          <AvatarPickerGrid
            value={selectedAvatar}
            onChange={setSelectedAvatar}
            previewName="Preview Host"
          />
          <View style={styles.presenceStrip}>
            <AvatarWithPresence name="Maya" avatarId="avatar_02" size="md" online />
            <AvatarWithPresence name="Aria" avatarId="avatar_03" size="md" speaking />
            <AvatarWithPresence name="Leo" avatarId="avatar_04" size="md" muted />
          </View>
        </View>

        <View style={styles.section}>
          <SectionHeader
            title="Dark Voice Stage Preview"
            subtitle="Plum obsidian environment (#140B12)"
            actionLabel={liveWave ? 'Pause Wave' : 'Play Wave'}
            onActionPress={() => setLiveWave((v) => !v)}
          />
          <SoftGradientSurface
            colors={gradients.stagePlum.colors}
            start={gradients.stagePlum.start}
            end={gradients.stagePlum.end}
            borderRadius={radii.lg}
            style={styles.stageCard}
          >
            <View style={styles.stageTop}>
              <Text style={styles.stageEyebrow}>LIVE AUDIO STAGE</Text>
              <AudioWaveform
                active={liveWave}
                barCount={5}
                height={18}
                activeColor={brandColors.accent}
                inactiveColor={stageColors.textMuted}
              />
            </View>
            <View style={styles.stageGrid}>
              <View style={styles.stageCol}>
                <SeatTile
                  displayName="Aria (Host)"
                  avatarId="avatar_01"
                  role="host"
                  isMuted={false}
                  isSpeaking={liveWave}
                  featuredHost
                />
              </View>
              <View style={styles.stageCol}>
                <SeatTile
                  displayName="Noah"
                  avatarId="avatar_04"
                  role="speaker"
                  isMuted
                  isSpeaking={false}
                />
              </View>
            </View>
            <View style={styles.swatchGrid}>
              {STAGE_SWATCHES.map((item) => (
                <View key={item.label} style={styles.stageSwatch}>
                  <View style={[styles.swatchChip, { backgroundColor: item.hex }]} />
                  <Text style={styles.stageSwatchName}>{item.label}</Text>
                  <Text style={[styles.stageSwatchHex, tabularNums]}>{item.hex}</Text>
                </View>
              ))}
            </View>
          </SoftGradientSurface>
        </View>
      </ScrollView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    gap: spacing.compact,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.bg.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
  },
  headerEyebrow: {
    ...typography.micro,
    color: brandColors.primary,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  scroll: {
    padding: spacing[2],
    gap: spacing[3],
  },
  heroCard: {
    padding: spacing[3],
    gap: spacing.compact,
    ...shadows.elevated,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandBadge: {
    width: 36,
    height: 36,
    borderRadius: radii.sm,
  },
  heroTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(20, 11, 18, 0.28)',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  heroTagText: {
    ...typography.micro,
    color: '#FFF9FB',
  },
  heroTitle: {
    ...typography.display,
    color: brandColors.onPrimary,
  },
  heroBody: {
    ...typography.body,
    color: 'rgba(255, 255, 255, 0.90)',
  },
  section: {
    gap: spacing.compact,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  swatchCard: {
    width: '31.5%',
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.sm,
    padding: spacing[1],
    gap: 4,
  },
  swatchChip: {
    height: 28,
    borderRadius: radii.xs,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  swatchName: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  swatchHex: {
    ...typography.micro,
    color: colors.text.muted,
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    gap: spacing.compact,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[1],
  },
  presenceStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[1],
  },
  stageCard: {
    borderWidth: 1,
    borderColor: stageColors.border,
    padding: spacing[2],
    gap: spacing.compact,
  },
  stageTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stageEyebrow: {
    ...typography.overline,
    color: stageColors.textSecondary,
  },
  stageGrid: {
    flexDirection: 'row',
    gap: spacing.compact,
  },
  stageCol: {
    flex: 1,
  },
  stageSwatch: {
    width: '48%',
    backgroundColor: stageColors.elevated,
    borderWidth: 1,
    borderColor: stageColors.border,
    borderRadius: radii.sm,
    padding: spacing[1],
    gap: 3,
  },
  stageSwatchName: {
    ...typography.caption,
    color: stageColors.textPrimary,
  },
  stageSwatchHex: {
    ...typography.micro,
    color: stageColors.textMuted,
  },
  pressed: {
    opacity: 0.78,
  },
});
