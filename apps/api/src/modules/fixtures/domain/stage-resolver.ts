import { KNOCKOUT_ROUND, THIRD_PLACE_ROUND, contingentKey, parsePoolWinnerLabel, groupRankingFor, isChessSport, isNoPointsDraw, isNoResult, readTieResolutions, walkoverCountsOf, stageConfigSchema } from '@semp/shared';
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
        if (!isPoolComplete(poolFixtures)) continue;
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

// Resolves one pool's qualifier labels ("A1", "B2", ...) into real team ids on every
// fixture belonging to a stage this pool feeds. Idempotent: only ever touches rows
// where the label is still present, so re-running after a pool is already resolved
// is a safe no-op.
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
    // Select real team ids too - a side already carrying a real team_id has already
    // been resolved (either by us earlier, or by an organiser manually editing the
    // fixture through the generic editor before this pool naturally finished) and
    // must never be overwritten, even though its slot_label is still sitting there
    // unset. Only ever fill a side that is BOTH labelled AND still null.
    const targets = await prisma.fixtures.findMany({
      where: {
        tournament_discipline_id: drawId,
        stage_sequence: { in: childSequences },
        OR: [{ home_slot_label: label }, { away_slot_label: label }],
      },
      select: { id: true, home_slot_label: true, away_slot_label: true, home_team_id: true, away_team_id: true },
    });

    if (ambiguous.has(standing.rank)) {
      // A rank inside an unresolved tie must not be guessed - leave the placeholder
      // as-is, but flag every fixture waiting on it so the organiser can SEE why a
      // bracket slot is stuck instead of only finding out via a server log. Cleared
      // automatically once the tie is broken and this label resolves normally below.
      console.error(`[stages] pool ${poolNumber} (stage ${producingSequence}) rank ${standing.rank} is tied - skipping qualifier resolution for it`);
      for (const t of targets) {
        if ((t.home_slot_label === label && t.home_team_id == null) || (t.away_slot_label === label && t.away_team_id == null)) {
          await flagTieBlocked(prisma, t.id, poolNumber, standing.rank);
        }
      }
      continue;
    }

    for (const t of targets) {
      const data: Record<string, unknown> = {};
      if (t.home_slot_label === label && t.home_team_id == null) { data.home_team_id = standing.teamId; data.home_slot_label = null; }
      if (t.away_slot_label === label && t.away_team_id == null) { data.away_team_id = standing.teamId; data.away_slot_label = null; }
      if (Object.keys(data).length === 0) continue; // both sides already resolved/manually set - nothing to do
      await prisma.fixtures.update({ where: { id: t.id }, data });
      await clearTieBlocked(prisma, t.id);
      await notifyTeamQualifies(prisma, standing.teamId);

      // If that update fully resolved a structural bye row (the other side was
      // never labeled - see stage-orchestrator.ts), the lone team is the winner:
      // finalize it and push it forward, exactly like propagateByes does at stage 1.
      const refreshed = await prisma.fixtures.findUnique({
        where: { id: t.id },
        select: { status: true, home_team_id: true, away_team_id: true, bracket_position: true, stage_sequence: true },
      });
      if (refreshed?.status === 'bye' && refreshed.bracket_position != null) {
        const team = refreshed.home_team_id ?? refreshed.away_team_id;
        if (team) {
          await prisma.fixtures.update({ where: { id: t.id }, data: { winner_team_id: team } });
          await advanceInBracket(prisma, drawId, refreshed.bracket_position, team, refreshed.stage_sequence ?? 1);
        }
      }
    }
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
    if (!DECIDED.has(last.status) || !last.winner_team_id) continue;
    const loser = loserOf(last);
    const standings = [{ rank: 1, teamId: last.winner_team_id }, ...(loser ? [{ rank: 2, teamId: loser }] : [])];
    await resolveGroupQualifierLabels(prisma, drawId, sequence, last.pool_number!, standings, new Set(), tree);
  }
}

// Fills "W:<position>" sides from decided matches. Only empty sides, so a hand edit stays.
async function fillPoolWinnerLabels(prisma: Prisma, drawId: string, all: FixtureRow[]): Promise<void> {
  for (const f of all) {
    if (DECIDED.has(f.status)) continue;
    const data: Record<string, string> = {};
    for (const side of ['home', 'away'] as const) {
      const pos = parsePoolWinnerLabel(side === 'home' ? f.home_slot_label : f.away_slot_label);
      if (pos == null || (side === 'home' ? f.home_team_id : f.away_team_id) != null) continue;
      const src = all.find((x) => (x.stage_sequence ?? 1) === (f.stage_sequence ?? 1) && x.bracket_position === pos);
      if (src && DECIDED.has(src.status) && src.winner_team_id) data[`${side}_team_id`] = src.winner_team_id;
    }
    if (Object.keys(data).length) await prisma.fixtures.update({ where: { id: f.id }, data });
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

// Resolves any '3rd Place' row's L{n} labels once the referenced semifinal (within
// the same stage_sequence) has a decided winner. A row from the plain generator has no
// labels: its sides are the losers of that stage's two SFs, in bracket order.
async function resolveThirdPlaceLabels(prisma: Prisma, drawId: string, all: FixtureRow[]): Promise<void> {
  const sfsOf = (stage: number) => all
    .filter((f) => (f.stage_sequence ?? 1) === stage && f.round === KNOCKOUT_ROUND.semiFinal && f.bracket_position != null)
    .sort((a, b) => a.bracket_position! - b.bracket_position!);
  const labelOf = (row: FixtureRow, side: 'home' | 'away'): string | null => {
    const label = side === 'home' ? row.home_slot_label : row.away_slot_label;
    if (label?.startsWith('L')) return label;
    if (row.round !== THIRD_PLACE_ROUND || row.home_slot_label || row.away_slot_label) return null;
    const sf = sfsOf(row.stage_sequence ?? 1)[side === 'home' ? 0 : 1];
    return sf ? `L${sf.bracket_position}` : null;
  };
  const pending = all.filter((f) => labelOf(f, 'home') || labelOf(f, 'away'));
  for (const row of pending) {
    const data: Record<string, unknown> = {};
    for (const side of ['home', 'away'] as const) {
      const label = labelOf(row, side);
      if (!label) continue;
      if ((side === 'home' ? row.home_team_id : row.away_team_id) != null) continue; // already resolved or manually set - don't clobber
      const sfPosition = Number(label.slice(1));
      const sf = all.find((f) => (f.stage_sequence ?? 1) === (row.stage_sequence ?? 1) && f.bracket_position === sfPosition);
      if (!sf || (sf.status !== 'completed' && sf.status !== 'walkover') || !sf.winner_team_id) continue; // not decided yet
      const loser = sf.winner_team_id === sf.home_team_id ? sf.away_team_id : sf.home_team_id;
      if (!loser) continue;
      data[`${side}_team_id`] = loser;
      data[`${side}_slot_label`] = null;
    }
    if (Object.keys(data).length > 0) await prisma.fixtures.update({ where: { id: row.id }, data });
  }
}
