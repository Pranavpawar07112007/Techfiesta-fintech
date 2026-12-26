'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet } from '@/lib/api-client';
import {
  getAnalyticsData,
  type AnalyticsData,
  type AnalyticsTransaction,
} from './actions';
import { CategoryBreakdownChart } from '@/components/analytics/category-breakdown-chart';
import { MonthlyOverviewChart } from '@/components/analytics/monthly-overview-chart';
import {
  CashflowForecastChart,
  formatINR,
  type ForecastPoint,
} from '@/components/analytics/cashflow-forecast-chart';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  FilterX,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { getMonth, getYear, isValid, parseISO } from 'date-fns';
import { AnimatedSection } from '@/components/animated-section';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

interface DriftAlert {
  category: string;
  pre_mean_daily: number;
  post_mean_daily: number;
  pct_change: number;
  detected_at?: string;
}

interface AnomalyItem {
  category?: string;
  merchant?: string;
  amount: number;
  z_score: number;
  date?: string;
}

const PREVIEW_DRIFT_ALERTS: DriftAlert[] = [
  {
    category: 'Food & Dining',
    pre_mean_daily: 241.85,
    post_mean_daily: 415.34,
    pct_change: 71.7,
    detected_at: 'Day 120',
  },
];

const PREVIEW_TRANSACTIONS: AnalyticsTransaction[] = [
  {
    id: 'tx-1',
    merchant_normalized: 'SALARY CREDIT',
    amount: 85000,
    txn_type: 'CREDIT',
    category: 'Salary',
    date: '2026-12-01',
  },
  {
    id: 'tx-2',
    merchant_normalized: 'RENT NOBROKER',
    amount: 22000,
    txn_type: 'DEBIT',
    category: 'Housing',
    date: '2026-12-02',
  },
  {
    id: 'tx-3',
    merchant_normalized: 'HDFC HOME LOAN EMI',
    amount: 15200,
    txn_type: 'DEBIT',
    category: 'EMI / Loans',
    date: '2026-12-05',
  },
  {
    id: 'tx-4',
    merchant_normalized: 'SWIGGY',
    amount: 415,
    txn_type: 'DEBIT',
    category: 'Food & Dining',
    date: '2026-12-10',
  },
  {
    id: 'tx-5',
    merchant_normalized: 'BESCOM ELECTRICITY',
    amount: 2180,
    txn_type: 'DEBIT',
    category: 'Utilities',
    date: '2026-12-12',
  },
];

function buildPreviewForecast(): ForecastPoint[] {
  const start = new Date();
  let balP50 = 149148;
  let balP10 = 149148;
  let balP90 = 149148;
  const points: ForecastPoint[] = [];

  for (let d = 1; d <= 60; d++) {
    const dt = new Date(start);
    dt.setDate(start.getDate() + d);
    const day = dt.getDate();
    const inflow = day === 1 ? 85000 : 0;
    const schedOut =
      (day === 2 ? 22000 : 0) +
      (day === 5 ? 15200 : 0) +
      (day === 10 ? 10000 : 0) +
      (day === 14 ? 999 : 0);
    const v50 = dt.getDay() === 0 || dt.getDay() === 6 ? 1450 : 980;
    const scale = Math.sqrt(1 + 0.015 * d);

    balP50 += inflow - schedOut - v50;
    balP10 += inflow - schedOut - (v50 + 380 * scale);
    balP90 += inflow - schedOut - Math.max(0, v50 - 320 * scale);

    points.push({
      date: dt.toISOString().slice(0, 10),
      p10: Math.round(balP10),
      p50: Math.round(balP50),
      p90: Math.round(balP90),
      band: [Math.round(balP10), Math.round(balP90)],
    });
  }
  return points;
}

export default function AnalyticsPage() {
  const [transactions, setTransactions] =
    useState<AnalyticsTransaction[]>(PREVIEW_TRANSACTIONS);
  const [analyticsData, setAnalyticsData] = useState<AnalyticsData | null>(
    null
  );
  const [forecastSeries, setForecastSeries] = useState<ForecastPoint[]>(() =>
    buildPreviewForecast()
  );
  const [bufferThreshold, setBufferThreshold] = useState(15000);
  const [driftAlerts, setDriftAlerts] =
    useState<DriftAlert[]>(PREVIEW_DRIFT_ALERTS);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [mlSource, setMlSource] = useState<'live' | 'preview'>('preview');

  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');

  useEffect(() => {
    let active = true;
    async function loadMlAnalytics() {
      const [fcRes, driftRes, txRes] = await Promise.allSettled([
        apiGet<{ series?: ForecastPoint[]; buffer_threshold?: number }>(
          '/api/v1/ml/forecast?horizon=60&buffer=15000'
        ),
        apiGet<{ alerts?: DriftAlert[]; anomalies?: AnomalyItem[] }>(
          '/api/v1/ml/drift'
        ),
        apiGet<{ transactions?: AnalyticsTransaction[] } | AnalyticsTransaction[]>(
          '/api/v1/transactions?limit=500'
        ),
      ]);
      if (!active) return;

      if (fcRes.status === 'fulfilled') {
        const fcJson = fcRes.value;
        if (Array.isArray(fcJson.series) && fcJson.series.length > 0) {
          setForecastSeries(fcJson.series);
          if (typeof fcJson.buffer_threshold === 'number') {
            setBufferThreshold(fcJson.buffer_threshold);
          }
          setMlSource('live');
        }
      }
      if (driftRes.status === 'fulfilled') {
        const driftJson = driftRes.value;
        if (Array.isArray(driftJson.alerts)) setDriftAlerts(driftJson.alerts);
        if (Array.isArray(driftJson.anomalies))
          setAnomalies(driftJson.anomalies);
      }
      if (txRes.status === 'fulfilled') {
        const txJson = txRes.value;
        const rows = Array.isArray(txJson) ? txJson : txJson.transactions;
        if (Array.isArray(rows) && rows.length > 0) {
          setTransactions(rows);
          setMlSource('live');
        }
      }
    }
    void loadMlAnalytics();
    return () => {
      active = false;
    };
  }, []);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    transactions.forEach((t) => {
      const rawDate = t.txn_timestamp || t.date;
      if (!rawDate) return;
      const parsed = parseISO(rawDate);
      if (isValid(parsed)) {
        years.add(getYear(parsed).toString());
      }
    });
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter((t) => {
      const rawDate = t.txn_timestamp || t.date;
      if (!rawDate) return false;
      const parsed = parseISO(rawDate);
      if (!isValid(parsed)) return false;

      const yearMatch =
        filterYear === 'all' || getYear(parsed).toString() === filterYear;
      const monthMatch =
        filterMonth === 'all' || getMonth(parsed).toString() === filterMonth;

      return yearMatch && monthMatch;
    });
  }, [transactions, filterYear, filterMonth]);

  useEffect(() => {
    let active = true;
    async function computeAnalytics() {
      const data = await getAnalyticsData(filteredTransactions);
      if (active) setAnalyticsData(data);
    }
    void computeAnalytics();
    return () => {
      active = false;
    };
  }, [filteredTransactions]);

  const clearFilters = () => {
    setFilterYear('all');
    setFilterMonth('all');
  };

  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        {/* Full 60-Day Cashflow Forecast & ADWIN Drift Panel */}
        <AnimatedSection>
          <Card>
            <CardHeader className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <CardTitle>60-Day Future Balance Forecast</CardTitle>
                  <Badge variant={mlSource === 'live' ? 'default' : 'secondary'}>
                    {mlSource === 'live' ? 'Live FastAPI ML' : 'Preview Mode'}
                  </Badge>
                </div>
                <CardDescription>
                  Combines scheduled recurring bills with everyday spending
                  patterns and a clear safety minimum.
                </CardDescription>
              </div>
              <Button asChild size="sm">
                <Link href="/simulator">
                  <SlidersHorizontal className="mr-1.5 size-4" />
                  Simulate What-If -&gt;
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="space-y-6">
              <CashflowForecastChart
                data={forecastSeries}
                bufferThreshold={bufferThreshold}
              />

              <div className="grid gap-4 md:grid-cols-2">
                <Card className="border-2 border-amber-500 bg-card shadow-sm">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <AlertTriangle className="size-4 text-amber-600" />
                      River ADWIN Lifestyle-Creep Alerts
                    </CardTitle>
                    <CardDescription>
                      Flags sustained category spending shifts automatically.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    {driftAlerts.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No sustained spending drift detected across categories.
                      </p>
                    ) : (
                      driftAlerts.map((alert, idx) => (
                        <div
                          key={`${alert.category}-${idx}`}
                          className="flex items-center justify-between rounded-md border bg-background/80 p-3 text-sm"
                        >
                          <div>
                            <p className="font-semibold">{alert.category}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatINR(alert.pre_mean_daily)}/day -&gt;{' '}
                              {formatINR(alert.post_mean_daily)}/day
                              {alert.detected_at
                                ? ` · ${alert.detected_at}`
                                : ''}
                            </p>
                          </div>
                          <Badge
                            variant="outline"
                            className="border-amber-500/50 text-amber-700 dark:text-amber-300"
                          >
                            +{alert.pct_change.toFixed(1)}%
                          </Badge>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <TrendingUp className="size-4 text-primary" />
                      30-Day Rolling Z-Score Anomalies
                    </CardTitle>
                    <CardDescription>
                      Separates one-off spikes (z &gt; 2.5) from sustained
                      spending habits.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    {anomalies.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No one-off anomalous purchases flagged in the last 30
                        days.
                      </p>
                    ) : (
                      anomalies.map((item, idx) => (
                        <div
                          key={`${item.merchant ?? item.category ?? 'anom'}-${idx}`}
                          className="flex items-center justify-between rounded-md border p-3 text-sm"
                        >
                          <div>
                            <p className="font-semibold">
                              {item.merchant ?? item.category ?? 'Transaction'}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {item.date ?? 'Recent'} · z ={' '}
                              {item.z_score.toFixed(2)}
                            </p>
                          </div>
                          <span className="font-semibold tabular-nums">
                            {formatINR(item.amount)}
                          </span>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>
        </AnimatedSection>

        {/* Historical Spending Breakdown & Monthly Overview */}
        <AnimatedSection delay={0.1}>
          <Card>
            <CardHeader>
              <CardTitle>Historical Spending Breakdown</CardTitle>
              <CardDescription>
                Filter your past transactions by year or month.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-3">
                <Select value={filterYear} onValueChange={setFilterYear}>
                  <SelectTrigger id="analytics-filter-year" name="year" aria-label="Filter analytics by year">
                    <SelectValue placeholder="Year" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Years</SelectItem>
                    {availableYears.map((year) => (
                      <SelectItem key={year} value={year}>
                        {year}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={filterMonth} onValueChange={setFilterMonth}>
                  <SelectTrigger id="analytics-filter-month" name="month" aria-label="Filter analytics by month">
                    <SelectValue placeholder="Month" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Months</SelectItem>
                    {MONTHS.map((month, index) => (
                      <SelectItem key={month} value={index.toString()}>
                        {month}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" onClick={clearFilters}>
                  <FilterX className="mr-2 size-4" />
                  Clear Filters
                </Button>
              </div>

              <div className="grid gap-8">
                <Card>
                  <Tabs defaultValue="expense">
                    <CardHeader>
                      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                        <div>
                          <CardTitle>Category Breakdown</CardTitle>
                          <CardDescription>
                            See where your money comes from and where it goes.
                          </CardDescription>
                        </div>
                        <TabsList className="grid w-full grid-cols-2 md:w-auto">
                          <TabsTrigger value="expense">Expenses</TabsTrigger>
                          <TabsTrigger value="income">Income</TabsTrigger>
                        </TabsList>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <TabsContent value="expense">
                        <CategoryBreakdownChart
                          data={analyticsData?.expenseByCategory || []}
                          type="expense"
                        />
                      </TabsContent>
                      <TabsContent value="income">
                        <CategoryBreakdownChart
                          data={analyticsData?.incomeByCategory || []}
                          type="income"
                        />
                      </TabsContent>
                    </CardContent>
                  </Tabs>
                </Card>

                <MonthlyOverviewChart
                  data={analyticsData?.monthlyOverview || []}
                />
              </div>
            </CardContent>
          </Card>
        </AnimatedSection>
      </main>
    </div>
  );
}
