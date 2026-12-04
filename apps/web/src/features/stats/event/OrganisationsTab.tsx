import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Building2, ChevronRight, Crown, Grid3x3, History, Medal, Star, Swords, Users } from 'lucide-react';
import {
  STATS_LEADER_CARD_ROWS, STATS_MIN_MATCHES_FOR_RATE, STATS_PLAYER_POINTS, STATS_RECENT_RESULTS, playerPoints,
  type EventStats, type EventStatsChampion, type EventStatsH2H, type EventStatsOrg, type EventStatsPlayer, type OrgStats,
} from '@semp/shared';
import { EmptyState, Skeleton, cn } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';
import { useUrlState } from '../../../components/primitives';
import { RankBadge } from '../../../components/RankBadge';
import { medalCounts, type MedalStandingRow } from '../../../components/StandingsMedalTable';
import { TeamAvatar } from '../../schedule/ScheduleParts';
import {
  BackChip, sharedRanks, CARD, CardHead, FactsCard, Figure, HEAD_CELL, LINK_CHIP, LeaderCard, MUTED, OutcomeChip, ROW_BTN, RecordLine,
  num, plural, winPct, type LeaderRow,
} from './parts';

// Organisation level: every contingent compared, leaders, head to head, and one in depth.

type Medals = { gold: number; silver: number; bronze: number };
const NO_MEDALS: Medals = { gold: 0, silver: 0, bronze: 0 };
const TOP_PLAYERS = 8;
const FORM_SHOWN = 10;
// Entrant, then Teams Athletes P W D L Win% Medals Awards.
const GRID = { gridTemplateColumns: 'minmax(0,1fr) repeat(6, 3rem) 3.5rem 6.5rem 3.5rem 1rem' };

type TitleRow = EventStatsChampion & { sport: string; icon: string | null };

function MedalPips({ m }: { m: Medals }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
      <span title="Gold">🥇{m.gold}</span><span title="Silver">🥈{m.silver}</span><span title="Bronze">🥉{m.bronze}</span>
    </span>
  );
}

/** H2H row from one side's point of view. */
function meetings(h2h: EventStatsH2H[], id: string) {
  return h2h.filter((r) => r.a === id || r.b === id).map((r) => (r.a === id
    ? { rival: r.b, won: r.a_won, lost: r.b_won, drawn: r.drawn }
    : { rival: r.a, won: r.b_won, lost: r.a_won, drawn: r.drawn }));
}

function Comparison({ orgs, medals, entrants, onPick }: { orgs: EventStatsOrg[]; medals: Map<string, Medals>; entrants: string; onPick: (id: string) => void }) {
  const desk = 'hidden items-center gap-x-2 lg:grid';
  return (
    <section className={CARD}>
      <CardHead icon={<Building2 size={16} />} title={`${entrants} compared`} action={<span className={cn('ml-auto', MUTED)}>Tap one for its full stats</span>} />
      {orgs.length === 0 ? (
        <EmptyState bare compact icon={<Building2 size={22} />} title={`No ${entrants.toLowerCase()} yet`} description="They show here once teams are entered." />
      ) : (
        <>
          <div className={cn(desk, HEAD_CELL, 'px-4 py-2')} style={GRID}>
            <span>{entrants.replace(/s$/, '')}</span>
            {['Teams', 'Athl.', 'P', 'W', 'D', 'L', 'Win %'].map((h) => <span key={h} className="text-center">{h}</span>)}
            <span className="text-center">Medals</span><span className="text-center">Awards</span><span />
          </div>
          <ul>
            {orgs.map((o) => {
              const m = medals.get(o.entity_id) ?? NO_MEDALS;
              const pct = winPct(o);
              return (
                <li key={o.entity_id} className="border-t border-slate-100 dark:border-slate-800">
                  <button type="button" onClick={() => onPick(o.entity_id)} className={cn(ROW_BTN, 'text-sm')}>
                    <span className={cn(desk, 'px-4 py-2.5')} style={GRID}>
                      <span className="flex min-w-0 items-center gap-2.5">
                        <TeamAvatar name={o.name} short={o.short} size="sm" />
                        <span className="truncate font-semibold text-slate-800 dark:text-slate-100" title={o.name}>{o.name}</span>
                      </span>
                      {[o.teams, o.athletes, o.played].map((n, i) => <span key={i} className="text-center tabular-nums text-slate-500">{n}</span>)}
                      <span className="text-center font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{o.won}</span>
                      <span className="text-center tabular-nums text-slate-500">{o.drawn}</span>
                      <span className="text-center tabular-nums text-rose-600 dark:text-rose-300">{o.lost}</span>
                      <span className="text-center font-bold tabular-nums text-slate-700 dark:text-slate-200">{pct == null ? '-' : `${pct}%`}</span>
                      <span className="text-center"><MedalPips m={m} /></span>
                      <span className="text-center font-bold tabular-nums text-slate-700 dark:text-slate-200">{o.match_awards}</span>
                      <ChevronRight size={15} className="text-slate-400" />
                    </span>
                    <span className="flex items-center gap-2.5 px-3 py-2.5 lg:hidden">
                      <TeamAvatar name={o.name} short={o.short} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{o.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                          <RecordLine r={o} /><MedalPips m={m} />
                          <span className={MUTED}>{plural(o.athletes, 'athlete')}</span>
                        </span>
                      </span>
                      <ChevronRight size={15} className="shrink-0 text-slate-400" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">Records count official results only. Medals come from the standings.</p>
        </>
      )}
    </section>
  );
}

function MedalLeaders({ orgs, medals, eventId }: { orgs: EventStatsOrg[]; medals: Map<string, Medals>; eventId: string }) {
  const ranked = orgs.map((o) => ({ o, m: medals.get(o.entity_id) ?? NO_MEDALS }))
    .filter(({ m }) => m.gold + m.silver + m.bronze > 0)
    .sort((a, b) => b.m.gold - a.m.gold || b.m.silver - a.m.silver || b.m.bronze - a.m.bronze).slice(0, 5);
  return (
    <section className={CARD}>
      <CardHead icon={<Medal size={16} />} title="Medal tally"
        action={<Link to={`/championships/${eventId}/standings?view=medals`} className={LINK_CHIP}>Full table<ChevronRight size={14} /></Link>} />
      {ranked.length === 0 ? (
        <EmptyState bare compact icon={<Medal size={22} />} title="No medals yet" description="Medals land as finals are locked." />
      ) : (
        <ol>
          {ranked.map(({ o, m }, i, all) => (
            <li key={o.entity_id} className="flex items-center gap-2.5 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
              <RankBadge pos={sharedRanks(all.map((x) => `${x.m.gold}|${x.m.silver}|${x.m.bronze}`))[i]} />
              <TeamAvatar name={o.name} short={o.short} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{o.short || o.name}</span>
              <MedalPips m={m} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Titles({ rows, title, empty }: { rows: TitleRow[]; title: string; empty: string }) {
  return (
    <section className={CARD}>
      <CardHead icon={<Crown size={16} />} title={title} action={rows.length > 0 ? <span className={cn('ml-auto', MUTED)}>{plural(rows.length, 'title')}</span> : undefined} />
      {rows.length === 0 ? (
        <EmptyState bare compact icon={<Crown size={22} />} title="No titles yet" description={empty} />
      ) : (
        <ul className="max-h-80 overflow-y-auto">
          {rows.map((c) => (
            <li key={c.draw_id} className="flex items-center gap-2.5 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
              <span className="grid w-6 shrink-0 place-items-center text-base" aria-hidden>{c.icon || '🏅'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{c.team}</span>
                <span className={cn('block truncate', MUTED)}>{c.draw === c.sport ? c.sport : `${c.sport} · ${c.draw}`}{c.runner_up ? ` · beat ${c.runner_up}` : ''}</span>
              </span>
              <span title="Champion">🏆</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Every contingent against every other: the row side's wins first. */
function HeadToHeadGrid({ orgs, h2h, onPick }: { orgs: EventStatsOrg[]; h2h: EventStatsH2H[]; onPick: (id: string) => void }) {
  const cell = (a: string, b: string) => {
    const r = h2h.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (!r) return null;
    return r.a === a ? { w: r.a_won, l: r.b_won, d: r.drawn } : { w: r.b_won, l: r.a_won, d: r.drawn };
  };
  return (
    <section className={CARD}>
      <CardHead icon={<Grid3x3 size={16} />} title="Head to head" action={<span className={cn('ml-auto', MUTED)}>Row side's wins - losses</span>} />
      {h2h.length === 0 ? (
        <EmptyState bare compact icon={<Grid3x3 size={22} />} title="No meetings yet" description="Shows once two sides have an official result between them." />
      ) : (
        <div className="overflow-x-auto p-3">
          <table className="w-full border-separate border-spacing-1 text-xs">
            <thead>
              <tr>
                <th />
                {orgs.map((o) => <th key={o.entity_id} className="px-1 font-bold text-slate-500" title={o.name}>{o.short || o.name.slice(0, 6)}</th>)}
              </tr>
            </thead>
            <tbody>
              {orgs.map((row) => (
                <tr key={row.entity_id}>
                  <th className="whitespace-nowrap pr-2 text-left">
                    <button type="button" onClick={() => onPick(row.entity_id)} className="font-bold text-slate-700 hover:text-brand-700 dark:text-slate-200" title={row.name}>{row.short || row.name}</button>
                  </th>
                  {orgs.map((col) => {
                    if (col.entity_id === row.entity_id) return <td key={col.entity_id} className="rounded-md bg-slate-100 dark:bg-slate-800" />;
                    const c = cell(row.entity_id, col.entity_id);
                    const tone = !c ? 'text-slate-300 dark:text-slate-600' : c.w > c.l ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
                      : c.w < c.l ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-50 text-slate-600 dark:bg-slate-800/60 dark:text-slate-300';
                    return (
                      <td key={col.entity_id} className={cn('min-w-[3rem] rounded-md px-1.5 py-1.5 text-center font-bold tabular-nums', tone)}
                        title={c ? `${row.name} vs ${col.name}: ${c.w} won, ${c.l} lost${c.d ? `, ${c.d} drawn` : ''}` : 'Not met yet'}>
                        {c ? `${c.w}-${c.l}` : '·'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Overview({ stats, medals, titles, eventId, entrants, onPick }: {
  stats: EventStats; medals: Map<string, Medals>; titles: TitleRow[]; eventId: string; entrants: string; onPick: (id: string) => void;
}) {
  const orgs = stats.organisations;
  const one = entrants.replace(/s$/, '').toLowerCase();
  const top = (score: (o: EventStatsOrg) => number | null, fmt: (v: number) => string, sub?: (o: EventStatsOrg) => string): LeaderRow[] =>
    orgs.map((o) => ({ o, v: score(o) })).filter((x): x is { o: EventStatsOrg; v: number } => x.v != null && x.v > 0)
      .sort((a, b) => b.v - a.v || a.o.name.localeCompare(b.o.name)).slice(0, STATS_LEADER_CARD_ROWS)
      .map(({ o, v }) => ({ id: o.entity_id, name: o.short || o.name, sub: sub ? sub(o) : o.short ? o.name : null, value: fmt(v) }));
  const titleCount = (o: EventStatsOrg) => titles.filter((t) => t.entity_id === o.entity_id).length;
  const meetingsTotal = stats.head_to_head.reduce((n, r) => n + r.a_won + r.b_won + r.drawn, 0);
  const athletes = stats.participation.athletes;

  return (
    <div className="space-y-5">
      <FactsCard figures={[
        [entrants, orgs.length],
        ['Teams entered', stats.participation.teams],
        [`Athletes per ${one}`, orgs.length ? num(Math.round((athletes / orgs.length) * 10) / 10) : '-'],
        ['Titles decided', titles.length],
        ['Head-to-head results', meetingsTotal],
        ['Match awards won', stats.awards.match_awards],
      ]} />
      <div className="grid gap-5 lg:grid-cols-2">
        <MedalLeaders orgs={orgs} medals={medals} eventId={eventId} />
        <Titles rows={titles} title="Champions" empty="Each draw's winner shows here once its final is locked." />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <LeaderCard title="Most wins" onPick={onPick} rows={top((o) => o.won, String, (o) => `${o.won}W ${o.drawn}D ${o.lost}L`)} />
        <LeaderCard title={`Best win rate (${STATS_MIN_MATCHES_FOR_RATE}+ matches)`} onPick={onPick}
          rows={top((o) => (o.played >= STATS_MIN_MATCHES_FOR_RATE ? winPct(o) : null), (v) => `${v}%`, (o) => plural(o.played, 'match', 'matches'))} />
        <LeaderCard title="Most titles" onPick={onPick} rows={top(titleCount, String)} empty="No finals locked yet" />
        <LeaderCard title="Most match awards" onPick={onPick} rows={top((o) => o.match_awards, String)} />
        <LeaderCard title="Biggest squad" onPick={onPick} rows={top((o) => o.athletes, String, (o) => plural(o.teams, 'team'))} />
        <LeaderCard title="Most sports" onPick={onPick} rows={top((o) => o.sports.length, String)} />
      </div>
      <HeadToHeadGrid orgs={orgs} h2h={stats.head_to_head} onPick={onPick} />
      <Comparison orgs={orgs} medals={medals} entrants={entrants} onPick={onPick} />
    </div>
  );
}

function OrgDetail({ eventId, org, stats, medals, titles, players, entrants, onBack, onPlayers, onPlayer, onPick }: {
  eventId: string; org: EventStatsOrg; stats: EventStats; medals: Medals; titles: TitleRow[]; players: EventStatsPlayer[]; entrants: string;
  onBack: () => void; onPlayers: () => void; onPlayer: (id: string) => void; onPick: (id: string) => void;
}) {
  const { data: d } = useApi<OrgStats>(`/championships/${eventId}/stats/organisations/${org.entity_id}`);
  const [allResults, setAllResults] = useState(false);
  const pct = winPct(org);
  // Points (award 2, win 1); ties go to more awards, then fewer matches, then name.
  const top = [...players].sort((a, b) => playerPoints(b) - playerPoints(a) || b.awards - a.awards || a.matches - b.matches || a.name.localeCompare(b.name)).slice(0, TOP_PLAYERS);
  const orgName = new Map(stats.organisations.map((o) => [o.entity_id, o]));
  const rivals = meetings(stats.head_to_head, org.entity_id).sort((a, b) => (b.won - b.lost) - (a.won - a.lost));
  const results = d ? (allResults ? d.results : d.results.slice(0, STATS_RECENT_RESULTS)) : [];

  return (
    <div className="space-y-5">
      <BackChip label={`All ${entrants.toLowerCase()}`} onClick={onBack} />
      <section className={cn(CARD, 'p-4')}>
        <div className="flex flex-wrap items-center gap-3">
          <TeamAvatar name={org.name} short={org.short} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-black text-slate-800 dark:text-slate-100">{org.name}</h2>
            <p className={MUTED}>{plural(org.sports.length, 'sport')} · {plural(org.teams, 'team')} · {plural(org.athletes, 'athlete')}</p>
          </div>
          {/* Recent form, oldest to newest. */}
          {d && d.results.length > 0 && (
            <div className="flex items-center gap-1" aria-label="Recent form">
              {d.results.slice(0, FORM_SHOWN).reverse().map((r) => (
                <OutcomeChip key={r.fixture_id} o={r.outcome} title={`${r.sport} vs ${r.opponent}: ${r.own ?? '-'}-${r.against ?? '-'}`} />
              ))}
            </div>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          <Figure label="Played" value={org.played} />
          <Figure label="Won" value={org.won} />
          <Figure label="Drawn · Lost" value={`${org.drawn} · ${org.lost}`} />
          <Figure label="Win rate" value={pct == null ? '-' : `${pct}%`} />
          <Figure label="Longest win run" value={d ? d.longest_win_streak : '-'} />
          <Figure label="Current run" value={d?.current_streak ?? '-'} />
          <Figure label="Medals" value={<MedalPips m={medals} />} />
          <Figure label="Titles · Awards" value={`${titles.length} · ${org.match_awards}`} />
        </div>
      </section>

      <section className={CARD}>
        <CardHead icon={<Building2 size={16} />} title="By sport" />
        {!d ? <div className="p-4"><Skeleton className="h-32" /></div> : (
          <>
            <div className={cn('hidden grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1fr)_3.5rem_minmax(0,1.3fr)] gap-x-4 px-4 py-2 md:grid', HEAD_CELL)}>
              <span>Sport</span><span>Record</span><span>For - against</span><span className="text-right">Win %</span><span>Star player</span>
            </div>
            <ul>
              {d.sports.map((s) => {
                const p = winPct(s);
                return (
                  <li key={s.sport_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-slate-100 px-4 py-2.5 text-sm md:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1fr)_3.5rem_minmax(0,1.3fr)] dark:border-slate-800">
                    <span className="flex min-w-0 items-center gap-2"><span aria-hidden>{s.icon || '🏅'}</span><span className="truncate font-semibold text-slate-800 dark:text-slate-100">{s.name}</span></span>
                    {s.played ? <RecordLine r={s} /> : <span className={MUTED}>Not played</span>}
                    <span className={cn('truncate', MUTED)}>{s.played ? `${num(s.scored)} - ${num(s.conceded)} ${s.score_noun}` : ''}</span>
                    <span className="text-right font-bold tabular-nums text-slate-700 dark:text-slate-200 max-md:hidden">{p == null ? '-' : `${p}%`}</span>
                    {s.star ? (
                      <button type="button" onClick={() => onPlayer(s.star!.user_id)} className="flex min-w-0 items-center gap-1.5 text-left text-xs hover:text-brand-700">
                        <Star size={12} className="shrink-0 text-amber-500" aria-hidden />
                        <span className="truncate font-semibold text-slate-700 dark:text-slate-200">{s.star.name}</span>
                        <span className="shrink-0 tabular-nums text-slate-400">{num(s.star.value)} {s.star.label.toLowerCase()}</span>
                      </button>
                    ) : <span className="max-md:hidden" />}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={CARD}>
          <CardHead icon={<History size={16} />} title="Results"
            action={d && d.results.length > STATS_RECENT_RESULTS ? (
              <button type="button" onClick={() => setAllResults((v) => !v)} className={LINK_CHIP}>{allResults ? 'Show fewer' : `Show all ${d.results.length}`}</button>
            ) : undefined} />
          {!d ? <div className="p-4"><Skeleton className="h-40" /></div> : d.results.length === 0 ? (
            <EmptyState bare compact icon={<History size={22} />} title="No official results yet" description="Results show once matches are locked." />
          ) : (
            <ul>
              {results.map((r) => (
                <li key={r.fixture_id} className="flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 first:border-t-0 dark:border-slate-800">
                  <OutcomeChip o={r.outcome} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                      <span aria-hidden>{r.icon || '🏅'}</span> vs {r.opponent}
                    </span>
                    <span className={cn('block truncate', MUTED)}>{[r.sport === r.draw ? r.sport : `${r.sport} · ${r.draw}`, r.round, r.date].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="shrink-0 text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{r.walkover ? 'W/O' : `${num(r.own ?? 0)}-${num(r.against ?? 0)}`}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={CARD}>
          <CardHead icon={<Swords size={16} />} title="Against each rival" />
          {rivals.length === 0 ? (
            <EmptyState bare compact icon={<Swords size={22} />} title="No meetings yet" description="Shows once this side has an official result against another." />
          ) : (
            <ul>
              {rivals.map((r) => {
                const o = orgName.get(r.rival);
                const games = r.won + r.lost + r.drawn;
                return (
                  <li key={r.rival} className="border-t border-slate-100 first:border-t-0 dark:border-slate-800">
                    <button type="button" onClick={() => onPick(r.rival)} className={cn(ROW_BTN, 'flex items-center gap-2.5 px-4 py-2.5')}>
                      <TeamAvatar name={o?.name ?? ''} short={o?.short ?? null} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{o?.short || o?.name}</span>
                        {/* Wins, draws, losses as one bar. */}
                        <span className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" title={`${r.won} won, ${r.drawn} drawn, ${r.lost} lost`}>
                          <span className="bg-emerald-500" style={{ width: `${(r.won / games) * 100}%` }} />
                          <span className="bg-slate-300 dark:bg-slate-600" style={{ width: `${(r.drawn / games) * 100}%` }} />
                          <span className="bg-rose-500" style={{ width: `${(r.lost / games) * 100}%` }} />
                        </span>
                      </span>
                      <RecordLine r={{ played: games, won: r.won, drawn: r.drawn, lost: r.lost }} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Titles rows={titles} title="Titles won" empty="Titles show here once a final this side wins is locked." />
        <section className={CARD}>
          <CardHead icon={<Award size={16} />} title="Awards won" action={d && d.awards.length ? <span className={cn('ml-auto', MUTED)}>{plural(d.awards.length, 'award')}</span> : undefined} />
          {!d ? <div className="p-4"><Skeleton className="h-24" /></div> : d.awards.length === 0 ? (
            <EmptyState bare compact icon={<Award size={22} />} title="No awards yet" description="Match awards to this side's players show once the match is locked." />
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {d.awards.map((a, i) => (
                <li key={i} className="border-t border-slate-100 first:border-t-0 dark:border-slate-800">
                  <button type="button" disabled={!a.user_id} onClick={() => a.user_id && onPlayer(a.user_id)} className={cn(ROW_BTN, 'flex items-center gap-2.5 px-4 py-2.5')}>
                    <span aria-hidden>🏅</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{a.name}</span>
                      <span className={cn('block truncate', MUTED)}>{[a.award, a.sport, a.opponent ? `vs ${a.opponent}` : null, a.date].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className={CARD}>
        <CardHead icon={<Users size={16} />} title="Top players"
          action={<button type="button" onClick={onPlayers} className={LINK_CHIP}>All {plural(players.length, 'player')}<ChevronRight size={14} /></button>} />
        {top.length > 0 && (
          <p className={cn('px-4 pt-2.5', MUTED)}>Ranked by points: match award {STATS_PLAYER_POINTS.award}, win {STATS_PLAYER_POINTS.win}. Ties go to more awards.</p>
        )}
        {top.length === 0 ? (
          <EmptyState bare compact icon={<Users size={22} />} title="No players yet" description="Squad members show here once teams are entered." />
        ) : (
          <ol className="grid gap-x-4 p-2 sm:grid-cols-2">
            {top.map((p, i, all) => (
              <li key={p.user_id}>
                <button type="button" onClick={() => onPlayer(p.user_id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <RankBadge pos={sharedRanks(all.map((x) => `${playerPoints(x)}|${x.awards}`))[i]} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                    <span className="block truncate text-[11px] text-slate-400">{p.sports.join(', ')}</span>
                  </span>
                  <span className="text-right text-[11px] font-semibold tabular-nums text-slate-500">
                    {plural(p.matches, 'match', 'matches')} · {p.wins}W{p.awards ? <> · <span className="text-amber-600 dark:text-amber-400">{plural(p.awards, 'award')}</span></> : null}
                  </span>
                  <span className="w-12 shrink-0 text-right">
                    <span className="block text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{playerPoints(p)}</span>
                    <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">pts</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

export function OrganisationsTab({ stats, eventId, entrants, onPlayersOf, onPlayer }: {
  stats: EventStats; eventId: string; entrants: string; onPlayersOf: (entityId: string) => void; onPlayer: (userId: string) => void;
}) {
  const [pick, setPick] = useUrlState<string>('org', '');
  const { data } = useApi<{ standings: MedalStandingRow[] }>(`/championships/${eventId}/standings?scope=championship`);
  const medals = useMemo(() => new Map((data?.standings ?? []).map((r) => [r.entity_id, medalCounts(r.detail)])), [data]);
  const titles = useMemo(() => stats.sports.flatMap((s) => s.champions.map((c) => ({ ...c, sport: s.name, icon: s.icon }))), [stats.sports]);
  const org = stats.organisations.find((o) => o.entity_id === pick);
  const open = (id: string) => { setPick(id); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  if (org) {
    return (
      <OrgDetail key={org.entity_id} eventId={eventId} org={org} stats={stats} medals={medals.get(org.entity_id) ?? NO_MEDALS} entrants={entrants}
        titles={titles.filter((t) => t.entity_id === org.entity_id)}
        players={stats.players.filter((p) => p.entity_id === org.entity_id)}
        onBack={() => setPick('')} onPick={open} onPlayer={onPlayer} onPlayers={() => onPlayersOf(org.entity_id)} />
    );
  }
  return <Overview stats={stats} medals={medals} titles={titles} eventId={eventId} entrants={entrants} onPick={open} />;
}
