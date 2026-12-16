import type { Prisma } from '../../infra/prisma.js';
import { firstFree, freeNameCandidates, slugOf } from '../../shared/free-name.js';
import { managedChampionshipIds } from './manage-access.js';

// At most this many of the user's same-name events are listed back.
const SAME_NAME_SHOWN = 3;

/**
 * Is this web address free, and if not, the nearest free one. Web addresses are
 * unique across every event; names are not, so a same-name event of the user's
 * own is only a heads-up. `excludeId` is the draft being edited.
 */
export async function checkEventAddress(prisma: Prisma, q: { slug: string; name?: string; userId: string; excludeId?: string }) {
  const base = slugOf(q.slug);
  const notSelf = q.excludeId ? { not: q.excludeId } : undefined;
  const rows = await prisma.championships.findMany({
    where: { slug: { in: freeNameCandidates(base) }, ...(notSelf ? { id: notSelf } : {}) },
    select: { slug: true },
  });
  const taken = rows.map((r) => r.slug);
  const available = !taken.some((t) => t.toLowerCase() === base);
  const name = q.name?.trim();
  const sameName = name
    ? await prisma.championships.findMany({
      where: { id: { in: await managedChampionshipIds(prisma, q.userId), ...(notSelf ?? {}) }, name: { equals: name, mode: 'insensitive' } },
      select: { id: true, name: true, status: true, start_date: true }, orderBy: { start_date: 'desc' }, take: SAME_NAME_SHOWN,
    })
    : [];
  return { slug: base, available, suggestion: available ? base : firstFree(base, taken), same_name: sameName };
}
