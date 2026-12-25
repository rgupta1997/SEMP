import type { Prisma } from '../../infra/prisma.js';
import { bestMetricsFor } from '../standings/event-sport-stats.service.js';

// What an award winner did in that match, from its locked scorecard only. No line, no figures.

/** Most figures shown under one award. */
export const AWARD_STATS_SHOWN = 3;

export interface AwardStat { value: string; label: string }

interface Line { id: string; fixture_id: string; user_id: string; team_id: string | null; stats: unknown; sport: string | null }
type Bag = Record<string, number>;

const keyOf = (fixtureId: string, userId: string) => `${fixtureId}|${userId}`;
// Shorter wording for the small stat strip on an award card.
export const AWARD_STAT_WORDING: Record<string, string> = {
  'three-pointer': '3-pointer', 'two-pointer': '2-pointer', 'penalty corner goal': 'PC goal',
  'points scored': 'points', 'point scored': 'point', 'defenders put out': 'outs', 'defender put out': 'out',
  'successful raids': 'raids won', 'successful raid': 'raid won', 'tackle point': 'tackle pt', 'throw point': 'throw pt', 'super tackle': 'super tkl',
};

// "1 goals" reads wrong: singular words for a single one ("1 defender put out", "1 penalty scored").
const unit = (label: string, n: number) => {
  const l = label.toLowerCase();
  if (n !== 1) return l;
  return l.split(' ').map((w) => (w.endsWith('ies') ? `${w.slice(0, -3)}y` : /[^su]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');
};
const reword = (l: string) => Object.entries(AWARD_STAT_WORDING).reduce((t, [from, to]) => t.replace(from, to), l);
const bagOf = (stats: unknown): Bag => {
  const out: Bag = {};
  for (const [k, v] of Object.entries((stats ?? {}) as Record<string, unknown>)) if (typeof v === 'number') out[k] = v;
  return out;
};

/** Keys equal on every line of a side in this match: the team's figure copied to all, not anyone's own. */
function sideCopied(lines: Line[]): Set<string> {
  if (lines.length < 2) return new Set();
  const bags = lines.map((l) => bagOf(l.stats));
  const keys = new Set(bags.flatMap((b) => Object.keys(b)));
  return new Set([...keys].filter((k) => (bags[0][k] ?? 0) > 0 && bags.every((b) => (b[k] ?? 0) === (bags[0][k] ?? 0))));
}

export async function awardPerformances(db: Prisma, picks: Array<{ fixture_id: string; user_id: string }>): Promise<Map<string, AwardStat[]>> {
  const out = new Map<string, AwardStat[]>();
  if (!picks.length) return out;
  const fixtureIds = [...new Set(picks.map((p) => p.fixture_id))];
  const lines = await db.$queryRaw<Line[]>`
    select p.id::text as id, p.fixture_id::text as fixture_id, p.user_id::text as user_id, p.team_id::text as team_id, p.stats, s.name as sport
    from player_match_stats p
    join fixtures f on f.id = p.fixture_id and f.locked_at is not null
    left join tournament_disciplines td on td.id = f.tournament_discipline_id
    left join tournament_sports ts on ts.id = td.tournament_sport_id
    left join sports s on s.id = coalesce(p.sport_id, ts.sport_id)
    where p.superseded_at is null and p.fixture_id = any(${fixtureIds}::uuid[])`;
  if (!lines.length) return out;

  const wanted = new Set(picks.map((p) => keyOf(p.fixture_id, p.user_id)));
  const mine = lines.filter((l) => wanted.has(keyOf(l.fixture_id, l.user_id)));
  const mineIds = mine.map((l) => l.id);
  const [bat, bowl] = mineIds.length ? await Promise.all([
    db.$queryRaw<Array<{ line_id: string; runs: number; balls: number }>>`
      select line_id::text, sum(runs)::int as runs, sum(balls_faced)::int as balls
      from cricket_batting_lines where line_id = any(${mineIds}::uuid[]) group by line_id`,
    db.$queryRaw<Array<{ line_id: string; wickets: number; conceded: number }>>`
      select line_id::text, sum(wickets)::int as wickets, sum(runs_conceded)::int as conceded
      from cricket_bowling_lines where line_id = any(${mineIds}::uuid[]) group by line_id`,
  ]) : [[], []];

  const sideLines = new Map<string, Line[]>();
  for (const l of lines) if (l.team_id) {
    const k = `${l.fixture_id}|${l.team_id}`;
    sideLines.set(k, [...(sideLines.get(k) ?? []), l]);
  }

  // A player in two rubbers of a tie has two lines: their figures add up.
  const byPick = new Map<string, Line[]>();
  for (const l of mine) byPick.set(keyOf(l.fixture_id, l.user_id), [...(byPick.get(keyOf(l.fixture_id, l.user_id)) ?? []), l]);

  for (const [k, own] of byPick) {
    const items: AwardStat[] = [];
    const runs = own.reduce((n, l) => n + (bat.find((b) => b.line_id === l.id)?.runs ?? 0), 0);
    const balls = own.reduce((n, l) => n + (bat.find((b) => b.line_id === l.id)?.balls ?? 0), 0);
    const wkts = own.reduce((n, l) => n + (bowl.find((b) => b.line_id === l.id)?.wickets ?? 0), 0);
    const conceded = own.reduce((n, l) => n + (bowl.find((b) => b.line_id === l.id)?.conceded ?? 0), 0);
    // Cricket reads 45 (30): runs, balls faced.
    if (runs > 0) items.push({ value: balls ? `${runs} (${balls})` : String(runs), label: balls ? 'runs (balls)' : unit('runs', runs) });
    if (wkts > 0) items.push({ value: `${wkts}/${conceded}`, label: unit('wickets', wkts) });

    const sport = own[0].sport ?? '';
    const copied = own[0].team_id ? sideCopied(sideLines.get(`${own[0].fixture_id}|${own[0].team_id}`) ?? []) : new Set<string>();
    const bag: Bag = {};
    for (const l of own) for (const [sk, v] of Object.entries(bagOf(l.stats))) bag[sk] = (bag[sk] ?? 0) + v;
    for (const m of bestMetricsFor(sport)) {
      const src = m.sourceKey ?? m.key;
      const v = bag[src] ?? 0;
      if (v > 0 && !copied.has(src)) items.push({ value: String(v), label: reword(unit(m.label, v)) });
    }
    if (items.length) out.set(k, items.slice(0, AWARD_STATS_SHOWN));
  }
  return out;
}

export const awardPerformanceKey = keyOf;
