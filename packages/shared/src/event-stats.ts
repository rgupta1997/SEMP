import { isKnockoutRound } from './enums.js';
import { isRankingSport } from './event-templates.js';

// Event statistics: one read model that fills in while the event runs.
// Match-derived numbers count LOCKED fixtures only; participation shows as soon as it exists.

/** Schedules are local Indian time, so match days are counted in it (a 00:30 IST match is not the previous UTC day). */
export const EVENT_STATS_TIME_ZONE = 'Asia/Kolkata';
const LOCAL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: EVENT_STATS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** The local calendar day of a moment, as YYYY-MM-DD. */
export const eventLocalDay = (d: Date) => LOCAL_DAY.format(d);

/** Fixture statuses that are never a match. */
export const EVENT_STATS_NOT_A_MATCH: ReadonlySet<string> = new Set(['bye', 'cancelled']);

/**
 * A schedule slot that is not a match, such as a weigh-in or briefing: no sides, no slot waiting to be
 * filled, and not a knockout tie. Ranking sports (swimming, athletics) record results without sides, so never.
 */
export function isScheduleOnly(f: {
  home_team_id: string | null; away_team_id: string | null; home_slot_label: string | null; away_slot_label: string | null;
  round: string | null; stage_sequence: number | null;
}, sport: string): boolean {
  if (isRankingSport(sport)) return false;
  if (f.home_team_id || f.away_team_id || f.home_slot_label || f.away_slot_label) return false;
  return !isKnockoutRound(f.round) && (f.stage_sequence ?? 1) <= 1;
}

/** Fixtures the stats count as matches. */
export const isStatsMatch = (f: Parameters<typeof isScheduleOnly>[0] & { status: string }, sport: string) =>
  !EVENT_STATS_NOT_A_MATCH.has(f.status) && !isScheduleOnly(f, sport);

/**
 * How a sport's star is picked when match wins alone would tie too often: `keys` are tried in
 * order (the first anyone has recorded wins), `fewer` breaks a tie, `scale` turns a stored
 * figure into the shown one. A sport with none of them recorded falls back to its main stat.
 */
export interface StatsStarRule {
  keys: string[];
  /** Tie-breaks where more is better, in order (1st places, then 2nd). */
  more?: string[];
  fewer?: string; label?: string; scale?: number;
  /** Rank on `keys` only when every match recorded them, else on this stat. */
  fallback?: string;
}
const RACQUET_STAR: StatsStarRule = { keys: ['games_won'], fewer: 'games_lost', fallback: 'wins' };
/** Ranking events read like a medal table: podiums, then 1st places, then 2nd places. */
const PODIUM_STAR: StatsStarRule = { keys: ['podium_finishes'], more: ['first_places', 'second_places'] };
export const STATS_STAR_METRIC: Record<string, StatsStarRule> = {
  carrom: { keys: ['boards_won'], fewer: 'boards_lost' },
  'pool/snooker': { keys: ['frames_won'], fewer: 'frames_lost' },
  // Chess points are stored doubled (a draw is half a point): per game first, else per match.
  chess: { keys: ['chess_points_x2', 'result_points_x2'], label: 'Points', scale: 0.5 },
  badminton: RACQUET_STAR, 'table tennis': RACQUET_STAR, squash: RACQUET_STAR, tennis: RACQUET_STAR, pickleball: RACQUET_STAR,
  swimming: PODIUM_STAR, athletics: PODIUM_STAR, powerlifting: PODIUM_STAR,
};

/** Bag key: how many of a player's matches recorded the sport's star stat. */
export const STAR_RECORDED_KEY = 'star_recorded';
export function starRecorded(sport: string, bags: ReadonlyArray<Record<string, number>>): number {
  const rule = STATS_STAR_METRIC[sport.trim().toLowerCase()];
  return rule ? bags.filter((b) => rule.keys.some((k) => typeof b[k] === 'number')).length : bags.length;
}

/** Racquet sports whose typed final score counts games. Tennis counts sets, so it is not here. */
export const TYPED_SCORE_IN_GAMES = new Set(['badminton', 'table tennis', 'squash', 'pickleball']);

export interface TypedScoreLine {
  team_id: string | null; rubber_key: string | null; stats: unknown;
  home_team_id: string | null; home_score: number | null; away_score: number | null; status: string; tie: boolean;
  /** A team draw's typed score may count rubbers, so it proves no games. */
  team_entry: boolean;
}
/** A line's stats, plus games from the typed final score when the match kept no rally log. */
export function withTypedGames(sport: string, l: TypedScoreLine): Record<string, number> {
  const stats = { ...((l.stats ?? {}) as Record<string, number>) };
  if (typeof stats.games_won === 'number' || !TYPED_SCORE_IN_GAMES.has(sport.trim().toLowerCase())) return stats;
  if (l.status === 'walkover') return { ...stats, games_won: 0, games_lost: 0 };
  // A tie's score counts rubbers, and a rubber without a log has no games to show.
  if (l.tie || l.team_entry || l.rubber_key || l.home_score == null || l.away_score == null || !l.team_id) return stats;
  const home = l.team_id === l.home_team_id;
  return { ...stats, games_won: home ? l.home_score : l.away_score, games_lost: home ? l.away_score : l.home_score };
}

/** Players shown per leaderboard. */
export const EVENT_STATS_LEADERS = 5;
/** Leaderboards shown per sport, picked from its headline metrics in registry order. */
export const EVENT_STATS_BOARDS_PER_SPORT = 4;
/** Demographics stay hidden until this many athletes have filled them in, so no small group stands out. */
export const EVENT_STATS_MIN_COHORT = 10;
/** States listed by name; the rest fold into "Other". */
export const EVENT_STATS_TOP_STATES = 6;
/** Age bands as [label, lowest age, highest age]. */
export const EVENT_STATS_AGE_BANDS: ReadonlyArray<readonly [string, number, number]> = [
  ['Under 18', 0, 17],
  ['18-21', 18, 21],
  ['22-25', 22, 25],
  ['26-30', 26, 30],
  ['31-40', 31, 40],
  ['Over 40', 41, 200],
];

export interface EventStatsProgress {
  /** Every real match, upcoming knockouts included (byes and cancelled left out). */
  total: number;
  /** Results made official. Everything match-derived is built from these. */
  locked: number;
  /** Played, awaiting the lock. */
  awaiting_lock: number;
  /** Days with at least one official result. */
  match_days: number;
  /** Every match official: the stats are final. */
  final: boolean;
}

export interface EventStatsParticipation {
  entrants: number;
  teams: number;
  athletes: number;
  sports: number;
  draws: number;
  grounds: number;
}

export interface EventStatsCount { label: string; count: number }

export interface EventStatsPeople {
  /** Athletes who gave this detail; the split is hidden (null) below EVENT_STATS_MIN_COHORT. */
  gender: { answered: number; split: EventStatsCount[] | null };
  age: { answered: number; bands: EventStatsCount[] | null; median: number | null };
  states: { answered: number; top: EventStatsCount[] | null; distinct: number };
}

export interface EventStatsLeader {
  user_id: string;
  name: string;
  team: string | null;
  value: number;
  matches: number;
}

/** A sport's star: best on its star stat. `level` names everyone still tied after every tie-break. */
export interface EventStatsStar {
  user_id: string;
  name: string;
  team: string | null;
  label: string;
  value: number;
  matches: number;
  level: Array<{ user_id: string; name: string; team: string | null }>;
}

/** A sport's players ranked on its star stat: the top rows plus anyone level with the last of them. */
export interface EventStatsTopPlayers {
  label: string;
  rows: Array<{ user_id: string; name: string; team: string | null; value: number; matches: number; rank: number }>;
}

export interface EventStatsBoard {
  key: string;
  label: string;
  short: string;
  percent: boolean;
  unit: string | null;
  leaders: EventStatsLeader[];
}

export interface EventStatsChampion {
  draw_id: string;
  draw: string;
  team: string;
  /** The winning contingent (unit, else organisation), to credit titles on the Organisations tab. */
  entity_id: string | null;
  /** The losing finalist, when the final was a match. */
  runner_up: string | null;
}

export type EventStatsSportStatus = 'upcoming' | 'live' | 'final';

/** One official match picked out on the sports overview. */
export interface EventStatsSportMatch { home: string; away: string; home_score: number; away_score: number; round: string | null }

export interface EventStatsSportSide { entity_id: string; name: string; won: number; drawn: number; played: number }

/** A contingent's score total in one sport, in the sport's own unit (goals, runs, points). */
export interface EventStatsSportScorer { entity_id: string; name: string; scored: number; conceded: number; played: number }

export interface EventStatsSport {
  sport_id: string;
  name: string;
  icon: string | null;
  total: number;
  locked: number;
  /** Played, waiting for the lock. */
  awaiting: number;
  status: EventStatsSportStatus;
  draws: number;
  teams: number;
  athletes: number;
  /** What the score counts: goals, points, sets, rubbers. */
  noun: string;
  /** Both sides' scores added over official matches. */
  scored: number;
  drawn: number;
  /** Official wins where the loser scored nothing (a 2-0 in rubbers, 3-0 in sets). */
  sweeps: number;
  biggest_win: EventStatsSportMatch | null;
  /** Contingents with most official wins in this sport, best first (STATS_LEADER_CARD_ROWS, every joint leader included). */
  top_sides: EventStatsSportSide[];
  /** Contingents with the highest score total, walkovers left out (STATS_TOP_SCORER_ROWS, every joint leader included). */
  top_scorers: EventStatsSportScorer[];
  champions: EventStatsChampion[];
  boards: EventStatsBoard[];
  /** The sport's top performer across the event. */
  star: EventStatsStar | null;
  /** Top STATS_LEADER_CARD_ROWS on the star stat, ties at the cut-off included. */
  top_players: EventStatsTopPlayers | null;
}

export interface EventStatsAwardLeader {
  user_id: string;
  name: string;
  team: string | null;
  count: number;
}

export interface EventStatsAwards {
  /** Match awards on official results. */
  match_awards: number;
  event_awards: number;
  /** Most match awards per person, any award type. */
  leaders: EventStatsAwardLeader[];
  certificates: number;
}

/** Win, draw, loss over official results. */
export interface EventStatsRecord { played: number; won: number; drawn: number; lost: number }

export interface EventStatsOrgSport extends EventStatsRecord {
  sport_id: string;
  name: string;
  icon: string | null;
  teams: number;
}

/** One contingent: a campus or department in an intra event, an organisation otherwise. Keyed like standings. */
export interface EventStatsOrg extends EventStatsRecord {
  entity_id: string;
  name: string;
  short: string | null;
  teams: number;
  athletes: number;
  match_awards: number;
  sports: EventStatsOrgSport[];
}

export interface EventStatsPlayer {
  user_id: string;
  name: string;
  entity_id: string | null;
  team: string | null;
  sports: string[];
  /** Official matches with a stat line for this player. */
  matches: number;
  /** Of those, matches their side won. */
  wins: number;
  /** Sports with at least one match the scorecard names them in. */
  played_sports: string[];
  /** Results that are the player's own (singles, a pair, their rubber, an individual event), not a team's. */
  own_matches: number;
  own_wins: number;
  /** The part of own_matches / own_wins that were rubbers inside a team tie. */
  own_rubbers: number;
  own_rubber_wins: number;
  awards: number;
}

/** Score units where nearly every win has the same margin (2-0 in rubbers), so a biggest win says little; these sports show clean sweeps instead. */
export const STATS_SWEEP_NOUNS: readonly string[] = ['rubbers', 'sets', 'games'];

/** Leader cards on the Organisations and Players tabs. */
export const STATS_LEADER_CARD_ROWS = 3;
/** Rows on the sports overview's "most scored" card for a one-sport event. */
export const STATS_TOP_SCORER_ROWS = 5;
/** Best win rate needs this many official matches, so one lucky win does not top it. */
export const STATS_MIN_MATCHES_FOR_RATE = 3;
/** Win-rate boards also need this share of the busiest entry's matches, so a small sample can't top a big one. */
export const STATS_RATE_MIN_SHARE = 0.5;
/** Matches needed to qualify for a win-rate board, given everyone's match counts. */
export const rateQualifier = (played: number[]) =>
  Math.max(STATS_MIN_MATCHES_FOR_RATE, Math.ceil(Math.max(0, ...played) * STATS_RATE_MIN_SHARE));
/** Results shown before "Show all" on an organisation or player. */
export const STATS_RECENT_RESULTS = 8;

/** Two contingents' meetings over official results; `a` sorts before `b`. */
export interface EventStatsH2H {
  a: string; b: string; a_won: number; b_won: number; drawn: number;
  /** Set only when they met once: that match's score (a's first) and round. */
  match?: EventStatsH2HMatch;
}
export interface EventStatsH2HMatch {
  a_score: number | null; b_score: number | null; round: string | null; walkover: boolean;
  /** Sport name, so rounds of different sports aren't mixed. */
  sport: string;
  /** When it was played (ISO), to put rounds in play order. */
  at: string | null;
}

/** One match day over official results: matches made official and wins per contingent that day. */
export interface EventStatsDay {
  date: string; matches: number; wins: Record<string, number>;
  /** Championship points per contingent after this day (running total, from the point system). */
  points: Record<string, number>;
}

export interface EventStats {
  head_to_head: EventStatsH2H[];
  /** Match days in order, for the day-by-day race. */
  timeline: EventStatsDay[];
  progress: EventStatsProgress;
  participation: EventStatsParticipation;
  people: EventStatsPeople;
  sports: EventStatsSport[];
  awards: EventStatsAwards;
  organisations: EventStatsOrg[];
  players: EventStatsPlayer[];
}

// ---- one sport in depth (GET /championships/:id/stats/sports/:sportId) --------

/** Leaderboards first shown on a sport; the rest sit behind "Show all". */
export const SPORT_STATS_BOARDS_SHOWN = 4;
/** A win by this margin or less counts as a close game. */
export const SPORT_STATS_CLOSE_MARGIN = 1;
/** Stat keys that are bookkeeping, never a total or a board. */
export const SPORT_STATS_SKIP_KEYS = ['matches', 'wins', 'losses', 'draws', 'minutes', 'board_no'] as const;

/** What a sport's match score counts. Falls back to the stat family, then "points". */
const SCORE_NOUN_BY_SPORT: Record<string, string> = {
  football: 'goals', futsal: 'goals', hockey: 'goals', frisbee: 'goals', cricket: 'runs',
  volleyball: 'sets', throwball: 'sets', chess: 'points',
};
const SCORE_NOUN_BY_FAMILY: Record<string, string> = { racquet: 'games', board: 'games', net: 'sets' };
/** Racquet and board sports played as team ties score in rubbers won. */
const TIE_FAMILIES = new Set(['racquet', 'board']);
export function scoreNounFor(sport: string, family?: string | null, teamTie = false): string {
  const own = SCORE_NOUN_BY_SPORT[sport.trim().toLowerCase()];
  if (own) return own;
  if (teamTie && family && TIE_FAMILIES.has(family)) return 'rubbers';
  return (family ? SCORE_NOUN_BY_FAMILY[family] : undefined) ?? 'points';
}
/** Sports where a side keeping the opponent scoreless is worth counting. */
export const CLEAN_SHEET_NOUNS = ['goals'] as const;

export interface SportStatsMatch {
  fixture_id: string;
  draw: string;
  round: string | null;
  home: string;
  away: string;
  home_score: number;
  away_score: number;
  date: string | null;
  /** Games, boards or frames under the rubbers, when every rubber recorded them. */
  inner?: { home: number; away: number; unit: string };
}

export interface SportStatsFacts {
  matches: number;
  /** Total of both sides' scores over official results with a score. */
  scored: number;
  per_match: number | null;
  draws: number;
  walkovers: number;
  close: number;
  /** Goal sports only. */
  clean_sheets: number | null;
  /** Players with at least one of the headline stat. */
  scorers: number;
  milestones: number;
  /** Matches that went to a penalty shootout; null where the sport has none. */
  shootouts: number | null;
  /** Teams still in the title race, across draws. */
  still_in: number;
}

export interface SportStatsDraw {
  draw_id: string;
  name: string;
  total: number;
  locked: number;
  /** Furthest round with an official result: "Final", "SF", "Group stage"; null before any. */
  stage: string | null;
  complete: boolean;
  final: SportStatsMatch | null;
  champion: string | null;
  runner_up: string | null;
  third: string | null;
}

/** Named one-match milestones, by the stat they count: a hat-trick is 3 goals. */
export const SPORT_MILESTONES: Record<string, { name: string; min: number }> = {
  goals: { name: 'Hat-tricks', min: 3 },
  raid_points: { name: 'Super 10s', min: 10 },
  tackle_points: { name: 'High 5s', min: 5 },
};
/** Player of the Tournament: points per main stat outside knockouts and in knockouts (a knockout goal is worth double). */
export const SPORT_POTT_WEIGHTS = { group: 1, knockout: 2 } as const;
/** A side's top players: points per match award and per win. */
export const STATS_PLAYER_POINTS = { award: 2, win: 1 } as const;
export const playerPoints = (p: { awards: number; wins: number }) => p.awards * STATS_PLAYER_POINTS.award + p.wins * STATS_PLAYER_POINTS.win;
/** Stats that only mirror the other side's gain (boards lost, runs conceded): event-wide they equal the "won" total, so sport totals skip them. */
/** Families with no one-match bests: a ranking meet is one fixture holding every race, so its best repeats the event total. */
export const NO_MATCH_BESTS_FAMILIES: ReadonlySet<string> = new Set(['measured']);

export const STATS_MIRROR_KEY = /(^|_)(lost|losses|conceded)$/;
export const SPORT_POTT_ROWS = 10;
export const SPORT_REMAINING_ROWS = 20;
export const SPORT_TOP_MATCHES = 3;

export interface SportStatsMilestone { name: string; user_id: string; player: string; team: string | null; value: number; opponent: string | null; round: string | null; date: string | null }
export interface SportStatsRound { stage: string; matches: number; scored: number; per_match: number | null }
export interface SportStatsUpcoming { fixture_id: string; draw: string; round: string | null; home: string; away: string; at: string | null; ground: string | null; live: boolean; score: string | null }
/** in: their side is still alive; won: it won the draw's final; out: knocked out, or the draw is over. */
export type ScorerStanding = 'in' | 'won' | 'out';
export interface SportStatsScorer {
  user_id: string; name: string; team: string | null; value: number; matches: number; per_match: number; standing: ScorerStanding;
  /** Kept for app tabs still open on the old build, which read it; new screens use `standing`. */
  still_in: boolean;
}
export interface SportStatsPott {
  user_id: string; name: string; team: string | null;
  stat: number; knockout: number; milestones: number; awards: number; still_in: boolean; index: number;
  /** Matches played; fewer breaks a tie after awards. */
  matches: number;
  /** Shared only when level on index, awards and matches. */
  rank: number;
}

export interface SportStatsTotal { key: string; label: string; short: string; value: number }

export interface SportStatsBest {
  key: string;
  label: string;
  value: number;
  user_id: string;
  name: string;
  /** Other players who hit the same one-match figure, each with their own match. */
  level: Array<{ user_id: string; name: string; team: string | null; opponent: string | null; date: string | null }>;
  team: string | null;
  opponent: string | null;
  date: string | null;
}

export interface SportStats {
  sport_id: string;
  name: string;
  icon: string | null;
  family: string | null;
  score_noun: string;
  total: number;
  locked: number;
  awaiting_lock: number;
  facts: SportStatsFacts;
  biggest_win: SportStatsMatch | null;
  highest_scoring: SportStatsMatch | null;
  draws: SportStatsDraw[];
  boards: EventStatsBoard[];
  /** Best single-match figure per board stat. */
  bests: SportStatsBest[];
  /** False when no stat of this sport can make a one-match best (ranking meets, side tallies only). */
  bests_possible: boolean;
  /** Locked matches whose rubbers had no lineup, so their results went to the whole squad and credit nobody. */
  uncredited: number;
  /** Everything the players did, summed: achievements, then discipline and errors. */
  totals: SportStatsTotal[];
  faults: SportStatsTotal[];
  /** The sport's headline counting stat ("Goals"), which the scorer list, chart and race use. */
  headline: { key: string; label: string; short: string } | null;
  milestone_name: string | null;
  milestones: SportStatsMilestone[];
  by_round: SportStatsRound[];
  top_scoring: SportStatsMatch[];
  remaining: SportStatsUpcoming[];
  scorers: SportStatsScorer[];
  /** What a scorer's `matches` counts: rubbers in racquet, carrom and pool ties, else matches. */
  scorer_unit: 'rubbers' | 'matches';
  /**
   * Racquet, carrom and pool sports with doubles: singles players on their own points, and doubles ranked as
   * pairs (a pair wins a point together, so no share is guessed). Null when there are no doubles.
   */
  scorer_split: { singles: SportStatsScorer[]; doubles: SportStatsScorer[] } | null;
  pott: SportStatsPott[];
}

// ---- one organisation in depth (GET /championships/:id/stats/organisations/:entityId) ----

export interface OrgStatsResult {
  fixture_id: string;
  sport: string;
  icon: string | null;
  draw: string;
  round: string | null;
  date: string | null;
  team: string;
  opponent: string;
  opponent_id: string | null;
  own: number | null;
  against: number | null;
  /** W, D or L from this side's point of view. */
  outcome: 'W' | 'D' | 'L';
  walkover: boolean;
}

export interface OrgStatsSport extends EventStatsRecord {
  sport_id: string;
  name: string;
  icon: string | null;
  score_noun: string;
  scored: number;
  conceded: number;
  /** The side's best player here on the sport's star stat. */
  star: EventStatsStar | null;
}

export interface OrgStatsAward { award: string; user_id: string | null; name: string; sport: string; opponent: string | null; date: string | null }

export interface OrgStats extends EventStatsRecord {
  entity_id: string;
  name: string;
  short: string | null;
  longest_win_streak: number;
  /** Current run, newest first: "W3", "L1"; null before any result. */
  current_streak: string | null;
  sports: OrgStatsSport[];
  /** Newest first. */
  results: OrgStatsResult[];
  awards: OrgStatsAward[];
}

// ---- one player in depth (GET /championships/:id/stats/players/:userId) ----

export interface PlayerStatsMetric {
  key: string; label: string; short: string; value: number; percent: boolean; higher_is_better: boolean;
  /** Rank among everyone in the sport with this figure; null for rates and lower-is-better. */
  rank: number | null; of: number;
  /** Top share of the field, e.g. 20 = top 20%. Null when unranked. */
  top_pct: number | null;
  /** Count metrics only: per official match, the field's average player, and the share of the side's total. */
  per_match: number | null;
  field_avg: number | null;
  team_share: number | null;
  /** Best single match for this figure. */
  best: { value: number; opponent: string; date: string | null } | null;
}

/** Stats shown per match in a player's match-by-match table. */
export const PLAYER_MATCH_METRICS = 4;

/** One official match in a sport, from the player's side, with their figures in it. */
export interface PlayerStatsPoint {
  fixture_id: string; opponent: string; date: string | null; round: string | null;
  own: number; against: number; outcome: 'W' | 'D' | 'L';
  /** Keyed by `match_metrics` keys; 0 when they had none. */
  values: Record<string, number>;
  awards: string[];
}

export interface PlayerStatsOpponent { name: string; played: number; won: number; drawn: number; lost: number; scored: number; conceded: number }

export interface PlayerStatsSport {
  sport_id: string;
  name: string;
  icon: string | null;
  team: string | null;
  draw: string | null;
  matches: number;
  wins: number;
  drawn: number;
  lost: number;
  /** Official matches the player's side has played, so "played 4 of 5". */
  team_matches: number;
  /** Side's score for and against in the player's matches, in the sport's unit. */
  scored: number;
  conceded: number;
  noun: string;
  awards: number;
  metrics: PlayerStatsMetric[];
  /** Columns of the match-by-match table: the player's top personal stats here. */
  match_metrics: Array<{ key: string; label: string; short: string }>;
  /** Every official match in this sport, oldest first. */
  match_rows: PlayerStatsPoint[];
  opponents: PlayerStatsOpponent[];
}

export interface PlayerStatsMatch {
  fixture_id: string;
  sport: string;
  icon: string | null;
  draw: string;
  round: string | null;
  date: string | null;
  opponent: string;
  own: number | null;
  against: number | null;
  outcome: 'W' | 'D' | 'L';
  /** The player's top figures in this match. */
  highlights: Array<{ label: string; value: number }>;
  awards: string[];
}

export interface PlayerStats {
  user_id: string;
  name: string;
  team: string | null;
  entity_id: string | null;
  matches: number;
  wins: number;
  drawn: number;
  lost: number;
  awards: number;
  /** Current run (W/L/D and length) and the longest winning run. */
  streak: { kind: 'W' | 'D' | 'L'; length: number } | null;
  best_win_streak: number;
  /** Biggest winning margin across sports. */
  biggest_win: { sport: string; opponent: string; own: number; against: number; date: string | null } | null;
  /** Award names with counts, most first. */
  award_list: Array<{ name: string; count: number }>;
  sports: PlayerStatsSport[];
  /** Newest first. */
  log: PlayerStatsMatch[];
}

/** Shown beside per-match averages: which matches they divide by. */
export const DOUBLES_AS_PAIRS = 'Doubles are ranked by pair: partners win each point together, so it is not split between them.';
export const RUBBERS_PLAYED = 'M counts rubbers played.';
export const RUBBERS_AS_MATCHES = 'M counts rubbers played: a player in the singles and the doubles of one tie has played 2.';
export const PROVEN_MATCHES = 'Per match counts only matches the player is proven to have played: named on the team sheet, or credited with an action of their own.';

/** Athletes per entrant (organisation, campus...), as a whole number; null with no entrants. One source for every screen. */
export const athletesPerEntrant = (p: { athletes: number; entrants: number }): number | null =>
  (p.entrants ? Math.round(p.athletes / p.entrants) : null);

/** Matches per player among those who have played, as a whole number; null when nobody has. */
export function matchesPerPlayer(players: ReadonlyArray<{ matches: number }>): number | null {
  const played = players.filter((p) => p.matches > 0);
  return played.length ? Math.round(played.reduce((n, p) => n + p.matches, 0) / played.length) : null;
}
