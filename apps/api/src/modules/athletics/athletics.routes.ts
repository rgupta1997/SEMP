import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  ATHLETICS_EVENTS, athleticsDrawSchema, athleticsEntryPatchSchema, athleticsEventTypeSchema, athleticsPublishSchema,
  athleticsRoundsSchema, athleticsSettingsSchema, heatSaveSchema, readAthleticsSettings, ROUND_LABEL, type AthleticsRoundType,
} from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { makeGuards } from '../../http/middleware/permissions.js';
import { BusinessRuleError, NotFoundError } from '../../shared/errors.js';
import { assertNotArchived } from '../championships/championship-archive.service.js';
import { AUDIT_ACTIONS, audit } from '../iam/audit.service.js';
import {
  clearRound, drawRound, drawView, loadDraw, loadRound, saveRounds, setPublished, swapSlots, syncEntries, viewerDrawView,
} from './athletics.service.js';
import { heatView, saveHeat } from './scoring.service.js';

const swapSchema = z.object({ a: z.string().uuid(), b: z.string().uuid() });
// Only the fields sent change; the rest keep their stored values.
const settingsPatchSchema = athleticsSettingsSchema.partial();

export function makeAthleticsRouter(prisma: Prisma): Router {
  const router = Router();
  const guards = makeGuards(prisma);
  const drawOrganiser = guards.sportManager((req) => guards.resolvers.sportOfTournamentDiscipline(req.params.id));
  const tdOfRound = async (id: string) => (await prisma.athletics_rounds.findUnique({ where: { id }, select: { tournament_discipline_id: true } }))?.tournament_discipline_id;
  const roundOrganiser = guards.sportManager(async (req) => guards.resolvers.sportOfTournamentDiscipline(await tdOfRound(req.params.roundId)));
  const tdOfEntry = async (id: string) => (await prisma.athletics_entries.findUnique({ where: { id }, select: { tournament_discipline_id: true } }))?.tournament_discipline_id;
  const entryOrganiser = guards.sportManager(async (req) => guards.resolvers.sportOfTournamentDiscipline(await tdOfEntry(req.params.entryId)));
  const eventManager = guards.championshipManager(async (req) => req.params.eventId);

  const target = (ctx: { id: string; disciplineName: string }) => ({ type: 'tournament_disciplines', id: ctx.id, label: ctx.disciplineName });
  const roundDraw = async (roundId: string) => loadDraw(prisma, (await tdOfRound(roundId))!);

  // Everything the organiser screen needs for one draw.
  router.get('/tournament-disciplines/:id/athletics', asyncHandler(async (req, res) => {
    const view = await drawView(prisma, await loadDraw(prisma, req.params.id));
    // Draft start lists are the organiser's working copy: others see them once published.
    const u = req.user!;
    const sport = await guards.resolvers.sportOfTournamentDiscipline(req.params.id);
    const manages = u.isSuperAdmin || (!!sport && await guards.managesSport(u.id, sport.championshipId, sport.sportId));
    res.json(manages ? view : viewerDrawView(view));
  }));

  // Event-owned discipline with an unrecognised name: say which athletics event it is.
  router.put('/tournament-disciplines/:id/athletics/event', drawOrganiser, validateBody(athleticsEventTypeSchema), asyncHandler(async (req, res) => {
    const ctx = await loadDraw(prisma, req.params.id);
    await assertNotArchived(prisma, ctx.championshipId);
    if (!ctx.eventOwned) throw new BusinessRuleError('This is a platform event; its type is fixed.');
    const def = ATHLETICS_EVENTS.find((e) => e.key === req.body.event_key);
    if (!def) throw new NotFoundError('Athletics event');
    const data = {
      event_key: def.key, scoring_type: def.scoringType, event_group: def.group, lane_based: def.laneBased,
      wind_applicable: def.windApplicable, single_final: !!def.singleFinal, field_size: def.fieldSize ?? null,
    };
    await prisma.athletics_disciplines.upsert({
      where: { discipline_id: ctx.disciplineId! }, create: { discipline_id: ctx.disciplineId!, ...data }, update: { ...data, updated_at: new Date() },
    });
    res.json(await drawView(prisma, await loadDraw(prisma, ctx.id)));
  }));

  router.post('/tournament-disciplines/:id/athletics/entries/sync', drawOrganiser, asyncHandler(async (req, res) => {
    const ctx = await loadDraw(prisma, req.params.id);
    await assertNotArchived(prisma, ctx.championshipId);
    const result = await syncEntries(prisma, ctx);
    res.json({ ...result, view: await drawView(prisma, ctx) });
  }));

  router.patch('/athletics/entries/:entryId', entryOrganiser, validateBody(athleticsEntryPatchSchema), asyncHandler(async (req, res) => {
    const ctx = await loadDraw(prisma, (await tdOfEntry(req.params.entryId))!);
    await assertNotArchived(prisma, ctx.championshipId);
    const { seed_value, bib, status } = req.body as z.infer<typeof athleticsEntryPatchSchema>;
    await prisma.athletics_entries.update({
      where: { id: req.params.entryId },
      data: {
        ...(seed_value !== undefined ? { seed_value } : {}),
        ...(bib !== undefined ? { bib: bib || null } : {}),
        ...(status ? { status } : {}),
        updated_at: new Date(),
      },
    });
    res.json({ ok: true });
  }));

  router.put('/tournament-disciplines/:id/athletics/rounds', drawOrganiser, validateBody(athleticsRoundsSchema), asyncHandler(async (req, res) => {
    const ctx = await loadDraw(prisma, req.params.id);
    await assertNotArchived(prisma, ctx.championshipId);
    const plan = req.body.rounds as z.infer<typeof athleticsRoundsSchema>['rounds'];
    await saveRounds(prisma, ctx, plan);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.athleticsRoundsSaved, target: target(ctx), championshipId: ctx.championshipId,
      summary: `Set the rounds for ${ctx.disciplineName}: ${plan.map((r) => `${ROUND_LABEL[r.round_type]} (${r.races})`).join(', ')}`,
    });
    res.json(await drawView(prisma, ctx));
  }));

  router.post('/athletics/rounds/:roundId/draw', roundOrganiser, validateBody(athleticsDrawSchema), asyncHandler(async (req, res) => {
    const ctx = await roundDraw(req.params.roundId);
    await assertNotArchived(prisma, ctx.championshipId);
    const round = await loadRound(prisma, req.params.roundId);
    const done = await drawRound(prisma, ctx, round, req.body.mode);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.athleticsStartListDrawn, target: target(ctx), championshipId: ctx.championshipId,
      summary: `Drew ${ctx.disciplineName} ${ROUND_LABEL[round.round_type as AthleticsRoundType].toLowerCase()} into ${done.races} race${done.races === 1 ? '' : 's'} (${done.mode === 'seeded' ? 'by seed' : 'at random'})`,
    });
    res.json(await drawView(prisma, ctx));
  }));

  router.post('/athletics/rounds/:roundId/clear', roundOrganiser, asyncHandler(async (req, res) => {
    const ctx = await roundDraw(req.params.roundId);
    await assertNotArchived(prisma, ctx.championshipId);
    const round = await loadRound(prisma, req.params.roundId);
    if (round.status !== 'draft') throw new BusinessRuleError('Unpublish the start lists before clearing them.');
    await clearRound(prisma, round);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.athleticsStartListCleared, target: target(ctx), championshipId: ctx.championshipId,
      summary: `Cleared the ${ctx.disciplineName} ${ROUND_LABEL[round.round_type as AthleticsRoundType].toLowerCase()} start lists`,
    });
    res.json(await drawView(prisma, ctx));
  }));

  router.post('/athletics/rounds/:roundId/publish', roundOrganiser, validateBody(athleticsPublishSchema), asyncHandler(async (req, res) => {
    const ctx = await roundDraw(req.params.roundId);
    await assertNotArchived(prisma, ctx.championshipId);
    const round = await loadRound(prisma, req.params.roundId);
    await setPublished(prisma, round, req.body.published);
    const name = ROUND_LABEL[round.round_type as AthleticsRoundType].toLowerCase();
    await audit(prisma, req, {
      action: req.body.published ? AUDIT_ACTIONS.athleticsStartListPublished : AUDIT_ACTIONS.athleticsStartListUnpublished,
      target: target(ctx), championshipId: ctx.championshipId,
      summary: `${req.body.published ? 'Published' : 'Unpublished'} the ${ctx.disciplineName} ${name} start lists`,
    });
    res.json(await drawView(prisma, ctx));
  }));

  router.post('/athletics/rounds/:roundId/swap', roundOrganiser, validateBody(swapSchema), asyncHandler(async (req, res) => {
    const ctx = await roundDraw(req.params.roundId);
    await assertNotArchived(prisma, ctx.championshipId);
    await swapSlots(prisma, await loadRound(prisma, req.params.roundId), req.body.a, req.body.b);
    res.json(await drawView(prisma, ctx));
  }));

  // Scoring a heat or flight: the assigned official or an organiser of the sport.
  // Reopening is the sport organiser's (POST /fixtures/:id/unlock); an assigned official can lock but not reopen.
  const canReopen = async (req: Request) => {
    const u = req.user!;
    if (u.isSuperAdmin) return true;
    const sport = await guards.resolvers.sportOfFixture(req.params.id);
    return !!sport && guards.managesSport(u.id, sport.championshipId, sport.sportId);
  };
  router.get('/fixtures/:id/athletics', guards.fixtureScorer, asyncHandler(async (req, res) => {
    const [view, reopen] = await Promise.all([heatView(prisma, req.params.id), canReopen(req)]);
    res.json({ ...view, can_reopen: reopen });
  }));

  router.put('/fixtures/:id/athletics', guards.fixtureScorer, validateBody(heatSaveSchema), asyncHandler(async (req, res) => {
    const [view, reopen] = await Promise.all([saveHeat(prisma, req.params.id, req.body), canReopen(req)]);
    res.json({ ...view, can_reopen: reopen });
  }));

  router.get('/championships/:eventId/athletics-settings', asyncHandler(async (req, res) => {
    const row = await prisma.athletics_settings.findUnique({ where: { championship_id: req.params.eventId }, select: { config: true } });
    res.json(readAthleticsSettings(row?.config));
  }));

  router.put('/championships/:eventId/athletics-settings', eventManager, validateBody(settingsPatchSchema), asyncHandler(async (req: Request, res) => {
    const championshipId = req.params.eventId;
    await assertNotArchived(prisma, championshipId);
    const before = readAthleticsSettings((await prisma.athletics_settings.findUnique({ where: { championship_id: championshipId }, select: { config: true } }))?.config);
    const config = readAthleticsSettings({ ...before, ...req.body });
    await prisma.athletics_settings.upsert({
      where: { championship_id: championshipId },
      create: { championship_id: championshipId, config, updated_by: req.user!.id },
      update: { config, updated_by: req.user!.id, updated_at: new Date() },
    });
    const diff = Object.fromEntries(Object.keys(config)
      .filter((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((config as any)[k]))
      .map((k) => [k, { from: (before as any)[k], to: (config as any)[k] }]));
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.athleticsSettingsChanged, target: { type: 'championships', id: championshipId }, championshipId,
      summary: 'Changed the athletics settings', diff,
    });
    res.json(config);
  }));

  return router;
}

