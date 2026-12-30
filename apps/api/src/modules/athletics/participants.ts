// Who an athletics race belongs to, for records and medals: athletes who actually
// competed (DNS excluded), and a relay's recorded runners. Null for other fixtures.
import type { Db } from '../../infra/prisma.js';
import type { FixtureParticipants } from '../fixtures/participants.js';

export async function athleticsParticipants(db: Db, fixtureId: string): Promise<FixtureParticipants | null> {
  const rows = await db.$queryRaw<Array<{ heat: boolean; entry_id: string | null; user_id: string | null; name: string | null; team_id: string | null; org_id: string | null; relay: boolean }>>`
    select true as heat, e.id as entry_id, coalesce(e.user_id, l.user_id) as user_id, u.name, te.team_id, te.organization_id as org_id,
           e.user_id is null as relay
      from athletics_heats h
      left join athletics_results r on r.heat_id = h.id
       and (r.status is null or r.status <> 'DNS')
       and (r.value is not null or r.status is not null or exists (select 1 from athletics_attempts a where a.result_id = r.id))
      left join athletics_entries e on e.id = r.entry_id
      left join team_entries te on te.id = e.team_entry_id
      left join athletics_relay_legs l on l.result_id = r.id and e.user_id is null and l.leg_no <= 4
      left join users u on u.id = coalesce(e.user_id, l.user_id)
     where h.fixture_id = ${fixtureId}::uuid`;
  if (!rows.length) return null;
  const resolved = new Map<string, FixtureParticipants['resolved'][number]>();
  for (const r of rows) {
    if (!r.user_id || !r.entry_id) continue;
    resolved.set(r.user_id, {
      user_id: r.user_id, team_id: r.team_id, organization_id: r.org_id, name: r.name ?? '',
      // Matches live_state.athletics.ranks, which per-athlete medals are read from.
      competitor_id: r.relay ? `${r.entry_id}:${r.user_id}` : r.entry_id,
    });
  }
  return { resolved: [...resolved.values()], unmatched: [] };
}
