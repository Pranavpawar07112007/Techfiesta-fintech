'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/api-client';
import {
  FinancialHealthReport,
  type HealthScoreData,
} from '@/components/dashboard/financial-health-report';
import {
  CashflowForecastChart,
  formatINR,
  type ForecastPoint,
} from '@/components/analytics/cashflow-forecast-chart';
import { WhatIfSimulator } from '@/components/analytics/what-if-simulator';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import {
  Calendar,
  LayoutDashboard,
  Plus,
  Scale,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { AnimatedSection } from '@/components/animated-section';

interface UpcomingSubscription {
  merchant_normalized: string;
  cadence: string;
  avg_amount: number;
  next_due_date?: string;
}

interface RecentTxnItem {
  id: string;
  merchant_normalized: string;
  category: string;
  amount: number;
  txn_type: 'DEBIT' | 'CREDIT';
  date: string;
}

const EXPENSE_CATEGORIES = [
  'Food & Dining',
  'Groceries',
  'Transportation',
  'Shopping & Retail',
  'Utilities & Services',
  'Entertainment & Recreation',
  'Healthcare & Medical',
  'Housing & Rent',
  'Other',
];

const INCOME_CATEGORIES = ['Salary', 'Freelance', 'Bonus', 'Refund', 'Other'];

const QUICK_AMOUNTS = [100, 250, 500, 1000, 2500];

const STORAGE_KEY = 'finsaathi_dashboard_txns_v1';

const PREVIEW_SUBSCRIPTIONS: UpcomingSubscription[] = [
  {
    merchant_normalized: 'RENT NOBROKER',
    cadence: 'monthly',
    avg_amount: 22000,
    next_due_date: '2027-01-02',
  },
  {
    merchant_normalized: 'HDFC HOME LOAN EMI',
    cadence: 'monthly',
    avg_amount: 15200,
    next_due_date: '2027-01-05',
  },
  {
    merchant_normalized: 'ZERODHA COIN SIP',
    cadence: 'monthly',
    avg_amount: 10000,
    next_due_date: '2027-01-10',
  },
  {
    merchant_normalized: 'AIRTEL BROADBAND',
    cadence: 'monthly',
    avg_amount: 999,
    next_due_date: '2027-01-14',
  },
];

const BASE_BALANCE = 149148;
const BASE_MONTHLY_INCOME = 85000;
const BASE_MONTHLY_EXPENSE = 53975;

const PREVIEW_RECENT_TXNS: RecentTxnItem[] = [
  {
    id: 'seed-1',
    merchant_normalized: 'SWIGGY',
    category: 'Food & Dining',
    amount: 450,
    txn_type: 'DEBIT',
    date: '2026-12-24',
  },
  {
    id: 'seed-2',
    merchant_normalized: 'BESCOM ELECTRICITY',
    category: 'Utilities & Services',
    amount: 2180,
    txn_type: 'DEBIT',
    date: '2026-12-22',
  },
  {
    id: 'seed-3',
    merchant_normalized: 'ZEPTO',
    category: 'Groceries',
    amount: 640,
    txn_type: 'DEBIT',
    date: '2026-12-21',
  },
  {
    id: 'seed-4',
    merchant_normalized: 'NETFLIX.COM',
    category: 'Entertainment & Recreation',
    amount: 649,
    txn_type: 'DEBIT',
    date: '2026-12-18',
  },
  {
    id: 'seed-5',
    merchant_normalized: 'EMPLOYER NEFT SALARY',
    category: 'Salary',
    amount: 85000,
    txn_type: 'CREDIT',
    date: '2026-12-01',
  },
];

function buildPreviewForecast(startingBalance: number): ForecastPoint[] {
  const start = new Date();
  let balP50 = startingBalance;
  let balP10 = startingBalance;
  let balP90 = startingBalance;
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

export default function DashboardPage() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('overview');
  const [bufferThreshold, setBufferThreshold] = useState(15000);
  const [healthData, setHealthData] = useState<HealthScoreData | null>(null);
  const [source, setSource] = useState<'live' | 'preview'>('preview');
  const [subscriptions, setSubscriptions] = useState<UpcomingSubscription[]>(
    PREVIEW_SUBSCRIPTIONS
  );
  const [liveAccounts, setLiveAccounts] = useState<{ balance?: number }[] | null>(
    null
  );
  const [liveTxns, setLiveTxns] = useState<
    | {
        id: string;
        description: string;
        merchant_name?: string | null;
        amount: number;
        category: string;
        txn_timestamp: string;
        transaction_type?: string | null;
      }[]
    | null
  >(null);

  // User-added transactions synced with localStorage so KPIs stay updated on refresh
  const [addedTxns, setAddedTxns] = useState<RecentTxnItem[]>([]);
  const [remoteForecast, setRemoteForecast] = useState<ForecastPoint[] | null>(
    null
  );

  // Add Expense / Transaction modal state
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [txnType, setTxnType] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [amountInput, setAmountInput] = useState('');
  const [merchantInput, setMerchantInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('Food & Dining');
  const [dateInput, setDateInput] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [isSaving, setIsSaving] = useState(false);

  // Load saved user-added transactions on mount
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setAddedTxns(parsed);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function loadDashboardMl() {
      const [healthRes, fcRes, recRes, accRes, txRes] = await Promise.allSettled([
        apiGet<HealthScoreData>('/api/v1/ml/health-score'),
        apiGet<{ series?: ForecastPoint[]; buffer_threshold?: number }>(
          '/api/v1/ml/forecast?horizon=60'
        ),
        apiPost<{ items?: UpcomingSubscription[] }>('/api/v1/ml/recurring', {
          lookback_days: 180,
        }),
        apiGet<{ accounts?: { balance?: number }[] }>('/api/v1/accounts'),
        apiGet<{
          transactions?: {
            id: string;
            description: string;
            merchant_name?: string | null;
            amount: number;
            category: string;
            txn_timestamp: string;
            transaction_type?: string | null;
          }[];
        }>('/api/v1/transactions?limit=100'),
      ]);
      if (!active) return;

      if (healthRes.status === 'fulfilled') {
        const json = healthRes.value;
        if (typeof json.overall_score === 'number') {
          setHealthData(json);
          setSource('live');
        }
      }
      if (fcRes.status === 'fulfilled') {
        const json = fcRes.value;
        if (Array.isArray(json.series) && json.series.length > 0) {
          setRemoteForecast(json.series);
          if (typeof json.buffer_threshold === 'number') {
            setBufferThreshold(json.buffer_threshold);
          }
          setSource('live');
        }
      }
      if (recRes.status === 'fulfilled') {
        const json = recRes.value;
        if (Array.isArray(json.items)) {
          setSubscriptions(json.items);
        }
      }
      if (accRes.status === 'fulfilled' && Array.isArray(accRes.value.accounts)) {
        setLiveAccounts(accRes.value.accounts);
        setSource('live');
      }
      if (
        txRes.status === 'fulfilled' &&
        Array.isArray(txRes.value.transactions)
      ) {
        setLiveTxns(txRes.value.transactions);
        setSource('live');
      }
    }
    void loadDashboardMl();
    return () => {
      active = false;
    };
  }, []);

  // Recompute KPI totals live from Supabase accounts/transactions (fallback to preview when offline)
  const { totalBalance, monthlyIncome, monthlyExpense, monthlyNetFlow } =
    useMemo(() => {
      if (liveAccounts !== null || liveTxns !== null) {
        const now = new Date();
        const curMonth = now.getMonth();
        const curYear = now.getFullYear();

        const txns = liveTxns ?? [];
        const income = txns
          .filter((t) => {
            const d = new Date(t.txn_timestamp);
            const isCredit =
              (t.transaction_type || '').toLowerCase() === 'income' ||
              (!t.transaction_type && Number(t.amount) > 0);
            return (
              isCredit &&
              d.getMonth() === curMonth &&
              d.getFullYear() === curYear
            );
          })
          .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);

        const expense = txns
          .filter((t) => {
            const d = new Date(t.txn_timestamp);
            const isDebit =
              (t.transaction_type || '').toLowerCase() === 'expense' ||
              (!t.transaction_type && Number(t.amount) < 0);
            return (
              isDebit &&
              d.getMonth() === curMonth &&
              d.getFullYear() === curYear
            );
          })
          .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);

        const balance = (liveAccounts ?? []).reduce(
          (sum, a) => sum + (Number(a.balance) || 0),
          0
        );
        return {
          totalBalance: balance,
          monthlyIncome: income,
          monthlyExpense: expense,
          monthlyNetFlow: income - expense,
        };
      }

      const addedExpense = addedTxns
        .filter((t) => t.txn_type === 'DEBIT')
        .reduce((sum, t) => sum + t.amount, 0);
      const addedIncome = addedTxns
        .filter((t) => t.txn_type === 'CREDIT')
        .reduce((sum, t) => sum + t.amount, 0);

      const income = BASE_MONTHLY_INCOME + addedIncome;
      const expense = BASE_MONTHLY_EXPENSE + addedExpense;
      const balance = BASE_BALANCE + addedIncome - addedExpense;
      return {
        totalBalance: balance,
        monthlyIncome: income,
        monthlyExpense: expense,
        monthlyNetFlow: income - expense,
      };
    }, [liveAccounts, liveTxns, addedTxns]);

  const recentTxns = useMemo<RecentTxnItem[]>(() => {
    if (liveTxns !== null) {
      return liveTxns.slice(0, 8).map((t) => ({
        id: t.id,
        merchant_normalized: (t.merchant_name || t.description || 'TRANSACTION').toUpperCase(),
        category: t.category || 'Transfers & Others',
        amount: Math.abs(Number(t.amount) || 0),
        txn_type:
          (t.transaction_type || '').toLowerCase() === 'income'
            ? 'CREDIT'
            : 'DEBIT',
        date: (t.txn_timestamp || '').slice(0, 10),
      }));
    }
    return [...addedTxns, ...PREVIEW_RECENT_TXNS].slice(0, 8);
  }, [liveTxns, addedTxns]);

  const forecastSeries = useMemo(
    () => remoteForecast ?? buildPreviewForecast(totalBalance),
    [remoteForecast, totalBalance]
  );

  const handleTypeChange = (nextType: 'DEBIT' | 'CREDIT') => {
    setTxnType(nextType);
    setCategoryInput(nextType === 'DEBIT' ? 'Food & Dining' : 'Salary');
  };

  const handleAddTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amountInput);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast({
        variant: 'destructive',
        title: 'Enter a valid amount',
        description: 'Please enter an amount greater than ₹0.',
      });
      return;
    }

    const label =
      merchantInput.trim() ||
      (txnType === 'DEBIT' ? categoryInput : 'Income Credit');

    const newTxn: RecentTxnItem = {
      id: `local-${Date.now()}`,
      merchant_normalized: label.toUpperCase(),
      category: categoryInput,
      amount: numericAmount,
      txn_type: txnType,
      date: dateInput || new Date().toISOString().slice(0, 10),
    };

    setIsSaving(true);

    // Sync immediately to UI state + localStorage
    const nextAdded = [newTxn, ...addedTxns];
    setAddedTxns(nextAdded);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextAdded));
    } catch {
      // Ignore storage errors
    }

    // Sync to FastAPI backend using exact TransactionCreate contract + Bearer JWT
    try {
      const created = await apiPost<{
        id: string;
        description: string;
        merchant_name?: string | null;
        amount: number;
        category: string;
        txn_timestamp: string;
        transaction_type?: string | null;
      }>('/api/v1/transactions', {
        description: label,
        merchant_name: label.toUpperCase(),
        amount: txnType === 'CREDIT' ? numericAmount : -numericAmount,
        category: categoryInput,
        transaction_type: txnType === 'CREDIT' ? 'income' : 'expense',
        payment_method: 'UPI',
        source: 'manual',
        txn_timestamp: `${newTxn.date}T12:00:00Z`,
      });
      setLiveTxns((prev) => [created, ...(prev ?? [])]);
    } catch {
      // Already reflected locally if offline
    }

    setIsSaving(false);
    setIsAddOpen(false);
    setAmountInput('');
    setMerchantInput('');

    toast({
      title:
        txnType === 'DEBIT'
          ? `Added ${formatINR(numericAmount)} expense`
          : `Added ${formatINR(numericAmount)} income`,
      description: 'Your total balance and monthly summary have been updated.',
    });
  };

  const categories =
    txnType === 'DEBIT' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;

  return (
    <main className="flex flex-1 flex-col gap-4 p-4 md:gap-6 md:p-8">
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="w-full space-y-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
              <Badge variant={source === 'live' ? 'default' : 'secondary'}>
                {source === 'live' ? 'Live FastAPI' : 'Preview Mode'}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Track your financial health, upcoming balance, and test big
              decisions before you spend.
            </p>
          </div>
          <TabsList className="grid w-full grid-cols-3 sm:w-auto">
            <TabsTrigger value="overview" className="gap-1.5">
              <LayoutDashboard className="size-4" />
              <span className="hidden sm:inline">Overview</span>
              <span className="sm:hidden">Home</span>
            </TabsTrigger>
            <TabsTrigger value="forecast" className="gap-1.5">
              <TrendingUp className="size-4" />
              <span className="hidden sm:inline">Future Balance</span>
              <span className="sm:hidden">Forecast</span>
            </TabsTrigger>
            <TabsTrigger value="simulator" className="gap-1.5">
              <SlidersHorizontal className="size-4" />
              <span className="hidden sm:inline">What-If Simulator</span>
              <span className="sm:hidden">What-If</span>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Overview */}
        <TabsContent value="overview" className="mt-0 space-y-6">
          {/* Top KPI Summary Cards */}
          <AnimatedSection>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">
                    Total Net Balance
                  </CardTitle>
                  <Wallet className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold tabular-nums">
                    {formatINR(totalBalance)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Across linked accounts
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">
                    Monthly Income
                  </CardTitle>
                  <TrendingUp className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold tabular-nums">
                    {formatINR(monthlyIncome)}
                  </div>
                  <p className="text-xs text-muted-foreground">Current month</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">
                    Monthly Expense
                  </CardTitle>
                  <TrendingDown className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold tabular-nums text-destructive">
                    {formatINR(monthlyExpense)}
                  </div>
                  <p className="text-xs text-muted-foreground">Current month</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">
                    Monthly Net Flow
                  </CardTitle>
                  <Scale className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div
                    className={`text-2xl font-bold tabular-nums ${
                      monthlyNetFlow < 0
                        ? 'text-destructive'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {monthlyNetFlow >= 0 ? '+' : ''}
                    {formatINR(monthlyNetFlow)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Income minus expenses
                  </p>
                </CardContent>
              </Card>
            </div>
          </AnimatedSection>

          {/* Quick Add Expense Bar with Compact In-Window Modal */}
          <AnimatedSection delay={0.05}>
            <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5 text-sm">
                <p className="font-semibold text-foreground">
                  Quick Add Expense
                </p>
                <p className="text-muted-foreground">
                  Log any spend or income — your balance, monthly expenses, and
                  forecast update instantly.
                </p>
              </div>

              <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="shrink-0 gap-1.5">
                    <Plus className="size-4" />
                    Add Expense
                  </Button>
                </DialogTrigger>

                <DialogContent className="sm:max-w-[440px]">
                  <DialogHeader>
                    <DialogTitle>Add Transaction</DialogTitle>
                    <DialogDescription>
                      Quickly record an expense or income. Your dashboard totals
                      sync automatically.
                    </DialogDescription>
                  </DialogHeader>

                  <form onSubmit={handleAddTransaction} className="space-y-4">
                    {/* Expense / Income Toggle */}
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-1">
                      <button
                        type="button"
                        onClick={() => handleTypeChange('DEBIT')}
                        className={`rounded-md py-1.5 text-sm font-medium transition-colors ${
                          txnType === 'DEBIT'
                            ? 'bg-background text-destructive shadow-sm'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Expense
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTypeChange('CREDIT')}
                        className={`rounded-md py-1.5 text-sm font-medium transition-colors ${
                          txnType === 'CREDIT'
                            ? 'bg-background text-emerald-600 shadow-sm dark:text-emerald-400'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Income
                      </button>
                    </div>

                    {/* Amount + Quick Presets */}
                    <div className="space-y-2">
                      <Label htmlFor="quick-amount">Amount (₹)</Label>
                      <Input
                        id="quick-amount"
                        type="number"
                        min={1}
                        step="any"
                        placeholder="e.g. 450"
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        required
                        autoFocus
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_AMOUNTS.map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setAmountInput(String(amt))}
                            className="rounded-full border bg-muted/40 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            +{formatINR(amt)}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Merchant / Description */}
                    <div className="space-y-2">
                      <Label htmlFor="quick-merchant">
                        Description / Merchant
                      </Label>
                      <Input
                        id="quick-merchant"
                        placeholder={
                          txnType === 'DEBIT'
                            ? 'e.g. Swiggy, Metro, Coffee'
                            : 'e.g. Freelance, Bonus'
                        }
                        value={merchantInput}
                        onChange={(e) => setMerchantInput(e.target.value)}
                      />
                    </div>

                    {/* Category & Date */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="quick-category">Category</Label>
                        <Select
                          value={categoryInput}
                          onValueChange={setCategoryInput}
                        >
                          <SelectTrigger id="quick-category">
                            <SelectValue placeholder="Category" />
                          </SelectTrigger>
                          <SelectContent>
                            {categories.map((cat) => (
                              <SelectItem key={cat} value={cat}>
                                {cat}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="quick-date">Date</Label>
                        <Input
                          id="quick-date"
                          type="date"
                          value={dateInput}
                          onChange={(e) => setDateInput(e.target.value)}
                        />
                      </div>
                    </div>

                    <DialogFooter className="pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setIsAddOpen(false)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" disabled={isSaving}>
                        {txnType === 'DEBIT' ? 'Save Expense' : 'Save Income'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </AnimatedSection>

          {/* 0-100 Deterministic Financial Health Score */}
          <AnimatedSection delay={0.1}>
            <FinancialHealthReport
              transactionCount={recentTxns.length}
              healthData={healthData}
              source={source}
            />
          </AnimatedSection>

          {/* Compact 60-Day Forecast Preview */}
          <AnimatedSection delay={0.15}>
            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle>Where Your Balance Is Heading</CardTitle>
                  <CardDescription>
                    A simple look at your expected bank balance over the next 2
                    months.
                  </CardDescription>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href="/simulator">Simulate What-If -&gt;</Link>
                </Button>
              </CardHeader>
              <CardContent>
                <CashflowForecastChart
                  data={forecastSeries}
                  bufferThreshold={bufferThreshold}
                  heightClassName="h-[280px]"
                />
              </CardContent>
            </Card>
          </AnimatedSection>

          {/* Upcoming Bills & Recent Transactions */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Calendar className="size-4 text-primary" />
                  Upcoming Bills
                </CardTitle>
                <CardDescription>
                  Detected recurring payments &amp; EMIs.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {subscriptions.map((sub) => (
                  <div
                    key={sub.merchant_normalized}
                    className="flex items-center justify-between rounded-lg border p-3 text-sm"
                  >
                    <div>
                      <p className="font-medium">{sub.merchant_normalized}</p>
                      <p className="text-xs capitalize text-muted-foreground">
                        {sub.cadence}
                        {sub.next_due_date ? ` · due ${sub.next_due_date}` : ''}
                      </p>
                    </div>
                    <span className="font-semibold tabular-nums">
                      {formatINR(sub.avg_amount)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg">Recent Transactions</CardTitle>
                  <CardDescription>
                    Latest categorized activity.
                  </CardDescription>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href="/transactions">View All</Link>
                </Button>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {recentTxns.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm"
                  >
                    <div>
                      <p className="font-medium">{tx.merchant_normalized}</p>
                      <p className="text-xs text-muted-foreground">
                        {tx.category} · {tx.date}
                      </p>
                    </div>
                    <span
                      className={`font-semibold tabular-nums ${
                        tx.txn_type === 'CREDIT'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : ''
                      }`}
                    >
                      {tx.txn_type === 'CREDIT' ? '+' : '-'}
                      {formatINR(tx.amount)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Tab 2: Future Balance */}
        <TabsContent value="forecast" className="mt-0 space-y-6">
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Future Balance Projection</CardTitle>
                <CardDescription>
                  Based on your usual spending, salary, and upcoming recurring
                  bills.
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => setActiveTab('simulator')}
              >
                <SlidersHorizontal className="mr-1.5 size-4" />
                Simulate What-If -&gt;
              </Button>
            </CardHeader>
            <CardContent>
              <CashflowForecastChart
                data={forecastSeries}
                bufferThreshold={bufferThreshold}
                heightClassName="h-[380px]"
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: What-If Simulator */}
        <TabsContent value="simulator" className="mt-0">
          <WhatIfSimulator />
        </TabsContent>
      </Tabs>
    </main>
  );
}
