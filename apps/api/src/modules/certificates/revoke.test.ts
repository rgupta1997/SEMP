import { describe, expect, it, vi } from 'vitest';

const allowedOrgs = new Set<string>();
vi.mock('../../http/middleware/can.js', () => ({
  can: async (_p: unknown, _perm: string, ctx: { scope: { organizationId: string } }) => allowedOrgs.has(ctx.scope.organizationId),
}));
vi.mock('../iam/audit.service.js', () => ({ audit: vi.fn(), AUDIT_ACTIONS: { certificateRevoked: 'certificate.revoked' } }));
vi.mock('./certificates.notifications.js', () => ({ notifyCertificateRevoked: vi.fn() }));

const { fixtureCertificateSummary, revokeCertificate } = await import('./revoke.js');

const cert = (id: string, org: string) => ({ id, organization_id: org, user_id: 'u1', championship_id: 'c1', serial: `S-${id}`, payload: { title: 'Gold' } });
const db = (rows: ReturnType<typeof cert>[]) => {
  const update = vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data }));
  return {
    certificates: { findMany: vi.fn(async ({ where }: any) => (where.fixture_id === 'f1' ? rows : [])), update },
    update,
  } as any;
};
const user = { id: 'me', isSuperAdmin: false };

describe('certificates issued from a result being reopened', () => {
  it('counts the live ones and lets an issuer of every institution revoke them', async () => {
    allowedOrgs.clear(); allowedOrgs.add('host');
    expect(await fixtureCertificateSummary(db([cert('a', 'host'), cert('b', 'host')]), user, 'f1')).toEqual({ count: 2, can_revoke: true });
  });

  it('warns but does not offer revoking to someone who cannot issue for one of the institutions', async () => {
    allowedOrgs.clear(); allowedOrgs.add('host');
    expect(await fixtureCertificateSummary(db([cert('a', 'host'), cert('b', 'other')]), user, 'f1')).toEqual({ count: 2, can_revoke: false });
  });

  it('has nothing to warn about when none were issued', async () => {
    expect(await fixtureCertificateSummary(db([]), user, 'f1')).toEqual({ count: 0, can_revoke: false });
  });

  it('revokes with the reason and who did it', async () => {
    const p = db([]);
    await revokeCertificate(p, { user: { id: 'me' } } as any, cert('a', 'host'), 'Result reopened: wrong lane');
    expect(p.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'a' }, data: expect.objectContaining({ revoked_by: 'me', revoked_reason: 'Result reopened: wrong lane' }),
    }));
  });
});
