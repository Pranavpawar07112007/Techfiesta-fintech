'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { FinancialHealthReport } from '@/components/dashboard/financial-health-report';
import { SummaryCards } from '@/components/dashboard/summary-cards';
import RecentTransactions from '@/components/dashboard/recent-transactions';
import { ExpenseDistributionChart } from '@/components/dashboard/expense-distribution-chart';
import { UpcomingBills } from '@/components/dashboard/upcoming-bills';
import { AnimatedSection } from '@/components/animated-section';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import type { AccountRow, TransactionRow } from '@/lib/supabase/types';

export type Transaction = TransactionRow;

export default function DashboardPage() {
  // TODO (Ved - Prompt 18): Add ADWIN Lifestyle-Creep banner & compact CashflowForecastChart preview here.
  const { data: transactions, isLoading: isLoadingTransactions } =
    useRealtimeTable<TransactionRow>('transactions', {
      column: 'txn_timestamp',
      ascending: false,
    });
  const { data: accounts, isLoading: isLoadingAccounts } =
    useRealtimeTable<AccountRow>('accounts');

  const isLoading = isLoadingTransactions || isLoadingAccounts;

  const currentMonthDebits = useMemo(() => {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return transactions.filter(
      (t) => t.txn_type === 'DEBIT' && (t.txn_timestamp || '').startsWith(yearMonth)
    );
  }, [transactions]);

  return (
    <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
      <AnimatedSection>
        <FinancialHealthReport />
      </AnimatedSection>
      <AnimatedSection delay={0.1}>
        <SummaryCards
          transactions={transactions}
          accounts={accounts}
          isLoading={isLoading}
        />
      </AnimatedSection>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-7">
        <AnimatedSection delay={0.2} className="lg:col-span-4">
          <RecentTransactions />
        </AnimatedSection>
        <AnimatedSection delay={0.3} className="lg:col-span-3">
          <ExpenseDistributionChart
            transactions={currentMonthDebits}
            isLoading={isLoadingTransactions}
          />
        </AnimatedSection>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <AnimatedSection delay={0.4}>
          <UpcomingBills />
        </AnimatedSection>
        <AnimatedSection delay={0.5}>
          <Card className="h-full flex flex-col justify-between">
            <CardHeader>
              <CardTitle>60-Day Cash-Flow Forecast &amp; What-If</CardTitle>
              <CardDescription>
                TODO (Ved — Prompts 17 &amp; 18): Wire compact P10/P50/P90
                CashflowForecastChart preview and link to /simulator.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline">
                <Link href="/analytics">View Analytics</Link>
              </Button>
            </CardContent>
          </Card>
        </AnimatedSection>
      </div>
    </main>
  );
}
