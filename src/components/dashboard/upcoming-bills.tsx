'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Calendar, Repeat } from 'lucide-react';
import { differenceInDays, parseISO } from 'date-fns';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import { formatINR, type SubscriptionRow } from '@/lib/supabase/types';

export function UpcomingBills() {
  const { data: subscriptions, isLoading } = useRealtimeTable<SubscriptionRow>(
    'subscriptions',
    { column: 'next_expected_at', ascending: true }
  );

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Repeat className="h-5 w-5 text-primary" />
          Upcoming Bills
        </CardTitle>
        <CardDescription>
          Recurring commitments detected from your transaction history.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : subscriptions.length > 0 ? (
          <div className="space-y-3">
            {subscriptions.slice(0, 5).map((bill) => {
              const rawDue = bill.next_expected_at ?? bill.next_due_date ?? '';
              const dueLabel = rawDue ? rawDue.slice(0, 10) : 'TBD';
              const dueDate = rawDue ? parseISO(rawDue) : null;
              const daysUntil =
                !dueDate || Number.isNaN(dueDate.getTime())
                  ? null
                  : differenceInDays(dueDate, new Date());
              const dueText =
                daysUntil === null
                  ? dueLabel
                  : daysUntil < 0
                    ? 'Overdue'
                    : daysUntil === 0
                      ? 'Due today'
                      : `in ${daysUntil} day(s)`;

              return (
                <div
                  key={bill.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate">
                      {bill.merchant_name ?? bill.merchant_normalized}
                    </p>
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {dueLabel} &bull; {dueText}
                    </p>
                  </div>
                  <p className="font-semibold shrink-0">
                    {formatINR(Number(bill.avg_amount))}
                  </p>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No upcoming recurring bills detected yet.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
