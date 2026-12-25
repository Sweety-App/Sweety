import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Heart, Send } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AvatarWithPresence, StateView } from '@/components/tweo';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import { brandColors, colors, fontWeights, radii, shadows, spacing, tabularNums, typography } from '@/theme';
import type { MomentPostItem } from '@/types/api';

export default function MomentsFeedScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { user } = useSession();

  const [feed, setFeed] = useState<'all' | 'following' | 'mine'>('all');
  const [draft, setDraft] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const momentsQuery = useInfiniteQuery({
    queryKey: ['moments', feed],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.listMoments({ feed, cursor: pageParam, limit: 20 }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const createMutation = useMutation({
    mutationFn: () => api.createMoment({ body: draft.trim(), visibility: 'PUBLIC' }),
    onSuccess: () => {
      setDraft('');
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ['moments'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const likeMutation = useMutation({
    mutationFn: async (item: MomentPostItem) =>
      item.isLikedByMe ? api.unlikeMoment(item.id) : api.likeMoment(item.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['moments'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => setErrorMsg(getErrorMessage(err)),
  });

  const moments = useMemo(() => {
    const merged: MomentPostItem[] = [];
    const seen = new Set<string>();
    for (const p of momentsQuery.data?.pages ?? []) {
      for (const m of p.moments) {
        if (!seen.has(m.id)) {
          seen.add(m.id);
          merged.push(m);
        }
      }
    }
    return merged;
  }, [momentsQuery.data]);

  const renderMoment = ({ item }: { item: MomentPostItem }) => (
    <View style={styles.card}>
      <Pressable
        onPress={() => router.push({ pathname: '/users/[id]', params: { id: item.author.id } })}
        style={styles.authorRow}
      >
        <AvatarWithPresence name={item.author.displayName} avatarId={item.author.avatarId} size={42} />
        <View style={styles.authorInfo}>
          <Text style={styles.authorName}>{item.author.displayName}</Text>
          <Text style={styles.authorMeta}>
            @{item.author.username} · {new Date(item.createdAt).toLocaleDateString()}
          </Text>
        </View>
      </Pressable>

      <Text style={styles.bodyText}>{item.body}</Text>

      <View style={styles.actionsRow}>
        <Pressable
          disabled={likeMutation.isPending}
          onPress={() => likeMutation.mutate(item)}
          style={[styles.likeBtn, item.isLikedByMe && styles.likeBtnActive]}
        >
          <Heart
            size={15}
            color={item.isLikedByMe ? '#B80D48' : colors.text.secondary}
            fill={item.isLikedByMe ? '#B80D48' : 'none'}
          />
          <Text style={[styles.likeCount, tabularNums, item.isLikedByMe && { color: '#B80D48' }]}>
            {item.likesCount}
          </Text>
        </Pressable>
        {item.author.id !== user?.id ? (
          <Text style={styles.hintMeta}>Tap heart to like</Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
          style={styles.backBtn}
        >
          <ArrowLeft size={20} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Moments</Text>
          <Text style={styles.headerSub}>Share updates and like friends' posts</Text>
        </View>
      </View>

      <View style={styles.composerCard}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Share a quick moment with the Tweo community..."
          placeholderTextColor={colors.text.muted}
          multiline
          maxLength={500}
          style={styles.composerInput}
        />
        <Pressable
          disabled={draft.trim().length === 0 || createMutation.isPending}
          onPress={() => createMutation.mutate()}
          style={[styles.postBtn, (draft.trim().length === 0 || createMutation.isPending) && { opacity: 0.5 }]}
        >
          {createMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Send size={14} color="#FFFFFF" />
              <Text style={styles.postBtnText}>Post</Text>
            </>
          )}
        </Pressable>
      </View>

      {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

      <View style={styles.tabsRow}>
        {(['all', 'following', 'mine'] as const).map((tab) => (
          <Pressable
            key={tab}
            onPress={() => setFeed(tab)}
            style={[styles.tabChip, feed === tab && styles.tabChipActive]}
          >
            <Text style={[styles.tabText, feed === tab && styles.tabTextActive]}>
              {tab === 'all' ? 'For You' : tab === 'following' ? 'Following' : 'My Moments'}
            </Text>
          </Pressable>
        ))}
      </View>

      {momentsQuery.isPending ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={brandColors.primary} />
        </View>
      ) : momentsQuery.isError ? (
        <View style={styles.center}>
          <StateView
            kind="error"
            title="Could not load Moments"
            body={getErrorMessage(momentsQuery.error)}
            actionLabel="Retry"
            onAction={() => void momentsQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={moments}
          keyExtractor={(item) => item.id}
          renderItem={renderMoment}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          onEndReached={() => {
            if (momentsQuery.hasNextPage && !momentsQuery.isFetchingNextPage) {
              void momentsQuery.fetchNextPage();
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={momentsQuery.isRefetching}
              onRefresh={() => void momentsQuery.refetch()}
              tintColor={brandColors.primary}
            />
          }
          ListEmptyComponent={
            <StateView
              kind="empty"
              title="No moments yet"
              body="Post the first moment above and share what you're listening to or playing."
            />
          }
        />
      )}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10, gap: 10 },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  headerTitle: { ...typography.h2, color: colors.text.primary },
  headerSub: { ...typography.caption, color: colors.text.secondary },
  composerCard: {
    marginHorizontal: 16,
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 12,
    gap: 10,
    ...shadows.card,
  },
  composerInput: { ...typography.body, color: colors.text.primary, minHeight: 54, textAlignVertical: 'top' },
  postBtn: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: brandColors.primary,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radii.md,
  },
  postBtnText: { ...typography.label, color: '#FFFFFF' },
  errorText: { color: colors.status.danger, marginHorizontal: 16, marginTop: 6, ...typography.caption },
  tabsRow: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  tabChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  tabChipActive: { backgroundColor: brandColors.secondaryBg, borderColor: brandColors.primary },
  tabText: { ...typography.caption, fontWeight: fontWeights.bold, color: colors.text.secondary },
  tabTextActive: { color: brandColors.primary },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  list: { paddingHorizontal: 16, gap: 10 },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 14,
    gap: 10,
  },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  authorInfo: { flex: 1 },
  authorName: { ...typography.label, color: colors.text.primary },
  authorMeta: { ...typography.micro, color: colors.text.muted },
  bodyText: { ...typography.body, color: colors.text.primary },
  actionsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  likeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.bg.subtle,
  },
  likeBtnActive: { backgroundColor: '#FDE8EF' },
  likeCount: { ...typography.caption, fontWeight: fontWeights.bold, color: colors.text.secondary },
  hintMeta: { ...typography.micro, color: colors.text.muted },
});
