import { cleanHiddenSections, type HideableEventSection } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { BusinessRuleError } from '../../shared/errors.js';

// championships.hidden_sections (migration 040), read and written on its own so the rest
// of the app never selects it: until the migration is applied, nothing is hidden and
// every event still loads.
const missingColumn = (e: unknown) => /hidden_sections/.test(String((e as Error)?.message)) && /does not exist/.test(String((e as Error)?.message));

export async function readHiddenSections(db: Prisma, championshipId: string): Promise<HideableEventSection[]> {
  try {
    const rows = await db.$queryRaw<Array<{ hidden_sections: string[] | null }>>`
      select hidden_sections from championships where id = ${championshipId}::uuid`;
    return cleanHiddenSections(rows[0]?.hidden_sections);
  } catch (e) {
    if (missingColumn(e)) return [];
    throw e;
  }
}

export async function writeHiddenSections(db: Prisma, championshipId: string, keys: HideableEventSection[]): Promise<void> {
  try {
    await db.$executeRaw`update championships set hidden_sections = ${keys}::text[] where id = ${championshipId}::uuid`;
  } catch (e) {
    if (missingColumn(e)) throw new BusinessRuleError('Hiding sections needs database migration 040 (event_hidden_sections) first.');
    throw e;
  }
}
