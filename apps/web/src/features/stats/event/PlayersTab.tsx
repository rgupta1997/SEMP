import { useMemo } from 'react';
import { ArrowDown, ArrowUp, Award, Sparkles, Users } from 'lucide-react';
import {
  STATS_LEADER_CARD_ROWS, STATS_MIN_MATCHES_FOR_RATE,
  type EventStats, type EventStatsPlayer,
} from '@semp/shared';
import { EmptyState, PILL_PICK, PillPagination, SearchInput, cn } from '../../../components/ui';
import { useTableControls } from '../../../lib/hooks';
import { useUrlState } from '../../../components/primitives';
import { PickList } from '../../../components/PickList';
import { RankBadge } from '../../../components/RankBadge';
import { sharedRanks, CARD, CardHead, FactsCard, HEAD_CELL, LeaderCard, MUTED, PeopleBlock, num, plural, type LeaderRow } from './parts';
import { PlayerDetail } from './PlayerDetail';

// Player level: leaders, each sport's star, award winners, who the athletes are
// (totals only), every player, and one player in depth.

const PAGE_SIZE = 20;
type SortKey = 'name' | 'matches' | 'wins' | 'awards';
const SORTS: Record<SortKey, (a: EventStatsPlayer, b: EventStatsPlayer) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  matches: (a, b) => a.matches - b.matches || b.name.localeCompare(a.name),
  wins: (a, b) => a.wins - b.wins || b.name.localeCompare(a.name),
  awards: (a, b) => a.awards - b.awards || a.wins - b.wins || b.name.localeCompare(a.name),
};
const COLS = 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.5rem_4rem_4.5rem]';

function AwardsCard({ stats, onPlayer }: { stats: EventStats; onPlayer: (id: string) => void }) {
  const a = stats.awards;
  const figures: Array<[string, number]> = [['Match awards', a.match_awards], ['Event awards', a.event_awards], ['Certificates', a.certificates]];
  return (
    <section className={CARD}>
      <CardHead icon={<Award size={16} />} title="Awards" />
      <dl className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 dark:divide-slate-800 dark:border-slate-800">
        {figures.map(([label, n]) => (
          <div key={label} className="px-3 py-2.5 text-center">
            <dd className="text-lg font-black tabular-nums text-slate-800 dark:text-slate-100">{n}</dd>
            <dt className="truncate text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</dt>
          </div>
        ))}
      </dl>
      {a.leaders.length === 0 ? (
        <EmptyState bare compact icon={<Award size={22} />} title="No match awards yet" description="Player of the Match and other awards count once the match is locked." />
      ) : (
        <>
          <div className={cn('px-4 pt-3', HEAD_CELL)}>Most match awards</div>
          <ol className="px-2 pb-2 pt-1">
            {a.leaders.map((l, i, all) => (
              <li key={l.user_id}>
                <button type="button" onClick={() => onPlayer(l.user_id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <RankBadge pos={sharedRanks(all.map((x) => x.count))[i]} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{l.name}</span>
                    {l.team && <span className="block truncate text-[11px] text-slate-400">{l.team}</span>}
                  </span>
                  <span className="text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{l.count}</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function AthletesCard({ stats }: { stats: EventStats }) {
  const p = stats.people;
  const athletes = stats.participation.athletes;
  return (
    <section className={CARD}>
      <CardHead icon={<Users size={16} />} title="Athletes" action={<span className={cn('ml-auto', MUTED)}>{plural(athletes, 'athlete')}</span>} />
      <div className="grid gap-5 p-4 md:grid-cols-3">
        <PeopleBlock title="Gender" answered={p.gender.answered} rows={p.gender.split} note={`${p.gender.answered} of ${athletes} answered`} />
        <PeopleBlock title="Age" answered={p.age.answered} rows={p.age.bands} note={p.age.median != null ? `Median ${p.age.median}` : undefined} />
        <PeopleBlock title="Home state" answered={p.states.answered} rows={p.states.top} note={p.states.distinct ? plural(p.states.distinct, 'state') : undefined} />
      </div>
      <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400 dark:border-slate-800">Totals only, never shown against a name.</p>
    </section>
  );
}

/** Each sport's leader on its first headline stat. */
function SportStars({ stats, onPlayer }: { stats: EventStats; onPlayer: (id: string) => void }) {
  const stars = stats.sports.filter((s) => s.boards[0]?.leaders[0]).map((s) => ({ s, b: s.boards[0], l: s.boards[0].leaders[0] }));
  return (
    <section className={CARD}>
      <CardHead icon={<Sparkles size={16} />} title="Sport stars" action={<span className={cn('ml-auto', MUTED)}>Each sport's leader on its headline stat</span>} />
      {stars.length === 0 ? (
        <EmptyState bare compact icon={<Sparkles size={22} />} title="No stars yet" description="Each sport's leader shows once its scored results are locked." />
      ) : (
        <ul className="grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-3">
          {stars.map(({ s, b, l }) => (
            <li key={s.sport_id}>
              <button type="button" onClick={() => onPlayer(l.user_id)} className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left transition hover:border-brand-300 dark:border-slate-800 dark:hover:border-brand-500/40">
                <span className="text-2xl" aria-hidden>{s.icon || '🏅'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100">{l.name}</span>
                  <span className="block truncate text-[11px] text-slate-400">{[s.name, l.team].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-base font-black tabular-nums text-slate-800 dark:text-slate-100">{num(l.value)}</span>
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">{b.short}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PlayerList({ stats, entrants, onPlayer }: { stats: EventStats; entrants: string; onPlayer: (id: string) => void }) {
  const [org, setOrg] = useUrlState<string>('porg', '');
  const [sport, setSport] = useUrlState<string>('psport', '');
  const rows = useMemo(() => stats.players.filter((p) => (!org || p.entity_id === org) && (!sport || p.sports.includes(sport))), [stats.players, org, sport]);
  const t = useTableControls(rows, { search: (p) => `${p.name} ${p.team ?? ''}`, sorts: SORTS, initialSort: 'awards', initialDir: 'desc', pageSize: PAGE_SIZE });
  // Numbers sort high to low first; names A to Z.
  const sortBy = (k: SortKey) => {
    if (t.sortKey === k) t.setDir(t.dir === 'asc' ? 'desc' : 'asc');
    else { t.setSortKey(k); t.setDir(k === 'name' ? 'asc' : 'desc'); }
  };
  const head = (k: SortKey, label: string, right = false) => (
    <button type="button" onClick={() => sortBy(k)} className={cn('inline-flex items-center gap-1 hover:text-slate-600 dark:hover:text-slate-300', right && 'justify-self-end', t.sortKey === k && 'text-slate-700 dark:text-slate-200')}>
      {label}{t.sortKey === k && (t.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
    </button>
  );
  const orgOptions = [{ value: '', label: `All ${entrants.toLowerCase()}` }, ...stats.organisations.map((o) => ({ value: o.entity_id, label: o.short || o.name, hint: o.short ? o.name : undefined }))];
  const sportOptions = [{ value: '', label: 'All sports' }, ...stats.sports.map((s) => ({ value: s.name, label: s.name, icon: s.icon || '🏅' }))];

  return (
    <section className={CARD}>
      <CardHead icon={<Users size={16} />} title="All players" action={<span className={cn('ml-auto', MUTED)}>{plural(t.total, 'player')}</span>} />
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <SearchInput pill value={t.query} onChange={t.setQuery} placeholder="Search players" className="w-full sm:w-64" />
        <PickList value={org} onChange={setOrg} options={orgOptions} ariaLabel={entrants} className={cn(PILL_PICK, 'w-full sm:w-48')} />
        <PickList value={sport} onChange={setSport} options={sportOptions} ariaLabel="Sport" className={cn(PILL_PICK, 'w-full sm:w-44')} />
      </div>
      {t.total === 0 ? (
        <EmptyState bare compact icon={<Users size={22} />} title="No players match" description="Try another search or filter." />
      ) : (
        <>
          <div className={cn('hidden gap-x-3 px-4 py-2 md:grid', COLS, HEAD_CELL)}>
            {head('name', 'Player')}<span>Sports</span>{head('matches', 'Matches', true)}{head('wins', 'Wins', true)}{head('awards', 'Awards', true)}
          </div>
          <div className={cn('flex gap-3 px-4 py-2 md:hidden', HEAD_CELL)}>
            <span>Sort</span>{head('awards', 'Awards')}{head('wins', 'Wins')}{head('matches', 'Matches')}{head('name', 'Name')}
          </div>
          <ul>
            {t.view.map((p) => (
              <li key={p.user_id} className="border-t border-slate-100 dark:border-slate-800">
                <button type="button" onClick={() => onPlayer(p.user_id)} className="w-full text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <span className={cn('hidden items-center gap-x-3 px-4 py-2.5 text-sm md:grid', COLS)}>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                      {p.team && <span className="block truncate text-[11px] text-slate-400">{p.team}</span>}
                    </span>
                    <span className="truncate text-xs text-slate-500 dark:text-slate-400">{p.sports.join(', ') || '-'}</span>
                    <span className="text-right tabular-nums text-slate-600 dark:text-slate-300">{p.matches}</span>
                    <span className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{p.wins}</span>
                    <span className="text-right font-bold tabular-nums text-slate-800 dark:text-slate-100">{p.awards || <span className="font-normal text-slate-300 dark:text-slate-600">-</span>}</span>
                  </span>
                  <span className="flex items-center gap-3 px-4 py-2.5 md:hidden">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                      <span className="block truncate text-[11px] text-slate-400">{[p.team, p.sports.join(', ')].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="shrink-0 text-right text-[11px] font-semibold tabular-nums text-slate-500">
                      {p.matches}P · <span className="text-emerald-700 dark:text-emerald-300">{p.wins}W</span>{p.awards ? <> · <span className="text-amber-600 dark:text-amber-400">{p.awards}🏅</span></> : null}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-slate-100 px-4 py-3 dark:border-slate-800">
            <PillPagination page={t.page} pageCount={t.pageCount} total={t.total} pageSize={t.pageSize} onPage={t.setPage} noun="player" />
          </div>
        </>
      )}
    </section>
  );
}

function Overview({ stats, entrants, onPlayer }: { stats: EventStats; entrants: string; onPlayer: (id: string) => void }) {
  const players = stats.players;
  const active = players.filter((p) => p.matches > 0);
  const top = (score: (p: EventStatsPlayer) => number | null, fmt: (v: number) => string, sub: (p: EventStatsPlayer) => string): LeaderRow[] =>
    players.map((p) => ({ p, v: score(p) })).filter((x): x is { p: EventStatsPlayer; v: number } => x.v != null && x.v > 0)
      .sort((a, b) => b.v - a.v || a.p.name.localeCompare(b.p.name)).slice(0, STATS_LEADER_CARD_ROWS)
      .map(({ p, v }) => ({ id: p.user_id, name: p.name, sub: sub(p), value: fmt(v) }));
  const teamOf = (p: EventStatsPlayer) => p.team ?? '';

  return (
    <div className="space-y-5">
      <FactsCard figures={[
        ['Athletes', players.length],
        ['Played an official match', active.length],
        ['Multi-sport athletes', players.filter((p) => p.sports.length > 1).length],
        ['Award winners', players.filter((p) => p.awards > 0).length],
        ['Matches per active player', active.length ? num(Math.round((active.reduce((n, p) => n + p.matches, 0) / active.length) * 10) / 10) : '-'],
        ['Sports', stats.sports.length],
      ]} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <LeaderCard title="Most matches" onPick={onPlayer} rows={top((p) => p.matches, String, teamOf)} />
        <LeaderCard title="Most wins" onPick={onPlayer} rows={top((p) => p.wins, String, (p) => `${teamOf(p)} · ${plural(p.matches, 'match', 'matches')}`)} />
        <LeaderCard title={`Best win rate (${STATS_MIN_MATCHES_FOR_RATE}+)`} onPick={onPlayer}
          rows={top((p) => (p.matches >= STATS_MIN_MATCHES_FOR_RATE ? Math.round((p.wins / p.matches) * 100) : null), (v) => `${v}%`, (p) => `${p.wins} of ${p.matches}`)} />
        <LeaderCard title="Most sports" onPick={onPlayer} rows={top((p) => (p.sports.length > 1 ? p.sports.length : null), String, (p) => p.sports.join(', '))} empty="No multi-sport athletes yet" />
        <LeaderCard title="Most awards" onPick={onPlayer} rows={top((p) => p.awards, String, teamOf)} />
      </div>
      <SportStars stats={stats} onPlayer={onPlayer} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <AwardsCard stats={stats} onPlayer={onPlayer} />
        <AthletesCard stats={stats} />
      </div>
      <PlayerList stats={stats} entrants={entrants} onPlayer={onPlayer} />
    </div>
  );
}

export function PlayersTab({ stats, eventId, entrants }: { stats: EventStats; eventId: string; entrants: string }) {
  const [player, setPlayer] = useUrlState<string>('player', '');
  const open = (id: string) => { setPlayer(id); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  if (player) return <PlayerDetail key={player} eventId={eventId} userId={player} onBack={() => setPlayer('')} />;
  return <Overview stats={stats} entrants={entrants} onPlayer={open} />;
}
