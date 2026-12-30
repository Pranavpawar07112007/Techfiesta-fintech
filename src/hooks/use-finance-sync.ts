'use client';

import { useEffect, useId, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';

/**
 * Subscribe to live Supabase Realtime changes across `transactions`, `accounts`,
 * and `subscriptions`. Debounces bursts (e.g. PDF or ReBIT bulk inserts) so
 * dashboards, analytics, and simulators refresh cleanly together without thrashing.
 */
export function useFinanceSync(onChange: () => void, debounceMs = 150): void {
  const instanceId = useId();
  const callbackRef = useRef(onChange);
  callbackRef.current = onChange;

  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        callbackRef.current();
      }, debounceMs);
    };

    const channel = supabase
      .channel(`finance-sync-${instanceId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'accounts' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'subscriptions' },
        scheduleRefresh
      )
      .subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [instanceId, debounceMs]);
}
