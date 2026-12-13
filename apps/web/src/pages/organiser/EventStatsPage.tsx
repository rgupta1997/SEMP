import { useEffect } from 'react';
import { Building2, CheckCircle2, Clock, Trophy, Users } from 'lucide-react';
import { BetaTag } from '../../components/BetaTag';
import { athletesPerEntrant, type EventStats } from '@semp/shared';
import { useEvent } from './EventLayout';
import { fmtDateRange, fmtDateTime, useApi } from '../../lib/hooks';
import { RefreshBar, Skeleton, cn } from '../../components/ui';
import { useUrlState } from '../../components/primitives';
import { OrganisationsTab } from '../../features/stats/event/OrganisationsTab';
import { SportsTab } from '../../features/stats/event/SportsTab';
import { PlayersTab } from '../../features/stats/event/PlayersTab';
import { plural } from '../../features/stats/event/parts';
import { SportsDecor, ViewTabs } from '../../features/schedule/ScheduleParts';

// Event statistics in three readings: organisations, sports, players. Match figures
// count official (locked) results only, so the page fills in during the event.

type Tab = 'organisations' | 'sports' | 'players';
const REFRESH_MS = 30_000;

/** One figure on the hero's scoreboard, in the event dashboard's style. */
function Figure({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    // Each cell draws its own top and left hairline; the grid's -1px offset hides the outer ones.
    <div className="min-w-0 border-l border-t border-white/15 px-3 py-3 sm:px-4">
      <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-white/65">{label}</span>
      <span className="mt-0.5 block text-2xl font-black tabular-nums">{value}</span>
      {sub && <span className="block truncate text-xs text-white/70">{sub}</span>}
    </div>
  );
}

const STATUS_PILL = 'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold shadow-md';

/** The page hero: which event, how current, how far along, and the headline figures. Live until every match is locked. */
function StatsHero({ stats, entrants, name, dates, updatedAt }: { stats: EventStats; entrants: string; name: string; dates: string; updatedAt: number }) {
  const { progress: pr, participation: pa } = stats;
  const toPlay = Math.max(0, pr.total - pr.locked - pr.awaiting_lock);
  const pct = pr.total ? Math.round((pr.locked / pr.total) * 100) : 0;
  const titles = stats.sports.reduce((n, s) => n + s.champions.length, 0);
  const share = (n: number) => `${pr.total ? (n / pr.total) * 100 : 0}%`;
  const split = [
    { label: 'Official', n: pr.locked, bar: 'bg-white', dot: 'bg-white' },
    { label: 'Awaiting lock', n: pr.awaiting_lock, bar: 'bg-amber-300', dot: 'bg-amber-300' },
    { label: 'To play', n: toPlay, bar: 'bg-white/25', dot: 'bg-white/40' },
  ];
  return (
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 via-brand-700 to-brand-900 text-white shadow-sm">
      <SportsDecor />
      <div className="relative p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/70">Event stats{' '}<BetaTag /></div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="text-2xl font-black leading-tight sm:text-3xl">{name}</h1>
              {/* Describes the event, not a match: "Final" read like a final being played. */}
              {pr.final ? (
                <span className={cn(STATUS_PILL, 'bg-emerald-500 text-white')} title="Every match has an official (locked) result">
                  <CheckCircle2 size={14} strokeWidth={2.6} aria-hidden />Event complete
                </span>
              ) : pr.locked === 0 ? (
                <span className={cn(STATUS_PILL, 'bg-white/15 text-white ring-1 ring-inset ring-white/30')} title="Stats fill in as results are locked">
                  <Clock size={14} strokeWidth={2.6} aria-hidden />No results yet
                </span>
              ) : (
                <span className={cn(STATUS_PILL, 'bg-white text-brand-700')} title="Stats update as more results are locked">
                  <span className="relative flex h-2 w-2" aria-hidden><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400" /><span className="relative inline-flex h-2 w-2 rounded-full bg-brand-600" /></span>In progress
                </span>
              )}
            </div>
            <p className="mt-1.5 text-sm text-white/80">{dates} · Data as of {fmtDateTime(new Date(updatedAt))}</p>
            <p className="mt-0.5 text-xs text-white/60">Built from official (locked) results only</p>
          </div>
          {/* How far along: official share, with what is waiting and what is left. */}
          <div className="w-full max-w-xs sm:w-72">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-black tabular-nums">{pct}%</span>
              <span className="text-xs font-semibold text-white/75">{pr.locked} of {plural(pr.total, 'match', 'matches')} official</span>
            </div>
            <div className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-white/15" role="img" aria-label={`${pr.locked} official, ${pr.awaiting_lock} awaiting lock, ${toPlay} to play`}>
              {split.map((x) => x.n > 0 && <span key={x.label} className={x.bar} style={{ width: share(x.n) }} />)}
            </div>
            <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/75">
              {split.map((x) => (
                <div key={x.label} className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${x.dot}`} aria-hidden /><dt>{x.label}</dt><dd className="font-bold tabular-nums text-white">{x.n}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <div className="mt-5 overflow-hidden rounded-xl bg-slate-950/40 ring-1 ring-white/15 backdrop-blur-sm">
          <div className="-ml-px -mt-px grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6">
            <Figure label={entrants} value={pa.entrants} sub={plural(pa.teams, 'team') + ' entered'} />
            <Figure label="Athletes" value={pa.athletes} sub={athletesPerEntrant(pa) != null ? `${athletesPerEntrant(pa)} per ${entrants.replace(/s$/, '').toLowerCase()}` : undefined} />
            <Figure label="Sports" value={pa.sports} sub={plural(pa.draws, 'draw')} />
            <Figure label="Official results" value={pr.locked} sub={`of ${plural(pr.total, 'match', 'matches')}`} />
            <Figure label="Titles decided" value={titles} sub={`of ${plural(pa.draws, 'draw')}`} />
            <Figure label="Match days" value={pr.match_days} sub={pa.grounds ? `across ${plural(pa.grounds, 'ground')}` : undefined} />
          </div>
        </div>
      </div>
    </section>
  );
}

function StatsSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <Skeleton className="h-64" rounded="rounded-2xl" />
      <Skeleton className="h-9 w-80" rounded="rounded-full" />
      <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-56" rounded="rounded-2xl" /><Skeleton className="h-56" rounded="rounded-2xl" /></div>
    </div>
  );
}

export function EventStatsPage() {
  const { eventId, championship } = useEvent();
  const entrants = championship.entry?.entrant_label_plural ?? 'Organisations';
  const [tab, setTab] = useUrlState<Tab>('tab', 'organisations');
  const [, setPlayerOrg] = useUrlState<string>('porg', '');
  const [, setOrg] = useUrlState<string>('org', '');
  const toTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const openOrg = (id: string) => { setOrg(id); setTab('organisations'); toTop(); };
  const { data, isLoading, refetch, dataUpdatedAt, isFetching } = useApi<EventStats>(`/championships/${eventId}/stats`);

  // Stats move with every lock; a slow poll keeps an open page current.
  useEffect(() => {
    const t = setInterval(() => refetch(), REFRESH_MS);
    return () => clearInterval(t);
  }, [refetch]);

  if (isLoading || !data) return <StatsSkeleton />;
  return (
    <div className="space-y-5">
      <StatsHero stats={data} entrants={entrants} name={championship.name} updatedAt={dataUpdatedAt}
        dates={fmtDateRange(championship.start_date, championship.end_date)} />
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="max-w-full overflow-x-auto"><ViewTabs value={tab} onChange={setTab} options={[
          { value: 'organisations', label: entrants, icon: Building2 },
          { value: 'sports', label: 'Sports', icon: Trophy },
          { value: 'players', label: 'Players', icon: Users },
        ]} /></div>
        <RefreshBar updatedAt={dataUpdatedAt} isFetching={isFetching} onRefresh={() => refetch()} />
      </div>
      {tab === 'organisations' && (
        <OrganisationsTab stats={data} eventId={eventId} entrants={entrants}
          onPlayersOf={(id) => { setPlayerOrg(id); setTab('players'); toTop(); }} />
      )}
      {tab === 'sports' && <SportsTab stats={data} eventId={eventId} entrants={entrants} onOrg={openOrg} />}
      {tab === 'players' && <PlayersTab stats={data} entrants={entrants} />}
    </div>
  );
}
