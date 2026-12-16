import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Crown, Shield, Users } from 'lucide-react-native';
import { getPresetAvatar } from '@/constants/avatars';
import { type RoomDetail, type RoomRole } from '@/types/api';
import {
  colors,
  fontWeights,
  iconTokens,
  motion,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';

function roleLabel(role: RoomRole): { text: string; bg: string; border: string; fg: string } {
  switch (role) {
    case 'host':
      return {
        text: 'HOST',
        bg: colors.accent.highlightSubtle,
        border: colors.accent.highlightBorder,
        fg: colors.accent.highlight,
      };
    case 'moderator':
      return {
        text: 'MOD',
        bg: colors.status.liveSubtle,
        border: colors.status.liveBorder,
        fg: colors.status.live,
      };
    case 'speaker':
      return {
        text: 'SPEAKER',
        bg: colors.accent.subtle,
        border: colors.accent.border,
        fg: colors.accent.primaryText,
      };
    case 'listener':
    default:
      return {
        text: 'LISTENER',
        bg: colors.bg.subtle,
        border: colors.border.subtle,
        fg: colors.text.secondary,
      };
  }
}

export interface RoomPreviewPeopleSectionProps {
  room: RoomDetail;
  isDraft: boolean;
  onOpenUserProfile: (userId: string) => void;
}

/**
 * Host card, active participant avatar stack, and Speakers on Stage list for Room Preview.
 */
export function RoomPreviewPeopleSection({
  room,
  isDraft,
  onOpenUserProfile,
}: RoomPreviewPeopleSectionProps) {
  const hostAvatar = getPresetAvatar(room.host.avatarId);
  const recentParticipants = room.recentParticipants ?? [];
  const overflowCount = Math.max(0, room.participantCount - recentParticipants.length);

  return (
    <View style={styles.wrap}>
      <Pressable
        onPress={() => onOpenUserProfile(room.host.id)}
        accessibilityRole="button"
        accessibilityLabel={`Open host profile ${room.host.displayName}`}
        style={({ pressed }) => [styles.hostCard, pressed && styles.pressed]}
      >
        <View style={styles.hostAvatarFrame}>
          <Image source={hostAvatar.image} style={styles.hostAvatar} />
          <View style={styles.crownPin}>
            <Crown size={11} strokeWidth={2.3} color={colors.text.inverse} />
          </View>
        </View>

        <View style={styles.hostCopy}>
          <View style={styles.hostLabelRow}>
            <Text style={styles.hostEyebrow}>HOSTED BY</Text>
            {room.host.isOnline ? (
              <View style={styles.onlinePill}>
                <View style={styles.onlineDot} />
                <Text style={styles.onlineText}>Online</Text>
              </View>
            ) : null}
          </View>
          <Text numberOfLines={1} style={styles.hostName}>
            {room.host.displayName}
          </Text>
          <Text numberOfLines={1} style={styles.hostHandle}>
            @{room.host.username}
          </Text>
        </View>

        <View style={styles.profilePill}>
          <Text style={styles.profilePillText}>Profile</Text>
          <ChevronRight size={14} strokeWidth={2.2} color={colors.text.primary} />
        </View>
      </Pressable>

      {recentParticipants.length > 0 ? (
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Users size={15} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
            <Text style={[styles.sectionEyebrow, tabularNums]}>
              IN THE ROOM ({room.participantCount})
            </Text>
            <Text style={[styles.listenerSub, tabularNums]}>
              {room.listenersCount} listening
            </Text>
          </View>

          <View style={styles.avatarStackRow}>
            {recentParticipants.map((person, index) => (
              <Pressable
                key={person.id}
                onPress={() => onOpenUserProfile(person.id)}
                accessibilityRole="button"
                accessibilityLabel={`Open profile for ${person.displayName}`}
                style={[styles.stackedAvatarWrap, index > 0 && { marginLeft: -10 }]}
              >
                <Image
                  source={getPresetAvatar(person.avatarId).image}
                  style={styles.stackedAvatar}
                />
              </Pressable>
            ))}

            {overflowCount > 0 ? (
              <View style={[styles.overflowBadge, { marginLeft: -8 }]}>
                <Text style={[styles.overflowText, tabularNums]}>+{overflowCount}</Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      <View style={styles.sectionCard}>
        <Text style={styles.sectionEyebrow}>SPEAKERS ON STAGE</Text>
        {room.speakers.length === 0 ? (
          <Text style={styles.emptySpeakers}>
            {isDraft
              ? 'Host seat 1 opens automatically when this draft goes live.'
              : 'No speakers are on stage yet — join as a listener and raise your hand.'}
          </Text>
        ) : (
          <View style={styles.speakerList}>
            {room.speakers.map((speaker) => {
              const badge = roleLabel(speaker.role);
              return (
                <Pressable
                  key={speaker.userId}
                  onPress={() => onOpenUserProfile(speaker.userId)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open profile of speaker ${speaker.displayName}`}
                  style={({ pressed }) => [styles.speakerRow, pressed && styles.pressed]}
                >
                  <Image
                    source={getPresetAvatar(speaker.avatarId).image}
                    style={styles.speakerAvatar}
                  />
                  <View style={styles.speakerCopy}>
                    <Text numberOfLines={1} style={styles.speakerName}>
                      {speaker.displayName}
                    </Text>
                    <Text numberOfLines={1} style={styles.speakerHandle}>
                      @{speaker.username}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.rolePill,
                      { backgroundColor: badge.bg, borderColor: badge.border },
                    ]}
                  >
                    {speaker.role === 'moderator' ? (
                      <Shield size={11} strokeWidth={2} color={badge.fg} />
                    ) : null}
                    <Text style={[styles.roleText, { color: badge.fg }]}>{badge.text}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.compact,
  },
  hostCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.glass,
    borderRadius: radii.lg,
    padding: spacing[2],
  },
  hostAvatarFrame: {
    position: 'relative',
  },
  hostAvatar: {
    width: 50,
    height: 50,
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.accent.highlight,
    backgroundColor: colors.bg.elevated,
  },
  crownPin: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 20,
    height: 20,
    borderRadius: radii.full,
    backgroundColor: colors.accent.highlight,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostCopy: {
    flex: 1,
    gap: 2,
  },
  hostLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hostEyebrow: {
    ...typography.overline,
    color: colors.accent.highlight,
  },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.status.live,
  },
  onlineText: {
    ...typography.micro,
    color: colors.status.live,
  },
  hostName: {
    ...typography.label,
    fontSize: 15,
    color: colors.text.primary,
  },
  hostHandle: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  profilePill: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
    borderRadius: radii.full,
    paddingHorizontal: spacing.compact,
  },
  profilePillText: {
    ...typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  sectionCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.lg,
    padding: spacing[2],
    gap: spacing.compact,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionEyebrow: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  listenerSub: {
    marginLeft: 'auto',
    ...typography.caption,
    color: colors.text.muted,
  },
  avatarStackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  stackedAvatarWrap: {
    borderRadius: radii.full,
    borderWidth: 2,
    borderColor: colors.bg.surface,
  },
  stackedAvatar: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
  },
  overflowBadge: {
    minWidth: 36,
    height: 36,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 2,
    borderColor: colors.bg.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  overflowText: {
    ...typography.micro,
    color: colors.text.primary,
  },
  emptySpeakers: {
    ...typography.body,
    color: colors.text.secondary,
  },
  speakerList: {
    gap: spacing[1],
  },
  speakerRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 8,
  },
  speakerAvatar: {
    width: 38,
    height: 38,
    borderRadius: radii.full,
    borderWidth: 1.5,
    borderColor: colors.accent.border,
    backgroundColor: colors.bg.canvas,
  },
  speakerCopy: {
    flex: 1,
  },
  speakerName: {
    ...typography.label,
    color: colors.text.primary,
  },
  speakerHandle: {
    ...typography.caption,
    color: colors.text.muted,
  },
  rolePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  roleText: {
    ...typography.micro,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
