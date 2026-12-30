import { z } from 'zod';
import {
  AUTH_METHOD, PUBLIC_EMAIL_DOMAINS,
  DEMO_REQUEST_STATUS, FEEDBACK_STATUS, ENTRY_TYPE, ENROLLMENT_STATUS, CHAMPIONSHIP_STATUS, CHAMPIONSHIP_VISIBILITY, FIXTURE_STATUS, GROUND_TYPE,
  AWARD_LEVEL, AWARD_RECIPIENT_KIND,
  CHAMPIONSHIP_TYPE, NOTIFICATION_AUDIENCE, NOTIFICATION_REACTIONS, ORGANIZATION_MEMBER_ROLE,
  STAGE_DEFAULT_TIEBREAKERS, STANDINGS_RULE_SCOPE, STANDINGS_TIEBREAKER, TEAM_MEMBER_ROLE,
  TEAM_STATUS, TOURNAMENT_DISCIPLINE_STATUS, TOURNAMENT_STATUS,
  ORG_SEGMENT,
} from './enums.js';
import { JERSEY_NUMBER_MAX, JERSEY_NUMBER_MIN } from './team-sheet.js';
import { disciplineFormatConfigSchema } from './scoring.js';
import { stageConfigSchema } from './stage-config.js';
import { formatOverridesSchema } from './format-overrides.js';
import { ENTRY_LEVELS } from './org-structure.js';
import { HOST_CITIES_MAX } from './host-cities.js';
import { groupRankingSchema } from './standings-ranking.js';
import { isRankingSport } from './event-templates.js';
import { DISCIPLINE_GENDERS, DISCIPLINE_RESULT_TYPES } from './event-scoring.js';

const uuid = z.string().uuid();

/**
 * A scoreboard abbreviation.
 *
 * Required wherever a name will have to fit in a results row on a phone, which is
 * about twelve characters per side. It is ENTERED, never derived: the render-time
 * abbreviation this replaces sliced the first three letters, so "B.Tech 2023" and
 * "B.Tech 2024" both became "BTE" - two sides of a scoreboard reading the same.
 * Whoever creates the squad knows theirs are BT23 and BT24.
 *
 * Upper-cased and stripped on the way in so the stored value is what a scoreboard
 * shows, whatever was typed.
 */
const shortName = z
  .string({ required_error: 'A short name is required' })
  .trim()
  .min(2, 'At least 2 characters')
  .max(12, 'At most 12 characters')
  .transform((v) => v.toUpperCase())
  .refine((v) => /[A-Z0-9]/.test(v), 'Use letters or numbers');
const json = z.record(z.any());

// A valid mobile is 10–15 digits (10-digit number, optionally a country code),
// matching the phone lookup which keys off the last 10 digits. Used both as a
// required field (create-a-login flows) and validated-when-present elsewhere.
const PHONE_ERROR = 'Enter a valid mobile number (at least 10 digits)';
const isValidPhone = (v: string) => {
  const d = v.replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15;
};
const optionalPhone = z.string().refine(isValidPhone, PHONE_ERROR).optional();
const nullableOptionalPhone = z.string().refine(isValidPhone, PHONE_ERROR).nullable().optional();
// Required variant: a clear message when the field is missing/blank, and the
// format message when something invalid is typed.
const requiredPhone = z
  .string({ required_error: 'Phone number is required', invalid_type_error: 'Phone number is required' })
  .min(1, 'Phone number is required')
  .refine(isValidPhone, PHONE_ERROR);

// ---------- Auth ----------
export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export const registerSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
  phone: requiredPhone,
});

// Change your own password. `current_password` is required for a normal change but
// skipped on a forced first-login change (the user just authenticated with the
// temporary password and may not know it as a "current" secret).
export const changePasswordSchema = z.object({
  current_password: z.string().optional(),
  new_password: z.string().min(6),
});

// Self-serve sign up - every login is just a user. There is no account-type
// choice: a user becomes an organiser by hosting a championship, a member by
// joining/creating an organization, an official by being assigned to one.
export const signupSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
  phone: requiredPhone,
});

// ---------- Email-first sign-in (FR-AUTH-1/2/4) ----------
// Step 1: which organisation does this address belong to? Answered from the domain
// alone - the handler never reads `users`, so the reply cannot be used to probe
// whether an account exists.
export const identifySchema = z.object({
  email: z.string().email(),
});

// A one-time code proves you own an address. It is never a way to sign in - it
// gates the two things that need that proof: creating an account, and setting a new
// password when the old one is forgotten.
export const VERIFICATION_PURPOSE = ['signup', 'password_reset'] as const;
export type VerificationPurpose = (typeof VERIFICATION_PURPOSE)[number];

// Step 2: send a one-time code to that address.
export const otpRequestSchema = z.object({
  email: z.string().email(),
  purpose: z.enum(VERIFICATION_PURPOSE).default('signup'),
});

// Step 3: check the code. Returns a short-lived verification ticket - NOT a session.
export const otpVerifySchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  purpose: z.enum(VERIFICATION_PURPOSE).default('signup'),
});

// Step 4a: finish signing up. The ticket carries the proof of ownership, so the
// email is taken from it and not from the body - a caller cannot verify one address
// and register another.
export const verifiedSignupSchema = z.object({
  verification_token: z.string().min(1),
  name: z.string().min(1),
  phone: requiredPhone,
  password: z.string().min(6),
});

// Step 4b: finish a password reset.
export const resetPasswordSchema = z.object({
  verification_token: z.string().min(1),
  password: z.string().min(6),
});


// ---------- Phone-first sign-in (Option B) ----------
//
// A phone number can belong to more than one account, so every phone-keyed step
// answers about the NUMBER and the account is chosen afterwards. An email is still
// unique and identifies exactly one account.

/** Who a request is about: a phone number or an email address, never both. */
export const subjectSchema = z.union([
  z.object({ phone: requiredPhone, email: z.undefined().optional() }),
  z.object({ email: z.string().email(), phone: z.undefined().optional() }),
]);
export type Subject = z.infer<typeof subjectSchema>;

/** What a one-time code is being asked for. */
export const OTP_PURPOSE = ['sign_in', 'signup', 'password_reset', 'verify_email', 'verify_phone'] as const;
export type OtpPurpose = (typeof OTP_PURPOSE)[number];

/** Step 1: which doors are open for this subject - password, code, or sign up. */
export const identifySubjectSchema = subjectSchema;

/** Step 2: send a code to this subject. */
export const otpSendSchema = z.intersection(
  subjectSchema,
  z.object({ purpose: z.enum(OTP_PURPOSE).default('sign_in') }),
);

/** Step 3: check it. Returns a short-lived ticket, never a session. */
export const otpCheckSchema = z.intersection(
  subjectSchema,
  z.object({
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
    purpose: z.enum(OTP_PURPOSE).default('sign_in'),
  }),
);

/**
 * Sign in with a password. A phone resolves to a SET of accounts, so the password
 * disambiguates only when they differ - the chooser has to stay reachable from
 * this path, not just the code path.
 */
export const passwordSignInSchema = z.intersection(
  subjectSchema,
  z.object({ password: z.string().min(1) }),
);

/**
 * Turn a proof into a session. `account_id` is required only when the subject
 * resolved to more than one account and the person has picked.
 */
export const sessionSchema = z.object({
  verification_token: z.string().min(1),
  account_id: uuid.optional(),
});

/**
 * Sign up: all four are required, and both addresses are verified independently.
 * The verified one comes from its ticket, never from the body, so a caller cannot
 * prove one address and register another.
 */
export const phoneSignupSchema = z.object({
  phone_token: z.string().min(1),
  email_token: z.string().min(1),
  name: z.string().min(1),
  password: z.string().min(6),
});

// ---------- Organisation email domains (super-admin managed) ----------
// Normalised on the way in so "@IIMB.ac.in", "www.iimb.ac.in" and "iimb.ac.in " all
// store as one value - the DB's unique index is on lower(domain), and sign-in looks
// up the bare host of the address.
const DOMAIN_SHAPE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
export const normalizeDomain = (raw: string): string =>
  raw.trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');

const domainField = z
  .string()
  .min(1, 'Domain is required')
  .transform(normalizeDomain)
  .refine((d) => DOMAIN_SHAPE.test(d), 'Enter a domain like iimb.ac.in')
  .refine(
    (d) => !(PUBLIC_EMAIL_DOMAINS as readonly string[]).includes(d),
    'Public mailbox providers cannot be claimed by an organisation',
  );

export const createOrgDomainSchema = z.object({
  organization_id: uuid,
  domain: domainField,
  // Super-admin-entered domains are verified by definition; the flag exists so a
  // future org-admin self-claim can land unverified and be approved here.
  verified: z.boolean().default(true),
});
export const updateOrgDomainSchema = z.object({
  organization_id: uuid.optional(),
  domain: domainField.optional(),
  verified: z.boolean().optional(),
});

// ---------- Organisation invitations (J1-E3) ----------
// Invite someone to an organisation by email, with the role they will hold. The role
// is part of the invitation because that is what distinguishes inviting from letting
// someone request to join.
export const inviteOrgMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(ORGANIZATION_MEMBER_ROLE).default('member'),
});

// The same thing for a pasted list or an uploaded sheet. A per-row role is optional
// because most batches are one role for everybody; rows without one take the
// top-level `role`. Partial success is the point: one bad or duplicate address must
// not cost the other 199 their invitation, so the route reports per address rather
// than failing the batch.
export const bulkInviteOrgMembersSchema = z.object({
  invites: z.array(z.object({
    // Deliberately NOT .email() here, unlike the single-invite schema: a rejected
    // body is all-or-nothing, so one typo in a pasted list of 200 would 400 the
    // other 199. The address is checked per row in the service instead, where a bad
    // one lands in `skipped` with the rest of the batch still sent.
    email: z.string().min(1).max(320),
    role: z.enum(ORGANIZATION_MEMBER_ROLE).optional(),
  })).min(1).max(200),
  role: z.enum(ORGANIZATION_MEMBER_ROLE).default('member'),
});

// Accepting. Name/phone/password are required only when the address has no account
// yet - the server decides, since only it knows.
export const acceptInvitationSchema = z.object({
  token: z.string().min(1),
  name: z.string().min(1).optional(),
  phone: optionalPhone,
  password: z.string().min(6).optional(),
});

// ---------- Organisation settings (jsonb, validated on write) ----------
// The `settings` bag carries what would otherwise be a dozen sparse columns. Only
// the auth block is read today; the rest are declared so the shape is agreed before
// modules 03/08 start writing to it.
export const orgSettingsSchema = z.object({
  auth: z.object({
    methods: z.array(z.enum(AUTH_METHOD)).min(1).default(['otp', 'password']),
    sso: z.array(z.string()).default([]),
  }).default({ methods: ['otp', 'password'], sso: [] }),
  nav: z.record(z.boolean()).default({}),
  modules: z.record(z.array(z.string())).default({}),
  flags: z.record(z.boolean()).default({}),
  brand: z.record(z.any()).default({}),
}).partial();

// ---------- Users (admin / organiser / org-owner managed) ----------
// Creating a login for someone else (a teammate, an official, a member). The
// password is optional - the server falls back to the shared default so the
// account can sign in immediately and reset later.
export const createUserSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6).optional(),
  phone: requiredPhone,
  organization_id: uuid.nullable().optional(),
});
export const updateUserSchema = z.object({
  name: z.string().min(1).optional(),
  // Super admin only - enforced in the route, not here, because the schema cannot
  // see who is asking. Normalised so the stored value and the collision check agree.
  email: z.string().trim().toLowerCase().email().optional(),
  phone: nullableOptionalPhone,
  is_active: z.boolean().optional(),
  organization_id: uuid.nullable().optional(),
  password: z.string().min(6).optional(),
});

// Bulk-create logins from a spreadsheet/paste. Each row is matched-or-created by
// email; when championship_id + role_id are supplied the new users are also
// assigned that championship-scoped role.
const bulkUserRowSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: optionalPhone,
});
export const bulkCreateUsersSchema = z.object({
  users: z.array(bulkUserRowSchema).min(1).max(500),
  organization_id: uuid.nullable().optional(),
  championship_id: uuid.optional(),
  role_id: uuid.optional(),
});

// ---------- Phase 1: platform setup ----------
export const createPermissionSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  rules: z.array(json).default([]),
});
export const updatePermissionSchema = createPermissionSchema.partial();

export const createRoleSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  permission_ids: z.array(uuid).default([]),
});
export const updateRoleSchema = createRoleSchema.partial();

export const createSportSchema = z.object({
  name: z.string().min(1),
  icon: z.string().optional(),
});
export const updateSportSchema = createSportSchema.partial();

export const createDisciplineSchema = z.object({
  sport_id: uuid,
  /** Set for an organiser's own discipline: it belongs to that event only. */
  championship_id: uuid.nullable().optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  entry_type: z.enum(ENTRY_TYPE).default('team'),
  squad_min: z.number().int().min(1).default(1),
  squad_max: z.number().int().min(1).default(15),
  display_order: z.number().int().default(0),
  /** men | women | mixed; null = generic. */
  gender: z.enum(DISCIPLINE_GENDERS).nullable().optional(),
  /** How it is ranked when its name matches nothing in the sport's template. */
  result_type: z.enum(DISCIPLINE_RESULT_TYPES).nullable().optional(),
});
// Which event a discipline belongs to is fixed at creation - an edit cannot publish it to everyone.
export const updateDisciplineSchema = createDisciplineSchema.omit({ championship_id: true }).partial();

export const createFormatSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  config: json.default({}),
});
export const updateFormatSchema = createFormatSchema.partial();

export const createOrganizationSchema = z.object({
  name: z.string().min(1),
  // REQUIRED on create. An institution's full name is on every standings table,
  // every certificate and every match row, and none of those have room for
  // "Northfield Institute of Technology" on a phone. Asking once at creation is
  // cheaper than a directory of names that cannot be displayed.
  //
  // `updateOrganizationSchema` is `.partial()`, so editing an existing organisation
  // still leaves it optional - the requirement is on the way in, not a retrospective
  // demand on the rows that predate it.
  short_name: shortName,
  code: z.string().optional(),
  logo_url: z.string().optional(),
  // Also REQUIRED on create, for the same reason as name: it is now half of the
  // duplicate-organization check (same name + same city = reject), so there has
  // to be one to check against.
  city: z.string().min(1, 'City is required'),
  // The picked city (geo_cities). The server copies its name and country into city/country.
  city_id: z.number().int().positive().optional(),
  status: z.boolean().optional(),
  country: z.string().default('India'),
  // College, corporate, school or other; the database defaults to other.
  segment: z.enum(ORG_SEGMENT).optional(),
});
export const updateOrganizationSchema = createOrganizationSchema.partial();

// Create an organization and (optionally) its first owner in one step. The owner
// becomes an `owner` member of the new organization.
export const createOrganizationWithOwnerSchema = createOrganizationSchema.extend({
  owner: z
    .object({
      // Either link an existing user (found by phone) ...
      user_id: uuid.optional(),
      // ... or provide details to create a new login.
      name: z.string().min(1).optional(),
      email: z.string().email().optional(),
      password: z.string().min(6).optional(),
      phone: optionalPhone,
    })
    .refine((o) => !!(o.user_id || (o.name && o.email)), { message: 'Provide an existing user or a name and email' })
    .optional(),
});

// Add / invite a member to an organization with a per-org role.
export const addOrganizationMemberSchema = z.object({
  user_id: uuid.optional(),
  name: z.string().optional(),
  email: z.string().email().optional(),
  phone: optionalPhone,
  role: z.enum(ORGANIZATION_MEMBER_ROLE).default('member'),
}).refine((m) => !!(m.user_id || m.email || m.phone), { message: 'Provide a user, a phone, or an email' });
// Bulk-add several existing users to an org in one request (multi-select picker).
// Invite-by-phone/email creation stays on the single endpoint; this only takes ids.
export const bulkAddOrganizationMembersSchema = z.object({
  user_ids: z.array(uuid).min(1).max(200),
  role: z.enum(ORGANIZATION_MEMBER_ROLE).default('member'),
});
// Remove several people from an organisation at once (People page selection).
export const removeOrganizationMembersSchema = z.object({
  member_ids: z.array(uuid).min(1).max(500),
});
export const updateOrganizationMemberSchema = z.object({
  role: z.enum(ORGANIZATION_MEMBER_ROLE).optional(),
  status: z.enum(['pending', 'active', 'past', 'rejected'] as const).optional(),
});

// ---------- Phase 2: championship creation ----------
export const createChampionshipSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/, 'lowercase letters, numbers, hyphens only'),
  description: z.string().optional(),
  // Where it is played: one or more cities, each seeded as a venue. At least one is
  // required - checked on the server, which also accepts the older single `venue`.
  host_cities: z.array(z.string().max(80)).max(HOST_CITIES_MAX).optional(),
  // The same cities as picked from geo_cities; when sent, the server names them from these ids.
  host_city_ids: z.array(z.number().int().positive()).max(HOST_CITIES_MAX).optional(),
  // Legacy single host city. Still accepted; the server derives it from host_cities.
  venue: z.string().optional(),
  start_date: z.coerce.date(),
  end_date: z.coerce.date(),
  status: z.enum(CHAMPIONSHIP_STATUS).optional(),
  // 'private' hides the championship from Discover/Browse; orgs join by invite only.
  visibility: z.enum(CHAMPIONSHIP_VISIBILITY).optional(),
  // What kind of event this is - nullable, because it is a question older
  // championships were never asked (J2-E1-S2).
  type: z.enum(CHAMPIONSHIP_TYPE).nullable().optional(),
  // Where it is. `region` is never accepted from a client - the server derives it
  // from the country so the filter can't disagree with the data (J3-E4-S2).
  country: z.string().min(1).nullable().optional(),
  // Whether people with no institution may enter (J3-E1-S5). Omitted on create means
  // "decide from the visibility", which is what an organiser almost always means.
  allow_individual_entry: z.boolean().optional(),
  // Which organisation is running this. Null is a real answer - an individual coach
  // hosting a local event has no institution behind them - so it is nullable rather
  // than required. The server verifies the caller may actually host on its behalf.
  host_organization_id: uuid.nullable().optional(),
  // WHAT COMPETES here. 'organization' is the open, inter-institution event and is
  // the default, so every call written before intra events existed still means what
  // it meant. 'campus' and 'department' contest the event inside the host
  // organisation, and both require a host - checked on the server, because that is
  // where the host is finally resolved.
  entry_level: z.enum(ENTRY_LEVELS).optional(),
  // Narrows a department-level event to one campus's departments. Null means every
  // department in the organisation, which is the org-wide department league.
  entry_scope_unit_id: uuid.nullable().optional(),
  // "Are you taking part yourself?" - asked of the host at creation. A college
  // hosting an inter-college meet is usually IN it, and finding out three days
  // later that its own teams cannot be entered is a bad way to learn otherwise.
  // Meaningless for an internal event, where the competitors are the host's own
  // campuses; the server ignores it there rather than creating a phantom entry.
  host_participates: z.boolean().optional(),
});

// Applying a template to a fresh draft: sports, disciplines, formats and the
// standings scheme in one call, rather than an organiser configuring six sports from
// an empty form.
export const applyTemplateSchema = z.object({
  // A championship_templates row id - either a built-in or one somebody saved.
  template: z.string().uuid(),
});

// Saving the setup of a championship you just built as a template you can start from
// next time. The name is the user's, which is the whole point: the product derives the
// shape, the organiser says what it is called.
export const saveTemplateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(280).optional().nullable(),
  // Present = the organisation owns it and it outlives the person who saved it.
  organization_id: z.string().uuid().optional().nullable(),
});
export const updateChampionshipSchema = createChampionshipSchema.partial();
export const updateChampionshipStatusSchema = z.object({ status: z.enum(CHAMPIONSHIP_STATUS) });

export const createVenueSchema = z.object({
  championship_id: uuid,
  name: z.string().min(1),
  address: z.string().optional(),
  city: z.string().optional(),
  // The picked city (geo_cities); the server copies its name and country. null clears it.
  city_id: z.number().int().positive().nullable().optional(),
  country: z.string().default('India'),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
});
export const updateVenueSchema = createVenueSchema.partial();

export const createGroundSchema = z.object({
  venue_id: uuid,
  name: z.string().min(1),
  ground_type: z.enum(GROUND_TYPE).optional(),
  capacity: z.number().int().optional(),
  display_order: z.number().int().default(0),
  is_active: z.boolean().default(true),
});
export const updateGroundSchema = createGroundSchema.partial();

export const bulkCreateVenuesSchema = z.object({
  venues: z.array(createVenueSchema).min(1).max(100),
}).refine((d) => new Set(d.venues.map((v) => v.championship_id)).size === 1, {
  message: 'All venues must belong to the same championship',
});

export const bulkCreateGroundsSchema = z.object({
  grounds: z.array(createGroundSchema).min(1).max(100),
}).refine((d) => new Set(d.grounds.map((g) => g.venue_id)).size === 1, {
  message: 'All grounds must belong to the same venue',
});


export const createTournamentSchema = z.object({
  championship_id: uuid,
  name: z.string().min(1),
  description: z.string().optional(),
  status: z.enum(TOURNAMENT_STATUS).optional(),
});
export const updateTournamentSchema = createTournamentSchema.partial();

export const createTournamentSportSchema = z.object({
  tournament_id: uuid,
  sport_id: uuid,
  format_id: uuid,
  format_config: json.default({}),
  display_order: z.number().int().default(0),
});
export const updateTournamentSportSchema = createTournamentSportSchema.partial();

export const createTournamentDisciplineSchema = z.object({
  tournament_sport_id: uuid,
  discipline_id: uuid.nullable().optional(),
  format_id: uuid.nullable().optional(),
  format_config: disciplineFormatConfigSchema.default({}),
  venue_id: uuid.nullable().optional(),
  rulebook_url: z.string().optional(),
  entry_type: z.enum(ENTRY_TYPE).optional(),
  squad_min: z.number().int().optional(),
  squad_max: z.number().int().optional(),
  status: z.enum(TOURNAMENT_DISCIPLINE_STATUS).default('upcoming'),
  display_order: z.number().int().default(0),
});
export const updateTournamentDisciplineSchema = createTournamentDisciplineSchema.partial();

// ---------- Phase 3: enrollment ----------
// Entering a championship. `organization_id` is who is entering; `org_unit_id` is
// WHICH OF THEM - the campus or department - and applies exactly when the
// championship is contested inside one organisation. Which of the two is legal is
// the server's call, not the client's: the level lives on the championship, so a
// client that decided for itself would be guessing about a row it cannot see.
export const enrollOrganizationSchema = z.object({
  organization_id: uuid,
  org_unit_id: uuid.nullable().optional(),
});
export const reviewEnrollmentSchema = z.object({
  status: z.enum(['approved', 'rejected'] as const),
  rejection_note: z.string().optional(),
});
/**
 * Assigning an organisation role.
 *
 * `scope_ref` is the concrete instance a scoped role applies to - a campus id for a
 * campus_unit role, an event id for single_event. Null means the whole organisation.
 * Role plus scope is the permission unit: "Sports Admin" alone does not say where.
 */
export const ROLE_GRANT_STATUS = ['ACTIVE', 'INVITED', 'SUSPENDED'] as const;
export type RoleGrantStatus = (typeof ROLE_GRANT_STATUS)[number];

export const assignRoleSchema = z.object({
  user_id: uuid,
  role_id: uuid,
  scope_ref: z.string().max(64).nullable().optional(),
  status: z.enum(ROLE_GRANT_STATUS).default('ACTIVE'),
});

export const updateRoleGrantSchema = z.object({
  status: z.enum(ROLE_GRANT_STATUS),
});
// Bulk-assign one championship role to several users at once (multi-select picker).
export const bulkAssignRoleSchema = z.object({
  user_ids: z.array(uuid).min(1).max(200),
  role_id: uuid,
  /** Organiser only: the sports this organiser runs. Empty or absent = all sports. */
  sport_ids: z.array(uuid).max(100).optional(),
});
/** Change which sports an organiser runs. Empty = all sports (the overall organiser). */
export const updateRoleSportsSchema = z.object({ sport_ids: z.array(uuid).max(100) });
// Bulk-assign several users as championship officials at once (multi-select picker).
export const bulkAssignOfficialsSchema = z.object({ user_ids: z.array(uuid).min(1).max(200), notes: z.string().optional() });

// ---------- Phase 3b: host → organization invitations ----------
// Host invites an organization by picking it from the master list; the request
// goes straight to that org's owners/admins (no POC mobile number).
// Inviting somebody to a championship.
//
// An OPEN championship invites another organisation. An INTERNAL one invites one of
// the host's own campuses or batches, and `organization_id` is then irrelevant - the
// host is already known from the event. Both are optional here and the SERVER
// decides which is required, because which one applies is a property of the
// championship, not something a client should be trusted to assert.
export const createInvitationSchema = z.object({
  organization_id: uuid.optional(),
  org_unit_id: uuid.optional(),
}).refine((v) => !!v.organization_id || !!v.org_unit_id, {
  message: 'Name an organisation or a campus to invite',
});
// Accepting needs no body - the invitation already names the organization, and
// only its owners/admins can see it.

// ---------- Phase 3c: invite a person by mobile to a role ----------
// Add an org member / co-organiser / official by mobile number. If no user has
// that number yet, the invite is auto-applied when they sign in with it.
export const USER_INVITATION_TARGET = ['org_member', 'championship_organiser', 'championship_official'] as const;
// Addressed by email OR mobile, at least one - mirroring the DB's
// user_invitations_addressed_check. The two are not interchangeable: a mobile invite
// is applied silently the next time that number signs in, whereas an email invite
// carries a link and a single-use token, so it can reach somebody who has never
// heard of us.
export const createUserInvitationSchema = z.object({
  mobile: z.string().min(5).optional(),
  email: z.string().email().optional(),
  target_type: z.enum(USER_INVITATION_TARGET),
  target_id: uuid,
  role: z.enum(ORGANIZATION_MEMBER_ROLE).optional(),
  /** championship_organiser only: the sports they will run. Empty or absent = all sports. */
  sport_ids: z.array(uuid).max(100).optional(),
}).refine((v) => !!v.mobile || !!v.email, {
  path: ['email'],
  message: 'Give a mobile number or an email address to invite',
});

// ---------- Phase 4: teams ----------
// Create a team. Only name + sport + org are required - a team is a standalone
// organization asset. Pass the championship fields to enter it into a championship
// at creation (the old all-in-one flow); otherwise enter it into championships
// later via POST /teams/:id/entries (a roster can join many championships).
export const createTeamSchema = z.object({
  sport_id: uuid,
  organization_id: uuid,
  name: z.string().min(1),
  // REQUIRED, and taken from whoever creates the squad. See `shortName` above for
  // why it is not derived from the name.
  short_name: shortName,
  championship_id: uuid.optional(),
  championship_organization_id: uuid.optional(),
  tournament_discipline_id: uuid.optional(),
  // Which campus or department this team plays FOR. Null/absent means it represents
  // the whole organisation, which is the only shape that existed before internal
  // championships and stays the default.
  //
  // Only read when the team is created WITHOUT an entry: when an entry is given, the
  // unit comes from that entry, because the entry is the row already validated as a
  // legal contingent for its event. A client-supplied unit could otherwise disagree
  // with the entry and produce a squad credited to a campus that never entered.
  org_unit_id: uuid.nullable().optional(),
});
// Enter an existing roster into one or more championships at once. Each entry
// names an approved enrollment; the discipline draw is OPTIONAL - a team can enter
// a championship first and pick its discipline afterwards (chosen via
// updateTeamEntrySchema). When given, the draw must match the team's sport.
export const enterChampionshipsSchema = z.object({
  entries: z.array(z.object({
    championship_organization_id: uuid,
    tournament_discipline_id: uuid.nullable().optional(),
  })).min(1).max(50),
});
// Set (or change) the discipline draw of an existing championship entry - the
// "choose your discipline once you're in" step. Pass null to clear it again.
export const updateTeamEntrySchema = z.object({
  tournament_discipline_id: uuid.nullable(),
});
export const updateTeamSchema = z.object({
  name: z.string().min(1).optional(),
  // Correctable after the fact: the 136 squads that predate the column were
  // backfilled with a guess, and this is where that guess gets fixed.
  short_name: shortName.optional(),
  status: z.enum(TEAM_STATUS).optional(),
  // A coach is a property of the team, not a squad member, so they never count
  // against squad size (J3-E2-S3). null clears it - a team may have no coach.
  coach_user_id: uuid.nullable().optional(),
  // Which campus or batch this squad plays FOR. Null makes it a whole-organisation
  // squad again.
  //
  // Changing this changes WHO ITS RESULTS BELONG TO, so the server refuses it once
  // the squad has entered anything - see the handler. Correcting a squad created at
  // the wrong level is the case this exists for, and that correction happens before
  // it competes.
  org_unit_id: uuid.nullable().optional(),
});
export const addTeamMemberSchema = z.object({
  user_id: uuid,
  role: z.enum(TEAM_MEMBER_ROLE).default('player'),
  jersey_number: z.number().int().optional(),
});
/** Digits a new player's phone needs (the last 10 identify the number). */
export const NEW_PLAYER_PHONE_DIGITS = 10;
/** Someone not on Sportagon yet, created by the organiser on the day. */
export const newEventPlayerSchema = z.object({
  name: z.string().trim().min(2, 'Enter the player\'s full name').max(200),
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(200),
  phone: z.string().trim().max(40)
    .refine((p) => p.replace(/\D/g, '').length >= NEW_PLAYER_PHONE_DIGITS, `Enter a ${NEW_PLAYER_PHONE_DIGITS}-digit phone number`),
});
/** An organiser adding a player to an entered team on the day, past the roster lock: an existing user or a new one. */
export const addEventPlayerSchema = z.object({
  user_id: uuid.optional(),
  new_player: newEventPlayerSchema.optional(),
  role: z.enum(TEAM_MEMBER_ROLE).default('player'),
  jersey_number: z.number().int().min(JERSEY_NUMBER_MIN).max(JERSEY_NUMBER_MAX).optional(),
}).refine((b) => !!b.user_id !== !!b.new_player, { message: 'Pick a player on Sportagon or enter a new one' });
/** Shortest name fragment the organiser's player search accepts. */
export const PLAYER_SEARCH_MIN_NAME = 3;
/** Most people one player search returns. */
export const PLAYER_SEARCH_LIMIT = 10;
export const joinTeamSchema = z.object({
  role: z.enum(TEAM_MEMBER_ROLE).default('player'),
  jersey_number: z.number().int().optional(),
});
// Edit an existing roster row - e.g. promote a player to captain, or set a jersey.
export const updateTeamMemberSchema = z
  .object({
    role: z.enum(TEAM_MEMBER_ROLE).optional(),
    jersey_number: z.number().int().nullable().optional(),
  })
  .refine((m) => m.role !== undefined || m.jersey_number !== undefined, {
    message: 'Nothing to update',
  });

// ---------- Bulk operations ----------
// A single member in a bulk roster import: either an existing user_id, or a pasted
// phone + name (+ optional email) that is matched or created under the team's
// organization. Both are needed to create a login: the temporary password is
// first name @ last four phone digits, same as People -> Add people.
export const bulkTeamMemberSchema = z
  .object({
    user_id: uuid.optional(),
    phone: z.string().optional(),
    name: z.string().optional(),
    email: z.string().email().optional(),
    role: z.enum(TEAM_MEMBER_ROLE).default('player'),
    jersey_number: z.number().int().nullable().optional(),
  })
  .refine(
    (m) => !!m.user_id || ((m.phone ?? '').replace(/\D/g, '').length >= 10 && !!m.name?.trim()),
    { message: 'Each pasted row needs a 10-digit phone number and a name' },
  );
export const bulkAddTeamMembersSchema = z.object({
  members: z.array(bulkTeamMemberSchema).min(1).max(200),
});

// Create many teams in one shot (e.g. an organization entering every discipline).
export const bulkCreateTeamsSchema = z.object({
  teams: z.array(createTeamSchema).min(1).max(100),
});

// ---------- Championship setup matrix import ----------
// A 2D spreadsheet (section columns × sport/discipline rows) parsed by the web app
// into this normalized shape. People are matched to existing users by phone only, so
// phone is kept as a free string (we match on its digits and report misses) rather
// than the strict phone validator - one malformed cell must not reject the upload.
const matrixPerson = z.object({ name: z.string().default(''), phone: z.string().min(1) });
export const matrixImportSchema = z.object({
  default_format_id: uuid,                                  // required: tournament_sports.format_id is NOT NULL
  // People whose phone matches no existing user can be provisioned as new logins
  // (name+phone from the sheet, firstname@last4 password). Choose where: an explicit
  // org, or each person's own section org (create_missing_in_section). When neither is
  // set, unmatched people are skipped and reported.
  create_missing_org_id: uuid.nullable().optional(),
  create_missing_in_section: z.boolean().optional(),
  sections: z.array(z.string().min(1)).min(1).max(50),
  owners: z.array(matrixPerson.extend({ section: z.string().min(1) })).max(1000).default([]),
  units: z.array(z.object({
    sport: z.string().min(1),
    discipline: z.string().min(1).nullable().default(null),
    teams: z.array(z.object({
      section: z.string().min(1),
      captain: matrixPerson.nullish(),
      poc: matrixPerson.nullish(),
    })).max(200),
  })).max(200),
});

// ---------- Phase 5: fixtures ----------
export const generateFixturesSchema = z.object({
  // ordered team ids = seed order; empty -> use teams registered to the discipline
  team_ids: z.array(uuid).optional(),
  params: json.default({}),
});

// Generate every stage of a stage-config tree (group + knockout wizard) up front -
// same seed-order-override semantics as generateFixturesSchema, plus the tree itself.
export const generateAllStagesSchema = z.object({
  team_ids: z.array(uuid).optional(),
  config: stageConfigSchema,
});
// A fixture's score: whole numbers for every sport, plus halves for chess (2½-1½).
const matchScore = z.number().min(0).multipleOf(0.5);

const fixtureFields = z.object({
  tournament_discipline_id: uuid,
  home_team_id: uuid.nullable().optional(),
  away_team_id: uuid.nullable().optional(),
  venue_ground_id: uuid.nullable().optional(),
  round: z.string().optional(),
  pool_number: z.number().int().optional(),
  bracket_position: z.number().int().optional(),
  scheduled_at: z.coerce.date().nullable().optional(),
  duration_minutes: z.number().int().min(1).nullable().optional(),
  // Per-match rules, patched on top of whatever the format ladder resolves. Null
  // clears them and the match goes back to inheriting everything.
  format_overrides: formatOverridesSchema.nullable().optional(),
  status: z.enum(FIXTURE_STATUS).default('scheduled'),
  official_id: uuid.nullable().optional(),
  notes: z.string().optional(),
  home_score: matchScore.nullable().optional(),
  away_score: matchScore.nullable().optional(),
  winner_team_id: uuid.nullable().optional(),
});
// A team can never be scheduled against itself.
const distinctTeams = (d: { home_team_id?: string | null; away_team_id?: string | null }) =>
  !(d.home_team_id && d.away_team_id && d.home_team_id === d.away_team_id);
const sameTeamError = { message: 'A team cannot play against itself', path: ['away_team_id'] };
export const createFixtureSchema = fixtureFields.refine(distinctTeams, sameTeamError);
export const updateFixtureSchema = fixtureFields.partial().refine(distinctTeams, sameTeamError);

/** One stat typed in with a final-score result (see fixtureResultSchema.stat_events). */
export const manualStatEventSchema = z.object({
  t: z.literal('point'),
  /** Who the POINTS go to - for an own goal, the other side from the player. */
  side: z.enum(['A', 'B']),
  pts: z.number().int().min(0).max(100),
  kind: z.string().min(1).max(40),
  label: z.string().max(80).optional(),
  playerId: z.string().max(64).optional(),
  playerName: z.string().max(120).optional(),
  secondId: z.string().max(64).optional(),
  secondName: z.string().max(120).optional(),
  value: z.number().min(0).max(1000).optional(),
  /** The match minute, when the official knows it. */
  minute: z.number().int().min(0).max(300).optional(),
});

// Result entry from the official's match console: scores + optional winner +
// a result note. Winner is derived from scores when omitted.
export const fixtureResultSchema = z.object({
  home_score: matchScore.nullable().optional(),
  away_score: matchScore.nullable().optional(),
  winner_team_id: uuid.nullable().optional(),
  /** The scorer chose "Tie / draw": no winner is derived and the points are shared. */
  draw: z.boolean().optional(),
  status: z.enum(FIXTURE_STATUS).optional(),
  notes: z.string().optional(),
  /**
   * The player stats typed in beside a final score - who scored, who was carded.
   * Shaped as the live deck's attributed point events, so the one stat fold reads
   * both. Sent = authoritative for this match's stats; an empty array clears them.
   */
  stat_events: z.array(manualStatEventSchema).max(400).optional(),
  /** The read-only timeline those stats render as on the match pages. */
  live_log: z.array(z.record(z.unknown())).max(400).optional(),
});

// Championship points awarded per side for a single result, entered by the organiser
// when the discipline uses the "custom" point system. Either side may be null/blank
// until set; the standings engine sums whatever is present.
export const fixturePointsSchema = z.object({
  home_points: z.number().int().min(0).nullable().optional(),
  away_points: z.number().int().min(0).nullable().optional(),
});

// Per-match awards entered by the scorer: an award type from the catalogue (offered
// for this sport at match level) + a recipient, which is a player on one of the two
// teams or one of the two teams, as the type says. Saved with replace-all semantics.
// The award name is not sent - the server snapshots the type's label, so the same
// award can't be spelt three ways.
export const fixtureAwardSchema = z.object({
  award_type_id: uuid,
  recipient_user_id: uuid.nullable().optional(),
  recipient_team_id: uuid.nullable().optional(),
}).refine((a) => !!a.recipient_user_id !== !!a.recipient_team_id, {
  message: 'Give the award to a player or a team, not both',
});
export const fixtureAwardsSchema = z.object({
  awards: z.array(fixtureAwardSchema).max(50).default([]),
});

// Awards above match level: one sport within a tournament, a whole tournament, or
// the whole championship. Saved per scope with replace-all semantics, like match awards.
export const championshipAwardScopeSchema = z.object({
  level: z.enum(['tournament_sport', 'tournament', 'championship']),
  tournament_id: uuid.nullable().optional(),
  tournament_sport_id: uuid.nullable().optional(),
});
export const championshipAwardSchema = z.object({
  award_type_id: uuid,
  recipient_user_id: uuid.nullable().optional(),
  recipient_team_id: uuid.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
}).refine((a) => !!a.recipient_user_id !== !!a.recipient_team_id, {
  message: 'Give the award to a player or a team, not both',
});
export const championshipAwardsSchema = championshipAwardScopeSchema.extend({
  awards: z.array(championshipAwardSchema).max(100).default([]),
});

// ---------- Award types (catalogue) ----------
// Global types are managed by the super admin; an organiser can add extras that
// exist only in their own championship. `code` is the stable key reports group on.
export const awardTypeSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[a-z0-9_]+$/, 'Use lowercase letters, digits and _'),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  levels: z.array(z.enum(AWARD_LEVEL)).min(1),
  recipient_kind: z.enum(AWARD_RECIPIENT_KIND).default('player'),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(10000).default(100),
  /** true = offered for every sport, including sports added later. */
  all_sports: z.boolean().default(false),
  /** Ignored when all_sports is true. */
  sport_ids: z.array(uuid).max(200).default([]),
});
export const updateAwardTypeSchema = awardTypeSchema.partial().omit({ code: true });
export const awardTypeSportsSchema = z.object({
  all_sports: z.boolean(),
  sport_ids: z.array(uuid).max(200).default([]),
});

// ---------- Notifications ----------
// Push a manual notification. type is fixed server-side ('manual'); sender is the
// authenticated user; lifecycle/approval notifications are produced by hooks, not
// this endpoint.
export const createNotificationSchema = z.object({
  championship_id: uuid,
  title: z.string().min(1).max(200),
  body: z.string().max(4000).optional(),
  audience: z.enum(NOTIFICATION_AUDIENCE).default('all'),
});
export const reactNotificationSchema = z.object({
  reaction: z.enum(NOTIFICATION_REACTIONS),
});

// ---------- Standings rules ----------
// A typed, discriminated scoring rule. Stored as the `config` jsonb on a
// standings_rules row and parsed by the recompute engine. One variant per scheme.

// `participation` is awarded once to every organization that takes part in a
// discipline (played ≥ 1 completed fixture), on top of the scheme's own points -
// the classic "participation vs performance" split. Shared by every scheme.
const participation = z.number().int().min(0).default(0);

export const leaguePointsRuleSchema = z.object({
  scheme: z.literal('league_points'),
  win: z.number().int().min(0).default(3),
  draw: z.number().int().min(0).default(1),
  loss: z.number().int().min(0).default(0),
  participation,
  tiebreakers: z.array(z.enum(STANDINGS_TIEBREAKER)).min(1).default(STAGE_DEFAULT_TIEBREAKERS),
});

// points keyed by canonical placement (winner / runner_up / semi_finalist / …).
// Missing placements score 0, so a partial map is fine.
export const placementRuleSchema = z.object({
  scheme: z.literal('placement'),
  points: z.record(z.number().int().min(0)).default({ winner: 7, runner_up: 5, semi_finalist: 3, quarter_finalist: 1 }),
  participation,
  // How league / group tables are ranked. Unset = inherited (format, then championship
  // default), else the sport's default. Tie-breakers unset = each sport's own order.
  ranking: groupRankingSchema.extend({ tiebreakers: groupRankingSchema.shape.tiebreakers.optional() }).optional(),
  // Award placings from the final league / group table where no knockout match decides them.
  table_placings: z.boolean().optional(),
  // No 3rd-place match: rank the two semi-final losers by their group record instead.
  rank_semi_losers: z.boolean().optional(),
  // "Both": league / group match points also count toward the tally.
  include_match_points: z.boolean().optional(),
});

export const medalRuleSchema = z.object({
  scheme: z.literal('medal'),
  gold: z.number().int().min(0).default(5),
  silver: z.number().int().min(0).default(3),
  bronze: z.number().int().min(0).default(1),
  participation,
});

// Custom points: no auto formula. The organiser awards championship points to each
// side by hand on the Results page after a match; the engine simply sums them.
export const customRuleSchema = z.object({
  scheme: z.literal('custom'),
  participation,
});

// Ranking events (swimming/powerlifting/athletics): `places[i]` is the championship
// points for finishing place i+1 (places[0] = 1st, places[1] = 2nd, …). Places beyond
// the array score 0 (or `participation`). The event console's final ranking awards these.
export const rankingRuleSchema = z.object({
  scheme: z.literal('ranking'),
  places: z.array(z.number().int().min(0)).min(1).default([5, 3, 1]),
  participation,
  /**
   * An institute may enter several competitors (the discipline's squad size). Off: every
   * finisher takes a place and its points. On: only each institute's best finisher is
   * placed, and the rest are passed over.
   */
  bestPerSide: z.boolean().optional(),
  /** Relay races' own points per place (e.g. 10/7/4 beside 5/3/1). Missing: relays pay `places`. */
  relayPlaces: z.array(z.number().int().min(0)).min(1).max(16).optional(),
});

export const standingsRuleSchema = z.discriminatedUnion('scheme', [
  leaguePointsRuleSchema,
  placementRuleSchema,
  medalRuleSchema,
  customRuleSchema,
  rankingRuleSchema,
]);
export type StandingsRule = z.infer<typeof standingsRuleSchema>;

// ---------- Sport titles (event sports) ----------
//
// An event sport (swimming, powerlifting) can turn its summed event points into sport
// placings. Everything about it is set once per sport: whether it converts, which title
// each event counts toward, and what each title pays. A mixed event can be its own Mixed
// title, or count half to Men's and half to Women's.

export const EVENT_TITLE_GROUP = { sport: 'Overall', men: 'Men', women: 'Women', mixed: 'Mixed' } as const;
export const EVENT_TITLES = ['sport', 'men', 'women', 'mixed', 'both'] as const;
export type EventTitle = (typeof EVENT_TITLES)[number];
export const EVENT_TITLE_LABEL: Record<EventTitle, string> = {
  sport: 'Whole sport',
  men: "Men's title",
  women: "Women's title",
  mixed: 'Mixed title',
  both: "Men's and Women's (half each)",
};

export interface TitleGroup { name: string; share: number }

/** The title pots an event's choice feeds, with the share of its points each gets. */
export function groupsForTitle(title: EventTitle): TitleGroup[] {
  switch (title) {
    case 'sport': return [{ name: EVENT_TITLE_GROUP.sport, share: 1 }];
    case 'men': return [{ name: EVENT_TITLE_GROUP.men, share: 1 }];
    case 'women': return [{ name: EVENT_TITLE_GROUP.women, share: 1 }];
    case 'mixed': return [{ name: EVENT_TITLE_GROUP.mixed, share: 1 }];
    case 'both': return [{ name: EVENT_TITLE_GROUP.men, share: 0.5 }, { name: EVENT_TITLE_GROUP.women, share: 0.5 }];
  }
}

/** What one title pays the overall table: points by place, `participation` to the rest. */
export const titlePlacingSchema = z.object({
  places: z.array(z.number().int().min(0)).min(1).max(16),
  participation: z.number().int().min(0).default(0),
});
export type TitlePlacing = z.infer<typeof titlePlacingSchema>;
export const DEFAULT_TITLE_PLACING: TitlePlacing = { places: [10, 7, 4, 1], participation: 0 };

/** One sport's title setup. Off = raw event points; an event not listed counts to Whole sport.
 *  `convert` false = Men's and Women's tables only: event points still go to the overall table as they are. */
export const sportTitlesSchema = z.object({
  enabled: z.boolean().default(false),
  convert: z.boolean().default(true),
  events: z.record(uuid, z.enum(EVENT_TITLES)).default({}),
  titles: z.record(z.string().trim().min(1).max(60), titlePlacingSchema).default({}),
});
export type SportTitlesConfig = z.infer<typeof sportTitlesSchema>;

/** Titles that replace event points with placing points in the overall table. */
export const titlesConvert = (config: SportTitlesConfig | null | undefined) => !!config?.enabled && config.convert !== false;
/** Men's and Women's tables shown beside Overall, with event points left as they are. */
export const categoryTablesOn = (config: SportTitlesConfig | null | undefined) => !!config?.enabled && config.convert === false;

/** What an event can count toward in category tables: Overall only (mixed or untagged), Men's or Women's. */
export const CATEGORY_TITLES = ['sport', 'men', 'women'] as const satisfies readonly EventTitle[];
export const CATEGORY_TITLE_LABEL: Record<(typeof CATEGORY_TITLES)[number], string> = { sport: 'Overall only', men: "Men's", women: "Women's" };

/** A first guess from the event's name ("Men's 100m", "Girls Long Jump"); the organiser can change it. */
export function guessEventTitle(name: string): EventTitle {
  const n = name.toLowerCase();
  if (/\b(women|women's|womens|girls?|ladies)\b/.test(n)) return 'women';
  if (/\b(men|men's|mens|boys?)\b/.test(n)) return 'men';
  return 'sport';
}

/** The title an event (discipline id) counts toward. */
export const eventTitleIn = (config: SportTitlesConfig | null | undefined, disciplineId: string): EventTitle =>
  config?.events[disciplineId] ?? 'sport';

/** The placing a title pays; group names match case-insensitively, unset = the default. */
export function titlePlacingFor(config: SportTitlesConfig | null | undefined, group: string): TitlePlacing {
  const key = group.trim().toLowerCase();
  const hit = Object.entries(config?.titles ?? {}).find(([name]) => name.trim().toLowerCase() === key);
  return hit?.[1] ?? DEFAULT_TITLE_PLACING;
}

/** A converting sport's titles and their events; `mixed` = whole sport alongside gender titles. */
export interface SportTitles { sport: string; sportId: string; titles: Array<{ group: string; name: string; label: string; events: string[] }>; mixed: boolean }

/** Display name of a title group, by its lowercase key. */
export const TITLE_GROUP_LABEL: Record<string, string> = {
  [EVENT_TITLE_GROUP.sport.toLowerCase()]: 'Whole sport',
  [EVENT_TITLE_GROUP.men.toLowerCase()]: "Men's",
  [EVENT_TITLE_GROUP.women.toLowerCase()]: "Women's",
  [EVENT_TITLE_GROUP.mixed.toLowerCase()]: 'Mixed',
};

// Groups each sport's events by title. Only sports whose titles convert points appear.
// Mixing a whole-sport title with gender titles is allowed, but usually an event left behind.
export function sportTitles(
  events: Array<{ id: string; name: string; sport: string; sportId: string }>,
  configFor: (sportId: string) => SportTitlesConfig | null | undefined,
): SportTitles[] {
  const bySport = new Map<string, { sport: string; titles: Map<string, { name: string; label: string; events: string[] }> }>();
  for (const e of events) {
    const config = configFor(e.sportId);
    if (!titlesConvert(config)) continue;
    const entry = bySport.get(e.sportId) ?? { sport: e.sport, titles: new Map() };
    bySport.set(e.sportId, entry);
    for (const g of groupsForTitle(eventTitleIn(config, e.id))) {
      const key = g.name.toLowerCase();
      const t = entry.titles.get(key) ?? { name: g.name, label: TITLE_GROUP_LABEL[key] ?? g.name, events: [] };
      entry.titles.set(key, t);
      t.events.push(e.name);
    }
  }
  const sportKey = EVENT_TITLE_GROUP.sport.toLowerCase();
  return [...bySport].map(([sportId, { sport, titles }]) => ({
    sport, sportId,
    titles: [...titles].map(([group, t]) => ({ group, ...t })),
    mixed: titles.has(sportKey) && titles.size > 1,
  }));
}

// The implicit default applied when no standings_rules row matches: 2 / 1 / 0 per match.
// Single source of truth shared by the engine and the rules editor UI.
export const DEFAULT_STANDINGS_RULE: StandingsRule = {
  scheme: 'league_points',
  win: 2,
  draw: 1,
  loss: 0,
  participation: 0,
  tiebreakers: ['points', 'wins', 'lost'],
};

/** A "Rankings" fixture format (time trials, lifts): no head-to-head matches. */
export const isRankingFormatName = (name?: string | null): boolean => !!name && /\brank/i.test(name);

/** A ranking event: a ranking sport (swimming, powerlifting...) or a draw on a Rankings format. */
export const isRankingEvent = (sport?: string | null, formatName?: string | null): boolean =>
  isRankingSport(sport) || isRankingFormatName(formatName);

// A ranking event takes only its own discipline rule, else this. Format and championship
// rules don't reach it, so its event points are set in exactly one place.
export const DEFAULT_RANKING_RULE: StandingsRule = { scheme: 'ranking', places: [5, 3, 1], participation: 0 };

/**
 * A chess draw's own table when the organiser set no rule for it. 2/1/0 orders players
 * exactly as game points 1/½/0 do (a draw is half a win); for a team event it IS FIDE's
 * match points, with board points (score difference) as the next tie-break.
 */
export function chessStandingsRule(team: boolean): Extract<StandingsRule, { scheme: 'league_points' }> {
  return {
    scheme: 'league_points', win: 2, draw: 1, loss: 0, participation: 0,
    tiebreakers: team ? ['points', 'score_diff', 'wins'] : ['points', 'wins', 'lost'],
  };
}

// Upsert one scoping rule. scope_id is required for format/discipline rules and must
// be empty for the championship default.
export const upsertStandingsRuleSchema = z
  .object({
    scope_type: z.enum(STANDINGS_RULE_SCOPE),
    scope_id: uuid.nullable().optional(),
    config: standingsRuleSchema,
  })
  .refine((r) => (r.scope_type === 'championship' ? !r.scope_id : !!r.scope_id), {
    message: 'scope_id is required for format/discipline rules and must be empty for the championship default',
  });

// ---------- Organisation verification requests ----------
//
// Asking Sportagon to vouch for an institution. What is required is exactly the two
// things a reviewer cannot proceed without - somebody to reach, and a name to check
// the registration against - and nothing else, because a form that demands a UDISE
// number from a sports club is a form that does not get submitted.
//
// The organisation is never taken from the body: it comes from the URL, and the
// route checks that the caller manages it. `submitted_by` is the authenticated user.
export const createVerificationRequestSchema = z.object({
  contact_name: z.string().min(1).max(120),
  contact_role: z.string().max(120).optional(),
  contact_email: z.string().email(),
  contact_phone: optionalPhone,
  // Separate from organizations.name on purpose: a workspace is called "IIMB
  // Sports" and the entity on the certificate of registration is "Indian Institute
  // of Management Bangalore". The reviewer is checking the second.
  registered_name: z.string().max(200).optional(),
  registration_id: z.string().max(120).optional(),
  website: z.string().max(200).optional(),
  address: z.string().max(600).optional(),
  // A link to something the reviewer can look at. A URL rather than an upload
  // because there is no file store in this product yet, and inventing one inside a
  // verification form is how a feature ends up owning infrastructure.
  document_url: z.string().max(600).optional(),
  note: z.string().max(2000).optional(),
});

// The platform's answer. A rejection must say why: the note is shown to the
// organisation, and "rejected" with no reason is a support ticket by construction.
export const reviewVerificationRequestSchema = z
  .object({
    status: z.enum(['approved', 'rejected'] as const),
    review_note: z.string().max(2000).optional(),
  })
  .refine((r) => r.status !== 'rejected' || !!r.review_note?.trim(), {
    message: 'Say why it was rejected - the organisation is shown this note',
    path: ['review_note'],
  });

// ---------- Demo requests ("Book a demo" leads) ----------
/** An optional field that an HTML form leaves as '' rather than omitting. Maps ''
 *  and null to undefined before the inner schema runs, so "unanswered" survives
 *  coercion instead of becoming 0 (Number('') === 0) or an empty string in the DB. */
const blankish = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v), inner.optional());

// Submitted from the public, unauthenticated landing page. Only name + email are
// required; the rest help the team tailor the demo. `message` is trimmed/capped to
// keep the capture endpoint from being abused as free storage.
//
// EVERY FIELD THE MARKETING FORM SENDS MUST APPEAR HERE. This is a plain
// z.object(), so Zod STRIPS keys it does not know rather than rejecting them:
// a field added to landing-page-v2's form and not added here submits with an
// HTTP 201 and is then thrown away silently. That is exactly how the five
// fields below went missing before 20260908000000_demo_request_details.sql.
export const createDemoRequestSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email(),
  organization: z.string().max(160).optional(),
  role: z.string().max(80).optional(),
  sport: z.string().max(120).optional(),
  phone: z.string().max(40).optional(),
  message: z.string().max(2000).optional(),
  city: z.string().max(120).optional(),
  // Text, not z.coerce.date() - the form takes "mid-January" as readily as a date.
  event_date: z.string().max(120).optional(),
  // The form sends these as strings (<input type="number">), so they need coercing -
  // but NOT with a bare z.coerce.number(): Number('') is 0, so an untouched
  // "Approx. number of sports" would be stored as a confident zero rather than left
  // unanswered. blankish() maps '' and null to undefined BEFORE coercion, so blank
  // stays blank. Bounded as well, so a fat-fingered 600000000 cannot overflow int4.
  sport_count: blankish(z.coerce.number().int().min(0).max(1000)),
  participant_count: blankish(z.coerce.number().int().min(0).max(1_000_000)),
  source: z.string().max(160).optional(),
  // A second, unbundled opt-in - see 20260913000000_demo_request_marketing_consent.sql.
  // Defaults false rather than being required: the enquiry itself is answered
  // regardless, and marketing consent must stay a genuine, ungated choice.
  marketing_consent: z.boolean().optional().default(false),
  // "I agree to be contacted about this enquiry" - required, and checked here as well as
  // in the form, since this endpoint is public. Not stored: every saved row has it.
  contact_consent: z.literal(true, { errorMap: () => ({ message: 'Please agree to be contacted about this enquiry' }) }),
});

// Admin-only triage update - move a lead through its lifecycle and/or annotate it.
export const updateDemoRequestSchema = z
  .object({
    status: z.enum(DEMO_REQUEST_STATUS).optional(),
    message: z.string().max(2000).nullable().optional(),
  })
  .refine((d) => d.status !== undefined || d.message !== undefined, { message: 'Nothing to update' });

// Public feedback capture. Only `message` is required; name/email/context/championship
// are optional. Mounted before auth, so it's trimmed/capped to avoid abuse as storage.
export const createFeedbackSchema = z.object({
  message: z.string().min(1).max(4000),
  name: z.string().max(120).optional(),
  email: z.string().email().max(160).optional().or(z.literal('')),
  context: z.string().max(200).optional(),
  championship_id: uuid.optional(),
});

// Admin-only triage update for a feedback row.
export const updateFeedbackSchema = z
  .object({ status: z.enum(FEEDBACK_STATUS).optional() })
  .refine((d) => d.status !== undefined, { message: 'Nothing to update' });

// ---------- Demo sandboxes ----------
// Super-admin creates a personalized, isolated demo environment per client. Only
// client_name is required; everything else has defaults derived from it (the form
// pre-fills them and the admin tweaks only when the client wants something specific).
export const createDemoSandboxSchema = z.object({
  client_name: z.string().min(2).max(60),
  brand_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  // Applied to all four seeded championships; default public.
  visibility: z.enum(CHAMPIONSHIP_VISIBILITY).optional(),
  // Sports for the demo draws; defaults to DEMO_DEFAULT_SPORTS. Validated against
  // the sports catalog server-side so a typo fails fast instead of mid-seed. The cap
  // only bounds seeding time (each sport adds ~32 teams / ~160 players / ~32 fixtures
  // across the 4 championships) - it is not a technical limit.
  sports: z.array(z.string().min(1)).min(1).max(30).optional(),
  // Per-championship-kind participating organization names (up to 8 each);
  // missing kinds/slots fill from templates like "<Client> Institute of Technology".
  org_names: z
    .object({
      college: z.array(z.string().min(1).max(120)).max(8).optional(),
      school: z.array(z.string().min(1).max(120)).max(8).optional(),
      corporate: z.array(z.string().min(1).max(120)).max(8).optional(),
      public: z.array(z.string().min(1).max(120)).max(8).optional(),
    })
    .optional(),
  // Real stakeholder names to sprinkle in as team captains so the client sees
  // familiar people on rosters and podiums.
  custom_names: z.array(z.string().min(2).max(80)).max(20).optional(),
  organiser: z
    .object({
      mode: z.enum(['create', 'attach']),
      email: z.string().email().optional(), // required when mode = 'attach'
    })
    .refine((o) => o.mode !== 'attach' || !!o.email, { message: 'Email is required to attach an existing user' })
    .default({ mode: 'create' }),
});
export type CreateDemoSandboxInput = z.infer<typeof createDemoSandboxSchema>;

export { ENROLLMENT_STATUS };

// ---------- Bulk registration review (J2-E2-S2) ----------
// One decision applied to a whole selection. The cap is a Lambda budget, not a
// technical limit: each enrolment is its own transaction plus an audit line and a
// notification, and the batch must still answer inside the 15s function timeout.
export const bulkReviewEnrollmentsSchema = z.object({
  ids: z.array(uuid).min(1).max(50),
  status: z.enum(['approved', 'rejected'] as const),
  rejection_note: z.string().optional(),
});

// ---------------------------------------------------------------------------
// J2-E4 · Schedule fixtures & assign officials
// ---------------------------------------------------------------------------

// Draw generation as the organiser actually asks for it. `replace` is what stops an
// existing draw being silently overwritten: rebuilding a knockout throws away every
// fixture in it, so the caller has to say it means to.
export const generateDrawSchema = generateFixturesSchema.extend({
  replace: z.boolean().optional(),
});
export type GenerateDrawInput = z.infer<typeof generateDrawSchema>;

// Assigning (or clearing) the official responsible for scoring one match. Its own
// route rather than a field on the fixture update, because the assignment has to
// notify the person it names.
export const assignFixtureOfficialSchema = z.object({
  official_id: uuid.nullable(),
});

// ---------------------------------------------------------------------------
// Billing (20260826000040)
//
// The tier and period vocabularies are restated here as literals rather than
// imported from @semp/entitlements: shared is the wire contract and must not
// depend on the entitlement package, which itself depends on nothing.
//
// They must not drift from it either, so billing.routes.ts asserts the two lists
// assign to each other at the type level. A divergence is then a build failure
// in the one package that imports both, rather than a request rejected at runtime.
// ---------------------------------------------------------------------------

export const PLAN_TIERS = ['free', 'starter', 'pro', 'max'] as const;
export const PLAN_PERIODS = ['monthly', 'annual'] as const;

/** Buy or move up. The period is chosen at checkout, not derived. */
export const subscribeSchema = z.object({
  plan: z.enum(PLAN_TIERS),
  period: z.enum(PLAN_PERIODS),
  /** A coupon code, validated and redeemed server-side inside the purchase. */
  coupon: z.string().trim().max(32).optional().nullable(),
});

/**
 * Schedule a move down. No period: a downgrade lands at the end of the period
 * already paid for, and choosing a new billing cycle is the next purchase's job.
 */
export const scheduleDowngradeSchema = z.object({
  plan: z.enum(PLAN_TIERS),
  note: z.string().max(500).optional(),
});

/**
 * The billing contact. Every field optional so a panel can save one row at a
 * time, but a GSTIN is checked when given - a malformed one on an issued invoice
 * is a document that has to be reissued.
 */
export const billingContactSchema = z
  .object({
    billing_name: z.string().max(160).nullable().optional(),
    billing_email: z.string().email().max(160).nullable().optional(),
    billing_phone: z.string().max(40).nullable().optional(),
    billing_address: z.string().max(600).nullable().optional(),
    billing_gstin: z
      .string()
      .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'That does not look like a GSTIN')
      .nullable()
      .optional(),
    billing_state_code: z.string().regex(/^[0-9]{2}$/).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: 'Nothing to update' });

/**
 * Asking somebody who can buy to buy.
 *
 * `capability` is what the person hit the wall on, and is what makes the request
 * worth sending: "we need Reports" is actionable in a way that "please upgrade"
 * is not. Optional, because the request can also start from the plan page, where
 * nothing was blocked.
 */
export const requestUpgradeSchema = z.object({
  capability: z.string().max(64).optional(),
  plan: z.enum(PLAN_TIERS).optional(),
  note: z.string().max(500).optional(),
});

// ---------- Seed blueprint (super-admin demo builder) ----------
//
// The full specification of a championship to build. This is the contract between
// the super-admin form and the seeding engine, and it is deliberately ONE object
// with no behaviour in it: the form produces it, the engine consumes it, and the
// same object is stored on the row so a Reset rebuilds exactly what was asked for.
//
// It replaces the fixed four-championship recipe the demo sandbox used to seed.
// Rows whose config lacks `draws` are the old shape and still reset through the
// old seeder - the engine chooses on that key.

export const SEED_DRAW_FORMATS = ['Knockout', 'League', 'Rankings'] as const;
export type SeedDrawFormat = (typeof SEED_DRAW_FORMATS)[number];

export const seedDrawSchema = z.object({
  sport: z.string().min(1),
  /** Discipline name as the catalogue spells it - 'Men', 'Women', 'Mixed'. */
  discipline: z.string().min(1),
  format: z.enum(SEED_DRAW_FORMATS).default('Knockout'),
  /**
   * How many players each entrant fields. Left out, the engine uses the sport's
   * real minimum (a Cricket XI, a Basketball five) - which is what "fulfil the
   * minimum criteria of each sport" means in practice.
   */
  squad: z.number().int().min(1).max(30).optional(),
});
export type SeedDraw = z.infer<typeof seedDrawSchema>;

export const seedOrganizationSchema = z.object({
  name: z.string().min(2).max(120),
  short: z.string().min(1).max(12),
  city: z.string().max(80).optional(),
});

export const seedAccountSchema = z.object({
  name: z.string().min(2).max(80),
  // Normalised like the domain is, and with a message that shows the shape rather
  // than saying "Invalid email" and leaving you to spot the comma in gmail,com.
  email: z.string().trim().toLowerCase().email('Must look like name@example.com'),
});

export const seedBlueprintSchema = z.object({
  championship: z.object({
    name: z.string().min(2).max(120),
    venue: z.string().max(120).optional(),
    city: z.string().max(80).optional(),
    description: z.string().max(400).optional(),
    visibility: z.enum(CHAMPIONSHIP_VISIBILITY).default('public'),
    days: z.number().int().min(1).max(14).default(3),
    /**
     * Pin real dates, or leave null for dates relative to the build: the last day
     * is the day it was built, so a demo always opens on an event in progress
     * rather than one that finished last month.
     */
    fixed_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    /** How many days are finished. The rest are still to play. */
    played_through_day: z.number().int().min(0).max(14).default(2),
    /** Finals left mid-match, for the live-scoring part of a demo. */
    live_finals: z.number().int().min(0).max(40).default(6),
  }),

  /** Must be one of `organizations` by name. Gets host_organization_id. */
  host_organization: z.string().min(2).max(120),

  organizations: z.array(seedOrganizationSchema).min(2).max(32),

  /**
   * People per organisation. The cap bounds build time, not the product: every
   * participant is a real account with a membership, a batch and a login.
   */
  participants_per_organization: z.number().int().min(4).max(500).default(200),

  draws: z.array(seedDrawSchema).min(1).max(60),

  officials: z.number().int().min(0).max(20).default(4),

  /** Shared by every seeded account, and shown on the build so it can be handed over. */
  password: z.string().min(6).max(64).default('Demo@2026'),
  /**
   * Normalised before it is checked: a domain typed as "IIMK.demo" or with a
   * trailing space is what someone meant, not an error to refuse. Digits are
   * allowed in every label too - "iimk.demo2026" is a perfectly good fake domain,
   * and the first version of this rejected it because it demanded letters in the
   * last one.
   */
  email_domain: z.string().trim().toLowerCase()
    .regex(
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
      'Use something like "acme.demo" - letters, numbers and dashes, with at least one dot',
    )
    .default('demo.local'),

  accounts: z.object({
    organiser: seedAccountSchema,
    /** Opens Personal Space. Seated in their organisation's roster. */
    player: seedAccountSchema.extend({ organization: z.string().min(2) }),
    /** Opens Org Space. Becomes that organisation's owner. */
    institution_admin: seedAccountSchema.extend({ organization: z.string().min(2) }),
  }),

  /**
   * Run the product's own post-lock derivations over every played fixture, so the
   * demo has real lifetime records, medals and per-player statistics rather than a
   * scoreline and nothing behind it. Costs most of the build time - each played
   * fixture recomputes career stats for everyone it touched.
   */
  derive_records: z.boolean().default(true),
})
  .refine((b) => b.organizations.some((o) => o.name === b.host_organization), {
    path: ['host_organization'],
    message: 'The host must be one of the participating organizations',
  })
  .refine((b) => b.championship.played_through_day <= b.championship.days, {
    path: ['championship', 'played_through_day'],
    message: 'Cannot play through more days than the championship has',
  })
  .refine((b) => {
    const names = b.organizations.map((o) => o.name.trim().toLowerCase());
    return new Set(names).size === names.length;
  }, { path: ['organizations'], message: 'Two organizations cannot share a name' })
  .refine((b) => {
    const shorts = b.organizations.map((o) => o.short.trim().toLowerCase());
    return new Set(shorts).size === shorts.length;
  }, { path: ['organizations'], message: 'Two organizations cannot share a short name' })
  .refine((b) => {
    const keys = b.draws.map((d) => `${d.sport}|${d.discipline}`.toLowerCase());
    return new Set(keys).size === keys.length;
  }, { path: ['draws'], message: 'The same sport and discipline is listed twice' })
  .refine((b) => {
    // Three accounts, three logins. Two sharing an address passes every field-level
    // check and then fails the users unique constraint MID-BUILD, after the
    // organisations and the championship already exist - a failure that looks like
    // the engine breaking rather than a form that was never going to work.
    const emails = [b.accounts.organiser.email, b.accounts.player.email, b.accounts.institution_admin.email];
    return new Set(emails).size === emails.length;
  }, { path: ['accounts'], message: 'The organiser, player and institution admin each need their own email' });

export type SeedBlueprint = z.infer<typeof seedBlueprintSchema>;

export const createSeedBuildSchema = z.object({
  label: z.string().min(2).max(80),
  blueprint: seedBlueprintSchema,
});
export type CreateSeedBuildInput = z.infer<typeof createSeedBuildSchema>;

// Super-admin "fixtures are live" bulk email: the send carries exactly the user ids
// the operator confirmed in the audience editor. The server re-validates each against
// the live audience, so an id that is stale or not emailable is skipped, not trusted.
export const scheduleEmailSendSchema = z.object({
  userIds: z.array(z.string().uuid()).min(1).max(20000),
});
export type ScheduleEmailSendInput = z.infer<typeof scheduleEmailSendSchema>;
