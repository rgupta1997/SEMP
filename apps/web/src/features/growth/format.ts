import type {
  GrowthMetric, GrowthMilestoneStatus, GrowthMonth, GrowthSnapshot, GrowthTarget, GrowthTargetStatus,
} from '@semp/shared';
import type { BadgeTone } from '../../components/ui';

export const GROWTH_API = '/platform/growth';

export interface GrowthMilestoneRow { id: string; title: string; area: string; due_date: string; status: GrowthMilestoneStatus; updated_at: string }
export interface GrowthData {
  snapshots: Array<GrowthSnapshot & { updated_at: string }>;
  targets: Array<GrowthTarget & { updated_at: string }>;
  milestones: GrowthMilestoneRow[];
}

const monthDate = (m: GrowthMonth) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1);
/** "Dec 2026", or "December 2026" in sentences. */
export const monthLabel = (m: GrowthMonth, long = false) => monthDate(m).toLocaleDateString('en-IN', { month: long ? 'long' : 'short', year: 'numeric' });
/** "Dec 26", for chart axes. */
export const monthTick = (m: GrowthMonth) => monthDate(m).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });

// Whole rupees as ₹6,500; paise only when there are any (₹4,999.50), never rounded away.
const RUPEES = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const PAISE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const INR = { format: (v: number) => (Number.isInteger(Math.round(v * 100) / 100) ? RUPEES : PAISE).format(v) };
const oneDp = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-IN');

/** A metric's value as shown; blank is "-". Rates are stored 0-1 and shown as %. */
export function fmtMetric(m: GrowthMetric, v: number | null | undefined): string {
  if (v == null) return '-';
  if (m.unit === 'percent') return `${oneDp(v * 100)}%`;
  if (m.unit === 'inr') return INR.format(v);
  return v.toLocaleString('en-IN');
}

/** Change from last month: "+3", "-2 pts", "+₹5,000", or "No change". */
export function fmtChange(m: GrowthMetric, d: number | null): string | null {
  if (d == null) return null;
  if (d === 0) return 'No change';
  const sign = d > 0 ? '+' : '-';
  const abs = Math.abs(d);
  if (m.unit === 'percent') return `${sign}${oneDp(abs)} pts`;
  if (m.unit === 'inr') return `${sign}${INR.format(abs)}`;
  return `${sign}${abs.toLocaleString('en-IN')}`;
}

/** Rates are typed as a percentage (60) and stored as a fraction (0.6). */
export const typedToStored = (m: GrowthMetric, typed: number) => (m.unit === 'percent' ? typed / 100 : typed);
export const inputSuffix = (m: GrowthMetric) => (m.unit === 'percent' ? '%' : m.unit === 'inr' ? '₹' : '');

export const TARGET_TONE: Record<GrowthTargetStatus, BadgeTone> = { hit: 'green', on_pace: 'teal', behind: 'rose', no_data: 'slate' };
export const MILESTONE_TONE: Record<GrowthMilestoneStatus, BadgeTone> = { planned: 'slate', in_progress: 'info', at_risk: 'amber', done: 'green' };

/** Today as YYYY-MM-DD in local time, for overdue checks. */
export const todayIso = () => new Date().toLocaleDateString('en-CA');

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : undefined);
