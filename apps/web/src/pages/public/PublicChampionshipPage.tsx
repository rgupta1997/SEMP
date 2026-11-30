import { memo, startTransition, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi, fmtDate } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { BrandMark } from '../../components/BrandMark';
import { EmptyState, cn } from '../../components/ui';
import { SportsDecor, ViewTabs } from '../../features/schedule/ScheduleParts';
import { eventStatusLook } from '../../lib/eventStatus';
import { ChampionshipStandings } from '../../components/participant/ChampionshipStandings';
import { ChampionshipFixtures } from '../../components/participant/ChampionshipFixtures';
import { FeedbackWidget } from '../../components/FeedbackWidget';
import { ThemeToggle } from '../../components/ThemeToggle';
import { EventPhotoCarousel } from '../../components/public/EventPhotoCarousel';
import { EventPhotoManager } from '../../components/public/EventPhotoManager';
import type { EventPhoto } from '@semp/shared';
import { Activity, CalendarDays, ImagePlus, Info, LayoutGrid, ListOrdered, MapPin, Swords, Trophy, type LucideIcon } from 'lucide-react';

interface PublicOverview {
  championship: {
    id: string; name: string; slug: string; description?: string | null; venue?: string | null;
    start_date: string; end_date: string; status: string;
  };
  sports: { name: string; icon?: string | null }[];
  stats: { organizations: number; fixtures: number; completed_matches: number };
  /** Absent from an API older than the carousel. */
  photos?: EventPhoto[];
}

// Memoised so a tab click does not redraw the hidden, already-open lists.
const Fixtures = memo(ChampionshipFixtures);
const Standings = memo(ChampionshipStandings);

/** Shown for the moment between a tab click and its list being drawn. */
function TabSkeleton() {
  const bar = 'block animate-pulse rounded-full bg-slate-200 dark:bg-slate-800';
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <span className={cn(bar, 'h-10 w-80 max-w-full')} />
      {[0, 1].map((i) => (
        <div key={i} className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800"><span className={cn(bar, 'h-4 w-40')} /></div>
          {[0, 1, 2].map((r) => <div key={r} className="flex items-center gap-4 border-t border-slate-100 px-4 py-4 first-of-type:border-t-0 dark:border-slate-800"><span className={cn(bar, 'h-3 w-16')} /><span className={cn(bar, 'h-4 flex-1')} /><span className={cn(bar, 'h-4 w-20')} /></div>)}
        </div>
      ))}
    </div>
  );
}

type PublicTab = 'overview' | 'schedule' | 'results' | 'standings';
const TABS: Array<{ value: PublicTab; label: string; icon: LucideIcon }> = [
  { value: 'overview', label: 'Overview', icon: LayoutGrid },
  { value: 'schedule', label: 'Schedule', icon: CalendarDays },
  { value: 'results', label: 'Results', icon: Swords },
  { value: 'standings', label: 'Standings', icon: ListOrdered },
];
// Same card shell and title as the event workspace's dashboard.
const CARD = 'overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
const CARD_HEAD = 'flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800';
function CardTitle({ icon: Icon, title, sub }: { icon: LucideIcon; title: string; sub?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"><Icon size={16} aria-hidden /></span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-black text-slate-900 dark:text-slate-100">{title}</span>
        {sub && <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{sub}</span>}
      </span>
    </span>
  );
}

// Unauthenticated, view-only championship page reached via a share token (/c/:token).
// Shows Overview + Standings, fetched from the public (no-auth) API.
export function PublicChampionshipPage({ token }: { token: string }) {
  // ?tab= lets sign-in bring a visitor back to the tab they were on.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(() => (['schedule', 'results', 'standings'].includes(searchParams.get('tab') ?? '') ? searchParams.get('tab')! : 'overview'));
  const { ctx, loading: authLoading } = useAuth();
  const signedOut = !authLoading && !ctx;
  const overviewKey = `/public/championships/${token}/overview`;
  const { data, isLoading } = useApi<PublicOverview>(token ? overviewKey : null);
  // Warm the heavy lists in the background once the page is up (same keys the tabs read).
  useApi(data ? `/public/championships/${token}/fixtures` : null);
  useApi(data ? `/public/championships/${token}/draws` : null);
  const apiBase = `/public/championships/${token}`;
  const signedIn = !(!authLoading && !ctx) && !authLoading;
  const tally = useMemo(() => (data ? { championshipId: data.championship.id, signedIn } : undefined), [data?.championship.id, signedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  const [managingPhotos, setManagingPhotos] = useState(false);
  // Tab bar + skeleton paint first; the heavy list renders a frame later so the click never freezes.
  const [shownTab, setShownTab] = useState(tab);
  useEffect(() => {
    if (tab === shownTab) return;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => startTransition(() => setShownTab(tab))); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // Hero sport chips: the first ten, or all of them once asked.
  const [allSports, setAllSports] = useState(false);
  const superAdmin = !!ctx?.user.is_super_admin;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
        <div className="h-14 bg-slate-900" />
        <div className="mx-auto max-w-5xl space-y-4 p-4" aria-label="Loading event">
          <div className="h-56 animate-pulse rounded-2xl bg-gradient-to-br from-brand-600/80 via-brand-700/80 to-brand-900/80" />
          <div className="h-11 w-96 max-w-full animate-pulse rounded-full bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />
          <div className="grid gap-4 md:grid-cols-2"><div className="h-40 animate-pulse rounded-2xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" /><div className="h-40 animate-pulse rounded-2xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" /></div>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50 p-4 dark:bg-slate-950">
        <EmptyState icon="🔗" title="Link not found" description="This share link is invalid or no longer available." />
      </div>
    );
  }

  const c = data.championship;
  const look = eventStatusLook(c.status);
  const pct = data.stats.fixtures ? Math.round((data.stats.completed_matches / data.stats.fixtures) * 100) : 0;
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-slate-800 bg-slate-900 px-4 py-3">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <BrandMark variant="white" />
          <div className="flex items-center gap-2 sm:gap-3">
            <span className={cn('text-xs font-medium uppercase tracking-wide text-slate-400', signedOut && 'hidden sm:inline')}>Public view</span>
            <ThemeToggle onDark />
            {/* Signed-out visitors can join from here; signed-in ones already have an account. */}
            {signedOut && (
              <>
                <Link to="/login" className="rounded-md px-3 py-1.5 text-sm font-semibold text-slate-200 hover:bg-white/10 hover:text-white">
                  Sign in
                </Link>
                <Link to="/login?mode=signup" className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700">
                  Sign up
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 p-4 sm:py-6">
        {/* Hero, in the event workspace's own look: sport line art, status beside the name, a scoreboard. */}
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 via-brand-700 to-brand-900 text-white shadow-sm">
          <SportsDecor />
          <div className="relative p-4 sm:p-6">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="text-2xl font-black leading-tight sm:text-3xl">{c.name}</h1>
              <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-[0.08em] shadow-md', look.solid)}>
                {c.status === 'ongoing'
                  ? <span className="relative flex h-2 w-2" aria-hidden><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/80" /><span className="relative inline-flex h-2 w-2 rounded-full bg-white" /></span>
                  : <span className={cn('h-2 w-2 rounded-full', look.dot)} aria-hidden />}
                {look.label}
              </span>
            </div>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/80">
              {c.venue && <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden />{c.venue}</span>}
              <span className="inline-flex items-center gap-1"><CalendarDays size={14} aria-hidden />{fmtDate(c.start_date)} - {fmtDate(c.end_date)}</span>
            </p>
            {data.sports.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(allSports ? data.sports : data.sports.slice(0, 10)).map((sp) => <span key={sp.name} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[12px] font-semibold ring-1 ring-white/15"><span aria-hidden>{sp.icon ?? '🏅'}</span>{sp.name}</span>)}
                {data.sports.length > 10 && (
                  <button type="button" onClick={() => setAllSports((v) => !v)} aria-expanded={allSports}
                    className="rounded-full bg-white/15 px-2.5 py-0.5 text-[12px] font-bold text-white ring-1 ring-white/25 transition hover:bg-white/25">
                    {allSports ? 'Show fewer' : `+${data.sports.length - 10} more`}
                  </button>
                )}
              </div>
            )}
          </div>
          {/* Scoreboard: each figure opens the tab that holds it. */}
          <div className="relative -ml-px -mt-px grid grid-cols-2 sm:grid-cols-4">
            {([
              { label: 'Organisations', value: data.stats.organizations, sub: 'taking part', go: 'standings' },
              { label: 'Matches', value: data.stats.fixtures, sub: 'on the schedule', go: 'schedule' },
              { label: 'Played', value: data.stats.completed_matches, sub: `${pct}% complete`, go: 'results' },
              { label: 'Sports', value: data.sports.length, sub: 'in this event', go: 'overview' },
            ] as const).map((fg) => (
              <button key={fg.label} type="button" onClick={() => setTab(fg.go)}
                className="min-w-0 border-l border-t border-white/15 px-4 py-3 text-left transition hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60">
                <div className="text-[10px] font-black uppercase tracking-[0.14em] text-white/60">{fg.label}</div>
                <div className="text-2xl font-black tabular-nums">{fg.value}</div>
                <div className="truncate text-[11px] text-white/70">{fg.sub}</div>
              </button>
            ))}
          </div>
        </section>

        {/* Tabs: the workspace's pill tabs, scrolling sideways on a narrow phone. */}
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
          <ViewTabs value={tab as PublicTab} onChange={(v) => setTab(v)} options={TABS} />
        </div>

        {/* Clicked but not drawn yet: a skeleton right away instead of a frozen page. */}
        {tab !== shownTab ? <TabSkeleton /> : <div>
          {shownTab === 'overview' && <div>
          <div className="space-y-4">
            <div className="contents">
              {/* Progress, the way the workspace's Schedule banner shows it. */}
              <section className={CARD}>
                <div className={CARD_HEAD}><CardTitle icon={Activity} title="How it is going" sub={`${data.stats.completed_matches} of ${data.stats.fixtures} matches played`} /></div>
                <div className="flex items-center gap-4 p-4">
                  {/* Percentage in the ring; the raw counts are too long to fit inside one. */}
                  <span className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(var(--color-emerald-500, #10b981) ${pct * 3.6}deg, var(--color-slate-100, #f1f5f9) 0)` }} aria-label={`${pct}% of matches played`}>
                    <span className="absolute inset-[5px] rounded-full bg-white dark:bg-slate-900" />
                    <span className="relative text-sm font-black tabular-nums text-slate-900 dark:text-slate-100">{pct}%</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
                    <div className="mt-1.5 flex justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400"><span><b className="tabular-nums text-slate-800 dark:text-slate-100">{data.stats.completed_matches}</b> of <b className="tabular-nums text-slate-800 dark:text-slate-100">{data.stats.fixtures}</b> matches played</span><button type="button" onClick={() => setTab('results')} className="font-bold text-brand-700 hover:underline dark:text-brand-300">See results</button></div>
                  </div>
                </div>
              </section>
              {c.description && (
                <section className={CARD}>
                  <div className={CARD_HEAD}><CardTitle icon={Info} title="About this event" /></div>
                  <p className="whitespace-pre-wrap p-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{c.description}</p>
                </section>
              )}
              <EventPhotoCarousel photos={data.photos ?? []} />
              {superAdmin && (
                <div className="flex justify-end">
                  <button type="button" onClick={() => setManagingPhotos(true)} data-qa="manage-event-photos"
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[13px] font-semibold text-slate-700 shadow-sm transition hover:border-brand-300 hover:text-brand-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    <ImagePlus size={14} aria-hidden />{data.photos?.length ? 'Manage photos' : 'Add photos'}
                  </button>
                </div>
              )}
            </div>
          </div>
          </div>}
          {shownTab === 'schedule' && <Fixtures championshipId="" mode="schedule" apiBase={apiBase} />}
          {shownTab === 'results' && <Fixtures championshipId="" mode="results" apiBase={apiBase} tally={tally} />}
          {shownTab === 'standings' && <Standings championshipId="" apiBase={apiBase} />}
        </div>}
      </main>

      {managingPhotos && superAdmin && (
        <EventPhotoManager championshipId={c.id} overviewKey={overviewKey} onClose={() => setManagingPhotos(false)} />
      )}
      <FeedbackWidget championshipId={c.id} context={`public:${token}`} />
    </div>
  );
}
