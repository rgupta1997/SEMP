import { useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, CalendarClock, Crown, Flame, Info, Layers, ListOrdered, Medal, Sigma, Swords, Trophy, Users } from 'lucide-react';
import {
  SPORT_CHART_ROWS, SPORT_POTT_WEIGHTS, SPORT_STATS_BOARDS_SHOWN, SPORT_TEAM_STATUS_LABEL,
  type SportStats, type SportStatsDraw, type SportStatsMatch, type SportTeamStatus,
} from '@semp/shared';
import { EmptyState, SearchInput, Skeleton, cn } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';
import { TeamAvatar } from '../../schedule/ScheduleParts';
import { RankBadge } from '../../../components/RankBadge';
import { REC_LOST, REC_WON } from '../../../components/GroupTables';
import { Board, CARD, CardHead, Figure, HEAD_CELL, LINK_CHIP, MUTED, Meter, ValueBars, cap, num, plural, sharedRanks } from './parts';

// One sport in depth: facts, the Player of the Tournament race, top scorers, records,
// milestones, scoring by round, every leaderboard, totals, draws, teams and what is left.

const STATUS_TONE: Record<SportTeamStatus, string> = {
  champion: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  in: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  out: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
  finished: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
};
const StatusChip = ({ s }: { s: SportTeamStatus }) => (
  <span className={cn('inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold', STATUS_TONE[s])}>{SPORT_TEAM_STATUS_LABEL[s]}</span>
);
const InDot = ({ on }: { on: boolean }) => (on
  ? <span className="whitespace-nowrap rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">In</span>
  : <span className="text-[10px] text-slate-300 dark:text-slate-600">Out</span>);
const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function MatchCard({ title, icon, m, note }: { title: string; icon: React.ReactNode; m: SportStatsMatch | null; note: string }) {
  const homeWon = m ? m.home_score > m.away_score : false;
  const awayWon = m ? m.away_score > m.home_score : false;
  return (
    <section className={CARD}>
      <CardHead icon={icon} title={title} />
      {!m ? <EmptyState bare compact icon={icon} title="Nothing yet" description="Shows once results are locked." /> : (
        <div className="p-4">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
            <span className="flex min-w-0 flex-col items-center gap-1 text-center">
              <TeamAvatar name={m.home} short={m.home} />
              <span className={cn('w-full truncate text-sm', homeWon ? 'font-black text-slate-800 dark:text-slate-100' : 'font-semibold text-slate-500')}>{m.home}</span>
            </span>
            <span className="whitespace-nowrap text-2xl font-black tabular-nums text-slate-800 dark:text-slate-100">{num(m.home_score)} <span className="text-slate-300 dark:text-slate-600">-</span> {num(m.away_score)}</span>
            <span className="flex min-w-0 flex-col items-center gap-1 text-center">
              <TeamAvatar name={m.away} short={m.away} />
              <span className={cn('w-full truncate text-sm', awayWon ? 'font-black text-slate-800 dark:text-slate-100' : 'font-semibold text-slate-500')}>{m.away}</span>
            </span>
          </div>
          <p className={cn('mt-3 truncate text-center', MUTED)}>{[m.draw, m.round, m.date].filter(Boolean).join(' · ')}</p>
          <p className="mt-1 text-center text-[11px] font-semibold text-slate-400">{note}</p>
        </div>
      )}
    </section>
  );
}

function TopMatches({ s }: { s: SportStats }) {
  return (
    <section className={CARD}>
      <CardHead icon={<Flame size={16} />} title="Highest scoring matches" />
      {s.top_scoring.length === 0 ? <EmptyState bare compact icon={<Flame size={22} />} title="Nothing yet" description="Shows once results are locked." /> : (
        <ol>
          {s.top_scoring.map((m, i, all) => (
            <li key={m.fixture_id} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
              <RankBadge pos={sharedRanks(all.map((x) => x.home_score + x.away_score))[i]} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{m.home} <span className="font-black tabular-nums">{num(m.home_score)}-{num(m.away_score)}</span> {m.away}</span>
                <span className={cn('block truncate', MUTED)}>{[m.draw, m.round, m.date].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="shrink-0 text-right text-xs font-bold tabular-nums text-slate-500">{num(m.home_score + m.away_score)} {s.score_noun}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function DrawRow({ d }: { d: SportStatsDraw }) {
  return (
    <li className="border-t border-slate-100 px-4 py-3 first:border-t-0 dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-black text-slate-800 dark:text-slate-100">{d.name}</span>
        <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
          d.complete ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400')}>
          {d.complete ? 'Complete' : d.stage ?? 'Not started'}
        </span>
        <span className={cn('ml-auto', MUTED)}>{d.locked} of {plural(d.total, 'match', 'matches')}</span>
      </div>
      <div className="mt-2"><Meter done={d.locked} total={d.total} /></div>
      {d.champion && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-bold text-slate-800 dark:text-slate-100">🥇 {d.champion}</span>
          {d.runner_up && <span className="font-semibold text-slate-600 dark:text-slate-300">🥈 {d.runner_up}</span>}
          {d.third && <span className="font-semibold text-slate-600 dark:text-slate-300">🥉 {d.third}</span>}
          {d.final && <span className={MUTED}>Final {num(d.final.home_score)}-{num(d.final.away_score)}</span>}
        </div>
      )}
    </li>
  );
}

/** The race, with its formula spelt out so nobody has to trust a black box. */
function PlayerOfTournament({ s, onPlayer }: { s: SportStats; onPlayer?: (id: string) => void }) {
  const h = s.headline;
  const lead = s.pott[0];
  const stat = h?.label.toLowerCase() ?? 'stat';
  const short = h?.short ?? 'Stat';
  const W = SPORT_POTT_WEIGHTS;
  // Each column and what it adds, read the same way in the legend and each row's breakdown.
  const parts: Array<{ col: string; text: string }> = [
    { col: short, text: `${stat}, 1 point each` },
    { col: 'KO', text: `${stat} in knockout matches, ${W.knockout} more point${W.knockout === 1 ? '' : 's'} each` },
  ];
  const breakdown = (p: SportStats['pott'][number]) => `${num(p.stat)} + ${num(p.knockout * W.knockout)} = ${num(p.index)}`;
  return (
    <section className={CARD}>
      <CardHead icon={<Crown size={16} />} title="Player of the Tournament" />
      {!lead ? <EmptyState bare compact icon={<Crown size={22} />} title="No race yet" description="Starts once scored results are locked." /> : (
        <>
          <button type="button" disabled={!onPlayer} onClick={() => onPlayer?.(lead.user_id)} className="flex w-full items-center gap-3 border-b border-slate-100 bg-amber-50/50 px-4 py-3 text-left dark:border-slate-800 dark:bg-amber-500/5">
            <span className="text-2xl" aria-hidden>👑</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-black text-slate-800 dark:text-slate-100">{lead.name}</span>
              <span className={cn('block truncate', MUTED)}>{[lead.team, `${num(lead.stat)} ${stat}`, lead.awards ? plural(lead.awards, 'award') : null].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="text-right" title={breakdown(lead)}><span className="block text-xl font-black tabular-nums text-amber-700 dark:text-amber-300">{num(lead.index)}</span><span className="text-[10px] font-bold uppercase text-slate-400">Index</span><span className="block text-[10px] tabular-nums text-slate-400">{breakdown(lead)}</span></span>
          </button>
          <div className="border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">How the index is worked out: add up the columns.</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {parts.map((x) => (
                <li key={x.col} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <span className="font-black text-slate-800 dark:text-slate-100">{x.col}</span> {x.text}
                </li>
              ))}
            </ul>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className={HEAD_CELL}>
                <tr className="text-left"><th className="px-3 py-2">#</th><th className="py-2">Player</th><th className="px-2 py-2 text-right" title={h?.label}>{h?.short ?? 'Stat'}</th><th className="px-2 py-2 text-right" title={`${h?.label} in knockout matches`}>KO</th><th className="px-3 py-2 text-right">Index</th></tr>
              </thead>
              <tbody>
                {s.pott.map((p, i, all) => (
                  <tr key={p.user_id} className={cn('border-t border-slate-100 dark:border-slate-800', onPlayer && 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40')} onClick={() => onPlayer?.(p.user_id)}>
                    <td className="px-3 py-2"><RankBadge pos={sharedRanks(all.map((x) => x.index))[i]} /></td>
                    <td className="max-w-[10rem] py-2"><span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{p.name}</span><span className="block truncate text-[10px] text-slate-400">{p.team}</span></td>
                    <td className="px-2 py-2 text-right tabular-nums">{num(p.stat)}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-slate-500">{num(p.knockout)}</td>
                    <td className="px-3 py-2 text-right font-black tabular-nums text-slate-800 dark:text-slate-100" title={breakdown(p)}>{num(p.index)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">Knockout {stat} count twice. Hover an index to see its sum; equal indexes share a rank.</p>
        </>
      )}
    </section>
  );
}

function Scorers({ s }: { s: SportStats }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const h = s.headline!;
  const rows = useMemo(() => s.scorers.filter((r) => `${r.name} ${r.team ?? ''}`.toLowerCase().includes(q.toLowerCase())), [s.scorers, q]);
  const shown = all || q ? rows : rows.slice(0, 15);
  return (
    <section className={CARD}>
      <CardHead icon={<Users size={16} />} title={`Every player with ${h.label.toLowerCase()}`} action={<span className={cn('ml-auto', MUTED)}>{plural(s.scorers.length, 'player')}</span>} />
      <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800"><SearchInput pill value={q} onChange={setQ} placeholder="Search player or team" className="w-full sm:w-72" /></div>
      <div className={cn('grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_4rem_2.5rem] gap-x-2 px-4 py-2', HEAD_CELL)}>
        <span>Player</span><span className="text-right">{h.short}</span><span className="text-right">M</span><span className="text-right">Per M</span><span>In</span>
      </div>
      <ul className="max-h-[28rem] overflow-y-auto">
        {shown.map((r) => (
          <li key={r.user_id} className="grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_4rem_2.5rem] items-center gap-x-2 border-t border-slate-100 px-4 py-2 text-sm dark:border-slate-800">
            <span className="min-w-0"><span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{r.name}</span><span className="block truncate text-[11px] text-slate-400">{r.team}</span></span>
            <span className="text-right font-black tabular-nums text-slate-800 dark:text-slate-100">{num(r.value)}</span>
            <span className="text-right tabular-nums text-slate-500">{r.matches}</span>
            <span className="text-right tabular-nums text-slate-500">{num(r.per_match)}</span>
            <InDot on={r.still_in} />
          </li>
        ))}
      </ul>
      {!q && rows.length > 15 && (
        <div className="border-t border-slate-100 px-4 py-2.5 dark:border-slate-800">
          <button type="button" onClick={() => setAll((v) => !v)} className="text-xs font-bold text-brand-700 hover:underline dark:text-brand-300">{all ? 'Show fewer' : `Show all ${rows.length}`}</button>
        </div>
      )}
    </section>
  );
}

function TeamTable({ stats }: { stats: SportStats }) {
  const goals = stats.facts.clean_sheets != null;
  const grid = { gridTemplateColumns: `minmax(0,1fr) repeat(4, 2.25rem) repeat(3, 3.25rem)${goals ? ' 2.5rem' : ''} 4.5rem` };
  const desk = 'hidden items-center gap-x-2 md:grid';
  const played = stats.teams.filter((t) => t.played);
  const topAttack = played.length ? Math.max(...played.map((t) => t.scored)) : null;
  const topDefence = played.length ? Math.min(...played.map((t) => t.conceded)) : null;
  return (
    <section className={CARD}>
      <CardHead icon={<ListOrdered size={16} />} title="Team stats" action={<span className={cn('ml-auto', MUTED)}>{cap(stats.score_noun)} for and against</span>} />
      <div className={cn(desk, HEAD_CELL, 'px-4 py-2')} style={grid}>
        <span>Team</span>{['P', 'W', 'D', 'L', 'For', 'Agst', 'Diff'].map((x) => <span key={x} className="text-center">{x}</span>)}{goals && <span className="text-center" title="Clean sheets">CS</span>}<span className="text-center">Status</span>
      </div>
      <ul className="max-h-[32rem] overflow-y-auto">
        {stats.teams.map((t) => {
          const diff = t.scored - t.conceded;
          const tags = [t.played && t.scored === topAttack ? 'Best attack' : null, t.played && t.conceded === topDefence ? 'Best defence' : null].filter(Boolean);
          return (
            <li key={`${t.team_id}|${t.draw}`} className="border-t border-slate-100 text-sm dark:border-slate-800">
              <div className={cn(desk, 'px-4 py-2.5')} style={grid}>
                <span className="flex min-w-0 items-center gap-2.5">
                  <TeamAvatar name={t.label} short={t.label} size="sm" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{t.label}</span>
                    <span className="block truncate text-[11px] text-slate-400">{[t.draw, ...tags].join(' · ')}</span>
                  </span>
                </span>
                <span className="text-center tabular-nums text-slate-500">{t.played}</span>
                <span className={cn('text-center font-semibold tabular-nums', REC_WON)}>{t.won}</span>
                <span className="text-center tabular-nums text-slate-500">{t.drawn}</span>
                <span className={cn('text-center tabular-nums', REC_LOST)}>{t.lost}</span>
                <span className="text-center tabular-nums text-slate-700 dark:text-slate-200">{num(t.scored)}</span>
                <span className="text-center tabular-nums text-slate-700 dark:text-slate-200">{num(t.conceded)}</span>
                <span className={cn('text-center font-bold tabular-nums', diff > 0 ? REC_WON : diff < 0 ? REC_LOST : 'text-slate-500')}>{diff > 0 ? '+' : ''}{num(diff)}</span>
                {goals && <span className="text-center tabular-nums text-slate-700 dark:text-slate-200">{t.clean_sheets}</span>}
                <span className="text-center"><StatusChip s={t.status} /></span>
              </div>
              <div className="flex items-center gap-2.5 px-3 py-2.5 md:hidden">
                <TeamAvatar name={t.label} short={t.label} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5"><span className="truncate font-semibold text-slate-800 dark:text-slate-100">{t.label}</span><span className="shrink-0 text-[11px] text-slate-400">{t.draw}</span><StatusChip s={t.status} /></span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] font-semibold tabular-nums text-slate-500">
                    <span>P{t.played}</span><span className={REC_WON}>W{t.won}</span><span>D{t.drawn}</span><span className={REC_LOST}>L{t.lost}</span>
                    <span>{num(t.scored)}:{num(t.conceded)}</span>{goals && <span>CS{t.clean_sheets}</span>}
                  </span>
                  {tags.length > 0 && <span className="block text-[11px] font-semibold text-amber-600 dark:text-amber-400">{tags.join(' · ')}</span>}
                </span>
                <span className={cn('shrink-0 text-sm font-black tabular-nums', diff > 0 ? REC_WON : diff < 0 ? REC_LOST : 'text-slate-500')}>{diff > 0 ? '+' : ''}{num(diff)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StillToPlay({ s }: { s: SportStats }) {
  return (
    <section className={CARD}>
      <CardHead icon={<CalendarClock size={16} />} title="Still to play" action={<span className={cn('ml-auto', MUTED)}>{s.total - s.locked - s.awaiting_lock > 0 ? plural(s.total - s.locked - s.awaiting_lock, 'match', 'matches') : ''}</span>} />
      {s.remaining.length === 0 ? <EmptyState bare compact icon={<CalendarClock size={22} />} title="Nothing left to play" description={s.awaiting_lock ? `${plural(s.awaiting_lock, 'result')} awaiting the lock.` : 'Every match is done.'} /> : (
        <ul className="max-h-96 overflow-y-auto">
          {s.remaining.map((m) => (
            <li key={m.fixture_id} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{m.home} <span className="font-normal text-slate-400">vs</span> {m.away}</span>
                  {m.live && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" />Live{m.score ? ` ${m.score}` : ''}</span>}
                </span>
                <span className={cn('block truncate', MUTED)}>{[m.draw, m.round, m.ground].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="shrink-0 text-right text-[11px] font-semibold text-slate-500">{m.at ? fmtTime(m.at) : 'Time TBC'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SportDetail({ eventId, sportId, onPlayer }: { eventId: string; sportId: string; onPlayer?: (id: string) => void }) {
  const { data: s, isLoading } = useApi<SportStats>(`/championships/${eventId}/stats/sports/${sportId}`);
  const [allBoards, setAllBoards] = useState(false);

  if (isLoading || !s) {
    return (
      <div className="space-y-5" aria-hidden>
        <Skeleton className="h-44" rounded="rounded-2xl" />
        <div className="grid gap-5 md:grid-cols-2"><Skeleton className="h-44" rounded="rounded-2xl" /><Skeleton className="h-44" rounded="rounded-2xl" /></div>
      </div>
    );
  }
  const f = s.facts;
  const noun = s.score_noun;
  const h = s.headline;
  const champions = s.draws.filter((d) => d.champion);
  const boards = allBoards ? s.boards : s.boards.slice(0, SPORT_STATS_BOARDS_SHOWN);
  const figures: Array<[string, React.ReactNode]> = [
    ['Official matches', f.matches],
    [`${cap(noun)} scored`, num(f.scored)],
    [`${cap(noun)} per match`, f.per_match == null ? '-' : num(f.per_match)],
    f.clean_sheets != null ? ['Clean sheets', f.clean_sheets] : ['Draws', f.draws],
    s.milestone_name ? [s.milestone_name, f.milestones] : ['Walkovers', f.walkovers],
    f.shootouts != null ? ['Penalty shootouts', f.shootouts] : ['Teams still in', f.still_in],
  ];

  return (
    <div className="space-y-5">
      <section className={cn(CARD, 'p-4')}>
        <div className="flex items-center gap-3">
          <span className="text-3xl" aria-hidden>{s.icon || '🏅'}</span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-black text-slate-800 dark:text-slate-100">{s.name}</h2>
            <p className={MUTED}>{s.locked} of {plural(s.total, 'match', 'matches')} official{s.awaiting_lock ? ` · ${plural(s.awaiting_lock, 'result')} awaiting the lock` : ''}</p>
          </div>
        </div>
        <p className="mt-3 text-sm text-slate-700 dark:text-slate-200">
          {champions.length > 0
            ? <>Champions: {champions.map((d, i) => <span key={d.draw_id}>{i > 0 && ', '}<b>{d.champion}</b>{s.draws.length > 1 ? ` (${d.name})` : ''}</span>)}. </>
            : null}
          {f.matches > 0 ? <><b>{num(f.scored)}</b> {noun} in <b>{f.matches}</b> official {f.matches === 1 ? 'match' : 'matches'}. </> : 'No official results yet. '}
          {s.pott[0] && <><b>{s.pott[0].name}</b> leads the Player of the Tournament race{f.still_in ? <>, and <b>{f.still_in}</b> {f.still_in === 1 ? 'team is' : 'teams are'} still in it</> : null}.</>}
        </p>
        <div className="mt-3"><Meter done={s.locked} total={s.total} /></div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {figures.map(([label, v]) => <Figure key={label} label={label} value={v} />)}
        </div>
      </section>

      {h && (
        <div className="grid gap-5 lg:grid-cols-2">
          <PlayerOfTournament s={s} onPlayer={onPlayer} />
          <section className={CARD}>
            <CardHead icon={<Trophy size={16} />} title={noun === 'goals' && h.key === 'goals' ? 'Golden Boot' : `Top ${h.label.toLowerCase()}`} />
            {s.scorers.length === 0 ? <EmptyState bare compact icon={<Trophy size={22} />} title="Nobody yet" description="Fills in as scored results are locked." /> : (
              <div className="p-4"><ValueBars unit={h.label.toLowerCase()} rows={s.scorers.slice(0, SPORT_CHART_ROWS).map((r) => ({ id: r.user_id, label: r.name, sub: r.team, value: r.value }))} /></div>
            )}
          </section>
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <MatchCard title="Biggest win" icon={<Swords size={16} />} m={s.biggest_win}
          note={s.biggest_win ? `Won by ${num(Math.abs(s.biggest_win.home_score - s.biggest_win.away_score))} ${noun}` : ''} />
        <TopMatches s={s} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {s.milestone_name ? (
          <section className={CARD}>
            <CardHead icon={<Medal size={16} />} title={s.milestone_name} action={<span className={cn('ml-auto', MUTED)}>{plural(s.milestones.length, 'time')}</span>} />
            {s.milestones.length === 0 ? <EmptyState bare compact icon={<Medal size={22} />} title="None yet" description="Shows each time a player reaches the mark in one match." /> : (
              <ul className="max-h-80 overflow-y-auto">
                {s.milestones.map((m, i) => (
                  <li key={i} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
                    <span className="grid h-9 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-base font-black tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{num(m.value)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100">{m.player} <span className="font-semibold text-slate-400">· {m.name.replace(/s$/, '')}</span></span>
                      <span className={cn('block truncate', MUTED)}>{[m.team, m.opponent ? `vs ${m.opponent}` : null, m.round, m.date].filter(Boolean).join(' · ')}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <section className={CARD}>
            <CardHead icon={<Flame size={16} />} title="Best in a single match" />
            {s.bests.length === 0 ? <EmptyState bare compact icon={<Flame size={22} />} title="No standout games yet" description="The best one-match figures show once scored results are locked." /> : (
              <ul>
                {s.bests.map((b) => (
                  <li key={b.key} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
                    <span className="grid h-10 w-12 shrink-0 place-items-center rounded-xl bg-amber-50 text-lg font-black tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{num(b.value)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100">{b.label} <span className="font-semibold text-slate-500">· {b.name}</span></span>
                      <span className={cn('block truncate', MUTED)}>{[b.team, b.opponent ? `vs ${b.opponent}` : null, b.date].filter(Boolean).join(' · ')}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <section className={CARD}>
          <CardHead icon={<Layers size={16} />} title={`${cap(noun)} by round`} />
          {s.by_round.length === 0 ? <EmptyState bare compact icon={<Layers size={22} />} title="Nothing yet" description="Shows once results are locked." /> : (
            <div className="p-4"><ValueBars unit={noun} rows={s.by_round.map((r) => ({ id: r.stage, label: r.stage, sub: `${plural(r.matches, 'match', 'matches')}${r.per_match != null ? ` · ${num(r.per_match)} per match` : ''}`, value: r.scored }))} /></div>
          )}
        </section>
      </div>

      <section className={CARD}>
        <CardHead icon={<BarChart3 size={16} />} title="Player leaderboards"
          action={s.boards.length > SPORT_STATS_BOARDS_SHOWN ? (
            <button type="button" onClick={() => setAllBoards((v) => !v)} className={LINK_CHIP}>{allBoards ? 'Show fewer' : `Show all ${s.boards.length}`}</button>
          ) : undefined} />
        {s.boards.length === 0 ? (
          <EmptyState bare compact icon={<BarChart3 size={22} />} title="No player stats yet" description={`${s.name} leaderboards fill in as its scored results are locked.`} />
        ) : (
          <div className="grid gap-2.5 p-4 sm:grid-cols-2 xl:grid-cols-4">{boards.map((b) => <Board key={b.key} board={b} />)}</div>
        )}
      </section>

      {h && s.scorers.length > 0 && <Scorers s={s} />}

      <div className="grid gap-5 lg:grid-cols-2">
        {s.milestone_name && s.bests.length > 0 ? (
          <section className={CARD}>
            <CardHead icon={<Flame size={16} />} title="Best in a single match" />
            <ul>
              {s.bests.map((b) => (
                <li key={b.key} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
                  <span className="grid h-10 w-12 shrink-0 place-items-center rounded-xl bg-amber-50 text-lg font-black tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{num(b.value)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100">{b.label} <span className="font-semibold text-slate-500">· {b.name}</span></span>
                    <span className={cn('block truncate', MUTED)}>{[b.team, b.opponent ? `vs ${b.opponent}` : null, b.date].filter(Boolean).join(' · ')}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className={cn(CARD, !(s.milestone_name && s.bests.length > 0) && 'lg:col-span-2')}>
          <CardHead icon={<Sigma size={16} />} title={`${s.name} in numbers`} />
          {s.totals.length === 0 && s.faults.length === 0 ? (
            <EmptyState bare compact icon={<Sigma size={22} />} title="No totals yet" description="Totals add up as scored results are locked." />
          ) : (
            <div className="space-y-4 p-4">
              {s.totals.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {s.totals.map((t) => <Figure key={t.key} label={t.label} value={num(t.value)} />)}
                </div>
              )}
              {s.faults.length > 0 && (
                <div>
                  <div className={cn('mb-2 flex items-center gap-1.5', HEAD_CELL)}><AlertTriangle size={12} />Discipline and errors</div>
                  <ul className="flex flex-wrap gap-2">
                    {s.faults.map((t) => (
                      <li key={t.key} className="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
                        {t.label} <span className="font-black tabular-nums">{num(t.value)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <TeamTable stats={s} />

      <div className="grid gap-5 lg:grid-cols-2">
        <section className={CARD}>
          <CardHead icon={<Layers size={16} />} title="Draws" action={<span className={cn('ml-auto', MUTED)}>{plural(s.draws.length, 'draw')}</span>} />
          <ul>{s.draws.map((d) => <DrawRow key={d.draw_id} d={d} />)}</ul>
        </section>
        <StillToPlay s={s} />
      </div>

      <p className="flex items-start gap-2 px-1 text-[11px] leading-relaxed text-slate-400">
        <Info size={13} className="mt-0.5 shrink-0" aria-hidden />
        <span>
          How these are counted: only official (locked) results count, so a played match shows here once it is locked. Team {noun} are the official match scores; walkovers count as a result but not as {noun} scored.
          Player figures come from each match's scoring log.{' '}{s.boards.length === 0 && f.matches > 0 ? 'No player stats were logged for these matches, so player sections are empty.' : ''}
        </span>
      </p>
    </div>
  );
}
