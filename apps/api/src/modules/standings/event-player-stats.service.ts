import {
  PLAYER_MATCH_METRICS, foldCareerStats, provenPlayed, headlineMetricsFor, scoreNounFor, statSpecFor,
  type PlayerStats, type PlayerStatsMatch, type PlayerStatsMetric, type PlayerStatsOpponent, type PlayerStatsSport,
} from '@semp/shared';
import type { Db } from '../../infra/prisma.js';
import { NotFoundError } from '../../shared/errors.js';
import { countable } from './event-sport-stats.service.js';
import { SIDE_SHEETED } from './event-stats.service.js';

// One player in depth for the Stats page: per sport, where they rank, their share of
// the side, a match-by-match table and record by opponent; then a match log. Locked results only.

const HIGHLIGHTS = 3;
// Win % repeats the record shown beside it.
const SKIP_RATES = new Set(['win_pct']);

interface Line { fixture_id: string; sport_id: string; user_id: string; team_id: string | null; outcome: string | null; stats: unknown; sheeted: boolean }
interface Fx { id: string; draw_id: string; round: string | null; scheduled_at: Date | null; locked_at: Date; home_team_id: string | null; away_team_id: string | null; winner_team_id: string | null; home_score: number | null; away_score: number | null }
type Bag = Record<string, number>;
type O = 'W' | 'D' | 'L';
const bagOf = (l: Line): Bag => ({ ...((l.stats ?? {}) as Bag), matches: 1, wins: l.outcome === 'won' ? 1 : 0 });
const r1 = (v: number) => Math.round(v * 10) / 10;
const dateOf = (f: Fx) => f.scheduled_at?.toISOString().slice(0, 10) ?? null;
// When it was played: its slot, else when it was locked. An unscheduled match is not the oldest.
const byDate = (a: Fx, b: Fx) => (a.scheduled_at ?? a.locked_at).getTime() - (b.scheduled_at ?? b.locked_at).getTime() || a.locked_at.getTime() - b.locked_at.getTime();

/** Keys whose value is the same on every line of a side in every match: the side's, not a person's. */
function sideCopiedKeys(lines: Line[]): Set<string> {
  const groups = new Map<string, Bag[]>();
  for (const l of lines) if (l.team_id) {
    const k = `${l.fixture_id}|${l.team_id}`;
    groups.set(k, [...(groups.get(k) ?? []), (l.stats ?? {}) as Bag]);
  }
  const keys = new Set<string>();
  for (const bags of groups.values()) for (const b of bags) for (const k of Object.keys(b)) keys.add(k);
  const multi = [...groups.values()].filter((g) => g.length > 1);
  return new Set([...keys].filter((k) => multi.length > 0
    && multi.every((g) => g.every((b) => (b[k] ?? 0) === (g[0][k] ?? 0)))
    && multi.some((g) => (g[0][k] ?? 0) > 0)));
}

/** Sum raw numeric stats across lines (rubbers in a tie add up). */
function sumBag(lines: Line[]): Bag {
  const bag: Bag = {};
  for (const l of lines) for (const [k, v] of Object.entries((l.stats ?? {}) as Bag)) if (typeof v === 'number') bag[k] = (bag[k] ?? 0) + v;
  return bag;
}

export async function readPlayerStats(db: Db, championshipId: string, userId: string): Promise<PlayerStats> {
  const draws = await db.$queryRaw<Array<{ id: string; name: string; sport_id: string; sport: string; icon: string | null; entry_type: string | null }>>`
    select td.id, coalesce(d.name, s.name) as name, ts.sport_id, s.name as sport, s.icon, coalesce(td.entry_type, d.entry_type) as entry_type
    from tournament_disciplines td
    join tournament_sports ts on ts.id = td.tournament_sport_id
    join tournaments t on t.id = ts.tournament_id
    join sports s on s.id = ts.sport_id
    left join disciplines d on d.id = td.discipline_id
    where t.championship_id = ${championshipId}::uuid`;
  const drawIds = draws.map((d) => d.id);
  const drawOf = new Map(draws.map((d) => [d.id, d]));

  const [user, teams, labels] = await Promise.all([
    db.users.findUnique({ where: { id: userId }, select: { name: true } }),
    // The player's own squads in this event.
    db.$queryRaw<Array<{ team_id: string; draw_id: string | null; sport_id: string; key: string }>>`
      select te.team_id, te.tournament_discipline_id as draw_id, tm.sport_id, coalesce(te.org_unit_id, te.organization_id)::text as key
      from team_entries te
      join team_members m on m.team_id = te.team_id and m.user_id = ${userId}::uuid and m.is_active
      join teams tm on tm.id = te.team_id
      where te.championship_id = ${championshipId}::uuid`,
    db.$queryRaw<Array<{ team_id: string; label: string }>>`
      select te.team_id, coalesce(tm.short_name, ou.code, ou.name, o.short_name, o.name, tm.name) as label
      from team_entries te join teams tm on tm.id = te.team_id join organizations o on o.id = te.organization_id
      left join org_units ou on ou.id = te.org_unit_id
      where te.championship_id = ${championshipId}::uuid`,
  ]);
  if (!user || !teams.length) throw new NotFoundError('Player');
  const label = new Map(labels.map((l) => [l.team_id, l.label]));
  // A squad entered in a sport with no draw in this event (none set up yet) has nothing to report.
  const sportIds = [...new Set(teams.map((t) => t.sport_id))].filter((id) => draws.some((d) => d.sport_id === id));
  const myTeams = new Set(teams.map((t) => t.team_id));
  const teamIds = [...myTeams];

  const [lines, teamFixtures, awards] = await Promise.all([
    // Everyone's lines in the player's sports, to rank them and total the side.
    db.$queryRaw<Line[]>`
      select p.fixture_id, p.sport_id, p.user_id, p.team_id, p.outcome, p.stats, ${SIDE_SHEETED} as sheeted
      from player_match_stats p
      join fixtures f on f.id = p.fixture_id and f.locked_at is not null
      where f.tournament_discipline_id = any(${drawIds}::uuid[]) and p.sport_id = any(${sportIds}::uuid[])
        and p.superseded_at is null and p.played`,
    // Every locked match of the player's sides; the player's own are the ones with a line.
    db.$queryRaw<Fx[]>`
      select f.id, f.tournament_discipline_id as draw_id, f.round, f.scheduled_at, f.locked_at, f.home_team_id, f.away_team_id, f.winner_team_id, f.home_score, f.away_score
      from fixtures f
      where f.tournament_discipline_id = any(${drawIds}::uuid[]) and f.locked_at is not null
        and (f.home_team_id = any(${teamIds}::uuid[]) or f.away_team_id = any(${teamIds}::uuid[]))`,
    db.$queryRaw<Array<{ fixture_id: string; award: string }>>`
      select a.fixture_id, a.award_name as award
      from fixture_awards a join fixtures f on f.id = a.fixture_id and f.locked_at is not null
      where a.recipient_user_id = ${userId}::uuid and f.tournament_discipline_id = any(${drawIds}::uuid[])`,
  ]);
  const mine = lines.filter((l) => l.user_id === userId);
  const myFixtureIds = new Set(mine.map((l) => l.fixture_id));
  const fixtures = teamFixtures.filter((f) => myFixtureIds.has(f.id)).sort(byDate);
  const awardsBy = new Map<string, string[]>();
  for (const a of awards) awardsBy.set(a.fixture_id, [...(awardsBy.get(a.fixture_id) ?? []), a.award]);

  // The player's side in a match, and the match from that side.
  const sideOf = (f: Fx) => (f.home_team_id && myTeams.has(f.home_team_id) ? f.home_team_id : f.away_team_id);
  const view = (f: Fx) => {
    const teamId = sideOf(f);
    const home = teamId === f.home_team_id;
    const opp = home ? f.away_team_id : f.home_team_id;
    const outcome: O = !f.winner_team_id ? 'D' : f.winner_team_id === teamId ? 'W' : 'L';
    return { teamId, opponent: opp ? label.get(opp) ?? 'TBD' : 'TBD', own: (home ? f.home_score : f.away_score) ?? 0, against: (home ? f.away_score : f.home_score) ?? 0, outcome };
  };

  // ---- per sport ------------------------------------------------------------------
  const sports: PlayerStatsSport[] = sportIds.map((sportId) => {
    const t = teams.find((x) => x.sport_id === sportId)!;
    const ds = draws.filter((x) => x.sport_id === sportId);
    const sportName = ds[0].sport;
    const spec = statSpecFor(sportName);
    const own = mine.filter((l) => l.sport_id === sportId);
    const played = fixtures.filter((f) => drawOf.get(f.draw_id)?.sport_id === sportId);
    // Per-match figures divide by the matches they are proven to have played, not every squad line.
    const proven = new Set(own.filter((l) => provenPlayed(sportName, l)).map((l) => l.fixture_id)).size;
    const views = played.map((f) => ({ f, ...view(f) }));
    const sideTeams = new Set(teams.filter((x) => x.sport_id === sportId).map((x) => x.team_id));

    // Record by opponent, most played first.
    const opp = new Map<string, PlayerStatsOpponent>();
    for (const v of views) {
      const o = opp.get(v.opponent) ?? { name: v.opponent, played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0 };
      o.played++; o.scored += v.own; o.conceded += v.against;
      if (v.outcome === 'W') o.won++; else if (v.outcome === 'D') o.drawn++; else o.lost++;
      opp.set(v.opponent, o);
    }

    const base: PlayerStatsSport = {
      sport_id: sportId, name: sportName, icon: ds[0].icon,
      team: label.get(t.team_id) ?? null, draw: t.draw_id ? drawOf.get(t.draw_id)?.name ?? null : null,
      matches: views.length,
      wins: views.filter((v) => v.outcome === 'W').length,
      drawn: views.filter((v) => v.outcome === 'D').length,
      lost: views.filter((v) => v.outcome === 'L').length,
      team_matches: teamFixtures.filter((f) => drawOf.get(f.draw_id)?.sport_id === sportId).length,
      scored: views.reduce((n, v) => n + v.own, 0), conceded: views.reduce((n, v) => n + v.against, 0),
      noun: scoreNounFor(sportName, spec?.family, ds.every((d) => d.entry_type === 'team')),
      awards: awards.filter((a) => played.some((f) => f.id === a.fixture_id)).length,
      metrics: [], match_metrics: [],
      match_rows: views.map((v) => ({
        fixture_id: v.f.id, opponent: v.opponent, date: dateOf(v.f), round: v.f.round, own: v.own, against: v.against, outcome: v.outcome,
        values: {}, awards: awardsBy.get(v.f.id) ?? [],
      })),
      opponents: [...opp.values()].sort((a, b) => b.played - a.played || a.name.localeCompare(b.name)),
    };
    if (!spec || !own.length) return base;

    const sportLines = lines.filter((x) => x.sport_id === sportId);
    const byUser = new Map<string, Bag[]>();
    for (const l of sportLines) byUser.set(l.user_id, [...(byUser.get(l.user_id) ?? []), bagOf(l)]);
    const folded = new Map([...byUser].map(([u, bags]) => [u, foldCareerStats(spec, bags)]));
    const me = folded.get(userId) ?? {};
    const teamBag = sumBag(sportLines.filter((l) => l.team_id && sideTeams.has(l.team_id)));
    const perMatch = new Map(views.map((v) => [v.f.id, sumBag(own.filter((l) => l.fixture_id === v.f.id))]));
    // Side stats (sets won, games lost) land identically on every squad line; they are
    // the team's, not the player's, so they never show as personal figures.
    const sideKeys = sideCopiedKeys(sportLines);
    // Personal, more-is-better counts only: faults and the side's figures stay off.
    const personal = countable(sportName).filter((m) => m.higherIsBetter !== false && m.key !== 'wins' && !sideKeys.has(m.sourceKey ?? m.key));

    const metrics: PlayerStatsMetric[] = [];
    for (const m of personal) {
      const v = me[m.key] ?? 0;
      if (v <= 0) continue;
      const src = m.sourceKey ?? m.key;
      const field = [...folded.values()].map((b) => b[m.key] ?? 0).filter((x) => x > 0);
      const ranked = true;
      // Everyone on 0 sits below every scorer, so this is their rank in the whole field.
      const rank = field.filter((x) => x > v).length + 1;
      const sums = m.aggregate === 'sum';
      // Best match: the highest single-match figure (lowest for lower-is-better).
      let best: PlayerStatsMetric['best'] = null;
      for (const pv of views) {
        const x = perMatch.get(pv.f.id)?.[src] ?? 0;
        if (x > 0 && (!best || (ranked ? x > best.value : x < best.value))) best = { value: x, opponent: pv.opponent, date: dateOf(pv.f) };
      }
      metrics.push({
        key: m.key, label: m.label, short: m.short, value: v, percent: false, higher_is_better: ranked, rank, of: field.length,
        top_pct: null,
        per_match: sums && proven ? r1(v / proven) : null,
        field_avg: null,
        team_share: sums && teamBag[src] ? Math.round((v / teamBag[src]) * 100) : null,
        best: views.length > 1 ? best : null,
      });
    }
    // Headline rates (win %, strike rate) beside the counts, unranked: tiny samples would mislead.
    for (const m of headlineMetricsFor(sportName)) {
      if (m.aggregate === 'rate' && !SKIP_RATES.has(m.key) && typeof me[m.key] === 'number') {
        metrics.push({ key: m.key, label: m.label, short: m.short, value: me[m.key], percent: !!m.percent, higher_is_better: true, rank: null, of: 0, top_pct: null, per_match: null, field_avg: null, team_share: null, best: null });
      }
    }

    // Match-by-match columns: their top personal counts in this sport, headline first.
    const cols = personal.filter((m) => (me[m.key] ?? 0) > 0).slice(0, PLAYER_MATCH_METRICS);
    const match_rows = base.match_rows.map((row) => {
      const bag = perMatch.get(row.fixture_id) ?? {};
      return { ...row, values: Object.fromEntries(cols.map((m) => [m.key, bag[m.sourceKey ?? m.key] ?? 0])) };
    });
    return { ...base, metrics, match_metrics: cols.map((m) => ({ key: m.key, label: m.label, short: m.short })), match_rows };
  });

  // ---- match log, newest first -------------------------------------------------------
  const log: PlayerStatsMatch[] = [...fixtures].reverse().map((f) => {
    const d = drawOf.get(f.draw_id)!;
    const v = view(f);
    const bag = sumBag(mine.filter((l) => l.fixture_id === f.id));
    const highlights = countable(d.sport).filter((m) => m.higherIsBetter !== false && m.key !== 'wins' && (bag[m.sourceKey ?? m.key] ?? 0) > 0)
      .slice(0, HIGHLIGHTS).map((m) => ({ label: m.label, value: bag[m.sourceKey ?? m.key] }));
    return {
      fixture_id: f.id, sport: d.sport, icon: d.icon, draw: d.name, round: f.round, date: dateOf(f),
      opponent: v.opponent, own: v.own, against: v.against, outcome: v.outcome, highlights, awards: awardsBy.get(f.id) ?? [],
    };
  });

  // ---- runs, biggest win, awards ---------------------------------------------------
  const oldest = [...log].reverse();
  let bestRun = 0, run = 0;
  for (const m of oldest) { run = m.outcome === 'W' ? run + 1 : 0; bestRun = Math.max(bestRun, run); }
  let streak: PlayerStats['streak'] = null;
  if (log.length) { let n = 0; while (n < log.length && log[n].outcome === log[0].outcome) n++; streak = { kind: log[0].outcome, length: n }; }
  const wins = log.filter((m) => m.outcome === 'W');
  const big = wins.sort((a, b) => (b.own ?? 0) - (b.against ?? 0) - ((a.own ?? 0) - (a.against ?? 0)))[0];
  const awardCount = new Map<string, number>();
  for (const a of awards) awardCount.set(a.award, (awardCount.get(a.award) ?? 0) + 1);

  return {
    user_id: userId, name: user.name, team: label.get(teams[0].team_id) ?? null, entity_id: teams[0].key,
    matches: log.length, wins: wins.length,
    drawn: log.filter((m) => m.outcome === 'D').length, lost: log.filter((m) => m.outcome === 'L').length,
    awards: awards.length, streak, best_win_streak: bestRun,
    biggest_win: big ? { sport: big.sport, opponent: big.opponent, own: big.own ?? 0, against: big.against ?? 0, date: big.date } : null,
    award_list: [...awardCount].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    sports: sports.sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name)),
    log,
  };
}
