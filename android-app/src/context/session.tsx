import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useQueryClient } from '@tanstack/react-query';
import { type AuthTokens, type RoomRole, type UserMe } from '@/types/api';
import { api, configureApiAuth } from '@/services/api';
import { signOutFirebase, subscribeFirebaseAuthState } from '@/services/firebaseAuth';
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

interface SessionContextValue {
  isHydrated: boolean;
  hasStoredCredentials: boolean;
  isAuthenticated: boolean;
  user: UserMe | null;
  activeRoom: ActiveRoomSession | null;
  recentSearches: string[];
  setAuthenticatedSession: (tokens: AuthTokens) => Promise<void>;
  setUser: (user: UserMe | null) => void;
  signOut: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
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
  const [hasStoredCredentials, setHasStoredCredentials] = useState(false);
  const [user, setUser] = useState<UserMe | null>(null);
  const [activeRoom, setActiveRoom] = useState<ActiveRoomSession | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const accessTokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);

  const clearSessionState = useCallback(async () => {
    accessTokenRef.current = null;
    refreshTokenRef.current = null;
    setHasStoredCredentials(false);
    setUser(null);
    setActiveRoom(null);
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
      getRefreshToken: () => refreshTokenRef.current,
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
        setHasStoredCredentials(Boolean(access || refresh));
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
    if (!isHydrated) return;
    return subscribeFirebaseAuthState(() => {
      // Keep Firebase auth listener active for token persistence & revocation lifecycle
    });
  }, [isHydrated]);

  const setAuthenticatedSession = useCallback(async (tokens: AuthTokens) => {
    accessTokenRef.current = tokens.accessToken;
    refreshTokenRef.current = tokens.refreshToken;
    setHasStoredCredentials(true);
    setUser(tokens.user);
    await Promise.all([
      writeStorage(STORAGE_KEYS.accessToken, tokens.accessToken),
      writeStorage(STORAGE_KEYS.refreshToken, tokens.refreshToken),
    ]);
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

  return (
    <SessionContext.Provider
      value={{
        isHydrated,
        hasStoredCredentials,
        isAuthenticated: Boolean(hasStoredCredentials && user),
        user,
        activeRoom,
        recentSearches,
        setAuthenticatedSession,
        setUser,
        signOut,
        signOutAllDevices,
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
