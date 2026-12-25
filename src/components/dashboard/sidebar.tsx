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
  Sparkles,
} from 'lucide-react';
import { SheetClose } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import React from 'react';

const menuItems = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/accounts', label: 'Accounts & Sync', icon: Landmark },
  { href: '/transactions', label: 'Transactions', icon: ArrowRightLeft },
  { href: '/subscriptions', label: 'Subscriptions', icon: Repeat },
  { href: '/analytics', label: 'Analytics', icon: AreaChart },
  { href: '/simulator', label: 'What-If Simulator', icon: SlidersHorizontal },
  { href: '/chatbot', label: 'AI Advisor', icon: Sparkles },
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
  }) => (
    <Link
      href={href}
      className={cn(
        'flex items-center gap-3 rounded-lg px-3 py-2 text-muted-foreground transition-all hover:text-primary',
        pathname === href && 'bg-muted text-primary'
      )}
    >
      <Icon className="h-4 w-4" />
      {label}
    </Link>
  );

  return (
    <div className="flex h-full flex-col gap-2 rounded-2xl border bg-card/85 shadow-sm backdrop-blur-xl">
      <div className="flex h-16 items-center border-b px-6">
        <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
          <Image
            src="/favicon.ico"
            alt="FinSaathi Logo"
            width={24}
            height={24}
          />
          <span>FinSaathi</span>
        </Link>
      </div>
      <div className="flex-1 overflow-auto py-2">
        <nav className="grid items-start px-4 text-sm font-medium gap-1">
          {menuItems.map((item) =>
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
    </div>
  );
}
