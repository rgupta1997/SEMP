import type { NextFunction, Request, Response } from 'express';
import { growthActivityDay, isGrowthActivityChange } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';

/**
 * Records that a signed-in user used EOS today, and whether they changed something
 * (user_activity_days, behind the growth dashboard's "Active users"). Mount after requireAuth.
 * One DB write per user per day, plus one more the first time they change something.
 */
export function trackUserActivity(prisma: Prisma) {
  // What this process already wrote today: user id -> wrote. Cleared when the day changes.
  let today = '';
  const seen = new Map<string, boolean>();
  let warned = false;

  const record = async (userId: string, day: string, wrote: boolean) => {
    await prisma.$executeRaw`
      insert into user_activity_days (user_id, day, wrote) values (${userId}::uuid, ${day}::date, ${wrote})
      on conflict (user_id, day) do update set wrote = true where ${wrote} and not user_activity_days.wrote`;
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return next();
    const method = req.method, path = req.path;
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      const day = growthActivityDay(new Date());
      if (day !== today) { today = day; seen.clear(); }
      const wrote = isGrowthActivityChange(method, path);
      const had = seen.get(user.id);
      if (had === true || (had === false && !wrote)) return;
      seen.set(user.id, wrote);
      // Never fails the request; a missed row is retried on the user's next request.
      record(user.id, day, wrote).catch((e) => {
        if (seen.get(user.id) === wrote) seen.delete(user.id);
        if (!warned) { warned = true; console.warn('[activity] could not record user activity:', (e as Error).message); }
      });
    });
    next();
  };
}
