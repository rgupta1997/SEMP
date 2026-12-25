// What changed in a race between two saves, in words an organiser can read. Used for the
// correction history once a race has been locked: athlete, field, old value -> new value.
import type { AthleticsEventDef } from './catalogue.js';
import type { JumpOff, StoredAttempt } from './heat.js';
import { formatMetres, formatRaceTime, formatWind } from './marks.js';

export interface HeatSnapshotRow {
  resultId: string; entryId: string; name: string;
  value: number | null; status: string | null; statusNote: string | null; windTenths: number | null;
  attempts: StoredAttempt[]; legs: Array<{ leg_no: number; user_id: string }>;
}
export interface HeatSnapshot { rows: HeatSnapshotRow[]; windTenths: number | null; heightsCm: number[]; jumpOff: JumpOff | null }
/** athlete is null for a race-wide change (wind, bar heights). */
export interface HeatChange { athlete: string | null; field: string; from: string; to: string }

const NONE = '-';
const wind = (t: number | null) => (t == null ? NONE : `${formatWind(t)} m/s`);
const attemptText = (a: StoredAttempt | undefined) =>
  !a ? NONE : a.outcome === 'mark' ? `${formatMetres(a.cm!)} m${a.wind_tenths != null ? ` (${formatWind(a.wind_tenths)})` : ''}` : a.outcome === 'foul' ? 'foul' : a.outcome === 'pass' ? 'pass' : a.outcome;
/** High jump / pole vault: the tries at each height, like "XO". */
const triesByHeight = (list: StoredAttempt[]) => {
  const m = new Map<number, string>();
  for (const a of list) if (a.height_cm != null) m.set(a.height_cm, (m.get(a.height_cm) ?? '') + a.outcome);
  return m;
};
const jumpOffText = (jo: JumpOff | null, id: string) =>
  !jo ? NONE : jo.heights_cm.map((h, i) => `${formatMetres(h)} ${jo.tries[id]?.[i] ?? NONE}`).join(', ') || NONE;

export function heatChanges(event: Pick<AthleticsEventDef, 'group' | 'scoringType'>, before: HeatSnapshot, after: HeatSnapshot, runner: (userId: string) => string): HeatChange[] {
  const out: HeatChange[] = [];
  const add = (athlete: string | null, field: string, from: string, to: string) => { if (from !== to) out.push({ athlete, field, from, to }); };
  const height = event.scoringType === 'HEIGHT_PROGRESSION';
  add(null, 'Race wind', wind(before.windTenths), wind(after.windTenths));
  add(null, 'Bar heights', before.heightsCm.map(formatMetres).join(', ') || NONE, after.heightsCm.map(formatMetres).join(', ') || NONE);
  const old = new Map(before.rows.map((r) => [r.resultId, r]));
  for (const a of after.rows) {
    const b = old.get(a.resultId);
    if (!b) continue;
    if (event.group === 'track') add(a.name, 'Time', b.value == null ? NONE : formatRaceTime(b.value, 'fully_automatic'), a.value == null ? NONE : formatRaceTime(a.value, 'fully_automatic'));
    add(a.name, 'Status', b.status ?? NONE, a.status ?? NONE);
    add(a.name, 'Status note', b.statusNote ?? NONE, a.statusNote ?? NONE);
    add(a.name, 'Wind', wind(b.windTenths), wind(a.windTenths));
    if (height) {
      const bt = triesByHeight(b.attempts), at = triesByHeight(a.attempts);
      for (const h of [...new Set([...bt.keys(), ...at.keys()])].sort((x, y) => x - y)) add(a.name, `At ${formatMetres(h)} m`, bt.get(h) ?? NONE, at.get(h) ?? NONE);
    } else {
      for (let i = 0; i < Math.max(b.attempts.length, a.attempts.length); i++) add(a.name, `Attempt ${i + 1}`, attemptText(b.attempts[i]), attemptText(a.attempts[i]));
    }
    const legName = (list: HeatSnapshotRow['legs'], n: number) => { const l = list.find((x) => x.leg_no === n); return l ? runner(l.user_id) : NONE; };
    for (const n of [...new Set([...b.legs, ...a.legs].map((l) => l.leg_no))].sort()) add(a.name, `Leg ${n}`, legName(b.legs, n), legName(a.legs, n));
  }
  if (height) {
    const ids = new Set([...Object.keys(before.jumpOff?.tries ?? {}), ...Object.keys(after.jumpOff?.tries ?? {})]);
    const nameOf = new Map(after.rows.map((r) => [r.entryId, r.name]));
    for (const id of ids) add(nameOf.get(id) ?? 'Athlete', 'Jump-off', jumpOffText(before.jumpOff, id), jumpOffText(after.jumpOff, id));
  }
  return out;
}

/** One line of a race's correction history, as the history route returns it. */
export interface HeatHistoryEntry {
  id: string; at: string; by: string;
  kind: 'reopened' | 'locked' | 'corrected';
  reason: string | null; changes: HeatChange[];
}
