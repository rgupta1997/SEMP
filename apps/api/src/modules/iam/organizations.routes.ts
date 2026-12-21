import { Router } from 'express';
import {
  addOrganizationMemberSchema, bulkAddOrganizationMembersSchema, createOrganizationWithOwnerSchema,
  removeOrganizationMembersSchema, updateOrganizationMemberSchema, updateOrganizationSchema,
} from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { assertStaffSeatAvailable } from '../billing/usage.js';
import { audienceOfRole } from './module-access.js';
import { validateBody } from '../../http/middleware/validate.js';
import { makeGuards } from '../../http/middleware/permissions.js';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../shared/errors.js';
import { findUserByPhone, hashProvisionedPassword } from './users.helpers.js';
import { archiveOrganization, orgRemovalInfo, retrieveOrganization } from './organization-archive.service.js';
import { audit, AUDIT_ACTIONS } from './audit.service.js';
import { ownerMembership, removeMembers, restoreMembers, vouchedBy } from './member-removal.service.js';
import {
  notifyOrganizationCreated, notifyJoinRequested, notifyJoinApproved, notifyJoinDeclined,
  newlyAddedMembers, notifyNewOrgMembers,
} from './organizations.notifications.js';
import { equalsIgnoreCase } from '../../shared/exact-ci.js';
import { grantDefaultOrgPlan } from '../billing/subscription.service.js';
import { applyCityId } from '../geo/geo.service.js';
// Organizations router: list/get are open reads (the member list is not - see it). Any authenticated user can
// create an organization (they become its first `owner`). Edits, deletes and
// member management require an owner/admin of that org (or super admin).
export function makeOrganizationsRouter(prisma: Prisma): Router {
  const router = Router();
  const guards = makeGuards(prisma);

  // The routes below ask the permission ENGINE - `guards.orgPermission(...)` - rather
  // than the membership-only `orgAdmin` guard this router used to define for itself.
  // That guard read organization_members and nothing else, so a role the Owner
  // granted through the Roles screen meant nothing here. It keeps the membership
  // check as its fallback, so this could only ever widen; see permissions.ts for why
  // every router had grown its own copy and what that cost.
  //
  // Which permission each route asks for is the interesting part. `org.manage` is the
  // organisation's own settings and profile; `org.member.manage` is who belongs to
  // it. A different job, separately grantable, and the reason Sports Admin - which
  // holds neither - cannot quietly add people to the institution while it runs the
  // sport inside it.

  // Deleting is the exception and stays OWNERSHIP rather than a permission: admins
  // manage day to day, but tearing down the whole tenant is the owner's call, and it
  // is not something a role should be grantable into.
  const orgOwner = asyncHandler(async (req, _res, next) => {
    const u = req.user!;
    if (u.isSuperAdmin) return next();
    if (await guards.orgRole(u.id, req.params.id, ['owner'])) return next();
    throw new ForbiddenError('Only the organization owner can delete, archive or retrieve it');
  });

  // List/search the master org list. `q` matches name/short_name/city/code (used by
  // the invite picker's server-side typeahead); `limit` caps the result count so the
  // picker can show just the first handful by default. No params → the full list.
  router.get('/', asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const take = req.query.limit ? Math.min(Math.max(Number(req.query.limit) || 0, 0), 100) : undefined;
    const rows = await prisma.organizations.findMany({
      where: {
        // Archived organisations leave the master list, search and every invite
        // picker - only the platform console still sees them.
        ...(req.user?.isSuperAdmin ? {} : { archived_at: null }),
        ...(q
          ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { short_name: { contains: q, mode: 'insensitive' } },
              { city: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
            ],
          }
          : {}),
      },
      orderBy: { name: 'asc' },
      ...(take ? { take } : {}),
    });
    res.json(rows);
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    const row = await prisma.organizations.findUnique({ where: { id: req.params.id } });
    if (!row) throw new NotFoundError('Organization');
    res.json(row);
  }));

  // Create an organization - the creator becomes its owner. Optionally assigns a
  // separate POC/owner: if the phone (or email) already belongs to a user we reuse
  // them, otherwise we provision a new login (forced to change its password on
  // first sign-in) and return its temporary password once so it can be shared.
  router.post('/', validateBody(createOrganizationWithOwnerSchema), asyncHandler(async (req, res) => {
    const { owner, ...organization } = req.body as {
      name: string; short_name?: string; code?: string; logo_url?: string;
      city: string; city_id?: number | null; status?: boolean; country?: string;
      owner?: { user_id?: string; name?: string; email?: string; password?: string; phone?: string };
    };
    // A picked city names itself: its name and country replace whatever text came with it.
    await applyCityId(prisma, organization, { country: true });

    // The SAME person cannot create the same-named org twice, regardless of city -
    // scoped to organizations they already own, so two different people can still
    // each run their own "Sport Club".
    const ownDuplicate = await prisma.organization_members.findFirst({
      where: { user_id: req.user!.id, role: 'owner', organizations: { name: equalsIgnoreCase(organization.name) } },
    });
    if (ownDuplicate) throw new BusinessRuleError('You already have an organization with this name');

    // Separately, name + city together identify a real-world institution: two
    // DIFFERENT people should not each be able to register "Sport Club, Mumbai".
    // Unlike the check above, this one is not scoped to the requester - it looks
    // at every organization, because the conflict is with the institution, not
    // with who happens to own it.
    const sameNameAndCity = await prisma.organizations.findFirst({
      where: {
        name: equalsIgnoreCase(organization.name),
        city: equalsIgnoreCase(organization.city),
      },
    });
    if (sameNameAndCity) throw new BusinessRuleError(`An organization named "${organization.name}" already exists in ${organization.city}`);

    // Resolve an existing POC: an explicitly chosen user, else a phone/email match.
    let pocUserId: string | null = null;
    if (owner) {
      if (owner.user_id) {
        pocUserId = owner.user_id;
      } else {
        const existing = await findUserByPhone(prisma, owner.phone)
          ?? (owner.email ? await prisma.users.findUnique({ where: { email: owner.email }, select: { id: true } }) : null);
        pocUserId = existing?.id ?? null;
      }
    }
    const provision = owner && !pocUserId ? await hashProvisionedPassword(owner.password) : null;

    const created = await prisma.$transaction(async (tx) => {
      const org = await tx.organizations.create({ data: { ...organization, status: organization.status ?? true } });
      // Every new organisation starts on the default plan (Pro unless the console says otherwise).
      await grantDefaultOrgPlan(tx, org.id, req.user!.id);
      // The authenticated creator is always an owner of the new org.
      await tx.organization_members.create({
        data: { user_id: req.user!.id, organization_id: org.id, ...ownerMembership(req.user!.id) },
      });
      // If the creator has no primary org yet, set it so their next JWT/context reflects the org.
      await tx.users.updateMany({
        where: { id: req.user!.id, organization_id: null },
        data: { organization_id: org.id },
      });
      if (owner) {
        if (!pocUserId) {
          if (!owner.name || !owner.email) throw new BusinessRuleError('Provide a name and email for the new POC');
          const u = await tx.users.create({
            data: { name: owner.name, email: owner.email, phone: owner.phone ?? null, password_hash: provision!.password_hash, organization_id: org.id, must_change_password: true },
          });
          pocUserId = u.id;
        }
        await tx.organization_members.upsert({
          where: { user_id_organization_id: { user_id: pocUserId, organization_id: org.id } },
          update: ownerMembership(req.user!.id),
          create: { user_id: pocUserId, organization_id: org.id, ...ownerMembership(req.user!.id) },
        });
      }
      return org;
    });

    // Best-effort - the organization is already committed, and a notification
    // hiccup must never be reported back as a failed creation.
    await notifyOrganizationCreated(prisma, created.id, created.name, req.user!.id);

    // Surface the new login's credentials once so the actor can share them.
    const credentials = owner && provision && owner.name && owner.email
      ? { name: owner.name, email: owner.email, phone: owner.phone ?? null, password: provision.tempPassword }
      : null;
    res.status(201).json({ ...created, poc_credentials: credentials });
  }));

  router.patch('/:id', guards.orgPermission('org.manage'), validateBody(updateOrganizationSchema), asyncHandler(async (req, res) => {
    await applyCityId(prisma, req.body, { country: true });
    const row = await prisma.organizations.update({ where: { id: req.params.id }, data: req.body });
    res.json(row);
  }));

  // Delete an organization (owner-only). Most of the org's data RESTRICTs the delete
  // (teams, users' primary-org pointer, championship entries/enrollments/invitations),
  // so we clear it in one transaction; members + standings cascade on their own.
  // Completed/scored matches are protected - those results must be removed first, even
  // with cascade - and a non-empty org needs an explicit ?cascade=true confirmation.
  // ---- Removing an organisation: delete it only with no footprint, archive otherwise ----
  // See organization-archive.service.ts for what counts and why there is no purge.

  /** Which removal applies, and what blocks archiving - so the screen offers one, and says why. */
  router.get('/:id/removal', orgOwner, asyncHandler(async (req, res) => {
    const info = await orgRemovalInfo(prisma, req.params.id);
    if (!info) throw new NotFoundError('Organization');
    res.json(info);
  }));

  router.post('/:id/archive', orgOwner, asyncHandler(async (req, res) => {
    const org = await prisma.organizations.findUnique({ where: { id: req.params.id }, select: { name: true } });
    const result = await archiveOrganization(prisma, req.params.id, req.user!.id);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.orgArchived,
      target: { type: 'organizations', id: req.params.id, label: org?.name ?? null },
      organizationId: req.params.id,
      summary: `Archived the organisation${result.events_archived ? `, with ${result.events_archived} hosted event${result.events_archived === 1 ? '' : 's'}` : ''}`,
    });
    res.json(result);
  }));

  router.post('/:id/retrieve', orgOwner, asyncHandler(async (req, res) => {
    const org = await prisma.organizations.findUnique({ where: { id: req.params.id }, select: { name: true } });
    const result = await retrieveOrganization(prisma, req.params.id);
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.orgRetrieved,
      target: { type: 'organizations', id: req.params.id, label: org?.name ?? null },
      organizationId: req.params.id,
      summary: 'Retrieved the organisation from the archive',
    });
    res.json(result);
  }));

  router.delete('/:id', orgOwner, asyncHandler(async (req, res) => {
    const orgId = req.params.id;
    const org = await prisma.organizations.findUnique({ where: { id: orgId }, select: { id: true } });
    if (!org) throw new NotFoundError('Organization');
    // Deleting is for an organisation with no footprint at all. Anything else would
    // take certificates, career stats and other hosts' results with it - archive it.
    const removal = await orgRemovalInfo(prisma, orgId);
    if (removal?.mode === 'archive') {
      throw new BusinessRuleError(`This organisation can't be deleted because ${removal.reasons.join(', ')}. Archive it instead.`);
    }
    const cascade = req.query.cascade === 'true' || req.query.cascade === '1';

    const teams = await prisma.teams.findMany({ where: { organization_id: orgId }, select: { id: true } });
    const teamIds = teams.map((t) => t.id);
    const fixtureWhere = teamIds.length
      ? { OR: [{ home_team_id: { in: teamIds } }, { away_team_id: { in: teamIds } }, { winner_team_id: { in: teamIds } }] }
      : null;

    const [entryCount, enrollCount, playedCount] = await Promise.all([
      prisma.team_entries.count({ where: { organization_id: orgId } }),
      prisma.championship_organizations.count({ where: { organization_id: orgId } }),
      fixtureWhere
        ? prisma.fixtures.count({ where: { AND: [fixtureWhere, { OR: [{ status: { in: ['completed', 'walkover', 'bye'] } }, { home_score: { not: null } }, { away_score: { not: null } }] }] } })
        : Promise.resolve(0),
    ]);
    if (playedCount > 0) {
      throw new BusinessRuleError('This organization has teams with completed or scored matches - those results must be removed before it can be deleted.');
    }
    if ((teamIds.length > 0 || entryCount > 0 || enrollCount > 0) && !cascade) {
      throw new BusinessRuleError('This organization still has teams or championship entries - confirm removal to delete it along with them.');
    }

    await prisma.$transaction([
      ...(fixtureWhere ? [prisma.fixtures.deleteMany({ where: fixtureWhere })] : []),
      ...(teamIds.length ? [prisma.team_members.deleteMany({ where: { team_id: { in: teamIds } } })] : []),
      prisma.team_entries.deleteMany({ where: { organization_id: orgId } }),
      prisma.teams.deleteMany({ where: { organization_id: orgId } }),
      prisma.championship_invitations.deleteMany({ where: { organization_id: orgId } }),
      prisma.championship_organizations.deleteMany({ where: { organization_id: orgId } }),
      // Clear the now-dangling primary-org pointer on any user (their memberships cascade).
      prisma.users.updateMany({ where: { organization_id: orgId }, data: { organization_id: null } }),
      prisma.organizations.delete({ where: { id: orgId } }),
    ]);
    res.status(204).send();
  }));

  // ---- Self-service join requests ----
  // Any signed-in user can request to join an org. A request is just an
  // organization_members row with status 'pending' - it grants no access until an
  // owner/admin approves (orgRole() requires status 'active'). The org's admins are
  // notified via an 'org_admins' notification.
  router.post('/:id/join', asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const orgId = req.params.id;
    const org = await prisma.organizations.findUnique({ where: { id: orgId }, select: { id: true, name: true, archived_at: true } });
    if (!org || org.archived_at) throw new NotFoundError('Organization');

    const existing = await prisma.organization_members.findUnique({
      where: { user_id_organization_id: { user_id: userId, organization_id: orgId } },
    });
    if (existing?.status === 'active') throw new BusinessRuleError('You are already a member of this organization');
    if (existing?.status === 'pending') { res.json(existing); return; } // idempotent

    // No row yet, or a past/rejected one being re-opened.
    const member = existing
      // A request is the one membership nobody has vouched for yet.
      ? await prisma.organization_members.update({
        where: { id: existing.id },
        data: { status: 'pending', role: 'member', verification: 'pending', verified_by: null, verified_at: null },
      })
      : await prisma.organization_members.create({ data: { user_id: userId, organization_id: orgId, role: 'member', status: 'pending', verification: 'pending' } });

    const actor = await prisma.users.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    const who = actor?.name || actor?.email || 'Someone';
    // Best-effort - the join request is already recorded above.
    await notifyJoinRequested(prisma, orgId, org.name, userId, who);
    res.status(201).json(member);
  }));

  // Withdraw your own pending request.
  router.delete('/:id/join', asyncHandler(async (req, res) => {
    await prisma.organization_members.deleteMany({
      where: { user_id: req.user!.id, organization_id: req.params.id, status: 'pending' },
    });
    res.json({ ok: true });
  }));

  // ---- Members ----
  // The member list carries contact details, so it is for the organisation's own people:
  // staff (owner/admin, anyone granted a role here, a campus administrator) get it whole;
  // a plain member gets current members' names only; anyone else nothing.
  router.get('/:id/members', asyncHandler(async (req, res) => {
    const orgId = req.params.id;
    const u = req.user!;
    let staff = !!u.isSuperAdmin;
    if (!staff) {
      const me = await prisma.organization_members.findFirst({
        where: { organization_id: orgId, user_id: u.id, status: 'active' },
        select: { role: true },
      });
      if (!me) throw new ForbiddenError('You are not a member of this organisation');
      staff = me.role === 'owner' || me.role === 'admin'
        || !!await prisma.user_org_roles.findFirst({ where: { organization_id: orgId, user_id: u.id, status: 'ACTIVE' }, select: { id: true } })
        || !!await prisma.org_units.findFirst({ where: { organization_id: orgId, admin_user_id: u.id }, select: { id: true } });
    }
    const rows = staff
      ? await prisma.organization_members.findMany({
        where: { organization_id: orgId },
        include: { users: { select: { id: true, name: true, email: true, phone: true } } },
        orderBy: { joined_at: 'asc' },
      })
      // Who is in it, nothing more: no roll numbers, scholarships or verification notes.
      : await prisma.organization_members.findMany({
        where: { organization_id: orgId, status: 'active' },
        select: { id: true, user_id: true, role: true, status: true, joined_at: true, users: { select: { id: true, name: true } } },
        orderBy: { joined_at: 'asc' },
      });
    res.json(rows);
  }));

  // Add a member. Users are central: resolve by user_id, then by phone, then by
  // email; provision a new login only if none match. A newly provisioned login is
  // forced to change its password on first sign-in and its temporary password is
  // returned once so it can be shared.
  router.post('/:id/members', guards.orgPermission('org.member.manage'), validateBody(addOrganizationMemberSchema), asyncHandler(async (req, res) => {
    const { user_id, name, email, phone, role } = req.body as { user_id?: string; name?: string; email?: string; phone?: string; role: string };

    let resolvedUserId = user_id ?? null;
    let credentials: { name: string; email: string; phone: string | null; password: string } | null = null;

    if (!resolvedUserId) {
      const existing = await findUserByPhone(prisma, phone)
        ?? (email ? await prisma.users.findUnique({ where: { email }, select: { id: true } }) : null);
      if (existing) {
        resolvedUserId = existing.id;
      } else if (email) {
        const { tempPassword, password_hash } = await hashProvisionedPassword(null);
        const u = await prisma.users.create({
          data: { name: name?.trim() || email.split('@')[0], email, phone: phone ?? null, password_hash, organization_id: req.params.id, must_change_password: true },
        });
        resolvedUserId = u.id;
        credentials = { name: u.name, email: u.email, phone: u.phone, password: tempPassword };
      }
    }
    if (!resolvedUserId) throw new BusinessRuleError('Provide a user, a registered phone, or an email to create one');

    // Staff seats are a plan ceiling. Charged only when somebody crosses INTO
    // staff - re-adding an existing admin occupies no new seat.
    const existingMember = await prisma.organization_members.findUnique({
      where: { user_id_organization_id: { user_id: resolvedUserId, organization_id: req.params.id } },
      select: { role: true, status: true },
    });
    await assertStaffSeatAvailable(
      prisma, req.params.id, role,
      existingMember?.status === 'active' && audienceOfRole(existingMember.role) === 'staff',
    );

    const member = await prisma.organization_members.upsert({
      where: { user_id_organization_id: { user_id: resolvedUserId, organization_id: req.params.id } },
      update: { role, status: 'active', ...(existingMember?.status === 'active' ? {} : vouchedBy(req.user!.id)) },
      create: { user_id: resolvedUserId, organization_id: req.params.id, role, ...vouchedBy(req.user!.id) },
      include: { users: { select: { id: true, name: true, email: true, phone: true } } },
    });
    res.status(201).json({ ...member, poc_credentials: credentials });
  }));

  // Bulk-add several already-registered users in one request (multi-select picker).
  // Each id is upserted to an active membership with the given role; re-adding an
  // existing member just refreshes their role. One round-trip instead of N.
  router.post('/:id/members/bulk', guards.orgPermission('org.member.manage'), validateBody(bulkAddOrganizationMembersSchema), asyncHandler(async (req, res) => {
    const { user_ids, role } = req.body as { user_ids: string[]; role: string };
    const orgId = req.params.id;
    const uniqueIds = [...new Set(user_ids)];

    // Must be captured before the upsert below - re-adding an existing active
    // member (e.g. to refresh their role) is not a new add, and must not claim
    // to be one.
    const newlyAddedIds = await newlyAddedMembers(prisma, orgId, uniqueIds);

    const joining = new Set(newlyAddedIds);
    const members = await prisma.$transaction(
      uniqueIds.map((user_id) => prisma.organization_members.upsert({
        where: { user_id_organization_id: { user_id, organization_id: orgId } },
        update: { role, status: 'active', ...(joining.has(user_id) ? vouchedBy(req.user!.id) : {}) },
        create: { user_id, organization_id: orgId, role, ...vouchedBy(req.user!.id) },
        include: { users: { select: { id: true, name: true, email: true, phone: true } } },
      })),
    );

    await notifyNewOrgMembers(prisma, orgId, newlyAddedIds, req.user!.id);

    res.status(201).json(members);
  }));

  // An org must always keep at least one active owner/admin. Throws if the given
  // member is the last one and the change/removal would leave none - so an owner
  // can't demote, deactivate or remove themselves into an unmanageable org.
  async function assertNotLastAdmin(orgId: string, memberId: string): Promise<void> {
    const others = await prisma.organization_members.count({
      where: { organization_id: orgId, role: { in: ['owner', 'admin'] }, status: 'active', id: { not: memberId } },
    });
    if (others === 0) throw new BusinessRuleError('This is the organization’s only owner/admin - promote another member to owner first.');
  }

  router.patch('/:id/members/:memberId', guards.orgPermission('org.member.manage'), validateBody(updateOrganizationMemberSchema), asyncHandler(async (req, res) => {
    const member = await prisma.organization_members.findFirst({
      where: { id: req.params.memberId, organization_id: req.params.id },
    });
    if (!member) throw new NotFoundError('Member');
    const isAdmin = ['owner', 'admin'].includes(member.role);
    const losesAdmin = isAdmin && (
      (req.body.role !== undefined && !['owner', 'admin'].includes(req.body.role)) ||
      (req.body.status !== undefined && req.body.status !== 'active')
    );
    if (losesAdmin) await assertNotLastAdmin(req.params.id, member.id);
    // A promotion into staff takes a seat; a change between two staff roles, or
    // anything that does not touch the role at all, does not.
    if (req.body.role !== undefined) {
      await assertStaffSeatAvailable(
        prisma, req.params.id, req.body.role,
        member.status === 'active' && audienceOfRole(member.role) === 'staff',
      );
    }
    // Placement is NOT edited here any more. A person belongs to several campuses
    // and departments at once, so it is a set on its own table and has its own
    // routes (PUT /organizations/:id/people/:userId/units). Leaving a single
    // `org_unit_id` on this endpoint would have been a second way to express
    // placement that could only ever hold one of the several answers.
    const becomesMember = req.body.status === 'active' && member.status !== 'active';
    const updated = await prisma.organization_members.update({
      where: { id: member.id },
      data: { ...req.body, ...(becomesMember ? vouchedBy(req.user!.id) : {}) },
      include: { users: { select: { id: true, name: true, email: true, phone: true } } },
    });
    res.json(updated);
  }));

  // Removing people: the membership and everything this organisation holds about them
  // (placements, role grants, squad places) - never their own sports record.
  router.delete('/:id/members/:memberId', guards.orgPermission('org.member.manage'), asyncHandler(async (req, res) => {
    await removeMembers(prisma, req, req.params.id, [req.params.memberId]);
    res.status(204).send();
  }));

  // Several at once, from the People page's selection.
  router.post('/:id/members/remove', guards.orgPermission('org.member.manage'), validateBody(removeOrganizationMembersSchema), asyncHandler(async (req, res) => {
    res.json(await removeMembers(prisma, req, req.params.id, req.body.member_ids));
  }));

  // Bring removed people back (the People page's Removed tab).
  router.post('/:id/members/restore', guards.orgPermission('org.member.manage'), validateBody(removeOrganizationMembersSchema), asyncHandler(async (req, res) => {
    res.json(await restoreMembers(prisma, req, req.params.id, req.body.member_ids));
  }));

  // ---- Approve / decline a pending join request ----
  // Resolve the org name once for the requester-facing notification.
  async function orgName(id: string): Promise<string> {
    return (await prisma.organizations.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'the organization';
  }

  router.post('/:id/members/:memberId/approve', guards.orgPermission('org.member.manage'), asyncHandler(async (req, res) => {
    // A join request only. Bringing back someone removed is Re-add, which never
    // returns an old admin role.
    const member = await prisma.organization_members.findFirst({
      where: { id: req.params.memberId, organization_id: req.params.id, status: 'pending' },
    });
    if (!member) throw new NotFoundError('Member');
    const updated = await prisma.organization_members.update({
      where: { id: member.id },
      data: { status: 'active', ...vouchedBy(req.user!.id) },
      include: { users: { select: { id: true, name: true, email: true, phone: true } } },
    });
    await notifyJoinApproved(prisma, member.user_id, await orgName(req.params.id), req.user!.id);
    res.json(updated);
  }));

  router.post('/:id/members/:memberId/decline', guards.orgPermission('org.member.manage'), asyncHandler(async (req, res) => {
    const member = await prisma.organization_members.findFirst({
      where: { id: req.params.memberId, organization_id: req.params.id },
    });
    if (!member) throw new NotFoundError('Member');
    await prisma.organization_members.delete({ where: { id: member.id } });
    await notifyJoinDeclined(prisma, member.user_id, await orgName(req.params.id), req.user!.id);
    res.json({ ok: true });
  }));

  return router;
}
