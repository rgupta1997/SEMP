import { PrismaClient } from '@prisma/client';
import { GROWTH_COUNT_KEYS, type GrowthCountKey, type GrowthMilestoneStatus } from '@semp/shared';

/**
 * Demo data for the EOS growth dashboard (/platform/growth), so the trend, funnel,
 * segment mix, targets and milestones have something to show.
 *
 * Additive and reversible: a month, target or milestone that already exists is left
 * alone, and what this adds is recorded in platform_settings (growth_demo_seed) so
 * undo removes exactly that and nothing typed by hand.
 *
 *   npx tsx scripts/seed-growth-demo.ts          # show what it would do
 *   npx tsx scripts/seed-growth-demo.ts apply
 *   npx tsx scripts/seed-growth-demo.ts undo
 */

const prisma = new PrismaClient();
const MANIFEST_KEY = 'growth_demo_seed';

type Counts = Partial<Record<GrowthCountKey, number | null>>;

// Jun to Dec 2026, building up to a hand-entered November if there is one. Dec leaves
// MAU blank on purpose, to show carry-forward.
const MONTHS: Record<string, Counts> = {
  '2026-06': { host_orgs_total: 3, host_orgs_with_event: 2, host_orgs_scored: 1, host_orgs_repeat: 0, host_orgs_active: 2, participating_orgs: 0, events_run: 3, players_total: 40, players_multi_event: 2, new_users: 30, mau: 15, users_visited: 52, matches_scored: 60, matches_live: 30, certificates: 20, paid_orgs: 0, mrr: 0, segment_college: 2, segment_corporate: 1, segment_school: 0, segment_other: 0 },
  '2026-07': { host_orgs_total: 4, host_orgs_with_event: 3, host_orgs_scored: 2, host_orgs_repeat: 0, host_orgs_active: 2, participating_orgs: 2, events_run: 5, players_total: 80, players_multi_event: 5, new_users: 38, mau: 22, users_visited: 70, matches_scored: 110, matches_live: 62, certificates: 45, paid_orgs: 0, mrr: 0, segment_college: 2, segment_corporate: 1, segment_school: 1, segment_other: 0 },
  '2026-08': { host_orgs_total: 6, host_orgs_with_event: 5, host_orgs_scored: 3, host_orgs_repeat: 1, host_orgs_active: 4, participating_orgs: 3, events_run: 9, players_total: 130, players_multi_event: 10, new_users: 45, mau: 30, users_visited: 88, matches_scored: 190, matches_live: 120, certificates: 90, paid_orgs: 1, mrr: 999, segment_college: 3, segment_corporate: 2, segment_school: 1, segment_other: 0 },
  '2026-09': { host_orgs_total: 7, host_orgs_with_event: 6, host_orgs_scored: 3, host_orgs_repeat: 2, host_orgs_active: 5, participating_orgs: 3, events_run: 12, players_total: 180, players_multi_event: 16, new_users: 52, mau: 38, users_visited: 104, matches_scored: 260, matches_live: 180, certificates: 150, paid_orgs: 2, mrr: 1998, segment_college: 4, segment_corporate: 2, segment_school: 1, segment_other: 0 },
  '2026-10': { host_orgs_total: 9, host_orgs_with_event: 8, host_orgs_scored: 4, host_orgs_repeat: 3, host_orgs_active: 7, participating_orgs: 4, events_run: 18, players_total: 240, players_multi_event: 24, new_users: 60, mau: 47, users_visited: 121, matches_scored: 410, matches_live: 300, certificates: 240, paid_orgs: 5, mrr: 3500, segment_college: 5, segment_corporate: 2, segment_school: 1, segment_other: 1 },
  '2026-11': { host_orgs_total: 10, host_orgs_with_event: 10, host_orgs_scored: 5, host_orgs_repeat: 4, host_orgs_active: 10, participating_orgs: 5, events_run: 25, players_total: 300, players_multi_event: 34, new_users: 72, mau: 56, users_visited: 140, matches_scored: 578, matches_live: 456, certificates: 345, paid_orgs: 10, mrr: 5000, segment_college: 6, segment_corporate: 2, segment_school: 1, segment_other: 1 },
  '2026-12': { host_orgs_total: 12, host_orgs_with_event: 11, host_orgs_scored: 7, host_orgs_repeat: 5, host_orgs_active: 9, participating_orgs: 18, events_run: 22, players_total: 420, players_multi_event: 55, new_users: null, mau: null, users_visited: null, matches_scored: 640, matches_live: 540, certificates: 410, paid_orgs: 11, mrr: 6500, segment_college: 7, segment_corporate: 3, segment_school: 1, segment_other: 1 },
};

// Baselines from earlier months, as if each target was set back then, so the statuses vary
// (behind, on pace, hit) instead of all starting on pace today.
const TARGETS = [
  { metric: 'active_orgs', target_value: 25, target_month: '2027-06', baseline_value: 5, baseline_month: '2026-09' },
  { metric: 'player_profiles', target_value: 1000, target_month: '2027-06', baseline_value: 130, baseline_month: '2026-08' },
  { metric: 'paid_orgs', target_value: 15, target_month: '2027-03', baseline_value: 2, baseline_month: '2026-09' },
  { metric: 'activation', target_value: 0.6, target_month: '2027-06', baseline_value: 4 / 9, baseline_month: '2026-10' },
  { metric: 'mrr', target_value: 6000, target_month: '2027-06', baseline_value: 1998, baseline_month: '2026-09' },
];

const MILESTONES: Array<{ title: string; area: string; due_date: string; status: GrowthMilestoneStatus }> = [
  { title: 'AIU East Zone Football (TNU) run end to end', area: 'Events', due_date: '2026-12-10', status: 'done' },
  { title: 'IIM Bangalore Org Workspace pilot', area: 'Pilots', due_date: '2026-12-05', status: 'at_risk' },
  { title: 'Sportivo 2027 live', area: 'Events', due_date: '2027-01-20', status: 'in_progress' },
  { title: 'MIT-WPU converts from demo to a live org', area: 'Conversions', due_date: '2027-02-28', status: 'planned' },
  { title: 'First 20 paying orgs', area: 'Revenue', due_date: '2027-03-31', status: 'planned' },
];

interface Manifest { months: string[]; targets: string[]; milestones: string[] }

async function readManifest(): Promise<Manifest | null> {
  const row = await prisma.platform_settings.findUnique({ where: { key: MANIFEST_KEY } });
  return row ? (row.value as unknown as Manifest) : null;
}

async function apply(dry: boolean) {
  if (await readManifest()) throw new Error('Demo data is already seeded. Run undo first.');
  const [months, targets, milestones] = await Promise.all([
    prisma.growth_snapshots.findMany({ select: { month: true } }),
    prisma.growth_targets.findMany({ select: { metric: true } }),
    prisma.growth_milestones.findMany({ select: { title: true } }),
  ]);
  const haveMonth = new Set(months.map((m) => m.month));
  const haveTarget = new Set(targets.map((t) => t.metric));
  const haveTitle = new Set(milestones.map((m) => m.title));
  const addMonths = Object.keys(MONTHS).filter((m) => !haveMonth.has(m));
  const addTargets = TARGETS.filter((t) => !haveTarget.has(t.metric));
  const addMilestones = MILESTONES.filter((m) => !haveTitle.has(m.title));

  console.log(`Months: add ${addMonths.join(', ') || 'none'}${haveMonth.size ? ` (kept as they are: ${[...haveMonth].sort().join(', ')})` : ''}`);
  console.log(`Targets: add ${addTargets.map((t) => t.metric).join(', ') || 'none'}`);
  console.log(`Milestones: add ${addMilestones.length}`);
  if (dry) { console.log('\nDry run. Run with "apply" to write.'); return; }

  const manifest: Manifest = { months: addMonths, targets: addTargets.map((t) => t.metric), milestones: [] };
  await prisma.$transaction(async (tx) => {
    for (const month of addMonths) {
      const counts = Object.fromEntries(GROWTH_COUNT_KEYS.map((k) => [k, MONTHS[month][k] ?? null]));
      await tx.growth_snapshots.create({ data: { month, ...counts } });
    }
    for (const t of addTargets) await tx.growth_targets.create({ data: t });
    for (const m of addMilestones) {
      const row = await tx.growth_milestones.create({ data: { ...m, due_date: new Date(`${m.due_date}T00:00:00Z`) } });
      manifest.milestones.push(row.id);
    }
    await tx.platform_settings.create({ data: { key: MANIFEST_KEY, value: manifest as never } });
  });
  console.log('\nSeeded. Undo with: npx tsx scripts/seed-growth-demo.ts undo');
}

async function undo(dry: boolean) {
  const manifest = await readManifest();
  if (!manifest) { console.log('Nothing to undo: no demo seed is recorded.'); return; }
  console.log(`Removes months ${manifest.months.join(', ') || 'none'}, targets ${manifest.targets.join(', ') || 'none'}, ${manifest.milestones.length} milestones.`);
  if (dry) return;
  await prisma.$transaction([
    prisma.growth_snapshots.deleteMany({ where: { month: { in: manifest.months } } }),
    prisma.growth_targets.deleteMany({ where: { metric: { in: manifest.targets } } }),
    prisma.growth_milestones.deleteMany({ where: { id: { in: manifest.milestones } } }),
    prisma.platform_settings.delete({ where: { key: MANIFEST_KEY } }),
  ]);
  console.log('Removed.');
}

const mode = process.argv[2];
(mode === 'undo' ? undo(false) : apply(mode !== 'apply'))
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
