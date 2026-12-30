import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFilterBar, usePageFilters } from '../../lib/filters';
import { useApi, useTableControls, fmtDateTime } from '../../lib/hooks';
import { ArrowRight } from 'lucide-react';
import { cn, EmptyState, PageHeader, PillPagination, SearchInput, Spinner } from '../../components/ui';
import { LiveDot, ViewTabs } from '../../features/schedule/ScheduleParts';
import { useSportIcon } from '../../features/personal/SportFilter';
import { PILL_BRAND, PILL_GHOST } from '../../features/personal/styles';
import { awayTeam, disciplineLabel, eventInfo, eventLabel, homeTeam, isRankingEvent, orgLabel, sportName, teamLabel, venueLabel } from './fixtureHelpers';

export function OfficialFixturesPage() {
  const navigate = useNavigate();
  const iconOf = useSportIcon();
  const { data: fixtures = [], isLoading } = useApi<any[]>('/me/officiating');
  // Upcoming / Live / Completed (F-053). Tabs rather than a dropdown, because these
  // are three different jobs - one to prepare for, one to do now, one to look back
  // at - and a dropdown hides two of them behind the third.
  const [status, setStatus] = useState<'scheduled' | 'live' | 'completed' | null>(null);

  // Championship + Sport come from the shared header filter; sport cascades on championship.
  const { eventId } = useFilterBar();

  const live = fixtures.filter((f) => f.status === 'live').length;
  const upcoming = fixtures.filter((f) => f.status === 'scheduled').length;
  const done = fixtures.filter((f) => f.status === 'completed').length;

  const TABS = [
    { key: 'live' as const, label: 'Live', count: live },
    { key: 'scheduled' as const, label: 'Upcoming', count: upcoming },
    { key: 'completed' as const, label: 'Completed', count: done },
  ];

  /**
   * WHICH TAB AN OFFICIAL LANDS ON.
   *
   * It used to be hard-coded to 'live', which is the right answer only while a match
   * is actually in progress. Every other time - and that is most of the time,
   * including the morning of the event - the official arrived to an empty list with
   * "Upcoming 17" sitting unread beside it, and the first thing the product told them
   * was that they had nothing to do.
   *
   * So: live if anything is live, otherwise upcoming, otherwise completed. Live keeps
   * priority because a match in progress is the only urgent one. `null` until the
   * fixtures land, so this is a first-render choice and never fights a tab the
   * official has since picked themselves.
   */
  const landing = live > 0 ? 'live' : upcoming > 0 ? 'scheduled' : done > 0 ? 'completed' : 'live';
  const active = status ?? landing;

  const eventOptions = useMemo(() => {
    const map = new Map<string, string>();
    fixtures.forEach((f) => { const e = eventInfo(f); if (e) map.set(e.id, e.name); });
    return [...map].map(([id, name]) => ({ id, name }));
  }, [fixtures]);
  const sportOptions = useMemo(() => {
    const set = new Set<string>();
    fixtures.forEach((f) => {
      if (eventId && eventInfo(f)?.id !== eventId) return;
      const s = sportName(f); if (s) set.add(s);
    });
    return [...set].sort().map((name) => ({ id: name, name }));
  }, [fixtures, eventId]);
  const { sportId } = usePageFilters({
    championships: eventOptions.length ? eventOptions : undefined,
    sports: sportOptions.length ? sportOptions : undefined,
  });

  const filtered = useMemo(
    () => fixtures.filter((f) =>
      f.status === active &&
      (!sportId || sportName(f) === sportId) &&
      (!eventId || eventInfo(f)?.id === eventId)),
    [fixtures, active, sportId, eventId],
  );
  const t = useTableControls(filtered, {
    search: (f) => `${teamLabel(homeTeam(f))} ${teamLabel(awayTeam(f))} ${eventLabel(f)} ${venueLabel(f)} ${disciplineLabel(f)}`,
    sorts: {
      time: (a, b) => new Date(a.scheduled_at ?? 0).getTime() - new Date(b.scheduled_at ?? 0).getTime(),
    },
    initialSort: 'time',
    pageSize: 12,
  });

  const counts = { live, scheduled: upcoming, completed: done };

  return (
    <div className="space-y-4 pb-20">
      <PageHeader title="Officiating" subtitle="Matches assigned to you, and the console for the one you are on." />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <ViewTabs value={active} onChange={setStatus} options={TABS.map((t2) => ({
            value: t2.key, label: t2.label,
            badge: isLoading ? undefined : <span className="tabular-nums opacity-70">{counts[t2.key]}</span>,
          }))} />
        </div>
        {fixtures.length > 0 && (
          <div className="w-full sm:w-72">
            <SearchInput pill value={t.query} onChange={t.setQuery} placeholder="Search team, event, venue" className="w-full" />
          </div>
        )}
      </div>

      {isLoading ? <Spinner /> : fixtures.length === 0 ? (
        <EmptyState icon="⚑" title="No matches assigned" description="When an organiser assigns you to a fixture, it shows up here." />
      ) : t.total === 0 ? (
        <EmptyState icon="⚑" title="No matching fixtures" description="Try another tab, filter or search." />
      ) : (
        <>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            {t.view.map((f) => <AssignmentRow key={f.id} f={f} icon={iconOf(sportName(f))} onOpen={() => navigate(`/score/${f.id}`, { state: f.athletics_heats ? { athletics: true } : undefined })} />)}
          </section>
          <PillPagination page={t.page} pageCount={t.pageCount} total={t.total} pageSize={t.pageSize} onPage={t.setPage} noun="match" plural="matches" />
        </>
      )}
    </div>
  );
}

/** Status the way the schedule shows it; a locked result reads Official. */
function StatusPill({ f }: { f: any }) {
  const look = f.scorecard_status === 'locked'
    ? { label: 'Official', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' }
    : f.status === 'live' ? { label: 'Live', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' }
      : f.status === 'completed' ? { label: 'Awaiting lock', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' }
        : { label: 'Upcoming', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' };
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-black uppercase tracking-wider', look.cls)}>
      {f.status === 'live' && f.scorecard_status !== 'locked' && <LiveDot className="h-1.5 w-1.5" />}{look.label}
    </span>
  );
}

function AssignmentRow({ f, icon, onOpen }: { f: any; icon: string; onOpen: () => void }) {
  const done = f.status === 'completed';
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-4 py-3 first:border-t-0 dark:border-slate-800 sm:flex-nowrap">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-50 text-xl dark:bg-slate-800/60" aria-hidden>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <span className="truncate">{disciplineLabel(f)}</span>
          {f.round && <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">{f.round}</span>}
        </div>
        {isRankingEvent(f) ? (
          <div className="mt-0.5 flex items-center gap-2 text-sm font-black text-slate-900 dark:text-slate-100">
            <span className="truncate">{f.tournament_disciplines?.disciplines?.name ?? disciplineLabel(f)}</span>
            <span className="shrink-0 rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-violet-800 dark:bg-violet-500/15 dark:text-violet-200">{f.athletics_heats ? 'Race' : 'Ranking event'}</span>
          </div>
        ) : (
          <div className="mt-0.5 truncate text-sm font-black text-slate-900 dark:text-slate-100">
            {teamLabel(homeTeam(f))} <span className="font-semibold text-slate-400">vs</span> {teamLabel(awayTeam(f))}
            {(orgLabel(homeTeam(f)) || orgLabel(awayTeam(f))) && (
              <span className="ml-2 text-xs font-normal text-slate-400">{[orgLabel(homeTeam(f)), orgLabel(awayTeam(f))].filter(Boolean).join(' · ')}</span>
            )}
          </div>
        )}
        <div className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{[eventLabel(f), venueLabel(f), f.scheduled_at ? fmtDateTime(f.scheduled_at) : 'Time TBC'].filter(Boolean).join(' · ')}</div>
      </div>
      <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
        <StatusPill f={f} />
        <button type="button" onClick={onOpen} className={done ? PILL_GHOST : PILL_BRAND}>
          {done ? (f.athletics_heats ? 'View results' : 'View scorecard') : <>Open console<ArrowRight size={14} aria-hidden /></>}
        </button>
      </div>
    </div>
  );
}
