import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  GROWTH_COUNTING_RULES, GROWTH_METRICS, GROWTH_NORTH_STAR, GROWTH_TARGET_STATUS_LABELS, growthFunnel, growthMetric,
  growthMetricChange, growthMetricCounts, growthMetricValue, growthSegments, growthTargetPace,
  type GrowthMetric, type GrowthPace, type GrowthResolvedMonth, type GrowthTarget, type GrowthTargetStatus,
} from '@semp/shared';
import { cn } from '../../components/ui';
import { fmtChange, fmtMetric, monthLabel } from './format';
import { BulletBar, CarriedTag, Delta, EYEBROW, FIGURE, PANEL, Panel, SERIES_TONE, STATUS_DOT, STATUS_EDGE, Sparkline, StatusPill } from './ui';

/** Months shown in sparklines. */
export const SPARK_MONTHS = 6;

/** What every section needs about the picked month. */
export interface GrowthView {
  cur: GrowthResolvedMonth;
  prev?: GrowthResolvedMonth;
  /** Every month up to and including the picked one. */
  history: GrowthResolvedMonth[];
  targets: GrowthTarget[];
}

export interface MetricReading {
  metric: GrowthMetric;
  value: number | null;
  change: number | null;
  carried: boolean;
  spark: Array<number | null>;
  target?: GrowthTarget;
  pace?: GrowthPace;
}

export function readMetric(metric: GrowthMetric, v: GrowthView): MetricReading {
  const value = growthMetricValue(metric, v.cur.counts);
  const change = growthMetricChange(metric, value, v.prev ? growthMetricValue(metric, v.prev.counts) : null);
  const carried = growthMetricCounts(metric).some((k) => v.cur.carried.includes(k));
  const spark = v.history.slice(-SPARK_MONTHS).map((m) => growthMetricValue(metric, m.counts));
  const target = v.targets.find((t) => t.metric === metric.key);
  return { metric, value, change, carried, spark, target, pace: target ? growthTargetPace(target, value, v.cur.month) : undefined };
}

const onPace = (r: MetricReading) => r.pace?.status === 'hit' || r.pace?.status === 'on_pace';
// A carried figure is last month's by construction, so its change would always read "no change".
const deltaOf = (r: MetricReading) => (r.carried ? null : fmtChange(r.metric, r.change));

// ---- 1. Summary line ----

export function Headline({ view }: { view: GrowthView }) {
  const north = readMetric(growthMetric(GROWTH_NORTH_STAR)!, view);
  const withTargets = GROWTH_METRICS.map((m) => readMetric(m, view)).filter((r) => r.target);
  const n = north.value;
  const prevLabel = view.prev ? monthLabel(view.prev.month) : null;
  const move = north.change == null ? (prevLabel ? null : 'the first month on record')
    : north.change === 0 ? `level with ${prevLabel}`
      : `${north.change > 0 ? 'up' : 'down'} ${Math.abs(north.change)} from ${prevLabel}`;
  return (
    <p className="text-[15px] leading-snug text-slate-700 dark:text-slate-200" data-qa="growth-headline">
      <b className="font-bold text-slate-900 dark:text-white">{n == null ? 'No figure for' : n.toLocaleString('en-IN')}</b>
      {' '}active {n === 1 ? 'organisation' : 'organisations'} in {monthLabel(view.cur.month, true)}
      {move && <>, {move}</>}.{' '}
      <span className="text-slate-500 dark:text-slate-400">
        {withTargets.length ? `${withTargets.filter(onPace).length} of ${withTargets.length} targets on pace.` : 'No targets set yet.'}
      </span>
    </p>
  );
}

// ---- 2. North star, the metric tiles, and targets by status ----

function TargetNote({ r }: { r: MetricReading }) {
  if (!r.target || !r.pace) return <span className="text-slate-400">No target set</span>;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <StatusPill status={r.pace.status} />
      <span className="truncate">Target {fmtMetric(r.metric, r.target.target_value)} by {monthLabel(r.target.target_month)}</span>
    </span>
  );
}

/** One metric as a headline figure: change, recent months and its target. */
export function KpiCard({ r, defined, extra, compact }: { r: MetricReading; defined?: boolean; extra?: ReactNode; compact?: boolean }) {
  const figure = (
    <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className={cn(FIGURE, compact ? 'text-[22px]' : 'text-[28px]', 'leading-none')}>{fmtMetric(r.metric, r.value)}</span>
      {r.carried ? <CarriedTag /> : <Delta text={deltaOf(r)} value={r.change} />}
    </div>
  );
  const definition = defined && <p className="mt-1 text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">{r.metric.definition}</p>;
  const footer = 'border-t border-slate-100 py-2 text-[11.5px] text-slate-500 dark:border-slate-800 dark:text-slate-400';
  // Compact cards share their parent's rows (subgrid), so label, text, chart and footer line up across the row.
  if (compact) return (
    <div className={cn(PANEL, 'row-span-4 grid min-w-0 grid-rows-subgrid')} data-qa={`growth-kpi-${r.metric.key}`}>
      <div className="px-3 pt-3.5"><div className={EYEBROW}>{r.metric.label}</div>{figure}</div>
      <div className="-mt-2 px-3">{extra}{definition}</div>
      <div className="self-end px-3"><Sparkline values={r.spark} /></div>
      <div className={cn(footer, 'px-3')}><TargetNote r={r} /></div>
    </div>
  );
  return (
    <div className={cn(PANEL, 'flex min-w-0 flex-col')} data-qa={`growth-kpi-${r.metric.key}`}>
      <div className="flex-1 px-4 pt-3.5">
        <div className={EYEBROW}>{r.metric.label}</div>
        {figure}
        {extra}
        {definition}
        <Sparkline values={r.spark} className="mt-3" />
      </div>
      <div className={cn(footer, 'mt-3 px-4')}><TargetNote r={r} /></div>
    </div>
  );
}

export function NorthStar({ view }: { view: GrowthView }) {
  const r = readMetric(growthMetric(GROWTH_NORTH_STAR)!, view);
  const facts = r.target && r.pace ? [
    ['Target', fmtMetric(r.metric, r.target.target_value)],
    ['By', monthLabel(r.target.target_month)],
    ['On pace now', fmtMetric(r.metric, Math.round(r.pace.expected * 10) / 10)],
    ['Progress', r.pace.progress != null ? `${Math.round(r.pace.progress * 100)}%` : '-'],
  ] : [];
  return (
    <section className={cn(PANEL, 'relative grid gap-x-6 gap-y-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.1fr)] lg:items-center')} data-qa="growth-north-star">
      <span className="absolute inset-y-0 left-0 w-1 bg-brand-600 dark:bg-brand-400" aria-hidden />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={EYEBROW}>North star</span>
          <span className="text-[11px] text-slate-400">·</span>
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{r.metric.label}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className={cn(FIGURE, 'text-6xl leading-none')}>{fmtMetric(r.metric, r.value)}</span>
          {r.carried ? <CarriedTag /> : <Delta text={deltaOf(r) && `${deltaOf(r)} vs last month`} value={r.change} className="text-sm" />}
        </div>
        <p className="mt-2 max-w-sm text-[12px] leading-snug text-slate-500 dark:text-slate-400">{r.metric.definition}</p>
      </div>
      <div className="min-w-0">
        <div className="mb-1 text-[10.5px] text-slate-400">Last {SPARK_MONTHS} months</div>
        <Sparkline values={r.spark} height={88} area />
      </div>
      <div className="min-w-0 text-[11.5px] text-slate-500 lg:border-l lg:border-slate-100 lg:pl-6 dark:text-slate-400 dark:lg:border-slate-800">
        {r.target && r.pace ? (
          <>
            <div className="mb-2"><TargetNote r={r} /></div>
            <BulletBar value={r.value} expected={r.pace.expected} target={r.target.target_value} status={r.pace.status} />
            <dl className="mt-3 grid grid-cols-4 gap-2">
              {facts.map(([k, v]) => (
                <div key={k} className="min-w-0"><dt className="truncate text-[10.5px] text-slate-400">{k}</dt><dd className="truncate text-[13px] font-semibold tabular-nums text-slate-800 dark:text-slate-100">{v}</dd></div>
              ))}
            </dl>
          </>
        ) : <span>No target yet. Set one under Targets and milestones.</span>}
      </div>
    </section>
  );
}

/** The metrics shown as tiles beside the north star; MRR has its own card. */
const TILES = ['orgs_on_eos', 'events_run', 'matches_scored', 'live_share', 'activation', 'repeat_rate', 'player_profiles', 'multi_event_share', 'users_visited', 'mau', 'certificates', 'paid_orgs'];

function MetricTile({ r }: { r: MetricReading }) {
  const d = deltaOf(r);
  return (
    <div className={cn('flex min-w-0 flex-col rounded-lg border border-t-[3px] border-slate-200 px-3 pb-2.5 pt-2.5 transition-colors hover:bg-slate-50/70 dark:border-slate-800 dark:hover:bg-slate-800/30',
      r.pace ? STATUS_EDGE[r.pace.status] : 'border-t-slate-200 dark:border-t-slate-700')} data-qa={`growth-tile-${r.metric.key}`} title={r.metric.definition}>
      <div className="truncate text-[11.5px] font-medium text-slate-500 dark:text-slate-400">{r.metric.label}</div>
      <div className={cn(FIGURE, 'mt-0.5 text-[22px] leading-tight')}>{fmtMetric(r.metric, r.value)}</div>
      <div className="flex h-5 items-center">{r.carried ? <CarriedTag /> : <Delta text={d && d !== 'No change' ? `${d} vs last month` : d} value={r.change} />}</div>
      <Sparkline values={r.spark} height={30} area className="mt-1.5" />
      <div className="mt-2 flex min-h-[22px] items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="truncate">{r.target ? `Target ${fmtMetric(r.metric, r.target.target_value)}` : 'No target'}</span>
        {r.pace && <StatusPill status={r.pace.status} />}
      </div>
    </div>
  );
}

export function ScorecardTiles({ view, className }: { view: GrowthView; className?: string }) {
  return (
    <Panel title="Growth scorecard" subtitle={`${monthLabel(view.cur.month)}: value, change from last month, and target. The top edge shows target status.`} className={className} qa="growth-scorecard">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
        {TILES.map((k) => <MetricTile key={k} r={readMetric(growthMetric(k)!, view)} />)}
      </div>
    </Panel>
  );
}

const STATUS_ORDER: GrowthTargetStatus[] = ['hit', 'on_pace', 'behind', 'no_data'];

export function TargetsByStatus({ view }: { view: GrowthView }) {
  const paces = GROWTH_METRICS.map((m) => readMetric(m, view)).filter((r) => r.pace);
  const counts = STATUS_ORDER.map((s) => ({ s, n: paces.filter((r) => r.pace!.status === s).length })).filter((c) => c.s !== 'no_data' || c.n > 0);
  const max = Math.max(1, ...counts.map((c) => c.n));
  return (
    <Panel title="Targets by status" subtitle={`${paces.length} of ${GROWTH_METRICS.length} metrics have a target`} qa="growth-target-status" className="flex-1">
      {paces.length ? (
        <ul className="space-y-2.5">
          {counts.map(({ s, n }) => (
            <li key={s} className="grid grid-cols-[5.5rem_minmax(0,1fr)_1.5rem] items-center gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300">{GROWTH_TARGET_STATUS_LABELS[s]}</span>
              <span className="h-2.5 rounded-sm bg-slate-100 dark:bg-slate-800"><span className={cn('block h-full rounded-sm', STATUS_DOT[s])} style={{ width: `${(n / max) * 100}%` }} /></span>
              <b className="text-right tabular-nums text-slate-800 dark:text-slate-100">{n}</b>
            </li>
          ))}
        </ul>
      ) : <p className="py-4 text-center text-xs text-slate-400">No targets set yet</p>}
    </Panel>
  );
}

// ---- 5. Funnel ----

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function FunnelCard({ view }: { view: GrowthView }) {
  const steps = growthFunnel(view.cur.counts);
  const top = steps[0].value ?? 0;
  const drops = steps.map((s, i) => (i > 0 && s.conversion != null ? 1 - s.conversion : null));
  const worst = drops.reduce<number | null>((w, d, i) => (d != null && d > 0 && (w == null || d > drops[w]!) ? i : w), null);
  const last = steps[steps.length - 1].value;
  const overall = top > 0 && last != null ? last / top : null;
  return (
    <Panel title="Organisation funnel" subtitle="All organisations, from sign-up to a second event" qa="growth-funnel"
      footer={overall != null ? <>Sign-up to repeat: <b className="text-slate-700 dark:text-slate-200">{pct(overall)}</b> of organisations ran 2+ events</> : undefined}>
      {top > 0 ? (
        <ol className="space-y-1">
          {steps.map((s, i) => (
            <li key={s.key}>
              {i > 0 && (
                <div className={cn('my-1 flex items-center gap-2 pl-2 text-[11px]', worst === i ? 'font-semibold text-amber-700 dark:text-amber-300' : 'text-slate-400')}>
                  <span className="h-3 border-l border-dashed border-current" aria-hidden />
                  {s.conversion != null ? `${pct(s.conversion)} continue` : 'No figure'}
                  {worst === i && <span className="rounded bg-amber-50 px-1.5 py-px text-[10px] ring-1 ring-inset ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30">Biggest drop</span>}
                </div>
              )}
              <div className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.5rem] items-center gap-2">
                <span className="truncate text-xs font-medium text-slate-700 dark:text-slate-200">{s.label}</span>
                <span className="h-6 rounded-sm bg-slate-100 dark:bg-slate-800">
                  {s.value != null && <span className={cn('block h-full rounded-sm', i === 0 ? 'bg-brand-700 dark:bg-brand-400' : 'bg-brand-500/80 dark:bg-brand-500/70')} style={{ width: `${Math.max(2, (s.value / top) * 100)}%`, opacity: 1 - i * 0.15 }} />}
                </span>
                <span className={cn(FIGURE, 'text-right text-sm')}>{s.value ?? '-'}</span>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="py-6 text-center text-xs text-slate-400">No funnel figures for this month</p>}
    </Panel>
  );
}

// ---- 6. Segment mix ----


export function SegmentCard({ view }: { view: GrowthView }) {
  const segs = growthSegments(view.cur.counts);
  const before = view.prev ? growthSegments(view.prev.counts) : [];
  const total = segs.reduce((s, x) => s + (x.value ?? 0), 0);
  return (
    <Panel title="Segment mix" subtitle="Organisations by segment, against the GTM priorities" qa="growth-segments">
      {total > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-5">
          <Donut parts={segs.map((x) => x.value ?? 0)} total={total} label={segs.map((x) => `${x.label} ${x.value ?? 0}`).join(', ')} />
          <table className="min-w-[15rem] flex-1 text-xs">
            <thead><tr className="text-slate-500 dark:text-slate-400"><th className="py-1 text-left font-medium">Segment</th><th className="py-1 text-right font-medium">Orgs</th><th className="py-1 text-right font-medium">Share</th><th className="py-1 text-right font-medium">vs last month</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {segs.map((s, i) => {
                const was = before[i]?.value;
                const d = s.value != null && was != null ? s.value - was : null;
                return (
                  <tr key={s.key}>
                    <td className="py-1.5"><span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200"><span className={cn('h-2.5 w-2.5 rounded-sm', SERIES_TONE[i].bg)} aria-hidden />{s.label}</span></td>
                    <td className={cn(FIGURE, 'py-1.5 text-right font-semibold')}>{s.value ?? '-'}</td>
                    <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{s.share != null ? pct(s.share) : '-'}</td>
                    <td className="py-1.5 text-right"><Delta text={d == null ? null : d === 0 ? '0' : `${d > 0 ? '+' : '-'}${Math.abs(d)}`} value={d} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </>
      ) : <p className="py-6 text-center text-xs text-slate-400">No segment figures for this month</p>}
    </Panel>
  );
}

const DONUT_R = 40;
const DONUT_GAP = 1.5;

/** Share of a whole as a ring, with the total in the middle. */
function Donut({ parts, total, label }: { parts: number[]; total: number; label: string }) {
  const c = 2 * Math.PI * DONUT_R;
  const gap = parts.filter(Boolean).length > 1 ? DONUT_GAP : 0;
  let at = 0;
  return (
    <div className="relative h-36 w-36 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={DONUT_R} fill="none" strokeWidth={14} className="stroke-slate-100 dark:stroke-slate-800" />
        {parts.map((v, i) => {
          if (!v) return null;
          const len = (v / total) * c;
          const seg = <circle key={i} cx="50" cy="50" r={DONUT_R} fill="none" stroke="currentColor" strokeWidth={14} className={SERIES_TONE[i].text}
            strokeDasharray={`${Math.max(0.5, len - gap)} ${c}`} strokeDashoffset={-at} />;
          at += len;
          return seg;
        })}
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center">
        <span className={cn(FIGURE, 'text-2xl leading-none')}>{total}</span>
        <span className="mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400">organisations</span>
      </div>
    </div>
  );
}

// ---- 10. Why these metrics ----

export function WhyMetrics() {
  return (
    <details className={cn(PANEL, 'group')} data-qa="growth-why">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <h2 className="flex-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Why these metrics</h2>
        <ChevronDown size={16} className="text-slate-400 transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-4 border-t border-slate-100 px-4 py-4 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
        <p>
          Active organisations is the north star because EOS grows through institutions: each college, corporate or school that
          runs an event brings its players onto the participation graph. It counts real usage, not sign-ups.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-xs">
            <thead className="text-slate-500 dark:text-slate-400">
              <tr><th className="py-1.5 pr-3 font-semibold">Metric</th><th className="py-1.5 pr-3 font-semibold">Definition</th><th className="py-1.5 font-semibold">Why it matters</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {GROWTH_METRICS.map((m) => (
                <tr key={m.key}><td className="py-1.5 pr-3 font-semibold text-slate-800 dark:text-slate-100">{m.label}</td><td className="py-1.5 pr-3">{m.definition}</td><td className="py-1.5">{m.why}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3 className="mb-1 text-xs font-bold text-slate-800 dark:text-slate-100">Counting rules</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">{GROWTH_COUNTING_RULES.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      </div>
    </details>
  );
}
