// Withdrawing certificates: one place for the rule, used by the certificate page
// and by reopening a result that certificates were issued from.
import type { Request } from 'express';
import type { Prisma } from '../../infra/prisma.js';
import { can } from '../../http/middleware/can.js';
import { audit, AUDIT_ACTIONS } from '../iam/audit.service.js';
import { notifyCertificateRevoked } from './certificates.notifications.js';

type Actor = { id: string; isSuperAdmin: boolean };

/** Issuing and revoking belong to the institution's own issuers (owner/admin fallback). */
export async function canIssueFor(prisma: Prisma, user: Actor, organizationId: string): Promise<boolean> {
  return can(prisma, 'certificate.issue', {
    user: { id: user.id, isSuperAdmin: user.isSuperAdmin },
    scope: { organizationId },
    fallback: async () => !!(await prisma.organization_members.findFirst({
      where: { user_id: user.id, organization_id: organizationId, status: 'active', role: { in: ['owner', 'admin'] } },
      select: { id: true },
    })),
  });
}

/** Certificates still valid that were issued from this result. */
export function liveFixtureCertificates(prisma: Prisma, fixtureId: string) {
  return prisma.certificates.findMany({
    where: { fixture_id: fixtureId, revoked_at: null, superseded_at: null },
    select: { id: true, organization_id: true, user_id: true, championship_id: true, serial: true, payload: true },
  });
}

/** What reopening a result would leave behind, and whether this user may revoke it. */
export async function fixtureCertificateSummary(prisma: Prisma, user: Actor, fixtureId: string) {
  const certs = await liveFixtureCertificates(prisma, fixtureId);
  const orgs = [...new Set(certs.map((c) => c.organization_id))];
  const allowed = await Promise.all(orgs.map((o) => canIssueFor(prisma, user, o)));
  return { count: certs.length, can_revoke: certs.length > 0 && allowed.every(Boolean) };
}

type RevocableCert = Awaited<ReturnType<typeof liveFixtureCertificates>>[number];

/** Withdraw one certificate: the row, the audit entry, then a best-effort notice to its holder. */
export async function revokeCertificate(prisma: Prisma, req: Request, cert: RevocableCert, reason: string) {
  const row = await prisma.certificates.update({
    where: { id: cert.id },
    data: { revoked_at: new Date(), revoked_by: req.user!.id, revoked_reason: reason },
  });
  await audit(prisma, req, {
    action: AUDIT_ACTIONS.certificateRevoked,
    target: { type: 'certificates', id: cert.id, label: cert.serial },
    organizationId: cert.organization_id,
    summary: `Withdrew certificate ${cert.serial} - ${reason}`,
    diff: { revoked: { from: false, to: true } },
  });
  await notifyCertificateRevoked(
    prisma, cert.id, cert.user_id, cert.championship_id, (cert.payload as any)?.title, cert.serial, reason, req.user!.id,
  );
  return row;
}
