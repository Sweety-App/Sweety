import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarPickerGrid, GhostButton, InputField, PrimaryButton, Toast } from '@/components/tweo';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { brandColors, colors, fontWeights, radii, spacing, typography } from '@/theme';
import { type AvatarId, isValidAvatarId, updateProfileSchema } from '@/types/api';

export default function ProfileSetupScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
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
    <StudioBackdrop>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.stepPill}>STEP 2 OF 2</Text>
          <Text style={styles.headerTitle}>Set up your profile</Text>
        </View>
        <GhostButton
          label="Sign out"
          size="sm"
          onPress={() => {
            void signOut().then(() => router.replace('/(auth)'));
          }}
        />
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: Math.max(insets.bottom, spacing[3]) + spacing[2] },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.intro}>
            Pick one of Tweo’s avatars, claim your handle, and introduce yourself to live rooms.
          </Text>

          {saveMutation.isError && !apiFieldErrors ? (
            <Toast tone="error" message={getErrorMessage(saveMutation.error)} />
          ) : null}

          <AvatarPickerGrid
            value={avatarId}
            onChange={setAvatarId}
            previewName={displayName.trim() || username.trim() || 'Your profile'}
            helperText="Select one of the five avatars below to represent you on stage."
          />

          <View style={styles.formCard}>
            <InputField
              label="Username"
              value={username}
              onChangeText={(text) => setUsername(text.replace(/[^a-zA-Z0-9_]/g, ''))}
              placeholder="alex_chen"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={24}
              helperText={
                username.trim().length >= 3
                  ? `Handle @${username.trim().toLowerCase()} looks good`
                  : '3–24 letters, numbers, or underscores.'
              }
              error={apiFieldErrors?.username}
            />

            <InputField
              label="Display name"
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Alex Chen"
              maxLength={40}
              error={apiFieldErrors?.displayName}
            />

            <InputField
              label="Bio (optional)"
              value={bio}
              onChangeText={setBio}
              placeholder="Late-night music, travel stories, tech chats..."
              multiline
              maxLength={240}
              error={apiFieldErrors?.bio}
            />
          </View>

          <PrimaryButton
            label="Complete Setup"
            gradient
            size="lg"
            disabled={!parsed.success || username.trim().length < 3}
            loading={saveMutation.isPending}
            onPress={() => saveMutation.mutate()}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
    paddingVertical: spacing.compact,
    backgroundColor: colors.bg.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    gap: spacing.compact,
  },
  headerLeft: {
    flex: 1,
    gap: 2,
  },
  stepPill: {
    ...typography.micro,
    color: brandColors.primary,
  },
  headerTitle: {
    ...typography.h2,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  scroll: {
    padding: spacing[2],
    gap: spacing[2],
  },
  intro: {
    ...typography.body,
    color: colors.text.secondary,
  },
  formCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.md,
    padding: spacing[2],
    gap: spacing.compact,
  },
});
