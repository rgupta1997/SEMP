import { PrismaClient } from '@prisma/client';
const p = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL } } });
const API = 'http://localhost:4000/api';
const login = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'organiser@profiledemo.test', password: 'ProfileDemo@2026' }) })).json();
const tok = login.token;
for (let pass = 1; pass <= 6; pass++) {
  const fx: any[] = await p.$queryRawUnsafe(`select f.id, c.name ev, s.name sport, f.round from fixtures f join tournament_disciplines td on td.id=f.tournament_discipline_id join tournament_sports ts on ts.id=td.tournament_sport_id join sports s on s.id=ts.sport_id join tournaments t on t.id=ts.tournament_id join championships c on c.id=t.championship_id where c.slug like 'profile-demo-%' and f.status='completed' and f.locked_at is null order by c.start_date, s.name, f.stage_sequence, f.match_no`);
  console.log(`pass ${pass}: to lock ${fx.length}`);
  if (!fx.length) break;
  for (const f of fx) {
    const t = Date.now();
    try {
      const r = await fetch(`${API}/fixtures/${f.id}/lock`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(280000) });
      console.log(r.ok ? 'locked' : `FAIL ${r.status} ${(await r.text()).slice(0, 160)}`, f.ev, f.sport, f.round, `${((Date.now() - t) / 1000).toFixed(1)}s`);
    } catch (e: any) { console.log('SLOW, retry later', f.ev, f.sport, f.round, e.message.slice(0, 60)); }
  }
}
await p.$disconnect();
