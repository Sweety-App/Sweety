import React, { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { spacing } from '@/constants/theme';
import { type AvatarId, isValidAvatarId, updateProfileSchema } from '@/types/api';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  AppInput,
  AvatarSelector,
  ErrorState,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function EditProfileScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, setUser } = useSession();

  const initialAvatarId: AvatarId | null = isValidAvatarId(user?.avatarId) ? user.avatarId : null;

  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [avatarId, setAvatarId] = useState<AvatarId | null>(initialAvatarId);

  const parsed = updateProfileSchema.safeParse({
    username: username.trim(),
    displayName: displayName.trim(),
    bio: bio.trim(),
    avatarId,
  });

  const isDirty =
    username.trim().toLowerCase() !== (user?.username ?? '').toLowerCase() ||
    displayName.trim() !== (user?.displayName ?? '') ||
    bio.trim() !== (user?.bio ?? '') ||
    avatarId !== initialAvatarId;

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('No active session.');
      if (!avatarId) throw new Error('Please choose an avatar.');
      return api.updateMe({
        username: username.trim().toLowerCase(),
        displayName: displayName.trim(),
        bio: bio.trim(),
        avatarId,
      });
    },
    onSuccess: (updated) => {
      setUser(updated);
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      void queryClient.invalidateQueries({ queryKey: ['users', updated.id] });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      router.back();
    },
  });

  if (!user) {
    return (
      <ScreenShell>
        <ScreenHeader title="Edit Profile" fallbackRoute="/(tabs)/profile" />
        <ErrorState
          title="No active profile"
          message="Sign in again to edit your profile details."
          onRetry={() => router.replace('/(auth)/welcome')}
        />
      </ScreenShell>
    );
  }

  const fieldErrors =
    saveMutation.error instanceof ApiError ? saveMutation.error.fieldErrors : undefined;

  return (
    <ScreenShell>
      <ScreenHeader title="Edit Profile" fallbackRoute="/(tabs)/profile" />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {saveMutation.isError && !fieldErrors ? (
          <StatusBanner tone="danger" message={getErrorMessage(saveMutation.error)} />
        ) : null}

        <AvatarSelector
          value={avatarId}
          onChange={setAvatarId}
          previewName={displayName.trim() || username.trim() || 'Your profile'}
        />

        <AppInput
          label="Username"
          value={username}
          onChangeText={(text) => setUsername(text.replace(/[^a-zA-Z0-9_]/g, ''))}
          autoCapitalize="none"
          maxLength={24}
          error={fieldErrors?.username}
        />

        <AppInput
          label="Display name"
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={40}
          error={fieldErrors?.displayName}
        />

        <AppInput
          label="Bio"
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={240}
          placeholder="Tell others a bit about your interests..."
          error={fieldErrors?.bio}
        />

        <AppButton
          label="Save Changes"
          size="lg"
          disabled={!parsed.success || !isDirty}
          loading={saveMutation.isPending}
          onPress={() => saveMutation.mutate()}
        />
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
    paddingBottom: spacing[6],
  },
});
