import { Router } from 'express';
import { z } from 'zod';
import { AWARD_LEVEL } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { can } from '../../http/middleware/can.js';
import { makeGuards } from '../../http/middleware/permissions.js';
import { assertSportIssue, type IssueAccess } from './issue-access.js';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import { assertNotArchived } from '../championships/championship-archive.service.js';
import { assertOrgNotArchived } from '../iam/organization-archive.service.js';
import { audit, AUDIT_ACTIONS } from '../iam/audit.service.js';
import {
  allocateNumber, codeFor, formatSerial, newToken, signCertificate, type CertificateFacts,
} from './certificates.service.js';
import { renderCertificateHtml, sampleFacts } from './render.js';
import { CERTIFICATE_PRESETS, presetById } from './presets.js';
import { certificateActivity, certificateOverview, certificatePendingByEvent, certificateTrail, statusOf } from './overview.js';
import { env } from '../../config/env.js';
import { notifyCertificateGenerated, notifyCertificateRevoked } from './certificates.notifications.js';
import { alreadyIssued, candidateKey, candidatesFor, needsTeamFilter, RECIPIENT_CATEGORIES, type RecipientCategory } from './recipients.js';

// Certificates: templates (J4-E6), bulk issue (J4-E7), and the register behind them.
// Public verification lives in the public router - it must be reachable with no account.

const templateSchema = z.object({
  name: z.string().min(1).max(160),
  code: z.string().max(8).nullish(),
  design: z.record(z.unknown()).default({}),
  is_default: z.boolean().optional(),
});

const recipientFiltersSchema = z.object({
  sport_id: z.string().uuid().nullish(),
  tournament_discipline_id: z.string().uuid().nullish(),
  team_id: z.string().uuid().nullish(),
  /** Special awards only. */
  award_level: z.enum(AWARD_LEVEL).nullish(),
}).default({});

const candidatesQuerySchema = z.object({
  championship_id: z.string().uuid(),
  category: z.enum(RECIPIENT_CATEGORIES as [RecipientCategory, ...RecipientCategory[]]),
  sport_id: z.string().uuid().optional(),
  tournament_discipline_id: z.string().uuid().optional(),
  team_id: z.string().uuid().optional(),
  award_level: z.enum(AWARD_LEVEL).optional(),
});

const generateSchema = z.object({
  championship_id: z.string().uuid(),
  // The Recipients-step category this run certifies. One category per call - the
  // wizard's Templates step configures each category separately (its own template,
  // its own issuing rule), so a mixed-category batch would have nowhere to carry that.
  category: z.enum(RECIPIENT_CATEGORIES as [RecipientCategory, ...RecipientCategory[]]),
  template_id: z.string().uuid().nullish(),
  filters: recipientFiltersSchema,
  // The Review step's per-recipient toggle: candidates the caller has switched off,
  // even though the scope+category above would otherwise include them.
  excluded_user_ids: z.array(z.string().uuid()).default([]),
  // The same toggle by candidate key - needed where one person is several candidates
  // (two awards, two certificates). Keys come from the candidates endpoint.
  excluded_keys: z.array(z.string().max(240)).max(2000).default([]),
  // Capped at one championship's worth. The 15s Lambda ceiling is the reason this is
  // chunked by the caller rather than run as one unbounded job (see DEPLOYMENT.md).
  limit: z.number().int().min(1).max(500).optional(),
});

export function makeCertificatesRouter(prisma: Prisma): Router {
  const router = Router();

  const assertIssuer = async (req: any, organizationId: string) => {
    const allowed = await can(prisma, 'certificate.issue', {
      user: { id: req.user!.id, isSuperAdmin: req.user!.isSuperAdmin },
      scope: { organizationId },
      fallback: async () => !!(await prisma.organization_members.findFirst({
        where: { user_id: req.user!.id, organization_id: organizationId, status: 'active', role: { in: ['owner', 'admin'] } },
        select: { id: true },
      })),
    });
    if (!allowed) throw new ForbiddenError('You do not have permission to issue certificates for this institution.');
  };

  // The event's organisers issue for the event's host organisation too: an overall
  // organiser for the whole event, a sport organiser for their sports only. Revoking,
  // templates and the institution's full register stay with its own issuers.
  const guards = makeGuards(prisma);
  const issueAccess = async (req: any, organizationId: string, championshipId?: string | null): Promise<IssueAccess> => {
    try {
      await assertIssuer(req, organizationId);
      return 'issuer';
    } catch (err) {
      if (!championshipId) throw err;
      const champ = await prisma.championships.findUnique({ where: { id: championshipId }, select: { host_organization_id: true } });
      if (champ?.host_organization_id !== organizationId) throw err;
      const scope = await guards.eventScope(req.user!.id, championshipId);
      if (!scope || (Array.isArray(scope) && scope.length === 0)) throw err;
      return scope;
    }
  };

  // ---- the manager's dashboard ------------------------------------------------
  router.get('/organizations/:id/certificates/overview', asyncHandler(async (req, res) => {
    await assertIssuer(req, req.params.id);
    const [stats, activity] = await Promise.all([
      certificateOverview(prisma, req.params.id),
      certificateActivity(prisma, req.params.id),
    ]);
    res.json({ ...stats, activity });
  }));

  /** Every event this org hosts, with its own pending-generation count - what the
   *  Generate-certificates picker shows beside each name. */
  router.get('/organizations/:id/certificates/pending-by-event', asyncHandler(async (req, res) => {
    await assertIssuer(req, req.params.id);
    res.json({ rows: await certificatePendingByEvent(prisma, req.params.id) });
  }));

  // ---- templates (J4-E6) -----------------------------------------------------
  router.get('/organizations/:id/certificate-templates', asyncHandler(async (req, res) => {
    await issueAccess(req, req.params.id, typeof req.query.championship_id === 'string' ? req.query.championship_id : null);
    const rows = await prisma.certificate_templates.findMany({
      where: { organization_id: req.params.id, archived_at: null },
      orderBy: [{ is_default: 'desc' }, { created_at: 'desc' }],
    });
    // "Used N times" on the gallery card, counted rather than stored - a denormalised
    // counter here would drift the first time a certificate is deleted.
    const used = await prisma.certificates.groupBy({
      by: ['template_id'],
      where: { organization_id: req.params.id },
      _count: { _all: true },
    });
    const byTemplate = new Map(used.map((u) => [u.template_id, u._count._all]));
    res.json({ rows: rows.map((r) => ({ ...r, used_count: byTemplate.get(r.id) ?? 0 })) });
  }));

  /** The starter designs. Not rows yet - an institution copies the one it wants. */
  router.get('/organizations/:id/certificate-presets', asyncHandler(async (req, res) => {
    await assertIssuer(req, req.params.id);
    const mine = await prisma.certificate_templates.findMany({
      where: { organization_id: req.params.id, archived_at: null },
      select: { design: true },
    });
    const taken = new Set(mine.map((t) => (t.design as any)?.layout).filter(Boolean));
    res.json({
      rows: CERTIFICATE_PRESETS.map((p) => ({
        id: p.id, name: p.name, category: p.category, blurb: p.blurb, design: p.design,
        // Already copied? Say so, rather than letting somebody make five Classic Laurels.
        in_use: taken.has(p.id),
      })),
    });
  }));

  router.post('/organizations/:id/certificate-templates/from-preset', validateBody(z.object({
    preset_id: z.string().min(1), name: z.string().min(1).max(160).optional(), is_default: z.boolean().optional(),
  })), asyncHandler(async (req, res) => {
    const organizationId = req.params.id;
    await assertIssuer(req, organizationId);
    const preset = presetById(req.body.preset_id);
    if (!preset) throw new NotFoundError('Certificate design');

    const name = req.body.name ?? preset.name;
    const row = await prisma.$transaction(async (tx) => {
      if (req.body.is_default) {
        await tx.certificate_templates.updateMany({
          where: { organization_id: organizationId, is_default: true }, data: { is_default: false },
        });
      }
      const count = await tx.certificate_templates.count({ where: { organization_id: organizationId, archived_at: null } });
      return tx.certificate_templates.create({
        data: {
          organization_id: organizationId,
          name,
          code: codeFor(name).toUpperCase().slice(0, 8),
          // Copied, not referenced: editing the wording later must not require us to
          // ship a release, and a preset changing upstream must not silently restyle
          // certificates an institution has already approved.
          design: preset.design as object,
          is_default: req.body.is_default ?? count === 0,
          created_by: req.user!.id,
        },
      });
    });

    await audit(prisma, req, {
      action: AUDIT_ACTIONS.certificateTemplateCreated,
      target: { type: 'certificate_templates', id: row.id, label: row.name },
      organizationId,
      summary: `Added the certificate template ${row.name} from the ${preset.name} design`,
    });
    res.status(201).json(row);
  }));

  /** What a design actually looks like, on sample facts. Powers the gallery tiles
   *  and the full-size preview screen - the thumbnail IS the template, so it can
   *  never drift from what gets printed. */
  const previewHtml = async (res: any, organizationName: string, design: any, bare: boolean, category?: string) => {
    const html = await renderCertificateHtml({
      facts: sampleFacts(organizationName),
      verifyUrl: `${env.WEB_APP_URL}/verify/sample`,
      design, bare,
      // Lets the editor show "Preview as: Winner / Participation" - unrecognised or
      // missing values fall back to the achievement wording, same as before this existed.
      category: (RECIPIENT_CATEGORIES as string[]).includes(category ?? '') ? (category as RecipientCategory) : undefined,
    });
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  };

  router.get('/organizations/:id/certificate-presets/:presetId/preview', asyncHandler(async (req, res) => {
    await assertIssuer(req, req.params.id);
    const preset = presetById(req.params.presetId);
    if (!preset) throw new NotFoundError('Certificate design');
    const org = await prisma.organizations.findUnique({ where: { id: req.params.id }, select: { name: true } });
    await previewHtml(res, org?.name ?? 'Your institution', preset.design, req.query.bare === '1', req.query.category as string);
  }));

  router.get('/certificate-templates/:templateId/preview', asyncHandler(async (req, res) => {
    const tpl = await prisma.certificate_templates.findUnique({
      where: { id: req.params.templateId },
      include: { organizations: { select: { name: true } } },
    });
    if (!tpl) throw new NotFoundError('Certificate template');
    await assertIssuer(req, tpl.organization_id);
    await previewHtml(res, tpl.organizations?.name ?? 'Your institution', tpl.design, req.query.bare === '1', req.query.category as string);
  }));

  router.post('/organizations/:id/certificate-templates', validateBody(templateSchema), asyncHandler(async (req, res) => {
    const organizationId = req.params.id;
    await assertIssuer(req, organizationId);
    const body = req.body as z.infer<typeof templateSchema>;

    const row = await prisma.$transaction(async (tx) => {
      // One default, enforced by a partial unique index - so stand the old one down
      // first rather than letting the insert fail on a race.
      if (body.is_default) {
        await tx.certificate_templates.updateMany({
          where: { organization_id: organizationId, is_default: true }, data: { is_default: false },
        });
      }
      const count = await tx.certificate_templates.count({ where: { organization_id: organizationId, archived_at: null } });
      return tx.certificate_templates.create({
        data: {
          organization_id: organizationId,
          name: body.name,
          code: (body.code ?? codeFor(body.name)).toUpperCase().slice(0, 8),
          design: body.design as object,
          // The first template an institution creates is its default, because a
          // generator with no default to fall back on is a dead end.
          is_default: body.is_default ?? count === 0,
          created_by: req.user!.id,
        },
      });
    });

    await audit(prisma, req, {
      action: AUDIT_ACTIONS.certificateTemplateCreated,
      target: { type: 'certificate_templates', id: row.id, label: row.name },
      organizationId,
      summary: `Created the certificate template ${row.name}`,
    });
    res.status(201).json(row);
  }));

  router.patch('/certificate-templates/:templateId', validateBody(templateSchema.partial()), asyncHandler(async (req, res) => {
    const existing = await prisma.certificate_templates.findUnique({ where: { id: req.params.templateId } });
    if (!existing) throw new NotFoundError('Template');
    await assertIssuer(req, existing.organization_id);
    await assertOrgNotArchived(prisma, existing.organization_id);
    const body = req.body as Partial<z.infer<typeof templateSchema>>;

    const row = await prisma.$transaction(async (tx) => {
      if (body.is_default) {
        await tx.certificate_templates.updateMany({
          where: { organization_id: existing.organization_id, is_default: true }, data: { is_default: false },
        });
      }
      return tx.certificate_templates.update({
        where: { id: existing.id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.code !== undefined ? { code: (body.code ?? '').toUpperCase().slice(0, 8) } : {}),
          ...(body.design !== undefined ? { design: body.design as object } : {}),
          ...(body.is_default !== undefined ? { is_default: body.is_default } : {}),
          updated_at: new Date(),
        },
      });
    });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.certificateTemplateUpdated,
      target: { type: 'certificate_templates', id: row.id, label: row.name },
      organizationId: existing.organization_id,
      summary: `Updated the certificate template ${row.name}`,
    });
    res.json(row);
  }));

  // Archived, never deleted: a certificate names the template it was issued from, and
  // a register that points at a missing template cannot explain its own artefacts.
  router.delete('/certificate-templates/:templateId', asyncHandler(async (req, res) => {
    const existing = await prisma.certificate_templates.findUnique({ where: { id: req.params.templateId } });
    if (!existing) throw new NotFoundError('Template');
    await assertIssuer(req, existing.organization_id);
    await assertOrgNotArchived(prisma, existing.organization_id);
    await prisma.certificate_templates.update({ where: { id: existing.id }, data: { archived_at: new Date(), is_default: false } });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.certificateTemplateArchived,
      target: { type: 'certificate_templates', id: existing.id, label: existing.name },
      organizationId: existing.organization_id,
      summary: `Archived the certificate template ${existing.name}`,
    });
    res.status(204).send();
  }));

  // ---- Recipients step: live counts and the Review-step list -----------------
  router.get('/organizations/:id/certificates/candidates', asyncHandler(async (req, res) => {
    const organizationId = req.params.id;
    const access = await issueAccess(req, organizationId, typeof req.query.championship_id === 'string' ? req.query.championship_id : null);
    const q = candidatesQuerySchema.parse({
      championship_id: req.query.championship_id, category: req.query.category,
      sport_id: req.query.sport_id, tournament_discipline_id: req.query.tournament_discipline_id, team_id: req.query.team_id,
      award_level: req.query.award_level || undefined,
    });
    assertSportIssue(access, q.category, q.sport_id);
    const champ = await prisma.championships.findUnique({ where: { id: q.championship_id }, select: { id: true } });
    if (!champ) throw new NotFoundError('Championship');

    const filters = {
      sportId: q.sport_id, tournamentDisciplineId: q.tournament_discipline_id,
      // Organising team and Officials have no sport/discipline/team column to match
      // against - Team only makes sense for the four roster/achievement categories.
      teamId: needsTeamFilter(q.category) ? q.team_id : undefined,
      awardLevel: q.category === 'awards' ? q.award_level : undefined,
    };
    const [candidates, already] = await Promise.all([
      candidatesFor(prisma, q.championship_id, q.category, filters),
      alreadyIssued(prisma, organizationId, q.championship_id, q.category),
    ]);

    res.json({
      rows: candidates.map((c) => ({
        key: candidateKey(c), user_id: c.userId, name: c.name, title: c.title, sport: c.sportName,
        scope: c.scope ?? null, team: c.team ?? null,
        already_issued: already.has(candidateKey(c)),
      })),
      count: candidates.length,
    });
  }));

  // ---- bulk issue (J4-E7) ----------------------------------------------------
  router.post('/organizations/:id/certificates/generate', validateBody(generateSchema), asyncHandler(async (req, res) => {
    const organizationId = req.params.id;
    const body = req.body as z.infer<typeof generateSchema>;
    assertSportIssue(await issueAccess(req, organizationId, body.championship_id), body.category, body.filters?.sport_id);
    // Issuing is a change to the event, and an archived event takes none.
    await assertNotArchived(prisma, body.championship_id);

    const [org, champ, template] = await Promise.all([
      prisma.organizations.findUnique({ where: { id: organizationId }, select: { name: true } }),
      prisma.championships.findUnique({ where: { id: body.championship_id }, select: { id: true, name: true } }),
      body.template_id
        ? prisma.certificate_templates.findUnique({ where: { id: body.template_id } })
        : prisma.certificate_templates.findFirst({ where: { organization_id: organizationId, is_default: true, archived_at: null } }),
    ]);
    if (!org) throw new NotFoundError('Organisation');
    if (!champ) throw new NotFoundError('Championship');
    if (!template) throw new BusinessRuleError('Create a certificate template before generating - there is nothing to issue from.');
    if (template.organization_id !== organizationId) throw new ForbiddenError('That template belongs to another institution.');

    const filters = {
      sportId: body.filters.sport_id ?? undefined,
      tournamentDisciplineId: body.filters.tournament_discipline_id ?? undefined,
      teamId: needsTeamFilter(body.category) ? body.filters.team_id ?? undefined : undefined,
      awardLevel: body.category === 'awards' ? body.filters.award_level ?? undefined : undefined,
    };
    const excluded = new Set(body.excluded_user_ids);
    const excludedKeys = new Set(body.excluded_keys);
    const candidates = (await candidatesFor(prisma, champ.id, body.category, filters, body.limit ?? 500))
      .filter((c) => !excluded.has(c.userId) && !excludedKeys.has(candidateKey(c)));
    if (!candidates.length) {
      return void res.json({ issued: 0, skipped: 0, results: [], note: 'Nothing in scope to certify for this category and filter set.' });
    }

    const year = new Date().getUTCFullYear();
    const results: Array<{ user_id: string; ok: boolean; serial?: string; reason?: string }> = [];
    let issued = 0;
    let skipped = 0;

    // The row one candidate becomes, given the number allocated to it.
    const certificateRow = (c: (typeof candidates)[number], code: string, seq: number) => {
      const serial = formatSerial(year, code, seq);
      const facts: CertificateFacts = {
        serial,
        recipient_name: c.name,
        organization_name: org.name,
        championship_name: champ.name,
        sport: c.sportName,
        title: c.title,
        issued_on: new Date().toISOString().slice(0, 10),
        // Only on award certificates: absent keys leave every other signature unchanged.
        ...(c.scope ? { scope: c.scope } : {}),
        ...(c.team ? { team: c.team } : {}),
      };
      return {
        organization_id: organizationId, template_id: template.id, championship_id: champ.id,
        fixture_id: c.fixtureId, user_id: c.userId, recipient_name: facts.recipient_name,
        recipient_category: body.category,
        serial, seq, year, code,
        payload: facts as unknown as object,
        signature: signCertificate(facts),
        token: newToken(),
        issued_by: req.user!.id,
        lock_version: c.lockVersion ?? null,
        award_ref: c.awardRef ?? null,
      };
    };

    // Results land by candidate position, so the response keeps candidate order even
    // though issuing is grouped by serial code below.
    const byIndex: Array<{ user_id: string; ok: boolean; serial?: string; reason?: string }> = [];
    const issuedCerts: Array<{ id: string; userId: string; title: string | null }> = [];

    // One transaction per certificate in the worst case, never one for the whole batch
    // (that would hold the counter lock for the whole run, and a failure at row 299
    // would throw away 298 good certificates). Per-row means a bad row is reported and
    // the rest still issue - the same shape as bulk lock (J4-E1-S2).
    const issueOne = async (c: (typeof candidates)[number], i: number, code: string) => {
      try {
        const cert = await prisma.$transaction(async (tx) => {
          const seq = await allocateNumber(tx, organizationId, year, code);
          return tx.certificates.create({ data: certificateRow(c, code, seq) });
        });
        issued++;
        byIndex[i] = { user_id: c.userId, ok: true, serial: cert.serial };
        issuedCerts.push({ id: cert.id, userId: c.userId, title: c.title });
      } catch (e: any) {
        // The partial unique index catches a re-run: somebody already has this
        // certificate, which is a skip and not an error.
        const dupe = e?.code === 'P2002';
        skipped++;
        byIndex[i] = { user_id: c.userId, ok: false, reason: dupe ? 'already issued' : (e?.message ?? 'failed').slice(0, 120) };
      }
    };

    // The fast path: everyone sharing a serial code is issued in ONE transaction - a
    // block of consecutive numbers reserved in one statement, one insert for the lot.
    // Per row that was a transaction, an allocation and an insert apiece, which on
    // 300 rows ran up against the 15s Lambda ceiling. The block is reserved the way
    // next_certificate_number() reserves one (same upsert, + k instead of + 1) and
    // inside the same transaction as the inserts, so it is exactly as gapless: if
    // anything in the group fails, the whole group rolls back, numbers included, and
    // falls back to the per-row path - which reports each skip just as before.
    const groups = new Map<string, Array<{ c: (typeof candidates)[number]; i: number }>>();
    candidates.forEach((c, i) => {
      const code = (template.code || codeFor(c.sportName)).toUpperCase().slice(0, 8);
      const g = groups.get(code) ?? [];
      g.push({ c, i });
      groups.set(code, g);
    });

    for (const [code, group] of groups) {
      let block: { first: number; rows: Array<{ id: string; serial: string }> } | null = null;
      try {
        block = await prisma.$transaction(async (tx) => {
          const [{ last }] = await tx.$queryRaw<Array<{ last: number }>>`
            insert into certificate_counters (organization_id, year, code, next_number)
                 values (${organizationId}::uuid, ${year}::smallint, ${code}::varchar, ${group.length}::int)
            on conflict (organization_id, year, code) do update
                    set next_number = certificate_counters.next_number + ${group.length}::int
              returning next_number as last`;
          const first = last - group.length + 1;
          const rows = await tx.certificates.createManyAndReturn({
            data: group.map(({ c }, k) => certificateRow(c, code, first + k)),
            select: { id: true, serial: true },
          });
          return { first, rows };
        });
      } catch {
        block = null; // a clash somewhere in the group - fall back to row by row
      }

      if (!block) {
        for (const { c, i } of group) await issueOne(c, i, code);
        continue;
      }
      // Candidate k got number first + k, so its serial says which row is whose.
      const idBySerial = new Map(block.rows.map((r) => [r.serial, r.id]));
      group.forEach(({ c, i }, k) => {
        const serial = formatSerial(year, code, block!.first + k);
        issued++;
        byIndex[i] = { user_id: c.userId, ok: true, serial };
        issuedCerts.push({ id: idBySerial.get(serial)!, userId: c.userId, title: c.title });
      });
    }
    results.push(...byIndex);

    // Only after everything is committed - a notification cannot be taken back.
    for (const cert of issuedCerts) {
      await notifyCertificateGenerated(prisma, cert.id, cert.userId, cert.title, req.user!.id);
    }

    await audit(prisma, req, {
      action: AUDIT_ACTIONS.certificatesGenerated,
      target: { type: 'championships', id: champ.id, label: champ.name },
      organizationId, championshipId: champ.id,
      summary: `Generated ${issued} ${body.category} certificate${issued === 1 ? '' : 's'} for ${champ.name}`,
      diff: { issued: { from: 0, to: issued }, skipped: { from: 0, to: skipped } },
    });

    res.json({ issued, skipped, template: { id: template.id, name: template.name }, results });
  }));

  // ---- the issued register -----------------------------------------------------
  const registerWhere = (organizationId: string, query: Record<string, string | undefined>) => {
    const { championship_id: championshipId, sport, status, q } = query;
    return {
      organization_id: organizationId,
      ...(championshipId ? { championship_id: championshipId } : {}),
      // Sport lives in the frozen payload, not a column - the certificate says what it
      // said on the day, even if the discipline is renamed afterwards.
      ...(sport ? { payload: { path: ['sport'], equals: sport } } : {}),
      ...(status === 'withdrawn' ? { revoked_at: { not: null } } : {}),
      ...(status === 'live' ? { revoked_at: null, superseded_at: null } : {}),
      ...(status === 'superseded' ? { superseded_at: { not: null } } : {}),
      ...(q ? {
        OR: [
          { recipient_name: { contains: q, mode: 'insensitive' as const } },
          { serial: { contains: q, mode: 'insensitive' as const } },
        ],
      } : {}),
    };
  };

  const REGISTER_SELECT = {
    id: true, serial: true, recipient_name: true, issued_at: true, revoked_at: true,
    revoked_reason: true, superseded_at: true, token: true, payload: true,
    championships: { select: { id: true, name: true } },
    certificate_templates: { select: { id: true, name: true } },
  } as const;

  /**
   * The event a certificate is for. Its championship link is removed when an archived
   * event is purged, so fall back to the name frozen into its payload at issue.
   */
  const withEvent = <T extends { championships: { name: string } | null; payload: unknown }>(r: T) => {
    const name = (r.payload as any)?.championship_name as string | undefined;
    return { ...r, championships: r.championships ?? (name ? { id: null, name } : null) };
  };

  /** Scans per certificate, so the register can show VERIFIED rather than guess it. */
  const scanCounts = async (ids: string[]) => {
    if (!ids.length) return new Map<string, number>();
    const g = await prisma.certificate_verifications.groupBy({
      by: ['certificate_id'], where: { certificate_id: { in: ids }, outcome: 'authentic' }, _count: { _all: true },
    });
    return new Map(g.map((r) => [r.certificate_id, r._count._all]));
  };

  router.get('/organizations/:id/certificates', asyncHandler(async (req, res) => {
    const organizationId = req.params.id;
    const query = req.query as Record<string, string | undefined>;
    const access = await issueAccess(req, organizationId, query.championship_id);
    let where = registerWhere(organizationId, query) as any;
    // A sport organiser sees this event's certificates for their sports only.
    let names: string[] | null = null;
    if (Array.isArray(access)) {
      names = (await prisma.sports.findMany({ where: { id: { in: access } }, select: { name: true } })).map((s) => s.name);
      where = { AND: [where, { OR: names.map((n) => ({ payload: { path: ['sport'], equals: n } })) }] };
    }

    const pageSize = Math.min(Math.max(Number(query.page_size) || 25, 1), 200);
    const page = Math.max(Number(query.page) || 1, 1);

    const champId = query.championship_id || null;
    const [rows, matching, total, revoked, scans, sportRows] = await Promise.all([
      prisma.certificates.findMany({
        where, orderBy: [{ issued_at: 'desc' }],
        skip: (page - 1) * pageSize, take: pageSize, select: REGISTER_SELECT,
      }),
      prisma.certificates.count({ where }),
      // Totals are the institution's own figures; an event organiser sees their slice.
      prisma.certificates.count({ where: access === 'issuer' ? { organization_id: organizationId } : where }),
      prisma.certificates.count({ where: access === 'issuer' ? { organization_id: organizationId, revoked_at: { not: null } } : { AND: [where, { revoked_at: { not: null } }] } }),
      prisma.certificate_verifications.count({ where: { certificates: access === 'issuer' ? { organization_id: organizationId } : where } }),
      // The sport picker's options: every sport in the register (this event's, if one is picked),
      // not just the sports on the current page.
      prisma.$queryRaw<Array<{ sport: string }>>`
        select distinct payload->>'sport' as sport from certificates
         where organization_id = ${organizationId}::uuid
           and (${champId}::uuid is null or championship_id = ${champId}::uuid)
           and coalesce(payload->>'sport', '') <> ''`,
    ]);
    const sports = sportRows.map((r) => r.sport).filter((x) => !names || names.includes(x)).sort((a, b) => a.localeCompare(b));

    const byCert = await scanCounts(rows.map((r) => r.id));
    res.json({
      rows: rows.map((r) => ({
        ...withEvent(r),
        sport: (r.payload as any)?.sport ?? null,
        title: (r.payload as any)?.title ?? null,
        scans: byCert.get(r.id) ?? 0,
        status: statusOf({ ...r, _scans: byCert.get(r.id) ?? 0 }),
      })),
      page: { page, page_size: pageSize, matching, pages: Math.max(Math.ceil(matching / pageSize), 1) },
      // 'issuer' = the institution's own issuer; otherwise an event organiser's slice.
      access: access === 'issuer' ? 'issuer' : Array.isArray(access) ? 'sports' : 'event',
      summary: { total, revoked, live: total - revoked, verification_scans: scans },
      sports,
    });
  }));

  /** The register's Export button. CSV, because the next stop is always a spreadsheet. */
  router.get('/organizations/:id/certificates/export', asyncHandler(async (req, res) => {
    const organizationId = req.params.id;
    await assertIssuer(req, organizationId);
    const where = registerWhere(organizationId, req.query as Record<string, string | undefined>) as any;

    const rows = await prisma.certificates.findMany({
      where, orderBy: [{ issued_at: 'desc' }], take: 5000, select: REGISTER_SELECT,
    });
    const byCert = await scanCounts(rows.map((r) => r.id));

    // Quote everything: a recipient called "Rao, Meera" must not become two columns.
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['Certificate ID', 'Recipient', 'Event', 'Sport', 'Achievement', 'Issue Date', 'Status', 'Verification scans', 'Verify URL'];
    const body = rows.map((r) => [
      r.serial, r.recipient_name, withEvent(r).championships?.name ?? '', (r.payload as any)?.sport ?? '',
      (r.payload as any)?.title ?? '', r.issued_at.toISOString().slice(0, 10),
      statusOf({ ...r, _scans: byCert.get(r.id) ?? 0 }), byCert.get(r.id) ?? 0,
      `${env.WEB_APP_URL}/verify/${r.token}`,
    ].map(cell).join(','));

    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="certificates-${new Date().toISOString().slice(0, 10)}.csv"`);
    // BOM so Excel opens UTF-8 names correctly rather than mangling them.
    res.send(`﻿${[header.map(cell).join(','), ...body].join('\r\n')}`);
  }));

  /** One certificate, with its own timeline - the detail screen. */
  router.get('/certificates/:certId', asyncHandler(async (req, res) => {
    const cert = await prisma.certificates.findUnique({
      where: { id: req.params.certId },
      select: {
        ...REGISTER_SELECT, organization_id: true, championship_id: true, user_id: true,
        fixture_id: true, signature: true, lock_version: true,
        organizations: { select: { id: true, name: true } },
        users_certificates_issued_byTousers: { select: { id: true, name: true } },
      },
    });
    if (!cert) throw new NotFoundError('Certificate');
    await assertIssuer(req, cert.organization_id);

    const [trail, byCert, team] = await Promise.all([
      certificateTrail(prisma, cert.id),
      scanCounts([cert.id]),
      // "Team" on the design's information panel - real if the honour came from one.
      cert.user_id && cert.championship_id
        ? prisma.team_members.findFirst({
          where: { user_id: cert.user_id, teams: { team_entries: { some: { championship_id: cert.championship_id } } } },
          select: { teams: { select: { id: true, name: true } } },
        })
        : null,
    ]);

    res.json({
      ...cert,
      sport: (cert.payload as any)?.sport ?? null,
      title: (cert.payload as any)?.title ?? null,
      scans: byCert.get(cert.id) ?? 0,
      status: statusOf({ ...cert, _scans: byCert.get(cert.id) ?? 0 }),
      team: team?.teams ?? null,
      issued_by_name: cert.users_certificates_issued_byTousers?.name ?? null,
      verify_url: `${env.WEB_APP_URL}/verify/${cert.token}`,
      trail,
    });
  }));

  // ---- the artefact -----------------------------------------------------------
  //
  // Two doors to the same document. The recipient reaches their own without needing
  // anyone's permission - a certificate you have to ask an administrator for every
  // time is not really yours - and staff reach any of their institution's.
  const renderFor = async (req: any, res: any, certId: string, opts: { asOwner: boolean }) => {
    const cert = await prisma.certificates.findUnique({
      where: { id: certId },
      include: { certificate_templates: { select: { design: true } } },
    });
    if (!cert) throw new NotFoundError('Certificate');

    if (opts.asOwner) {
      if (cert.user_id !== req.user!.id) throw new ForbiddenError('This certificate belongs to somebody else.');
    } else {
      await assertIssuer(req, cert.organization_id);
    }

    const html = await renderCertificateHtml({
      facts: cert.payload as unknown as CertificateFacts,
      verifyUrl: `${env.WEB_APP_URL}/verify/${cert.token}`,
      design: (cert.certificate_templates?.design ?? null) as any,
      category: cert.recipient_category as RecipientCategory,
      // A withdrawn certificate still renders - so the holder can see what happened -
      // but it is stamped, because handing back a clean copy of a revoked document is
      // exactly how a revoked document keeps circulating.
      invalid: cert.revoked_at ? 'withdrawn' : cert.superseded_at ? 'superseded' : null,
    });

    res.set('Content-Type', 'text/html; charset=utf-8');
    // Inline so "Print → Save as PDF" works in one step; ?download=1 for the file.
    if (req.query.download === '1') {
      res.set('Content-Disposition', `attachment; filename="${cert.serial}.html"`);
    }
    res.send(html);
  };

  router.get('/certificates/:certId/render', asyncHandler(async (req, res) => {
    await renderFor(req, res, req.params.certId, { asOwner: false });
  }));

  /** A recipient's own certificates - the only list they need and the only one they get. */
  router.get('/me/certificates', asyncHandler(async (req, res) => {
    const rows = await prisma.certificates.findMany({
      where: { user_id: req.user!.id },
      orderBy: { issued_at: 'desc' },
      select: {
        id: true, serial: true, issued_at: true, revoked_at: true, superseded_at: true, token: true,
        payload: true, organizations: { select: { name: true } }, championships: { select: { name: true } },
      },
    });
    res.json({ rows: rows.map(withEvent) });
  }));

  router.get('/me/certificates/:certId/render', asyncHandler(async (req, res) => {
    await renderFor(req, res, req.params.certId, { asOwner: true });
  }));

  router.post('/certificates/:certId/revoke', validateBody(z.object({ reason: z.string().min(5).max(500) })), asyncHandler(async (req, res) => {
    const cert = await prisma.certificates.findUnique({ where: { id: req.params.certId } });
    if (!cert) throw new NotFoundError('Certificate');
    await assertIssuer(req, cert.organization_id);
    if (cert.revoked_at) throw new BusinessRuleError('This certificate has already been withdrawn.');

    const row = await prisma.certificates.update({
      where: { id: cert.id },
      data: { revoked_at: new Date(), revoked_by: req.user!.id, revoked_reason: req.body.reason },
    });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.certificateRevoked,
      target: { type: 'certificates', id: cert.id, label: cert.serial },
      organizationId: cert.organization_id,
      summary: `Withdrew certificate ${cert.serial} - ${req.body.reason}`,
      diff: { revoked: { from: false, to: true } },
    });

    // Best-effort - the withdrawal already committed above. Only when the
    // certificate has a linked account (some are issued to a recipient_name with
    // no platform account).
    await notifyCertificateRevoked(
      prisma, cert.id, cert.user_id, cert.championship_id, (cert.payload as any)?.title, cert.serial, req.body.reason, req.user!.id,
    );

    res.json(row);
  }));

  return router;
}
