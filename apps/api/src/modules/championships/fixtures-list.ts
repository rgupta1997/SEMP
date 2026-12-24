import type { Prisma } from '../../infra/prisma.js';
import { tieTemplateFor } from '@semp/shared';
import { poolNamesOf } from '../fixtures/domain/stage-tree.js';

// All fixtures across a championship, flattened with team / org / ground / sport
// names. Shared by the authed Schedule view and the public share page (no contact
// data is included, so it's safe for unauthenticated viewers).
//
// Athletics races of a round still in draft are the organiser's working copy: kept only
// for viewers `canSeeDrafts` says yes to (the sport's organisers). The public sees none.
export async function listChampionshipFixtures(
  prisma: Prisma, championshipId: string,
  opts: { canSeeDrafts?: (sportId: string) => Promise<boolean> } = {},
) {
  const fixtures = await prisma.fixtures.findMany({
    where: { tournament_disciplines: { tournament_sports: { tournaments: { championship_id: championshipId } } } },
    include: {
      // The unit comes with each side, because who a squad plays FOR is what every
      // screen labels it by. Without it, an internal championship's results read
      // "Northfield vs Northfield" on every row - the organisation is the same for
      // both sides and says nothing.
      teams_fixtures_home_team_idToteams: {
        select: {
          id: true, name: true, short_name: true,
          organizations: { select: { short_name: true, name: true } },
          org_units: { select: { id: true, name: true, code: true, type: true } },
        },
      },
      teams_fixtures_away_team_idToteams: {
        select: {
          id: true, name: true, short_name: true,
          organizations: { select: { short_name: true, name: true } },
          org_units: { select: { id: true, name: true, code: true, type: true } },
        },
      },
      venue_grounds: { select: { id: true, name: true, venues: { select: { name: true } } } },
      athletics_heats: { select: { athletics_rounds: { select: { status: true, round_type: true } } } },
      tournament_disciplines: {
        select: {
          entry_type: true,
          disciplines: { select: { name: true, entry_type: true } },
          tournament_sports: {
            select: {
              sport_id: true,
              sports: { select: { name: true, icon: true } },
              tournaments: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
    // Match number first: it was allocated in scheduled order, so this is the same
    // ordering as before for anything numbered, and it keeps the list stable when a
    // fixture is later rescheduled - the numbers on people's sheets do not move.
    // Unnumbered fixtures fall back to the old ordering, at the end.
    orderBy: [{ match_no: { sort: 'asc', nulls: 'last' } }, { scheduled_at: 'asc' }, { created_at: 'asc' }],
  });
  const draftSports = new Set(fixtures.filter((f) => f.athletics_heats?.athletics_rounds.status === 'draft')
    .map((f) => f.tournament_disciplines?.tournament_sports?.sport_id).filter((id): id is string => !!id));
  const seesDrafts = new Set<string>();
  for (const id of draftSports) if (opts.canSeeDrafts && await opts.canSeeDrafts(id)) seesDrafts.add(id);
  const visible = fixtures.filter((f) => f.athletics_heats?.athletics_rounds.status !== 'draft'
    || seesDrafts.has(f.tournament_disciplines?.tournament_sports?.sport_id ?? ''));
  // One namer per draw: "Pool A" in a first stage, "League" / "Super league A" in a later one.
  // Every draw's config: pool names, and whether its matches are ties of several rubbers.
  const drawIds = [...new Set(fixtures.map((f) => f.tournament_discipline_id).filter((id): id is string => !!id))];
  const configs = drawIds.length
    ? await prisma.tournament_disciplines.findMany({ where: { id: { in: drawIds } }, select: { id: true, format_config: true } })
    : [];
  const namers = new Map(configs.map((d) => [d.id, poolNamesOf(d.format_config)]));
  const tieSizes = new Map(configs.map((d) => [d.id, tieSizeOf(d.format_config)]));
  const poolNameOf = (f: (typeof fixtures)[number]) =>
    (f.pool_number == null ? null : (namers.get(f.tournament_discipline_id ?? '') ?? poolNamesOf(null))(f.stage_sequence ?? 1, f.pool_number));
  return visible.map((f) => ({
    id: f.id,
    /** Sequential within the championship. How a person refers to this match. */
    match_no: f.match_no,
    status: f.status,
    round: f.round,
    scheduled_at: f.scheduled_at,
    duration_minutes: f.duration_minutes,
    tournament_discipline_id: f.tournament_discipline_id,
    entry_type: f.tournament_disciplines?.entry_type ?? null,
    home_score: f.home_score,
    away_score: f.away_score,
    winner_team_id: f.winner_team_id,
    // The scorecard state machine, so a results list can show what is official and
    // offer the lock. Public viewers see it too, and should: "locked" is the whole
    // basis of the verified claim, and hiding it would leave a spectator unable to
    // tell a provisional score from a final one.
    scorecard_status: f.scorecard_status,
    submitted_at: f.submitted_at,
    locked_at: f.locked_at,
    home_team_id: f.home_team_id,
    away_team_id: f.away_team_id,
    venue_ground_id: f.venue_ground_id,
    official_id: f.official_id,
    pool_number: f.pool_number,
    pool_name: poolNameOf(f),
    bracket_position: f.bracket_position,
    // Which stage of a group+knockout draw this row belongs to, and its
    // not-yet-resolved placeholder (e.g. "A1", "1st in Pool A") if the real team
    // isn't known yet - without these, every fixture reads as stage 1 on the
    // frontend, which merges a pool stage and its knockout stage into one bucket.
    stage_sequence: f.stage_sequence,
    home_slot_label: f.home_slot_label,
    away_slot_label: f.away_slot_label,
    live_state: f.live_state,
    tie: tieOfFixture(f, tieSizes.get(f.tournament_discipline_id ?? '')),
    ground: f.venue_grounds ? { id: f.venue_grounds.id, name: f.venue_grounds.name, venue: f.venue_grounds.venues?.name ?? null } : null,
    sport: f.tournament_disciplines?.tournament_sports?.sports?.name ?? null,
    // The catalogue sport, so the organiser screens can tell which matches a
    // sport organiser may act on.
    sport_id: f.tournament_disciplines?.tournament_sports?.sport_id ?? null,
    sport_icon: f.tournament_disciplines?.tournament_sports?.sports?.icon ?? null,
    tournament: f.tournament_disciplines?.tournament_sports?.tournaments ?? null,
    discipline: f.tournament_disciplines?.disciplines?.name ?? null,
    // Optional external full-scorecard link (e.g. CrickHeroes) set by the scorer.
    scorecard_url: (f.live_state as any)?.scorecard_url ?? null,
    home: f.teams_fixtures_home_team_idToteams,
    away: f.teams_fixtures_away_team_idToteams,
    // An athletics race: no sides, its results live in the athletics tables.
    athletics: f.athletics_heats ? {
      round_type: f.athletics_heats.athletics_rounds.round_type,
      round_status: f.athletics_heats.athletics_rounds.status,
      under_review: f.lock_version > 0 && f.scorecard_status !== 'locked',
    } : null,
  }));
}

/** rubbers is null when only the sport's default says it is a tie: the count is not known. */
interface TieSize { rubbers: number | null; unit: 'rubbers' | 'boards' }

// A draw scored as a tie (team badminton, chess boards...), from its stored scoring template.
function tieSizeOf(cfg: unknown): TieSize | null {
  const sc = (cfg as any)?.scoring;
  const n = sc?.fixtureType === 'tie' && Array.isArray(sc.tie?.rubbers) ? sc.tie.rubbers.length : 0;
  return n > 1 ? { rubbers: n, unit: sc.tie.boardPoints ? 'boards' : 'rubbers' } : null;
}

// Same rule as the scoring console: the match's own tie, else the draw's stored one, else the
// sport's standard tie for a team discipline not already scored as a single match.
function tieOfFixture(f: { live_state: unknown; tournament_disciplines: any }, draw: TieSize | null | undefined): TieSize | null {
  const ls = f.live_state as any;
  const own = Array.isArray(ls?.tie?.rubbers) ? ls.tie.rubbers.length : 0;
  if (own > 1) return { rubbers: own, unit: ls?.tieSpec?.boardPoints ? 'boards' : (draw?.unit ?? 'rubbers') };
  if (draw) return draw;
  const td = f.tournament_disciplines;
  const entry = td?.disciplines?.entry_type ?? null;
  const scoredSingle = Array.isArray(ls?.rally) && ls.rally.length > 0;
  if ((entry !== null && entry !== 'team') || scoredSingle) return null;
  const fallback = tieSizeOf({ scoring: tieTemplateFor(td?.tournament_sports?.sports?.name) });
  return fallback && { ...fallback, rubbers: null };
}
