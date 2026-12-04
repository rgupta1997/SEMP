import { useEffect } from 'react';
import { Building2, Trophy, Users } from 'lucide-react';
import type { EventStats } from '@semp/shared';
import { useEvent } from './EventLayout';
import { useApi } from '../../lib/hooks';
import { RefreshBar, Skeleton } from '../../components/ui';
import { useUrlState } from '../../components/primitives';
import { SportsDecor, ViewTabs } from '../../features/schedule/ScheduleParts';
import { OrganisationsTab } from '../../features/stats/event/OrganisationsTab';
import { SportsTab } from '../../features/stats/event/SportsTab';
import { PlayersTab } from '../../features/stats/event/PlayersTab';
import { plural } from '../../features/stats/event/parts';

// Event statistics in three readings: organisations, sports, players. Match figures
// count official (locked) results only, so the page fills in during the event.

type Tab = 'organisations' | 'sports' | 'players';
const REFRESH_MS = 30_000;

/** Live until every match is locked; then Final. */
function Hero({ stats, entrants }: { stats: EventStats; entrants: string }) {
  const { progress: pr, participation: pa } = stats;
  const pct = pr.total ? Math.round((pr.locked / pr.total) * 100) : 0;
  const tiles: Array<[string, number]> = [[entrants, pa.entrants], ['Teams', pa.teams], ['Athletes', pa.athletes], ['Sports', pa.sports]];
  return (
    <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 via-brand-700 to-brand-900 text-white shadow-sm">
      <SportsDecor />
      <div className="relative grid gap-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-white/70">
            Event statistics
            {pr.final ? (
              <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] tracking-wide text-white">Final</span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] tracking-wide text-white">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" aria-hidden />Live
              </span>
            )}
          </div>
          <h2 className="mt-1 text-2xl font-black sm:text-3xl">
            {pr.total ? `${pr.locked} of ${plural(pr.total, 'match', 'matches')} official` : 'No matches yet'}
          </h2>
          <div className="mt-3 h-2 max-w-md overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Matches official">
            <div className="h-full rounded-full bg-white" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-white/75">
            {pr.final ? 'Every result is official. These are the final numbers.'
              : `${pct}% done${pr.awaiting_lock ? ` · ${plural(pr.awaiting_lock, 'result')} awaiting the lock` : ''}${pr.match_days ? ` · ${plural(pr.match_days, 'match day')}` : ''}`}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {tiles.map(([label, n]) => (
            <div key={label} className="min-w-[5.5rem] rounded-xl bg-white/10 px-3 py-2 ring-1 ring-inset ring-white/15">
              <dd className="text-xl font-black tabular-nums">{n}</dd>
              <dt className="truncate text-[11px] font-semibold text-white/70">{label}</dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function StatsSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <Skeleton className="h-40" rounded="rounded-2xl" />
      <Skeleton className="h-10 w-80 max-w-full" rounded="rounded-full" />
      <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-56" rounded="rounded-2xl" /><Skeleton className="h-56" rounded="rounded-2xl" /></div>
    </div>
  );
}

export function EventStatsPage() {
  const { eventId, championship } = useEvent();
  const entrants = championship.entry?.entrant_label_plural ?? 'Organisations';
  const [tab, setTab] = useUrlState<Tab>('tab', 'organisations');
  const [, setPlayerOrg] = useUrlState<string>('porg', '');
  const [, setPlayer] = useUrlState<string>('player', '');
  const [, setOrg] = useUrlState<string>('org', '');
  const toTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const openPlayer = (id: string) => { setPlayer(id); setTab('players'); toTop(); };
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
      <Hero stats={data} entrants={entrants} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewTabs value={tab} onChange={setTab} options={[
          { value: 'organisations', label: entrants, icon: Building2 },
          { value: 'sports', label: 'Sports', icon: Trophy },
          { value: 'players', label: 'Players', icon: Users },
        ]} />
        <RefreshBar updatedAt={dataUpdatedAt} isFetching={isFetching} onRefresh={() => refetch()} />
      </div>
      {tab === 'organisations' && (
        <OrganisationsTab stats={data} eventId={eventId} entrants={entrants}
          onPlayer={openPlayer} onPlayersOf={(id) => { setPlayer(''); setPlayerOrg(id); setTab('players'); toTop(); }} />
      )}
      {tab === 'sports' && <SportsTab stats={data} eventId={eventId} entrants={entrants} onPlayer={openPlayer} onOrg={openOrg} />}
      {tab === 'players' && <PlayersTab stats={data} eventId={eventId} entrants={entrants} />}
    </div>
  );
}
