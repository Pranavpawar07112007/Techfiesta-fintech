'use client';

import { useEffect, useState, useMemo } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { getAnalyticsData, type AnalyticsData } from './actions';
import { CategoryBreakdownChart } from '@/components/analytics/category-breakdown-chart';
import { MonthlyOverviewChart } from '@/components/analytics/monthly-overview-chart';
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
import { Button } from '@/components/ui/button';
import { FilterX } from 'lucide-react';
import { AnimatedSection } from '@/components/animated-section';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import type { AccountRow, TransactionRow } from '@/lib/supabase/types';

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

export default function AnalyticsPage() {
  // TODO (Ved - Prompts 17 & 18): Add CashflowForecastChart (P10/P50/P90) and River ADWIN Drift & Z-Score Anomaly Panel.
  const { data: transactions, isLoading: isLoadingTransactions } =
    useRealtimeTable<TransactionRow>('transactions', {
      column: 'txn_timestamp',
      ascending: false,
    });
  const { data: accounts, isLoading: isLoadingAccounts } =
    useRealtimeTable<AccountRow>('accounts');

  const [analyticsData, setAnalyticsData] = useState<AnalyticsData | null>(null);
  const [filterYear, setFilterYear] = useState<string>('all');
  const [filterMonth, setFilterMonth] = useState<string>('all');
  const [filterAccount, setFilterAccount] = useState<string>('all');

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const t of transactions) {
      const y = (t.txn_timestamp || '').slice(0, 4);
      if (y.length === 4) years.add(y);
    }
    return Array.from(years).sort((a, b) => Number(b) - Number(a));
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    return transactions.filter((t) => {
      const dateStr = (t.txn_timestamp || '').slice(0, 10);
      const y = dateStr.slice(0, 4);
      const m = dateStr.length >= 7 ? String(Number(dateStr.slice(5, 7)) - 1) : '';
      const yearMatch = filterYear === 'all' || y === filterYear;
      const monthMatch = filterMonth === 'all' || m === filterMonth;
      const accountMatch =
        filterAccount === 'all' || t.account_id === filterAccount;
      return yearMatch && monthMatch && accountMatch;
    });
  }, [transactions, filterYear, filterMonth, filterAccount]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const data = await getAnalyticsData(filteredTransactions);
      if (active) setAnalyticsData(data);
    };
    if (!isLoadingTransactions) {
      void load();
    }
    return () => {
      active = false;
    };
  }, [filteredTransactions, isLoadingTransactions]);

  const clearFilters = () => {
    setFilterYear('all');
    setFilterMonth('all');
    setFilterAccount('all');
  };

  if (isLoadingTransactions || isLoadingAccounts) {
    return (
      <div className="flex min-h-screen w-full flex-col">
        <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
          <Skeleton className="h-96 w-full" />
          <Skeleton className="h-80 w-full" />
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen w-full flex-col">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        <AnimatedSection>
          <Card>
            <CardHeader>
              <CardTitle>Financial Analytics</CardTitle>
              <CardDescription>
                Live category breakdown and monthly overview from Supabase.
                Forecasting &amp; ADWIN drift panels will be wired in Prompt
                17–18.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
                <Select value={filterYear} onValueChange={setFilterYear}>
                  <SelectTrigger>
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
                  <SelectTrigger>
                    <SelectValue placeholder="Month" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Months</SelectItem>
                    {MONTHS.map((month, idx) => (
                      <SelectItem key={month} value={String(idx)}>
                        {month}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={filterAccount} onValueChange={setFilterAccount}>
                  <SelectTrigger>
                    <SelectValue placeholder="Account" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Accounts</SelectItem>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        {acc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" onClick={clearFilters}>
                  <FilterX className="mr-2 h-4 w-4" />
                  Clear Filters
                </Button>
              </div>

              <div className="grid gap-8">
                <Card>
                  <Tabs defaultValue="expense">
                    <CardHeader>
                      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                        <div>
                          <CardTitle>Category Breakdown</CardTitle>
                          <CardDescription>
                            Spending and income totals for the selected period.
                          </CardDescription>
                        </div>
                        <TabsList className="grid w-full md:w-auto grid-cols-2">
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
