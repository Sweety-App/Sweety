import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, Radio, Shield, Users, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { StateView } from '@/components/tweo';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { openSpaceVoiceSession } from '@/services/directJoin';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  shadows,
  spacing,
  tabularNums,
  typography,
} from '@/theme';
import { createFamilySchema, type FamilySummary, type SpaceVisibility } from '@/types/api';

export default function FamilyDirectoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { setActiveRoom } = useSession();
  const { create = '' } = useLocalSearchParams<{ create?: string }>();

  const [tab, setTab] = useState<'all' | 'mine'>('all');
  const [createOpen, setCreateOpen] = useState(create === '1');
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<SpaceVisibility>('PUBLIC');
  const [busyFamilyId, setBusyFamilyId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const familiesQuery = useInfiniteQuery({
    queryKey: ['families', 'list', tab],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.listFamilies({
        mine: tab === 'mine',
        cursor: pageParam,
        limit: 15,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const parsedCreate = createFamilySchema.safeParse({
    name,
    tag: tag.trim() || undefined,
    description: description.trim() || undefined,
    visibility,
  });

  const createFamilyMutation = useMutation({
    mutationFn: () => {
      if (!parsedCreate.success) {
        throw new Error(parsedCreate.error.issues[0]?.message ?? 'Invalid Family details.');
      }
      return api.createFamily(parsedCreate.data);
    },
    onSuccess: (res) => {
      setCreateOpen(false);
      setName('');
      setTag('');
      setDescription('');
      void queryClient.invalidateQueries({ queryKey: ['families'] });
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      router.push({ pathname: '/family/[familyId]', params: { familyId: res.family.id } });
    },
  });

  const joinFamilyMutation = useMutation({
    mutationFn: (familyId: string) => api.joinFamily(familyId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['families'] });
      router.push({ pathname: '/family/[familyId]', params: { familyId: res.family.id } });
    },
  });

  const families = useMemo(() => {
    const pages = familiesQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const out: FamilySummary[] = [];
    for (const p of pages) {
      for (const f of p.families) {
        if (!seen.has(f.id)) {
          seen.add(f.id);
          out.push(f);
        }
      }
    }
    return out;
  }, [familiesQuery.data]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await familiesQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  }, [familiesQuery]);

  const renderFamilyItem = ({ item }: { item: FamilySummary }) => (
    <Pressable
      onPress={() => router.push({ pathname: '/family/[familyId]', params: { familyId: item.id } })}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <View style={styles.cardTop}>
        <SoftGradientSurface
          colors={gradients.heroBerry.colors}
          start={gradients.heroBerry.start}
          end={gradients.heroBerry.end}
          borderRadius={radii.md}
          style={styles.tagSquare}
        >
          <Text style={styles.tagSquareText}>{item.tag?.slice(0, 3).toUpperCase() || 'FAM'}</Text>
        </SoftGradientSurface>
        <View style={styles.cardCopy}>
          <View style={styles.titleRow}>
            <Text style={styles.familyName} numberOfLines={1}>
              {item.name}
            </Text>
            {item.myRole ? (
              <View style={styles.roleBadge}>
                <Text style={styles.roleBadgeText}>{item.myRole}</Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.familyMeta, tabularNums]}>
            Owner @{item.owner.username} · {item.memberCount}/{item.maxMembers} members
          </Text>
        </View>
      </View>

      {item.description ? (
        <Text style={styles.familyDesc} numberOfLines={2}>
          {item.description}
        </Text>
      ) : null}

      <View style={styles.cardBottom}>
        {item.hasActiveSession && item.activeSessionId ? (
          <Pressable
            disabled={busyFamilyId === item.id}
            onPress={() =>
              void openSpaceVoiceSession({
                spaceId: item.spaceId,
                familyId: item.id,
                activeSessionId: item.activeSessionId,
                router,
                queryClient,
                setActiveRoom,
                onBusyChange: (busy) =>
                  setBusyFamilyId((curr) => (busy ? item.id : curr === item.id ? null : curr)),
                onError: (msg) => Alert.alert('Unable to join session', msg),
              })
            }
            style={[styles.liveChip, busyFamilyId === item.id && { opacity: 0.72 }]}
          >
            {busyFamilyId === item.id ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Radio size={13} color="#FFFFFF" />
            )}
            <Text style={styles.liveChipText}>
              {busyFamilyId === item.id ? 'Entering...' : 'Join Live Family Voice'}
            </Text>
          </Pressable>
        ) : null}

        {!item.myRole ? (
          <Pressable
            onPress={() => joinFamilyMutation.mutate(item.id)}
            style={styles.joinBtn}
          >
            <Users size={13} color={brandColors.secondaryText} />
            <Text style={styles.joinBtnText}>Join Family</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => router.push({ pathname: '/family/[familyId]', params: { familyId: item.id } })}
            style={styles.openBtn}
          >
            <Text style={styles.openBtnText}>Open Lounge</Text>
          </Pressable>
        )}
      </View>
    </Pressable>
  );

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
          style={styles.backBtn}
        >
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Families</Text>
          <Text style={styles.headerSub}>Permanent tagged squads & private voice lounges</Text>
        </View>
        <Pressable onPress={() => setCreateOpen(true)}>
          <SoftGradientSurface
            colors={gradients.heroBerry.colors}
            start={gradients.heroBerry.start}
            end={gradients.heroBerry.end}
            borderRadius={radii.md}
            style={styles.createIconBtn}
          >
            <Plus size={18} color="#FFFFFF" />
          </SoftGradientSurface>
        </Pressable>
      </View>

      <View style={styles.tabsRow}>
        {(
          [
            { key: 'all', label: 'All Families' },
            { key: 'mine', label: 'My Families' },
          ] as const
        ).map((item) => (
          <Pressable
            key={item.key}
            onPress={() => setTab(item.key)}
            style={[styles.tabPill, tab === item.key && styles.tabPillActive]}
          >
            <Text style={[styles.tabText, tab === item.key && styles.tabTextActive]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <FlatList
        data={families}
        keyExtractor={(f) => f.id}
        renderItem={renderFamilyItem}
        contentContainerStyle={styles.listContent}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (familiesQuery.hasNextPage && !familiesQuery.isFetchingNextPage) {
            void familiesQuery.fetchNextPage();
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={brandColors.primary}
          />
        }
        ListEmptyComponent={
          familiesQuery.isPending ? (
            <StateView kind="loading" rows={4} />
          ) : familiesQuery.isError ? (
            <StateView
              kind="error"
              title="Could not load Families"
              body={getErrorMessage(familiesQuery.error)}
              actionLabel="Retry"
              onAction={() => void familiesQuery.refetch()}
            />
          ) : (
            <StateView
              kind="empty"
              icon={<Shield size={24} color={brandColors.primary} />}
              title="No Families yet"
              body="Create your own Family Space with a squad tag, announcements, and dedicated live voice stages."
              actionLabel="Create Family"
              onAction={() => setCreateOpen(true)}
            />
          )
        }
        ListFooterComponent={
          familiesQuery.isFetchingNextPage ? (
            <View style={styles.footerLoader}>
              <ActivityIndicator color={brandColors.primary} />
            </View>
          ) : undefined
        }
      />

      <Modal
        visible={createOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setCreateOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setCreateOpen(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <SoftGradientSurface
              colors={gradients.heroBerry.colors}
              start={gradients.heroBerry.start}
              end={gradients.heroBerry.end}
              borderRadius={radii.md}
              style={styles.modalHero}
            >
              <Text style={styles.modalHeroTitle}>Create Family Space</Text>
              <Pressable onPress={() => setCreateOpen(false)} style={styles.closeBtn}>
                <X size={16} color="#FFFFFF" />
              </Pressable>
            </SoftGradientSurface>

            {createFamilyMutation.isError ? (
              <Text style={styles.errorText}>{getErrorMessage(createFamilyMutation.error)}</Text>
            ) : null}

            <Text style={styles.label}>Family Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Night Owls Squad"
              placeholderTextColor={colors.text.muted}
              style={styles.input}
            />

            <Text style={styles.label}>Squad Tag (2-12 chars)</Text>
            <TextInput
              value={tag}
              onChangeText={setTag}
              placeholder="e.g. OWLS"
              maxLength={12}
              placeholderTextColor={colors.text.muted}
              style={styles.input}
            />

            <Text style={styles.label}>Description</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="What brings this Family together?"
              multiline
              placeholderTextColor={colors.text.muted}
              style={[styles.input, { minHeight: 74 }]}
            />

            <View style={styles.visRow}>
              {(['PUBLIC', 'PRIVATE'] as const).map((v) => (
                <Pressable
                  key={v}
                  onPress={() => setVisibility(v)}
                  style={[styles.visChoice, visibility === v && styles.visChoiceActive]}
                >
                  <Text style={styles.visChoiceText}>{v}</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              disabled={!parsedCreate.success || createFamilyMutation.isPending}
              onPress={() => createFamilyMutation.mutate()}
              style={[styles.submitBtn, !parsedCreate.success && styles.disabledBtn]}
            >
              <Text style={styles.submitText}>
                {createFamilyMutation.isPending ? 'Creating...' : 'Create Family Space'}
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.compact,
    paddingHorizontal: spacing[2],
    paddingBottom: spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  headerTitle: { ...typography.h2, color: colors.text.primary },
  headerSub: { ...typography.caption, color: colors.text.secondary },
  createIconBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabsRow: {
    flexDirection: 'row',
    gap: spacing[1],
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
  },
  tabPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  tabPillActive: {
    backgroundColor: brandColors.primary,
    borderColor: brandColors.primary,
  },
  tabText: { ...typography.caption, fontWeight: fontWeights.semibold, color: colors.text.secondary },
  tabTextActive: { color: '#FFFFFF' },
  listContent: { padding: spacing[2], gap: spacing.compact, paddingBottom: spacing[4] },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing[2],
    gap: spacing.compact,
    shadowColor: shadows.card.shadowColor,
    shadowOffset: shadows.card.shadowOffset,
    shadowOpacity: shadows.card.shadowOpacity,
    shadowRadius: shadows.card.shadowRadius,
    elevation: shadows.card.androidElevation,
  },
  cardPressed: { borderColor: brandColors.primary, opacity: 0.94 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.compact },
  tagSquare: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  tagSquareText: { ...typography.label, color: '#FFFFFF' },
  cardCopy: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  familyName: { ...typography.h3, color: colors.text.primary, flexShrink: 1 },
  roleBadge: {
    backgroundColor: brandColors.secondaryBg,
    borderRadius: radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  roleBadgeText: { ...typography.micro, color: brandColors.secondaryText },
  familyMeta: { ...typography.caption, color: colors.text.secondary },
  familyDesc: { ...typography.body, color: colors.text.secondary },
  cardBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.live,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  liveChipText: { ...typography.caption, fontWeight: fontWeights.bold, color: '#FFFFFF' },
  joinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: brandColors.secondaryBg,
    borderColor: brandColors.secondaryBorder,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  joinBtnText: { ...typography.caption, fontWeight: fontWeights.bold, color: brandColors.secondaryText },
  openBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  openBtnText: { ...typography.caption, fontWeight: fontWeights.semibold, color: colors.text.primary },
  footerLoader: { paddingVertical: spacing[2], alignItems: 'center' },
  modalBackdrop: { flex: 1, backgroundColor: colors.bg.overlay, justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    padding: spacing[2],
    gap: spacing.compact,
  },
  modalHero: {
    padding: spacing.compact,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalHeroTitle: { ...typography.h3, color: '#FFFFFF' },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: { ...typography.caption, color: colors.status.danger },
  label: { ...typography.caption, fontWeight: fontWeights.semibold, color: colors.text.secondary },
  input: {
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    ...typography.body,
    color: colors.text.primary,
  },
  visRow: { flexDirection: 'row', gap: 8 },
  visChoice: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    backgroundColor: colors.bg.canvas,
  },
  visChoiceActive: { backgroundColor: brandColors.secondaryBg, borderColor: brandColors.primary },
  visChoiceText: { ...typography.label, color: brandColors.secondaryText },
  submitBtn: {
    height: 48,
    borderRadius: radii.md,
    backgroundColor: brandColors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  disabledBtn: { opacity: 0.5 },
  submitText: { ...typography.label, color: '#FFFFFF' },
});
