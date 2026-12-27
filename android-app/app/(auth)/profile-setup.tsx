import { useState, useEffect, useRef } from 'react';
import {
  KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, FlatList,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { AvatarPickerGrid, GhostButton, InputField, PrimaryButton, Toast } from '@/components/tweo';
import { useSession } from '@/context/session';
import { ApiError, api, getErrorMessage } from '@/services/api';
import { brandColors, colors, fontWeights, radii, spacing, typography } from '@/theme';
import { type AvatarId, isValidAvatarId, updateProfileSchema } from '@/types/api';


const ITEM_HEIGHT = 54;

type WheelColumnProps = {
  label: string;
  values: number[];
  selected: number;
  onChange: (value: number) => void;
};


function WheelColumn({
  label,
  values,
  selected,
  onChange,
}: WheelColumnProps) {
  const listRef = useRef<FlatList<number>>(null);

  const selectedIndex = Math.max(0, values.indexOf(selected));

  useEffect(() => {
    const timer = setTimeout(() => {
      listRef.current?.scrollToOffset({
        offset: selectedIndex * ITEM_HEIGHT,
        animated: false,
      });
    }, 100);

    return () => clearTimeout(timer);
  }, [selectedIndex, values.length]);

  const handleScrollEnd = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    const index = Math.round(
      event.nativeEvent.contentOffset.y / ITEM_HEIGHT,
    );

    if (values[index] !== undefined) {
      onChange(values[index]);
    }
  };

  return (
    <View style={styles.wheelColumn}>
      <Text style={styles.wheelLabel}>{label}</Text>

      <View style={styles.wheelContainer}>
        <FlatList
          ref={listRef}
          data={values}
          keyExtractor={(item) => `${label}-${item}`}
          showsVerticalScrollIndicator={false}
          snapToInterval={ITEM_HEIGHT}
          decelerationRate="fast"
          bounces={false}
          onMomentumScrollEnd={handleScrollEnd}
          getItemLayout={(_, index) => ({
            length: ITEM_HEIGHT,
            offset: ITEM_HEIGHT * index,
            index,
          })}
          contentContainerStyle={{
            paddingVertical: ITEM_HEIGHT * 2,
          }}
          renderItem={({ item }) => (
            <View style={styles.wheelItem}>
              <Text
                style={[
                  styles.wheelItemText,
                  item === selected && styles.wheelSelectedText,
                ]}
              >
                {String(item).padStart(2, '0')}
              </Text>
            </View>
          )}
        />

        <View
          pointerEvents="none"
          style={styles.selectionIndicator}
        />
      </View>
    </View>
  );
}



export default function ProfileSetupScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { authState, isHydrated, user, setUser, signOut } = useSession();

  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(
    user?.displayName && user.displayName !== 'New Member' ? user.displayName : '',
  );
  const [bio, setBio] = useState(user?.bio ?? '');
  const [avatarId, setAvatarId] = useState<AvatarId | null>(
    user?.profileCompleted && isValidAvatarId(user?.avatarId) ? user.avatarId : null,
  );

  const [currentStep, setCurrentStep] = useState(1);

  const [gender, setGender] = useState<
    'male' | 'female' | 'prefer_not_to_say' | null
  >(null);

  const [dateOfBirth, setDateOfBirth] = useState('');

  const [interests, setInterests] = useState<string[]>([]);

  const [contentLanguage, setContentLanguage] = useState('English');

  const TOTAL_STEPS = 5;

  const handleNext = () => {
    if (currentStep < TOTAL_STEPS) {
      setCurrentStep((prev) => prev + 1);
    }
  };

  const handleBack = () => {
    if (currentStep > 1) {
      setCurrentStep((prev) => prev - 1);
    }
  };

  const parsed = updateProfileSchema.safeParse({
    username: username.trim(),
    displayName: displayName.trim(),
    bio: bio.trim(),
    avatarId,
  });

  const canContinue = (() => {
    switch (currentStep) {
      case 1:
        return gender !== null;

      case 2:
        return dateOfBirth.length > 0;

      case 3:
        return username.trim().length >= 3 &&
          displayName.trim().length > 0;

      case 4:
        return avatarId !== null;

      case 5:
        return contentLanguage.length > 0;

      default:
        return false;
    }
  })();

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
      router.replace('/(tabs)');
    },
  });

  const apiFieldErrors =
    saveMutation.error instanceof ApiError ? saveMutation.error.fieldErrors : undefined;

  if (isHydrated && authState === 'UNAUTHENTICATED') {
    return <Redirect href="/(auth)" />;
  }
  if (isHydrated && authState === 'AUTHENTICATED' && user?.profileCompleted) {
    return <Redirect href="/(tabs)" />;
  }


  const initialDate = dateOfBirth
    ? new Date(`${dateOfBirth}T00:00:00`)
    : new Date(2008, 0, 1);

  const [birthDay, setBirthDay] = useState(initialDate.getDate());
  const [birthMonth, setBirthMonth] = useState(initialDate.getMonth() + 1);
  const [birthYear, setBirthYear] = useState(initialDate.getFullYear());

  const currentYear = new Date().getFullYear();

  const daysInMonth = new Date(
    birthYear,
    birthMonth,
    0,
  ).getDate();

  const updateBirthday = (
    day: number,
    month: number,
    year: number,
  ) => {
    const validDay = Math.min(
      day,
      new Date(year, month, 0).getDate(),
    );

    setBirthDay(validDay);
    setBirthMonth(month);
    setBirthYear(year);

    setDateOfBirth(
      `${year}-${String(month).padStart(2, '0')}-${String(
        validDay,
      ).padStart(2, '0')}`,
    );
  };


  return (

    <StudioBackdrop>
      {/* Progress indicator */}
      <View style={styles.progressContainer}>
        {Array.from({ length: 5 }).map((_, index) => (
          <View
            key={index}
            style={[
              styles.progressSegment,
              index < currentStep && styles.progressActive,
            ]}
          />
        ))}
      </View>

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.stepPill}>
            STEP {currentStep} OF 5
          </Text>
          <Text style={styles.headerTitle}>
            {currentStep === 1 && 'Your Gender'}
            {currentStep === 2 && 'Your Birthday'}
            {currentStep === 3 && 'Your Identity'}
            {currentStep === 4 && 'Your Interests'}
            {currentStep === 5 && 'Content Language'}
          </Text>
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
          {saveMutation.isError && !apiFieldErrors ? (
            <Toast
              tone="error"
              message={getErrorMessage(saveMutation.error)}
            />
          ) : null}

          {/* STEP 1: GENDER */}
          {currentStep === 1 && (
            <View style={styles.stepContent}>
              <Text style={styles.intro}>
                Please tell Tweo your gender.
              </Text>

              <View style={styles.genderContainer}>
                {[
                  { label: 'Male', value: 'male', emoji: '👨' },
                  { label: 'Female', value: 'female', emoji: '👩' },
                  {
                    label: 'Prefer not to say',
                    value: 'prefer_not_to_say',
                    emoji: '👤',
                  },
                ].map((option) => (
                  <Pressable
                    key={option.value}
                    onPress={() => setGender(option.value as typeof gender)}
                    style={[
                      styles.genderCard,
                      gender === option.value && styles.selectedCard,
                    ]}
                  >
                    <Text style={styles.genderEmoji}>
                      {option.emoji}
                    </Text>
                    <Text
                      style={[
                        styles.choiceText,
                        gender === option.value && styles.selectedText,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* STEP 2: DATE OF BIRTH */}
          {currentStep === 2 && (
            <View style={styles.stepContent}>
              <Text style={styles.birthdayTitle}>
                Select your birthday
              </Text>

              <Text style={styles.intro}>
                Please tell Tweo your birthday
              </Text>

              <View style={styles.birthdayPicker}>
                <WheelColumn
                  label="Day"
                  values={Array.from(
                    { length: daysInMonth },
                    (_, i) => i + 1,
                  )}
                  selected={birthDay}
                  onChange={(day) =>
                    updateBirthday(day, birthMonth, birthYear)
                  }
                />

                <WheelColumn
                  label="Month"
                  values={Array.from(
                    { length: 12 },
                    (_, i) => i + 1,
                  )}
                  selected={birthMonth}
                  onChange={(month) =>
                    updateBirthday(birthDay, month, birthYear)
                  }
                />

                <WheelColumn
                  label="Year"
                  values={Array.from(
                    { length: 100 },
                    (_, i) => currentYear - i,
                  )}
                  selected={birthYear}
                  onChange={(year) =>
                    updateBirthday(birthDay, birthMonth, year)
                  }
                />
              </View>
            </View>
          )}
          {/* STEP 3: USERNAME AND DISPLAY NAME */}
          {currentStep === 3 && (
            <View style={styles.stepContent}>
              <Text style={styles.intro}>
                Create your identity on Tweo.
              </Text>

              <View style={styles.formCard}>
                <InputField
                  label="Username"
                  value={username}
                  onChangeText={(text) =>
                    setUsername(text.replace(/[^a-zA-Z0-9_]/g, ''))
                  }
                  placeholder="alex_chen"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={24}
                  helperText={
                    username.trim().length >= 3
                      ? `@${username.trim().toLowerCase()}`
                      : '3–24 letters, numbers, or underscores.'
                  }
                  error={apiFieldErrors?.username}
                />

                <InputField
                  label="Everybody call me"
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
                  placeholder="Tell everybody something about you..."
                  multiline
                  maxLength={240}
                  error={apiFieldErrors?.bio}
                />
              </View>
            </View>
          )}

          {/* STEP 4: AVATAR AND INTERESTS */}
          {currentStep === 4 && (
            <View style={styles.stepContent}>
              <Text style={styles.intro}>
                Let everybody know what you're interested in.
              </Text>

              <AvatarPickerGrid
                value={avatarId}
                onChange={setAvatarId}
                previewName={
                  displayName.trim() || username.trim() || 'Your profile'
                }
                helperText="Select your profile avatar."
              />

              <View style={styles.interestHeader}>
                <Text style={styles.fieldLabel}>
                  Choose your interests
                </Text>
                <Text style={styles.helperText}>
                  {interests.length}/10
                </Text>
              </View>

              <View style={styles.interestsContainer}>
                {[
                  'Art',
                  'BGMI',
                  'Bars',
                  'Bollywood',
                  'Coffee',
                  'Comedy',
                  'Cooking',
                  'Cricket',
                  'Dancing',
                  'Devotional',
                  'Foodie',
                  'Football',
                  'Freefire',
                  'Games',
                  'Going out',
                  'Gym',
                  'History',
                  'K-pop',
                  'Ludo',
                  'Make-up',
                  'Movies',
                  'Music',
                  'Technology',
                  'Travel',
                ].map((interest) => {
                  const selected = interests.includes(interest);

                  return (
                    <Pressable
                      key={interest}
                      onPress={() => {
                        setInterests((previous) => {
                          if (previous.includes(interest)) {
                            return previous.filter((item) => item !== interest);
                          }

                          if (previous.length >= 10) {
                            return previous;
                          }

                          return [...previous, interest];
                        });
                      }}
                      style={[
                        styles.interestChip,
                        selected && styles.selectedInterest,
                      ]}
                    >
                      <Text
                        style={[
                          styles.interestText,
                          selected && styles.selectedInterestText,
                        ]}
                      >
                        {interest}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {/* STEP 5: CONTENT LANGUAGE */}
          {currentStep === 5 && (
            <View style={styles.stepContent}>
              <Text style={styles.intro}>
                Choose the language you are more comfortable reading in.
              </Text>

              <View style={styles.languageContainer}>
                {[
                  'English',
                  'Hinglish',
                  'Hindi',
                  'Marathi',
                  'Gujarati',
                  'Kannada',
                  'Tamil',
                  'Telugu',
                  'Bengali',
                  'Punjabi',
                ].map((language) => (
                  <Pressable
                    key={language}
                    onPress={() => setContentLanguage(language)}
                    style={[
                      styles.languageOption,
                      contentLanguage === language &&
                      styles.selectedLanguage,
                    ]}
                  >
                    <Text
                      style={[
                        styles.languageText,
                        contentLanguage === language &&
                        styles.selectedLanguageText,
                      ]}
                    >
                      {language}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* NAVIGATION BUTTONS */}
          <View style={styles.navigationContainer}>
            {currentStep > 1 && (
              <GhostButton
                label="Back"
                onPress={handleBack}
              />
            )}

            <View style={styles.nextButton}>
              <PrimaryButton
                label={currentStep === 5 ? 'Finish Setup' : 'Next'}
                gradient
                size="lg"
                disabled={
                  !canContinue ||
                  (currentStep === 5 && !parsed.success)
                }
                loading={saveMutation.isPending}
                onPress={() => {
                  if (currentStep === 5) {
                    saveMutation.mutate();
                  } else {
                    handleNext();
                  }
                }}
              />
            </View>
          </View>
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

  progressContainer: {
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },


  birthdayPicker: {
    flexDirection: 'row',
    width: '100%',
    alignSelf: 'stretch',
    backgroundColor: '#F3F4F6',
    borderRadius: 24,
    paddingHorizontal: 8,
    overflow: 'hidden',
  },

  wheelColumn: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },

  wheelContainer: {
    width: '100%',
    height: ITEM_HEIGHT * 5,
    position: 'relative',
  },

  wheelLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#222',
    marginBottom: 10,
  },

  wheelItem: {
    height: ITEM_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },

  wheelItemText: {
    fontSize: 13,
    color: '#C4C4C8',
  },

  wheelSelectedText: {
    fontSize: 25,
    fontWeight: '700',
    color: '#171717',
  },

  selectionIndicator: {
    position: 'absolute',
    top: ITEM_HEIGHT * 2,
    left: 0,
    right: 0,
    height: ITEM_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#E5E5E8',
  },
  progressSegment: {
    flex: 1,
    height: 3,
    borderRadius: 10,
    backgroundColor: '#E5E7EB',
  },

  progressActive: {
    backgroundColor: '#7138F5',
  },

  stepContent: {
    flex: 1,
    gap: spacing[3],
    paddingTop: spacing[2],
  },

  genderContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing[2],
  },

  genderCard: {
    width: '45%',
    minHeight: 145,
    backgroundColor: '#F5F6F8',
    borderWidth: 1.5,
    borderColor: 'transparent',
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[2],
    gap: spacing[2],
  },

  selectedCard: {
    borderColor: '#7138F5',
    backgroundColor: '#F4EFFF',
  },

  genderEmoji: {
    fontSize: 48,
  },

  choiceText: {
    ...typography.body,
    color: colors.text.secondary,
  },

  selectedText: {
    color: '#7138F5',
    fontWeight: fontWeights.bold,
  },

  fieldLabel: {
    ...typography.body,
    fontWeight: fontWeights.semibold,
    color: colors.text.primary,
  },

  dateInput: {
    backgroundColor: '#F5F6F8',
    borderRadius: radii.lg,
    padding: spacing[3],
    fontSize: 18,
    color: colors.text.primary,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },

  helperText: {
    ...typography.caption,
    color: colors.text.secondary,
  },

  interestHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  interestsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },

  interestChip: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.full,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: 'transparent',
  },

  selectedInterest: {
    backgroundColor: '#F1E9FF',
    borderColor: '#7138F5',
  },

  interestText: {
    ...typography.caption,
    color: colors.text.secondary,
  },

  selectedInterestText: {
    color: '#7138F5',
    fontWeight: fontWeights.semibold,
  },

  languageContainer: {
    gap: spacing[2],
  },

  languageOption: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: '#F3F4F6',
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[2],
  },

  selectedLanguage: {
    backgroundColor: '#F3EFFF',
    borderColor: '#7138F5',
  },

  languageText: {
    ...typography.body,
    color: colors.text.secondary,
  },

  selectedLanguageText: {
    color: '#7138F5',
    fontWeight: fontWeights.semibold,
  },

  navigationContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[3],
  },

  nextButton: {
    flex: 1,
  },

  birthdayTitle: {
    fontSize: 27,
    fontWeight: '700',
    color: '#171717',
    marginBottom: 5,
  },
});
