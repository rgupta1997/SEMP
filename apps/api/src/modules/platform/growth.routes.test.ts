import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

// /platform/growth over HTTP with in-memory tables.

vi.mock('../../config/env.js', () => ({ env: { NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(48) }, isProduction: false }));
const auditSpy = vi.fn(async () => undefined);
vi.mock('../iam/audit.service.js', async (orig) => ({ ...(await orig<typeof import('../iam/audit.service.js')>()), audit: auditSpy }));
const countSpy = vi.fn(async (_p: unknown, month: string) => ({ host_orgs_total: month === '2026-11' ? 30 : 31, mau: 4 }));
vi.mock('./growth-fill.service.js', () => ({ countGrowthMonth: countSpy }));

type Row = Record<string, any>;
let snapshots: Row[] = [];
let targets: Row[] = [];
let milestones: Row[] = [];
let seq = 0;

const table = (get: () => Row[], set: (r: Row[]) => void, key: string) => ({
  findMany: async () => [...get()].sort((a, b) => String(a[key === 'id' ? 'due_date' : key]).localeCompare(String(b[key === 'id' ? 'due_date' : key]))),
  // Copies, like Prisma, so a row read before an update keeps its old values.
  findUnique: async ({ where }: { where: Row }) => { const r = get().find((x) => x[key] === where[key]); return r ? { ...r } : null; },
  upsert: async ({ where, update, create }: { where: Row; update: Row; create: Row }) => {
    const found = get().find((r) => r[key] === where[key]);
    if (found) return { ...Object.assign(found, update) };
    const r = { ...create, updated_at: new Date() };
    set([...get(), r]);
    return r;
  },
  create: async ({ data }: { data: Row }) => {
    const r = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, status: 'planned', ...data, updated_at: new Date() };
    set([...get(), r]);
    return r;
  },
  update: async ({ where, data }: { where: Row; data: Row }) => ({ ...Object.assign(get().find((r) => r[key] === where[key])!, data) }),
  delete: async ({ where }: { where: Row }) => { set(get().filter((r) => r[key] !== where[key])); },
});

const prisma = {
  growth_snapshots: table(() => snapshots, (r) => { snapshots = r; }, 'month'),
  growth_targets: table(() => targets, (r) => { targets = r; }, 'metric'),
  growth_milestones: table(() => milestones, (r) => { milestones = r; }, 'id'),
};

const express = (await import('express')).default;
const { makeGrowthRouter } = await import('./growth.routes.js');
const { friendlyError } = await import('../../http/middleware/error.js');

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as Request).user = { id: '11111111-1111-4111-8111-111111111111', email: 'a@x.in', isSuperAdmin: req.headers['x-test-super'] === '1', organizationId: null } as never;
  next();
});
app.use('/platform/growth', makeGrowthRouter(prisma as never));
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const f = friendlyError(err);
  res.status(f.status).json({ error: { code: f.code, message: f.message } });
});
const server = app.listen(0);
const port = (server.address() as AddressInfo).port;
afterAll(() => { server.close(); });

async function call(method: string, path: string, body?: unknown, { superAdmin = true } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/platform/growth${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(superAdmin ? { 'x-test-super': '1' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() as any };
}
const saveMonth = (month: string, counts: Row) => call('PUT', '/snapshots', { month, counts });

beforeEach(() => { snapshots = []; targets = []; milestones = []; auditSpy.mockClear(); });

describe('growth dashboard access', () => {
  it('turns away anyone who is not a super admin, reads and writes alike', async () => {
    expect((await call('GET', '/', undefined, { superAdmin: false })).status).toBe(403);
    expect((await call('PUT', '/snapshots', { month: '2026-12', counts: {} }, { superAdmin: false })).status).toBe(403);
    expect(snapshots).toEqual([]);
  });

  it('starts empty', async () => {
    expect((await call('GET', '/')).body).toEqual({ snapshots: [], targets: [], milestones: [] });
  });
});

describe('monthly figures', () => {
  it('saves a month with blanks kept as null, not 0', async () => {
    const r = await saveMonth('2026-12', { host_orgs_active: 2, paid_orgs: 0 });
    expect(r.status).toBe(200);
    expect(r.body.counts).toMatchObject({ host_orgs_active: 2, paid_orgs: 0, mau: null });
    expect(auditSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ summary: 'Entered growth figures for 2026-12' }));
  });

  it('corrects a saved month in place and audits what changed', async () => {
    await saveMonth('2026-12', { host_orgs_active: 2 });
    await saveMonth('2026-12', { host_orgs_active: 3 });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].host_orgs_active).toBe(3);
    expect(auditSpy).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
      summary: 'Corrected growth figures for 2026-12', diff: { host_orgs_active: { from: 2, to: 3 } },
    }));
  });

  it('rejects a bad month, fractions and unknown figures', async () => {
    expect((await saveMonth('Dec 2026', {})).status).toBe(422);
    expect((await saveMonth('2026-12', { mau: 1.5 })).status).toBe(422);
    expect((await saveMonth('2026-12', { live_share: 0.5 })).status).toBe(422);
    expect(snapshots).toEqual([]);
  });
});

describe('targets', () => {
  it('takes the latest value and month as the baseline', async () => {
    await saveMonth('2026-12', { host_orgs_active: 2 });
    await saveMonth('2027-01', { host_orgs_active: 4 });
    const r = await call('PUT', '/targets', { metric: 'active_orgs', target_value: 14, target_month: '2027-06' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ metric: 'active_orgs', target_value: 14, baseline_value: 4, baseline_month: '2027-01' });
  });

  it('computes a rate baseline from the raw figures', async () => {
    await saveMonth('2026-12', { host_orgs_scored: 1, host_orgs_total: 4 });
    const r = await call('PUT', '/targets', { metric: 'activation', target_value: 0.5, target_month: '2027-06' });
    expect(r.body.baseline_value).toBe(0.25);
  });

  it('refuses a target before the metric has any value', async () => {
    await saveMonth('2026-12', { host_orgs_active: 2 });
    const r = await call('PUT', '/targets', { metric: 'mrr', target_value: 50000, target_month: '2027-06' });
    expect(r.status).toBe(400);
    expect(targets).toEqual([]);
  });

  it('refuses a target month before the latest saved month', async () => {
    await saveMonth('2027-01', { host_orgs_active: 2 });
    expect((await call('PUT', '/targets', { metric: 'active_orgs', target_value: 5, target_month: '2026-12' })).status).toBe(422);
  });

  it('removes a target, and 404s an unknown one', async () => {
    await saveMonth('2026-12', { host_orgs_active: 2 });
    await call('PUT', '/targets', { metric: 'active_orgs', target_value: 5, target_month: '2027-03' });
    expect((await call('DELETE', '/targets/active_orgs')).status).toBe(204);
    expect(targets).toEqual([]);
    expect((await call('DELETE', '/targets/active_orgs')).status).toBe(404);
    expect((await call('DELETE', '/targets/nope')).status).toBe(404);
  });
});

describe('milestones', () => {
  const add = () => call('POST', '/milestones', { title: 'Sportivo 2027 live', area: 'Events', due_date: '2027-02-01' });

  it('adds one as planned with its due date', async () => {
    const r = await add();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ title: 'Sportivo 2027 live', status: 'planned', due_date: '2027-02-01' });
  });

  it('changes status in place, auditing only a real change', async () => {
    const { body } = await add();
    auditSpy.mockClear();
    expect((await call('PATCH', `/milestones/${body.id}`, { status: 'at_risk' })).body.status).toBe('at_risk');
    await call('PATCH', `/milestones/${body.id}`, { status: 'at_risk' });
    expect(auditSpy).toHaveBeenCalledTimes(1);
    expect((await call('PATCH', `/milestones/${body.id}`, { status: 'late' })).status).toBe(422);
  });

  it('removes one, and 404s an unknown or malformed id', async () => {
    const { body } = await add();
    expect((await call('DELETE', `/milestones/${body.id}`)).status).toBe(204);
    expect(milestones).toEqual([]);
    expect((await call('DELETE', `/milestones/${body.id}`)).status).toBe(404);
    expect((await call('PATCH', '/milestones/not-a-uuid', { status: 'done' })).status).toBe(404);
  });

  it('rejects a blank title', async () => {
    expect((await call('POST', '/milestones', { title: ' ', area: 'Events', due_date: '2027-02-01' })).status).toBe(422);
  });
});

describe('fill from EOS', () => {
  it('returns the counted figures for a past month and saves nothing', async () => {
    const r = await call('GET', '/fill?month=2026-11');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ month: '2026-11', counts: { host_orgs_total: 30, mau: 4 }, partial: false });
    expect(snapshots).toEqual([]);
  });

  it('marks the current month as partial', async () => {
    const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date());
    expect((await call('GET', `/fill?month=${now}`)).body.partial).toBe(true);
  });

  it('refuses a bad or future month, and anyone but a super admin', async () => {
    expect((await call('GET', '/fill?month=2026-13')).status).toBe(422);
    expect((await call('GET', '/fill?month=2999-01')).status).toBe(422);
    expect((await call('GET', '/fill?month=2026-11', undefined, { superAdmin: false })).status).toBe(403);
  });
});
