import {
  STATS_STAR_METRIC, STAR_RECORDED_KEY, provenPlayed, starRecorded, withTypedGames, type EventStatsStar, type EventStatsTopPlayers, EVENT_STATS_AGE_BANDS, EVENT_STATS_BOARDS_PER_SPORT, EVENT_STATS_LEADERS, EVENT_STATS_MIN_COHORT, EVENT_STATS_TOP_STATES, STATS_LEADER_CARD_ROWS, STATS_TOP_SCORER_ROWS,
  GENDERS, GENDER_LABEL, KNOCKOUT_ROUND, ageFrom, metricsFor, eventLocalDay, isStatsMatch, contingentKey, foldCareerStats, headlineMetricsFor, isIndividualMetric, ownResults, squadCopies, scoreNounFor, statSpecFor,
  type EventStats, type EventStatsBoard, type EventStatsChampion, type EventStatsCount, type EventStatsDay, type EventStatsH2H, type EventStatsOrg, type EventStatsOrgSport,
  type EventStatsPlayer, type EventStatsRecord, type EventStatsSport, type Gender, type StatMetric,
} from '@semp/shared';
import { Prisma } from '@prisma/client';
import type { Db } from '../../infra/prisma.js';
import { championshipPointsByDay } from './standings.service.js';

// Event statistics, live: match-derived figures count LOCKED fixtures only, so nothing
// unofficial shows and nothing changes after the fact; participation shows as it exists.

const PLAYED = new Set(['completed', 'walkover']);
// Families where a person's own wins say something; in team sports the whole squad shares them.
export const WINS_BOARD_FAMILIES = new Set(['racquet', 'board', 'combat']);

interface DrawRow { id: string; sport_id: string; sport: string; icon: string | null; draw: string; entry_type: string | null }
interface FixtureRow {
  id: string; draw_id: string; status: string; round: string | null; stage_sequence: number;
  locked_at: Date | null; scheduled_at: Date | null; venue_ground_id: string | null; home_team_id: string | null; away_team_id: string | null; winner_team_id: string | null;
  home_score: number | null; away_score: number | null; home_slot_label: string | null; away_slot_label: string | null;
}
interface LineRow {
  fixture_id: string; team_id: string | null; rubber_key: string | null; sheeted: boolean; sport_id: string; user_id: string; name: string; team: string | null; outcome: string | null; stats: unknown;
  home_team_id: string | null; home_score: number | null; away_score: number | null; status: string; tie: boolean; team_entry: boolean;
}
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

/** Did the line's side (p) fill in a team sheet for the match (f)? */
export const SIDE_SHEETED = Prisma.raw(`(case when jsonb_typeof(f.live_state->'teamSheet'->(case when p.team_id = f.home_team_id then 'A' else 'B' end)->'playing') = 'array'
  then jsonb_array_length(f.live_state->'teamSheet'->(case when p.team_id = f.home_team_id then 'A' else 'B' end)->'playing') > 0 else false end)`);

/** A board ranks a headline count where more is better; not rates, averages or faults. */
export function boardMetrics(sport: string, limit: number = EVENT_STATS_BOARDS_PER_SPORT): StatMetric[] {
  const spec = statSpecFor(sport);
  const picked = headlineMetricsFor(sport).filter((m) =>
    isIndividualMetric(sport, m) && m.higherIsBetter !== false && m.aggregate !== 'rate' && !m.percent && !m.hidden && m.key !== 'matches' && !m.key.endsWith('_per_match') && !m.formula
    && (m.key !== 'wins' || WINS_BOARD_FAMILIES.has(spec?.family ?? '')));
  return picked.slice(0, limit);
}

/** A player's folded stats in one sport, ready for the star pick. */
export interface StarCandidate { user_id: string; name: string; team: string | null; bag: Record<string, number> }

// Everyone ranked on the sport's star stat: highest first, then more on its `more` stats (1st places), fewer on
// its `fewer` stat, then fewer matches. Level on all of these shares a rank; names only order the list.
export function rankOnStar(sport: string, players: StarCandidate[]) {
  const rule = STATS_STAR_METRIC[sport.trim().toLowerCase()];
  // With a fallback, one match missing the star stat would under-count someone, so all must have it.
  const whole = !rule?.fallback || players.every((p) => (p.bag[STAR_RECORDED_KEY] ?? p.bag.matches ?? 0) >= (p.bag.matches ?? 0));
  const recorded = whole ? rule?.keys.find((k) => players.some((p) => (p.bag[k] ?? 0) > 0)) : undefined;
  const own = recorded ? metricsFor(sport).find((m) => m.key === recorded) : undefined;
  const fallback = rule?.fallback ? metricsFor(sport).find((m) => m.key === rule.fallback) : undefined;
  const metric = own ?? fallback ?? boardMetrics(sport, 1)[0];
  if (!metric) return null;
  const fewer = own ? rule!.fewer : undefined;
  const scale = own ? rule!.scale ?? 1 : 1;
  const more = own ? rule!.more ?? [] : [];
  const key = (p: StarCandidate) => [-(p.bag[metric.key] ?? 0), ...more.map((k) => -(p.bag[k] ?? 0)), fewer ? p.bag[fewer] ?? 0 : 0, p.bag.matches ?? 0];
  const ranked = players.filter((p) => (p.bag[metric.key] ?? 0) > 0)
    .map((p) => ({ p, k: key(p) }))
    .sort((a, b) => a.k.reduce((d, v, i) => d || v - b.k[i], 0) || a.p.name.localeCompare(b.p.name));
  const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
  const rows = ranked.map((r, i) => ({ ...r, value: r.p.bag[metric.key] * scale, matches: r.p.bag.matches ?? 0, rank: 0, i }));
  rows.forEach((r, i) => { r.rank = i && same(r.k, rows[i - 1].k) ? rows[i - 1].rank : i + 1; });
  return { label: (own && rule!.label) || metric.label, rows };
}

/** The sport's star: rank 1 on its star stat. Anyone level shares it, listed in `level`, never settled by the alphabet. */
export function pickStar(sport: string, players: StarCandidate[]): EventStatsStar | null {
  const r = rankOnStar(sport, players);
  const top = r?.rows[0];
  if (!r || !top) return null;
  const level = r.rows.slice(1).filter((x) => x.rank === 1).map((x) => ({ user_id: x.p.user_id, name: x.p.name, team: x.p.team }));
  return { user_id: top.p.user_id, name: top.p.name, team: top.p.team, label: r.label, value: top.value, matches: top.matches, level };
}

/** The top rows on the star stat, plus everyone level with the last of them, so a tie at the cut-off drops nobody. */
export function topOnStar(sport: string, players: StarCandidate[], rows = STATS_LEADER_CARD_ROWS): EventStatsTopPlayers | null {
  const r = rankOnStar(sport, players);
  if (!r || !r.rows.length) return null;
  const cut = r.rows[Math.min(rows, r.rows.length) - 1].rank;
  return { label: r.label, rows: r.rows.filter((x) => x.rank <= cut).map((x) => ({ user_id: x.p.user_id, name: x.p.name, team: x.p.team, value: x.value, matches: x.matches, rank: x.rank })) };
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
             home_team_id, away_team_id, winner_team_id, home_score, away_score, home_slot_label, away_slot_label
      from fixtures where tournament_discipline_id = any(${drawIds}::uuid[])
        and not exists (select 1 from athletics_heats ah join athletics_rounds ar on ar.id = ah.round_id
                         where ah.fixture_id = fixtures.id and ar.status = 'draft')` : Promise.resolve([] as FixtureRow[]),
    // Each entered team and the contingent it stands for (unit, else organisation), like standings.
    db.$queryRaw<EntryRow[]>`
      select te.team_id, te.organization_id, te.org_unit_id, t.sport_id,
             coalesce(ou.name, o.name) as name, case when ou.id is null then o.short_name else ou.code end as short,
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
      select p.fixture_id, p.team_id, p.rubber_key, p.sport_id, p.user_id, u.name, ${TEAM_LABEL} as team, p.outcome, p.stats,
             f.home_team_id, f.home_score, f.away_score, f.status, coalesce(f.live_state ? 'tie', false) as tie,
             coalesce((select coalesce(td.entry_type, d.entry_type) = 'team' from tournament_disciplines td left join disciplines d on d.id = td.discipline_id where td.id = f.tournament_discipline_id), false) as team_entry,
             ${SIDE_SHEETED} as sheeted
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
  const matches = fixtures.filter((f) => isStatsMatch(f, drawById.get(f.draw_id)?.sport ?? ''));
  const locked = matches.filter((f) => f.locked_at);
  const progress = {
    total: matches.length,
    locked: locked.length,
    awaiting_lock: matches.filter((f) => !f.locked_at && PLAYED.has(f.status)).length,
    match_days: new Set(locked.map((f) => eventLocalDay((f.scheduled_at ?? f.locked_at)!))).size,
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
  // Lines copied onto a whole squad (rubbers with no lineup) rank no one.
  const sportNameOf = new Map(draws.map((d) => [d.sport_id, d.sport]));
  const copies = new Set<LineRow>();
  for (const [sportId, name] of sportNameOf) for (const l of squadCopies(name, lines.filter((x) => x.sport_id === sportId))) copies.add(l);
  for (const l of lines) {
    if (copies.has(l)) continue;
    const k = `${l.sport_id}|${l.user_id}`;
    const e = byPlayer.get(k) ?? { sport_id: l.sport_id, user_id: l.user_id, name: l.name, team: l.team, bags: [] };
    // matches / wins come from the line itself, not the event bag.
    e.bags.push({ ...withTypedGames(sportNameOf.get(l.sport_id) ?? '', l), matches: 1, wins: l.outcome === 'won' ? 1 : 0 });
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
      scored: 0, drawn: 0, sweeps: 0, biggest_win: null, top_sides: [], top_scorers: [],
      champions: championsBySport.get(d.sport_id) ?? [], boards: [], star: null, top_players: null,
    });
  }
  const sideWins = new Map<string, Map<string, { won: number; drawn: number; played: number }>>(); // sport -> contingent
  const sideScores = new Map<string, Map<string, { scored: number; conceded: number; played: number }>>(); // sport -> contingent
  for (const f of matches) {
    const s = sportsById.get(drawById.get(f.draw_id)!.sport_id)!;
    s.total += 1;
    if (!f.locked_at) { if (PLAYED.has(f.status)) s.awaiting += 1; continue; }
    s.locked += 1;
    const hs = f.home_score ?? 0, as = f.away_score ?? 0, margin = Math.abs(hs - as);
    s.scored += hs + as;
    if (!f.winner_team_id) s.drawn += 1;
    else if (Math.min(hs, as) === 0 && margin > 0) s.sweeps += 1;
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
    // A walkover's score is a formality, not play, so it adds nothing to a side's total.
    if (f.status === 'walkover' || f.home_score == null || f.away_score == null) continue;
    const scores = sideScores.get(s.sport_id) ?? new Map();
    for (const [t, own, against] of [[f.home_team_id, hs, as], [f.away_team_id, as, hs]] as const) {
      const key = t ? entryOf.get(t)?.key : undefined;
      if (!key) continue;
      const r = scores.get(key) ?? { scored: 0, conceded: 0, played: 0 };
      r.scored += own; r.conceded += against; r.played += 1;
      scores.set(key, r);
    }
    sideScores.set(s.sport_id, scores);
  }
  const contingentName = new Map([...entryOf.values()].map((e) => [e.key, e.short ?? e.name]));
  for (const s of sportsById.values()) {
    s.status = s.locked === 0 ? 'upcoming' : s.locked === s.total ? 'final' : 'live';
    // Most wins, then fewer matches; name only orders the list. Every joint leader is kept past the cut-off.
    const ranked = [...(sideWins.get(s.sport_id) ?? new Map()).entries()]
      .filter(([, r]) => r.won > 0)
      .map(([id, r]) => ({ entity_id: id, name: contingentName.get(id) ?? '', ...r }))
      .sort((a, b) => b.won - a.won || a.played - b.played || a.name.localeCompare(b.name));
    const joint = ranked.filter((r) => r.won === ranked[0]?.won && r.played === ranked[0]?.played).length;
    s.top_sides = ranked.slice(0, Math.max(STATS_LEADER_CARD_ROWS, joint));
    // Most scored, then fewer matches; joint leaders kept the same way.
    const scorers = [...(sideScores.get(s.sport_id) ?? new Map()).entries()]
      .filter(([, r]) => r.scored > 0)
      .map(([id, r]) => ({ entity_id: id, name: contingentName.get(id) ?? '', ...r }))
      .sort((a, b) => b.scored - a.scored || a.played - b.played || a.name.localeCompare(b.name));
    const jointScorers = scorers.filter((r) => r.scored === scorers[0]?.scored && r.played === scorers[0]?.played).length;
    s.top_scorers = scorers.slice(0, Math.max(STATS_TOP_SCORER_ROWS, jointScorers));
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
    const candidates = folded.map(({ p, bag }) => ({ user_id: p.user_id, name: p.name, team: p.team, bag: { ...bag, matches: bag.matches ?? p.bags.length, [STAR_RECORDED_KEY]: starRecorded(s.name, p.bags) } }));
    s.star = pickStar(s.name, candidates);
    s.top_players = topOnStar(s.name, candidates);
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
  const sportOfDraw = new Map(draws.map((d) => [d.id, d.sport]));
  for (const f of locked) {
    const h = f.home_team_id ? entryOf.get(f.home_team_id) : undefined;
    const a = f.away_team_id ? entryOf.get(f.away_team_id) : undefined;
    if (!h || !a || h.key === a.key) continue;
    const [x, y] = h.key < a.key ? [h, a] : [a, h];
    const row = h2h.get(`${x.key}|${y.key}`) ?? { a: x.key, b: y.key, a_won: 0, b_won: 0, drawn: 0 };
    if (!f.winner_team_id) row.drawn += 1;
    else if (entryOf.get(f.winner_team_id)?.key === x.key) row.a_won += 1;
    else row.b_won += 1;
    // Kept while they have met once; a second meeting makes it a record, not one match.
    const xHome = x === h;
    const met = row.a_won + row.b_won + row.drawn;
    if (met === 1) row.match = { a_score: xHome ? f.home_score : f.away_score, b_score: xHome ? f.away_score : f.home_score, round: f.round, walkover: f.status === 'walkover', sport: sportOfDraw.get(f.draw_id) ?? '', at: (f.scheduled_at ?? f.locked_at)?.toISOString() ?? null };
    else delete row.match;
    h2h.set(`${x.key}|${y.key}`, row);
  }

  // ---- timeline: official matches and wins per contingent, day by day -----------
  const dayOf = (f: { scheduled_at: Date | null; locked_at: Date | null }) => eventLocalDay((f.scheduled_at ?? f.locked_at)!);
  const timelineByDay = new Map<string, EventStatsDay>();
  for (const f of locked) {
    const date = dayOf(f);
    const day = timelineByDay.get(date) ?? { date, matches: 0, wins: {}, points: {} };
    day.matches += 1;
    const w = f.winner_team_id ? entryOf.get(f.winner_team_id)?.key : undefined;
    if (w) day.wins[w] = (day.wins[w] ?? 0) + 1;
    timelineByDay.set(date, day);
  }

  const timeline = [...timelineByDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  const pointsByDay = await championshipPointsByDay(db, championshipId, timeline.map((d) => d.date));
  timeline.forEach((d, i) => { d.points = pointsByDay[i]; });

  // ---- players: every athlete, with official matches, wins and awards ---------
  const lockedById = new Map(locked.map((f) => [f.id, f]));
  const players = new Map<string, EventStatsPlayer & { fixtures: Set<string>; won: Set<string>; sportSet: Set<string>; playedSet: Set<string>; own: Set<string>; ownWon: Set<string> }>();
  for (const m of members) {
    const e = entryOf.get(m.team_id);
    let pl = players.get(m.user_id);
    if (!pl) { pl = { user_id: m.user_id, name: m.name, entity_id: e?.key ?? null, team: e?.short ?? e?.name ?? null, sports: [], matches: 0, wins: 0, played_sports: [], own_matches: 0, own_wins: 0, own_rubbers: 0, own_rubber_wins: 0, awards: 0, fixtures: new Set(), won: new Set(), sportSet: new Set(), playedSet: new Set(), own: new Set(), ownWon: new Set() }; players.set(m.user_id, pl); }
    const sport = e ? sportMeta.get(e.sport_id)?.name : null;
    if (sport) pl.sportSet.add(sport);
  }
  const own = new Set<LineRow>();
  for (const [sportId, name] of sportNameOf) for (const l of ownResults(name, lines.filter((x) => x.sport_id === sportId))) own.add(l);
  for (const l of lines) {
    const pl = players.get(l.user_id);
    const f = lockedById.get(l.fixture_id);
    if (!pl || !f || copies.has(l)) continue;
    // No team sheet: the whole squad got a line, so only a player with an action of their own is known to have played.
    const sport = sportNameOf.get(l.sport_id);
    if (!provenPlayed(sport, l)) continue;
    pl.fixtures.add(f.id);
    if (f.winner_team_id && f.winner_team_id === l.team_id) pl.won.add(f.id);
    if (sport) pl.playedSet.add(sport);
    if (own.has(l)) {
      const unit = `${f.id}|${l.rubber_key ?? ''}`;
      pl.own.add(unit);
      if (l.outcome === 'won') pl.ownWon.add(unit);
    }
  }
  for (const a of awardRows) { const pl = players.get(a.user_id); if (pl) pl.awards = a.n; }
  for (const pl of players.values()) {
    const o = pl.entity_id ? orgs.get(pl.entity_id) : undefined;
    if (o) o.match_awards += pl.awards;
  }

  const genderLabel = (g: string) => GENDER_LABEL[(GENDERS as readonly string[]).includes(g) ? (g as Gender) : 'other'];
  return {
    head_to_head: [...h2h.values()],
    timeline,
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
    players: [...players.values()].map(({ fixtures: fx, won, sportSet, playedSet, own: mine, ownWon, ...pl }) => ({
      ...pl, sports: [...sportSet].sort(), matches: fx.size, wins: won.size,
      played_sports: [...playedSet].sort(), own_matches: mine.size, own_wins: ownWon.size,
      // Units are `fixture|rubber`; a non-empty rubber part is a rubber.
      own_rubbers: [...mine].filter((u) => !u.endsWith('|')).length, own_rubber_wins: [...ownWon].filter((u) => !u.endsWith('|')).length,
    })),
  };
}
