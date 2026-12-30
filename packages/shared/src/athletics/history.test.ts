import { describe, expect, it } from 'vitest';
import { ATHLETICS_EVENTS } from './catalogue';
import { heatChanges, type HeatSnapshot, type HeatSnapshotRow } from './history';

const ev = (key: string) => ATHLETICS_EVENTS.find((e) => e.key === key)!;
const row = (o: Partial<HeatSnapshotRow>): HeatSnapshotRow => ({ resultId: 'r1', entryId: 'e1', name: 'Aarav', value: null, status: null, statusNote: null, windTenths: null, attempts: [], legs: [], ...o });
const snap = (rows: HeatSnapshotRow[], o: Partial<HeatSnapshot> = {}): HeatSnapshot => ({ rows, windTenths: null, heightsCm: [], jumpOff: null, ...o });
const names = (id: string) => ({ u1: 'Kabir', u2: 'Rohan' } as Record<string, string>)[id] ?? id;

describe('heatChanges', () => {
  it('reports a corrected time and status in readable units', () => {
    const c = heatChanges(ev('100m'), snap([row({ value: 10850 })]), snap([row({ value: 10910, status: null })]), names);
    expect(c).toEqual([{ athlete: 'Aarav', field: 'Time', from: '10.85', to: '10.91' }]);
    const d = heatChanges(ev('100m'), snap([row({ value: 10850 })]), snap([row({ value: 10850, status: 'DQ', statusNote: 'Lane' })]), names);
    expect(d.map((x) => `${x.field}: ${x.from} -> ${x.to}`)).toEqual(['Status: - -> DQ', 'Status note: - -> Lane']);
  });

  it('reports a changed throw by attempt number', () => {
    const before = snap([row({ attempts: [{ seq: 1, outcome: 'mark', cm: 1200, height_cm: null, wind_tenths: null }, { seq: 2, outcome: 'foul', cm: null, height_cm: null, wind_tenths: null }] })]);
    const after = snap([row({ attempts: [{ seq: 1, outcome: 'mark', cm: 1200, height_cm: null, wind_tenths: null }, { seq: 2, outcome: 'mark', cm: 1240, height_cm: null, wind_tenths: null }] })]);
    expect(heatChanges(ev('sp'), before, after, names)).toEqual([{ athlete: 'Aarav', field: 'Attempt 2', from: 'foul', to: '12.40 m' }]);
  });

  it('reports high jump tries per height, bar heights, relay legs and the jump-off', () => {
    const t = (h: number, o: 'O' | 'X') => ({ seq: 1, outcome: o, cm: null, height_cm: h, wind_tenths: null });
    const hj = heatChanges(ev('hj'),
      snap([row({ attempts: [t(180, 'O')] })], { heightsCm: [180] }),
      snap([row({ attempts: [t(180, 'X'), t(180, 'O')] })], { heightsCm: [180, 185], jumpOff: { heights_cm: [182], tries: { e1: ['O'] } } }), names);
    expect(hj.map((x) => `${x.field}: ${x.from} -> ${x.to}`)).toEqual(['Bar heights: 1.80 -> 1.80, 1.85', 'At 1.80 m: O -> XO', 'Jump-off: - -> 1.82 O']);
    const relay = heatChanges(ev('4x100'), snap([row({ legs: [{ leg_no: 2, user_id: 'u1' }] })]), snap([row({ legs: [{ leg_no: 2, user_id: 'u2' }] })]), names);
    expect(relay).toEqual([{ athlete: 'Aarav', field: 'Leg 2', from: 'Kabir', to: 'Rohan' }]);
  });

  it('reports nothing when nothing changed', () => {
    expect(heatChanges(ev('100m'), snap([row({ value: 10850 })]), snap([row({ value: 10850 })]), names)).toEqual([]);
  });
});
