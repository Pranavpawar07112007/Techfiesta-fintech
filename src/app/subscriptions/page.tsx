'use client';

import { useState, useMemo } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertTriangle,
  Calendar,
  Landmark,
  Loader2,
  Repeat,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { AnimatedSection } from '@/components/animated-section';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import { apiPost } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import {
  formatINR,
  type RecurringItem,
  type RecurringResponse,
  type SubscriptionCadence,
  type SubscriptionRow,
} from '@/lib/supabase/types';
import Link from 'next/link';

interface DisplaySubscription {
  key: string;
  merchant_normalized: string;
  cadence: SubscriptionCadence;
  avg_amount: number;
  amount_cv: number;
  billing_day: number;
  next_due_date: string;
  is_emi: boolean;
}

function toMonthlyEquivalent(amount: number, cadence: SubscriptionCadence): number {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (cadence === 'weekly') return safe * 4.33;
  if (cadence === 'yearly') return safe / 12;
  return safe;
}

function isLikelyEmi(merchant: string, flag?: boolean): boolean {
  if (typeof flag === 'boolean') return flag;
  return /\b(EMI|LOAN|NACH|ACH|BAJAJ|HOME\s*LOAN|CAR\s*LOAN)\b/i.test(merchant);
}

export default function SubscriptionsPage() {
  const { toast } = useToast();
  const {
    data: persistedSubs,
    isLoading,
    error: tableError,
    refresh,
  } = useRealtimeTable<SubscriptionRow>('subscriptions', {
    column: 'avg_amount',
    ascending: false,
  });

  const [scannedItems, setScannedItems] = useState<RecurringItem[] | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const items = useMemo<DisplaySubscription[]>(() => {
    if (scannedItems && scannedItems.length > 0) {
      return scannedItems.map((item, idx) => ({
        key: `${item.merchant_normalized}-${idx}`,
        merchant_normalized: item.merchant_normalized,
        cadence: item.cadence,
        avg_amount: Number(item.avg_amount),
        amount_cv: Number(item.amount_cv),
        billing_day: Number(item.billing_day),
        next_due_date: item.next_due_date,
        is_emi: isLikelyEmi(item.merchant_normalized, item.is_emi),
      }));
    }

    return persistedSubs.map((sub) => {
      const merchant = sub.merchant_name ?? sub.merchant_normalized ?? 'Subscription';
      const rawFreq = (sub.frequency ?? sub.cadence ?? 'monthly').toLowerCase();
      const cadence: SubscriptionCadence =
        rawFreq === 'weekly'
          ? 'weekly'
          : rawFreq === 'annual' || rawFreq === 'yearly'
            ? 'yearly'
            : 'monthly';
      const dueStr = (sub.next_expected_at ?? sub.next_due_date ?? '').slice(0, 10);
      const parsedDay = dueStr ? Number(dueStr.slice(8, 10)) : NaN;
      const billingDay =
        Number.isFinite(Number(sub.billing_day)) && Number(sub.billing_day) > 0
          ? Number(sub.billing_day)
          : Number.isFinite(parsedDay) && parsedDay > 0
            ? parsedDay
            : 1;
      const rawAvg = Number(sub.avg_amount);
      return {
        key: sub.id,
        merchant_normalized: merchant,
        cadence,
        avg_amount: rawFreq === 'quarterly' ? rawAvg / 3 : rawAvg,
        amount_cv: Number.isFinite(Number(sub.amount_cv)) ? Number(sub.amount_cv) : 0,
        billing_day: billingDay,
        next_due_date: dueStr || 'TBD',
        is_emi: isLikelyEmi(merchant, sub.is_emi),
      };
    });
  }, [scannedItems, persistedSubs]);

  const summary = useMemo(() => {
    const monthlyTotal = items.reduce(
      (sum, item) => sum + toMonthlyEquivalent(item.avg_amount, item.cadence),
      0
    );
    const emiTotal = items
      .filter((item) => item.is_emi)
      .reduce(
        (sum, item) => sum + toMonthlyEquivalent(item.avg_amount, item.cadence),
        0
      );
    const emiCount = items.filter((item) => item.is_emi).length;
    return { monthlyTotal, emiTotal, emiCount };
  }, [items]);

  const handleRescan = async () => {
    setIsScanning(true);
    setScanError(null);
    try {
      const response = await apiPost<RecurringResponse>(
        '/api/v1/ml/recurring',
        { lookback_days: 180 }
      );
      const nextItems = Array.isArray(response?.items) ? response.items : [];
      setScannedItems(nextItems);
      await refresh();
      toast({
        title: 'Recurring Scan Complete',
        description: `Detected ${nextItems.length} recurring commitment(s) with periodicity ±3d and CV < 5%.`,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to scan recurring bills. Check that FastAPI is running.';
      setScanError(message);
      toast({
        variant: 'destructive',
        title: 'Scan Failed',
        description: message,
      });
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-8">
        <AnimatedSection>
          <div className="mb-6 rounded-xl border bg-card divide-y sm:grid sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Recurring Bills
              </p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {items.length}
              </p>
              <p className="text-xs text-muted-foreground">
                Regular cadence &amp; consistent amount
              </p>
            </div>
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Monthly Equivalent
              </p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatINR(summary.monthlyTotal, 0)}
              </p>
              <p className="text-xs text-muted-foreground">
                Normalized from weekly &amp; yearly cycles
              </p>
            </div>
            <div className="p-5 space-y-1">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Loan &amp; EMI Total
              </p>
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatINR(summary.emiTotal, 0)}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {summary.emiCount} active EMI commitment(s)
              </p>
            </div>
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="text-xl font-semibold tracking-tight">
                  Subscriptions &amp; Fixed Bills
                </CardTitle>
                <CardDescription>
                  Tracks recurring rent, EMIs, SIPs, utilities, and OTT plans.
                </CardDescription>
              </div>
              <Button
                onClick={() => void handleRescan()}
                disabled={isScanning}
              >
                {isScanning ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="mr-2 h-4 w-4" />
                )}
                Re-Scan Recurring Bills
              </Button>
            </CardHeader>

            <CardContent>
              {(tableError || scanError) && (
                <Alert variant="destructive" className="mb-4">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Error</AlertTitle>
                  <AlertDescription>{scanError || tableError}</AlertDescription>
                </Alert>
              )}

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {isLoading && !scannedItems ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <Card key={i}>
                      <CardHeader>
                        <Skeleton className="h-5 w-40" />
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <Skeleton className="h-8 w-28" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-3/4" />
                      </CardContent>
                    </Card>
                  ))
                ) : items.length > 0 ? (
                  items.map((sub) => {
                    const cvPct = Number.isFinite(sub.amount_cv)
                      ? sub.amount_cv * 100
                      : 0;
                    const isStable = sub.amount_cv < 0.05;

                    return (
                      <Card key={sub.key} className="flex flex-col h-full transition-colors hover:border-primary/40">
                        <CardHeader className="pb-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <CardTitle className="text-sm font-semibold truncate">
                                {sub.merchant_normalized}
                              </CardTitle>
                              <div className="flex items-center gap-2">
                                <span
                                  className={
                                    isStable
                                      ? 'inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums'
                                      : 'inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 tabular-nums'
                                  }
                                >
                                  <span
                                    className={
                                      isStable
                                        ? 'h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-500'
                                        : 'h-1.5 w-1.5 rounded-full bg-amber-600 dark:bg-amber-500'
                                    }
                                  />
                                  {isStable ? 'Stable' : 'Variable'} &middot; CV{' '}
                                  {cvPct.toFixed(1)}%
                                </span>
                                {sub.is_emi && (
                                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                                    EMI
                                  </Badge>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-col items-center justify-center rounded-md border bg-muted/70 px-2.5 py-1 text-center shrink-0">
                              <span className="text-[9px] font-medium uppercase tracking-wider text-muted-foreground">
                                Day
                              </span>
                              <span className="text-sm font-semibold leading-tight tabular-nums">
                                {String(sub.billing_day).padStart(2, '0')}
                              </span>
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent className="pt-0 mt-auto flex items-end justify-between gap-2">
                          <div className="flex items-baseline gap-1">
                            <span className="text-2xl font-semibold tracking-tight tabular-nums">
                              {formatINR(sub.avg_amount)}
                            </span>
                            <span className="text-xs text-muted-foreground capitalize">
                              / {sub.cadence}
                            </span>
                          </div>
                          <span className="text-[11px] text-muted-foreground flex items-center gap-1 tabular-nums">
                            <Calendar className="h-3 w-3" />
                            {sub.next_due_date}
                          </span>
                        </CardContent>
                      </Card>
                    );
                  })
                ) : (
                  <div className="col-span-full text-center text-muted-foreground py-16 space-y-3">
                    <Repeat className="size-10 mx-auto text-muted-foreground/60" />
                    <h3 className="text-lg font-semibold text-foreground">
                      No recurring bills detected yet
                    </h3>
                    <p className="text-sm max-w-md mx-auto">
                      Click &quot;Re-Scan Recurring Bills&quot; above after
                      importing transactions or seeding the ReBIT v2.0 sandbox
                      on{' '}
                      <Link href="/accounts" className="underline text-primary">
                        Accounts &amp; Sync
                      </Link>
                      .
                    </p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </AnimatedSection>
      </main>
    </div>
  );
}
