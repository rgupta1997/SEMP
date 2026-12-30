import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, CalendarCheck, CalendarClock, Check, Crown, Flame, Gauge, Hourglass, Info, Layers, Medal, Scale, Sigma, Swords, Trophy, User, Users } from 'lucide-react';
import {
  DOUBLES_AS_PAIRS, PROVEN_MATCHES, RUBBERS_AS_MATCHES, RUBBERS_PLAYED, type ScorerStanding,
  SPORT_POTT_ROWS, SPORT_POTT_WEIGHTS, rateQualifier, SPORT_STATS_BOARDS_SHOWN,
  type EventStatsOrg, type SportStats, type SportStatsDraw, type SportStatsMatch,
} from '@semp/shared';
import { EmptyState, SearchInput, Skeleton, cn } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';
import { TeamAvatar, ViewTabs } from '../../schedule/ScheduleParts';
import { RankBadge } from '../../../components/RankBadge';
import { COLUMNS_IN_VIEW, Columns, Visual } from './report';
import { Board, CARD, CardHead, Figure, HEAD_CELL, LINK_CHIP, MUTED, Meter, StarName, ValueBars, cap, num, plural, sharedRanks } from './parts';

// One sport in depth: facts, the Player of the Tournament race, top scorers, records,
// milestones, scoring by round, every leaderboard, totals, draws and what is left.

// Still in during the draw; once a final is won, W for the winners and Out for the rest.
const TAG = 'inline-flex items-center justify-center gap-0.5 justify-self-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide';
const StandingTag = ({ standing }: { standing: ScorerStanding }) => {
  if (standing === 'out') return <span className="justify-self-center text-[10px] font-semibold text-slate-400 dark:text-slate-500">Out</span>;
  if (standing === 'won') return <span title="Won the draw" className={cn(TAG, 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300')}><Crown size={10} aria-hidden />W</span>;
  return <span title="Still in the draw" className={cn(TAG, 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300')}>In</span>;
};
const fmtTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** The most one-sided result, read like a result poster: winner left, margin as the headline, share bar for how lopsided. */
function BiggestWin({ m, noun }: { m: SportStatsMatch | null; noun: string }) {
  const icon = <Swords size={16} />;
  if (!m) return <section className={CARD}><CardHead icon={icon} title="Biggest win" /><EmptyState bare compact icon={icon} title="Nothing yet" description="Shows once results are locked." /></section>;
  const homeWon = m.home_score >= m.away_score;
  const w = homeWon ? { name: m.home, score: m.home_score } : { name: m.away, score: m.away_score };
  const l = homeWon ? { name: m.away, score: m.away_score } : { name: m.home, score: m.home_score };
  const margin = w.score - l.score;
  const one = noun.replace(/s$/, '');
  const inner = m.inner && (homeWon ? [m.inner.home, m.inner.away] : [m.inner.away, m.inner.home]);
  const side = (t: { name: string }, won: boolean) => (
    <span className="flex min-w-0 flex-col items-center gap-1.5 text-center">
      <span className={cn('rounded-full', won ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-white dark:ring-offset-slate-900' : 'opacity-60')}><TeamAvatar name={t.name} short={t.name} /></span>
      <span className={cn('w-full truncate text-[15px]', won ? 'font-black text-slate-900 dark:text-white' : 'font-semibold text-slate-500 dark:text-slate-400')}>{t.name}</span>
      <span className={cn('rounded-full px-2 py-px text-[10px] font-bold uppercase tracking-wide', won ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'text-slate-400')}>{won ? 'Winner' : 'Lost'}</span>
    </span>
  );
  return (
    <section className={cn(CARD, 'flex flex-col')}>
      <CardHead icon={icon} title="Biggest win" action={<span className={cn('ml-auto', MUTED)}>Largest winning margin</span>} />
      <div className="flex flex-1 flex-col justify-center gap-4 p-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          {side(w, true)}
          <span className="flex flex-col items-center gap-1.5">
            <span className="whitespace-nowrap text-4xl font-black tabular-nums leading-none text-slate-900 dark:text-white">{num(w.score)}<span className="mx-1.5 text-slate-300 dark:text-slate-600">-</span>{num(l.score)}</span>
            <span className="whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-black text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">+{num(margin)} {margin === 1 ? one : noun}</span>
            {inner && <span className={cn('whitespace-nowrap tabular-nums', MUTED)}>{num(inner[0])}-{num(inner[1])} {m.inner!.unit}</span>}
          </span>
          {side(l, false)}
        </div>
        <p className="border-t border-dashed border-slate-200 pt-3 text-center text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">
          <b className="font-black text-slate-900 dark:text-white">{w.name}</b> beat {l.name} by {num(margin)} {margin === 1 ? one : noun}
          {l.score === 0 && <span className="ml-1.5 align-middle text-[10px] font-black uppercase tracking-wide text-emerald-600 dark:text-emerald-400">{/rubber|set|game|frame|board/.test(noun) ? 'Clean sweep' : 'Shutout'}</span>}
        </p>
        <ul className="flex flex-wrap justify-center gap-1.5">
          {[m.draw, m.round, m.date && fmtDay(m.date)].filter(Boolean).map((x) => (
            <li key={x as string} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{x}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// Same order as the server: the inner total when every row has one, else the score then the inner total.
const topKey = (deep: boolean) => (m: SportStatsMatch) => {
  const inner = m.inner ? m.inner.home + m.inner.away : '';
  return deep ? `${inner}` : `${m.home_score + m.away_score}|${inner}`;
};

function TopMatches({ s }: { s: SportStats }) {
  return (
    // Rows share the card's height, so a short list fills the space beside Biggest win.
    <section className={cn(CARD, 'flex flex-col')}>
      <CardHead icon={<Flame size={16} />} title="Highest scoring matches" />
      {s.top_scoring.length === 0 ? <EmptyState bare compact icon={<Flame size={22} />} title="Nothing yet" description="Shows once results are locked." /> : (
        <ol className="flex flex-1 flex-col">
          {s.top_scoring.map((m, i, all) => (
            <li key={m.fixture_id} className="flex flex-1 items-center gap-3 border-t border-slate-100 px-4 py-3 first:border-t-0 dark:border-slate-800">
              <RankBadge pos={sharedRanks(all.map(topKey(all.every((x) => x.inner))))[i]} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{m.home} <span className="font-black tabular-nums">{num(m.home_score)}-{num(m.away_score)}</span> {m.away}</span>
                <span className={cn('block truncate', MUTED)}>{[m.inner && `${num(m.inner.home)}-${num(m.inner.away)} ${m.inner.unit}`, m.draw, m.round, m.date].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="shrink-0 text-right text-xs font-bold tabular-nums text-slate-500">
                {all.every((x) => x.inner) ? `${num(m.inner!.home + m.inner!.away)} ${m.inner!.unit}` : `${num(m.home_score + m.away_score)} ${s.score_noun}`}
              </span>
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
/**
 * Empty state for a player figure. Before any result is locked it fills in as results land; once results are
 * locked without counting stats (games, goals), it says only results were entered, e.g. cricket kept elsewhere.
 */
/** Locked results with no lineup, so nobody can be credited: the page drops its player cards. */
const noPlayerCredit = (s: SportStats) => s.uncredited > 0 && s.pott.length === 0 && s.boards.length === 0;
const rubberUnit = (s: SportStats) => (s.family === 'board' ? 'board' : 'rubber');

function playerEmpty(s: SportStats, icon: React.ReactNode, title: string, description: string) {
  // Results exist but no lineup said who played each rubber, so they belong to the team and no player is credited.
  if (noPlayerCredit(s)) {
    const unit = rubberUnit(s);
    return (
      <EmptyState bare compact icon={icon} title="No player credited yet"
        description={`In ${plural(s.uncredited, 'locked match', 'locked matches')}, who played each ${unit} wasn't recorded, so results can't be given to individual players. This fills in when scorers pick the players for each ${unit}.`} />
    );
  }
  // Results locked but no counting stats: say so, rather than "yet", which reads like waiting for matches.
  const resultsOnly = s.locked > 0 && s.scorers.length === 0 && s.totals.length === 0;
  if (!resultsOnly) return <EmptyState bare compact icon={icon} title={title} description={description} />;
  const what = s.headline ? s.headline.label.toLowerCase() : 'player stats';
  const scores = s.boards.length === 0 ? 'final scores were' : 'who won each game was';
  return (
    <EmptyState bare compact icon={icon} title={`No ${what} recorded`}
      description={`${plural(s.locked, 'match', 'matches')} locked, but only ${scores} entered, not ${what}. This fills in when ${s.name} matches are scored in full.`} />
  );
}

const TOTAL_TILE_MAX_H = '5.5rem';
// A figure on the crowned player's line: bold number, plain noun.
const STAR_PILL = 'inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-amber-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-amber-500/30';

function PlayerOfTournament({ s }: { s: SportStats }) {
  const h = s.headline;
  const lead = s.pott[0];
  const stat = h?.label.toLowerCase() ?? 'stat';
  const W = SPORT_POTT_WEIGHTS;
  // Players level at the cut-off scroll inside a box sized to the first rows.
  const extra = Math.max(0, s.pott.length - SPORT_POTT_ROWS);
  const box = useRef<HTMLDivElement>(null);
  const [boxH, setBoxH] = useState<number>();
  useLayoutEffect(() => {
    const last = box.current?.querySelectorAll('tbody tr')[SPORT_POTT_ROWS - 1] as HTMLElement | undefined;
    setBoxH(extra && last ? last.offsetTop + last.offsetHeight : undefined);
  }, [extra, s.pott]);
  // Each column and what it adds, read the same way in the legend and each row's breakdown.
  const pts = (n: number) => `${n} point${n === 1 ? '' : 's'} each`;
  const times = (n: number) => (n === 1 ? '' : ` ×${n}`);
  const parts: Array<{ col: string; text: string }> = [
    { col: 'Group', text: `${stat} in group and league matches, ${pts(W.group)}` },
    { col: 'KO', text: `${stat} in knockout matches, ${pts(W.knockout)}` },
  ];
  const group = (p: SportStats['pott'][number]) => p.stat - p.knockout;
  // When the index is level, say which tie-break gave the lead, so the crown never looks arbitrary.
  const levelOnIndex = lead ? s.pott.filter((p) => p.index === lead.index && p.rank > 1) : [];
  const next = levelOnIndex[0];
  const decider = !lead || !next ? null
    : `Level on ${num(lead.index)} with ${plural(levelOnIndex.length, 'other')}, ahead on ${next.awards !== lead.awards
      ? `match awards (${lead.awards} vs ${next.awards})` : `fewer matches (${lead.matches} vs ${next.matches})`}`;
  // Players level on every tie-break share the crown; nobody wins it on their name.
  const crown = lead && { user_id: lead.user_id, name: lead.name, team: lead.team, label: 'Index', value: lead.index, matches: lead.matches, level: s.pott.filter((p) => p.rank === 1 && p.user_id !== lead.user_id).map((p) => ({ user_id: p.user_id, name: p.name, team: p.team })) };
  const breakdown = (p: SportStats['pott'][number]) => `${num(group(p))}${times(W.group)} + ${num(p.knockout)}${times(W.knockout)} = ${num(p.index)}`;
  return (
    <section className={CARD}>
      <CardHead icon={<Crown size={16} />} title="Player of the Tournament" />
      {!lead ? playerEmpty(s, <Crown size={22} />, 'No race yet', 'Starts once scored results are locked.') : (
        <>
          <div className="group relative flex w-full items-center gap-3 border-b border-slate-100 bg-amber-50/50 px-4 py-3 dark:border-slate-800 dark:bg-amber-500/5">
            <span className="text-2xl" aria-hidden>👑</span>
            <span className="min-w-0 flex-1">
              <StarName star={crown} sport={s.name} stat={`an index of ${num(lead.index)}, ${plural(lead.awards, 'award')} and ${plural(lead.matches, 'match', 'matches')}`}
                showTeam sheetTitle={`Shared Player of the Tournament in ${s.name}`} className="!mt-0 truncate text-base font-black text-slate-800 dark:text-slate-100" />
              {crown.level.length ? <span className={cn('block truncate', MUTED)}>Level on index, awards and matches</span> : (
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  {lead.team && <span className="mr-0.5 text-xs font-semibold text-slate-500 dark:text-slate-400">{lead.team}</span>}
                  <span className={STAR_PILL}><b className="font-black tabular-nums text-slate-900 dark:text-white">{num(lead.stat)}</b>{stat}</span>
                  {lead.awards > 0 && <span className={STAR_PILL}><Medal size={12} className="shrink-0 text-amber-600 dark:text-amber-400" aria-hidden /><b className="font-black tabular-nums text-slate-900 dark:text-white">{lead.awards}</b>{lead.awards === 1 ? 'award' : 'awards'}</span>}
                </span>
              )}
              {decider && !crown.level.length && (
                <span className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300"><Scale size={12} className="shrink-0" aria-hidden />{decider}</span>
              )}
            </span>
            <span className="text-right" title={breakdown(lead)}><span className="block text-xl font-black tabular-nums text-amber-700 dark:text-amber-300">{num(lead.index)}</span><span className="text-[10px] font-bold uppercase text-slate-400">Index</span><span className="block text-[10px] tabular-nums text-slate-400">{breakdown(lead)}</span></span>
          </div>
          <div className="border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">How the index is worked out: {stat} in knockout matches are worth {W.knockout === 2 * W.group ? 'double' : `${W.knockout} points`}.</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {parts.map((x) => (
                <li key={x.col} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  <span className="font-black text-slate-800 dark:text-slate-100">{x.col}</span> {x.text}
                </li>
              ))}
            </ul>
          </div>
          <div ref={box} className={cn('relative overflow-x-auto', extra > 0 && 'overflow-y-auto overscroll-contain')} style={{ maxHeight: boxH }}>
            <table className="w-full text-xs">
              <thead className={cn(HEAD_CELL, 'sticky top-0 z-10 bg-white dark:bg-slate-900')}>
                <tr className="text-left"><th className="px-3 py-2">#</th><th className="py-2">Player</th><th className="px-2 py-2 text-right" title={`${h?.label} in group and league matches`}>Group{times(W.group)}</th><th className="px-2 py-2 text-right" title={`${h?.label} in knockout matches`}>KO{times(W.knockout)}</th><th className="px-3 py-2 text-right">Index</th></tr>
              </thead>
              <tbody>
                {s.pott.map((p) => (
                  <tr key={p.user_id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2"><RankBadge pos={p.rank} /></td>
                    <td className="max-w-[10rem] py-2"><span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{p.name}</span><span className="block truncate text-[10px] text-slate-400">{p.team}</span></td>
                    <td className="px-2 py-2 text-right tabular-nums">{num(group(p))}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{num(p.knockout)}</td>
                    <td className="px-3 py-2 text-right font-black tabular-nums text-slate-800 dark:text-slate-100" title={breakdown(p)}>{num(p.index)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">Example: {lead.name} has {num(lead.stat)} {stat}, {num(group(lead))} in groups and {num(lead.knockout)} in knockouts, so {breakdown(lead)}. Ties go to more match awards, then fewer matches; players level on all three share a rank.{extra > 0 && ` ${plural(extra, 'more player')} level at the cut-off: scroll the table.`}</p>
        </>
      )}
    </section>
  );
}

type SideView = 'singles' | 'doubles';

function Scorers({ s }: { s: SportStats }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [side, setSide] = useState<SideView>('singles');
  const h = s.headline!;
  const split = s.scorer_split;
  const list = split ? split[side] : s.scorers;
  const pairs = !!split && side === 'doubles';
  // Split by side, each tab holds one kind of rubber, so the short note is enough.
  const rubberNote = split ? RUBBERS_PLAYED : RUBBERS_AS_MATCHES;
  const unitNote = s.scorer_unit === 'rubbers' ? `${rubberNote} ${PROVEN_MATCHES}` : PROVEN_MATCHES;
  const rows = useMemo(() => list.filter((r) => `${r.name} ${r.team ?? ''}`.toLowerCase().includes(q.toLowerCase())), [list, q]);
  const shown = all || q ? rows : rows.slice(0, 15);
  return (
    <section className={CARD}>
      <CardHead icon={<Users size={16} />} title={`Every ${pairs ? 'pair' : 'player'} with ${h.label.toLowerCase()}`} action={<span className={cn('ml-auto', MUTED)}>{plural(list.length, pairs ? 'pair' : 'player')}</span>} />
      <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput pill value={q} onChange={setQ} placeholder="Search player or team" className="w-full sm:w-72" />
          {split && <ViewTabs size="sm" value={side} onChange={setSide} options={[{ value: 'singles', label: 'Singles', icon: User }, { value: 'doubles', label: 'Doubles', icon: Users }]} />}
        </div>
        {s.scorer_unit === 'rubbers' && <p className={cn('mt-2', MUTED)}>{rubberNote}</p>}
        {pairs && <p className={cn('mt-1', MUTED)}>{DOUBLES_AS_PAIRS}</p>}
      </div>
      <div className={cn('grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_4rem_3.25rem] gap-x-3 px-4 py-2', HEAD_CELL)}>
        <span>{pairs ? 'Pair' : 'Player'}</span><span className="text-right">{h.short}</span><span className="text-right" title={unitNote}>M</span><span className="text-right" title={unitNote}>Per M</span><span className="whitespace-nowrap text-center">Still in</span>
      </div>
      <ul className="max-h-[28rem] overflow-y-auto">
        {shown.map((r) => (
          <li key={r.user_id} className="grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_4rem_3.25rem] items-center gap-x-3 border-t border-slate-100 px-4 py-2 text-sm dark:border-slate-800">
            <span className="min-w-0"><span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{r.name}</span><span className="block truncate text-[11px] text-slate-400">{r.team}</span></span>
            <span className="text-right font-black tabular-nums text-slate-800 dark:text-slate-100">{num(r.value)}</span>
            <span className="text-right tabular-nums text-slate-500">{r.matches}</span>
            <span className="text-right tabular-nums text-slate-500">{num(r.per_match)}</span>
            <StandingTag standing={r.standing} />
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

/** Shown once nothing is left to play: a completion badge when every result is official, else what still needs the lock. */
function SportComplete({ s }: { s: SportStats }) {
  const champions = s.draws.filter((d) => d.champion);
  if (s.awaiting_lock) {
    const official = s.locked;
    return (
      <div className="flex flex-1 flex-col justify-center bg-gradient-to-br from-amber-400/[0.10] via-white to-white px-5 py-6 dark:from-amber-400/[0.10] dark:via-slate-900 dark:to-slate-900">
        <div className="flex flex-col items-center text-center sm:flex-row sm:items-center sm:gap-5 sm:text-left">
          <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-amber-400 text-white shadow-[0_0_0_4px_rgba(251,191,36,0.20),0_0_0_9px_rgba(251,191,36,0.08)]" aria-hidden>
            <Hourglass size={26} strokeWidth={2.2} />
          </span>
          <div className="mt-3 min-w-0 sm:mt-0">
            <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-amber-700 dark:text-amber-300">Almost complete</p>
            <p className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">Every match has been played</p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {plural(s.awaiting_lock, 'result')} still {s.awaiting_lock === 1 ? 'needs' : 'need'} to be locked before {s.name} is complete{champions.length ? ` · ${plural(champions.length, 'title')} decided` : ''}.
            </p>
          </div>
        </div>
        <div className="mt-5">
          <Meter done={official} total={s.total} pending={s.awaiting_lock} />
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-400" aria-hidden /><b className="tabular-nums">{official}</b> official</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden /><b className="tabular-nums">{s.awaiting_lock}</b> awaiting the lock</span>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="relative flex flex-1 flex-col justify-center overflow-hidden bg-gradient-to-br from-[#e0a100]/[0.10] via-white to-white px-5 py-6 dark:from-[#e0a100]/[0.12] dark:via-slate-900 dark:to-slate-900">
      <div className="flex flex-col items-center text-center sm:flex-row sm:items-center sm:gap-5 sm:text-left">
        <span className="relative grid h-16 w-16 shrink-0 place-items-center rounded-full bg-[#e0a100] text-white shadow-[0_0_0_4px_rgba(224,161,0,0.18),0_0_0_9px_rgba(224,161,0,0.08)]" aria-hidden>
          <Trophy size={28} strokeWidth={2.2} />
          <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-white ring-2 ring-[#e0a100] dark:bg-slate-900"><Check size={13} strokeWidth={3} className="text-[#e0a100]" /></span>
        </span>
        <div className="mt-3 min-w-0 sm:mt-0">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#9a6f00] dark:text-[#f0c040]">Sport complete</p>
          <p className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">{s.name} is in the books</p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            All {plural(s.locked, 'match', 'matches')} played and official{champions.length ? ` · ${plural(champions.length, 'title')} decided` : ''}.
          </p>
        </div>
      </div>
    </div>
  );
}

/** The sport's champions, one gold tile per draw: who won, the final's score, and the rest of the podium. */
function Champions({ s }: { s: SportStats }) {
  const decided = s.draws.filter((d) => d.champion);
  if (!decided.length) return null;
  const many = s.draws.length > 1;
  return (
    <ul className={cn('grid gap-3', decided.length > 1 && 'sm:grid-cols-2', decided.length > 2 && 'xl:grid-cols-3')}>
      {decided.map((d) => {
        const f = d.final;
        const home = f && f.home === d.champion;
        const score = f ? (home ? `${f.home_score}-${f.away_score}` : `${f.away_score}-${f.home_score}`) : null;
        return (
          <li key={d.draw_id} className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#e0a100]/[0.16] via-[#e0a100]/[0.05] to-white p-4 ring-1 ring-[#e0a100]/40 dark:from-[#e0a100]/[0.18] dark:via-[#e0a100]/[0.05] dark:to-slate-900 dark:ring-[#e0a100]/30">
            <div className="relative flex items-center gap-3.5">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#e0a100] text-white shadow-[0_0_0_4px_rgba(224,161,0,0.18)]" aria-hidden><Crown size={22} strokeWidth={2.2} /></span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#9a6f00] dark:text-[#f0c040]">{many ? `${d.name} champion` : 'Champion'}</p>
                <p className="truncate text-xl font-black leading-tight text-slate-900 dark:text-white">{d.champion}</p>
                {d.runner_up && (
                  <p className="mt-0.5 truncate text-xs text-slate-600 dark:text-slate-300">
                    Beat <b className="font-semibold">{d.runner_up}</b>{score ? <> <b className="font-semibold tabular-nums">{score}</b></> : null} in the final
                  </p>
                )}
              </div>
            </div>
            {(d.runner_up || d.third) && (
              <div className="relative mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[#e0a100]/20 pt-2.5 text-xs text-slate-600 dark:text-slate-300">
                {d.runner_up && <span className="flex min-w-0 items-center gap-1.5"><span className="h-2 w-2 shrink-0 rounded-full bg-slate-400" aria-hidden />Runner-up <b className="truncate font-semibold text-slate-800 dark:text-slate-100">{d.runner_up}</b></span>}
                {d.third && <span className="flex min-w-0 items-center gap-1.5"><span className="h-2 w-2 shrink-0 rounded-full bg-[#b26a2e]" aria-hidden />Third <b className="truncate font-semibold text-slate-800 dark:text-slate-100">{d.third}</b></span>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function StillToPlay({ s }: { s: SportStats }) {
  return (
    <section className={cn(CARD, 'flex flex-col')}>
      <CardHead icon={s.remaining.length ? <CalendarClock size={16} /> : <CalendarCheck size={16} />} title={s.remaining.length ? 'Still to play' : 'Completion'} action={<span className={cn('ml-auto', MUTED)}>{s.total - s.locked - s.awaiting_lock > 0 ? plural(s.total - s.locked - s.awaiting_lock, 'match', 'matches') : ''}</span>} />
      {s.remaining.length === 0 ? <SportComplete s={s} /> : (
        <ul className="max-h-96 overflow-y-auto">
          {s.remaining.map((m) => (
            <li key={m.fixture_id} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {/* A race has no two sides: "100m Sprint · Heat 1". */}
                    {m.away ? <>{m.home} <span className="font-normal text-slate-400">vs</span> {m.away}</> : [m.draw, m.home].filter(Boolean).join(' · ')}
                  </span>
                  {m.live && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" />Live{m.score ? ` ${m.score}` : ''}</span>}
                </span>
                <span className={cn('block truncate', MUTED)}>{(m.away ? [m.draw, m.round, m.ground] : [m.ground]).filter(Boolean).join(' · ')}</span>
              </span>
              <span className="shrink-0 text-right text-[11px] font-semibold text-slate-500">{m.at ? fmtTime(m.at) : 'Time TBC'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Efficiency next to the Player of the Tournament's volume: the headline stat per match played. Only players with
 * half the busiest player's matches qualify, so one big game can't top it.
 */
function PerMatch({ s, stat }: { s: SportStats; stat: string }) {
  const minMatches = rateQualifier(s.scorers.map((r) => r.matches));
  const rows = s.scorers.filter((r) => r.matches >= minMatches)
    .sort((a, b) => b.per_match - a.per_match || b.value - a.value || a.name.localeCompare(b.name));
  const volume = s.scorers[0];
  const best = rows[0];
  const label = stat.toLowerCase();
  return (
    <section className={cn(CARD, 'flex flex-col')}>
      <CardHead icon={<Gauge size={16} />} title={`Average ${label} per match`} />
      {s.scorers.length === 0 ? playerEmpty(s, <Gauge size={22} />, 'Nobody yet', 'Fills in as scored results are locked.') : (
        <>
          <p className={cn('px-4 pt-3', MUTED)}>Average {label} per match: each player's total divided by the matches they played, so it shows who did the most each time out. A match only counts when the player is proven to have played it: named on the team sheet, or credited with an action of their own. Players with {minMatches}+ matches (half the most played).</p>
          {/* Out of flow, so the card takes its neighbour's height and the list scrolls inside it. */}
          <div className="relative min-h-[30rem] flex-1">
            <div className="absolute inset-0 overflow-y-auto overscroll-contain p-4">
            <ValueBars fill unit={`${label} per match`}
              rows={rows.map((r) => ({ id: r.user_id, label: r.name, sub: `${r.team ? `${r.team} · ` : ''}${num(r.value)} in ${plural(r.matches, 'match', 'matches')}`, value: r.per_match }))} />
            </div>
          </div>
          {best && volume && best.user_id !== volume.user_id && (
            <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <b className="font-semibold text-slate-700 dark:text-slate-200">{best.name}</b> averaged {num(best.per_match)} a match, more than the top scorer {volume.name} ({num(volume.per_match)}).
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Every institute's official wins in this sport, all draws combined, highest first. */
function WinsByEntrant({ orgs, sportId, sportName, entrants }: { orgs: EventStatsOrg[]; sportId: string; sportName: string; entrants: string }) {
  const one = entrants.replace(/s$/, '').toLowerCase();
  const rows = orgs.map((o) => ({ o, r: o.sports.find((x) => x.sport_id === sportId) }))
    .filter((x): x is { o: EventStatsOrg; r: NonNullable<typeof x.r> } => !!x.r && x.r.played > 0)
    .sort((a, b) => b.r.won - a.r.won || a.r.lost - b.r.lost || a.o.name.localeCompare(b.o.name));
  const top = rows[0];
  return (
    <Visual icon={<BarChart3 size={16} />} title={`Wins by ${one}`} subtitle={`Official ${sportName} matches won by each ${one}, every draw combined; most wins first`}
      footer={top && top.r.won > 0 ? (
        <span className="text-slate-500 dark:text-slate-400">
          <b className="font-semibold text-slate-700 dark:text-slate-200">{top.o.short || top.o.name}</b> won the most: {top.r.won} of {plural(top.r.played, 'match', 'matches')}
          {rows[1] ? `, ahead of ${rows[1].o.short || rows[1].o.name} with ${rows[1].r.won}` : ''}.
        </span>
      ) : undefined}>
      <Columns labelAll unit="wins" height={180} maxCols={COLUMNS_IN_VIEW} empty="Shows once this sport has official results."
        bins={rows.map(({ o, r }) => ({
          label: o.short || o.name, value: r.won,
          tip: `${o.name}: won ${r.won} of ${plural(r.played, 'match', 'matches')}${r.drawn ? `, drew ${r.drawn}` : ''}, lost ${r.lost}`,
        }))} />
    </Visual>
  );
}

const matchLine = (m: { opponent: string | null; date: string | null }) => [m.opponent ? `vs ${m.opponent}` : null, m.date].filter(Boolean).join(' · ') || null;

/** One-match bests. A figure several players hit says so, rather than crediting whoever came first. */
function Bests({ s, fit, fitMin = 'lg:min-h-0' }: { s: SportStats; fit?: boolean; fitMin?: string }) {
  const list = (
    <ul>
      {s.bests.map((b) => {
        // Each holder's own match, shown in the shared list.
        const matchOf = new Map([b, ...b.level].map((m) => [m.user_id, matchLine(m)]));
        return (
          <li key={b.key} className="group relative flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
            <span className="grid h-10 w-12 shrink-0 place-items-center rounded-xl bg-amber-50 text-lg font-black tabular-nums text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{num(b.value)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-slate-500 dark:text-slate-400">{b.label}</span>
              <StarName star={{ ...b, matches: 1 }} sport={s.name} stat={`${num(b.value)} ${b.label.toLowerCase()} in one match`}
                showTeam sheetTitle={`Shared best in ${s.name}: ${b.label}`} detailOf={(id) => matchOf.get(id) ?? null}
                className="!mt-0 truncate text-[13px] text-slate-800 dark:text-slate-100" />
              <span className={cn('block truncate', MUTED)}>{[b.team, matchLine(b)].filter(Boolean).join(' · ')}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
  // fit: no height of its own, so the card beside it sets the row height and the list scrolls inside.
  return fit ? <div className={cn('relative min-h-80 flex-1', fitMin)}><div className="absolute inset-0 overflow-y-auto overscroll-contain">{list}</div></div> : list;
}

export function SportDetail({ eventId, sportId, orgs, entrants }: {
  eventId: string; sportId: string; orgs: EventStatsOrg[]; entrants: string;
}) {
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
  const players = !noPlayerCredit(s);
  // Some matches went unrecorded: a player card with nothing in it is dropped, not shown empty.
  const thin = s.uncredited > 0;
  const showPott = !!h && players && !(thin && s.pott.length === 0 && s.scorers.length === 0);
  const showBests = players && !(thin && s.bests.length === 0 && s.milestones.length === 0) && (!!s.milestone_name || s.bests_possible);
  const showTotals = !(thin && s.totals.length === 0 && s.faults.length === 0) && (players || s.totals.length > 0 || s.faults.length > 0);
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
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-2xl dark:bg-brand-500/15" aria-hidden>{s.icon || '🏅'}</span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xl font-black text-slate-900 dark:text-white">{s.name}</h2>
            <p className={MUTED}>{s.locked} of {plural(s.total, 'match', 'matches')} official{s.awaiting_lock ? ` · ${plural(s.awaiting_lock, 'result')} awaiting the lock` : ''}</p>
          </div>
        </div>
        {champions.length > 0 && <div className="mt-4"><Champions s={s} /></div>}
        <p className="mt-4 text-sm text-slate-700 dark:text-slate-200">
          {f.matches > 0 ? <><b>{num(f.scored)}</b> {noun} in <b>{f.matches}</b> official {f.matches === 1 ? 'match' : 'matches'}. </> : 'No official results yet. '}
          {s.pott[0] && <><b>{s.pott[0].name}</b> leads the Player of the Tournament race{f.still_in ? <>, and <b>{f.still_in}</b> {f.still_in === 1 ? 'team is' : 'teams are'} still in it</> : null}.</>}
        </p>
        <div className="mt-3"><Meter done={s.locked} total={s.total} pending={s.awaiting_lock} /></div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {figures.map(([label, v]) => <Figure key={label} label={label} value={v} />)}
        </div>
      </section>

      <WinsByEntrant orgs={orgs} sportId={sportId} sportName={s.name} entrants={entrants} />

      {s.uncredited > 0 && (
        <p className={cn(CARD, 'flex items-start gap-3 px-4 py-3 text-sm text-slate-600 dark:text-slate-300')}>
          <Info size={16} className="mt-0.5 shrink-0 text-slate-400" aria-hidden />
          {!players ? (
            <span>
              <b className="font-semibold text-slate-800 dark:text-slate-100">Player stats are hidden for {s.name}.</b>{' '}
              In {plural(s.uncredited, 'locked match', 'locked matches')}, who played each {rubberUnit(s)} wasn't recorded, so results belong to the teams, not to any one player.
              They show here once scorers pick the players for each {rubberUnit(s)}.
            </span>
          ) : (
            <span>
              <b className="font-semibold text-slate-800 dark:text-slate-100">Player figures cover only part of {s.name}.</b>{' '}
              In {s.uncredited} of {plural(s.locked, 'locked match', 'locked matches')}, who played each {rubberUnit(s)} wasn't recorded, so those results count for the teams only.
            </span>
          )}
        </p>
      )}

      {h && showPott && (
        <div className="grid gap-5 lg:grid-cols-2">
          <PlayerOfTournament s={s} />
<PerMatch s={s} stat={h.label} />
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <BiggestWin m={s.biggest_win} noun={noun} />
        <TopMatches s={s} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {!showBests ? null : s.milestone_name ? (
          <section className={CARD}>
            <CardHead icon={<Medal size={16} />} title={s.milestone_name} action={<span className={cn('ml-auto', MUTED)}>{plural(s.milestones.length, 'time')}</span>} />
            {s.milestones.length === 0 ? playerEmpty(s, <Medal size={22} />, 'None yet', 'Shows each time a player reaches the mark in one match.') : (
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
        ) : !s.bests_possible ? null : (
          <section className={cn(CARD, 'flex flex-col')}>
            <CardHead icon={<Flame size={16} />} title="Best in a single match" />
            {s.bests.length === 0 ? playerEmpty(s, <Flame size={22} />, 'No standout games yet', 'The best one-match figures show once scored results are locked.') : (
              <Bests s={s} fit />
            )}
          </section>
        )}
        {/* Per match rather than totals: a round's total mostly reflects how many matches it had. Fills the card's height. */}
        <section className={cn(CARD, 'flex flex-col', !showBests && 'lg:col-span-2')}>
          <CardHead icon={<Layers size={16} />} title={`${cap(noun)} per match, by round`} />
          {s.by_round.length === 0 ? <EmptyState bare compact icon={<Layers size={22} />} title="Nothing yet" description="Shows once results are locked." /> : (
            <>
              <p className={cn('px-4 pt-3', MUTED)}>Average {noun} scored in a match (both sides together) in each round, so rounds with more matches don't look bigger.</p>
              <div className="min-h-56 flex-1 p-4">
                <Columns fill labelAll unit={`${noun} per match`} height={180}
                  bins={s.by_round.map((r) => ({ label: r.stage, value: r.per_match ?? 0, tip: `${r.stage}: ${num(r.per_match ?? 0)} ${noun} per match, ${num(r.scored)} in ${plural(r.matches, 'match', 'matches')}` }))} />
              </div>
              {(() => {
                const top = [...s.by_round].filter((r) => r.per_match != null).sort((a, b) => (b.per_match ?? 0) - (a.per_match ?? 0))[0];
                return top && s.by_round.length > 1 ? (
                  <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    Highest-scoring round: <b className="font-semibold text-slate-700 dark:text-slate-200">{top.stage}</b>, {num(top.per_match ?? 0)} {noun} a match ({num(top.scored)} across {plural(top.matches, 'match', 'matches')}).
                  </p>
                ) : null;
              })()}
            </>
          )}
        </section>
      </div>

      {players && <section className={CARD}>
        <CardHead icon={<BarChart3 size={16} />} title="Player leaderboards"
          action={s.boards.length > SPORT_STATS_BOARDS_SHOWN ? (
            <button type="button" onClick={() => setAllBoards((v) => !v)} className={LINK_CHIP}>{allBoards ? 'Show fewer' : `Show all ${s.boards.length}`}</button>
          ) : undefined} />
        {s.boards.length === 0 ? (
          playerEmpty(s, <BarChart3 size={22} />, 'No player stats yet', `${s.name} leaderboards fill in as its scored results are locked.`)
        ) : (
          <div className="grid gap-2.5 p-4 sm:grid-cols-2 xl:grid-cols-4">{boards.map((b) => <Board key={b.key} board={b} />)}</div>
        )}
      </section>}

      {h && s.scorers.length > 0 && <Scorers s={s} />}

      {showTotals && <div className="grid gap-5 lg:grid-cols-2">
        {players && s.milestone_name && s.bests.length > 0 ? (
          // Scrolls to the totals card's height instead of stretching it; a floor keeps a few rows in view.
          <section className={cn(CARD, 'flex flex-col')}>
            <CardHead icon={<Flame size={16} />} title="Best in a single match" />
            <Bests s={s} fit fitMin="lg:min-h-32" />
          </section>
        ) : null}
        <section className={cn(CARD, 'flex flex-col', !(players && s.milestone_name && s.bests.length > 0) && 'lg:col-span-2')}>
          <CardHead icon={<Sigma size={16} />} title={`${s.name} in numbers`} />
          {s.totals.length === 0 && s.faults.length === 0 ? (
            playerEmpty(s, <Sigma size={22} />, 'No totals yet', 'Totals add up as scored results are locked.')
          ) : (
            // Tiles share the row's width; rows grow only up to TOTAL_TILE_MAX_H to close a small gap.
            <div className="flex flex-1 flex-col gap-4 p-4">
              {s.totals.length > 0 && (
                <div className="grid flex-1 grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] content-start gap-2" style={{ gridAutoRows: `minmax(auto, ${TOTAL_TILE_MAX_H})` }}>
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
      </div>}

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
          Player figures come from each match's scoring log.{' '}{players && s.boards.length === 0 && f.matches > 0 ? 'No player stats were logged for these matches, so player sections are empty.' : ''}
        </span>
      </p>
    </div>
  );
}
