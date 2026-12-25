'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Space_Grotesk, JetBrains_Mono } from 'next/font/google';
import { motion } from 'framer-motion';
import {
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  Lock,
  Plus,
  Repeat,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  CashflowForecastChart,
  formatINR,
  type ForecastPoint,
} from '@/components/analytics/cashflow-forecast-chart';

const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-space-grotesk',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
});

const BUFFER_THRESHOLD = 15000;
const STARTING_BALANCE = 149148;

function formatShortINR(v: number): string {
  const num = Number(v);
  if (!Number.isFinite(num)) return '₹0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${Math.round(abs / 1000)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

interface DemoPoint {
  label: string;
  normal: number;
  after: number;
  isSafe: boolean;
}

function useSmoothDemoPoints(target: DemoPoint[]): DemoPoint[] {
  const [displayed, setDisplayed] = useState<DemoPoint[]>(target);
  const currentRef = useRef<DemoPoint[]>(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const start =
      currentRef.current.length === target.length
        ? currentRef.current
        : target;
    const startTime = performance.now();
    const duration = 220;

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = target.map((goal, idx) => {
        const from = start[idx] ?? goal;
        return {
          ...goal,
          normal: Math.round(from.normal + (goal.normal - from.normal) * eased),
          after: Math.round(from.after + (goal.after - from.after) * eased),
        };
      });
      currentRef.current = next;
      setDisplayed(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [target]);

  return displayed;
}

function buildDemoForecast(extraEmi = 0, oneTimeTrip = 0): ForecastPoint[] {
  const start = new Date();
  let balP50 = STARTING_BALANCE;
  let balP10 = STARTING_BALANCE;
  let balP90 = STARTING_BALANCE;
  const points: ForecastPoint[] = [];

  for (let d = 1; d <= 60; d++) {
    const dt = new Date(start);
    dt.setDate(start.getDate() + d);
    const day = dt.getDate();

    const inflow = day === 1 ? 85000 : 0;
    const schedOut =
      (day === 2 ? 22000 : 0) +
      (day === 5 ? 15200 : 0) +
      (day === 10 ? 10000 : 0) +
      (day === 14 ? 999 : 0) +
      (day === 18 ? 649 : 0) +
      (day === 21 ? 119 : 0);
    const shockOut = (day === 5 ? extraEmi : 0) + (d === 15 ? oneTimeTrip : 0);

    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const v50 = isWeekend ? 1450 : 980;
    const scale = Math.sqrt(1 + 0.015 * d);

    balP50 += inflow - schedOut - shockOut - v50;
    balP10 += inflow - schedOut - shockOut - (v50 + 380 * scale);
    balP90 += inflow - schedOut - shockOut - Math.max(0, v50 - 320 * scale);

    points.push({
      date: dt.toISOString().slice(0, 10),
      p10: Math.round(balP10),
      p50: Math.round(balP50),
      p90: Math.round(balP90),
      band: [Math.round(balP10), Math.round(balP90)],
    });
  }
  return points;
}

const FEATURES = [
  {
    icon: SlidersHorizontal,
    title: 'What-If Simulator',
    description:
      'Type exact rupee amounts or glide a slider to test a new EMI, trip, or income change before committing.',
    href: '/simulator',
  },
  {
    icon: TrendingUp,
    title: '60-Day Balance Forecast',
    description:
      'See Today, In 1 Month, and In 2 Months at a glance, or expand into the day-by-day line view.',
    href: '/analytics',
  },
  {
    icon: Plus,
    title: 'Quick Add Expense',
    description:
      'Record a spend or income from inside the dashboard and watch balances and totals update right away.',
    href: '/dashboard',
  },
  {
    icon: Bot,
    title: 'Gemini AI Advisor',
    description:
      'Ask affordability questions by text or voice, backed by deterministic Python calculations.',
    href: '/chatbot',
  },
  {
    icon: ShieldCheck,
    title: 'Health Score (0–100)',
    description:
      'Four weighted pillars — savings rate, emergency runway, EMI load, and fixed ratio.',
    href: '/dashboard',
  },
  {
    icon: Activity,
    title: 'Drift & Anomaly Alerts',
    description:
      'Flags sustained category increases like Food & Dining alongside unusual one-off transactions.',
    href: '/analytics',
  },
  {
    icon: Repeat,
    title: 'Recurring Bills',
    description:
      'Spots rent, EMIs, SIPs, broadband, and subscriptions so upcoming dues stay built into your plan.',
    href: '/subscriptions',
  },
  {
    icon: Upload,
    title: 'Multi-Channel Sync',
    description:
      'ReBIT AA sandbox, Gmail bank alerts, SMS webhooks, and balance-verified PDF statements.',
    href: '/accounts',
  },
];

const HEALTH_PILLARS = [
  { label: 'Savings Rate (30%)', value: '36.5%', score: 100 },
  { label: 'Emergency Runway (30%)', value: '4.19 mo', score: 70 },
  { label: 'EMI / Debt Load (25%)', value: '17.9%', score: 80 },
  { label: 'Fixed Ratio (15%)', value: '37.6%', score: 100 },
];

const COMPARISON = [
  [
    'Realizing you are short on rent a few days before it is due',
    'See balance dips weeks ahead against a clear ₹15,000 minimum',
  ],
  [
    'Cluttered charts filled with forecasting jargon',
    'Clean 3-point line view with exact ₹ labels and a 5-step guide',
  ],
  [
    'Missing sub-₹500 UPI payments after the Jan 2027 SMS change',
    'Gmail alert sync, ReBIT AA, SMS webhook, and verified PDF import',
  ],
  [
    'Sharing raw bank numbers and UPI IDs with AI prompts',
    'Automatic masking of accounts, VPAs, UTR refs, and phone numbers',
  ],
];

const subtleReveal = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0 },
};

const PREVIEW_TABS = [
  { value: 'simulator', label: 'What-If' },
  { value: 'forecast', label: 'Daily line' },
  { value: 'health', label: 'Health score' },
  { value: 'advisor', label: 'AI advisor' },
] as const;

const AUTO_SWITCH_MS = 4500;

export default function LandingPage() {
  const [demoEmi, setDemoEmi] = useState(25000);
  const [demoTrip, setDemoTrip] = useState(60000);
  const [activeTab, setActiveTab] = useState<string>('simulator');
  const [isHovered, setIsHovered] = useState(false);

  useEffect(() => {
    if (isHovered) return;
    const timer = setInterval(() => {
      setActiveTab((current) => {
        const idx = PREVIEW_TABS.findIndex((t) => t.value === current);
        return PREVIEW_TABS[(idx + 1) % PREVIEW_TABS.length].value;
      });
    }, AUTO_SWITCH_MS);
    return () => clearInterval(timer);
  }, [isHovered]);

  const baselineSeries = useMemo(() => buildDemoForecast(0, 0), []);
  const simulatedSeries = useMemo(
    () => buildDemoForecast(demoEmi, demoTrip),
    [demoEmi, demoTrip]
  );

  const hasDemoChange = demoEmi > 0 || demoTrip > 0;
  const baselineDay30 = baselineSeries[29]?.p50 ?? STARTING_BALANCE;
  const simulatedDay30 = simulatedSeries[29]?.p50 ?? STARTING_BALANCE;
  const baselineDay60 = baselineSeries[baselineSeries.length - 1].p50;
  const simulatedDay60 = simulatedSeries[simulatedSeries.length - 1].p50;
  const demoDelta = simulatedDay60 - baselineDay60;

  const targetPoints: DemoPoint[] = useMemo(
    () => [
      {
        label: 'Today',
        normal: STARTING_BALANCE,
        after: STARTING_BALANCE,
        isSafe: true,
      },
      {
        label: 'In 1 Month',
        normal: Math.round(baselineDay30),
        after: Math.round(simulatedDay30),
        isSafe: simulatedDay30 >= BUFFER_THRESHOLD,
      },
      {
        label: 'In 2 Months',
        normal: Math.round(baselineDay60),
        after: Math.round(simulatedDay60),
        isSafe: simulatedDay60 >= BUFFER_THRESHOLD,
      },
    ],
    [baselineDay30, simulatedDay30, baselineDay60, simulatedDay60]
  );

  const smoothPoints = useSmoothDemoPoints(targetPoints);
  const afterSafe = targetPoints.every((p) => p.isSafe);
  const afterColor = afterSafe ? '#10b981' : '#ef4444';

  const demoDomain: [number, number] = useMemo(() => {
    const all = targetPoints.flatMap((p) => [
      p.normal,
      p.after,
      BUFFER_THRESHOLD,
    ]);
    const minV = Math.min(0, ...all);
    const maxV = Math.max(200000, ...all);
    return [
      minV < 0 ? Math.floor(minV / 50000) * 50000 : 0,
      Math.ceil(maxV / 50000) * 50000,
    ];
  }, [targetPoints]);

  return (
    <div
      className={`${spaceGrotesk.className} ${jetbrainsMono.variable} flex min-h-screen w-full flex-col bg-transparent text-foreground`}
    >
      {/* Floating pill navbar */}
      <header className="sticky top-0 z-40 w-full px-4 pt-4">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between rounded-full border border-border/70 bg-card/80 px-3 pl-4 shadow-lg shadow-black/20 backdrop-blur-xl">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-bold tracking-tight"
          >
            <Image
              src="/favicon.ico"
              alt="FinSaathi Logo"
              width={20}
              height={20}
              className="rounded-sm"
            />
            <span>FinSaathi</span>
          </Link>

          <nav className="hidden items-center gap-1 rounded-full border border-border/50 bg-muted/40 p-1 text-xs font-medium text-muted-foreground md:flex">
            <a
              href="#preview"
              className="rounded-full px-3.5 py-1.5 transition-colors hover:bg-background hover:text-foreground"
            >
              Preview
            </a>
            <a
              href="#features"
              className="rounded-full px-3.5 py-1.5 transition-colors hover:bg-background hover:text-foreground"
            >
              Features
            </a>
            <a
              href="#privacy"
              className="rounded-full px-3.5 py-1.5 transition-colors hover:bg-background hover:text-foreground"
            >
              Privacy
            </a>
          </nav>

          <div className="flex items-center gap-1.5">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="hidden h-8 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground sm:inline-flex"
            >
              <Link href="/chatbot">Advisor</Link>
            </Button>
            <Button
              asChild
              size="sm"
              className="h-9 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:bg-foreground/90"
            >
              <Link href="/dashboard">
                Open app <ArrowRight className="ml-1.5 size-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Split editorial hero with live mini snapshot + subtle animated backdrop */}
      <section className="relative overflow-hidden px-4 pb-16 pt-14 md:pb-24 md:pt-20">
        {/* Subtle masked grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-20 bg-[linear-gradient(to_right,rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_75%_65%_at_40%_35%,#000_35%,transparent_100%)]"
        />
        {/* Slow breathing ambient spotlights */}
        <motion.div
          aria-hidden="true"
          animate={{ scale: [1, 1.1, 1], opacity: [0.1, 0.16, 0.1] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute left-1/3 top-4 -z-10 h-[360px] w-[620px] -translate-x-1/2 rounded-full bg-[#E5C963] blur-[120px]"
        />
        <motion.div
          aria-hidden="true"
          animate={{ scale: [1, 1.12, 1], opacity: [0.06, 0.12, 0.06] }}
          transition={{
            duration: 10,
            repeat: Infinity,
            ease: 'easeInOut',
            delay: 1.5,
          }}
          className="pointer-events-none absolute right-[10%] top-20 -z-10 h-[260px] w-[320px] rounded-full bg-emerald-500 blur-[110px]"
        />

        <div className="container relative mx-auto grid max-w-5xl items-center gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left column: sharp editorial headline + CTAs */}
          <div className="lg:col-span-7">
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="mb-6 inline-flex items-center gap-2 font-mono text-xs text-muted-foreground"
            >
              <span className="h-[1px] w-6 bg-border" />
              India · Ready for Jan 2027 UPI SMS change
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.05, ease: 'easeOut' }}
              className="text-4xl font-bold leading-[1.04] tracking-[-0.035em] sm:text-5xl md:text-[60px]"
            >
              <span className="block">See where your money</span>
              <span className="block">is heading.</span>
              <span className="mt-2.5 block text-3xl font-medium tracking-[-0.025em] text-muted-foreground sm:text-4xl md:text-[44px]">
                Before you{' '}
                <span className="relative inline-block align-baseline">
                  <motion.span
                    aria-hidden="true"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{
                      duration: 0.45,
                      delay: 0.35,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className="absolute inset-x-0 bottom-[2px] top-[3px] origin-left rounded-md bg-[#E5C963]"
                  />
                  <span className="relative z-10 inline-block px-2.5 font-bold text-[#111110]">
                    spend.
                  </span>
                </span>
              </span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.14, ease: 'easeOut' }}
              className="mt-6 max-w-lg text-base leading-relaxed text-muted-foreground"
            >
              Track expenses in seconds, test a new EMI or trip in exact rupees,
              and ask questions without exposing your bank details to AI.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.22, ease: 'easeOut' }}
              className="mt-8 flex flex-wrap items-center gap-3"
            >
              <Button
                asChild
                size="lg"
                className="h-11 rounded-full bg-foreground px-6 font-semibold text-background hover:bg-foreground/90"
              >
                <Link href="/login">
                  Log in <ArrowRight className="ml-2 size-4" />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="h-11 rounded-full px-6"
              >
                <a href="#preview">Try simulator</a>
              </Button>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4, delay: 0.35 }}
              className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/50 pt-5 text-xs text-muted-foreground"
            >
              <span>60-day clarity</span>
              <span className="text-border">·</span>
              <span>Exact ₹ inputs</span>
              <span className="text-border">·</span>
              <span>PII scrubbed before AI</span>
            </motion.div>
          </div>

          {/* Right column: clean, real miniature app snapshot */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-5"
          >
            <div className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-2xl shadow-black/30">
              <div className="flex items-center justify-between border-b border-border/60 px-5 py-3 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  Balance snapshot
                </span>
                <span className="font-mono">Next 60 days</span>
              </div>

              <div className="space-y-5 p-5">
                <div>
                  <p className="text-xs text-muted-foreground">
                    Expected balance
                  </p>
                  <div className="mt-1 flex items-baseline gap-2.5">
                    <span className="text-3xl font-bold tracking-tight tabular-nums">
                      ₹1,49,148
                    </span>
                    <span className="text-xs font-medium text-emerald-500 tabular-nums">
                      +₹31,025 / mo
                    </span>
                  </div>
                </div>

                {/* Minimal inline SVG sparkline (blue usual + green safe path vs amber min) */}
                <div className="rounded-xl border border-border/60 bg-background/60 p-3">
                  <svg
                    viewBox="0 0 260 84"
                    className="h-20 w-full overflow-visible"
                    aria-hidden="true"
                  >
                    <line
                      x1="0"
                      y1="68"
                      x2="260"
                      y2="68"
                      stroke="#f59e0b"
                      strokeWidth="1.5"
                      strokeDasharray="4 4"
                    />
                    <path
                      d="M 8 24 C 70 22, 150 20, 252 16"
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 8 24 C 70 36, 150 48, 252 52"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                    <circle cx="8" cy="24" r="3.5" fill="#3b82f6" />
                    <circle cx="252" cy="16" r="3.5" fill="#3b82f6" />
                    <circle cx="252" cy="52" r="3.5" fill="#10b981" />
                    <text
                      x="252"
                      y="79"
                      textAnchor="end"
                      fill="#f59e0b"
                      fontSize="9"
                      fontWeight="600"
                    >
                      Min ₹15k
                    </text>
                  </svg>
                </div>

                <div className="divide-y divide-border/50 text-sm">
                  <div className="flex items-center justify-between py-2">
                    <span className="text-muted-foreground">Monthly salary</span>
                    <span className="font-medium tabular-nums text-emerald-500">
                      +₹85,000
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-muted-foreground">
                      Rent, EMIs &amp; bills
                    </span>
                    <span className="font-medium tabular-nums">−₹48,967</span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-muted-foreground">Health score</span>
                    <span className="font-semibold tabular-nums">
                      86.0 / 100
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white">
                <ShieldCheck className="size-3.5 shrink-0" />
                Safe above ₹15,000 minimum
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Interactive Product Preview */}
      <motion.section
        id="preview"
        variants={subtleReveal}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.12 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="border-t border-border/60 px-4 py-16 md:py-24"
      >
        <div className="container mx-auto max-w-5xl">
          <div className="mb-8 flex flex-col justify-between gap-2 md:flex-row md:items-end">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Try it with real numbers
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                No login needed. Type an exact rupee value or drag a slider.
              </p>
            </div>
          </div>

          <div
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
          >
            <Tabs
              value={activeTab}
              onValueChange={(val) => setActiveTab(val)}
              className="w-full"
            >
              <TabsList className="mb-6 grid w-full grid-cols-2 sm:inline-flex sm:w-auto">
                {PREVIEW_TABS.map((tab) => {
                  const isActive = activeTab === tab.value;
                  return (
                    <TabsTrigger
                      key={tab.value}
                      value={tab.value}
                      className="relative data-[state=active]:bg-transparent data-[state=active]:shadow-none"
                    >
                      {isActive && (
                        <motion.span
                          layoutId="previewActiveTab"
                          transition={{
                            type: 'spring',
                            stiffness: 340,
                            damping: 32,
                          }}
                          className="absolute inset-0 rounded-sm bg-background shadow-sm"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>

              <div className="relative">
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                >
                  {/* Tab 1: Calm 3-point What-If Demo */}
                  {activeTab === 'simulator' && (
                    <TabsContent value="simulator" forceMount className="mt-0">
                      <div className="overflow-hidden rounded-xl border border-border/80 bg-card">
                        {/* Crisp solid status strip */}
                        <div
                          role={afterSafe ? 'status' : 'alert'}
                          className={`flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white ${afterSafe ? 'bg-emerald-600' : 'bg-red-600'
                            }`}
                        >
                          {afterSafe ? (
                            <ShieldCheck className="size-4 shrink-0" />
                          ) : (
                            <AlertTriangle className="size-4 shrink-0" />
                          )}
                          <span>
                            {afterSafe
                              ? `Safe — balance stays above ${formatINR(
                                BUFFER_THRESHOLD
                              )} over the next 2 months.`
                              : `Tight — balance drops below your ${formatINR(
                                BUFFER_THRESHOLD
                              )} minimum.`}
                          </span>
                        </div>

                        <div className="grid gap-8 p-6 lg:grid-cols-12">
                          <div className="space-y-6 lg:col-span-4">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 text-sm">
                                <Label htmlFor="landing-emi">New monthly EMI</Label>
                                <div className="relative w-28">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                                    ₹
                                  </span>
                                  <Input
                                    id="landing-emi"
                                    type="number"
                                    min={0}
                                    step={500}
                                    value={demoEmi === 0 ? '' : demoEmi}
                                    placeholder="0"
                                    onChange={(e) => {
                                      const num = Number(e.target.value);
                                      setDemoEmi(
                                        e.target.value === ''
                                          ? 0
                                          : Number.isFinite(num)
                                            ? Math.max(0, Math.round(num))
                                            : 0
                                      );
                                    }}
                                    className="h-8 pl-6 pr-2 text-right text-sm font-medium tabular-nums"
                                  />
                                </div>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={50000}
                                step={1000}
                                value={Math.min(50000, demoEmi)}
                                onChange={(e) => setDemoEmi(Number(e.target.value))}
                                className="w-full accent-foreground"
                                aria-label="New monthly EMI slider"
                              />
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between gap-2 text-sm">
                                <Label htmlFor="landing-trip">One-time trip</Label>
                                <div className="relative w-28">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                                    ₹
                                  </span>
                                  <Input
                                    id="landing-trip"
                                    type="number"
                                    min={0}
                                    step={1000}
                                    value={demoTrip === 0 ? '' : demoTrip}
                                    placeholder="0"
                                    onChange={(e) => {
                                      const num = Number(e.target.value);
                                      setDemoTrip(
                                        e.target.value === ''
                                          ? 0
                                          : Number.isFinite(num)
                                            ? Math.max(0, Math.round(num))
                                            : 0
                                      );
                                    }}
                                    className="h-8 pl-6 pr-2 text-right text-sm font-medium tabular-nums"
                                  />
                                </div>
                              </div>
                              <input
                                type="range"
                                min={0}
                                max={150000}
                                step={5000}
                                value={Math.min(150000, demoTrip)}
                                onChange={(e) => setDemoTrip(Number(e.target.value))}
                                className="w-full accent-foreground"
                                aria-label="One-time trip slider"
                              />
                            </div>

                            <div className="space-y-2 border-t border-border/60 pt-4 text-sm">
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">
                                  Normal (2 months)
                                </span>
                                <span className="font-medium tabular-nums">
                                  {formatINR(baselineDay60)}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">
                                  After changes
                                </span>
                                <span className="font-semibold tabular-nums">
                                  {formatINR(simulatedDay60)}
                                </span>
                              </div>
                              <div className="flex justify-between pt-1">
                                <span className="text-muted-foreground">Difference</span>
                                <span
                                  className={`font-semibold tabular-nums ${demoDelta < 0
                                    ? 'text-red-500'
                                    : 'text-emerald-500'
                                    }`}
                                >
                                  {demoDelta > 0 ? '+' : ''}
                                  {formatINR(demoDelta)}
                                </span>
                              </div>
                            </div>

                            <Button asChild variant="outline" className="w-full">
                              <Link href="/simulator">
                                Open full simulator
                                <ArrowRight className="ml-2 size-4" />
                              </Link>
                            </Button>
                          </div>

                          <div className="lg:col-span-8">
                            <div className="h-[290px] w-full">
                              <ResponsiveContainer width="100%" height="100%">
                                <LineChart
                                  data={smoothPoints}
                                  margin={{ top: 28, right: 28, left: 10, bottom: 10 }}
                                >
                                  <CartesianGrid
                                    strokeDasharray="3 3"
                                    vertical={false}
                                    opacity={0.18}
                                  />
                                  <XAxis
                                    dataKey="label"
                                    padding={{ left: 26, right: 26 }}
                                    tick={{ fontSize: 13, fontWeight: 500 }}
                                    axisLine={false}
                                    tickLine={false}
                                  />
                                  <YAxis
                                    domain={demoDomain}
                                    tickFormatter={formatShortINR}
                                    width={56}
                                    tick={{ fontSize: 12 }}
                                    axisLine={false}
                                    tickLine={false}
                                  />
                                  <RechartsTooltip
                                    formatter={(val: number, name: string) => [
                                      formatINR(val),
                                      name,
                                    ]}
                                  />
                                  <ReferenceLine
                                    y={0}
                                    stroke="#64748b"
                                    strokeOpacity={0.45}
                                  />
                                  <ReferenceLine
                                    y={BUFFER_THRESHOLD}
                                    stroke="#f59e0b"
                                    strokeWidth={1.5}
                                    strokeDasharray="5 4"
                                    label={{
                                      value: `Min ${formatShortINR(BUFFER_THRESHOLD)}`,
                                      position: 'insideTopRight',
                                      fill: '#f59e0b',
                                      fontSize: 11,
                                    }}
                                  />
                                  <Line
                                    type="monotone"
                                    dataKey="normal"
                                    name="Normal"
                                    stroke="#3b82f6"
                                    strokeWidth={3}
                                    dot={{
                                      r: 5,
                                      fill: '#3b82f6',
                                      stroke: '#ffffff',
                                      strokeWidth: 2,
                                    }}
                                    isAnimationActive={false}
                                  >
                                    <LabelList
                                      dataKey="normal"
                                      position="top"
                                      offset={12}
                                      formatter={(v: number) => formatShortINR(v)}
                                      className="fill-blue-600 text-[12px] font-semibold dark:fill-blue-400"
                                    />
                                  </Line>
                                  {hasDemoChange && (
                                    <Line
                                      type="monotone"
                                      dataKey="after"
                                      name="After changes"
                                      stroke={afterColor}
                                      strokeWidth={3}
                                      dot={{
                                        r: 5,
                                        fill: afterColor,
                                        stroke: '#ffffff',
                                        strokeWidth: 2,
                                      }}
                                      isAnimationActive={false}
                                    >
                                      <LabelList
                                        dataKey="after"
                                        content={({ x, y, value, index }) => {
                                          if (index === 0 || value == null) return null;
                                          return (
                                            <text
                                              x={Number(x)}
                                              y={Number(y) + 20}
                                              textAnchor="middle"
                                              className={`text-[12px] font-semibold ${afterSafe
                                                ? 'fill-emerald-600 dark:fill-emerald-400'
                                                : 'fill-red-600 dark:fill-red-400'
                                                }`}
                                            >
                                              {formatShortINR(Number(value))}
                                            </text>
                                          );
                                        }}
                                      />
                                    </Line>
                                  )}
                                </LineChart>
                              </ResponsiveContainer>
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-5 pt-1 text-xs text-muted-foreground">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="h-0.5 w-3.5 rounded bg-blue-500" />
                                Normal
                              </span>
                              {hasDemoChange && (
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className={`h-0.5 w-3.5 rounded ${afterSafe ? 'bg-emerald-500' : 'bg-red-500'
                                      }`}
                                  />
                                  After changes
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1.5">
                                <span className="h-0.5 w-3.5 border-t border-dashed border-amber-500" />
                                Minimum (₹15,000)
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </TabsContent>
                  )}

                  {/* Tab 2: Detailed 60-Day Line */}
                  {activeTab === 'forecast' && (
                    <TabsContent value="forecast" forceMount className="mt-0">
                      <div className="rounded-xl border border-border/80 bg-card p-6">
                        <p className="mb-1 text-lg font-semibold">
                          60-day daily balance line
                        </p>
                        <p className="mb-5 text-sm text-muted-foreground">
                          Toggle between 30 and 60 days, or turn on the low–high range
                          band.
                        </p>
                        <CashflowForecastChart
                          data={baselineSeries}
                          bufferThreshold={BUFFER_THRESHOLD}
                          heightClassName="h-[320px]"
                        />
                      </div>
                    </TabsContent>
                  )}

                  {/* Tab 3: Health Score */}
                  {activeTab === 'health' && (
                    <TabsContent value="health" forceMount className="mt-0">
                      <div className="grid gap-8 rounded-xl border border-border/80 bg-card p-6 md:grid-cols-12 md:items-center">
                        <div className="flex flex-col items-center justify-center md:col-span-4">
                          <div className="relative flex size-36 items-center justify-center">
                            <svg className="size-full -rotate-90" viewBox="0 0 128 128">
                              <circle
                                cx="64"
                                cy="64"
                                r={54}
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="10"
                                className="text-muted/40"
                              />
                              <circle
                                cx="64"
                                cy="64"
                                r={54}
                                fill="none"
                                stroke="#10b981"
                                strokeWidth="10"
                                strokeLinecap="round"
                                strokeDasharray={2 * Math.PI * 54}
                                strokeDashoffset={2 * Math.PI * 54 * (1 - 0.86)}
                              />
                            </svg>
                            <div className="absolute flex flex-col items-center">
                              <span className="text-3xl font-bold tabular-nums">
                                86.0
                              </span>
                              <span className="text-xs text-muted-foreground">
                                Healthy
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2 md:col-span-8">
                          {HEALTH_PILLARS.map((pillar) => (
                            <div key={pillar.label} className="space-y-2">
                              <div className="flex items-center justify-between text-sm">
                                <span className="text-muted-foreground">
                                  {pillar.label}
                                </span>
                                <span className="font-semibold tabular-nums">
                                  {pillar.value}
                                </span>
                              </div>
                              <Progress value={pillar.score} className="h-2" />
                            </div>
                          ))}
                        </div>
                      </div>
                    </TabsContent>
                  )}

                  {/* Tab 4: Clean AI Advisor */}
                  {activeTab === 'advisor' && (
                    <TabsContent value="advisor" forceMount className="mt-0">
                      <div className="space-y-4 rounded-xl border border-border/80 bg-card p-6">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-4">
                          <div>
                            <p className="text-lg font-semibold">FinSaathi AI Advisor</p>
                            <p className="text-sm text-muted-foreground">
                              Gemini 3.8 Flash paired with deterministic Python tools.
                            </p>
                          </div>
                          <Button asChild variant="outline" size="sm">
                            <Link href="/chatbot">
                              Open advisor <ArrowRight className="ml-1.5 size-4" />
                            </Link>
                          </Button>
                        </div>
                        <div className="flex justify-end">
                          <div className="max-w-md rounded-lg bg-foreground px-4 py-2.5 text-sm text-background">
                            Can I afford a ₹25,000 car EMI and a ₹60,000 trip next month
                            without dipping under ₹15,000?
                          </div>
                        </div>
                        <div className="flex items-start gap-3">
                          <div className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-muted">
                            <Bot className="size-3.5 text-muted-foreground" />
                          </div>
                          <div className="max-w-xl rounded-lg bg-muted/60 px-4 py-2.5 text-sm leading-relaxed">
                            Yes, with a tight margin. Adding a ₹25,000/mo EMI and a
                            ₹60,000 trip lowers your expected 60-day balance by{' '}
                            <strong>₹1,10,000</strong> (from ₹1,57,766 to ₹47,766).
                            Watching your Food &amp; Dining spike (+71.7%) keeps your
                            buffer comfortable.
                          </div>
                        </div>
                      </div>
                    </TabsContent>
                  )}
                </motion.div>
              </div>
            </Tabs>
          </div>
        </div>
      </motion.section>

      {/* Clean Hairline Feature Grid (no loud boxes or glow) */}
      <motion.section
        id="features"
        variants={subtleReveal}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.1 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="border-t border-border/60 px-4 py-16 md:py-24"
      >
        <div className="container mx-auto max-w-5xl">
          <div className="mb-10 max-w-xl">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Built around what you actually check
            </h2>
            <p className="mt-2 text-sm text-muted-foreground md:text-base">
              No stock tickers, no clutter, no bloated menus — just the tools
              that answer if your money is on track.
            </p>
          </div>

          <div className="grid gap-x-8 gap-y-8 border-t border-border/60 pt-8 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <Link
                  key={feature.title}
                  href={feature.href}
                  className="group block space-y-2"
                >
                  <Icon className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
                  <h3 className="text-sm font-semibold tracking-tight transition-colors group-hover:underline">
                    {feature.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {feature.description}
                  </p>
                </Link>
              );
            })}
          </div>
        </div>
      </motion.section>

      {/* Clean Side-by-Side Comparison */}
      <motion.section
        variants={subtleReveal}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.15 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="border-t border-border/60 px-4 py-16 md:py-24"
      >
        <div className="container mx-auto max-w-5xl">
          <h2 className="mb-8 text-2xl font-semibold tracking-tight sm:text-3xl">
            What changes with FinSaathi
          </h2>
          <div className="divide-y divide-border/60 border-y border-border/60">
            {COMPARISON.map(([before, after]) => (
              <div
                key={before}
                className="grid gap-3 py-4 text-sm md:grid-cols-2 md:gap-8"
              >
                <p className="text-muted-foreground">{before}</p>
                <p className="flex items-start gap-2 font-medium">
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                  {after}
                </p>
              </div>
            ))}
          </div>
        </div>
      </motion.section>

      {/* Privacy & PII Scrubbing */}
      <motion.section
        id="privacy"
        variants={subtleReveal}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.15 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="border-t border-border/60 px-4 py-16 md:py-24"
      >
        <div className="container mx-auto grid max-w-5xl gap-10 md:grid-cols-2 md:items-center">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Lock className="size-3.5" />
              Privacy by default
            </div>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Your bank details stay masked before AI ever sees them
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground md:text-base">
              Account numbers, card digits, UPI VPAs, UTR references, and mobile
              numbers are scrubbed deterministically on the server. Each user’s
              rows are isolated with PostgreSQL Row Level Security.
            </p>
          </div>
          <div className="space-y-3 rounded-xl border border-border/80 bg-card p-5 font-mono text-xs">
            <div>
              <p className="mb-1 font-sans text-[11px] font-medium text-muted-foreground">
                Incoming bank SMS
              </p>
              <p className="rounded-md bg-muted/60 px-3 py-2 text-muted-foreground">
                Rs. 450 debited from A/c XX4821 to swiggy@icici Ref 432198765432.
                Call 9876543210.
              </p>
            </div>
            <div>
              <p className="mb-1 font-sans text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                Sent after scrubbing
              </p>
              <p className="rounded-md border border-emerald-600/40 bg-card px-3 py-2">
                Rs. 450 debited from A/c [MASKED_ACC] to swiggy@[MASKED_VPA]
                Ref[MASKED_REF]. Call [MASKED_PHONE].
              </p>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Simple Footer */}
      <footer className="border-t border-border/60 px-4 py-8">
        <div className="container mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-xs text-muted-foreground sm:flex-row">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <Image
              src="/favicon.ico"
              alt="FinSaathi Logo"
              width={16}
              height={16}
            />
            <span>FinSaathi</span>
          </div>
          <p>Made by Team NEURALNEXUS</p>
          <p>&copy; {new Date().getFullYear()} FinSaathi</p>
        </div>
      </footer>
    </div>
  );
}
