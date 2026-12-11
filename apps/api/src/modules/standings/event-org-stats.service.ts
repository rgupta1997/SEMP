import { STAR_RECORDED_KEY, foldCareerStats, starRecorded, withTypedGames, scoreNounFor, squadCopies, statSpecFor, type OrgStats, type OrgStatsResult, type OrgStatsSport } from '@semp/shared';
import type { Db } from '../../infra/prisma.js';
import { NotFoundError } from '../../shared/errors.js';
import { pickStar } from './event-stats.service.js';

// One contingent (unit, else organisation) in depth for the Stats page. Official
// (locked) results only, like the rest of the page.

interface DrawRow { id: string; name: string; sport_id: string; sport: string; icon: string | null; entry_type: string | null }
interface EntryRow { team_id: string; key: string; name: string; short: string | null; label: string }
interface Fx {
  id: string; draw_id: string; status: string; round: string | null; scheduled_at: Date | null; locked_at: Date;
  home_team_id: string | null; away_team_id: string | null; winner_team_id: string | null; home_score: number | null; away_score: number | null;
}

export async function readOrgStats(db: Db, championshipId: string, entityId: string): Promise<OrgStats> {
  const [draws, entries] = await Promise.all([
    db.$queryRaw<DrawRow[]>`
      select td.id, coalesce(d.name, s.name) as name, ts.sport_id, s.name as sport, s.icon, coalesce(td.entry_type, d.entry_type) as entry_type
      from tournament_disciplines td
      join tournament_sports ts on ts.id = td.tournament_sport_id
      join tournaments t on t.id = ts.tournament_id
      join sports s on s.id = ts.sport_id
      left join disciplines d on d.id = td.discipline_id
      where t.championship_id = ${championshipId}::uuid`,
    db.$queryRaw<EntryRow[]>`
      select te.team_id, coalesce(te.org_unit_id, te.organization_id)::text as key,
             coalesce(ou.name, o.name) as name, case when ou.id is null then o.short_name else ou.code end as short,
             coalesce(tm.short_name, ou.code, ou.name, o.short_name, o.name, tm.name) as label
      from team_entries te
      join teams tm on tm.id = te.team_id
      join organizations o on o.id = te.organization_id
      left join org_units ou on ou.id = te.org_unit_id
      where te.championship_id = ${championshipId}::uuid`,
  ]);
  const mine = entries.filter((e) => e.key === entityId);
  if (!mine.length) throw new NotFoundError('Organisation');
  const ownTeams = new Set(mine.map((e) => e.team_id));
  const entryOf = new Map(entries.map((e) => [e.team_id, e]));
  const drawOf = new Map(draws.map((d) => [d.id, d]));
  const teamIds = [...ownTeams];
  const drawIds = draws.map((d) => d.id);

  const [fixtures, lines, awards] = await Promise.all([
    db.$queryRaw<Fx[]>`
      select id, tournament_discipline_id as draw_id, status, round, scheduled_at, locked_at,
             home_team_id, away_team_id, winner_team_id, home_score, away_score
      from fixtures
      where tournament_discipline_id = any(${drawIds}::uuid[]) and locked_at is not null and status not in ('bye', 'cancelled')
        and (home_team_id = any(${teamIds}::uuid[]) or away_team_id = any(${teamIds}::uuid[]))`,
    db.$queryRaw<Array<{
      fixture_id: string; rubber_key: string | null; sport_id: string; user_id: string; name: string; team_id: string; stats: unknown; outcome: string | null;
      home_team_id: string | null; home_score: number | null; away_score: number | null; status: string; tie: boolean; team_entry: boolean;
    }>>`
      select p.fixture_id, p.rubber_key, p.sport_id, p.user_id, u.name, p.team_id, p.stats, p.outcome,
             f.home_team_id, f.home_score, f.away_score, f.status, coalesce(f.live_state ? 'tie', false) as tie,
             coalesce((select coalesce(td.entry_type, d.entry_type) = 'team' from tournament_disciplines td left join disciplines d on d.id = td.discipline_id where td.id = f.tournament_discipline_id), false) as team_entry
      from player_match_stats p
      join fixtures f on f.id = p.fixture_id and f.locked_at is not null
      join users u on u.id = p.user_id
      where p.team_id = any(${teamIds}::uuid[]) and f.tournament_discipline_id = any(${drawIds}::uuid[])
        and p.superseded_at is null and p.played`,
    // Awards to this side's own players, on official results.
    db.$queryRaw<Array<{ award: string; user_id: string | null; name: string; draw_id: string; home: string | null; away: string | null; team_id: string; date: Date | null }>>`
      select a.award_name as award, a.recipient_user_id as user_id, coalesce(u.name, '') as name, f.tournament_discipline_id as draw_id,
             f.home_team_id as home, f.away_team_id as away, m.team_id, f.scheduled_at as date
      from fixture_awards a
      join fixtures f on f.id = a.fixture_id and f.locked_at is not null
      join users u on u.id = a.recipient_user_id
      join team_members m on m.user_id = a.recipient_user_id and m.team_id in (f.home_team_id, f.away_team_id) and m.team_id = any(${teamIds}::uuid[])
      where f.tournament_discipline_id = any(${drawIds}::uuid[])
      order by f.scheduled_at desc nulls last`,
  ]);

  // ---- results, newest first ---------------------------------------------------
  // When it was played: its slot, else when it was locked. An unscheduled match is not the oldest.
  const playedAt = (f: { scheduled_at: Date | null; locked_at: Date }) => (f.scheduled_at ?? f.locked_at).getTime();
  const chrono = [...fixtures].sort((a, b) => playedAt(a) - playedAt(b) || a.locked_at.getTime() - b.locked_at.getTime());
  const results: OrgStatsResult[] = chrono.map((f) => {
    const home = ownTeams.has(f.home_team_id ?? '');
    const own = home ? f.home_team_id! : f.away_team_id!;
    const opp = home ? f.away_team_id : f.home_team_id;
    const d = drawOf.get(f.draw_id)!;
    return {
      fixture_id: f.id, sport: d.sport, icon: d.icon, draw: d.name, round: f.round, date: f.scheduled_at?.toISOString().slice(0, 10) ?? null,
      team: entryOf.get(own)?.label ?? '', opponent: opp ? entryOf.get(opp)?.label ?? 'TBD' : 'TBD', opponent_id: opp ? entryOf.get(opp)?.key ?? null : null,
      own: home ? f.home_score : f.away_score, against: home ? f.away_score : f.home_score,
      outcome: !f.winner_team_id ? 'D' : f.winner_team_id === own ? 'W' : 'L',
      walkover: f.status === 'walkover',
    };
  });

  let longest = 0; let run = 0;
  for (const r of results) { run = r.outcome === 'W' ? run + 1 : 0; longest = Math.max(longest, run); }
  let current: string | null = null;
  if (results.length) {
    const last = results[results.length - 1].outcome;
    let n = 0; for (let i = results.length - 1; i >= 0 && results[i].outcome === last; i--) n += 1;
    current = `${last}${n}`;
  }

  // ---- per sport: record, for and against, star player ---------------------------
  const sports = new Map<string, OrgStatsSport>();
  // Every sport the side entered, played or not.
  const entered = await db.$queryRaw<Array<{ sport_id: string }>>`select distinct sport_id from teams where id = any(${teamIds}::uuid[])`;
  for (const { sport_id: sportId } of entered) {
    const ds = draws.filter((d) => d.sport_id === sportId);
    if (!ds.length) continue;
    const spec = statSpecFor(ds[0].sport);
    sports.set(sportId, {
      sport_id: sportId, name: ds[0].sport, icon: ds[0].icon,
      score_noun: scoreNounFor(ds[0].sport, spec?.family, ds.every((d) => d.entry_type === 'team')),
      played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, star: null,
    });
  }
  results.forEach((r, i) => {
    const s = sports.get(drawOf.get(chrono[i].draw_id)!.sport_id);
    if (!s) return;
    s.played += 1;
    if (r.outcome === 'W') s.won += 1; else if (r.outcome === 'L') s.lost += 1; else s.drawn += 1;
    if (!r.walkover && r.own != null && r.against != null) { s.scored += r.own; s.conceded += r.against; }
  });
  for (const s of sports.values()) {
    const spec = statSpecFor(s.name);
    if (!spec) continue;
    const byUser = new Map<string, { name: string; bags: Record<string, number>[] }>();
    const own = lines.filter((x) => x.sport_id === s.sport_id);
    // Squad copies (no rubber lineup) are nobody's own result, so they pick no star.
    const copies = squadCopies(s.name, own);
    for (const l of own) {
      if (copies.has(l)) continue;
      const e = byUser.get(l.user_id) ?? { name: l.name, bags: [] };
      e.bags.push({ ...withTypedGames(s.name, l), matches: 1, wins: l.outcome === 'won' ? 1 : 0 });
      byUser.set(l.user_id, e);
    }
    s.star = pickStar(s.name, [...byUser].map(([userId, u]) => ({ user_id: userId, name: u.name, team: null, bag: { ...foldCareerStats(spec, u.bags), matches: u.bags.length, [STAR_RECORDED_KEY]: starRecorded(s.name, u.bags) } })));
  }

  return {
    entity_id: entityId, name: mine[0].name, short: mine[0].short,
    played: results.length,
    won: results.filter((r) => r.outcome === 'W').length,
    drawn: results.filter((r) => r.outcome === 'D').length,
    lost: results.filter((r) => r.outcome === 'L').length,
    longest_win_streak: longest, current_streak: current,
    sports: [...sports.values()].sort((a, b) => b.won - a.won || a.name.localeCompare(b.name)),
    results: results.reverse(),
    awards: awards.map((a) => {
      const opp = a.team_id === a.home ? a.away : a.home;
      return { award: a.award, user_id: a.user_id, name: a.name, sport: drawOf.get(a.draw_id)?.sport ?? '', opponent: opp ? entryOf.get(opp)?.label ?? null : null, date: a.date?.toISOString().slice(0, 10) ?? null };
    }),
  };
}
