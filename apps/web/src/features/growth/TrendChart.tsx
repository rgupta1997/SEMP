import { useState } from 'react';
import {
  addGrowthMonths, growthMetric, growthMetricChange, growthMetricCounts, growthMetricValue, growthMonthsBetween,
  type GrowthMetric, type GrowthResolvedMonth, type GrowthTarget,
} from '@semp/shared';
import { cn } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { niceScale } from '../stats/event/report';
import { fmtChange, fmtMetric, monthLabel, monthTick } from './format';
import { Delta, EYEBROW, FIGURE, PICK_COMPACT, Panel, metricOptions } from './ui';

const HEIGHT = 240;
/** Months the axis may run past the last saved month to reach a target. */
const MAX_TARGET_REACH = 36;
const MAX_TICKS = 12;

// 4. Any metric by month, as an area with its target drawn as a dashed line from baseline to target.
export function TrendChart({ months, targets, initial }: { months: GrowthResolvedMonth[]; targets: GrowthTarget[]; initial: string }) {
  const [key, setKey] = useState(initial);
  const [hover, setHover] = useState<number | null>(null);
  const metric = growthMetric(key)!;
  const target = targets.find((t) => t.metric === key);
  const scale = metric.unit === 'percent' ? 100 : 1;

  const last = months[months.length - 1].month;
  const reach = target ? Math.min(Math.max(growthMonthsBetween(last, target.target_month), 0), MAX_TARGET_REACH) : 0;
  const axis = [...months.map((m) => m.month), ...Array.from({ length: reach }, (_, i) => addGrowthMonths(last, i + 1))];
  const values = months.map((m) => growthMetricValue(metric, m.counts));
  const carried = months.map((m) => growthMetricCounts(metric).some((k) => m.carried.includes(k)));

  const n = axis.length;
  const xp = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const xOf = (month: string) => xp(growthMonthsBetween(axis[0], month));
  const shown = (v: number) => v * scale;
  const peak = Math.max(0, ...values.map((v) => (v == null ? 0 : shown(v))), target ? shown(target.target_value) : 0);
  const { top, step } = niceScale(peak);
  const yp = (v: number) => 100 - (shown(v) / top) * 100;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const every = Math.ceil(n / MAX_TICKS);

  // Straight segments between months with a value; a blank month breaks the line and the area.
  const runs: Array<Array<[number, number]>> = [];
  values.forEach((v, i) => {
    if (v == null) return;
    if (i === 0 || values[i - 1] == null) runs.push([]);
    runs[runs.length - 1].push([xp(i), yp(v)]);
  });
  const line = runs.map((r) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ')).join(' ');
  const area = runs.filter((r) => r.length > 1).map((r) => `M${r[0][0]},100 ${r.map(([x, y]) => `L${x},${y}`).join(' ')} L${r[r.length - 1][0]},100 Z`).join(' ');
  const tgt = target && growthMonthsBetween(axis[0], target.baseline_month) >= 0 && growthMonthsBetween(target.target_month, axis[n - 1]) >= 0
    ? { x1: xOf(target.baseline_month), y1: yp(target.baseline_value), x2: xOf(target.target_month), y2: yp(target.target_value) } : null;
  const expectedAt = (i: number) => {
    if (!target || !tgt) return null;
    const total = growthMonthsBetween(target.baseline_month, target.target_month);
    const done = growthMonthsBetween(target.baseline_month, axis[i]);
    if (done < 0 || done > total) return null;
    return total > 0 ? target.baseline_value + (target.target_value - target.baseline_value) * (done / total) : target.target_value;
  };

  // Summary stats over the saved months.
  const known = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v != null);
  const latest = values[values.length - 1];
  const change = growthMetricChange(metric, latest, values.length > 1 ? values[values.length - 2] : null);
  const best = known.reduce<{ v: number; i: number } | null>((b, p) => (b == null || p.v > b.v ? p : b), null);
  const rawStep = known.length > 1 ? (known[known.length - 1].v - known[0].v) / (known[known.length - 1].i - known[0].i) : null;
  // An average: one decimal for counts, whole rupees for money (rates already show one decimal).
  const avgStep = rawStep == null ? null : metric.unit === 'count' ? Math.round(rawStep * 10) / 10 : metric.unit === 'inr' ? Math.round(rawStep) : rawStep;

  const pick = (i: number) => setHover(Math.min(n - 1, Math.max(0, i)));
  const nearest = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    pick(n === 1 ? 0 : Math.round(((e.clientX - box.left) / box.width) * (n - 1)));
  };
  const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); pick((hover ?? values.length - 1) + (e.key === 'ArrowRight' ? 1 : -1)); }
    if (e.key === 'Escape') setHover(null);
  };

  const latestOf = (m: GrowthMetric) => fmtMetric(m, growthMetricValue(m, months[months.length - 1].counts));
  const picker = (
    <PickList value={key} onChange={(v) => { setKey(v); setHover(null); }} options={metricOptions(latestOf)} ariaLabel="Metric to chart"
      searchPlaceholder="Find a metric" className={cn(PICK_COMPACT, '!w-60')} />
  );

  return (
    <Panel title="Trend" subtitle={target ? 'By month. Dashed: the straight line from baseline to target.' : 'By month. Set a target to draw its line.'} action={picker} qa="growth-trend-panel">
      <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <div><dt className={EYEBROW}>{monthLabel(last)}</dt><dd className={cn(FIGURE, 'mt-0.5 text-lg')}>{fmtMetric(metric, latest)}</dd></div>
        <div><dt className={EYEBROW}>vs last month</dt><dd className="mt-1"><Delta text={fmtChange(metric, change)} value={change} className="text-sm" /></dd></div>
        <div><dt className={EYEBROW}>Best month</dt><dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">{best ? `${fmtMetric(metric, best.v)} · ${monthLabel(axis[best.i])}` : '-'}</dd></div>
        <div><dt className={EYEBROW}>Avg change / month</dt><dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">{avgStep != null ? (fmtChange(metric, avgStep) ?? '-') : '-'}</dd></div>
      </dl>
      <div className="select-none" data-qa="growth-trend">
        <div className="relative touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-4 dark:focus-visible:ring-offset-slate-900"
          style={{ height: HEIGHT, marginLeft: '3rem', marginRight: '0.75rem' }}
          tabIndex={0} role="group" aria-label={`${metric.label} by month. Use the arrow keys to read each month.`}
          onPointerMove={nearest} onPointerDown={nearest} onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)} onKeyDown={keys} onBlur={() => setHover(null)}>
          {ticks.map((t) => (
            <div key={t} className={cn('absolute inset-x-0', t === 0 ? 'border-t border-slate-300 dark:border-slate-600' : 'border-t border-slate-100 dark:border-slate-800')} style={{ top: `${100 - (t / top) * 100}%` }}>
              <span className="absolute -left-12 w-10 -translate-y-1/2 text-right text-[10px] tabular-nums text-slate-400">
                {metric.unit === 'percent' ? `${t}%` : t.toLocaleString('en-IN')}
              </span>
            </div>
          ))}
          <svg className="absolute inset-0 h-full w-full overflow-visible text-brand-600 dark:text-brand-400" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {area && <path d={area} fill="currentColor" fillOpacity={0.1} stroke="none" />}
            {tgt && <line x1={tgt.x1} y1={tgt.y1} x2={tgt.x2} y2={tgt.y2} stroke="currentColor" strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" className="text-slate-500 dark:text-slate-400" data-qa="growth-target-line" />}
            {line && <path d={line} fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
          </svg>
          {values.map((v, i) => v != null && (
            <span key={axis[i]} style={{ left: `${xp(i)}%`, top: `${yp(v)}%` }} aria-hidden
              className={cn('absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white transition-transform dark:ring-slate-900',
                carried[i] ? 'bg-amber-400' : 'bg-brand-600 dark:bg-brand-400', hover === i && 'scale-150')} />
          ))}
          {tgt && target && (
            <span className="absolute -translate-x-full -translate-y-full whitespace-nowrap rounded bg-white/90 px-1 pb-0.5 text-[10.5px] font-semibold text-slate-600 dark:bg-slate-900/90 dark:text-slate-300" style={{ left: `${tgt.x2}%`, top: `${tgt.y2}%` }}>
              Target {fmtMetric(metric, target.target_value)} · {monthLabel(target.target_month)}
            </span>
          )}
          {hover != null && (
            <>
              <span className="pointer-events-none absolute inset-y-0 border-l border-slate-400/60" style={{ left: `${xp(hover)}%` }} aria-hidden />
              <div className={cn('pointer-events-none absolute top-0 z-10 w-48 rounded-lg border border-slate-200 bg-white/95 p-2.5 text-[11px] shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95',
                xp(hover) > 60 ? '-ml-3 -translate-x-full' : 'ml-3')} style={{ left: `${xp(hover)}%` }} role="status">
                <div className="mb-1 font-semibold text-slate-800 dark:text-slate-100">{monthLabel(axis[hover])}</div>
                <div className="flex justify-between gap-2"><span className="text-slate-500">{metric.label}</span><span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{fmtMetric(metric, values[hover] ?? null)}</span></div>
                {carried[hover] && <div className="text-amber-600 dark:text-amber-400">Carried forward</div>}
                {expectedAt(hover) != null && (
                  <div className="flex justify-between gap-2"><span className="text-slate-500">On pace at</span><span className="tabular-nums text-slate-700 dark:text-slate-200">{fmtMetric(metric, expectedAt(hover))}</span></div>
                )}
              </div>
            </>
          )}
        </div>
        <div className="relative mt-2 h-4" style={{ marginLeft: '3rem', marginRight: '0.75rem' }}>
          {axis.map((m, i) => (i % every === 0 || i === n - 1) && (
            <span key={m} className={cn('absolute -translate-x-1/2 whitespace-nowrap text-[10px] tabular-nums', i >= months.length ? 'text-slate-300 dark:text-slate-600' : 'text-slate-500 dark:text-slate-400')} style={{ left: `${xp(i)}%` }}>
              {monthTick(m)}
            </span>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-brand-600 dark:bg-brand-400" />{metric.label}</span>
          {tgt && <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-slate-500" />Path to target</span>}
          {carried.some(Boolean) && <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-400" />Carried forward</span>}
          {months.length === 1 && <span>Only one month saved so far. The trend fills in as months are entered.</span>}
        </div>
      </div>
    </Panel>
  );
}
