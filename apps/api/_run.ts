import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
const p = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL } } });
const file = process.argv[2];
const sql = readFileSync(file, 'utf8');
// Split only for the cleanup file (function + DO): statements end with "$f$;" or "$$;".
const parts = sql.split(/(?<=\$f\$;|\$\$;)\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)*$/.test(s));
const t = Date.now();
for (const s of parts) await p.$executeRawUnsafe(s);
console.log('ran', parts.length, 'statement(s) in', Date.now() - t, 'ms');
const r: any[] = await p.$queryRawUnsafe(`select (select count(*)::int from users where email like '%@profiledemo.test') users, (select count(*)::int from championships where slug like 'profile-demo-%') events, (select count(*)::int from fixtures f join tournament_disciplines td on td.id=f.tournament_discipline_id join tournament_sports ts on ts.id=td.tournament_sport_id join tournaments t on t.id=ts.tournament_id join championships c on c.id=t.championship_id where c.slug like 'profile-demo-%') fixtures, (select count(*)::int from fixture_awards a join users u on u.id=a.recipient_user_id where u.email='arjun@profiledemo.test') awards`);
console.log(JSON.stringify(r[0]));
await p.$disconnect();
