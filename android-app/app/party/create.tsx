import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, Mic, ShieldCheck } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { COVER_IMAGE_IDS, getPresetRoomCover } from '@/constants/covers';
import { ApiError, api, getErrorMessage } from '@/services/api';
import {
  brandColors,
  colors,
  fontWeights,
  gradients,
  iconTokens,
  radii,
  spacing,
  typography,
} from '@/theme';
import {
  createSpaceSchema,
  type CoverImageId,
  type HostLeavePolicy,
  SPACE_CATEGORIES,
  type SpaceCategory,
  type SpaceJoinPolicy,
  type SpaceVisibility,
} from '@/types/api';

// const SEAT_CHOICES = [2, 4, 6, 8] as const;
// const MEMBER_LIMIT_CHOICES = [20, 50, 100, 250] as const;

export default function CreatePartySpaceScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { type = 'PUBLIC_PARTY', instant = '' } = useLocalSearchParams<{
    type?: string;
    instant?: string;
  }>();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<SpaceCategory>('general');
  const [language, setLanguage] = useState('English');
  const [coverImageId, setCoverImageId] = useState<CoverImageId>('cover_01');
  const [visibility, setVisibility] = useState<SpaceVisibility>(
    type === 'PRIVATE_PARTY' ? 'PRIVATE' : 'PUBLIC',
  );
  const [joinPolicy, setJoinPolicy] = useState<SpaceJoinPolicy>(
    type === 'PRIVATE_PARTY' ? 'APPROVAL' : 'OPEN',
  );
  // const [maxSpeakers, setMaxSpeakers] = useState<number>(8);
  // const [maxParticipants, setMaxParticipants] = useState<number>(50);
  const [hostLeavePolicy, setHostLeavePolicy] = useState<HostLeavePolicy>('transfer');
  const [allowGuestVoice, setAllowGuestVoice] = useState(true);
  const [discoverable, setDiscoverable] = useState(visibility === 'PUBLIC');
  const [startLiveImmediately, setStartLiveImmediately] = useState(instant === '1');
  const [step, setStep] = useState(0);
  const [idempotencyKey] = useState(
    () => `space_create_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
  );

  const validation = useMemo(
    () =>
      createSpaceSchema.safeParse({
        name,
        description: description || undefined,
        category,
        language: language.trim() || undefined,
        spaceType: visibility === 'PUBLIC' ? 'PUBLIC_PARTY' : 'PRIVATE_PARTY',
        visibility,
        // defaultMaxSpeakers: maxSpeakers,
        // defaultMaxParticipants: maxParticipants,
        defaultHostLeavePolicy: hostLeavePolicy,
      }),
    [category, description, hostLeavePolicy, language, name, visibility],
  );

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!validation.success) {
        throw new Error(validation.error.issues[0]?.message ?? 'Please check your Space details.');
      }
      const spaceRes = await api.createSpace({
        name: validation.data.name,
        description: validation.data.description,
        category: validation.data.category,
        language: validation.data.language || undefined,
        coverImageId,
        spaceType: validation.data.spaceType,
        visibility: validation.data.visibility,
        // defaultMaxSpeakers: validation.data.defaultMaxSpeakers,
        // defaultMaxParticipants: validation.data.defaultMaxParticipants,
        defaultHostLeavePolicy: validation.data.defaultHostLeavePolicy,
        settings: {
          joinPolicy,
          discoverable: visibility === 'PUBLIC' ? discoverable : false,
          allowGuestSessionJoin: allowGuestVoice,
          emptySessionGraceSeconds: 300,
        },
        idempotencyKey,
      });

      if (startLiveImmediately) {
        const sessionRes = await api.startSpaceSession(spaceRes.space.id, {
          title: spaceRes.space.name,
          // maxSpeakers,
          // maxParticipants,
          hostLeavePolicy,
        });
        return { spaceId: spaceRes.space.id, sessionId: sessionRes.session.id };
      }

      return { spaceId: spaceRes.space.id, sessionId: null };
    },
    onSuccess: ({ spaceId, sessionId }) => {
      void queryClient.invalidateQueries({ queryKey: ['spaces'] });
      if (sessionId) {
        router.replace({ pathname: '/room/[sessionId]', params: { sessionId, spaceId } });
      } else {
        router.replace({ pathname: '/party/[spaceId]', params: { spaceId } });
      }
    },
  });

  const apiFieldErrors =
    createMutation.error instanceof ApiError ? createMutation.error.fieldErrors : undefined;

  const steps = [
    { title: 'Room details', subtitle: 'Give your space a name and personality.' },
    { title: 'Who can join?', subtitle: 'Choose how people discover and enter.' },
    { title: 'Room settings', subtitle: 'Set the stage before you create.' },
  ];

  const canContinue = name.trim().length >= 3;
  const goBack = () => {
    if (step > 0) setStep((current) => current - 1);
    else if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/party');
  };

  const renderChoice = (
    label: string,
    selected: boolean,
    onPress: () => void,
    detail?: string,
  ) => (
    <Pressable
      key={label}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceActive]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
    >
      <View style={styles.choiceTextWrap}>
        <Text style={[styles.choiceText, selected && styles.choiceTextActive]}>{label}</Text>
        {detail ? <Text style={styles.choiceDetail}>{detail}</Text> : null}
      </View>
      <View style={[styles.radio, selected && styles.radioActive]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
    </Pressable>
  );

  return (
    <StudioBackdrop>
      <StatusBar style="dark" />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, spacing[1]) + 6 }]}>
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Go back" style={styles.backBtn}>
          <ArrowLeft size={20} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle}>Create a space</Text>
          <Text style={styles.headerSubtitle}>A home for your conversations</Text>
        </View>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, spacing[2]) + 112 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.stepHeader}>
            <View style={styles.stepMeta}>
              <Text style={styles.stepEyebrow}>STEP {step + 1} OF 3</Text>
              <Text style={styles.stepTitle}>{steps[step]?.title}</Text>
              <Text style={styles.stepSubtitle}>{steps[step]?.subtitle}</Text>
            </View>
            <View style={styles.stepNumber}>
              <Text style={styles.stepNumberText}>0{step + 1}</Text>
              <Text style={styles.stepNumberTotal}>/ 03</Text>
            </View>
          </View>

          <View style={styles.progressTrack}>
            {[0, 1, 2].map((item) => (
              <View key={item} style={[styles.progressSegment, item <= step && styles.progressSegmentActive]} />
            ))}
          </View>

          {createMutation.isError && !apiFieldErrors ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{getErrorMessage(createMutation.error)}</Text>
            </View>
          ) : null}

          {step === 0 ? (
            <View style={styles.card}>
              <View style={styles.sectionIntro}>
                <Text style={styles.sectionTitle}>Make it yours</Text>
                <Text style={styles.sectionHint}>Start with the basics. You can update these later.</Text>
              </View>

              <Text style={styles.label}>Space name</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="e.g. Late Night Talks"
                placeholderTextColor={colors.text.muted}
                maxLength={100}
                style={[styles.input, apiFieldErrors?.name && styles.inputError]}
                returnKeyType="next"
              />
              {apiFieldErrors?.name ? (
                <Text style={styles.fieldError}>{apiFieldErrors.name}</Text>
              ) : (
                <Text style={styles.helper}>{name.trim().length}/100 · At least 3 characters</Text>
              )}

              <Text style={styles.label}>A short description <Text style={styles.optional}>(optional)</Text></Text>
              <TextInput
                value={description}
                onChangeText={setDescription}
                placeholder="What will people talk about here?"
                placeholderTextColor={colors.text.muted}
                multiline
                maxLength={500}
                style={[styles.input, styles.textArea]}
              />

              <Text style={styles.label}>Choose a cover</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.coverRow}>
                {COVER_IMAGE_IDS.map((cid) => {
                  const preset = getPresetRoomCover(cid);
                  if (!preset) return null;
                  const selected = coverImageId === cid;
                  return (
                    <Pressable key={cid} onPress={() => setCoverImageId(cid)} style={[styles.coverChip, selected && styles.coverChipActive]}>
                      <SoftGradientSurface
                        colors={preset.gradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        borderRadius={radii.md}
                        style={styles.coverSwatch}
                      />
                      <Text style={[styles.coverName, selected && styles.coverNameActive]}>{preset.label}</Text>
                      {selected ? <View style={styles.coverCheck}><Check size={11} color="#FFFFFF" /></View> : null}
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Text style={styles.label}>Category</Text>
              <View style={styles.pillsWrap}>
                {SPACE_CATEGORIES.map((cat) => {
                  const selected = category === cat;
                  return (
                    <Pressable key={cat} onPress={() => setCategory(cat)} style={[styles.categoryPill, selected && styles.categoryPillActive]}>
                      <Text style={[styles.categoryText, selected && styles.categoryTextActive]}>#{cat}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.label}>Language</Text>
              <TextInput
                value={language}
                onChangeText={setLanguage}
                placeholder="English"
                placeholderTextColor={colors.text.muted}
                maxLength={32}
                style={styles.input}
              />
            </View>
          ) : null}

          {step === 1 ? (
            <View style={styles.card}>
              <View style={styles.sectionIntro}>
                <Text style={styles.sectionTitle}>Set your space access</Text>
                <Text style={styles.sectionHint}>Decide who can find and join your community.</Text>
              </View>

              <Text style={styles.label}>Space visibility</Text>
              <View style={styles.optionStack}>
                {renderChoice('Public space', visibility === 'PUBLIC', () => {
                  setVisibility('PUBLIC'); setJoinPolicy('OPEN'); setDiscoverable(true);
                }, 'Anyone can discover your space in the Party feed.')}
                {renderChoice('Private space', visibility === 'PRIVATE', () => {
                  setVisibility('PRIVATE'); setJoinPolicy('APPROVAL'); setDiscoverable(false);
                }, 'Only invited people or approved requests can enter.')}
              </View>

              <Text style={styles.label}>Who can join?</Text>
              <View style={styles.optionStack}>
                {([
                  { key: 'OPEN', title: 'Anyone can join', detail: 'People enter instantly.' },
                  { key: 'APPROVAL', title: 'Ask to join', detail: 'You approve each request.' },
                  { key: 'INVITE_ONLY', title: 'Invite only', detail: 'Only people you invite can enter.' },
                ] as const).map((item) => renderChoice(
                  item.title,
                  joinPolicy === item.key,
                  () => setJoinPolicy(item.key),
                  item.detail,
                ))}
              </View>
              <View style={styles.infoNote}>
                <ShieldCheck size={17} color={brandColors.primary} />
                <Text style={styles.infoNoteText}>
                  {visibility === 'PRIVATE'
                    ? 'Private spaces are hidden from public discovery.'
                    : 'Your public space can be discovered by people in Tweo.'}
                </Text>
              </View>
            </View>
          ) : null}

          {step === 2 ? (
            <View style={styles.card}>
              <View style={styles.sectionIntro}>
                <Text style={styles.sectionTitle}>Prepare your room</Text>
                <Text style={styles.sectionHint}>You can change these settings whenever you need.</Text>
              </View>

              {/* <Text style={styles.label}>Speaker seats</Text>
              <View style={styles.pillsWrap}>
                {SEAT_CHOICES.map((num) => (
                  <Pressable key={num} onPress={() => setMaxSpeakers(num)} style={[styles.settingPill, maxSpeakers === num && styles.settingPillActive]}>
                    <Text style={[styles.settingPillText, maxSpeakers === num && styles.settingPillTextActive]}>{num} seats</Text>
                  </Pressable>
                ))}
              </View> */}

              {/* <Text style={styles.label}>Listener capacity</Text>
              <View style={styles.pillsWrap}>
                {MEMBER_LIMIT_CHOICES.map((cap) => (
                  <Pressable key={cap} onPress={() => setMaxParticipants(cap)} style={[styles.settingPill, maxParticipants === cap && styles.settingPillActive]}>
                    <Text style={[styles.settingPillText, maxParticipants === cap && styles.settingPillTextActive]}>{cap}</Text>
                  </Pressable>
                ))}
              </View> */}

              <Text style={styles.label}>When you leave</Text>
              <View style={styles.optionStack}>
                {renderChoice('Transfer host', hostLeavePolicy === 'transfer', () => setHostLeavePolicy('transfer'), 'Give the host role to a co-host or speaker.')}
                {renderChoice('End the session', hostLeavePolicy === 'end', () => setHostLeavePolicy('end'), 'End live audio when you leave.')}
              </View>

              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={styles.switchTitle}>Allow guest listeners</Text>
                  <Text style={styles.switchSub}>Let non-members listen to public sessions.</Text>
                </View>
                <Switch value={allowGuestVoice} onValueChange={setAllowGuestVoice}
                  trackColor={{ false: colors.border.default, true: brandColors.secondaryBorder }}
                  thumbColor={allowGuestVoice ? brandColors.primary : '#F4F4F5'} />
              </View>

              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={styles.switchTitle}>Go live right away</Text>
                  <Text style={styles.switchSub}>Open the voice stage after creating.</Text>
                </View>
                <Switch value={startLiveImmediately} onValueChange={setStartLiveImmediately}
                  trackColor={{ false: colors.border.default, true: brandColors.secondaryBorder }}
                  thumbColor={startLiveImmediately ? brandColors.primary : '#F4F4F5'} />
              </View>

              <View style={styles.summaryCard}>
                <Text style={styles.summaryEyebrow}>YOUR SPACE</Text>
                <Text style={styles.summaryName}>{name.trim() || 'Your new space'}</Text>
                {/* <Text style={styles.summaryMeta}>{visibility === 'PUBLIC' ? 'Public' : 'Private'} · {maxSpeakers} speakers · {maxParticipants} listeners</Text> */}
              </View>
            </View>
          ) : null}
        </ScrollView>

        <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, spacing[2]) + spacing[1] }]}>
          {step > 0 ? (
            <Pressable onPress={() => setStep((current) => current - 1)} style={styles.previousButton}>
              <ArrowLeft size={17} color={colors.text.primary} />
              <Text style={styles.previousText}>Back</Text>
            </Pressable>
          ) : (
            <View style={styles.bottomHintWrap}>
              <Text style={styles.bottomHint}>Takes less than a minute</Text>
            </View>
          )}
          {step < 2 ? (
            <Pressable disabled={step === 0 && !canContinue} onPress={() => setStep((current) => current + 1)}
              style={({ pressed }) => [styles.nextButton, step === 0 && !canContinue && styles.submitDisabled, pressed && styles.btnPressed]}>
              <SoftGradientSurface colors={gradients.heroBerry.colors} start={gradients.heroBerry.start} end={gradients.heroBerry.end}
                borderRadius={radii.lg} style={styles.nextGradient}>
                <Text style={styles.submitText}>Continue</Text>
                <ArrowRight size={18} color="#FFFFFF" />
              </SoftGradientSurface>
            </Pressable>
          ) : (
            <Pressable disabled={!validation.success || createMutation.isPending} onPress={() => createMutation.mutate()}
              accessibilityRole="button"
              style={({ pressed }) => [styles.nextButton, (!validation.success || createMutation.isPending) && styles.submitDisabled, pressed && styles.btnPressed]}>
              <SoftGradientSurface colors={gradients.heroBerry.colors} start={gradients.heroBerry.start} end={gradients.heroBerry.end}
                borderRadius={radii.lg} style={styles.nextGradient}>
                {createMutation.isPending ? <ActivityIndicator color="#FFFFFF" /> : startLiveImmediately ? <Mic size={18} color="#FFFFFF" /> : <Check size={18} color="#FFFFFF" />}
                <Text style={styles.submitText}>{createMutation.isPending ? 'Creating…' : startLiveImmediately ? 'Create & go live' : 'Create space'}</Text>
              </SoftGradientSurface>
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: spacing[3], paddingBottom: spacing[3],
    borderBottomWidth: 1, borderBottomColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  backBtn: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: colors.bg.surface,
    borderWidth: 1, borderColor: colors.border.subtle, alignItems: 'center', justifyContent: 'center',
  },
  headerCopy: { flex: 1, gap: 2 },
  headerTitle: { ...typography.h2, color: colors.text.primary },
  headerSubtitle: { ...typography.caption, color: colors.text.secondary },
  scroll: { padding: spacing[3], gap: spacing[3] },
  stepHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: spacing[1] },
  stepMeta: { flex: 1, gap: 4 },
  stepEyebrow: { ...typography.micro, color: brandColors.primary, letterSpacing: 1, fontWeight: fontWeights.bold },
  stepTitle: { ...typography.h1, color: colors.text.primary },
  stepSubtitle: { ...typography.caption, color: colors.text.secondary },
  stepNumber: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  stepNumberText: { ...typography.h2, color: brandColors.primary },
  stepNumberTotal: { ...typography.caption, color: colors.text.muted },
  progressTrack: { flexDirection: 'row', gap: 6, marginTop: spacing[1], marginBottom: spacing[1] },
  progressSegment: { flex: 1, height: 5, borderRadius: 5, backgroundColor: colors.border.subtle },
  progressSegmentActive: { backgroundColor: brandColors.primary },
  card: {
    backgroundColor: colors.bg.surface, borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.border.subtle, padding: spacing[3], gap: spacing[2],
  },
  sectionIntro: { gap: 4, marginBottom: spacing[1] },
  sectionTitle: { ...typography.h3, color: colors.text.primary },
  sectionHint: { ...typography.caption, color: colors.text.secondary },
  label: { ...typography.label, color: colors.text.primary, marginTop: spacing[1] },
  optional: { ...typography.caption, color: colors.text.muted, fontWeight: fontWeights.regular },
  input: {
    backgroundColor: colors.bg.canvas, borderWidth: 1, borderColor: colors.border.subtle,
    borderRadius: radii.md, paddingHorizontal: 14, paddingVertical: 13,
    ...typography.body, color: colors.text.primary,
  },
  textArea: { minHeight: 88, textAlignVertical: 'top' },
  inputError: { borderColor: colors.status.danger },
  fieldError: { ...typography.caption, color: colors.status.danger },
  helper: { ...typography.micro, color: colors.text.muted },
  coverRow: { gap: spacing[2], paddingVertical: 2 },
  coverChip: {
    position: 'relative', alignItems: 'center', gap: 6, padding: 7,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  coverChipActive: { borderColor: brandColors.primary, backgroundColor: brandColors.secondaryBg },
  coverSwatch: { width: 76, height: 44 },
  coverName: { ...typography.micro, color: colors.text.secondary },
  coverNameActive: { color: brandColors.secondaryText, fontWeight: fontWeights.semibold },
  coverCheck: {
    position: 'absolute', top: 3, right: 3, width: 17, height: 17, borderRadius: 9,
    backgroundColor: brandColors.primary, alignItems: 'center', justifyContent: 'center',
  },
  pillsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  categoryPill: {
    paddingHorizontal: 12, paddingVertical: 9, borderRadius: 24,
    backgroundColor: colors.bg.subtle, borderWidth: 1, borderColor: colors.border.subtle,
  },
  categoryPillActive: { backgroundColor: brandColors.secondaryBg, borderColor: brandColors.primary },
  categoryText: { ...typography.caption, color: colors.text.secondary },
  categoryTextActive: { color: brandColors.secondaryText, fontWeight: fontWeights.semibold },
  optionStack: { gap: 9 },
  choice: {
    minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 12,
    padding: 13, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
  },
  choiceActive: { borderColor: brandColors.primary, backgroundColor: brandColors.secondaryBg },
  choiceTextWrap: { flex: 1, gap: 3 },
  choiceText: { ...typography.label, color: colors.text.primary },
  choiceTextActive: { color: brandColors.secondaryText },
  choiceDetail: { ...typography.caption, color: colors.text.secondary },
  radio: {
    width: 20, height: 20, borderRadius: 10, borderWidth: 1.5,
    borderColor: colors.border.default, alignItems: 'center', justifyContent: 'center',
  },
  radioActive: { borderColor: brandColors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: brandColors.primary },
  infoNote: {
    flexDirection: 'row', alignItems: 'center', gap: 9, padding: 12,
    borderRadius: radii.md, backgroundColor: brandColors.secondaryBg, marginTop: spacing[1],
  },
  infoNoteText: { ...typography.caption, color: brandColors.secondaryText, flex: 1 },
  settingPill: {
    minWidth: 68, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 11,
    borderRadius: radii.md, backgroundColor: colors.bg.subtle,
    borderWidth: 1, borderColor: colors.border.subtle,
  },
  settingPillActive: { borderColor: brandColors.primary, backgroundColor: brandColors.secondaryBg },
  settingPillText: { ...typography.label, color: colors.text.secondary },
  settingPillTextActive: { color: brandColors.secondaryText },
  switchRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing[2], paddingVertical: spacing[2], borderTopWidth: 1, borderTopColor: colors.border.subtle,
  },
  switchCopy: { flex: 1, gap: 3 },
  switchTitle: { ...typography.label, color: colors.text.primary },
  switchSub: { ...typography.caption, color: colors.text.secondary },
  summaryCard: {
    padding: spacing[3], borderRadius: radii.lg, backgroundColor: colors.bg.subtle,
    borderWidth: 1, borderColor: colors.border.subtle, gap: 4, marginTop: spacing[1],
  },
  summaryEyebrow: { ...typography.micro, color: brandColors.primary, letterSpacing: 1, fontWeight: fontWeights.bold },
  summaryName: { ...typography.h3, color: colors.text.primary },
  summaryMeta: { ...typography.caption, color: colors.text.secondary },
  errorBox: { backgroundColor: colors.status.dangerBg, borderRadius: radii.md, padding: spacing[3] },
  errorText: { ...typography.caption, color: colors.status.danger },
  bottomBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2],
    paddingHorizontal: spacing[3], paddingTop: spacing[2],
    backgroundColor: colors.bg.canvas, borderTopWidth: 1, borderTopColor: colors.border.subtle,
  },
  bottomHintWrap: { flex: 1 },
  bottomHint: { ...typography.caption, color: colors.text.muted },
  previousButton: {
    minHeight: 52, paddingHorizontal: 16, borderRadius: radii.lg, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: colors.bg.surface, borderWidth: 1, borderColor: colors.border.subtle,
  },
  previousText: { ...typography.label, color: colors.text.primary },
  nextButton: { flex: 1, maxWidth: 170 },
  nextGradient: {
    minHeight: 54, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: 9,
  },
  submitDisabled: { opacity: 0.5 },
  btnPressed: { opacity: 0.86 },
  submitText: { ...typography.h3, color: '#FFFFFF' },
});
