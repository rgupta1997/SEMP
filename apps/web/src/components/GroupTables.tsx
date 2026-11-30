import { useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronRight, Scale } from 'lucide-react';
import { formatPoints, type GroupRanking, type TieResolution } from '@semp/shared';
import { api } from '../lib/api';
import { useApi, useApiMutation } from '../lib/hooks';
import { Badge, Button, Modal, Spinner, Textarea, cn, toast } from './ui';
import { TeamAvatar } from '../features/schedule/ScheduleParts';

// Shared table styling, so pools and the cross-group table read the same.
export const CARD = 'min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
export const HEAD_ROW = 'bg-slate-50/80 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:bg-slate-800/40 dark:text-slate-500';
export const ROW = 'border-t border-slate-100 transition-colors hover:bg-slate-50/60 dark:border-slate-800 dark:hover:bg-slate-800/30';

/** A team in a table: its badge and name. */
function TeamCell({ name, short }: { name: string; short: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <TeamAvatar name={name} short={short} size="sm" />
      <span className="max-w-[12rem] truncate font-semibold text-slate-800 dark:text-slate-100" title={name}>{short || name}</span>
    </span>
  );
}
/** Goal / point difference, signed and coloured. */
function Diff({ v }: { v: number }) {
  return <span className={cn('tabular-nums', v > 0 ? 'text-emerald-600 dark:text-emerald-400' : v < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400')}>{v > 0 ? '+' : ''}{formatPoints(v)}</span>;
}
/** Record colours shared with the overall standings: wins green, losses rose, the rest muted. */
export const REC_MUTED = 'text-slate-500 dark:text-slate-400';
export const REC_WON = 'font-semibold text-emerald-600 dark:text-emerald-400';
export const REC_LOST = 'text-rose-500 dark:text-rose-400';
/** Pts sits off the card edge so it doesn't hug the border. */
const PTS_CELL = 'py-2 pl-2 pr-5 text-center';
const NUM = 'px-2 py-2 text-center tabular-nums';
/** Points, the column people read first. */
export function Pts({ v }: { v: number }) {
  return <span className="inline-grid min-w-8 place-items-center rounded-md bg-brand-50 px-1.5 py-0.5 text-[13px] font-black tabular-nums text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">{formatPoints(v)}</span>;
}

// Group / league tables of one draw, ranked exactly as advancement and the overall
// table rank them. Teams the tie-breakers can't separate are ordered here by hand,
// with a reason, and that order feeds both the knockout slots and the placings.

interface TableRow {
  entity_id: string; name: string; short_name: string | null; rank: number;
  played: number; won: number; drawn: number; lost: number; points: number; score_for: number; score_against: number;
  /** Kho kho's average difference time, seconds. */
  adt?: number | null;
  adt_estimated?: boolean;
  frames_won?: number;
  ball_diff?: number;
  /** Volleyball / throwball: won / lost, 'max' when nothing was lost, null when nothing played. */
  set_quotient?: Quotient;
  point_quotient?: Quotient;
  /** Results entered as a final score only, so left out of the points quotient. */
  point_quotient_missing?: number;
}
type Quotient = number | 'max' | null;
interface PoolTable {
  pool: number | null; label: string; complete: boolean; rows: TableRow[]; ties: string[][];
  /** Ties that hold something up. Absent from an older API: every tie counts. */
  open_ties?: string[][];
  /** Teams level on points and what put one above the other. Absent from an older API. */
  separations?: Array<{ above: string; below: string; by: string; detail: string | null }>;
}
const openTiesOf = (p: PoolTable) => p.open_ties ?? p.ties;
export interface DrawTables {
  sport: string | null;
  stages: Array<{ stage: number; ranking: GroupRanking & { labels: string[] }; pools: PoolTable[] }>;
  placing_ties: Array<{ stage: number; entities: string[]; from: number; to: number }>;
  cross_group: CrossGroup[];
  resolutions: TieResolution[];
  names: Record<string, string>;
}

interface CrossGroup {
  stage: number;
  kind: 'placings' | 'semi_losers';
  rows: Array<Omit<TableRow, 'rank'> & { pool: string; place: number | null }>;
  /** Between rows[i] and rows[i + 1]: what separated them, or null = still level. */
  decided_by: Array<string | null>;
}

export const tablesPath = (drawId: string) => `/tournament-disciplines/${drawId}/standings-tables`;
/** Results land from other devices (officials scoring), so tables refresh on their own. */
export const TABLES_REFRESH_MS = 15_000;

/** How many group ties on this draw are waiting for a hand-picked order. */
// Only a tie that decides who advances (or a placing read from the table) waits; a shared placing never does.
export const openTieCount = (t?: DrawTables) =>
  t?.stages.reduce((n, s) => n + s.pools.reduce((m, p) => m + openTiesOf(p).length, 0), 0) ?? 0;

const ordinal = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

/** "Point tally" with a yellow dot while a group tie waits for the organiser. Shares the tables' cache. */
/** "1 tie" on the Point tally tab while a group tie waits for the organiser. Shares the tables' cache. */
export function TallyTieBadge({ drawId, canManage, active }: { drawId: string; canManage: boolean; active?: boolean }) {
  const { data } = useApi<DrawTables>(canManage ? tablesPath(drawId) : null, true, { refetchInterval: TABLES_REFRESH_MS });
  const open = canManage ? openTieCount(data) : 0;
  if (!open) return null;
  return (
    <span role="status" title={`${open} tie${open === 1 ? '' : 's'} to resolve`}
      className={cn('inline-flex items-center gap-1 rounded-full px-1.5 text-[10px] font-black', active ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200')}>
      <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-white' : 'bg-amber-500')} aria-hidden />{open} tie{open === 1 ? '' : 's'}
    </span>
  );
}

/** "A, B and C". */
const joinAnd = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/**
 * A tie in a table: who, why they can't be split, and one pill to order them.
 * Amber when something waits on it; grey when it changes nothing but can still be ordered.
 */
function TieNotice({ waiting, title, text, action, onAction }: { waiting: boolean; title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 sm:flex-nowrap',
      waiting ? 'border-amber-200 bg-amber-50/80 dark:border-amber-500/30 dark:bg-amber-500/10' : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/40')}>
      <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-full',
        waiting ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-slate-200/70 text-slate-500 dark:bg-slate-700 dark:text-slate-300')} aria-hidden>
        <Scale size={15} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn('text-[13px] font-black', waiting ? 'text-amber-900 dark:text-amber-100' : 'text-slate-700 dark:text-slate-200')}>{title}</div>
        <div className={cn('text-xs leading-snug', waiting ? 'text-amber-800/90 dark:text-amber-200/90' : 'text-slate-500 dark:text-slate-400')}>{text}</div>
      </div>
      {action && onAction && (
        <button type="button" onClick={onAction}
          className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-white px-3 py-1 text-[13px] font-semibold shadow-sm transition max-sm:ml-11 dark:bg-slate-900',
            waiting ? 'border-amber-300 text-amber-800 hover:bg-amber-50 dark:border-amber-500/40 dark:text-amber-200' : 'border-slate-200 text-slate-700 hover:border-brand-300 hover:text-brand-700 dark:border-slate-700 dark:text-slate-200')}>
          {action}<ArrowRight size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}


interface TieTarget { scope: 'pool' | 'placing'; stage: number; pool: number | null; entities: string[]; title: string }

// Turn the API's field-prefixed validation text (e.g. "order: Array must contain at
// least 2 element(s)") into one plain sentence for the organiser.
function humanizeTieError(message?: string): string {
  const raw = (message ?? '').replace(/^(order|reason|scope|stage|pool):\s*/i, '').trim();
  if (/at least 2|contain|element/i.test(raw) || /^order:/i.test(message ?? '')) {
    return 'Put the tied teams in order first, then save.';
  }
  return raw || 'Could not save the order. Please try again.';
}

function ResolveModal({ drawId, target, names, onClose }: { drawId: string; target: TieTarget; names: Record<string, string>; onClose: () => void }) {
  const [order, setOrder] = useState(target.entities);
  const [reason, setReason] = useState('');
  const save = useApiMutation(
    () => api('POST', `/tournament-disciplines/${drawId}/tie-resolutions`, { scope: target.scope, stage: target.stage, pool: target.pool, order, reason }),
    [], // advancement and every standings scope can move
  );
  const move = (i: number, d: -1 | 1) => {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setOrder(next);
  };
  return (
    <Modal
      title={target.title}
      onClose={onClose}
      footer={(
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending || order.length < 2 || reason.trim().length < 3}
            onClick={() => save.mutate(undefined, { onSuccess: () => { toast.success('Tie resolved'); onClose(); }, onError: (e: any) => toast.error(humanizeTieError(e?.message)) })}>
            {save.isPending ? 'Saving…' : 'Save order'}
          </Button>
        </div>
      )}
    >
      <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">
        These teams are level on every tie-breaker. Drag them with the arrows into the order you decided (best at the top), then say how you decided below.
      </p>
      {order.length < 2 && (
        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          The tied teams didn't load, so there's nothing to order yet. Close this, refresh the table, and open it again.
        </p>
      )}
      <ol className="mb-4 space-y-1.5">
        {order.map((id, i) => (
          <li key={id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
            <span className="w-6 text-xs font-semibold text-slate-400">{i + 1}.</span>
            <span className="flex-1 font-medium text-slate-800 dark:text-slate-100">{names[id] ?? id}</span>
            <button type="button" className="rounded p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp size={14} /></button>
            <button type="button" className="rounded p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown size={14} /></button>
          </li>
        ))}
      </ol>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">How was it decided?</span>
        <Textarea rows={2} className="w-full" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="How you broke the tie — e.g. head-to-head result, Buchholz score, coin toss. Not the team names." />
      </label>
    </Modal>
  );
}

/** The tally's extra columns (scores, quotients, sport extras) on demand; P W D L Pts always show. */
function MoreInfo({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open}
      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold text-slate-600 ring-1 ring-slate-200 transition hover:text-slate-900 dark:text-slate-300 dark:ring-slate-700">
      {/* Opens extra columns sideways, so the chevron points right and flips back. */}
      {open ? 'Less info' : 'More info'}<ChevronRight size={12} className={cn('transition', open && 'rotate-180')} aria-hidden />
    </button>
  );
}

// Teams from different groups compared for a placing: who was compared, their records,
// the place each got, and which tie-breaker (or hand-picked order) settled each pair.
function CrossGroupView({ c, multiStage }: { c: CrossGroup; multiStage: boolean }) {
  const placed = c.rows.map((r) => r.place).filter((p): p is number => p != null);
  // The places at stake, not the places given: two teams sharing 3rd are still playing for 3rd and 4th.
  const from = placed.length ? Math.min(...placed) : null;
  const to = from != null ? from + placed.length - 1 : null;
  const span = from == null ? '' : from === to ? `${ordinal(from)} place`
    : to === from + 1 ? `${ordinal(from)} and ${ordinal(to!)} place` : `${ordinal(from)} to ${ordinal(to!)} place`;
  const title = c.kind === 'semi_losers'
    ? 'Semi-final losers, ranked by group record'
    : span ? `Ranking across groups: ${span}` : 'Ranking across groups';
  const [more, setMore] = useState(false);
  const nameOf = (r: CrossGroup['rows'][number]) => <span className="font-medium text-slate-700 dark:text-slate-200">{r.short_name || r.name}</span>;
  return (
    <div className={CARD}>
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 dark:border-slate-800">
        <span className="text-sm font-black text-slate-800 dark:text-slate-100">{title}{multiStage ? <span className="ml-2 text-xs font-normal text-slate-400">Stage {c.stage}</span> : null}</span>
        <MoreInfo open={more} onToggle={() => setMore((m) => !m)} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW}>
              <th className="px-3 py-2 text-left">Team</th>
              <th className="px-2 py-2 text-left">Group</th>
              {['P', 'W', 'D', 'L'].map((h) => <th key={h} className="px-2 py-1.5 text-center">{h}</th>)}
              <th className={PTS_CELL}>Pts</th>
              {more && ['Diff', 'For'].map((h) => <th key={h} className="px-2 py-1.5 text-right">{h}</th>)}
              {more && c.rows.some((r) => r.frames_won !== undefined) && <FrameHeads />}
              <th className="px-3 py-1.5 text-right">Place</th>
            </tr>
          </thead>
          <tbody>
            {c.rows.map((r) => (
              <tr key={r.entity_id} className={ROW}>
                <td className="px-3 py-2"><TeamCell name={r.name} short={r.short_name} /></td>
                <td className="whitespace-nowrap px-2 py-1.5 text-slate-500 dark:text-slate-400">{r.pool}</td>
                <td className={cn(NUM, REC_MUTED)}>{r.played}</td>
                <td className={cn(NUM, r.won ? REC_WON : REC_MUTED)}>{r.won}</td>
                <td className={cn(NUM, REC_MUTED)}>{r.drawn}</td>
                <td className={cn(NUM, r.lost ? REC_LOST : REC_MUTED)}>{r.lost}</td>
                <td className={PTS_CELL}><Pts v={r.points} /></td>
                {more && (
                  <>
                    <td className="px-2 py-1.5 text-right"><Diff v={r.score_for - r.score_against} /></td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatPoints(r.score_for)}</td>
                  </>
                )}
                {more && c.rows.some((x) => x.frames_won !== undefined) && <FrameCells r={r} />}
                <td className="px-3 py-1.5 text-right">{r.place != null ? <Badge tone="brand">{ordinal(r.place)}</Badge> : <span className="text-slate-400">-</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-0.5 border-t border-slate-100 px-3 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        {c.decided_by.map((d, i) => (
          // Level pairs are not "above" each other: say they share, and which place.
          <li key={i}>
            {d ? (
              <>{nameOf(c.rows[i])} above {nameOf(c.rows[i + 1])}: decided by <span className="font-semibold">{d.toLowerCase()}</span></>
            ) : (
              <>{nameOf(c.rows[i])} and {nameOf(c.rows[i + 1])} are level on every tie-breaker, so they share{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">{c.rows[i].place != null ? `${ordinal(c.rows[i].place!)} place` : 'the place'}</span>.</>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PoolTableView({ pool, ranking, canManage, onResolve, names }: {
  pool: PoolTable; ranking: DrawTables['stages'][number]['ranking']; canManage: boolean; names: Record<string, string>;
  onResolve: (entities: string[]) => void;
}) {
  const tiedIds = new Set(openTiesOf(pool).flat());
  // Basic columns first; scores, quotients and sport extras wait behind "More info".
  const [more, setMore] = useState(false);
  // Kho kho tables carry ADT (the server sends it only for kho kho).
  const showAdt = pool.rows.some((r) => r.adt !== undefined);
  const showFrames = pool.rows.some((r) => r.frames_won !== undefined);
  const showSetQ = pool.rows.some((r) => r.set_quotient !== undefined);
  const showPointQ = pool.rows.some((r) => r.point_quotient !== undefined);
  const partialPointQ = pool.rows.filter((r) => (r.point_quotient_missing ?? 0) > 0);
  // Teams level on every tie-breaker share a position (2, 2, 4) until an order is set.
  const shownRank = (r: PoolTable['rows'][number]) => {
    const tie = pool.ties.find((t) => t.includes(r.entity_id));
    return tie ? Math.min(...pool.rows.filter((x) => tie.includes(x.entity_id)).map((x) => x.rank ?? Infinity)) : r.rank;
  };
  return (
    <div className={CARD}>
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 dark:border-slate-800">
        <span className="text-sm font-black text-slate-800 dark:text-slate-100">{pool.label}</span>
        <span className="flex items-center gap-2">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">{pool.rows.length} teams</span>
          <MoreInfo open={more} onToggle={() => setMore((m) => !m)} />
          {pool.complete
            ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"><Check size={12} strokeWidth={2.75} aria-hidden />Final</span>
            : <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"><span className="h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden />In progress</span>}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className={HEAD_ROW}>
              <th className="w-10 px-3 py-2 text-left">#</th>
              <th className="px-2 py-2 text-left">Team</th>
              {['P', 'W', 'D', 'L'].map((h) => <th key={h} className="px-2 py-1.5 text-center">{h}</th>)}
              <th className={PTS_CELL}>Pts</th>
              {more && ['For', 'Ag', 'Diff'].map((h) => <th key={h} className="px-2 py-1.5 text-right">{h}</th>)}
              {more && showFrames && <FrameHeads />}
              {more && showSetQ && <th className="whitespace-nowrap px-2 py-1.5 text-right normal-case" title="Sets quotient: sets won divided by sets lost">Set Q</th>}
              {more && showPointQ && <th className="whitespace-nowrap px-2 py-1.5 text-right normal-case" title="Points quotient: rally points won divided by rally points lost">Pt Q</th>}
              {more && showAdt && (
                <th className="px-2 py-1.5 text-right normal-case" title="Average difference time, seconds: time defended per player out, minus time chased per opponent out. Group matches, regulation turns only.">ADT</th>
              )}
            </tr>
          </thead>
          <tbody>
            {pool.rows.map((r) => (
              <tr key={r.entity_id} className={cn(ROW, tiedIds.has(r.entity_id) && 'bg-amber-50 dark:bg-amber-500/10')}>
                <td className="px-3 py-2">
                  <span className={cn('grid h-6 w-6 place-items-center rounded-full text-[11px] font-black tabular-nums',
                    shownRank(r) === 1 ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400')}>{shownRank(r)}</span>
                </td>
                <td className="px-2 py-2"><TeamCell name={r.name} short={r.short_name} /></td>
                <td className={cn(NUM, REC_MUTED)}>{r.played}</td>
                <td className={cn(NUM, r.won ? REC_WON : REC_MUTED)}>{r.won}</td>
                <td className={cn(NUM, REC_MUTED)}>{r.drawn}</td>
                <td className={cn(NUM, r.lost ? REC_LOST : REC_MUTED)}>{r.lost}</td>
                <td className={PTS_CELL}><Pts v={r.points} /></td>
                {more && (
                  <>
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatPoints(r.score_for)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatPoints(r.score_against)}</td>
                    <td className="px-2 py-1.5 text-right"><Diff v={r.score_for - r.score_against} /></td>
                  </>
                )}
                {more && showFrames && <FrameCells r={r} />}
                {more && showSetQ && <td className="px-2 py-1.5 text-right tabular-nums">{fmtQuotient(r.set_quotient)}</td>}
                {more && showPointQ && <td className="px-2 py-1.5 text-right tabular-nums">{fmtQuotient(r.point_quotient)}{(r.point_quotient_missing ?? 0) > 0 ? '*' : ''}</td>}
                {more && showAdt && (
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums"
                    title={r.adt_estimated ? 'A turn clock was not run: its full length was used.' : undefined}>
                    {r.adt == null ? <span className="text-slate-400">-</span> : `${r.adt.toFixed(3)}${r.adt_estimated ? '*' : ''}`}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Level on points but not tied: say what decided it, or identical rows read as a random order. */}
      {!!pool.separations?.length && (
        <ul className="space-y-0.5 border-t border-slate-100 px-3 py-2 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {pool.separations.map((s) => {
            const label = (id: string) => { const r = pool.rows.find((x) => x.entity_id === id); return r?.short_name || r?.name || id; };
            return (
              <li key={s.above + s.below}>
                <span className="font-medium text-slate-700 dark:text-slate-200">{label(s.above)}</span> above{' '}
                <span className="font-medium text-slate-700 dark:text-slate-200">{label(s.below)}</span>: decided by{' '}
                <span className="font-semibold">{s.by.toLowerCase()}</span>{s.detail ? ` (${s.detail})` : ''}
              </li>
            );
          })}
        </ul>
      )}
      {showPointQ && partialPointQ.length > 0 && (
        <p className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          * Points quotient is incomplete for {partialPointQ.map((r) => r.short_name || r.name).join(', ')}: {partialPointQ.length === 1 ? 'a match was' : 'matches were'} entered as a final score only, with no rally points.
        </p>
      )}
      {showAdt && pool.rows.some((r) => r.adt_estimated) && (
        <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-400 dark:border-slate-800">* A turn's clock was not run, so its full length was used.</p>
      )}
      {pool.ties.length > 0 && (
        <div className="space-y-2 border-t border-slate-100 p-3 dark:border-slate-800">
          {pool.ties.map((t) => {
            // A tie nothing depends on is a grey note, not a warning; it can still be ordered.
            const open = openTiesOf(pool).some((o) => o.join() === t.join());
            const who = joinAnd(t.map((id) => names[id] ?? id));
            return (
              <TieNotice key={t.join()} waiting={open}
                title={`${who} are tied`}
                text={`Level on ${inSentence(ranking.labels.join(', '))}. ${open ? 'Pick their order to settle the table.' : 'This does not change who goes through or anyone\'s points.'}`}
                action={canManage ? (open ? 'Pick order' : 'Set order') : undefined} onAction={() => onResolve(t)} />
            );
          })}
        </div>
      )}
    </div>
  );
}

export function GroupTables({ drawId, canManage }: { drawId: string; canManage: boolean }) {
  const { data, isLoading } = useApi<DrawTables>(tablesPath(drawId), true, { refetchInterval: TABLES_REFRESH_MS });
  const [target, setTarget] = useState<TieTarget | null>(null);
  const clear = useApiMutation((id: string) => api('DELETE', `/tournament-disciplines/${drawId}/tie-resolutions/${id}`), []);
  if (isLoading || !data) return <Spinner label="Loading tables…" />;
  if (data.stages.length === 0) return null;
  const multi = data.stages.length > 1;
  return (
    <div className="space-y-4">
      {data.stages.map((s) => (
        <div key={s.stage} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-black text-slate-800 dark:text-slate-100">{multi ? `Stage ${s.stage} points table` : 'Points table'}</span>
            <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              {([['Win', s.ranking.win], ['Draw', s.ranking.draw], ['Loss', s.ranking.loss]] as const).map(([k, v]) => (
                <span key={k} className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{k} {v}</span>
              ))}
              <span className="ml-1">Ranked by {inSentence(s.ranking.labels.join(', '))}</span>
            </span>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {s.pools.map((p) => (
              <PoolTableView key={p.label} pool={p} ranking={s.ranking} canManage={canManage} names={data.names}
                onResolve={(entities) => setTarget({ scope: 'pool', stage: s.stage, pool: p.pool, entities, title: `Resolve the tie in ${p.label}` })} />
            ))}
          </div>
        </div>
      ))}

      {data.cross_group.length > 0 && (
        // Full width: these few-row tables need every column, Place most of all.
        <div className="space-y-3">
          {data.cross_group.map((c, i) => <CrossGroupView key={`${c.stage}-${c.kind}-${i}`} c={c} multiStage={multi} />)}
        </div>
      )}

      {data.placing_ties.map((t) => (
        <TieNotice key={t.entities.join()} waiting={false}
          title={`${joinAnd(t.entities.map((id) => data.names[id] ?? id))} share ${ordinal(t.from)} place`}
          text="They are level, so each gets that place's points. To split them instead, set an order."
          action={canManage ? 'Set order' : undefined}
          onAction={() => setTarget({ scope: 'placing', stage: t.stage, pool: null, entities: t.entities, title: `Order ${ordinal(t.from)} place` })} />
      ))}

      {data.resolutions.length > 0 && (
        <div className="space-y-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Hand-picked orders</span>
          {data.resolutions.map((r) => (
            <div key={r.id ?? r.at} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-300">
                <span className="font-semibold">{r.order.map((id) => data.names[id] ?? id).join(' > ')}</span>
                {' · '}{r.reason}{r.by_name ? ` · ${r.by_name}` : ''}{r.at ? ` · ${new Date(r.at).toLocaleDateString()}` : ''}
              </span>
              {canManage && r.id && (
                <Button size="sm" variant="ghost" disabled={clear.isPending}
                  title="Clearing does not empty a knockout slot already filled from this order"
                  onClick={() => clear.mutate(r.id!, { onSuccess: () => toast.success('Order cleared'), onError: (e: any) => toast.error(e.message) })}>
                  Clear
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {target && <ResolveModal drawId={drawId} target={target} names={data.names} onClose={() => setTarget(null)} />}
    </div>
  );
}

// Pool: frames won and net ball difference break level points, so the table shows them.
function FrameHeads() {
  return (
    <>
      <th className="px-2 py-1.5 text-right normal-case" title="Frames won across all rubbers">Frames</th>
      <th className="whitespace-nowrap px-2 py-1.5 text-right normal-case" title="Net ball difference: balls won frames by, minus balls lost frames by">Ball diff</th>
    </>
  );
}
function FrameCells({ r }: { r: { frames_won?: number; ball_diff?: number } }) {
  const d = r.ball_diff ?? 0;
  return (
    <>
      <td className="px-2 py-1.5 text-right tabular-nums">{r.frames_won ?? 0}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{d > 0 ? `+${d}` : d}</td>
    </>
  );
}

/** Tie-breaker names mid-sentence: lower case, but an acronym such as ADT stays as it is. */
function inSentence(text: string): string {
  return text.split(' ').map((w) => (/^[A-Z]{2,}/.test(w) ? w : w.toLowerCase())).join(' ');
}

/** A quotient to 3 decimals, as FIVB prints it; MAX when nothing was lost. */
function fmtQuotient(q: Quotient | undefined): string {
  return q === 'max' ? 'MAX' : q == null ? '-' : q.toFixed(3);
}
