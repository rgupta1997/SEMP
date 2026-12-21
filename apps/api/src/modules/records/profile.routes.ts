import { Router } from 'express';
import { z } from 'zod';
import {
  GENDERS, GEO_HOME_COUNTRY, INDIAN_STATES, JERSEY_NUMBER_MAX, JERSEY_NUMBER_MIN, PROFILE_AGE_MAX, PROFILE_AGE_MIN, PROFILE_CITY_MAX,
  SELF_PROFILE_CONSENT_VERSION, isProfileDob,
} from '@semp/shared';
import type { Db, Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { validateBody } from '../../http/middleware/validate.js';
import { ConflictError, NotFoundError } from '../../shared/errors.js';
import { equalsIgnoreCase } from '../../shared/exact-ci.js';
import { resolveGeoCity } from '../geo/geo.service.js';

// The sports profile: identity, the controlled half, and the privacy choices.
//
// The verified half (lifetime entries, achievements, medals) is served by
// records.routes; this is everything a person can actually change about
// themselves, kept separate for a reason worth stating - a single endpoint that
// both read verified records and accepted edits would be one refactor away from
// letting an edit reach them.

const HANDLE = /^[a-z0-9][a-z0-9-]{2,38}[a-z0-9]$/;

const updateProfileSchema = z.object({
  tagline: z.string().max(160).nullable().optional(),
  preferred_sports: z.array(z.string().max(40)).max(12).optional(),
  // Lowercase, hyphenated, no leading or trailing hyphen. It becomes a public URL,
  // so it is validated on the way in rather than sanitised on the way out.
  handle: z.string().regex(HANDLE, 'Use 4-40 lowercase letters, numbers or hyphens').nullable().optional(),
  // One shirt number for every sport. The team sheet starts from it; scorers change it per match.
  jersey_number: z.number().int().min(JERSEY_NUMBER_MIN).max(JERSEY_NUMBER_MAX).nullable().optional(),
  // Personal details: private to the player.
  gender: z.enum(GENDERS).nullable().optional(),
  date_of_birth: z.string().refine((d) => isProfileDob(d), `Enter a real date giving an age of ${PROFILE_AGE_MIN} to ${PROFILE_AGE_MAX}`).nullable().optional(),
  city: z.string().trim().max(PROFILE_CITY_MAX).nullable().optional(),
  state: z.enum(INDIAN_STATES).nullable().optional(),
  // The picked city: sets city and state from it (state only for an Indian city). null clears all three.
  city_id: z.number().int().positive().nullable().optional(),
});

/** A picked city sets the player's city and, for an Indian city, the state; null clears them. */
async function profileCityFields(db: Db, cityId: number | null | undefined) {
  if (cityId === undefined) return {};
  if (cityId === null) return { city_id: null, city: null, state: null };
  const c = await resolveGeoCity(db, cityId);
  const state = c.country_code === GEO_HOME_COUNTRY && (INDIAN_STATES as readonly string[]).includes(c.state ?? '') ? c.state : null;
  return { city_id: c.id, city: c.name.slice(0, PROFILE_CITY_MAX), state };
}

const updatePrivacySchema = z.object({
  public_profile: z.boolean().optional(),
  public_stats: z.boolean().optional(),
  discoverable: z.boolean().optional(),
});

/**
 * Always true, and deliberately not stored.
 *
 * An institution has to be able to rely on the record it issued still being
 * visible to it. A column here would become a switch, and a switch would make
 * "verified record" mean "verified until inconvenient".
 */
export const VERIFIED_RECORDS_VISIBLE = true as const;

export function makeProfileRouter(prisma: Prisma): Router {
  const router = Router();

  async function identity(userId: string) {
    const [user, privacy] = await Promise.all([
      prisma.users.findUnique({
        where: { id: userId },
        select: {
          id: true, name: true, email: true, phone: true, avatar_url: true,
          sportagon_id: true, handle: true, tagline: true, preferred_sports: true, jersey_number: true,
          officiates: true, email_verified_at: true, phone_verified_at: true,
          gender: true, date_of_birth: true, city: true, city_id: true, state: true,
        },
      }),
      prisma.profile_privacy.findUnique({ where: { user_id: userId } }),
    ]);
    if (!user) throw new NotFoundError('Person');

    return {
      // ---- identity: issued once, never editable ----
      id: user.id,
      sportagon_id: user.sportagon_id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      email_verified: user.email_verified_at != null,
      phone_verified: user.phone_verified_at != null,
      officiates: user.officiates,

      // ---- controlled: theirs to change ----
      controlled: {
        handle: user.handle,
        tagline: user.tagline,
        preferred_sports: user.preferred_sports,
        jersey_number: user.jersey_number,
        avatar_url: user.avatar_url,
      },

      // ---- personal: theirs to change, only ever shown back to them ----
      personal: {
        gender: user.gender,
        date_of_birth: user.date_of_birth ? user.date_of_birth.toISOString().slice(0, 10) : null,
        city: user.city,
        city_id: user.city_id,
        state: user.state,
      },

      // ---- privacy ----
      privacy: {
        public_profile: privacy?.public_profile ?? false,
        public_stats: privacy?.public_stats ?? false,
        discoverable: privacy?.discoverable ?? true,
        // Sent so the screen can render it as a value row rather than a switch.
        verified_records_visible: VERIFIED_RECORDS_VISIBLE,
      },

      // The public URL, only once there is a handle AND the profile is public -
      // showing a link that 404s is worse than showing none.
      public_url: privacy?.public_profile && user.handle ? `/p/${user.handle}` : null,
    };
  }

  router.get('/me/identity', asyncHandler(async (req, res) => {
    res.json(await identity(req.user!.id));
  }));

  // Live availability check while someone is typing a handle, so a taken name
  // surfaces before Save rather than after a round trip. Deliberately not the
  // public `/profiles/:handle` lookup - that 404s for private profiles too (so a
  // stranger can't tell the difference), which would make a taken-but-private
  // handle look available here and fail anyway on Save.
  router.get('/me/identity/handle-availability', asyncHandler(async (req, res) => {
    const handle = String(req.query.handle ?? '');
    if (!HANDLE.test(handle)) { res.json({ available: false }); return; }
    const taken = await prisma.users.findFirst({
      where: { handle: equalsIgnoreCase(handle), id: { not: req.user!.id } },
      select: { id: true },
    });
    res.json({ available: !taken });
  }));

  router.patch('/me/identity', validateBody(updateProfileSchema), asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof updateProfileSchema>;

    if (body.handle) {
      // Case-insensitive, because the handle is a URL and URLs are not.
      const taken = await prisma.users.findFirst({
        where: { handle: equalsIgnoreCase(body.handle), id: { not: req.user!.id } },
        select: { id: true },
      });
      if (taken) throw new ConflictError('That handle is already taken');
    }

    await prisma.users.update({
      where: { id: req.user!.id },
      data: {
        ...(body.tagline !== undefined ? { tagline: body.tagline } : {}),
        ...(body.preferred_sports !== undefined ? { preferred_sports: body.preferred_sports } : {}),
        ...(body.handle !== undefined ? { handle: body.handle } : {}),
        ...(body.jersey_number !== undefined ? { jersey_number: body.jersey_number } : {}),
        ...(body.gender !== undefined ? { gender: body.gender } : {}),
        ...(body.date_of_birth !== undefined ? { date_of_birth: body.date_of_birth ? new Date(`${body.date_of_birth}T00:00:00Z`) : null } : {}),
        ...(body.city !== undefined ? { city: body.city || null, city_id: null } : {}),
        ...(body.state !== undefined ? { state: body.state } : {}),
        ...(await profileCityFields(prisma, body.city_id)),
        // Demographics are stamped with the terms they were given under.
        ...(body.gender || body.date_of_birth ? { consent_at: new Date(), consent_version: SELF_PROFILE_CONSENT_VERSION } : {}),
      },
    });
    res.json(await identity(req.user!.id));
  }));

  router.patch('/me/privacy', validateBody(updatePrivacySchema), asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof updatePrivacySchema>;

    // Publishing without a handle would produce a profile at no address, so the
    // API refuses rather than silently minting one - a handle is a name somebody
    // will see, and picking it for them is a poor first impression.
    if (body.public_profile) {
      const me = await prisma.users.findUnique({ where: { id: req.user!.id }, select: { handle: true } });
      if (!me?.handle) throw new ConflictError('Choose a profile handle before making your profile public');
    }

    await prisma.profile_privacy.upsert({
      where: { user_id: req.user!.id },
      update: { ...body, updated_at: new Date() },
      create: { user_id: req.user!.id, ...body },
    });
    res.json(await identity(req.user!.id));
  }));

  return router;
}
