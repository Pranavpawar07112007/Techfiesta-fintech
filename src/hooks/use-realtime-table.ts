'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';

export interface OrderByOption {
  column: string;
  ascending?: boolean;
}

interface IdentifiableRow {
  id: string;
}

export interface UseRealtimeTableResult<T> {
  data: T[];
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

function sortRows<T extends Record<string, unknown>>(
  rows: T[],
  orderColumn?: string,
  ascending = false
): T[] {
  if (!orderColumn) return rows;
  return [...rows].sort((a, b) => {
    const av = a[orderColumn];
    const bv = b[orderColumn];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    let cmp = 0;
    if (typeof av === 'number' && typeof bv === 'number') {
      cmp = av - bv;
    } else {
      cmp = String(av).localeCompare(String(bv));
    }
    return ascending ? cmp : -cmp;
  });
}

export function useRealtimeTable<T extends IdentifiableRow>(
  table: string,
  orderBy?: OrderByOption
): UseRealtimeTableResult<T> {
  const instanceId = useId();
  const [data, setData] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const orderColumn = orderBy?.column;
  const orderAscending = orderBy?.ascending ?? false;

  const refresh = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      setData([]);
      setError('Supabase is not configured yet.');
      setIsLoading(false);
      return;
    }

    const supabase = createClient();
    setError(null);

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user) {
        setData([]);
        setIsLoading(false);
        return;
      }

      let query = supabase.from(table).select('*');
      if (orderColumn) {
        query = query.order(orderColumn, { ascending: orderAscending });
      }

      const { data: rows, error: queryError } = await query;
      if (queryError) {
        throw new Error(queryError.message);
      }

      setData((rows as T[]) ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Failed to load ${table}.`
      );
    } finally {
      setIsLoading(false);
    }
  }, [table, orderColumn, orderAscending]);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setData([]);
      setError('Supabase is not configured yet.');
      setIsLoading(false);
      return;
    }

    const supabase = createClient();
    let isMounted = true;

    setIsLoading(true);
    void refresh();

    const channel = supabase
      .channel(`realtime-${table}-${instanceId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          if (!isMounted) return;

          setData((prev) => {
            if (payload.eventType === 'INSERT') {
              const incoming = payload.new as unknown as T;
              if (!incoming?.id) return prev;
              const next = prev.some((row) => row.id === incoming.id)
                ? prev.map((row) => (row.id === incoming.id ? incoming : row))
                : [incoming, ...prev];
              return sortRows(
                next as unknown as Record<string, unknown>[],
                orderColumn,
                orderAscending
              ) as unknown as T[];
            }

            if (payload.eventType === 'UPDATE') {
              const incoming = payload.new as unknown as T;
              if (!incoming?.id) return prev;
              const next = prev.map((row) =>
                row.id === incoming.id ? incoming : row
              );
              return sortRows(
                next as unknown as Record<string, unknown>[],
                orderColumn,
                orderAscending
              ) as unknown as T[];
            }

            if (payload.eventType === 'DELETE') {
              const deleted = payload.old as Partial<IdentifiableRow>;
              if (!deleted?.id) return prev;
              return prev.filter((row) => row.id !== deleted.id);
            }

            return prev;
          });
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      void supabase.removeChannel(channel);
    };
  }, [table, instanceId, orderColumn, orderAscending, refresh]);

  return { data, isLoading, error, refresh };
}
