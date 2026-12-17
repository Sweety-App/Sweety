import type { ReactNativeFirebase } from '@react-native-firebase/app';
import type * as RnFirebaseAuthModule from '@react-native-firebase/auth';
import type {
  Auth,
  AuthCredential,
  User,
} from '@react-native-firebase/auth';
import type * as GoogleSigninModule from '@react-native-google-signin/google-signin';
import type * as FbsdkModule from 'react-native-fbsdk-next';

export type SocialAuthProviderName = 'google' | 'facebook';

export type EmailSignInOutcome =
  | { status: 'verified'; idToken: string; email: string | null; firebaseUid: string; user: User }
  | { status: 'needs_verification'; email: string; firebaseUid: string; user: User };

export interface EmailRegisterOutcome {
  email: string;
  emailVerified: boolean;
  firebaseUid: string;
  user: User;
}

export type EmailCheckOutcome =
  | { verified: true; idToken: string; email: string | null; firebaseUid: string; user: User }
  | { verified: false; email: string | null };

export type NativeSocialSignInOutcome =
  | { status: 'signed_in'; idToken: string; user: User }
  | { status: 'cancelled' };

export interface PendingAccountLink {
  email: string | null;
  attemptedProvider: SocialAuthProviderName;
  existingMethods: string[];
  credential: AuthCredential;
}

export interface FirebaseNativeSdkAdapters {
  getApp?: () => ReactNativeFirebase.FirebaseApp;
  authModule?: typeof RnFirebaseAuthModule;
  googleSignin?: typeof GoogleSigninModule;
  facebookSdk?: typeof FbsdkModule;
  getExtraConfig?: () => Record<string, unknown>;
}

export class AccountConflictNeedsLinkingError extends Error {
  readonly code = 'ACCOUNT_LINK_REQUIRED';
  readonly pendingLink: PendingAccountLink;

  constructor(message: string, pendingLink: PendingAccountLink) {
    super(message);
    this.name = 'AccountConflictNeedsLinkingError';
    this.pendingLink = pendingLink;
  }
}

let testAdapters: FirebaseNativeSdkAdapters | null = null;
let googleConfiguredForWebClientId: string | undefined;
let pendingAccountLinkState: PendingAccountLink | null = null;

/**
 * Allows unit tests to supply lightweight mocks without loading native RN bridges under Node.
 */
export function setFirebaseAuthAdaptersForTests(
  adapters: FirebaseNativeSdkAdapters | null,
): void {
  testAdapters = adapters;
  googleConfiguredForWebClientId = undefined;
  pendingAccountLinkState = null;
}

export function resetFirebaseAuthCacheForTests(): void {
  googleConfiguredForWebClientId = undefined;
  pendingAccountLinkState = null;
}

function getExpoExtra(): Record<string, unknown> {
  if (testAdapters?.getExtraConfig) {
    return testAdapters.getExtraConfig();
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants') as {
      default?: { expoConfig?: { extra?: Record<string, unknown> } };
      expoConfig?: { extra?: Record<string, unknown> };
    };
    const extra = Constants.default?.expoConfig?.extra ?? Constants.expoConfig?.extra;
    return extra && typeof extra === 'object' ? extra : {};
  } catch {
    return {};
  }
}

function loadAppModule(): { getApp: () => ReactNativeFirebase.FirebaseApp } {
  if (testAdapters?.getApp) {
    return { getApp: testAdapters.getApp };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@react-native-firebase/app') as {
    getApp: () => ReactNativeFirebase.FirebaseApp;
  };
}

function loadAuthModule(): typeof RnFirebaseAuthModule {
  if (testAdapters?.authModule) {
    return testAdapters.authModule;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@react-native-firebase/auth') as typeof RnFirebaseAuthModule;
}

function loadGoogleSigninModule(): typeof GoogleSigninModule {
  if (testAdapters?.googleSignin) {
    return testAdapters.googleSignin;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@react-native-google-signin/google-signin') as typeof GoogleSigninModule;
}

function loadFacebookSdkModule(): typeof FbsdkModule {
  if (testAdapters?.facebookSdk) {
    return testAdapters.facebookSdk;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('react-native-fbsdk-next') as typeof FbsdkModule;
}

export function getGoogleWebClientIdFromNativeConfig(): string | undefined {
  const extra = getExpoExtra();
  const value = extra.firebaseGoogleWebClientId;
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return undefined;
}

export function isFacebookNativeConfigured(): boolean {
  const extra = getExpoExtra();
  const fb = extra.facebook as { appID?: unknown; clientToken?: unknown } | undefined;
  return (
    typeof fb?.appID === 'string' &&
    Boolean(fb.appID.trim()) &&
    typeof fb?.clientToken === 'string' &&
    Boolean(fb.clientToken.trim())
  );
}

export function getFirebaseAuthInstance(authOverride?: Auth): Auth {
  if (authOverride) return authOverride;
  const authMod = loadAuthModule();
  if (testAdapters?.authModule && !testAdapters.getApp) {
    return authMod.getAuth();
  }
  const appMod = loadAppModule();
  return authMod.getAuth(appMod.getApp());
}

export function getCurrentFirebaseUser(authOverride?: Auth): User | null {
  try {
    return getFirebaseAuthInstance(authOverride).currentUser;
  } catch {
    return null;
  }
}

export function getPendingAccountLink(): PendingAccountLink | null {
  return pendingAccountLinkState;
}

export function clearPendingAccountLink(): void {
  pendingAccountLinkState = null;
}

function extractAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code ?? '');
  }
  return '';
}

function extractConflictEmail(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const customData = (error as { customData?: { email?: unknown } }).customData;
  if (typeof customData?.email === 'string' && customData.email.trim()) {
    return customData.email.trim().toLowerCase();
  }
  return null;
}

async function handleCredentialConflictError(
  auth: Auth,
  error: unknown,
  attemptedProvider: SocialAuthProviderName,
  credential: AuthCredential,
): Promise<never> {
  if (extractAuthErrorCode(error) !== 'auth/account-exists-with-different-credential') {
    throw error;
  }

  const email = extractConflictEmail(error);
  const authMod = loadAuthModule();
  let existingMethods: string[] = [];
  if (email && typeof authMod.fetchSignInMethodsForEmail === 'function') {
    try {
      existingMethods = await authMod.fetchSignInMethodsForEmail(auth, email);
    } catch {
      existingMethods = [];
    }
  }

  const pendingLink: PendingAccountLink = {
    email,
    attemptedProvider,
    existingMethods,
    credential,
  };
  pendingAccountLinkState = pendingLink;

  const providerList = existingMethods.length > 0 ? ` (${existingMethods.join(', ')})` : '';
  throw new AccountConflictNeedsLinkingError(
    `An account already exists for ${email ?? 'this email'}${providerList}. Sign in with your original method first to link ${attemptedProvider === 'google' ? 'Google' : 'Facebook'}.`,
    pendingLink,
  );
}

export async function linkPendingCredentialToCurrentUser(
  authOverride?: Auth,
): Promise<{ linked: boolean; idToken: string | null }> {
  if (!pendingAccountLinkState) {
    return { linked: false, idToken: null };
  }
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Sign in with your existing account before linking another provider.');
  }

  const pending = pendingAccountLinkState;
  await authMod.linkWithCredential(current, pending.credential);
  pendingAccountLinkState = null;
  const freshToken = await authMod.getIdToken(current, true);
  return { linked: true, idToken: freshToken };
}

export async function registerWithEmailPassword(
  rawEmail: string,
  password: string,
  authOverride?: Auth,
): Promise<EmailRegisterOutcome> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const cred = await authMod.createUserWithEmailAndPassword(auth, normalizedEmail, password);
  await authMod.sendEmailVerification(cred.user);
  return {
    email: cred.user.email ?? normalizedEmail,
    emailVerified: Boolean(cred.user.emailVerified),
    firebaseUid: cred.user.uid,
    user: cred.user,
  };
}

export async function signInWithEmailPassword(
  rawEmail: string,
  password: string,
  authOverride?: Auth,
): Promise<EmailSignInOutcome> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const cred = await authMod.signInWithEmailAndPassword(auth, normalizedEmail, password);
  if (!cred.user.emailVerified) {
    await authMod.reload(cred.user);
  }
  const refreshedUser = auth.currentUser ?? cred.user;
  if (!refreshedUser.emailVerified) {
    return {
      status: 'needs_verification',
      email: refreshedUser.email ?? normalizedEmail,
      firebaseUid: refreshedUser.uid,
      user: refreshedUser,
    };
  }
  const idToken = await authMod.getIdToken(refreshedUser, true);
  return {
    status: 'verified',
    idToken,
    email: refreshedUser.email ?? normalizedEmail,
    firebaseUid: refreshedUser.uid,
    user: refreshedUser,
  };
}

export async function sendVerificationEmailToCurrentUser(authOverride?: Auth): Promise<void> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  const current = auth.currentUser;
  if (!current) {
    throw new Error('No active email session was found. Sign in first to resend verification.');
  }
  await authMod.sendEmailVerification(current);
}

export async function checkEmailVerificationStatus(
  authOverride?: Auth,
): Promise<EmailCheckOutcome> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  const current = auth.currentUser;
  if (!current) {
    throw new Error('No pending email session was found. Please sign in again.');
  }
  await authMod.reload(current);
  const updated = auth.currentUser ?? current;
  if (!updated.emailVerified) {
    return { verified: false, email: updated.email };
  }
  const idToken = await authMod.getIdToken(updated, true);
  return {
    verified: true,
    idToken,
    email: updated.email,
    firebaseUid: updated.uid,
    user: updated,
  };
}

function ensureGoogleSigninConfigured(): void {
  const googleMod = loadGoogleSigninModule();
  const webClientId = getGoogleWebClientIdFromNativeConfig();
  if (googleConfiguredForWebClientId !== undefined && googleConfiguredForWebClientId === (webClientId ?? '')) {
    return;
  }
  googleMod.GoogleSignin.configure({
    ...(webClientId ? { webClientId } : {}),
  });
  googleConfiguredForWebClientId = webClientId ?? '';
}

export async function signInWithGoogleNative(
  authOverride?: Auth,
): Promise<NativeSocialSignInOutcome> {
  const googleMod = loadGoogleSigninModule();
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);

  ensureGoogleSigninConfigured();
  await googleMod.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

  let signInResult: GoogleSigninModule.SignInResponse;
  try {
    signInResult = await googleMod.GoogleSignin.signIn();
  } catch (error) {
    if (
      extractAuthErrorCode(error) === googleMod.statusCodes.SIGN_IN_CANCELLED ||
      extractAuthErrorCode(error) === 'SIGN_IN_CANCELLED'
    ) {
      return { status: 'cancelled' };
    }
    throw error;
  }

  if (googleMod.isCancelledResponse(signInResult)) {
    return { status: 'cancelled' };
  }
  if (!googleMod.isSuccessResponse(signInResult)) {
    throw new Error('Google Sign-In did not return a user account.');
  }

  let googleIdToken = signInResult.data.idToken;
  if (!googleIdToken) {
    const tokens = await googleMod.GoogleSignin.getTokens();
    googleIdToken = tokens.idToken;
  }
  if (!googleIdToken) {
    throw new Error(
      'Google Sign-In did not return an ID token. Verify google-services.json includes an OAuth Web Client ID and your app SHA-1/SHA-256 certificate in Firebase Console.',
    );
  }

  const credential = authMod.GoogleAuthProvider.credential(googleIdToken);
  try {
    const userCredential = await authMod.signInWithCredential(auth, credential);
    const firebaseIdToken = await authMod.getIdToken(userCredential.user, true);
    return { status: 'signed_in', idToken: firebaseIdToken, user: userCredential.user };
  } catch (error) {
    return handleCredentialConflictError(auth, error, 'google', credential);
  }
}

export async function signInWithFacebookNative(
  authOverride?: Auth,
): Promise<NativeSocialSignInOutcome> {
  const fbSdk = loadFacebookSdkModule();
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);

  if (!isFacebookNativeConfigured() && !testAdapters?.facebookSdk) {
    throw new Error(
      'Facebook Login native SDK is not configured in app.json yet. Add your public Meta App ID & Client Token under expo.extra.facebook.',
    );
  }

  const loginResult = await fbSdk.LoginManager.logInWithPermissions(['public_profile', 'email']);
  if (loginResult.isCancelled) {
    return { status: 'cancelled' };
  }

  const tokenData = await fbSdk.AccessToken.getCurrentAccessToken();
  if (!tokenData?.accessToken) {
    throw new Error('Facebook Login did not return a valid access token.');
  }

  const credential = authMod.FacebookAuthProvider.credential(tokenData.accessToken);
  try {
    const userCredential = await authMod.signInWithCredential(auth, credential);
    const firebaseIdToken = await authMod.getIdToken(userCredential.user, true);
    return { status: 'signed_in', idToken: firebaseIdToken, user: userCredential.user };
  } catch (error) {
    return handleCredentialConflictError(auth, error, 'facebook', credential);
  }
}

export async function sendPasswordReset(rawEmail: string, authOverride?: Auth): Promise<void> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  await authMod.sendPasswordResetEmail(auth, rawEmail.trim().toLowerCase());
}

export async function confirmPasswordResetWithCode(
  oobCode: string,
  newPassword: string,
  authOverride?: Auth,
): Promise<void> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  await authMod.confirmPasswordReset(auth, oobCode.trim(), newPassword);
}

export function subscribeFirebaseAuthState(
  listener: (user: User | null) => void,
  authOverride?: Auth,
): () => void {
  try {
    const authMod = loadAuthModule();
    const auth = getFirebaseAuthInstance(authOverride);
    return authMod.onAuthStateChanged(auth, listener);
  } catch {
    return () => {};
  }
}

export function subscribeFirebaseIdToken(
  listener: (user: User | null) => void,
  authOverride?: Auth,
): () => void {
  try {
    const authMod = loadAuthModule();
    const auth = getFirebaseAuthInstance(authOverride);
    return authMod.onIdTokenChanged(auth, listener);
  } catch {
    return () => {};
  }
}

export async function getFreshFirebaseIdToken(
  forceRefresh = false,
  authOverride?: Auth,
): Promise<string | null> {
  try {
    const authMod = loadAuthModule();
    const auth = getFirebaseAuthInstance(authOverride);
    const current = auth.currentUser;
    if (!current) return null;
    return await authMod.getIdToken(current, forceRefresh);
  } catch {
    return null;
  }
}

export async function isFirebaseSessionRecent(
  maxAgeSeconds = 300,
  authOverride?: Auth,
): Promise<boolean> {
  try {
    const authMod = loadAuthModule();
    const auth = getFirebaseAuthInstance(authOverride);
    const current = auth.currentUser;
    if (!current) return false;
    const tokenResult = await authMod.getIdTokenResult(current, false);
    const authMs = Date.parse(tokenResult.authTime);
    if (!Number.isFinite(authMs)) return true;
    return Date.now() - authMs <= maxAgeSeconds * 1000;
  } catch {
    return true;
  }
}

export async function deleteFirebaseUserAccount(authOverride?: Auth): Promise<void> {
  const authMod = loadAuthModule();
  const auth = getFirebaseAuthInstance(authOverride);
  const current = auth.currentUser;
  if (!current) return;
  await authMod.deleteUser(current);
}

export async function signOutFirebase(authOverride?: Auth): Promise<void> {
  pendingAccountLinkState = null;

  try {
    const authMod = loadAuthModule();
    const auth = getFirebaseAuthInstance(authOverride);
    if (auth.currentUser) {
      await authMod.signOut(auth);
    }
  } catch {
    // Proceed cleanly even if Firebase sign-out fails offline
  }

  try {
    const googleMod = loadGoogleSigninModule();
    await googleMod.GoogleSignin.signOut();
  } catch {
    // Ignore when Google Sign-In wasn't used or native module absent in unit tests
  }

  try {
    const fbSdk = loadFacebookSdkModule();
    fbSdk.LoginManager.logOut();
  } catch {
    // Ignore when Facebook SDK wasn't used or native module absent in unit tests
  }
}

export function mapFirebaseAuthError(error: unknown): string {
  if (error instanceof AccountConflictNeedsLinkingError) {
    return error.message;
  }

  const code = extractAuthErrorCode(error);
  switch (code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Sign in instead.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 8 characters with uppercase, lowercase, and numbers).';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment before trying again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email under another sign-in provider. Sign in with your original method to link accounts.';
    case 'auth/credential-already-in-use':
      return 'This provider account is already connected to another Sweety user.';
    case 'auth/provider-already-linked':
      return 'This sign-in provider is already linked to your account.';
    case 'auth/requires-recent-login':
      return 'For security, sign out and sign back in before deleting your account.';
    case 'auth/expired-action-code':
      return 'That reset or verification code has expired. Request a new email.';
    case 'auth/invalid-action-code':
      return 'That reset or verification code is invalid or has already been used.';
    case 'auth/network-request-failed':
      return 'Network error while reaching Firebase Authentication. Check your internet connection.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not enabled yet in Firebase Authentication Console.';
    case 'DEVELOPER_ERROR':
      return 'Google Sign-In native configuration mismatch. Verify your SHA-1/SHA-256 fingerprint and google-services.json in Firebase Console.';
    case 'PLAY_SERVICES_NOT_AVAILABLE':
      return 'Google Play Services is unavailable or outdated on this device.';
    case 'IN_PROGRESS':
      return 'A Google Sign-In flow is already in progress.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return 'Authentication failed. Please try again.';
  }
}
