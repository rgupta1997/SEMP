import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays, Check, LayoutGrid, Lock, Minus, RotateCcw, ShieldCheck, Sparkles, X, type LucideIcon,
} from 'lucide-react';
import { useParams } from 'react-router-dom';
import type { PermissionCode } from '@semp/shared';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { usePermissions } from '../../lib/permissions';
import { useOrgArchived } from '../../lib/useOrgArchived';
import {
  PageHeader, PILL_PICK, SearchInput, Skeleton, cn, confirmDialog, toast,
} from '../../components/ui';
import { PickList } from '../../components/PickList';
import { ORG_CARD, ORG_ICON_TILE, OrgCardHead } from '../../features/organization/OrgParts';

// Screen 7: Roles & Permissions.
//
// An organisation does not get to invent permissions - a permission is a thing the
// product knows how to enforce, so one created through a UI could only ever be a row
// nothing reads. What it does get to decide is which of them each role holds.
//
// Platform roles are therefore read-only here, and editing one means taking a COPY
// that belongs to this organisation. The copy starts identical, so "customise" never
// silently means "lose your permissions", and reverting is deleting the copy rather
// than trying to reconstruct the original.

type RoleScope = 'whole_org' | 'campus_unit' | 'single_event';

interface RoleDef {
  id: string; name: string; code: string | null; description: string | null;
  permission_ids: string[];
  kind: 'org' | 'event' | null;
  /** How far the role reaches. The owner sets this. */
  scope: RoleScope | null;
  /** Who defines it - the platform, or this organisation's own copy. */
  owner: 'platform' | 'organisation';
  editable: boolean;
}

const SCOPE_LABEL: Record<RoleScope, string> = {
  whole_org: 'Whole organisation',
  campus_unit: 'One campus or unit',
  single_event: 'One event',
};

const SCOPE_HELP: Record<RoleScope, string> = {
  whole_org: 'Everyone holding this role reaches the entire organisation.',
  campus_unit: 'Each grant names a campus. The same person can hold it for two.',
  single_event: 'Each grant names one event and reaches nothing outside it.',
};

const OWNER_LABEL: Record<RoleDef['owner'], string> = {
  platform: 'Platform',
  organisation: 'Customised',
};

interface Area { area: string; permissions: Array<{ code: string; label: string; scope: string }> }

type ShowFilter = 'all' | 'on' | 'off';
const ALL_AREAS = '';
const SHOW_OPTIONS: Array<{ value: ShowFilter; label: string }> = [
  { value: 'all', label: 'All permissions' },
  { value: 'on', label: 'Granted only' },
  { value: 'off', label: 'Not granted' },
];

const LOCKED_TITLE = 'You do not hold this permission, so you cannot grant it.';
const LABEL = 'text-[11px] font-black uppercase tracking-[0.12em] text-slate-400';
const PILL_PRIMARY = 'inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_SECONDARY = 'inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3.5 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700';
const CHIP = 'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide';
const CHIP_TONE = {
  brand: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200',
  slate: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
} as const;

const roleIcon = (r: RoleDef): LucideIcon => (r.kind === 'event' ? CalendarDays : ShieldCheck);

/**
 * Rendered standalone at its own route, and embedded inside the Administration
 * rail. `embedded` suppresses the page header and org tabs - the rail already
 * says where you are, and two sets of navigation is one too many.
 */
export function RolesPage({ embedded, orgId: orgIdProp }: { embedded?: boolean; orgId?: string } = {}) {
  const params = useParams();
  const orgId = orgIdProp ?? params.orgId ?? '';
  const defs = useApi<RoleDef[]>(`/organizations/${orgId}/role-definitions`);
  const catalogue = useApi<Area[]>('/permission-catalogue');

  // THE DELEGATION RULE, mirrored. You cannot write a permission into a role that
  // you do not hold yourself - the API refuses it (org-roles.routes.ts), and without
  // this the only way to find that out would be a 403 on Save after ticking twelve
  // boxes. Shown as a padlock on the box rather than hidden, because "you cannot
  // grant this" is information and an absent row is not.
  const perms = usePermissions();
  const { archived, title: archivedTitle } = useOrgArchived(orgId);
  const mine = perms.orgPermissions(orgId);
  const canGrant = (code: string) => perms.isSuper || mine.has(code as PermissionCode);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<RoleScope>('whole_org');
  const [busy, setBusy] = useState(false);
  // View-only filters over the catalogue; they never change what is saved.
  const [query, setQuery] = useState('');
  const [areaFilter, setAreaFilter] = useState(ALL_AREAS);
  const [show, setShow] = useState<ShowFilter>('all');

  const roles = defs.data ?? [];
  const areas = catalogue.data ?? [];
  const totalPerms = areas.reduce((n, a) => n + a.permissions.length, 0);
  const selected = roles.find((r) => r.id === selectedId) ?? roles[0] ?? null;

  useEffect(() => {
    if (!selected) return;
    setDraft(new Set(selected.permission_ids));
    setScope(selected.scope ?? 'whole_org');
  }, [selected?.id, selected?.permission_ids.join(','), selected?.scope]);

  const dirty = useMemo(() => {
    if (!selected) return false;
    if ((selected.scope ?? 'whole_org') !== scope) return true;
    const a = new Set(selected.permission_ids);
    if (a.size !== draft.size) return true;
    for (const c of draft) if (!a.has(c)) return true;
    return false;
  }, [selected, draft, scope]);

  const toggle = (code: string) => {
    if (!selected?.editable) return;
    // Already-granted permissions stay removable: taking access away is not
    // escalation, so only ADDING one you lack is refused.
    if (!draft.has(code) && !canGrant(code)) return;
    setDraft((d) => { const n = new Set(d); n.has(code) ? n.delete(code) : n.add(code); return n; });
  };

  const takeOwnership = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const row = await api<RoleDef>('POST', `/organizations/${orgId}/role-definitions/${selected.id}/override`);
      toast.success(`${selected.name} is now yours to edit`);
      await defs.refetch();
      setSelectedId(row.id);
    } catch (e: any) { toast.error(e?.message ?? 'Could not customise that role'); }
    finally { setBusy(false); }
  };

  const save = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await api('PATCH', `/organizations/${orgId}/role-definitions/${selected.id}`, {
        permission_ids: [...draft],
        scope,
      });
      toast.success(`${selected.name} updated`);
      await defs.refetch();
    } catch (e: any) { toast.error(e?.message ?? 'Could not save that'); }
    finally { setBusy(false); }
  };

  const revert = async () => {
    if (!selected) return;
    const ok = await confirmDialog({
      title: `Revert ${selected.name}?`,
      message: 'This organisation\'s copy is deleted and the platform definition applies again. Anyone holding the role keeps it - only what it grants changes.',
      confirmLabel: 'Revert to platform',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api('DELETE', `/organizations/${orgId}/role-definitions/${selected.id}`);
      toast.success('Reverted to the platform definition');
      setSelectedId(null);
      await defs.refetch();
    } catch (e: any) { toast.error(e?.message ?? 'Could not revert that'); }
    finally { setBusy(false); }
  };

  const needle = query.trim().toLowerCase();
  const visibleAreas = areas
    .filter((a) => areaFilter === ALL_AREAS || a.area === areaFilter)
    .map((a) => ({
      ...a,
      permissions: a.permissions.filter((p) => {
        if (needle && !`${p.label} ${p.code}`.toLowerCase().includes(needle)) return false;
        if (show === 'on') return draft.has(p.code);
        if (show === 'off') return !draft.has(p.code);
        return true;
      }),
    }))
    .filter((a) => a.permissions.length > 0);

  if (defs.isLoading || catalogue.isLoading) return <RolesSkeleton embedded={embedded} />;

  const customised = roles.filter((r) => r.owner === 'organisation').length;
  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><ShieldCheck size={17} /></span>
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Roles & permissions</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Permissions come from the product; which ones each role holds is yours to set.</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <span className={cn(CHIP, CHIP_TONE.slate)}>{roles.length} roles</span>
        {customised > 0 && <span className={cn(CHIP, CHIP_TONE.brand)}><Sparkles size={10} aria-hidden />{customised} customised</span>}
      </div>
    </div>
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {embedded ? header : (
        <PageHeader
          title="Roles & permissions"
          subtitle="What each role may do here. Permissions come from the product; which ones a role holds is yours to set."
        />
      )}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* ---- phones: roles as a chip rail right above the editor, so the switches sit in the same view ---- */}
        {roles.length > 0 && (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:hidden" role="group" aria-label="Roles">
            {roles.map((r) => {
              const on = selected?.id === r.id;
              const Icon = roleIcon(r);
              return (
                <button key={r.id} type="button" aria-pressed={on} onClick={() => setSelectedId(r.id)}
                  ref={(el) => { if (on) el?.scrollIntoView({ block: 'nearest', inline: 'center' }); }}
                  className={cn('inline-flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-[13px] font-bold shadow-sm ring-1 transition',
                    on ? 'bg-brand-600 text-white ring-brand-600 dark:bg-white dark:text-brand-900 dark:ring-white' : 'bg-white text-slate-700 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700')}>
                  <span className={cn('grid h-6 w-6 place-items-center rounded-full', on ? 'bg-white/20 dark:bg-brand-600 dark:text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800')} aria-hidden><Icon size={12} /></span>
                  {r.name}
                  {!r.editable && <Lock size={10} className="opacity-60" aria-hidden />}
                  <span className={cn('rounded-full px-1.5 text-[10px] font-black tabular-nums', on ? 'bg-white/20 dark:bg-brand-100' : 'bg-slate-100 dark:bg-slate-800')}>{r.permission_ids.length}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* ---- the roles ---- */}
        <section className={cn(ORG_CARD, 'self-start max-lg:hidden')}>
          <OrgCardHead icon={LayoutGrid} title="Roles" sub="Pick one to see what it can do" />
          {roles.length === 0 ? (
            <p className="px-4 py-6 text-sm text-slate-500 dark:text-slate-400">No roles defined yet.</p>
          ) : (
            <ul className="flex flex-col gap-1 p-2">
              {roles.map((r) => {
                const on = selected?.id === r.id;
                const Icon = roleIcon(r);
                const pct = totalPerms ? Math.min(100, Math.round((r.permission_ids.length / totalPerms) * 100)) : 0;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setSelectedId(r.id)}
                      className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left ring-1 transition',
                        on ? 'bg-brand-50 ring-brand-200 dark:bg-brand-500/15 dark:ring-brand-500/30'
                           : 'ring-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50')}
                    >
                      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl',
                        on ? 'bg-brand-600 text-white' : r.owner === 'organisation' ? ORG_ICON_TILE : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400')} aria-hidden>
                        <Icon size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className={cn('truncate text-[14px] font-bold', on ? 'text-brand-900 dark:text-white' : 'text-slate-800 dark:text-slate-100')}>{r.name}</span>
                          {!r.editable && <Lock size={11} className="shrink-0 text-slate-400" aria-label="Platform definition" />}
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden>
                            <span className="block h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
                          </span>
                          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                            {r.permission_ids.length} permissions
                          </span>
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          <span className={cn(CHIP, r.owner === 'organisation' ? CHIP_TONE.brand : CHIP_TONE.slate)}>{OWNER_LABEL[r.owner]}</span>
                          {r.kind === 'event' && <span className={cn(CHIP, CHIP_TONE.amber)}>Event role</span>}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ---- the selected role ---- */}
        <section className={cn(ORG_CARD, 'min-w-0')}>
          {!selected ? (
            <p className="px-5 py-8 text-sm text-slate-500 dark:text-slate-400">Pick a role to see what it grants.</p>
          ) : (
            <>
              <OrgCardHead
                icon={roleIcon(selected)}
                title={selected.name}
                sub={`${draft.size} of ${totalPerms} permissions · ${SCOPE_LABEL[scope]}`}
              />
              <div className="flex flex-col gap-3 p-3 sm:gap-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  {selected.description
                    ? <p className="max-w-prose flex-1 text-[13.5px] text-slate-600 max-sm:hidden dark:text-slate-300">{selected.description}</p>
                    : <span className="flex-1" />}
                  <div className="flex flex-wrap gap-1.5">
                    {selected.kind === 'event' && <span className={cn(CHIP, CHIP_TONE.amber)}>Event role</span>}
                    <span className={cn(CHIP, selected.editable ? CHIP_TONE.brand : CHIP_TONE.slate)}>
                      {selected.editable ? 'Yours to edit' : 'Platform definition'}
                    </span>
                  </div>
                </div>

                {/* Archived: every role reads as it stands, none can be changed. */}
                <fieldset disabled={archived} title={archivedTitle} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0 sm:gap-4">
                  {!selected.editable && (
                    // The important sentence on this screen: the copy starts identical.
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40">
                      <p className="min-w-0 flex-1 basis-56 text-[13px] text-slate-600 dark:text-slate-300">
                        <b>Platform role.</b> Make your own copy to change it - nothing is lost.
                      </p>
                      <button type="button" className={PILL_PRIMARY} onClick={takeOwnership} disabled={busy}>
                        <ShieldCheck size={14} aria-hidden /> Customise for this organisation
                      </button>
                    </div>
                  )}

                  {selected.editable && !perms.isSuper && (
                    // One line up front; the reason only for whoever asks.
                    <details className="group rounded-xl bg-slate-50 px-3.5 py-2 text-[12.5px] text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">
                      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-slate-600 dark:text-slate-300">
                        <Lock size={13} className="shrink-0" aria-hidden />Padlocked = you can remove it, not add it
                        <span className="ml-auto text-[11px] font-bold text-brand-700 group-open:hidden dark:text-brand-300">Why?</span>
                      </summary>
                      <p className="mt-1.5 pl-5">They are permissions you do not hold yourself. Otherwise anyone who can edit roles could edit their way past the person who appointed them.</p>
                    </details>
                  )}

                  <div className="flex flex-col gap-1.5 sm:gap-2">
                    <span className={LABEL}>Scope</span>
                    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label="Scope">
                      {(Object.keys(SCOPE_LABEL) as RoleScope[]).map((sc) => (
                        <button
                          key={sc}
                          type="button"
                          aria-pressed={scope === sc}
                          disabled={!selected.editable}
                          onClick={() => setScope(sc)}
                          className={cn('rounded-xl px-1.5 py-2 text-[11px] font-bold leading-tight transition sm:px-3 sm:text-[13px]',
                            scope === sc ? 'bg-brand-600 text-white shadow-sm'
                                         : 'text-slate-500 hover:bg-white hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200',
                            selected.editable ? 'cursor-pointer' : 'cursor-not-allowed opacity-70')}
                        >
                          {SCOPE_LABEL[sc]}
                        </button>
                      ))}
                    </div>
                    <p className="text-[12.5px] text-slate-500 max-sm:hidden dark:text-slate-400">{SCOPE_HELP[scope]}</p>
                  </div>
                </fieldset>

                {/* Filters sit outside the fieldset so an archived org can still search. */}
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 sm:pt-4 dark:border-slate-800">
                  <div className="min-w-0 flex-1 basis-56">
                    <SearchInput pill value={query} onChange={setQuery} placeholder="Search permissions..." className="w-full" />
                  </div>
                  <PickList
                    className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-44 sm:flex-none sm:basis-auto')}
                    ariaLabel="Filter by area"
                    value={areaFilter}
                    onChange={setAreaFilter}
                    options={[{ value: ALL_AREAS, label: 'All areas' }, ...areas.map((a) => ({ value: a.area, label: a.area }))]}
                  />
                  <PickList
                    className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-44 sm:flex-none sm:basis-auto')}
                    ariaLabel="Show"
                    value={show}
                    onChange={(v) => setShow(v as ShowFilter)}
                    options={SHOW_OPTIONS}
                  />
                </div>

                {/* The permission list scrolls inside the card so the page (and At a glance) stays reachable. */}
                <fieldset disabled={archived} title={archivedTitle} className="m-0 flex max-h-[34rem] min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain border-0 p-0 pr-1 [scrollbar-width:thin] lg:max-h-[30rem]">
                  {visibleAreas.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      No permissions match these filters.
                    </p>
                  ) : visibleAreas.map((area) => {
                    const full = areas.find((a) => a.area === area.area)?.permissions ?? area.permissions;
                    const granted = full.filter((p) => draft.has(p.code)).length;
                    return (
                      <div key={area.area} className="overflow-hidden rounded-xl ring-1 ring-slate-200 dark:ring-slate-800">
                        <div className="flex items-center justify-between gap-2 bg-slate-50 px-3.5 py-2 dark:bg-slate-800/50">
                          <h4 className="truncate text-[12px] font-black uppercase tracking-[0.1em] text-slate-600 dark:text-slate-300">{area.area}</h4>
                          <span className={cn(CHIP, granted ? CHIP_TONE.brand : CHIP_TONE.slate, 'tabular-nums')}>{granted} / {full.length}</span>
                        </div>
                        <div className="grid divide-y divide-slate-100 sm:grid-cols-2 sm:divide-y-0 dark:divide-slate-800">
                          {area.permissions.map((perm) => {
                            const on = draft.has(perm.code);
                            // Locked = you do not hold it, so you cannot hand it out.
                            const locked = !on && !canGrant(perm.code);
                            const usable = selected.editable && !locked;
                            return (
                              <label
                                key={perm.code}
                                title={locked ? LOCKED_TITLE : undefined}
                                className={cn('flex min-w-0 items-start gap-3 px-3.5 py-2.5 text-[13.5px] transition sm:border-b sm:border-slate-100 sm:dark:border-slate-800',
                                  on && 'bg-brand-50/60 dark:bg-brand-500/10',
                                  usable ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40' : 'cursor-not-allowed',
                                  !usable && !on && 'opacity-70')}
                              >
                                <input
                                  type="checkbox"
                                  className="peer sr-only"
                                  checked={on}
                                  disabled={!usable}
                                  onChange={() => toggle(perm.code)}
                                />
                                <span className="min-w-0 flex-1">
                                  <span className={cn('block font-semibold', on ? 'text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300')}>
                                    {perm.label}
                                  </span>
                                  <span className="block truncate font-mono text-[10px] text-slate-400 dark:text-slate-500">{perm.code}</span>
                                </span>
                                {/* A switch reads as "turn this on"; a cross read as "remove". Padlock where it can't be granted. */}
                                {locked ? (
                                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500" aria-hidden><Lock size={11} /></span>
                                ) : (
                                  <span className={cn('relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400 peer-focus-visible:ring-offset-2',
                                    on ? 'bg-brand-600' : 'bg-slate-200 dark:bg-slate-700', !usable && 'opacity-60')} aria-hidden>
                                    <span className={cn('grid h-5 w-5 place-items-center rounded-full bg-white shadow-sm transition-transform', on ? 'translate-x-5 text-brand-600' : 'translate-x-0 text-slate-300')}>
                                      {on ? <Check size={11} strokeWidth={3} /> : null}
                                    </span>
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {selected.editable && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                      <button type="button" className={cn(PILL_SECONDARY, 'text-rose-600 hover:text-rose-700 hover:ring-rose-200 dark:text-rose-400')} onClick={revert} disabled={busy}>
                        <RotateCcw size={14} aria-hidden /> Revert to platform
                      </button>
                      <div className="flex flex-wrap items-center gap-3">
                        {dirty && <span className={cn(CHIP, CHIP_TONE.amber)}>Unsaved changes</span>}
                        <button type="button" className={PILL_PRIMARY} onClick={save} disabled={busy || !dirty}>
                          <Check size={14} aria-hidden /> {busy ? 'Saving…' : 'Save permissions'}
                        </button>
                      </div>
                    </div>
                  )}
                </fieldset>
              </div>
            </>
          )}
        </section>
      </div>

      {roles.length > 0 && areas.length > 0 && (
        <RoleMatrix roles={roles} areas={areas} selectedId={selected?.id ?? null} onPick={setSelectedId} />
      )}
    </div>
  );
}

/** Read-only overview: every role against every area, from the saved definitions. */
function RoleMatrix({ roles, areas, selectedId, onPick }: {
  roles: RoleDef[]; areas: Area[]; selectedId: string | null; onPick: (id: string) => void;
}) {
  const held = useMemo(() => new Map(roles.map((r) => [r.id, new Set(r.permission_ids)])), [roles]);
  return (
    <section className={ORG_CARD}>
      <OrgCardHead icon={LayoutGrid} title="At a glance" sub="Which role can do what, by area (saved definitions)" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2 text-[11px] font-semibold text-slate-500 sm:px-5 dark:border-slate-800 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5"><MatrixMark state="all" /> Everything in the area</span>
        <span className="inline-flex items-center gap-1.5"><MatrixMark state="some" /> Some of it</span>
        <span className="inline-flex items-center gap-1.5"><MatrixMark state="none" /> Nothing</span>
      </div>
      {/* Wide on purpose: scrolls inside the card, never the page. */}
      <div className="overflow-x-auto [scrollbar-width:thin]">
        <table className="w-full min-w-max border-collapse text-[13px]">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-white px-4 py-2.5 text-left sm:px-5 dark:bg-slate-900">
                <span className={LABEL}>Area</span>
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className="px-2 py-2.5 text-center">
                  <button type="button" onClick={() => onPick(r.id)}
                    className={cn('max-w-[8rem] truncate rounded-full px-2.5 py-1 text-[12px] font-bold transition',
                      r.id === selectedId ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')}>
                    {r.name}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {areas.map((a) => (
              <tr key={a.area} className="border-t border-slate-100 dark:border-slate-800">
                <th scope="row" className="sticky left-0 z-10 bg-white px-4 py-2 text-left font-semibold text-slate-700 sm:px-5 dark:bg-slate-900 dark:text-slate-200">
                  <span className="block max-w-[9rem] truncate sm:max-w-[14rem]">{a.area}</span>
                </th>
                {roles.map((r) => {
                  const set = held.get(r.id)!;
                  const n = a.permissions.filter((p) => set.has(p.code)).length;
                  const state = n === 0 ? 'none' : n === a.permissions.length ? 'all' : 'some';
                  return (
                    <td key={r.id} className={cn('px-2 py-2 text-center', r.id === selectedId && 'bg-brand-50/50 dark:bg-brand-500/10')}
                      title={`${r.name}: ${n} of ${a.permissions.length} in ${a.area}`}>
                      <span className="inline-flex items-center gap-1">
                        <MatrixMark state={state} />
                        {state === 'some' && <span className="text-[11px] font-bold tabular-nums text-slate-500 dark:text-slate-400">{n}/{a.permissions.length}</span>}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MatrixMark({ state }: { state: 'all' | 'some' | 'none' }) {
  if (state === 'all') return <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-white" aria-hidden><Check size={12} strokeWidth={3} /></span>;
  if (state === 'some') return <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200" aria-hidden><Minus size={12} strokeWidth={3} /></span>;
  return <span className="grid h-5 w-5 place-items-center rounded-full bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500" aria-hidden><X size={11} strokeWidth={2.5} /></span>;
}

/** Shaped like the loaded screen: header, role list, editor. */
function RolesSkeleton({ embedded }: { embedded?: boolean }) {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      {embedded && (
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-9" rounded="rounded-xl" />
          <div className="flex-1 space-y-1.5"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-72 max-w-full" /></div>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className={cn(ORG_CARD, 'space-y-2 p-3')}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3 p-1">
              <Skeleton className="h-9 w-9" rounded="rounded-xl" />
              <div className="flex-1 space-y-1.5"><Skeleton className="h-3.5 w-28" /><Skeleton className="h-1.5 w-full" rounded="rounded-full" /></div>
            </div>
          ))}
        </div>
        <div className={cn(ORG_CARD, 'space-y-4 p-5')}>
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-10 w-full" rounded="rounded-2xl" />
          <div className="flex gap-2"><Skeleton className="h-9 flex-1" rounded="rounded-full" /><Skeleton className="h-9 w-40" rounded="rounded-full" /></div>
          {[0, 1].map((g) => (
            <div key={g} className="space-y-2">
              <Skeleton className="h-8 w-full" rounded="rounded-xl" />
              <div className="grid gap-2 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11" rounded="rounded-lg" />)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
