import {
  EVENT_STATS_AGE_BANDS, EVENT_STATS_BOARDS_PER_SPORT, EVENT_STATS_LEADERS, EVENT_STATS_MIN_COHORT, EVENT_STATS_TOP_STATES, STATS_LEADER_CARD_ROWS,
  GENDERS, GENDER_LABEL, KNOCKOUT_ROUND, ageFrom, contingentKey, foldCareerStats, headlineMetricsFor, scoreNounFor, statSpecFor,
  type EventStats, type EventStatsBoard, type EventStatsChampion, type EventStatsCount, type EventStatsH2H, type EventStatsOrg, type EventStatsOrgSport,
  type EventStatsPlayer, type EventStatsRecord, type EventStatsSport, type Gender, type StatMetric,
} from '@semp/shared';
import { Prisma } from '@prisma/client';
import type { Db } from '../../infra/prisma.js';

// Event statistics, live: match-derived figures count LOCKED fixtures only, so nothing
// unofficial shows and nothing changes after the fact; participation shows as it exists.

const NOT_A_MATCH = new Set(['bye', 'cancelled']);
const PLAYED = new Set(['completed', 'walkover']);
// Families where a person's own wins say something; in team sports the whole squad shares them.
export const WINS_BOARD_FAMILIES = new Set(['racquet', 'board', 'combat']);

interface DrawRow { id: string; sport_id: string; sport: string; icon: string | null; draw: string; entry_type: string | null }
interface FixtureRow {
  id: string; draw_id: string; status: string; round: string | null; stage_sequence: number;
  locked_at: Date | null; scheduled_at: Date | null; venue_ground_id: string | null; home_team_id: string | null; away_team_id: string | null; winner_team_id: string | null;
  home_score: number | null; away_score: number | null;
}
interface LineRow { fixture_id: string; team_id: string | null; sport_id: string; user_id: string; name: string; team: string | null; outcome: string | null; stats: unknown }
interface EntryRow { team_id: string; organization_id: string; org_unit_id: string | null; sport_id: string; name: string; short: string | null; label: string }
interface MemberRow { team_id: string; user_id: string; name: string }

const emptyRecord = (): EventStatsRecord => ({ played: 0, won: 0, drawn: 0, lost: 0 });
/** Add one official result to a record, from this side's point of view. */
function tally(r: EventStatsRecord, teamId: string, winner: string | null) {
  r.played += 1;
  if (!winner) r.drawn += 1; else if (winner === teamId) r.won += 1; else r.lost += 1;
}

/** Who a team stands for, in a few characters: its unit, else its organisation. */
export const TEAM_LABEL = Prisma.raw('coalesce(ou.code, ou.name, o.short_name, o.name)');

/** A board ranks a headline count where more is better; not rates, averages or faults. */
export function boardMetrics(sport: string, limit: number = EVENT_STATS_BOARDS_PER_SPORT): StatMetric[] {
  const spec = statSpecFor(sport);
  const picked = headlineMetricsFor(sport).filter((m) =>
    m.higherIsBetter !== false && m.aggregate !== 'rate' && !m.percent && !m.hidden && m.key !== 'matches' && !m.key.endsWith('_per_match') && !m.formula
    && (m.key !== 'wins' || WINS_BOARD_FAMILIES.has(spec?.family ?? '')));
  return picked.slice(0, limit);
}

function countsOf(values: string[], label: (v: string) => string): EventStatsCount[] {
  const m = new Map<string, number>();
  for (const v of values) m.set(label(v), (m.get(label(v)) ?? 0) + 1);
  return [...m.entries()].map(([l, count]) => ({ label: l, count })).sort((a, b) => b.count - a.count);
}

export async function readEventStats(db: Db, championshipId: string): Promise<EventStats> {
  const draws = await db.$queryRaw<DrawRow[]>`
    select td.id, ts.sport_id, s.name as sport, s.icon, coalesce(d.name, s.name) as draw, coalesce(td.entry_type, d.entry_type) as entry_type
    from tournament_disciplines td
    join tournament_sports ts on ts.id = td.tournament_sport_id
    join tournaments t on t.id = ts.tournament_id
    join sports s on s.id = ts.sport_id
    left join disciplines d on d.id = td.discipline_id
    where t.championship_id = ${championshipId}::uuid
    order by s.name, td.display_order`;
  const drawIds = draws.map((d) => d.id);
  const drawById = new Map(draws.map((d) => [d.id, d]));

  const [fixtures, entries, members, people, lines, awardRows, eventAwards, certificates] = await Promise.all([
    drawIds.length ? db.$queryRaw<FixtureRow[]>`
      select id, tournament_discipline_id as draw_id, status, round, stage_sequence, locked_at, scheduled_at, venue_ground_id,
             home_team_id, away_team_id, winner_team_id, home_score, away_score
      from fixtures where tournament_discipline_id = any(${drawIds}::uuid[])` : Promise.resolve([] as FixtureRow[]),
    // Each entered team and the contingent it stands for (unit, else organisation), like standings.
    db.$queryRaw<EntryRow[]>`
      select te.team_id, te.organization_id, te.org_unit_id, t.sport_id,
             coalesce(ou.name, o.name) as name, coalesce(ou.code, o.short_name) as short,
             coalesce(t.short_name, ou.code, ou.name, o.short_name, o.name) as label
      from team_entries te
      join teams t on t.id = te.team_id
      join organizations o on o.id = te.organization_id
      left join org_units ou on ou.id = te.org_unit_id
      where te.championship_id = ${championshipId}::uuid`,
    db.$queryRaw<MemberRow[]>`
      select tm.team_id, tm.user_id, u.name
      from team_entries te
      join team_members tm on tm.team_id = te.team_id and tm.is_active
      join users u on u.id = tm.user_id
      where te.championship_id = ${championshipId}::uuid`,
    // Demographics, one row per athlete; aggregated below and never returned per person.
    db.$queryRaw<Array<{ gender: string | null; dob: Date | null; state: string | null }>>`
      select distinct on (u.id) u.gender, u.date_of_birth as dob, u.state
      from team_entries te
      join team_members tm on tm.team_id = te.team_id and tm.is_active
      join users u on u.id = tm.user_id
      where te.championship_id = ${championshipId}::uuid`,
    drawIds.length ? db.$queryRaw<LineRow[]>`
      select p.fixture_id, p.team_id, p.sport_id, p.user_id, u.name, ${TEAM_LABEL} as team, p.outcome, p.stats
      from player_match_stats p
      join fixtures f on f.id = p.fixture_id and f.locked_at is not null
      join users u on u.id = p.user_id
      left join teams tm on tm.id = p.team_id
      left join org_units ou on ou.id = tm.org_unit_id
      left join organizations o on o.id = coalesce(tm.organization_id, p.organization_id)
      where f.tournament_discipline_id = any(${drawIds}::uuid[]) and p.superseded_at is null and p.played` : Promise.resolve([] as LineRow[]),
    drawIds.length ? db.$queryRaw<Array<{ user_id: string; name: string; team: string | null; n: number; total: number }>>`
      select a.recipient_user_id as user_id, u.name, max(${TEAM_LABEL}) as team,
             count(*)::int as n, sum(count(*)) over ()::int as total
      from fixture_awards a
      join fixtures f on f.id = a.fixture_id and f.locked_at is not null
      join users u on u.id = a.recipient_user_id
      left join teams tm on tm.id in (f.home_team_id, f.away_team_id)
        and exists (select 1 from team_members m where m.team_id = tm.id and m.user_id = a.recipient_user_id)
      left join org_units ou on ou.id = tm.org_unit_id
      left join organizations o on o.id = tm.organization_id
      where f.tournament_discipline_id = any(${drawIds}::uuid[]) and a.recipient_user_id is not null
      group by a.recipient_user_id, u.name
      order by n desc, u.name` : Promise.resolve([]),
    db.championship_awards.count({ where: { championship_id: championshipId } }),
    db.certificates.count({ where: { championship_id: championshipId, revoked_at: null } }),
  ]);

  // ---- progress -------------------------------------------------------------
  const matches = fixtures.filter((f) => !NOT_A_MATCH.has(f.status));
  const locked = matches.filter((f) => f.locked_at);
  const days = new Set(locked.map((f) => (f.scheduled_at ?? f.locked_at)!.toISOString().slice(0, 10)));
  const progress = {
    total: matches.length,
    locked: locked.length,
    awaiting_lock: matches.filter((f) => !f.locked_at && PLAYED.has(f.status)).length,
    match_days: days.size,
    final: matches.length > 0 && locked.length === matches.length,
  };

  // ---- people (aggregates only, hidden below the cohort floor) ---------------
  const genders = people.map((p) => p.gender).filter((g): g is string => !!g);
  const ages = people.filter((p) => p.dob).map((p) => ageFrom(p.dob!.toISOString()));
  const states = people.map((p) => p.state).filter((s): s is string => !!s);
  const enough = (n: number) => n >= EVENT_STATS_MIN_COHORT;
  const sortedAges = [...ages].sort((a, b) => a - b);
  const stateCounts = countsOf(states, (s) => s);
  const topStates = stateCounts.slice(0, EVENT_STATS_TOP_STATES);
  const otherStates = stateCounts.slice(EVENT_STATS_TOP_STATES).reduce((n, s) => n + s.count, 0);

  // ---- teams -> contingents ---------------------------------------------------
  const entryOf = new Map(entries.map((e) => [e.team_id, { ...e, key: contingentKey({ orgId: e.organization_id, unitId: e.org_unit_id }) }]));
  const teamNames = new Map(entries.map((e) => [e.team_id, e.label]));

  // ---- champions: the locked Final of each draw ------------------------------
  const finals = locked.filter((f) => f.round === KNOCKOUT_ROUND.final && f.winner_team_id);
  const championsBySport = new Map<string, EventStatsChampion[]>();
  for (const f of finals.sort((a, b) => b.stage_sequence - a.stage_sequence)) {
    const d = drawById.get(f.draw_id)!;
    const list = championsBySport.get(d.sport_id) ?? [];
    if (list.some((c) => c.draw_id === d.id)) continue; // the last stage's final is the one that counts
    const loser = f.winner_team_id === f.home_team_id ? f.away_team_id : f.home_team_id;
    list.push({ draw_id: d.id, draw: d.draw, team: teamNames.get(f.winner_team_id!) ?? 'TBD', entity_id: entryOf.get(f.winner_team_id!)?.key ?? null, runner_up: loser ? teamNames.get(loser) ?? null : null });
    championsBySport.set(d.sport_id, list);
  }

  // ---- leaderboards: per sport, fold each player's locked lines ---------------
  const byPlayer = new Map<string, { sport_id: string; user_id: string; name: string; team: string | null; bags: Record<string, number>[] }>();
  for (const l of lines) {
    const k = `${l.sport_id}|${l.user_id}`;
    const e = byPlayer.get(k) ?? { sport_id: l.sport_id, user_id: l.user_id, name: l.name, team: l.team, bags: [] };
    // matches / wins come from the line itself, not the event bag.
    e.bags.push({ ...((l.stats ?? {}) as Record<string, number>), matches: 1, wins: l.outcome === 'won' ? 1 : 0 });
    byPlayer.set(k, e);
  }

  const sportsById = new Map<string, EventStatsSport>();
  for (const d of draws) {
    if (sportsById.has(d.sport_id)) continue;
    const ds = draws.filter((x) => x.sport_id === d.sport_id);
    sportsById.set(d.sport_id, {
      sport_id: d.sport_id, name: d.sport, icon: d.icon, total: 0, locked: 0, awaiting: 0, status: 'upcoming', draws: ds.length,
      teams: entries.filter((e) => e.sport_id === d.sport_id).length,
      athletes: new Set(members.filter((m) => entryOf.get(m.team_id)?.sport_id === d.sport_id).map((m) => m.user_id)).size,
      noun: scoreNounFor(d.sport, statSpecFor(d.sport)?.family, ds.every((x) => x.entry_type === 'team')),
      scored: 0, drawn: 0, biggest_win: null, top_sides: [],
      champions: championsBySport.get(d.sport_id) ?? [], boards: [],
    });
  }
  const sideWins = new Map<string, Map<string, { won: number; drawn: number; played: number }>>(); // sport -> contingent
  for (const f of matches) {
    const s = sportsById.get(drawById.get(f.draw_id)!.sport_id)!;
    s.total += 1;
    if (!f.locked_at) { if (PLAYED.has(f.status)) s.awaiting += 1; continue; }
    s.locked += 1;
    const hs = f.home_score ?? 0, as = f.away_score ?? 0, margin = Math.abs(hs - as);
    s.scored += hs + as;
    if (!f.winner_team_id) s.drawn += 1;
    const big = s.biggest_win;
    if (f.winner_team_id && margin > 0 && (!big || margin > Math.abs(big.home_score - big.away_score))) {
      s.biggest_win = { home: teamNames.get(f.home_team_id ?? '') ?? 'TBD', away: teamNames.get(f.away_team_id ?? '') ?? 'TBD', home_score: hs, away_score: as, round: f.round };
    }
    const bySide = sideWins.get(s.sport_id) ?? new Map();
    for (const t of [f.home_team_id, f.away_team_id]) {
      const key = t ? entryOf.get(t)?.key : undefined;
      if (!key) continue;
      const r = bySide.get(key) ?? { won: 0, drawn: 0, played: 0 };
      r.played += 1; if (f.winner_team_id === t) r.won += 1; else if (!f.winner_team_id) r.drawn += 1;
      bySide.set(key, r);
    }
    sideWins.set(s.sport_id, bySide);
  }
  const contingentName = new Map([...entryOf.values()].map((e) => [e.key, e.short ?? e.name]));
  for (const s of sportsById.values()) {
    s.status = s.locked === 0 ? 'upcoming' : s.locked === s.total ? 'final' : 'live';
    // Most wins, then fewer matches, then name.
    s.top_sides = [...(sideWins.get(s.sport_id) ?? new Map()).entries()]
      .filter(([, r]) => r.won > 0)
      .map(([id, r]) => ({ entity_id: id, name: contingentName.get(id) ?? '', ...r }))
      .sort((a, b) => b.won - a.won || a.played - b.played || a.name.localeCompare(b.name))
      .slice(0, STATS_LEADER_CARD_ROWS);
  }
  for (const s of sportsById.values()) {
    const spec = statSpecFor(s.name);
    const metrics = boardMetrics(s.name);
    if (!spec || !metrics.length) continue;
    const folded = [...byPlayer.values()].filter((p) => p.sport_id === s.sport_id)
      .map((p) => ({ p, bag: foldCareerStats(spec, p.bags) }));
    s.boards = metrics.map((m): EventStatsBoard => {
      const leaders = folded
        .filter(({ bag }) => (bag[m.key] ?? 0) > 0)
        .sort((a, b) => b.bag[m.key] - a.bag[m.key] || a.p.name.localeCompare(b.p.name))
        .slice(0, EVENT_STATS_LEADERS)
        .map(({ p, bag }) => ({ user_id: p.user_id, name: p.name, team: p.team, value: bag[m.key], matches: bag.matches ?? p.bags.length }));
      return { key: m.key, label: m.label, short: m.short, percent: !!m.percent, unit: m.unit ?? null, leaders };
    }).filter((b) => b.leaders.length > 0);
  }

  // ---- organisations: entries, squads and the record over official results ----
  type OrgAcc = Omit<EventStatsOrg, 'teams' | 'athletes' | 'sports'> & { teams: Set<string>; athletes: Set<string>; sports: Map<string, EventStatsOrgSport & { teamSet: Set<string> }> };
  const orgs = new Map<string, OrgAcc>();
  const sportMeta = new Map(draws.map((d) => [d.sport_id, { name: d.sport, icon: d.icon }]));
  const orgFor = (e: EntryRow & { key: string }) => {
    let o = orgs.get(e.key);
    if (!o) { o = { entity_id: e.key, name: e.name, short: e.short, ...emptyRecord(), match_awards: 0, teams: new Set(), athletes: new Set(), sports: new Map() }; orgs.set(e.key, o); }
    let sp = o.sports.get(e.sport_id);
    if (!sp) { const m = sportMeta.get(e.sport_id); sp = { sport_id: e.sport_id, name: m?.name ?? '', icon: m?.icon ?? null, teams: 0, teamSet: new Set(), ...emptyRecord() }; o.sports.set(e.sport_id, sp); }
    return { o, sp };
  };
  for (const e of entryOf.values()) { const { o, sp } = orgFor(e); o.teams.add(e.team_id); sp.teamSet.add(e.team_id); }
  for (const m of members) { const e = entryOf.get(m.team_id); if (e) orgFor(e).o.athletes.add(m.user_id); }
  for (const f of locked) {
    for (const side of [f.home_team_id, f.away_team_id]) {
      const e = side ? entryOf.get(side) : undefined;
      if (!e) continue;
      const { o, sp } = orgFor(e);
      tally(o, side!, f.winner_team_id); tally(sp, side!, f.winner_team_id);
    }
  }

  // ---- head to head: each pair of contingents over official results -------------
  const h2h = new Map<string, EventStatsH2H>();
  for (const f of locked) {
    const h = f.home_team_id ? entryOf.get(f.home_team_id) : undefined;
    const a = f.away_team_id ? entryOf.get(f.away_team_id) : undefined;
    if (!h || !a || h.key === a.key) continue;
    const [x, y] = h.key < a.key ? [h, a] : [a, h];
    const row = h2h.get(`${x.key}|${y.key}`) ?? { a: x.key, b: y.key, a_won: 0, b_won: 0, drawn: 0 };
    if (!f.winner_team_id) row.drawn += 1;
    else if (entryOf.get(f.winner_team_id)?.key === x.key) row.a_won += 1;
    else row.b_won += 1;
    h2h.set(`${x.key}|${y.key}`, row);
  }

  // ---- players: every athlete, with official matches, wins and awards ---------
  const lockedById = new Map(locked.map((f) => [f.id, f]));
  const players = new Map<string, EventStatsPlayer & { fixtures: Set<string>; won: Set<string>; sportSet: Set<string> }>();
  for (const m of members) {
    const e = entryOf.get(m.team_id);
    let pl = players.get(m.user_id);
    if (!pl) { pl = { user_id: m.user_id, name: m.name, entity_id: e?.key ?? null, team: e?.short ?? e?.name ?? null, sports: [], matches: 0, wins: 0, awards: 0, fixtures: new Set(), won: new Set(), sportSet: new Set() }; players.set(m.user_id, pl); }
    const sport = e ? sportMeta.get(e.sport_id)?.name : null;
    if (sport) pl.sportSet.add(sport);
  }
  for (const l of lines) {
    const pl = players.get(l.user_id);
    const f = lockedById.get(l.fixture_id);
    if (!pl || !f) continue;
    pl.fixtures.add(f.id);
    if (f.winner_team_id && f.winner_team_id === l.team_id) pl.won.add(f.id);
  }
  for (const a of awardRows) { const pl = players.get(a.user_id); if (pl) pl.awards = a.n; }
  for (const pl of players.values()) {
    const o = pl.entity_id ? orgs.get(pl.entity_id) : undefined;
    if (o) o.match_awards += pl.awards;
  }

  const genderLabel = (g: string) => GENDER_LABEL[(GENDERS as readonly string[]).includes(g) ? (g as Gender) : 'other'];
  return {
    head_to_head: [...h2h.values()],
    progress,
    participation: {
      entrants: orgs.size,
      teams: entryOf.size,
      athletes: players.size,
      sports: sportsById.size,
      draws: draws.length,
      grounds: new Set(fixtures.map((f) => f.venue_ground_id).filter(Boolean)).size,
    },
    people: {
      gender: { answered: genders.length, split: enough(genders.length) ? countsOf(genders, genderLabel) : null },
      age: {
        answered: ages.length,
        bands: enough(ages.length)
          ? EVENT_STATS_AGE_BANDS.map(([label, lo, hi]) => ({ label, count: ages.filter((a) => a >= lo && a <= hi).length })).filter((b) => b.count > 0)
          : null,
        median: enough(ages.length) ? sortedAges[Math.floor(sortedAges.length / 2)] : null,
      },
      states: {
        answered: states.length,
        top: enough(states.length) ? [...topStates, ...(otherStates ? [{ label: 'Other', count: otherStates }] : [])] : null,
        distinct: stateCounts.length,
      },
    },
    sports: [...sportsById.values()],
    awards: {
      match_awards: awardRows[0]?.total ?? 0,
      event_awards: eventAwards,
      leaders: awardRows.slice(0, EVENT_STATS_LEADERS).map((r) => ({ user_id: r.user_id, name: r.name, team: r.team, count: r.n })),
      certificates,
    },
    organisations: [...orgs.values()].map(({ teams, athletes: squad, sports, ...o }) => ({
      ...o, teams: teams.size, athletes: squad.size,
      sports: [...sports.values()].map(({ teamSet, ...sp }) => ({ ...sp, teams: teamSet.size })).sort((a, b) => a.name.localeCompare(b.name)),
    })).sort((a, b) => b.won - a.won || a.lost - b.lost || a.name.localeCompare(b.name)),
    players: [...players.values()].map(({ fixtures: fx, won, sportSet, ...pl }) => ({ ...pl, sports: [...sportSet].sort(), matches: fx.size, wins: won.size })),
  };
}
