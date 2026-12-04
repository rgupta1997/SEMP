import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
const p = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL } }, log: [{ emit: 'event', level: 'info' }] });
const sql = readFileSync(process.argv[2], 'utf8');
const t = Date.now();
await p.$executeRawUnsafe(sql);
console.log('ran in', Date.now() - t, 'ms');
const r: any[] = await p.$queryRawUnsafe(`select c.name ev, s.name sport, count(*)::int fx, count(*) filter (where f.status='completed')::int scored, count(*) filter (where f.status='scheduled')::int upcoming,
  sum(jsonb_array_length(coalesce(f.live_state->'manualEvents','[]'::jsonb)))::int events
  from fixtures f join tournament_disciplines td on td.id=f.tournament_discipline_id join tournament_sports ts on ts.id=td.tournament_sport_id join sports s on s.id=ts.sport_id join tournaments t on t.id=ts.tournament_id join championships c on c.id=t.championship_id where c.slug like 'profile-demo-%' group by 1,2 order by 1,2`);
console.table(r);
await p.$disconnect();
