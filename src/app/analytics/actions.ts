'use server';

import { format, parseISO, isValid } from 'date-fns';

export interface AnalyticsTransaction {
  id?: string;
  description?: string;
  merchant_normalized?: string;
  amount: number;
  txn_type?: 'DEBIT' | 'CREDIT' | string;
  transaction_type?: 'income' | 'expense' | 'transfer' | string | null;
  date?: string;
  txn_timestamp?: string;
  category: string;
}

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
  transactions: AnalyticsTransaction[]
): Promise<AnalyticsData> {
  const expenseByCategoryMap = new Map<string, number>();
  const incomeByCategoryMap = new Map<string, number>();
  const monthlyOverviewMap = new Map<
    string,
    { sortKey: string; income: number; expense: number }
  >();

  transactions.forEach((t) => {
    const rawDate = t.txn_timestamp || t.date;
    if (!rawDate) return;
    const parsed = parseISO(rawDate);
    if (!isValid(parsed)) return;

    const month = format(parsed, 'MMM yyyy');
    const sortKey = format(parsed, 'yyyy-MM');

    if (!monthlyOverviewMap.has(month)) {
      monthlyOverviewMap.set(month, { sortKey, income: 0, expense: 0 });
    }
    const monthData = monthlyOverviewMap.get(month)!;

    const rawType = String(t.txn_type || t.transaction_type || '').trim().toLowerCase();
    const isDebit =
      rawType === 'debit' ||
      rawType === 'expense' ||
      (!rawType && Number(t.amount) < 0);
    const isTransfer = rawType === 'transfer';
    const magnitude = Math.abs(Number(t.amount) || 0);
    const category = t.category || 'Uncategorized';

    if (isTransfer) {
      return;
    }

    if (isDebit) {
      monthData.expense += magnitude;
      expenseByCategoryMap.set(
        category,
        (expenseByCategoryMap.get(category) || 0) + magnitude
      );
    } else {
      monthData.income += magnitude;
      incomeByCategoryMap.set(
        category,
        (incomeByCategoryMap.get(category) || 0) + magnitude
      );
    }
  });

  const expenseByCategory = Array.from(
    expenseByCategoryMap.entries(),
    ([category, total]) => ({ category, total })
  ).sort((a, b) => b.total - a.total);

  const incomeByCategory = Array.from(
    incomeByCategoryMap.entries(),
    ([category, total]) => ({ category, total })
  ).sort((a, b) => b.total - a.total);

  const monthlyOverview = Array.from(monthlyOverviewMap.entries())
    .sort((a, b) => a[1].sortKey.localeCompare(b[1].sortKey))
    .map(([month, { income, expense }]) => ({ month, income, expense }));

  return { expenseByCategory, incomeByCategory, monthlyOverview };
}
