'use client';

import { useMemo, useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ForecastPoint {
  date: string;
  p10: number;
  p50: number;
  p90: number;
  band: [number, number];
  sim_p50?: number;
}

export const formatINR = (v: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(v) ? v : 0);

function formatCompactINR(v: number) {
  const num = Number(v);
  if (!Number.isFinite(num)) return '₹0';
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${Math.round(abs / 1000)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function formatReadableDate(dateStr: string, includeYear = false) {
  const dt = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-IN', {
    weekday: includeYear ? 'short' : undefined,
    day: 'numeric',
    month: 'short',
  });
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ForecastPoint }>;
  bufferThreshold: number;
  hasSimulation?: boolean;
}

function FriendlyTooltip({
  active,
  payload,
  bufferThreshold,
  hasSimulation,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  const activeBalance =
    hasSimulation && typeof point.sim_p50 === 'number'
      ? point.sim_p50
      : point.p50;
  const isSafe = activeBalance >= bufferThreshold;
  const delta =
    hasSimulation && typeof point.sim_p50 === 'number'
      ? point.sim_p50 - point.p50
      : 0;

  return (
    <div className="min-w-[220px] rounded-xl border bg-popover/95 p-3.5 text-popover-foreground shadow-lg backdrop-blur">
      <div className="mb-2 flex items-center justify-between gap-3 border-b pb-2">
        <span className="text-xs font-semibold text-muted-foreground">
          {formatReadableDate(point.date, true)}
        </span>
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
            isSafe
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/15 text-red-700 dark:text-red-300'
          )}
        >
          {isSafe ? (
            <CheckCircle2 className="size-3" />
          ) : (
            <AlertTriangle className="size-3" />
          )}
          {isSafe ? 'Safe' : 'Below minimum'}
        </span>
      </div>

      <div className="space-y-1.5 text-sm">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2.5 rounded-full bg-blue-600" />
            Expected balance
          </span>
          <span className="font-bold tabular-nums">{formatINR(point.p50)}</span>
        </div>

        {hasSimulation && typeof point.sim_p50 === 'number' && (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="h-0.5 w-2.5 rounded bg-red-500" />
              With your changes
            </span>
            <div className="text-right">
              <span className="font-bold tabular-nums text-red-600 dark:text-red-400">
                {formatINR(point.sim_p50)}
              </span>
              {delta !== 0 && (
                <div
                  className={cn(
                    'text-[11px] font-medium tabular-nums',
                    delta < 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  )}
                >
                  {delta > 0 ? '+' : ''}
                  {formatINR(delta)}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="mt-1 flex items-center justify-between gap-4 border-t pt-1.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-sky-400/50" />
            Possible range
          </span>
          <span className="font-medium tabular-nums">
            {formatINR(point.p10)} – {formatINR(point.p90)}
          </span>
        </div>
      </div>
    </div>
  );
}

interface CashflowForecastChartProps {
  data: ForecastPoint[];
  bufferThreshold: number;
  hasSimulation?: boolean;
  heightClassName?: string;
  showControls?: boolean;
}

export function CashflowForecastChart({
  data,
  bufferThreshold,
  hasSimulation,
  heightClassName = 'h-[320px]',
  showControls = true,
}: CashflowForecastChartProps) {
  const [rangeDays, setRangeDays] = useState<30 | 60>(60);
  const [showRangeBand, setShowRangeBand] = useState(false);

  const visibleData = useMemo(() => {
    if (!data || data.length === 0) return [];
    return rangeDays === 30 ? data.slice(0, 30) : data;
  }, [data, rangeDays]);

  const summary = useMemo(() => {
    if (visibleData.length === 0) return null;
    const end = visibleData[visibleData.length - 1];
    const finalBalance =
      hasSimulation && typeof end.sim_p50 === 'number' ? end.sim_p50 : end.p50;
    const isSafe = finalBalance >= bufferThreshold;
    const firstDip = visibleData.find((pt) => {
      const val =
        hasSimulation && typeof pt.sim_p50 === 'number' ? pt.sim_p50 : pt.p50;
      return val < bufferThreshold;
    });
    return { end, finalBalance, isSafe, firstDip };
  }, [visibleData, hasSimulation, bufferThreshold]);

  if (!data || data.length === 0) {
    return (
      <div
        className={`${heightClassName} flex w-full items-center justify-center rounded-xl border border-dashed text-sm text-muted-foreground`}
      >
        No balance projection yet. Add a few transactions to see where your
        money is heading.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Friendly headline takeaway */}
      {summary && (
        <div
          role={summary.isSafe ? 'status' : 'alert'}
          className={cn(
            'flex flex-col gap-2 rounded-xl border px-4 py-3 text-sm text-white shadow-sm sm:flex-row sm:items-center sm:justify-between',
            summary.isSafe
              ? 'border-emerald-700 bg-emerald-600'
              : 'border-red-700 bg-red-600'
          )}
        >
          <div className="flex items-start gap-2.5 sm:items-center">
            {summary.isSafe ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-white sm:mt-0" />
            ) : (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-white sm:mt-0" />
            )}
            <p>
              In <strong>{visibleData.length} days</strong> (
              {formatReadableDate(summary.end.date)}), you&apos;re projected to
              have{' '}
              <strong className="tabular-nums">
                {formatINR(summary.finalBalance)}
              </strong>
              {summary.firstDip ? (
                <>
                  {' '}
                  — dips below your{' '}
                  <strong>{formatINR(bufferThreshold)}</strong> safety minimum
                  around{' '}
                  <strong>{formatReadableDate(summary.firstDip.date)}</strong>.
                </>
              ) : (
                <>
                  {' '}
                  — comfortably above your{' '}
                  <strong>{formatINR(bufferThreshold)}</strong> safety minimum.
                </>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Simple controls + plain-English legend */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
            <span className="size-2.5 rounded-full bg-blue-600" />
            Usual balance
          </span>
          {hasSimulation && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/5 px-2.5 py-1 text-red-700 dark:text-red-300">
              <span className="h-0.5 w-3 border-t-2 border-dashed border-red-500" />
              With your changes
            </span>
          )}
          {showRangeBand && (
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
              <span className="size-2.5 rounded-sm bg-sky-400/50" />
              Low–High range
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/5 px-2.5 py-1 text-amber-700 dark:text-amber-300">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-amber-500" />
            Safety minimum ({formatCompactINR(bufferThreshold)})
          </span>
        </div>

        {showControls && (
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setRangeDays(30)}
                className={cn(
                  'rounded-md px-2.5 py-1 font-medium transition-colors',
                  rangeDays === 30
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                30 Days
              </button>
              <button
                type="button"
                onClick={() => setRangeDays(60)}
                className={cn(
                  'rounded-md px-2.5 py-1 font-medium transition-colors',
                  rangeDays === 60
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                60 Days
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowRangeBand((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {showRangeBand ? (
                <Eye className="size-3.5" />
              ) : (
                <EyeOff className="size-3.5" />
              )}
              Range
            </button>
          </div>
        )}
      </div>

      {/* Clean, attractive Recharts chart */}
      <div className={`${heightClassName} w-full min-w-0`}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart
            data={visibleData}
            margin={{ top: 16, right: 16, left: 4, bottom: 8 }}
          >
            <defs>
              <linearGradient id="safeRangeFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0ea5e9" stopOpacity={0.28} />
                <stop offset="100%" stopColor="#0ea5e9" stopOpacity={0.06} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              opacity={0.25}
            />
            <XAxis
              dataKey="date"
              tickFormatter={(d) => formatReadableDate(String(d))}
              minTickGap={28}
              tick={{ fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={formatCompactINR}
              width={56}
              tick={{ fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              content={
                <FriendlyTooltip
                  bufferThreshold={bufferThreshold}
                  hasSimulation={hasSimulation}
                />
              }
            />
            {showRangeBand && (
              <Area
                type="monotone"
                dataKey="band"
                name="Low–High range"
                fill="url(#safeRangeFill)"
                stroke="none"
                isAnimationActive={true}
                animationDuration={300}
                animationEasing="ease-out"
              />
            )}
            <Line
              type="monotone"
              dataKey="p50"
              name="Expected balance"
              stroke="#2563eb"
              strokeWidth={3}
              dot={false}
              activeDot={{ r: 5, strokeWidth: 2, stroke: '#ffffff' }}
              isAnimationActive={true}
              animationDuration={300}
              animationEasing="ease-out"
            />
            {hasSimulation && (
              <Line
                type="monotone"
                dataKey="sim_p50"
                name="With your changes"
                stroke="#dc2626"
                strokeWidth={2.5}
                strokeDasharray="6 4"
                dot={false}
                activeDot={{ r: 5, strokeWidth: 2, stroke: '#ffffff' }}
                isAnimationActive={true}
                animationDuration={300}
                animationEasing="ease-out"
              />
            )}
            <ReferenceLine
              y={bufferThreshold}
              stroke="#f59e0b"
              strokeWidth={1.75}
              strokeDasharray="5 4"
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        Hover or tap anywhere on the graph to see your exact balance for that
        day.
      </p>
    </div>
  );
}
