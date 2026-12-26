'use client';

import {
  Bell,
  Search,
  LogOut,
  CreditCard,
  SlidersHorizontal,
  Menu,
  LogIn,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  PopoverAnchor,
} from '@/components/ui/popover';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ThemeToggle } from './theme-toggle';
import { useState, useMemo, useEffect } from 'react';
import { Badge } from './ui/badge';
import { Sidebar } from './dashboard/sidebar';
import { ScrollArea } from './ui/scroll-area';
import { differenceInDays, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';
import type { User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { useRealtimeTable } from '@/hooks/use-realtime-table';
import {
  formatINR,
  type SubscriptionRow,
  type TransactionRow,
} from '@/lib/supabase/types';

interface NotificationItem {
  id: string;
  title: string;
  description: string;
}

const DISMISSED_NOTIFICATIONS_KEY = 'finsaathi_dismissed_notifications';

function readDismissedIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(DISMISSED_NOTIFICATIONS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function writeDismissedIds(ids: string[]) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(DISMISSED_NOTIFICATIONS_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

function AuthenticatedHeaderTools({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => Promise<void>;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);

  const { data: transactions } = useRealtimeTable<TransactionRow>(
    'transactions',
    { column: 'txn_timestamp', ascending: false }
  );
  const { data: subscriptions } = useRealtimeTable<SubscriptionRow>(
    'subscriptions',
    { column: 'next_expected_at', ascending: true }
  );

  useEffect(() => {
    setDismissedIds(readDismissedIds());
  }, []);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return transactions
      .filter((t) => {
        const text = `${t.narration_scrubbed ?? ''} ${t.description ?? ''} ${t.merchant_normalized ?? ''} ${t.merchant_name ?? ''} ${t.category ?? ''}`.toLowerCase();
        return text.includes(q);
      })
      .slice(0, 12);
  }, [searchQuery, transactions]);

  const notifications = useMemo<NotificationItem[]>(() => {
    const today = new Date();
    const reminderWindowDays = 15;
    return subscriptions
      .filter((sub) => {
        const dueRaw = sub.next_expected_at ?? sub.next_due_date;
        if (!dueRaw) return false;
        const parsed = parseISO(dueRaw);
        if (Number.isNaN(parsed.getTime())) return false;
        const daysUntil = differenceInDays(parsed, today);
        return daysUntil >= 0 && daysUntil <= reminderWindowDays;
      })
      .map((sub) => {
        const dueDate = (sub.next_expected_at ?? sub.next_due_date ?? '').slice(0, 10);
        const merchant = sub.merchant_name ?? sub.merchant_normalized ?? 'Recurring bill';
        return {
          id: `bill-${sub.id}-${dueDate}`,
          title: `${merchant} due soon`,
          description: `${formatINR(Number(sub.avg_amount))} on ${dueDate}`,
        };
      })
      .filter((n) => !dismissedIds.includes(n.id));
  }, [subscriptions, dismissedIds]);

  const dismissNotification = (id: string) => {
    setDismissedIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      writeDismissedIds(next);
      return next;
    });
  };

  const clearAllNotifications = () => {
    const next = Array.from(
      new Set([...dismissedIds, ...notifications.map((n) => n.id)])
    );
    setDismissedIds(next);
    writeDismissedIds(next);
  };

  const displayName =
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined) ||
    'FinSaathi User';
  const avatarUrl =
    (user.user_metadata?.avatar_url as string | undefined) ||
    (user.user_metadata?.picture as string | undefined);

  return (
    <>
      <div className="ml-auto flex-1 sm:flex-initial">
        <Popover open={isSearchOpen} onOpenChange={setIsSearchOpen}>
          <PopoverAnchor asChild>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                id="header-transaction-search"
                name="transactionSearch"
                type="search"
                aria-label="Search transactions"
                placeholder="Search transactions..."
                className="pl-8 sm:w-[300px] md:w-[200px] lg:w-[300px]"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => setIsSearchOpen(true)}
              />
            </div>
          </PopoverAnchor>
          <PopoverContent
            className="w-[--radix-popover-trigger-width] p-0"
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            {filteredTransactions.length > 0 ? (
              <div className="max-h-80 overflow-y-auto">
                {filteredTransactions.map((t) => (
                  <Link
                    href="/transactions"
                    key={t.id}
                    className="block p-3 hover:bg-muted"
                    onClick={() => {
                      setIsSearchOpen(false);
                      setSearchQuery('');
                    }}
                  >
                    <div className="flex justify-between items-center gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-sm truncate">
                          {t.narration_scrubbed || t.description || t.merchant_normalized || t.merchant_name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t.txn_timestamp?.slice(0, 10)}
                        </p>
                      </div>
                      <div className="flex flex-col items-end shrink-0">
                        <span
                          className={cn(
                            'text-sm font-bold',
                            t.txn_type === 'DEBIT' || t.transaction_type === 'expense'
                              ? 'text-destructive'
                              : 'text-emerald-600'
                          )}
                        >
                          {t.txn_type === 'DEBIT' || t.transaction_type === 'expense' ? '-' : '+'}
                          {formatINR(Math.abs(Number(t.amount)))}
                        </span>
                        <Badge variant="outline" className="mt-1">
                          {t.category}
                        </Badge>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : searchQuery.trim() ? (
              <div className="p-4 text-center text-sm text-muted-foreground">
                No transactions found.
              </div>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>

      <ThemeToggle />

      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="rounded-full relative">
            <Bell className="size-5" />
            {notifications.length > 0 && (
              <span className="absolute top-0 right-0 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-primary" />
              </span>
            )}
            <span className="sr-only">Notifications</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[360px] p-0">
          <div className="p-4 border-b">
            <h3 className="font-semibold">Upcoming Bills</h3>
            <p className="text-sm text-muted-foreground">
              {notifications.length} recurring payment reminder(s)
            </p>
          </div>
          <ScrollArea className="h-auto max-h-80">
            <div className="p-4 space-y-4">
              {notifications.length > 0 ? (
                notifications.map((item) => (
                  <div key={item.id} className="flex items-start gap-3 group">
                    <CreditCard className="size-4 mt-1 text-primary shrink-0" />
                    <div className="flex-1 space-y-1 min-w-0">
                      <p className="text-sm font-medium">{item.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {item.description}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 opacity-0 group-hover:opacity-100"
                      onClick={() => dismissNotification(item.id)}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground text-center py-8">
                  No upcoming bill reminders.
                </p>
              )}
            </div>
          </ScrollArea>
          {notifications.length > 0 && (
            <div className="p-2 border-t">
              <Button
                variant="link"
                className="w-full"
                onClick={clearAllNotifications}
              >
                Clear all reminders
              </Button>
            </div>
          )}
        </PopoverContent>
      </Popover>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="icon" className="rounded-full">
            <Avatar className="size-8">
              {avatarUrl && <AvatarImage src={avatarUrl} alt="User avatar" />}
              <AvatarFallback>
                {(displayName || user.email || 'U').charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>
            <div className="flex flex-col space-y-1">
              <p className="text-sm font-medium leading-none">{displayName}</p>
              <p className="text-xs leading-none text-muted-foreground">
                {user.email}
              </p>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <Link href="/accounts">
            <DropdownMenuItem>
              <SlidersHorizontal className="mr-2 h-4 w-4" />
              <span>Sync &amp; Buffer Settings</span>
            </DropdownMenuItem>
          </Link>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void onLogout()}>
            <LogOut className="mr-2 h-4 w-4" />
            <span>Log out</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export default function Header() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isUserLoading, setIsUserLoading] = useState(true);
  const [currentDate, setCurrentDate] = useState('');
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 10);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const date = new Date();
    const month = date.toLocaleString('en-IN', { month: 'long' });
    setCurrentDate(`${month} ${date.getFullYear()}`);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setUser(null);
      setIsUserLoading(false);
      return;
    }

    const supabase = createClient();
    let isMounted = true;

    const loadUser = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!isMounted) return;
      setUser(session?.user ?? null);
      setIsUserLoading(false);
    };

    void loadUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setIsUserLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace('/login');
    router.refresh();
  };

  return (
    <header className="sticky top-0 z-50 border-b bg-background">
      <div
        className={cn(
          'flex h-16 items-center gap-4 px-4 sm:px-6 transition-shadow',
          isScrolled && 'shadow-sm'
        )}
      >
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon" className="shrink-0 lg:hidden">
              <Menu className="h-5 w-5" />
              <span className="sr-only">Toggle navigation menu</span>
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex flex-col p-0">
            <Sidebar isInSheet={true} />
          </SheetContent>
        </Sheet>

        <div className="hidden shrink-0 items-center gap-4 md:flex">
          <span className="whitespace-nowrap text-sm font-medium text-muted-foreground">
            {currentDate}
          </span>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-4 md:ml-auto md:gap-2 lg:gap-4">
          {isUserLoading ? (
            <div className="ml-auto">
              <ThemeToggle />
            </div>
          ) : user ? (
            <AuthenticatedHeaderTools user={user} onLogout={handleLogout} />
          ) : (
            <div className="ml-auto flex items-center gap-2">
              <ThemeToggle />
              <Link href="/login">
                <Button>
                  <LogIn className="mr-2 h-4 w-4" />
                  Login
                </Button>
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
