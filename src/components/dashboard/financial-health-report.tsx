'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Landmark,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';

export interface HealthScoreData {
  overall_score: number;
  savings_rate_pct: number;
  fixed_ratio_pct: number;
  emergency_runway_months: number;
  dti_pct: number;
  sub_scores: {
    savings: number;
    runway: number;
    dti: number;
    fixed: number;
  };
}

interface FinancialHealthReportProps {
  transactionCount: number;
  healthData?: HealthScoreData | null;
  source?: 'live' | 'preview';
}

const REFERENCE_HEALTH: HealthScoreData = {
  overall_score: 86.0,
  savings_rate_pct: 36.5,
  emergency_runway_months: 4.19,
  dti_pct: 17.9,
  fixed_ratio_pct: 37.6,
  sub_scores: {
    savings: 100,
    runway: 69.8,
    dti: 80.3,
    fixed: 100,
  },
};

function getScoreMeta(score: number) {
  if (score >= 70) {
    return {
      label: 'Healthy',
      stroke: '#10b981',
      textClass: 'text-emerald-600 dark:text-emerald-400',
      Icon: ShieldCheck,
    };
  }
  if (score >= 45) {
    return {
      label: 'Moderate',
      stroke: '#f59e0b',
      textClass: 'text-amber-600 dark:text-amber-400',
      Icon: TrendingUp,
    };
  }
  return {
    label: 'Stressed',
    stroke: '#ef4444',
    textClass: 'text-destructive',
    Icon: AlertTriangle,
  };
}

export function FinancialHealthReport({
  transactionCount,
  healthData,
  source: propSource,
}: FinancialHealthReportProps) {
  const [fetchedData, setFetchedData] = useState<HealthScoreData | null>(null);
  const [fetchedSource, setFetchedSource] = useState<'live' | 'preview'>(
    'preview'
  );

  useEffect(() => {
    if (healthData !== undefined) return;
    const fastapiUrl = process.env.NEXT_PUBLIC_FASTAPI_URL?.replace(/\/$/, '');
    if (!fastapiUrl) return;

    let active = true;
    async function loadHealthScore() {
      try {
        const res = await fetch(`${fastapiUrl}/api/v1/ml/health-score`);
        if (!res.ok) return;
        const json: HealthScoreData = await res.json();
        if (active && typeof json.overall_score === 'number') {
          setFetchedData(json);
          setFetchedSource('live');
        }
      } catch {
        // Keep preview score when FastAPI isn't reachable yet.
      }
    }
    void loadHealthScore();
    return () => {
      active = false;
    };
  }, [healthData, transactionCount]);

  // Cold-start empty state for brand-new users with 0 transactions
  if (transactionCount === 0) {
    return (
      <Card className="w-full border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Landmark className="size-5 text-primary" />
            Financial Health Score
          </CardTitle>
          <CardDescription>
            Connect an account or import a statement to compute your 0–100
            deterministic health score.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-start justify-between gap-4 rounded-lg bg-muted/30 p-6 sm:flex-row sm:items-center">
          <div className="space-y-1 text-sm">
            <p className="font-semibold">No transactions found yet</p>
            <p className="text-muted-foreground">
              Head to Accounts to connect the ReBIT AA sandbox, sync bank email
              alerts, or set up your live SMS webhook.
            </p>
          </div>
          <Button asChild size="sm">
            <Link href="/accounts">
              Go to /accounts <ArrowRight className="ml-1.5 size-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const data = healthData ?? fetchedData ?? REFERENCE_HEALTH;
  const source = propSource ?? (fetchedData ? fetchedSource : 'preview');

  const score = Math.max(
    0,
    Math.min(100, Math.round(data.overall_score * 10) / 10)
  );
  const { label, stroke, textClass, Icon } = getScoreMeta(score);

  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - score / 100);

  const pillars = [
    {
      name: 'Savings Rate',
      weight: '30% wt',
      metric: `${data.savings_rate_pct.toFixed(1)}%`,
      subScore: Math.round(data.sub_scores.savings),
      hint: 'Target: ≥ 30% of income saved',
    },
    {
      name: 'Emergency Runway',
      weight: '30% wt',
      metric: `${data.emergency_runway_months.toFixed(2)} months`,
      subScore: Math.round(data.sub_scores.runway),
      hint: 'Target: ≥ 6 months of essential burn',
    },
    {
      name: 'Debt-to-Income / EMI Load',
      weight: '25% wt',
      metric: `${data.dti_pct.toFixed(1)}%`,
      subScore: Math.round(data.sub_scores.dti),
      hint: 'Auto-derived from recurring EMIs',
    },
    {
      name: 'Fixed Expense Ratio',
      weight: '15% wt',
      metric: `${data.fixed_ratio_pct.toFixed(1)}%`,
      subScore: Math.round(data.sub_scores.fixed),
      hint: 'Target: ≤ 40% fixed obligations',
    },
  ];

  return (
    <Card className="w-full">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-2xl">
            <Icon className={`size-6 ${textClass}`} />
            Financial Health Score
          </CardTitle>
          <CardDescription>
            Deterministic 0–100 score powered by Python ML — transparent formula
            with zero LLM guesswork.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={source === 'live' ? 'default' : 'secondary'}>
            {source === 'live' ? 'Live ML Engine' : 'Preview Mode'}
          </Badge>
          <Badge variant="outline" className={textClass}>
            {label}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="grid gap-8 md:grid-cols-12 md:items-center">
        {/* 0-100 Gauge Ring */}
        <div className="flex flex-col items-center justify-center md:col-span-4">
          <div className="relative flex size-40 items-center justify-center">
            <svg className="size-full -rotate-90" viewBox="0 0 128 128">
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth="12"
                className="text-muted/40"
              />
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke={stroke}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="absolute flex flex-col items-center">
              <span className={`text-4xl font-bold tabular-nums ${textClass}`}>
                {score.toFixed(1)}
              </span>
              <span className="text-xs text-muted-foreground">out of 100</span>
            </div>
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Green ≥ 70 · Amber 45–69 · Red &lt; 45
          </p>
        </div>

        {/* 4 Transparent Weighted Pillar Bars */}
        <div className="grid gap-4 sm:grid-cols-2 md:col-span-8">
          {pillars.map((pillar) => (
            <div
              key={pillar.name}
              className="space-y-2 rounded-lg border bg-muted/20 p-4"
            >
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-medium">
                  {pillar.name}{' '}
                  <span className="text-xs text-muted-foreground">
                    ({pillar.weight})
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {pillar.metric}
                </span>
              </div>
              <Progress value={Math.max(0, Math.min(100, pillar.subScore))} />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{pillar.hint}</span>
                <span className="tabular-nums">{pillar.subScore}/100</span>
              </div>
            </div>
          ))}
        </div>
      </CardContent>

      <CardFooter className="flex flex-wrap gap-2 border-t pt-4">
        <Button asChild size="sm">
          <Link href="/simulator">
            <SlidersHorizontal className="mr-1.5 size-4" />
            Simulate What-If -&gt;
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link
            href={`/chatbot?prompt=${encodeURIComponent(
              'Audit my Financial Health Score and explain which pillar I should improve first.'
            )}`}
          >
            <Bot className="mr-1.5 size-4" />
            Audit with AI Advisor
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
