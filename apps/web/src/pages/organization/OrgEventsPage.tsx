import { useMemo } from 'react';
import { Archive, CalendarClock, CheckCircle2, ChevronRight, Clock, Compass, Flag, LayoutGrid, Mail, MapPin, Plus, Radio, Shield, Trophy, Users } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { archiveDaysLeft } from '@semp/shared';
import { api } from '../../lib/api';
import { useApi, useApiMutation, useTableControls, fmtDate, fmtDateRange } from '../../lib/hooks';
import { usePermissions } from '../../lib/permissions';
import { useWorkspace } from '../../lib/useWorkspace';
import { eventStatusLook } from '../../lib/eventStatus';
import { usePageTitle } from '../../lib/pageTitle';
import { InvitationsInbox } from '../../components/InvitationsInbox';
import { EmptyState, PillPagination, SearchInput, cn, toast } from '../../components/ui';
import { ORG_CARD, ORG_HERO_GHOST, ORG_HERO_PRIMARY, OrgHero, OrgHeroStat } from '../../features/organization/OrgParts';

// Organisation > Events (F-068).
//
// One list covering every event this organisation is associated with, with the
// relationship shown per card. Tabs rather than pages: an event can be both hosted
// and entered, and an organiser asking "what are we in?" sees one system.

interface Row {
  id: string; name: string; slug: string; status: string;
  start_date: string; end_date: string; venue: string | null;
  relationship: string;
  our_teams: number;
  participant_count: number;
  applied_at: string | null;
  /** Set on events this organisation hosts and has archived. */
  archived_at: string | null;
  archived_with_org?: boolean;
  purge_on: string | null;
}

/** Each relationship's label, icon and pill tint. */
const REL: Record<string, { label: string; icon: typeof Flag; cls: string }> = {
  hosting: { label: 'Hosting', icon: Flag, cls: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30' },
  participating: { label: 'Participating', icon: Users, cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30' },
  pending: { label: 'Awaiting approval', icon: Clock, cls: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30' },
  rejected: { label: 'Rejected', icon: Clock, cls: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30' },
  withdrawn: { label: 'Withdrawn', icon: Clock, cls: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700' },
};
const relOf = (r: string) => REL[r] ?? REL.withdrawn;

// Invitations sit here: an invitation is an event relationship not yet accepted, so
// it belongs beside the ones that have been. It is also the only way in.
const TABS = [
  { key: 'all', label: 'All', icon: LayoutGrid },
  { key: 'hosting', label: 'Hosting', icon: Flag },
  { key: 'participating', label: 'Participating', icon: Users },
  { key: 'pending', label: 'Awaiting', icon: Clock },
  { key: 'invitations', label: 'Invitations', icon: Mail },
  { key: 'archived', label: 'Archived', icon: Archive },
] as const;

/** When an event sits relative to today: the list is grouped this way. */
const PHASES = [
  { key: 'now', title: 'Happening now' },
  { key: 'next', title: 'Coming up' },
  { key: 'done', title: 'Finished' },
] as const;
/** The When filter beside the search; same buckets as the sections. */
const PHASE_FILTERS = [
  { key: 'all', label: 'All events', hint: 'Every event in this view', Icon: LayoutGrid,
    on: 'border-brand-300 bg-brand-50/60 shadow-sm dark:border-brand-500/40 dark:bg-brand-500/10', bar: 'bg-brand-600', icon: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200', iconOn: 'bg-brand-600 text-white', text: 'text-brand-800 dark:text-brand-200' },
  { key: 'now', label: 'Happening now', hint: 'Live on the field', Icon: Radio,
    on: 'border-rose-300 bg-rose-50/60 shadow-sm dark:border-rose-500/40 dark:bg-rose-500/10', bar: 'bg-rose-500', icon: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300', iconOn: 'bg-rose-500 text-white', text: 'text-rose-700 dark:text-rose-300' },
  { key: 'next', label: 'Coming up', hint: 'Open or not started yet', Icon: CalendarClock,
    on: 'border-sky-300 bg-sky-50/60 shadow-sm dark:border-sky-500/40 dark:bg-sky-500/10', bar: 'bg-sky-500', icon: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300', iconOn: 'bg-sky-500 text-white', text: 'text-sky-700 dark:text-sky-300' },
  { key: 'done', label: 'Finished', hint: 'Results are in', Icon: CheckCircle2,
    on: 'border-emerald-300 bg-emerald-50/60 shadow-sm dark:border-emerald-500/40 dark:bg-emerald-500/10', bar: 'bg-emerald-500', icon: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300', iconOn: 'bg-emerald-500 text-white', text: 'text-emerald-700 dark:text-emerald-300' },
] as const;
const phaseOf = (r: Row) => (r.status === 'ongoing' ? 'now' : r.status === 'completed' ? 'done' : 'next');

export function OrgEventsPage() {
  const { orgId = '' } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const ws = useWorkspace();
  usePageTitle('Events');
  const { data, isLoading } = useApi<{ rows: Row[] }>(`/organizations/${orgId}/events`);
  // In the URL so a link elsewhere (the dashboard queue) can land on a tab directly.
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'all';
  const phase = params.get('when') ?? 'all';
  // Changing tab keeps the When filter; it's a separate question.
  const setTab = (t: string) => setParams((p) => { const n = new URLSearchParams(p); if (t === 'all') n.delete('tab'); else n.set('tab', t); return n; });
  const setPhase = (v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v === 'all') n.delete('when'); else n.set('when', v); return n; });

  // Only owners and admins can act on an invitation, so only they see the tab.
  const canManage = usePermissions().canManageOrg(orgId);
  const { data: allInvites = [] } = useApi<any[]>(canManage ? '/me/invitations' : null);
  const invites = allInvites.filter((i) => i.organization_id === orgId);
  const orgArchived = !!ws.contexts.find((c) => c.id === orgId)?.archived;
  const canCreate = canManage && ws.granted.has('create_event') && !orgArchived;

  // Archived events live only in their own tab; retrieving one returns it to the rest.
  const allRows = data?.rows ?? [];
  const rows = allRows.filter((r) => !r.archived_at);
  const archived = allRows.filter((r) => !!r.archived_at);
  const counts = useMemo(() => ({
    all: rows.length,
    hosting: rows.filter((r) => r.relationship === 'hosting').length,
    participating: rows.filter((r) => r.relationship === 'participating').length,
    pending: rows.filter((r) => r.relationship === 'pending').length,
    invitations: invites.length,
    archived: archived.length,
  }), [rows, archived.length, invites.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = rows.filter((r) => r.status === 'ongoing').length;
  const ourTeams = rows.reduce((n, r) => n + (r.our_teams ?? 0), 0);

  const filtered = useMemo(
    () => (tab === 'archived' ? archived : rows.filter((r) => tab === 'all' || r.relationship === tab)),
    [allRows, tab], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const retrieve = useApiMutation(
    (id: string) => api('POST', `/championships/${id}/retrieve`),
    [`/organizations/${orgId}/events`, '/championships/mine', '/championships'],
  );

  const phaseCounts = useMemo(() => ({
    all: filtered.length,
    now: filtered.filter((r) => phaseOf(r) === 'now').length,
    next: filtered.filter((r) => phaseOf(r) === 'next').length,
    done: filtered.filter((r) => phaseOf(r) === 'done').length,
  }), [filtered]);
  const phased = useMemo(() => (tab === 'archived' || phase === 'all' ? filtered : filtered.filter((r) => phaseOf(r) === phase)), [filtered, phase, tab]);

  const tc = useTableControls(phased, {
    search: (r) => `${r.name} ${r.venue ?? ''} ${r.relationship}`,
    sorts: { start: (a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime() },
    initialSort: 'start',
    pageSize: 12,
  });

  // Opening an event moves the whole workspace into it, remembering this org for Back.
  const open = (r: Row) => ws.enter(r.id, `/championships/${r.id}`, pathname);
  // Events you personally organise: some predate the event recording a host organisation.
  const iOrganise = useMemo(() => new Set(ws.contexts
    .filter((c) => (c.kind === 'event' || c.kind === 'eventDraft') && c.roleCodes.includes('organiser'))
    .map((c) => c.id)), [ws.contexts]);
  // The four relationship views share the switch; Invitations and Archived are rarer, so they
  // sit with the actions (and only for those who can act on them).
  const mainTabs = TABS.filter((t) => t.key !== 'invitations' && t.key !== 'archived');
  const sideTabs = canManage ? TABS.filter((t) => t.key === 'invitations' || t.key === 'archived') : [];

  return (
    <div className="space-y-4 pb-16">
      <OrgHero icon={Trophy} eyebrow="Competition" title="Events"
        subtitle="Everything this organisation is entered in, hosting, or waiting on."
        stats={(
          <>
            <OrgHeroStat icon={Flag} tone="glass" value={isLoading ? null : counts.hosting} label="Hosting" />
            <OrgHeroStat icon={Users} tone="green" value={isLoading ? null : counts.participating} label="Participating" />
            <OrgHeroStat icon={Radio} tone={live > 0 ? 'amber' : 'glass'} value={isLoading ? null : live} label="Live now" />
            <OrgHeroStat icon={Shield} tone="sky" value={isLoading ? null : ourTeams} label="Our teams in" />
          </>
        )}>
        <div className="mt-4 grid max-w-full grid-cols-2 gap-1.5 rounded-2xl bg-white/10 p-1 ring-1 ring-white/15 backdrop-blur-sm sm:inline-flex sm:w-fit" role="tablist" aria-label="Which events">
          {mainTabs.map((t) => {
            const on = tab === t.key;
            const n = counts[t.key as keyof typeof counts];
            const warn = t.key === 'pending' && n > 0;
            return (
              <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)}
                className={cn('inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[12px] font-bold transition sm:px-3 sm:text-[13px]',
                  on ? 'bg-white text-brand-900 shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white')}>
                <t.icon size={14} className="shrink-0" aria-hidden /><span className="min-w-0 truncate">{t.label}</span>
                <span className={cn('shrink-0 rounded-full px-1.5 text-[11px] font-black tabular-nums',
                  on ? 'bg-brand-100 text-brand-800' : warn ? 'bg-amber-400 text-amber-950' : 'bg-white/15 text-white')}>{n}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex gap-2 max-sm:[&>*]:flex-1 max-sm:[&>*]:justify-center">
          {canCreate && <button type="button" className={ORG_HERO_PRIMARY} onClick={() => navigate('/championships/new')}><Plus size={15} strokeWidth={2.75} aria-hidden />Create event</button>}
          <Link to="/discover" className={ORG_HERO_GHOST}><Compass size={14} aria-hidden />Browse events</Link>
        </div>
        {sideTabs.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {sideTabs.map((t) => {
              const on = tab === t.key;
              const n = counts[t.key as keyof typeof counts];
              return (
                <button key={t.key} type="button" aria-pressed={on} onClick={() => setTab(on ? 'all' : t.key)}
                  className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition',
                    on ? 'bg-white text-brand-900 shadow-sm' : 'bg-white/[0.06] text-white/75 ring-1 ring-white/10 hover:bg-white/15 hover:text-white')}>
                  <t.icon size={13} aria-hidden />{t.label}
                  <span className={cn('rounded-full px-1.5 text-[10px] font-black tabular-nums',
                    on ? 'bg-brand-100 text-brand-800' : t.key === 'invitations' && n > 0 ? 'bg-amber-400 text-amber-950' : 'bg-white/15 text-white')}>{n}</span>
                </button>
              );
            })}
          </div>
        )}
      </OrgHero>

      {isLoading ? <EventsSkeleton /> : tab === 'invitations' ? (
        invites.length === 0 ? (
          <section className={ORG_CARD}><EmptyState icon={<Mail size={24} />} title="No pending invitations" description="When an event invites this organisation, it shows up here to accept or decline." /></section>
        ) : <InvitationsInbox organizationId={orgId} />
      ) : tab === 'archived' && archived.length === 0 ? (
        <section className={ORG_CARD}><EmptyState icon={<Archive size={24} />} title="Nothing archived" description="Events you archive from their Settings show up here for 90 days, so you can retrieve them before they are deleted." /></section>
      ) : allRows.length === 0 ? (
        <section className={ORG_CARD}>
          <EmptyState icon={<Trophy size={24} />} title="Not entered in anything yet" description="Apply from Discover and approved entries appear here, with the teams you have entered."
            action={<Link to="/discover">Browse events</Link>} />
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-64 sm:max-w-md"><SearchInput pill value={tc.query} onChange={tc.setQuery} placeholder="Search events or venues..." className="w-full" /></div>
          </div>
          {tab !== 'archived' && (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" role="group" aria-label="When">
              {PHASE_FILTERS.map((ph) => {
                const on = phase === ph.key;
                const n = phaseCounts[ph.key];
                return (
                  <button key={ph.key} type="button" aria-pressed={on} onClick={() => setPhase(ph.key)}
                    className={cn('group relative flex items-center gap-3 overflow-hidden rounded-2xl border bg-white p-3 text-left transition dark:bg-slate-900',
                      on ? ph.on : 'border-slate-200 hover:border-slate-300 hover:shadow-sm dark:border-slate-800 dark:hover:border-slate-700')}>
                    <span className={cn('absolute inset-x-0 top-0 h-1 transition', on ? ph.bar : 'bg-transparent')} aria-hidden />
                    <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl transition', on ? ph.iconOn : ph.icon)} aria-hidden>
                      <ph.Icon size={18} className={cn(ph.key === 'now' && n > 0 && 'animate-pulse')} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="text-xl font-black leading-none tabular-nums text-slate-900 dark:text-slate-100">{n}</span>
                        <span className={cn('truncate text-[13px] font-bold', on ? ph.text : 'text-slate-700 dark:text-slate-200')}>{ph.label}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-slate-400">{ph.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {tc.total === 0 ? (
            <section className={ORG_CARD}><EmptyState icon={<Trophy size={24} />} title="Nothing here" description="Try another tab or search." /></section>
          ) : (
            <>
              {/* Grouped by when, not by date order alone: "what's on now" is the first question. */}
              <div className="space-y-5">
                {(tab === 'archived' ? [{ key: 'archived', title: 'Archived', rows: tc.view }] : PHASES.map((ph) => ({ key: ph.key, title: ph.title, rows: tc.view.filter((r) => phaseOf(r) === ph.key) })))
                  .filter((g) => g.rows.length > 0)
                  .map((g) => (
                    <section key={g.key} aria-label={g.title}>
                      <div className="mb-2.5 flex items-center gap-2.5">
                        {g.key === 'now' && <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" aria-hidden />}
                        <span className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">{g.title}</span>
                        <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden />
                        <span className="text-[11px] font-bold tabular-nums text-slate-400">{g.rows.length}</span>
                      </div>
                      <ul className="grid gap-3 lg:grid-cols-2">
                        {g.rows.map((r) => (
                          <EventCard key={r.id} row={r} organiser={iOrganise.has(r.id)} onOpen={() => open(r)} retrieving={retrieve.isPending}
                            onRetrieve={() => retrieve.mutate(r.id, { onSuccess: () => toast.success(`${r.name} retrieved`), onError: (e: any) => toast.error(e.message) })} />
                        ))}
                      </ul>
                    </section>
                  ))}
              </div>
              <PillPagination page={tc.page} pageCount={tc.pageCount} total={tc.total} pageSize={tc.pageSize} onPage={tc.setPage} noun="event" />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** One event: date tile, name and place, relationship and status, then our share of it. */
function EventCard({ row: r, organiser, onOpen, onRetrieve, retrieving }: { row: Row; organiser: boolean; onOpen: () => void; onRetrieve: () => void; retrieving: boolean }) {
  const d = new Date(r.start_date);
  const rel = relOf(r.relationship);
  const look = eventStatusLook(r.status);
  const live = r.status === 'ongoing';
  return (
    <li className={cn(ORG_CARD, 'group flex flex-col transition hover:-translate-y-0.5 hover:shadow-md', live && 'ring-1 ring-rose-200 dark:ring-rose-500/30')}>
      <Link to={`/championships/${r.id}`} onClick={(e) => { e.preventDefault(); onOpen(); }} className="flex flex-1 items-start gap-3.5 p-4">
        <span className="w-14 shrink-0 overflow-hidden rounded-xl text-center ring-1 ring-brand-100 dark:ring-brand-500/30" aria-hidden>
          <span className={cn('block py-0.5 text-[10px] font-black uppercase tracking-wider text-white', live ? 'bg-rose-500' : 'bg-brand-700')}>{d.toLocaleString('en-GB', { month: 'short' })}</span>
          <span className="block bg-white py-1.5 text-xl font-black leading-none tabular-nums text-slate-900 dark:bg-slate-900 dark:text-slate-100">{d.getDate()}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-black text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300" title={r.name}>{r.name}</span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
            <MapPin size={12} className="shrink-0" aria-hidden /><span className="truncate">{r.venue || 'Venue TBD'}</span>
          </span>
          <span className="mt-0.5 block text-xs tabular-nums text-slate-500 dark:text-slate-400">{fmtDateRange(r.start_date, r.end_date)}</span>
          <span className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', rel.cls)}><rel.icon size={11} aria-hidden />{rel.label}</span>
            {/* Hosting wins the row on the server; say when we're also in it. */}
            {r.relationship === 'hosting' && r.our_teams > 0 && <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', REL.participating.cls)}><Users size={11} aria-hidden />Competing</span>}
            {r.relationship !== 'hosting' && organiser && <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', REL.hosting.cls)}><Flag size={11} aria-hidden />You organise</span>}
            {!r.archived_at && (
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-black shadow-sm', look.solid)}>
                {live && <span className={cn('h-1.5 w-1.5 animate-pulse rounded-full', look.dot)} aria-hidden />}{look.label}
              </span>
            )}
          </span>
        </span>
        <ChevronRight size={16} className="mt-1 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
      </Link>
      {r.archived_at ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <Archive size={13} className="shrink-0" aria-hidden />
          {r.archived_with_org
            ? <span className="font-semibold">Archived with the organisation</span>
            : <>
              <span className="min-w-0 flex-1 font-semibold">Deleted {fmtDate(r.purge_on)} · {archiveDaysLeft(r.archived_at)} days left</span>
              <button type="button" disabled={retrieving} onClick={onRetrieve}
                className="rounded-full bg-amber-500 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-amber-600 disabled:opacity-50">Retrieve</button>
            </>}
        </div>
      ) : (
        <div className="flex items-center gap-4 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-400">
          {/* How much of US is in this, ahead of the field size. */}
          <span className="inline-flex items-center gap-1"><Shield size={12} className="text-brand-600 dark:text-brand-300" aria-hidden /><b className="tabular-nums text-slate-800 dark:text-slate-100">{r.our_teams}</b> our {r.our_teams === 1 ? 'team' : 'teams'}</span>
          <span className="inline-flex items-center gap-1"><Users size={12} aria-hidden /><b className="tabular-nums text-slate-800 dark:text-slate-100">{r.participant_count}</b> {r.participant_count === 1 ? 'organisation' : 'organisations'}</span>
        </div>
      )}
    </li>
  );
}

function EventsSkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="space-y-4" aria-label="Loading events">
      <span className="block h-9 max-w-md animate-pulse rounded-full bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />
      <div className="grid gap-3 lg:grid-cols-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={ORG_CARD}>
            <div className="flex gap-3.5 p-4">
              <span className="h-[60px] w-14 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
              <span className="flex-1 space-y-2"><span className={cn('block h-4 w-2/3', bar)} /><span className={cn('block h-3 w-1/3', bar)} /><span className={cn('block h-3 w-2/5', bar)} /><span className={cn('block h-5 w-40 rounded-full', bar)} /></span>
            </div>
            <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/30"><span className={cn('block h-3 w-1/2', bar)} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
