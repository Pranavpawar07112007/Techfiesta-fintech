'use client';

import { useState, useEffect, useCallback, useMemo, DependencyList } from 'react';
import {
  getDoc,
  getDocs,
  subscribeLocalDbChange,
  type LocalCollectionOrQuery,
  type LocalDocRef,
} from './db-client';

export type WithId<T> = T & { id: string };

export interface UseCollectionResult<T> {
  data: WithId<T>[] | null;
  isLoading: boolean;
  error: Error | null;
}

export interface UseDocResult<T> {
  data: WithId<T> | null;
  isLoading: boolean;
  error: Error | null;
}

function pathMatches(changedPaths: string[], targetPath: string): boolean {
  if (changedPaths.length === 0) return true;
  return changedPaths.some(
    (p) =>
      p === targetPath ||
      p.startsWith(`${targetPath}/`) ||
      targetPath.startsWith(`${p}/`)
  );
}

export function useCollection<T = any>(
  memoizedTarget: LocalCollectionOrQuery | null | undefined
): UseCollectionResult<T> {
  const [data, setData] = useState<WithId<T>[] | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);

  const serializedKey = memoizedTarget
    ? JSON.stringify({
        path: memoizedTarget.path,
        constraints: memoizedTarget.__kind === 'query' ? memoizedTarget.constraints : [],
      })
    : null;

  const fetchCollection = useCallback(async () => {
    if (!memoizedTarget) {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    try {
      const snap = await getDocs<T>(memoizedTarget);
      const results = snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
      setData(results);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to load collection'));
      setData(null);
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serializedKey]);

  useEffect(() => {
    fetchCollection();
    if (!memoizedTarget) return;
    const targetPath = memoizedTarget.path;
    return subscribeLocalDbChange((changedPaths) => {
      if (pathMatches(changedPaths, targetPath)) {
        fetchCollection();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchCollection]);

  return { data, isLoading, error };
}

export function useDoc<T = any>(
  memoizedDocRef: LocalDocRef | null | undefined
): UseDocResult<T> {
  const [data, setData] = useState<WithId<T> | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);

  const docPath = memoizedDocRef?.path ?? null;

  const fetchDoc = useCallback(async () => {
    if (!memoizedDocRef) {
      setData(null);
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    try {
      const snap = await getDoc<T>(memoizedDocRef);
      if (snap.exists()) {
        setData({ ...(snap.data() as T), id: snap.id });
      } else {
        setData(null);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to load document'));
      setData(null);
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docPath]);

  useEffect(() => {
    fetchDoc();
    if (!docPath) return;
    return subscribeLocalDbChange((changedPaths) => {
      if (pathMatches(changedPaths, docPath)) {
        fetchDoc();
      }
    });
  }, [fetchDoc, docPath]);

  return { data, isLoading, error };
}

export function useMemoFirebase<T>(factory: () => T, deps: DependencyList): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(factory, deps);
}
