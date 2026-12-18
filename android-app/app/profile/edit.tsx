import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react-native';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import {
  AvatarPickerGrid,
  InputField,
  PrimaryButton,
  StateView,
  Toast,
} from '@/components/tweo';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  colors,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  shadows,
  spacing,
  typography,
} from '@/theme';
import { type AvatarId, isValidAvatarId, updateProfileSchema } from '@/types/api';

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

  const renderHeader = () => (
    <View style={styles.header}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/profile'))}
        accessibilityRole="button"
        accessibilityLabel="Back"
        style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
      >
        <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
      </Pressable>
      <View style={styles.headerCopy}>
        <Text style={styles.headerTitle}>Edit Profile</Text>
        <Text style={styles.headerSub}>Avatar, handle & public bio</Text>
      </View>
    </View>
  );

  if (!user) {
    return (
      <StudioBackdrop>
        <StatusBar style="dark" />
        {renderHeader()}
        <View style={styles.statePad}>
          <StateView
            kind="error"
            title="No active profile"
            body="Sign in again to edit your profile details."
            actionLabel="Sign In"
            onAction={() => router.replace('/(auth)')}
          />
        </View>
      </StudioBackdrop>
    );
  }

  const fieldErrors =
    saveMutation.error instanceof ApiError ? saveMutation.error.fieldErrors : undefined;

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      {renderHeader()}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {saveMutation.isError && !fieldErrors ? (
            <Toast tone="error" message={getErrorMessage(saveMutation.error)} />
          ) : null}

          <AvatarPickerGrid
            value={avatarId}
            onChange={setAvatarId}
            previewName={displayName.trim() || username.trim() || 'Your profile'}
          />

          <View style={styles.formCard}>
            <InputField
              label="Username"
              value={username}
              onChangeText={(text) => setUsername(text.replace(/[^a-zA-Z0-9_]/g, ''))}
              autoCapitalize="none"
              maxLength={24}
              error={fieldErrors?.username}
            />

            <InputField
              label="Display name"
              value={displayName}
              onChangeText={setDisplayName}
              maxLength={40}
              error={fieldErrors?.displayName}
            />

            <InputField
              label="Bio"
              value={bio}
              onChangeText={setBio}
              multiline
              maxLength={240}
              placeholder="Tell others a bit about your interests..."
              error={fieldErrors?.bio}
            />
          </View>

          <PrimaryButton
            label="Save Changes"
            size="lg"
            gradient
            disabled={!parsed.success || !isDirty}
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
    gap: spacing.compact,
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    paddingTop: spacing[1],
    paddingBottom: spacing.compact,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  backBtn: {
    width: layoutTokens.mobile.minTouchTarget,
    height: layoutTokens.mobile.minTouchTarget,
    borderRadius: radii.md,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.card,
  },
  headerCopy: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  headerSub: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  statePad: {
    padding: layoutTokens.mobile.screenGutter,
  },
  scroll: {
    padding: layoutTokens.mobile.screenGutter,
    gap: spacing[2],
    paddingBottom: spacing[6],
  },
  formCard: {
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radii.xl,
    padding: spacing[2],
    gap: spacing[2],
    ...shadows.card,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
