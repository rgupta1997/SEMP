import { Link, Navigate, Outlet, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { OverviewSkeleton, PageSkeleton, ParticipantsSkeleton, SettingsSkeleton, SetupSkeleton, TeamSkeleton } from '../../features/schedule/ScheduleParts';
import { api } from '../../lib/api';
import { archiveDaysLeft, archivePurgeDate, citiesShort, isStatusRollback, type ChampionshipStatus } from '@semp/shared';
import { FORWARD_COPY, statusChangeCopy } from '../../lib/eventStatus';
import { useApi, useApiMutation, fmtDate, fmtDateRange } from '../../lib/hooks';
import { usePageTitle } from '../../lib/pageTitle';
import { usePermissions } from '../../lib/permissions';
import { useWorkspace } from '../../lib/useWorkspace';
import { mayOpenSegment, parseEventSegment } from '../../lib/championship-nav';
import { BackButton, Button, EmptyState, Spinner, StatusBadge, toast, confirmDialog } from '../../components/ui';
import { useEventPlan } from '../../lib/eventPlan';
import { useEventSections } from '../../lib/eventSections';

export interface EventDetail {
  id: string; name: string; slug: string; status: string;
  venue?: string; description?: string; start_date: string; end_date: string;
  /** Every host city, in order; `venue` is the same list joined. */
  host_cities?: string[];
  visibility?: string; // 'public' (default) | 'private'
  host_organization_id?: string | null;
  /** Set while archived: the event is read-only until retrieved. */
  archived_at?: string | null;
  /** Sections a super admin has hidden for now (HIDEABLE_EVENT_SECTIONS). */
  hidden_sections?: string[];
  /** Archived by its organisation's archive: no clock, and it returns with the organisation. */
  archived_with_org?: boolean;
  /**
   * What competes here, resolved by the server.
   *
   * `entrant_label` is the host organisation's OWN noun, SINGULAR - "Campus", "Office",
   * "Department" (`entrant_label_plural` for headings and counts, "Campuses") - so a
   * screen never has to work out whether to say organisation
   * or campus. It exists precisely because getting that wrong is invisible: a
   * summary card reading "Organizations: 12" above twelve campuses of one
   * institution is wrong in a way nobody reports as a bug.
   */
  entry?: {
    level: 'organization' | 'campus' | 'department';
    intra: boolean;
    entrant_label: string;
    /** Plural of the same noun. Both are resolved server-side - see IntraEntrantsPanel. */
    entrant_label_plural: string;
    scope_unit: { id: string; name: string } | null;
  };
}
interface EventCtx {
  championship: EventDetail;
  eventId: string;
  /** Runs the WHOLE event - settings, approvals, venues. A sport organiser never does. */
  canManage: boolean;
  /** On the organising team at all, whether for every sport or some. */
  organises: boolean;
  /** May act on this catalogue sport: an overall organiser, or its sport organiser. */
  canManageSport: (sportId: string | null | undefined) => boolean;
  /** Whether this person may open a section; the same rule the guard below enforces. */
  mayOpen: (segment: string) => boolean;
  /** Where Back goes - the overview draws its own header from these. */
  back: { label: string; go: () => void };
  /** "City · dates", and the full list for a hover. */
  whereWhen: string; allWhere: string;
  /** Set any status, forwards or back (confirmed first); null when this person may not, or it is archived. */
  changeStatus: ((to: string) => void) | null;
  /** The next go-live step ("Open registration"), when this person may take it. */
  lifecycle: { label: string; pending: boolean; advance: () => void } | null;
}
export const useEvent = () => useOutletContext<EventCtx>();

// The legal "next" status + button label for the go-live flow.
/** Event pages that open on their own hero, without the back / status / lifecycle row. */
const BARE_SEGMENTS = new Set(['schedule', 'results', 'standings', 'participants', 'organisers', 'setup', 'communications', 'certificates', 'awards', 'settings', 'stats']);

// Each step says, before it happens, what it changes for everyone involved.
const NEXT_STATUS: Record<string, { to: string; label: string; confirm: string } | null> = {
  draft: { to: 'registration_open', label: 'Open registration', confirm: FORWARD_COPY.registration_open },
  registration_open: { to: 'ongoing', label: 'Start championship', confirm: FORWARD_COPY.ongoing },
  ongoing: { to: 'completed', label: 'Mark completed', confirm: FORWARD_COPY.completed },
  completed: null,
};

export function EventLayout() {
  const { eventId } = useParams();
  const { pathname, state, key: locationKey } = useLocation();
  const navigate = useNavigate();
  const { canManageChampionship, organiserScope, canManageSport } = usePermissions();
  const canManage = canManageChampionship(eventId);
  const organises = !!organiserScope(eventId);
  const manageSport = (sportId: string | null | undefined) => canManageSport(eventId, sportId);
  const ws = useWorkspace();
  const roleCodes = ws.contexts.find((c) => c.id === eventId)?.roleCodes ?? [];
  const { data: championship, isLoading, error } = useApi<EventDetail>(`/championships/${eventId}`);
  const sections = useEventSections(eventId);
  const statusMut = useApiMutation(
    (status: string) => api('PATCH', `/championships/${eventId}/status`, { status }),
    // `/championships/mine` matters as much as the other two: it is what the SIDEBAR
    // builds its nav from, and the nav for a draft is two items where a live event's
    // is eleven. Leaving it stale meant an organiser who pressed "Start championship"
    // watched the badge flip to Ongoing while Schedule, Results, Standings and the
    // rest stayed missing until they reloaded the page by hand.
    [`/championships/${eventId}`, '/championships', '/championships/mine'],
  );
  const retrieve = useApiMutation(
    () => api('POST', `/championships/${eventId}/retrieve`),
    [`/championships/${eventId}`, `/championships/${eventId}/removal`, '/championships', '/championships/mine'],
  );

  // Overview keeps the event's name as its own big heading; every other page of the
  // event puts it in the top bar instead and opens on one compact line.
  const isOverview = new RegExp(`^/championships/${eventId}/?$`).test(pathname);
  usePageTitle(isOverview ? null : championship?.name ?? null);

  // A private event you are not in, an archived event you do not host, or one that
  // is gone all answer 404 - said plainly rather than spinning forever.
  if (!isLoading && !championship && error) {
    return (
      <EmptyState
        icon="🔍"
        title="Event not available"
        description="This event doesn't exist, or you no longer have access to it."
        action={<Button variant="outline" onClick={() => ws.leaveTo('/championships')}>Back to my events</Button>}
      />
    );
  }
  if (isLoading || !championship) {
    // Schedule and Results show their own layout shimmering rather than a lone spinner.
    const seg = parseEventSegment(pathname, eventId!);
    if (seg === 'schedule' || seg === 'results' || seg === 'standings') return <PageSkeleton kind={seg} />;
    if (seg === 'participants') return <ParticipantsSkeleton />;
    if (seg === 'organisers') return <TeamSkeleton />;
    if (seg === 'setup') return <SetupSkeleton />;
    if (seg === 'settings') return <SettingsSkeleton />;
    if (seg === '') return <OverviewSkeleton />;
    return <Spinner />;
  }

  // A section reachable by URL that the sidebar does not offer is an access bug
  // waiting to happen, so both are answered from the same list. The server still
  // guards every write; this only stops somebody landing on a page built for a
  // role they do not hold.
  //
  // Only a SECTION is ever refused. The overview is the redirect target, so
  // refusing it would bounce somebody to the page that refused them and render
  // nothing at all - a guard must never send anyone somewhere it would itself
  // turn away.
  const mayOpen = (seg: string) => (canManage || mayOpenSegment(roleCodes, seg)) && sections.visible(seg);
  const segment = parseEventSegment(pathname, eventId!);
  if (segment && !canManage && !mayOpenSegment(roleCodes, segment)) {
    return <Navigate to={`/championships/${eventId}`} replace />;
  }
  // A section a super admin has hidden for now: said plainly, not a blank page or a bounce.
  if (segment && !sections.visible(segment)) {
    return (
      <EmptyState icon="🙈" title="This section is hidden for now"
        description="The organisers have hidden it for the moment. It will be back here when they bring it back."
        action={<Link to={`/championships/${eventId}`} className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">Go to the event overview</Link>} />
    );
  }

  // These open straight on their content: back, status and the lifecycle button stay on the other event pages.
  const bareHeader = !!segment && BARE_SEGMENTS.has(segment);

  // An archived event is read-only; no lifecycle step is offered until it is retrieved.
  const archivedAt = championship.archived_at ?? null;
  const next = archivedAt ? null : NEXT_STATUS[championship.status];

  // Back goes where they came from - workspace and all. Entering an event moves
  // the whole workspace, so leaving it has to move the workspace back, otherwise
  // somebody who opened an event from their institution lands on My Events with
  // the event's own sidebar still showing.
  //
  // The fallback is My Events, which is where an event opened from a notification
  // or a pasted URL sensibly ends.
  const from = (state as { from?: string } | null)?.from ?? '/championships';
  const fromCtx = ws.contexts.find((c) => c.id === (/^\/organizations\/([0-9a-fA-F-]{36})/.exec(from)?.[1] ?? ''));
  // Viewed from Discover without entering the event: Back is simply the previous page, workspace untouched.
  const visitor = !ws.contexts.some((c) => c.id === eventId);
  const canGoBack = locationKey !== 'default';
  const backLabel = visitor && canGoBack ? 'Back' : fromCtx ? fromCtx.name : 'All events';
  const goBack = () => (visitor && canGoBack ? navigate(-1) : ws.leaveTo(from));

  // Where: the first three host cities and "+N more" - an event can have twenty, and the
  // whole list would push the dates off the line. Hover shows them all.
  const cities = championship.host_cities ?? [];
  const where = cities.length
    ? `${citiesShort(cities, 3)}${cities.length > 3 ? ' more' : ''}`
    : championship.venue || 'Venue TBD';
  const whereWhen = `${where} · ${fmtDateRange(championship.start_date, championship.end_date)}`;
  const allWhere = `${cities.length ? cities.join(', ') : championship.venue || 'Venue TBD'} · ${fmtDateRange(championship.start_date, championship.end_date)}`;

  return (
    <div>
      {/* COMPACT ON A PHONE.
          This spent about 500px before any content: a full-width Back button, a
          24px two-line title, a venue-and-dates line, and a full-size lifecycle
          button on its own row. On a 390px screen that is most of the fold, on
          every page of the event, before you see a single fixture.

          The pieces are the same; the arrangement is not. Back becomes an inline
          link on the title's own row, the title scales, and the lifecycle action
          moves beside it - it is the one thing here somebody might act on, and it
          keeps its label because "Mark completed" is not a glyph anybody would
          guess. Venue and dates stay: they are what tells you which event this is
          when two have similar names. */}
      {/* Overview: the event's name as a big heading, as it always was. */}
      {/* The overview and the redesigned pages open on their own hero. */}
      {/* Bare pages rely on the event's sidebar to get around; a visitor has none, so give them a way back. */}
      {bareHeader && visitor && (
        <div className="mb-3" data-qa="event-visitor-back">
          <BackButton className="!mb-0" onClick={() => (canGoBack ? navigate(-1) : navigate(`/championships/${eventId}`))}>
            {canGoBack ? 'Back' : 'Event overview'}
          </BackButton>
        </div>
      )}
      {isOverview || bareHeader ? null : (
      // Every other page: the NAME is in the top bar (usePageTitle), and what stays is
      // one line - back, status, where and when, and the lifecycle action.
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <BackButton className="!mb-0" onClick={goBack}>{backLabel}</BackButton>
        {/* Phone: its own full-width row under back + action, so the badge and the
            date line sit side by side instead of being squeezed into a stack. */}
        <div className="order-last flex min-w-0 basis-full items-center gap-x-2.5 gap-y-1 sm:order-none sm:flex-1 sm:basis-auto">
          <StatusBadge status={championship.status} />
          <p className="t-meta min-w-0 truncate" title={allWhere}>{whereWhen}</p>
        </div>
        {canManage && next && (
          <Button
            size="sm"
            className="ml-auto shrink-0"
            onClick={() => statusMut.mutate(next.to, { onSuccess: () => toast.success('Championship status updated'), onError: (e: any) => toast.error(e.message) })}
            disabled={statusMut.isPending}
          >
            {statusMut.isPending ? 'Updating…' : next.label}
          </Button>
        )}
      </div>
      )}

      {archivedAt && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
          <p className="text-amber-900 dark:text-amber-200">
            <span className="font-semibold">This championship is archived.</span>{' '}
            {championship.archived_with_org
              ? 'It was archived with its organisation. Everything here is read-only, and it comes back when the organisation is retrieved.'
              : <>Everything here is read-only, and it will be permanently deleted on {fmtDate(archivePurgeDate(archivedAt))}{' '}
                ({archiveDaysLeft(archivedAt)} days left) unless it is retrieved.</>}
          </p>
          {canManage && !championship.archived_with_org && (
            <Button size="sm" disabled={retrieve.isPending} onClick={() => retrieve.mutate(undefined, {
              onSuccess: () => toast.success('Championship retrieved'),
              onError: (e: any) => toast.error(e.message),
            })}>
              {retrieve.isPending ? 'Retrieving…' : 'Retrieve'}
            </Button>
          )}
        </div>
      )}

      {!archivedAt && canManage && <EventPlanBanner eventId={eventId!} />}

      <Outlet context={{
        championship, eventId: eventId!, canManage, organises, canManageSport: manageSport, mayOpen,
        back: { label: backLabel, go: goBack },
        whereWhen, allWhere,
        changeStatus: canManage && !archivedAt ? async (to: string) => {
          const from = championship.status as ChampionshipStatus;
          const copy = statusChangeCopy(from, to, isStatusRollback(from, to as ChampionshipStatus));
          const ok = await confirmDialog({ title: copy.title, message: copy.message, confirmLabel: copy.confirmLabel });
          if (ok) statusMut.mutate(to, { onSuccess: () => toast.success('Championship status updated'), onError: (e: any) => toast.error(e.message) });
        } : null,
        lifecycle: canManage && next ? {
          label: next.label,
          pending: statusMut.isPending,
          // A status change is a big step for everyone involved, so it is always confirmed.
          advance: async () => {
            const ok = await confirmDialog({ title: `${next.label}?`, message: next.confirm, confirmLabel: next.label });
            if (ok) statusMut.mutate(next.to, { onSuccess: () => toast.success('Championship status updated'), onError: (e: any) => toast.error(e.message) });
          },
        } : null,
      } satisfies EventCtx} />
    </div>
  );
}

/**
 * The event's plan, when it needs saying: the host organisation's plan dropped
 * below what this event was booked on (grace running), or grace ran out and the
 * event is read-only. Silent otherwise.
 */
function EventPlanBanner({ eventId }: { eventId: string }) {
  const { plan } = useEventPlan(eventId);
  if (!plan || (!plan.inGrace && !plan.locked)) return null;
  const until = plan.graceUntil ? fmtDate(plan.graceUntil) : null;
  return (
    <div className={`mb-4 rounded-xl border px-4 py-3 text-sm ${plan.locked
      ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
      : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'}`}>
      {plan.locked
        ? <><span className="font-semibold">This event is read-only.</span> The plan it runs on has ended. Renew the organisation’s subscription to continue - nothing has been deleted.</>
        : <><span className="font-semibold">Your organisation’s plan has changed.</span> This event keeps running as it is{until ? <> until <b>{until}</b></> : ''}. Renew the subscription before then, or the event becomes read-only.</>}
    </div>
  );
}
