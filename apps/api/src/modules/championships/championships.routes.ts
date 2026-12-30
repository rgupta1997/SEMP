import { Router } from 'express';
import { applyTemplateSchema, bulkAssignOfficialsSchema, type ChampionshipStatus, citiesLabel, createChampionshipSchema, hostCityLabels, normaliseCities, uniqueHostCities, type HostCity, entrantLabel, entrantLabelPlural, type EntryLevel, isIntraLevel, isStatusRollback, SCORING_CLOSED_STATUSES, saveTemplateSchema, unitLabels, updateChampionshipSchema, updateChampionshipStatusSchema } from '@semp/shared';
import type { Db, Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { makeGuards } from '../../http/middleware/permissions.js';
import { can } from '../../http/middleware/can.js';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import { reconcileCityVenues } from '../venues/host-cities.service.js';
import { resolveGeoCities } from '../geo/geo.service.js';
import { assertChampionshipTransition } from './domain/championship-lifecycle.js';
import { notifyStatusChanged, notifyChampionshipPublished } from './championships.notifications.js';
import { recomputeStandingsAtomic } from '../standings/standings.service.js';
import { signShareToken } from '../public/share-token.js';
import { listChampionshipFixtures } from './fixtures-list.js';
import { autoLockDueFixtures } from '../fixtures/lock.service.js';
import { managedChampionshipIds } from './manage-access.js';
import { checkEventAddress } from './address-check.js';
import { applyChampionshipTemplate } from './apply-template.js';
import { captureShape, saveTemplate } from './templates.service.js';
import { findUserByPhone } from '../iam/users.helpers.js';
import { ROLE_CODES, roleWhereByCode, HIDEABLE_EVENT_SECTIONS, cleanHiddenSections, isHideableSection } from '@semp/shared';
import { assertWithinOrgLimit } from '@semp/entitlements/server';
import { countActiveEvents } from '../billing/usage.js';
import { assertEventCapability, assertMayCreateEvent, eventPlanView } from '../billing/event-plan.js';
import { ARCHIVE_RETENTION_DAYS, archivePurgeDate } from '@semp/shared';
import { requireSuperAdmin } from '../../http/middleware/auth.js';
import { audit, AUDIT_ACTIONS } from '../iam/audit.service.js';
import { readHiddenSections, writeHiddenSections } from './hidden-sections.js';
import { hardDeleteChampionship, purgeDueArchivedChampionships, removalInfo } from './championship-archive.service.js';

// Prisma include that pulls just the sport names offered by a championship, plus a
// helper that flattens them to a distinct, sorted `sports: string[]` and drops the
// nested rows. Powers the sport filter on Discover / Championships.
const championshipSportsInclude = {
  tournaments: { select: { tournament_sports: { select: { sports: { select: { name: true } } } } } },
} as const;
function withSports(c: any) {
  const set = new Set<string>();
  for (const t of c.tournaments ?? []) for (const ts of t.tournament_sports ?? []) if (ts.sports?.name) set.add(ts.sports.name);
  const { tournaments, ...rest } = c;
  return { ...rest, sports: [...set].sort() };
}

// Mask a contact number for spectators: keep the last 3 digits, hide the rest.
function maskPhone(phone?: string | null): string | null {
  if (!phone) return phone ?? null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 3) return '•••';
  return '•'.repeat(digits.length - 3) + digits.slice(-3);
}

// Mask an email for spectators: keep the first 2 chars of the local part + domain.
function maskEmail(email?: string | null): string | null {
  if (!email) return email ?? null;
  const [local, domain] = email.split('@');
  if (!domain) return email;
  const shown = local.slice(0, 2);
  return `${shown}${'•'.repeat(Math.max(1, local.length - shown.length))}@${domain}`;
}

// Only two kinds of viewer may see real contact numbers for a championship:
//   1. the organiser / organising team (a user_championship_roles "Organiser" row), or
//   2. an owner of an organization enrolled in that championship.
// Everyone else - officials, players, org admins/members, and spectators - gets
// the phone masked.
async function isChampionshipInsider(prisma: Prisma, userId: string, championshipId: string): Promise<boolean> {
  const [organiser, enrolledOwner] = await Promise.all([
    prisma.user_championship_roles.findFirst({
      where: { user_id: userId, championship_id: championshipId, roles: { name: 'Organiser' } },
      select: { id: true },
    }),
    prisma.championship_organizations.findFirst({
      where: {
        championship_id: championshipId,
        organizations: { organization_members: { some: { user_id: userId, role: 'owner', status: 'active' } } },
      },
      select: { id: true },
    }),
  ]);
  return !!(organiser || enrolledOwner);
}

// Human-readable lifecycle notification copy per target status. Returned undefined
// for statuses we don't announce (e.g. back to draft).
function lifecycleMessage(status: ChampionshipStatus): { title: string; body: string } | undefined {
  switch (status) {
    case 'registration_open':
      return { title: 'Registration is open', body: 'This championship is now open for organization registration.' };
    case 'ongoing':
      return { title: 'The championship is now live', body: 'Matches are underway - good luck to all teams.' };
    case 'completed':
      return { title: 'The championship has concluded', body: 'Thanks for taking part. Final standings are available.' };
    default:
      return undefined;
  }
}

/** The host cities a create/update body names: the list, else the older single `venue`. */
function hostCitiesOf(body: Record<string, unknown>): string[] {
  if (Array.isArray(body.host_cities)) return normaliseCities(body.host_cities as string[]);
  return typeof body.venue === 'string' ? normaliseCities([body.venue]) : [];
}

/**
 * Picked host cities (`host_city_ids`) name themselves; typed ones (older clients) stay as
 * typed. Takes the ids off the body - they are not a championship column.
 */
async function hostCityPicks(db: Db, body: Record<string, unknown>): Promise<{ cities: string[]; places: HostCity[] }> {
  const raw = body.host_city_ids;
  delete body.host_city_ids;
  const places: HostCity[] = Array.isArray(raw)
    ? (await resolveGeoCities(db, raw as number[])).map((c) => ({ name: c.name, id: c.id, state: c.state }))
    : hostCitiesOf(body).map((name) => ({ name }));
  return { cities: hostCityLabels(uniqueHostCities(places)), places };
}

export function makeEventsRouter(prisma: Prisma): Router {
  const router = Router();
  const guards = makeGuards(prisma);
  // organiser of THIS championship (or super) - for mutations on /:id and its children.
  const ownChampionship = guards.championshipManager(async (req) => req.params.id);
  // The whole organising team, sport organisers included - reads, and the officials
  // pool (a sport organiser assigns officials to their sport's matches).
  const organisingTeam = guards.championshipViewer(async (req) => req.params.id);

  // Private championships are visible only to people already involved: any
  // championship role (organiser/official), active officiating, playing on an
  // entered team, or belonging to an org that is enrolled or invited. Everyone
  // else simply never sees them (Discover, Browse, or by direct id).
  const involvedChampionshipIds = async (userId: string): Promise<Set<string>> => {
    const [roleRows, officialRows, memberRows, orgRows] = await Promise.all([
      prisma.user_championship_roles.findMany({ where: { user_id: userId }, select: { championship_id: true } }),
      prisma.championship_officials.findMany({ where: { user_id: userId, is_active: true }, select: { championship_id: true } }),
      prisma.team_members.findMany({ where: { user_id: userId, is_active: true }, select: { teams: { select: { team_entries: { select: { championship_id: true } } } } } }),
      prisma.organization_members.findMany({ where: { user_id: userId, status: 'active' }, select: { organization_id: true } }),
    ]);
    const ids = new Set<string>();
    for (const r of roleRows) ids.add(r.championship_id);
    for (const o of officialRows) ids.add(o.championship_id);
    for (const m of memberRows) for (const e of m.teams?.team_entries ?? []) ids.add(e.championship_id);
    const orgIds = orgRows.map((o) => o.organization_id);
    if (orgIds.length) {
      const [enrolled, invited] = await Promise.all([
        prisma.championship_organizations.findMany({ where: { organization_id: { in: orgIds } }, select: { championship_id: true } }),
        prisma.championship_invitations.findMany({ where: { organization_id: { in: orgIds } }, select: { championship_id: true } }),
      ]);
      for (const e of enrolled) ids.add(e.championship_id);
      for (const i of invited) ids.add(i.championship_id);
    }
    return ids;
  };

  /**
   * Members of one organisation, cached per request like the involvement set.
   *
   * Needed because an INTERNAL championship is not merely private - it is not other
   * organisations' business that it exists. Private means "invite only"; internal
   * means "belongs to one institution", and the audience is that institution.
   */
  const memberOf = async (userId: string, organizationId: string): Promise<boolean> => !!(
    await prisma.organization_members.findFirst({
      where: { user_id: userId, organization_id: organizationId, status: 'active' },
      select: { id: true },
    })
  );

  const canSeeChampionship = async (
    user: { id: string; isSuperAdmin?: boolean },
    championship: { id: string; visibility: string; entry_level?: string | null; host_organization_id?: string | null },
  ): Promise<boolean> => {
    if (user.isSuperAdmin) return true;

    // An internal championship is visible ONLY inside the organisation running it.
    // No external organisation may see it or take part - so this is checked before
    // visibility, and being "involved" is not enough on its own: involvement can be
    // inherited from an older relationship, membership cannot.
    if (championship.entry_level && championship.entry_level !== 'organization') {
      if (!championship.host_organization_id) return false;
      if (await memberOf(user.id, championship.host_organization_id)) return true;
      return (await involvedChampionshipIds(user.id)).has(championship.id);
    }

    if (championship.visibility !== 'private') return true;
    return (await involvedChampionshipIds(user.id)).has(championship.id);
  };

  // -------------------------------------------------------------------------
  // DISCOVER - every PUBLIC championship, open to any authenticated user
  // (spectators included), plus private ones the user is involved in. The
  // "Host" and "Championships" views are derived from /mine.
  // -------------------------------------------------------------------------
  router.get('/', asyncHandler(async (req, res) => {
    // Internal championships are excluded from Discover unless the viewer belongs to
    // the organisation running one. Discover is the "who can I play?" feed, and an
    // event whose entrants are somebody else's campuses is not an answer to that -
    // listing it would advertise a fixture nobody outside can join.
    const myOrgIds = req.user!.isSuperAdmin ? [] : (await prisma.organization_members.findMany({
      where: { user_id: req.user!.id, status: 'active' },
      select: { organization_id: true },
    })).map((m) => m.organization_id);

    // Archived events are out of every list - their host finds them in the Archived tab.
    const where = req.user!.isSuperAdmin
      ? { archived_at: null }
      : {
        archived_at: null,
        AND: [
          { OR: [{ visibility: 'public' }, { id: { in: [...(await involvedChampionshipIds(req.user!.id))] } }] },
          {
            OR: [
              { entry_level: 'organization' },
              ...(myOrgIds.length ? [{ host_organization_id: { in: myOrgIds } }] : []),
            ],
          },
        ],
      };
    const championships = await prisma.championships.findMany({
      where,
      orderBy: { created_at: 'desc' },
      include: championshipSportsInclude,
    });
    res.json(championships.map(withSports));
  }));

  // -------------------------------------------------------------------------
  // MINE - championships the user is involved in, each tagged with the roles
  // they hold: the code of any event role assigned to them (organiser / official /
  // captain / participant / poc), plus 'player' for a team they are on and
  // 'member' for an organisation of theirs that is enrolled. Powers the
  // "Championships" page and (filtered to organiser) the "Host" page.
  // -------------------------------------------------------------------------
  router.get('/mine', asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    // Lazy purge: this read lists archived events, so it is where overdue ones go.
    await purgeDueArchivedChampionships(prisma).catch((err) => console.error('[archive] lazy purge failed:', err));
    const roles = new Map<string, Set<string>>();
    const add = (id: string, role: string) => {
      if (!roles.has(id)) roles.set(id, new Set());
      roles.get(id)!.add(role);
    };

    // One round trip's worth of waiting, not five: none of these depend on each
    // other, and each sequential await is a full network round-trip to the remote
    // pooler (~700ms each).
    const [managedIds, championshipRoleRows, officialRows, memberRows, enrolledRows] = await Promise.all([
      managedChampionshipIds(prisma, userId),
      prisma.user_championship_roles.findMany({
        where: { user_id: userId },
        select: { championship_id: true, roles: { select: { code: true, name: true } } },
      }),
      prisma.championship_officials.findMany({ where: { user_id: userId, is_active: true }, select: { championship_id: true } }),
      prisma.team_members.findMany({ where: { user_id: userId, is_active: true }, select: { teams: { select: { team_entries: { select: { championship_id: true } } } } } }),
      prisma.championship_organizations.findMany({
        where: { organizations: { organization_members: { some: { user_id: userId, status: 'active' } } } },
        select: { championship_id: true },
      }),
    ]);

    // The role's own code, not a guess. This used to ask only "is it Official?" and
    // call everything else 'organiser', which handed a Captain, a Participant and a
    // POC the organiser's badge, the organiser's Host page and the organiser's
    // workspace - the destination of "View details" is decided from this list.
    for (const r of championshipRoleRows) {
      add(r.championship_id, r.roles?.code ?? r.roles?.name?.toLowerCase() ?? 'member');
    }
    // Managing the event outranks every other way of being in it. This is also the
    // only source that knows about an institution's own events: hosting one gives
    // its senior staff the organiser's authority over it without an Organiser row,
    // and without this they would not see the event here at all.
    for (const id of managedIds) add(id, 'organiser');
    for (const o of officialRows) add(o.championship_id, 'official');
    for (const m of memberRows) for (const e of m.teams?.team_entries ?? []) add(e.championship_id, 'player');
    for (const e of enrolledRows) add(e.championship_id, 'member');

    const ids = [...roles.keys()];
    if (ids.length === 0) { res.json([]); return; }
    const championships = await prisma.championships.findMany({
      where: { id: { in: ids } },
      orderBy: { created_at: 'desc' },
      include: championshipSportsInclude,
    });
    // An archived event stays visible only to whoever can retrieve it.
    res.json(championships
      .filter((c) => !c.archived_at || roles.get(c.id)?.has('organiser'))
      .map((c) => ({ ...withSports(c), my_roles: [...(roles.get(c.id) ?? [])] })));
  }));

  // Live check for the create flow's name question. Declared before /:id so the path isn't read as an id.
  router.get('/address-check', asyncHandler(async (req, res) => {
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    res.json(await checkEventAddress(prisma, {
      slug: str(req.query.slug), name: str(req.query.name), userId: req.user!.id,
      excludeId: /^[0-9a-f-]{36}$/i.test(str(req.query.exclude)) ? str(req.query.exclude) : undefined,
    }));
  }));

  // GET single championship. A private one 404s for outsiders (same as not existing,
  // so its presence is never leaked by direct id).
  router.get('/:id', asyncHandler(async (req, res) => {
    const championship = await prisma.championships.findUnique({
      where: { id: req.params.id },
      // The host organisation comes with it: it is who issues this event's
      // certificates, so a screen that has the event should not need a second
      // round trip to find out whether anybody can issue at all.
      include: { organizations: { select: { id: true, name: true, verified: true } } },
    });
    if (!championship) throw new NotFoundError('Championship');
    if (!(await canSeeChampionship(req.user!, championship))) throw new NotFoundError('Championship');
    const { organizations, ...rest } = championship;

    // What competes here, in the host's own words. Resolved server-side because the
    // noun is a per-organisation setting ("Campus" / "Office"), and a client that
    // guessed would print the wrong one on the entry form, the approvals queue and
    // the standings header at once.
    const scopeUnit = rest.entry_scope_unit_id
      ? await prisma.org_units.findUnique({ where: { id: rest.entry_scope_unit_id }, select: { id: true, name: true } })
      : null;
    const hostOrg = rest.host_organization_id
      ? await prisma.organizations.findUnique({ where: { id: rest.host_organization_id }, select: { settings: true } })
      : null;
    const level = (rest.entry_level ?? 'organization') as EntryLevel;
    const labels = unitLabels(hostOrg?.settings);

    res.json({
      ...rest,
      hidden_sections: await readHiddenSections(prisma, rest.id),
      host_organization: organizations,
      entry: {
        level,
        intra: isIntraLevel(level),
        // Singular AND plural, resolved once here. Screens need both - "Enter a
        // campus" and "2 of 2 campuses entered" - and deriving one from the other
        // at each call site is how "the campu they belong to" reached production.
        entrant_label: entrantLabel(level, labels),
        entrant_label_plural: entrantLabelPlural(level, labels),
        scope_unit: scopeUnit,
      },
    });
  }));

  // The plan this event runs on - tier, grace/lock state, granted capabilities and
  // its per-event ceilings with usage. The workspace renders every lock from this.
  router.get('/:id/plan', asyncHandler(async (req, res) => {
    const exists = await prisma.championships.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!exists) throw new NotFoundError('Championship');
    res.json(await eventPlanView(prisma, req.params.id));
  }));

  // The view-only public share token for this championship (organiser/super only).
  // The frontend builds the link as `<origin>/c/<token>`.
  router.get('/:id/share-link', ownChampionship, asyncHandler(async (req, res) => {
    const championship = await prisma.championships.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!championship) throw new NotFoundError('Championship');
    await assertEventCapability(prisma, req.params.id, 'share_links', req.user!);
    res.json({ token: signShareToken(req.params.id) });
  }));

  // CREATE championship - any authenticated user may host. Creator is auto-assigned
  // Organiser, and a default season (named after the championship) is created so the
  // organiser can jump straight to adding sports - they never have to make a season
  // by hand (they can still rename/add more on the Seasons tab).
  /**
   * May this caller put an event's name against that organisation?
   *
   * Hosting decides whose signature ends up on the event's certificates, so it is
   * not something an event's organiser can assign to an institution they have no
   * standing in. Checked on create AND on update - the update path accepts the same
   * field, and a guard on only one of them is not a guard.
   */
  async function assertMayHost(userId: string, isSuper: boolean, organizationId: string) {
    // An archived organisation runs nothing new - not even for a super admin, since the
    // event would be born archived-in-all-but-name.
    const org = await prisma.organizations.findUnique({ where: { id: organizationId }, select: { archived_at: true } });
    if (org?.archived_at) {
      throw new BusinessRuleError('This organisation is archived, so it can’t host events. Retrieve it first, from Administration → Organization Profile.');
    }
    if (isSuper) return;
    // ONE rule, and it is the permission engine's.
    //
    // This used to test membership role directly - owner or admin - which meant the
    // `event.create` permission existed in the catalogue, was held by Owner, Org
    // Admin and Sports Admin, and decided nothing. A Sports Admin, whose entire job
    // is running competitions, could not host one; and configuring the permission
    // through the Roles screen changed nothing at all, which is the failure the
    // whole engine exists to prevent.
    //
    // `can()` resolves explicit grants (user_org_roles) AND the role implied by
    // membership, so owner/admin still pass without a fallback.
    const allowed = await can(prisma, 'event.create', {
      user: { id: userId, isSuperAdmin: isSuper },
      scope: { organizationId },
    });
    if (!allowed) throw new ForbiddenError('You do not have permission to host a championship for that organisation.');
  }

  router.post('/', validateBody(createChampionshipSchema), asyncHandler(async (req, res) => {
    // Who is hosting. Sent explicitly when the organiser is creating from inside an
    // organisation; otherwise inferred, but only when there is exactly one candidate.
    // Belonging to two institutions makes the answer a question, and a question that
    // guesses is how an event ends up filed under the wrong college.
    let hostOrgId: string | null = req.body.host_organization_id ?? null;
    if (hostOrgId) {
      await assertMayHost(req.user!.id, !!req.user!.isSuperAdmin, hostOrgId);
    } else {
      // Inferring a host still has to obey the same permission. Candidates are the
      // organisations where this person holds event.create - not merely the ones
      // they belong to - so an inferred host can never grant what an explicit one
      // would have refused.
      const memberships = await prisma.organization_members.findMany({
        // An archived organisation is never a candidate host.
        where: { user_id: req.user!.id, status: 'active', organizations: { archived_at: null } },
        select: { organization_id: true },
      });
      const candidates: string[] = [];
      for (const m of memberships) {
        if (await can(prisma, 'event.create', {
          user: { id: req.user!.id, isSuperAdmin: req.user!.isSuperAdmin },
          scope: { organizationId: m.organization_id },
        })) candidates.push(m.organization_id);
        if (candidates.length > 1) break;   // ambiguous; stop looking
      }
      // Exactly one is an answer. Two is a question, and a question that guesses is
      // how an event ends up filed under the wrong institution.
      if (candidates.length === 1) hostOrgId = candidates[0];
    }

    // How many events an institution may run AT ONCE is a plan limit, and this is
    // the point it bites. Only when there is a host: an event created by a person
    // with no institution behind it is not charged to anybody's ceiling.
    //
    // A soft limit - it stops the next creation and nothing else. Finishing an
    // event frees its slot, which is why the count is of unfinished ones.
    // (The plan checks themselves - concurrent events, lifetime events for the
    // free plan, intra-event capability, the solo host's free ceilings - run
    // inside the creating transaction below, behind one advisory lock, so two
    // simultaneous creates cannot both fit under the same ceiling.)

    // An intra event is contested inside ONE organisation, so it is meaningless
    // without a host: there would be no campuses to enter. Checked here rather than
    // in the schema because the host may be INFERRED above, so the request can
    // legitimately omit it and still end up with one.
    const entryLevel = (req.body.entry_level as EntryLevel | undefined) ?? 'organization';
    if (isIntraLevel(entryLevel) && !hostOrgId) {
      throw new BusinessRuleError('A championship contested between campuses or departments must name the organisation it runs inside.');
    }
    // The scope must be a campus of the host, and only a department-level event has
    // one at all. A scope on a campus-level event would silently narrow nothing.
    const scopeUnitId = (req.body.entry_scope_unit_id as string | null | undefined) ?? null;
    if (scopeUnitId) {
      if (entryLevel !== 'department') {
        throw new BusinessRuleError('Only a championship contested between departments can be limited to one campus.');
      }
      const scope = await prisma.org_units.findFirst({
        where: { id: scopeUnitId, organization_id: hostOrgId!, type: 'campus' },
        select: { id: true },
      });
      if (!scope) throw new BusinessRuleError('That campus does not belong to the hosting organisation.');
    }

    const { host_participates: hostParticipates, ...body } = req.body as Record<string, unknown>;
    const { cities, places } = await hostCityPicks(prisma, body);
    if (!cities.length) throw new BusinessRuleError('Add at least one host city.');

    const championship = await prisma.$transaction(async (tx) => {
      const stamp = await assertMayCreateEvent(tx, {
        hostOrgId, userId: req.user!.id, isSuperAdmin: !!req.user!.isSuperAdmin, entryLevel,
      });
      return tx.championships.create({
        data: {
          ...body,
          host_cities: cities,
          venue: citiesLabel(cities),
          host_organization_id: hostOrgId,
          entry_level: entryLevel,
          entry_scope_unit_id: scopeUnitId,
          // The plan this event is booked on - see entitlements core/eventPlan.ts.
          ...stamp,
        } as never,
      });
    });

    // "Are you taking part yourself?"
    //
    // Asked at creation because it is the commonest thing an organiser forgets: a
    // college hosting an inter-college meet is usually IN it, and discovering three
    // days later that their own teams cannot be entered is a bad way to find out.
    // Approved immediately - the host approving its own application is a formality
    // nobody should have to perform.
    //
    // Only meaningful for an inter-organisation event. An internal one has no
    // organisation-level entrants at all: its competitors are the host's campuses,
    // and their squads join through Teams.
    // An INTERNAL championship gets exactly one entry row, for the host itself,
    // created with the event and never shown to anybody.
    //
    // It exists because `team_entries` hangs off an entry, and the competitors here
    // are squads rather than organisations - there is nothing for an organiser to
    // enrol. Rather than making the foreign key nullable and teaching every reader
    // to cope, the host's own entry stands in for "this organisation's event", and
    // every campus squad's entry points at it. What competes is still the squad's
    // unit; this row is plumbing.
    if (hostOrgId && entryLevel !== 'organization') {
      await prisma.championship_organizations.create({
        data: {
          championship_id: championship.id,
          organization_id: hostOrgId,
          applied_by: req.user!.id,
          reviewed_by: req.user!.id,
          reviewed_at: new Date(),
          status: 'approved',
        },
      });
    }

    if (hostParticipates && hostOrgId && entryLevel === 'organization') {
      await prisma.championship_organizations.create({
        data: {
          championship_id: championship.id,
          organization_id: hostOrgId,
          applied_by: req.user!.id,
          reviewed_by: req.user!.id,
          reviewed_at: new Date(),
          status: 'approved',
        },
      });
    }
    const organiserRole = await prisma.roles.findFirst({ where: roleWhereByCode(ROLE_CODES.organiser) });
    if (organiserRole) {
      await prisma.user_championship_roles.create({
        data: { championship_id: championship.id, user_id: req.user!.id, role_id: organiserRole.id },
      });
    }
    await prisma.tournaments.create({
      data: { championship_id: championship.id, name: championship.name, status: 'active' },
    });
    // A placeholder venue per host city, so disciplines have somewhere to be assigned
    // right away. From here on the cities follow the venues (host-cities.service).
    await reconcileCityVenues(prisma, championship.id, places);
    res.status(201).json(championship);
  }));

  // Apply a template to a fresh draft (J2-E1-S1): sports, disciplines, formats and
  // the standings scheme in one call.
  router.post('/:id/apply-template', ownChampionship, validateBody(applyTemplateSchema), asyncHandler(async (req, res) => {
    const { template } = req.body as { template: string };
    res.json(await applyChampionshipTemplate(prisma, req, req.params.id, template));
  }));

  // The other direction: keep the shape of this championship as a template. This is
  // where every non-built-in template comes from - the product derives the shape, the
  // organiser supplies the name.
  router.post('/:id/save-template', ownChampionship, validateBody(saveTemplateSchema), asyncHandler(async (req, res) => {
    const { name, description, organization_id } = req.body as { name: string; description?: string | null; organization_id?: string | null };
    res.status(201).json(await saveTemplate(prisma, req, {
      championshipId: req.params.id, name, description, organizationId: organization_id ?? null,
    }));
  }));

  // What saving would capture, so the "save as template" prompt can show the organiser
  // what they are about to keep before they name it.
  router.get('/:id/template-shape', organisingTeam, asyncHandler(async (req, res) => {
    res.json(await captureShape(prisma, req.params.id));
  }));

  // UPDATE championship
  router.patch('/:id', ownChampionship, validateBody(updateChampionshipSchema), asyncHandler(async (req, res) => {
    // Hosting can be changed only by somebody with standing in the organisation on
    // BOTH sides of the change. Naming one is a claim; removing one is a claim on
    // that institution's behalf that it is no longer involved - and an organiser
    // who is not an administrator there could otherwise strip a college's name off
    // its own event, orphaning every certificate it has issued for it.
    if ('host_organization_id' in req.body) {
      const current = await prisma.championships.findUnique({
        where: { id: req.params.id },
        select: { host_organization_id: true },
      });
      const next = req.body.host_organization_id ?? null;
      if (current?.host_organization_id !== next) {
        if (current?.host_organization_id) {
          await assertMayHost(req.user!.id, !!req.user!.isSuperAdmin, current.host_organization_id);
        }
        if (next) await assertMayHost(req.user!.id, !!req.user!.isSuperAdmin, next);
      }
    }
    // Switching an event to an internal (campus / department) contest is a plan
    // capability, checked against the HOST organisation like at creation.
    if (req.body.entry_level === 'department' || req.body.entry_level === 'campus') {
      await assertEventCapability(prisma, req.params.id, req.body.entry_level === 'campus' ? 'intra_campus' : 'intra_department', req.user!);
    }
    // Only look up the prior value when the request could actually cause a
    // private -> public flip - a cheap extra query, but not worth paying on every
    // unrelated field update.
    const wasPrivate = req.body.visibility === 'public'
      ? (await prisma.championships.findUnique({ where: { id: req.params.id }, select: { visibility: true } }))?.visibility !== 'public'
      : false;

    // Not a column - the wizard re-sends its create-time answer on every save, and
    // Prisma rejects the whole update over one unknown key.
    const { host_participates: _hostParticipates, ...data } = req.body as Record<string, unknown>;
    // Cities re-sent (the wizard's draft step): make the venues match them, then the
    // cities are re-derived from those venues. Never written directly - they follow venues.
    let places: HostCity[] | null = null;
    if ('host_cities' in data || 'venue' in data || 'host_city_ids' in data) {
      ({ places } = await hostCityPicks(prisma, data));
      if (!places.length) throw new BusinessRuleError('Add at least one host city.');
      delete data.host_cities;
      delete data.venue;
    }
    let championship = await prisma.championships.update({ where: { id: req.params.id }, data: data as never });
    if (places) {
      await reconcileCityVenues(prisma, championship.id, places);
      championship = (await prisma.championships.findUnique({ where: { id: championship.id } }))!;
    }

    if (wasPrivate) {
      // Best-effort, matching every other side-effect notification in this codebase -
      // the visibility change already committed above.
      await notifyChampionshipPublished(prisma, championship.id, req.user!.id);
    }

    res.json(championship);
  }));

  // ---- Removing a championship: delete, or archive once it has results ----
  // See championship-archive.service.ts for what counts as results and why.

  /** Which removal applies, so Settings shows Delete or Archive - never both. */
  router.get('/:id/removal', ownChampionship, asyncHandler(async (req, res) => {
    const info = await removalInfo(prisma, req.params.id);
    if (!info) throw new NotFoundError('Championship');
    res.json({
      ...info,
      purge_on: info.archived_at && !info.archived_with_org ? archivePurgeDate(info.archived_at) : null,
      retention_days: ARCHIVE_RETENTION_DAYS,
    });
  }));

  // DELETE championship - host (organiser) or super admin only, via ownChampionship.
  // Refused once the event has results: those are archived instead.
  router.delete('/:id', ownChampionship, asyncHandler(async (req, res) => {
    const info = await removalInfo(prisma, req.params.id);
    if (!info) throw new NotFoundError('Championship');
    if (info.mode === 'archive') {
      throw new BusinessRuleError(`This championship can't be deleted because ${info.reasons.join(', ')}. Archive it instead.`);
    }
    const champ = await prisma.championships.findUnique({ where: { id: req.params.id }, select: { name: true, host_organization_id: true } });
    await hardDeleteChampionship(prisma, req.params.id);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.championshipDeleted,
      target: { type: 'championships', id: req.params.id, label: champ?.name ?? null },
      organizationId: champ?.host_organization_id ?? null,
      summary: `Deleted the championship ${champ?.name ?? ''}`.trim(),
    });
    res.status(204).send();
  }));

  // Archive: hidden from every list, restorable, purged after the retention period.
  router.post('/:id/archive', ownChampionship, asyncHandler(async (req, res) => {
    const champ = await prisma.championships.findUnique({ where: { id: req.params.id }, select: { name: true, archived_at: true, host_organization_id: true } });
    if (!champ) throw new NotFoundError('Championship');
    if (champ.archived_at) throw new BusinessRuleError('This championship is already archived.');
    const archivedAt = new Date();
    await prisma.championships.update({ where: { id: req.params.id }, data: { archived_at: archivedAt, archived_by: req.user!.id } });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.championshipArchived,
      target: { type: 'championships', id: req.params.id, label: champ.name },
      organizationId: champ.host_organization_id, championshipId: req.params.id,
      summary: `Archived ${champ.name} - deleted on ${archivePurgeDate(archivedAt).toISOString().slice(0, 10)} unless retrieved`,
    });
    res.json({ archived_at: archivedAt, purge_on: archivePurgeDate(archivedAt) });
  }));

  // Retrieve: back into the lists as it was. Archiving again restarts the 90 days.
  router.post('/:id/retrieve', ownChampionship, asyncHandler(async (req, res) => {
    const champ = await prisma.championships.findUnique({ where: { id: req.params.id }, select: { name: true, archived_at: true, archived_with_org: true, host_organization_id: true } });
    if (!champ) throw new NotFoundError('Championship');
    if (!champ.archived_at) throw new BusinessRuleError('This championship is not archived.');
    if (champ.archived_with_org) {
      throw new BusinessRuleError('This championship was archived with its organisation. Retrieve the organisation and it comes back too.');
    }
    // Coming back from the archive makes it count against "events at once" again.
    if (champ.host_organization_id && !req.user!.isSuperAdmin) {
      await assertWithinOrgLimit(prisma, 'active_events', champ.host_organization_id, await countActiveEvents(prisma, champ.host_organization_id));
    }
    await prisma.championships.update({ where: { id: req.params.id }, data: { archived_at: null, archived_by: null } });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.championshipRetrieved,
      target: { type: 'championships', id: req.params.id, label: champ.name },
      organizationId: champ.host_organization_id, championshipId: req.params.id,
      summary: `Retrieved ${champ.name} from the archive`,
    });
    res.json({ archived_at: null });
  }));

  // The safety net for the lazy purge - same role as POST /billing/sweep.
  router.post('/purge-archived', requireSuperAdmin, asyncHandler(async (_req, res) => {
    res.json(await purgeDueArchivedChampionships(prisma));
  }));

  // Hide or bring back one section of an event (standings, stats...). Super admin only.
  router.patch('/:id/hidden-sections', requireSuperAdmin, asyncHandler(async (req, res) => {
    const { section, hidden } = req.body ?? {};
    if (typeof section !== 'string' || !isHideableSection(section) || typeof hidden !== 'boolean') {
      throw new BusinessRuleError(`Pick one of: ${HIDEABLE_EVENT_SECTIONS.join(', ')}, and whether it is hidden.`);
    }
    const champ = await prisma.championships.findUnique({ where: { id: req.params.id }, select: { name: true, host_organization_id: true } });
    if (!champ) throw new NotFoundError('Championship');
    const was = await readHiddenSections(prisma, req.params.id);
    const now = cleanHiddenSections(hidden ? [...was, section] : was.filter((k) => k !== section));
    await writeHiddenSections(prisma, req.params.id, now);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.championshipSectionsChanged,
      target: { type: 'championships', id: req.params.id, label: champ.name },
      organizationId: champ.host_organization_id, championshipId: req.params.id,
      summary: `${hidden ? 'Hid' : 'Brought back'} ${section} on ${champ.name}`,
    });
    res.json({ hidden_sections: now });
  }));

  // Status transition (validated lifecycle) - defined before generic /:id routes.
  router.patch('/:id/status', ownChampionship, validateBody(updateChampionshipStatusSchema), asyncHandler(async (req, res) => {
    const championship = await prisma.championships.findUnique({ where: { id: req.params.id } });
    if (!championship) throw new NotFoundError('Championship');
    assertChampionshipTransition(championship.status as ChampionshipStatus, req.body.status as ChampionshipStatus);
    // Closing scoring mid-match would cut the scorer off, so wait until no match is live.
    if (SCORING_CLOSED_STATUSES.includes(req.body.status) && !SCORING_CLOSED_STATUSES.includes(championship.status as ChampionshipStatus)) {
      const live = await prisma.fixtures.count({
        where: { status: 'live', tournament_disciplines: { tournament_sports: { tournaments: { championship_id: championship.id } } } },
      });
      if (live > 0) {
        throw new BusinessRuleError(`${live === 1 ? '1 match is' : `${live} matches are`} being scored right now. Wait for ${live === 1 ? 'it' : 'them'} to finish before moving the event back.`);
      }
    }
    // Reopening a finished event makes it count against "events at once" again.
    if (championship.status === 'completed' && req.body.status !== 'completed'
        && championship.host_organization_id && !req.user!.isSuperAdmin) {
      await assertWithinOrgLimit(prisma, 'active_events', championship.host_organization_id, await countActiveEvents(prisma, championship.host_organization_id));
    }
    const updated = await prisma.championships.update({ where: { id: req.params.id }, data: { status: req.body.status } });

    // Freeze a final, accurate snapshot at the moment of completion (fixture-driven
    // recomputes stop once a championship is completed).
    if (req.body.status === 'completed') {
      try { await recomputeStandingsAtomic(prisma, updated.id); }
      catch (err) { console.error(`[standings] final recompute failed for ${updated.id}:`, err); }
    }

    // Best-effort, matching every other side-effect notification in this codebase -
    // the status change already committed above, so a notify() failure (e.g. an
    // audience that resolves to nobody yet, or a status the templates don't cover)
    // must never turn into a failed response for a status change that already happened.
    // A step back is a correction, not news: nobody gets "the event is live" twice.
    if (!isStatusRollback(championship.status as ChampionshipStatus, req.body.status as ChampionshipStatus)) {
      await notifyStatusChanged(prisma, updated.id, req.body.status, req.user!.id);
    }

    res.json(updated);
  }));

  // All draws (tournament_disciplines) across the championship, flattened with their
  // sport/discipline/tournament names - powers team entry (single + bulk).
  router.get('/:id/draws', asyncHandler(async (req, res) => {
    const draws = await prisma.tournament_disciplines.findMany({
      where: { tournament_sports: { tournaments: { championship_id: req.params.id } } },
      include: {
        disciplines: true,
        tournament_sports: { include: { sports: true, tournaments: { select: { id: true, name: true } } } },
      },
      orderBy: { display_order: 'asc' },
    });
    res.json(draws);
  }));

  // All fixtures across the championship, flattened with team / ground / sport names -
  // powers the schedule timeline (Gantt) view and the organiser's Results screen.
  // Shared with the public share page.
  router.get('/:id/fixtures', asyncHandler(async (req, res) => {
    // Lands any auto-lock this championship owes before the snapshot is taken -
    // same "lazy sweep on the read that would otherwise show stale state" idea as
    // landDuePlanChanges for billing. A finished result nobody reviewed for 30
    // minutes becomes official here, on the exact screen that would show it
    // waiting; errors never block the read itself.
    //
    // Capped at two per read: each lock is a full transaction plus standings,
    // stats, achievements and notifications - seconds, not milliseconds - and the
    // API runs on Lambda with a 15s ceiling. A backlog drains over the next reads.
    try {
      await autoLockDueFixtures(prisma, { championshipId: req.params.id, limit: 2 });
    } catch (err) {
      console.error(`[auto-lock] sweep failed for championship ${req.params.id}:`, err);
    }
    const u = req.user!;
    res.json(await listChampionshipFixtures(prisma, req.params.id, {
      canSeeDrafts: async (sportId) => u.isSuperAdmin || guards.managesSport(u.id, req.params.id, sportId),
    }));
  }));

  // All grounds across the championship's venues - used to schedule fixtures to a ground.
  router.get('/:id/grounds', asyncHandler(async (req, res) => {
    const grounds = await prisma.venue_grounds.findMany({
      where: { venues: { championship_id: req.params.id } },
      include: { venues: { select: { id: true, name: true } } },
      orderBy: [{ venue_id: 'asc' }, { display_order: 'asc' }],
    });
    res.json(grounds);
  }));

  // NOTE: standings (GET /:id/standings) and scoring rules now live in the
  // standings module (standings.routes.ts), mounted under /championships. They read
  // the materialized `standings` table rather than recomputing on every request.

  // -------------------------------------------------------------------------
  // EVENT PARTICIPANTS - organizations → teams → players for this championship.
  // Every APPROVED organization appears (even before it has created a team), and
  // every entered team appears (even before it has players) so the host can see who
  // has joined and who still needs to build a squad. Phones are masked for outsiders.
  // -------------------------------------------------------------------------
  router.get('/:id/participants', asyncHandler(async (req, res) => {
    const insider = req.user!.isSuperAdmin || await isChampionshipInsider(prisma, req.user!.id, req.params.id);
    const mask = (p?: string | null) => (insider ? (p ?? null) : maskPhone(p));
    const maskMail = (e?: string | null) => (insider ? (e ?? null) : maskEmail(e));

    const [teams, approvedOrgs] = await Promise.all([
      prisma.teams.findMany({
        where: { team_entries: { some: { championship_id: req.params.id } } },
        include: {
          team_members: { where: { is_active: true }, include: { users: { select: { id: true, name: true, email: true, phone: true } } } },
          organizations: { select: { id: true, name: true, short_name: true } },
          sports: { select: { id: true, name: true, icon: true } },
        },
      }),
      prisma.championship_organizations.findMany({
        where: { championship_id: req.params.id, status: 'approved' },
        include: { organizations: { select: { id: true, name: true, short_name: true } } },
      }),
    ]);

    type OrgBucket = { orgId: string; org: { id: string; name: string; short_name: string | null } | null; teams: Map<string, any>; players: Set<string> };
    const orgs = new Map<string, OrgBucket>();
    const ensureOrg = (org: { id: string; name: string; short_name: string | null } | null): OrgBucket => {
      const orgId = org?.id ?? 'unaffiliated';
      let bucket = orgs.get(orgId);
      if (!bucket) { bucket = { orgId, org, teams: new Map(), players: new Set() }; orgs.set(orgId, bucket); }
      return bucket;
    };

    // Seed every approved org so it shows even with no teams yet.
    for (const ao of approvedOrgs) if (ao.organizations) ensureOrg(ao.organizations);

    for (const team of teams) {
      const bucket = ensureOrg(team.organizations ?? null);
      const players = team.team_members
        .filter((m) => m.users)
        .map((m) => {
          bucket.players.add(m.users!.id);
          return { id: m.users!.id, name: m.users!.name, email: maskMail(m.users!.email), phone: mask(m.users!.phone), role: m.role, jersey_number: m.jersey_number };
        });
      bucket.teams.set(team.id, { team_id: team.id, team_name: team.name, sport: team.sports, players });
    }

    const organizations = [...orgs.values()]
      .map((b) => ({
        orgId: b.orgId,
        org: b.org,
        playerCount: b.players.size,
        teams: [...b.teams.values()].sort((a, b2) => a.team_name.localeCompare(b2.team_name)),
      }))
      .sort((a, b) => (a.org?.name ?? 'Unaffiliated').localeCompare(b.org?.name ?? 'Unaffiliated'));

    res.json({ organizations });
  }));

  // Look a competitor up by phone for event (powerlifting/swimming) scoring: returns the
  // matched user plus the org they're rostered under *within this championship* (a team
  // entered in it), so officials can enter athletes by phone and auto-fill their org.
  router.get('/:id/competitors/lookup', asyncHandler(async (req, res) => {
    const phone = typeof req.query.phone === 'string' ? req.query.phone : '';
    const user = await findUserByPhone(prisma, phone);
    if (!user) { res.json({ found: false }); return; }
    // The org of a team this user is a member of and that is entered in this championship.
    const team = await prisma.teams.findFirst({
      where: {
        team_entries: { some: { championship_id: req.params.id } },
        team_members: { some: { user_id: user.id, is_active: true } },
      },
      include: { organizations: { select: { id: true, name: true } } },
    });
    const org = team?.organizations ?? null;
    res.json({ found: true, userId: user.id, name: user.name, orgId: org?.id ?? null, org: org?.name ?? null });
  }));

  // -------------------------------------------------------------------------
  // EVENT OFFICIALS - officials assigned to this championship
  // -------------------------------------------------------------------------
  router.get('/:id/officials', asyncHandler(async (req, res) => {
    const insider = req.user!.isSuperAdmin || await isChampionshipInsider(prisma, req.user!.id, req.params.id);
    const officials = await prisma.championship_officials.findMany({
      where: { championship_id: req.params.id, is_active: true },
      include: {
        users_championship_officials_user_idTousers: { select: { id: true, name: true, email: true, phone: true, account_type: true } },
        users_championship_officials_assigned_byTousers: { select: { id: true, name: true } },
      },
      orderBy: { assigned_at: 'desc' },
    });
    res.json(officials.map((o) => {
      const user = o.users_championship_officials_user_idTousers;
      return {
        id: o.id,
        user: user && !insider ? { ...user, phone: maskPhone(user.phone), email: maskEmail(user.email) } : user,
        assigned_by: o.users_championship_officials_assigned_byTousers,
        assigned_at: o.assigned_at,
        notes: o.notes,
      };
    }));
  }));

  // Assign official to championship
  router.post('/:id/officials', organisingTeam, asyncHandler(async (req, res) => {
    const { user_id, notes } = req.body;
    if (!user_id) throw new NotFoundError('user_id required');
    
    const existing = await prisma.championship_officials.findUnique({
      where: { championship_id_user_id: { championship_id: req.params.id, user_id } },
    });
    if (existing) {
      // Reactivate if inactive
      const updated = await prisma.championship_officials.update({
        where: { id: existing.id },
        data: { is_active: true, notes },
        include: { users_championship_officials_user_idTousers: { select: { id: true, name: true, email: true } } },
      });
      res.json({ ...updated, user: updated.users_championship_officials_user_idTousers });
      return;
    }

    const official = await prisma.championship_officials.create({
      data: { championship_id: req.params.id, user_id, assigned_by: req.user!.id, notes },
      include: { users_championship_officials_user_idTousers: { select: { id: true, name: true, email: true } } },
    });
    res.status(201).json({ ...official, user: official.users_championship_officials_user_idTousers });
  }));

  // Bulk-assign several officials in one request (multi-select picker). Upserts each
  // (championship, user): a previously-removed official is reactivated. One round-trip.
  router.post('/:id/officials/bulk', organisingTeam, validateBody(bulkAssignOfficialsSchema), asyncHandler(async (req, res) => {
    const { user_ids, notes } = req.body as { user_ids: string[]; notes?: string };
    const championshipId = req.params.id;
    const rows = await prisma.$transaction(
      [...new Set(user_ids)].map((user_id) => prisma.championship_officials.upsert({
        where: { championship_id_user_id: { championship_id: championshipId, user_id } },
        update: { is_active: true, notes },
        create: { championship_id: championshipId, user_id, assigned_by: req.user!.id, notes },
        include: { users_championship_officials_user_idTousers: { select: { id: true, name: true, email: true } } },
      })),
    );
    res.status(201).json(rows.map((o) => ({ ...o, user: o.users_championship_officials_user_idTousers })));
  }));

  // Remove official from championship
  router.delete('/:id/officials/:officialId', ownChampionship, asyncHandler(async (req, res) => {
    await prisma.championship_officials.update({
      where: { id: req.params.officialId },
      data: { is_active: false },
    });
    res.status(204).send();
  }));

  // -------------------------------------------------------------------------
  // EVENT INSTITUTIONS (enrollments) - already exists via enrollment router
  // but add a convenience read endpoint here
  // -------------------------------------------------------------------------
  router.get('/:id/organizations', asyncHandler(async (req, res) => {
    const enrollments = await prisma.championship_organizations.findMany({
      where: { championship_id: req.params.id },
      include: {
        organizations: true,
        users_championship_organizations_applied_byTousers: { select: { id: true, name: true, email: true } },
      },
      orderBy: { applied_at: 'desc' },
    });
    res.json(enrollments);
  }));

  return router;
}
