import { useMemo, useState } from 'react';
import { Building2, Clock, Lock, ShieldCheck, Trash2, User, Users } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApi, useTableControls } from '../../lib/hooks';
import { useOrgUnits, unitPath } from '../../lib/units';
import { usePermissions } from '../../lib/permissions';
import { titleCase } from '../../lib/format';
import { useOrgArchived } from '../../lib/useOrgArchived';
import {
  BackButton, Button, confirmDialog, cn, EmptyState, Field,
  Modal, PageHeader, PillPagination, SearchInput, toast,
} from '../../components/ui';
import { PickList } from '../../components/PickList';
import { ORG_CARD, ORG_ICON_TILE, OrgCardHead } from '../../features/organization/OrgParts';

// Screen 6: Members.
//
// The screen exists because a membership and a role grant are two different things
// and the product had no way to see them together. `organization_members` says who
// belongs; `user_org_roles` says what they may do, at what scope, and whether that
// is currently live. A person can be a member with no grant (they fall back to what
// their membership implies), or hold two grants at two campuses.
//
// So the table is joined here rather than server-side: the member list and the
// grant list are separate resources with separate permissions, and a person with
// view_members but not manage_roles should still see the roster.

interface Member {
  id: string; user_id: string; role: string; status: string;
  users: { id: string; name: string; email: string; phone?: string | null } | null;
}

interface RoleDef {
  id: string; name: string; code: string | null;
  kind?: 'org' | 'event' | null;
  scope?: 'whole_org' | 'campus_unit' | 'single_event' | null;
  is_system?: boolean;
}

interface Grant {
  id: string;
  user: { id: string; name: string; email: string } | null;
  role: RoleDef | null;
  scope_ref: string | null;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
  assigned_at: string;
}

const WHOLE_ORG = 'Whole organisation';
const UNNAMED = 'Unnamed';

/** Shared pill shape; each status adds its own tint. */
const PILL = 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1';
const PILL_GREEN = 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30';
const PILL_AMBER = 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30';
const PILL_SLATE = 'bg-slate-100 text-slate-500 ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700';
const GRANT_PILL: Record<Grant['status'], string> = { ACTIVE: PILL_GREEN, INVITED: PILL_AMBER, SUSPENDED: PILL_SLATE };

/** Buttons: brand pill for the main action, white ringed pill for the rest. */
const BTN_PRIMARY = 'inline-flex h-8 max-sm:h-9 items-center justify-center gap-1.5 rounded-full bg-brand-600 px-3.5 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const BTN_SECONDARY = 'inline-flex h-8 max-sm:h-9 items-center justify-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 dark:hover:text-brand-200 dark:hover:ring-brand-500/50';

/** One grid for the column header and every row; the action column only when it has a button. */
const COLS = 'lg:grid-cols-[minmax(0,1.2fr)_7rem_minmax(0,2fr)]';
const COLS_ACTIONS = 'lg:grid-cols-[minmax(0,1.2fr)_7rem_minmax(0,2fr)_7.5rem]';
const HEAD = [
  { label: 'Member', Icon: User },
  { label: 'Membership', Icon: Users },
  { label: 'Roles & scope', Icon: ShieldCheck },
];

const initialsOf = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

/** Membership alone implies a role. Naming it stops the table looking empty. */
const IMPLIED: Record<string, string> = { owner: 'Owner', admin: 'Org Admin', member: 'Viewer' };

// Two departments in different campuses can share a name, so a scope is shown as
// "Sales · Bangalore" rather than "Sales". A grant whose scope reads ambiguously is
// one somebody will eventually assign to the wrong half of the organisation.
function scopeLabel(g: Grant, units: ScopeUnit[]) {
  if (!g.scope_ref) return WHOLE_ORG;
  const u = units.find((x) => x.id === g.scope_ref);
  return u ? unitPath(u, u.parent) : g.scope_ref;
}

type ScopeUnit = { id: string; name: string; parent: { name: string } | null };

function GrantModal({
  orgId, member, roles, units, onClose,
}: {
  orgId: string;
  member: Member;
  roles: RoleDef[];
  units: ScopeUnit[];
  onClose: () => void;
}) {
  const [roleId, setRoleId] = useState(roles[0]?.id ?? '');
  const [scopeRef, setScopeRef] = useState('');
  const [busy, setBusy] = useState(false);

  const role = roles.find((r) => r.id === roleId);
  // Only a campus-scoped role has a campus to pick. Offering the selector for a
  // whole_org role would invite a setting that the engine then ignores.
  const needsScope = role?.scope === 'campus_unit';

  const save = async () => {
    setBusy(true);
    try {
      await api('POST', `/organizations/${orgId}/roles`, {
        user_id: member.user_id,
        role_id: roleId,
        scope_ref: needsScope && scopeRef ? scopeRef : null,
      });
      toast.success(`${member.users?.name ?? 'They'} now hold ${role?.name}`);
      onClose();
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not assign that role');
    } finally { setBusy(false); }
  };

  return (
    <Modal
      title={`Give ${member.users?.name ?? 'this member'} a role`}
      onClose={onClose}
      footer={(
        <>
          <Button variant="ghost" className="!rounded-full" onClick={onClose}>Cancel</Button>
          <Button className="!rounded-full" onClick={save} disabled={busy || !roleId}>
            <ShieldCheck size={14} aria-hidden />{busy ? 'Saving...' : 'Give role'}
          </Button>
        </>
      )}
    >
      {/* Who it is for, so a role is never given to the wrong row. */}
      <div className="mb-4 flex items-center gap-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200 dark:bg-slate-800/40 dark:ring-slate-700">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-100 to-brand-200 text-xs font-black text-brand-800 dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white" aria-hidden>
          {initialsOf(member.users?.name ?? '?')}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold text-slate-900 dark:text-slate-100">{member.users?.name ?? UNNAMED}</span>
          <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{member.users?.email ?? member.users?.phone ?? 'No contact'}</span>
        </span>
      </div>

      <Field label="Role">
        <PickList value={roleId} onChange={setRoleId} ariaLabel="Role"
          options={roles.map((r) => ({ value: r.id, label: r.name }))} />
      </Field>

      {needsScope && (
        <Field label="Campus or unit" hint="This role only reaches the campus you choose.">
          <PickList value={scopeRef} onChange={setScopeRef} ariaLabel="Campus or unit"
            options={[{ value: '', label: WHOLE_ORG }, ...units.map((u) => ({ value: u.id, label: unitPath(u, u.parent) }))]} />
        </Field>
      )}

      {role && (
        <p className="flex items-start gap-2 rounded-xl bg-brand-50/70 px-3 py-2 text-[13px] text-brand-900 ring-1 ring-brand-100 dark:bg-brand-500/10 dark:text-brand-100 dark:ring-brand-500/20">
          <Building2 size={14} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
          {role.scope === 'campus_unit'
            ? 'Scoped by default: the same role can be given again for another campus.'
            : 'Reaches the whole organisation.'}
        </p>
      )}
    </Modal>
  );
}

/** Off: join requests are answered on People (Verify accepts, Reject declines). */
const SHOW_JOIN_REQUESTS = false;

/**
 * Rendered standalone at its own route, and embedded inside the Administration
 * rail. `embedded` suppresses the page header and org tabs - the rail already
 * says where you are, and two sets of navigation is one too many.
 */
export function MembersPage({ embedded, orgId: orgIdProp }: { embedded?: boolean; orgId?: string } = {}) {
  const params = useParams();
  const orgId = orgIdProp ?? params.orgId ?? '';
  const [granting, setGranting] = useState<Member | null>(null);

  // Two permissions, two different jobs, and this screen shows both.
  //
  // It had NO gating at all: every control - approve a join request, give a role,
  // suspend one, revoke one - was rendered for anybody who could reach the page, and
  // Administration hands the Members tab to more roles than can act on it. The result
  // was a screen of buttons that each returned a 403.
  //
  //   org.member.manage  who belongs to the institution: approving, declining.
  //   role.manage        what they may do once they are in: granting, suspending,
  //                      revoking. Also gates GET /organizations/:id/roles, so asking
  //                      for the grants at all is conditional on it - otherwise the
  //                      page opens with a failed request in the console.
  const perms = usePermissions();
  const canManageMembers = perms.hasOrgPermission('org.member.manage', orgId);
  const canManageRoles = perms.hasOrgPermission('role.manage', orgId);
  // Archived: membership and roles are frozen until it is retrieved.
  const { archived, title: archivedTitle } = useOrgArchived(orgId);

  const members = useApi<Member[]>(`/organizations/${orgId}/members`);
  const grants = useApi<Grant[]>(canManageRoles ? `/organizations/${orgId}/roles` : null);
  const roleDefs = useApi<RoleDef[] | { roles: RoleDef[] }>(canManageRoles ? `/organizations/${orgId}/role-definitions` : null);
  const unitsView = useOrgUnits(orgId);

  const roles = useMemo(() => {
    const raw = Array.isArray(roleDefs.data) ? roleDefs.data : roleDefs.data?.roles ?? [];
    // Only organisation roles are assignable here. Event roles belong to an event,
    // and offering Organiser in this list would create a grant nothing reads.
    return raw.filter((r) => r.kind !== 'event');
  }, [roleDefs.data]);

  // Flattened: a role can be scoped to a campus OR to a department beneath it, and
  // a picker that offered only campuses would make the finer scope unreachable.
  const units = unitsView.flat;

  const byUser = useMemo(() => {
    const m = new Map<string, Grant[]>();
    for (const g of grants.data ?? []) {
      if (!g.user) continue;
      m.set(g.user.id, [...(m.get(g.user.id) ?? []), g]);
    }
    return m;
  }, [grants.data]);

  // Join requests are held OUT of the roster and shown above it.
  //
  // They were previously visible only on an orphaned page with no route, so a
  // person who had asked to join could not be approved anywhere in the product -
  // and the dashboard counted them while pointing at Players, a screen that acts on
  // a different field entirely. Somebody following that link and pressing "Reject"
  // changed the person's VERIFICATION and left the request exactly where it was.
  const all = members.data ?? [];
  const pending = all.filter((m) => m.status === 'pending');
  // Current members only - removed and turned-down people live on the People page.
  const rows = all.filter((m) => m.status === 'active');
  // Paged, like every other roster in the product.
  //
  // It was not, and `useTableControls` pages by default, so this table rendered
  // the first ten members of two hundred and offered no way to reach the rest -
  // looking exactly like an organisation with ten people in it. Search still
  // found the other 190, which is why it read as data missing rather than as a
  // list truncated.
  const tc = useTableControls(rows, {
    search: (m) => `${m.users?.name ?? ''} ${m.users?.email ?? ''} ${m.users?.phone ?? ''}`,
    sorts: { name: (a, b) => (a.users?.name ?? '').localeCompare(b.users?.name ?? '') },
    initialSort: 'name',
    pageSize: 20,
  });
  const { view, query, setQuery } = tc;

  // Header summary only: how many current members hold an explicit grant.
  const withGrants = useMemo(() => rows.filter((m) => byUser.has(m.user_id)).length, [rows, byUser]);

  const [deciding, setDeciding] = useState<string | null>(null);
  const decide = async (m: Member, action: 'approve' | 'decline') => {
    setDeciding(m.id);
    try {
      await api('POST', `/organizations/${orgId}/members/${m.id}/${action}`);
      toast.success(action === 'approve'
        ? `${m.users?.name ?? 'They'} can now use this organisation`
        : `${m.users?.name ?? 'That request'} was declined`);
      await members.refetch();
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not do that');
    } finally { setDeciding(null); }
  };

  const setStatus = async (g: Grant, status: Grant['status']) => {
    try {
      await api('PATCH', `/organizations/${orgId}/roles/${g.id}`, { status });
      toast.success(status === 'SUSPENDED' ? 'Role suspended' : 'Role restored');
      grants.refetch();
    } catch (e: any) { toast.error(e?.message ?? 'Could not change that'); }
  };

  const revoke = async (g: Grant) => {
    const ok = await confirmDialog({
      title: `Remove ${g.role?.name}?`,
      // Suspending exists precisely so revoking can be the deliberate one.
      message: `${g.user?.name} loses this role immediately. To pause it instead, suspend it.`,
      confirmLabel: 'Remove role',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api('DELETE', `/organizations/${orgId}/roles/${g.id}`);
      toast.success('Role removed');
      grants.refetch();
    } catch (e: any) { toast.error(e?.message ?? 'Could not remove that'); }
  };

  const standaloneHeader = !embedded && (
    <>
      {/* Reached two ways: as an Administration tab (embedded, where the rail
          already says where you are) and as its own deep link from the "Add
          members" onboarding step - which drops you here with no trail back to
          the dashboard you came from. Only the second case needs this. */}
      <BackButton to={`/organizations/${orgId}/overview`}>Back to Dashboard</BackButton>
      <PageHeader title="Members" subtitle="Who belongs to this organisation, and what each of them may do." />
    </>
  );

  if (members.isLoading) return <>{standaloneHeader}<MembersSkeleton embedded={embedded} /></>;

  const cols = canManageRoles ? COLS_ACTIONS : COLS;

  // A member's roles: explicit grants, or the role their membership implies.
  const rolesCell = (m: Member) => {
    const held = byUser.get(m.user_id) ?? [];
    if (held.length === 0) {
      // Not "none": membership already implies a role, and saying
      // none would misrepresent what this person can actually do.
      return (
        <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-slate-600 border border-dashed border-slate-300 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300">
          <Lock size={12} className="shrink-0 text-slate-400" aria-hidden />
          <span className="truncate">{IMPLIED[m.role] ?? titleCase(m.role)}</span>
          <span className="shrink-0 font-normal text-slate-400 dark:text-slate-500">(from membership)</span>
        </span>
      );
    }
    return (
      <ul className="flex flex-col gap-1.5">
        {held.map((g) => (
          <li key={g.id} className={cn('flex items-center gap-2 rounded-xl px-2 py-1.5 ring-1',
            g.status === 'SUSPENDED' ? 'bg-slate-50/70 ring-slate-200 dark:bg-slate-800/30 dark:ring-slate-700' : 'bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700')}>
            {/* Role, scope and status wrap together on the left; the actions stay centred on the right. */}
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span className={cn(PILL, 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30',
              g.status === 'SUSPENDED' && 'opacity-60')}>
              <ShieldCheck size={11} aria-hidden />{g.role?.name}
            </span>
            <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400" title={scopeLabel(g, units)}>
              <Building2 size={11} className="shrink-0 text-slate-400" aria-hidden />
              <span className="truncate">{scopeLabel(g, units)}</span>
            </span>
            <span className={cn(PILL, GRANT_PILL[g.status])}>
              <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden />{titleCase(g.status)}
            </span>
            </span>
            {canManageRoles && (
              // Suspend/Restore and Remove joined into one pill.
              <span className="inline-flex shrink-0 overflow-hidden rounded-full bg-white shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                <button
                  type="button"
                  disabled={archived} title={archivedTitle}
                  className="inline-flex h-7 items-center px-2.5 text-[11px] font-bold text-brand-700 transition hover:bg-brand-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-brand-700 dark:text-brand-200"
                  onClick={() => setStatus(g, g.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED')}>
                  {g.status === 'SUSPENDED' ? 'Restore' : 'Suspend'}
                </button>
                <span className="w-px bg-slate-200 dark:bg-slate-700" aria-hidden />
                <button
                  type="button"
                  className="grid h-7 w-8 place-items-center text-rose-600 transition hover:bg-rose-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-rose-600 dark:text-rose-400"
                  onClick={() => revoke(g)}
                  disabled={archived}
                  aria-label={`Remove ${g.role?.name} role`}
                  title={archivedTitle ?? 'Remove role'}>
                  <Trash2 size={13} />
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="space-y-4">
      {standaloneHeader}

      {/* Embedded: the parent page has the title, so just a slim section header. */}
      {embedded && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><Users size={17} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">Members</h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">Who belongs to this organisation, and what each of them may do</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-600 shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
              <b className="tabular-nums text-slate-900 dark:text-slate-100">{rows.length}</b>{rows.length === 1 ? 'member' : 'members'}
            </span>
            {canManageRoles && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30">
                <ShieldCheck size={12} aria-hidden /><b className="tabular-nums">{withGrants}</b>with roles
              </span>
            )}
          </div>
        </div>
      )}

      {/* Above the roster, because it is the only thing on this screen that is
          WAITING on somebody. A request buried in a list of two hundred members is
          a request nobody answers.
          DE-WIRED (SHOW_JOIN_REQUESTS): join requests are handled on People - Verify
          accepts, Reject declines. Kept so it can be switched back on. */}
      {SHOW_JOIN_REQUESTS && canManageMembers && pending.length > 0 && (
        <section className={cn(ORG_CARD, 'border-amber-300 dark:border-amber-500/40')}>
          <OrgCardHead icon={Clock}
            title={`${pending.length} ${pending.length === 1 ? 'person has' : 'people have'} asked to join`}
            sub="Found you in Discover - the only route that needs your say-so" />
          <p className="border-b border-slate-100 px-4 py-2.5 text-[12.5px] text-slate-500 sm:px-5 dark:border-slate-800 dark:text-slate-400">
            Approving makes them a member; declining leaves them out, and you can still add them yourself later.
          </p>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {pending.map((m) => (
              <li key={m.id} className="relative flex flex-wrap items-center gap-3 py-3 pl-5 pr-4">
                <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-amber-400" aria-hidden />
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-xs font-black text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" aria-hidden>
                  {initialsOf(m.users?.name ?? '?')}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-slate-900 dark:text-slate-100">{m.users?.name ?? UNNAMED}</span>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{m.users?.email ?? m.users?.phone ?? 'No contact'}</span>
                </span>
                <span className="flex gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
                  <button type="button" className={BTN_PRIMARY} disabled={deciding !== null || archived} title={archivedTitle} onClick={() => decide(m, 'approve')}>
                    {deciding === m.id ? 'Saving...' : 'Approve'}
                  </button>
                  <button type="button" className={cn(BTN_SECONDARY, '!text-rose-600 dark:!text-rose-400')}
                    disabled={deciding !== null || archived} title={archivedTitle} onClick={() => decide(m, 'decline')}>Decline</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SearchInput pill value={query} onChange={setQuery} placeholder="Search by name or email..." className="w-full sm:max-w-sm" />

      <section className={ORG_CARD} aria-label="Members of this organisation">
        {view.length === 0 ? (
          query ? (
            <EmptyState bare icon={<Users size={26} />} title="Nobody matches that"
              description="No member has that name, email or phone number. Clear the search to see everyone." />
          ) : (
            <EmptyState bare icon={<Users size={26} />} title="No members yet"
              description="People appear here once they join or are added to the organisation." />
          )
        ) : (
          <>
            {/* Column header: icon + label, on a soft org tint. */}
            <div className={cn('grid items-center gap-x-4 border-b border-brand-100 bg-gradient-to-r from-brand-50/80 to-white py-3 pl-5 pr-4 max-lg:hidden dark:border-brand-500/20 dark:from-brand-500/10 dark:to-slate-900', cols)}>
              {HEAD.map((h) => (
                <span key={h.label} className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.12em] text-brand-700/80 dark:text-brand-200/80">
                  <h.Icon size={12} aria-hidden />{h.label}
                </span>
              ))}
              {canManageRoles && <span className="sr-only">Actions</span>}
            </div>
            {/* Phones: a thick band between rows so each member reads as its own block. */}
            <ul className="divide-y divide-slate-200 max-lg:divide-y-[6px] max-lg:divide-slate-100 dark:divide-slate-800 max-lg:dark:divide-slate-950">
              {view.map((m, i) => {
                const hasGrant = byUser.has(m.user_id);
                return (
                  <li key={m.id} className={cn('group relative grid items-center gap-x-4 gap-y-3 py-3.5 pl-5 pr-4 transition hover:bg-brand-50/40 dark:hover:bg-brand-500/5', cols,
                    i % 2 === 1 && 'lg:bg-slate-50/50 lg:dark:bg-slate-800/10')}>
                    {/* Org colour when they hold a grant, grey when only membership speaks for them. */}
                    <span className={cn('absolute inset-y-2 left-0 w-[3px] rounded-r-full transition-all group-hover:w-1', hasGrant ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600')} aria-hidden />
                    <span className="flex min-w-0 items-center gap-3 max-lg:pr-20">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-100 to-brand-200 text-xs font-black text-brand-800 dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white" aria-hidden>
                        {initialsOf(m.users?.name ?? '?')}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-slate-900 dark:text-slate-100">{m.users?.name ?? UNNAMED}</span>
                        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{m.users?.email}</span>
                      </span>
                    </span>
                    <span className="max-lg:absolute max-lg:right-4 max-lg:top-4">
                      <span className={cn(PILL, m.status === 'active' ? PILL_GREEN : PILL_AMBER)}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden />{titleCase(m.status)}
                      </span>
                    </span>
                    <div className="min-w-0">{rolesCell(m)}</div>
                    {canManageRoles && (
                      <span className="flex lg:justify-end">
                        <button type="button" className={cn(BTN_SECONDARY, 'max-lg:w-full')} disabled={archived} title={archivedTitle} onClick={() => setGranting(m)}>
                          <ShieldCheck size={14} aria-hidden />Give role
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {view.length > 0 && (
        <PillPagination page={tc.page} pageCount={tc.pageCount} total={tc.total}
          pageSize={tc.pageSize} onPage={tc.setPage} noun="member" />
      )}

      {granting && (
        <GrantModal
          orgId={orgId}
          member={granting}
          roles={roles}
          units={units}
          onClose={() => { setGranting(null); grants.refetch(); }}
        />
      )}
    </div>
  );
}

/** Loading stand-in shaped like the screen: section header, search pill and member rows. */
function MembersSkeleton({ embedded }: { embedded?: boolean }) {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="space-y-4" aria-label="Loading members">
      {embedded && (
        <div className="flex items-center gap-3">
          <span className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-brand-50 dark:bg-brand-500/15" />
          <span className="flex-1 space-y-2"><span className={cn('block h-4 w-28', bar)} /><span className={cn('block h-2.5 w-64 max-w-full', bar)} /></span>
          <span className={cn('h-7 w-24 rounded-full max-sm:hidden', bar)} />
        </div>
      )}
      <span className="block h-9 w-full animate-pulse rounded-full bg-white ring-1 ring-slate-200 sm:max-w-sm dark:bg-slate-900 dark:ring-slate-800" />
      <div className={ORG_CARD}>
        <div className="h-10 border-b border-brand-100 bg-brand-50/60 max-lg:hidden dark:border-brand-500/20 dark:bg-brand-500/10" />
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="relative flex flex-wrap items-center gap-3 py-3.5 pl-5 pr-4">
              <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-slate-200 dark:bg-slate-700" />
              <span className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
              <span className="min-w-0 flex-1 space-y-2 lg:max-w-[14rem]"><span className={cn('block h-3.5 w-2/3', bar)} /><span className={cn('block h-2.5 w-1/2', bar)} /></span>
              <span className={cn('h-5 w-16 rounded-full', bar)} />
              <span className={cn('h-7 w-full rounded-xl lg:w-auto lg:flex-1', bar)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
