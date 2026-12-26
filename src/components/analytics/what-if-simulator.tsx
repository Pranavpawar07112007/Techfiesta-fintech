'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Bot,
  ChevronLeft,
  ChevronRight,
  Compass,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  CashflowForecastChart,
  formatINR,
  type ForecastPoint,
} from '@/components/analytics/cashflow-forecast-chart';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface RecurringItem {
  merchant_normalized: string;
  cadence: 'weekly' | 'monthly' | 'yearly';
  avg_amount: number;
  amount_cv: number;
  billing_day: number;
  next_due_date?: string;
}

interface ForecastResponse {
  horizon_days: number;
  buffer_threshold: number;
  breach_date_p50: string | null;
  breach_date_p10: string | null;
  day_60_p10: number;
  day_60_p50: number;
  day_60_p90: number;
  series: ForecastPoint[];
}

interface WhatIfResponse {
  baseline: ForecastResponse;
  simulated: ForecastResponse;
  net_day_60_delta: number;
  breach_triggered: boolean;
}

const DEFAULT_BUFFER = 15000;
const STARTING_BALANCE = 149148;

function formatShortINR(v: number): string {
  const num = Number(v);
  if (!Number.isFinite(num)) return '₹0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${Math.round(abs / 1000)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

interface SimpleCheckpoint {
  label: string;
  normal: number;
  after: number;
  diff: number;
  isSafe: boolean;
}

/**
 * Smoothly interpolates checkpoint values via requestAnimationFrame so lines
 * and dots glide vertically with zero left-to-right redraw flicker.
 */
function useSmoothCheckpoints(
  target: SimpleCheckpoint[]
): SimpleCheckpoint[] {
  const [displayed, setDisplayed] = useState<SimpleCheckpoint[]>(target);
  const currentRef = useRef<SimpleCheckpoint[]>(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (target.length === 0) {
      setDisplayed([]);
      currentRef.current = [];
      return;
    }

    const start =
      currentRef.current.length === target.length
        ? currentRef.current
        : target;
    const startTime = performance.now();
    const duration = 220;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // Ease-out cubic for silky glide
      const eased = 1 - Math.pow(1 - t, 3);

      const next = target.map((goal, idx) => {
        const from = start[idx] ?? goal;
        const normal = Math.round(from.normal + (goal.normal - from.normal) * eased);
        const after = Math.round(from.after + (goal.after - from.after) * eased);
        return {
          ...goal,
          normal,
          after,
          diff: Math.round(after - normal),
          isSafe: goal.isSafe,
        };
      });

      currentRef.current = next;
      setDisplayed(next);

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [target]);

  return displayed;
}

function SimpleBarTooltip({
  active,
  payload,
  label,
  hasSimulation,
  bufferThreshold,
}: {
  active?: boolean;
  payload?: Array<{ payload: SimpleCheckpoint }>;
  label?: string;
  hasSimulation: boolean;
  bufferThreshold: number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;

  return (
    <div className="min-w-[190px] rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg">
      <p className="mb-2 border-b pb-1.5 text-xs font-semibold text-muted-foreground">
        {label}
      </p>
      <div className="space-y-1.5 text-sm">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2.5 rounded-sm bg-blue-500" />
            Normal
          </span>
          <span className="font-bold tabular-nums">
            {formatINR(point.normal)}
          </span>
        </div>
        {hasSimulation && (
          <>
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  className={`size-2.5 rounded-sm ${
                    point.isSafe ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                />
                After changes
              </span>
              <span
                className={`font-bold tabular-nums ${
                  point.isSafe
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatINR(point.after)}
              </span>
            </div>
            {point.diff !== 0 && (
              <div className="flex items-center justify-between border-t pt-1.5 text-xs">
                <span className="text-muted-foreground">Change</span>
                <span
                  className={`font-semibold tabular-nums ${
                    point.diff < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {point.diff > 0 ? '+' : ''}
                  {formatINR(point.diff)}
                </span>
              </div>
            )}
          </>
        )}
        <p className="pt-1 text-[11px] text-muted-foreground">
          {point.isSafe || !hasSimulation
            ? `Above your ${formatINR(bufferThreshold)} minimum`
            : `Below your ${formatINR(bufferThreshold)} minimum`}
        </p>
      </div>
    </div>
  );
}
const DEFAULT_RECURRING: RecurringItem[] = [
  {
    merchant_normalized: 'HDFC HOME LOAN EMI',
    cadence: 'monthly',
    avg_amount: 15200,
    amount_cv: 0,
    billing_day: 5,
  },
  {
    merchant_normalized: 'RENT NOBROKER',
    cadence: 'monthly',
    avg_amount: 22000,
    amount_cv: 0,
    billing_day: 2,
  },
  {
    merchant_normalized: 'ZERODHA COIN SIP',
    cadence: 'monthly',
    avg_amount: 10000,
    amount_cv: 0,
    billing_day: 10,
  },
  {
    merchant_normalized: 'AIRTEL BROADBAND',
    cadence: 'monthly',
    avg_amount: 999,
    amount_cv: 0,
    billing_day: 14,
  },
  {
    merchant_normalized: 'NETFLIX.COM',
    cadence: 'monthly',
    avg_amount: 649,
    amount_cv: 0,
    billing_day: 18,
  },
  {
    merchant_normalized: 'SPOTIFY INDIA',
    cadence: 'monthly',
    avg_amount: 119,
    amount_cv: 0,
    billing_day: 21,
  },
];

/**
 * Generates a deterministic local 60-day preview when the FastAPI ML backend
 * isn't running yet, mirroring the blueprint's Indian salaried reference math.
 */
function buildLocalForecast(
  shocks: {
    extra_monthly_emi: number;
    one_time_expense: number;
    one_time_day_offset: number;
    monthly_income_delta: number;
    cancelled_subscriptions: string[];
  },
  recurring: RecurringItem[],
  bufferThreshold = DEFAULT_BUFFER,
  startingBalance = 149148
): ForecastResponse {
  const start = new Date();
  let balP50 = startingBalance;
  let balP10 = startingBalance;
  let balP90 = startingBalance;
  let breachP50: string | null = null;
  let breachP10: string | null = null;
  const cancelledSet = new Set(shocks.cancelled_subscriptions);
  const series: ForecastPoint[] = [];

  for (let d = 1; d <= 60; d++) {
    const dt = new Date(start);
    dt.setDate(start.getDate() + d);
    const dayOfMonth = dt.getDate();
    const dateStr = dt.toISOString().slice(0, 10);

    const inflow = dayOfMonth === 1 ? 85000 + shocks.monthly_income_delta : 0;
    const schedOut = recurring.reduce((sum, item) => {
      if (cancelledSet.has(item.merchant_normalized)) return sum;
      return item.billing_day === dayOfMonth ? sum + item.avg_amount : sum;
    }, 0);
    const shockOut =
      (dayOfMonth === 5 ? shocks.extra_monthly_emi : 0) +
      (d === shocks.one_time_day_offset ? shocks.one_time_expense : 0);

    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const v50 = isWeekend ? 1450 : 980;
    const scale = Math.sqrt(1 + 0.015 * d);
    const vHigh = v50 + 380 * scale;
    const vLow = Math.max(0, v50 - 320 * scale);

    balP50 += inflow - schedOut - shockOut - v50;
    balP10 += inflow - schedOut - shockOut - vHigh;
    balP90 += inflow - schedOut - shockOut - vLow;

    if (!breachP50 && balP50 < bufferThreshold) breachP50 = dateStr;
    if (!breachP10 && balP10 < bufferThreshold) breachP10 = dateStr;

    series.push({
      date: dateStr,
      p10: Math.round(balP10),
      p50: Math.round(balP50),
      p90: Math.round(balP90),
      band: [Math.round(balP10), Math.round(balP90)],
    });
  }

  const last = series[series.length - 1];
  return {
    horizon_days: 60,
    buffer_threshold: bufferThreshold,
    breach_date_p50: breachP50,
    breach_date_p10: breachP10,
    day_60_p10: last.p10,
    day_60_p50: last.p50,
    day_60_p90: last.p90,
    series,
  };
}

const TOUR_STEPS = [
  {
    title: 'Step 1: Pick a quick example (or start fresh)',
    description:
      'Use one of the preset buttons like "Car EMI + Goa Trip" to instantly see a real-life scenario, or click Reset to start from ₹0.',
    tip: 'Great for quickly checking big decisions without typing anything.',
  },
  {
    title: 'Step 2: Move the sliders on the left',
    description:
      'Try adding a monthly loan EMI, a one-time expense (plus the day you will pay it), or a change in monthly income. The chart updates automatically.',
    tip: 'Drag slowly to watch how even a small ₹2,000 change adds up over 60 days.',
  },
  {
    title: 'Step 3: Pause or cancel monthly bills',
    description:
      'Check the box next to any subscription (like Netflix or Spotify) to see how much extra cushion you get by cancelling it.',
    tip: 'Cancelled bills turn struck-through so you can easily compare.',
  },
  {
    title: 'Step 4: Read the 2 simple lines on the chart',
    description:
      'Compare just 3 moments: Today, In 1 Month, and In 2 Months. Blue line = your normal balance. Green line = safe after changes. Red line = drops below your ₹15,000 minimum.',
    tip: 'The exact ₹ amount sits right on each dot. Switch to "Daily Line" anytime if you want a day-by-day view.',
  },
  {
    title: 'Step 5: Check the verdict & ask AI',
    description:
      'A green banner means you stay safely above your minimum. A red banner warns the exact date you dip below it. Click "Ask AI Advisor about this scenario" for plain-English advice.',
    tip: 'Your active slider numbers are copied right into the chat prompt automatically.',
  },
];

export function WhatIfSimulator() {
  const [extraEmi, setExtraEmi] = useState(0);
  const [oneTimeExpense, setOneTimeExpense] = useState(0);
  const [oneTimeDayOffset, setOneTimeDayOffset] = useState(15);
  const [incomeDelta, setIncomeDelta] = useState(0);
  const [incomeText, setIncomeText] = useState('');
  const [cancelledSubs, setCancelledSubs] = useState<string[]>([]);
  const [recurringItems, setRecurringItems] =
    useState<RecurringItem[]>(DEFAULT_RECURRING);

  const [showTour, setShowTour] = useState(true);
  const [tourStep, setTourStep] = useState(0);
  const [chartMode, setChartMode] = useState<'simple' | 'daily'>('simple');

  const [liveResult, setLiveResult] = useState<WhatIfResponse | null>(null);
  const [dataSource, setDataSource] = useState<'live' | 'preview'>('preview');
  const [isUpdating, setIsUpdating] = useState(false);

  const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL?.replace(/\/$/, '');

  // Synchronous instant local preview (zero lag while dragging sliders!)
  const localResult: WhatIfResponse = useMemo(() => {
    const baseline = buildLocalForecast(
      {
        extra_monthly_emi: 0,
        one_time_expense: 0,
        one_time_day_offset: oneTimeDayOffset,
        monthly_income_delta: 0,
        cancelled_subscriptions: [],
      },
      recurringItems
    );
    const simulated = buildLocalForecast(
      {
        extra_monthly_emi: extraEmi,
        one_time_expense: oneTimeExpense,
        one_time_day_offset: oneTimeDayOffset,
        monthly_income_delta: incomeDelta,
        cancelled_subscriptions: cancelledSubs,
      },
      recurringItems
    );
    return {
      baseline,
      simulated,
      net_day_60_delta: simulated.day_60_p50 - baseline.day_60_p50,
      breach_triggered: Boolean(
        simulated.breach_date_p50 || simulated.breach_date_p10
      ),
    };
  }, [
    extraEmi,
    oneTimeExpense,
    oneTimeDayOffset,
    incomeDelta,
    cancelledSubs,
    recurringItems,
  ]);

  // Fetch recurring commitments for the cancellation toggles
  useEffect(() => {
    let active = true;
    async function loadRecurring() {
      if (!fastapiUrl) return;
      try {
        const res = await fetch(`${fastapiUrl}/api/v1/ml/recurring`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lookback_days: 180 }),
        });
        if (!res.ok) return;
        const json = await res.json();
        if (active && Array.isArray(json.items) && json.items.length > 0) {
          setRecurringItems(json.items);
        }
      } catch {
        // Keep local preview items when backend is offline.
      }
    }
    void loadRecurring();
    return () => {
      active = false;
    };
  }, [fastapiUrl]);

  const hasSimulation =
    extraEmi !== 0 ||
    oneTimeExpense !== 0 ||
    incomeDelta !== 0 ||
    cancelledSubs.length > 0;

  // Debounced live FastAPI call only (local preview stays instant at 60fps!)
  useEffect(() => {
    if (!fastapiUrl) return;
    const timer = setTimeout(async () => {
      setIsUpdating(true);
      try {
        const res = await fetch(`${fastapiUrl}/api/v1/ml/what-if`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            extra_monthly_emi: extraEmi,
            one_time_expense: oneTimeExpense,
            one_time_day_offset: oneTimeDayOffset,
            monthly_income_delta: incomeDelta,
            cancelled_subscriptions: cancelledSubs,
          }),
        });
        if (res.ok) {
          const json: WhatIfResponse = await res.json();
          setLiveResult(json);
          setDataSource('live');
        }
      } catch {
        setLiveResult(null);
        setDataSource('preview');
      } finally {
        setIsUpdating(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [
    extraEmi,
    oneTimeExpense,
    oneTimeDayOffset,
    incomeDelta,
    cancelledSubs,
    fastapiUrl,
  ]);

  const result = dataSource === 'live' && liveResult ? liveResult : localResult;

  const chartData: ForecastPoint[] = useMemo(() => {
    if (!result) return [];
    return result.baseline.series.map((pt, idx) => ({
      ...pt,
      sim_p50: result.simulated.series[idx]?.p50,
    }));
  }, [result]);

  const bufferThreshold = result?.baseline.buffer_threshold ?? DEFAULT_BUFFER;

  const simpleCheckpoints: SimpleCheckpoint[] = useMemo(() => {
    if (!result || result.baseline.series.length === 0) return [];
    const baseSeries = result.baseline.series;
    const simSeries = result.simulated.series;
    const day30Idx = Math.min(29, baseSeries.length - 1);
    const day60Idx = baseSeries.length - 1;

    const todayBal = STARTING_BALANCE;
    const d30Normal = baseSeries[day30Idx]?.p50 ?? todayBal;
    const d30After = simSeries[day30Idx]?.p50 ?? d30Normal;
    const d60Normal = baseSeries[day60Idx]?.p50 ?? todayBal;
    const d60After = simSeries[day60Idx]?.p50 ?? d60Normal;

    return [
      {
        label: 'Today',
        normal: Math.round(todayBal),
        after: Math.round(todayBal),
        diff: 0,
        isSafe: todayBal >= bufferThreshold,
      },
      {
        label: 'In 1 Month',
        normal: Math.round(d30Normal),
        after: Math.round(d30After),
        diff: Math.round(d30After - d30Normal),
        isSafe: d30After >= bufferThreshold,
      },
      {
        label: 'In 2 Months',
        normal: Math.round(d60Normal),
        after: Math.round(d60After),
        diff: Math.round(d60After - d60Normal),
        isSafe: d60After >= bufferThreshold,
      },
    ];
  }, [result, bufferThreshold]);

  const smoothCheckpoints = useSmoothCheckpoints(simpleCheckpoints);

  // Snap Y-axis to steady ₹50k bands so the blue Normal line never jumps while dragging!
  const barDomain: [number, number] = useMemo(() => {
    if (simpleCheckpoints.length === 0) return [0, 200000];
    const allVals = simpleCheckpoints.flatMap((c) =>
      hasSimulation
        ? [c.normal, c.after, bufferThreshold]
        : [c.normal, bufferThreshold]
    );
    const minVal = Math.min(0, ...allVals);
    const maxVal = Math.max(200000, ...allVals);
    const snappedMin = minVal < 0 ? Math.floor(minVal / 50000) * 50000 : 0;
    const snappedMax = Math.ceil(maxVal / 50000) * 50000;
    return [snappedMin, snappedMax];
  }, [simpleCheckpoints, hasSimulation, bufferThreshold]);

  const toggleSub = (merchant: string) => {
    setCancelledSubs((prev) =>
      prev.includes(merchant)
        ? prev.filter((m) => m !== merchant)
        : [...prev, merchant]
    );
  };

  const applyPreset = (preset: 'car_goa' | 'income_dip' | 'cancel_subs') => {
    if (preset === 'car_goa') {
      setExtraEmi(25000);
      setOneTimeExpense(60000);
      setIncomeDelta(0);
      setIncomeText('');
      setCancelledSubs([]);
    } else if (preset === 'income_dip') {
      setExtraEmi(0);
      setOneTimeExpense(0);
      setIncomeDelta(-17000);
      setIncomeText('-17000');
      setCancelledSubs([]);
    } else {
      setExtraEmi(0);
      setOneTimeExpense(0);
      setIncomeDelta(0);
      setIncomeText('');
      setCancelledSubs(
        recurringItems
          .filter((r) =>
            /NETFLIX|SPOTIFY|PRIME|HOTSTAR/i.test(r.merchant_normalized)
          )
          .map((r) => r.merchant_normalized)
      );
    }
  };

  const resetAll = () => {
    setExtraEmi(0);
    setOneTimeExpense(0);
    setIncomeDelta(0);
    setIncomeText('');
    setCancelledSubs([]);
  };

  const advisorPrompt = useMemo(() => {
    const parts: string[] = [];
    if (extraEmi > 0) parts.push(`a ${formatINR(extraEmi)} monthly EMI`);
    if (oneTimeExpense > 0)
      parts.push(`a ${formatINR(oneTimeExpense)} one-time trip/expense`);
    if (incomeDelta !== 0)
      parts.push(
        `a ${incomeDelta > 0 ? '+' : ''}${formatINR(incomeDelta)} monthly income change`
      );
    if (cancelledSubs.length > 0)
      parts.push(`cancelling ${cancelledSubs.join(', ')}`);
    const scenarioText =
      parts.length > 0 ? parts.join(', ') : 'my current baseline cash flow';
    return `Can I afford ${scenarioText} over the next 60 days without crossing my ${formatINR(
      result?.baseline.buffer_threshold ?? DEFAULT_BUFFER
    )} liquidity buffer?`;
  }, [extraEmi, oneTimeExpense, incomeDelta, cancelledSubs, result]);

  const afterLineSafe = simpleCheckpoints.every((cp) => cp.isSafe);
  const afterColor = afterLineSafe ? '#10b981' : '#ef4444';

  const netDelta = result?.net_day_60_delta ?? 0;
  const breachP50 = result?.simulated.breach_date_p50;
  const breachP10 = result?.simulated.breach_date_p10;

  return (
    <div className="space-y-6">
      {/* Header & Presets */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <SlidersHorizontal className="size-6 text-primary" />
            What-If Scenario Simulator
          </h1>
          <p className="text-sm text-muted-foreground">
            Move the sliders to see how a new loan, trip, salary change, or
            cancelled subscription affects your bank balance over the next 2
            months.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={dataSource === 'live' ? 'default' : 'secondary'}>
            {dataSource === 'live' ? 'Live FastAPI ML' : 'Preview Mode'}
          </Badge>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setTourStep(0);
              setShowTour(true);
            }}
          >
            <Compass className="mr-1.5 size-3.5" />
            Quick Tour
          </Button>
          <Button variant="outline" size="sm" onClick={resetAll}>
            <RotateCcw className="mr-1.5 size-3.5" />
            Reset
          </Button>
          <Button asChild size="sm">
            <Link href={`/chatbot?prompt=${encodeURIComponent(advisorPrompt)}`}>
              <Bot className="mr-1.5 size-4" />
              Ask AI Advisor about this scenario
            </Link>
          </Button>
        </div>
      </div>

      {/* 5-Step Guided Tour */}
      {showTour && (
        <Card className="border-2 border-primary bg-card shadow-sm">
          <CardContent className="p-4 sm:p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-primary text-primary-foreground">
                    Guide {tourStep + 1} of {TOUR_STEPS.length}
                  </Badge>
                  <h2 className="text-sm font-semibold sm:text-base">
                    {TOUR_STEPS[tourStep].title}
                  </h2>
                </div>
                <p className="text-sm text-foreground/90">
                  {TOUR_STEPS[tourStep].description}
                </p>
                <p className="text-xs text-muted-foreground">
                  Tip: {TOUR_STEPS[tourStep].tip}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                onClick={() => setShowTour(false)}
                aria-label="Close tour"
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-primary/15 pt-3">
              <div className="flex items-center gap-1.5">
                {TOUR_STEPS.map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setTourStep(idx)}
                    aria-label={`Go to step ${idx + 1}`}
                    className={`h-2 rounded-full transition-all ${
                      idx === tourStep
                        ? 'w-6 bg-primary'
                        : 'w-2 bg-primary/25 hover:bg-primary/50'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={tourStep === 0}
                  onClick={() => setTourStep((s) => Math.max(0, s - 1))}
                >
                  <ChevronLeft className="mr-1 size-4" />
                  Back
                </Button>
                {tourStep < TOUR_STEPS.length - 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      setTourStep((s) => Math.min(TOUR_STEPS.length - 1, s + 1))
                    }
                  >
                    Next
                    <ChevronRight className="ml-1 size-4" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setShowTour(false)}
                  >
                    Got it!
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* One-Click Presets */}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => applyPreset('car_goa')}
        >
          <Sparkles className="mr-1.5 size-3.5 text-primary" />
          Car EMI + Goa Trip
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => applyPreset('income_dip')}
        >
          20% Freelance Income Dip
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => applyPreset('cancel_subs')}
        >
          Cancel Unused Subscriptions
        </Button>
      </div>

      {/* Breach Warning Banner */}
      {result && hasSimulation && (breachP50 || breachP10) && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-red-700 bg-red-600 p-4 text-white shadow-sm"
        >
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-white" />
          <div className="text-sm">
            <p className="font-bold">Heads up — Balance dips below minimum</p>
            <p className="text-white/95">
              {breachP50
                ? `Your expected balance falls below ${formatINR(
                    result.baseline.buffer_threshold
                  )} on ${breachP50}. `
                : ''}
              {!breachP50 && breachP10
                ? `In a heavier-spending month, you could dip below ${formatINR(
                    result.baseline.buffer_threshold
                  )} on ${breachP10}.`
                : ''}
            </p>
          </div>
        </div>
      )}

      {result && hasSimulation && !breachP50 && !breachP10 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-emerald-700 bg-emerald-600 p-4 text-white shadow-sm"
        >
          <ShieldCheck className="mt-0.5 size-5 shrink-0 text-white" />
          <div className="text-sm">
            <p className="font-bold">Looking safe!</p>
            <p className="text-white/95">
              With these changes, your balance stays comfortably above your{' '}
              {formatINR(result.baseline.buffer_threshold)} safety minimum for
              the next 60 days.
            </p>
          </div>
        </div>
      )}

      {/* Main Grid: Controls + Forecast Chart */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle className="text-base">Try a Change</CardTitle>
            <CardDescription>
              Move any slider or type an exact amount below.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* New Monthly EMI */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <Label htmlFor="emi-input">New Monthly EMI</Label>
                <div className="relative w-28">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    ₹
                  </span>
                  <Input
                    id="emi-input"
                    type="number"
                    min={0}
                    step={100}
                    value={extraEmi === 0 ? '' : extraEmi}
                    placeholder="0"
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '') {
                        setExtraEmi(0);
                        return;
                      }
                      const num = Number(raw);
                      if (Number.isFinite(num)) {
                        setExtraEmi(Math.max(0, Math.round(num)));
                      }
                    }}
                    className="h-8 pl-6 pr-2 text-right text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>
              <input
                id="emi-slider"
                type="range"
                min={0}
                max={50000}
                step={1000}
                value={Math.min(50000, Math.max(0, extraEmi))}
                onChange={(e) => setExtraEmi(Number(e.target.value))}
                className="w-full accent-primary"
                aria-label="New Monthly EMI slider"
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>₹0</span>
                <span>₹50,000+</span>
              </div>
            </div>

            {/* One-Time Expense / Trip */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <Label htmlFor="trip-input">One-Time Expense / Trip</Label>
                <div className="relative w-28">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    ₹
                  </span>
                  <Input
                    id="trip-input"
                    type="number"
                    min={0}
                    step={500}
                    value={oneTimeExpense === 0 ? '' : oneTimeExpense}
                    placeholder="0"
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '') {
                        setOneTimeExpense(0);
                        return;
                      }
                      const num = Number(raw);
                      if (Number.isFinite(num)) {
                        setOneTimeExpense(Math.max(0, Math.round(num)));
                      }
                    }}
                    className="h-8 pl-6 pr-2 text-right text-sm font-semibold tabular-nums"
                  />
                </div>
              </div>
              <input
                id="trip-slider"
                type="range"
                min={0}
                max={150000}
                step={5000}
                value={Math.min(150000, Math.max(0, oneTimeExpense))}
                onChange={(e) => setOneTimeExpense(Number(e.target.value))}
                className="w-full accent-primary"
                aria-label="One-Time Expense slider"
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>₹0</span>
                <span>₹1,50,000+</span>
              </div>
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <Label
                    htmlFor="trip-day-input"
                    className="text-xs text-muted-foreground"
                  >
                    When will you pay it?
                  </Label>
                  <div className="relative w-24">
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
                      Day
                    </span>
                    <Input
                      id="trip-day-input"
                      type="number"
                      min={1}
                      max={60}
                      step={1}
                      value={oneTimeDayOffset}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        if (Number.isFinite(num)) {
                          setOneTimeDayOffset(
                            Math.min(60, Math.max(1, Math.round(num)))
                          );
                        }
                      }}
                      className="h-7 pl-9 pr-2 text-right text-xs font-semibold tabular-nums"
                    />
                  </div>
                </div>
                <input
                  id="trip-day-slider"
                  type="range"
                  min={5}
                  max={45}
                  step={1}
                  value={Math.min(45, Math.max(5, oneTimeDayOffset))}
                  onChange={(e) => setOneTimeDayOffset(Number(e.target.value))}
                  className="w-full accent-primary"
                  aria-label="Expense day offset slider"
                />
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Day 5</span>
                  <span>Day 45</span>
                </div>
              </div>
            </div>

            {/* Monthly Income Delta */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <Label htmlFor="income-input">Monthly Income Delta</Label>
                <div className="relative w-28">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                    ₹
                  </span>
                  <Input
                    id="income-input"
                    type="text"
                    inputMode="numeric"
                    value={incomeText}
                    placeholder="0"
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (!/^-?\d*$/.test(raw)) return;
                      setIncomeText(raw);
                      if (raw === '' || raw === '-') {
                        setIncomeDelta(0);
                        return;
                      }
                      const num = Number(raw);
                      if (Number.isFinite(num)) {
                        setIncomeDelta(Math.round(num));
                      }
                    }}
                    className={`h-8 pl-6 pr-2 text-right text-sm font-semibold tabular-nums ${
                      incomeDelta < 0
                        ? 'text-destructive'
                        : incomeDelta > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : ''
                    }`}
                  />
                </div>
              </div>
              <input
                id="income-slider"
                type="range"
                min={-30000}
                max={50000}
                step={2500}
                value={Math.min(50000, Math.max(-30000, incomeDelta))}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setIncomeDelta(val);
                  setIncomeText(val === 0 ? '' : String(val));
                }}
                className="w-full accent-primary"
                aria-label="Monthly Income Delta slider"
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>-₹30,000</span>
                <span>+₹50,000+</span>
              </div>
            </div>

            {/* Recurring Subscriptions Toggles */}
            <div className="space-y-3 border-t pt-4">
              <p className="text-sm font-medium">Cancel Recurring Bills</p>
              <div className="space-y-2.5">
                {recurringItems.map((item) => {
                  const isCancelled = cancelledSubs.includes(
                    item.merchant_normalized
                  );
                  return (
                    <label
                      key={item.merchant_normalized}
                      className="flex cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-sm hover:bg-muted/50"
                    >
                      <div className="flex items-center gap-2.5">
                        <Checkbox
                          checked={isCancelled}
                          onCheckedChange={() =>
                            toggleSub(item.merchant_normalized)
                          }
                        />
                        <span
                          className={
                            isCancelled
                              ? 'text-muted-foreground line-through'
                              : ''
                          }
                        >
                          {item.merchant_normalized}
                        </span>
                      </div>
                      <span className="text-xs font-medium text-muted-foreground">
                        {formatINR(item.avg_amount)}/mo
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Chart + KPI Summary */}
        <div className="space-y-6 lg:col-span-8">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Expected in 60 Days</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {formatINR(result?.baseline.day_60_p50 ?? 0)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>With Your Changes</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {formatINR(result?.simulated.day_60_p50 ?? 0)}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Difference</CardDescription>
                <CardTitle
                  className={`flex items-center gap-1.5 text-xl tabular-nums ${
                    netDelta < 0
                      ? 'text-destructive'
                      : netDelta > 0
                        ? 'text-emerald-600'
                        : ''
                  }`}
                >
                  {netDelta < 0 ? (
                    <TrendingDown className="size-4" />
                  ) : netDelta > 0 ? (
                    <TrendingUp className="size-4" />
                  ) : null}
                  {netDelta > 0 ? '+' : ''}
                  {formatINR(netDelta)}
                </CardTitle>
              </CardHeader>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-base">
                    {chartMode === 'simple'
                      ? 'Your Money: Today vs. Next 2 Months'
                      : 'Day-by-Day Balance Line'}
                  </CardTitle>
                  <CardDescription>
                    {chartMode === 'simple'
                      ? hasSimulation
                        ? 'Blue is normal. Green or red shows what happens after your changes.'
                        : 'Move any slider on the left to see how your future balance changes.'
                      : 'Detailed 60-day line view with daily bills and spending.'}
                  </CardDescription>
                </div>

                <div className="flex items-center gap-2">
                  {isUpdating && (
                    <span className="text-xs text-muted-foreground">
                      Updating...
                    </span>
                  )}
                  <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setChartMode('simple')}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                        chartMode === 'simple'
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Simple View
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartMode('daily')}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                        chartMode === 'daily'
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      Daily Line
                    </button>
                  </div>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-5">
              {chartMode === 'simple' ? (
                <>
                  {/* Ultra-simple 3-point smooth line chart */}
                  <div className="h-[310px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={smoothCheckpoints}
                        margin={{ top: 32, right: 32, left: 12, bottom: 12 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          opacity={0.2}
                        />
                        <XAxis
                          dataKey="label"
                          padding={{ left: 28, right: 28 }}
                          tick={{ fontSize: 13, fontWeight: 600 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          domain={barDomain}
                          tickFormatter={formatShortINR}
                          width={58}
                          tick={{ fontSize: 12 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <RechartsTooltip
                          content={
                            <SimpleBarTooltip
                              hasSimulation={hasSimulation}
                              bufferThreshold={bufferThreshold}
                            />
                          }
                        />
                        <ReferenceLine
                          y={0}
                          stroke="#64748b"
                          strokeOpacity={0.5}
                        />
                        <ReferenceLine
                          y={bufferThreshold}
                          stroke="#f59e0b"
                          strokeWidth={2}
                          strokeDasharray="6 4"
                          label={{
                            value: `Min ${formatShortINR(bufferThreshold)}`,
                            position: 'insideTopRight',
                            fill: '#f59e0b',
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="normal"
                          name="Normal"
                          stroke="#3b82f6"
                          strokeWidth={3.5}
                          dot={{ r: 6, fill: '#3b82f6', stroke: '#ffffff', strokeWidth: 2 }}
                          activeDot={{ r: 8, fill: '#3b82f6', stroke: '#ffffff', strokeWidth: 2 }}
                          isAnimationActive={false}
                        >
                          <LabelList
                            dataKey="normal"
                            position="top"
                            offset={12}
                            formatter={(v: number) => formatShortINR(v)}
                            className="fill-blue-600 text-[12px] font-bold dark:fill-blue-400"
                          />
                        </Line>
                        {hasSimulation && (
                          <Line
                            type="monotone"
                            dataKey="after"
                            name="After changes"
                            stroke={afterColor}
                            strokeWidth={3.5}
                            dot={{ r: 6, fill: afterColor, stroke: '#ffffff', strokeWidth: 2 }}
                            activeDot={{ r: 8, fill: afterColor, stroke: '#ffffff', strokeWidth: 2 }}
                            isAnimationActive={false}
                          >
                            <LabelList
                              dataKey="after"
                              position="bottom"
                              offset={14}
                              content={({ x, y, value, index }) => {
                                if (index === 0 || value == null) return null;
                                return (
                                  <text
                                    x={Number(x)}
                                    y={Number(y) + 20}
                                    textAnchor="middle"
                                    className={`text-[12px] font-bold ${
                                      afterLineSafe
                                        ? 'fill-emerald-600 dark:fill-emerald-400'
                                        : 'fill-red-600 dark:fill-red-400'
                                    }`}
                                  >
                                    {formatShortINR(Number(value))}
                                  </text>
                                );
                              }}
                            />
                          </Line>
                        )}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Ultra-clear plain-English legend */}
                  <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-1 w-4 rounded-full bg-blue-500" />
                      Normal (no changes)
                    </span>
                    {hasSimulation && (
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1 w-4 rounded-full ${
                            afterLineSafe ? 'bg-emerald-500' : 'bg-red-500'
                          }`}
                        />
                        {afterLineSafe
                          ? 'After changes (safe)'
                          : 'After changes (below minimum)'}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-4 border-t-2 border-dashed border-amber-500" />
                      Safety minimum ({formatINR(bufferThreshold)})
                    </span>
                  </div>

                  {/* 3-card plain-number summary strip */}
                  <div className="grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-3">
                    {simpleCheckpoints.map((cp) => (
                      <div
                        key={cp.label}
                        className="rounded-xl border bg-muted/20 p-3 text-center"
                      >
                        <p className="text-xs font-medium text-muted-foreground">
                          {cp.label}
                        </p>
                        <p className="mt-1 text-lg font-bold tabular-nums">
                          {formatINR(hasSimulation ? cp.after : cp.normal)}
                        </p>
                        {hasSimulation && cp.diff !== 0 ? (
                          <p
                            className={`text-xs font-medium tabular-nums ${
                              cp.diff < 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {cp.diff > 0 ? '+' : ''}
                            {formatINR(cp.diff)} vs normal
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            {cp.isSafe ? 'Safe above minimum' : 'Below minimum'}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <CashflowForecastChart
                  data={chartData}
                  bufferThreshold={bufferThreshold}
                  hasSimulation={hasSimulation}
                />
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
