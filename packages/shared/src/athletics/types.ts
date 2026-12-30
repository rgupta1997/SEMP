// Athletics scoring engine: shared vocabulary. Pure data, no DB or UI.
// Every athletics event is configuration on one of four scoring types.

export const ATHLETICS_SCORING_TYPES = ['TIME_ASC', 'TIME_ASC_TEAM', 'DISTANCE_BEST', 'HEIGHT_PROGRESSION'] as const;
export type AthleticsScoringType = (typeof ATHLETICS_SCORING_TYPES)[number];

export const ATHLETICS_SCORING_TYPE_LABEL: Record<AthleticsScoringType, string> = {
  TIME_ASC: 'Timed race',
  TIME_ASC_TEAM: 'Relay',
  DISTANCE_BEST: 'Jumps and throws',
  HEIGHT_PROGRESSION: 'High jump and pole vault',
};

export const ATHLETICS_GROUPS = ['track', 'field'] as const;
export type AthleticsGroup = (typeof ATHLETICS_GROUPS)[number];

/** Why an entry has no place. NM = no valid mark (field events only). */
export const ATHLETICS_STATUSES = ['DNS', 'DNF', 'DQ', 'NM'] as const;
export type AthleticsStatus = (typeof ATHLETICS_STATUSES)[number];
export const ATHLETICS_STATUS_LABEL: Record<AthleticsStatus, string> = {
  DNS: 'Did not start', DNF: 'Did not finish', DQ: 'Disqualified', NM: 'No mark',
};

/** Hand timing shows tenths, fully automatic timing shows hundredths; both round up. */
export const ATHLETICS_TIMING = ['hand', 'fully_automatic'] as const;
export type AthleticsTiming = (typeof ATHLETICS_TIMING)[number];

/** Rounds a race can have, in running order. Field events use qualifying + final. */
export const ATHLETICS_ROUND_TYPES = ['qualifying', 'heat', 'semi', 'final'] as const;
export type AthleticsRoundType = (typeof ATHLETICS_ROUND_TYPES)[number];

/** draft: start lists editable; published: start lists out; completed: every heat locked. */
export const ATHLETICS_ROUND_STATUSES = ['draft', 'published', 'completed'] as const;
export type AthleticsRoundStatus = (typeof ATHLETICS_ROUND_STATUSES)[number];

export const ATHLETICS_ENTRY_STATUSES = ['entered', 'withdrawn'] as const;
export type AthleticsEntryStatus = (typeof ATHLETICS_ENTRY_STATUSES)[number];

/** Stored attempt outcomes: distance mark/foul/pass, height O/X/-. */
export const ATHLETICS_ATTEMPT_OUTCOMES = ['mark', 'foul', 'pass', 'O', 'X', '-'] as const;
export type AthleticsAttemptOutcome = (typeof ATHLETICS_ATTEMPT_OUTCOMES)[number];

/** How a heat's athletes go through: Q by place in their heat, q by time or mark across heats. */
export type QualifierMark = 'Q' | 'q';

/** One distance attempt: a mark, a foul (X) or a pass (-). */
export type DistanceAttempt = { outcome: 'mark'; cm: number } | { outcome: 'foul' } | { outcome: 'pass' };

/** One try at a bar height: O clear, X fail, - pass. */
export type HeightTry = 'O' | 'X' | '-';

export const ATHLETICS_DEFAULTS = {
  lanes: 8,
  /** Finalists in a field event, and how many get the extra attempts. */
  finalists: 8,
  /** Final size when a field event has a qualifying round. */
  finalistsAfterQualifying: 12,
  /** Field events: attempts for everyone, then the extra ones for the finalists. */
  attemptsBeforeCut: 3,
  attemptsTotal: 6,
  /** Typo guard on the organiser's attempts setting, not a rule. */
  attemptsMax: 12,
  triesPerHeight: 3,
  /** Consecutive failures, counted across heights, that end a vertical jump. */
  failuresToEliminate: 3,
  /** Wind above this (in tenths of m/s) is wind-assisted: +2.0 m/s. */
  windLimitTenths: 20,
  /** C < N <= heatsUpToTimes x C runs heats then a final; above that adds semis. */
  heatsUpToTimes: 4,
  /** Field: more than finalists + this many entries adds a qualifying round. */
  fieldQualifyingAbove: 4,
  timing: 'hand' as AthleticsTiming,
} as const;

/** Random source, injectable so draws are testable. Returns [0, 1). */
export type Rng = () => number;
