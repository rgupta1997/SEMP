import { useEffect } from 'react';
import { Building2, Trophy, Users } from 'lucide-react';
import type { EventStats } from '@semp/shared';
import { useEvent } from './EventLayout';
import { fmtDateRange, fmtDateTime, useApi } from '../../lib/hooks';
import { RefreshBar, Skeleton } from '../../components/ui';
import { useUrlState } from '../../components/primitives';
import { OrganisationsTab } from '../../features/stats/event/OrganisationsTab';
import { SportsTab } from '../../features/stats/event/SportsTab';
import { PlayersTab } from '../../features/stats/event/PlayersTab';
import { plural } from '../../features/stats/event/parts';
import { Donut, Kpi, KpiRow, PageTabs, SERIES } from '../../features/stats/event/report';

// Event statistics in three readings: organisations, sports, players. Match figures
// count official (locked) results only, so the page fills in during the event.

type Tab = 'organisations' | 'sports' | 'players';
const REFRESH_MS = 30_000;

/** The report cover: what this is, how current, and the headline figures. Live until every match is locked. */
function ReportHeader({ stats, entrants, name, dates, updatedAt }: { stats: EventStats; entrants: string; name: string; dates: string; updatedAt: number }) {
  const { progress: pr, participation: pa } = stats;
  const toPlay = Math.max(0, pr.total - pr.locked - pr.awaiting_lock);
  const pct = pr.total ? Math.round((pr.locked / pr.total) * 100) : 0;
  const titles = stats.sports.reduce((n, s) => n + s.champions.length, 0);
  return (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:border-slate-800 dark:bg-slate-900">
        <div className="h-1 bg-brand-600 dark:bg-brand-400" aria-hidden />
        <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Event performance report
              {pr.final ? (
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] tracking-wide text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">Final</span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] tracking-wide text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-600 dark:bg-brand-300" aria-hidden />Live
                </span>
              )}
            </div>
            <h1 className="mt-1 truncate text-2xl font-bold text-slate-900 dark:text-white sm:text-[1.7rem]">{name}</h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {dates} · Data as of {fmtDateTime(new Date(updatedAt))} · Built from official (locked) results only
            </p>
          </div>
          <div className="flex items-center gap-4">
            <Donut label="Match status" size={104} thickness={13} center={`${pct}%`} sub="official"
              parts={[{ key: 'official', label: 'Official', value: pr.locked }, { key: 'awaiting', label: 'Awaiting lock', value: pr.awaiting_lock }, { key: 'open', label: 'To play', value: toPlay }]} />
            <dl className="space-y-1.5 text-xs">
              {([['official', 'Official', pr.locked], ['awaiting', 'Awaiting lock', pr.awaiting_lock], ['open', 'To play', toPlay]] as const).map(([k, label, n]) => (
                <div key={k} className="flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-sm ${SERIES[k].fill}`} aria-hidden />
                  <dt className="w-24 text-slate-500 dark:text-slate-400">{label}</dt>
                  <dd className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{n}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>
      <KpiRow>
        <Kpi label={entrants} value={pa.entrants} sub={plural(pa.teams, 'team') + ' entered'} />
        <Kpi label="Athletes" value={pa.athletes} sub={pa.entrants ? `${Math.round((pa.athletes / pa.entrants) * 10) / 10} per ${entrants.replace(/s$/, '').toLowerCase()}` : undefined} />
        <Kpi label="Sports" value={pa.sports} sub={plural(pa.draws, 'draw')} />
        <Kpi label="Official results" value={pr.locked} sub={`of ${plural(pr.total, 'match', 'matches')}`} />
        <Kpi label="Titles decided" value={titles} sub={`of ${plural(pa.draws, 'draw')}`} />
        <Kpi label="Match days" value={pr.match_days} sub={pa.grounds ? `across ${plural(pa.grounds, 'ground')}` : undefined} />
      </KpiRow>
    </div>
  );
}

function StatsSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <Skeleton className="h-40" rounded="rounded-xl" />
      <Skeleton className="h-24" rounded="rounded-xl" />
      <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-56" rounded="rounded-xl" /><Skeleton className="h-56" rounded="rounded-xl" /></div>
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
      <ReportHeader stats={data} entrants={entrants} name={championship.name} updatedAt={dataUpdatedAt}
        dates={fmtDateRange(championship.start_date, championship.end_date)} />
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 border-b border-slate-200 dark:border-slate-800">
        <PageTabs value={tab} onChange={setTab} options={[
          { value: 'organisations', label: entrants, icon: Building2 },
          { value: 'sports', label: 'Sports', icon: Trophy },
          { value: 'players', label: 'Players', icon: Users },
        ]} />
        <div className="pb-1.5"><RefreshBar updatedAt={dataUpdatedAt} isFetching={isFetching} onRefresh={() => refetch()} /></div>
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
