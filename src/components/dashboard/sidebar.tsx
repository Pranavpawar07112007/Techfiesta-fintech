'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Image from 'next/image';
import {
  LayoutDashboard,
  ArrowRightLeft,
  Landmark,
  Repeat,
  AreaChart,
  SlidersHorizontal,
  MessageSquare,
  Settings,
} from 'lucide-react';
import { SheetClose } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import React from 'react';

const navGroups = [
  {
    label: 'Workspace',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/accounts', label: 'Accounts & Sync', icon: Landmark },
      { href: '/transactions', label: 'Transactions', icon: ArrowRightLeft },
      { href: '/subscriptions', label: 'Subscriptions', icon: Repeat },
    ],
  },
  {
    label: 'Planning',
    items: [
      { href: '/analytics', label: 'Analytics', icon: AreaChart },
      { href: '/simulator', label: 'What-If Simulator', icon: SlidersHorizontal },
      { href: '/chatbot', label: 'AI Advisor', icon: MessageSquare },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function Sidebar({ isInSheet = false }: { isInSheet?: boolean }) {
  const pathname = usePathname();

  const NavLink = ({
    href,
    label,
    icon: Icon,
  }: {
    href: string;
    label: string;
    icon: React.ElementType;
  }) => {
    const isActive = pathname === href;
    return (
      <Link
        href={href}
        className={cn(
          'relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
          isActive
            ? 'bg-muted text-foreground before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-0.5 before:rounded-full before:bg-primary'
            : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
        )}
      >
        <Icon className={cn('h-4 w-4 shrink-0', isActive && 'text-primary')} />
        <span>{label}</span>
      </Link>
    );
  };

  return (
    <div className="flex h-full flex-col border-r bg-background">
      <div className="flex h-16 shrink-0 items-center border-b px-5">
        <Link href="/dashboard" className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Image
            src="/finsaathi-mark.png"
            alt="FinSaathi Logo"
            width={26}
            height={26}
            className="object-contain"
          />
          <span>FinSaathi</span>
        </Link>
      </div>
      <div className="flex-1 overflow-auto px-3 py-4 space-y-6">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
            </p>
            <nav className="grid gap-0.5">
              {group.items.map((item) =>
                isInSheet ? (
                  <SheetClose asChild key={item.href}>
                    <NavLink {...item} />
                  </SheetClose>
                ) : (
                  <NavLink key={item.href} {...item} />
                )
              )}
            </nav>
          </div>
        ))}
      </div>
      <div className="border-t px-5 py-3 text-[11px] font-medium text-muted-foreground flex items-center justify-between">
        <span>INR &middot; Masked Ledger</span>
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-500" aria-hidden="true" />
      </div>
    </div>
  );
}
