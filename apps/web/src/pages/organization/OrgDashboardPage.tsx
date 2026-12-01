import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Award, BadgeCheck, BarChart3, CalendarDays, CheckCircle2, ChevronRight, ClipboardList, Inbox, Lock, Mail, MapPin, Medal, Plus,
  Shield, TrendingDown, TrendingUp, Trophy, Upload, UserPlus, Users, Radio,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { usePageTitle } from '../../lib/pageTitle';
import { useApi } from '../../lib/hooks';
import { ApiError } from '../../lib/api';
import { usePermissions } from '../../lib/permissions';
import { usePocOnboarding } from '../../lib/onboarding';
import { useWorkspace } from '../../lib/useWorkspace';
import { eventStatusLook } from '../../lib/eventStatus';
import { GettingStarted } from '../../components/onboarding/GettingStarted';
import { EmptyState, cn } from '../../components/ui';
import { titleCase } from '../../lib/format';
import { ORG_CARD, ORG_ICON_TILE, ORG_LINK, ORG_PINSTRIPE, OrgCardHead, OrgCrest } from '../../features/organization/OrgParts';

// The organisation dashboard (PG-20): what needs attention, and what is happening.
//
// The queue only carries work an org administrator can settle from their own desk.
// Scorecard locking, achievement validation and certificate issuance belong to the
// event workspace, and putting them here would tell an administrator they own
// decisions they cannot actually make.

interface Dash {
  can_approve: boolean;
  kpis: {
    players: number; teams: number;
    ongoing_events: number; upcoming_events: number;
    awaiting_approval: number; live_now: number;
  };
  queue: Array<{ key: string; text: string; sub: string; cta: string; to: string; tone: 'amber' | 'brand' }>;
  trend: Array<{ season: number; label: string; participants: number }>;
  yoy: number | null;
  upcoming: Array<{ id: string; name: string; status: string; start_date: string; end_date: string; venue: string | null }>;
  achievements: Array<{ id: string; name: string; title: string; tag: string; occurred_on: string }>;
}

/** Honour discs: medal metals, everything else in the org's colour. */
const HONOUR: Record<string, string> = {
  GOLD: 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950',
  SILVER: 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800',
  BRONZE: 'bg-gradient-to-br from-orange-300 to-orange-600 text-orange-950',
};
const HONOUR_TAG: Record<string, string> = {
  GOLD: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
  SILVER: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
  BRONZE: 'bg-orange-50 text-orange-700 ring-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:ring-orange-500/30',
};

const dayMonth = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export function OrgDashboardPage() {
  const { ctx } = useAuth();
  const navigate = useNavigate();
  const { orgId: routeOrgId } = useParams();
  const orgId = routeOrgId ?? ctx?.organization?.id ?? ctx?.user.organization_id ?? '';
  const canManage = usePermissions().canManageOrg(orgId);
  const ws = useWorkspace();
  const onboarding = usePocOnboarding(orgId, canManage);
  const { data, isLoading, error } = useApi<Dash>(orgId ? `/organizations/${orgId}/dashboard` : null);
  // Same figure as the Certificates page; slow, so it loads on its own and fills in.
  const certs = useApi<{ pending: number }>(orgId ? `/organizations/${orgId}/dashboard/certificates-pending` : null);
  const certsPending = certs.data?.pending ?? null;
  usePageTitle('Dashboard');

  const org = ws.contexts.find((c) => c.id === orgId);
  // An archived organisation hosts nothing new - the server refuses it too.
  const archived = !!org?.archived;
  const canCreateEvent = ws.granted.has('create_event') && !archived;
  const first = (ctx?.user?.name ?? '').split(' ')[0];
  const waiting = data?.kpis.awaiting_approval ?? 0;
  const base = `/organizations/${orgId}`;
  const queue = [
    ...(data?.queue ?? []),
    ...(certsPending ? [{
      key: 'certificates', tone: 'brand' as const, cta: 'Generate', to: `${base}/certificates`,
      text: `${certsPending} ${certsPending === 1 ? 'certificate is' : 'certificates are'} ready to generate`,
      sub: 'From locked results that have no certificate yet',
    }] : []),
  ];
  const onboardingCard = (
    <GettingStarted
      title="Get your organization match-ready"
      subtitle="A few steps to go from sign-up to a locked roster."
      state={onboarding}
      storageKey={`onboarding-poc-${orgId}`}
      completeNote="That covered one team. If your organization fields multiple teams, repeat these steps for each - create another team, enter it into a championship, then build and lock its roster."
    />
  );

  // Refused (removed, or never a member - an old bookmark or notification link): say so,
  // rather than drawing every card with its "nothing yet" text.
  if (error instanceof ApiError && error.status === 403) {
    return (
      <EmptyState
        icon={<Shield size={28} />}
        title="You're not a member of this organisation"
        description="Your own matches and awards from any time you played here are still in My Space."
        action={<Link to="/organizations">Back to Organizations</Link>}
      />
    );
  }

  return (
    <div className="space-y-5 pb-16">
      {/* ---- the front office: who we are, what to do, what's on ---- */}
      <section className="relative overflow-hidden rounded-3xl bg-brand-900 text-white shadow-lg shadow-brand-900/20">
        <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
        <div className="absolute -left-20 -bottom-32 h-80 w-80 rounded-full bg-brand-500/30 blur-3xl" aria-hidden />
        <div className="absolute -right-16 -top-24 h-72 w-72 rounded-full bg-brand-300/20 blur-3xl" aria-hidden />
        {/* Big faint crest mark: the institution's seal behind the page. */}
        <Shield className="absolute -right-6 top-1/2 h-64 w-64 -translate-y-1/2 text-white/[0.04] max-lg:hidden" strokeWidth={1} aria-hidden />
        <div className="relative grid gap-5 p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-center">
          <div className="min-w-0">
            <div className="flex items-center gap-4">
              <OrgCrest name={org?.name ?? 'Organisation'} logo={org?.theme?.logo_url} className="h-16 w-16 text-xl sm:h-20 sm:w-20 sm:text-2xl" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold uppercase tracking-[0.16em] text-brand-200">
                  <span>Organisation</span>
                  {org?.verified && <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 normal-case tracking-normal text-white"><BadgeCheck size={12} aria-hidden />Verified</span>}
                  {archived && <span className="rounded-full bg-amber-400 px-2 py-0.5 normal-case tracking-normal text-amber-950">Archived</span>}
                  {org?.sub && <span className="inline-flex items-center gap-1 normal-case tracking-normal text-brand-100/80"><MapPin size={11} aria-hidden />{org.sub}</span>}
                </div>
                <h1 className="mt-1 truncate text-2xl font-black tracking-tight sm:text-3xl">{org?.name ?? 'Organisation'}</h1>
                {/* Admins see their desk; a plain member can act on none of it. */}
                <p className="mt-0.5 text-sm text-brand-100/85">
                  {first ? `Welcome back, ${first}. ` : ''}
                  {!canManage ? "Here's what's happening across your organisation."
                    : isLoading ? <span className="inline-block h-3 w-44 animate-pulse rounded bg-white/15 align-middle" aria-label="Loading" />
                    // Counts the Needs attention rows, so the two never disagree.
                    : queue.length > 0 ? <b className="font-bold text-amber-300">{queue.length} {queue.length === 1 ? 'thing needs' : 'things need'} your attention today.</b>
                    : <span className="font-semibold text-emerald-300">Nothing is waiting on you today.</span>}
                </p>
              </div>
            </div>
            {canManage && (
              <div className="mt-5 flex flex-wrap gap-2">
                {ws.loading ? <span className="h-9 w-32 animate-pulse rounded-full bg-white/15" aria-hidden /> : (
                <button type="button" onClick={() => canCreateEvent && navigate('/championships/new')} disabled={!canCreateEvent}
                  title={canCreateEvent ? undefined : archived ? 'This organisation is archived. Retrieve it first to create events.' : 'Creating events needs the Create event capability on your plan'}
                  className={cn('inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-bold shadow-lg transition',
                    canCreateEvent ? 'bg-white text-brand-800 shadow-black/20 hover:bg-brand-50' : 'cursor-not-allowed bg-white/10 text-white/50 shadow-none')}>
                  {canCreateEvent ? <Plus size={15} strokeWidth={2.75} aria-hidden /> : <Lock size={13} aria-hidden />}
                  {archived ? 'Archived' : 'Create event'}
                </button>
                )}
                <QuickAction to={`${base}/students/import`} icon={Upload}>Import players</QuickAction>
                <QuickAction to={`${base}/teams`} icon={Shield}>Teams</QuickAction>
                <QuickAction to={`${base}/members`} icon={UserPlus}>Members</QuickAction>
                <QuickAction to={`${base}/reports`} icon={BarChart3}>Reports</QuickAction>
              </div>
            )}
          </div>
          <HeroPulse data={data} loading={isLoading} base={base} />
        </div>
      </section>

      {/* ---- the organisation at a glance: one compact tile per figure, each a way in ---- */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        {isLoading || !data ? Array.from({ length: 6 }, (_, i) => <div key={i} className={cn(ORG_CARD, 'h-[104px] animate-pulse')} />) : (
          <>
            <KpiTile icon={Users} tone="bg-brand-600" value={data.kpis.players} label="Players" to={`${base}/students`} cta="People" />
            <KpiTile icon={Shield} tone="bg-violet-500" value={data.kpis.teams} label="Teams" to={`${base}/teams`} cta="Teams"
              note={data.kpis.teams > 0 ? `~${Math.round(data.kpis.players / data.kpis.teams)} per team` : undefined} />
            <KpiTile icon={Trophy} tone="bg-sky-500" value={data.kpis.ongoing_events ?? 0} label="Events running" to={`${base}/events`} cta="Events"
              note={data.kpis.upcoming_events ? `${data.kpis.upcoming_events} upcoming` : 'None upcoming'} />
            <KpiTile icon={Radio} tone={data.kpis.live_now > 0 ? 'bg-rose-500' : 'bg-slate-400'} value={data.kpis.live_now} label="Matches live" to={`${base}/events?when=now`} cta="Follow" live={data.kpis.live_now > 0} />
            <KpiTile icon={ClipboardList} tone={waiting > 0 ? 'bg-amber-500' : 'bg-emerald-500'} value={waiting} label={waiting === 1 ? 'Awaiting approval' : 'Awaiting approval'}
              to={canManage ? (queue.find((q) => q.key !== 'certificates')?.to ?? `${base}/members`) : undefined} cta="Review" warn={waiting > 0} />
            <KpiTile icon={Award} tone="bg-amber-400" value={certsPending} label="Certificates to issue" to={`${base}/certificates`} cta="Generate" />
          </>
        )}
      </div>

      {/* Onboarding leads while steps remain; once done its note sinks below the work.
          It's never unmounted: complete, it collapses to a "Done" header with completeNote. */}
      {canManage && !onboarding.complete && onboardingCard}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-5">
          {/* ---- events ---- */}
          <section className={ORG_CARD}>
            <OrgCardHead icon={CalendarDays} title="Upcoming & live events" sub="Championships your organisation is part of" to={`${base}/events`} action="All events" />
            {isLoading ? <RowsSkeleton /> : (data?.upcoming ?? []).length === 0 ? (
              <Quiet icon={CalendarDays} text="Nothing scheduled. Applications you make show up here once approved." />
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {data!.upcoming.map((e) => {
                  const d = new Date(e.start_date);
                  const look = eventStatusLook(e.status);
                  const live = e.status === 'ongoing';
                  return (
                    <li key={e.id}>
                      <Link to={`/championships/${e.id}`} className="group flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50/80 sm:px-5 dark:hover:bg-slate-800/40">
                        <span className="w-12 shrink-0 overflow-hidden rounded-xl text-center ring-1 ring-brand-100 dark:ring-brand-500/30" aria-hidden>
                          <span className="block bg-brand-700 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">{d.toLocaleString('en-GB', { month: 'short' })}</span>
                          <span className="block bg-white py-1 text-lg font-black leading-none tabular-nums text-slate-900 dark:bg-slate-900 dark:text-slate-100">{d.getDate()}</span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-slate-800 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">{e.name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="tabular-nums">{dayMonth(e.start_date)}{e.end_date && e.end_date !== e.start_date ? ` - ${dayMonth(e.end_date)}` : ''}</span>
                            <span className="inline-flex min-w-0 items-center gap-1"><MapPin size={11} className="shrink-0" aria-hidden /><span className="truncate">{e.venue || 'Venue TBD'}</span></span>
                          </span>
                        </span>
                        <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-black shadow-sm', look.solid)}>
                          {live && <span className={cn('h-1.5 w-1.5 animate-pulse rounded-full', look.dot)} aria-hidden />}{look.label}
                        </span>
                        <ChevronRight size={16} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600 max-sm:hidden" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* ---- honours board ---- */}
          <section className={ORG_CARD}>
            <OrgCardHead icon={Medal} title="Honours board" sub="Latest medals and awards won for your organisation" to={`${base}/achievements`} action="All" />
            {isLoading ? <RowsSkeleton /> : (data?.achievements ?? []).length === 0 ? (
              <Quiet icon={Medal} text="Nothing yet. Honours are written when a scorecard locks - they are not entered by hand." />
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {data!.achievements.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full shadow-sm ring-2 ring-white dark:ring-slate-900', HONOUR[a.tag] ?? 'bg-brand-600 text-white')} aria-hidden>
                      {HONOUR[a.tag] ? <Medal size={16} /> : <Trophy size={15} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-slate-800 dark:text-slate-100">{a.name}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400" title={a.title}>{a.title}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ring-1', HONOUR_TAG[a.tag] ?? 'bg-brand-50 text-brand-700 ring-brand-100 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30')}>{titleCase(a.tag)}</span>
                      <span className="text-[10px] tabular-nums text-slate-400">{dayMonth(a.occurred_on)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-5 max-lg:contents">
          {/* ---- admin queue: every item is an admin approval ---- */}
          {canManage && (
            <section className={cn(ORG_CARD, 'max-lg:order-first')}>
              <OrgCardHead icon={Inbox} title="Needs attention" sub="Approvals for your desk" />
              {isLoading ? <RowsSkeleton n={2} /> : queue.length === 0 ? (
                <p className="flex items-center gap-2.5 px-4 py-4 text-sm font-semibold text-emerald-700 sm:px-5 dark:text-emerald-300"><CheckCircle2 size={18} aria-hidden />All clear - nothing is waiting.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {queue.map((q) => {
                    const Icon = q.key === 'people' ? Users : q.key === 'certificates' ? Award : q.key === 'invitations' ? Mail : ClipboardList;
                    return (
                      <li key={q.key}>
                        <Link to={q.to} className="group flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50/80 sm:px-5 dark:hover:bg-slate-800/40">
                          <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', q.tone === 'amber' ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200')} aria-hidden><Icon size={16} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{q.text}</span>
                            <span className="block text-xs text-slate-500 dark:text-slate-400">{q.sub}</span>
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-brand-600 px-2.5 py-1 text-[11px] font-bold text-white transition group-hover:bg-brand-700">{q.cta}<ChevronRight size={12} aria-hidden /></span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="border-t border-slate-100 px-4 py-2 text-[11px] leading-relaxed text-slate-400 sm:px-5 dark:border-slate-800">Scorecards, achievements and certificates are settled in each event's workspace.</p>
            </section>
          )}

          {/* ---- participation trend ---- */}
          <section className={ORG_CARD}>
            <OrgCardHead icon={TrendingUp} title="Participation" sub="Unique participants per season" />
            <div className="px-4 py-4 sm:px-5">
              {isLoading ? <div className="h-32 animate-pulse rounded-xl bg-slate-50 dark:bg-slate-800/60" /> : (data?.trend ?? []).length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">No seasons with participation yet.</p>
              ) : (
                <Trend trend={data!.trend} yoy={data!.yoy} />
              )}
            </div>
          </section>
        </aside>
      </div>

      {canManage && onboarding.complete && onboardingCard}
    </div>
  );
}

function QuickAction({ to, icon: Icon, children }: { to: string; icon: typeof Users; children: React.ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-[13px] font-semibold text-white ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-white/20">
      <Icon size={14} aria-hidden />{children}
    </Link>
  );
}

/** Hero side panel: matches live now, else the next event coming up. */
function HeroPulse({ data, loading, base }: { data?: Dash; loading: boolean; base: string }) {
  const panel = 'relative block rounded-2xl bg-white/[0.08] p-4 ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-white/[0.12]';
  if (loading || !data) {
    return (
      <div className={cn(panel, 'space-y-3')} aria-label="Loading">
        <span className="block h-4 w-20 animate-pulse rounded-full bg-white/15" />
        <span className="block h-10 w-24 animate-pulse rounded-lg bg-white/15" />
        <span className="block h-3 w-40 animate-pulse rounded bg-white/10" />
      </div>
    );
  }
  if (data.kpis.live_now > 0) {
    return (
      <Link to={`${base}/events`} className={panel}>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />Live now</span>
        <div className="mt-3 flex items-end gap-2">
          <span className="text-5xl font-black leading-none tabular-nums">{data.kpis.live_now}</span>
          <span className="pb-1 text-sm font-semibold text-brand-100/85">matches in play</span>
        </div>
        <div className="mt-3 flex items-center justify-between text-xs text-brand-100/80">
          <span>across {data.kpis.ongoing_events ?? 0} running {(data.kpis.ongoing_events ?? 0) === 1 ? 'event' : 'events'}</span>
          <span className="inline-flex items-center gap-0.5 font-bold text-white">Follow<ChevronRight size={13} aria-hidden /></span>
        </div>
      </Link>
    );
  }
  const next = data.upcoming.find((e) => e.status !== 'ongoing') ?? data.upcoming[0];
  return (
    <Link to={next ? `/championships/${next.id}` : `${base}/events`} className={panel}>
      <span className="text-[10px] font-black uppercase tracking-[0.16em] text-brand-200">{next ? 'Next up' : 'Calendar'}</span>
      {next ? (
        <>
          <div className="mt-2 line-clamp-2 text-lg font-black leading-snug">{next.name}</div>
          <div className="mt-2 flex items-center gap-3 text-xs text-brand-100/80">
            <span className="inline-flex items-center gap-1"><CalendarDays size={12} aria-hidden />{dayMonth(next.start_date)}</span>
            <span className="inline-flex min-w-0 items-center gap-1"><MapPin size={12} className="shrink-0" aria-hidden /><span className="truncate">{next.venue || 'Venue TBD'}</span></span>
          </div>
        </>
      ) : <div className="mt-2 text-sm text-brand-100/85">Nothing on the calendar yet. Browse events to enter one.</div>}
    </Link>
  );
}

/** A module card: accent bar, faint watermark icon, two headline figures and a footnote. */
function Module({ icon: Icon, title, to, action, bar, children }: {
  icon: typeof Users; title: string; to?: string; action: string; bar: string; children: React.ReactNode;
}) {
  return (
    <section className="relative p-4 sm:p-5">
      <div className="relative flex items-center gap-2.5">
        <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg text-white', bar)} aria-hidden><Icon size={14} /></span>
        <h2 className="flex-1 text-[13px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">{title}</h2>
        {to && <Link to={to} className={ORG_LINK}>{action}<ChevronRight size={14} aria-hidden /></Link>}
      </div>
      <div className="relative mt-3">{children}</div>
    </section>
  );
}

/** One figure: coloured icon, the number, what it counts, and a link to act on it. `value` null shows a loading bar. */
function KpiTile({ icon: Icon, tone, value, label, note, to, cta, live, warn }: {
  icon: typeof Users; tone: string; value: number | null; label: string; note?: string; to?: string; cta: string; live?: boolean; warn?: boolean;
}) {
  const body = (
    <>
      {/* Top strip in the tile's own colour, like the other dashboard cards. */}
      <span className={cn('absolute inset-x-0 top-0 h-1', tone)} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <span className={cn('relative grid h-9 w-9 place-items-center rounded-xl text-white shadow-sm', tone)} aria-hidden>
          <Icon size={17} />
          {live && <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-70" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900" /></span>}
        </span>
        {to && <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-brand-700 opacity-0 transition group-hover:opacity-100 max-sm:opacity-100 dark:text-brand-300">{cta}<ChevronRight size={12} aria-hidden /></span>}
      </div>
      {value === null
        ? <span className="mt-2.5 block h-7 w-14 animate-pulse rounded-md bg-slate-100 dark:bg-slate-800" />
        : <div className={cn('mt-2.5 text-[26px] font-black leading-none tabular-nums', warn ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100')}>{value}</div>}
      <div className="mt-1 truncate text-[12px] font-bold text-slate-600 dark:text-slate-300">{label}</div>
      {note && <div className="truncate text-[11px] text-slate-400">{note}</div>}
    </>
  );
  const cls = cn(ORG_CARD, 'group relative block p-3.5 pt-4 transition', to && 'hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-md');
  return to ? <Link to={to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}

/** Roster: the head count, teams beside it, and players per season as small bars. */
function RosterBody({ players, teams, trend, yoy }: { players: number; teams: number; trend: Dash['trend']; yoy: number | null }) {
  const bars = trend.slice(-6);
  const max = Math.max(...bars.map((t) => t.participants), 1);
  return (
    <div className="flex items-end gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-3xl font-black leading-none tabular-nums text-slate-900 dark:text-slate-100">{players}</div>
        <div className="mt-1 text-xs font-semibold text-slate-500 dark:text-slate-400">players</div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"><Shield size={11} aria-hidden />{teams} teams</span>
          {teams > 0 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">~{Math.round(players / teams)} per team</span>}
        </div>
      </div>
      {bars.length > 1 ? (
        <div className="shrink-0" title="Players per season">
          <div className="flex h-14 items-end gap-1">
            {bars.map((t, i) => (
              <span key={t.season} title={`${t.label}: ${t.participants}`}
                className={cn('w-2.5 rounded-t', i === bars.length - 1 ? 'bg-brand-600' : 'bg-brand-200 dark:bg-brand-500/40')}
                style={{ height: `${Math.max(8, (t.participants / max) * 100)}%` }} />
            ))}
          </div>
          {yoy != null && <div className={cn('mt-1 text-center text-[10px] font-black', yoy >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>{yoy >= 0 ? '+' : ''}{yoy}%</div>}
        </div>
      ) : null}
    </div>
  );
}

/** Competition: running vs upcoming as one split bar, and live matches as a tappable strip. */
function CompetitionBody({ running, upcoming, live, liveTo }: { running: number; upcoming: number; live: number; liveTo: string }) {
  const total = running + upcoming;
  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div><span className="text-3xl font-black leading-none tabular-nums text-slate-900 dark:text-slate-100">{running}</span><span className="ml-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">running</span></div>
        <div className="text-right"><span className="text-lg font-black tabular-nums text-slate-400">{upcoming}</span><span className="ml-1 text-xs font-semibold text-slate-400">upcoming</span></div>
      </div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" title={`${running} running, ${upcoming} upcoming`}>
        {total > 0 && <>
          <span className="rounded-l-full bg-sky-500" style={{ width: `${(running / total) * 100}%` }} />
          <span className="rounded-r-full bg-sky-200 dark:bg-sky-500/40" style={{ width: `${(upcoming / total) * 100}%` }} />
        </>}
      </div>
      {live > 0 ? (
        <Link to={liveTo} className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[13px] font-bold text-rose-700 ring-1 ring-rose-100 transition hover:bg-rose-100 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/20">
          <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" /></span>
          <span className="flex-1">{live} matches live now</span><ChevronRight size={14} aria-hidden />
        </Link>
      ) : (
        <div className="rounded-xl bg-slate-50 px-3 py-2 text-[13px] font-semibold text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">No matches live right now</div>
      )}
    </div>
  );
}

/** Admin desk: the open jobs as a short to-do list, each with its action; a calm "all clear" when empty. */
function DeskBody({ items, canManage }: { canManage: boolean; items: Array<{ key: string; icon: typeof Users; n: number | null; label: string; cta: string; to: string; tone: 'amber' | 'brand' }> }) {
  const open = items.filter((it) => it.n === null || it.n > 0);
  if (!open.length) {
    return <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-3 text-[13px] font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 size={16} aria-hidden />All clear - nothing is waiting.</div>;
  }
  return (
    <ul className="space-y-1.5">
      {open.map((it) => (
        <li key={it.key}>
          <Link to={canManage ? it.to : '#'} onClick={(e) => { if (!canManage) e.preventDefault(); }}
            className={cn('flex items-center gap-2.5 rounded-xl px-2.5 py-2 ring-1 transition',
              it.tone === 'amber' ? 'bg-amber-50/70 ring-amber-100 hover:bg-amber-50 dark:bg-amber-500/10 dark:ring-amber-500/20' : 'bg-brand-50/60 ring-brand-100 hover:bg-brand-50 dark:bg-brand-500/10 dark:ring-brand-500/20')}>
            <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg', it.tone === 'amber' ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' : 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200')} aria-hidden><it.icon size={15} /></span>
            <span className="min-w-0 flex-1 leading-tight">
              {it.n === null
                ? <span className="block h-5 w-10 animate-pulse rounded bg-slate-200/70 dark:bg-slate-700" />
                : <span className="text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">{it.n}</span>}
              <span className="block truncate text-[11px] font-semibold text-slate-500 dark:text-slate-400">{it.label}</span>
            </span>
            {canManage && <span className={cn('inline-flex shrink-0 items-center gap-0.5 rounded-full px-2.5 py-1 text-[11px] font-bold text-white', it.tone === 'amber' ? 'bg-amber-500' : 'bg-brand-600')}>{it.cta}<ChevronRight size={12} aria-hidden /></span>}
          </Link>
        </li>
      ))}
      {!canManage && <li className="px-1 text-[11px] text-slate-400">Handled by your organisation admins</li>}
    </ul>
  );
}

/** Loading stand-in shaped like a module: bar, header, two figures and a footnote. */
function ModuleSkeleton({ bar }: { bar: string }) {
  return (
    <section className="relative p-4 sm:p-5" aria-label="Loading" data-bar={bar}>
      <div className="flex items-center gap-2.5">
        <span className="h-8 w-8 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
        <span className="h-3 w-24 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
        <span className="ml-auto h-3 w-12 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        {[0, 1].map((i) => (
          <span key={i} className="space-y-1.5">
            <span className="block h-7 w-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
            <span className="block h-2.5 w-16 animate-pulse rounded bg-slate-50 dark:bg-slate-800/60" />
          </span>
        ))}
        <span className="col-span-2 mt-1 border-t border-slate-100 pt-2.5 dark:border-slate-800"><span className="block h-2.5 w-36 animate-pulse rounded bg-slate-50 dark:bg-slate-800/60" /></span>
      </div>
    </section>
  );
}

function Stat({ value, label, tone }: { value: number | null; label: string; tone?: 'warn' }) {
  return (
    <div className="min-w-0">
      {value === null
        ? <div className="h-[30px] w-12 animate-pulse rounded-md bg-slate-100 dark:bg-slate-800" aria-label="Loading" />
        : <div className={cn('text-3xl font-black leading-none tabular-nums text-slate-900 dark:text-slate-100', tone === 'warn' && 'text-amber-600 dark:text-amber-400')}>{value}</div>}
      <div className="mt-1 truncate text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</div>
    </div>
  );
}

function ModuleFoot({ children }: { children: React.ReactNode }) {
  return <div className="col-span-2 mt-1 border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">{children}</div>;
}

function Trend({ trend, yoy }: { trend: Dash['trend']; yoy: number | null }) {
  const peak = Math.max(1, ...trend.map((t) => t.participants));
  const latest = trend[trend.length - 1];
  return (
    <div>
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="text-3xl font-black leading-none tabular-nums text-slate-900 dark:text-slate-100">{latest.participants}</div>
          <div className="mt-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">in {latest.label}</div>
        </div>
        {/* No fabricated comparison: the first season has no predecessor. */}
        {yoy != null && (
          <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-black',
            yoy >= 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300')}>
            {yoy >= 0 ? <TrendingUp size={12} aria-hidden /> : <TrendingDown size={12} aria-hidden />}{Math.abs(yoy)}% on last season
          </span>
        )}
      </div>
      {/* Bars stay slim, so one season reads as a bar, not a slab. */}
      <div className="mt-4 flex h-28 items-end justify-center gap-3 border-b border-slate-100 dark:border-slate-800">
        {trend.map((t, i) => (
          <div key={t.season} className="flex h-full max-w-[3.25rem] flex-1 flex-col items-center justify-end" title={`${t.label}: ${t.participants}`}>
            <span className="mb-1 text-[10px] font-bold tabular-nums text-slate-500">{t.participants}</span>
            <span className={cn('w-full rounded-t-lg', i === trend.length - 1 ? 'bg-gradient-to-t from-brand-700 to-brand-500' : 'bg-brand-100 dark:bg-brand-500/25')}
              style={{ height: `${Math.max(4, Math.round((t.participants / peak) * 80))}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-center gap-3">
        {trend.map((t) => <span key={t.season} className="max-w-[3.25rem] flex-1 truncate text-center text-[10px] font-semibold text-slate-400">{t.label}</span>)}
      </div>
    </div>
  );
}

function Quiet({ icon: Icon, text }: { icon: typeof Users; text: string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-6 text-sm text-slate-500 sm:px-5 dark:text-slate-400">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800" aria-hidden><Icon size={16} /></span>
      {text}
    </div>
  );
}

function RowsSkeleton({ n = 3 }: { n?: number }) {
  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3 sm:px-5">
          <span className="h-11 w-11 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
          <span className="flex-1 space-y-1.5"><span className="block h-3 w-1/2 animate-pulse rounded bg-slate-100 dark:bg-slate-800" /><span className="block h-2.5 w-1/3 animate-pulse rounded bg-slate-50 dark:bg-slate-800/60" /></span>
        </div>
      ))}
    </div>
  );
}
