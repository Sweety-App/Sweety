import React, { useCallback, useMemo } from 'react';
import { FlatList, type ListRenderItemInfo, StyleSheet, Text, View } from 'react-native';
import { Hand, Headphones, Mic } from 'lucide-react-native';
import {
  colors,
  iconTokens,
  layoutTokens,
  radii,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import type { VoiceParticipantState } from '@/services/voice/voice.types';
import { ParticipantAvatar } from './ParticipantAvatar';

export interface ParticipantListProps {
  stageParticipants: VoiceParticipantState[];
  listeners: VoiceParticipantState[];
  listenersCount?: number;
  onSelectParticipant?: (participant: VoiceParticipantState) => void;
  ListFooterComponent?: React.ReactElement | null;
}

const StageTile = React.memo(function StageTile({
  item,
  onSelect,
}: {
  item: VoiceParticipantState;
  onSelect?: (participant: VoiceParticipantState) => void;
}) {
  const handlePress = useCallback(() => {
    onSelect?.(item);
  }, [item, onSelect]);

  return (
    <View style={styles.stageTileWrapper}>
      <ParticipantAvatar
        displayName={item.displayName}
        avatarId={item.avatarId}
        role={item.role}
        isMuted={item.isMuted}
        isSpeaking={item.isSpeaking}
        audioLevel={item.audioLevel}
        isLocal={item.isLocal}
        onPress={onSelect ? handlePress : undefined}
      />
    </View>
  );
});

const ListenerChip = React.memo(function ListenerChip({
  item,
  onSelect,
}: {
  item: VoiceParticipantState;
  onSelect?: (participant: VoiceParticipantState) => void;
}) {
  const handlePress = useCallback(() => {
    onSelect?.(item);
  }, [item, onSelect]);

  return (
    <View style={styles.listenerTileWrapper}>
      <ParticipantAvatar
        displayName={item.displayName}
        avatarId={item.avatarId}
        role={item.role}
        isMuted
        isSpeaking={false}
        hasRaisedHand={Boolean(item.hasRaisedHand)}
        isLocal={item.isLocal}
        compact
        onPress={onSelect ? handlePress : undefined}
      />
    </View>
  );
});

const keyExtractor = (item: VoiceParticipantState) =>
  item.identity || item.userId || item.username;

/**
 * Virtualized Live Voice Room stage and audience lists using `FlatList` + `React.memo`.
 * Features a large spotlight Host tile above the moderator/speaker grid and a horizontal
 * Audience strip highlighting raised hands.
 */
export const ParticipantList = React.memo(function ParticipantList({
  stageParticipants,
  listeners,
  listenersCount,
  onSelectParticipant,
  ListFooterComponent = null,
}: ParticipantListProps) {
  const hostParticipant = useMemo(
    () => stageParticipants.find((p) => p.role === 'host') ?? null,
    [stageParticipants],
  );

  const stageSpeakersAndMods = useMemo(
    () =>
      hostParticipant
        ? stageParticipants.filter((p) => p.userId !== hostParticipant.userId)
        : stageParticipants,
    [hostParticipant, stageParticipants],
  );

  const raisedHandCount = useMemo(
    () => listeners.filter((l) => Boolean(l.hasRaisedHand)).length,
    [listeners],
  );

  const renderStageItem = useCallback(
    ({ item }: ListRenderItemInfo<VoiceParticipantState>) => (
      <StageTile item={item} onSelect={onSelectParticipant} />
    ),
    [onSelectParticipant],
  );

  const renderListenerItem = useCallback(
    ({ item }: ListRenderItemInfo<VoiceParticipantState>) => (
      <ListenerChip item={item} onSelect={onSelectParticipant} />
    ),
    [onSelectParticipant],
  );

  const effectiveListenerTotal = listenersCount ?? listeners.length;

  return (
    <FlatList
      data={stageSpeakersAndMods}
      keyExtractor={keyExtractor}
      renderItem={renderStageItem}
      numColumns={2}
      columnWrapperStyle={styles.stageColumnWrapper}
      contentContainerStyle={styles.listContent}
      showsVerticalScrollIndicator={false}
      initialNumToRender={12}
      maxToRenderPerBatch={10}
      windowSize={5}
      removeClippedSubviews
      ListHeaderComponent={
        <View style={styles.stageHeaderWrap}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleGroup}>
              <Mic size={14} strokeWidth={iconTokens.strokeWidth} color={colors.status.live} />
              <Text style={[styles.sectionTitle, tabularNums]}>
                ON STAGE ({stageParticipants.length})
              </Text>
            </View>
            <Text style={styles.sectionHint}>Tap anyone for profile or actions</Text>
          </View>

          {hostParticipant ? (
            <View style={styles.hostSpotlightWrap}>
              <ParticipantAvatar
                displayName={hostParticipant.displayName}
                avatarId={hostParticipant.avatarId}
                role={hostParticipant.role}
                isMuted={hostParticipant.isMuted}
                isSpeaking={hostParticipant.isSpeaking}
                audioLevel={hostParticipant.audioLevel}
                isLocal={hostParticipant.isLocal}
                featuredHost
                onPress={
                  onSelectParticipant ? () => onSelectParticipant(hostParticipant) : undefined
                }
              />
            </View>
          ) : null}
        </View>
      }
      ListFooterComponent={
        <View style={styles.footerWrap}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleGroup}>
              <Headphones size={14} strokeWidth={iconTokens.strokeWidth} color={colors.accent.primaryText} />
              <Text style={[styles.sectionTitle, tabularNums]}>
                AUDIENCE ({effectiveListenerTotal})
              </Text>
            </View>

            {raisedHandCount > 0 ? (
              <View style={styles.handSummaryPill}>
                <Hand size={12} strokeWidth={2} color={colors.accent.primaryText} />
                <Text style={[styles.handSummaryText, tabularNums]}>
                  {raisedHandCount} raised
                </Text>
              </View>
            ) : null}
          </View>

          {listeners.length > 0 ? (
            <FlatList
              data={listeners}
              keyExtractor={keyExtractor}
              renderItem={renderListenerItem}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.listenerListContent}
              initialNumToRender={10}
              maxToRenderPerBatch={8}
              windowSize={3}
              removeClippedSubviews
            />
          ) : (
            <View style={styles.emptyListenersCard}>
              <Text style={styles.emptyListenersText}>
                {effectiveListenerTotal > 0
                  ? `${effectiveListenerTotal} listeners tuned in quietly`
                  : 'Listeners who join silently appear along this row'}
              </Text>
            </View>
          )}

          {ListFooterComponent}
        </View>
      }
    />
  );
});

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing[3],
    gap: spacing.compact,
  },
  stageHeaderWrap: {
    gap: spacing.compact,
    marginBottom: 4,
  },
  hostSpotlightWrap: {
    width: '100%',
  },
  stageColumnWrapper: {
    gap: spacing.compact,
  },
  stageTileWrapper: {
    flex: 1,
    marginBottom: spacing.xs,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[1],
    marginTop: spacing.xs,
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    ...typography.overline,
    color: colors.text.secondary,
  },
  sectionHint: {
    ...typography.caption,
    fontSize: 11,
    color: colors.text.muted,
  },
  handSummaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.accent.subtle,
    borderWidth: 1,
    borderColor: colors.accent.border,
    borderRadius: radii.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  handSummaryText: {
    ...typography.micro,
    color: colors.accent.primaryText,
  },
  footerWrap: {
    marginTop: spacing[1],
    gap: spacing.compact,
  },
  listenerListContent: {
    gap: spacing[1],
    paddingVertical: spacing.xs,
  },
  listenerTileWrapper: {
    width: 108,
  },
  emptyListenersCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing.compact,
  },
  emptyListenersText: {
    ...typography.caption,
    color: colors.text.muted,
  },
});
