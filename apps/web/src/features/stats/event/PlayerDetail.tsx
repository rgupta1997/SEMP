import { useState } from 'react';
import { Award, BarChart3, History, ListOrdered, Swords, Table2, Trophy, Users } from 'lucide-react';
import { PROVEN_MATCHES, STATS_RECENT_RESULTS, type PlayerStats, type PlayerStatsMetric, type PlayerStatsSport } from '@semp/shared';
import { EmptyState, Skeleton, cn } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';
import { REC_LOST, REC_WON } from '../../../components/GroupTables';
import { ViewTabs } from '../../schedule/ScheduleParts';
import { BackChip, CARD, CardHead, Figure, HEAD_CELL, LINK_CHIP, MUTED, OutcomeChip, num, ordinal } from './parts';

// One player in depth: every player gets context, not just leaders - per-match rate,
// share of their side, the average player, best match, match by match and record by opponent.

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const RUN_WORD = { W: 'won', D: 'drawn', L: 'lost' } as const;

function MetricTile({ m, team }: { m: PlayerStatsMetric; team: string | null }) {
  return (
    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/50">
      <div className="flex items-baseline justify-between gap-1">
        <span className="truncate text-xl font-black tabular-nums text-slate-800 dark:text-slate-100">{num(m.value)}{m.percent ? '%' : ''}</span>
        {m.rank != null && (
          <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold', m.rank <= 3 ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-slate-200/70 text-slate-600 dark:bg-slate-700 dark:text-slate-300')}
            title={`${ordinal(m.rank)} in the event on ${m.label.toLowerCase()}`}>
            {ordinal(m.rank)}
          </span>
        )}
      </div>
      <div className="truncate text-[11px] font-bold text-slate-600 dark:text-slate-300">{m.label}</div>
      <dl className="mt-1.5 space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
        {m.per_match != null && (
          <div className="flex justify-between gap-2"><dt>Per match</dt><dd className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{num(m.per_match)}</dd></div>
        )}
        {m.best && (
          <div className="flex justify-between gap-2" title={m.best.date ?? undefined}><dt className="truncate">Best: vs {m.best.opponent}</dt><dd className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{num(m.best.value)}</dd></div>
        )}
      </dl>
      {m.team_share != null && (
        <div className="mt-2" title={`${m.team_share}% of ${team ?? 'the side'}'s ${m.label.toLowerCase()}`}>
          <span className="block h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <span className="block h-full rounded-full bg-brand-600 dark:bg-brand-400" style={{ width: `${Math.min(100, m.team_share)}%` }} />
          </span>
          <span className="mt-0.5 block truncate text-[10px] text-slate-400">{m.team_share}% of {team ?? 'side'}'s total</span>
        </div>
      )}
    </div>
  );
}

/** One figure in a match; their best match for it sits in a gold chip, a blank is a dash. */
function StatCell({ v, best }: { v: number; best: boolean }) {
  return (
    <span className="flex justify-center">
      {v === 0 ? <span className="text-slate-300 dark:text-slate-600">-</span>
        : best ? <span className="min-w-[2rem] rounded-full bg-amber-100 px-2 py-0.5 text-center font-black tabular-nums text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" title="Their best match for this">{num(v)}</span>
          : <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{num(v)}</span>}
    </span>
  );
}

/** Every official match in the sport: result, score and the player's figures in it. */
function MatchTable({ s }: { s: PlayerStatsSport }) {
  const cols = s.match_metrics;
  const rows = s.match_rows;
  const max = Object.fromEntries(cols.map((c) => [c.key, Math.max(0, ...rows.map((r) => r.values[c.key] ?? 0))]));
  const total = Object.fromEntries(cols.map((c) => [c.key, rows.reduce((n, r) => n + (r.values[c.key] ?? 0), 0)]));
  const grid = { gridTemplateColumns: `minmax(0,1fr) 6rem repeat(${cols.length}, 4rem)` };
  // With one match every figure is its best, so nothing is marked.
  const isBest = (k: string, v: number) => rows.length > 1 && v > 0 && v === max[k];
  return (
    <div className="min-w-0">
      <div className="overflow-hidden rounded-xl border border-slate-100 dark:border-slate-800">
        <div className={cn('hidden gap-x-3 bg-slate-50 px-3 py-2 md:grid dark:bg-slate-800/40', HEAD_CELL)} style={grid}>
          <span>Match</span><span className="text-center">Result</span>
          {cols.map((c) => <span key={c.key} className="truncate text-center" title={c.label}>{c.short}</span>)}
        </div>
        <ul>
          {rows.map((r) => (
            <li key={r.fixture_id} className="border-t border-slate-100 first:border-t-0 md:first:border-t dark:border-slate-800">
              <div className="hidden items-center gap-x-3 px-3 py-2 text-sm md:grid" style={grid}>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-slate-800 dark:text-slate-100">vs {r.opponent}</span>
                    {r.awards.map((a) => <span key={a} title={a} className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"><Trophy size={9} />{a}</span>)}
                  </span>
                  <span className={cn('block truncate', MUTED)}>{[r.round, r.date].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="flex items-center justify-center gap-1.5"><OutcomeChip o={r.outcome} /><span className="font-black tabular-nums text-slate-700 dark:text-slate-200">{num(r.own)}-{num(r.against)}</span></span>
                {cols.map((c) => <StatCell key={c.key} v={r.values[c.key] ?? 0} best={isBest(c.key, r.values[c.key] ?? 0)} />)}
              </div>
              <div className="flex items-start gap-2.5 px-3 py-2.5 md:hidden">
                <OutcomeChip o={r.outcome} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">vs {r.opponent}</span>
                    <span className="shrink-0 text-sm font-black tabular-nums text-slate-700 dark:text-slate-200">{num(r.own)}-{num(r.against)}</span>
                  </span>
                  <span className={cn('block truncate', MUTED)}>{[r.round, r.date, ...r.awards].filter(Boolean).join(' · ')}</span>
                  {cols.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {cols.map((c) => {
                        const v = r.values[c.key] ?? 0;
                        const best = isBest(c.key, v);
                        return <span key={c.key} className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', best ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>{num(v)} {c.short}</span>;
                      })}
                    </span>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
        {cols.length > 0 && rows.length > 1 && (
          <div className="hidden border-t border-slate-200 bg-slate-50/60 text-xs md:block dark:border-slate-700 dark:bg-slate-800/30">
            {([['Total', (k: string) => total[k]], ['Per match', (k: string) => Math.round((total[k] / rows.length) * 10) / 10]] as const).map(([label, f]) => (
              <div key={label} className="grid items-center gap-x-3 px-3 py-1.5" style={grid}>
                <span className="font-bold text-slate-600 dark:text-slate-300">{label}</span><span />
                {cols.map((c) => <span key={c.key} className="text-center font-bold tabular-nums text-slate-700 dark:text-slate-200">{num(f(c.key))}</span>)}
              </div>
            ))}
          </div>
        )}
      </div>
      {cols.length > 0 && (
        <p className="mt-1.5 text-[11px] text-slate-400">
          {cols.map((c) => `${c.short} ${c.label.toLowerCase()}`).join(' · ')}{rows.length > 1 ? '. Gold marks their best match for each.' : ''}
        </p>
      )}
    </div>
  );
}

/** One colour per stat, same order everywhere (validated categorical slots 1-4, light and dark). */
const MATCH_SERIES = [
  'bg-[#257de0] dark:bg-[#338ced]',
  'bg-[#f47230] dark:bg-[#e76624]',
  'bg-[#00b894] dark:bg-[#00a888]',
  'bg-[#f2a600] dark:bg-[#d28e05]',
] as const;

const outcomeWord = (o: string) => (o === 'W' ? 'won' : o === 'L' ? 'lost' : 'drew');

/** One chart: a group of coloured bars per match, one bar per stat, value on top. */
function MatchChart({ s }: { s: PlayerStatsSport }) {
  const cols = s.match_metrics;
  const rows = s.match_rows;
  const max = Math.max(...rows.flatMap((r) => cols.map((c) => r.values[c.key] ?? 0)), 0);
  // Room for every bar and its label; a long run of matches scrolls inside the card.
  const groupMin = `${Math.max(cols.length * 1.75 + 1, 8)}rem`;
  return (
    <figure className="min-w-0 rounded-xl border border-slate-100 p-3 dark:border-slate-800">
      <figcaption>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {cols.map((c, i) => {
            const total = rows.reduce((n, r) => n + (r.values[c.key] ?? 0), 0);
            return (
              <li key={c.key} className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                <span className={cn('size-2.5 rounded-sm', MATCH_SERIES[i])} aria-hidden />
                <span className="font-semibold">{c.label}</span>
                <span className="tabular-nums text-slate-400">{num(total)} total</span>
              </li>
            );
          })}
        </ul>
      </figcaption>
      <div className="mt-3 overflow-x-auto">
        <ol className="flex min-w-full gap-2" aria-label="Their stats by match">
          {rows.map((r, n) => (
            // Each match is its own tile so the bars read as one match's figures.
            <li key={r.fixture_id} className="flex flex-1 flex-col rounded-lg bg-slate-50 ring-1 ring-slate-100 dark:bg-slate-800/40 dark:ring-slate-800" style={{ minWidth: groupMin }}>
              <span className="flex h-36 w-full items-end justify-center gap-1 px-2 pt-2">
                {cols.map((c, i) => {
                  const v = r.values[c.key] ?? 0;
                  return (
                    <span key={c.key} className="flex h-full w-full max-w-[1.75rem] flex-col items-center justify-end"
                      title={`${num(v)} ${c.label.toLowerCase()} vs ${r.opponent} (${outcomeWord(r.outcome)} ${num(r.own)}-${num(r.against)})${r.round ? `, ${r.round}` : ''}${r.date ? `, ${r.date}` : ''}`}>
                      <span className={cn('mb-0.5 text-[10px] tabular-nums', v ? 'font-bold text-slate-600 dark:text-slate-300' : 'text-slate-300 dark:text-slate-600')}>{v ? num(v) : '-'}</span>
                      <span className={cn('w-full rounded-t', MATCH_SERIES[i])} style={{ height: v && max ? `${Math.max(4, (v / max) * 82)}%` : '2px', opacity: v ? 1 : 0.3 }} />
                    </span>
                  );
                })}
              </span>
              <span className="mx-2 h-px bg-slate-200 dark:bg-slate-700" aria-hidden />
              <span className="flex min-w-0 items-center justify-center gap-1.5 px-2 py-2" title={`${r.round ?? `Match ${n + 1}`}${r.date ? `, ${r.date}` : ''}`}>
                <OutcomeChip o={r.outcome} />
                <span className="min-w-0 leading-tight">
                  <span className="block truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">vs {r.opponent}</span>
                  <span className="block text-[10px] tabular-nums text-slate-400">Match {n + 1} · {num(r.own)}-{num(r.against)}</span>
                </span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  );
}

type MatchView = 'chart' | 'table';

/** Match by match, as one chart or as the table; racquet without stats gets the table. */
function MatchByMatch({ s }: { s: PlayerStatsSport }) {
  const [view, setView] = useState<MatchView>('chart');
  const charts = s.match_metrics.length > 0;
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className={cn('flex items-center gap-1.5', HEAD_CELL)}><ListOrdered size={12} />Match by match</h3>
        {charts && <ViewTabs size="sm" value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart', icon: BarChart3 }, { value: 'table', label: 'Table', icon: Table2 }]} />}
      </div>
      {charts && view === 'chart' ? (
        <>
          <MatchChart s={s} />
          <p className="mt-1.5 text-[11px] text-slate-400">Each match has one bar per stat, coloured as in the key. Hover a bar for the match.</p>
        </>
      ) : <MatchTable s={s} />}
    </div>
  );
}

function Opponents({ s }: { s: PlayerStatsSport }) {
  return (
    <div className="min-w-0">
      <h3 className={cn('mb-1.5 flex items-center gap-1.5', HEAD_CELL)}><Swords size={12} />Against each opponent</h3>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {s.opponents.map((o) => (
          <li key={o.name} className="flex items-center gap-2 py-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate font-semibold text-slate-700 dark:text-slate-200">{o.name}</span>
            <span className="tabular-nums text-slate-500"><span className={REC_WON}>{o.won}W</span> {o.drawn}D <span className={REC_LOST}>{o.lost}L</span></span>
            <span className="w-14 text-right font-bold tabular-nums text-slate-700 dark:text-slate-200">{num(o.scored)}-{num(o.conceded)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SportCard({ s }: { s: PlayerStatsSport }) {
  const rate = pct(s.wins, s.matches);
  return (
    <section className={CARD}>
      <CardHead icon={<span className="text-base">{s.icon || '🏅'}</span>} title={s.name}
        action={<span className={cn('ml-auto truncate', MUTED)}>{[s.team, s.draw].filter(Boolean).join(' · ')}</span>} />
      {s.matches === 0 ? <p className={cn('px-4 py-3', MUTED)}>No official matches yet.</p> : (
        <div className="space-y-4 p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Figure label={`Played (side: ${s.team_matches})`} value={s.matches} />
            <Figure label="Record" value={<span className="text-base"><span className={REC_WON}>{s.wins}</span>-{s.drawn}-<span className={REC_LOST}>{s.lost}</span></span>} />
            <Figure label="Win rate" value={rate == null ? '-' : `${rate}%`} />
            <Figure label={`${s.noun} for`} value={num(s.scored)} />
            <Figure label={`${s.noun} against`} value={num(s.conceded)} />
            <Figure label="Match awards" value={s.awards} />
          </div>
          {s.metrics.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
              {s.metrics.map((m) => <MetricTile key={m.key} m={m} team={s.team} />)}
              {s.metrics.some((m) => m.per_match != null) && <p className={cn('col-span-full', MUTED)}>{PROVEN_MATCHES}</p>}
            </div>
          ) : <p className={MUTED}>No individual stats were recorded for these matches; the side's results are above.</p>}
          <div className="space-y-5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <MatchByMatch s={s} />
            {s.opponents.some((o) => o.played > 1) && <Opponents s={s} />}
          </div>
        </div>
      )}
    </section>
  );
}

/** One player's report for one event. Shown on the player's own profile; no back chip there. */
export function PlayerDetail({ eventId, userId, onBack }: { eventId: string; userId: string; onBack?: () => void }) {
  const { data: p, isLoading, isError } = useApi<PlayerStats>(`/championships/${eventId}/stats/players/${userId}`);
  const [allLog, setAllLog] = useState(false);
  const back = onBack ? <BackChip label="All players" onClick={onBack} /> : null;
  if (isError) return <div className="space-y-5">{back}<EmptyState icon={<Users size={24} />} title="No stats yet" description="Your stats here show once you are on a squad and have an official result." /></div>;
  if (isLoading || !p) return <div className="space-y-5" aria-hidden>{back}<Skeleton className="h-36" rounded="rounded-2xl" /><Skeleton className="h-60" rounded="rounded-2xl" /></div>;
  const rate = pct(p.wins, p.matches);
  const log = allLog ? p.log : p.log.slice(0, STATS_RECENT_RESULTS);
  const big = p.biggest_win;

  return (
    <div className="space-y-5">
      {back}
      <section className={cn(CARD, 'p-4')}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand-50 text-lg font-black text-brand-700 dark:bg-brand-500/15 dark:text-brand-200" aria-hidden>
            {p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-black text-slate-800 dark:text-slate-100">{p.name}</h2>
            <p className={MUTED}>{[p.team, p.sports.map((s) => s.name).join(', ')].filter(Boolean).join(' · ')}</p>
          </div>
          {p.log.length > 0 && (
            <div className="flex items-center gap-1" aria-label="Recent form">
              {p.log.slice(0, 10).reverse().map((m) => <OutcomeChip key={m.fixture_id} o={m.outcome} title={`${m.sport} vs ${m.opponent}`} />)}
            </div>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          <Figure label="Official matches" value={p.matches} />
          <Figure label="Record" value={<span className="text-base"><span className={REC_WON}>{p.wins}</span>-{p.drawn}-<span className={REC_LOST}>{p.lost}</span></span>} />
          <Figure label="Win rate" value={rate == null ? '-' : `${rate}%`} />
          <Figure label="Current run" value={p.streak ? `${p.streak.length} ${RUN_WORD[p.streak.kind]}` : '-'} />
          <Figure label="Best winning run" value={p.best_win_streak || '-'} />
          <Figure label={big ? `Biggest win: vs ${big.opponent}` : 'Biggest win'} value={big ? `${num(big.own)}-${num(big.against)}` : '-'} />
          <Figure label="Match awards" value={p.awards} />
          <Figure label="Sports" value={p.sports.length} />
        </div>
        {p.award_list.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <Award size={14} className="text-amber-600 dark:text-amber-400" aria-hidden />
            {p.award_list.map((a) => (
              <span key={a.name} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                {a.name}{a.count > 1 && <span className="tabular-nums">x{a.count}</span>}
              </span>
            ))}
          </div>
        )}
      </section>

      {p.sports.map((s) => <SportCard key={s.sport_id} s={s} />)}

      <section className={CARD}>
        <CardHead icon={<History size={16} />} title="Match log"
          action={p.log.length > STATS_RECENT_RESULTS ? (
            <button type="button" onClick={() => setAllLog((v) => !v)} className={LINK_CHIP}>{allLog ? 'Show fewer' : `Show all ${p.log.length}`}</button>
          ) : undefined} />
        {p.log.length === 0 ? (
          <EmptyState bare compact icon={<History size={22} />} title="No official matches yet" description="Matches show once they are locked." />
        ) : (
          <ul>
            {log.map((m) => (
              <li key={m.fixture_id} className="flex items-start gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
                <OutcomeChip o={m.outcome} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100"><span aria-hidden>{m.icon || '🏅'}</span> vs {m.opponent}</span>
                    <span className="text-sm font-black tabular-nums text-slate-700 dark:text-slate-200">{num(m.own ?? 0)}-{num(m.against ?? 0)}</span>
                    {m.awards.map((a) => <span key={a} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"><Trophy size={10} />{a}</span>)}
                  </span>
                  <span className={cn('block truncate', MUTED)}>{[m.sport === m.draw ? m.sport : `${m.sport} · ${m.draw}`, m.round, m.date].filter(Boolean).join(' · ')}</span>
                  {m.highlights.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {m.highlights.map((h) => <span key={h.label} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{num(h.value)} {h.label.toLowerCase()}</span>)}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

