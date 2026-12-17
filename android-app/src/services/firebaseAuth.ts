import { type FirebaseApp, type FirebaseOptions, getApp, getApps, initializeApp } from 'firebase/app';
import * as FirebaseAuthModule from 'firebase/auth';
import {
  type Auth,
  FacebookAuthProvider,
  GoogleAuthProvider,
  type Persistence,
  type Unsubscribe,
  type User,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  getAuth,
  initializeAuth,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';

export interface FirebaseOAuthClientConfig {
  googleWebClientId: string;
  googleAndroidClientId: string;
  googleIosClientId: string;
  facebookAppId: string;
}

export type EmailSignInOutcome =
  | { status: 'verified'; idToken: string; email: string | null; firebaseUid: string }
  | { status: 'needs_verification'; email: string; firebaseUid: string };

export interface EmailRegisterOutcome {
  email: string;
  emailVerified: boolean;
  firebaseUid: string;
}

export type EmailCheckOutcome =
  | { verified: true; idToken: string; email: string | null; firebaseUid: string }
  | { verified: false; email: string | null };

let cachedAuth: Auth | null = null;

function isReactNativeRuntime(): boolean {
  return typeof navigator !== 'undefined' && navigator.product === 'ReactNative';
}

export function getFirebaseWebConfig(): FirebaseOptions | null {
  const apiKey = process.env.EXPO_PUBLIC_FIREBASE_API_KEY?.trim();
  const authDomain = process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim();
  const projectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  const appId = process.env.EXPO_PUBLIC_FIREBASE_APP_ID?.trim();

  if (!apiKey || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    projectId,
    appId,
    ...(process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim()
      ? { storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET.trim() }
      : {}),
    ...(process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim()
      ? { messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID.trim() }
      : {}),
  };
}

export function isFirebaseConfigured(): boolean {
  return getFirebaseWebConfig() !== null;
}

export function getOAuthClientConfig(): FirebaseOAuthClientConfig {
  return {
    googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '',
    googleAndroidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim() ?? '',
    googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ?? '',
    facebookAppId: process.env.EXPO_PUBLIC_FACEBOOK_APP_ID?.trim() ?? '',
  };
}

export function getFirebaseAppInstance(): FirebaseApp {
  if (getApps().length > 0) {
    return getApp();
  }
  const config = getFirebaseWebConfig();
  if (!config) {
    throw new Error(
      'Firebase configuration is missing. Set EXPO_PUBLIC_FIREBASE_API_KEY, EXPO_PUBLIC_FIREBASE_PROJECT_ID, and EXPO_PUBLIC_FIREBASE_APP_ID in android-app/.env.',
    );
  }
  return initializeApp(config);
}

export function getFirebaseAuthInstance(): Auth {
  if (cachedAuth) return cachedAuth;
  const app = getFirebaseAppInstance();

  if (isReactNativeRuntime()) {
    try {
      const getRnPersistence = (
        FirebaseAuthModule as unknown as {
          getReactNativePersistence?: (storage: unknown) => Persistence;
        }
      ).getReactNativePersistence;

      if (typeof getRnPersistence === 'function') {
        // Dynamically loaded only in React Native so Node/Vitest never parses native Flow modules
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const asyncStorageModule = require('@react-native-async-storage/async-storage') as {
          default?: unknown;
        };
        const storageImpl = asyncStorageModule.default ?? asyncStorageModule;
        cachedAuth = initializeAuth(app, {
          persistence: getRnPersistence(storageImpl),
        });
        return cachedAuth;
      }
    } catch {
      // Fallback to getAuth when Firebase Auth was already initialized on hot reload
    }
  }

  cachedAuth = getAuth(app);
  return cachedAuth;
}

export function resetFirebaseAuthCacheForTests(): void {
  cachedAuth = null;
}

export async function registerWithEmailPassword(
  rawEmail: string,
  password: string,
  authOverride?: Auth,
): Promise<EmailRegisterOutcome> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
  await sendEmailVerification(cred.user);
  return {
    email: cred.user.email ?? normalizedEmail,
    emailVerified: cred.user.emailVerified,
    firebaseUid: cred.user.uid,
  };
}

export async function signInWithEmailPassword(
  rawEmail: string,
  password: string,
  authOverride?: Auth,
): Promise<EmailSignInOutcome> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
  if (!cred.user.emailVerified) {
    await reload(cred.user);
  }
  if (!cred.user.emailVerified) {
    return {
      status: 'needs_verification',
      email: cred.user.email ?? normalizedEmail,
      firebaseUid: cred.user.uid,
    };
  }
  const idToken = await cred.user.getIdToken(true);
  return {
    status: 'verified',
    idToken,
    email: cred.user.email ?? normalizedEmail,
    firebaseUid: cred.user.uid,
  };
}

export async function sendVerificationEmailToCurrentUser(authOverride?: Auth): Promise<void> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  const current = auth.currentUser;
  if (!current) {
    throw new Error('No pending email registration session was found. Please sign in first.');
  }
  await sendEmailVerification(current);
}

export async function checkEmailVerificationStatus(
  authOverride?: Auth,
): Promise<EmailCheckOutcome> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  const current = auth.currentUser;
  if (!current) {
    throw new Error('No pending email session was found. Please sign in again.');
  }
  await reload(current);
  if (!current.emailVerified) {
    return { verified: false, email: current.email };
  }
  const idToken = await current.getIdToken(true);
  return {
    verified: true,
    idToken,
    email: current.email,
    firebaseUid: current.uid,
  };
}

export async function signInWithGoogleCredentialTokens(
  tokens: { idToken?: string | null; accessToken?: string | null },
  authOverride?: Auth,
): Promise<{ idToken: string; user: User }> {
  if (!tokens.idToken && !tokens.accessToken) {
    throw new Error('Google sign-in did not return an OAuth token.');
  }
  const auth = authOverride ?? getFirebaseAuthInstance();
  const credential = GoogleAuthProvider.credential(
    tokens.idToken ?? null,
    tokens.accessToken ?? null,
  );
  const result = await signInWithCredential(auth, credential);
  const firebaseIdToken = await result.user.getIdToken(true);
  return { idToken: firebaseIdToken, user: result.user };
}

export async function signInWithGooglePopup(
  authOverride?: Auth,
): Promise<{ idToken: string; user: User }> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  const result = await signInWithPopup(auth, provider);
  const firebaseIdToken = await result.user.getIdToken(true);
  return { idToken: firebaseIdToken, user: result.user };
}

export async function signInWithFacebookAccessToken(
  accessToken: string,
  authOverride?: Auth,
): Promise<{ idToken: string; user: User }> {
  if (!accessToken.trim()) {
    throw new Error('Facebook sign-in did not return an access token.');
  }
  const auth = authOverride ?? getFirebaseAuthInstance();
  const credential = FacebookAuthProvider.credential(accessToken.trim());
  const result = await signInWithCredential(auth, credential);
  const firebaseIdToken = await result.user.getIdToken(true);
  return { idToken: firebaseIdToken, user: result.user };
}

export async function signInWithFacebookPopup(
  authOverride?: Auth,
): Promise<{ idToken: string; user: User }> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  const provider = new FacebookAuthProvider();
  provider.addScope('email');
  provider.addScope('public_profile');
  const result = await signInWithPopup(auth, provider);
  const firebaseIdToken = await result.user.getIdToken(true);
  return { idToken: firebaseIdToken, user: result.user };
}

export async function sendPasswordReset(rawEmail: string, authOverride?: Auth): Promise<void> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  await sendPasswordResetEmail(auth, rawEmail.trim().toLowerCase());
}

export async function confirmPasswordResetWithCode(
  oobCode: string,
  newPassword: string,
  authOverride?: Auth,
): Promise<void> {
  const auth = authOverride ?? getFirebaseAuthInstance();
  await confirmPasswordReset(auth, oobCode.trim(), newPassword);
}

export function subscribeFirebaseAuthState(
  listener: (user: User | null) => void,
  authOverride?: Auth,
): Unsubscribe {
  try {
    if (!authOverride && !isFirebaseConfigured()) {
      return () => { };
    }
    const auth = authOverride ?? getFirebaseAuthInstance();
    return onAuthStateChanged(auth, listener);
  } catch {
    return () => { };
  }
}

export async function getFreshFirebaseIdToken(
  forceRefresh = true,
  authOverride?: Auth,
): Promise<string | null> {
  try {
    if (!authOverride && !isFirebaseConfigured()) return null;
    const auth = authOverride ?? getFirebaseAuthInstance();
    if (!auth.currentUser) return null;
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function signOutFirebase(authOverride?: Auth): Promise<void> {
  try {
    if (!authOverride && !isFirebaseConfigured()) return;
    const auth = authOverride ?? getFirebaseAuthInstance();
    await signOut(auth);
  } catch {
    // Allow local backend session cleanup even if Firebase network sign-out fails
  }
}

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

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
      return 'An account already exists with this email using another sign-in provider. Sign in with your original method.';
    case 'auth/expired-action-code':
      return 'That reset or verification code has expired. Request a new email.';
    case 'auth/invalid-action-code':
      return 'That reset or verification code is invalid or has already been used.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in was cancelled before completion.';
    case 'auth/network-request-failed':
      return 'Network error while reaching Firebase Authentication. Check your internet connection.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not enabled yet in Firebase Authentication Console.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return 'Authentication failed. Please try again.';
  }
}
