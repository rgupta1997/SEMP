import type { EntryRules } from '../../tournaments/domain/entry-rules.js';

export interface EventEntryCap { draw: string; rules: EntryRules }

/**
 * Why one more player can't join this team's squad in this event, or null.
 * Every draw the team plays in this event must have room: the squad is shared, so
 * a player added for one draw is on the roster for all of them.
 */
export function eventSquadFullReason(caps: EventEntryCap[], current: number, teamName: string): string | null {
  const full = caps.find((c) => current + 1 > c.rules.squad_max);
  if (!full) return null;
  return `${teamName} already has ${current} players, and ${full.draw} allows at most ${full.rules.squad_max}. Raise Squad max on that draw first.`;
}

/** What the search box holds: a phone number, an email, or part of a name. */
export type PlayerQuery =
  | { kind: 'phone'; value: string }
  | { kind: 'email'; value: string }
  | { kind: 'name'; value: string }
  | { kind: 'too_short'; hint: string };

export function readPlayerQuery(raw: string, minName: number): PlayerQuery {
  const q = raw.trim();
  if (q.includes('@')) return { kind: 'email', value: q.toLowerCase() };
  const digits = q.replace(/\D/g, '');
  // Mostly digits: a phone number, matched only in full so a partial number reveals nobody.
  if (digits.length && digits.length >= q.replace(/[\s()+-]/g, '').length) {
    return digits.length >= 10 ? { kind: 'phone', value: digits } : { kind: 'too_short', hint: 'Type the full 10-digit phone number.' };
  }
  return q.length >= minName ? { kind: 'name', value: q } : { kind: 'too_short', hint: `Type at least ${minName} letters of the name.` };
}
