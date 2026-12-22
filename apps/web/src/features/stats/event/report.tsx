import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { cn } from '../../../components/ui';
import { CARD, CARD_TITLE, ICON_TILE } from './parts';

// The report kit: sections, visual cards, KPI tiles and the few chart forms the
// stats pages use. One look across every tab, so the page reads as a report.

/** Fixed series colours. Results run good / neutral / bad (diverging, grey middle);
 *  medals are their metals; match status uses the brand and the warning step. */
export const SERIES = {
  won: { fill: 'bg-[#0aac23]', stroke: 'stroke-[#0aac23]', ink: 'text-white' },
  drawn: { fill: 'bg-[#d4d4d4] dark:bg-[#4a4a4a]', stroke: 'stroke-[#d4d4d4] dark:stroke-[#4a4a4a]', ink: 'text-slate-800 dark:text-slate-100' },
  lost: { fill: 'bg-[#dc3c3d]', stroke: 'stroke-[#dc3c3d]', ink: 'text-white' },
  gold: { fill: 'bg-[#e0a100]', stroke: 'stroke-[#e0a100]', ink: 'text-[#0b0b0b]' },
  silver: { fill: 'bg-[#a3acb9]', stroke: 'stroke-[#a3acb9]', ink: 'text-[#0b0b0b]' },
  bronze: { fill: 'bg-[#b8733d]', stroke: 'stroke-[#b8733d]', ink: 'text-white' },
  official: { fill: 'bg-brand-600 dark:bg-brand-400', stroke: 'stroke-brand-600 dark:stroke-brand-400', ink: 'text-white dark:text-slate-900' },
  awaiting: { fill: 'bg-[#fbb315]', stroke: 'stroke-[#fbb315]', ink: 'text-[#0b0b0b]' },
  open: { fill: 'bg-slate-200 dark:bg-slate-700', stroke: 'stroke-slate-200 dark:stroke-slate-700', ink: 'text-slate-600 dark:text-slate-200' },
  // Categorical slots 1-3 (validated together); for identity, e.g. sides on a line chart, genders.
  cat1: { fill: 'bg-[#257de0] dark:bg-[#338ced]', stroke: 'stroke-[#257de0] dark:stroke-[#338ced]', ink: 'text-white' },
  cat2: { fill: 'bg-[#f47230] dark:bg-[#e76624]', stroke: 'stroke-[#f47230] dark:stroke-[#e76624]', ink: 'text-white' },
  cat3: { fill: 'bg-[#00b894] dark:bg-[#00a888]', stroke: 'stroke-[#00b894] dark:stroke-[#00a888]', ink: 'text-white' },
  // Slots 4-7 join 1-3 where every side needs its own colour (lines, adjacent pairs validated); never on all-pairs forms.
  cat4: { fill: 'bg-[#f2a600] dark:bg-[#d28e05]', stroke: 'stroke-[#f2a600] dark:stroke-[#d28e05]', ink: 'text-[#0b0b0b]' },
  cat5: { fill: 'bg-[#ee7fac] dark:bg-[#e24d8b]', stroke: 'stroke-[#ee7fac] dark:stroke-[#e24d8b]', ink: 'text-[#0b0b0b] dark:text-white' },
  cat6: { fill: 'bg-[#008a17] dark:bg-[#0aac23]', stroke: 'stroke-[#008a17] dark:stroke-[#0aac23]', ink: 'text-white' },
  cat7: { fill: 'bg-[#6a4ce2] dark:bg-[#9887ef]', stroke: 'stroke-[#6a4ce2] dark:stroke-[#9887ef]', ink: 'text-white' },
  // Everything not singled out.
  rest: { fill: 'bg-slate-300 dark:bg-slate-600', stroke: 'stroke-slate-300 dark:stroke-slate-600', ink: 'text-slate-700 dark:text-slate-100' },
  // Ordinal blue steps, low to high; each clears 2:1 on its surface.
  seq1: { fill: 'bg-[#84b9f3] dark:bg-[#1757ac]', stroke: 'stroke-[#84b9f3] dark:stroke-[#1757ac]', ink: 'text-[#0b0b0b] dark:text-white' },
  seq2: { fill: 'bg-[#257de0] dark:bg-[#338ced]', stroke: 'stroke-[#257de0] dark:stroke-[#338ced]', ink: 'text-white' },
  seq3: { fill: 'bg-[#0f4a96] dark:bg-[#9dc8f7]', stroke: 'stroke-[#0f4a96] dark:stroke-[#9dc8f7]', ink: 'text-white dark:text-[#0b0b0b]' },
} as const;
export type SeriesKey = keyof typeof SERIES;
export interface Series { key: SeriesKey; label: string }

// Shared draw-in: every chart grows into place once, the first time it scrolls into view.
// Shapes are drawn at full size and animate only their transform (scale, slide), which the browser composites
// without relayout, so the motion stays smooth however many bars move at once.
const GROW_MS = 1000;
const GROW_STAGGER_MS = 40;
const GROW_EASE = 'cubic-bezier(0.25, 1, 0.5, 1)';
/** The CSS transition for one growing property; item i starts a little after the one before. None when motion is reduced. */
export const grow = (prop: string, reduced: boolean, i = 0) => (reduced ? 'none' : `${prop} ${GROW_MS}ms ${GROW_EASE} ${i * GROW_STAGGER_MS}ms`);
/** Style for a shape that grows out from one edge: scaled to nothing until seen, then to full size. */
export const growFrom = (axis: 'x' | 'y', origin: string, seen: boolean, reduced: boolean, i = 0): React.CSSProperties => ({
  transform: seen ? 'none' : axis === 'x' ? 'scaleX(0)' : 'scaleY(0)', transformOrigin: origin, transition: grow('transform', reduced, i), willChange: 'transform',
});
/** Text that fades in once the shape it labels has nearly finished growing. */
export const fadeAfter = (seen: boolean, reduced: boolean, i = 0): React.CSSProperties => ({
  opacity: seen ? 1 : 0, transition: reduced ? 'none' : `opacity 300ms ease-out ${GROW_MS * 0.6 + i * GROW_STAGGER_MS}ms`,
});

/** A stacked segment prints its value only when it is at least this share of the plot. */
const INLINE_LABEL_MIN_PCT = 7;

/** A match day as "12 Nov". */
export const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const compact = (v: number) =>
  Math.abs(v) >= 10_000 ? `${(v / 1000).toFixed(v >= 100_000 ? 0 : 1)}K` : Number.isInteger(v) ? v.toLocaleString('en-IN') : v.toFixed(1);

// ---- layout ----------------------------------------------------------------

/** A numbered report section: what it covers, then its visuals. */
export function ReportSection({ title, desc, action, children }: {
  title: string; desc?: string; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <header className="flex flex-wrap items-end gap-x-3 gap-y-1 pt-1">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-black tracking-tight text-slate-900 sm:text-2xl dark:text-slate-50">{title}</h2>
          {desc && <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{desc}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** One visual: title, how it is measured, the chart, and where the numbers come from. */
export function Visual({ title, icon, subtitle, action, footer, children, className, flush, fill }: {
  title: string;
  /** A small mark before the title. */
  icon?: React.ReactNode; subtitle?: React.ReactNode; action?: React.ReactNode; footer?: React.ReactNode;
  children: React.ReactNode; className?: string;
  /** No body padding, for tables and lists that run edge to edge. */
  flush?: boolean;
  /** Body is a column, so a growing child fills a card stretched to its neighbour's height. */
  fill?: boolean;
}) {
  return (
    <section className={cn(CARD, 'flex flex-col', className)}>
      {/* The text keeps at least 12rem, so on a narrow card the action wraps to its own row instead of squeezing the title. */}
      <header className="flex flex-wrap items-start gap-2.5 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        {icon && <span className={ICON_TILE} aria-hidden>{icon}</span>}
        <div className="min-w-0 grow basis-48 self-center">
          <h3 className={CARD_TITLE}>{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs leading-snug text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
        {action && <div className="shrink-0 self-center">{action}</div>}
      </header>
      <div className={cn('min-w-0 flex-1', fill && 'flex flex-col', flush ? '' : 'p-4')}>{children}</div>
      {footer && <footer className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-800/20 dark:text-slate-400">{footer}</footer>}
    </section>
  );
}

/** A KPI card: label, headline value, an optional small visual, and its line of context as a footer. */
export function Kpi({ label, value, sub, visual }: { label: string; value: React.ReactNode; sub?: React.ReactNode; visual?: React.ReactNode }) {
  return (
    // Two rows of the KpiRow grid (subgrid): every body in a row shares one height and every footer another,
    // so the dividers line up even when one footer wraps.
    <div className={cn(CARD, 'relative row-span-2 grid grid-rows-subgrid gap-0')}>
      <div className="px-4 pb-3 pt-3.5">
        <div className="text-[13px] font-medium text-slate-500 dark:text-slate-400">{label}</div>
        <div className="mt-1 flex items-end justify-between gap-2">
          {/* A name (any value with letters) wraps to two lines at a smaller size; figures stay big on one line. */}
          {typeof value === 'string' && /[a-z]/i.test(value)
            ? <div title={value} className="line-clamp-2 min-w-0 break-words text-lg font-black leading-snug text-slate-900 dark:text-white">{value}</div>
            : <div className="min-w-0 truncate text-2xl font-black leading-tight tabular-nums text-slate-900 dark:text-white">{value}</div>}
          {visual}
        </div>
      </div>
      {sub && <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-xs leading-snug text-slate-500 dark:border-slate-800 dark:bg-slate-800/20 dark:text-slate-400">{sub}</div>}
    </div>
  );
}

export function KpiRow({ children, cols = 6 }: { children: React.ReactNode; cols?: 4 | 5 | 6 }) {
  const xl = { 4: 'xl:grid-cols-4', 5: 'xl:grid-cols-5', 6: 'xl:grid-cols-6' }[cols];
  return <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3', xl)}>{children}</div>;
}

export function Legend({ series, className }: { series: Series[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400', className)}>
      {series.map((s) => (
        <li key={s.key} className="inline-flex items-center gap-1.5"><span className={cn('h-2.5 w-2.5 rounded-sm', SERIES[s.key].fill)} aria-hidden />{s.label}</li>
      ))}
    </ul>
  );
}

// ---- charts ----------------------------------------------------------------

/** Share of a whole as a ring with 2px gaps; the centre carries the headline. */
export function Donut({ parts, size = 96, thickness = 12, center, sub, label }: {
  parts: Array<{ key: SeriesKey; label: string; value: number }>; size?: number; thickness?: number;
  center?: React.ReactNode; sub?: string; label: string;
}) {
  const [ref, seen, reduced] = useSeenOnce<HTMLElement>();
  const total = parts.reduce((n, p) => n + p.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 2 : 0;
  let at = 0;
  return (
    <figure ref={ref} className="relative shrink-0" style={{ width: size, height: size }} role="img"
      aria-label={`${label}: ${parts.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} className={SERIES.open.stroke} />
        {total > 0 && parts.map((p) => {
          const len = (p.value / total) * c;
          const seg = Math.max(0, len - gap);
          const el = seg > 0 ? (
            <circle key={p.key} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} className={SERIES[p.key].stroke}
              strokeDasharray={seen ? `${seg} ${c - seg}` : `0 ${c}`} strokeDashoffset={-at} style={{ transition: grow('stroke-dasharray', reduced) }}>
              <title>{`${p.label}: ${p.value} (${Math.round((p.value / total) * 100)}%)`}</title>
            </circle>
          ) : null;
          at += len;
          return el;
        })}
      </svg>
      {center != null && (
        <figcaption className="absolute inset-0 grid place-content-center text-center">
          <span className="text-lg font-bold leading-none text-slate-900 dark:text-white">{center}</span>
          {sub && <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{sub}</span>}
        </figcaption>
      )}
    </figure>
  );
}

export interface BarRow { id: string; label: string; sub?: string | null; value: number; display?: string }

/** Ranked horizontal bars from one baseline; values in a column on the right, leader in the full hue. */
/** Rows a bar chart shows before the rest scroll inside it, so more sides never stretch the card. */
export const STACK_ROWS_IN_VIEW = 8;
/** Results charts (won/drawn/lost, win rate) sit in equal pairs, so they can show more before scrolling. */
export const RESULT_ROWS_IN_VIEW = 12;
/** Sides shown on the "Who won which titles?" shelf before it scrolls. */
export const TITLE_ROWS_IN_VIEW = 12;

/** Caps a bar list at `maxRows` rows: the box is sized to them and the rest scroll inside. */
export function useRowScroll(maxRows: number | undefined, count: number, grow = false) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const scrolls = !!maxRows && count > maxRows;
  useLayoutEffect(() => {
    const last = scrolls ? box.current?.querySelectorAll('ol > li')[maxRows! - 1] as HTMLElement | undefined : undefined;
    setHeight(last ? last.offsetTop + last.offsetHeight : undefined);
  }, [scrolls, maxRows, count]);
  const wrap = (list: React.ReactNode) => (
    <>
      <div ref={box} className={cn('relative', scrolls ? 'overflow-y-auto overscroll-contain pr-1' : grow && 'flex flex-1 flex-col')} style={{ maxHeight: height }}>{list}</div>
      {scrolls && <p className="mt-2 text-center text-[11px] text-slate-400">Showing {maxRows} of {count}, scroll for the rest</p>}
    </>
  );
  return wrap;
}

export function HBars({ rows, onPick, unit = '', labelWidth = '8.5rem', labelAlign = 'right', empty = 'Nothing to show yet', maxRows, spread = false }: {
  rows: BarRow[]; onPick?: (id: string) => void; unit?: string; labelWidth?: string; empty?: string;
  /** Names sit against the bar by default; 'left' lines them up in a column instead. */
  labelAlign?: 'left' | 'right';
  /** Spread the rows over the height left in a stretched card (needs a `fill` Visual). */
  spread?: boolean;
  /** Rows in view; the rest scroll inside a box that height. */
  maxRows?: number;
}) {
  const [ref, seen, reduced] = useSeenOnce<HTMLOListElement>();
  const wrap = useRowScroll(maxRows, rows.length, spread);
  if (!rows.length) return <p className="py-6 text-center text-xs text-slate-400">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return wrap(
    <ol ref={ref} className={spread ? 'flex flex-1 flex-col justify-around gap-1' : 'space-y-1'}>
      {rows.map((r, i) => {
        const inner = (
          <>
            <span className={cn('min-w-0 pr-2', labelAlign === 'left' ? 'text-left' : 'text-right')}>
              <span className="block truncate text-xs font-semibold text-slate-700 dark:text-slate-200">{r.label}</span>
              {r.sub && <span className="block truncate text-[10.5px] text-slate-400">{r.sub}</span>}
            </span>
            <span className="min-w-0 border-l border-slate-300 py-1 dark:border-slate-600">
              <span className={cn('block h-3.5 rounded-r-[4px]', i === 0 ? 'bg-brand-600 dark:bg-brand-400' : 'bg-brand-300 dark:bg-brand-500/60')}
                style={{ width: `max(4px, ${(r.value / max) * 100}%)`, ...growFrom('x', 'left', seen, reduced, i) }} />
            </span>
            <span className="pl-2 text-right text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">{r.display ?? compact(r.value)}</span>
          </>
        );
        const title = `${r.label}${r.sub ? ` (${r.sub})` : ''}: ${r.display ?? compact(r.value)}${unit ? ` ${unit}` : ''}`;
        const grid = { gridTemplateColumns: `minmax(0,${labelWidth}) minmax(0,1fr) auto` };
        return (
          <li key={r.id}>
            {onPick ? (
              <button type="button" onClick={() => onPick(r.id)} title={title} style={grid} className="grid w-full items-center rounded-md text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">{inner}</button>
            ) : <div title={title} style={grid} className="grid items-center">{inner}</div>}
          </li>
        );
      })}
    </ol>
  );
}

export interface StackRow { id: string; label: string; sub?: string | null; parts: number[] }

/** Horizontal stacked bars on a shared scale, 2px between parts; totals at the end. */
export function StackedBars({ rows, series, onPick, labelWidth = '8.5rem', total, empty = 'Nothing to show yet', maxRows }: {
  rows: StackRow[]; series: Series[]; onPick?: (id: string) => void; labelWidth?: string;
  /** Text after the bar; defaults to the sum. */
  total?: (r: StackRow) => string;
  empty?: string;
  /** Rows in view; the rest scroll inside a box that height. */
  maxRows?: number;
}) {
  const [ref, seen, reduced] = useSeenOnce<HTMLOListElement>();
  const wrap = useRowScroll(maxRows, rows.length);
  if (!rows.length) return <p className="py-6 text-center text-xs text-slate-400">{empty}</p>;
  const sum = (r: StackRow) => r.parts.reduce((n, v) => n + v, 0);
  const max = Math.max(...rows.map(sum), 1);
  const grid = { gridTemplateColumns: `minmax(0,${labelWidth}) minmax(0,1fr)` };
  return (
    <div className="space-y-2.5">
      <Legend series={series} />
      {wrap(
      <ol ref={ref} className="space-y-1">
        {rows.map((r, ri) => {
          const all = sum(r);
          const title = `${r.label}: ${series.map((s, i) => `${s.label} ${r.parts[i]}`).join(', ')}`;
          const inner = (
            <>
              <span className="min-w-0 pr-2 text-right">
                <span className="block truncate text-xs font-semibold text-slate-700 dark:text-slate-200">{r.label}</span>
                {r.sub && <span className="block truncate text-[10.5px] text-slate-400">{r.sub}</span>}
              </span>
              <span className="flex min-w-0 items-center gap-2 border-l border-slate-300 py-1 dark:border-slate-600">
                <span className="flex h-[18px] gap-[2px] overflow-hidden" style={{ width: `${Math.max(1.5, (all / max) * 84)}%`, ...growFrom('x', 'left', seen, reduced, ri) }}>
                  {r.parts.map((v, i) => {
                    if (!v) return null;
                    const s = SERIES[series[i].key];
                    const plotPct = (v / max) * 84;
                    const last = r.parts.slice(i + 1).every((x) => !x);
                    return (
                      <span key={series[i].key} className={cn('flex min-w-0 items-center justify-center overflow-hidden whitespace-nowrap text-[10px] font-bold tabular-nums', s.fill, s.ink, last && 'rounded-r-[4px]')}
                        style={{ flexGrow: v, flexBasis: 0 }}>
                        {plotPct >= INLINE_LABEL_MIN_PCT ? <span style={fadeAfter(seen, reduced, ri)}>{v}</span> : null}
                      </span>
                    );
                  })}
                </span>
                <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">{total ? total(r) : compact(all)}</span>
              </span>
            </>
          );
          return (
            <li key={r.id}>
              {onPick ? (
                <button type="button" onClick={() => onPick(r.id)} title={title} style={grid} className="grid w-full items-center rounded-md text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">{inner}</button>
              ) : <div title={title} style={grid} className="grid items-center">{inner}</div>}
            </li>
          );
        })}
      </ol>,
      )}
    </div>
  );
}


/** One whole split into parts on a 100% scale, 2px between parts, rounded ends. */
export function ShareBar({ parts, series, className = 'h-2' }: { parts: number[]; series: Series[]; className?: string }) {
  const [ref, seen, reduced] = useSeenOnce<HTMLSpanElement>();
  const total = parts.reduce((n, v) => n + v, 0);
  if (!total) return <span className={cn('block rounded-full', SERIES.open.fill, className)} />;
  return (
    <span ref={ref} className="block">
    <span className={cn('flex gap-[2px] overflow-hidden rounded-full', className)} role="img"
      style={growFrom('x', 'left', seen, reduced)}
      aria-label={series.map((s, i) => `${s.label} ${parts[i]}`).join(', ')}>
      {parts.map((v, i) => (v ? <span key={series[i].key} className={SERIES[series[i].key].fill} style={{ flexGrow: v, flexBasis: 0 }} /> : null))}
    </span>
    </span>
  );
}

/** A round axis top and step for a maximum: steps of 1, 2 or 5 times a power of ten. `whole` keeps steps at 1 or more, for counts. */
export function niceScale(max: number, ticks = 4, whole = false) {
  const raw = Math.max(max, 1) / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const step = whole ? Math.max(1, nice) : nice;
  return { top: Math.ceil(Math.max(max, 1) / step) * step, step };
}

/** How many of a best-first ranking get their own colour: up to `slots`, but a tie at the cut stays grey as a group, so no side is coloured over an equal one. */
export function colouredCount(sortedValues: number[], slots: number): number {
  if (sortedValues.length <= slots || sortedValues[slots - 1] !== sortedValues[slots]) return Math.min(slots, sortedValues.length);
  const cut = sortedValues[slots];
  return sortedValues.findIndex((v) => v === cut);
}

/** Sides listed in a line chart's hover box before the rest fold into "and N more". */
export const LINE_TIP_ROWS = 10;

export interface LineSeries { id: string; label: string; values: number[]; key: SeriesKey; emphasis?: boolean }

// Room for the end labels on the right, the minimum gap between them, and the draw-in time on first view.
const LINE_LABEL_W = '9.5rem';
const LINE_LABEL_GAP = 22;
/** Below this chart width the end labels move under the plot, so the lines get the full width on phones. */
const LINE_COMPACT_BELOW = 480;
const LINE_DRAW_MS = 1200;
// Line colour as text colour, so a series' stroke and its gradient fill share one value.
const LINE_COLOUR: Partial<Record<SeriesKey, string>> = {
  cat1: 'text-[#257de0] dark:text-[#338ced]', cat2: 'text-[#f47230] dark:text-[#e76624]', cat3: 'text-[#00b894] dark:text-[#00a888]',
  cat4: 'text-[#f2a600] dark:text-[#d28e05]', cat5: 'text-[#ee7fac] dark:text-[#e24d8b]', cat6: 'text-[#008a17] dark:text-[#0aac23]', cat7: 'text-[#6a4ce2] dark:text-[#9887ef]',
  rest: 'text-slate-300 dark:text-slate-600',
};

/**
 * A smooth S-curve through each point, easing flat into and out of it (horizontal tangents). It passes exactly
 * through every value and, between two points, never goes outside them, so a running total never seems to dip.
 */
function smoothPath(pts: Array<[number, number]>): string {
  if (!pts.length) return '';
  let path = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], dx = (x1 - x0) / 2;
    path += ` C${x0 + dx},${y0} ${x1 - dx},${y1} ${x1},${y1}`;
  }
  return path;
}

/**
 * True once the element has been on screen (and stays true); immediately true, with no animation, when motion
 * is reduced. A callback ref, so it attaches whenever the element appears (e.g. after its data loads).
 */
export function useSeenOnce<T extends Element>() {
  const [el, ref] = useState<T | null>(null);
  const [reduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const [seen, setSeen] = useState(reduced);
  useEffect(() => {
    if (!el || seen) return;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    // Fires once the element's top is a little way into the screen: visible rows never sit collapsed, and a chart
    // taller than the screen still triggers (a share-visible threshold would never be reached).
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0, rootMargin: '0px 0px -10% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen]);
  return [ref, seen, reduced] as const;
}

/** Smooth lines over ordered steps (days). Emphasised series get markers and an end label (hover it to follow that line); others are thin context. Draws in on first view. */
/** Least share of the y-axis kept clear above the highest value. */
const LINE_HEADROOM = 0.1;

export function LineChart({ x, series, height = 260, unit = '' }: {
  x: Array<{ label: string; sub?: string }>; series: LineSeries[]; height?: number; unit?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  // A side singled out from its label: its line stays full strength, the rest fade.
  const [focus, setFocus] = useState<string | null>(null);
  const dim = (id: string) => focus != null && focus !== id;
  const [ref, seen, reduced] = useSeenOnce<HTMLDivElement>();
  const box = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setCompact(e.contentRect.width < LINE_COMPACT_BELOW));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const labelRoom = compact ? '0.5rem' : LINE_LABEL_W;
  const toggle = (id: string) => setFocus((f) => (f === id ? null : id));
  const n = x.length;
  // A peak at (or near) the top gets one more step, so a flat or peaking line never rides the top edge.
  const peak = Math.max(0, ...series.flatMap((s) => s.values));
  const scale = niceScale(peak);
  const step = scale.step;
  const top = peak > 0 && scale.top - peak < scale.top * LINE_HEADROOM ? scale.top + step : scale.top;
  const xp = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
  const yp = (v: number) => 100 - (v / top) * 100;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const strong = series.filter((s) => s.emphasis);
  const ordered = [...series].sort((a, b) => Number(!!a.emphasis) - Number(!!b.emphasis));
  const labels = strong.map((s) => ({ s, y: (yp(s.values[n - 1] ?? 0) / 100) * height })).sort((a, b) => a.y - b.y);
  labels.forEach((l, i) => { if (i > 0 && l.y - labels[i - 1].y < LINE_LABEL_GAP) l.y = labels[i - 1].y + LINE_LABEL_GAP; });
  const atHover = hover == null ? [] : [...series].sort((a, b) => (b.values[hover] ?? 0) - (a.values[hover] ?? 0));
  // Places gained or lost between the first step and the last (rank = 1 + sides strictly ahead).
  const rankAt = (s: LineSeries, i: number) => 1 + series.filter((o) => (o.values[i] ?? 0) > (s.values[i] ?? 0)).length;
  // Measured from the first step that separates anyone; an all-level start is no place to move from.
  const from = Math.max(0, x.findIndex((_, i) => new Set(series.map((s) => s.values[i] ?? 0)).size > 1));
  const moved = (s: LineSeries) => (n - 1 > from ? rankAt(s, from) - rankAt(s, n - 1) : 0);
  const focused = focus ? series.find((x) => x.id === focus) : undefined;
  const reveal = { clipPath: seen ? 'inset(0 0 0 0)' : 'inset(0 100% 0 0)', transition: reduced ? 'none' : `clip-path ${LINE_DRAW_MS}ms cubic-bezier(0.22, 1, 0.36, 1)` };
  // Beside the plot a chip follows hover; under it (phones) a tap toggles, since taps also fire hover and focus.
  const chipEvents = (id: string) => (compact ? { onClick: () => toggle(id) }
    : { onMouseEnter: () => setFocus(id), onMouseLeave: () => setFocus(null), onFocus: () => setFocus(id), onBlur: () => setFocus(null) });
  const chipCls = (id: string) => cn('flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[11px] shadow-sm ring-1 transition-opacity duration-500 dark:bg-slate-900',
    focus === id ? 'ring-slate-400 dark:ring-slate-400' : 'ring-slate-200 dark:ring-slate-700', dim(id) && 'opacity-50');
  const chipBody = (s: LineSeries) => (
    <>
      <span className={cn('h-2 w-2 rounded-full', SERIES[s.key].fill)} aria-hidden />
      <span className="font-semibold text-slate-800 dark:text-slate-100">{s.label}</span>
      <span className="font-bold tabular-nums text-slate-900 dark:text-white">{s.values[n - 1] ?? 0}</span>
      {moved(s) !== 0 && (
        <span className="inline-flex items-center text-[10px] font-semibold tabular-nums text-slate-500 dark:text-slate-400"
          title={`${moved(s) > 0 ? 'Up' : 'Down'} ${Math.abs(moved(s))} ${Math.abs(moved(s)) === 1 ? 'place' : 'places'} since ${x[0].label}`}>
          {moved(s) > 0 ? <ArrowUp size={10} strokeWidth={2.5} aria-hidden /> : <ArrowDown size={10} strokeWidth={2.5} aria-hidden />}{Math.abs(moved(s))}
        </span>
      )}
    </>
  );

  return (
    <div ref={ref} className="select-none"><div ref={box}>
      <div className="relative mt-4" style={{ height, marginLeft: '2.25rem', marginRight: labelRoom }}>
        {/* Alternate faint bands, so each step between days reads as its own stretch. */}
        {Array.from({ length: Math.max(0, n - 1) }, (_, i) => i).filter((i) => i % 2 === 1).map((i) => (
          <span key={`band-${i}`} className="absolute inset-y-0 bg-slate-50 dark:bg-slate-800/25" style={{ left: `${xp(i)}%`, width: `${xp(i + 1) - xp(i)}%` }} aria-hidden />
        ))}
        {ticks.map((t) => (
          <div key={t} className={cn('absolute inset-x-0', t === 0 ? 'border-t border-slate-300 dark:border-slate-600' : 'border-t border-dashed border-slate-200/80 dark:border-slate-800')} style={{ top: `${yp(t)}%` }}>
            <span className="absolute -left-9 w-7 -translate-y-1/2 text-right text-[10px] tabular-nums text-slate-400">{t}</span>
          </div>
        ))}
        {/* Everything drawn on the plot reveals left to right on first view. */}
        <div className="absolute inset-0" style={reveal}>
          <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {focused && (
              <>
                <defs>
                  <linearGradient id="line-focus-fill" x1="0" y1="0" x2="0" y2="1" className={LINE_COLOUR[focused.key]}>
                    <stop offset="0%" stopColor="currentColor" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <path d={`${smoothPath(focused.values.map((v, i): [number, number] => [xp(i), yp(v)]))} L${xp(n - 1)},100 L${xp(0)},100 Z`} fill="url(#line-focus-fill)" />
              </>
            )}
            {ordered.map((s) => (
              <path key={s.id} d={smoothPath(s.values.map((v, i): [number, number] => [xp(i), yp(v)]))} fill="none" stroke="currentColor"
                className={cn(LINE_COLOUR[s.key] ?? LINE_COLOUR.rest, 'transition-opacity duration-200')} opacity={dim(s.id) ? 0.15 : 1}
                strokeWidth={focus === s.id ? 4 : s.emphasis ? 3 : 1.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
          {strong.flatMap((s) => s.values.map((v, i) => {
            const last = i === n - 1;
            const big = hover === i || focus === s.id || last;
            return (
              <span key={`${s.id}-${i}`} style={{ left: `${xp(i)}%`, top: `${yp(v)}%` }} aria-hidden
                className={cn('absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-150', big ? 'h-3 w-3' : 'h-2.5 w-2.5', dim(s.id) && 'opacity-15',
                  last ? cn(SERIES[s.key].fill, 'ring-2 ring-white dark:ring-slate-900') : cn('border-2 border-current bg-white dark:bg-slate-900', LINE_COLOUR[s.key]))} />
            );
          }))}
        </div>
        {!compact && labels.map(({ s, y }, i) => (
          <button key={s.id} type="button" {...chipEvents(s.id)} aria-label={`Follow ${s.label}`}
            className={cn('absolute left-full z-10 ml-3 -translate-y-1/2', chipCls(s.id))}
            style={{ top: y, opacity: seen ? 1 : 0, transition: reduced ? 'none' : undefined, transitionDelay: seen && !reduced ? `${LINE_DRAW_MS * 0.7 + i * 80}ms` : '0ms' }}>
            {chipBody(s)}
          </button>
        ))}
        {hover != null && (
          <>
            <span className="pointer-events-none absolute inset-y-0 border-l border-dashed border-slate-400/70" style={{ left: `${xp(hover)}%` }} aria-hidden />
            <div className={cn('pointer-events-none absolute top-0 z-10 w-48 rounded-lg border border-slate-200 bg-white/95 p-2.5 text-[11px] shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95',
              xp(hover) > 60 ? '-ml-3 -translate-x-full' : 'ml-3')} style={{ left: `${xp(hover)}%` }}>
              <div className="mb-1.5 flex items-baseline justify-between gap-2 border-b border-slate-100 pb-1.5 dark:border-slate-800">
                <span className="font-semibold text-slate-800 dark:text-slate-100">{x[hover].label}</span>
                {x[hover].sub && <span className="text-slate-400">{x[hover].sub}</span>}
              </div>
              {atHover.slice(0, LINE_TIP_ROWS).map((s) => (
                <div key={s.id} className="flex items-center gap-1.5 py-px">
                  <span className={cn('h-2 w-2 rounded-full', SERIES[s.key].fill)} aria-hidden />
                  <span className={cn('flex-1 truncate', s.emphasis ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-500')}>{s.label}</span>
                  <span className="tabular-nums text-slate-700 dark:text-slate-200">{s.values[hover] ?? 0}{unit && ` ${unit}`}</span>
                </div>
              ))}
              {atHover.length > LINE_TIP_ROWS && (
                <div className="mt-1 border-t border-slate-100 pt-1 text-slate-400 dark:border-slate-800">
                  and {atHover.length - LINE_TIP_ROWS} more on {Math.max(...atHover.slice(LINE_TIP_ROWS).map((s) => s.values[hover] ?? 0))}{unit && ` ${unit}`} or less
                </div>
              )}
            </div>
          </>
        )}
        <div className="absolute inset-0 flex">
          {x.map((d, i) => (
            <button key={i} type="button" className="h-full flex-1 focus:outline-none" aria-label={`${d.label}: ${series.map((s) => `${s.label} ${s.values[i] ?? 0}`).join(', ')}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)} />
          ))}
        </div>
      </div>
      <div className="relative mt-2 h-9 text-xs" style={{ marginLeft: '2.25rem', marginRight: labelRoom }}>
        {x.map((d, i) => (
          <span key={i} className={cn('absolute whitespace-nowrap leading-tight', n > 1 && i === 0 ? 'text-left' : n > 1 && i === n - 1 ? '-translate-x-full text-right' : '-translate-x-1/2 text-center')}
            style={{ left: `${xp(i)}%` }}>
            <span className={cn('block text-[13px] font-bold', hover === i ? 'text-brand-700 dark:text-brand-300' : 'text-slate-800 dark:text-slate-100')}>{d.label}</span>
            {d.sub && <span className="block text-slate-500 dark:text-slate-400">{d.sub}</span>}
          </span>
        ))}
      </div>
      {compact && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Sides, tap to follow a line">
          {[...strong].sort((p, q) => (q.values[n - 1] ?? 0) - (p.values[n - 1] ?? 0)).map((s) => (
            <li key={s.id}><button type="button" {...chipEvents(s.id)} aria-label={`Follow ${s.label}`} aria-pressed={focus === s.id} className={chipCls(s.id)}>{chipBody(s)}</button></li>
          ))}
        </ul>
      )}
    </div></div>
  );
}

export interface ColumnBin { label: string; value: number; tip?: string }

/** Vertical columns over ordered bins (a histogram when `touching`). The peak is solid and labelled; others show on hover. */
/** Columns a chart fits before it keeps that width per column and scrolls sideways instead of squeezing. */
export const COLUMNS_IN_VIEW = 12;
/** Narrowest a scrolling column gets, so a short name like KTU28 stays readable on a phone. */
const MIN_COLUMN_PX = 48;

export function Columns({ bins, height = 150, unit = '', touching = false, labelAll = false, fill = false, empty = 'Nothing to show yet', maxCols, xTitle, yTitle }: {
  bins: ColumnBin[]; height?: number; unit?: string; touching?: boolean;
  /** Axis names, for charts where both axes are counts (athletes up, matches along). */
  xTitle?: string; yTitle?: string;
  /** Grow to fill the card's body (height becomes the minimum), so a stretched card has no gap. */
  fill?: boolean;
  /** Print every column's value, for a few close categories; otherwise only the peak shows until hovered. */
  labelAll?: boolean; empty?: string;
  /** Columns in view; past this the chart scrolls sideways, the axis staying put. */
  maxCols?: number;
}) {
  const [ref, seen, reduced] = useSeenOnce<HTMLDivElement>();
  const peak = Math.max(0, ...bins.map((b) => b.value));
  if (!peak) return <p className="py-6 text-center text-xs text-slate-400">{empty}</p>;
  // Counts get whole-number ticks; averages keep fractional ones.
  const { top, step } = niceScale(peak, 3, bins.every((b) => Number.isInteger(b.value)));
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const scrolls = !!maxCols && bins.length > maxCols;
  const plotH = fill ? { minHeight: height } : { height };
  const gaps = touching ? 'gap-[2px]' : 'gap-2 px-1';
  return (
    <div className={cn('flex flex-col', fill && 'h-full')}>
    {/* One key line above the plot, like a legend, instead of loose axis titles. */}
    {(yTitle || xTitle) && (
      <div className="mb-4 flex flex-wrap gap-x-7 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        {yTitle && <span className="inline-flex items-center gap-1.5"><span className="h-3 w-2 rounded-t-[2px] bg-brand-300 dark:bg-brand-500/60" aria-hidden /><span>Bar height: <b className="font-semibold text-slate-700 dark:text-slate-200">{yTitle}</b></span></span>}
        {xTitle && <span>Along the bottom: <b className="font-semibold text-slate-700 dark:text-slate-200">{xTitle}</b></span>}
      </div>
    )}
    <div ref={ref} className={cn('flex', fill && 'flex-1')}>
      {/* Axis numbers sit outside the scroller, so they stay visible while the columns scroll. */}
      <div className="flex w-7 shrink-0 flex-col" aria-hidden>
        <div className={cn('relative', fill && 'flex-1')} style={plotH}>
          {ticks.map((t) => (
            <span key={t} className="absolute left-0 w-6 translate-y-1/2 text-right text-[10px] tabular-nums text-slate-400" style={{ bottom: `${(t / top) * 100}%` }}>{t}</span>
          ))}
        </div>
        <span className={cn('invisible mt-1 text-[10.5px]', scrolls && 'pb-2')}>0</span>
      </div>
      <div className={cn('flex min-w-0 flex-1 flex-col', scrolls && 'overflow-x-auto overscroll-x-contain pb-2')}>
        <div className={cn('flex flex-col', fill && 'flex-1')} style={scrolls ? { minWidth: `max(${(bins.length / maxCols!) * 100}%, ${bins.length * MIN_COLUMN_PX}px)` } : undefined}>
          <div className={cn('relative', fill && 'flex-1')} style={plotH}>
            {ticks.map((t) => (
              <div key={t} className={cn('absolute inset-x-0 border-t', t === 0 ? 'border-slate-300 dark:border-slate-600' : 'border-slate-100 dark:border-slate-800')} style={{ bottom: `${(t / top) * 100}%` }} />
            ))}
            <div className={cn('absolute inset-0 flex items-end', gaps)}>
              {bins.map((b, bi) => {
                const isPeak = b.value === peak;
                return (
                  <div key={b.label} className="group relative flex h-full min-w-0 flex-1 items-end justify-center" title={b.tip ?? `${b.label}: ${b.value}${unit ? ` ${unit}` : ''}`}>
                    <span className={cn('w-full rounded-t-[4px]', !touching && 'max-w-10', isPeak ? 'bg-brand-600 dark:bg-brand-400' : 'bg-brand-300 group-hover:bg-brand-400 dark:bg-brand-500/60')}
                      style={{ height: `${(b.value / top) * 100}%`, ...growFrom('y', 'bottom', seen, reduced, bi) }} />
                    <span className={cn('absolute text-[10.5px] font-semibold tabular-nums text-slate-700 transition-opacity dark:text-slate-200', isPeak || labelAll ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}
                      style={{ bottom: `calc(${(b.value / top) * 100}% + 2px)`, ...(isPeak || labelAll ? fadeAfter(seen, reduced, bi) : {}) }}>{b.value}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className={cn('mt-1 flex', gaps)}>
            {bins.map((b) => <span key={b.label} className="min-w-0 flex-1 truncate text-center text-[10.5px] text-slate-500 dark:text-slate-400" title={b.label}>{b.label}</span>)}
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

export interface RadarSeries { id: string; label: string; values: number[]; tone: string; dashed?: boolean }

// Radar layout in its own units: a landscape canvas (extra width is room for the labels at the sides, not a bigger
// circle), the room kept above and below for labels, and the grid rings.
const RADAR_W = 600;
const RADAR_H = 400;
const RADAR_LABEL_ROOM = 48;
const RADAR_RINGS = [25, 50, 75, 100];

/**
 * One shape per series over the same axes (0 to 100): a profile you read by its outline. The first series is
 * filled; dashed series are outlines for comparison. Grows out from the centre on first view.
 */
export function RadarChart({ axes, series, unit = '%' }: {
  axes: Array<{ label: string; icon?: string | null }>; series: RadarSeries[]; unit?: string;
}) {
  const [ref, seen, reduced] = useSeenOnce<HTMLDivElement>();
  const n = axes.length;
  const cx = RADAR_W / 2;
  const cy = RADAR_H / 2;
  const r = cy - RADAR_LABEL_ROOM;
  const at = (i: number, v: number) => {
    const a = (-90 + (i * 360) / n) * (Math.PI / 180);
    return [cx + r * (v / 100) * Math.cos(a), cy + r * (v / 100) * Math.sin(a)] as const;
  };
  const poly = (vals: number[]) => vals.map((v, i) => at(i, Math.max(0, Math.min(100, v))).join(',')).join(' ');
  return (
    <div ref={ref} className="relative mx-auto aspect-[3/2] w-full max-w-[640px]">
      <svg viewBox={`0 0 ${RADAR_W} ${RADAR_H}`} className="h-full w-full overflow-visible" role="img"
        aria-label={series.map((s) => `${s.label}: ${axes.map((a, i) => `${a.label} ${Math.round(s.values[i])}${unit}`).join(', ')}`).join('. ')}>
        {RADAR_RINGS.map((ring) => (
          <polygon key={ring} points={poly(axes.map(() => ring))} fill="none" className="stroke-slate-200 dark:stroke-slate-700" strokeWidth={1} />
        ))}
        {axes.map((_, i) => { const [x, y] = at(i, 100); return <line key={i} x1={cx} y1={cy} x2={x} y2={y} className="stroke-slate-200 dark:stroke-slate-700" strokeWidth={1} />; })}
        {RADAR_RINGS.map((ring) => { const [x, y] = at(0, ring); return <text key={`t${ring}`} x={x + 4} y={y + 3} className="fill-slate-400 text-[9px]">{ring}{unit}</text>; })}
        <g style={{ transform: seen ? 'none' : 'scale(0)', transformOrigin: `${cx}px ${cy}px`, transition: grow('transform', reduced) }}>
          {[...series].reverse().map((s) => (
            <g key={s.id} className={s.tone}>
              <polygon points={poly(s.values)} fill={s.dashed ? 'none' : 'currentColor'} fillOpacity={0.14} stroke="currentColor" strokeWidth={s.dashed ? 1.5 : 2.25}
                strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" />
              {!s.dashed && s.values.map((v, i) => {
                const [x, y] = at(i, Math.max(0, Math.min(100, v)));
                return <circle key={i} cx={x} cy={y} r={3.5} fill="currentColor" className="stroke-white dark:stroke-slate-900" strokeWidth={1.5}><title>{`${axes[i].label}: ${Math.round(v)}${unit}`}</title></circle>;
              })}
            </g>
          ))}
        </g>
      </svg>
      {axes.map((a, i) => {
        const [x, y] = at(i, 124);
        const align = Math.abs(x - cx) < 6 ? '-translate-x-1/2 text-center' : x > cx ? 'text-left' : '-translate-x-full text-right';
        return (
          // Phones: just the icon at each spoke (names would run off the card); the name shows on hover.
          <span key={a.label} title={a.label} className={cn('absolute -translate-y-1/2 whitespace-nowrap text-[10.5px] font-semibold leading-tight text-slate-600 dark:text-slate-300', a.icon ? 'max-sm:-translate-x-1/2 max-sm:text-center' : '', align)}
            style={{ left: `${(x / RADAR_W) * 100}%`, top: `${(y / RADAR_H) * 100}%` }}>
            {a.icon && <span className="sm:mr-0.5" aria-hidden>{a.icon}</span>}<span className={a.icon ? 'max-sm:hidden' : ''}>{a.label}</span>
          </span>
        );
      })}
    </div>
  );
}
