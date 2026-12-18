import React, { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { SpeakerRequestCard } from '@/screens/speaker-requests/SpeakerRequestCard';
import { SpeakerRequestsHeader } from '@/screens/speaker-requests/SpeakerRequestsHeader';
import {
  SpeakerRequestsEmptyIllustration,
  SpeakerRequestsErrorCard,
} from '@/screens/speaker-requests/SpeakerRequestsStates';
import { api, getErrorMessage } from '@/services/api';
import { colors, iconTokens, layoutTokens, radii, spacing, typography } from '@/theme';

export default function SpeakerRequestsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const [actionError, setActionError] = useState<string | null>(null);
  const [actingRequest, setActingRequest] = useState<{
    id: string;
    kind: 'approve' | 'reject';
  } | null>(null);

  const requestsQuery = useQuery({
    queryKey: ['room', id, 'requests'],
    queryFn: () => api.listSpeakerRequests(id),
    enabled: Boolean(id),
    refetchInterval: 4000,
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['room', id, 'requests'] });
    void queryClient.invalidateQueries({ queryKey: ['room', id] });
    void queryClient.invalidateQueries({ queryKey: ['room', id, 'participants'] });
  };

  const approveMutation = useMutation({
    mutationFn: (requestId: string) => api.approveSpeakerRequest(id, requestId),
    onMutate: (requestId) => {
      setActionError(null);
      setActingRequest({ id: requestId, kind: 'approve' });
    },
    onSuccess: invalidateAll,
    onError: (e) => setActionError(getErrorMessage(e)),
    onSettled: () => setActingRequest(null),
  });

  const rejectMutation = useMutation({
    mutationFn: (requestId: string) => api.rejectSpeakerRequest(id, requestId),
    onMutate: (requestId) => {
      setActionError(null);
      setActingRequest({ id: requestId, kind: 'reject' });
    },
    onSuccess: invalidateAll,
    onError: (e) => setActionError(getErrorMessage(e)),
    onSettled: () => setActingRequest(null),
  });

  const openSeats = requestsQuery.data?.openSeats ?? 0;
  const maxSpeakers = requestsQuery.data?.maxSpeakers ?? 8;
  const requests = requestsQuery.data?.requests ?? [];
  const isBusyAny = approveMutation.isPending || rejectMutation.isPending;

  return (
    <StudioBackdrop variant="stage">
      <StatusBar style="light" />
      <SpeakerRequestsHeader
        openSeats={openSeats}
        maxSpeakers={maxSpeakers}
        queueCount={requests.length}
        onBack={() =>
          router.canGoBack()
            ? router.back()
            : router.replace({ pathname: '/room/[id]', params: { id } })
        }
      />

      {actionError ? (
        <View style={styles.errorBanner}>
          <AlertCircle size={15} strokeWidth={iconTokens.strokeWidth} color="#FCA5A5" />
          <Text style={styles.errorBannerText}>{actionError}</Text>
        </View>
      ) : null}

      {requestsQuery.isPending ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.brand.accent} />
          <Text style={styles.loadingText}>Checking hand-raise queue...</Text>
        </View>
      ) : requestsQuery.isError ? (
        <View style={styles.listPad}>
          <SpeakerRequestsErrorCard
            message={getErrorMessage(requestsQuery.error)}
            onRetry={() => void requestsQuery.refetch()}
          />
        </View>
      ) : (
        <FlatList
          data={requests}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listPad,
            requests.length === 0 && styles.emptyGrow,
          ]}
          renderItem={({ item }) => (
            <SpeakerRequestCard
              item={item}
              openSeats={openSeats}
              isApprovingThis={
                actingRequest?.id === item.id && actingRequest.kind === 'approve'
              }
              isRejectingThis={
                actingRequest?.id === item.id && actingRequest.kind === 'reject'
              }
              isBusyAny={isBusyAny}
              onOpenProfile={(userId) =>
                router.push({ pathname: '/users/[id]', params: { id: userId } })
              }
              onApprove={(reqId) => approveMutation.mutate(reqId)}
              onDecline={(reqId) => rejectMutation.mutate(reqId)}
            />
          )}
          refreshControl={
            <RefreshControl
              refreshing={requestsQuery.isRefetching}
              onRefresh={invalidateAll}
              tintColor={colors.brand.accent}
              colors={[colors.brand.primary, colors.brand.accent]}
              progressBackgroundColor={colors.stage.elevated}
            />
          }
          ListEmptyComponent={<SpeakerRequestsEmptyIllustration />}
        />
      )}
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  errorBanner: {
    marginHorizontal: layoutTokens.mobile.screenGutter,
    marginBottom: spacing[1],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(185, 28, 28, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.38)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.compact,
    paddingVertical: 9,
  },
  errorBannerText: {
    flex: 1,
    ...typography.caption,
    color: '#FCA5A5',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.compact,
  },
  loadingText: {
    ...typography.caption,
    color: colors.stage.textSecondary,
  },
  listPad: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingBottom: spacing[6],
    gap: spacing.compact,
  },
  emptyGrow: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
