// Reading one race's results: shared by scoring, locking and drawing later rounds.
// Takes Db so it also runs inside the lock transaction.
import { isReserveSlot, readAthleticsSettings, type AthleticsStatus, type AthleticsSettings, type HeatRow, type QualifierMark, type StoredAttempt } from '@semp/shared';
import type { Db } from '../../infra/prisma.js';

export type ResultRow = {
  result_id: string; entry_id: string; lane: number | null; start_order: number | null; value: number | null; status: string | null;
  status_note: string | null; wind_tenths: number | null; place: number | null; qualified: QualifierMark | null;
  bib: string | null; user_id: string | null; user_name: string | null; team_name: string;
  org_name: string; team_id: string; org_id: string; unit_id: string | null;
};
export type HeatData = Awaited<ReturnType<typeof loadRows>>;

export async function loadRows(db: Db, heatId: string) {
  const [rows, attempts, legs] = await Promise.all([
    db.$queryRaw<ResultRow[]>`
      select r.id as result_id, r.entry_id, r.lane, r.start_order, r.value, r.status, r.status_note, r.wind_tenths, r.place, r.qualified,
             e.bib, e.user_id, u.name as user_name, tm.name as team_name, o.name as org_name, te.team_id,
             te.organization_id as org_id, te.org_unit_id as unit_id
        from athletics_results r
        join athletics_entries e on e.id = r.entry_id
        join team_entries te on te.id = e.team_entry_id
        join teams tm on tm.id = te.team_id
        join organizations o on o.id = te.organization_id
        left join users u on u.id = e.user_id
       where r.heat_id = ${heatId}::uuid
       order by r.start_order nulls last, r.lane nulls last`,
    db.$queryRaw<Array<StoredAttempt & { result_id: string }>>`
      select a.result_id, a.seq, a.outcome, a.cm, a.height_cm, a.wind_tenths
        from athletics_attempts a join athletics_results r on r.id = a.result_id
       where r.heat_id = ${heatId}::uuid order by a.seq`,
    db.$queryRaw<Array<{ result_id: string; leg_no: number; user_id: string; name: string }>>`
      select l.result_id, l.leg_no, l.user_id, u.name
        from athletics_relay_legs l join athletics_results r on r.id = l.result_id join users u on u.id = l.user_id
       where r.heat_id = ${heatId}::uuid order by l.leg_no`,
  ]);
  const group = <T extends { result_id: string }>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) (m.get(x.result_id) ?? m.set(x.result_id, []).get(x.result_id)!).push(x);
    return m;
  };
  // Runners (legs 1-4) are who a relay's place is credited to; reserves are kept apart.
  return { rows, attempts: group(attempts), legs: group(legs.filter((l) => !isReserveSlot(l.leg_no))), reserves: group(legs.filter((l) => isReserveSlot(l.leg_no))) };
}

export const stripResultId = ({ seq, outcome, cm, height_cm, wind_tenths }: StoredAttempt & { result_id?: string }): StoredAttempt => ({ seq, outcome, cm, height_cm, wind_tenths });

export const toHeatRow = (r: ResultRow, attempts: StoredAttempt[]): HeatRow => ({ entryId: r.entry_id, value: r.value, status: r.status as AthleticsStatus | null, attempts });

/** The engine's rows for a loaded race. */
export const heatRowsOf = (data: HeatData): HeatRow[] => data.rows.map((r) => toHeatRow(r, (data.attempts.get(r.result_id) ?? []).map(stripResultId)));

export async function settingsOf(db: Db, championshipId: string): Promise<AthleticsSettings> {
  const row = await db.athletics_settings.findUnique({ where: { championship_id: championshipId }, select: { config: true } });
  return readAthleticsSettings(row?.config);
}

export const rankOptions = (s: AthleticsSettings) => ({ timing: s.timing, thousandths: s.thousandths, jumpOff: s.jumpOff });
