import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import type { User } from '@react-native-firebase/auth';
import * as SecureStore from 'expo-secure-store';
import { useQueryClient } from '@tanstack/react-query';
import { type AuthTokens, type RoomRole, type UserMe } from '@/types/api';
import {
  api,
  configureApiAuth,
  getErrorMessage,
  isAccessTokenExpiringSoon,
  restoreSessionWithRefreshToken,
} from '@/services/api';
import {
  type SecureDeviceMetadata,
  clearCredentials,
  getCachedRefreshToken,
  getDeviceMetadata,
  getMemoryAccessToken,
  hydrateAuthStorage,
  saveRefreshToken,
  setMemorySessionTokens,
} from '@/services/auth/tokenStorage';
import {
  type EmailRegisterOutcome,
  type EmailSignInOutcome,
  type PendingAccountLink,
  checkEmailVerificationStatus,
  clearPendingAccountLink,
  confirmPasswordResetWithCode,
  deleteFirebaseUserAccount,
  getPendingAccountLink,
  isFirebaseSessionRecent,
  linkPendingCredentialToCurrentUser,
  registerWithEmailPassword,
  sendPasswordReset,
  sendVerificationEmailToCurrentUser,
  signInWithEmailPassword,
  signInWithGoogleNative,
  signOutFirebase,
  subscribeFirebaseAuthState,
  subscribeFirebaseIdToken,
} from '@/services/firebaseAuth';
import { leaveActiveVoiceSession } from '@/voice';

const RECENT_SEARCHES_KEY = 'tweo_recent_searches';

export type AuthSessionState =
  | 'INITIALIZING'
  | 'RESTORING_SESSION'
  | 'AUTHENTICATED'
  | 'UNAUTHENTICATED'
  | 'ONBOARDING_REQUIRED'
  | 'TEMPORARY_ERROR';

export interface ActiveRoomSession {
  id: string;
  spaceId?: string;
  apiMode?: 'session' | 'legacy';
  title: string;
  role: RoomRole;
  isMuted: boolean;
  livekitRoomName?: string;
  rtcToken?: string;
  rtcUrl?: string;
  participantId?: string;
  tokenExpiresAt?: string;
}

export type SocialAuthContextOutcome =
  | { status: 'authenticated'; tokens: AuthTokens }
  | { status: 'cancelled' };

export type EmailSignInContextOutcome =
  | { status: 'authenticated'; tokens: AuthTokens }
  | EmailSignInOutcome;

interface SessionContextValue {
  authState: AuthSessionState;
  authError: string | null;
  sessionId: string | null;
  isHydrated: boolean;
  isLoading: boolean;
  hasStoredCredentials: boolean;
  isAuthenticated: boolean;
  isEmailVerified: boolean;
  firebaseUser: User | null;
  firebaseUid: string | null;
  user: UserMe | null;
  activeRoom: ActiveRoomSession | null;
  recentSearches: string[];
  pendingAccountLink: PendingAccountLink | null;
  setAuthenticatedSession: (tokens: AuthTokens) => Promise<void>;
  setUser: (user: UserMe | null) => void;
  retrySessionRestore: () => Promise<void>;
  refreshSessionNow: () => Promise<boolean>;
  invalidateSessionFromRealtime: () => Promise<void>;
  signUpWithEmail: (email: string, password: string) => Promise<EmailRegisterOutcome>;
  signInWithEmail: (email: string, password: string) => Promise<EmailSignInContextOutcome>;
  signInWithGoogle: () => Promise<SocialAuthContextOutcome>;
  sendPasswordResetEmail: (email: string) => Promise<void>;
  confirmPasswordReset: (oobCode: string, newPassword: string) => Promise<void>;
  sendEmailVerification: () => Promise<void>;
  checkEmailVerification: () => Promise<{ verified: boolean; tokens?: AuthTokens }>;
  linkPendingProviderAccount: () => Promise<AuthTokens | null>;
  clearPendingProviderLink: () => void;
  signOut: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  setActiveRoom: (room: ActiveRoomSession | null) => void;
  updateActiveRoomMute: (isMuted: boolean) => void;
  addRecentSearch: (term: string) => Promise<void>;
  clearRecentSearches: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

async function readStorage(key: string): Promise<string | null> {
  if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
    return localStorage.getItem(key);
  }
  return SecureStore.getItemAsync(key);
}

async function writeStorage(key: string, value: string | null): Promise<void> {
  if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return;
  }
  if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [authState, setAuthState] = useState<AuthSessionState>('INITIALIZING');
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [hasStoredCredentials, setHasStoredCredentials] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [user, setUserState] = useState<UserMe | null>(null);
  const [activeRoom, setActiveRoom] = useState<ActiveRoomSession | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [pendingAccountLink, setPendingAccountLink] = useState<PendingAccountLink | null>(null);

  const accessTokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const deviceMetaRef = useRef<SecureDeviceMetadata | null>(null);
  const firebaseUserRef = useRef<User | null>(null);
  const restoreInFlightRef = useRef<Promise<void> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearSessionState = useCallback(async () => {
    accessTokenRef.current = null;
    refreshTokenRef.current = null;
    sessionIdRef.current = null;
    firebaseUserRef.current = null;
    setMemorySessionTokens({ accessToken: null, sessionId: null });
    if (mountedRef.current) {
      setSessionId(null);
      setHasStoredCredentials(false);
      setFirebaseUser(null);
      setUserState(null);
      setActiveRoom(null);
      setPendingAccountLink(null);
      setAuthError(null);
      setAuthState('UNAUTHENTICATED');
    }
    await Promise.all([
      leaveActiveVoiceSession({ skipBackendReport: true }).catch(() => { }),
      signOutFirebase().catch(() => { }),
    ]);
    await clearCredentials();
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: () => accessTokenRef.current ?? getMemoryAccessToken(),
      getRefreshToken: () => refreshTokenRef.current ?? getCachedRefreshToken(),
      getDeviceInfo: () => deviceMetaRef.current,
      onTokensRefreshed: async ({ accessToken, refreshToken, expiresInSeconds, sessionId: nextSessionId }) => {
        accessTokenRef.current = accessToken;
        refreshTokenRef.current = refreshToken;
        if (nextSessionId) {
          sessionIdRef.current = nextSessionId;
          if (mountedRef.current) setSessionId(nextSessionId);
        }
        setMemorySessionTokens({
          accessToken,
          sessionId: nextSessionId ?? sessionIdRef.current,
          expiresInSeconds,
        });
        if (mountedRef.current) {
          setHasStoredCredentials(true);
        }
        await saveRefreshToken(refreshToken);
      },
      onAuthInvalidated: clearSessionState,
    });
  }, [clearSessionState]);

  const setUser = useCallback((nextUser: UserMe | null) => {
    setUserState(nextUser);
    if (!nextUser) return;
    setAuthError(null);
    setAuthState(nextUser.profileCompleted ? 'AUTHENTICATED' : 'ONBOARDING_REQUIRED');
  }, []);

  const restoreSession = useCallback(async () => {
    if (restoreInFlightRef.current) {
      return restoreInFlightRef.current;
    }

    const promise = (async () => {
      try {
        const [{ refreshToken, deviceMetadata }, searchesRaw] = await Promise.all([
          hydrateAuthStorage(),
          readStorage(RECENT_SEARCHES_KEY).catch(() => null),
        ]);
        if (!mountedRef.current) return;

        deviceMetaRef.current = deviceMetadata;
        refreshTokenRef.current = refreshToken;

        if (searchesRaw) {
          try {
            const parsed = JSON.parse(searchesRaw);
            if (Array.isArray(parsed)) {
              setRecentSearches(
                parsed.filter((v): v is string => typeof v === 'string').slice(0, 8),
              );
            }
          } catch {
            // Ignore malformed local search history
          }
        }

        if (!refreshToken) {
          accessTokenRef.current = null;
          setMemorySessionTokens({ accessToken: null, sessionId: null });
          setHasStoredCredentials(false);
          setSessionId(null);
          setUserState(null);
          setAuthError(null);
          setAuthState('UNAUTHENTICATED');
          return;
        }

        setHasStoredCredentials(true);
        setAuthError(null);
        setAuthState('RESTORING_SESSION');

        // Refresh only if access token is missing or near expiry; on cold start it is always missing in memory
        const existingAccess = accessTokenRef.current;
        if (!existingAccess || isAccessTokenExpiringSoon(existingAccess, 60)) {
          const outcome = await restoreSessionWithRefreshToken();
          if (!mountedRef.current) return;

          if (outcome.status === 'invalidated' || outcome.status === 'no_token') {
            setAuthState('UNAUTHENTICATED');
            return;
          }
          if (outcome.status === 'transient_error') {
            setAuthError(
              getErrorMessage(
                outcome.error ?? new Error('Unable to reach Tweo servers. Please try again.'),
              ),
            );
            setAuthState('TEMPORARY_ERROR');
            return;
          }
        }

        try {
          const me = await api.getMe();
          if (!mountedRef.current) return;
          setUserState(me);
          setAuthError(null);
          setAuthState(me.profileCompleted ? 'AUTHENTICATED' : 'ONBOARDING_REQUIRED');
        } catch (err) {
          if (!mountedRef.current) return;
          const isAuthFailure =
            err &&
            typeof err === 'object' &&
            'status' in err &&
            ((err as { status: unknown }).status === 401 ||
              (err as { status: unknown }).status === 403);
          if (isAuthFailure) {
            await clearSessionState();
            return;
          }
          // Preserve valid refreshToken on temporary server/network errors
          setAuthError(getErrorMessage(err));
          setAuthState('TEMPORARY_ERROR');
        }
      } finally {
        if (mountedRef.current) {
          setIsHydrated(true);
        }
        restoreInFlightRef.current = null;
      }
    })();

    restoreInFlightRef.current = promise;
    return promise;
  }, [clearSessionState]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  useEffect(() => {
    const unsubAuth = subscribeFirebaseAuthState((nextFbUser) => {
      firebaseUserRef.current = nextFbUser;
      setFirebaseUser(nextFbUser);
      // Backend Tweo JWT + rotating refresh session owns API auth state.
      // Firebase state does not override a missing/revoked Tweo refresh session.
    });

    const unsubToken = subscribeFirebaseIdToken((nextFbUser) => {
      firebaseUserRef.current = nextFbUser;
    });

    return () => {
      unsubAuth();
      unsubToken();
    };
  }, []);

  const setAuthenticatedSession = useCallback(async (tokens: AuthTokens) => {
    const nextSessionId = tokens.sessionId ?? null;
    accessTokenRef.current = tokens.accessToken;
    refreshTokenRef.current = tokens.refreshToken;
    sessionIdRef.current = nextSessionId;
    setMemorySessionTokens({
      accessToken: tokens.accessToken,
      sessionId: nextSessionId,
      expiresInSeconds: tokens.expiresInSeconds,
    });
    setSessionId(nextSessionId);
    setHasStoredCredentials(true);
    setUserState(tokens.user);
    setAuthError(null);
    setAuthState(tokens.user.profileCompleted ? 'AUTHENTICATED' : 'ONBOARDING_REQUIRED');
    await saveRefreshToken(tokens.refreshToken);
  }, []);

  const exchangeFirebaseTokenWithBackend = useCallback(
    async (idToken: string): Promise<AuthTokens> => {
      const device = deviceMetaRef.current ?? (await getDeviceMetadata());
      deviceMetaRef.current = device;
      const tokens = await api.createFirebaseSession(idToken, {
        deviceLabel: device.deviceLabel,
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        platform: device.platform,
        installId: device.installId,
      });
      await setAuthenticatedSession(tokens);
      return tokens;
    },
    [setAuthenticatedSession],
  );

  const retrySessionRestore = useCallback(async () => {
    await restoreSession();
  }, [restoreSession]);

  const refreshSessionNow = useCallback(async (): Promise<boolean> => {
    const outcome = await restoreSessionWithRefreshToken();
    return outcome.status === 'ok';
  }, []);

  const invalidateSessionFromRealtime = useCallback(async () => {
    await clearSessionState();
  }, [clearSessionState]);

  const signUpWithEmail = useCallback(async (email: string, password: string) => {
    setIsAuthBusy(true);
    try {
      return await registerWithEmailPassword(email, password);
    } finally {
      setIsAuthBusy(false);
    }
  }, []);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<EmailSignInContextOutcome> => {
      setIsAuthBusy(true);
      try {
        const res = await signInWithEmailPassword(email, password);
        if (res.status === 'needs_verification') {
          return res;
        }
        if (getPendingAccountLink()) {
          const linked = await linkPendingCredentialToCurrentUser();
          setPendingAccountLink(null);
          const tokens = await exchangeFirebaseTokenWithBackend(linked.idToken ?? res.idToken);
          return { status: 'authenticated', tokens };
        }
        const tokens = await exchangeFirebaseTokenWithBackend(res.idToken);
        return { status: 'authenticated', tokens };
      } finally {
        setIsAuthBusy(false);
      }
    },
    [exchangeFirebaseTokenWithBackend],
  );

  const signInWithGoogle = useCallback(async (): Promise<SocialAuthContextOutcome> => {
    setIsAuthBusy(true);
    try {
      const res = await signInWithGoogleNative();
      if (res.status === 'cancelled') {
        return { status: 'cancelled' };
      }
      if (getPendingAccountLink()) {
        const linked = await linkPendingCredentialToCurrentUser();
        setPendingAccountLink(null);
        const tokens = await exchangeFirebaseTokenWithBackend(linked.idToken ?? res.idToken);
        return { status: 'authenticated', tokens };
      }
      const tokens = await exchangeFirebaseTokenWithBackend(res.idToken);
      return { status: 'authenticated', tokens };
    } catch (error) {
      setPendingAccountLink(getPendingAccountLink());
      throw error;
    } finally {
      setIsAuthBusy(false);
    }
  }, [exchangeFirebaseTokenWithBackend]);

  const sendPasswordResetEmailAction = useCallback(async (email: string) => {
    setIsAuthBusy(true);
    try {
      await sendPasswordReset(email);
    } finally {
      setIsAuthBusy(false);
    }
  }, []);

  const confirmPasswordResetAction = useCallback(
    async (oobCode: string, newPassword: string) => {
      setIsAuthBusy(true);
      try {
        await confirmPasswordResetWithCode(oobCode, newPassword);
      } finally {
        setIsAuthBusy(false);
      }
    },
    [],
  );

  const sendEmailVerificationAction = useCallback(async () => {
    setIsAuthBusy(true);
    try {
      await sendVerificationEmailToCurrentUser();
    } finally {
      setIsAuthBusy(false);
    }
  }, []);

  const checkEmailVerification = useCallback(async () => {
    setIsAuthBusy(true);
    try {
      const res = await checkEmailVerificationStatus();
      if (!res.verified) {
        return { verified: false };
      }
      if (getPendingAccountLink()) {
        const linked = await linkPendingCredentialToCurrentUser();
        setPendingAccountLink(null);
        const tokens = await exchangeFirebaseTokenWithBackend(linked.idToken ?? res.idToken);
        return { verified: true, tokens };
      }
      const tokens = await exchangeFirebaseTokenWithBackend(res.idToken);
      return { verified: true, tokens };
    } finally {
      setIsAuthBusy(false);
    }
  }, [exchangeFirebaseTokenWithBackend]);

  const linkPendingProviderAccount = useCallback(async () => {
    setIsAuthBusy(true);
    try {
      const linked = await linkPendingCredentialToCurrentUser();
      setPendingAccountLink(null);
      if (!linked.linked || !linked.idToken) return null;
      return await exchangeFirebaseTokenWithBackend(linked.idToken);
    } finally {
      setIsAuthBusy(false);
    }
  }, [exchangeFirebaseTokenWithBackend]);

  const clearPendingProviderLink = useCallback(() => {
    clearPendingAccountLink();
    setPendingAccountLink(null);
  }, []);

  const signOut = useCallback(async () => {
    const refresh = refreshTokenRef.current ?? getCachedRefreshToken();
    const hadAccess = Boolean(accessTokenRef.current);
    try {
      if (hadAccess || refresh) {
        await api.logout(refresh);
      }
    } catch {
      // Clear local session cleanly even if backend or network fails
    } finally {
      await clearSessionState();
    }
  }, [clearSessionState]);

  const signOutAllDevices = useCallback(async () => {
    try {
      await api.logoutAll();
    } catch {
      // Clear local session cleanly even if backend or network fails
    } finally {
      await clearSessionState();
    }
  }, [clearSessionState]);

  const deleteAccount = useCallback(async () => {
    setIsAuthBusy(true);
    try {
      const isRecent = await isFirebaseSessionRecent(300);
      if (!isRecent) {
        const err = new Error(
          'For your security, sign out and sign back in right before deleting your account.',
        ) as Error & { code: string };
        err.code = 'auth/requires-recent-login';
        throw err;
      }
      await api.deleteAccount();
      await deleteFirebaseUserAccount();
      await clearSessionState();
    } finally {
      setIsAuthBusy(false);
    }
  }, [clearSessionState]);

  const updateActiveRoomMute = useCallback((isMuted: boolean) => {
    setActiveRoom((prev) => (prev ? { ...prev, isMuted } : null));
  }, []);

  const addRecentSearch = useCallback(async (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [
        clean,
        ...prev.filter((item) => item.toLowerCase() !== clean.toLowerCase()),
      ].slice(0, 8);
      void writeStorage(RECENT_SEARCHES_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(async () => {
    setRecentSearches([]);
    await writeStorage(RECENT_SEARCHES_KEY, null);
  }, []);

  const resolvedUid = firebaseUser?.uid ?? user?.firebaseUid ?? null;
  const resolvedEmailVerified = Boolean(firebaseUser?.emailVerified ?? user?.emailVerified);

  return (
    <SessionContext.Provider
      value={{
        authState,
        authError,
        sessionId,
        isHydrated,
        isLoading: !isHydrated || authState === 'INITIALIZING' || authState === 'RESTORING_SESSION' || isAuthBusy,
        hasStoredCredentials,
        isAuthenticated: authState === 'AUTHENTICATED' || authState === 'ONBOARDING_REQUIRED',
        isEmailVerified: resolvedEmailVerified,
        firebaseUser,
        firebaseUid: resolvedUid,
        user,
        activeRoom,
        recentSearches,
        pendingAccountLink,
        setAuthenticatedSession,
        setUser,
        retrySessionRestore,
        refreshSessionNow,
        invalidateSessionFromRealtime,
        signUpWithEmail,
        signInWithEmail,
        signInWithGoogle,
        sendPasswordResetEmail: sendPasswordResetEmailAction,
        confirmPasswordReset: confirmPasswordResetAction,
        sendEmailVerification: sendEmailVerificationAction,
        checkEmailVerification,
        linkPendingProviderAccount,
        clearPendingProviderLink,
        signOut,
        signOutAllDevices,
        deleteAccount,
        setActiveRoom,
        updateActiveRoomMute,
        addRecentSearch,
        clearRecentSearches,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used inside SessionProvider');
  }
  return ctx;
}
