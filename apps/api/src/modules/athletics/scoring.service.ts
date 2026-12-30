// Scoring one heat or flight: the view the official's screen reads, and the batched save.
import {
  applyJumpOff, attemptsAllowed, heatChanges, isReserveSlot, type HeatSnapshot, cutOptions, jumpOffSchema, ATHLETICS_RELAY, formatMetres, statusConflict, fieldCut, heightEntryErrors, rankHeat, readAthleticsSettings, settingsForEvent, storedValue, toHeightRows,
  type AthleticsRoundType, type AthleticsSettings, type AthleticsStatus, type HeatRow, type HeatSave, type HeatScoringView, type StoredAttempt,
} from '@semp/shared';
import type { Request } from 'express';
import type { Prisma } from '../../infra/prisma.js';
import { AUDIT_ACTIONS, audit } from '../iam/audit.service.js';
import { BusinessRuleError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { loadDraw, type DrawContext } from './athletics.service.js';
import { loadRows, rankOptions, stripResultId, toHeatRow, type HeatData } from './heat-rows.js';

type HeatCtxRow = {
  heat_id: string; heat_no: number; wind_tenths: number | null; heights_cm: number[] | null;
  round_id: string; round_type: string; round_status: string; td_id: string;
  fixture_id: string; label: string | null; fixture_status: string; scorecard_status: string | null; scheduled_at: Date | null;
  lock_version: number; sequence: number; is_last: boolean; live_state: unknown;
  championship_status: string; archived: boolean;
};

async function loadHeat(prisma: Prisma, fixtureId: string) {
  const [h] = await prisma.$queryRaw<HeatCtxRow[]>`
    select h.id as heat_id, h.heat_no, h.wind_tenths, h.heights_cm, ar.id as round_id, ar.round_type, ar.status as round_status,
           ar.tournament_discipline_id as td_id, f.id as fixture_id, f.round as label, f.status as fixture_status,
           f.scorecard_status, f.scheduled_at, f.lock_version, f.live_state, ar.sequence,
           not exists (select 1 from athletics_rounds nx where nx.tournament_discipline_id = ar.tournament_discipline_id and nx.sequence > ar.sequence) as is_last,
           c.status as championship_status, c.archived_at is not null as archived
      from athletics_heats h
      join athletics_rounds ar on ar.id = h.round_id
      join fixtures f on f.id = h.fixture_id
      join tournament_disciplines td on td.id = ar.tournament_discipline_id
      join tournament_sports ts on ts.id = td.tournament_sport_id
      join tournaments t on t.id = ts.tournament_id
      join championships c on c.id = t.championship_id
     where h.fixture_id = ${fixtureId}::uuid`;
  if (!h) throw new NotFoundError('Athletics heat');
  return h;
}

/** Why this heat can't be scored right now, or null. */
function readonlyReason(h: HeatCtxRow): string | null {
  if (h.archived) return 'This event is archived, so results can no longer change.';
  if (h.championship_status === 'draft' || h.championship_status === 'registration_open') return 'Results can be entered once the event is set to ongoing.';
  if (h.round_status === 'draft') return 'Publish the start lists before entering results.';
  if (h.scorecard_status === 'locked') return 'This race is locked. An organiser can reopen it.';
  return null;
}

/** The jump-off kept on the race fixture, or null. */
export const jumpOffOf = (live: unknown) => {
  const parsed = jumpOffSchema.safeParse((live as { athleticsJumpOff?: unknown } | null)?.athleticsJumpOff);
  return parsed.success ? parsed.data : null;
};

/** Relays whose roster the organiser named before publishing: only those people can run. */
export const namedRostersOf = (live: unknown): Set<string> => {
  const ids = (live as { athleticsNamed?: unknown } | null)?.athleticsNamed;
  return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []);
};

/** A relay row's roster: runners then reserves, as stored. */
const rosterOf = (data: HeatData, resultId: string) => [...(data.legs.get(resultId) ?? []), ...(data.reserves.get(resultId) ?? [])];

/** Ranking options for a race: a jump-off only ever decides 1st in a final. */
export const heatRankOptions = (s: AthleticsSettings, roundType: AthleticsRoundType) =>
  ({ timing: s.timing, thousandths: s.thousandths, jumpOff: s.jumpOff && roundType === 'final' });

type Squad = Array<{ team_id: string; user_id: string; name: string }>;

/** Everything a heat needs, in two round trips: the heat, then the rest in parallel. */
async function loadAll(prisma: Prisma, fixtureId: string) {
  const h = await loadHeat(prisma, fixtureId);
  const [ctx, settingsRow, data, squads] = await Promise.all([
    loadDraw(prisma, h.td_id),
    prisma.$queryRaw<Array<{ config: unknown }>>`
      select s.config from athletics_settings s
        join tournaments t on t.championship_id = s.championship_id
        join tournament_sports ts on ts.tournament_id = t.id
        join tournament_disciplines td on td.tournament_sport_id = ts.id
       where td.id = ${h.td_id}::uuid limit 1`,
    loadRows(prisma, h.heat_id),
    // Relay squads, to pick legs from. Cheap for other events: no relay rows match.
    prisma.$queryRaw<Squad>`
      select tm.team_id, tm.user_id, u.name
        from athletics_results r
        join athletics_entries e on e.id = r.entry_id and e.user_id is null
        join team_entries te on te.id = e.team_entry_id
        join team_members tm on tm.team_id = te.team_id and tm.is_active and tm.left_at is null
        join users u on u.id = tm.user_id
       where r.heat_id = ${h.heat_id}::uuid order by u.name`,
  ]);
  return { h, ctx, settings: settingsForEvent(readAthleticsSettings(settingsRow[0]?.config), h.td_id, ctx.event), data, squads };
}
type Loaded = Awaited<ReturnType<typeof loadAll>>;

function buildView({ h, ctx, settings, data, squads }: Loaded): HeatScoringView {
  const event = ctx.event!;
  const roundType = h.round_type as AthleticsRoundType;
  const opts = heatRankOptions(settings, roundType);
  const jo = jumpOffOf(h.live_state);
  const heatRows = applyJumpOff(event, data.rows.map((r) => toHeatRow(r, (data.attempts.get(r.result_id) ?? []).map(stripResultId))), jo, opts);
  const placings = rankHeat(event, heatRows, opts);
  const named = namedRostersOf(h.live_state);
  return {
    event, settings, discipline_name: ctx.disciplineName, championship_id: ctx.championshipId, td_id: ctx.id,
    round: { id: h.round_id, sequence: h.sequence, round_type: roundType, status: h.round_status as HeatScoringView['round']['status'], is_last: h.is_last },
    heat: { id: h.heat_id, heat_no: h.heat_no, label: h.label ?? '', wind_tenths: h.wind_tenths, heights_cm: h.heights_cm ?? [], jump_off: jo },
    fixture: {
      id: h.fixture_id, status: h.fixture_status, scorecard_status: h.scorecard_status, scheduled_at: h.scheduled_at?.toISOString() ?? null,
      under_review: h.lock_version > 0 && h.scorecard_status !== 'locked',
    },
    can_reopen: false,
    readonly_reason: readonlyReason(h),
    cut: event.scoringType === 'DISTANCE_BEST' && roundType === 'final' ? fieldCut(heatRows, data.rows.map((r) => r.entry_id), cutOptions(settings)) : null,
    rows: data.rows.map((r, i) => ({
      result_id: r.result_id, entry_id: r.entry_id, name: r.user_name ?? r.team_name, org_name: r.org_name, bib: r.bib,
      lane: r.lane, start_order: r.start_order, value: r.value, status: r.status as AthleticsStatus | null, status_note: r.status_note,
      wind_tenths: r.wind_tenths, attempts: heatRows[i].attempts, qualified: h.scorecard_status === 'locked' ? r.qualified : null, legs: rosterOf(data, r.result_id).map(({ leg_no, user_id }) => ({ leg_no, user_id })),
      named: named.has(r.result_id),
      squad: named.has(r.result_id)
        ? rosterOf(data, r.result_id).map(({ user_id, name }) => ({ user_id, name })).sort((a, b) => a.name.localeCompare(b.name))
        : squads.filter((x) => x.team_id === r.team_id).map(({ user_id, name }) => ({ user_id, name })),
      placing: placings.get(r.entry_id)!,
    })),
  };
}

export async function heatView(prisma: Prisma, fixtureId: string): Promise<HeatScoringView> {
  return buildView(await loadAll(prisma, fixtureId));
}


/** Each leg and each person once; at most 4 runners. Throws with the problem. */
export function rosterProblem(name: string, legs: Array<{ leg_no: number; user_id: string }>) {
  if (new Set(legs.map((l) => l.leg_no)).size !== legs.length || new Set(legs.map((l) => l.user_id)).size !== legs.length) {
    throw new ValidationError(`${name}: each leg needs a different runner`);
  }
  if (legs.filter((l) => !isReserveSlot(l.leg_no)).length > ATHLETICS_RELAY.legs) throw new ValidationError(`${name}: a relay has ${ATHLETICS_RELAY.legs} legs`);
}

/** Checks a row's new attempts against the event's rules. Throws with the first problem. */
function checkAttempts(ctx: DrawContext, roundType: AthleticsRoundType, settings: AthleticsSettings, heights: number[], name: string, attempts: NonNullable<HeatSave['rows'][number]['attempts']>) {
  const event = ctx.event!;
  if (event.group === 'track') throw new ValidationError(`${name}: races take a time, not attempts`);
  if (event.scoringType === 'DISTANCE_BEST') {
    if (attempts.length > attemptsAllowed(roundType, settings)) throw new ValidationError(`${name}: at most ${attemptsAllowed(roundType, settings)} attempts in this round`);
    for (const a of attempts) {
      if (!['mark', 'foul', 'pass'].includes(a.outcome)) throw new ValidationError(`${name}: an attempt is a mark, a foul or a pass`);
      if (a.outcome === 'mark' && !a.cm) throw new ValidationError(`${name}: a mark needs a distance`);
    }
    return;
  }
  for (const a of attempts) {
    if (!['O', 'X', '-'].includes(a.outcome) || !a.height_cm) throw new ValidationError(`${name}: each try is O, X or - at a bar height`);
    if (heights.length && !heights.includes(a.height_cm)) throw new ValidationError(`${name}: ${a.height_cm} cm isn't one of this competition's heights`);
  }
  const errors = heightEntryErrors(toHeightRows(attempts.map((a, i) => ({ seq: i + 1, outcome: a.outcome, cm: null, height_cm: a.height_cm ?? null, wind_tenths: null }))));
  if (errors.length) throw new ValidationError(`${name}: ${errors[0]}`);
}

/**
 * Applies the changed rows and heat fields, re-ranks in memory, writes it all in one
 * transaction, and answers with the new view without reading it back.
 */
/** A copy of what the race holds, to compare before and after a save. */
function snapshotHeat(data: HeatData, h: HeatCtxRow): HeatSnapshot {
  return {
    rows: data.rows.map((r) => ({
      resultId: r.result_id, entryId: r.entry_id, name: r.user_name ?? r.team_name,
      value: r.value, status: r.status, statusNote: r.status_note, windTenths: r.wind_tenths,
      attempts: (data.attempts.get(r.result_id) ?? []).map(stripResultId),
      legs: (data.legs.get(r.result_id) ?? []).map(({ leg_no, user_id }) => ({ leg_no, user_id })),
    })),
    windTenths: h.wind_tenths, heightsCm: [...(h.heights_cm ?? [])], jumpOff: jumpOffOf(h.live_state),
  };
}

/** The reason given when this race was last reopened. */
async function lastReopenReason(prisma: Prisma, fixtureId: string): Promise<string | null> {
  const row = await prisma.audit_log.findFirst({
    where: { target_type: 'fixtures', target_id: fixtureId, action: AUDIT_ACTIONS.fixtureUnlocked },
    orderBy: { at: 'desc' }, select: { diff: true },
  });
  const reason = (row?.diff as { reason?: { to?: unknown } } | null)?.reason?.to;
  return typeof reason === 'string' ? reason : null;
}

/** `req`: who is saving; once the race has been locked, every change is put on the record. */
export async function saveHeat(prisma: Prisma, fixtureId: string, body: HeatSave, req?: Request): Promise<HeatScoringView> {
  const loaded = await loadAll(prisma, fixtureId);
  const { h, ctx, settings, data, squads } = loaded;
  const reason = readonlyReason(h);
  if (reason) throw new BusinessRuleError(reason);
  // Entry before the first lock is live scoring; after a lock it's a correction, kept field by field.
  const before = h.lock_version > 0 ? snapshotHeat(data, h) : null;
  const event = ctx.event!;
  const relay = event.scoringType === 'TIME_ASC_TEAM';
  const roundType = h.round_type as AthleticsRoundType;
  const byId = new Map(data.rows.map((r) => [r.result_id, r]));
  const heights = body.heat?.heights_cm ?? h.heights_cm ?? [];

  // Validate everything before writing anything.
  // A bar height can only go while nobody has a try recorded at it (rows being rewritten count as sent).
  if (body.heat?.heights_cm) {
    const keep = new Set(body.heat.heights_cm);
    const rewritten = new Set(body.rows.filter((r) => r.attempts).map((r) => r.result_id));
    for (const [resultId, list] of data.attempts) {
      if (rewritten.has(resultId)) continue;
      const orphan = list.find((a) => a.height_cm != null && !keep.has(a.height_cm));
      if (orphan) throw new BusinessRuleError(`Tries are recorded at ${formatMetres(orphan.height_cm!)} m. Undo them before removing that height.`);
    }
  }
  for (const r of body.rows) {
    const row = byId.get(r.result_id);
    if (!row) throw new NotFoundError('Result in this race');
    const name = row.user_name ?? row.team_name;
    if (r.value !== undefined && event.group !== 'track') throw new ValidationError(`${name}: field events are scored by attempts`);
    if (r.status === 'NM' && event.group === 'track') throw new ValidationError(`${name}: NM is for field events`);
    if (r.attempts) checkAttempts(ctx, roundType, settings, heights, name, r.attempts);
    if (r.legs) {
      if (!relay) throw new ValidationError(`${name}: legs are for relays`);
      rosterProblem(name, r.legs);
      // A named roster is fixed at publishing: runners and reserves can swap, nobody new comes in.
      const allowed = namedRostersOf(h.live_state).has(r.result_id)
        ? new Set(rosterOf(data, r.result_id).map((l) => l.user_id))
        : new Set(squads.filter((x) => x.team_id === row.team_id).map((x) => x.user_id));
      if (r.legs.some((l) => !allowed.has(l.user_id))) {
        throw new ValidationError(namedRostersOf(h.live_state).has(r.result_id) ? `${name}: only the named runners and reserves can run` : `${name}: a runner isn't in this squad`);
      }
    }
  }

  // Apply in memory: this is both what gets written and what is returned.
  for (const r of body.rows) {
    const row = byId.get(r.result_id)!;
    const before = { status: row.status, value: row.value, tries: data.attempts.get(r.result_id)?.length ?? 0 };
    if (r.attempts) {
      const list = r.attempts.map((a, i) => ({
        result_id: r.result_id, seq: i + 1, outcome: a.outcome,
        cm: a.outcome === 'mark' ? a.cm ?? null : null, height_cm: a.height_cm ?? null, wind_tenths: a.wind_tenths ?? null,
      }));
      data.attempts.set(r.result_id, list);
      row.value = storedValue(event, { entryId: row.entry_id, value: null, status: null, attempts: list.map(stripResultId) });
    }
    if (r.value !== undefined) row.value = r.value;
    if (r.status !== undefined) { row.status = r.status; if (!r.status) row.status_note = null; }
    if (r.status_note !== undefined) row.status_note = r.status_note || null;
    if (r.wind_tenths !== undefined) row.wind_tenths = r.wind_tenths;
    if (r.legs) {
      const nameOf = (id: string) => rosterOf(data, r.result_id).find((l) => l.user_id === id)?.name ?? squads.find((x) => x.user_id === id)?.name ?? '';
      const list = r.legs.map((l) => ({ result_id: r.result_id, ...l, name: nameOf(l.user_id) })).sort((a, b) => a.leg_no - b.leg_no);
      data.legs.set(r.result_id, list.filter((l) => !isReserveSlot(l.leg_no)));
      data.reserves.set(r.result_id, list.filter((l) => isReserveSlot(l.leg_no)));
    }
    // A status and a result have to agree: DNS has none, DNF no time, and an existing status takes no new result.
    const name = row.user_name ?? row.team_name;
    const tries = data.attempts.get(r.result_id)?.length ?? 0;
    const conflict = statusConflict(row.status as AthleticsStatus | null, row.value, tries);
    if (conflict) throw new ValidationError(`${name} ${conflict}`);
    const adding = (r.value != null && r.value !== before.value) || (!!r.attempts && tries > before.tries);
    if (adding && before.status && row.status) throw new ValidationError(`${name} is marked ${row.status}. Remove the status to record a result.`);
  }
  if (body.heat?.wind_tenths !== undefined) h.wind_tenths = body.heat.wind_tenths;
  if (body.heat?.heights_cm) h.heights_cm = [...new Set(body.heat.heights_cm)].sort((a, b) => a - b);
  // The jump-off is kept with the race; only the athletes in this race can be in it.
  const joChanged = body.heat?.jump_off !== undefined;
  if (joChanged) {
    const jo = body.heat!.jump_off ?? null;
    if (jo && Object.keys(jo.tries).some((id) => !data.rows.some((x) => x.entry_id === id))) throw new ValidationError('The jump-off names an athlete who is not in this race');
    const live = (h.live_state && typeof h.live_state === 'object' ? h.live_state : {}) as Record<string, unknown>;
    const { athleticsJumpOff: _old, ...rest } = live;
    h.live_state = jo ? { ...rest, athleticsJumpOff: jo } : rest;
  }
  const opts = heatRankOptions(settings, roundType);
  const heatRows = applyJumpOff(event, data.rows.map((x) => toHeatRow(x, (data.attempts.get(x.result_id) ?? []).map(stripResultId))), jumpOffOf(h.live_state), opts);
  const placings = rankHeat(event, heatRows, opts);
  const started = data.rows.some((x) => x.value != null || x.status != null) || heatRows.some((x) => x.attempts.length);
  const goLive = started && h.fixture_status === 'scheduled';
  if (goLive) h.fixture_status = 'live';

  const ids = data.rows.map((x) => x.result_id);
  const places = data.rows.map((x) => placings.get(x.entry_id)?.place ?? null);
  const changed = body.rows.map((r) => byId.get(r.result_id)!);
  await prisma.$transaction([
    ...(body.heat ? [prisma.athletics_heats.update({ where: { id: h.heat_id }, data: { wind_tenths: h.wind_tenths, heights_cm: h.heights_cm ?? [] } })] : []),
    ...(joChanged ? [prisma.fixtures.update({ where: { id: h.fixture_id }, data: { live_state: h.live_state as object } })] : []),
    ...body.rows.flatMap((r) => [
      ...(r.attempts ? [
        prisma.athletics_attempts.deleteMany({ where: { result_id: r.result_id } }),
        prisma.athletics_attempts.createMany({ data: (data.attempts.get(r.result_id) ?? []).map(({ result_id, seq, outcome, cm, height_cm, wind_tenths }) => ({ result_id, seq, outcome, cm, height_cm, wind_tenths })) }),
      ] : []),
      ...(r.legs ? [
        prisma.athletics_relay_legs.deleteMany({ where: { result_id: r.result_id } }),
        prisma.athletics_relay_legs.createMany({ data: r.legs.map((l) => ({ result_id: r.result_id, ...l })) }),
      ] : []),
    ]),
    ...changed.map((row) => prisma.athletics_results.update({
      where: { id: row.result_id },
      data: { value: row.value, status: row.status, status_note: row.status_note, wind_tenths: row.wind_tenths, updated_at: new Date() },
    })),
    prisma.$executeRaw`
      update athletics_results r set place = v.place
        from unnest(${ids}::uuid[], ${places}::int[]) as v(id, place)
       where r.id = v.id and r.place is distinct from v.place`,
    // The race is under way once anything is recorded.
    ...(goLive ? [prisma.fixtures.update({ where: { id: h.fixture_id }, data: { status: 'live' } })] : []),
  ]);
  if (before && req) {
    const runner = (userId: string) => squads.find((x) => x.user_id === userId)?.name ?? 'Runner';
    const changes = heatChanges(event, before, snapshotHeat(data, h), runner);
    if (changes.length) {
      const label = `${ctx.disciplineName} ${h.label ?? ''}`.trim();
      await audit(prisma, req, {
        action: AUDIT_ACTIONS.athleticsResultCorrected, target: { type: 'fixtures', id: h.fixture_id, label }, championshipId: ctx.championshipId,
        summary: `Corrected ${label}: ${changes.length} change${changes.length === 1 ? '' : 's'}`,
        diff: { changes: { from: null, to: changes }, reason: { from: null, to: await lastReopenReason(prisma, h.fixture_id) } },
      });
    }
  }
  return buildView(loaded);
}
