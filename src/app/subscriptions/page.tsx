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
  Sparkles,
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

    return persistedSubs.map((sub) => ({
      key: sub.id,
      merchant_normalized: sub.merchant_normalized,
      cadence: sub.cadence,
      avg_amount: Number(sub.avg_amount),
      amount_cv: Number(sub.amount_cv),
      billing_day: Number(sub.billing_day),
      next_due_date: sub.next_due_date,
      is_emi: isLikelyEmi(sub.merchant_normalized, sub.is_emi),
    }));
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
          <div className="grid gap-4 sm:grid-cols-3 mb-6">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Detected Commitments</CardDescription>
                <CardTitle className="text-3xl">{items.length}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Inter-arrival periodicity &plusmn;3 days &amp; CV &lt; 5%
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Monthly-Equivalent Burn</CardDescription>
                <CardTitle className="text-3xl">
                  {formatINR(summary.monthlyTotal, 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Weekly &times; 4.33, Yearly &divide; 12
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Auto-Detected EMIs</CardDescription>
                <CardTitle className="text-3xl">
                  {formatINR(summary.emiTotal, 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {summary.emiCount} loan/EMI commitment(s) feeding DTI score
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2">
                  <Repeat className="h-5 w-5 text-primary" />
                  Recurring Bills &amp; Subscriptions
                </CardTitle>
                <CardDescription>
                  Unsupervised statistical detection isolates rent, EMIs, SIPs,
                  OTTs, broadband, and low-jitter utilities without training
                  labels.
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
                      <Card key={sub.key} className="flex flex-col h-full">
                        <CardHeader className="pb-2">
                          <div className="flex items-start justify-between gap-2">
                            <CardTitle className="text-base flex items-center gap-2 min-w-0">
                              {sub.is_emi ? (
                                <Landmark className="h-4 w-4 text-primary shrink-0" />
                              ) : (
                                <Repeat className="h-4 w-4 text-primary shrink-0" />
                              )}
                              <span className="truncate">
                                {sub.merchant_normalized}
                              </span>
                            </CardTitle>
                            {sub.is_emi && (
                              <Badge variant="destructive" className="shrink-0">
                                EMI
                              </Badge>
                            )}
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-3 flex-1">
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-2xl font-bold">
                              {formatINR(sub.avg_amount)}
                            </span>
                            <span className="text-sm text-muted-foreground capitalize">
                              / {sub.cadence}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <Badge
                              className={
                                isStable
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/20'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40 hover:bg-amber-500/20'
                              }
                            >
                              <ShieldCheck className="mr-1 h-3 w-3" />
                              {isStable ? 'Stable' : 'Variable'} &bull; CV{' '}
                              {cvPct.toFixed(2)}%
                            </Badge>
                            <Badge variant="outline">
                              Day {sub.billing_day}
                            </Badge>
                          </div>

                          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5" />
                            <span>Next due: {sub.next_due_date}</span>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })
                ) : (
                  <div className="col-span-full text-center text-muted-foreground py-16 space-y-3">
                    <Sparkles className="size-10 mx-auto text-muted-foreground/60" />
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
