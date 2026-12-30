import { Router } from 'express';
import { STANDINGS_AGG_SCOPE, type StandingsAggScope } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { NotFoundError } from '../../shared/errors.js';
import { readStandings, readStandingsBreakdown, countCompletedMatches, standingsUpdatedAt } from '../standings/standings.service.js';
import { listChampionshipFixtures } from '../championships/fixtures-list.js';
import { drawView, loadDraw, viewerDrawView } from '../athletics/athletics.service.js';
import { verifyShareToken } from './share-token.js';
import { verifySignature, type CertificateFacts } from '../certificates/certificates.service.js';
import { equalsIgnoreCase } from '../../shared/exact-ci.js';
import { planCatalogPayload } from '../billing/billing.routes.js';
import { listPublicPhotosSafe } from '../event-photos/event-photos.service.js';
import { readHiddenSections } from '../championships/hidden-sections.js';

// Unauthenticated, view-only championship pages reachable via a share token. Mounted
// BEFORE the global requireAuth. Only the read-only Overview + Standings are exposed,
// and only data a spectator would already see (no contact details).
export function makePublicRouter(prisma: Prisma): Router {
  const router = Router();

  // Resolve the token to a championship id, or 404 (never reveal whether the id exists).
  // An archived event is withdrawn from public view, so its links 404 the same way -
  // and work again if it is retrieved, since the token itself never changes.
  const resolve = async (token: string): Promise<string> => {
    const id = verifyShareToken(token);
    if (!id) throw new NotFoundError('Shared championship');
    const champ = await prisma.championships.findUnique({ where: { id }, select: { archived_at: true } });
    if (!champ || champ.archived_at) throw new NotFoundError('Shared championship');
    return id;
  };

  // The live plan catalogue for the marketing site's pricing page. Public: prices
  // are published. Offered plans and on-sale add-ons only.
  // A section a super admin has hidden is gone from the public page too.
  const assertShown = async (id: string, section: string) => {
    if ((await readHiddenSections(prisma, id) as string[]).includes(section)) throw new NotFoundError('Section');
  };

  router.get('/plans', asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(await planCatalogPayload(prisma));
  }));

  // Overview: championship header + sports + headline counts + carousel photos.
  router.get('/championships/:token/overview', asyncHandler(async (req, res) => {
    const id = await resolve(req.params.token);
    const draw = { tournament_disciplines: { tournament_sports: { tournaments: { championship_id: id } } } };
    const [champ, organizations, fixtures, completed_matches, sports, photos] = await Promise.all([
      prisma.championships.findUnique({
        where: { id },
        select: { id: true, name: true, slug: true, description: true, venue: true, start_date: true, end_date: true, status: true },
      }),
      prisma.championship_organizations.count({ where: { championship_id: id, status: 'approved' } }),
      // Draft athletics races aren't public yet.
      prisma.fixtures.count({ where: { ...draw, NOT: { athletics_heats: { athletics_rounds: { status: 'draft' } } } } }),
      countCompletedMatches(prisma, id),
      prisma.tournament_sports.findMany({
        where: { tournaments: { championship_id: id } },
        select: { sports: { select: { name: true, icon: true } } },
        orderBy: { display_order: 'asc' },
      }),
      listPublicPhotosSafe(prisma, id),
    ]);
    if (!champ) throw new NotFoundError('Shared championship');
    // Distinct sports in declared order.
    const sportList = [...new Map(sports.filter((s) => s.sports).map((s) => [s.sports!.name, s.sports])).values()];
    res.json({ championship: champ && { ...champ, hidden_sections: await readHiddenSections(prisma, id) }, sports: sportList, stats: { organizations, fixtures, completed_matches }, photos });
  }));

  // Standings for a scope (same shape + ranking the spectator view uses).
  router.get('/championships/:token/standings', asyncHandler(async (req, res) => {
    const id = await resolve(req.params.token);
    await assertShown(id, 'standings');
    const scope = (req.query.scope as StandingsAggScope) || 'championship';
    if (!STANDINGS_AGG_SCOPE.includes(scope)) throw new NotFoundError('Scope');
    const scopeId = scope === 'championship' ? null : (req.query.scopeId as string | undefined) ?? null;
    if (scope !== 'championship' && !scopeId) { res.json({ scope, scope_id: null, standings: [] }); return; }
    const standings = await readStandings(prisma, id, scope, scopeId);
    const completed_matches = await countCompletedMatches(prisma, id, scope, scopeId);
    res.json({ scope, scope_id: scopeId, standings, completed_matches, updated_at: await standingsUpdatedAt(prisma, id) });
  }));

  // Per-event breakdown for one org (same shape as the authed route) - drives the
  // expandable standings row on the public share page.
  router.get('/championships/:token/standings/breakdown', asyncHandler(async (req, res) => {
    const id = await resolve(req.params.token);
    await assertShown(id, 'standings');
    const scope = (req.query.scope as StandingsAggScope) || 'championship';
    if (!STANDINGS_AGG_SCOPE.includes(scope)) throw new NotFoundError('Scope');
    const scopeId = scope === 'championship' ? null : (req.query.scopeId as string | undefined) ?? null;
    // `entityId` is the contingent key - a unit id in an intra championship, an
    // organisation id in an inter one. `orgId` stays accepted as the old name so a
    // client mid-deploy keeps working; the two mean the same thing for every
    // inter-organisation event, which is all the old clients ever asked about.
    const entityId = (req.query.entityId ?? req.query.orgId) as string | undefined;
    if (!entityId) throw new NotFoundError('Competitor');
    if (scope !== 'championship' && !scopeId) { res.json({ events: [] }); return; }
    const events = await readStandingsBreakdown(prisma, id, scope, scopeId, entityId);
    res.json({ events });
  }));

  // All fixtures (powers the Schedule + Results tabs - same shape the spectator gets).
  router.get('/championships/:token/fixtures', asyncHandler(async (req, res) => {
    const id = await resolve(req.params.token);
    res.json(await listChampionshipFixtures(prisma, id));
  }));

  // One athletics event's published start lists and official results.
  router.get('/championships/:token/athletics/:tdId', asyncHandler(async (req, res) => {
    const id = await resolve(req.params.token);
    const ctx = await loadDraw(prisma, req.params.tdId);
    if (ctx.championshipId !== id) throw new NotFoundError('Athletics event');
    res.json(viewerDrawView(await drawView(prisma, ctx)));
  }));

  // Tournament/sport options so the public standings can offer the same filters.
  router.get('/championships/:token/draws', asyncHandler(async (req, res) => {
    const id = await resolve(req.params.token);
    const draws = await prisma.tournament_disciplines.findMany({
      where: { tournament_sports: { tournaments: { championship_id: id } } },
      select: { tournament_sports: { select: { sports: { select: { id: true, name: true } }, tournaments: { select: { id: true, name: true } } } } },
    });
    res.json(draws);
  }));

  // Public sports profile card - reachable with no account, same reasoning as
  // certificate verification below: a profile someone deliberately made public is
  // only actually public if a stranger with no login can open it.
  //
  // Gated on the SUBJECT's own `public_profile` choice, not the viewer's - unlike
  // /people/:userId/profile (shared-institution only), this is the one profile
  // view where "who's asking" does not matter at all.
  //
  // 404 whether the handle does not exist or exists but is private, matching
  // resolve()'s share-token pattern above - a stranger can never tell which.
  //
  // v1 ships one fixed set of fields (identity + the verified record); letting the
  // owner choose per-field is tracked as follow-up, not built here. Never their
  // contact details, and never anyone else's data (no roster, no opponents).
  //
  // `public_stats` is a second, narrower gate UNDER `public_profile`: the identity
  // card (name/tagline/handle/sports) needs only public_profile, but the verified
  // record (win/loss, medals, achievements) needs public_stats too - someone can
  // want a public "business card" without broadcasting their whole playing record
  // to any stranger with the link. Previously this column was read and written by
  // /me/identity and /me/privacy but checked by nothing - it stored a value that
  // changed nothing. This is the one place that value now actually does something.
  router.get('/profiles/:handle', asyncHandler(async (req, res) => {
    const user = await prisma.users.findFirst({
      where: { handle: equalsIgnoreCase(req.params.handle) },
      select: {
        id: true, name: true, handle: true, tagline: true, preferred_sports: true,
        avatar_url: true, sportagon_id: true, officiates: true,
        email_verified_at: true, phone_verified_at: true,
        profile_privacy: { select: { public_profile: true, public_stats: true } },
      },
    });
    if (!user?.profile_privacy?.public_profile) throw new NotFoundError('Public profile');

    const base = {
      name: user.name,
      handle: user.handle,
      sportagon_id: user.sportagon_id,
      tagline: user.tagline,
      avatar_url: user.avatar_url,
      preferred_sports: user.preferred_sports,
      officiates: user.officiates,
      verified_contact: !!(user.email_verified_at && user.phone_verified_at),
    };

    if (!user.profile_privacy.public_stats) { res.json(base); return; }

    // The verified record only - same LIVE filter records.routes.ts uses.
    // Provisional (unlocked) results have no business in front of a stranger.
    const [entries, achievements] = await Promise.all([
      prisma.lifetime_entries.findMany({
        where: { user_id: user.id, superseded_at: null },
        select: { detail: true },
      }),
      prisma.achievements.findMany({
        where: { user_id: user.id, superseded_at: null },
        orderBy: [{ occurred_on: 'desc' }, { created_at: 'desc' }],
        select: { medal: true, kind: true, title: true, occurred_on: true, detail: true },
      }),
    ]);

    const medals = { gold: 0, silver: 0, bronze: 0 };
    let awards = 0;
    for (const a of achievements) {
      if (a.medal && a.medal in medals) medals[a.medal as keyof typeof medals] += 1;
      if (a.kind === 'award') awards += 1;
    }
    const outcomes = { won: 0, lost: 0, drew: 0 };
    for (const e of entries) {
      const outcome = (e.detail as { outcome?: string } | null)?.outcome;
      if (outcome && outcome in outcomes) outcomes[outcome as keyof typeof outcomes] += 1;
    }

    res.json({
      ...base,
      stats: {
        events: entries.length,
        ...outcomes,
        medals,
        total_medals: medals.gold + medals.silver + medals.bronze,
        awards,
      },
      achievements: achievements.map((a) => ({
        title: a.title,
        medal: a.medal,
        date: a.occurred_on,
        sport: (a.detail as { sport?: string } | null)?.sport ?? null,
      })),
    });
  }));

  // Certificate verification (J4-E8).
  //
  // The whole point of a certificate is that a STRANGER can check it - an employer, a
  // selector, another institution - with no account and no trust in the PDF they were
  // handed. So this is public, and it answers from the signed facts rather than from
  // anything the holder supplies.
  //
  // It always returns 200 with a verdict, never 404 for an unknown token: a 404 would
  // let somebody probe for which tokens exist, and "not a certificate we issued" is
  // itself the answer a verifier wants.
  router.get('/certificates/:token', asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const cert = await prisma.certificates.findUnique({
      where: { token: req.params.token },
      select: {
        id: true, serial: true, recipient_name: true, issued_at: true, payload: true, signature: true,
        revoked_at: true, revoked_reason: true, superseded_at: true,
        organizations: { select: { name: true, verified: true } },
        championships: { select: { name: true } },
      },
    });

    if (!cert) {
      return void res.json({ verdict: 'unknown', message: 'No certificate matches this code. It was not issued through Sportagon.' });
    }

    const facts = cert.payload as unknown as CertificateFacts;
    // Recomputed from the stored facts, so a row edited directly in the database fails
    // here rather than verifying. This is what makes the badge mean something.
    const intact = verifySignature(facts, cert.signature);

    const verdict = !intact ? 'tampered'
      : cert.revoked_at ? 'revoked'
        : cert.superseded_at ? 'superseded'
          : 'authentic';

    // Every scan is logged, and the table is append-only - the page claims the record
    // is immutable, so it has to be. Best-effort: a logging failure must not stop a
    // verifier getting their answer.
    prisma.certificate_verifications.create({
      data: {
        certificate_id: cert.id, outcome: verdict,
        ip: req.ip ?? null, user_agent: (req.get('user-agent') ?? '').slice(0, 400),
      },
    }).catch((err) => console.error('[certificates] verification log failed', err));

    res.json({
      verdict,
      message: {
        authentic: 'This certificate has been verified and is valid.',
        revoked: 'This certificate was withdrawn by the issuing institution.',
        superseded: 'The result behind this certificate was later corrected, so it has been superseded.',
        tampered: 'The details on this certificate do not match what was issued.',
      }[verdict],
      certificate: {
        serial: cert.serial,
        recipient: cert.recipient_name,
        event: cert.championships?.name ?? facts?.championship_name ?? null,
        sport: facts?.sport ?? null,
        title: facts?.title ?? null,
        // Award certificates only: where it was won, and the team for a team award.
        scope: facts?.scope ?? null,
        team: facts?.team ?? null,
        issued_on: cert.issued_at,
        issued_by: cert.organizations?.name ?? null,
        issuer_verified: cert.organizations?.verified ?? false,
      },
      // Named so the page can show "Digital signature · Verified" truthfully.
      signature_valid: intact,
      ...(cert.revoked_at ? { withdrawn_on: cert.revoked_at, reason: cert.revoked_reason } : {}),
      verified_at: new Date().toISOString(),
    });
  }));


  return router;
}
