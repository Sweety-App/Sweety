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
import { api, configureApiAuth } from '@/services/api';
import {
  type EmailRegisterOutcome,
  type EmailSignInOutcome,
  type PendingAccountLink,
  checkEmailVerificationStatus,
  clearPendingAccountLink,
  confirmPasswordResetWithCode,
  deleteFirebaseUserAccount,
  getFreshFirebaseIdToken,
  getPendingAccountLink,
  isFirebaseSessionRecent,
  linkPendingCredentialToCurrentUser,
  registerWithEmailPassword,
  sendPasswordReset,
  sendVerificationEmailToCurrentUser,
  signInWithEmailPassword,
  signInWithFacebookNative,
  signInWithGoogleNative,
  signOutFirebase,
  subscribeFirebaseAuthState,
  subscribeFirebaseIdToken,
} from '@/services/firebaseAuth';
import { leaveSharedVoiceSession } from '@/services/voice/VoiceSessionManager';

const STORAGE_KEYS = {
  accessToken: 'sweety_access_token',
  refreshToken: 'sweety_refresh_token',
  recentSearches: 'sweety_recent_searches',
} as const;

export interface ActiveRoomSession {
  id: string;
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
  setAuthenticatedSession: (tokens: AuthTokens, firebaseIdToken?: string) => Promise<void>;
  setUser: (user: UserMe | null) => void;
  signUpWithEmail: (email: string, password: string) => Promise<EmailRegisterOutcome>;
  signInWithEmail: (email: string, password: string) => Promise<EmailSignInContextOutcome>;
  signInWithGoogle: () => Promise<SocialAuthContextOutcome>;
  signInWithFacebook: () => Promise<SocialAuthContextOutcome>;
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
  const [isHydrated, setIsHydrated] = useState(false);
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [hasStoredCredentials, setHasStoredCredentials] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [user, setUser] = useState<UserMe | null>(null);
  const [activeRoom, setActiveRoom] = useState<ActiveRoomSession | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  const [pendingAccountLink, setPendingAccountLink] = useState<PendingAccountLink | null>(null);

  const accessTokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);
  const firebaseUserRef = useRef<User | null>(null);

  const clearSessionState = useCallback(async () => {
    accessTokenRef.current = null;
    refreshTokenRef.current = null;
    firebaseUserRef.current = null;
    setHasStoredCredentials(false);
    setFirebaseUser(null);
    setUser(null);
    setActiveRoom(null);
    setPendingAccountLink(null);
    await Promise.all([
      leaveSharedVoiceSession({ skipBackendReport: true }).catch(() => {}),
      signOutFirebase().catch(() => {}),
    ]);
    await Promise.all([
      writeStorage(STORAGE_KEYS.accessToken, null),
      writeStorage(STORAGE_KEYS.refreshToken, null),
    ]);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: () => accessTokenRef.current,
      getFreshAccessToken: async () => {
        if (firebaseUserRef.current) {
          const fresh = await getFreshFirebaseIdToken(false);
          if (fresh) {
            accessTokenRef.current = fresh;
            return fresh;
          }
        }
        return accessTokenRef.current;
      },
      getRefreshToken: () => refreshTokenRef.current,
      refreshAuthToken: async () => {
        if (!firebaseUserRef.current) return null;
        const fresh = await getFreshFirebaseIdToken(true);
        if (fresh) {
          accessTokenRef.current = fresh;
          await writeStorage(STORAGE_KEYS.accessToken, fresh).catch(() => {});
        }
        return fresh;
      },
      onTokensRefreshed: async ({ accessToken, refreshToken }) => {
        accessTokenRef.current = accessToken;
        refreshTokenRef.current = refreshToken;
        await Promise.all([
          writeStorage(STORAGE_KEYS.accessToken, accessToken),
          writeStorage(STORAGE_KEYS.refreshToken, refreshToken),
        ]);
      },
      onAuthInvalidated: clearSessionState,
    });
  }, [clearSessionState]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [access, refresh, searchesRaw] = await Promise.all([
          readStorage(STORAGE_KEYS.accessToken),
          readStorage(STORAGE_KEYS.refreshToken),
          readStorage(STORAGE_KEYS.recentSearches),
        ]);
        if (!active) return;
        accessTokenRef.current = access;
        refreshTokenRef.current = refresh;
        setHasStoredCredentials(Boolean(access || refresh || firebaseUserRef.current));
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
      } finally {
        if (active) setIsHydrated(true);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubAuth = subscribeFirebaseAuthState((nextFbUser) => {
      firebaseUserRef.current = nextFbUser;
      setFirebaseUser(nextFbUser);
      if (!nextFbUser) {
        if (!refreshTokenRef.current) {
          accessTokenRef.current = null;
          setHasStoredCredentials(false);
          setUser(null);
        }
        return;
      }

      const isPasswordOnlyUnverified =
        !nextFbUser.emailVerified &&
        nextFbUser.providerData?.every((item) => item?.providerId === 'password');
      if (isPasswordOnlyUnverified) {
        return;
      }

      void getFreshFirebaseIdToken(false).then((fresh) => {
        if (fresh && firebaseUserRef.current?.uid === nextFbUser.uid) {
          accessTokenRef.current = fresh;
          setHasStoredCredentials(true);
          void writeStorage(STORAGE_KEYS.accessToken, fresh).catch(() => {});
        }
      });
    });

    const unsubToken = subscribeFirebaseIdToken((nextFbUser) => {
      if (!nextFbUser) return;
      void getFreshFirebaseIdToken(false).then((fresh) => {
        if (fresh) {
          accessTokenRef.current = fresh;
        }
      });
    });

    return () => {
      unsubAuth();
      unsubToken();
    };
  }, []);

  const setAuthenticatedSession = useCallback(
    async (tokens: AuthTokens, firebaseIdToken?: string) => {
      const bearerToken =
        firebaseIdToken ?? (await getFreshFirebaseIdToken(false)) ?? tokens.accessToken;
      accessTokenRef.current = bearerToken;
      refreshTokenRef.current = tokens.refreshToken;
      setHasStoredCredentials(true);
      setUser(tokens.user);
      await Promise.all([
        writeStorage(STORAGE_KEYS.accessToken, bearerToken),
        writeStorage(STORAGE_KEYS.refreshToken, tokens.refreshToken),
      ]);
    },
    [],
  );

  const exchangeFirebaseTokenWithBackend = useCallback(
    async (idToken: string): Promise<AuthTokens> => {
      const deviceLabel = `${Platform.OS} app`;
      const tokens = await api.verifyFirebaseToken(idToken, deviceLabel);
      await setAuthenticatedSession(tokens, idToken);
      return tokens;
    },
    [setAuthenticatedSession],
  );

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

  const signInWithFacebook = useCallback(async (): Promise<SocialAuthContextOutcome> => {
    setIsAuthBusy(true);
    try {
      const res = await signInWithFacebookNative();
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
    const refresh = refreshTokenRef.current;
    try {
      if (accessTokenRef.current || refresh) {
        await api.logout(refresh);
      }
    } catch {
      // Clear local session even if server logout fails
    } finally {
      await clearSessionState();
    }
  }, [clearSessionState]);

  const signOutAllDevices = useCallback(async () => {
    try {
      await api.revokeAllSessions();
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
      void writeStorage(STORAGE_KEYS.recentSearches, JSON.stringify(next));
      return next;
    });
  }, []);

  const clearRecentSearches = useCallback(async () => {
    setRecentSearches([]);
    await writeStorage(STORAGE_KEYS.recentSearches, null);
  }, []);

  const resolvedUid = firebaseUser?.uid ?? user?.firebaseUid ?? null;
  const resolvedEmailVerified = Boolean(firebaseUser?.emailVerified ?? user?.emailVerified);

  return (
    <SessionContext.Provider
      value={{
        isHydrated,
        isLoading: !isHydrated || isAuthBusy,
        hasStoredCredentials,
        isAuthenticated: Boolean(hasStoredCredentials && user),
        isEmailVerified: resolvedEmailVerified,
        firebaseUser,
        firebaseUid: resolvedUid,
        user,
        activeRoom,
        recentSearches,
        pendingAccountLink,
        setAuthenticatedSession,
        setUser,
        signUpWithEmail,
        signInWithEmail,
        signInWithGoogle,
        signInWithFacebook,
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
