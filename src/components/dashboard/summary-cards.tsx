'use client';

import { useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TrendingUp, TrendingDown, Wallet, Scale } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import {
  formatINR,
  type AccountRow,
  type TransactionRow,
} from '@/lib/supabase/types';

interface SummaryCardsProps {
  transactions: TransactionRow[];
  accounts: AccountRow[];
  isLoading: boolean;
}

export function SummaryCards({
  transactions,
  accounts,
  isLoading,
}: SummaryCardsProps) {
  const netBalance = useMemo(
    () => accounts.reduce((acc, account) => acc + Number(account.balance || 0), 0),
    [accounts]
  );

  const { monthlyIncome, monthlyExpense, currentMonthLabel } = useMemo(() => {
    const now = new Date();
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthLabel = now.toLocaleString('en-IN', {
      month: 'short',
      year: 'numeric',
    });

    const monthly = transactions.filter((t) =>
      (t.txn_timestamp || '').startsWith(yearMonth)
    );
    const income = monthly
      .filter((t) => t.txn_type === 'CREDIT')
      .reduce((acc, t) => acc + Math.abs(Number(t.amount || 0)), 0);
    const expense = monthly
      .filter((t) => t.txn_type === 'DEBIT')
      .reduce((acc, t) => acc + Math.abs(Number(t.amount || 0)), 0);

    return { monthlyIncome: income, monthlyExpense: expense, currentMonthLabel: monthLabel };
  }, [transactions]);

  if (isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 w-5 rounded-full" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-32" />
              <Skeleton className="h-4 w-20 mt-1" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const monthlyNetFlow = monthlyIncome - monthlyExpense;

  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Monthly Income</CardTitle>
          <TrendingUp className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">{formatINR(monthlyIncome)}</div>
          <p className="text-xs text-muted-foreground">For {currentMonthLabel}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Monthly Expense</CardTitle>
          <TrendingDown className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold text-destructive">
            {formatINR(monthlyExpense)}
          </div>
          <p className="text-xs text-muted-foreground">For {currentMonthLabel}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Monthly Net Flow</CardTitle>
          <Scale className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div
            className={`text-2xl font-bold ${
              monthlyNetFlow < 0 ? 'text-destructive' : 'text-emerald-600'
            }`}
          >
            {formatINR(monthlyNetFlow)}
          </div>
          <p className="text-xs text-muted-foreground">
            Income &minus; Expenses this month
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Total Net Balance</CardTitle>
          <Wallet className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div
            className={`text-2xl font-bold ${
              netBalance < 0 ? 'text-destructive' : ''
            }`}
          >
            {formatINR(netBalance)}
          </div>
          <p className="text-xs text-muted-foreground">
            Across all linked accounts
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
