'use client';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '../ui/button';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import { formatINR, type TransactionRow } from '@/lib/supabase/types';

export default function RecentTransactions() {
  const { data: transactions, isLoading } = useRealtimeTable<TransactionRow>(
    'transactions',
    { column: 'txn_timestamp', ascending: false }
  );

  const recent = transactions.slice(0, 5);

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Recent Transactions</CardTitle>
        <CardDescription>
          Your last 5 PII-scrubbed activities.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Merchant</TableHead>
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell>
                    <Skeleton className="h-5 w-32" />
                    <Skeleton className="h-4 w-24 mt-1" />
                  </TableCell>
                  <TableCell className="text-right">
                    <Skeleton className="h-5 w-16 ml-auto" />
                  </TableCell>
                </TableRow>
              ))
            ) : recent.length > 0 ? (
              recent.map((txn) => (
                <TableRow key={txn.id}>
                  <TableCell>
                    <div className="font-medium">
                      {txn.merchant_normalized || txn.merchant_raw}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {(txn.txn_timestamp || '').slice(0, 10)}
                    </div>
                  </TableCell>
                  <TableCell
                    className={`text-right font-medium ${
                      txn.txn_type === 'CREDIT'
                        ? 'text-emerald-600'
                        : 'text-destructive'
                    }`}
                  >
                    {txn.txn_type === 'DEBIT' ? '-' : '+'}
                    {formatINR(Math.abs(Number(txn.amount)))}
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={2} className="text-center text-muted-foreground">
                  No transactions yet.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
      <CardFooter>
        <Button asChild variant="outline" className="w-full">
          <Link href="/transactions">
            View All Transactions <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
