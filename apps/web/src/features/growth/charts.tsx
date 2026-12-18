import { useState } from 'react';
import type { GrowthMonth } from '@semp/shared';
import { cn } from '../../components/ui';
import { niceScale } from '../stats/event/report';
import { monthLabel, monthTick } from './format';
import { SERIES_TONE } from './ui';

const HEIGHT = 220;
const MAX_TICKS = 12;

/** One series: a label and a value per month (null = no figure, which breaks a line). */
export interface ChartSeries { key: string; label: string; values: Array<number | null> }

/**
 * Counts over months on one shared axis: lines, or columns stacked into a whole.
 * Hover, touch or arrow keys read every series for a month.
 */
export function SeriesChart({ months, series, kind, label, qa }: {
  months: GrowthMonth[]; series: ChartSeries[]; kind: 'lines' | 'stacked'; label: string; qa?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const n = months.length;
  const totals = months.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const peak = kind === 'stacked' ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const { top, step } = niceScale(peak);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const every = Math.ceil(n / MAX_TICKS);
  // Lines sit on month points; columns sit in month bands.
  const xp = (i: number) => (kind === 'stacked' ? ((i + 0.5) / n) * 100 : n === 1 ? 50 : (i / (n - 1)) * 100);
  const yp = (v: number) => 100 - (v / top) * 100;
  const band = 100 / n;

  const pick = (i: number) => setHover(Math.min(n - 1, Math.max(0, i)));
  const nearest = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - box.left) / box.width;
    pick(kind === 'stacked' ? Math.floor(f * n) : n === 1 ? 0 : Math.round(f * (n - 1)));
  };
  const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); pick((hover ?? n - 1) + (e.key === 'ArrowRight' ? 1 : -1)); }
    if (e.key === 'Escape') setHover(null);
  };

  if (!n || peak === 0) return <p className="py-10 text-center text-xs text-slate-400">No figures yet</p>;

  return (
    <div className="select-none" data-qa={qa}>
      <div className="relative touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-4 dark:focus-visible:ring-offset-slate-900"
        style={{ height: HEIGHT, marginLeft: '2.75rem', marginRight: '0.75rem' }}
        tabIndex={0} role="group" aria-label={`${label}. Use the arrow keys to read each month.`}
        onPointerMove={nearest} onPointerDown={nearest} onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)} onKeyDown={keys} onBlur={() => setHover(null)}>
        {ticks.map((t) => (
          <div key={t} className={cn('absolute inset-x-0', t === 0 ? 'border-t border-slate-300 dark:border-slate-600' : 'border-t border-slate-100 dark:border-slate-800')} style={{ top: `${yp(t)}%` }}>
            <span className="absolute -left-11 w-9 -translate-y-1/2 text-right text-[10px] tabular-nums text-slate-400">{t.toLocaleString('en-IN')}</span>
          </div>
        ))}
        {hover != null && kind === 'stacked' && <span className="absolute inset-y-0 bg-slate-100/70 dark:bg-slate-800/50" style={{ left: `${hover * band}%`, width: `${band}%` }} aria-hidden />}

        {kind === 'stacked' ? months.map((m, i) => (
            <div key={m} className="absolute bottom-0 flex flex-col-reverse gap-[2px]" style={{ left: `${(i + 0.2) * band}%`, width: `${band * 0.6}%`, height: `${(totals[i] / top) * 100}%` }} aria-hidden>
              {series.map((s, si) => {
                const v = s.values[i] ?? 0;
                return v > 0 && <span key={s.key} className={cn('min-h-[2px] first:rounded-b-[1px] last:rounded-t-[3px]', SERIES_TONE[si].bg)} style={{ flexGrow: v, flexBasis: 0 }} />;
              })}
            </div>
        )) : (
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {series.map((s, si) => {
              let d = '';
              s.values.forEach((v, i) => { if (v != null) d += `${d && s.values[i - 1] != null ? 'L' : 'M'}${xp(i)},${yp(v)} `; });
              return <path key={s.key} d={d} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" className={SERIES_TONE[si].text} />;
            })}
          </svg>
        )}
        {kind === 'lines' && series.map((s, si) => s.values.map((v, i) => v != null && (
          <span key={`${s.key}-${i}`} style={{ left: `${xp(i)}%`, top: `${yp(v)}%` }} aria-hidden
            className={cn('absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-slate-900', SERIES_TONE[si].bg, hover === i && 'scale-150')} />
        )))}

        {hover != null && (
          <>
            {kind === 'lines' && <span className="pointer-events-none absolute inset-y-0 border-l border-slate-400/60" style={{ left: `${xp(hover)}%` }} aria-hidden />}
            <div className={cn('pointer-events-none absolute top-0 z-10 w-52 rounded-lg border border-slate-200 bg-white/95 p-2.5 text-[11px] shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95',
              xp(hover) > 60 ? '-ml-3 -translate-x-full' : 'ml-3')} style={{ left: `${xp(hover)}%` }} role="status">
              <div className="mb-1 font-semibold text-slate-800 dark:text-slate-100">{monthLabel(months[hover])}</div>
              {series.map((s, si) => (
                <div key={s.key} className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-500"><span className={cn('h-2 w-2 shrink-0 rounded-sm', SERIES_TONE[si].bg)} /><span className="truncate">{s.label}</span></span>
                  <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{s.values[hover]?.toLocaleString('en-IN') ?? '-'}</span>
                </div>
              ))}
              {kind === 'stacked' && <div className="mt-1 flex justify-between border-t border-slate-100 pt-1 font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-200"><span>Total</span><span className="tabular-nums">{totals[hover].toLocaleString('en-IN')}</span></div>}
            </div>
          </>
        )}
      </div>
      <div className="relative mt-2 h-4" style={{ marginLeft: '2.75rem', marginRight: '0.75rem' }}>
        {months.map((m, i) => (i % every === 0 || i === n - 1) && (
          <span key={m} className="absolute -translate-x-1/2 whitespace-nowrap text-[10px] tabular-nums text-slate-500 dark:text-slate-400" style={{ left: `${xp(i)}%` }}>{monthTick(m)}</span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
        {series.map((s, si) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className={cn(kind === 'lines' ? 'h-0.5 w-4 rounded' : 'h-2.5 w-2.5 rounded-sm', SERIES_TONE[si].bg)} />{s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
