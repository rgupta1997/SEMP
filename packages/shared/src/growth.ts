import { z } from 'zod';

/**
 * EOS growth dashboard (super admin): month-end raw counts, the metrics derived from them,
 * target pace and milestones. Rates are always computed here, never typed in.
 */

/** Month key, YYYY-MM. */
export type GrowthMonth = string;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isGrowthMonth = (v: unknown): v is GrowthMonth => typeof v === 'string' && MONTH_RE.test(v);

const monthIndex = (m: GrowthMonth): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const fromIndex = (i: number): GrowthMonth => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

export const growthMonthOf = (d: Date): GrowthMonth => fromIndex(d.getFullYear() * 12 + d.getMonth());
export const addGrowthMonths = (m: GrowthMonth, n: number): GrowthMonth => fromIndex(monthIndex(m) + n);
/** Whole months from a to b (negative when b is earlier). */
export const growthMonthsBetween = (a: GrowthMonth, b: GrowthMonth): number => monthIndex(b) - monthIndex(a);

// ---------- Raw counts ----------

/** The month-end figures: filled from EOS, checked and saved by a super admin. */
export const GROWTH_COUNT_KEYS = [
  'host_orgs_total', 'host_orgs_with_event', 'host_orgs_scored', 'host_orgs_repeat', 'host_orgs_active',
  'participating_orgs', 'events_run', 'players_total', 'players_multi_event', 'new_users', 'mau', 'users_visited',
  'matches_scored', 'matches_live', 'certificates', 'paid_orgs', 'mrr',
  'segment_college', 'segment_corporate', 'segment_school', 'segment_other',
] as const;
export type GrowthCountKey = (typeof GROWTH_COUNT_KEYS)[number];

/** Blank (null) means not entered; the timeline carries the previous month forward. */
export type GrowthCounts = Partial<Record<GrowthCountKey, number | null>>;

export const GROWTH_COUNT_LABELS: Record<GrowthCountKey, string> = {
  host_orgs_total: 'Organisations on EOS',
  host_orgs_with_event: 'Orgs that created an event',
  host_orgs_scored: 'Host orgs (completed a match)',
  host_orgs_repeat: 'Host orgs with 2+ events',
  host_orgs_active: 'Active orgs this month',
  participating_orgs: 'Participating orgs',
  events_run: 'Events run this month',
  players_total: 'Player profiles',
  players_multi_event: 'Players in 2+ events',
  new_users: 'New users',
  mau: 'Active users (made a change)',
  users_visited: 'Users who visited',
  matches_scored: 'Matches scored this month',
  matches_live: 'Matches scored live',
  certificates: 'Certificates issued this month',
  paid_orgs: 'Paying orgs',
  mrr: 'EOS MRR (₹, incl. GST)',
  segment_college: 'Colleges and universities',
  segment_corporate: 'Corporates',
  segment_school: 'Schools',
  segment_other: 'Organisers and other',
};

/** How the monthly entry form groups the figures. */
export const GROWTH_COUNT_GROUPS: ReadonlyArray<{ title: string; keys: readonly GrowthCountKey[] }> = [
  { title: 'Organisations', keys: ['host_orgs_total', 'host_orgs_with_event', 'host_orgs_scored', 'host_orgs_repeat', 'host_orgs_active', 'participating_orgs'] },
  { title: 'Activity this month', keys: ['events_run', 'matches_scored', 'matches_live', 'certificates'] },
  { title: 'Players', keys: ['players_total', 'players_multi_event', 'new_users', 'users_visited', 'mau'] },
  { title: 'Revenue', keys: ['paid_orgs', 'mrr'] },
  { title: 'Segment mix (all organisations)', keys: ['segment_college', 'segment_corporate', 'segment_school', 'segment_other'] },
];

/** A part can't exceed its whole: [part, whole]. Shown as warnings on entry, not enforced. */
export const GROWTH_COUNT_CHECKS: ReadonlyArray<[GrowthCountKey, GrowthCountKey]> = [
  ['host_orgs_with_event', 'host_orgs_total'],
  ['host_orgs_scored', 'host_orgs_with_event'],
  ['host_orgs_repeat', 'host_orgs_scored'],
  ['host_orgs_active', 'host_orgs_total'],
  ['matches_live', 'matches_scored'],
  ['players_multi_event', 'players_total'],
  ['mau', 'users_visited'],
  ['paid_orgs', 'host_orgs_total'],
];

/** Figures where a part is larger than its whole. */
export function growthCountWarnings(counts: GrowthCounts): string[] {
  return GROWTH_COUNT_CHECKS.flatMap(([part, whole]) => {
    const a = counts[part];
    const b = counts[whole];
    return a != null && b != null && a > b ? [`${GROWTH_COUNT_LABELS[part]} (${a}) is more than ${GROWTH_COUNT_LABELS[whole]} (${b})`] : [];
  });
}

/** Who and what the counts include, from the product note. */
export const GROWTH_COUNTING_RULES: readonly string[] = [
  'Organisations on EOS counts every org with a workspace; the funnel and segment mix start from it.',
  'A host org is one that hosts an event and has completed at least one match in it.',
  "Participating orgs are orgs competing in a host's event; they are also counted in Organisations on EOS.",
];

// ---------- Metrics ----------

export const GROWTH_METRIC_TYPES = ['monthly', 'cumulative', 'rate', 'point'] as const;
export type GrowthMetricType = (typeof GROWTH_METRIC_TYPES)[number];
export type GrowthUnit = 'count' | 'percent' | 'inr';

export interface GrowthMetric {
  key: string;
  label: string;
  type: GrowthMetricType;
  unit: GrowthUnit;
  definition: string;
  why: string;
  /** Plain count, or a ratio of two counts (a 0-1 fraction). */
  count?: GrowthCountKey;
  ratio?: [GrowthCountKey, GrowthCountKey];
}

export const GROWTH_NORTH_STAR = 'active_orgs';

export const GROWTH_METRICS: readonly GrowthMetric[] = [
  { key: 'active_orgs', label: 'Active organisations', type: 'monthly', unit: 'count', count: 'host_orgs_active',
    definition: 'Orgs that completed a match or paid a subscription fee this month', why: 'North star: real institutional usage' },
  { key: 'orgs_on_eos', label: 'Organisations on EOS', type: 'cumulative', unit: 'count', count: 'host_orgs_total',
    definition: 'Orgs with a workspace', why: 'Reach and top of the funnel' },
  { key: 'events_run', label: 'Events run', type: 'monthly', unit: 'count', count: 'events_run',
    definition: 'Events live or completed this month', why: 'Volume of organised activity' },
  { key: 'matches_scored', label: 'Matches scored', type: 'monthly', unit: 'count', count: 'matches_scored',
    definition: 'Matches with a result this month', why: 'Depth of use per event' },
  { key: 'live_share', label: 'Scored live at venue', type: 'rate', unit: 'percent', ratio: ['matches_live', 'matches_scored'],
    definition: 'Live-scored matches ÷ all scored matches', why: 'Trust in the core match-day workflow that replaces spreadsheets and WhatsApp' },
  { key: 'activation', label: 'Org activation', type: 'rate', unit: 'percent', ratio: ['host_orgs_scored', 'host_orgs_total'],
    definition: 'Orgs that scored a match ÷ all orgs', why: 'Whether sign-ups reach first value' },
  { key: 'repeat_rate', label: 'Repeat organisations', type: 'rate', unit: 'percent', ratio: ['host_orgs_repeat', 'host_orgs_scored'],
    definition: 'Orgs with 2+ events ÷ orgs that scored a match', why: 'The honest retention signal for an event product' },
  { key: 'player_profiles', label: 'Player profiles', type: 'cumulative', unit: 'count', count: 'players_total',
    definition: 'Users on a team or squad in at least one event', why: 'Size of the participation graph' },
  { key: 'multi_event_share', label: 'Players in 2+ events', type: 'rate', unit: 'percent', ratio: ['players_multi_event', 'players_total'],
    definition: 'Players with 2+ events ÷ all profiles', why: 'Whether the graph is connecting across events' },
  { key: 'new_users', label: 'New users', type: 'monthly', unit: 'count', count: 'new_users',
    definition: 'Accounts created this month, sign-ups and players added by organisers', why: 'Whether EOS keeps reaching new people' },
  { key: 'mau', label: 'Active users (made a change)', type: 'monthly', unit: 'count', count: 'mau',
    definition: 'Distinct users who saved, created or changed something in EOS this month', why: 'Whether people come back and use EOS, not just look' },
  { key: 'users_visited', label: 'Users who visited', type: 'monthly', unit: 'count', count: 'users_visited',
    definition: 'Distinct users who signed in and used EOS this month', why: 'Reach: how many people open EOS at all' },
  { key: 'change_share', label: '% of Active users', type: 'rate', unit: 'percent', ratio: ['mau', 'users_visited'],
    definition: 'Active users (made a change) ÷ users who visited', why: 'Separates "not coming" from "coming but only looking"' },
  { key: 'certificates', label: 'Certificates issued', type: 'monthly', unit: 'count', count: 'certificates',
    definition: 'Certificates issued from locked results', why: 'Output organisers value; proof results were locked' },
  { key: 'paid_orgs', label: 'Paying organisations', type: 'point', unit: 'count', count: 'paid_orgs',
    definition: 'Orgs on a paid EOS plan', why: 'First monetisation signal' },
  { key: 'mrr', label: 'EOS MRR (incl. GST)', type: 'point', unit: 'inr', count: 'mrr',
    definition: 'Monthly recurring EOS revenue as paid, GST included', why: 'Ties usage to the ₹10 Cr ARR ambition' },
];

export const GROWTH_METRIC_KEYS = GROWTH_METRICS.map((m) => m.key);

/** Metrics shown inside another card (% of Active users sits in Active users), so in no group. */
export const GROWTH_INLINE_METRICS: readonly string[] = ['change_share'];

/** How the scorecard groups the metrics. */
export const GROWTH_METRIC_GROUPS: ReadonlyArray<{ title: string; keys: readonly string[] }> = [
  { title: 'Organisations', keys: ['active_orgs', 'orgs_on_eos', 'activation', 'repeat_rate'] },
  { title: 'Activity', keys: ['events_run', 'matches_scored', 'live_share', 'certificates'] },
  { title: 'Players', keys: ['player_profiles', 'multi_event_share', 'new_users', 'users_visited', 'mau'] },
  { title: 'Revenue', keys: ['paid_orgs', 'mrr'] },
];
export const growthMetric = (key: string): GrowthMetric | undefined => GROWTH_METRICS.find((m) => m.key === key);
/** The raw figures a metric reads. */
export const growthMetricCounts = (m: GrowthMetric): GrowthCountKey[] => (m.count ? [m.count] : m.ratio ? [...m.ratio] : []);

/** Value of a metric for one month's counts; null when a figure is missing or a ratio has no base. */
export function growthMetricValue(metric: GrowthMetric, counts: GrowthCounts): number | null {
  if (metric.count) return counts[metric.count] ?? null;
  if (!metric.ratio) return null;
  const [num, den] = metric.ratio.map((k) => counts[k] ?? null);
  if (num == null || den == null || den <= 0) return null;
  return num / den;
}

/** Change from last month; rates move in percentage points. */
export function growthMetricChange(metric: GrowthMetric, current: number | null, previous: number | null): number | null {
  if (current == null || previous == null) return null;
  return metric.unit === 'percent' ? (current - previous) * 100 : current - previous;
}

// ---------- Timeline and carry-forward ----------

export interface GrowthSnapshot { month: GrowthMonth; counts: GrowthCounts }

export interface GrowthResolvedMonth {
  month: GrowthMonth;
  counts: Record<GrowthCountKey, number | null>;
  /** Not saved at all; every figure came from earlier months. */
  missing: boolean;
  /** Figures that came from an earlier month. */
  carried: GrowthCountKey[];
}

/**
 * Every month from the first saved one through `through` (default: the last saved),
 * a blank figure or unsaved month taking the previous month's value.
 */
export function buildGrowthTimeline(snapshots: readonly GrowthSnapshot[], through?: GrowthMonth): GrowthResolvedMonth[] {
  const saved = new Map(snapshots.filter((s) => isGrowthMonth(s.month)).map((s) => [s.month, s.counts]));
  if (!saved.size) return [];
  const months = [...saved.keys()].sort();
  const last = through && through > months[months.length - 1] ? through : months[months.length - 1];
  const span = growthMonthsBetween(months[0], last);

  const out: GrowthResolvedMonth[] = [];
  let prev: Record<GrowthCountKey, number | null> | null = null;
  for (let i = 0; i <= span; i++) {
    const month = addGrowthMonths(months[0], i);
    const entry = saved.get(month);
    const counts = {} as Record<GrowthCountKey, number | null>;
    const carried: GrowthCountKey[] = [];
    for (const k of GROWTH_COUNT_KEYS) {
      const own = entry?.[k];
      if (own != null) counts[k] = own;
      else {
        counts[k] = prev?.[k] ?? null;
        if (counts[k] != null) carried.push(k);
      }
    }
    out.push({ month, counts, missing: !entry, carried });
    prev = counts;
  }
  return out;
}

// ---------- Targets ----------

export interface GrowthTarget {
  metric: string;
  target_value: number;
  target_month: GrowthMonth;
  baseline_value: number;
  baseline_month: GrowthMonth;
}

export const GROWTH_TARGET_STATUSES = ['hit', 'on_pace', 'behind', 'no_data'] as const;
export type GrowthTargetStatus = (typeof GROWTH_TARGET_STATUSES)[number];

export const GROWTH_TARGET_STATUS_LABELS: Record<GrowthTargetStatus, string> = {
  hit: 'Hit', on_pace: 'On pace', behind: 'Behind', no_data: 'No data',
};

export interface GrowthPace {
  status: GrowthTargetStatus;
  /** Where a straight line from baseline to target says this month should be. */
  expected: number;
  /** (current - base) / (target - base), 0-1 and beyond; null without a current value. */
  progress: number | null;
}

/** Pace of one target at `month`, assuming a straight line from baseline to target. */
export function growthTargetPace(t: GrowthTarget, current: number | null, month: GrowthMonth): GrowthPace {
  const total = growthMonthsBetween(t.baseline_month, t.target_month);
  const elapsed = Math.min(Math.max(growthMonthsBetween(t.baseline_month, month), 0), Math.max(total, 0));
  const expected = total > 0 ? t.baseline_value + (t.target_value - t.baseline_value) * (elapsed / total) : t.target_value;
  if (current == null) return { status: 'no_data', expected, progress: null };
  const gap = t.target_value - t.baseline_value;
  const progress = gap === 0 ? (current >= t.target_value ? 1 : 0) : (current - t.baseline_value) / gap;
  const status: GrowthTargetStatus = current >= t.target_value ? 'hit' : current >= expected ? 'on_pace' : 'behind';
  return { status, expected, progress };
}

// ---------- Funnel and segments ----------

export interface GrowthFunnelStep { key: GrowthCountKey; label: string; value: number | null; conversion: number | null }

const FUNNEL: Array<[GrowthCountKey, string]> = [
  ['host_orgs_total', 'Signed up'],
  ['host_orgs_with_event', 'Created an event'],
  ['host_orgs_scored', 'Scored a match'],
  ['host_orgs_repeat', 'Ran 2+ events'],
];

/** Organisation funnel; conversion is each step over the one before it. */
export function growthFunnel(counts: GrowthCounts): GrowthFunnelStep[] {
  return FUNNEL.map(([key, label], i) => {
    const value = counts[key] ?? null;
    const before = i > 0 ? counts[FUNNEL[i - 1][0]] ?? null : null;
    const conversion = value != null && before != null && before > 0 ? value / before : null;
    return { key, label, value, conversion };
  });
}

export const GROWTH_SEGMENT_KEYS = ['segment_college', 'segment_corporate', 'segment_school', 'segment_other'] as const;
/** The figures "Fill from EOS" counts: all of them. */
export const GROWTH_FILL_KEYS: readonly GrowthCountKey[] = GROWTH_COUNT_KEYS;

export interface GrowthSegment { key: GrowthCountKey; label: string; value: number | null; share: number | null }

export function growthSegments(counts: GrowthCounts): GrowthSegment[] {
  const total = GROWTH_SEGMENT_KEYS.reduce((sum, k) => sum + (counts[k] ?? 0), 0);
  return GROWTH_SEGMENT_KEYS.map((key) => {
    const value = counts[key] ?? null;
    return { key, label: GROWTH_COUNT_LABELS[key], value, share: value != null && total > 0 ? value / total : null };
  });
}

// ---------- Milestones ----------

export const GROWTH_MILESTONE_STATUSES = ['planned', 'in_progress', 'at_risk', 'done'] as const;
export type GrowthMilestoneStatus = (typeof GROWTH_MILESTONE_STATUSES)[number];

export const GROWTH_MILESTONE_STATUS_LABELS: Record<GrowthMilestoneStatus, string> = {
  planned: 'Planned', in_progress: 'In progress', at_risk: 'At risk', done: 'Done',
};

/** Past its due date (YYYY-MM-DD) and not done. */
export const isGrowthMilestoneOverdue = (m: { due_date: string; status: GrowthMilestoneStatus }, today: string): boolean =>
  m.status !== 'done' && m.due_date < today;

// ---------- API input ----------

export const GROWTH_TITLE_MAX = 160;
export const GROWTH_AREA_MAX = 60;

const amount = z.number().finite().nonnegative().nullable().optional();
const whole = z.number().int('Whole numbers only').nonnegative().nullable().optional();
const month = z.string().regex(MONTH_RE, 'Use YYYY-MM');

// MRR is rupees and may carry paise; every other figure is a count.
const countShape = Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, k === 'mrr' ? amount : whole])) as Record<GrowthCountKey, typeof amount>;

export const growthSnapshotSchema = z.object({ month, counts: z.object(countShape).strict() });
export type GrowthSnapshotInput = z.infer<typeof growthSnapshotSchema>;

export const growthTargetSchema = z.object({
  metric: z.enum(GROWTH_METRIC_KEYS as [string, ...string[]]),
  target_value: z.number().finite().nonnegative(),
  target_month: month,
});
export type GrowthTargetInput = z.infer<typeof growthTargetSchema>;

export const growthMilestoneSchema = z.object({
  title: z.string().trim().min(1).max(GROWTH_TITLE_MAX),
  area: z.string().trim().min(1).max(GROWTH_AREA_MAX),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  status: z.enum(GROWTH_MILESTONE_STATUSES).default('planned'),
});
export type GrowthMilestoneInput = z.infer<typeof growthMilestoneSchema>;

export const growthMilestoneStatusSchema = z.object({ status: z.enum(GROWTH_MILESTONE_STATUSES) });

// ---------- User activity (feeds "Active users") ----------

/** Activity days are calendar days in India. */
export const GROWTH_ACTIVITY_TIME_ZONE = 'Asia/Kolkata';

/** Writes a person did not really make: signing in and reading notifications. Paths are under /api. */
export const GROWTH_ACTIVITY_NOT_A_CHANGE: readonly RegExp[] = [
  /^\/auth(\/|$)/,
  /^\/notifications\/(mark-seen|read-all|realtime-token)$/,
  /^\/notifications\/[^/]+\/read$/,
];

const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: GROWTH_ACTIVITY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** YYYY-MM-DD in India time. */
export const growthActivityDay = (d: Date): string => DAY_FMT.format(d);

/** Did this successful signed-in request change something the user meant to change? */
export function isGrowthActivityChange(method: string, path: string): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return false;
  return !GROWTH_ACTIVITY_NOT_A_CHANGE.some((re) => re.test(path));
}
