import { describe, expect, it } from 'vitest';
import {
  GROWTH_COUNT_GROUPS, GROWTH_COUNT_KEYS, GROWTH_INLINE_METRICS, GROWTH_METRICS, GROWTH_METRIC_GROUPS, GROWTH_NORTH_STAR, growthCountWarnings, growthMetricCounts, addGrowthMonths, buildGrowthTimeline, growthFunnel, growthMetric,
  growthMetricChange, growthMetricValue, growthMilestoneSchema, growthMonthOf, growthMonthsBetween, growthSegments,
  growthSnapshotSchema, growthTargetPace, growthTargetSchema, isGrowthMilestoneOverdue, isGrowthMonth, type GrowthTarget,
  growthActivityDay, isGrowthActivityChange,
} from './growth.js';

const metric = (key: string) => growthMetric(key)!;

describe('growth months', () => {
  it('validates YYYY-MM keys', () => {
    expect(isGrowthMonth('2026-12')).toBe(true);
    expect(isGrowthMonth('2026-13')).toBe(false);
    expect(isGrowthMonth('2026-1')).toBe(false);
  });

  it('adds and counts months across a year end', () => {
    expect(addGrowthMonths('2026-11', 3)).toBe('2027-02');
    expect(addGrowthMonths('2027-01', -1)).toBe('2026-12');
    expect(growthMonthsBetween('2026-12', '2027-06')).toBe(6);
    expect(growthMonthOf(new Date(2026, 11, 31))).toBe('2026-12');
  });
});

describe('growth metrics', () => {
  it('has 20 raw counts, unique metric keys and active orgs as the north star', () => {
    expect(GROWTH_COUNT_KEYS).toHaveLength(20);
    expect(new Set(GROWTH_METRICS.map((m) => m.key)).size).toBe(GROWTH_METRICS.length);
    expect(metric(GROWTH_NORTH_STAR).count).toBe('host_orgs_active');
  });

  it('the scorecard groups hold every metric exactly once, except those shown inside another card', () => {
    expect(GROWTH_METRIC_GROUPS.flatMap((g) => g.keys).sort()).toEqual(GROWTH_METRICS.map((m) => m.key).filter((k) => !GROWTH_INLINE_METRICS.includes(k)).sort());
  });

  it('every metric reads a count or a ratio, and rates are percentages', () => {
    for (const m of GROWTH_METRICS) {
      expect(Boolean(m.count) !== Boolean(m.ratio)).toBe(true);
      expect(m.type === 'rate').toBe(m.unit === 'percent');
    }
  });

  it('computes rates from raw counts', () => {
    const counts = { matches_live: 30, matches_scored: 40, host_orgs_scored: 3, host_orgs_total: 4 };
    expect(growthMetricValue(metric('live_share'), counts)).toBe(0.75);
    expect(growthMetricValue(metric('activation'), counts)).toBe(0.75);
  });

  it('leaves a rate blank when a figure is missing or the base is zero', () => {
    expect(growthMetricValue(metric('repeat_rate'), { host_orgs_repeat: 1 })).toBeNull();
    // % of Active users: made a change / visited.
    expect(growthMetricValue(metric('change_share'), { mau: 30, users_visited: 120 })).toBe(0.25);
    expect(growthCountWarnings({ mau: 130, users_visited: 120 })).toEqual(['Active users (made a change) (130) is more than Users who visited (120)']);
    expect(growthMetricValue(metric('repeat_rate'), { host_orgs_repeat: 0, host_orgs_scored: 0 })).toBeNull();
  });

  it('reports change in points for rates and in units otherwise', () => {
    expect(growthMetricChange(metric('activation'), 0.5, 0.4)).toBeCloseTo(10);
    expect(growthMetricChange(metric('active_orgs'), 5, 2)).toBe(3);
    expect(growthMetricChange(metric('active_orgs'), 5, null)).toBeNull();
  });
});

describe('growth timeline', () => {
  it('is empty with no saved months', () => {
    expect(buildGrowthTimeline([])).toEqual([]);
  });

  it('carries a blank figure forward and marks it', () => {
    const t = buildGrowthTimeline([
      { month: '2026-12', counts: { host_orgs_active: 2, mau: 50 } },
      { month: '2027-01', counts: { host_orgs_active: 4, mau: null } },
    ]);
    expect(t[1].counts.host_orgs_active).toBe(4);
    expect(t[1].counts.mau).toBe(50);
    expect(t[1].carried).toEqual(['mau']);
    expect(t[1].missing).toBe(false);
  });

  it('fills an unsaved month in between and marks it missing', () => {
    const t = buildGrowthTimeline([
      { month: '2027-03', counts: { host_orgs_active: 6 } },
      { month: '2027-01', counts: { host_orgs_active: 3 } },
    ]);
    expect(t.map((m) => m.month)).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(t[1]).toMatchObject({ missing: true, counts: { host_orgs_active: 3 } });
    expect(t[2].counts.host_orgs_active).toBe(6);
  });

  it('leaves a figure with no earlier value blank, not carried', () => {
    const [m] = buildGrowthTimeline([{ month: '2026-12', counts: {} }]);
    expect(m.counts.mrr).toBeNull();
    expect(m.carried).toEqual([]);
  });

  it('runs through a later month when asked', () => {
    const t = buildGrowthTimeline([{ month: '2026-12', counts: { host_orgs_active: 2 } }], '2027-02');
    expect(t.map((m) => m.month)).toEqual(['2026-12', '2027-01', '2027-02']);
    expect(t[2]).toMatchObject({ missing: true, counts: { host_orgs_active: 2 } });
  });
});

describe('growth target pace', () => {
  const target: GrowthTarget = { metric: 'active_orgs', baseline_value: 2, baseline_month: '2026-12', target_value: 14, target_month: '2027-06' };

  it('expects a straight line from baseline to target', () => {
    expect(growthTargetPace(target, 8, '2027-03').expected).toBe(8);
  });

  it('is on pace at or above the line, behind below it, hit at the target', () => {
    expect(growthTargetPace(target, 8, '2027-03').status).toBe('on_pace');
    expect(growthTargetPace(target, 7, '2027-03').status).toBe('behind');
    expect(growthTargetPace(target, 14, '2027-03').status).toBe('hit');
  });

  it('shows progress from baseline to target', () => {
    expect(growthTargetPace(target, 8, '2027-03').progress).toBe(0.5);
  });

  it('stops the line at the target month and before the baseline', () => {
    expect(growthTargetPace(target, 10, '2027-09').expected).toBe(14);
    expect(growthTargetPace(target, 2, '2026-10').expected).toBe(2);
  });

  it('has no status without a value', () => {
    expect(growthTargetPace(target, null, '2027-03')).toMatchObject({ status: 'no_data', progress: null });
  });

  it('handles a target set in its own month', () => {
    const same = { ...target, baseline_month: '2027-06' };
    expect(growthTargetPace(same, 10, '2027-06')).toMatchObject({ expected: 14, status: 'behind' });
  });

  it('handles a target equal to its baseline', () => {
    const flat = { ...target, baseline_value: 14 };
    expect(growthTargetPace(flat, 14, '2027-03')).toMatchObject({ status: 'hit', progress: 1 });
  });
});

describe('growth funnel and segments', () => {
  it('converts each step over the one before it', () => {
    const steps = growthFunnel({ host_orgs_total: 10, host_orgs_with_event: 5, host_orgs_scored: 4, host_orgs_repeat: 1 });
    expect(steps.map((s) => s.conversion)).toEqual([null, 0.5, 0.8, 0.25]);
  });

  it('leaves a conversion blank without a base', () => {
    expect(growthFunnel({ host_orgs_total: 0, host_orgs_with_event: 0 })[1].conversion).toBeNull();
  });

  it('gives each segment its share of the total', () => {
    const s = growthSegments({ segment_college: 3, segment_corporate: 1, segment_school: 0, segment_other: null });
    expect(s.map((x) => x.share)).toEqual([0.75, 0.25, 0, null]);
  });
});

describe('growth entry form', () => {
  it('groups every figure exactly once', () => {
    expect(GROWTH_COUNT_GROUPS.flatMap((g) => g.keys).sort()).toEqual([...GROWTH_COUNT_KEYS].sort());
  });

  it('warns when a part is larger than its whole, and only then', () => {
    expect(growthCountWarnings({ matches_live: 12, matches_scored: 10 })).toEqual(['Matches scored live (12) is more than Matches scored this month (10)']);
    expect(growthCountWarnings({ matches_live: 10, matches_scored: 10, host_orgs_total: null, host_orgs_active: 3 })).toEqual([]);
  });

  it('lists the figures a metric reads', () => {
    expect(growthMetricCounts(metric('live_share'))).toEqual(['matches_live', 'matches_scored']);
    expect(growthMetricCounts(metric('mau'))).toEqual(['mau']);
  });
});

describe('growth milestones', () => {
  it('is overdue past its due date unless done', () => {
    expect(isGrowthMilestoneOverdue({ due_date: '2026-12-10', status: 'in_progress' }, '2026-12-17')).toBe(true);
    expect(isGrowthMilestoneOverdue({ due_date: '2026-12-10', status: 'done' }, '2026-12-17')).toBe(false);
    expect(isGrowthMilestoneOverdue({ due_date: '2026-12-17', status: 'planned' }, '2026-12-17')).toBe(false);
  });
});

describe('growth input schemas', () => {
  it('accepts blanks and rupee amounts, rejects fractions, negatives and unknown figures', () => {
    expect(growthSnapshotSchema.safeParse({ month: '2026-12', counts: { host_orgs_active: 2, mau: null, mrr: 4999.5 } }).success).toBe(true);
    expect(growthSnapshotSchema.safeParse({ month: '2026-12', counts: { host_orgs_active: 2.5 } }).success).toBe(false);
    expect(growthSnapshotSchema.safeParse({ month: '2026-12', counts: { mau: -1 } }).success).toBe(false);
    expect(growthSnapshotSchema.safeParse({ month: '2026-12', counts: { rate: 1 } }).success).toBe(false);
    expect(growthSnapshotSchema.safeParse({ month: 'Dec 2026', counts: {} }).success).toBe(false);
  });

  it('only takes targets for known metrics', () => {
    expect(growthTargetSchema.safeParse({ metric: 'active_orgs', target_value: 10, target_month: '2027-06' }).success).toBe(true);
    expect(growthTargetSchema.safeParse({ metric: 'nope', target_value: 10, target_month: '2027-06' }).success).toBe(false);
  });

  it('defaults a new milestone to planned', () => {
    const r = growthMilestoneSchema.parse({ title: 'Sportivo 2027 live', area: 'Events', due_date: '2027-02-01' });
    expect(r.status).toBe('planned');
  });
});

describe('user activity', () => {
  it('counts real changes, not reads, sign-in or notification reads', () => {
    expect(isGrowthActivityChange('PATCH', '/me/identity')).toBe(true);
    expect(isGrowthActivityChange('POST', '/championships')).toBe(true);
    expect(isGrowthActivityChange('DELETE', '/teams/abc')).toBe(true);
    expect(isGrowthActivityChange('GET', '/me/identity')).toBe(false);
    expect(isGrowthActivityChange('POST', '/auth/login')).toBe(false);
    expect(isGrowthActivityChange('POST', '/notifications/mark-seen')).toBe(false);
    expect(isGrowthActivityChange('POST', '/notifications/123/read')).toBe(false);
    expect(isGrowthActivityChange('POST', '/notifications/123/reactions')).toBe(true);
  });
  it('uses the India calendar day', () => {
    expect(growthActivityDay(new Date('2026-12-21T19:00:00Z'))).toBe('2026-12-22');
    expect(growthActivityDay(new Date('2026-12-21T18:00:00Z'))).toBe('2026-12-21');
  });
});
