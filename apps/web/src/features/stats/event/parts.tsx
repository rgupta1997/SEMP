import { useState } from 'react';
import { ChevronLeft, ChevronRight, Star, Users } from 'lucide-react';
import { Sheet } from '../../../components/primitives';
import type { EventStatsBoard, EventStatsRecord, EventStatsStar } from '@semp/shared';
import { MODAL_BTN_CHIP, cn } from '../../../components/ui';
import { RankBadge } from '../../../components/RankBadge';
import { REC_LOST, REC_MUTED, REC_WON } from '../../../components/GroupTables';

// Pieces shared by the three Stats tabs.

// Card look shared with the event dashboard: rounded-2xl surface, a header with an icon tile and a black-weight title.
export const CARD = 'min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
export const CARD_HEAD = 'flex items-center gap-2.5 border-b border-slate-100 px-4 py-3 dark:border-slate-800';
export const CARD_TITLE = 'text-[15px] font-black text-slate-900 sm:text-base dark:text-slate-100';
export const ICON_TILE = 'grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300';
export const MUTED = 'text-xs text-slate-500 dark:text-slate-400';
export const LINK_CHIP = 'ml-auto inline-flex items-center gap-0.5 text-xs font-bold text-brand-700 hover:underline dark:text-brand-300';
export const ROW_BTN = 'w-full text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/30';
export const HEAD_CELL = 'text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const winPct = (r: EventStatsRecord) => (r.played ? Math.round((r.won / r.played) * 100) : null);

export function CardHead({ icon, title, action }: { icon: React.ReactNode; title: string; action?: React.ReactNode }) {
  return (
    <header className={CARD_HEAD}>
      <span className={ICON_TILE} aria-hidden>{icon}</span>
      <h2 className={cn('min-w-0 flex-1', CARD_TITLE)}>{title}</h2>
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
    <div className="flex min-w-0 flex-col justify-center rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/40">
      <div className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-0.5 truncate text-xl font-black tabular-nums text-slate-900 dark:text-white">{value}</div>
    </div>
  );
}

/** Thin progress bar: official results out of all matches. */
/** Progress bar: official results in blue, played-but-awaiting-the-lock (`pending`) in amber after them. */
export function Meter({ done, total, pending = 0, title }: { done: number; total: number; pending?: number; title?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  const pendingPct = total ? Math.min(100 - pct, Math.round((pending / total) * 100)) : 0;
  return (
    <span className="flex h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
      title={title ?? `${done} of ${total} official${pending ? `, ${pending} awaiting the lock` : ''}`}>
      <span className="block h-full bg-brand-600 dark:bg-brand-400" style={{ width: `${pct}%` }} />
      {pendingPct > 0 && <span className="block h-full bg-amber-400 dark:bg-amber-400/80" style={{ width: `${pendingPct}%` }} />}
    </span>
  );
}

const fmt = (b: EventStatsBoard, v: number) => `${Number.isInteger(v) ? v : v.toFixed(1)}${b.percent ? '%' : b.unit ? ` ${b.unit}` : ''}`;

export function Board({ board }: { board: EventStatsBoard }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-100 dark:border-slate-800">
      <div className="flex items-baseline justify-between gap-2 px-3 pt-2.5">
        <h4 className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{board.label}</h4>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{board.short}</span>
      </div>
      <ol className="px-1.5 pb-1.5 pt-1">
        {board.leaders.map((l, i, all) => (
          <li key={l.user_id} className="relative flex items-center gap-2 overflow-hidden rounded-md px-1.5 py-1.5">
            <span className={cn('absolute inset-y-1 left-0 rounded-r-[4px]', i === 0 ? 'bg-brand-200 dark:bg-brand-500/35' : 'bg-slate-200 dark:bg-slate-700/80')}
              style={{ width: `${Math.max(4, (l.value / Math.max(all[0].value, 1e-9)) * 100)}%` }} aria-hidden />
            <span className="relative"><RankBadge pos={sharedRanks(all.map((x) => x.value))[i]} /></span>
            <span className="relative min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{l.name}</span>
              <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{[l.team, plural(l.matches, 'match', 'matches')].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="relative text-sm font-bold tabular-nums text-slate-900 dark:text-white">{fmt(board, l.value)}</span>
          </li>
        ))}
      </ol>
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

export interface LeaderRow {
  id: string; name: string; sub?: string | null; value: string; avatar?: { name: string; short: string | null };
  /** What rows must match to share a rank, when the shown value alone doesn't settle it. */
  tie?: string;
}

/** A standout card's header, matching the report cards: title, then how it is counted. */
export function StandoutHead({ title, hint }: { title: string; hint?: React.ReactNode }) {
  return (
    <div className="px-1 pb-2">
      <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">{title}</h3>
      {hint && <p className="mt-0.5 text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

/** The fixed left slot of a standout row, so rank circles, plain numbers and marks line up. */
export const StandoutSlot = ({ children }: { children: React.ReactNode }) => (
  <span className="grid w-7 shrink-0 place-items-center">{children}</span>
);

/** "5 sports" as a big 5 over a small "sports"; anything else shows as is. */
export function StandoutValue({ value }: { value: string }) {
  const m = /^([\d.,%+-]+)\s+(.+)$/.exec(value);
  return (
    <span className="min-w-[3.5rem] shrink-0 text-right leading-none">
      <b className="block text-xl font-bold tabular-nums text-slate-900 dark:text-white">{m ? m[1] : value}</b>
      {m && <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">{m[2]}</span>}
    </span>
  );
}

/** A small "who leads at X" card; `hint` says how it is counted; rows open the entity when `onPick` is given. */
export function LeaderCard({ title, hint, rows, onPick, empty = 'Nobody yet', ranked = true }: {
  title: string; hint?: string; rows: LeaderRow[]; onPick?: (id: string) => void; empty?: string;
  /** false: a plain list, for rows that can't fairly be ordered against each other. */
  ranked?: boolean;
}) {
  const ranks = sharedRanks(rows.map((r) => r.tie ?? r.value));
  return (
    <div className={cn(CARD, 'p-3')}>
      <StandoutHead title={title} hint={hint} />
      {rows.length === 0 ? <p className={cn('px-1 py-2', MUTED)}>{empty}</p> : (
        <ol>
          {rows.map((r, i) => {
            const body = (
              <>
                <StandoutSlot>{ranked ? <RankBadge pos={ranks[i]} /> : <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />}</StandoutSlot>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold text-slate-900 dark:text-white">{r.name}</span>
                  {r.sub && <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">{r.sub}</span>}
                </span>
                <StandoutValue value={r.value} />
              </>
            );
            return (
              <li key={r.id}>
                {onPick ? (
                  <button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">{body}</button>
                ) : <div className="flex items-center gap-3 px-1 py-2">{body}</div>}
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
    <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {figures.map(([label, v]) => <Figure key={label} label={label} value={v} />)}
    </section>
  );
}

/** Horizontal bars for counts, one hue, leader solid; value printed at the bar end. */
export function ValueBars({ rows, unit, fill = false }: {
  rows: Array<{ id: string; label: string; sub?: string | null; value: number }>; unit: string;
  /** Spread the rows over the parent's full height, for a card stretched to match a taller neighbour. */
  fill?: boolean;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className={fill ? 'flex min-h-full flex-col justify-around gap-4' : 'space-y-2'}>
      {rows.map((r, i) => (
        <li key={r.id} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-3 text-xs" title={`${r.label}${r.sub ? ` (${r.sub})` : ''}: ${num(r.value)} ${unit}`}>
          <span className="min-w-0 text-right">
            <span className="block truncate font-semibold text-slate-700 dark:text-slate-200">{r.label}</span>
            {r.sub && <span className="block truncate text-[10px] text-slate-400">{r.sub}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn(fill ? 'h-5' : 'h-3.5', 'rounded-r-[4px]', i === 0 ? 'bg-brand-600 dark:bg-brand-400' : 'bg-brand-300 dark:bg-brand-500/60')} style={{ width: `${Math.max(2, (r.value / max) * 85)}%` }} />
            <span className="shrink-0 font-bold tabular-nums text-slate-600 dark:text-slate-300">{num(r.value)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A star's name. A shared star gets a "Shared with N more" line that opens everyone level in a sheet,
 * so phones see them too. Names are plain text: a player's own report lives on their profile.
 */
export function StarName({ star, sport, stat, className, sharedClassName, showTeam, sheetTitle, detailOf }: {
  star: EventStatsStar; sport: string; stat: string; className?: string; sharedClassName?: string; showTeam?: boolean; sheetTitle?: string;
  /** A second line per player in the sheet, e.g. the match they did it in. */
  detailOf?: (userId: string) => string | null;
}) {
  const [open, setOpen] = useState(false);
  const all = [{ user_id: star.user_id, name: star.name, team: star.team }, ...star.level];
  return (
    <>
      <span className={cn('mt-0.5 block max-w-full truncate text-left font-bold lg:whitespace-normal text-slate-900 dark:text-white', className)}>
        {star.name}
      </span>
      {star.level.length > 0 && (
        <button type="button" onClick={() => setOpen(true)}
          className={cn('relative z-10 mt-0.5 flex max-w-full items-center gap-1 whitespace-nowrap text-[11px] font-medium leading-4 text-brand-700 lg:hover:underline dark:text-brand-300',
            // Phones have no hover, so it reads as a button there: a filled pill with a chevron.
            'max-lg:mt-1.5 max-lg:w-fit max-lg:rounded-full max-lg:bg-brand-50 max-lg:py-1 max-lg:pl-2 max-lg:pr-1.5 max-lg:ring-1 max-lg:ring-inset max-lg:ring-brand-200 active:bg-brand-100 dark:max-lg:bg-brand-500/15 dark:max-lg:ring-brand-500/30', sharedClassName)}>
          <Users size={12} className="shrink-0" aria-hidden /><span className="truncate lg:overflow-visible">Tied with {star.level.length} {star.level.length === 1 ? 'other player' : 'other players'}</span>
          <ChevronRight size={12} className="shrink-0 lg:hidden" aria-hidden />
        </button>
      )}
      {open && (
        <Sheet size="sm" title={sheetTitle ?? `Shared star in ${sport}`} description={`${all.length} players level on ${stat}, with nothing to split them`} onClose={() => setOpen(false)}>
          <ul className="divide-y divide-slate-100 px-2 pb-3 dark:divide-slate-800">
            {all.map((p) => (
              <li key={p.user_id}>
                <div className="flex w-full items-center gap-3 px-3 py-2.5">
                  <Star size={14} className="shrink-0 fill-[#e0a100] text-[#e0a100]" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                    {detailOf?.(p.user_id) && <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{detailOf(p.user_id)}</span>}
                  </span>
                  {showTeam && p.team && <span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{p.team}</span>}
                </div>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </>
  );
}

/** A sport's icon wearing a gold star: marks the tile as that sport's star player. */
export function StarIcon({ icon }: { icon: string | null }) {
  return (
    <span className="relative grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-base dark:bg-slate-800" aria-hidden>
      {icon || '🏅'}
      <Star size={14} className="absolute -right-1.5 -top-1.5 fill-[#e0a100] text-white drop-shadow-sm dark:text-slate-900" strokeWidth={2.5} />
    </span>
  );
}
