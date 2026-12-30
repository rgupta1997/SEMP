import {
  CLEAN_SHEET_NOUNS, EVENT_STATS_LEADERS, KNOCKOUT_ROUND, SPORT_MILESTONES, SPORT_POTT_ROWS, SPORT_POTT_WEIGHTS, SPORT_REMAINING_ROWS, STATS_MIRROR_KEY,
  SPORT_STATS_CLOSE_MARGIN, SPORT_STATS_SKIP_KEYS, SPORT_TOP_MATCHES, THIRD_PLACE_ROUND,
  foldCareerStats, isIndividualMetric, provenPlayed, squadCopies, isKnockoutRound, isStatsMatch, knockoutRoundSize, metricsFor, scoreNounFor, statSpecFor,
  type EventStatsBoard, type SportStats, type SportStatsBest, type SportStatsDraw, type SportStatsMatch,
  type SportStatsMilestone, type SportStatsPott, type SportStatsRound, type SportStatsScorer, type ScorerStanding, type SportStatsTotal, type SportStatsUpcoming,
  type EventStatsRecord, type StatMetric,
  NO_MATCH_BESTS_FAMILIES, DEFAULT_LEAGUE_LABEL, POOL_FINAL_ROUND, stageConfigSchema, type KnockoutStage,
  innerScoreOf, RUBBER_FAMILIES, TYPED_SCORE_IN_GAMES, type InnerScore,
} from '@semp/shared';
import type { Db } from '../../infra/prisma.js';
import { NotFoundError } from '../../shared/errors.js';

// Per-team record, used here only: clean sheets, who is still in, and which players are alive.
type SportTeamStatus = 'champion' | 'in' | 'out' | 'finished';
interface SportStatsTeam extends EventStatsRecord {
  team_id: string; label: string; draw: string; scored: number; conceded: number; clean_sheets: number; status: SportTeamStatus;
}
import { SIDE_SHEETED, TEAM_LABEL, WINS_BOARD_FAMILIES } from './event-stats.service.js';
import { assignStageSequence } from '../fixtures/domain/stage-tree.js';

// One sport in depth for the Stats page. Same rule as the overview: only LOCKED
// fixtures count, so every figure here is official and grows as results land.

const PLAYED = new Set(['completed', 'walkover']);
const SKIP = new Set<string>(SPORT_STATS_SKIP_KEYS);
const GROUP_STAGE = 'Group stage';
/** Rounds of a stage with 2+ pools read as "Pool Round 1", so they never merge with the main knockout. */
const POOL_PREFIX = 'Pool';
/** Where a pool's last match sits in its stage, ahead of any numbered round. */
const POOL_LAST_ROUND = 900;

/** Each draw's knockout pool stages, by stage_sequence. */
export function poolStagesOf(formatConfig: unknown): Map<number, KnockoutStage> {
  const parsed = stageConfigSchema.safeParse(formatConfig);
  if (!parsed.success) return new Map();
  return new Map(assignStageSequence(parsed.data.root).stages
    .filter((st) => st.node.type === 'knockout' && !!st.node.pools?.length)
    .map((st) => [st.sequence, st.node as KnockoutStage]));
}

/** League stages after the first, by stage_sequence, named for their branch ("League", "Super league"). */
export function laterLeaguesOf(formatConfig: unknown): Map<number, string> {
  const parsed = stageConfigSchema.safeParse(formatConfig);
  if (!parsed.success) return new Map();
  return new Map(assignStageSequence(parsed.data.root).stages
    .filter((st) => st.node.type === 'group' && st.parentSequence != null)
    .map((st) => [st.sequence, st.producingBranch?.label?.trim() || DEFAULT_LEAGUE_LABEL]));
}

/** A pool round's place within its stage: custom names by position, then "Round n", then bracket rounds. */
function poolRoundOrder(node: KnockoutStage, round: string | null): number {
  const own = node.roundNames?.findIndex((n) => n.trim() === round) ?? -1;
  if (own >= 0) return own + 1;
  const n = Number(round?.match(/^Round (\d+)$/)?.[1]);
  if (n) return n;
  if (round === POOL_FINAL_ROUND) return POOL_LAST_ROUND;
  return POOL_LAST_ROUND - (knockoutRoundSize(round) || 0);
}

/** A pool round's label on its own: "Pool final" stays as is, others get the prefix. */
export const poolRoundLabel = (round: string | null) =>
  !round ? POOL_PREFIX : round.toLowerCase().startsWith(POOL_PREFIX.toLowerCase()) ? round : `${POOL_PREFIX} ${round}`;

interface Fx {
  id: string; draw_id: string; status: string; round: string | null; stage_sequence: number; scheduled_at: Date | null; locked_at: Date | null;
  home_team_id: string | null; away_team_id: string | null; winner_team_id: string | null; home_score: number | null; away_score: number | null;
  pool_number: number | null; live_started_at: Date | null; venue_ground_id: string | null; home_slot_label: string | null; away_slot_label: string | null;
  live_state: unknown;
}
interface Line { fixture_id: string; team_id: string | null; rubber_key: string | null; user_id: string; name: string; team: string | null; outcome: string | null; stats: unknown; sheeted: boolean }

/**
 * Singles and doubles apart: a singles line credits its player, a doubles line its pair.
 * One contest is one side of one rubber (or one match); null when nobody played doubles.
 */
export function splitBySide(
  lines: Array<{ l: Pick<Line, 'fixture_id' | 'rubber_key' | 'team_id' | 'user_id' | 'name' | 'team'>; bag: Record<string, number> }>,
  key: string, standingOf: (teamId: string | null) => ScorerStanding, order: (a: SportStatsScorer, b: SportStatsScorer) => number,
): { singles: SportStatsScorer[]; doubles: SportStatsScorer[] } | null {
  const sides = new Map<string, typeof lines>();
  for (const x of lines) {
    const k = `${x.l.fixture_id}|${x.l.rubber_key ?? ''}|${x.l.team_id ?? x.l.user_id}`;
    sides.set(k, [...(sides.get(k) ?? []), x]);
  }
  const acc = { singles: new Map<string, SportStatsScorer>(), doubles: new Map<string, SportStatsScorer>() };
  for (const side of sides.values()) {
    const who = [...new Map(side.map((x) => [x.l.user_id, x.l])).values()].sort((a, b) => a.name.localeCompare(b.name));
    if (who.length > 2) continue;
    const list = who.length === 1 ? acc.singles : acc.doubles;
    const id = who.map((w) => w.user_id).join('|');
    const value = Math.max(...side.map((x) => x.bag[key] ?? 0));
    const standing = standingOf(who[0].team_id);
    const e = list.get(id) ?? { user_id: id, name: who.map((w) => w.name).join(' & '), team: who[0].team, value: 0, matches: 0, per_match: 0, standing, still_in: false };
    e.value += value; e.matches += 1;
    if (standing === 'won' || (standing === 'in' && e.standing === 'out')) e.standing = standing;
    list.set(id, e);
  }
  const done = (m: Map<string, SportStatsScorer>) => [...m.values()].filter((e) => e.value > 0)
    .map((e) => ({ ...e, per_match: Math.round((e.value / e.matches) * 100) / 100, still_in: e.standing !== 'out' })).sort(order);
  const doubles = done(acc.doubles);
  // Doubles with nothing to rank (results typed, no points) need no tabs.
  return doubles.length ? { singles: done(acc.singles), doubles } : null;
}

/**
 * Highest first on the games, boards or frames under the rubbers when every match kept them,
 * else on the headline score with the inner one breaking ties; then the earlier match.
 */
export function rankDeep<T>(list: T[], k: { outer: (x: T) => number; inner: (x: T) => number | null; at: (x: T) => number; id: (x: T) => string }): T[] {
  const deep = list.every((x) => k.inner(x) != null);
  const lo = Number.NEGATIVE_INFINITY;
  const keys = (x: T) => (deep ? [k.inner(x)!, k.outer(x)] : [k.outer(x), k.inner(x) ?? lo]);
  return [...list].sort((a, b) => {
    const ka = keys(a), kb = keys(b);
    return (kb[0] - ka[0]) || (kb[1] - ka[1]) || (k.at(a) - k.at(b)) || k.id(a).localeCompare(k.id(b));
  });
}

/** Countable stats a player can lead: event or rally counts and bests, never rates or bookkeeping. */
export function countable(sport: string): StatMetric[] {
  const family = statSpecFor(sport)?.family ?? '';
  const ok = metricsFor(sport).filter((m) =>
    isIndividualMetric(sport, m) && !m.hidden && !m.percent && !m.formula && m.aggregate !== 'rate' && m.aggregate !== 'avg' && !m.key.endsWith('_per_match')
    && (!SKIP.has(m.key) || (m.key === 'wins' && WINS_BOARD_FAMILIES.has(family))));
  // Headline stats lead, in registry order; the rest follow.
  return [...ok.filter((m) => m.headline), ...ok.filter((m) => !m.headline)];
}

/** Stats that can make a one-match best: a player's own achievement, not wins, a running max, a side's result or a plain tally. */
export function bestMetricsFor(sport: string): StatMetric[] {
  const family = statSpecFor(sport)?.family;
  if (!family || NO_MATCH_BESTS_FAMILIES.has(family)) return [];
  return countable(sport).filter((m) => m.higherIsBetter !== false && m.key !== 'wins' && m.aggregate === 'sum' && !m.side && !m.tally);
}

/** One player's line in one match, as the bests card reads it. */
export interface BestLine { user_id: string; name: string; team: string | null; bag: Record<string, number>; at: Date | null; opponent: string | null }

/** The top one-match figure per stat. Everyone level on it is listed, earliest match first, each player once. */
export function matchBests(sport: string, lines: BestLine[]): SportStatsBest[] {
  const out: SportStatsBest[] = [];
  const matchOf = (l: BestLine) => ({ opponent: l.opponent, date: l.at?.toISOString().slice(0, 10) ?? null });
  for (const m of bestMetricsFor(sport)) {
    const k = m.sourceKey ?? m.key;
    const top = Math.max(0, ...lines.map((l) => l.bag[k] ?? 0));
    if (top <= 1) continue;
    const at = lines.filter((l) => l.bag[k] === top)
      .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0) || a.name.localeCompare(b.name));
    const holders = at.filter((l, i) => at.findIndex((x) => x.user_id === l.user_id) === i);
    const best = holders[0];
    out.push({
      key: m.key, label: m.label, value: top, user_id: best.user_id, name: best.name, team: best.team, ...matchOf(best),
      level: holders.slice(1).map((l) => ({ user_id: l.user_id, name: l.name, team: l.team, ...matchOf(l) })),
    });
  }
  return out;
}

const isKnockout = (f: { round: string | null; stage_sequence: number }) => isKnockoutRound(f.round) || f.stage_sequence > 1;

/** Later knockout rounds rank higher; the group stage lowest. */
function stageRank(f: Fx): number {
  if (!isKnockoutRound(f.round)) return f.stage_sequence * 1000;
  const size = f.round === THIRD_PLACE_ROUND ? 4 : knockoutRoundSize(f.round) || 64;
  return f.stage_sequence * 1000 + (1000 - size);
}

export async function readSportStats(db: Db, championshipId: string, sportId: string): Promise<SportStats> {
  const draws = await db.$queryRaw<Array<{ id: string; name: string; sport: string; icon: string | null; entry_type: string | null; format_config: unknown }>>`
    select td.id, coalesce(d.name, s.name) as name, s.name as sport, s.icon, coalesce(td.entry_type, d.entry_type) as entry_type, td.format_config
    from tournament_disciplines td
    join tournament_sports ts on ts.id = td.tournament_sport_id
    join tournaments t on t.id = ts.tournament_id
    join sports s on s.id = ts.sport_id
    left join disciplines d on d.id = td.discipline_id
    where t.championship_id = ${championshipId}::uuid and ts.sport_id = ${sportId}::uuid
    order by td.display_order, d.name`;
  if (!draws.length) throw new NotFoundError('Sport');
  const sport = draws[0].sport;
  const drawIds = draws.map((d) => d.id);
  const drawName = new Map(draws.map((d) => [d.id, d.name]));
  const poolStages = new Map(draws.map((d) => [d.id, poolStagesOf(d.format_config)]));
  const poolNode = (f: Fx) => poolStages.get(f.draw_id)?.get(f.stage_sequence);
  const laterLeagues = new Map(draws.map((d) => [d.id, laterLeaguesOf(d.format_config)]));
  // A stage's label and play order: league, pool rounds, main knockout rounds.
  // A single-pool stage is one bracket, often the main knockout under custom names, so it keeps them as they are.
  const stageOf = (f: Fx) => {
    const node = poolNode(f);
    if (node) return (node.pools?.length ?? 0) > 1 ? poolRoundLabel(f.round) : f.round ?? GROUP_STAGE;
    return isKnockoutRound(f.round) ? f.round! : laterLeagues.get(f.draw_id)?.get(f.stage_sequence) ?? GROUP_STAGE;
  };
  const orderOf = (f: Fx) => { const node = poolNode(f); return node ? f.stage_sequence * 1000 + poolRoundOrder(node, f.round) : stageRank(f); };

  const [fixtures, entries, lines, awardRows, grounds] = await Promise.all([
    db.$queryRaw<Fx[]>`
      select id, tournament_discipline_id as draw_id, status, round, stage_sequence, scheduled_at, locked_at,
             home_team_id, away_team_id, winner_team_id, home_score, away_score,
             pool_number, live_started_at, venue_ground_id, home_slot_label, away_slot_label,
             case when locked_at is not null then live_state end as live_state
      from fixtures where tournament_discipline_id = any(${drawIds}::uuid[])
        and not exists (select 1 from athletics_heats ah join athletics_rounds ar on ar.id = ah.round_id
                         where ah.fixture_id = fixtures.id and ar.status = 'draft')`,
    db.$queryRaw<Array<{ team_id: string; draw_id: string | null; label: string }>>`
      select te.team_id, te.tournament_discipline_id as draw_id,
             coalesce(tm.short_name, ou.code, ou.name, o.short_name, o.name, tm.name) as label
      from team_entries te
      join teams tm on tm.id = te.team_id
      join organizations o on o.id = te.organization_id
      left join org_units ou on ou.id = te.org_unit_id
      where te.championship_id = ${championshipId}::uuid and te.tournament_discipline_id = any(${drawIds}::uuid[])`,
    db.$queryRaw<Line[]>`
      select p.fixture_id, p.team_id, p.rubber_key, p.user_id, u.name, ${TEAM_LABEL} as team, p.outcome, p.stats, ${SIDE_SHEETED} as sheeted
      from player_match_stats p
      join fixtures f on f.id = p.fixture_id and f.locked_at is not null
      join users u on u.id = p.user_id
      left join teams tm on tm.id = p.team_id
      left join org_units ou on ou.id = tm.org_unit_id
      left join organizations o on o.id = coalesce(tm.organization_id, p.organization_id)
      where f.tournament_discipline_id = any(${drawIds}::uuid[]) and p.superseded_at is null and p.played`,
    db.$queryRaw<Array<{ user_id: string; n: number }>>`
      select a.recipient_user_id as user_id, count(*)::int as n
      from fixture_awards a join fixtures f on f.id = a.fixture_id and f.locked_at is not null
      where f.tournament_discipline_id = any(${drawIds}::uuid[]) and a.recipient_user_id is not null
      group by a.recipient_user_id`,
    db.$queryRaw<Array<{ id: string; name: string }>>`
      select g.id, g.name from venue_grounds g
      where g.id in (select venue_ground_id from fixtures where tournament_discipline_id = any(${drawIds}::uuid[]))`,
  ]);

  const spec = statSpecFor(sport);
  const family = spec?.family ?? null;
  const noun = scoreNounFor(sport, family, draws.every((d) => d.entry_type === 'team'));
  const label = new Map(entries.map((e) => [e.team_id, e.label]));
  const name = (id: string | null) => (id ? label.get(id) ?? 'TBD' : 'TBD');

  const matches = fixtures.filter((f) => isStatsMatch(f, sport));
  const locked = matches.filter((f) => f.locked_at);
  const scored = locked.filter((f) => f.status !== 'walkover' && f.home_score != null && f.away_score != null);
  // A badminton or table tennis rubber template may label its games "Set": call them games.
  const gamesSport = TYPED_SCORE_IN_GAMES.has(sport.trim().toLowerCase());
  const inner = new Map<string, InnerScore | null>(scored.map((f) => {
    const i = innerScoreOf(f.live_state);
    return [f.id, i && gamesSport && i.unit === 'sets' ? { ...i, unit: 'games' } : i];
  }));
  const ref = (f: Fx): SportStatsMatch => {
    const i = inner.get(f.id);
    return {
      fixture_id: f.id, draw: drawName.get(f.draw_id) ?? '', round: f.round, home: name(f.home_team_id), away: name(f.away_team_id),
      home_score: f.home_score ?? 0, away_score: f.away_score ?? 0, date: f.scheduled_at?.toISOString().slice(0, 10) ?? null,
      ...(i ? { inner: { home: i.score[0], away: i.score[1], unit: i.unit } } : {}),
    };
  };
  const margin = (f: Fx) => Math.abs((f.home_score ?? 0) - (f.away_score ?? 0));
  const sum = (f: Fx) => (f.home_score ?? 0) + (f.away_score ?? 0);
  const top = (list: Fx[], by: (f: Fx) => number) => list.reduce<Fx | null>((best, f) => (!best || by(f) > by(best) ? f : best), null);
  // Inner margin and total, from the winner's side; null when a match kept only its rubbers.
  const innerMargin = (f: Fx) => { const i = inner.get(f.id); if (!i) return null; const d = i.score[0] - i.score[1]; return f.winner_team_id === f.away_team_id ? -d : d; };
  const innerSum = (f: Fx) => { const i = inner.get(f.id); return i ? i.score[0] + i.score[1] : null; };
  const rank = (list: Fx[], outer: (f: Fx) => number, deep: (f: Fx) => number | null) =>
    rankDeep(list, { outer, inner: deep, at: (f) => (f.scheduled_at ?? f.locked_at)?.getTime() ?? 0, id: (f) => f.id });
  const goalSport = (CLEAN_SHEET_NOUNS as readonly string[]).includes(noun);
  const total = scored.reduce((n, f) => n + sum(f), 0);

  // ---- teams: record, for and against, clean sheets ---------------------------
  const teams = new Map<string, SportStatsTeam>();
  for (const e of entries) {
    if (!e.draw_id) continue;
    teams.set(`${e.team_id}|${e.draw_id}`, { team_id: e.team_id, label: e.label, draw: drawName.get(e.draw_id) ?? '', played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, clean_sheets: 0, status: 'in' });
  }
  for (const f of locked) {
    for (const [side, other, mine, theirs] of [[f.home_team_id, f.away_team_id, f.home_score, f.away_score], [f.away_team_id, f.home_team_id, f.away_score, f.home_score]] as const) {
      const t = side ? teams.get(`${side}|${f.draw_id}`) : undefined;
      if (!t || !other) continue;
      t.played += 1;
      if (!f.winner_team_id) t.drawn += 1; else if (f.winner_team_id === side) t.won += 1; else t.lost += 1;
      if (f.status !== 'walkover' && mine != null && theirs != null) {
        t.scored += mine; t.conceded += theirs;
        if (goalSport && theirs === 0) t.clean_sheets += 1;
      }
    }
  }

  // ---- status: champion, still in, out ------------------------------------------
  for (const [key, t] of teams) {
    const drawId = key.split('|')[1];
    const inDraw = matches.filter((f) => f.draw_id === drawId);
    const own = inDraw.filter((f) => f.home_team_id === t.team_id || f.away_team_id === t.team_id);
    const final = inDraw.find((f) => f.round === KNOCKOUT_ROUND.final && f.locked_at && f.winner_team_id);
    const lostKnockout = own.some((f) => f.locked_at && isKnockout(f) && f.winner_team_id && f.winner_team_id !== t.team_id);
    const hasLater = inDraw.some(isKnockout);
    const groupGames = own.filter((f) => !isKnockout(f));
    const pool = groupGames[0]?.pool_number ?? null;
    const groupDone = groupGames.length > 0 && inDraw.filter((f) => !isKnockout(f) && f.pool_number === pool).every((f) => f.locked_at);
    const inLater = own.some(isKnockout);
    // Only call a group exit once the first knockout round has every slot filled.
    const firstKo = inDraw.filter(isKnockout);
    const minRank = Math.min(...firstKo.map(stageRank));
    const slotsFilled = firstKo.length > 0 && firstKo.filter((f) => stageRank(f) === minRank).every((f) => f.home_team_id && f.away_team_id);
    const drawDone = inDraw.length > 0 && inDraw.every((f) => f.locked_at);
    let status: SportTeamStatus = 'in';
    if (final?.winner_team_id === t.team_id) status = 'champion';
    else if (lostKnockout || (hasLater && groupDone && slotsFilled && !inLater) || (final && drawDone)) status = 'out';
    else if (drawDone) status = 'finished';
    t.status = status;
  }
  const statusOfTeam = new Map([...teams.values()].map((t) => [t.team_id, t.status]));
  const alive = (teamId: string | null) => { const st = teamId ? statusOfTeam.get(teamId) : undefined; return st === 'in' || st === 'champion'; };

  // ---- draws: how far each has got, and who won it ------------------------------
  const drawRows: SportStatsDraw[] = draws.map((d) => {
    const mine = matches.filter((f) => f.draw_id === d.id);
    const done = mine.filter((f) => f.locked_at);
    const furthest = top(done, orderOf);
    const final = done.filter((f) => f.round === KNOCKOUT_ROUND.final).sort((a, b) => b.stage_sequence - a.stage_sequence)[0];
    const third = done.find((f) => f.round === THIRD_PLACE_ROUND);
    const loser = (f: Fx) => (f.winner_team_id === f.home_team_id ? f.away_team_id : f.home_team_id);
    return {
      draw_id: d.id, name: d.name, total: mine.length, locked: done.length,
      stage: furthest ? stageOf(furthest) : null,
      complete: mine.length > 0 && done.length === mine.length,
      final: final ? ref(final) : null,
      champion: final?.winner_team_id ? name(final.winner_team_id) : null,
      runner_up: final?.winner_team_id ? name(loser(final)) : null,
      third: third?.winner_team_id ? name(third.winner_team_id) : null,
    };
  });

  // ---- players: boards, single-match bests, sport totals -------------------------
  const metrics = spec ? countable(sport) : [];
  const perPlayer = new Map<string, { user_id: string; name: string; team: string | null; bags: Record<string, number>[] }>();
  const copies = squadCopies(sport, lines);
  // Every line feeds the sport totals; only lines a player can call their own feed the player cards.
  const allBags = lines.map((l) => ({ l, bag: { ...((l.stats ?? {}) as Record<string, number>), matches: 1, wins: l.outcome === 'won' ? 1 : 0 } as Record<string, number> }));
  const lineBags = allBags.filter(({ l }) => !copies.has(l));
  for (const { l, bag } of lineBags) {
    const e = perPlayer.get(l.user_id) ?? { user_id: l.user_id, name: l.name, team: l.team, bags: [] };
    e.bags.push(bag); perPlayer.set(l.user_id, e);
  }
  // Matches no player is credited for: squad copies, or (racquet and board) a locked result with no line marked played.
  const credited = new Set(lineBags.map(({ l }) => l.fixture_id));
  const unnamed = family === 'racquet' || family === 'board'
    ? locked.filter((f) => f.status !== 'walkover' && !credited.has(f.id)).map((f) => f.id) : [];
  const uncredited = new Set([...[...copies].map((l) => l.fixture_id), ...unnamed]).size;
  const folded = spec ? [...perPlayer.values()].map((p) => ({ p, bag: foldCareerStats(spec, p.bags) })) : [];

  const boards: EventStatsBoard[] = metrics.filter((m) => m.higherIsBetter !== false).map((m) => ({
    key: m.key, label: m.label, short: m.short, percent: false, unit: m.unit ?? null,
    leaders: folded.filter(({ bag }) => (bag[m.key] ?? 0) > 0)
      .sort((a, b) => b.bag[m.key] - a.bag[m.key] || a.p.name.localeCompare(b.p.name))
      .slice(0, EVENT_STATS_LEADERS)
      .map(({ p, bag }) => ({ user_id: p.user_id, name: p.name, team: p.team, value: bag[m.key], matches: bag.matches ?? p.bags.length })),
  })).filter((b) => b.leaders.length > 0);

  const fixtureById = new Map(locked.map((f) => [f.id, f]));
  const bests = matchBests(sport, lineBags.map(({ l, bag }) => {
    const f = fixtureById.get(l.fixture_id);
    const opp = f ? (l.team_id === f.home_team_id ? f.away_team_id : f.home_team_id) : null;
    return { user_id: l.user_id, name: l.name, team: l.team, bag, at: f?.scheduled_at ?? null, opponent: opp ? name(opp) : null };
  }));
  const bests_possible = bestMetricsFor(sport).length > 0;

  // ---- headline stat: scorers, milestones, Player of the Tournament --------------
  const head = metrics.find((m) => m.higherIsBetter !== false && m.aggregate === 'sum' && m.key !== 'wins') ?? null;
  const awardsOf = new Map(awardRows.map((a) => [a.user_id, a.n]));
  const hk = head ? head.sourceKey ?? head.key : '';
  const milestoneKeys = metrics.map((m) => m.key).filter((k) => SPORT_MILESTONES[k]);
  const milestones: SportStatsMilestone[] = [];
  for (const { l, bag } of lineBags) {
    for (const k of milestoneKeys) {
      const { name: label, min } = SPORT_MILESTONES[k];
      if ((bag[k] ?? 0) < min) continue;
      const f = fixtureById.get(l.fixture_id);
      const opp = f ? (l.team_id === f.home_team_id ? f.away_team_id : f.home_team_id) : null;
      milestones.push({ name: label, user_id: l.user_id, player: l.name, team: l.team, value: bag[k], opponent: opp ? name(opp) : null, round: f?.round ?? null, date: f?.scheduled_at?.toISOString().slice(0, 10) ?? null });
    }
  }
  milestones.sort((a, b) => b.value - a.value || a.player.localeCompare(b.player));

  const scorers: SportStatsScorer[] = []; const pott: SportStatsPott[] = [];
  // Racquet, carrom and pool ties: a player can play two rubbers in one tie, so each rubber is a match of its own.
  const rubberSport = !!family && RUBBER_FAMILIES.has(family);
  const scorerUnit = rubberSport && lineBags.some(({ l }) => l.rubber_key) ? 'rubbers' : 'matches';
  const contestOf = (l: Line) => (scorerUnit === 'rubbers' ? `${l.fixture_id}|${l.rubber_key ?? ''}` : l.fixture_id);
  for (const p of perPlayer.values()) {
    const own = lineBags.filter((x) => x.l.user_id === p.user_id);
    const stat = head ? own.reduce((n, x) => n + (x.bag[hk] ?? 0), 0) : 0;
    // Matches they are proven to have played, so a squad line with no team sheet can't water down the average.
    const played = new Set(own.filter((x) => provenPlayed(sport, x.l)).map((x) => x.l.fixture_id)).size;
    const stillIn = own.some((x) => alive(x.l.team_id));
    const contests = new Set(own.filter((x) => provenPlayed(sport, x.l)).map((x) => contestOf(x.l))).size;
    const standing = own.some((x) => x.l.team_id && statusOfTeam.get(x.l.team_id) === 'champion') ? 'won' : stillIn ? 'in' : 'out';
    if (head && stat > 0 && contests > 0) scorers.push({ user_id: p.user_id, name: p.name, team: p.team, value: stat, matches: contests, per_match: Math.round((stat / contests) * 100) / 100, standing, still_in: standing !== 'out' });
    const knockout = head ? own.filter((x) => { const f = fixtureById.get(x.l.fixture_id); return !!f && isKnockout(f); }).reduce((n, x) => n + (x.bag[hk] ?? 0), 0) : 0;
    const ms = milestones.filter((m) => m.user_id === p.user_id).length;
    const awards = awardsOf.get(p.user_id) ?? 0;
    const index = (stat - knockout) * SPORT_POTT_WEIGHTS.group + knockout * SPORT_POTT_WEIGHTS.knockout;
    if (stat > 0) pott.push({ user_id: p.user_id, name: p.name, team: p.team, stat, knockout, milestones: ms, awards, still_in: stillIn, index, matches: played, rank: 0 });
  }
  const byValue = (a: SportStatsScorer, b: SportStatsScorer) => b.value - a.value || a.matches - b.matches || a.name.localeCompare(b.name);
  scorers.sort(byValue);
  const scorer_split = head && rubberSport ? splitBySide(lineBags, hk, (teamId) => {
    const st = teamId ? statusOfTeam.get(teamId) : undefined;
    return st === 'champion' ? 'won' : st === 'in' ? 'in' : 'out';
  }, byValue) : null;
  // Index, then more awards, then fewer matches; a name only orders players who stay level.
  const pottKey = (p: SportStatsPott) => [-p.index, -p.awards, p.matches];
  const byKey = (a: SportStatsPott, b: SportStatsPott) => pottKey(a).reduce((d, v, i) => d || v - pottKey(b)[i], 0);
  pott.sort((a, b) => byKey(a, b) || a.name.localeCompare(b.name));
  pott.forEach((p, i) => { p.rank = i > 0 && byKey(pott[i - 1], p) === 0 ? pott[i - 1].rank : i + 1; });

  // ---- by round, top matches, still to play ----------------------------------------
  const scoredIds = new Set(scored.map((f) => f.id));
  const rounds = new Map<string, { stage: string; matches: number; scored: number; rank: number; n: number }>();
  for (const f of locked) {
    const st = stageOf(f);
    const r = rounds.get(st) ?? { stage: st, matches: 0, scored: 0, rank: orderOf(f), n: 0 };
    r.matches += 1;
    if (scoredIds.has(f.id)) { r.scored += sum(f); r.n += 1; }
    rounds.set(st, r);
  }
  const byRound: SportStatsRound[] = [...rounds.values()].sort((a, b) => a.rank - b.rank)
    .map((r) => ({ stage: r.stage, matches: r.matches, scored: r.scored, per_match: r.n ? Math.round((r.scored / r.n) * 10) / 10 : null }));
  const groundName = new Map(grounds.map((g) => [g.id, g.name]));
  const side = (id: string | null, slot: string | null) => (id ? name(id) : slot || 'TBD');
  const remaining: SportStatsUpcoming[] = matches.filter((f) => !f.locked_at && !PLAYED.has(f.status))
    .sort((a, b) => (a.scheduled_at?.getTime() ?? Infinity) - (b.scheduled_at?.getTime() ?? Infinity))
    .slice(0, SPORT_REMAINING_ROWS)
    .map((f) => {
      const live = f.status === 'live' || !!f.live_started_at;
      return {
        fixture_id: f.id, draw: drawName.get(f.draw_id) ?? '', round: f.round,
        // A race or ranking event has no two sides: its round ("Heat 1") names it.
        ...(!f.home_team_id && !f.away_team_id && !f.home_slot_label && !f.away_slot_label
          ? { home: f.round ?? 'Event', away: '' }
          : { home: side(f.home_team_id, f.home_slot_label), away: side(f.away_team_id, f.away_slot_label) }),
        at: f.scheduled_at?.toISOString() ?? null, ground: f.venue_ground_id ? groundName.get(f.venue_ground_id) ?? null : null,
        live, score: live && f.home_score != null && f.away_score != null ? `${f.home_score}-${f.away_score}` : null,
      };
    });
  const shootoutFixtures = new Set(lineBags.filter(({ bag }) => (bag.shootout_scored ?? 0) + (bag.shootout_missed ?? 0) > 0).map(({ l }) => l.fixture_id));

  const totals: SportStatsTotal[] = []; const faults: SportStatsTotal[] = [];
  for (const m of metricsFor(sport)) {
    if (m.hidden || m.percent || m.formula || m.aggregate !== 'sum' || SKIP.has(m.key) || STATS_MIRROR_KEY.test(m.key)) continue;
    const k = m.sourceKey ?? m.key;
    // A side's result sits on every player of that side: count it once per side per rubber (or match), not per player.
    const seen = new Set<string>();
    const value = allBags.reduce((n, { l, bag }) => {
      if (typeof bag[k] !== 'number') return n;
      if (m.side) { const unit = `${l.fixture_id}|${l.team_id ?? ''}|${l.rubber_key ?? ''}`; if (seen.has(unit)) return n; seen.add(unit); }
      return n + bag[k];
    }, 0);
    if (value > 0) (m.higherIsBetter === false ? faults : totals).push({ key: m.key, label: m.label, short: m.short, value });
  }

  return {
    sport_id: sportId, name: sport, icon: draws[0].icon, family, score_noun: noun,
    total: matches.length, locked: locked.length, awaiting_lock: matches.filter((f) => !f.locked_at && PLAYED.has(f.status)).length,
    facts: {
      matches: locked.length,
      scored: total,
      per_match: scored.length ? Math.round((total / scored.length) * 10) / 10 : null,
      draws: locked.filter((f) => f.status !== 'walkover' && !f.winner_team_id).length,
      walkovers: locked.filter((f) => f.status === 'walkover').length,
      close: scored.filter((f) => f.winner_team_id && margin(f) <= SPORT_STATS_CLOSE_MARGIN).length,
      clean_sheets: goalSport ? [...teams.values()].reduce((n, t) => n + t.clean_sheets, 0) : null,
      scorers: scorers.length,
      milestones: milestones.length,
      shootouts: metrics.some((m) => m.key === 'shootout_scored') ? shootoutFixtures.size : null,
      still_in: [...teams.values()].filter((t) => t.status === 'in').length,
    },
    biggest_win: (() => { const f = rank(scored.filter((x) => x.winner_team_id), margin, innerMargin)[0]; return f ? ref(f) : null; })(),
    highest_scoring: (() => { const f = rank(scored, sum, innerSum)[0]; return f ? ref(f) : null; })(),
    draws: drawRows,
    boards, bests, bests_possible, uncredited, totals, faults,
    headline: head ? { key: head.key, label: head.label, short: head.short } : null,
    milestone_name: milestoneKeys.length === 1 ? SPORT_MILESTONES[milestoneKeys[0]].name : milestoneKeys.length ? 'Milestones' : null,
    milestones,
    by_round: byRound,
    top_scoring: rank(scored, sum, innerSum).slice(0, SPORT_TOP_MATCHES).map(ref),
    remaining,
    scorers,
    scorer_unit: scorerUnit,
    scorer_split,
    // Everyone level with the last row stays in; the card scrolls for them.
    pott: pott.filter((p) => p.rank <= (pott[SPORT_POTT_ROWS - 1]?.rank ?? Infinity)),
  };
}
