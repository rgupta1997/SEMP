import express, { Router, type RequestHandler } from 'express';
import cors from 'cors';
import {
  createDisciplineSchema, createFormatSchema,
  createPermissionSchema, createRoleSchema, createSportSchema, updateDisciplineSchema,
  updateFormatSchema, updatePermissionSchema, updateRoleSchema,
  updateSportSchema,
  createTournamentSchema, updateTournamentSchema,
  createTournamentSportSchema, updateTournamentSportSchema,
  createTournamentDisciplineSchema, updateTournamentDisciplineSchema,
} from '@semp/shared';
import type { Prisma } from '../infra/prisma.js';
import { env } from '../config/env.js';
import { makeCrudRouter } from './crud.js';
import { asyncHandler, makeErrorHandler } from './middleware/error.js';
import { parsePaging } from './paging.js';
import { parseAuth, requireAuth, requireSuperAdmin } from './middleware/auth.js';
import { trackUserActivity } from './middleware/activity.js';
import { makeGuards } from './middleware/permissions.js';
import { makeEntitlementGuards } from './middleware/entitlements.js';
import { makeOrgUnitsRouter } from '../modules/iam/org-units.routes.js';
import { makeAuditRouter } from '../modules/iam/audit.routes.js';
import { makeOrgEventsRouter } from '../modules/enrollment/org-events.routes.js';
import { makeOrgDashboardRouter } from '../modules/enrollment/org-dashboard.routes.js';
import { makeOrgRolesRouter } from '../modules/iam/org-roles.routes.js';
import { makeVerificationRequestsRouter } from '../modules/iam/verification-requests.routes.js';
import { makeSignInRouter } from '../modules/iam/signin.routes.js';
import { makeAuthRouter } from '../modules/iam/auth.routes.js';
import { makeMeRouter } from '../modules/iam/me.routes.js';
import { makeUsersRouter } from '../modules/iam/users.routes.js';
import { makeOrganizationsRouter } from '../modules/iam/organizations.routes.js';
import { makeEventsRouter } from '../modules/championships/championships.routes.js';
import { makeChampionshipTemplatesRouter } from '../modules/championships/templates.routes.js';
import { makeStandingsRouter } from '../modules/standings/standings.routes.js';
import { makeStandingsTablesRouter } from '../modules/standings/tables.routes.js';
import { makeEnrollmentRouter } from '../modules/enrollment/enrollment.routes.js';
import { makeInvitationsRouter } from '../modules/enrollment/invitations.routes.js';
import { makeUserInvitationsRouter, makePublicInviteRouter, makeInviteAcceptRouter } from '../modules/iam/user-invitations.routes.js';
import { setNotificationPorts } from '@semp/notifications/server/notify.js';
import { notificationMailPort } from '../modules/comms/notification-mail.js';
import { notificationRealtimePort } from '../modules/realtime/notification-realtime.js';
import { makeTeamsRouter } from '../modules/teams/teams.routes.js';
import { makeEventPlayersRouter } from '../modules/teams/event-players.routes.js';
import { makeMatrixImportRouter } from '../modules/import/matrix-import.routes.js';
import { makePublicRouter } from '../modules/public/public.routes.js';
import { makeVenuesRouter, makeVenueGroundsRouter } from '../modules/venues/venues.routes.js';
import { makeProfileRouter } from '../modules/records/profile.routes.js';
import { makeGeoRouter } from '../modules/geo/geo.routes.js';
import { makeRecordsRouter } from '../modules/records/records.routes.js';
import { makeClaimsRouter } from '../modules/records/claims.routes.js';
import { makeCertificatesRouter } from '../modules/certificates/certificates.routes.js';
import { makePeopleRouter } from '../modules/people/people.routes.js';
import { makeReportsRouter } from '../modules/reports/reports.routes.js';
import { makeBenchmarkRouter } from '../modules/reports/benchmark.routes.js';
import { makeImpactRouter, makeImpactBuilder } from '../modules/reports/impact.routes.js';
import { makeFixturesRouter } from '../modules/fixtures/fixtures.routes.js';
import { makeAthleticsRouter } from '../modules/athletics/athletics.routes.js';
import { makeScoringFormatsRouter } from '../modules/scoring/formats.routes.js';
import { makeNotificationsRouter } from '../modules/notifications/notifications.routes.js';
import { makeDemoRequestsRouter } from '../modules/marketing/demo-requests.routes.js';
import { makeFeedbackRouter } from '../modules/marketing/feedback.routes.js';
import { makeDemosRouter } from '../modules/demos/demos.routes.js';
import { makeScheduleEmailRouter } from '../modules/comms/schedule-email.routes.js';
import { makeEventSetupRouter } from '../modules/event-setup/event-setup.routes.js';
import { makeAwardTypesAdminRouter } from '../modules/awards/award-types.admin.routes.js';
import { makeChampionshipAwardsRouter } from '../modules/awards/championship-awards.routes.js';
import { makePlatformSettingsRouter } from '../modules/platform/platform-settings.routes.js';
import { makeGrowthRouter } from '../modules/platform/growth.routes.js';
import { makeEventPhotosRouter } from '../modules/event-photos/event-photos.routes.js';
import { blockDrawWritesToArchived, blockFixtureWritesToArchived, blockWritesToArchived } from '../modules/championships/championship-archive.service.js';
import { blockOrgWritesWhenArchived, blockTeamWritesWhenArchived } from '../modules/iam/organization-archive.service.js';
import { makeBillingRouter, makeRazorpayWebhookRouter } from '../modules/billing/billing.routes.js';
import { applyDuePlanChanges } from '../modules/billing/subscription.service.js';
import { makeEventPlanGuards } from '../modules/billing/event-plan.guards.js';
import { makePlansAdminRouter } from '../modules/billing/plans-admin.routes.js';
import { ensureCatalog } from '@semp/entitlements/server';
import { BusinessRuleError } from '../shared/errors.js';

export function buildApp(prisma: Prisma) {
  // Register the notification transport.
  //
  // This call was missing for the whole life of the feature: the two imports
  // above were present and never used, so `mailPort` in @semp/notifications
  // stayed null and every notification email was silently dropped. That failure
  // is invisible by design - notify() treats an unregistered port as a no-op so a
  // mail outage cannot fail the request that triggered it - which is exactly why
  // nothing surfaced it, and why buildApp-registers-its-ports is now asserted in
  // server.ports.test.ts rather than left to review.
  //
  // buildApp() is the single composition root: main.ts (Render) and lambda-app.ts
  // (Lambda) both do nothing but call it, so registering here covers both. It has
  // to be inside the function rather than at module scope because lambda.ts
  // populates process.env from Secrets Manager and only THEN imports the app.
  setNotificationPorts({
    mail: notificationMailPort,
    realtime: notificationRealtimePort,
  });

  const app = express();
  // Allow any localhost origin in dev (Vite may pick 5173/5174/...), plus an
  // explicit production allowlist. WEB_ORIGIN may be a comma-separated list so the
  // same backend can serve, e.g., the Netlify site and a custom domain.
  //
  // The Android app (Capacitor) loads its bundle from the device and calls the API
  // from the fixed origin `https://localhost`, so that one is always allowed too.
  // Auth is a bearer token, not a cookie, so allowing it exposes nothing extra.
  const allowedOrigins = env.WEB_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean);
  const nativeAppOrigins = ['https://localhost', 'capacitor://localhost'];
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin || /^http:\/\/localhost:\d+$/.test(origin) || nativeAppOrigins.includes(origin) || allowedOrigins.includes(origin)) cb(null, true);
      else cb(new Error('Not allowed by CORS'));
    },
  }));
  // Default 100kb is too tight for the few endpoints that carry a base64 image
  // (certificate template logo/signature, claim evidence) - raised globally because
  // a per-route override can't help: this parser runs before any router is mounted,
  // so it has already rejected an oversized body before a route-level one ever sees it.
  app.use(express.json({
    limit: '5mb',
    // Payment webhooks are authenticated by an HMAC over the exact bytes sent; a
    // re-serialised body would not match. Kept only for that prefix.
    verify: (req, _res, buf) => {
      if ((req as { url?: string }).url?.startsWith('/api/webhooks/')) (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    },
  }));
  app.use(parseAuth);

  app.get('/health', (_req, res) => res.json({ ok: true }));

  const api = Router();

  // The editable plan catalogue (super-admin console). Cached per instance for a
  // minute, so this is a no-op on all but ~one request a minute; a failed read
  // keeps the last good catalogue (or the code defaults) and never fails the request.
  api.use((_req, _res, next) => { ensureCatalog(prisma).then(() => next(), () => next()); });

  // Public auth routes
  // Phone-first sign-in (Option B): identify, code, chooser, session, signup.
  // Mounted before the legacy email+password router so its routes win on overlap.
  api.use('/auth', makeSignInRouter(prisma));
  api.use('/auth', makeAuthRouter(prisma));

  // "Book a demo" leads - the POST is public (the landing page is unauthenticated);
  // reads/triage inside the router are gated to super-admins. Mounted before the
  // global requireAuth so anonymous visitors can submit.
  api.use('/demo-requests', makeDemoRequestsRouter(prisma));

  // User feedback - POST is public (the public championship pages are unauthenticated and
  // a signed-in sender's id is captured opportunistically); reads/triage inside the router
  // are gated to super-admins. Mounted before the global requireAuth.
  api.use('/feedback', makeFeedbackRouter(prisma));

  // Public, view-only championship pages via a share token (Overview + Standings).
  // Mounted before requireAuth so anyone with the link can view without signing in.
  api.use('/public', makePublicRouter(prisma));

  // Reading an emailed invitation. Mounted before requireAuth because the recipient
  // has, by definition, not signed in yet - a link that demanded a session before it
  // would say what it was for would be indistinguishable from a phishing page.
  // Accepting is a different matter and sits below the gate (see makeInviteAcceptRouter).
  api.use('/public', makePublicInviteRouter(prisma));

  // Payment gateway webhooks (Razorpay). No session - authenticated by signature.
  api.use('/webhooks', makeRazorpayWebhookRouter(prisma));

  // Everything below requires authentication.
  api.use(requireAuth);
  // Daily activity for the growth dashboard's "Active users".
  api.use(trackUserActivity(prisma));

  const guards = makeGuards(prisma);

  // ----- Demo sandboxes - super-admin only (guards are inside the router) -----
  api.use('/demos', makeDemosRouter(prisma));

  // ----- "Fixtures are live" bulk email - super-admin only (guard inside the router) -----
  api.use('/platform/schedule-email', makeScheduleEmailRouter(prisma));

  // ----- Event setup from the standard workbook - super-admin only (guard inside) -----
  api.use('/event-setups', makeEventSetupRouter(prisma));

  // ----- Platform switches (plan enforcement) - super-admin only, guards inside -----
  api.use('/platform/settings', makePlatformSettingsRouter(prisma));
  // ----- EOS growth dashboard (monthly figures, targets, milestones) - super-admin only, guard inside -----
  api.use('/platform/growth', makeGrowthRouter(prisma));
  // ----- Plans, prices, features, add-ons, coupons; set any org/user/event's plan - super-admin only -----
  api.use('/platform/billing', makePlansAdminRouter(prisma));

  // ----- Award catalogue + sport mapping - super-admin only, guard inside -----
  api.use('/platform/award-types', makeAwardTypesAdminRouter(prisma));

  // ----- Event photo carousel (public Overview) - super-admin only, guard inside -----
  api.use('/platform/event-photos', makeEventPhotosRouter(prisma));

  // ----- "Me"-scoped read endpoints (resolved from the authenticated user) -----
  api.use('/', makeMeRouter(prisma));

  // ----- Notifications - global per-user feed + bell (visibility is championship-scoped) -----
  api.use('/', makeNotificationsRouter(prisma));

  // ----- Users - scoped create/edit + bulk import (see users.routes) -----
  api.use('/users', makeUsersRouter(prisma));

  // ----- Phase 1: platform setup (generic CRUD) - writes are super-admin only -----
  api.use('/permissions', makeCrudRouter(prisma.permissions, {
    name: 'Permission', createSchema: createPermissionSchema, updateSchema: updatePermissionSchema,
    orderBy: { code: 'asc' }, writeGuards: [requireSuperAdmin],
  }));
  api.use('/roles', makeCrudRouter(prisma.roles, {
    name: 'Role', createSchema: createRoleSchema, updateSchema: updateRoleSchema,
    orderBy: { name: 'asc' }, writeGuards: [requireSuperAdmin],
  }));
  api.use('/sports', makeCrudRouter(prisma.sports, {
    name: 'Sport', createSchema: createSportSchema, updateSchema: updateSportSchema,
    orderBy: { name: 'asc' }, writeGuards: [requireSuperAdmin],
  }));
  // DISCIPLINES: the platform catalogue (championship_id null) plus each event's own;
  // an organiser's custom discipline is offered only in its own event.
  const eventOfDiscipline = async (id: string) =>
    (await prisma.disciplines.findUnique({ where: { id }, select: { championship_id: true } }))?.championship_id ?? null;
  // An event's own discipline belongs to one sport, so that sport's organiser may
  // add and edit it.
  const disciplineOfEvent = async (id: string) => {
    const d = await prisma.disciplines.findUnique({ where: { id }, select: { championship_id: true, sport_id: true } });
    return d?.championship_id ? { championshipId: d.championship_id, sportId: d.sport_id } : null;
  };
  const eventManager = guards.sportCrudGuard({
    body: async (req) => {
      const current = req.params.id ? await disciplineOfEvent(req.params.id) : null;
      const championshipId = req.body?.championship_id ?? current?.championshipId;
      const sportId = req.body?.sport_id ?? current?.sportId;
      return championshipId && sportId ? { championshipId, sportId } : null;
    },
    byId: disciplineOfEvent,
  });
  // The catalogue stays super-admin only; an event's own discipline is its organisers'.
  const disciplineCreateGuard: RequestHandler = (req, res, next) =>
    (req.body?.championship_id ? eventManager : requireSuperAdmin)(req, res, next);
  const disciplineWriteGuard: RequestHandler = asyncHandler(async (req, res, next) => {
    const eventId = await eventOfDiscipline(req.params.id);
    return (eventId ? eventManager : requireSuperAdmin)(req, res, next);
  });
  // `?championship_id=` adds that event's own to the catalogue; a super admin may ask
  // for `?all=1` to see every event's too.
  api.get('/disciplines', asyncHandler(async (req, res) => {
    const sportId = typeof req.query.sport_id === 'string' ? req.query.sport_id : undefined;
    const eventId = typeof req.query.championship_id === 'string' ? req.query.championship_id : undefined;
    const everything = req.query.all === '1' && !!req.user?.isSuperAdmin;
    const { take, skip } = parsePaging(req.query);
    const rows = await prisma.disciplines.findMany({
      where: {
        ...(sportId ? { sport_id: sportId } : {}),
        ...(everything ? {} : { OR: [{ championship_id: null }, ...(eventId ? [{ championship_id: eventId }] : [])] }),
      },
      orderBy: { display_order: 'asc' },
      take, skip,
    });
    res.json(rows);
  }));
  api.use('/disciplines', makeCrudRouter(prisma.disciplines, {
    name: 'Discipline', createSchema: createDisciplineSchema, updateSchema: updateDisciplineSchema,
    listFilters: ['sport_id'], orderBy: { display_order: 'asc' },
    writeGuards: [disciplineWriteGuard], createGuards: [disciplineCreateGuard],
  }));
  api.use('/tournament-formats', makeCrudRouter(prisma.tournament_formats, {
    name: 'Tournament format', createSchema: createFormatSchema, updateSchema: updateFormatSchema,
    orderBy: { name: 'asc' }, writeGuards: [requireSuperAdmin],
  }));
  // Organizations - open reads, except the member list (its own people only); any user
  // can create (becomes owner); member management requires an owner/admin (see organizations.routes).
  // An archived organisation is read-only across every router that lives under it.
  api.use('/organizations/:id', blockOrgWritesWhenArchived(prisma));
  api.use('/teams/:id', blockTeamWritesWhenArchived(prisma));
  api.use('/organizations', makeOrganizationsRouter(prisma));

  // An archived event is read-only: every write under /championships/:id - invitations,
  // roles, officials, setup - is refused here, ahead of the routers that would do it.
  api.use('/championships/:id', blockWritesToArchived(prisma));
  // Fixtures and draws belong to an event without living under its URL, so they get
  // the same guard - no generating, regenerating, rescoring or (un)locking. Mounted
  // here, ahead of every router that writes to them, including the generic CRUD ones.
  api.use('/fixtures/:id', blockFixtureWritesToArchived(prisma));
  api.use('/tournament-disciplines/:id', blockDrawWritesToArchived(prisma));

  // Plan gates on the generic setup/schedule resources (formats, tournaments per
  // event, disciplines per sport, manual fixture changes). Mounted ahead of the
  // CRUD routers below so those stay generic; each is a no-op unless the request
  // touches what it gates.
  const planGuards = makeEventPlanGuards(prisma);
  api.post('/tournament-sports', planGuards.tournamentSportCreate);
  api.patch('/tournament-sports/:id', planGuards.tournamentSportUpdate);
  api.post('/tournament-disciplines', planGuards.tournamentDisciplineCreate);
  api.patch('/tournament-disciplines/:id', planGuards.tournamentDisciplineUpdate);
  api.post('/fixtures', planGuards.fixtureCreate);
  api.patch('/fixtures/:id', planGuards.fixtureUpdate);
  api.delete('/fixtures/:id', planGuards.fixtureDelete);
  // Event-level awards (above match level) are a plan capability.
  api.put('/championships/:id/awards', planGuards.eventCapability('event_awards'));
  api.post('/championships/:id/award-types', planGuards.eventCapability('event_awards'));
  api.patch('/championships/:id/award-types/:typeId', planGuards.eventCapability('event_awards'));

  // ----- Phase 2: championship creation - setup-resource writes require the championship's organiser -----
  api.use('/championships', makeEventsRouter(prisma));
  api.use('/championship-templates', makeChampionshipTemplatesRouter(prisma));
  // Standings (materialized tables + scoring rules) - also under /championships/:id.
  api.use('/championships', makeStandingsRouter(prisma));
  // Awards above match level + the event's own award types - organisers only, guard inside.
  api.use('/championships', makeChampionshipAwardsRouter(prisma));
  // Organisers adding a player to an entered team on the day.
  api.use('/championships', makeEventPlayersRouter(prisma));
  // Matrix import (sections × sport/discipline) - builds the whole setup from a sheet.
  api.use('/championships', makeMatrixImportRouter(prisma));
  // City search for the city pickers (geo_cities, loaded from GeoNames).
  api.use('/geo', makeGeoRouter(prisma));
  api.use('/venues', makeVenuesRouter(prisma));
  api.use('/venue-grounds', makeVenueGroundsRouter(prisma));
  api.use('/tournaments', makeCrudRouter(prisma.tournaments, {
    name: 'Tournament', createSchema: createTournamentSchema, updateSchema: updateTournamentSchema,
    listFilters: ['championship_id'], orderBy: { created_at: 'desc' },
    writeGuards: [guards.championshipCrudGuard({ body: async (req) => req.body?.championship_id, byId: guards.resolvers.championshipOfTournament })],
  }));
  // The FKs into a tournament_discipline (fixtures, team_entries) are NoAction, so
  // deleting a setup-phase sport/discipline first clears what points at it. Removing
  // fixtures cascades to fixture_awards; team_entries are enrollment links. standings
  // hold only a loose scope_id (no FK) so they don't block.
  const clearDisciplineRefs = async (disciplineIds: string[]) => {
    if (disciplineIds.length === 0) return;
    // Never silently wipe real results: block if any fixture has been played/scored.
    const played = await prisma.fixtures.count({
      where: {
        tournament_discipline_id: { in: disciplineIds },
        OR: [{ status: { in: ['completed', 'walkover', 'bye'] } }, { home_score: { not: null } }, { away_score: { not: null } }],
      },
    });
    if (played > 0) throw new BusinessRuleError('There are completed or scored matches here - remove or void those results before deleting.');
    await prisma.$transaction([
      prisma.fixtures.deleteMany({ where: { tournament_discipline_id: { in: disciplineIds } } }),
      prisma.team_entries.deleteMany({ where: { tournament_discipline_id: { in: disciplineIds } } }),
    ]);
  };
  api.use('/tournament-sports', makeCrudRouter(prisma.tournament_sports, {
    name: 'Tournament sport', createSchema: createTournamentSportSchema, updateSchema: updateTournamentSportSchema,
    listFilters: ['tournament_id', 'sport_id'], orderBy: { display_order: 'asc' },
    // Sport-aware: a sport organiser adds and edits their own sports here. The body
    // names where the row is (or is going): its tournament and its sport, each
    // defaulting to the row's current one on an edit.
    writeGuards: [guards.sportCrudGuard({
      body: async (req) => {
        const current = req.params.id ? await prisma.tournament_sports.findUnique({ where: { id: req.params.id }, select: { tournament_id: true, sport_id: true } }) : null;
        const tournamentId = req.body?.tournament_id ?? current?.tournament_id;
        const sportId = req.body?.sport_id ?? current?.sport_id;
        const championshipId = await guards.resolvers.championshipOfTournament(tournamentId);
        return championshipId && sportId ? { championshipId, sportId } : null;
      },
      byId: guards.resolvers.sportOfTournamentSport,
    })],
    beforeDelete: async (id) => {
      const disciplines = await prisma.tournament_disciplines.findMany({ where: { tournament_sport_id: id }, select: { id: true } });
      await clearDisciplineRefs(disciplines.map((d) => d.id));
      await prisma.tournament_disciplines.deleteMany({ where: { tournament_sport_id: id } });
    },
  }));
  api.use('/tournament-disciplines', makeCrudRouter(prisma.tournament_disciplines, {
    name: 'Tournament discipline', createSchema: createTournamentDisciplineSchema, updateSchema: updateTournamentDisciplineSchema,
    listFilters: ['tournament_sport_id', 'discipline_id'], orderBy: { display_order: 'asc' },
    include: { disciplines: true }, // so the UI can show each discipline's own name

    writeGuards: [guards.sportCrudGuard({ body: async (req) => guards.resolvers.sportOfTournamentSport(req.body?.tournament_sport_id), byId: guards.resolvers.sportOfTournamentDiscipline })],
    beforeDelete: async (id) => { await clearDisciplineRefs([id]); },
  }));

  // ----- Phase 3: enrollment, invitations & role assignment -----
  api.use('/', makeEnrollmentRouter(prisma));
  api.use('/', makeInvitationsRouter(prisma));
  api.use('/', makeUserInvitationsRouter(prisma));
  // Accepting an emailed invitation: the signed-in user is who joins.
  api.use('/', makeInviteAcceptRouter(prisma));

  // ----- Phase 4: teams & rosters -----
  api.use('/', makeTeamsRouter(prisma));

  // ----- Phase 5: fixtures -----
  api.use('/', makeFixturesRouter(prisma));
  api.use('/', makeAthleticsRouter(prisma));
  api.use('/', makeStandingsTablesRouter(prisma));
  api.use('/', makeScoringFormatsRouter(prisma));

  // ----- Records, certificates, people and reports (lifted from the wave branch) -----

  // The subscription gate. Declared before anything it guards, because a gate has
  // to be mounted ahead of the router it stands in front of - Express matches in
  // mount order, and a guard added afterwards would never run.
  const ents = makeEntitlementGuards(prisma);

  /** Gate on the organisation named in the path, not on the caller's own. */
  const orgParam = { organizationIdFrom: (req: any) => req.params.id as string | undefined };

  /**
   * Land any plan change that has come due for this caller, before the snapshot
   * is taken.
   *
   * A downgrade is scheduled for the end of a paid period, and the API has no
   * long-lived process to fire a timer on - it runs as a Lambda. So the change
   * is applied lazily, on the read that would otherwise report a stale tier.
   * This is that read: the shell fetches it once per session, which makes it the
   * earliest point at which a stale plan could be seen.
   *
   * Scoped to the caller, and a no-op when nothing is due - one indexed query
   * against a partial index. Errors are swallowed: a sweep that fails must not
   * take the whole workspace down with it, and /billing/sweep is the safety net.
   */
  const landDuePlanChanges: RequestHandler = (req, _res, next) => {
    if (!req.user) return next();
    // Two passes, not one scope with both ids: the scope ANDs its fields, and no
    // subscription row carries a user id AND an org id, so a combined scope
    // matched nothing and the institution's plan was never landed here.
    const orgId = req.user.organizationId;
    Promise.all([
      applyDuePlanChanges(prisma, { userId: req.user.id }),
      orgId ? applyDuePlanChanges(prisma, { organizationId: orgId }) : Promise.resolve([]),
    ])
      .then(() => next())
      .catch(() => next());
  };

  // What this caller's subscription makes available, on both ladders. The shell
  // renders every lock from this one payload rather than asking per capability.
  api.get('/me/entitlements', landDuePlanChanges, ents.readSnapshot);

  // ----- Plans, checkout, invoices - both ladders (guards are inside) -----
  api.use('/billing', makeBillingRouter(prisma));

  // Mounted under /organizations because every route is institution-scoped.
  //
  // Importing a roll from a file is a paid capability; adding people one at a time
  // is not. The gate goes on the import paths only, so a free organisation is
  // never locked out of having members - just out of the bulk route to them.
  api.use('/organizations/:id/people/import', ents.requireCapability('bulk_player_upload', orgParam));
  api.use('/organizations', makePeopleRouter(prisma));

  // Role grants inside an organisation, and the catalogue the matrix is generated
  // from. Mounted at the root because its paths are already fully qualified.
  api.use('/', makeOrgRolesRouter(prisma));

  // ----- Organisation verification: the org asks, the platform answers -----
  // Mounted at the root because it serves both sides - /organizations/:id/... for the
  // institution and /verification-requests for the platform queue.
  api.use('/', makeVerificationRequestsRouter(prisma));

  // The audit trail. 864 entries were already being written with nothing to read them.
  api.use('/organizations/:id/audit', ents.requireCapability('audit_logs', orgParam));
  api.use('/', makeAuditRouter(prisma));

  // Campuses and units - the concrete scopes a campus_unit role is granted against,
  // and the entrants of an intra-organisation championship.
  //
  // NOT gated as a whole path any more. `multi_campus` means "more than one campus",
  // and blanket-gating the route made reading the structure a paid feature: placing
  // a player in a department, naming a team's campus and listing an intra event's
  // entrants all read this tree, so a free organisation could not see the shape of
  // itself. The capability is now asserted where it actually applies - creating a
  // SECOND campus - inside the handler, which is also the only place that can tell
  // whether this is the second one.
  api.use('/organizations', makeOrgUnitsRouter(prisma));
  api.use('/organizations', makeOrgEventsRouter(prisma));
  api.use('/organizations', makeOrgDashboardRouter(prisma));

  // The permanent record - lifetime timeline + achievements, READ ONLY. A timeline
  // entry changes only by correcting the locked result behind it.
  api.use('/', makeRecordsRouter(prisma));

  // The controlled half of a sports profile, kept apart from the verified half so
  // an edit can never reach a locked record.
  api.use('/', makeProfileRouter(prisma));

  // Leadership reporting. The impact report is handed the SAME builders the report
  // tabs use, so a board pack and the screen it was promised on cannot disagree.
  //
  // Gated on the subscription as well as on the permission. Until now the padlock
  // on the Reports nav item was the only thing standing between an unentitled org
  // and the whole report - which is to say, nothing at all, since the route was
  // reachable by typing the URL. The permission gate inside each handler still
  // applies; this asks the prior question of whether the tenant has it to permit.
  const reportsRouter = makeReportsRouter(prisma);
  api.use('/organizations/:id/reports', ents.requireCapability('advanced_reports', orgParam));
  api.use('/organizations/:id/report-jobs', ents.requireCapability('advanced_reports', orgParam));
  api.use('/', reportsRouter);
  // Benchmarking is its own capability one tier higher: comparing yourself against
  // peer institutions is a different product from reporting on yourself.
  api.use('/organizations/:id/reports/benchmark', ents.requireCapability('benchmarking', orgParam));
  api.use('/', makeBenchmarkRouter(prisma));
  api.use('/', makeImpactRouter(prisma, makeImpactBuilder(prisma, (reportsRouter as any).builders)));

  // Certificates. Public verification lives in the public router above.
  api.use('/', makeCertificatesRouter(prisma));

  // External achievement claims.
  api.use('/', makeClaimsRouter(prisma));


  app.use('/api', api);
  app.use(makeErrorHandler(prisma));
  return app;
}
