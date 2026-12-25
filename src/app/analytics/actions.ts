'use server';

import type { TransactionRow } from '@/lib/supabase/types';
import { format, parseISO } from 'date-fns';

export interface CategoryData {
  category: string;
  total: number;
}

export interface MonthlyOverview {
  month: string;
  income: number;
  expense: number;
}

export interface AnalyticsData {
  expenseByCategory: CategoryData[];
  incomeByCategory: CategoryData[];
  monthlyOverview: MonthlyOverview[];
}

export async function getAnalyticsData(
  transactions: TransactionRow[]
): Promise<AnalyticsData> {
  const expenseByCategoryMap = new Map<string, number>();
  const incomeByCategoryMap = new Map<string, number>();
  const monthlyOverviewMap = new Map<
    string,
    { income: number; expense: number; sortKey: string }
  >();

  for (const t of transactions) {
    const rawDate = (t.txn_timestamp || '').slice(0, 10);
    const parsed = rawDate ? parseISO(rawDate) : new Date();
    if (Number.isNaN(parsed.getTime())) continue;

    const sortKey = format(parsed, 'yyyy-MM');
    const monthLabel = format(parsed, 'MMM yyyy');
    if (!monthlyOverviewMap.has(sortKey)) {
      monthlyOverviewMap.set(sortKey, { income: 0, expense: 0, sortKey });
    }
    const monthData = monthlyOverviewMap.get(sortKey)!;
    const amt = Math.abs(Number(t.amount) || 0);

    if (t.txn_type === 'DEBIT') {
      monthData.expense += amt;
      expenseByCategoryMap.set(
        t.category,
        (expenseByCategoryMap.get(t.category) || 0) + amt
      );
    } else {
      monthData.income += amt;
      incomeByCategoryMap.set(
        t.category,
        (incomeByCategoryMap.get(t.category) || 0) + amt
      );
    }
    void monthLabel;
  }

  const expenseByCategory = Array.from(
    expenseByCategoryMap.entries(),
    ([category, total]) => ({ category, total })
  ).sort((a, b) => b.total - a.total);

  const incomeByCategory = Array.from(
    incomeByCategoryMap.entries(),
    ([category, total]) => ({ category, total })
  ).sort((a, b) => b.total - a.total);

  const monthlyOverview = Array.from(monthlyOverviewMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sortKey, { income, expense }]) => ({
      month: format(parseISO(`${sortKey}-01`), 'MMM yyyy'),
      income,
      expense,
    }));

  return { expenseByCategory, incomeByCategory, monthlyOverview };
}
