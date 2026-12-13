import type { EventTypeSpec } from './scoring.js';
import { isCricketSport } from './cricket-rules.js';
import { POWERLIFTING_LIFTS, type LiftKey } from './event-scoring.js';
import type { ScoringFormat, Side } from './scoring-rules.js';
import {
  atAdvantage, effectiveLevel, initKernel, isDecider, serveSpecFor, step,
  type KernelState, type RallyLog,
} from './rally-kernel.js';
import { formatForPairing, resolveServer, type Pairing, type ServeNomination } from './serve-resolvers.js';

// ============================================================================
// The stat registry.
//
// "Datapoints specific to each sport" has an obvious implementation - a table per
// sport - and it is the wrong one: 34 tables, 34 migrations, and every cross-sport
// question ("how many matches has this person played?") becomes a 34-way union.
//
// Instead the DEFINITIONS live here as data (the same way this codebase already
// ships variability in tie-templates.ts, event-templates.ts and role-model.ts) and
// the VALUES live in a narrow jsonb column. Adding a sport is a change to one file
// with no migration; adding a metric backfills across every match already played,
// because everything is recomputed from the event log rather than incremented.
//
// For the racquet family specifically, the metrics are DERIVED FROM THE RALLY LOG
// with no extra console UI at all. Nobody taps "who won that rally" on a badminton
// point - and nobody has to, because the kernel already knows who served, who won
// and which unit it belonged to.
// ============================================================================

export type MetricSource = 'event' | 'rally' | 'entry' | 'derived';
export type MetricAggregate = 'sum' | 'max' | 'min' | 'avg' | 'rate';

export interface StatMetric {
  key: string;
  label: string;
  /** Column header in a dense stat table: "Pts", "SW%", "G". */
  short: string;
  unit?: string;
  source: MetricSource;
  /** Read from the bag under THIS key instead of `key`, when one raw field
   *  folds two ways (a personal best and a career average). Defaults to `key`. */
  sourceKey?: string;
  /** `event` source: the event keys that feed this metric. */
  fromEvents?: string[];
  /** +1 per contributing event, or 'value' to sum the event's own magnitude. */
  per?: number | 'value';
  /** `derived` source: computed from other metrics at rollup time. */
  /** `per`: a plain average, x / y to one decimal (not a percentage). */
  /** `share`: a as a % of a + b - won of played, from a won and a lost counter. */
  formula?: { op: 'ratio' | 'sum' | 'diff' | 'per' | 'share'; of: [string, string] };
  aggregate: MetricAggregate;
  /** `rate` aggregate: numerator and denominator metric keys. */
  rateOf?: [string, string];
  /** Shown on the profile card, not just in the full table. */
  headline?: boolean;
  /** false for runs_conceded, errors, points_lost. Drives sort direction and colour. */
  higherIsBetter?: boolean;
  /** Percentages render differently from counts. */
  percent?: boolean;
  /** Stored only to compute a rate; not shown as a tile of its own. */
  hidden?: boolean;
  /** The side's result, copied onto every player on it: never an individual record. */
  side?: boolean;
  /** How often something happened (a denominator), not something the player achieved. */
  tally?: boolean;
}

/**
 * A loggable action, extending the EventTypeSpec the console already understands so
 * existing event decks keep working untouched. `metrics` is what makes it a stat
 * rather than just a timeline entry.
 */
/**
 * WHAT COLOUR AN ACTION READS AS.
 *
 * A console where every button is the same blue makes the official read the label
 * before every tap, and a red card and a save are not things anyone should have to
 * read twice. The tone is declared here, with the action, rather than matched on key
 * inside the deck - a card is a card in football, hockey, handball and futsal, and
 * all four share this one event set.
 *
 * These are MEANINGS, not colours: the deck owns the palette, so a tenant's brand
 * ramp can move without this file knowing. The one place meaning and colour really
 * do coincide is the cards, because a yellow card that renders green is wrong in a
 * way no amount of consistency excuses.
 */
export type EventTone =
  | 'score'      // puts points on this side's board
  | 'ownGoal'    // puts points on the OTHER side's board
  | 'good'       // a positive act that scores nothing (a save, a dig, a rebound)
  | 'warning'    // a green card: a short suspension, below a caution
  | 'caution'    // a yellow card, a foul
  | 'dismissal'  // a red card, a send-off
  | 'error';     // a miss, a turnover, a service error

/**
 * How much one event adds to a metric: a count, the event's own magnitude, or 1 only
 * when a condition holds - a raid of 3+ points is a super raid, a raid flagged 'dod'
 * scored in a do-or-die.
 */
export type MetricAmount = number | 'value' | { ifValueAtLeast: number } | { ifFlag: string };

export interface StatEventSpec extends EventTypeSpec {
  /** How the button reads at a glance. Defaults to score/error on the points alone. */
  tone?: EventTone;
  /** A team count read straight off the log, not a player metric (hockey's penalty corners, hockey.ts). */
  teamCount?: boolean;
  /**
   * The second person, because most interesting events involve two - goal + assist,
   * wicket + fielder, block + set. Recorded on the SAME row as the primary: an assist
   * captured as a separate tap is an assist that never gets captured.
   */
  secondPlayer?: {
    key: string; label: string; optional: boolean;
    /** Picked from the OTHER side's roster - kho kho's chaser on a defender's out. */
    fromOpponent?: boolean;
  };
  /**
   * Which side may record it - the attacking side (kho kho's chasers, kabaddi's
   * raiders) or the defending one. Unset means either side, as in every other sport.
   */
  role?: 'attack' | 'defend';
  /** A magnitude, where the event carries one (a raid worth 3 points). */
  value?: { label: string; unit?: string; min?: number; max?: number };
  /** The magnitude IS the score: a 3-point raid puts 3 on the board. */
  scoresValue?: boolean;
  metrics: Record<string, MetricAmount>;
  secondPlayerMetrics?: Record<string, MetricAmount>;
  /**
   * The POINT goes to the other side, the RECORD stays with this player.
   *
   * An own goal is the only action where those two come apart, and treating it as
   * an ordinary event left the scoreboard a goal short of the match that was
   * played: the player's own-goal tally went up and nobody's score moved.
   */
  forOpponent?: boolean;
}

export type StatFamily = 'racquet' | 'invasion' | 'raid' | 'net' | 'board' | 'measured' | 'combat' | 'cricket';

export interface SportStatSpec {
  sport: string;
  family: StatFamily;
  metrics: StatMetric[];
  events: StatEventSpec[];
  /** Lineup positions / roles offered on the team sheet. */
  positions?: string[];
  /** Shot counters kept only when the scorer logged a miss in that match - else every % reads 100. */
  attempts?: { missEvents: string[]; metrics: string[] };
}

// ---- metric helpers --------------------------------------------------------

const rally = (
  key: string, label: string, short: string,
  o: Partial<StatMetric> = {},
): StatMetric => ({
  key, label, short, source: 'rally', aggregate: 'sum', higherIsBetter: true, ...o,
});

const rate = (key: string, label: string, short: string, of: [string, string], headline = false): StatMetric => ({
  key, label, short, source: 'derived', aggregate: 'rate', rateOf: of,
  higherIsBetter: true, percent: true, headline,
});

/** Won as a % of won + lost - for counters kept as a won/lost pair with no "played". */
const share = (key: string, label: string, short: string, of: [won: string, lost: string], headline = false): StatMetric => ({
  key, label, short, source: 'derived', aggregate: 'sum', formula: { op: 'share', of },
  higherIsBetter: true, percent: true, headline,
});

// ============================================================================
// Racquet metrics: the dividend from the rally kernel.
// ============================================================================

const RACQUET_CORE: StatMetric[] = [
  rally('matches', 'Matches', 'M', { headline: true }),
  rally('wins', 'Wins', 'W', { headline: true }),
  rally('losses', 'Losses', 'L', { higherIsBetter: false }),
  rally('draws', 'Draws', 'D'),
  rate('win_pct', 'Win %', 'Win%', ['wins', 'matches'], true),

  rally('points_won', 'Points won', 'Pts', { headline: true, side: true }),
  rally('points_lost', 'Points lost', 'PtsL', { higherIsBetter: false, side: true }),
  rally('point_diff', 'Point difference', '+/-', { source: 'derived', formula: { op: 'diff', of: ['points_won', 'points_lost'] } }),

  // Yours in doubles: rallies YOU served, and rallies YOU had to return the serve in.
  rally('service_points_played', 'Serve points', 'SvP', { tally: true }),
  rally('service_points_won', 'Serve points won', 'SvW'),
  rate('service_win_pct', 'Serve win %', 'Sv%', ['service_points_won', 'service_points_played'], true),

  rally('return_points_played', 'Receive points', 'RtP', { tally: true }),
  rally('return_points_won', 'Receive points won', 'RtW'),
  rate('return_win_pct', 'Receive win %', 'Rt%', ['return_points_won', 'return_points_played']),

  // Doubles only: the pair's totals, beside the personal ones above.
  rally('pair_service_points_played', 'Doubles serve points', 'PSv', { side: true }),
  rally('pair_service_points_won', 'Doubles serve points won', 'PSvW', { side: true }),
  rate('pair_service_win_pct', 'Doubles serve win %', 'PSv%', ['pair_service_points_won', 'pair_service_points_played']),
  rally('pair_return_points_played', 'Doubles receive points', 'PRt', { side: true }),
  rally('pair_return_points_won', 'Doubles receive points won', 'PRtW', { side: true }),
  rate('pair_return_win_pct', 'Doubles receive win %', 'PRt%', ['pair_return_points_won', 'pair_return_points_played']),

  // Side-out scoring (traditional pickleball, English squash): only the server scores.
  rally('side_outs_won', 'Side-outs won', 'SO', { side: true }),
  // The opponents' service turns you faced: side-out % is how many of them you ended.
  rally('service_turns_faced', 'Service turns faced', 'STF', { hidden: true }),
  rate('side_out_pct', 'Side-out %', 'SO%', ['side_outs_won', 'service_turns_faced']),
  rally('service_turns', 'Service turns', 'STn', { hidden: true }),
  rally('service_turn_points', 'Points in service turns', 'STP', { hidden: true }),
  rally('points_per_service_turn', 'Points per service turn', 'P/T',
    { source: 'derived', formula: { op: 'per', of: ['service_turn_points', 'service_turns'] } }),

  // Table tennis expedite system - present only for matches it came into.
  rally('expedite_matches', 'Expedite matches', 'ExM', { side: true }),
  rally('expedite_wins', 'Expedite wins', 'ExW', { side: true }),
  rally('expedite_points_played', 'Expedite points', 'ExP', { hidden: true }),
  rally('expedite_points_won', 'Expedite points won', 'ExPW', { hidden: true }),
  rate('expedite_point_win_pct', 'Expedite point win %', 'Ex%', ['expedite_points_won', 'expedite_points_played']),
  rally('expedite_return_wins', 'Won by 13 returns', '13W', { side: true }),
  // Against the SERVER personally: their opponent survived 13 returns on their serve.
  rally('expedite_return_losses', 'Lost to 13 returns', '13L', { higherIsBetter: false }),

  rally('games_won', 'Games won', 'GW', { side: true }),
  rally('games_lost', 'Games lost', 'GL', { higherIsBetter: false, side: true }),
  rally('deciders_won', 'Deciders won', 'DecW', { headline: true, side: true }),
  rally('deciders_lost', 'Deciders lost', 'DecL', { higherIsBetter: false, side: true }),
  rally('deuce_points_won', 'Deuce points won', 'DcW', { side: true }),
  rally('deuce_points_played', 'Deuce points', 'DcP', { side: true }),
  rate('deuce_win_pct', 'Deuce win %', 'Dc%', ['deuce_points_won', 'deuce_points_played']),

  // Pressure: a rally that would win the game (or match) for one side.
  rally('game_points_played', 'Game points', 'GPP', { hidden: true }),
  rally('game_points_won', 'Game points converted', 'GPW', { hidden: true }),
  rate('game_point_conversion_pct', 'Game point conversion %', 'GP%', ['game_points_won', 'game_points_played']),
  rally('game_points_faced', 'Game points faced', 'GPF', { hidden: true }),
  rally('game_points_saved', 'Game points saved', 'GPS', { hidden: true }),
  rate('game_point_save_pct', 'Game point save %', 'GS%', ['game_points_saved', 'game_points_faced']),
  rally('match_points_played', 'Match points', 'MPP', { hidden: true }),
  rally('match_points_won', 'Match points converted', 'MPW', { hidden: true }),
  rate('match_point_conversion_pct', 'Match point conversion %', 'MP%', ['match_points_won', 'match_points_played']),
  rally('match_points_faced', 'Match points faced', 'MPF', { hidden: true }),
  rally('match_points_saved', 'Match points saved', 'MPS', { side: true }),
  // Won a game after trailing by COMEBACK_GAME_DEFICIT or more in it.
  rally('comeback_games', 'Games won from behind', 'GFB', { side: true }),

  rally('longest_streak', 'Longest point streak', 'Strk', { aggregate: 'max', headline: true, side: true }),
  rally('comeback_wins', 'Comeback wins', 'CB', { headline: true, side: true }),
  rally('whitewashes', 'Straight-games wins', 'SGW', { side: true }),
  rally('lets', 'Lets', 'Let', { higherIsBetter: false, side: true }),
  rally('retirements', 'Retirements', 'RET', { higherIsBetter: false, side: true }),
  rally('walkovers_received', 'Walkovers received', 'W/O', { side: true }),

  // AN ACE IS A REAL THING IN ALL FIVE RACQUET SPORTS, not only tennis.
  //
  // `RACQUET_EVENTS` below offers the Ace and Double fault taps to every one of
  // them, but these two metrics used to live in TENNIS_EXTRA - so in table tennis,
  // badminton, pickleball and squash the console offered a button that credited a
  // metric which did not exist. The tap reached the timeline and the player's stat
  // line never showed it, silently and permanently.
  rally('aces', 'Aces', 'Ace', { source: 'event', fromEvents: ['ace'], per: 1, headline: true }),
  rally('double_faults', 'Double faults', 'DF', { source: 'event', fromEvents: ['double_fault'], per: 1, higherIsBetter: false }),
];

/** Tennis alone tracks serve outcomes as first-class events - it has two serves. */
const TENNIS_EXTRA: StatMetric[] = [
  // First and second serve - counted only in matches where the scorer recorded serves
  // (Fault / Ace), so `serve_points_tracked` is their own denominator, not every point served.
  rally('serve_points_tracked', 'Serve points recorded', 'SvR', { hidden: true }),
  rally('first_serves_in', 'First serves in', '1stIn', { hidden: true }),
  rate('first_serve_pct', '1st serve in %', '1st%', ['first_serves_in', 'serve_points_tracked'], true),
  rally('first_serve_points_won', '1st serve points won', '1stW', { hidden: true }),
  rate('first_serve_win_pct', '1st serve points won %', '1stW%', ['first_serve_points_won', 'first_serves_in']),
  rally('second_serve_points_played', '2nd serve points', '2ndP', { hidden: true }),
  rally('second_serve_points_won', '2nd serve points won', '2ndW', { hidden: true }),
  rate('second_serve_win_pct', '2nd serve points won %', '2ndW%', ['second_serve_points_won', 'second_serve_points_played']),
  // Service games: held when you win your own, broken when the receiver does.
  rally('service_games_played', 'Service games', 'SvG', { hidden: true }),
  rally('service_games_won', 'Service games held', 'Held', { hidden: true }),
  rate('service_games_held_pct', 'Service games held %', 'Hold%', ['service_games_won', 'service_games_played'], true),
  rally('return_games_played', 'Return games', 'RtG', { hidden: true }),
  rally('return_games_won', 'Breaks of serve', 'Brk', { side: true }),
  rate('return_games_won_pct', 'Return games won %', 'Brk%', ['return_games_won', 'return_games_played']),
  rally('break_points_won', 'Break points won', 'BPW', { headline: true, side: true }),
  rally('break_points_played', 'Break points', 'BP', { side: true }),
  rally('break_points_saved', 'Break points saved', 'BPS', { side: true }),
  rate('break_point_pct', 'Break point conversion', 'BP%', ['break_points_won', 'break_points_played']),
  // Break points against you on your own serve - what "saved %" is measured against.
  rally('break_points_faced', 'Break points faced', 'BPF', { hidden: true }),
  rate('break_point_save_pct', 'Break points saved %', 'BPS%', ['break_points_saved', 'break_points_faced']),
  rally('tiebreaks_won', 'Tie-breaks won', 'TBW', { side: true }),
  rally('tiebreaks_lost', 'Tie-breaks lost', 'TBL', { higherIsBetter: false, side: true }),
  share('tiebreak_win_pct', 'Tie-break win %', 'TB%', ['tiebreaks_won', 'tiebreaks_lost']),
  rally('sets_won', 'Sets won', 'SW', { side: true }),
  rally('sets_lost', 'Sets lost', 'SL', { higherIsBetter: false, side: true }),
  share('set_win_pct', 'Set win %', 'Set%', ['sets_won', 'sets_lost'], true),
  share('game_win_pct', 'Games won %', 'G%', ['games_won', 'games_lost']),
  // The deciding set (one set all, or two all).
  share('decider_win_pct', 'Deciding-set win %', 'Dec%', ['deciders_won', 'deciders_lost']),
  rally('love_holds', 'Love holds', 'LH'),
  // "To love", not "6-0": a short set (Fast4) is won 4-0.
  rally('bagels', 'Bagels (sets won to love)', 'Bgl', { side: true }),
  rally('won_from_set_down', 'Won from a set down', 'WSD', { side: true }),
];

/** Racquet metrics that never apply to tennis - side-out scoring and the TT expedite. */
const NOT_TENNIS = [
  'side_outs_won', 'side_out_pct', 'points_per_service_turn',
  'expedite_matches', 'expedite_wins', 'expedite_point_win_pct', 'expedite_return_wins', 'expedite_return_losses',
];

/** A "pickle": a game won with the opponents still on 0 - pickleball's own word for it. */
const PICKLEBALL_EXTRA: StatMetric[] = [
  rally('pickles', 'Pickles (games won to 0)', 'Pkl', { side: true }),
];

/** Explicit taps a keen official can add on top of the free derived set. */
const RACQUET_EVENTS: StatEventSpec[] = [
  { key: 'ace', label: 'Ace', perPlayer: true, metrics: { aces: 1 } },
  { key: 'double_fault', label: 'Double fault', perPlayer: true, metrics: { double_faults: 1 } },
  { key: 'winner', label: 'Winner', perPlayer: true, metrics: { winners: 1 } },
  { key: 'error', label: 'Unforced error', perPlayer: true, metrics: { unforced_errors: 1 } },
];

const OPTIONAL_SHOT_METRICS: StatMetric[] = [
  rally('winners', 'Winners', 'Wnr', { source: 'event', fromEvents: ['winner'], per: 1 }),
  rally('unforced_errors', 'Unforced errors', 'UE', { source: 'event', fromEvents: ['error'], per: 1, higherIsBetter: false }),
];

/**
 * `labels`: a shared metric said the sport's way - tennis wins in straight SETS.
 * `hide`: shared metrics the sport never produces, kept off its stat tiles.
 */
const racquetSpec = (
  sport: string, extra: StatMetric[] = [], labels: Record<string, string> = {}, hide: string[] = [],
): SportStatSpec => ({
  sport,
  family: 'racquet',
  metrics: [...RACQUET_CORE, ...OPTIONAL_SHOT_METRICS, ...extra]
    .map((m) => (labels[m.key] ? { ...m, label: labels[m.key] } : m))
    .map((m) => (hide.includes(m.key) ? { ...m, hidden: true } : m)),
  events: RACQUET_EVENTS,
  positions: ['singles', 'doubles', 'mixed doubles'],
});

export const RACQUET_STAT_SPECS: SportStatSpec[] = [
  racquetSpec('table tennis'),
  racquetSpec('badminton'),
  racquetSpec('tennis', TENNIS_EXTRA, { whitewashes: 'Straight-sets wins' }, NOT_TENNIS),
  racquetSpec('pickleball', PICKLEBALL_EXTRA),
  racquetSpec('squash'),
];

// ============================================================================
// The other families.
//
// Racquet metrics come free from the rally log. These do not: a goal belongs to a
// PERSON, and no amount of folding a score can say which. So each family declares
// `events` - the attributable actions - and their `metrics` mapping, and the
// console's existing event decks already know how to offer them.
//
// The one thing that was missing everywhere: `engine.ts` captured the picked player
// and the reducer dropped it before the log was written. Fixing that is what makes
// every metric below reachable.
// ============================================================================

const ev = (
  key: string, label: string, metrics: Record<string, MetricAmount>,
  o: Partial<StatEventSpec> = {},
): StatEventSpec => ({ key, label, perPlayer: true, metrics, ...o });

const count = (key: string, label: string, short: string, o: Partial<StatMetric> = {}): StatMetric => ({
  key, label, short, source: 'event', per: 1, aggregate: 'sum', higherIsBetter: true, ...o,
});

/** A plain average per match - `rate` would show 20 points in one match as 2000%. */
const perMatch = (key: string, label: string, short: string, of: string): StatMetric => ({
  key, label, short, source: 'derived', aggregate: 'sum',
  formula: { op: 'per', of: [of, 'matches'] }, higherIsBetter: true, headline: true,
});

/** Appearances and the result - every family has these, however it is scored. */
const UNIVERSAL: StatMetric[] = [
  rally('matches', 'Matches', 'M', { headline: true }),
  rally('wins', 'Wins', 'W', { headline: true }),
  rally('losses', 'Losses', 'L', { higherIsBetter: false }),
  rally('draws', 'Draws', 'D'),
  rate('win_pct', 'Win %', 'Win%', ['wins', 'matches'], true),
  rally('minutes', 'Minutes played', 'Min', { source: 'entry' }),
];

// ---- invasion & goal -------------------------------------------------------

const GOAL_EVENTS: StatEventSpec[] = [
  ev('goal', 'Goal', { goals: 1 }, {
    points: 1,
    tone: 'score',
    // An assist recorded as a SEPARATE tap is an assist that never gets recorded.
    secondPlayer: { key: 'assist', label: 'Assisted by', optional: true },
    secondPlayerMetrics: { assists: 1 },
  }),
  // Worth a goal - to the OTHER side. `forOpponent` is what keeps the scoreboard
  // and the player's record pointing in opposite directions, which is exactly what
  // an own goal is.
  ev('own_goal', 'Own goal', { own_goals: 1 }, { points: 1, forOpponent: true, tone: 'ownGoal' }),
  ev('save', 'Save', { saves: 1 }, { tone: 'good' }),
  ev('yellow', 'Yellow card', { yellows: 1 }, { tone: 'caution' }),
  ev('red', 'Red card', { reds: 1 }, { tone: 'dismissal' }),
  // A red from a second yellow: still a red, kept apart for fair-play points (3 vs a direct red's 4).
  ev('red2y', 'Red card (second yellow)', { reds: 1 }, { tone: 'dismissal' }),
  ev('pen_scored', 'Penalty scored', { pens_scored: 1, goals: 1 }, { points: 1, tone: 'score' }),
  ev('pen_missed', 'Penalty missed', { pens_missed: 1 }, { tone: 'error' }),
];

const GOAL_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  count('goals', 'Goals', 'G', { fromEvents: ['goal', 'pen_scored'], headline: true }),
  count('assists', 'Assists', 'A', { fromEvents: ['goal'], headline: true }),
  count('own_goals', 'Own goals', 'OG', { fromEvents: ['own_goal'], higherIsBetter: false }),
  count('saves', 'Saves', 'Sv', { fromEvents: ['save'] }),
  count('yellows', 'Yellow cards', 'YC', { fromEvents: ['yellow'], higherIsBetter: false }),
  count('reds', 'Red cards', 'RC', { fromEvents: ['red', 'red2y'], higherIsBetter: false }),
  count('pens_scored', 'Penalties scored', 'PS', { fromEvents: ['pen_scored'] }),
  count('pens_missed', 'Penalties missed', 'PM', { fromEvents: ['pen_missed'], higherIsBetter: false }),
  // Shoot-out kicks: never goals. Counted from `penaltyKick` events in team-stats.ts.
  count('shootout_scored', 'Shoot-out penalties scored', 'SoS', {}),
  count('shootout_missed', 'Shoot-out penalties missed', 'SoM', { higherIsBetter: false }),
  perMatch('goals_per_match', 'Goals per match', 'G/M', 'goals'),
];

// Hockey: football's actions plus the green card (2-minute suspension), a penalty is a
// stroke, and goals come three ways - field goal, penalty corner, penalty stroke. A
// corner awarded is the team's (hockey.ts counts them); a corner goal is the scorer's.
const HOCKEY_LABEL: Record<string, string> = { goal: 'Field goal', pen_scored: 'Penalty stroke scored', pen_missed: 'Penalty stroke missed' };
const HOCKEY_EVENTS: StatEventSpec[] = GOAL_EVENTS.filter((e) => e.key !== 'red2y').flatMap((e) => [
  ...(e.key === 'yellow' ? [ev('green', 'Green card', { greens: 1 }, { tone: 'warning' })] : []),
  HOCKEY_LABEL[e.key] ? { ...e, label: HOCKEY_LABEL[e.key] } : e,
  ...(e.key === 'goal' ? [
    ev('pc_goal', 'Penalty corner goal', { goals: 1, pc_goals: 1 }, {
      points: 1, tone: 'score', secondPlayer: { key: 'assist', label: 'Assisted by', optional: true }, secondPlayerMetrics: { assists: 1 },
    }),
    ev('pc', 'Penalty corner', {}, { perPlayer: false, teamCount: true, tone: 'good' }),
  ] : []),
]);
const HOCKEY_METRIC_LABEL: Record<string, string> = { pens_scored: 'Penalty strokes scored', pens_missed: 'Penalty strokes missed' };
const HOCKEY_FROM: Record<string, string[]> = { goals: ['goal', 'pc_goal', 'pen_scored'], assists: ['goal', 'pc_goal'] };
const HOCKEY_METRICS: StatMetric[] = GOAL_METRICS.flatMap((m) => [
  ...(m.key === 'yellows' ? [count('greens', 'Green cards', 'GC', { fromEvents: ['green'], higherIsBetter: false })] : []),
  { ...m, ...(HOCKEY_METRIC_LABEL[m.key] ? { label: HOCKEY_METRIC_LABEL[m.key] } : {}), ...(HOCKEY_FROM[m.key] ? { fromEvents: HOCKEY_FROM[m.key] } : {}) },
  ...(m.key === 'goals' ? [count('pc_goals', 'Penalty corner goals', 'PCG', { fromEvents: ['pc_goal'] })] : []),
]);

// Basketball counts the same shape with a different vocabulary, and its baskets are
// worth one, two or three - which is what `value` on an event is for.
// Free throws only: a made one is also an attempt. Field-goal misses aren't tracked -
// scorers won't tap a miss that moves no score - so there is no FG% or 3P%.
const BASKET_EVENTS: StatEventSpec[] = [
  ev('fg1', 'Free throw', { points_scored: 1, fg_1: 1, ftm: 1, fta: 1 }, { points: 1 }),
  ev('fg2', 'Two-pointer', { points_scored: 2, fg_2: 1 }, { points: 2 }),
  ev('fg3', 'Three-pointer', { points_scored: 3, fg_3: 1 }, { points: 3 }),
  ev('ft_miss', 'Missed free throw', { fta: 1 }, { tone: 'error' }),
  ev('rebound', 'Rebound', { rebounds: 1 }, { tone: 'good' }),
  ev('assist_bb', 'Assist', { assists: 1 }, { tone: 'good' }),
  ev('steal', 'Steal', { steals: 1 }, { tone: 'good' }),
  ev('block', 'Block', { blocks: 1 }, { tone: 'good' }),
  ev('turnover', 'Turnover', { turnovers: 1 }, { tone: 'error' }),
  ev('foul', 'Foul', { fouls: 1 }, { tone: 'caution' }),
];

const BASKET_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  count('points_scored', 'Points', 'Pts', { fromEvents: ['fg1', 'fg2', 'fg3'], per: 'value', headline: true }),
  count('fg_1', 'Free throws', 'FT', { fromEvents: ['fg1'] }),
  count('fg_2', 'Two-pointers', '2P', { fromEvents: ['fg2'] }),
  count('fg_3', 'Three-pointers', '3P', { fromEvents: ['fg3'], headline: true }),
  count('rebounds', 'Rebounds', 'Reb', { fromEvents: ['rebound'], headline: true }),
  count('assists', 'Assists', 'Ast', { fromEvents: ['assist_bb'], headline: true }),
  count('steals', 'Steals', 'Stl', { fromEvents: ['steal'] }),
  count('blocks', 'Blocks', 'Blk', { fromEvents: ['block'] }),
  count('turnovers', 'Turnovers', 'TO', { fromEvents: ['turnover'], higherIsBetter: false }),
  count('fouls', 'Fouls', 'PF', { fromEvents: ['foul'], higherIsBetter: false }),
  count('ftm', 'Free throws made', 'FTM', { fromEvents: ['fg1'], hidden: true }),
  count('fta', 'Free throws attempted', 'FTA', { fromEvents: ['fg1', 'ft_miss'], hidden: true }),
  rate('ft_pct', 'Free throw %', 'FT%', ['ftm', 'fta']),
  perMatch('points_per_match', 'Points per match', 'P/M', 'points_scored'),
];

// Ultimate (WFDF): a goal is a catch in the end zone, the assist is the throw. No
// cards, no penalties, no keeper - football's set was wrong here. A Callahan is a
// defender's catch in the end zone they attack: a goal and a block in one.
const ULTIMATE_EVENTS: StatEventSpec[] = [
  ev('goal', 'Goal', { goals: 1 }, {
    points: 1, tone: 'score',
    secondPlayer: { key: 'assist', label: 'Assisted by (thrower)', optional: true },
    secondPlayerMetrics: { assists: 1 },
  }),
  ev('callahan', 'Callahan', { goals: 1, blocks: 1 }, { points: 1, tone: 'score' }),
  ev('ul_block', 'Block (D)', { blocks: 1 }, { tone: 'good' }),
  ev('ul_turnover', 'Turnover', { turnovers: 1 }, { tone: 'error' }),
];

const ULTIMATE_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  count('goals', 'Goals', 'G', { fromEvents: ['goal', 'callahan'], headline: true }),
  count('assists', 'Assists', 'A', { fromEvents: ['goal'], headline: true }),
  count('blocks', 'Blocks (Ds)', 'D', { fromEvents: ['ul_block', 'callahan'], headline: true }),
  count('turnovers', 'Turnovers', 'TO', { fromEvents: ['ul_turnover'], higherIsBetter: false }),
  perMatch('goals_per_match', 'Goals per match', 'G/M', 'goals'),
];

// ---- raid & tag ------------------------------------------------------------

// Kabaddi (AKFI / IIMK rules). The raiding side records how the raid ended, the
// defending side its tackles; a tackle names the raider from the other roster. A
// scoring raid of 3+ is a super raid, and one flagged 'dod' was won in a do-or-die.
const KAB_RAIDER = { key: 'raider', label: 'Raider tackled', optional: true, fromOpponent: true };
const RAID_WON = { raids: 1, successful_raids: 1, do_or_die_won: { ifFlag: 'dod' } } as const;

const RAID_EVENTS: StatEventSpec[] = [
  ev('raid', 'Raid', { ...RAID_WON, raid_points: 'value', super_raids: { ifValueAtLeast: 3 } }, {
    value: { label: 'Points', min: 1, max: 7 }, scoresValue: true, tone: 'score', role: 'attack',
  }),
  // On top of a raid's touch points; a raid that only won the bonus is the next one.
  ev('bonus', '+ Bonus', { bonus_points: 1 }, { points: 1, tone: 'score', role: 'attack' }),
  ev('bonus_raid', 'Bonus only', { ...RAID_WON, bonus_points: 1 }, { points: 1, tone: 'score', role: 'attack' }),
  ev('empty_raid', 'Empty raid', { raids: 1 }, { tone: 'error', role: 'attack' }),
  // Out without a tackle - stepped out, lost or late chant: the defence scores.
  ev('raider_out', 'Raider out', { raids: 1, times_out: 1 }, { points: 1, forOpponent: true, tone: 'ownGoal', role: 'attack' }),
  // The third empty raid in a row: the raider is out and the defence scores.
  ev('dod_failed', 'Do-or-die failed', { raids: 1, times_out: 1 }, { points: 1, forOpponent: true, tone: 'ownGoal', role: 'attack' }),
  ev('tackle', 'Tackle +1', { tackle_points: 1, tackles: 1 }, {
    points: 1, tone: 'score', role: 'defend', secondPlayer: KAB_RAIDER, secondPlayerMetrics: { raids: 1, times_out: 1 },
  }),
  ev('super_tackle', 'Super tackle +2', { tackle_points: 2, tackles: 1, super_tackles: 1 }, {
    points: 2, tone: 'score', role: 'defend', secondPlayer: KAB_RAIDER, secondPlayerMetrics: { raids: 1, times_out: 1 },
  }),
  // Out of bounds, or into the raiders' court before the raid ended: the raiders score.
  // Alongside a scoring raid it does not end the raid; tap it before the raid's own ending.
  ev('defender_out', 'Defender out', { times_out: 1 }, { points: 1, forOpponent: true, tone: 'ownGoal', role: 'defend' }),
  // The raid's only point came from a defender going out: ends the raid, not an empty one.
  ev('defender_out_raid', 'Defender out, raid ends', { times_out: 1 }, { points: 1, forOpponent: true, tone: 'ownGoal', role: 'defend' }),
  // The team's, not one player's.
  ev('allout', 'All out +2', { all_outs: 1 }, { points: 2, perPlayer: false, tone: 'score' }),
  ev('technical', 'Technical point', {}, { points: 1, perPlayer: false, tone: 'score' }),
  ev('kab_yellow', 'Yellow card', { yellows: 1 }, { tone: 'caution' }),
  ev('kab_red', 'Red card', { reds: 1 }, { tone: 'dismissal' }),
];

const RAID_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  count('raid_points', 'Raid points', 'RP', { fromEvents: ['raid'], per: 'value', headline: true }),
  // Every raid, however it ended - including the ones the raider was tackled on.
  count('raids', 'Raids', 'Rd', { fromEvents: ['raid', 'bonus_raid', 'empty_raid', 'raider_out', 'dod_failed', 'tackle', 'super_tackle'] }),
  count('successful_raids', 'Successful raids', 'SR', { fromEvents: ['raid', 'bonus_raid'] }),
  rate('raid_strike_rate', 'Raid strike rate', 'RSR', ['successful_raids', 'raids'], true),
  count('super_raids', 'Super raids', 'SRd', { fromEvents: ['raid'] }),
  count('do_or_die_won', 'Do-or-die raids won', 'DoD', { fromEvents: ['raid', 'bonus_raid'] }),
  count('tackle_points', 'Tackle points', 'TP', { fromEvents: ['tackle', 'super_tackle'], per: 'value', headline: true }),
  count('tackles', 'Tackles', 'Tk', { fromEvents: ['tackle', 'super_tackle'] }),
  count('super_tackles', 'Super tackles', 'ST', { fromEvents: ['super_tackle'] }),
  count('bonus_points', 'Bonus points', 'BP', { fromEvents: ['bonus', 'bonus_raid'] }),
  count('times_out', 'Times out', 'Out', {
    fromEvents: ['raider_out', 'dod_failed', 'tackle', 'super_tackle', 'defender_out', 'defender_out_raid'], higherIsBetter: false,
  }),
  count('all_outs', 'All outs', 'AO', { fromEvents: ['allout'] }),
  count('yellows', 'Yellow cards', 'YC', { fromEvents: ['kab_yellow'], higherIsBetter: false }),
  count('reds', 'Red cards', 'RC', { fromEvents: ['kab_red'], higherIsBetter: false }),
];

// Kho kho: every way out on the KKFI score sheet, tapped on the DEFENDER who went out.
// The point goes to the chasing side; the chaser who made the out rides along.
// Required: the console asks for the chaser on every such out ("Not sure" is allowed),
// or the chasers' career stats would only fill when a scorer remembered to open a row.
const KHO_CHASER = { key: 'chaser', label: 'Out by (chaser)', optional: false, fromOpponent: true };
const khoOut = (key: string, label: string, metrics: Record<string, number>, chaserMetrics?: Record<string, number>) =>
  ev(key, label, { times_out: 1, ...metrics }, {
    points: 1, forOpponent: true, tone: 'ownGoal', role: 'defend',
    ...(chaserMetrics ? { secondPlayer: KHO_CHASER, secondPlayerMetrics: { touch_points: 1, ...chaserMetrics } } : {}),
  });

const KHO_EVENTS: StatEventSpec[] = [
  khoOut('kho_touch', 'Touched out', {}, {}),
  khoOut('kho_pole_dive', 'Pole dive out', {}, { pole_dive_outs: 1 }),
  khoOut('kho_dive', 'Dive out', {}, { dive_outs: 1 }),
  khoOut('kho_sudden_attack', 'Sudden attack', {}, { sudden_attack_outs: 1 }),
  khoOut('kho_out_of_field', 'Out of field', { out_of_field_outs: 1 }),
  khoOut('kho_late_entry', 'Late entry', { late_entries: 1 }),
  // A chaser's foul is cleared by a back kho - it scores nothing, it is only recorded.
  ev('kho_foul', 'Foul', { kho_fouls: 1 }, { tone: 'error', role: 'attack' }),
  ev('kho_yellow', 'Yellow card', { yellows: 1 }, { tone: 'caution' }),
  ev('kho_red', 'Red card', { reds: 1 }, { tone: 'dismissal' }),
];

const KHO_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  count('touch_points', 'Defenders put out', 'Outs', {
    fromEvents: ['kho_touch', 'kho_pole_dive', 'kho_dive', 'kho_sudden_attack'], headline: true,
  }),
  count('pole_dive_outs', 'Pole dive outs', 'PDO', { fromEvents: ['kho_pole_dive'] }),
  count('dive_outs', 'Dive outs', 'DvO', { fromEvents: ['kho_dive'] }),
  count('sudden_attack_outs', 'Sudden attack outs', 'SAO', { fromEvents: ['kho_sudden_attack'] }),
  count('times_out', 'Times out defending', 'TO', {
    fromEvents: ['kho_touch', 'kho_pole_dive', 'kho_dive', 'kho_sudden_attack', 'kho_out_of_field', 'kho_late_entry'],
    higherIsBetter: false, headline: true,
  }),
  count('out_of_field_outs', 'Out of field', 'OoF', { fromEvents: ['kho_out_of_field'], higherIsBetter: false }),
  count('late_entries', 'Late entries', 'LE', { fromEvents: ['kho_late_entry'], higherIsBetter: false }),
  count('kho_fouls', 'Chasing fouls', 'F', { fromEvents: ['kho_foul'], higherIsBetter: false }),
  count('yellows', 'Yellow cards', 'YC', { fromEvents: ['kho_yellow'], higherIsBetter: false }),
  count('reds', 'Red cards', 'RC', { fromEvents: ['kho_red'], higherIsBetter: false }),
  perMatch('outs_per_match', 'Outs per match', 'O/M', 'touch_points'),
];

// ---- net (team) ------------------------------------------------------------

const NET_EVENTS: StatEventSpec[] = [
  ev('ace', 'Ace', { aces: 1, points_scored: 1 }, { points: 1 }),
  ev('kill', 'Attack kill', { kills: 1, points_scored: 1 }, { points: 1 }),
  ev('block_vb', 'Block', { blocks: 1, points_scored: 1 }, { points: 1 }),
  // Every error is a point to the opponent; the error stays on the player's own record.
  ev('serve_error', 'Service error', { service_errors: 1 }, { points: 1, forOpponent: true, tone: 'error' }),
  ev('attack_error', 'Attack error', { attack_errors: 1 }, { points: 1, forOpponent: true, tone: 'error' }),
  ev('dig', 'Dig', { digs: 1 }, { tone: 'good' }),
];

// Team figures, credited to the whole team sheet (netLineStats) - volleyball and throwball.
const NET_TEAM_METRICS: StatMetric[] = [
  rally('points_won', 'Points won', 'Pts', { headline: true, side: true }),
  rally('points_lost', 'Points lost', 'PL', { higherIsBetter: false, hidden: true, side: true }),
  rally('sets_won', 'Sets won', 'SW', { side: true }),
  rally('sets_lost', 'Sets lost', 'SL', { higherIsBetter: false, side: true }),
  share('set_win_pct', 'Set win %', 'Set%', ['sets_won', 'sets_lost'], true),
  share('point_win_pct', 'Point win %', 'Pt%', ['points_won', 'points_lost']),
];

const NET_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  ...NET_TEAM_METRICS,
  // Declared, because ace/kill/block all credit it. Without it, three of the six
  // taps a volleyball official has scored nothing at all.
  count('points_scored', 'Points scored', 'PtsS', { fromEvents: ['ace', 'kill', 'block_vb'], headline: true }),
  count('aces', 'Aces', 'Ace', { fromEvents: ['ace'], headline: true }),
  count('kills', 'Attack kills', 'K', { fromEvents: ['kill'], headline: true }),
  count('blocks', 'Blocks', 'Blk', { fromEvents: ['block_vb'] }),
  count('digs', 'Digs', 'Dig', { fromEvents: ['dig'] }),
  count('service_errors', 'Service errors', 'SE', { fromEvents: ['serve_error'], higherIsBetter: false }),
  count('attack_errors', 'Attack errors', 'AE', { fromEvents: ['attack_error'], higherIsBetter: false }),
];

// Throwball: a point is a throw the other side fails to catch, or the other side's
// fault. There is no blocking. Faults score for the opponent and stay on the player.
// No "dropped catch" button: it is the same rally as the thrower's throw point.
const THROW_EVENTS: StatEventSpec[] = [
  ev('ace', 'Ace', { aces: 1, points_scored: 1 }, { points: 1 }),
  ev('throw_point', 'Throw point', { throw_points: 1, points_scored: 1 }, { points: 1 }),
  ev('service_fault', 'Service fault', { service_faults: 1 }, { points: 1, forOpponent: true, tone: 'error' }),
  // Held over 3 seconds, a foot fault, touching the net, two players on one catch.
  ev('throw_fault', 'Throw fault', { throw_faults: 1 }, { points: 1, forOpponent: true, tone: 'error' }),
  ev('catch', 'Catch', { catches: 1 }, { tone: 'good' }),
];

const THROW_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  ...NET_TEAM_METRICS,
  count('points_scored', 'Points scored', 'PtsS', { fromEvents: ['ace', 'throw_point'], headline: true }),
  count('aces', 'Aces', 'Ace', { fromEvents: ['ace'], headline: true }),
  count('throw_points', 'Throw points', 'TP', { fromEvents: ['throw_point'], headline: true }),
  count('catches', 'Catches', 'C', { fromEvents: ['catch'] }),
  count('service_faults', 'Service faults', 'SF', { fromEvents: ['service_fault'], higherIsBetter: false }),
  // Kept hidden so matches scored before the button went still read back.
  count('dropped_catches', 'Dropped catches', 'DC', { fromEvents: ['dropped_catch'], higherIsBetter: false, hidden: true }),
  count('throw_faults', 'Throw faults', 'TF', { fromEvents: ['throw_fault'], higherIsBetter: false }),
];

// ---- board & frame ---------------------------------------------------------

// Carrom. Boards are real boards (carromLineStats); a 25-point game is `carrom_games`.
const BOARD_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  rally('boards_won', 'Boards won', 'BW', { headline: true, side: true }),
  rally('boards_lost', 'Boards lost', 'BL', { higherIsBetter: false, side: true }),
  share('board_win_pct', 'Board win %', 'B%', ['boards_won', 'boards_lost'], true),
  rally('carrom_games', 'Games', 'G', { side: true }),
  rally('carrom_games_won', 'Games won', 'GW', { side: true }),
  rally('carrom_games_lost', 'Games lost', 'GL', { higherIsBetter: false, side: true }),
  rate('game_win_pct', 'Game win %', 'G%', ['carrom_games_won', 'carrom_games'], true),
  rally('carrom_points_for', 'Points scored', 'Pts', { side: true }),
  rally('carrom_points_against', 'Points conceded', 'PA', { higherIsBetter: false, side: true }),
  rally('best_board', 'Best board', 'Best', { aggregate: 'max', side: true }),
  // Covered, not merely pocketed: a queen only counts once it is covered.
  count('queens', 'Queens covered', 'Q', { fromEvents: ['queen'], headline: true, side: true }),
  rally('slams', 'Slams', 'Slam', { side: true }),
  rally('carrom_fouls', 'Fouls (dues)', 'F', { higherIsBetter: false, side: true }),
  // ICF: whoever breaks plays white, so "on the break" IS "with white".
  rally('boards_broken', 'Boards with white (broke)', 'Wh', { hidden: true }),
  rally('board_wins_on_break', 'Boards won with white', 'WhW', { hidden: true }),
  rate('break_win_pct', 'Win % with white (on the break)', 'Wh%', ['board_wins_on_break', 'boards_broken']),
  rally('carrom_deciders', 'Deciding games', 'Dec', { hidden: true }),
  rally('carrom_deciders_won', 'Deciding games won', 'DecW', { side: true }),
  rate('carrom_decider_pct', 'Deciding game win %', 'Dec%', ['carrom_deciders_won', 'carrom_deciders']),
  // Only the old +1 deck recorded this, one tap per coin; the board console does not.
  count('coins', 'Coins pocketed', 'C', { fromEvents: ['coin'], hidden: true }),
];

const FRAME_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  rally('frames_won', 'Frames won', 'FW', { headline: true }),
  rally('frames_lost', 'Frames lost', 'FL', { higherIsBetter: false }),
  // A career best break is a MAX, not a sum - the single most-asked snooker stat.
  count('highest_break', 'Highest break', 'HB', { source: 'entry', aggregate: 'max', headline: true }),
  count('breaks_50', 'Breaks of 50+', '50+', { fromEvents: ['break50'] }),
  count('centuries', 'Centuries', '100+', { fromEvents: ['century'], headline: true }),
];

const CHESS_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  // Half points are why the result union had to allow a draw: a drawn board is the
  // normal case in chess, not an edge one. Stored doubled so it stays an integer.
  rally('result_points_x2', 'Result points (×2)', 'Pts2', { hidden: true }),
  rally('as_white', 'Games as white', 'W', { hidden: true }),
  rally('as_black', 'Games as black', 'B', { hidden: true }),
  count('board_no', 'Board', 'Bd', { source: 'entry', aggregate: 'min' }),
  // Per GAME, not per match: a three-game match is three results. Points doubled.
  rally('chess_games', 'Games', 'G', { headline: true }),
  rally('chess_wins', 'Games won', 'GW'),
  rally('chess_draws', 'Games drawn', 'GD'),
  rally('chess_losses', 'Games lost', 'GL', { higherIsBetter: false }),
  rally('chess_points_x2', 'Points (×2)', 'P2', { hidden: true }),
  rally('chess_points_max_x2', 'Points available (×2)', 'PA2', { hidden: true }),
  rate('chess_score_pct', 'Score %', 'Sc%', ['chess_points_x2', 'chess_points_max_x2'], true),
  rate('chess_draw_pct', 'Draw %', 'D%', ['chess_draws', 'chess_games']),
  rally('white_games', 'Games with white', 'GWh'),
  rally('white_points_x2', 'Points with white (×2)', 'PWh2', { hidden: true }),
  rally('white_points_max_x2', 'Points available with white (×2)', 'AWh2', { hidden: true }),
  rate('white_score_pct', 'Score % with white', 'Wh%', ['white_points_x2', 'white_points_max_x2'], true),
  rally('black_games', 'Games with black', 'GBk'),
  rally('black_points_x2', 'Points with black (×2)', 'PBk2', { hidden: true }),
  rally('black_points_max_x2', 'Points available with black (×2)', 'ABk2', { hidden: true }),
  rate('black_score_pct', 'Score % with black', 'Bk%', ['black_points_x2', 'black_points_max_x2'], true),
  rally('wins_by_checkmate', 'Wins by checkmate', 'Mate'),
  rally('wins_by_resignation', 'Wins by resignation', 'Res'),
  rally('wins_on_time', 'Wins on time', 'Time'),
  rally('draws_by_agreement', 'Draws by agreement', 'Agr'),
];

// ---- combat & strength -----------------------------------------------------

const COMBAT_METRICS: StatMetric[] = [
  ...UNIVERSAL,
  rally('bouts', 'Bouts', 'Bt', { headline: true }),
  rally('rounds_won', 'Rounds won', 'RW', { headline: true }),
  rally('rounds_lost', 'Rounds lost', 'RL', { higherIsBetter: false }),
  count('touches_for', 'Touches for', 'TF', { fromEvents: ['touch'] }),
  count('touches_against', 'Touches against', 'TA', { fromEvents: ['touch_against'], higherIsBetter: false }),
  count('stoppages', 'Wins by stoppage', 'KO', { source: 'entry' }),
  count('penalties', 'Penalties', 'Pen', { source: 'entry', higherIsBetter: false }),
];

const spec = (
  sport: string, family: StatFamily, metrics: StatMetric[],
  events: StatEventSpec[] = [], positions?: string[],
): SportStatSpec => ({ sport, family, metrics, events, ...(positions ? { positions } : {}) });

export const TEAM_STAT_SPECS: SportStatSpec[] = [
  // invasion
  spec('football', 'invasion', GOAL_METRICS, GOAL_EVENTS, ['GK', 'DEF', 'MID', 'FWD']),
  spec('futsal', 'invasion', GOAL_METRICS, GOAL_EVENTS, ['GK', 'DEF', 'MID', 'FWD']),
  spec('hockey', 'invasion', HOCKEY_METRICS, HOCKEY_EVENTS, ['GK', 'DEF', 'MID', 'FWD']),
  spec('handball', 'invasion', GOAL_METRICS, GOAL_EVENTS, ['GK', 'BACK', 'WING', 'PIVOT']),
  spec('frisbee', 'invasion', ULTIMATE_METRICS, ULTIMATE_EVENTS, ['handler', 'cutter']),
  {
    ...spec('basketball', 'invasion', BASKET_METRICS, BASKET_EVENTS, ['PG', 'SG', 'SF', 'PF', 'C']),
    attempts: { missEvents: ['ft_miss'], metrics: ['ftm', 'fta'] },
  },
  // raid
  spec('kabaddi', 'raid', RAID_METRICS, RAID_EVENTS, ['raider', 'defender', 'all-rounder']),
  spec('kho-kho', 'raid', KHO_METRICS, KHO_EVENTS, ['chaser', 'defender']),
  // net
  spec('volleyball', 'net', NET_METRICS, NET_EVENTS, ['setter', 'outside', 'middle', 'opposite', 'libero']),
  spec('throwball', 'net', THROW_METRICS, THROW_EVENTS),
  // board & frame
  spec('carrom', 'board', BOARD_METRICS, [
    ev('queen', 'Queen pocketed', { queens: 1 }),
    ev('coin', 'Coin pocketed', { coins: 1 }),
  ], ['singles', 'doubles']),
  spec('pool/snooker', 'board', FRAME_METRICS, [
    ev('break50', 'Break of 50+', { breaks_50: 1 }),
    ev('century', 'Century break', { centuries: 1, breaks_50: 1 }),
  ]),
  spec('chess', 'board', CHESS_METRICS, [], ['board 1', 'board 2', 'board 3', 'board 4', 'reserve']),
  // combat & strength
  spec('tug of war', 'combat', COMBAT_METRICS),
  spec('arm wrestling', 'combat', COMBAT_METRICS, [], ['left', 'right']),
  spec('fencing', 'combat', COMBAT_METRICS, [
    ev('touch', 'Touch', { touches_for: 1 }, { points: 1 }),
    ev('touch_against', 'Touch against', { touches_against: 1 }),
  ], ['foil', 'epee', 'sabre']),
  spec('taekwondo', 'combat', COMBAT_METRICS),
  spec('judo', 'combat', COMBAT_METRICS),
  spec('wrestling', 'combat', COMBAT_METRICS),
  spec('boxing', 'combat', COMBAT_METRICS),
];

// ============================================================================
// Measured / ranking events (swimming, powerlifting, athletics). No attributable
// events, no rally log - a mark and a placement come from the console's
// detailed per-athlete entry (player-stats.service.ts writes `stats.mark`/`rank`).
// ============================================================================
// Placement is unit-free (1 = best regardless of sport), so unlike a raw mark
// it's never wrong to fold sport-wide - it never mixes seconds with kilograms.
const PLACEMENT_METRICS: StatMetric[] = [
  { key: 'best_placement', label: 'Best placement', short: 'Best #',
    source: 'entry', sourceKey: 'rank', aggregate: 'min', headline: true, higherIsBetter: false },
  { key: 'average_placement', label: 'Average placement', short: 'Avg #',
    source: 'entry', sourceKey: 'rank', aggregate: 'avg', higherIsBetter: false },
  // Counts, not marks - safe to fold sport-wide the same way placement is.
  // "Top 3", not "Podiums": the column headers are capped at six characters so a
  // dense table stays readable, and this was the only one of 456 metrics over it.
  // It is also the clearer of the two in a narrow column.
  { key: 'podium_finishes', label: 'Podium finishes', short: 'Top 3',
    source: 'entry', sourceKey: 'podium', aggregate: 'sum', headline: true },
  { key: 'measured_appearances', label: 'Measured appearances', short: 'Meas.',
    source: 'entry', sourceKey: 'measured', aggregate: 'sum' },
  // Places per race, so podiums can be ordered like a medal table (more 1st places, then 2nd).
  { key: 'first_places', label: '1st places', short: '1st', source: 'entry', sourceKey: 'firsts', aggregate: 'sum' },
  { key: 'second_places', label: '2nd places', short: '2nd', source: 'entry', sourceKey: 'seconds', aggregate: 'sum' },
  { key: 'third_places', label: '3rd places', short: '3rd', source: 'entry', sourceKey: 'thirds', aggregate: 'sum' },
];

/** Ranking sports where an athlete enters one class per meet: a second class's mark is an artifact, so it never counts as another podium. */
export const ONE_CLASS_SPORTS: ReadonlySet<string> = new Set(['powerlifting']);

const measured = (sport: string, bestAgg: 'min' | 'max', markNoun: string, unit?: string): SportStatSpec => ({
  sport, family: 'measured', events: [],
  metrics: [
    { key: 'personal_best', label: `Personal best${unit ? ` (${unit})` : ''}`, short: 'PB', unit,
      source: 'entry', sourceKey: 'mark', aggregate: bestAgg, headline: true, higherIsBetter: bestAgg === 'max' },
    { key: 'average_mark', label: `Average ${markNoun}${unit ? ` (${unit})` : ''}`, short: 'Avg', unit,
      source: 'entry', sourceKey: 'mark', aggregate: 'avg', higherIsBetter: bestAgg === 'max' },
    ...PLACEMENT_METRICS,
  ],
});

// Best and average squat / bench / deadlift, from the optional lift inputs. Stat keys match POWERLIFTING_LIFTS.
const LIFT_SHORT: Record<LiftKey, string> = { squat: 'SQ', bench: 'BP', deadlift: 'DL' };
const liftMetric = (l: (typeof POWERLIFTING_LIFTS)[number], best: boolean): StatMetric => ({
  key: `${best ? 'best' : 'average'}_${l.key}`, label: `${best ? 'Best' : 'Average'} ${l.label.toLowerCase()} (kg)`,
  short: `${best ? '' : 'Avg '}${LIFT_SHORT[l.key]}`, unit: 'kg', source: 'entry', sourceKey: l.key,
  aggregate: best ? 'max' : 'avg', headline: best, higherIsBetter: true,
});
const LIFT_METRICS: StatMetric[] = [
  ...POWERLIFTING_LIFTS.map((l) => liftMetric(l, true)),
  ...POWERLIFTING_LIFTS.map((l) => liftMetric(l, false)),
];
const powerlifting = measured('powerlifting', 'max', 'lift', 'kg');

export const MEASURED_STAT_SPECS: SportStatSpec[] = [
  measured('swimming', 'min', 'time', 'seconds'),
  { ...powerlifting, metrics: [...powerlifting.metrics.slice(0, 2), ...LIFT_METRICS, ...powerlifting.metrics.slice(2)] },
  // No personal-best/average mark - a sprint (seconds) and a throw (metres)
  // aren't comparable, so placement is the only career figure Athletics gets
  // until marks fold per discipline instead of per sport.
  { sport: 'athletics', family: 'measured', events: [], metrics: PLACEMENT_METRICS },
];

/** Every sport the stat registry knows, across every family. */
export const ALL_STAT_SPECS: SportStatSpec[] = [...RACQUET_STAT_SPECS, ...TEAM_STAT_SPECS, ...MEASURED_STAT_SPECS];

const BY_SPORT = new Map(ALL_STAT_SPECS.map((s) => [s.sport, s]));

export function statSpecFor(sport?: string | null): SportStatSpec | undefined {
  if (!sport) return undefined;
  return BY_SPORT.get(sport.trim().toLowerCase());
}

export function metricsFor(sport?: string | null): StatMetric[] {
  return statSpecFor(sport)?.metrics ?? [];
}

// Team sports copy a side's result onto the whole sheet; rubber sports onto only the one or two who played it.
const SQUAD_SIDE_FAMILIES: ReadonlySet<StatFamily> = new Set(['net', 'invasion', 'raid', 'cricket']);

/** Can this stat rank players? Not a team score copied onto every player (throwball points won), which would tie the squad. */
export function isIndividualMetric(sport: string | null | undefined, m: StatMetric): boolean {
  const family = statSpecFor(sport)?.family;
  return !m.side || !family || !SQUAD_SIDE_FAMILIES.has(family);
}
/** Team sport whose lines come from a team sheet; a side with no sheet gets the whole squad as a fallback. */
export function isSquadSport(sport: string | null | undefined): boolean {
  const family = statSpecFor(sport)?.family;
  // Cricket has no stat spec (scored apart) but uses the same team sheet.
  return (!!family && SQUAD_SIDE_FAMILIES.has(family)) || isCricketSport(sport);
}
/** Was the player credited with an action of their own (a goal, a raid point, a card)? Proof they took part even with no team sheet. */
export function hasOwnAction(sport: string | null | undefined, stats: unknown): boolean {
  const bag = (stats ?? {}) as Record<string, unknown>;
  return metricsFor(sport).some((m) => m.source === 'event' && !m.side && Number(bag[m.sourceKey ?? m.key]) > 0);
}
/** Did this line prove the player took part? A squad line with no team sheet only does through an own action. */
export function provenPlayed(sport: string | null | undefined, l: { sheeted: boolean; stats: unknown }): boolean {
  return l.sheeted || !isSquadSport(sport) || hasOwnAction(sport, l.stats);
}

// Rubber sports credit each rubber to the one or two who played it. With no lineup, the team's
// result is copied onto the whole squad: those lines are nobody's own, so they rank no one.
export const RUBBER_FAMILIES: ReadonlySet<StatFamily> = new Set(['racquet', 'board']);
/** Most people on one side of a rubber or racquet match (doubles). */
export const MAX_RUBBER_SIDE = 2;

/**
 * Lines whose result is the player's own: one or two people on that side of the match (or rubber),
 * outside team sports. A team's win shared by a whole sheet is not one player's result.
 */
export function ownResults<L extends { fixture_id: string; team_id: string | null; rubber_key: string | null }>(sport: string | null | undefined, lines: readonly L[]): Set<L> {
  if (isSquadSport(sport)) return new Set();
  const unit = (l: L) => `${l.fixture_id}|${l.team_id ?? ''}|${l.rubber_key ?? ''}`;
  const n = new Map<string, number>();
  for (const l of lines) n.set(unit(l), (n.get(unit(l)) ?? 0) + 1);
  return new Set(lines.filter((l) => (n.get(unit(l)) ?? 0) <= MAX_RUBBER_SIDE));
}

/**
 * The stat lines a tie with no lineup copied onto a squad: a match where some side has more than
 * two lines with no rubber is a team tie, so every rubberless line in it (both sides) is a copy.
 */
export function squadCopies<L extends { fixture_id: string; team_id: string | null; rubber_key: string | null }>(sport: string | null | undefined, lines: readonly L[]): Set<L> {
  const family = statSpecFor(sport)?.family;
  if (!family || !RUBBER_FAMILIES.has(family)) return new Set();
  const side = (l: L) => `${l.fixture_id}|${l.team_id ?? ''}`;
  const n = new Map<string, number>();
  for (const l of lines) if (!l.rubber_key) n.set(side(l), (n.get(side(l)) ?? 0) + 1);
  const ties = new Set(lines.filter((l) => !l.rubber_key && (n.get(side(l)) ?? 0) > MAX_RUBBER_SIDE).map((l) => l.fixture_id));
  return new Set(lines.filter((l) => !l.rubber_key && ties.has(l.fixture_id)));
}

export function headlineMetricsFor(sport?: string | null): StatMetric[] {
  return metricsFor(sport).filter((m) => m.headline);
}

// ============================================================================
// Deriving a racquet match's stats from the rally log
// ============================================================================

export type StatBag = Record<string, number>;

export interface DerivedStatLine {
  side: Side;
  /** Player id, when a pairing was supplied. Null for an unattributed side. */
  userId: string | null;
  partnerUserId: string | null;
  stats: StatBag;
}

export interface DerivedMatchStats {
  /** Side-level totals. Always produced, pairing or not. */
  sides: Record<Side, StatBag>;
  /** Per-player lines, when a pairing was supplied. */
  players: DerivedStatLine[];
}

const bump = (bag: StatBag, key: string, by = 1) => { bag[key] = (bag[key] ?? 0) + by; };

interface DeriveOpts {
  pairing?: Pairing;
  nomination?: ServeNomination;
  firstServer?: Side;
  /** Was the point order real? Defaults to reading the tap times (isLiveScored); pass it when the log has lost them. */
  orderTrusted?: boolean;
}

/** Points scored live come at least this far apart (median); a score keyed in after the match comes about 1s apart. */
export const LIVE_TAP_MEDIAN_GAP_MS = 5_000;
/** Fewer timed taps than this prove nothing about how a match was scored. */
export const LIVE_MIN_TIMED_TAPS = 10;

/** Was this log tapped point by point as the match was played, rather than keyed in afterwards? */
export function isLiveScored(log: RallyLog): boolean {
  const at = log.filter((e) => e.t === 'point').map((e) => Date.parse((e as { at?: string }).at ?? '')).filter((x) => !Number.isNaN(x));
  if (at.length < LIVE_MIN_TIMED_TAPS) return false;
  const gaps = at.slice(1).map((x, i) => x - at[i]).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)] >= LIVE_TAP_MEDIAN_GAP_MS;
}

/**
 * Racquet figures that hold however the points inside a game were ordered. The kernel fills one game at a
 * time, so game-level facts are real either way; streaks, deuce, pressure points and anything about the
 * server need the real point order and are dropped when it isn't proven.
 */
export const ORDER_FREE_RACQUET_KEYS: ReadonlySet<string> = new Set([
  'matches', 'wins', 'losses', 'draws', 'retirements', 'walkovers_received',
  'points_won', 'points_lost', 'games_won', 'games_lost', 'sets_won', 'sets_lost',
  'deciders_won', 'deciders_lost', 'tiebreaks_won', 'tiebreaks_lost',
  'whitewashes', 'bagels', 'pickles', 'comeback_wins', 'won_from_set_down',
]);
const orderFree = (bag: StatBag): StatBag => Object.fromEntries(Object.entries(bag).filter(([k]) => ORDER_FREE_RACQUET_KEYS.has(k)));

/**
 * Fold a rally log into per-side and per-player statistics.
 *
 * Deliberately re-folds through the kernel rather than reading the trace: to credit a
 * service point to the right PERSON in doubles we need the serve resolver, and that
 * needs the state as it was BEFORE each rally. One pass, full fidelity.
 */
export function deriveRacquetStats(
  played: ScoringFormat,
  log: RallyLog,
  opts: DeriveOpts = {},
): DerivedMatchStats {
  // Folded exactly as the console scored it: singles has one server per turn.
  const format = formatForPairing(played, opts.pairing);
  const first = opts.firstServer ?? 'A';
  const sides: Record<Side, StatBag> = { A: {}, B: {} };
  // Per-person service tallies. Rally outcomes belong to the SIDE (a doubles point is
  // won by the pair), but who served is a fact about one person.
  const perPerson = new Map<string, StatBag>();
  const personBag = (id: string): StatBag => {
    let b = perPerson.get(id);
    if (!b) { b = {}; perPerson.set(id, b); }
    return b;
  };

  let state: KernelState = initKernel(format, first);
  let streak: Record<Side, number> = { A: 0, B: 0 };
  let firstUnitWinner: Side | null = null;
  /** Tennis: who took the first set, for "won from a set down". */
  let firstSetWinner: Side | null = null;
  let personalReturns = false;
  let expediteSeen = false;
  // Biggest deficit each side has faced in the game under way (for comeback games).
  let deficit: Record<Side, number> = { A: 0, B: 0 };
  const pickleball = (format.sport ?? '').toLowerCase() === 'pickleball';
  // Serves were recorded (a fault or an ace tapped) - only then are first/second-serve figures honest.
  const serveDetail = log.some((e) => e.t === 'fault' || (e.t === 'point' && e.kind === 'ace'));
  // The service turn under way (side-out scoring), to count each turn once.
  let turn: { side: Side | null; games: number } = { side: null, games: 0 };

  for (const ev of log) {
    const before = state;
    const lv = effectiveLevel(format, before, before.pointLevel);
    const spec = serveSpecFor(format, lv);
    const wasDeuce = atAdvantage(lv, before.score[before.pointLevel]);
    const wasDecider = isDecider(format, before, before.pointLevel);
    const isTiebreak = lv.key === 'tiebreak';
    const serverSide = spec.movement === 'none' ? null : before.serve.side;
    const resolved = opts.pairing ? resolveServer(format, before, opts.pairing, opts.nomination) : null;
    const server = resolved?.server ?? null;
    // Who had to return the serve - only where the sport's rules name them.
    const receiver = RECEIVER_RESOLVERS.has(spec.resolver) ? resolved?.receiver ?? null : null;
    if (receiver) personalReturns = true;

    // Break point: the RECEIVER is one point from taking a game the server is serving.
    // Only meaningful where the serve is locked to a unit, i.e. tennis.
    const bpSide = breakPointSide(format, before, lv, spec);

    // Game / match point, from the kernel itself: would winning this rally settle it?
    const onPoint = ev.t === 'point' && !before.ended ? pressureBefore(format, before) : null;

    const r = step(format, before, ev);
    state = r.state;
    const eff = r.effect;
    const underExpedite = before.expedite;
    if (state.expedite) expediteSeen = true;

    if (ev.t === 'let') { bump(sides.A, 'lets'); bump(sides.B, 'lets'); continue; }

    // A fault that the kernel turned into a point is a double fault: counted, then scored
    // below like any rally the receiver won. A first-serve fault is only counted.
    const doubleFault = ev.t === 'fault' && !!eff.scored;
    if (ev.t === 'fault' && serverSide) {
      bump(sides[serverSide], 'faults');
      if (server) bump(personBag(server), 'faults');
      if (!doubleFault) continue;
      bump(sides[serverSide], 'double_faults');
      if (server) bump(personBag(server), 'double_faults');
    }
    if (ev.t === 'point' && ev.kind === 'ace' && serverSide) {
      bump(sides[serverSide], 'aces');
      if (server) bump(personBag(server), 'aces');
    }

    // First and second serve. Only where the scorer recorded serves (faults or aces) -
    // a match tapped as plain rallies would otherwise read as "100% first serves in".
    if (serveDetail && serverSide && (ev.t === 'point' || doubleFault) && (ev.t !== 'point' || (ev.pts ?? 1) > 0)) {
      const won = ev.t === 'point' && ev.side === serverSide;
      const bags = server ? [sides[serverSide], personBag(server)] : [sides[serverSide]];
      for (const b of bags) {
        bump(b, 'serve_points_tracked');
        if (!before.serve.faults && !doubleFault) {
          bump(b, 'first_serves_in');
          if (won) bump(b, 'first_serve_points_won');
        } else {
          bump(b, 'second_serve_points_played');
          if (won) bump(b, 'second_serve_points_won');
        }
      }
    }

    if (ev.t === 'end') {
      // Only the side that retired - the winner is the other one.
      if (ev.reason === 'retired' && ev.winner) bump(sides[ev.winner === 'A' ? 'B' : 'A'], 'retirements');
      if (ev.reason === 'walkover' && ev.winner) bump(sides[ev.winner], 'walkovers_received');
      continue;
    }

    if (eff.scored) {
      const w = eff.scored;
      const l: Side = w === 'A' ? 'B' : 'A';
      bump(sides[w], 'points_won');
      bump(sides[l], 'points_lost');

      if (wasDeuce) {
        bump(sides.A, 'deuce_points_played');
        bump(sides.B, 'deuce_points_played');
        bump(sides[w], 'deuce_points_won');
      }

      // Deficits in the game under way, read after the point lands.
      const sc = state.score[state.pointLevel];
      if (!eff.unitsWon.length) {
        deficit = { A: Math.max(deficit.A, sc[1] - sc[0]), B: Math.max(deficit.B, sc[0] - sc[1]) };
      }

      if (underExpedite) {
        bump(sides.A, 'expedite_points_played');
        bump(sides.B, 'expedite_points_played');
        bump(sides[w], 'expedite_points_won');
      }
      // The receiver survived 13 returns: their point, and a loss on the server's serve.
      if (ev.t === 'point' && ev.kind === 'expedite_returns') {
        bump(sides[w], 'expedite_return_wins');
        if (serverSide && serverSide !== w) {
          bump(sides[serverSide], 'expedite_return_losses');
          if (server) bump(personBag(server), 'expedite_return_losses');
        }
      }

      if (bpSide) {
        bump(sides[bpSide], 'break_points_played');
        if (serverSide) bump(sides[serverSide], 'break_points_faced');
        if (w === bpSide) bump(sides[bpSide], 'break_points_won');
        else if (serverSide) bump(sides[serverSide], 'break_points_saved');
      }

      streak[w] += 1;
      streak[l] = 0;
      if (streak[w] > (sides[w].longest_streak ?? 0)) sides[w].longest_streak = streak[w];
    }

    // Service / return split, per RALLY: under side-out scoring a receiver's rally win
    // scores nothing but wins the serve back, so scored points alone read 100% / 0%.
    const rallyWinner: Side | null = ev.t === 'point' ? ((ev.pts ?? 1) > 0 ? ev.side : null) : eff.scored;
    if (rallyWinner && serverSide) {
      const rec: Side = serverSide === 'A' ? 'B' : 'A';
      bump(sides[serverSide], 'service_points_played');
      bump(sides[rec], 'return_points_played');
      if (rallyWinner === serverSide) bump(sides[serverSide], 'service_points_won');
      else bump(sides[rec], 'return_points_won');
      if (server) {
        bump(personBag(server), 'service_points_played');
        if (rallyWinner === serverSide) bump(personBag(server), 'service_points_won');
      }
      if (receiver) {
        bump(personBag(receiver), 'return_points_played');
        if (rallyWinner !== serverSide) bump(personBag(receiver), 'return_points_won');
      }
    }

    // Side-out scoring only (only the server scores): service turns, the points scored
    // in them, and side-outs - winning the serve back. Team figures, like the score.
    if (rallyWinner && serverSide && spec.pointScoring === 'serverOnly') {
      const games = before.finished.filter((u) => u.level === 0).length;
      if (turn.side !== serverSide || turn.games !== games) {
        bump(sides[serverSide], 'service_turns');
        bump(sides[serverSide === 'A' ? 'B' : 'A'], 'service_turns_faced');
        turn = { side: serverSide, games };
      }
      if (eff.scored === serverSide) bump(sides[serverSide], 'service_turn_points');
      if (state.serve.side !== serverSide && !eff.unitsWon.length) bump(sides[state.serve.side], 'side_outs_won');
    }

    // Game and match points: counted on every rally they were on, scored or not (a
    // side-out under server-only scoring is a saved game point too).
    if (onPoint) {
      const settled = eff.unitsWon.length > 0;
      for (const s of ['A', 'B'] as Side[]) {
        const o: Side = s === 'A' ? 'B' : 'A';
        const kind = onPoint[s];
        if (!kind) continue;
        const converted = settled && eff.unitsWon[0].winner === s;
        bump(sides[s], 'game_points_played');
        bump(sides[o], 'game_points_faced');
        if (converted) bump(sides[s], 'game_points_won'); else bump(sides[o], 'game_points_saved');
        if (kind === 'match') {
          bump(sides[s], 'match_points_played');
          bump(sides[o], 'match_points_faced');
          if (converted && state.ended) bump(sides[s], 'match_points_won'); else bump(sides[o], 'match_points_saved');
        }
      }
    }

    // A DECIDER IS THE DECIDING UNIT OF THE MATCH, whatever that unit is called.
    //
    // In a two-level sport (table tennis, badminton, pickleball, squash) that is the
    // fifth game at two-all. In tennis it is the deciding SET at one set all - not,
    // as this used to count, any game played at five-all inside an ordinary set,
    // which put a "Deciders won" figure on a tennis profile that meant something
    // else entirely from the same column on every other racquet profile.
    const deciderLevel = format.levels.length - 2;
    for (const u of eff.unitsWon) {
      const w = u.winner;
      const l: Side = w === 'A' ? 'B' : 'A';
      const decidedTheMatch = u.level === deciderLevel && isDecider(format, before, u.level);
      if (decidedTheMatch) { bump(sides[w], 'deciders_won'); bump(sides[l], 'deciders_lost'); }
      if (u.level === 0) {
        if (isTiebreak) { bump(sides[w], 'tiebreaks_won'); bump(sides[l], 'tiebreaks_lost'); }
        // Tennis service games: one server for the whole game (not a tie-break). The server
        // holds by winning it; the receiver breaks. Awarded games were not played out.
        if (spec.movement === 'perUnit' && !isTiebreak && serverSide && !u.awarded) {
          const rec: Side = serverSide === 'A' ? 'B' : 'A';
          const held = w === serverSide;
          // A love hold: the receiver did not win a point of it.
          const loveHold = held && u.score[rec === 'A' ? 0 : 1] === 0;
          for (const b of server ? [sides[serverSide], personBag(server)] : [sides[serverSide]]) {
            bump(b, 'service_games_played');
            if (held) bump(b, 'service_games_won');
            if (loveHold) bump(b, 'love_holds');
          }
          bump(sides[rec], 'return_games_played');
          if (!held) bump(sides[rec], 'return_games_won');
        }
        bump(sides[w], 'games_won');
        bump(sides[l], 'games_lost');
        if (firstUnitWinner === null) firstUnitWinner = w;
        streak = { A: 0, B: 0 };
        if (deficit[w] >= COMEBACK_GAME_DEFICIT) bump(sides[w], 'comeback_games');
        deficit = { A: 0, B: 0 };
        // Pickleball's "pickle": a played game won with the opponents on 0.
        if (pickleball && !u.awarded && u.score[l === 'A' ? 0 : 1] === 0) bump(sides[w], 'pickles');
      } else if (format.levels[u.level]?.key === 'set') {
        bump(sides[w], 'sets_won');
        bump(sides[l], 'sets_lost');
        // A bagel: a set won with the opponent on no games. Not a match tie-break played
        // as the deciding set - its score is points (10-0), not games.
        if (!u.awarded && before.pointLevel === 0 && u.score[l === 'A' ? 0 : 1] === 0) bump(sides[w], 'bagels');
        if (firstSetWinner === null) firstSetWinner = w;
      }
    }
    void wasDecider;
  }

  // Match-level outcome.
  bump(sides.A, 'matches');
  bump(sides.B, 'matches');
  if (expediteSeen) {
    bump(sides.A, 'expedite_matches');
    bump(sides.B, 'expedite_matches');
    if (state.winner) bump(sides[state.winner], 'expedite_wins');
  }
  if (state.outcome === 'draw') { bump(sides.A, 'draws'); bump(sides.B, 'draws'); }
  else if (state.winner) {
    const w = state.winner;
    const l: Side = w === 'A' ? 'B' : 'A';
    bump(sides[w], 'wins');
    bump(sides[l], 'losses');
    // Won after dropping the opening game.
    if (firstUnitWinner && firstUnitWinner !== w) bump(sides[w], 'comeback_wins');
    // Tennis's real comeback: lost the first set, won the match.
    if (firstSetWinner && firstSetWinner !== w) bump(sides[w], 'won_from_set_down');
    // Without dropping a unit. With sets (tennis) that is a SET - winning 6-0 6-0 is not
    // the bar; 6-4 6-4 is a straight-sets win. Elsewhere it is a game (3-0 in games).
    const withSets = format.levels.some((lv, i) => i > 0 && i < format.levels.length - 1 && lv.key === 'set');
    // A one-set match (pro set, single set) has no "straight sets": every win would count.
    const setsToWin = format.levels[format.levels.length - 1]?.target ?? 1;
    if (withSets
      ? setsToWin > 1 && (sides[w].sets_lost ?? 0) === 0
      : firstUnitWinner === w && (sides[w].games_lost ?? 0) === 0) {
      bump(sides[w], 'whitewashes');
    }
  }

  // In doubles a player who never served (or never received) has 0 of their own,
  // not their pair's figure - which is what the side-level fallback would give them.
  for (const side of ['A', 'B'] as Side[]) {
    const people = opts.pairing?.[side] ?? [];
    if (people.length < 2) continue;
    // The pair's totals ride on the side bag, so each partner gets them unchanged.
    sides[side].pair_service_points_played = sides[side].service_points_played ?? 0;
    sides[side].pair_service_points_won = sides[side].service_points_won ?? 0;
    sides[side].pair_return_points_played = sides[side].return_points_played ?? 0;
    sides[side].pair_return_points_won = sides[side].return_points_won ?? 0;
    for (const id of people) {
      const b = personBag(id);
      b.service_points_played ??= 0;
      b.service_points_won ??= 0;
      // Server-personal tallies start at 0 per partner, so a career gets only its own aces
      // and faults - not the pair's, which would land in both careers.
      for (const k of PERSONAL_SERVE_KEYS) if (sides[side][k] !== undefined) b[k] ??= 0;
      if (personalReturns) { b.return_points_played ??= 0; b.return_points_won ??= 0; }
      if (expediteSeen) b.expedite_return_losses ??= 0;
    }
  }

  const players = attribute(sides, perPerson, opts.pairing);
  if (opts.orderTrusted ?? isLiveScored(log)) return { sides, players };
  return { sides: { A: orderFree(sides.A), B: orderFree(sides.B) }, players: players.map((p) => ({ ...p, stats: orderFree(p.stats) })) };
}

/** Tallies kept per SERVER in doubles (each is also bumped on the person who served). */
const PERSONAL_SERVE_KEYS = [
  'service_games_played', 'service_games_won', 'love_holds',
  'aces', 'faults', 'double_faults',
  'serve_points_tracked', 'first_serves_in', 'first_serve_points_won',
  'second_serve_points_played', 'second_serve_points_won',
] as const;

/** A game won after trailing by this many points in it counts as won from behind. */
export const COMEBACK_GAME_DEFICIT = 3;

/** For each side: would winning the next rally take the game ('game') or the match ('match')? */
function pressureBefore(format: ScoringFormat, before: KernelState): Record<Side, 'game' | 'match' | null> {
  const out: Record<Side, 'game' | 'match' | null> = { A: null, B: null };
  for (const s of ['A', 'B'] as Side[]) {
    const r = step(format, before, { t: 'point', side: s });
    if (!r.effect.unitsWon.length || r.effect.unitsWon[0].winner !== s) continue;
    out[s] = r.state.ended && r.state.winner === s ? 'match' : 'game';
  }
  return out;
}

/**
 * Serve resolvers that name the RECEIVER from the rules: the diagonal court, the fixed
 * TT rotation, and receivers holding a side (tennis for a set, squash for a game).
 */
const RECEIVER_RESOLVERS: ReadonlySet<string> = new Set(['bwfSingleServer', 'pickleballTwoServer', 'ttPairCycle', 'tennisGameLocked', 'squashHandOut']);

/**
 * A doubles point is won by the PAIR, so both partners receive the side's rally
 * stats; only the service tallies are person-specific. `partnerUserId` makes "your
 * record with each partner" a group-by rather than another table.
 */
function attribute(
  sides: Record<Side, StatBag>,
  perPerson: Map<string, StatBag>,
  pairing?: Pairing,
): DerivedStatLine[] {
  if (!pairing) return [];
  const out: DerivedStatLine[] = [];
  for (const side of ['A', 'B'] as Side[]) {
    const people = pairing[side] ?? [];
    for (const [i, id] of people.entries()) {
      if (!id) continue;
      const own = perPerson.get(id) ?? {};
      const stats: StatBag = { ...sides[side] };
      // Person-level tallies REPLACE the side figure where one exists - the side's
      // service count is the pair's, this person's is theirs.
      for (const [k, v] of Object.entries(own)) stats[k] = v;
      out.push({
        side,
        userId: id,
        partnerUserId: people.length > 1 ? (people[(i + 1) % people.length] ?? null) : null,
        stats,
      });
    }
  }
  return out;
}

/**
 * Which side, if any, is on a break point. Requires a serve locked to the unit
 * (tennis), because "breaking" is meaningless when the serve changes mid-game.
 */
function breakPointSide(
  format: ScoringFormat,
  state: KernelState,
  lv: ReturnType<typeof effectiveLevel>,
  spec: ReturnType<typeof serveSpecFor>,
): Side | null {
  if (spec.movement !== 'perUnit') return null;
  const srv = state.serve.side;
  const rec: Side = srv === 'A' ? 'B' : 'A';
  const score = state.score[state.pointLevel];
  const recScore = rec === 'A' ? score[0] : score[1];
  const srvScore = srv === 'A' ? score[0] : score[1];
  // The receiver wins the game with this point: at or past target, and one clear ahead.
  const wouldWin = recScore + 1 >= lv.target && (recScore + 1) - srvScore >= lv.winBy;
  return wouldWin ? rec : null;
}

// ---- career fold -----------------------------------------------------------

/**
 * Fold per-match stat lines into a career total. RECOMPUTE, NEVER INCREMENT - the
 * same discipline career-stats.service.ts already applies: a delta applied twice, or
 * applied to a result later corrected, is wrong permanently and silently.
 */
export function foldCareerStats(spec: SportStatSpec, lines: StatBag[]): StatBag {
  const out: StatBag = {};
  for (const m of spec.metrics) {
    if (m.source === 'derived' && m.aggregate === 'rate') continue; // computed last
    const vals = lines.map((l) => l[m.sourceKey ?? m.key]).filter((v): v is number => typeof v === 'number');
    if (!vals.length) continue;
    switch (m.aggregate) {
      case 'max': out[m.key] = Math.max(...vals); break;
      case 'min': out[m.key] = Math.min(...vals); break;
      case 'avg': out[m.key] = vals.reduce((a, b) => a + b, 0) / vals.length; break;
      case 'sum':
      default: out[m.key] = vals.reduce((a, b) => a + b, 0); break;
    }
  }
  // Rates and differences are computed from the folded totals, never averaged from
  // per-match rates - averaging percentages across matches is simply wrong.
  for (const m of spec.metrics) {
    if (m.aggregate === 'rate' && m.rateOf) {
      const [n, d] = m.rateOf;
      const den = out[d] ?? 0;
      if (den > 0) out[m.key] = Math.round(((out[n] ?? 0) / den) * 1000) / 10;
    } else if (m.source === 'derived' && m.formula) {
      const [x, y] = m.formula.of;
      // Nothing to derive from means nothing to show. Computing 0 - 0 put a
      // "Point difference: 0" on the profile of somebody who has never played.
      if (out[x] === undefined && out[y] === undefined) continue;
      const a = out[x] ?? 0;
      const b = out[y] ?? 0;
      if (m.formula.op === 'diff') out[m.key] = a - b;
      else if (m.formula.op === 'sum') out[m.key] = a + b;
      else if (m.formula.op === 'ratio' && b > 0) out[m.key] = Math.round((a / b) * 1000) / 10;
      else if (m.formula.op === 'per' && b > 0) out[m.key] = Math.round((a / b) * 10) / 10;
      else if (m.formula.op === 'share' && a + b > 0) out[m.key] = Math.round((a / (a + b)) * 1000) / 10;
    }
  }
  return out;
}
