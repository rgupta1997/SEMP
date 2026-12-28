import { describe, expect, it } from 'vitest';
import { SPORT_TITLES_SCOPE } from '@semp/shared';
import { readTitleTally } from './title-tally.service.js';

// Athletics with Men's and Women's tables: Overall adds every event, each gender table its
// own events, a mixed relay counts toward Overall only, and nothing pays title points.
const MEN = '11111111-1111-4111-8111-111111111111';
const WOMEN = '22222222-2222-4222-8222-222222222222';
const MIXED = '33333333-3333-4333-8333-333333333333';
const SPORT = 'sport-ath';

const draw = (disciplineId: string, name: string, standings: Array<{ orgId: string; points: number; gold?: number }>) => ({
  id: `draw-${disciplineId}`, discipline_id: disciplineId, format_id: null, display_order: 0,
  disciplines: { name, entry_type: 'team' },
  tournament_sports: { sport_id: SPORT, format_id: null, sports: { name: 'Athletics' } },
  fixtures: [{ status: 'completed', live_state: { eventStandings: standings } }],
});

const db = (config: object) => ({
  standings_rules: { findMany: async () => [{ scope_type: SPORT_TITLES_SCOPE, scope_id: SPORT, config }] },
  tournament_formats: { findMany: async () => [] },
  tournament_disciplines: {
    findMany: async () => [
      draw(MEN, "Men's 100m", [{ orgId: 'a', points: 5, gold: 1 }, { orgId: 'b', points: 3 }]),
      draw(WOMEN, "Women's 100m", [{ orgId: 'b', points: 5, gold: 1 }]),
      draw(MIXED, 'Mixed 4x400m Relay', [{ orgId: 'b', points: 5, gold: 1 }, { orgId: 'a', points: 3 }]),
    ],
  },
  organizations: { findMany: async () => [{ id: 'a', name: 'College A', short_name: null }, { id: 'b', name: 'College B', short_name: null }] },
}) as any;

const totals = (t: { rows: Array<{ name: string; total: number }> }) => Object.fromEntries(t.rows.map((r) => [r.name, r.total]));

describe("athletics Men's and Women's tables", () => {
  it('shows Overall, Men\'s and Women\'s, with raw event points and no title points', async () => {
    const { sports: [ath] } = await readTitleTally(db({ enabled: true, convert: false, events: { [MEN]: 'men', [WOMEN]: 'women', [MIXED]: 'sport' } }), 'evt');
    expect(ath.titles_on).toBe(false);
    expect(ath.categories_on).toBe(true);
    expect(ath.titles.map((t) => t.label)).toEqual(['Overall', "Men's", "Women's"]);
    const [overall, men, women] = ath.titles;
    expect(totals(overall)).toEqual({ 'College A': 8, 'College B': 13 });
    expect(overall.events.map((e) => e.name)).toEqual(["Men's 100m", "Women's 100m", 'Mixed 4x400m Relay']);
    expect(totals(men)).toEqual({ 'College A': 5, 'College B': 3 });
    expect(totals(women)).toEqual({ 'College B': 5 });
    expect(ath.titles.flatMap((t) => t.rows).every((r) => r.title_points === null)).toBe(true);
  });

  it('switched off: one Whole sport table, as before', async () => {
    const { sports: [ath] } = await readTitleTally(db({ enabled: false, convert: false, events: { [MEN]: 'men' } }), 'evt');
    expect(ath.categories_on).toBe(false);
    expect(ath.titles.map((t) => t.label)).toEqual(['Whole sport']);
  });
});
