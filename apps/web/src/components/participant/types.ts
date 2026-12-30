// Shapes returned by the /me/* participant dashboard endpoints.
import type { MyRace, Settlement } from '@semp/shared';

export interface CareerStatsData {
  total_events: number;
  total_matches: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface EventCardData {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  venue: string | null;
  team_count: number;
  match_count: number;
  win_count: number;
  /** Finished matches, and how they went. Optional so an older API still type-checks. */
  played_count?: number;
  draw_count?: number;
  loss_count?: number;
  sports: string[];
}

export type MatchResult = 'won' | 'lost' | 'draw' | 'pending';

export interface MatchSummary {
  id: string;
  round: string | null;
  status: string;
  scheduled_at: string | null;
  sport: string | null;
  discipline: string | null;
  championship: { id: string; name: string; slug: string } | null;
  my_team: { id: string; name: string; short_name?: string | null } | null;
  opponent: { id: string; name: string; short_name?: string | null; organization: string | null } | null;
  my_score: number | null;
  opp_score: number | null;
  /** Shoot-out kicks [mine, theirs] when a level match was settled on penalties. */
  pens?: [number, number] | null;
  /** Kho kho: settled on minimum chase or won by an innings. */
  settled?: Settlement | null;
  result: MatchResult;
  /** Shirt number worn in this match (its team sheet); null with no sheet. */
  my_jersey?: number | null;
  /** Athletics: the race this row is. */
  race?: MyRace | null;
}

export interface Achievement {
  id: string;
  award_name: string;
  date: string | null;
  championship: { id: string; name: string } | null;
  tournament: { id: string; name: string } | null;
  sport: string | null;
  discipline: string | null;
  opponent_team_name: string | null;
  my_team_name: string | null;
  round: string | null;
  result: MatchResult;
  fixture_id: string | null;
  /** Where it was given: a match, a sport in a tournament, a tournament, or the event. */
  level?: 'match' | 'tournament_sport' | 'tournament' | 'championship';
  /** Given to their team rather than to them by name. */
  team_award?: boolean;
}

// One occurrence inside a grouped award (shown in the dashboard hover + details page).
export interface AchievementInstance {
  id: string;
  championship: string | null;
  tournament: string | null;
  sport: string | null;
  discipline: string | null;
  opponent_team_name: string | null;
  date: string | null;
  fixture_id: string | null;
  /** Set for a team award: the team it was given to. */
  team?: string | null;
}

// Achievements collapsed by award name for the dashboard, so e.g. seven "Player of
// the Match" awards read as a single "7 · Player of the Match" entry, with each
// occurrence's championship / tournament / match revealed on hover.
export interface AchievementGroup {
  award_name: string;
  count: number;
  latest_date: string | null;
  instances: AchievementInstance[];
}

export interface DashboardData {
  stats: CareerStatsData;
  championships: EventCardData[];
  recent_matches: MatchSummary[];
  achievements: Achievement[];
}
