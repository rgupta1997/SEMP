import { Router } from 'express';
import { z } from 'zod';
import {
  GROWTH_ACTIVITY_TIME_ZONE, GROWTH_COUNT_KEYS, GROWTH_MILESTONE_STATUS_LABELS, isGrowthMonth, buildGrowthTimeline, growthMetric, growthMetricValue,
  growthMilestoneSchema, growthMilestoneStatusSchema, growthMonthsBetween, growthSnapshotSchema, growthTargetSchema,
  type GrowthCounts, type GrowthSnapshot,
} from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { requireSuperAdmin } from '../../http/middleware/auth.js';
import { BusinessRuleError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { audit, AUDIT_ACTIONS } from '../iam/audit.service.js';
import { countGrowthMonth } from './growth-fill.service.js';

type SnapshotRow = { month: string } & Record<string, unknown>;
type TargetRow = { metric: string; target_value: unknown; target_month: string; baseline_value: unknown; baseline_month: string; updated_at: Date };
type MilestoneRow = { id: string; title: string; area: string; due_date: Date; status: string; updated_at: Date };

const num = (v: unknown): number | null => (v == null ? null : Number(v));

const toSnapshot = (r: SnapshotRow): GrowthSnapshot & { updated_at: unknown } => ({
  month: r.month,
  counts: Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, num(r[k])])) as GrowthCounts,
  updated_at: r.updated_at,
});
const toTarget = (r: TargetRow) => ({
  metric: r.metric, target_value: Number(r.target_value), target_month: r.target_month,
  baseline_value: Number(r.baseline_value), baseline_month: r.baseline_month, updated_at: r.updated_at,
});
const toMilestone = (r: MilestoneRow) => ({
  id: r.id, title: r.title, area: r.area, due_date: r.due_date.toISOString().slice(0, 10), status: r.status, updated_at: r.updated_at,
});

const ORDER_MILESTONES = [{ due_date: 'asc' as const }, { created_at: 'asc' as const }];
const UUID = z.string().uuid();

// EOS growth dashboard: month-end figures, targets and milestones. Super admins only;
// every rate and pace is computed from these by @semp/shared growth.ts.
export function makeGrowthRouter(prisma: Prisma): Router {
  const router = Router();
  router.use(requireSuperAdmin);

  const allSnapshots = async () => (await prisma.growth_snapshots.findMany({ orderBy: { month: 'asc' } })).map((r) => toSnapshot(r as SnapshotRow));

  // Everything the page needs in one call: the data is a row per month, so it stays small.
  router.get('/', asyncHandler(async (_req, res) => {
    const [snapshots, targets, milestones] = await Promise.all([
      allSnapshots(),
      prisma.growth_targets.findMany({ orderBy: { metric: 'asc' } }),
      prisma.growth_milestones.findMany({ orderBy: ORDER_MILESTONES }),
    ]);
    res.json({
      snapshots,
      targets: targets.map((t) => toTarget(t as TargetRow)),
      milestones: milestones.map((m) => toMilestone(m as MilestoneRow)),
    });
  }));

  // "Fill from EOS": the month's figures counted from the database, for the form to review. Writes nothing.
  router.get('/fill', asyncHandler(async (req, res) => {
    const month = String(req.query.month ?? '');
    if (!isGrowthMonth(month)) throw new ValidationError('month must be YYYY-MM');
    const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone: GROWTH_ACTIVITY_TIME_ZONE, year: 'numeric', month: '2-digit' }).format(new Date());
    if (growthMonthsBetween(thisMonth, month) > 0) throw new ValidationError(`${month} hasn't started yet`);
    res.json({ month, counts: await countGrowthMonth(prisma, month), partial: month === thisMonth });
  }));

  // Saves a month (new or a correction). A blank figure is stored as null, never 0.
  router.put('/snapshots', validateBody(growthSnapshotSchema), asyncHandler(async (req, res) => {
    const { month, counts } = req.body as z.infer<typeof growthSnapshotSchema>;
    const data = Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, counts[k] ?? null]));
    const before = await prisma.growth_snapshots.findUnique({ where: { month } });
    const row = await prisma.growth_snapshots.upsert({
      where: { month },
      update: { ...data, updated_by: req.user!.id, updated_at: new Date() },
      create: { month, ...data, updated_by: req.user!.id },
    });
    const diff: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of GROWTH_COUNT_KEYS) {
      const from = num((before as SnapshotRow | null)?.[k]);
      if (from !== data[k]) diff[k] = { from, to: data[k] };
    }
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.growthMonthSaved,
      target: { type: 'growth_snapshots', id: null, label: month },
      summary: before ? `Corrected growth figures for ${month}` : `Entered growth figures for ${month}`,
      diff,
    });
    res.json(toSnapshot(row as SnapshotRow));
  }));

  // Sets (or resets) a metric's target; its baseline is the metric's latest value and month.
  router.put('/targets', validateBody(growthTargetSchema), asyncHandler(async (req, res) => {
    const { metric, target_value, target_month } = req.body as z.infer<typeof growthTargetSchema>;
    const def = growthMetric(metric)!;
    const latest = buildGrowthTimeline(await allSnapshots()).at(-1);
    const baseline = latest ? growthMetricValue(def, latest.counts) : null;
    if (!latest || baseline == null) throw new BusinessRuleError(`Enter a month with ${def.label} before setting its target`);
    if (growthMonthsBetween(latest.month, target_month) < 0) throw new ValidationError(`The target month can't be before ${latest.month}, the latest saved month`);

    const data = { target_value, target_month, baseline_value: baseline, baseline_month: latest.month, set_by: req.user!.id };
    const row = await prisma.growth_targets.upsert({
      where: { metric },
      update: { ...data, updated_at: new Date() },
      create: { metric, ...data },
    });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.growthTargetSet,
      target: { type: 'growth_targets', id: null, label: def.label },
      summary: `Set the ${def.label} target to ${target_value} by ${target_month}`,
    });
    res.json(toTarget(row as TargetRow));
  }));

  router.delete('/targets/:metric', asyncHandler(async (req, res) => {
    const def = growthMetric(req.params.metric);
    const found = def && await prisma.growth_targets.findUnique({ where: { metric: def.key } });
    if (!def || !found) throw new NotFoundError('Target');
    await prisma.growth_targets.delete({ where: { metric: def.key } });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.growthTargetRemoved,
      target: { type: 'growth_targets', id: null, label: def.label },
      summary: `Removed the ${def.label} target`,
    });
    res.status(204).end();
  }));

  router.post('/milestones', validateBody(growthMilestoneSchema), asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof growthMilestoneSchema>;
    const row = await prisma.growth_milestones.create({
      data: { ...body, due_date: new Date(`${body.due_date}T00:00:00Z`), created_by: req.user!.id },
    });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.growthMilestoneAdded,
      target: { type: 'growth_milestones', id: row.id, label: row.title },
      summary: `Added the milestone "${row.title}", due ${body.due_date}`,
    });
    res.status(201).json(toMilestone(row as MilestoneRow));
  }));

  const loadMilestone = async (id: string) => {
    const row = UUID.safeParse(id).success ? await prisma.growth_milestones.findUnique({ where: { id } }) : null;
    if (!row) throw new NotFoundError('Milestone');
    return row;
  };

  // Status changes in place on the dashboard.
  router.patch('/milestones/:id', validateBody(growthMilestoneStatusSchema), asyncHandler(async (req, res) => {
    const before = await loadMilestone(req.params.id);
    const { status } = req.body as z.infer<typeof growthMilestoneStatusSchema>;
    const row = await prisma.growth_milestones.update({ where: { id: before.id }, data: { status, updated_at: new Date() } });
    if (before.status !== status) {
      await audit(prisma, req, {
        action: AUDIT_ACTIONS.growthMilestoneChanged,
        target: { type: 'growth_milestones', id: row.id, label: row.title },
        summary: `Marked "${row.title}" as ${GROWTH_MILESTONE_STATUS_LABELS[status]}`,
        diff: { status: { from: before.status, to: status } },
      });
    }
    res.json(toMilestone(row as MilestoneRow));
  }));

  // Not in the product note; here so a mistyped milestone can be taken back.
  router.delete('/milestones/:id', asyncHandler(async (req, res) => {
    const row = await loadMilestone(req.params.id);
    await prisma.growth_milestones.delete({ where: { id: row.id } });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.growthMilestoneRemoved,
      target: { type: 'growth_milestones', id: row.id, label: row.title },
      summary: `Removed the milestone "${row.title}"`,
    });
    res.status(204).end();
  }));

  return router;
}
