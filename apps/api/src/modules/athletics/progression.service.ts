// The athletics side of locking and reopening a race. Both run inside the scorecard
// lock transactions in fixtures/lock.service.ts, so they commit or roll back with it.
import {
  ROUND_LABEL, finalEventStandings, finalPlacings, lockProblems, roundQualifiers, athleticsPointsRule,
  type AthleticsEventDef, type AthleticsRoundType, type AthleticsSettings, type HeatPlacing,
} from '@semp/shared';
import type { Db } from '../../infra/prisma.js';
import { BusinessRuleError } from '../../shared/errors.js';
import { loadDraw, requireEvent } from './athletics.service.js';
import { heatRowsOf, loadRows, rankOptions, settingsOf, type HeatData } from './heat-rows.js';

export type HeatRef = {
  heat_id: string; round_id: string; td_id: string; sequence: number; round_type: AthleticsRoundType; round_status: string;
  races: number; capacity: number; q_by_place: number; q_by_performance: number; qualifying_mark_cm: number | null;
};

/** The race behind a fixture, or null when the fixture isn't an athletics race. */
export async function athleticsHeatOf(db: Db, fixtureId: string): Promise<HeatRef | null> {
  const [h] = await db.$queryRaw<HeatRef[]>`
    select h.id as heat_id, ar.id as round_id, ar.tournament_discipline_id as td_id, ar.sequence, ar.round_type, ar.status as round_status,
           ar.races, ar.capacity, ar.q_by_place, ar.q_by_performance, ar.qualifying_mark_cm
      from athletics_heats h join athletics_rounds ar on ar.id = h.round_id
     where h.fixture_id = ${fixtureId}::uuid`;
  return h ?? null;
}

/** What the lock set in motion, for the caller to finish after it commits. */
export interface AthleticsLockOutcome {
  /** Every race of the round is now locked. */
  roundDone: boolean;
  /** Set when the next round can now be drawn from the qualifiers. */
  nextRoundId: string | null;
  qualifiers: number;
  byLots: string[];
  lostLots: string[];
  /** A final: points and medals were written. */
  final: boolean;
}

/** Most the next round can hold: lanes x races on the track; a field final takes everyone tied. */
function roomFor(event: AthleticsEventDef, next: { races: number; capacity: number }, s: AthleticsSettings): number {
  if (event.group === 'field') return Number.POSITIVE_INFINITY;
  return event.laneBased ? next.races * s.lanes : next.races * (event.fieldSize ?? next.capacity);
}

/**
 * Checks the race is complete and fixes its places (NM included). When this is the last
 * race of the round: marks the qualifiers, or for a final writes points and medals.
 */
export async function lockAthleticsHeat(db: Db, fixtureId: string, ref: HeatRef): Promise<AthleticsLockOutcome> {
  if (ref.round_status === 'draft') throw new BusinessRuleError('Publish the start lists before locking a race.');
  const [ctx, data] = await Promise.all([loadDraw(db, ref.td_id), loadRows(db, ref.heat_id)]);
  const event = requireEvent(ctx);
  const settings = await settingsOf(db, ctx.championshipId);
  const rows = heatRowsOf(data);
  const problems = lockProblems(event, rows.map((r, i) => ({ ...r, name: data.rows[i].user_name ?? data.rows[i].team_name })));
  if (problems.length) throw new BusinessRuleError(problems.join(' '));

  const placings = finalPlacings(event, rows, rankOptions(settings));
  await writePlaces(db, data, placings);

  const outcome: AthleticsLockOutcome = { roundDone: false, nextRoundId: null, qualifiers: 0, byLots: [], lostLots: [], final: false };
  const heats = await db.$queryRaw<Array<{ heat_id: string; locked: boolean }>>`
    select h.id as heat_id, coalesce(f.scorecard_status = 'locked', false) as locked
      from athletics_heats h join fixtures f on f.id = h.fixture_id where h.round_id = ${ref.round_id}::uuid`;
  if (!heats.every((h) => h.locked || h.heat_id === ref.heat_id)) return outcome;
  outcome.roundDone = true;

  const next = await db.athletics_rounds.findFirst({
    where: { tournament_discipline_id: ref.td_id, sequence: ref.sequence + 1 },
    select: { id: true, races: true, capacity: true },
  });
  await db.athletics_rounds.update({ where: { id: ref.round_id }, data: { status: 'completed', updated_at: new Date() } });

  if (next) {
    const others = await Promise.all(heats.filter((h) => h.heat_id !== ref.heat_id).map((h) => loadRows(db, h.heat_id)));
    const all = [data, ...others];
    const q = roundQualifiers(event, all.map(heatRowsOf), {
      byPlace: ref.q_by_place, byPerformance: ref.q_by_performance, markCm: ref.qualifying_mark_cm,
    }, { ...rankOptions(settings), room: roomFor(event, next, settings) });
    const ids = all.flatMap((d) => d.rows.map((r) => r.result_id));
    const marks = all.flatMap((d) => d.rows.map((r) => q.marks.get(r.entry_id) ?? null));
    await db.$executeRaw`
      update athletics_results r set qualified = v.q
        from unnest(${ids}::uuid[], ${marks}::text[]) as v(id, q)
       where r.id = v.id and r.qualified is distinct from v.q`;
    Object.assign(outcome, { nextRoundId: next.id, qualifiers: q.marks.size, byLots: q.byLots, lostLots: q.lostLots });
  } else if (ref.round_type === 'final') {
    await writeFinal(db, fixtureId, event, ctx.disciplineName, data, placings, settings);
    outcome.final = true;
  }
  return outcome;
}

async function writePlaces(db: Db, data: HeatData, placings: Map<string, HeatPlacing>) {
  const ids = data.rows.map((r) => r.result_id);
  const places = data.rows.map((r) => placings.get(r.entry_id)?.place ?? null);
  // NM is set by the lock itself: no valid mark once every attempt is done.
  const statuses = data.rows.map((r) => r.status ?? placings.get(r.entry_id)?.status ?? null);
  await db.$executeRaw`
    update athletics_results r set place = v.place, status = v.status, updated_at = now()
      from unnest(${ids}::uuid[], ${places}::int[], ${statuses}::text[]) as v(id, place, status)
     where r.id = v.id`;
}

/**
 * A final's points and medals, in the shape every ranking event writes: standings,
 * sport titles and the medal tally read live_state.eventStandings; medals per athlete
 * read live_state.athletics.ranks (a relay's runners each take the team's place).
 */
async function writeFinal(
  db: Db, fixtureId: string, event: AthleticsEventDef, label: string, data: HeatData,
  placings: Map<string, HeatPlacing>, settings: AthleticsSettings,
) {
  const eventStandings = finalEventStandings(event, placings,
    data.rows.map((r) => ({ entryId: r.entry_id, orgId: r.org_id, unitId: r.unit_id })), athleticsPointsRule(settings));
  const ranks = data.rows.flatMap((r) => {
    const p = placings.get(r.entry_id);
    if (!p || p.place == null || p.status) return [];
    if (r.user_id) return [{ competitor_id: r.entry_id, rank: p.place, sub_event: label }];
    return (data.legs.get(r.result_id) ?? []).map((l) => ({ competitor_id: `${r.entry_id}:${l.user_id}`, rank: p.place!, sub_event: label }));
  });
  const fx = await db.fixtures.findUnique({ where: { id: fixtureId }, select: { live_state: true } });
  const live = (fx?.live_state && typeof fx.live_state === 'object' ? fx.live_state : {}) as Record<string, unknown>;
  await db.fixtures.update({ where: { id: fixtureId }, data: { live_state: { ...live, eventStandings, athletics: { ranks } } as object } });
}

/** Undoes what the lock set in motion. Refused once the next round has started. */
export async function reopenAthleticsHeat(db: Db, fixtureId: string, ref: HeatRef): Promise<{ clearedNext: boolean }> {
  const next = await db.athletics_rounds.findFirst({
    where: { tournament_discipline_id: ref.td_id, sequence: ref.sequence + 1 },
    select: { id: true, round_type: true, athletics_heats: { select: { fixture_id: true } } },
  });
  let clearedNext = false;
  if (next?.athletics_heats.length) {
    const [started] = await db.$queryRaw<Array<{ n: number }>>`
      select count(*)::int as n
        from athletics_heats h
        join fixtures f on f.id = h.fixture_id
        left join athletics_results r on r.heat_id = h.id
       where h.round_id = ${next.id}::uuid
         and (f.status in ('live', 'completed') or f.scorecard_status = 'locked' or r.value is not null or r.status is not null
              or exists (select 1 from athletics_attempts a where a.result_id = r.id))`;
    if (started.n > 0) {
      throw new BusinessRuleError(`The ${ROUND_LABEL[next.round_type as AthleticsRoundType].toLowerCase()} has already started, so this race can't be reopened: its result decided who is in it.`);
    }
    // Drawn from the old qualifiers: cleared, and drawn again when this round locks again.
    await db.fixtures.deleteMany({ where: { id: { in: next.athletics_heats.map((h) => h.fixture_id) } } });
    await db.athletics_rounds.update({ where: { id: next.id }, data: { status: 'draft', seeding_mode: null, updated_at: new Date() } });
    clearedNext = true;
  }
  await db.$executeRaw`
    update athletics_results set qualified = null
     where qualified is not null and heat_id in (select id from athletics_heats where round_id = ${ref.round_id}::uuid)`;
  // NM was the lock's verdict on a finished competition; reopened, attempts can be added again.
  await db.$executeRaw`update athletics_results set status = null where heat_id = ${ref.heat_id}::uuid and status = 'NM'`;
  if (ref.round_status === 'completed') {
    await db.athletics_rounds.update({ where: { id: ref.round_id }, data: { status: 'published', updated_at: new Date() } });
  }
  // A final under review scores nothing until it's locked again.
  const fx = await db.fixtures.findUnique({ where: { id: fixtureId }, select: { live_state: true } });
  const live = fx?.live_state as Record<string, unknown> | null;
  if (live && ('eventStandings' in live || 'athletics' in live)) {
    const { eventStandings: _s, athletics: _a, ...rest } = live;
    await db.fixtures.update({ where: { id: fixtureId }, data: { live_state: rest as object } });
  }
  return { clearedNext };
}
