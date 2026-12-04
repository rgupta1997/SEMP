// Phase 2: play every match of the Final Stats event through the real API (result -> POTM -> lock),
// round after round, until nothing playable is left. Reads via Prisma, writes only via HTTP.
import { PrismaClient } from '@prisma/client';
import { execSync } from 'node:child_process';
import { isKnockoutRound } from '@semp/shared';

const EVENT = process.argv[2];
const API = 'http://localhost:4000/api';
const POTM = '25731cb6-a08a-4e8b-9e27-f6c19221cec5';
const p = new PrismaClient();
const mint = () => execSync('node user-token.cjs aman@enterprise.in', { cwd: 'C:/Users/amans/AppData/Local/Temp/claude/69f8d533852db01c/1070ebdb-d38b-4b56-b720-0793171bf64c/scratchpad/e2e' }).toString().trim();
let tok = mint();
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

async function call(method: string, path: string, body?: unknown, again = true): Promise<any> {
  const r = await fetch(API + path, { signal: AbortSignal.timeout(400000), method, headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && again) { tok = mint(); return call(method, path, body, false); } // token lasts 1h
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json().catch(() => null);
}

type Ev = { t: 'point'; side: 'A' | 'B'; pts: number; kind: string; playerId?: string; playerName?: string; secondId?: string; secondName?: string; value?: number; minute?: number };
type Person = { id: string; name: string };

/** Spread `total` points over a side's scorers, as stat events of the given kinds. */
function scorers(total: number, side: 'A' | 'B', squad: Person[], kinds: Array<[string, number]>, maxMinute = 90): Ev[] {
  const out: Ev[] = []; let left = total;
  const shooters = squad.slice(0, Math.max(3, Math.ceil(squad.length * 0.6)));
  while (left > 0) {
    const fitting = kinds.filter(([, v]) => v <= left);
    const [kind, v] = pick(fitting);
    const who = rnd() < 0.5 ? shooters[0] : pick(shooters); // a leading scorer per team
    out.push({ t: 'point', side, pts: v, value: v, kind, playerId: who.id, playerName: who.name, minute: int(1, maxMinute) });
    left -= v;
  }
  return out;
}
/** Kho-Kho outs: tapped on the defender who went out; the chaser who made it rides as secondId. */
function khoOuts(total: number, side: 'A' | 'B', chasers: Person[], defenders: Person[]): Ev[] {
  return Array.from({ length: total }, () => {
    const c = rnd() < 0.5 ? chasers[0] : pick(chasers); const d = pick(defenders);
    return { t: 'point', side, pts: 1, kind: pick(['kho_touch', 'kho_touch', 'kho_pole_dive', 'kho_dive']), playerId: d.id, playerName: d.name, secondId: c.id, secondName: c.name, minute: int(1, 36) };
  });
}
const extras = (side: 'A' | 'B', squad: Person[], kinds: string[], n: number): Ev[] =>
  Array.from({ length: n }, () => { const who = pick(squad); return { t: 'point', side, pts: 0, kind: pick(kinds), playerId: who.id, playerName: who.name }; });

/** A result for this sport: score, winner side, stat events. Knockouts never end level. */
function resultFor(sport: string, ko: boolean, A: Person[], B: Person[]) {
  const level = (a: number, b: number) => (ko && a === b ? [a + 1, b] : [a, b]);
  let h = 0, a = 0; let ev: Ev[] = [];
  switch (sport) {
    case 'Football': case 'Futsal': case 'Hockey': {
      const top = sport === 'Futsal' ? 6 : sport === 'Hockey' ? 5 : 4;
      [h, a] = level(int(0, top), int(0, top));
      const kinds: Array<[string, number]> = sport === 'Hockey' ? [['goal', 1], ['goal', 1], ['pc_goal', 1]] : [['goal', 1]];
      ev = [...scorers(h, 'A', A, kinds), ...scorers(a, 'B', B, kinds), ...extras('A', A, ['save', 'yellow'], int(0, 3)), ...extras('B', B, ['save', 'yellow'], int(0, 3))];
      break;
    }
    case 'Basketball': {
      [h, a] = level(int(28, 72), int(28, 72));
      const k: Array<[string, number]> = [['fg2', 2], ['fg2', 2], ['fg3', 3], ['fg1', 1]];
      ev = [...scorers(h, 'A', A, k, 40), ...scorers(a, 'B', B, k, 40), ...extras('A', A, ['rebound', 'assist_bb', 'steal', 'block'], int(6, 14)), ...extras('B', B, ['rebound', 'assist_bb', 'steal', 'block'], int(6, 14))];
      break;
    }
    case 'Frisbee': {
      [h, a] = level(int(5, 13), int(5, 13));
      ev = [...scorers(h, 'A', A, [['goal', 1]], 60), ...scorers(a, 'B', B, [['goal', 1]], 60), ...extras('A', A, ['ul_block'], int(1, 4)), ...extras('B', B, ['ul_block'], int(1, 4))];
      break;
    }
    case 'Kabaddi': {
      [h, a] = level(int(18, 42), int(18, 42));
      const k: Array<[string, number]> = [['raid', 1], ['raid', 2], ['raid', 1], ['bonus', 1], ['tackle', 1], ['super_tackle', 2]];
      ev = [...scorers(h, 'A', A, k, 40), ...scorers(a, 'B', B, k, 40)];
      break;
    }
    case 'Kho-Kho': {
      [h, a] = level(int(8, 20), int(8, 20));
      ev = [...khoOuts(h, 'A', A, B), ...khoOuts(a, 'B', B, A)];
      break;
    }
    case 'Volleyball': case 'Throwball': {
      const w = rnd() < 0.5; const loserSets = int(0, 1);
      [h, a] = w ? [2, loserSets] : [loserSets, 2];
      const k = sport === 'Volleyball' ? ['ace', 'kill', 'kill', 'block_vb', 'dig'] : ['ace', 'throw_point', 'throw_point', 'catch'];
      ev = [...extras('A', A, k, int(15, 30)), ...extras('B', B, k, int(15, 30))].map((e) => ({ ...e, pts: e.kind === 'dig' || e.kind === 'catch' ? 0 : 1 }));
      break;
    }
    case 'Chess': {
      const boards = 4; let hs = 0;
      for (let i = 0; i < boards; i++) hs += pick([0, 0.5, 1, 1]);
      if (ko && hs === boards / 2) hs += 0.5;
      [h, a] = [hs, boards - hs];
      break;
    }
    case 'Cricket': { [h, a] = level(int(90, 190), int(90, 190)); break; }
    default: { // racquet ties, carrom, pool/snooker: best of three rubbers/frames
      const w = rnd() < 0.5; const l = int(0, 1);
      [h, a] = w ? [2, l] : [l, 2];
    }
  }
  return { h, a, ev };
}

(async () => {
  const sportOf = new Map<string, string>(); // draw -> sport
  for (const r of await p.$queryRawUnsafe<any[]>(`select td.id, s.name from tournament_disciplines td join tournament_sports ts on ts.id=td.tournament_sport_id join tournaments t on t.id=ts.tournament_id join sports s on s.id=ts.sport_id where t.championship_id='${EVENT}'`)) sportOf.set(r.id, r.name);
  const squadCache = new Map<string, Person[]>();
  const squad = async (teamId: string) => {
    if (!squadCache.has(teamId)) squadCache.set(teamId, (await p.team_members.findMany({ where: { team_id: teamId, is_active: true }, orderBy: { jersey_number: 'asc' }, include: { users: { select: { id: true, name: true } } } })).map((m) => ({ id: m.users.id, name: m.users.name })));
    return squadCache.get(teamId)!;
  };

  let played = 0; const failed: string[] = []; const tries = new Map<string, number>();
  for (let pass = 1; pass <= 20; pass++) {
    const todo = await p.fixtures.findMany({
      where: { tournament_discipline_id: { in: [...sportOf.keys()] }, locked_at: null, status: { notIn: ['bye', 'cancelled'] }, home_team_id: { not: null }, away_team_id: { not: null } },
      orderBy: [{ stage_sequence: 'asc' }, { scheduled_at: 'asc' }],
    });
    if (!todo.length) break;
    console.log(`pass ${pass}: ${todo.length} playable`);
    for (const f of todo) {
      if ((tries.get(f.id) ?? 0) >= 3) continue;
      const sport = sportOf.get(f.tournament_discipline_id)!;
      const ko = isKnockoutRound(f.round) || (f.stage_sequence ?? 1) > 1;
      try {
      const A = await squad(f.home_team_id!); const B = await squad(f.away_team_id!);
      const { h, a, ev } = resultFor(sport, ko, A, B);
        if (!f.locked_at) await call('PATCH', `/fixtures/${f.id}/result`, { home_score: h, away_score: a, status: 'completed', ...(ev.length ? { stat_events: ev } : {}) }).catch((e: any) => { if (!/scorecard is locked/i.test(e.message)) throw e; });
        // Player of the Match: the winning side's leading scorer, else its captain.
        const winSide = h >= a ? 'A' : 'B'; const winSquad = winSide === 'A' ? A : B;
        const tally = new Map<string, number>(); for (const e of ev) if (e.side === winSide && e.playerId) tally.set(e.playerId, (tally.get(e.playerId) ?? 0) + e.pts);
        const best = [...tally.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? winSquad[0]?.id;
        if (best) await call('PATCH', `/fixtures/${f.id}/awards`, { awards: [{ award_type_id: POTM, recipient_user_id: best }] });
        await call('POST', `/fixtures/${f.id}/lock`);
        played++; if (played % 20 === 0) console.log('  played', played);
      } catch (e: any) { if (/reach database|ECONNRESET|fetch failed|aborted|timeout|500/i.test(e.message)) { console.log('  DB/API unreachable, waiting 30s'); await new Promise((r) => setTimeout(r, 30000)); continue; } tries.set(f.id, (tries.get(f.id) ?? 0) + 1); if (tries.get(f.id) === 3) failed.push(f.id); console.log('  FAIL', tries.get(f.id), sport, f.round, f.id, e.message.slice(0, 160)); }
    }
  }
  const left = await p.fixtures.groupBy({ by: ['status'], where: { tournament_discipline_id: { in: [...sportOf.keys()] }, locked_at: null }, _count: true });
  const tbd = await p.fixtures.count({ where: { tournament_discipline_id: { in: [...sportOf.keys()] }, status: { notIn: ['bye'] }, OR: [{ home_team_id: null }, { away_team_id: null }] } });
  console.log(JSON.stringify({ played, failed: failed.length, unlockedByStatus: left.map((x) => `${x.status}:${x._count}`), stillTBD: tbd }));
  await p.$disconnect();
})().catch(async (e) => { console.error('FAILED', e.message); await p.$disconnect(); process.exit(1); });
