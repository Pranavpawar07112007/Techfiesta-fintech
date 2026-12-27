'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet } from '@/lib/api-client';
import { useFinanceSync } from '@/hooks/use-finance-sync';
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

export default function AnalyticsPage() {
  const [transactions, setTransactions] = useState<AnalyticsTransaction[]>([]);
  const [analyticsData, setAnalyticsData] = useState<AnalyticsData | null>(
    null
  );
  const [forecastSeries, setForecastSeries] = useState<ForecastPoint[]>([]);
  const [bufferThreshold, setBufferThreshold] = useState(15000);
  const [driftAlerts, setDriftAlerts] = useState<DriftAlert[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [mlSource, setMlSource] = useState<'live' | 'empty'>('live');

  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');

  const loadMlAnalytics = useCallback(async () => {
    try {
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

      if (fcRes.status === 'fulfilled') {
        const fcJson = fcRes.value;
        setForecastSeries(Array.isArray(fcJson.series) ? fcJson.series : []);
        if (typeof fcJson.buffer_threshold === 'number') {
          setBufferThreshold(fcJson.buffer_threshold);
        }
        setMlSource('live');
      }
      if (driftRes.status === 'fulfilled') {
        const driftJson = driftRes.value;
        setDriftAlerts(Array.isArray(driftJson.alerts) ? driftJson.alerts : []);
        setAnomalies(Array.isArray(driftJson.anomalies) ? driftJson.anomalies : []);
      }
      if (txRes.status === 'fulfilled') {
        const txJson = txRes.value;
        const rows = Array.isArray(txJson) ? txJson : txJson.transactions;
        const normalizedRows = Array.isArray(rows) ? rows : [];
        setTransactions(normalizedRows);
        setMlSource(normalizedRows.length > 0 ? 'live' : 'empty');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMlAnalytics();
  }, [loadMlAnalytics]);

  // Live cross-page Realtime sync (transactions, accounts, subscriptions)
  useFinanceSync(loadMlAnalytics);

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
                    {isLoading
                ? 'Syncing...'
                : mlSource === 'live'
                  ? 'Live FastAPI ML'
                  : 'No Transactions Yet'}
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
