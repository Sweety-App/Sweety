import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Facebook from 'expo-auth-session/providers/facebook';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  Radio,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SoftGradientSurface } from '@/components/foundation/SoftGradientSurface';
import { StudioBackdrop } from '@/components/foundation/StudioBackdrop';
import { useSession } from '@/context/session';
import { api, getErrorMessage } from '@/services/api';
import {
  checkEmailVerificationStatus,
  confirmPasswordResetWithCode,
  getOAuthClientConfig,
  isFirebaseConfigured,
  mapFirebaseAuthError,
  registerWithEmailPassword,
  sendPasswordReset,
  sendVerificationEmailToCurrentUser,
  signInWithEmailPassword,
  signInWithFacebookAccessToken,
  signInWithFacebookPopup,
  signInWithGoogleCredentialTokens,
  signInWithGooglePopup,
  signOutFirebase,
} from '@/services/firebaseAuth';
import {
  colors,
  fontWeights,
  gradients,
  iconTokens,
  layoutTokens,
  motion,
  radii,
  spacing,
  typography,
} from '@/theme';
import { emailSchema, passwordSchema } from '@/types/api';

WebBrowser.maybeCompleteAuthSession();

type AuthMode = 'login' | 'register' | 'verify_email' | 'forgot_password' | 'reset_confirm';
type BusyAction =
  | null
  | 'email_login'
  | 'email_register'
  | 'google'
  | 'facebook'
  | 'check_verify'
  | 'resend_verify'
  | 'send_reset'
  | 'confirm_reset';

function PasswordField({
  label,
  value,
  onChangeText,
  placeholder,
  visible,
  onToggleVisible,
  error,
  accessibilityLabel,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  visible: boolean;
  onToggleVisible: () => void;
  error?: string | null;
  accessibilityLabel: string;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputShell, error ? styles.inputShellError : null]}>
        <Lock size={16} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.text.muted}
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.textInput}
          accessibilityLabel={accessibilityLabel}
        />
        <Pressable
          onPress={onToggleVisible}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={visible ? `Hide ${label}` : `Show ${label}`}
          style={({ pressed }) => [styles.eyeBtn, pressed && styles.pressed]}
        >
          {visible ? (
            <EyeOff size={17} color={colors.text.secondary} />
          ) : (
            <Eye size={17} color={colors.text.secondary} />
          )}
        </Pressable>
      </View>
      {error ? <Text style={styles.fieldErrorText}>{error}</Text> : null}
    </View>
  );
}

function EmailField({
  label = 'Email address',
  value,
  onChangeText,
  editable = true,
  error,
}: {
  label?: string;
  value: string;
  onChangeText: (text: string) => void;
  editable?: boolean;
  error?: string | null;
}) {
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.inputShell, error ? styles.inputShellError : null]}>
        <Mail size={16} strokeWidth={iconTokens.strokeWidth} color={colors.text.muted} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          placeholder="you@example.com"
          placeholderTextColor={colors.text.muted}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          style={styles.textInput}
          accessibilityLabel={label}
        />
      </View>
      {error ? <Text style={styles.fieldErrorText}>{error}</Text> : null}
    </View>
  );
}

export default function ConsolidatedAuthScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { setAuthenticatedSession } = useSession();

  const firebaseReady = isFirebaseConfigured();
  const oauthConfig = useMemo(() => getOAuthClientConfig(), []);

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [policySheetVisible, setPolicySheetVisible] = useState(false);

  const [googleRequest, googleResponse, promptGoogleAuth] = Google.useIdTokenAuthRequest({
    clientId: oauthConfig.googleWebClientId || 'unconfigured-google-client',
    webClientId: oauthConfig.googleWebClientId || 'unconfigured-google-web-client',
    androidClientId:
      oauthConfig.googleAndroidClientId ||
      oauthConfig.googleWebClientId ||
      'unconfigured-google-android-client',
    iosClientId:
      oauthConfig.googleIosClientId ||
      oauthConfig.googleWebClientId ||
      'unconfigured-google-ios-client',
  });

  const [facebookRequest, facebookResponse, promptFacebookAuth] = Facebook.useAuthRequest({
    clientId: oauthConfig.facebookAppId || 'unconfigured-facebook-app-id',
  });

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const exchangeFirebaseIdToken = async (idToken: string) => {
    const tokens = await api.verifyFirebaseToken(idToken, `${Platform.OS} app`);
    await setAuthenticatedSession(tokens);
    if (tokens.isNewUser || !tokens.user.profileCompleted) {
      router.replace('/(auth)/profile-setup');
    } else {
      router.replace('/(tabs)/discover');
    }
  };

  useEffect(() => {
    if (!googleResponse) return;
    if (googleResponse.type === 'cancel' || googleResponse.type === 'dismiss') {
      setBusyAction(null);
      return;
    }
    if (googleResponse.type !== 'success') {
      setBusyAction(null);
      setErrorMessage('Google Sign-In could not be completed. Please try again.');
      return;
    }

    const idToken =
      googleResponse.params?.id_token ?? googleResponse.authentication?.idToken ?? null;
    const accessToken =
      googleResponse.authentication?.accessToken ?? googleResponse.params?.access_token ?? null;

    setBusyAction('google');
    setErrorMessage(null);
    void (async () => {
      try {
        const res = await signInWithGoogleCredentialTokens({ idToken, accessToken });
        await exchangeFirebaseIdToken(res.idToken);
      } catch (error) {
        setErrorMessage(getFriendlyError(error));
      } finally {
        setBusyAction(null);
      }
    })();
  }, [googleResponse]);

  useEffect(() => {
    if (!facebookResponse) return;
    if (facebookResponse.type === 'cancel' || facebookResponse.type === 'dismiss') {
      setBusyAction(null);
      return;
    }
    if (facebookResponse.type !== 'success') {
      setBusyAction(null);
      setErrorMessage('Facebook Sign-In could not be completed. Please try again.');
      return;
    }

    const accessToken =
      facebookResponse.authentication?.accessToken ?? facebookResponse.params?.access_token ?? '';

    setBusyAction('facebook');
    setErrorMessage(null);
    void (async () => {
      try {
        const res = await signInWithFacebookAccessToken(accessToken);
        await exchangeFirebaseIdToken(res.idToken);
      } catch (error) {
        setErrorMessage(getFriendlyError(error));
      } finally {
        setBusyAction(null);
      }
    })();
  }, [facebookResponse]);

  const getFriendlyError = (error: unknown): string => {
    const firebaseCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    if (firebaseCode.startsWith('auth/')) {
      return mapFirebaseAuthError(error);
    }
    return getErrorMessage(error);
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setTouched(false);
    setErrorMessage(null);
    setInfoMessage(null);
  };

  const emailCheck = emailSchema.safeParse(email);
  const passwordRuleCheck = passwordSchema.safeParse(password);

  const emailFieldError =
    touched && !emailCheck.success ? emailCheck.error.issues[0]?.message : null;
  const registerPasswordError =
    touched && mode === 'register' && !passwordRuleCheck.success
      ? passwordRuleCheck.error.issues[0]?.message
      : touched && mode === 'login' && !password
        ? 'Enter your password.'
        : null;
  const confirmPasswordError =
    touched &&
      (mode === 'register' || mode === 'reset_confirm') &&
      password !== confirmPassword
      ? 'Passwords do not match.'
      : null;

  const isBusy = busyAction !== null;

  const handleEmailLogin = async () => {
    setTouched(true);
    setErrorMessage(null);
    setInfoMessage(null);
    if (!emailCheck.success || !password) return;
    if (!firebaseReady) {
      setErrorMessage(
        'Firebase Auth is not configured yet. Add EXPO_PUBLIC_FIREBASE_* values in android-app/.env.',
      );
      return;
    }

    setBusyAction('email_login');
    try {
      const res = await signInWithEmailPassword(emailCheck.data, password);
      if (res.status === 'needs_verification') {
        setPendingEmail(res.email);
        setInfoMessage('Verify your email link first, then tap Continue below.');
        setMode('verify_email');
        return;
      }
      await exchangeFirebaseIdToken(res.idToken);
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmailRegister = async () => {
    setTouched(true);
    setErrorMessage(null);
    setInfoMessage(null);
    if (!emailCheck.success || !passwordRuleCheck.success || password !== confirmPassword) return;
    if (!firebaseReady) {
      setErrorMessage(
        'Firebase Auth is not configured yet. Add EXPO_PUBLIC_FIREBASE_* values in android-app/.env.',
      );
      return;
    }

    setBusyAction('email_register');
    try {
      const outcome = await registerWithEmailPassword(emailCheck.data, password);
      setPendingEmail(outcome.email);
      setResendCooldown(30);
      setInfoMessage(`Verification link sent to ${outcome.email}.`);
      setMode('verify_email');
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckEmailVerification = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    setBusyAction('check_verify');
    try {
      const res = await checkEmailVerificationStatus();
      if (!res.verified) {
        setErrorMessage(
          'Your email is still unverified. Click the link in your inbox, then try again.',
        );
        return;
      }
      await exchangeFirebaseIdToken(res.idToken);
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleResendVerification = async () => {
    if (resendCooldown > 0) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setBusyAction('resend_verify');
    try {
      await sendVerificationEmailToCurrentUser();
      setResendCooldown(30);
      setInfoMessage(`Verification email resent to ${pendingEmail || email}.`);
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendPasswordReset = async () => {
    setTouched(true);
    setErrorMessage(null);
    setInfoMessage(null);
    if (!emailCheck.success) return;
    if (!firebaseReady) {
      setErrorMessage(
        'Firebase Auth is not configured yet. Add EXPO_PUBLIC_FIREBASE_* values in android-app/.env.',
      );
      return;
    }

    setBusyAction('send_reset');
    try {
      await sendPasswordReset(emailCheck.data);
      setInfoMessage(`Password reset instructions sent to ${emailCheck.data}.`);
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmPasswordReset = async () => {
    setTouched(true);
    setErrorMessage(null);
    setInfoMessage(null);
    if (!resetCode.trim() || !passwordRuleCheck.success || password !== confirmPassword) return;

    setBusyAction('confirm_reset');
    try {
      await confirmPasswordResetWithCode(resetCode, password);
      setResetCode('');
      setPassword('');
      setConfirmPassword('');
      setMode('login');
      setInfoMessage('Password updated successfully. Sign in with your new password.');
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setBusyAction(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    if (!firebaseReady) {
      setErrorMessage(
        'Firebase Auth is not configured yet. Add EXPO_PUBLIC_FIREBASE_* values in android-app/.env.',
      );
      return;
    }

    if (Platform.OS === 'web') {
      setBusyAction('google');
      try {
        const res = await signInWithGooglePopup();
        await exchangeFirebaseIdToken(res.idToken);
      } catch (error) {
        setErrorMessage(getFriendlyError(error));
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (
      !oauthConfig.googleWebClientId &&
      !oauthConfig.googleAndroidClientId &&
      !oauthConfig.googleIosClientId
    ) {
      setErrorMessage(
        'Google OAuth client ID is not configured. Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID / EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID.',
      );
      return;
    }

    setBusyAction('google');
    try {
      await promptGoogleAuth();
    } catch (error) {
      setBusyAction(null);
      setErrorMessage(getFriendlyError(error));
    }
  };

  const handleFacebookSignIn = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    if (!firebaseReady) {
      setErrorMessage(
        'Firebase Auth is not configured yet. Add EXPO_PUBLIC_FIREBASE_* values in android-app/.env.',
      );
      return;
    }

    if (Platform.OS === 'web') {
      setBusyAction('facebook');
      try {
        const res = await signInWithFacebookPopup();
        await exchangeFirebaseIdToken(res.idToken);
      } catch (error) {
        setErrorMessage(getFriendlyError(error));
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (!oauthConfig.facebookAppId) {
      setErrorMessage(
        'Facebook App ID is not configured. Set EXPO_PUBLIC_FACEBOOK_APP_ID in android-app/.env.',
      );
      return;
    }

    setBusyAction('facebook');
    try {
      await promptFacebookAuth();
    } catch (error) {
      setBusyAction(null);
      setErrorMessage(getFriendlyError(error));
    }
  };

  const renderSocialProviders = () => (
    <View style={styles.socialSection}>
      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>OR CONTINUE WITH</Text>
        <View style={styles.dividerLine} />
      </View>

      <View style={styles.socialButtonsRow}>
        <Pressable
          onPress={() => void handleGoogleSignIn()}
          disabled={isBusy || (Platform.OS !== 'web' && !googleRequest)}
          accessibilityRole="button"
          accessibilityLabel="Continue with Google"
          style={({ pressed }) => [
            styles.socialBtn,
            pressed && !isBusy && styles.pressed,
            isBusy && styles.disabledBtn,
          ]}
        >
          {busyAction === 'google' ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <>
              <View style={[styles.providerBadge, { backgroundColor: '#FFFFFF' }]}>
                <Text style={styles.googleGlyph}>G</Text>
              </View>
              <Text style={styles.socialBtnText}>Google</Text>
            </>
          )}
        </Pressable>

        <Pressable
          onPress={() => void handleFacebookSignIn()}
          disabled={isBusy || (Platform.OS !== 'web' && !facebookRequest)}
          accessibilityRole="button"
          accessibilityLabel="Continue with Facebook"
          style={({ pressed }) => [
            styles.socialBtn,
            styles.facebookBtn,
            pressed && !isBusy && styles.pressed,
            isBusy && styles.disabledBtn,
          ]}
        >
          {busyAction === 'facebook' ? (
            <ActivityIndicator size="small" color={colors.text.primary} />
          ) : (
            <>
              <View style={[styles.providerBadge, { backgroundColor: '#1877F2' }]}>
                <Text style={styles.facebookGlyph}>f</Text>
              </View>
              <Text style={styles.socialBtnText}>Facebook</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );

  return (
    <StudioBackdrop>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            {
              paddingTop: Math.max(insets.top, spacing[2]) + spacing[1],
              paddingBottom: Math.max(insets.bottom, spacing[3]) + spacing[2],
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandHero}>
            <SoftGradientSurface
              colors={gradients.brandPulse.colors}
              start={gradients.brandPulse.start}
              end={gradients.brandPulse.end}
              borderRadius={radii.xl}
              style={styles.logoTile}
            >
              <Radio size={26} strokeWidth={iconTokens.strokeWidth} color={colors.text.primary} />
            </SoftGradientSurface>
            <Text style={styles.brandTitle}>Sweety</Text>
            <Text style={styles.brandSubtitle}>
              Live voice rooms, real-time chat, and real friendships powered by Firebase Auth.
            </Text>
          </View>

          {mode === 'login' || mode === 'register' ? (
            <View style={styles.modeSwitchShell}>
              <Pressable
                onPress={() => switchMode('login')}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === 'login' }}
                style={[styles.modeTab, mode === 'login' && styles.modeTabActive]}
              >
                <Text style={[styles.modeTabText, mode === 'login' && styles.modeTabTextActive]}>
                  Sign In
                </Text>
              </Pressable>
              <Pressable
                onPress={() => switchMode('register')}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === 'register' }}
                style={[styles.modeTab, mode === 'register' && styles.modeTabActive]}
              >
                <Text
                  style={[styles.modeTabText, mode === 'register' && styles.modeTabTextActive]}
                >
                  Create Account
                </Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.card}>
            {errorMessage ? (
              <View style={styles.errorBanner}>
                <AlertCircle size={16} color={colors.status.danger} />
                <Text style={styles.errorBannerText}>{errorMessage}</Text>
              </View>
            ) : null}

            {infoMessage ? (
              <View style={styles.infoBanner}>
                <CheckCircle2 size={16} color={colors.status.live} />
                <Text style={styles.infoBannerText}>{infoMessage}</Text>
              </View>
            ) : null}

            {mode === 'login' ? (
              <>
                <Text style={styles.cardTitle}>Welcome back</Text>
                <Text style={styles.cardDesc}>
                  Sign in with your verified email or continue directly via Google or Facebook.
                </Text>

                <EmailField
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  error={emailFieldError}
                />

                <PasswordField
                  label="Password"
                  value={password}
                  onChangeText={(text) => {
                    setPassword(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Enter your password"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((v) => !v)}
                  error={registerPasswordError}
                  accessibilityLabel="Login password"
                />

                <Pressable
                  onPress={() => switchMode('forgot_password')}
                  accessibilityRole="button"
                  style={styles.forgotLinkWrap}
                >
                  <Text style={styles.forgotLinkText}>Forgot password?</Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleEmailLogin()}
                  disabled={isBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Sign in with email and password"
                  style={({ pressed }) => [
                    pressed && !isBusy && styles.pressed,
                    isBusy && styles.disabledBtn,
                  ]}
                >
                  <SoftGradientSurface
                    colors={gradients.brandPulse.colors}
                    start={gradients.brandPulse.start}
                    end={gradients.brandPulse.end}
                    borderRadius={radii.full}
                    style={styles.primaryCta}
                  >
                    {busyAction === 'email_login' ? (
                      <ActivityIndicator size="small" color={colors.text.primary} />
                    ) : (
                      <Text style={styles.primaryCtaText}>Sign In with Email</Text>
                    )}
                  </SoftGradientSurface>
                </Pressable>

                {renderSocialProviders()}
              </>
            ) : mode === 'register' ? (
              <>
                <Text style={styles.cardTitle}>Create your account</Text>
                <Text style={styles.cardDesc}>
                  We will send a Firebase verification link to confirm your email address.
                </Text>

                <EmailField
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  error={emailFieldError}
                />

                <PasswordField
                  label="Password"
                  value={password}
                  onChangeText={(text) => {
                    setPassword(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Min 8 chars, upper, lower & number"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((v) => !v)}
                  error={registerPasswordError}
                  accessibilityLabel="Registration password"
                />

                <PasswordField
                  label="Confirm password"
                  value={confirmPassword}
                  onChangeText={(text) => {
                    setConfirmPassword(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Re-enter your password"
                  visible={showConfirmPassword}
                  onToggleVisible={() => setShowConfirmPassword((v) => !v)}
                  error={confirmPasswordError}
                  accessibilityLabel="Confirm registration password"
                />

                <Pressable
                  onPress={() => void handleEmailRegister()}
                  disabled={isBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Register email account"
                  style={({ pressed }) => [
                    pressed && !isBusy && styles.pressed,
                    isBusy && styles.disabledBtn,
                  ]}
                >
                  <SoftGradientSurface
                    colors={gradients.brandPulse.colors}
                    start={gradients.brandPulse.start}
                    end={gradients.brandPulse.end}
                    borderRadius={radii.full}
                    style={styles.primaryCta}
                  >
                    {busyAction === 'email_register' ? (
                      <ActivityIndicator size="small" color={colors.text.primary} />
                    ) : (
                      <Text style={styles.primaryCtaText}>Create Account</Text>
                    )}
                  </SoftGradientSurface>
                </Pressable>

                {renderSocialProviders()}
              </>
            ) : mode === 'verify_email' ? (
              <>
                <View style={styles.stateIconOrb}>
                  <MailCheck size={28} color={colors.accent.primaryText} />
                </View>
                <Text style={styles.cardTitle}>Verify your email</Text>
                <Text style={styles.cardDesc}>
                  Open the verification email sent to{' '}
                  <Text style={styles.highlightText}>{pendingEmail || email}</Text> and click the
                  verification link, then tap below to finish entering Sweety.
                </Text>

                <Pressable
                  onPress={() => void handleCheckEmailVerification()}
                  disabled={isBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Check verification and continue"
                  style={({ pressed }) => [
                    pressed && !isBusy && styles.pressed,
                    isBusy && styles.disabledBtn,
                  ]}
                >
                  <SoftGradientSurface
                    colors={gradients.brandPulse.colors}
                    start={gradients.brandPulse.start}
                    end={gradients.brandPulse.end}
                    borderRadius={radii.full}
                    style={styles.primaryCta}
                  >
                    {busyAction === 'check_verify' ? (
                      <ActivityIndicator size="small" color={colors.text.primary} />
                    ) : (
                      <Text style={styles.primaryCtaText}>I&apos;ve Verified — Continue</Text>
                    )}
                  </SoftGradientSurface>
                </Pressable>

                <Pressable
                  onPress={() => void handleResendVerification()}
                  disabled={isBusy || resendCooldown > 0}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    (isBusy || resendCooldown > 0) && styles.disabledBtn,
                    pressed && !isBusy && styles.pressed,
                  ]}
                >
                  {busyAction === 'resend_verify' ? (
                    <ActivityIndicator size="small" color={colors.accent.primaryText} />
                  ) : (
                    <>
                      <RefreshCw size={15} color={colors.accent.primaryText} />
                      <Text style={styles.secondaryBtnText}>
                        {resendCooldown > 0
                          ? `Resend email in ${resendCooldown}s`
                          : 'Resend Verification Email'}
                      </Text>
                    </>
                  )}
                </Pressable>

                <Pressable
                  onPress={() => {
                    void signOutFirebase().then(() => switchMode('login'));
                  }}
                  accessibilityRole="button"
                  style={styles.textLinkBtn}
                >
                  <ArrowLeft size={14} color={colors.text.secondary} />
                  <Text style={styles.textLinkLabel}>Back to Sign In</Text>
                </Pressable>
              </>
            ) : mode === 'forgot_password' ? (
              <>
                <View style={styles.stateIconOrb}>
                  <KeyRound size={26} color={colors.accent.highlight} />
                </View>
                <Text style={styles.cardTitle}>Reset your password</Text>
                <Text style={styles.cardDesc}>
                  Enter your account email and Firebase will send password reset instructions.
                </Text>

                <EmailField
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  error={emailFieldError}
                />

                <Pressable
                  onPress={() => void handleSendPasswordReset()}
                  disabled={isBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Send password reset email"
                  style={({ pressed }) => [
                    pressed && !isBusy && styles.pressed,
                    isBusy && styles.disabledBtn,
                  ]}
                >
                  <SoftGradientSurface
                    colors={gradients.brandPulse.colors}
                    start={gradients.brandPulse.start}
                    end={gradients.brandPulse.end}
                    borderRadius={radii.full}
                    style={styles.primaryCta}
                  >
                    {busyAction === 'send_reset' ? (
                      <ActivityIndicator size="small" color={colors.text.primary} />
                    ) : (
                      <Text style={styles.primaryCtaText}>Send Reset Email</Text>
                    )}
                  </SoftGradientSurface>
                </Pressable>

                <Pressable
                  onPress={() => switchMode('reset_confirm')}
                  accessibilityRole="button"
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>Have a Reset Code? Confirm Reset</Text>
                </Pressable>

                <Pressable
                  onPress={() => switchMode('login')}
                  accessibilityRole="button"
                  style={styles.textLinkBtn}
                >
                  <ArrowLeft size={14} color={colors.text.secondary} />
                  <Text style={styles.textLinkLabel}>Back to Sign In</Text>
                </Pressable>
              </>
            ) : (
              <>
                <View style={styles.stateIconOrb}>
                  <ShieldCheck size={26} color={colors.status.live} />
                </View>
                <Text style={styles.cardTitle}>Confirm password reset</Text>
                <Text style={styles.cardDesc}>
                  Paste the action code (`oobCode`) from your Firebase reset link and set a new
                  strong password.
                </Text>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>Reset Code</Text>
                  <View style={styles.inputShell}>
                    <KeyRound size={16} color={colors.text.muted} />
                    <TextInput
                      value={resetCode}
                      onChangeText={setResetCode}
                      placeholder="Paste reset code"
                      placeholderTextColor={colors.text.muted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={styles.textInput}
                      accessibilityLabel="Password reset code"
                    />
                  </View>
                </View>

                <PasswordField
                  label="New password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Min 8 chars, upper, lower & number"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((v) => !v)}
                  error={
                    touched && !passwordRuleCheck.success
                      ? passwordRuleCheck.error.issues[0]?.message
                      : null
                  }
                  accessibilityLabel="New password"
                />

                <PasswordField
                  label="Confirm new password"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter new password"
                  visible={showConfirmPassword}
                  onToggleVisible={() => setShowConfirmPassword((v) => !v)}
                  error={confirmPasswordError}
                  accessibilityLabel="Confirm new password"
                />

                <Pressable
                  onPress={() => void handleConfirmPasswordReset()}
                  disabled={isBusy}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    pressed && !isBusy && styles.pressed,
                    isBusy && styles.disabledBtn,
                  ]}
                >
                  <SoftGradientSurface
                    colors={gradients.brandPulse.colors}
                    start={gradients.brandPulse.start}
                    end={gradients.brandPulse.end}
                    borderRadius={radii.full}
                    style={styles.primaryCta}
                  >
                    {busyAction === 'confirm_reset' ? (
                      <ActivityIndicator size="small" color={colors.text.primary} />
                    ) : (
                      <Text style={styles.primaryCtaText}>Update Password</Text>
                    )}
                  </SoftGradientSurface>
                </Pressable>

                <Pressable
                  onPress={() => switchMode('forgot_password')}
                  accessibilityRole="button"
                  style={styles.textLinkBtn}
                >
                  <ArrowLeft size={14} color={colors.text.secondary} />
                  <Text style={styles.textLinkLabel}>Back to Forgot Password</Text>
                </Pressable>
              </>
            )}
          </View>

          <View style={styles.footerMeta}>
            <Pressable
              onPress={() => setPolicySheetVisible(true)}
              accessibilityRole="button"
              style={styles.policyLinkWrap}
            >
              <Text style={styles.policyText}>
                By signing in, you agree to our{' '}
                <Text style={styles.policyLink}>Community & Privacy Guidelines</Text>.
              </Text>
            </Pressable>

            {typeof __DEV__ !== 'undefined' && __DEV__ ? (
              <Pressable
                onPress={() => router.push('/dev-diagnostics' as never)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.devDiagBtn, pressed && styles.pressed]}
              >
                <Text style={styles.devDiagText}>Test Backend Connection (Dev)</Text>
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={policySheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPolicySheetVisible(false)}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Community & Privacy Guidelines</Text>
              <Pressable onPress={() => setPolicySheetVisible(false)} hitSlop={8}>
                <X size={20} color={colors.text.secondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.sheetBody}>
              <Text style={styles.sheetParagraph}>
                Sweety uses Firebase Authentication to secure your email, Google, or Facebook
                sign-in. We never store your Firebase password or expose your email publicly.
              </Text>
              <Text style={styles.sheetParagraph}>
                Respect fellow participants across rooms and direct messages. Abusive conduct,
                impersonation, and spam can be reported directly from any room or message.
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </StudioBackdrop>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scroll: {
    paddingHorizontal: layoutTokens.mobile.screenGutter,
    gap: spacing[2],
  },
  brandHero: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: spacing[1],
  },
  logoTile: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    ...typography.h1,
    color: colors.text.primary,
  },
  brandSubtitle: {
    ...typography.caption,
    color: colors.text.secondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  modeSwitchShell: {
    flexDirection: 'row',
    backgroundColor: colors.bg.surface,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: 4,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    minHeight: 40,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    backgroundColor: colors.accent.primary,
  },
  modeTabText: {
    ...typography.label,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  modeTabTextActive: {
    color: colors.text.primary,
    fontWeight: fontWeights.bold,
  },
  card: {
    backgroundColor: colors.bg.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[3],
    gap: spacing.compact,
  },
  cardTitle: {
    ...typography.h2,
    color: colors.text.primary,
  },
  cardDesc: {
    ...typography.body,
    color: colors.text.secondary,
  },
  highlightText: {
    color: colors.accent.primaryText,
    fontWeight: fontWeights.bold,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: spacing.compact,
    borderRadius: radii.lg,
    backgroundColor: colors.status.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.status.dangerBorder,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.status.danger,
    flex: 1,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: spacing.compact,
    borderRadius: radii.lg,
    backgroundColor: colors.status.liveSubtle,
    borderWidth: 1,
    borderColor: colors.status.liveBorder,
  },
  infoBannerText: {
    ...typography.caption,
    color: colors.status.live,
    flex: 1,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  inputShell: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: radii.lg,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  inputShellError: {
    borderColor: colors.status.danger,
  },
  textInput: {
    flex: 1,
    ...typography.body,
    color: colors.text.primary,
    paddingVertical: 10,
  },
  eyeBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldErrorText: {
    ...typography.caption,
    color: colors.status.danger,
  },
  forgotLinkWrap: {
    alignSelf: 'flex-end',
    paddingVertical: 2,
  },
  forgotLinkText: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.accent.primaryText,
  },
  primaryCta: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryCtaText: {
    ...typography.label,
    fontSize: 15,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  secondaryBtn: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.accent.border,
    paddingHorizontal: spacing[2],
  },
  secondaryBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.accent.primaryText,
  },
  textLinkBtn: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  textLinkLabel: {
    ...typography.caption,
    fontWeight: fontWeights.semibold,
    color: colors.text.secondary,
  },
  stateIconOrb: {
    width: 52,
    height: 52,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.glass,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  socialSection: {
    gap: spacing.compact,
    marginTop: 4,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border.subtle,
  },
  dividerText: {
    ...typography.micro,
    color: colors.text.muted,
  },
  socialButtonsRow: {
    flexDirection: 'row',
    gap: spacing.compact,
  },
  socialBtn: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radii.full,
    backgroundColor: colors.bg.elevated,
    borderWidth: 1,
    borderColor: colors.border.default,
  },
  facebookBtn: {
    borderColor: 'rgba(24, 119, 242, 0.45)',
  },
  providerBadge: {
    width: 24,
    height: 24,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleGlyph: {
    fontSize: 13,
    fontWeight: fontWeights.bold,
    color: '#111827',
  },
  facebookGlyph: {
    fontSize: 14,
    fontWeight: fontWeights.bold,
    color: '#FFFFFF',
  },
  socialBtnText: {
    ...typography.label,
    fontWeight: fontWeights.bold,
    color: colors.text.primary,
  },
  footerMeta: {
    alignItems: 'center',
    gap: spacing[1],
  },
  policyLinkWrap: {
    paddingHorizontal: spacing[2],
  },
  policyText: {
    ...typography.caption,
    color: colors.text.muted,
    textAlign: 'center',
  },
  policyLink: {
    color: colors.accent.primaryText,
  },
  devDiagBtn: {
    paddingHorizontal: spacing[2],
    paddingVertical: 8,
  },
  devDiagText: {
    ...typography.caption,
    color: colors.text.secondary,
  },
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(6, 3, 12, 0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bg.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border.glass,
    padding: spacing[3],
    maxHeight: '60%',
    gap: spacing[2],
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sheetTitle: {
    ...typography.h3,
    color: colors.text.primary,
  },
  sheetBody: {
    gap: spacing.compact,
  },
  sheetParagraph: {
    ...typography.body,
    color: colors.text.secondary,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  pressed: {
    opacity: motion.pressFeedback.opacity,
  },
});
