/** Statuses where a match is over and its winner stands. */
export const DECIDED_STATUSES: ReadonlySet<string> = new Set(['completed', 'walkover']);

/** Still to be played or in play: no winner yet, whatever the score says. */
export const UNFINISHED_STATUSES: ReadonlySet<string> = new Set(['scheduled', 'live', 'postponed']);

/**
 * The winner a result form saves. A score kept live ("Save (keep live)") is a running
 * score: the team ahead has not won yet.
 */
export function resultWinner(input: {
  status: string; home: number | null; away: number | null; draw: boolean;
  picked: string | null; homeTeamId: string | null; awayTeamId: string | null;
}): string | null {
  if (UNFINISHED_STATUSES.has(input.status) || input.draw) return null;
  if (input.picked) return input.picked;
  if (input.home == null || input.away == null || input.home === input.away) return null;
  return input.home > input.away ? input.homeTeamId : input.awayTeamId;
}
