import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  Check,
  Coffee,
  Cpu,
  Gamepad2,
  Globe,
  HeartHandshake,
  Languages,
  Lock,
  Music2,
  Sparkles,
} from 'lucide-react-native';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { type CoverImageId, PRESET_ROOM_COVERS } from '@/constants/covers';
import { CAPACITY_OPTIONS, SEAT_OPTIONS } from '@/screens/create-room/constants';
import {
  type HostLeavePolicy,
  ROOM_CATEGORIES,
  type RoomCategory,
} from '@/types/api';
import {
  categoryPalette,
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

export { CAPACITY_OPTIONS, SEAT_OPTIONS };

export interface CreateRoomFieldErrors {
  title?: string;
  description?: string;
  language?: string;
}

function renderCategoryIcon(category: RoomCategory, active: boolean, accent: string) {
  const color = active ? colors.text.primary : accent;
  const size = 14;
  switch (category) {
    case 'friendship':
      return <HeartHandshake size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'tech':
      return <Cpu size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'music':
      return <Music2 size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'languages':
      return <Languages size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'gaming':
      return <Gamepad2 size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'chill':
      return <Coffee size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
    case 'general':
    default:
      return <Sparkles size={size} strokeWidth={iconTokens.strokeWidth} color={color} />;
  }
}

export interface CreateRoomFormSectionsProps {
  title: string;
  description: string;
  category: RoomCategory;
  isPublic: boolean;
  coverImageId: CoverImageId | null;
  maxSpeakers: number;
  maxParticipants: number;
  hostLeavePolicy: HostLeavePolicy;
  language: string;
  errors: CreateRoomFieldErrors;
  onChangeTitle: (value: string) => void;
  onChangeDescription: (value: string) => void;
  onSelectCategory: (category: RoomCategory) => void;
  onSelectVisibility: (isPublic: boolean) => void;
  onSelectCover: (coverId: CoverImageId | null) => void;
  onSelectMaxSpeakers: (count: number) => void;
  onSelectMaxParticipants: (count: number) => void;
  onSelectHostLeavePolicy: (policy: HostLeavePolicy) => void;
  onChangeLanguage: (value: string) => void;
}

export function CreateRoomFormSections({
  title,
  description,
  category,
  isPublic,
  coverImageId,
  maxSpeakers,
  maxParticipants,
  hostLeavePolicy,
  language,
  errors,
  onChangeTitle,
  onChangeDescription,
  onSelectCategory,
  onSelectVisibility,
  onSelectCover,
  onSelectMaxSpeakers,
  onSelectMaxParticipants,
  onSelectHostLeavePolicy,
  onChangeLanguage,
}: CreateRoomFormSectionsProps) {
  return (
    <View style={styles.stack}>
      <View style={styles.sectionCard}>
        <View style={styles.labelRow}>
          <Text style={styles.sectionLabel}>ROOM TITLE *</Text>
          <Text style={[styles.counter, tabularNums]}>{title.trim().length}/100</Text>
        </View>
        <TextInput
          value={title}
          onChangeText={onChangeTitle}
          placeholder="Late night acoustic chill & intros"
          placeholderTextColor={colors.text.muted}
          maxLength={100}
          style={[styles.inputBox, Boolean(errors.title) && styles.inputBoxError]}
          accessibilityLabel="Room title"
        />
        {errors.title ? <Text style={styles.errorText}>{errors.title}</Text> : null}

        <View style={[styles.labelRow, { marginTop: spacing[1] }]}>
          <Text style={styles.sectionLabel}>DESCRIPTION (OPTIONAL)</Text>
          <Text style={[styles.counter, tabularNums]}>{description.trim().length}/500</Text>
        </View>
        <TextInput
          value={description}
          onChangeText={onChangeDescription}
          placeholder="Tell people what you are talking about..."
          placeholderTextColor={colors.text.muted}
          multiline
          maxLength={500}
          textAlignVertical="top"
          style={[
            styles.inputBox,
            styles.multilineBox,
            Boolean(errors.description) && styles.inputBoxError,
          ]}
          accessibilityLabel="Room description"
        />
        {errors.description ? <Text style={styles.errorText}>{errors.description}</Text> : null}
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>CATEGORY</Text>
        <View style={styles.wrapRow}>
          {ROOM_CATEGORIES.map((item) => {
            const active = category === item;
            const palette = categoryPalette[item];
            return (
              <Pressable
                key={item}
                onPress={() => onSelectCategory(item)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.categoryPill,
                  active
                    ? {
                        backgroundColor: palette.accent,
                        borderColor: 'rgba(255, 255, 255, 0.35)',
                      }
                    : {
                        backgroundColor: palette.tint,
                        borderColor: palette.border,
                      },
                  pressed && styles.pressed,
                ]}
              >
                {renderCategoryIcon(item, active, palette.accent)}
                <Text style={[styles.pillText, active && styles.pillTextActive]}>
                  {item.charAt(0).toUpperCase() + item.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>VISIBILITY & ACCESS</Text>
        <View style={styles.splitRow}>
          <Pressable
            onPress={() => onSelectVisibility(true)}
            accessibilityRole="radio"
            accessibilityState={{ checked: isPublic }}
            style={({ pressed }) => [
              styles.splitCard,
              isPublic && styles.splitCardSelectedPublic,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.splitHeader}>
              <Globe
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={isPublic ? colors.status.live : colors.text.muted}
              />
              {isPublic ? <Check size={15} strokeWidth={2.3} color={colors.status.live} /> : null}
            </View>
            <Text style={styles.splitTitle}>Public Lounge</Text>
            <Text style={styles.splitDesc}>Listed live in Discover & search results</Text>
          </Pressable>

          <Pressable
            onPress={() => onSelectVisibility(false)}
            accessibilityRole="radio"
            accessibilityState={{ checked: !isPublic }}
            style={({ pressed }) => [
              styles.splitCard,
              !isPublic && styles.splitCardSelectedPrivate,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.splitHeader}>
              <Lock
                size={18}
                strokeWidth={iconTokens.strokeWidth}
                color={!isPublic ? colors.accent.highlight : colors.text.muted}
              />
              {!isPublic ? (
                <Check size={15} strokeWidth={2.3} color={colors.accent.highlight} />
              ) : null}
            </View>
            <Text style={styles.splitTitle}>Private Invite</Text>
            <Text style={styles.splitDesc}>Hidden from Discover · requires invite link</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>STAGE COVER ARTWORK</Text>
        <View style={styles.coverGrid}>
          <Pressable
            onPress={() => onSelectCover(null)}
            accessibilityRole="radio"
            accessibilityState={{ checked: coverImageId === null }}
            style={({ pressed }) => [
              styles.coverNoneTile,
              coverImageId === null && styles.coverSelectedRing,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.coverTileLabel}>Default Dark</Text>
          </Pressable>

          {PRESET_ROOM_COVERS.map((preset) => {
            const active = coverImageId === preset.id;
            return (
              <Pressable
                key={preset.id}
                onPress={() => onSelectCover(preset.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                style={({ pressed }) => [styles.coverTilePressable, pressed && styles.pressed]}
              >
                <SoftGradientSurface
                  colors={preset.gradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  borderRadius={radii.md}
                  style={[
                    styles.coverTile,
                    { borderColor: active ? preset.borderColor : colors.border.subtle },
                    active && styles.coverTileActive,
                  ]}
                >
                  <Text style={[styles.coverTileLabel, { color: preset.textColor }]}>
                    {preset.label}
                  </Text>
                </SoftGradientSurface>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>SPEAKER SEATS ON STAGE</Text>
        <View style={styles.optionRow}>
          {SEAT_OPTIONS.map((count) => {
            const active = maxSpeakers === count;
            return (
              <Pressable
                key={count}
                onPress={() => onSelectMaxSpeakers(count)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                style={({ pressed }) => [
                  styles.numberPill,
                  active && styles.numberPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.numberPillText, tabularNums, active && styles.pillTextActive]}>
                  {count} seats
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.sectionLabel, { marginTop: spacing.compact }]}>
          MAXIMUM ROOM CAPACITY
        </Text>
        <View style={styles.wrapRow}>
          {CAPACITY_OPTIONS.map((cap) => {
            const active = maxParticipants === cap;
            return (
              <Pressable
                key={cap}
                onPress={() => onSelectMaxParticipants(cap)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                style={({ pressed }) => [
                  styles.numberPill,
                  active && styles.numberPillMintActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.numberPillText, tabularNums, active && styles.pillTextActive]}>
                  {cap} people
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>WHEN HOST LEAVES</Text>
        <View style={styles.splitRow}>
          <Pressable
            onPress={() => onSelectHostLeavePolicy('transfer')}
            accessibilityRole="radio"
            accessibilityState={{ checked: hostLeavePolicy === 'transfer' }}
            style={({ pressed }) => [
              styles.splitCard,
              hostLeavePolicy === 'transfer' && styles.splitCardSelectedPurple,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.splitTitle}>Pass Host</Text>
            <Text style={styles.splitDesc}>Promote moderator or speaker to keep room open</Text>
          </Pressable>

          <Pressable
            onPress={() => onSelectHostLeavePolicy('end')}
            accessibilityRole="radio"
            accessibilityState={{ checked: hostLeavePolicy === 'end' }}
            style={({ pressed }) => [
              styles.splitCard,
              hostLeavePolicy === 'end' && styles.splitCardSelectedPurple,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.splitTitle}>End Room</Text>
            <Text style={styles.splitDesc}>Automatically close stage once you depart</Text>
          </Pressable>
        </View>

        <Text style={[styles.sectionLabel, { marginTop: spacing.compact }]}>
          ROOM LANGUAGE (OPTIONAL)
        </Text>
        <TextInput
          value={language}
          onChangeText={onChangeLanguage}
          placeholder="e.g. English, Hindi, Spanish"
          placeholderTextColor={colors.text.muted}
          maxLength={32}
          style={[styles.inputBox, Boolean(errors.language) && styles.inputBoxError]}
          accessibilityLabel="Room language"
        />
        {errors.language ? <Text style={styles.errorText}>{errors.language}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: spacing.compact,
  },
  sectionCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing[1],
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  counter: {
    ...typography.caption,
    color: colors.text.muted,
  },
  inputBox: {
    minHeight: 48,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 10,
    ...typography.body,
    color: colors.text.primary,
  },
  multilineBox: {
    minHeight: 88,
  },
  inputBoxError: {
    borderColor: colors.status.dangerBorder,
  },
  errorText: {
    ...typography.caption,
    color: colors.status.danger,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  categoryPill: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: spacing.compact,
    paddingVertical: 6,
  },
  pillText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  pillTextActive: {
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  splitRow: {
    flexDirection: 'row',
    gap: spacing[1],
  },
  splitCard: {
    flex: 1,
    minHeight: 92,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1.5,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing.compact,
    gap: 4,
  },
  splitCardSelectedPublic: {
    backgroundColor: colors.status.liveSubtle,
    borderColor: colors.status.liveBorder,
  },
  splitCardSelectedPrivate: {
    backgroundColor: colors.accent.highlightSubtle,
    borderColor: colors.accent.highlightBorder,
  },
  splitCardSelectedPurple: {
    backgroundColor: colors.accent.subtle,
    borderColor: colors.accent.border,
  },
  splitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  splitTitle: {
    ...typography.label,
    color: colors.text.primary,
  },
  splitDesc: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  coverGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  coverNoneTile: {
    minHeight: 42,
    borderRadius: radii.md,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1.5,
    borderColor: colors.border.subtle,
    paddingHorizontal: spacing.compact,
    justifyContent: 'center',
  },
  coverSelectedRing: {
    borderColor: colors.accent.primaryText,
  },
  coverTilePressable: {
    borderRadius: radii.md,
  },
  coverTile: {
    minHeight: 42,
    borderWidth: 1.5,
    paddingHorizontal: spacing.compact,
    justifyContent: 'center',
  },
  coverTileActive: {
    borderWidth: 2,
  },
  coverTileLabel: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  numberPill: {
    minHeight: 40,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    paddingHorizontal: spacing.compact,
    justifyContent: 'center',
    alignItems: 'center',
  },
  numberPillActive: {
    backgroundColor: colors.accent.primary,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  numberPillMintActive: {
    backgroundColor: colors.status.livePressed,
    borderColor: colors.status.liveBorder,
  },
  numberPillText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
