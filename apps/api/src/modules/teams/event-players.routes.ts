import { Router } from 'express';
import { addEventPlayerSchema, PLAYER_SEARCH_LIMIT, PLAYER_SEARCH_MIN_NAME, type ChampionshipStatus } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { makeGuards } from '../../http/middleware/permissions.js';
import { BusinessRuleError, NotFoundError } from '../../shared/errors.js';
import { resolveEntryRules } from '../tournaments/domain/entry-rules.js';
import { assertPlayerEligible } from '../championships/contingent.js';
import { assertRosterRoom } from '../billing/event-plan.js';
import bcrypt from 'bcryptjs';
import { assertWithinOrgLimit } from '@semp/entitlements/server';
import { deriveProvisionedPassword, findUserByPhone, maskEmail, maskPhone } from '../iam/users.helpers.js';
import { mintSportagonIds, orgIdPrefixFor } from '../iam/sportagon-id.js';
import { countPeople } from '../billing/usage.js';
import { audit, AUDIT_ACTIONS } from '../iam/audit.service.js';
import { joinSquad } from './squad-places.js';
import { tellUser } from './teams.notifications.js';
import { eventSquadFullReason, readPlayerQuery } from './domain/event-player-policy.js';

// On the day: an organiser puts someone on a team entered in their event, even after
// the roster is locked - found on Sportagon, or created here if they are not on it yet.
const EVENT_FINISHED: ChampionshipStatus = 'completed';

export function makeEventPlayersRouter(prisma: Prisma): Router {
  const router = Router();
  const guards = makeGuards(prisma);

  // Anyone on the organising team may search; adding is limited to the sports they run.
  const organisingTeam = guards.championshipViewer(async (req) => req.params.id);
  const teamSportOrganiser = guards.sportManager(async (req) => {
    const team = await prisma.teams.findUnique({ where: { id: req.params.teamId }, select: { sport_id: true } });
    return team ? { championshipId: req.params.id, sportId: team.sport_id } : null;
  });

  // Search by full phone, email, or part of a name. Contacts come back masked.
  router.get('/:id/player-search', organisingTeam, asyncHandler(async (req, res) => {
    const query = readPlayerQuery(typeof req.query.q === 'string' ? req.query.q : '', PLAYER_SEARCH_MIN_NAME);
    if (query.kind === 'too_short') return void res.json({ results: [], hint: query.hint });

    const select = { id: true, name: true, email: true, phone: true, sportagon_id: true, avatar_url: true } as const;
    let users: Array<{ id: string; name: string; email: string; phone: string | null; sportagon_id: string | null; avatar_url: string | null }>;
    if (query.kind === 'phone') {
      const hit = await findUserByPhone(prisma, query.value);
      users = hit ? await prisma.users.findMany({ where: { id: hit.id, is_active: true }, select }) : [];
    } else if (query.kind === 'email') {
      users = await prisma.users.findMany({ where: { email: { equals: query.value, mode: 'insensitive' }, is_active: true }, select, take: 1 });
    } else {
      users = await prisma.users.findMany({
        where: {
          is_active: true,
          OR: [{ name: { contains: query.value, mode: 'insensitive' } }, { sportagon_id: { equals: query.value, mode: 'insensitive' } }],
        },
        select, orderBy: { name: 'asc' }, take: PLAYER_SEARCH_LIMIT,
      });
    }

    // Which teams in this event each person is already on, so the organiser sees a clash before adding.
    const places = users.length ? await prisma.team_members.findMany({
      where: { user_id: { in: users.map((u) => u.id) }, is_active: true, teams: { team_entries: { some: { championship_id: req.params.id } } } },
      select: { user_id: true, teams: { select: { id: true, name: true } } },
    }) : [];
    res.json({
      results: users.map((u) => ({
        id: u.id, name: u.name, sportagon_id: u.sportagon_id, avatar_url: u.avatar_url,
        phone: maskPhone(u.phone), email: maskEmail(u.email),
        in_event: places.filter((p) => p.user_id === u.id).map((p) => p.teams),
      })),
    });
  }));

  // Put the player on the team's squad. Works on a locked roster: the lock stays.
  router.post('/:id/teams/:teamId/players', teamSportOrganiser, validateBody(addEventPlayerSchema), asyncHandler(async (req, res) => {
    const { id: championshipId, teamId } = req.params;
    const body = addEventPlayerSchema.parse(req.body);
    const team = await prisma.teams.findUnique({
      where: { id: teamId },
      select: {
        id: true, name: true, organization_id: true, org_unit_id: true,
        team_entries: {
          where: { championship_id: championshipId },
          select: { status: true, tournament_discipline_id: true, tournament_disciplines: { include: { disciplines: true } } },
        },
      },
    });
    if (!team) throw new NotFoundError('Team');
    if (!team.team_entries.length) throw new BusinessRuleError(`${team.name} is not entered in this event`);
    // A finished event's squads are its record; nobody joins them afterwards.
    const event = await prisma.championships.findUnique({ where: { id: championshipId }, select: { status: true } });
    if (event?.status === EVENT_FINISHED) throw new BusinessRuleError('This event has finished, so its squads can no longer change');

    // Either someone already on Sportagon, or a new account made here for them.
    const fresh = body.new_player ?? null;
    let player: { id: string; name: string };
    if (fresh) {
      const [emailOwner, phoneOwner] = await Promise.all([
        prisma.users.findFirst({ where: { email: { equals: fresh.email, mode: 'insensitive' } }, select: { id: true } }),
        findUserByPhone(prisma, fresh.phone),
      ]);
      if (emailOwner || phoneOwner) {
        throw new BusinessRuleError(`Someone on Sportagon already has this ${emailOwner ? 'email' : 'phone number'}. Search for them instead.`);
      }
      player = { id: '', name: fresh.name };
    } else {
      const found = await prisma.users.findUnique({ where: { id: body.user_id! }, select: { id: true, name: true, is_active: true } });
      if (!found?.is_active) throw new NotFoundError('Player');
      player = found;
      // A campus or department squad still only takes people from it.
      await assertPlayerEligible(prisma, team, player.id);
    }

    // One side per draw: someone already playing this draw for another team can't switch mid-event.
    const draws = team.team_entries.map((e) => e.tournament_discipline_id).filter((d): d is string => !!d);
    const rival = !fresh && draws.length ? await prisma.team_members.findFirst({
      where: {
        user_id: player.id, is_active: true, team_id: { not: team.id },
        teams: { team_entries: { some: { championship_id: championshipId, tournament_discipline_id: { in: draws } } } },
      },
      select: { teams: { select: { name: true } } },
    }) : null;
    if (rival) throw new BusinessRuleError(`${player.name} already plays this draw for ${rival.teams.name}`);

    if (body.role === 'captain' || body.role === 'vice_captain') {
      const taken = await prisma.team_members.findFirst({ where: { team_id: team.id, role: body.role, is_active: true }, select: { id: true } });
      if (taken) throw new BusinessRuleError(`${team.name} already has a ${body.role === 'vice_captain' ? 'vice-captain' : 'captain'}`);
    }

    await assertRosterRoom(prisma, team.id, 1, req.user!);
    const caps = team.team_entries.map((e) => ({
      draw: e.tournament_disciplines?.disciplines?.name ?? 'this draw',
      rules: resolveEntryRules(e.tournament_disciplines ?? {}, e.tournament_disciplines?.disciplines ?? null),
    }));
    // Hashed outside the transaction: bcrypt is slow. Returned once so the organiser can hand it over.
    const password = fresh ? deriveProvisionedPassword(fresh.name, fresh.phone) : null;
    const password_hash = password ? await bcrypt.hash(password, 10) : null;
    // Read-only lookups kept out of the transaction, which holds the pool's one connection.
    const idPrefix = fresh ? await orgIdPrefixFor(prisma, team.organization_id) : '';
    const unit = fresh && team.org_unit_id
      ? await prisma.org_units.findUnique({ where: { id: team.org_unit_id }, select: { id: true, parent_id: true } })
      : null;
    const unitIds = unit ? [unit.id, ...(unit.parent_id ? [unit.parent_id] : [])] : [];

    const member = await prisma.$transaction(async (tx) => {
      const count = await tx.team_members.count({ where: { team_id: team.id, is_active: true } });
      const full = eventSquadFullReason(caps, count, team.name);
      if (full) throw new BusinessRuleError(full);
      if (fresh) {
        // Same as the squad roster import: a new login joins the team's organisation, verified, and its unit.
        await assertWithinOrgLimit(tx, 'people', team.organization_id, await countPeople(tx, team.organization_id));
        const [sportagonId] = await mintSportagonIds(tx, idPrefix, 1);
        const created = await tx.users.create({
          data: {
            name: fresh.name, email: fresh.email, phone: fresh.phone, password_hash: password_hash!,
            must_change_password: true, organization_id: team.organization_id, sportagon_id: sportagonId,
          },
          select: { id: true },
        });
        player.id = created.id;
        await tx.organization_members.create({
          data: {
            user_id: player.id, organization_id: team.organization_id, role: 'member', status: 'active',
            verification: 'verified', verified_by: req.user!.id, verified_at: new Date(),
          },
        });
        if (unitIds.length) {
          await tx.org_unit_members.createMany({
            data: unitIds.map((org_unit_id) => ({ organization_id: team.organization_id, org_unit_id, user_id: player.id })),
            skipDuplicates: true,
          });
        }
      } else if (await tx.team_members.findFirst({ where: { team_id: team.id, user_id: player.id, is_active: true }, select: { id: true } })) {
        throw new BusinessRuleError(`${player.name} is already on ${team.name}`);
      }
      return joinSquad(tx, { team_id: team.id, user_id: player.id, role: body.role, jersey_number: body.jersey_number ?? null });
    }, { timeout: 20_000 });

    await tellUser(prisma, req.user!.id, player.id, 'team_player_added', { teamName: team.name });
    await audit(prisma, req, {
      action: AUDIT_ACTIONS.squadPlayerAddedByOrganiser,
      championshipId, organizationId: team.organization_id,
      target: { type: 'team_members', id: member.id, label: `${player.name} → ${team.name}` },
      summary: `Added ${fresh ? 'new player ' : ''}${player.name} to ${team.name}${team.team_entries.some((e) => e.status === 'roster_locked') ? ' (roster locked)' : ''}`,
    });
    res.status(201).json({
      member: { id: member.id, team_id: team.id, user_id: player.id, name: player.name, role: member.role, jersey_number: member.jersey_number },
      roster_locked: team.team_entries.some((e) => e.status === 'roster_locked'),
      credential: fresh ? { name: fresh.name, email: fresh.email, phone: fresh.phone, password } : null,
    });
  }));

  return router;
}
