// Athletics draws: entries from squads, the round plan, and the first-round start lists.
// A race (heat, semi, final, field group) is one fixtures row linked by athletics_heats.
import {
  ATHLETICS_DEFAULTS, ATHLETICS_EVENTS, ATHLETICS_RELAY, athleticsEventByName, isReserveSlot, drawFirstRound, drawLaterRound, isAthleticsDraw,
  eventOwnSettings, eventPoints, eventSettingKeys, raceLabel, readAthleticsSettings, settingsForEvent, roundPlanErrors, roundQualifiers, suggestFormat,
  type AthleticsDrawView, type AthleticsSettings, type StartSlot, type AthleticsEventDef, type AthleticsRoundType, type CapacityKind, type RoundPlan,
} from '@semp/shared';
import type { Db, Prisma } from '../../infra/prisma.js';
import { BusinessRuleError, NotFoundError } from '../../shared/errors.js';
import { assignMatchNos } from '../fixtures/match-no.js';
import { heatRowsOf, loadRows, rankOptions } from './heat-rows.js';

export const ATHLETICS_GENERATE_MESSAGE = 'Athletics events are set up in rounds. Use the Rounds and Start lists tabs on the Schedule page instead.';

export interface DrawContext {
  id: string;
  championshipId: string;
  disciplineId: string | null;
  disciplineName: string;
  /** Event-owned discipline: its event type can be picked here. */
  eventOwned: boolean;
  event: AthleticsEventDef | null;
}

type StoredEvent = { event_key: string | null; scoring_type: string; event_group: string; lane_based: boolean; wind_applicable: boolean; single_final: boolean; field_size: number | null };

function eventFromRow(row: StoredEvent, name: string): AthleticsEventDef {
  const base = ATHLETICS_EVENTS.find((e) => e.key === row.event_key);
  return {
    key: row.event_key ?? base?.key ?? 'custom', name: base?.name ?? name,
    group: row.event_group as AthleticsEventDef['group'], scoringType: row.scoring_type as AthleticsEventDef['scoringType'],
    laneBased: row.lane_based, windApplicable: row.wind_applicable, singleFinal: row.single_final, fieldSize: row.field_size ?? undefined,
  };
}

type DrawRow = StoredEvent & { id: string; discipline_id: string | null; name: string | null; own: boolean; sport: string | null; championship_id: string; has_event: boolean };

/** The draw, if it's an athletics event (not "Whole sport"). Throws for anything else. One query. */
export async function loadDraw(prisma: Db, tdId: string): Promise<DrawContext> {
  const [td] = await prisma.$queryRaw<DrawRow[]>`
    select td.id, td.discipline_id, d.name, d.championship_id is not null as own, s.name as sport, t.championship_id,
           ad.discipline_id is not null as has_event, ad.event_key, ad.scoring_type, ad.event_group, ad.lane_based,
           ad.wind_applicable, ad.single_final, ad.field_size
      from tournament_disciplines td
      join tournament_sports ts on ts.id = td.tournament_sport_id
      join tournaments t on t.id = ts.tournament_id
      left join sports s on s.id = ts.sport_id
      left join disciplines d on d.id = td.discipline_id
      left join athletics_disciplines ad on ad.discipline_id = td.discipline_id
     where td.id = ${tdId}::uuid`;
  if (!td) throw new NotFoundError('Tournament discipline');
  const name = td.name ?? '';
  if (!td.discipline_id || !isAthleticsDraw(td.sport, name)) throw new BusinessRuleError('This draw is not an athletics event');
  return {
    id: td.id,
    championshipId: td.championship_id,
    disciplineId: td.discipline_id,
    disciplineName: name,
    eventOwned: td.own,
    event: td.has_event ? eventFromRow(td, name) : athleticsEventByName(name) ?? null,
  };
}

export function requireEvent(ctx: DrawContext): AthleticsEventDef {
  if (!ctx.event) throw new BusinessRuleError(`Pick which athletics event "${ctx.disciplineName}" is first`);
  return ctx.event;
}

const capacityKind = (e: AthleticsEventDef): CapacityKind => (e.group === 'field' ? 'field_event' : e.laneBased ? 'lanes' : 'field_size');
const lowerIsBetter = (e: AthleticsEventDef) => e.group === 'track';

// ---------- Entries ----------

/** Who the squads say should be entered: every active member, or the squad itself for a relay. */
async function squadEntrants(prisma: Prisma, tdId: string, relay: boolean): Promise<Array<{ team_entry_id: string; user_id: string | null }>> {
  if (relay) return prisma.$queryRaw`select te.id as team_entry_id, null::uuid as user_id from team_entries te where te.tournament_discipline_id = ${tdId}::uuid`;
  return prisma.$queryRaw`
    select te.id as team_entry_id, tm.user_id
      from team_entries te
      join team_members tm on tm.team_id = te.team_id and tm.is_active and tm.left_at is null
     where te.tournament_discipline_id = ${tdId}::uuid`;
}

const entrantKey = (x: { team_entry_id: string; user_id: string | null }) => x.user_id ?? `team:${x.team_entry_id}`;

/**
 * Adds squad athletes who aren't entered and drops entries no longer in a squad, unless
 * they're already in a start list (those stay, for the organiser to withdraw).
 */
export async function syncEntries(prisma: Prisma, ctx: DrawContext): Promise<{ added: number; removed: number }> {
  const event = requireEvent(ctx);
  const [wanted, existing] = await Promise.all([
    squadEntrants(prisma, ctx.id, event.scoringType === 'TIME_ASC_TEAM'),
    prisma.athletics_entries.findMany({
      where: { tournament_discipline_id: ctx.id },
      select: { id: true, team_entry_id: true, user_id: true, _count: { select: { athletics_results: true } } },
    }),
  ]);
  const have = new Map(existing.map((e) => [entrantKey(e), e]));
  const want = new Map(wanted.map((w) => [entrantKey(w), w]));
  const toAdd = [...want.entries()].filter(([k]) => !have.has(k)).map(([, w]) => w);
  const toRemove = existing.filter((e) => !want.has(entrantKey(e)) && e._count.athletics_results === 0).map((e) => e.id);
  // An athlete moving squads keeps their entry but follows the new team entry.
  const moved = existing.filter((e) => e.user_id && want.has(e.user_id) && want.get(e.user_id)!.team_entry_id !== e.team_entry_id);
  await prisma.$transaction([
    ...(toAdd.length ? [prisma.athletics_entries.createMany({ data: toAdd.map((w) => ({ tournament_discipline_id: ctx.id, ...w })) })] : []),
    ...(toRemove.length ? [prisma.athletics_entries.deleteMany({ where: { id: { in: toRemove } } })] : []),
    ...moved.map((e) => prisma.athletics_entries.update({ where: { id: e.id }, data: { team_entry_id: want.get(e.user_id!)!.team_entry_id, updated_at: new Date() } })),
  ]);
  return { added: toAdd.length, removed: toRemove.length };
}

// ---------- Read ----------

type EntryRow = { id: string; user_id: string | null; team_entry_id: string; seed_value: number | null; bib: string | null; status: string; user_name: string | null; team_name: string; org_name: string };
type SlotRow = { round_id: string; heat_id: string; heat_no: number; fixture_id: string; label: string | null; scheduled_at: Date | null; scorecard_status: string | null; fixture_status: string; lock_version: number; wind_tenths: number | null; heights_cm: number[] | null; value: number | null; mark_wind: number | null; result_id: string | null; entry_id: string | null; lane: number | null; start_order: number | null; place: number | null; status: string | null; qualified: 'Q' | 'q' | null };

/** Everything the organiser screen shows. Flat queries in parallel: this is read on every change. */
export async function drawView(prisma: Prisma, ctx: DrawContext): Promise<AthleticsDrawView> {
  const relay = ctx.event?.scoringType === 'TIME_ASC_TEAM';
  const [settingsRow, entryRows, roundRows, slotRows, wanted, attemptRows, legRows, squadRows] = await Promise.all([
    prisma.athletics_settings.findUnique({ where: { championship_id: ctx.championshipId }, select: { config: true } }),
    prisma.$queryRaw<EntryRow[]>`
      select e.id, e.user_id, e.team_entry_id, e.seed_value, e.bib, e.status, u.name as user_name, tm.name as team_name, o.name as org_name
        from athletics_entries e
        join team_entries te on te.id = e.team_entry_id
        join teams tm on tm.id = te.team_id
        join organizations o on o.id = te.organization_id
        left join users u on u.id = e.user_id
       where e.tournament_discipline_id = ${ctx.id}::uuid`,
    prisma.athletics_rounds.findMany({ where: { tournament_discipline_id: ctx.id }, orderBy: { sequence: 'asc' } }),
    prisma.$queryRaw<SlotRow[]>`
      select h.round_id, h.id as heat_id, h.heat_no, h.fixture_id, f.round as label, f.scheduled_at, f.scorecard_status, f.status as fixture_status,
             f.lock_version, h.wind_tenths, h.heights_cm, r.value, r.id as result_id,
             (select a.wind_tenths from athletics_attempts a
               where a.result_id = r.id and a.outcome = 'mark' and a.cm = r.value order by a.seq limit 1) as mark_wind, r.entry_id, r.lane, r.start_order, r.place, r.status, r.qualified
        from athletics_heats h
        join athletics_rounds ar on ar.id = h.round_id
        join fixtures f on f.id = h.fixture_id
        left join athletics_results r on r.heat_id = h.id
       where ar.tournament_discipline_id = ${ctx.id}::uuid
       order by h.heat_no, r.start_order nulls last`,
    ctx.event ? squadEntrants(prisma, ctx.id, relay) : Promise.resolve([]),
    // The attempt series of official field races, for the results sheet.
    ctx.event?.group === 'field' ? prisma.$queryRaw<Array<{ result_id: string; seq: number; outcome: string; cm: number | null; height_cm: number | null; wind_tenths: number | null }>>`
      select a.result_id, a.seq, a.outcome, a.cm, a.height_cm, a.wind_tenths
        from athletics_attempts a
        join athletics_results r on r.id = a.result_id
        join athletics_heats h on h.id = r.heat_id
        join athletics_rounds ar on ar.id = h.round_id
        join fixtures f on f.id = h.fixture_id and f.scorecard_status = 'locked'
       where ar.tournament_discipline_id = ${ctx.id}::uuid
       order by a.seq` : Promise.resolve([]),
    // Relay rosters: who ran (official races) or who is named to run, reserves included.
    relay ? prisma.$queryRaw<Array<{ result_id: string; leg_no: number; user_id: string; name: string }>>`
      select l.result_id, l.leg_no, l.user_id, u.name
        from athletics_relay_legs l
        join users u on u.id = l.user_id
        join athletics_results r on r.id = l.result_id
        join athletics_heats h on h.id = r.heat_id
        join athletics_rounds ar on ar.id = h.round_id
       where ar.tournament_discipline_id = ${ctx.id}::uuid
       order by l.leg_no` : Promise.resolve([]),
    // Relay squads, for the organiser to name runners from.
    relay ? prisma.$queryRaw<Array<{ entry_id: string; user_id: string; name: string }>>`
      select e.id as entry_id, tm.user_id, u.name
        from athletics_entries e
        join team_entries te on te.id = e.team_entry_id
        join team_members tm on tm.team_id = te.team_id and tm.is_active and tm.left_at is null
        join users u on u.id = tm.user_id
       where e.tournament_discipline_id = ${ctx.id}::uuid and e.user_id is null
       order by u.name` : Promise.resolve([]),
  ]);
  const legsBy = new Map<string, Array<{ leg_no: number; name: string; user_id: string }>>();
  for (const l of legRows) (legsBy.get(l.result_id) ?? legsBy.set(l.result_id, []).get(l.result_id)!).push({ leg_no: l.leg_no, name: l.name, user_id: l.user_id });
  const squads: Record<string, Array<{ user_id: string; name: string }>> = {};
  for (const m of squadRows) (squads[m.entry_id] ??= []).push({ user_id: m.user_id, name: m.name });
  const attemptsBy = new Map<string, AthleticsDrawView['rounds'][number]['heats'][number]['slots'][number]['attempts']>();
  for (const a of attemptRows) (attemptsBy.get(a.result_id) ?? attemptsBy.set(a.result_id, []).get(a.result_id)!).push({ seq: a.seq, outcome: a.outcome, cm: a.cm, height_cm: a.height_cm, wind_tenths: a.wind_tenths });
  const champSettings = readAthleticsSettings(settingsRow?.config);
  const settings = settingsForEvent(champSettings, ctx.id, ctx.event);
  const entries = entryRows.map((e) => ({
    id: e.id, user_id: e.user_id, team_entry_id: e.team_entry_id,
    name: e.user_name ?? e.team_name, team_name: e.team_name, org_name: e.org_name,
    seed_value: e.seed_value, bib: e.bib, status: e.status as 'entered' | 'withdrawn',
  })).sort((a, b) => a.org_name.localeCompare(b.org_name) || a.name.localeCompare(b.name));
  const have = new Set(entryRows.map(entrantKey));
  const notEntered = wanted.filter((w) => !have.has(entrantKey(w))).length;
  const active = entries.filter((e) => e.status === 'entered').length;

  // Each athlete's official result per round, so a later round can show what seeded it.
  const seqOf = new Map(roundRows.map((r) => [r.id, r.sequence]));
  const officialBy = new Map<string, { mark: number | null; qualified: 'Q' | 'q' | null }>();
  for (const row of slotRows) {
    if (row.entry_id && row.scorecard_status === 'locked') officialBy.set(`${seqOf.get(row.round_id)}|${row.entry_id}`, { mark: row.value, qualified: row.qualified });
  }
  const heatsByRound = new Map<string, AthleticsDrawView['rounds'][number]['heats']>();
  for (const row of slotRows) {
    const list = heatsByRound.get(row.round_id) ?? heatsByRound.set(row.round_id, []).get(row.round_id)!;
    let heat = list.find((h) => h.id === row.heat_id);
    if (!heat) {
      heat = {
        id: row.heat_id, heat_no: row.heat_no, fixture_id: row.fixture_id, label: row.label ?? '',
        scheduled_at: row.scheduled_at?.toISOString() ?? null, scorecard_status: row.scorecard_status, status: row.fixture_status,
        under_review: row.lock_version > 0 && row.scorecard_status !== 'locked',
        wind_tenths: row.scorecard_status === 'locked' ? row.wind_tenths : null, heights_cm: row.heights_cm ?? [], slots: [],
      };
      list.push(heat);
    }
    if (!row.result_id) continue;
    // Places and Q/q are shown once official; a race under review shows its start list only.
    const official = row.scorecard_status === 'locked';
    heat.slots.push({
      result_id: row.result_id, entry_id: row.entry_id!, lane: row.lane, start_order: row.start_order,
      place: official ? row.place : null, status: official ? row.status : null, qualified: official ? row.qualified : null,
      mark: official ? row.value : null,
      mark_wind: official ? row.mark_wind : null,
      attempts: official ? attemptsBy.get(row.result_id) ?? [] : [],
      // Official: who ran. Before: the named runners and reserves.
      ...(relay ? { legs: (legsBy.get(row.result_id) ?? []).filter((l) => !official || !isReserveSlot(l.leg_no)) } : {}),
      prev: officialBy.get(`${(seqOf.get(row.round_id) ?? 1) - 1}|${row.entry_id}`) ?? null,
    });
  }

  return {
    event: ctx.event,
    canPickEvent: ctx.eventOwned,
    settings,
    entries,
    notEntered,
    event_points: eventPoints(settings, ctx.id),
    event_settings: {
      own: eventOwnSettings(champSettings, ctx.id, ctx.event),
      keys: ctx.event ? eventSettingKeys(ctx.event) : [],
      championship: { timing: champSettings.timing, windEnabled: champSettings.windEnabled, jumpOff: champSettings.jumpOff, fieldAttempts: champSettings.fieldAttempts, fieldFinalists: champSettings.fieldFinalists },
    },
    suggested: ctx.event ? suggestFormat({ entries: active, capacity: capacityFor(ctx.event, settings.lanes), kind: capacityKind(ctx.event), singleFinal: ctx.event.singleFinal }) : [],
    rounds: roundRows.map((r) => ({
      id: r.id, sequence: r.sequence, round_type: r.round_type as AthleticsRoundType, races: r.races, capacity: r.capacity,
      q_by_place: r.q_by_place, q_by_performance: r.q_by_performance, qualifying_mark_cm: r.qualifying_mark_cm,
      seeding_mode: r.seeding_mode, status: r.status as 'draft' | 'published' | 'completed',
      heats: (heatsByRound.get(r.id) ?? []).sort((a, b) => a.heat_no - b.heat_no),
    })),
    ...(relay ? { squads } : {}),
  };
}

/**
 * What a non-organiser sees: published start lists and results. Draft start lists are the
 * organiser's working copy; seed marks and internal ids are the organiser's data.
 */
export function viewerDrawView(view: AthleticsDrawView): AthleticsDrawView {
  return {
    ...view,
    notEntered: 0,
    entries: view.entries.map((e) => ({ ...e, user_id: null, team_entry_id: '', seed_value: null })),
    rounds: view.rounds.map((r) => (r.status === 'draft' ? { ...r, heats: [] } : {
      ...r, heats: r.heats.map((h) => ({ ...h, slots: h.slots.map((s) => (s.legs ? { ...s, legs: s.legs.map(({ leg_no, name }) => ({ leg_no, name })) } : s)) })),
    })),
    squads: undefined,
  };
}

/** Athletes per race: lanes, the event's field size, or finalists for a field event. */
function capacityFor(e: AthleticsEventDef, lanes: number): number {
  if (e.group === 'field') return ATHLETICS_DEFAULTS.finalists;
  return e.laneBased ? lanes : e.fieldSize ?? 12;
}

// ---------- Round plan ----------

/** Replaces the plan. Only before any start list exists: clear the heats first. */
export async function saveRounds(prisma: Prisma, ctx: DrawContext, plan: RoundPlan[]): Promise<void> {
  requireEvent(ctx);
  const errors = roundPlanErrors(plan);
  if (errors.length) throw new BusinessRuleError(errors.join('. '));
  const heats = await prisma.athletics_heats.count({ where: { athletics_rounds: { tournament_discipline_id: ctx.id } } });
  if (heats) throw new BusinessRuleError('Start lists are already drawn. Clear them before changing the rounds.');
  await prisma.$transaction([
    prisma.athletics_rounds.deleteMany({ where: { tournament_discipline_id: ctx.id } }),
    prisma.athletics_rounds.createMany({
      data: plan.map((r, i) => ({
        tournament_discipline_id: ctx.id, sequence: i + 1, round_type: r.round_type, races: r.races, capacity: r.capacity,
        q_by_place: r.q_by_place, q_by_performance: r.q_by_performance, qualifying_mark_cm: r.qualifying_mark_cm ?? null,
      })),
    }),
  ]);
}

// ---------- Start lists ----------

export async function loadRound(prisma: Prisma, roundId: string) {
  const round = await prisma.athletics_rounds.findUnique({
    where: { id: roundId },
    include: { athletics_heats: { include: { fixtures: { select: { id: true, status: true, scorecard_status: true } }, athletics_results: { select: { value: true, status: true } } } } },
  });
  if (!round) throw new NotFoundError('Round');
  return round;
}
type LoadedRound = Awaited<ReturnType<typeof loadRound>>;

/** Heats can be cleared or redrawn until anything is scored on them. */
function assertUnscored(round: LoadedRound) {
  const scored = round.athletics_heats.some((h) =>
    h.fixtures.scorecard_status === 'locked' || h.fixtures.status === 'completed' || h.fixtures.status === 'live'
    || h.athletics_results.some((r) => r.value != null || r.status != null));
  if (scored) throw new BusinessRuleError('Results are already entered in this round, so its start lists can no longer change.');
}

async function deleteHeats(prisma: Prisma, round: LoadedRound) {
  const fixtureIds = round.athletics_heats.map((h) => h.fixture_id);
  // Cascades remove the athletics_heats and athletics_results rows.
  if (fixtureIds.length) await prisma.fixtures.deleteMany({ where: { id: { in: fixtureIds } } });
}

export async function clearRound(prisma: Prisma, round: LoadedRound): Promise<void> {
  assertUnscored(round);
  await deleteHeats(prisma, round);
  await prisma.athletics_rounds.update({ where: { id: round.id }, data: { status: 'draft', seeding_mode: null, updated_at: new Date() } });
}

type RoundRow = { id: string; q_by_place: number; q_by_performance: number; qualifying_mark_cm: number | null };

/** The previous round's qualifiers, best first: Q by their race place, then q by performance. */
async function qualifiedOrder(db: Db, event: AthleticsEventDef, settings: AthleticsSettings, prev: RoundRow): Promise<string[]> {
  const heats = await db.athletics_heats.findMany({ where: { round_id: prev.id }, select: { id: true } });
  const all = await Promise.all(heats.map((h) => loadRows(db, h.id)));
  const stored = new Set(all.flatMap((d) => d.rows.filter((r) => r.qualified).map((r) => r.entry_id)));
  const { ordered } = roundQualifiers(event, all.map(heatRowsOf), {
    byPlace: prev.q_by_place, byPerformance: prev.q_by_performance, markCm: prev.qualifying_mark_cm,
  }, { ...rankOptions(settings), room: Number.POSITIVE_INFINITY });
  return [...ordered.filter((id) => stored.has(id)), ...[...stored].filter((id) => !ordered.includes(id))];
}

/** Round 1 from the entries; later rounds from the previous round's qualifiers once it's locked. */
export async function drawRound(prisma: Prisma, ctx: DrawContext, round: LoadedRound, mode: 'auto' | 'seeded' | 'random'): Promise<{ mode: string; races: number }> {
  const event = requireEvent(ctx);
  if (round.status !== 'draft') throw new BusinessRuleError('Unpublish the start lists before drawing them again.');
  assertUnscored(round);
  const settings = settingsForEvent(readAthleticsSettings((await prisma.athletics_settings.findUnique({ where: { championship_id: ctx.championshipId }, select: { config: true } }))?.config), ctx.id, ctx.event);
  let drawn: { mode: string; races: StartSlot[][] };
  try {
    if (round.sequence > 1) {
      const prev = await prisma.athletics_rounds.findFirst({ where: { tournament_discipline_id: ctx.id, sequence: round.sequence - 1 } });
      if (!prev || prev.status !== 'completed') throw new BusinessRuleError('This round fills from the previous round once all its races are locked.');
      const order = await qualifiedOrder(prisma, event, settings, prev);
      if (!order.length) throw new BusinessRuleError('Nobody qualified from the previous round.');
      drawn = { mode: 'seeded', races: drawLaterRound(order, { races: round.races, laneBased: event.laneBased, lanes: settings.lanes }) };
    } else {
      const entries = await prisma.athletics_entries.findMany({
        where: { tournament_discipline_id: ctx.id, status: 'entered' },
        select: { id: true, seed_value: true },
      });
      if (!entries.length) throw new BusinessRuleError('No athletes are entered yet.');
      drawn = drawFirstRound(entries.map((e) => ({ entryId: e.id, seed: e.seed_value })), {
        races: Math.min(round.races, entries.length), lowerIsBetter: lowerIsBetter(event),
        laneBased: event.laneBased, lanes: settings.lanes, mode,
      });
    }
  } catch (err) {
    if (err instanceof BusinessRuleError) throw err;
    throw new BusinessRuleError((err as Error).message);
  }

  // Relay rosters follow the team: kept across a redraw, else carried from the round before.
  const rosters = event.scoringType === 'TIME_ASC_TEAM' ? await prisma.$queryRaw<Array<{ entry_id: string; sequence: number; leg_no: number; user_id: string }>>`
    select r.entry_id, ar.sequence, l.leg_no, l.user_id
      from athletics_relay_legs l
      join athletics_results r on r.id = l.result_id
      join athletics_heats h on h.id = r.heat_id
      join athletics_rounds ar on ar.id = h.round_id
     where ar.tournament_discipline_id = ${ctx.id}::uuid and ar.sequence in (${round.sequence}, ${round.sequence - 1})` : [];
  const rosterOf = (entryId: string) => {
    const mine = rosters.filter((x) => x.entry_id === entryId);
    const same = mine.filter((x) => x.sequence === round.sequence);
    return same.length ? same : mine;
  };
  await prisma.$transaction(async (tx) => {
    await deleteHeats(tx as unknown as Prisma, round);
    for (const [i, slots] of drawn.races.entries()) {
      const fixture = await tx.fixtures.create({
        data: {
          tournament_discipline_id: ctx.id, round: raceLabel(round.round_type as AthleticsRoundType, i + 1, drawn.races.length),
          status: 'scheduled', stage_sequence: round.sequence,
        },
        select: { id: true },
      });
      const heat = await tx.athletics_heats.create({ data: { round_id: round.id, fixture_id: fixture.id, heat_no: i + 1 }, select: { id: true } });
      await tx.athletics_results.createMany({
        data: slots.map((s) => ({ heat_id: heat.id, entry_id: s.entryId, lane: s.lane, start_order: s.order })),
      });
      if (rosters.length) {
        const made = await tx.athletics_results.findMany({ where: { heat_id: heat.id }, select: { id: true, entry_id: true } });
        const legs = made.flatMap((m) => rosterOf(m.entry_id).map((l) => ({ result_id: m.id, leg_no: l.leg_no, user_id: l.user_id })));
        if (legs.length) await tx.athletics_relay_legs.createMany({ data: legs });
      }
    }
    await tx.athletics_rounds.update({ where: { id: round.id }, data: { seeding_mode: drawn.mode, updated_at: new Date() } });
  });
  await assignMatchNos(prisma, ctx.championshipId);
  return { mode: drawn.mode, races: drawn.races.length };
}

export async function setPublished(prisma: Prisma, round: LoadedRound, published: boolean): Promise<void> {
  if (published && !round.athletics_heats.length) throw new BusinessRuleError('Draw the start lists before publishing them.');
  if (!published) assertUnscored(round);
  if (round.status === 'completed') throw new BusinessRuleError('This round is finished.');
  await prisma.athletics_rounds.update({ where: { id: round.id }, data: { status: published ? 'published' : 'draft', updated_at: new Date() } });
  if (published) await markNamedRosters(prisma, round);
}

/** At publishing, the relays with a roster named are fixed to it (see namedRostersOf). */
async function markNamedRosters(prisma: Prisma, round: LoadedRound) {
  const rows = await prisma.$queryRaw<Array<{ fixture_id: string; live_state: unknown; named: string[] }>>`
    select h.fixture_id, f.live_state, coalesce(array_agg(distinct r.id::text) filter (where l.result_id is not null), '{}') as named
      from athletics_heats h
      join fixtures f on f.id = h.fixture_id
      left join athletics_results r on r.heat_id = h.id
      left join athletics_relay_legs l on l.result_id = r.id
     where h.round_id = ${round.id}::uuid
     group by h.fixture_id, f.live_state`;
  for (const row of rows) {
    const live = (row.live_state && typeof row.live_state === 'object' ? row.live_state : {}) as Record<string, unknown>;
    if (!row.named.length && !live.athleticsNamed) continue;
    await prisma.fixtures.update({ where: { id: row.fixture_id }, data: { live_state: { ...live, athleticsNamed: row.named } as object } });
  }
}

/**
 * Names a relay team's runners (legs 1-4) and reserves (leg 5 on) while the start
 * lists are a draft. Anyone in the squad; at most the event's reserves.
 */
export async function saveRoster(prisma: Prisma, ctx: DrawContext, round: LoadedRound, resultId: string, legs: Array<{ leg_no: number; user_id: string }>): Promise<void> {
  const event = requireEvent(ctx);
  if (event.scoringType !== 'TIME_ASC_TEAM') throw new BusinessRuleError('Runners are named for relays only.');
  if (round.status !== 'draft') throw new BusinessRuleError('Unpublish the start lists to change the runners.');
  const [row] = await prisma.$queryRaw<Array<{ team_name: string; in_round: boolean }>>`
    select tm.name as team_name, h.round_id = ${round.id}::uuid as in_round
      from athletics_results r
      join athletics_heats h on h.id = r.heat_id
      join athletics_entries e on e.id = r.entry_id
      join team_entries te on te.id = e.team_entry_id
      join teams tm on tm.id = te.team_id
     where r.id = ${resultId}::uuid`;
  if (!row?.in_round) throw new NotFoundError('Start position');
  const settings = settingsForEvent(readAthleticsSettings((await prisma.athletics_settings.findUnique({ where: { championship_id: ctx.championshipId }, select: { config: true } }))?.config), ctx.id, ctx.event);
  if (new Set(legs.map((l) => l.leg_no)).size !== legs.length || new Set(legs.map((l) => l.user_id)).size !== legs.length) {
    throw new BusinessRuleError(`${row.team_name}: each runner and reserve once.`);
  }
  if (legs.some((l) => l.leg_no > ATHLETICS_RELAY.legs + settings.relayReserves)) {
    throw new BusinessRuleError(settings.relayReserves ? `${row.team_name}: up to ${settings.relayReserves} reserves.` : 'Reserves are switched off in the athletics settings.');
  }
  const squad = await prisma.$queryRaw<Array<{ user_id: string }>>`
    select tm.user_id from athletics_results r
      join athletics_entries e on e.id = r.entry_id
      join team_entries te on te.id = e.team_entry_id
      join team_members tm on tm.team_id = te.team_id and tm.is_active and tm.left_at is null
     where r.id = ${resultId}::uuid`;
  const inSquad = new Set(squad.map((m) => m.user_id));
  if (legs.some((l) => !inSquad.has(l.user_id))) throw new BusinessRuleError(`${row.team_name}: a runner isn't in this squad.`);
  await prisma.$transaction([
    prisma.athletics_relay_legs.deleteMany({ where: { result_id: resultId } }),
    prisma.athletics_relay_legs.createMany({ data: legs.map((l) => ({ result_id: resultId, ...l })) }),
  ]);
}

/** Swap two athletes' lanes or start positions within a draft round's race. */
export async function swapSlots(prisma: Prisma, round: LoadedRound, a: string, b: string): Promise<void> {
  if (round.status !== 'draft') throw new BusinessRuleError('Unpublish the start lists to change them.');
  assertUnscored(round);
  const rows = await prisma.athletics_results.findMany({ where: { id: { in: [a, b] } }, select: { id: true, heat_id: true, lane: true, start_order: true } });
  const heatIds = new Set(round.athletics_heats.map((h) => h.id));
  if (rows.length !== 2 || !rows.every((r) => heatIds.has(r.heat_id))) throw new NotFoundError('Start position');
  const [x, y] = rows;
  // Lanes are unique per race: park one in null first so a same-race swap never collides.
  await prisma.$transaction([
    prisma.athletics_results.update({ where: { id: x.id }, data: { lane: null } }),
    prisma.athletics_results.update({ where: { id: y.id }, data: { heat_id: x.heat_id, lane: x.lane, start_order: x.start_order } }),
    prisma.athletics_results.update({ where: { id: x.id }, data: { heat_id: y.heat_id, lane: y.lane, start_order: y.start_order } }),
  ]);
}
