import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

// Personal plans are switched off in production (PERSONAL_PLANS_ON). These tests
// keep covering the ladder as it behaves when switched on; the last block covers off.
const personal = vi.hoisted(() => ({ on: true }));
vi.mock('../core/index.js', async (orig) => ({
  ...(await orig<typeof import('../core/index.js')>()),
  get PERSONAL_PLANS_ON() { return personal.on; },
}));

import {
  assertCapability,
  CapabilityRequiredError,
  clearPlanEnforcementCache,
  entitlementSnapshot,
  hasCapability,
  orgTier,
  personalTier,
  plansEnforced,
  tierFor,
  type EntitlementsPrisma,
} from './resolve.js';
import type { Tier } from '../core/index.js';

// A structural double, the way the API's own middleware tests do it. Records
// calls so the transaction-client contract can be checked: this module must read
// through whatever client it is handed, never a captured global.
function fakePrisma(over: {
  orgs?: Record<string, Tier>;
  users?: Record<string, Tier>;
} = {}) {
  const calls: string[] = [];
  const prisma: EntitlementsPrisma & { calls: string[] } = {
    calls,
    organizations: {
      async findUnique({ where }) {
        calls.push(`org:${where.id}`);
        const plan = over.orgs?.[where.id];
        return plan ? { plan } : null;
      },
    },
    users: {
      async findUnique({ where }) {
        calls.push(`user:${where.id}`);
        const personal_plan = over.users?.[where.id];
        return personal_plan ? { personal_plan } : null;
      },
    },
  };
  return prisma;
}

describe('reading a tier', () => {
  it('reads the organisation plan', async () => {
    const p = fakePrisma({ orgs: { iimb: 'max' } });
    expect(await orgTier(p, 'iimb')).toBe('max');
  });

  it('reads the personal plan independently of any org', async () => {
    const p = fakePrisma({ orgs: { iimb: 'max' }, users: { akash: 'free' } });
    expect(await personalTier(p, 'akash')).toBe('free');
  });

  it('treats a missing row as free rather than throwing', async () => {
    const p = fakePrisma();
    expect(await orgTier(p, 'nope')).toBe('free');
    expect(await personalTier(p, 'nope')).toBe('free');
  });
});

describe('tierFor picks the ladder from the capability', () => {
  it('uses the org plan for an org capability', async () => {
    const p = fakePrisma({ orgs: { iimb: 'max' }, users: { akash: 'free' } });
    expect(await tierFor(p, 'multi_campus', { userId: 'akash', organizationId: 'iimb' })).toBe('max');
    expect(p.calls).toEqual(['org:iimb']);
  });

  it('uses the personal plan for a personal capability, ignoring the org', async () => {
    const p = fakePrisma({ orgs: { iimb: 'max' }, users: { akash: 'pro' } });
    expect(await tierFor(p, 'advanced_stats', { userId: 'akash', organizationId: 'iimb' })).toBe('pro');
    expect(p.calls).toEqual(['user:akash']);
  });

  it('falls back to free for an org capability with no org in context', async () => {
    const p = fakePrisma({ users: { akash: 'max' } });
    expect(await tierFor(p, 'multi_campus', { userId: 'akash', organizationId: null })).toBe('free');
  });
});

describe('the two ladders do not cross', () => {
  // The mistake the shared `tier` type invites: an Enterprise org quietly
  // granting its players Elite. Sheet 06 says it must not.
  it('an org on max does not grant its player a personal capability', async () => {
    const p = fakePrisma({ orgs: { iimb: 'max' }, users: { akash: 'free' } });
    const holder = { userId: 'akash', organizationId: 'iimb' };
    expect(await hasCapability(p, 'ai_coach', holder)).toBe(false);
    expect(await hasCapability(p, 'advanced_stats', holder)).toBe(false);
    expect(await hasCapability(p, 'multi_campus', holder)).toBe(true);
  });

  it('a player on max does not grant their org an org capability', async () => {
    const p = fakePrisma({ orgs: { iimb: 'free' }, users: { akash: 'max' } });
    const holder = { userId: 'akash', organizationId: 'iimb' };
    expect(await hasCapability(p, 'ai_coach', holder)).toBe(true);
    expect(await hasCapability(p, 'multi_campus', holder)).toBe(false);
    expect(await hasCapability(p, 'audit_logs', holder)).toBe(false);
  });
});

describe('assertCapability', () => {
  it('passes silently when granted', async () => {
    const p = fakePrisma({ orgs: { iimb: 'pro' } });
    await expect(
      assertCapability(p, 'advanced_reports', { userId: 'u', organizationId: 'iimb' }),
    ).resolves.toBeUndefined();
  });

  it('throws a 403 naming the capability', async () => {
    const p = fakePrisma({ orgs: { iimb: 'pro' } });
    await expect(
      assertCapability(p, 'audit_logs', { userId: 'u', organizationId: 'iimb' }),
    ).rejects.toThrow(CapabilityRequiredError);

    const err = await assertCapability(p, 'sso', { userId: 'u', organizationId: 'iimb' })
      .catch((e) => e as CapabilityRequiredError);
    expect(err.status).toBe(403);
    expect(err.capability).toBe('sso');
    expect(err.ladder).toBe('org');
  });

  // The message crosses the wire and renders on the locked surface, so it is
  // held to the same rule: name the capability, never the price.
  it('produces a message that names no tier', async () => {
    const p = fakePrisma({ orgs: { iimb: 'free' } });
    const err = await assertCapability(p, 'benchmarking', { userId: 'u', organizationId: 'iimb' })
      .catch((e) => e as CapabilityRequiredError);
    const msg = err.message.toLowerCase();
    for (const forbidden of ['enterprise', 'elite', 'tier', 'upgrade', ' plan']) {
      expect(msg, `message mentions "${forbidden}"`).not.toContain(forbidden);
    }
  });
});

describe('entitlementSnapshot', () => {
  it('returns both ladders with the capabilities each grants', async () => {
    const p = fakePrisma({ orgs: { iimb: 'pro' }, users: { akash: 'max' } });
    const snap = await entitlementSnapshot(p, { userId: 'akash', organizationId: 'iimb' });

    expect(snap.org.tier).toBe('pro');
    expect(snap.org.capabilities).toContain('advanced_reports');
    expect(snap.org.capabilities).not.toContain('sso');

    expect(snap.personal.tier).toBe('max');
    expect(snap.personal.capabilities).toContain('ai_coach');

    // never mixes the ladders
    expect(snap.org.capabilities).not.toContain('ai_coach');
    expect(snap.personal.capabilities).not.toContain('multi_campus');
  });

  it('handles a caller with no organisation', async () => {
    const p = fakePrisma({ users: { akash: 'free' } });
    const snap = await entitlementSnapshot(p, { userId: 'akash', organizationId: null });
    expect(snap.org.tier).toBe('free');
    expect(snap.org.capabilities).toEqual(['create_event', 'stamped_certificates']);
  });

  it('reads through the client it is given, not a captured one', async () => {
    const p = fakePrisma({ orgs: { iimb: 'pro' }, users: { akash: 'pro' } });
    await entitlementSnapshot(p, { userId: 'akash', organizationId: 'iimb' });
    expect(p.calls.sort()).toEqual(['org:iimb', 'user:akash']);
  });
});

describe('the platform-wide plans switch', () => {
  const withSetting = (value: unknown, over: Parameters<typeof fakePrisma>[0] = {}) => ({
    ...fakePrisma(over),
    platform_settings: { async findUnique() { return value === undefined ? null : { value }; } },
  });
  beforeEach(() => clearPlanEnforcementCache());

  it('treats everyone as the top tier while plans are off', async () => {
    const p = withSetting(false, { orgs: { iimb: 'free' }, users: { u1: 'free' } });
    expect(await orgTier(p, 'iimb')).toBe('max');
    expect(await personalTier(p, 'u1')).toBe('max');
    expect(await hasCapability(p, 'audit_logs', { userId: 'u1', organizationId: 'iimb' })).toBe(true);
    expect((await entitlementSnapshot(p, { userId: 'u1', organizationId: 'iimb' })).plans_enforced).toBe(false);
  });

  it('applies the saved plans again when switched back on', async () => {
    const p = withSetting(true, { orgs: { iimb: 'free' } });
    expect(await orgTier(p, 'iimb')).toBe('free');
  });

  it('counts a missing setting or a failed read as enforced', async () => {
    expect(await plansEnforced(withSetting(undefined))).toBe(true);
    clearPlanEnforcementCache();
    const broken = { ...fakePrisma(), platform_settings: { async findUnique(): Promise<never> { throw new Error('no table'); } } };
    expect(await plansEnforced(broken)).toBe(true);
  });
});

describe('while personal plans are not on sale', () => {
  beforeEach(() => { personal.on = false; });
  afterEach(() => { personal.on = true; });

  it('grants every personal capability to everyone, without reading the plan', async () => {
    const p = fakePrisma({ orgs: { iimb: 'free' }, users: { akash: 'free' } });
    expect(await personalTier(p, 'akash')).toBe('max');
    expect(await hasCapability(p, 'advanced_stats', { userId: 'akash' })).toBe(true);
    expect(await hasCapability(p, 'ai_coach', { userId: 'akash', organizationId: 'iimb' })).toBe(true);
    // The org ladder is untouched.
    expect(await hasCapability(p, 'audit_logs', { userId: 'akash', organizationId: 'iimb' })).toBe(false);
    expect(p.calls).not.toContain('user:akash');
  });
});
