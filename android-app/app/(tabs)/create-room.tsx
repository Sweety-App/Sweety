import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { type CoverImageId } from '@/constants/covers';
import { useSession } from '@/context/session';
import {
  type CreateRoomFieldErrors,
  CreateRoomFormSections,
} from '@/screens/create-room/CreateRoomFormSections';
import { CreateRoomStudioHero } from '@/screens/create-room/CreateRoomStudioHero';
import { CreateRoomSubmitPanel } from '@/screens/create-room/CreateRoomSubmitPanel';
import { api, getErrorMessage } from '@/services/api';
import { layoutTokens, spacing } from '@/theme';
import {
  DEFAULT_MAX_PARTICIPANTS,
  type HostLeavePolicy,
  type RoomCategory,
  createRoomSchema,
} from '@/types/api';

type CreateSubmitPayload = {
  title: string;
  category: RoomCategory;
  language?: string;
  isPublic: boolean;
  visibility: 'PUBLIC' | 'PRIVATE';
  topicNote?: string;
  description?: string;
  maxSpeakers: number;
  maxParticipants: number;
  hostLeavePolicy: HostLeavePolicy;
  coverImageId: CoverImageId | null;
  activateImmediately: boolean;
};

export default function CreateRoomScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeRoom, setActiveRoom } = useSession();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<RoomCategory>('general');
  const [isPublic, setIsPublic] = useState(true);
  const [coverImageId, setCoverImageId] = useState<CoverImageId | null>(null);
  const [maxSpeakers, setMaxSpeakers] = useState<number>(8);
  const [maxParticipants, setMaxParticipants] = useState<number>(DEFAULT_MAX_PARTICIPANTS);
  const [hostLeavePolicy, setHostLeavePolicy] = useState<HostLeavePolicy>('transfer');
  const [language, setLanguage] = useState('');
  const [fieldErrors, setFieldErrors] = useState<CreateRoomFieldErrors>({});
  const [submittingMode, setSubmittingMode] = useState<'live' | 'draft' | null>(null);

  const createMutation = useMutation({
    mutationFn: (payload: CreateSubmitPayload) => api.createRoom(payload),
    onSuccess: ({ room }, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      void queryClient.setQueryData(['room', room.id], { room });
      setSubmittingMode(null);
      if (variables.activateImmediately) {
        setActiveRoom({
          id: room.id,
          title: room.title,
          role: room.myRole ?? 'host',
          isMuted: room.myMuted,
          livekitRoomName: room.livekitRoomName,
        });
        router.replace({ pathname: '/room/[id]', params: { id: room.id } });
      } else {
        router.replace({ pathname: '/room/[id]/preview', params: { id: room.id } });
      }
    },
    onError: () => {
      setSubmittingMode(null);
    },
  });

  const resetSubmissionError = () => {
    if (createMutation.isError) {
      createMutation.reset();
    }
  };

  const handleCreate = (activateImmediately: boolean) => {
    if (createMutation.isPending) return;

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const trimmedLang = language.trim();

    const parsed = createRoomSchema.safeParse({
      title: trimmedTitle,
      description: trimmedDesc || undefined,
      topicNote: trimmedDesc || undefined,
      category,
      language: trimmedLang || undefined,
      isPublic,
      visibility: isPublic ? 'PUBLIC' : 'PRIVATE',
      maxSpeakers,
      maxParticipants,
      hostLeavePolicy,
      coverImageId,
      activateImmediately,
    });

    if (!parsed.success) {
      const nextErrors: CreateRoomFieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === 'title') nextErrors.title = issue.message;
        if (key === 'description' || key === 'topicNote') nextErrors.description = issue.message;
        if (key === 'language') nextErrors.language = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setSubmittingMode(activateImmediately ? 'live' : 'draft');
    createMutation.mutate({
      title: parsed.data.title,
      category: parsed.data.category,
      language: parsed.data.language,
      isPublic: parsed.data.isPublic,
      visibility: parsed.data.isPublic ? 'PUBLIC' : 'PRIVATE',
      topicNote: parsed.data.topicNote,
      description: parsed.data.description,
      maxSpeakers: parsed.data.maxSpeakers,
      maxParticipants: parsed.data.maxParticipants,
      hostLeavePolicy: parsed.data.hostLeavePolicy,
      coverImageId: parsed.data.coverImageId ?? null,
      activateImmediately: parsed.data.activateImmediately,
    });
  };

  const bottomPadding = activeRoom
    ? layoutTokens.mobile.tabScrollWithMiniBarClearance
    : layoutTokens.mobile.tabScrollBottomClearance;

  return (
    <StudioBackdrop>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.scroll, { paddingBottom: bottomPadding }]}
        >
          <CreateRoomStudioHero
            title={title}
            category={category}
            isPublic={isPublic}
            coverImageId={coverImageId}
            maxSpeakers={maxSpeakers}
            maxParticipants={maxParticipants}
          />

          <CreateRoomFormSections
            title={title}
            description={description}
            category={category}
            isPublic={isPublic}
            coverImageId={coverImageId}
            maxSpeakers={maxSpeakers}
            maxParticipants={maxParticipants}
            hostLeavePolicy={hostLeavePolicy}
            language={language}
            errors={fieldErrors}
            onChangeTitle={(val) => {
              setTitle(val);
              setFieldErrors((prev) => ({ ...prev, title: undefined }));
              resetSubmissionError();
            }}
            onChangeDescription={(val) => {
              setDescription(val);
              setFieldErrors((prev) => ({ ...prev, description: undefined }));
              resetSubmissionError();
            }}
            onSelectCategory={(next) => {
              setCategory(next);
              resetSubmissionError();
            }}
            onSelectVisibility={(next) => {
              setIsPublic(next);
              resetSubmissionError();
            }}
            onSelectCover={(next) => {
              setCoverImageId(next);
              resetSubmissionError();
            }}
            onSelectMaxSpeakers={(next) => {
              setMaxSpeakers(next);
              resetSubmissionError();
            }}
            onSelectMaxParticipants={(next) => {
              setMaxParticipants(next);
              resetSubmissionError();
            }}
            onSelectHostLeavePolicy={(next) => {
              setHostLeavePolicy(next);
              resetSubmissionError();
            }}
            onChangeLanguage={(val) => {
              setLanguage(val);
              setFieldErrors((prev) => ({ ...prev, language: undefined }));
              resetSubmissionError();
            }}
          />

          <CreateRoomSubmitPanel
            activeRoomTitle={activeRoom?.title ?? null}
            serverError={createMutation.isError ? getErrorMessage(createMutation.error) : null}
            submittingMode={createMutation.isPending ? submittingMode : null}
            onReturnToActiveRoom={() => {
              if (activeRoom) {
                router.push({ pathname: '/room/[id]', params: { id: activeRoom.id } });
              }
            }}
            onCreateAndGoLive={() => handleCreate(true)}
            onSaveDraftAndPreview={() => handleCreate(false)}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scroll: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    gap: spacing.compact,
  },
});
