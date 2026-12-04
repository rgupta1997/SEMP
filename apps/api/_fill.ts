// Fill knockout slots like an organiser would, via the real API: semis from final group
// tables, finals from locked semi winners. Idempotent: only fills empty sides. Reads use the DB.
import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';

const EVENT = process.argv[2];
const API = 'http://localhost:4000/api';
const E2E = 'C:/Users/amans/AppData/Local/Temp/claude/69f8d533852db01c/1070ebdb-d38b-4b56-b720-0793171bf64c/scratchpad/e2e';
const p = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL } } });
let token = '';
const mint = () => { token = execSync('node user-token.cjs aman@enterprise.in', { cwd: E2E }).toString().trim(); };
async function call(method: string, path: string, body?: unknown): Promise<any> {
  for (let i = 0; i < 2; i++) {
    const r = await fetch(API + path, { signal: AbortSignal.timeout(400000), method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && i === 0) { mint(); continue; }
    const t = await r.text();
    if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 200)}`);
    return t ? JSON.parse(t) : null;
  }
}
async function waitDb() { for (let i = 0; i < 40; i++) { try { await p.$queryRaw`select 1`; return; } catch { await new Promise((r) => setTimeout(r, 15000)); } } throw new Error('DB down'); }

(async () => {
  mint(); await waitDb();
  const draws = await p.$queryRawUnsafe<Array<{ id: string; name: string }>>(`select td.id, s.name||' '||coalesce(d.name,'') as name from tournament_disciplines td join tournament_sports ts on ts.id=td.tournament_sport_id join tournaments t on t.id=ts.tournament_id join sports s on s.id=ts.sport_id left join disciplines d on d.id=td.discipline_id where t.championship_id='${EVENT}' order by 2`);
  let filled = 0;
  for (const d of draws) {
    const ko = await p.fixtures.findMany({ where: { tournament_discipline_id: d.id, stage_sequence: { gt: 1 } }, orderBy: { bracket_position: 'asc' } });
    if (!ko.length) continue;
    const real = ko.filter((f) => f.status !== 'bye');
    const hasBye = ko.some((f) => f.status === 'bye');
    const semis = real.filter((f) => f.round !== 'Final');
    const final = real.find((f) => f.round === 'Final');
    // contingent key -> this draw's team
    const entries = await p.team_entries.findMany({ where: { tournament_discipline_id: d.id }, select: { team_id: true, organization_id: true, org_unit_id: true } });
    const teamOf = new Map(entries.map((e) => [e.org_unit_id ?? e.organization_id, e.team_id]));
    const set = async (f: { id: string; home_team_id: string | null; away_team_id: string | null }, home: string | null, away: string | null) => {
      const body: Record<string, string> = {};
      if (home && !f.home_team_id) body.home_team_id = home;
      if (away && !f.away_team_id) body.away_team_id = away;
      if (!Object.keys(body).length) return;
      await call('PATCH', `/fixtures/${f.id}`, body); filled++;
      console.log('  filled', d.name, ko.find((x) => x.id === f.id)?.round, Object.keys(body).join('+'));
    };

    const tables = await call('GET', `/tournament-disciplines/${d.id}/standings-tables`);
    const pools: Array<{ complete: boolean; rows: Array<{ entity_id: string }> }> = tables.stages?.[0]?.pools ?? [];
    const groupsDone = pools.length > 0 && pools.every((x) => x.complete);
    const q = (pool: number, rank: number) => { const e = pools[pool]?.rows[rank - 1]?.entity_id; return e ? teamOf.get(e) ?? null : null; };

    if (groupsDone) {
      if (pools.length === 2 && semis.length === 2) {
        await set(semis[0], q(0, 1), q(1, 2));
        await set(semis[1], q(1, 1), q(0, 2));
      } else if (pools.length === 1 && hasBye && semis.length === 1 && final) {
        await set(semis[0], q(0, 2), q(0, 3));
        await set(final, q(0, 1), null); // 1st goes straight to the final
      } else if (pools.length === 1 && semis.length === 2 && pools[0].rows.length >= 4) {
        await set(semis[0], q(0, 1), q(0, 4));
        await set(semis[1], q(0, 2), q(0, 3));
      } else if (pools.length === 1 && semis.length === 0 && final) {
        await set(final, q(0, 1), q(0, 2));
      } else {
        console.log('  SKIP shape', d.name, 'pools', pools.length, 'sizes', pools.map((x) => x.rows.length), 'semis', semis.length, 'bye', hasBye);
      }
    }
    // Final from locked semi winners, in bracket order.
    if (final) {
      const fresh = await p.fixtures.findUnique({ where: { id: final.id } });
      const winners = (await p.fixtures.findMany({ where: { id: { in: semis.map((x) => x.id) } }, orderBy: { bracket_position: 'asc' } }))
        .map((x) => (x.locked_at ? x.winner_team_id : null));
      if (fresh && semis.length === 2) await set(fresh, winners[0], winners[1]);
      if (fresh && semis.length === 1 && hasBye) await set(fresh, null, winners[0]);
    }
  }
  console.log(JSON.stringify({ filled }));
  await p.$disconnect();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
