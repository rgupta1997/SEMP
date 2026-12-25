import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { GROWTH_METRIC_GROUPS, GROWTH_TARGET_STATUS_LABELS, growthMetric, type GrowthMetric, type GrowthTargetStatus } from '@semp/shared';
import { cn } from '../../components/ui';
import type { PickOption } from '../../components/PickList';

// Building blocks for the growth report: one panel look, small inline charts, deltas and status.

export const PANEL = 'min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-slate-800 dark:bg-slate-900';
export const EYEBROW = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400';
export const FIGURE = 'font-bold tabular-nums tracking-tight text-slate-900 dark:text-white';
export const TH = 'whitespace-nowrap px-3 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400';
export const TD = 'px-3 py-2.5 align-middle';

/** Series colours in fixed order, so a series keeps its colour wherever it appears. */
export const SERIES_TONE = [
  { bg: 'bg-brand-600 dark:bg-brand-400', text: 'text-brand-600 dark:text-brand-400' },
  { bg: 'bg-teal-500', text: 'text-teal-500' },
  { bg: 'bg-amber-500', text: 'text-amber-500' },
  { bg: 'bg-slate-400', text: 'text-slate-400' },
] as const;

/** A report panel: small title, a line on how it is measured, optional action and footer. */
export function Panel({ title, subtitle, action, footer, flush, className, children, qa }: {
  title: string; subtitle?: ReactNode; action?: ReactNode; footer?: ReactNode; flush?: boolean; className?: string; children: ReactNode; qa?: string;
}) {
  return (
    <section className={cn(PANEL, 'flex flex-col', className)} data-qa={qa}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
        {action}
      </header>
      <div className={cn('min-w-0 flex-1', !flush && 'p-4')}>{children}</div>
      {footer && <footer className="border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-[11.5px] text-slate-500 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-400">{footer}</footer>}
    </section>
  );
}

/** Month-on-month change with an arrow, so direction never rests on colour alone. */
export function Delta({ text, value, className }: { text: string | null; value: number | null; className?: string }) {
  if (!text) return <span className={cn('text-xs text-slate-400', className)}>-</span>;
  const Icon = !value ? ArrowRight : value > 0 ? ArrowUpRight : ArrowDownRight;
  const tone = !value ? 'text-slate-500 dark:text-slate-400' : value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
  return (
    <span className={cn('inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-semibold tabular-nums', tone, className)}>
      <Icon size={13} strokeWidth={2.5} aria-hidden />{text}
    </span>
  );
}

const STATUS_STYLE: Record<GrowthTargetStatus, string> = {
  hit: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30',
  on_pace: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/30',
  behind: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/30',
  no_data: 'bg-slate-50 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
};
export const STATUS_DOT: Record<GrowthTargetStatus, string> = { hit: 'bg-emerald-500', on_pace: 'bg-sky-500', behind: 'bg-rose-500', no_data: 'bg-slate-400' };
/** Tile top edge by target status. */
export const STATUS_EDGE: Record<GrowthTargetStatus, string> = { hit: 'border-t-emerald-500', on_pace: 'border-t-sky-500', behind: 'border-t-rose-500', no_data: 'border-t-slate-300 dark:border-t-slate-600' };

export function StatusPill({ status }: { status: GrowthTargetStatus }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', STATUS_STYLE[status])}>
      <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[status])} aria-hidden />{GROWTH_TARGET_STATUS_LABELS[status]}
    </span>
  );
}

export const CarriedTag = () => (
  <span className="inline-flex items-center whitespace-nowrap rounded px-1.5 py-px text-[10.5px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200 dark:text-amber-300 dark:ring-amber-500/30" title="Not entered for this month: the previous month's figure is shown">
    Carried
  </span>
);

/** A small line of recent months; a blank month breaks it and the last point is marked. */
export function Sparkline({ values, height = 28, area = false, className }: { values: Array<number | null>; height?: number; area?: boolean; className?: string }) {
  const points = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] != null);
  if (points.length < 2) return <div style={{ height }} className={cn('grid place-items-center text-[10px] text-slate-400', className)}>{points.length ? 'One month' : 'No data'}</div>;
  const lo = Math.min(...points.map((p) => p[1]));
  const hi = Math.max(...points.map((p) => p[1]));
  const n = values.length;
  const x = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const y = (v: number) => (hi === lo ? 50 : 92 - ((v - lo) / (hi - lo)) * 84);
  let d = '';
  values.forEach((v, i) => { if (v != null) d += `${d && values[i - 1] != null ? 'L' : 'M'}${x(i)},${y(v)} `; });
  const [lastI, lastV] = points[points.length - 1];
  const fill = area ? `${d} L${x(lastI)},100 L${x(points[0][0])},100 Z` : '';
  return (
    <div className={cn('relative text-brand-600 dark:text-brand-400', className)} style={{ height }} aria-hidden>
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
        {area && <path d={fill} fill="currentColor" fillOpacity={0.1} stroke="none" />}
        <path d={d} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current ring-2 ring-white dark:ring-slate-900" style={{ left: `${x(lastI)}%`, top: `${y(lastV)}%` }} />
    </div>
  );
}

/**
 * Bullet chart: the bar is where the metric is, the thin tick where it should be by now
 * (the pace line), the tall tick the target. A text label always sits beside it.
 */
export function BulletBar({ value, expected, target, status, className }: { value: number | null; expected: number; target: number; status: GrowthTargetStatus; className?: string }) {
  const top = Math.max(value ?? 0, expected, target) * 1.08 || 1;
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / top) * 100))}%`;
  const bar = status === 'behind' ? 'bg-rose-500' : status === 'hit' ? 'bg-emerald-500' : 'bg-brand-600 dark:bg-brand-400';
  return (
    <div className={cn('relative h-2.5 rounded-sm bg-slate-100 dark:bg-slate-800', className)} aria-hidden>
      {value != null && <span className={cn('absolute inset-y-0 left-0 rounded-sm', bar)} style={{ width: pct(value) }} />}
      <span className="absolute -inset-y-0.5 w-px bg-slate-500 dark:bg-slate-400" style={{ left: pct(expected) }} title="On pace" />
      <span className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded-full bg-slate-900 dark:bg-slate-100" style={{ left: pct(target) }} title="Target" />
    </div>
  );
}

/** Trigger look for dropdowns on this page: compact, matching the report's controls. */
export const PICK_COMPACT = '!h-8 !rounded-lg text-xs';

/** Every metric as dropdown options, under its scorecard group, with an optional hint (such as its value). */
export function metricOptions(hint?: (m: GrowthMetric) => string | undefined): PickOption[] {
  return GROWTH_METRIC_GROUPS.flatMap((g) => g.keys.map((k) => {
    const m = growthMetric(k)!;
    return { value: k, label: m.label, group: g.title, hint: hint?.(m) };
  }));
}

export const Dot = ({ className }: { className: string }) => <span className={cn('h-2 w-2 rounded-full', className)} />;
