import { ChevronLeft } from 'lucide-react';
import { EVENT_STATS_MIN_COHORT, type EventStatsBoard, type EventStatsCount, type EventStatsRecord } from '@semp/shared';
import { MODAL_BTN_CHIP, cn } from '../../../components/ui';
import { RankBadge } from '../../../components/RankBadge';
import { REC_LOST, REC_MUTED, REC_WON } from '../../../components/GroupTables';

// Pieces shared by the three Stats tabs.

export const CARD = 'min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
export const MUTED = 'text-xs text-slate-500 dark:text-slate-400';
export const LINK_CHIP = 'ml-auto inline-flex items-center gap-0.5 text-xs font-bold text-brand-700 hover:underline dark:text-brand-300';
export const ROW_BTN = 'w-full text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/30';
export const HEAD_CELL = 'text-[11px] font-bold uppercase tracking-wide text-slate-400';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const winPct = (r: EventStatsRecord) => (r.played ? Math.round((r.won / r.played) * 100) : null);

export function CardHead({ icon, title, action }: { icon: React.ReactNode; title: string; action?: React.ReactNode }) {
  return (
    <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
      <span className="text-brand-600 dark:text-brand-300" aria-hidden>{icon}</span>
      <h2 className="text-sm font-black text-slate-800 dark:text-slate-100">{title}</h2>
      {action}
    </header>
  );
}

/** Back from a drill-down to the tab's list. */
export function BackChip({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={MODAL_BTN_CHIP}><ChevronLeft size={14} />{label}</button>;
}

/** W-D-L in the standings colours. */
export function RecordLine({ r }: { r: EventStatsRecord }) {
  return (
    <span className={cn('inline-flex gap-1.5 text-xs font-semibold tabular-nums', REC_MUTED)}>
      <span className={REC_WON}>{r.won}W</span><span>{r.drawn}D</span><span className={REC_LOST}>{r.lost}L</span>
    </span>
  );
}

/** A figure tile on a white card. */
export function Figure({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
      <div className="truncate text-lg font-black tabular-nums text-slate-800 dark:text-slate-100">{value}</div>
      <div className="text-[11px] font-semibold leading-tight text-slate-500 dark:text-slate-400">{label}</div>
    </div>
  );
}

/** Thin progress bar: official results out of all matches. */
export function Meter({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} title={`${done} of ${total} official`}>
      <span className="block h-full rounded-full bg-brand-600 dark:bg-brand-400" style={{ width: `${pct}%` }} />
    </span>
  );
}

const fmt = (b: EventStatsBoard, v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}${b.percent ? '%' : b.unit ? ` ${b.unit}` : ''}`;

export function Board({ board }: { board: EventStatsBoard }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-100 dark:border-slate-800">
      <div className="flex items-baseline justify-between gap-2 px-3 pt-2.5">
        <h4 className="truncate text-[13px] font-bold text-slate-700 dark:text-slate-200">{board.label}</h4>
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{board.short}</span>
      </div>
      <ol className="px-1.5 pb-1.5 pt-1">
        {board.leaders.map((l, i, all) => (
          <li key={l.user_id} className={cn('flex items-center gap-2 rounded-lg px-1.5 py-1.5', i === 0 && 'bg-amber-50/60 dark:bg-amber-500/5')}>
            <RankBadge pos={sharedRanks(all.map((x) => x.value))[i]} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{l.name}</span>
              <span className="block truncate text-[11px] text-slate-400">{[l.team, plural(l.matches, 'match', 'matches')].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{fmt(board, l.value)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** One labelled bar per row, one hue; the count and share sit beside it. */
export function Bars({ rows, total }: { rows: EventStatsCount[]; total: number }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => {
        const share = total ? Math.round((r.count / total) * 100) : 0;
        return (
          <li key={r.label} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-xs" title={`${r.label}: ${r.count} (${share}%)`}>
            <span className="truncate font-semibold text-slate-600 dark:text-slate-300">{r.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <span className="block h-full rounded-full bg-brand-600 dark:bg-brand-400" style={{ width: `${(r.count / max) * 100}%` }} />
            </span>
            <span className="text-right font-bold tabular-nums text-slate-700 dark:text-slate-200">{r.count} <span className="font-semibold text-slate-400">{share}%</span></span>
          </li>
        );
      })}
    </ul>
  );
}

export function PeopleBlock({ title, answered, rows, note }: { title: string; answered: number; rows: EventStatsCount[] | null; note?: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-bold text-slate-700 dark:text-slate-200">{title}</h3>
        {note && <span className={MUTED}>{note}</span>}
      </div>
      {rows ? <Bars rows={rows} total={answered} /> : (
        <p className={MUTED}>Shows once {EVENT_STATS_MIN_COHORT} athletes have added it ({answered} so far).</p>
      )}
    </div>
  );
}

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};
export const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Equal values share a rank (1, 1, 3), so a tie never looks like a win. Values come sorted. */
export function sharedRanks(values: Array<string | number>): number[] {
  const out: number[] = [];
  values.forEach((v, i) => out.push(i > 0 && v === values[i - 1] ? out[i - 1] : i + 1));
  return out;
}

export interface LeaderRow { id: string; name: string; sub?: string | null; value: string; avatar?: { name: string; short: string | null } }

/** A small "who leads at X" card; `hint` says how it is counted; rows open the entity when `onPick` is given. */
export function LeaderCard({ title, hint, rows, onPick, empty = 'Nobody yet', ranked = true }: {
  title: string; hint?: string; rows: LeaderRow[]; onPick?: (id: string) => void; empty?: string;
  /** false: a plain list, for rows that can't fairly be ordered against each other. */
  ranked?: boolean;
}) {
  const ranks = sharedRanks(rows.map((r) => r.value));
  return (
    <div className={cn(CARD, 'p-3')}>
      <h3 className={cn('px-1', !hint && 'pb-1.5', HEAD_CELL)}>{title}</h3>
      {hint && <p className="px-1 pb-1.5 text-[11px] leading-snug text-slate-400">{hint}</p>}
      {rows.length === 0 ? <p className={cn('px-1 py-2', MUTED)}>{empty}</p> : (
        <ol>
          {rows.map((r, i) => {
            const body = (
              <>
                {ranked ? <RankBadge pos={ranks[i]} /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{r.name}</span>
                  {r.sub && <span className="block truncate text-[11px] text-slate-400">{r.sub}</span>}
                </span>
                <span className="shrink-0 text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{r.value}</span>
              </>
            );
            return (
              <li key={r.id}>
                {onPick ? (
                  <button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">{body}</button>
                ) : <div className="flex items-center gap-2 px-1 py-1.5">{body}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

const FORM_TONE = {
  W: 'bg-emerald-500 text-white',
  D: 'bg-slate-300 text-slate-700 dark:bg-slate-600 dark:text-slate-100',
  L: 'bg-rose-500 text-white',
} as const;

/** W / D / L as a coloured chip; the letter keeps it readable without colour. */
export function OutcomeChip({ o, title }: { o: 'W' | 'D' | 'L'; title?: string }) {
  return <span title={title} className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-black', FORM_TONE[o])}>{o}</span>;
}

/** A card of headline figures. */
export function FactsCard({ figures }: { figures: Array<[string, React.ReactNode]> }) {
  return (
    <section className={cn(CARD, 'grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6')}>
      {figures.map(([label, v]) => <Figure key={label} label={label} value={v} />)}
    </section>
  );
}

/** Horizontal bars for counts, one hue, leader solid; value printed at the bar end. */
export function ValueBars({ rows, unit }: { rows: Array<{ id: string; label: string; sub?: string | null; value: number }>; unit: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="space-y-2">
      {rows.map((r, i) => (
        <li key={r.id} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3 text-xs" title={`${r.label}${r.sub ? ` (${r.sub})` : ''}: ${num(r.value)} ${unit}`}>
          <span className="min-w-0 text-right">
            <span className="block truncate font-semibold text-slate-700 dark:text-slate-200">{r.label}</span>
            {r.sub && <span className="block truncate text-[10px] text-slate-400">{r.sub}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn('h-5 rounded', i === 0 ? 'bg-brand-600 dark:bg-brand-400' : 'bg-brand-200 dark:bg-brand-500/40')} style={{ width: `${Math.max(2, (r.value / max) * 85)}%` }} />
            <span className="shrink-0 font-bold tabular-nums text-slate-600 dark:text-slate-300">{num(r.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
