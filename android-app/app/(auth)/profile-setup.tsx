import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { colors, spacing, typography } from '@/constants/theme';
import { type AvatarId, isValidAvatarId, updateProfileSchema } from '@/types/api';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { useSession } from '@/context/session';
import {
  AppButton,
  AppInput,
  AvatarSelector,
  ScreenHeader,
  ScreenShell,
  StatusBanner,
} from '@/components/ui';

export default function ProfileSetupScreen() {
  const router = useRouter();
  const { isHydrated, hasStoredCredentials, user, setUser, signOut } = useSession();

  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(
    user?.displayName && user.displayName !== 'New Member' ? user.displayName : '',
  );
  const [bio, setBio] = useState(user?.bio ?? '');
  const [avatarId, setAvatarId] = useState<AvatarId | null>(
    user?.profileCompleted && isValidAvatarId(user?.avatarId) ? user.avatarId : null,
  );

  const parsed = updateProfileSchema.safeParse({
    username: username.trim(),
    displayName: displayName.trim(),
    bio: bio.trim(),
    avatarId,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!avatarId) {
        throw new Error('Please choose an avatar.');
      }
      return api.updateMe({
        username: username.trim().toLowerCase(),
        displayName: displayName.trim(),
        bio: bio.trim(),
        avatarId,
      });
    },
    onSuccess: (updated) => {
      setUser(updated);
      router.replace('/(tabs)/discover');
    },
  });

  const apiFieldErrors =
    saveMutation.error instanceof ApiError ? saveMutation.error.fieldErrors : undefined;

  if (isHydrated && !hasStoredCredentials) {
    return <Redirect href="/(auth)" />;
  }

  return (
    <ScreenShell>
      <ScreenHeader
        title="Set up your profile"
        showBack={false}
        right={
          <AppButton
            label="Sign out"
            variant="ghost"
            size="sm"
            onPress={() => {
              void signOut().then(() => router.replace('/(auth)'));
            }}
          />
        }
      />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>
          Choose an avatar, handle, and display name so others can recognize you in voice rooms and
          messages.
        </Text>

        {saveMutation.isError && !apiFieldErrors ? (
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
          placeholder="alex_chen"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={24}
          helperText="3–24 letters, numbers, or underscores."
          error={apiFieldErrors?.username}
        />

        <AppInput
          label="Display name"
          value={displayName}
          onChangeText={setDisplayName}
          placeholder="Alex Chen"
          maxLength={40}
          error={apiFieldErrors?.displayName}
        />

        <AppInput
          label="Bio (optional)"
          value={bio}
          onChangeText={setBio}
          placeholder="Topics you enjoy talking about..."
          multiline
          maxLength={240}
          error={apiFieldErrors?.bio}
        />

        <AppButton
          label="Complete Setup"
          size="lg"
          disabled={!parsed.success || username.trim().length < 3}
          loading={saveMutation.isPending}
          onPress={() => saveMutation.mutate()}
        />
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: spacing[3],
    gap: spacing[2],
  },
  intro: {
    fontSize: typography.body.fontSize,
    lineHeight: typography.body.lineHeight,
    color: colors.text.secondary,
  },
});
