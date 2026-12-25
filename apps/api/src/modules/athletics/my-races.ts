// The races a person is in, for their own match lists. A race has no home or away team, so
// the squad-based match queries miss it: individual entries are found by the athlete, relays
// by the squad. Draft start lists stay hidden, as everywhere else.
import {
  athleticsEventByName, formatMetres, formatRaceTime, readAthleticsSettings, roundRaceTime, settingsForEvent, type AthleticsEventDef, type MyRace,
} from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';

interface Place { team_id: string; is_active: boolean }

type Row = {
  fixture_id: string; td_id: string; discipline: string; championship_id: string;
  lane: number | null; start_order: number | null; value: number | null; status: string | null; place: number | null; qualified: string | null;
  scorecard_status: string | null; relay: boolean; leg: number | null; reserve: boolean;
  event_group: string | null; scoring_type: string | null; wind_applicable: boolean | null;
};

// "34.3" reads as "34.3 s"; "4:12.5" already reads as a time.
const withSeconds = (t: string) => (t.includes(':') ? t : `${t} s`);

export async function myRaces(prisma: Prisma, userId: string, places: Place[]): Promise<Map<string, MyRace>> {
  const active = places.filter((p) => p.is_active).map((p) => p.team_id);
  const left = places.filter((p) => !p.is_active).map((p) => p.team_id);
  const rows = await prisma.$queryRaw<Row[]>`
    select h.fixture_id, ar.tournament_discipline_id as td_id, d.name as discipline, t.championship_id,
           r.lane, r.start_order, r.value, r.status, r.place, r.qualified, f.scorecard_status,
           ad.event_group, ad.scoring_type, ad.wind_applicable,
           (e.user_id is null) as relay,
           (select l.leg_no from athletics_relay_legs l where l.result_id = r.id and l.user_id = ${userId}::uuid and l.leg_no <= 4) as leg,
           exists (select 1 from athletics_relay_legs l where l.result_id = r.id and l.user_id = ${userId}::uuid and l.leg_no > 4) as reserve
      from athletics_results r
      join athletics_heats h on h.id = r.heat_id
      join athletics_rounds ar on ar.id = h.round_id and ar.status <> 'draft'
      join fixtures f on f.id = h.fixture_id
      join athletics_entries e on e.id = r.entry_id
      join team_entries te on te.id = e.team_entry_id
      join tournament_disciplines td on td.id = ar.tournament_discipline_id
      join disciplines d on d.id = td.discipline_id
      left join athletics_disciplines ad on ad.discipline_id = td.discipline_id
      join tournament_sports ts on ts.id = td.tournament_sport_id
      join tournaments t on t.id = ts.tournament_id
     where e.user_id = ${userId}::uuid
        or (e.user_id is null and te.team_id = any(${active}::uuid[]))
        -- A relay squad they've left: only the races they ran in.
        or (e.user_id is null and te.team_id = any(${left}::uuid[])
            and exists (select 1 from athletics_relay_legs l where l.result_id = r.id and l.user_id = ${userId}::uuid and l.leg_no <= 4))`;
  if (!rows.length) return new Map();

  const champIds = [...new Set(rows.map((r) => r.championship_id))];
  const settingRows = await prisma.athletics_settings.findMany({ where: { championship_id: { in: champIds } }, select: { championship_id: true, config: true } });
  const configOf = new Map(settingRows.map((s) => [s.championship_id, s.config]));

  const out = new Map<string, MyRace>();
  for (const r of rows) {
    // The event's own definition when it has one (event-owned disciplines), else the catalogue's.
    const event = r.event_group
      ? { group: r.event_group as AthleticsEventDef['group'], scoringType: r.scoring_type as AthleticsEventDef['scoringType'], windApplicable: !!r.wind_applicable }
      : athleticsEventByName(r.discipline) ?? null;
    const official = r.scorecard_status === 'locked';
    // A relay reserve sees the race but isn't credited with its result.
    const ran = r.leg != null;
    const tookPart = !r.relay || ran;
    const show = official && tookPart;
    const timing = settingsForEvent(readAthleticsSettings(configOf.get(r.championship_id)), r.td_id, event).timing;
    const mark = show && r.value != null && event
      ? (event.group === 'track' ? withSeconds(formatRaceTime(roundRaceTime(r.value, timing), timing)) : `${formatMetres(r.value)} m`)
      : null;
    out.set(r.fixture_id, {
      td_id: r.td_id, lane: r.lane, order: r.start_order, relay: r.relay, ran: r.relay ? ran : null, official,
      leg: r.relay ? r.leg : null, reserve: r.relay && r.reserve,
      place: show ? r.place : null, mark, status: show ? r.status : null,
      qualified: show && (r.qualified === 'Q' || r.qualified === 'q') ? r.qualified : null,
    });
  }
  return out;
}
