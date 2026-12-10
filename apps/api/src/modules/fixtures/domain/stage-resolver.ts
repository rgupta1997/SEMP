import { KNOCKOUT_ROUND, MANUAL_SLOTS_KEY, SLOT_CHANGED_KEY, THIRD_PLACE_ROUND, contingentKey, parsePoolWinnerLabel, groupRankingFor, isChessSport, isNoPointsDraw, isNoResult, readTieResolutions, walkoverCountsOf, stageConfigSchema } from '@semp/shared';
import type { Prisma } from '../../../infra/prisma.js';
import { khoAdtFields, poolTieFields, resolveRuleForDraw } from '../../standings/standings.service.js';
import { advanceInBracket } from '../bracket.js';
import { matchAudience, notifyMatch } from '../match-audience.js';
import { resolverFor } from '../../standings/domain/schemes.js';
import { computePoolStandings, isPoolComplete, type PoolFixture } from './generators/pool-standings.js';
import { assignStageSequence, type AssignedStageTree } from './stage-tree.js';

async function notifyTeamQualifies(prisma: Prisma, teamId: string): Promise<void> {
  const audience = await matchAudience(prisma, teamId, null);
  await notifyMatch(prisma, 'team_qualifies', audience, null, { body: 'Your team has qualified for the next stage.' });
}

const poolLetter = (poolNumber: number) => String.fromCharCode(64 + poolNumber);

type Side = 'home' | 'away';
const SIDES: readonly Side[] = ['home', 'away'];


const liveObj = (live: unknown): Record<string, any> => (live && typeof live === 'object' ? live as Record<string, any> : {});
export const isManualSlot = (live: unknown, side: Side): boolean => liveObj(live)[MANUAL_SLOTS_KEY]?.[side] === true;

/** Not started: nothing played, so its teams may still change. A structural bye counts. */
export const isUnplayed = (f: { status: string; home_score: number | null; away_score: number | null }): boolean =>
  ['scheduled', 'postponed', 'bye'].includes(f.status) && f.home_score == null && f.away_score == null;

export type SlotAction = { kind: 'none' } | { kind: 'set'; teamId: string | null } | { kind: 'warn'; expected: string };

/**
 * What a labelled slot should do now. `want`: the team its source decided, or undefined
 * while the source is undecided (a result reopened). A played match is never rewritten;
 * a wrong team there is flagged for the organiser instead.
 */
export function reconcileSlot(current: string | null, want: string | undefined, unplayed: boolean): SlotAction {
  if (want === undefined) return current != null && unplayed ? { kind: 'set', teamId: null } : { kind: 'none' };
  if (current === want) return { kind: 'none' };
  return unplayed ? { kind: 'set', teamId: want } : { kind: 'warn', expected: want };
}

// Stores or clears the "changed after it started" flag for one side, only when it differs.
async function markSlotChanged(prisma: Prisma, f: { id: string; live_state: unknown }, side: Side, expected: string | null): Promise<void> {
  const current = liveObj(f.live_state)[SLOT_CHANGED_KEY] ?? {};
  if ((current[side] ?? null) === expected) return;
  const next = { ...current };
  if (expected) next[side] = expected; else delete next[side];
  await prisma.$executeRaw`
    update fixtures
    set live_state = case when ${Object.keys(next).length === 0}
      then coalesce(live_state, '{}'::jsonb) - ${SLOT_CHANGED_KEY}
      else jsonb_set(coalesce(live_state, '{}'::jsonb), ${`{${SLOT_CHANGED_KEY}}`}::text[], ${JSON.stringify(next)}::jsonb, true) end
    where id = ${f.id}::uuid`;
}

type SlotRow = {
  id: string; status: string; home_score: number | null; away_score: number | null; live_state: unknown;
  home_team_id: string | null; away_team_id: string | null; home_slot_label: string | null; away_slot_label: string | null;
  bracket_position: number | null; stage_sequence: number | null;
};

/**
 * Brings one labelled side in line with its source. Returns the team newly placed (for the
 * "qualified" notice), if any. The label always stays: it is how a later correction finds
 * the slot again.
 */
async function reconcileSide(prisma: Prisma, drawId: string, row: SlotRow, side: Side, want: string | undefined): Promise<string | null> {
  if (isManualSlot(row.live_state, side)) return null;
  const current = side === 'home' ? row.home_team_id : row.away_team_id;
  const action = reconcileSlot(current, want, isUnplayed(row));
  if (action.kind === 'warn') { await markSlotChanged(prisma, row, side, action.expected); return null; }
  await markSlotChanged(prisma, row, side, null);
  if (action.kind === 'none') return null;
  await prisma.fixtures.update({ where: { id: row.id }, data: { [`${side}_team_id`]: action.teamId } });
  if (side === 'home') row.home_team_id = action.teamId; else row.away_team_id = action.teamId;
  // A structural bye (the other side never labelled): the lone team wins it and moves on.
  if (row.status === 'bye' && row.bracket_position != null) {
    const team = row.home_team_id ?? row.away_team_id;
    await prisma.fixtures.update({ where: { id: row.id }, data: { winner_team_id: team } });
    if (team) await advanceInBracket(prisma, drawId, row.bracket_position, team, row.stage_sequence ?? 1);
  }
  return action.teamId;
}

const SLOT_SELECT = {
  id: true, status: true, home_score: true, away_score: true, live_state: true, bracket_position: true, stage_sequence: true,
  home_team_id: true, away_team_id: true, home_slot_label: true, away_slot_label: true,
} as const;

type FixtureRow = {
  id: string;
  stage_sequence: number | null;
  pool_number: number | null;
  bracket_position: number | null;
  round: string | null;
  status: string;
  home_team_id: string | null;
  away_team_id: string | null;
  home_slot_label: string | null;
  away_slot_label: string | null;
  winner_team_id: string | null;
  home_score: number | null;
  away_score: number | null;
  live_state: unknown;
  teams_fixtures_home_team_idToteams: { organization_id: string; org_unit_id: string | null } | null;
  teams_fixtures_away_team_idToteams: { organization_id: string; org_unit_id: string | null } | null;
};

/**
 * Pool standings are keyed by CONTINGENT, exactly as the championship table is.
 *
 * This mattered more here than anywhere else and was the easiest place to miss.
 * `computePoolStandings` resolves qualifier labels - "A1" has to name exactly one
 * team - by ranking these keys. Keyed on the organisation, a pool containing
 * Bangalore and Mumbai would see one competitor with twice the matches, and "A1"
 * would resolve to whichever team the collapsed row happened to map to. The
 * knockout stage would then be built from a bracket seeded by a coin flip, and
 * nothing would report an error.
 */
function toSchemeFixture(f: FixtureRow): PoolFixture {
  const key = (side: FixtureRow['teams_fixtures_home_team_idToteams']) =>
    (side ? contingentKey({ orgId: side.organization_id, unitId: side.org_unit_id ?? null }) : null);
  return {
    status: f.status, round: f.round,
    home_team_id: f.home_team_id, away_team_id: f.away_team_id,
    home_entity_id: key(f.teams_fixtures_home_team_idToteams),
    away_entity_id: key(f.teams_fixtures_away_team_idToteams),
    home_score: f.home_score, away_score: f.away_score,
    winner_team_id: f.winner_team_id,
    no_result: isNoResult(f.live_state),
    draw_no_points: isNoPointsDraw(f.live_state),
    walkover_counts: walkoverCountsOf(f.live_state),
    pool_number: f.pool_number, stage_sequence: f.stage_sequence, bracket_position: f.bracket_position,
    ...poolTieFields(f.live_state),
    ...khoAdtFields(f.live_state),
  };
}

// Best-effort, called after every result/live-score write - a resolution hiccup must
// never fail the scorer's request, exactly like advanceWinner/refreshStandings.
export async function resolveStageAdvancement(prisma: Prisma, tournamentDisciplineId: string): Promise<void> {
  try {
    const td = await prisma.tournament_disciplines.findUnique({
      where: { id: tournamentDisciplineId },
      select: {
        format_config: true, discipline_id: true, format_id: true,
        disciplines: { select: { entry_type: true } },
        tournament_sports: { select: { format_id: true, sports: { select: { name: true } }, tournaments: { select: { championship_id: true } } } },
      },
    });
    if (!td) return;
    // The 3rd-place play-off is filled for EVERY knockout - a plain single-stage bracket
    // and a legacy one too, not only group-then-knockout draws.
    await resolveThirdPlaceLabels(prisma, tournamentDisciplineId, await loadFixtures(prisma, tournamentDisciplineId));
    const parsed = stageConfigSchema.safeParse(td.format_config);
    if (!parsed.success) return; // this discipline wasn't built with the stage wizard - nothing to resolve

    const championshipId = td.tournament_sports?.tournaments?.championship_id;
    if (!championshipId) return;
    const formatId = td.format_id ?? td.tournament_sports?.format_id ?? null;
    const chess = isChessSport(td.tournament_sports?.sports?.name) ? { team: td.disciplines?.entry_type === 'team' } : undefined;
    const rule = await resolveRuleForDraw(prisma, championshipId, td.discipline_id ?? null, formatId, chess);

    const tree = assignStageSequence(parsed.data.root);
    // Knockout pools: catch up any winner a result path did not push on (idempotent).
    if (tree.stages.some((s) => s.node.type === 'knockout' && s.node.pools?.length)) {
      await fillPoolWinnerLabels(prisma, tournamentDisciplineId, await loadFixtures(prisma, tournamentDisciplineId));
    }
    // Single-stage draw (no branches beyond the root) - nothing to resolve, even
    // though the config technically parsed. Cheap early exit.
    if (tree.stages.length <= 1) return;

    const all = await loadFixtures(prisma, tournamentDisciplineId);
    const resolutions = readTieResolutions(td.format_config);
    const sport = td.tournament_sports?.sports?.name;

    for (const stage of tree.stages) {
      if (stage.node.type === 'knockout' && stage.node.pools?.length) {
        await resolveKnockoutPoolQualifiers(prisma, tournamentDisciplineId, stage.sequence, all, tree);
        continue;
      }
      if (stage.node.type !== 'group') continue;
      const ranking = groupRankingFor(rule, sport, stage.node);
      const stageFixtures = all.filter((f) => (f.stage_sequence ?? 1) === stage.sequence);
      const poolNumbers = new Set(stageFixtures.map((f) => f.pool_number).filter((n): n is number => n != null));
      for (const poolNumber of poolNumbers) {
        const poolFixtures = stageFixtures.filter((f) => f.pool_number === poolNumber).map(toSchemeFixture);
        if (!isPoolComplete(poolFixtures)) {
          // A result reopened: its qualifiers are undecided again, so unplayed slots go back to TBD.
          await releasePoolLabels(prisma, tournamentDisciplineId, stage.sequence, poolNumber, tree);
          continue;
        }
        const { standings, tied } = computePoolStandings(poolFixtures, ranking, resolverFor(resolutions, 'pool', stage.sequence, poolNumber));
        await resolveGroupQualifierLabels(prisma, tournamentDisciplineId, stage.sequence, poolNumber, standings, tied, tree);
      }
    }
    // Group winners may have just filled an SF; re-read before the play-off is filled.
    await resolveThirdPlaceLabels(prisma, tournamentDisciplineId, await loadFixtures(prisma, tournamentDisciplineId));
  } catch (err) {
    console.error(`[stages] advancement failed for draw ${tournamentDisciplineId}:`, err);
  }
}

// Resolves one pool's qualifier labels ("A1", "B2", ...) into teams on every fixture of a
// stage this pool feeds. Re-run after every result: a slot it filled keeps its label, so a
// corrected result swaps the team while that match is unplayed (see reconcileSlot).
async function resolveGroupQualifierLabels(
  prisma: Prisma,
  drawId: string,
  producingSequence: number,
  poolNumber: number,
  standings: ReadonlyArray<{ rank: number; teamId: string }>,
  ambiguous: Set<number>,
  tree: AssignedStageTree,
): Promise<void> {
  const childSequences = tree.stages.filter((s) => s.parentSequence === producingSequence).map((s) => s.sequence);
  if (childSequences.length === 0) return;

  for (const standing of standings) {
    const label = `${poolLetter(poolNumber)}${standing.rank}`;
    const targets = await prisma.fixtures.findMany({
      where: { tournament_discipline_id: drawId, stage_sequence: { in: childSequences }, OR: [{ home_slot_label: label }, { away_slot_label: label }] },
      select: SLOT_SELECT,
    });

    if (ambiguous.has(standing.rank)) {
      // A tied rank is never guessed: the slot goes (or stays) empty and says why.
      console.error(`[stages] pool ${poolNumber} (stage ${producingSequence}) rank ${standing.rank} is tied - skipping qualifier resolution for it`);
      for (const t of targets) {
        for (const side of SIDES) if ((side === 'home' ? t.home_slot_label : t.away_slot_label) === label) await reconcileSide(prisma, drawId, t, side, undefined);
        if ((t.home_slot_label === label && t.home_team_id == null) || (t.away_slot_label === label && t.away_team_id == null)) {
          await flagTieBlocked(prisma, t.id, poolNumber, standing.rank);
        }
      }
      continue;
    }

    for (const t of targets) {
      let placed: string | null = null;
      for (const side of SIDES) {
        if ((side === 'home' ? t.home_slot_label : t.away_slot_label) !== label) continue;
        placed = (await reconcileSide(prisma, drawId, t, side, standing.teamId)) ?? placed;
      }
      if (!placed) continue;
      await clearTieBlocked(prisma, t.id);
      await notifyTeamQualifies(prisma, placed);
    }
  }
}

// Every slot this pool feeds, back to TBD where unplayed (its qualifiers are undecided again).
async function releasePoolLabels(prisma: Prisma, drawId: string, producingSequence: number, poolNumber: number, tree: AssignedStageTree): Promise<void> {
  const childSequences = tree.stages.filter((s) => s.parentSequence === producingSequence).map((s) => s.sequence);
  if (childSequences.length === 0) return;
  const mine = new RegExp(`^${poolLetter(poolNumber)}\\d+$`);
  const filled = await prisma.fixtures.findMany({
    where: {
      tournament_discipline_id: drawId, stage_sequence: { in: childSequences },
      OR: [{ home_team_id: { not: null }, home_slot_label: { startsWith: poolLetter(poolNumber) } }, { away_team_id: { not: null }, away_slot_label: { startsWith: poolLetter(poolNumber) } }],
    },
    select: SLOT_SELECT,
  });
  for (const t of filled) {
    for (const side of SIDES) if (mine.test((side === 'home' ? t.home_slot_label : t.away_slot_label) ?? '')) await reconcileSide(prisma, drawId, t, side, undefined);
  }
}

const DECIDED = new Set(['completed', 'walkover']);
const loserOf = (f: FixtureRow) => (f.winner_team_id === f.home_team_id ? f.away_team_id : f.home_team_id);

// A pool's last match is the one no "W:<position>" label points at. Once decided,
// its winner is rank 1 and its loser rank 2 for the stages the pools feed.
async function resolveKnockoutPoolQualifiers(prisma: Prisma, drawId: string, sequence: number, all: FixtureRow[], tree: AssignedStageTree): Promise<void> {
  const stageFx = all.filter((f) => (f.stage_sequence ?? 1) === sequence && f.bracket_position != null && f.pool_number != null);
  const fed = new Set(stageFx.flatMap((f) => [parsePoolWinnerLabel(f.home_slot_label), parsePoolWinnerLabel(f.away_slot_label)]));
  for (const last of stageFx.filter((f) => !fed.has(f.bracket_position))) {
    if (!DECIDED.has(last.status) || !last.winner_team_id) {
      await releasePoolLabels(prisma, drawId, sequence, last.pool_number!, tree);
      continue;
    }
    const loser = loserOf(last);
    const standings = [{ rank: 1, teamId: last.winner_team_id }, ...(loser ? [{ rank: 2, teamId: loser }] : [])];
    await resolveGroupQualifierLabels(prisma, drawId, sequence, last.pool_number!, standings, new Set(), tree);
  }
}

// Keeps every "W:<position>" side in line with that match's winner: fills it, swaps it after a
// correction, or empties it when the result is reopened - while the match is unplayed.
async function fillPoolWinnerLabels(prisma: Prisma, drawId: string, all: FixtureRow[]): Promise<void> {
  for (const f of all) {
    for (const side of SIDES) {
      const pos = parsePoolWinnerLabel(side === 'home' ? f.home_slot_label : f.away_slot_label);
      if (pos == null) continue;
      const src = all.find((x) => (x.stage_sequence ?? 1) === (f.stage_sequence ?? 1) && x.bracket_position === pos);
      const want = src && DECIDED.has(src.status) && src.winner_team_id ? src.winner_team_id : undefined;
      await reconcileSide(prisma, drawId, f, side, want);
    }
  }
}

// Marks a still-unresolved fixture as blocked by a tie the standings can't break, so
// the frontend can show "tied - resolve it on the pool table" instead of a bare
// placeholder. Stored on live_state (no migration needed), merged so it doesn't
// disturb any other live-scoring keys already there.
async function flagTieBlocked(prisma: Prisma, fixtureId: string, pool: number, rank: number): Promise<void> {
  await prisma.$executeRaw`
    update fixtures
    set live_state = jsonb_set(coalesce(live_state, '{}'::jsonb), '{tie_blocked}', ${JSON.stringify({ pool, rank })}::jsonb, true)
    where id = ${fixtureId}::uuid`;
}

async function clearTieBlocked(prisma: Prisma, fixtureId: string): Promise<void> {
  await prisma.$executeRaw`
    update fixtures set live_state = (coalesce(live_state, '{}'::jsonb) - 'tie_blocked') where id = ${fixtureId}::uuid`;
}

const loadFixtures = (prisma: Prisma, drawId: string): Promise<FixtureRow[]> => prisma.fixtures.findMany({
  where: { tournament_discipline_id: drawId },
  select: {
    id: true, stage_sequence: true, pool_number: true, bracket_position: true, round: true, status: true,
    home_team_id: true, away_team_id: true, home_slot_label: true, away_slot_label: true, winner_team_id: true,
    home_score: true, away_score: true, live_state: true,
    teams_fixtures_home_team_idToteams: { select: { organization_id: true, org_unit_id: true } },
    teams_fixtures_away_team_idToteams: { select: { organization_id: true, org_unit_id: true } },
  },
});

type NextMatchRow = { stage_sequence: number | null; round: string | null; home_slot_label: string | null; away_slot_label: string | null };

/**
 * Whether the loser of a bracket match still has a match to play: a semi-final feeding a
 * 3rd-place play-off, or a knockout pool's final whose runner-up ("A2") feeds a later stage.
 */
export function loserHasNextMatch(
  fx: { stage_sequence: number | null; pool_number: number | null; bracket_position: number | null; round: string | null },
  all: ReadonlyArray<NextMatchRow>,
  childSequences: ReadonlyArray<number>,
): boolean {
  if (fx.bracket_position == null) return false;
  const stage = fx.stage_sequence ?? 1;
  const labels = (f: NextMatchRow) => [f.home_slot_label, f.away_slot_label];
  const same = all.filter((f) => (f.stage_sequence ?? 1) === stage);
  if (same.some((f) => labels(f).includes(`L${fx.bracket_position}`))) return true;
  // A plain play-off has no labels until filled; it always takes both semi losers.
  if (fx.round === KNOCKOUT_ROUND.semiFinal && same.some((f) => f.round === THIRD_PLACE_ROUND)) return true;
  if (fx.pool_number == null) return false;
  const isPoolFinal = !same.some((f) => labels(f).some((l) => parsePoolWinnerLabel(l) === fx.bracket_position));
  const runnerUp = `${poolLetter(fx.pool_number)}2`;
  return isPoolFinal && all.some((f) => childSequences.includes(f.stage_sequence ?? 1) && labels(f).includes(runnerUp));
}

export async function loserPlaysOn(
  prisma: Prisma,
  fx: { tournament_discipline_id: string | null; stage_sequence: number | null; pool_number: number | null; bracket_position: number | null; round: string | null },
): Promise<boolean> {
  if (!fx.tournament_discipline_id || fx.bracket_position == null) return false;
  const [td, all] = await Promise.all([
    prisma.tournament_disciplines.findUnique({ where: { id: fx.tournament_discipline_id }, select: { format_config: true } }),
    prisma.fixtures.findMany({
      where: { tournament_discipline_id: fx.tournament_discipline_id },
      select: { stage_sequence: true, round: true, home_slot_label: true, away_slot_label: true },
    }),
  ]);
  const parsed = stageConfigSchema.safeParse(td?.format_config);
  const children = parsed.success
    ? assignStageSequence(parsed.data.root).stages.filter((s) => s.parentSequence === (fx.stage_sequence ?? 1)).map((s) => s.sequence)
    : [];
  return loserHasNextMatch(fx, all, children);
}

// Keeps each '3rd Place' side in line with its semi-final's loser (L{n} labels). A row from the
// plain generator has no labels: an empty side takes its SF's label when first filled, so a
// later correction can find it. A side filled before labels were kept has none: left alone.
async function resolveThirdPlaceLabels(prisma: Prisma, drawId: string, all: FixtureRow[]): Promise<void> {
  const sfsOf = (stage: number) => all
    .filter((f) => (f.stage_sequence ?? 1) === stage && f.round === KNOCKOUT_ROUND.semiFinal && f.bracket_position != null)
    .sort((a, b) => a.bracket_position! - b.bracket_position!);
  const labelOf = (row: FixtureRow, side: Side): string | null => {
    const label = side === 'home' ? row.home_slot_label : row.away_slot_label;
    if (label) return label.startsWith('L') ? label : null;
    if (row.round !== THIRD_PLACE_ROUND || (side === 'home' ? row.home_team_id : row.away_team_id) != null) return null;
    const sf = sfsOf(row.stage_sequence ?? 1)[side === 'home' ? 0 : 1];
    return sf ? `L${sf.bracket_position}` : null;
  };
  for (const row of all) {
    for (const side of SIDES) {
      const label = labelOf(row, side);
      if (!label) continue;
      const sf = all.find((f) => (f.stage_sequence ?? 1) === (row.stage_sequence ?? 1) && f.bracket_position === Number(label.slice(1)));
      const decided = sf && DECIDED.has(sf.status) && sf.winner_team_id;
      const loser = decided ? (sf!.winner_team_id === sf!.home_team_id ? sf!.away_team_id : sf!.home_team_id) : null;
      const want = loser ?? undefined;
      // A derived side gets its label written the first time it is filled.
      if (want && !(side === 'home' ? row.home_slot_label : row.away_slot_label)) {
        await prisma.fixtures.update({ where: { id: row.id }, data: { [`${side}_slot_label`]: label } });
      }
      await reconcileSide(prisma, drawId, row, side, want);
    }
  }
}
