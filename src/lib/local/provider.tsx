'use client';

import React, { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LOCAL_DB_HANDLE, type LocalDbHandle } from './db-client';
import {
  signOutLocalUser,
  subscribeAuthChange,
  type LocalAuthHandle,
  type LocalUser,
} from './auth-client';

interface LocalContextValue {
  user: LocalUser | null;
  isUserLoading: boolean;
  userError: Error | null;
  auth: LocalAuthHandle;
  firestore: LocalDbHandle;
}

const LocalContext = createContext<LocalContextValue | undefined>(undefined);

export function LocalProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<LocalUser | null>(null);
  const [isUserLoading, setIsUserLoading] = useState<boolean>(true);
  const [userError, setUserError] = useState<Error | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth', { method: 'GET' })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        setUser(data.user ?? null);
        setIsUserLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setUserError(err instanceof Error ? err : new Error('Failed to load session'));
        setIsUserLoading(false);
      });

    const unsub = subscribeAuthChange((nextUser) => {
      setUser(nextUser);
      setIsUserLoading(false);
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const auth = useMemo<LocalAuthHandle>(
    () => ({
      currentUser: user,
      signOut: signOutLocalUser,
    }),
    [user]
  );

  const value = useMemo<LocalContextValue>(
    () => ({
      user,
      isUserLoading,
      userError,
      auth,
      firestore: LOCAL_DB_HANDLE,
    }),
    [user, isUserLoading, userError, auth]
  );

  return <LocalContext.Provider value={value}>{children}</LocalContext.Provider>;
}

export function useLocalContext(): LocalContextValue {
  const ctx = useContext(LocalContext);
  if (!ctx) {
    throw new Error('useLocalContext must be used within a LocalProvider');
  }
  return ctx;
}

export function useUser() {
  const { user, isUserLoading, userError } = useLocalContext();
  return { user, isUserLoading, userError };
}

export function useAuth() {
  const { auth } = useLocalContext();
  return auth;
}

export function useFirestore() {
  const { firestore } = useLocalContext();
  return firestore;
}
