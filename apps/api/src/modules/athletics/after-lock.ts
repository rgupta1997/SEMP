// What a locked race sets off once its lock has committed: recording any drawing of
// lots, then drawing the next round from the qualifiers. Best-effort: the lock stands.
import type { Request } from 'express';
import { ROUND_LABEL, type AthleticsRoundType } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { AUDIT_ACTIONS, audit, auditSystem } from '../iam/audit.service.js';
import { assignMatchNos } from '../fixtures/match-no.js';
import { drawRound, loadDraw, loadRound } from './athletics.service.js';
import type { AthleticsLockOutcome } from './progression.service.js';

async function names(prisma: Prisma, entryIds: string[]): Promise<string> {
  if (!entryIds.length) return '';
  const rows = await prisma.$queryRaw<Array<{ name: string }>>`
    select coalesce(u.name, tm.name) as name
      from athletics_entries e join team_entries te on te.id = e.team_entry_id join teams tm on tm.id = te.team_id
      left join users u on u.id = e.user_id
     where e.id = any(${entryIds}::uuid[]) order by 1`;
  return rows.map((r) => r.name).join(', ');
}

export async function afterAthleticsLock(prisma: Prisma, req: Request | null, fixtureId: string, outcome: AthleticsLockOutcome): Promise<void> {
  if (!outcome.nextRoundId) return;
  try {
    const round = await loadRound(prisma, outcome.nextRoundId);
    const ctx = await loadDraw(prisma, round.tournament_discipline_id);
    const record = (entry: Parameters<typeof auditSystem>[1]) => (req ? audit(prisma, req, entry) : auditSystem(prisma, entry));
    const target = { type: 'tournament_disciplines', id: ctx.id, label: ctx.disciplineName };
    if (outcome.byLots.length) {
      const [won, lost] = await Promise.all([names(prisma, outcome.byLots), names(prisma, outcome.lostLots)]);
      await record({
        action: AUDIT_ACTIONS.athleticsQualifiersDrawnByLot, target, championshipId: ctx.championshipId,
        summary: `Tie for the last qualifying place in ${ctx.disciplineName}: ${won} went through by drawing lots, ${lost} did not`,
        diff: { through: { from: null, to: won }, out: { from: null, to: lost } },
      });
    }
    if (round.athletics_heats.length) return;
    const drawn = await drawRound(prisma, ctx, round, 'seeded');
    const label = ROUND_LABEL[round.round_type as AthleticsRoundType].toLowerCase();
    await record({
      action: AUDIT_ACTIONS.athleticsNextRoundDrawn, target, championshipId: ctx.championshipId,
      summary: `Drew the ${label} of ${ctx.disciplineName} from ${outcome.qualifiers} qualifiers (${drawn.races} race${drawn.races === 1 ? '' : 's'}), ready to publish`,
      diff: { fixture: { from: null, to: fixtureId } },
    });
  } catch (err) {
    console.error(`[athletics] next round not drawn after locking fixture ${fixtureId}:`, err);
  }
}

/** Reopening cleared the next round's races: renumber the event's matches. */
export async function afterAthleticsReopen(prisma: Prisma, championshipId: string | null): Promise<void> {
  if (!championshipId) return;
  try { await assignMatchNos(prisma, championshipId); } catch (err) { console.error('[athletics] match numbers not refreshed after a reopen:', err); }
}
