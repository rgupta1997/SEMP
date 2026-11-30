import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Building2, Check, ChevronDown, ChevronRight, ChevronUp, Clock, Layers, LayoutGrid, List, MapPinOff, Pencil, Upload, UserMinus, UserPlus, Users, X, Maximize2 } from 'lucide-react';
import { ViewTabs } from '../../features/schedule/ScheduleParts';
import { useAuth } from '../../lib/auth';
import { useApi, useTableControls } from '../../lib/hooks';
import { usePermissions } from '../../lib/permissions';
import { useWorkspace } from '../../lib/useWorkspace';
import { api } from '../../lib/api';
import { AddPlayersModal } from '../../components/AddPlayersModal';
import { ORG_ARCHIVED_READ_ONLY_MESSAGE, pluralise } from '@semp/shared';
import { useOrgUnits, unitPath } from '../../lib/units';
import { titleCase } from '../../lib/format';
import {
  Button, Checkbox, EmptyState, Modal, PILL_PICK, PillPagination, SearchInput, cn, confirmDialog, toast,
} from '../../components/ui';
import { QueryState, useUrlState } from '../../components/primitives';
import { PickList } from '../../components/PickList';
import { ORG_CARD, ORG_PINSTRIPE, OrgHeroStat } from '../../features/organization/OrgParts';
import { usePageTitle } from '../../lib/pageTitle';

// Where somebody is PLACED is now a competitive fact, not filing.
//
// A player can only be picked for the campus or department they belong to, so an
// unplaced person cannot be selected for any intra-organisation squad. That makes
// this column the thing an organiser has to fix before an internal championship can
// be run at all - which is why it is editable in place here rather than only at
// import time.

/** Replace one person's whole set of units. */
function setUnits(orgId: string, userId: string, unitIds: string[]) {
  return api('PUT', `/organizations/${orgId}/people/${userId}/units`, { unit_ids: unitIds });
}

/**
 * Which campuses and departments one person belongs to.
 *
 * A checklist rather than a picker, because the answer is a set: a student is in a
 * campus AND a programme AND an intake year, and each of those makes them eligible
 * for a different squad. Saved as a replace - the dialog shows the complete
 * intended state, so sending deltas from it is how the two drift apart.
 */
function PlacementModal({ orgId, person, units, labels, onClose, onSaved }: {
  orgId: string;
  person: Person;
  units: Array<{ id: string; name: string; type: string; parent: { name: string } | null }>;
  labels: { campus: string; department: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(new Set(person.units.map((u) => u.id)));
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) => setChosen((s) => {
    const n = new Set(s);
    n.has(id) ? n.delete(id) : n.add(id);
    return n;
  });

  const save = async () => {
    setBusy(true);
    try {
      await setUnits(orgId, person.user_id, [...chosen]);
      toast.success(`${person.name ?? 'Placement'} updated`);
      onSaved();
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not save that placement');
    } finally { setBusy(false); }
  };

  // Campuses with their teams under them; teams are matched to their campus by name.
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const campuses = units.filter((u) => u.type === 'campus');
  const groups = campuses.map((c) => ({
    campus: c,
    teams: units.filter((u) => u.type !== 'campus' && u.parent?.name === c.name),
  })).map((g) => ({
    ...g,
    teams: needle ? g.teams.filter((t) => t.name.toLowerCase().includes(needle)) : g.teams,
  })).filter((g) => !needle || g.campus.name.toLowerCase().includes(needle) || g.teams.length > 0);
  const initials = (person.name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const check = (on: boolean) => (
    <span className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-md transition', on ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-slate-300 dark:bg-slate-900 dark:ring-slate-600')} aria-hidden>
      {on && <Check size={12} strokeWidth={3} />}
    </span>
  );

  return (
    <Modal
      title="Place in campus and teams"
      onClose={onClose}
      footer={
        <div className="flex w-full items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-500 dark:text-slate-400">{chosen.size} selected</span>
          <button type="button" onClick={onClose}
            className="inline-flex h-9 items-center rounded-full px-4 text-[13px] font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800">Cancel</button>
          <button type="button" onClick={save} disabled={busy}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:opacity-50">
            <Check size={14} strokeWidth={2.75} aria-hidden />{busy ? 'Saving...' : 'Save placement'}
          </button>
        </div>
      }
    >
      {/* Who is being placed, and the rule in one line. */}
      <div className="mb-3 flex items-center gap-3 rounded-2xl bg-gradient-to-br from-brand-50 to-white p-3 ring-1 ring-brand-100 dark:from-brand-500/10 dark:to-slate-900 dark:ring-brand-500/20">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-xs font-black text-white" aria-hidden>{initials}</span>
        <div className="min-w-0">
          <div className="truncate text-sm font-black text-slate-900 dark:text-slate-100">{person.name ?? 'This person'}</div>
          <div className="text-[12px] text-slate-500 dark:text-slate-400">They can only be picked for squads of what you tick here.</div>
        </div>
      </div>

      {units.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          No {labels.campus.toLowerCase()} exists yet - add one on the Campuses &amp; Units screen.
        </p>
      ) : (
        <>
          {units.length > 8 && (
            <div className="mb-2.5"><SearchInput pill value={q} onChange={setQ} placeholder={`Find a ${labels.campus.toLowerCase()} or ${labels.department.toLowerCase()}...`} className="w-full" /></div>
          )}
          <div className="max-h-[24rem] space-y-2.5 overflow-y-auto pr-0.5">
            {groups.map(({ campus, teams }) => {
              const on = chosen.has(campus.id);
              const picked = units.filter((u) => u.parent?.name === campus.name && chosen.has(u.id)).length;
              return (
                <div key={campus.id} className="overflow-hidden rounded-2xl ring-1 ring-slate-200 dark:ring-slate-700">
                  <label className={cn('flex cursor-pointer items-center gap-3 px-3 py-2.5 transition', on ? 'bg-brand-50 dark:bg-brand-500/15' : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/40 dark:hover:bg-slate-800')}>
                    <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(campus.id)} />
                    {check(on)}
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-900 text-white" aria-hidden><Building2 size={14} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-bold text-slate-900 dark:text-slate-100">{campus.name}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">{labels.campus}{teams.length ? ` · ${picked} of ${units.filter((u) => u.parent?.name === campus.name).length} ${pluralise(labels.department).toLowerCase()}` : ''}</span>
                    </span>
                  </label>
                  {teams.length > 0 && (
                    <div className="grid gap-1.5 border-t border-slate-100 p-2 sm:grid-cols-2 dark:border-slate-800">
                      {teams.map((t) => {
                        const tOn = chosen.has(t.id);
                        return (
                          <label key={t.id} className={cn('flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] ring-1 transition',
                            tOn ? 'bg-brand-50 font-bold text-brand-900 ring-brand-200 dark:bg-brand-500/15 dark:text-white dark:ring-brand-500/30' : 'font-medium text-slate-700 ring-transparent hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50')}>
                            <input type="checkbox" className="sr-only" checked={tOn} onChange={() => toggle(t.id)} />
                            {check(tOn)}
                            <Layers size={13} className="shrink-0 text-slate-400" aria-hidden />
                            <span className="min-w-0 truncate" title={t.name}>{t.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {groups.length === 0 && <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Nothing matches "{q}".</p>}
          </div>
        </>
      )}
    </Modal>
  );
}

/** Every unit a person is placed in, grouped by campus, floating over the page (portalled, so no card clips it). */
function UnitsPanel({ row, rect, labels, onClose }: {
  row: Person; rect: DOMRect; labels: { campus: string; department: string }; onClose: () => void;
}) {
  useEffect(() => {
    const close = () => onClose();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  const W = 288;
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - W - 8);
  const below = window.innerHeight - rect.bottom > 280;
  const units = [...row.units].sort((a, b) => Number(b.type === 'campus') - Number(a.type === 'campus'));
  const groups: Array<{ key: string; campus: string | null; teams: string[] }> = [];
  for (const u of units) {
    if (u.type === 'campus') groups.push({ key: u.id, campus: u.name ?? '', teams: [] });
    else if (groups.length) groups[groups.length - 1].teams.push(u.name ?? '');
    else groups.push({ key: u.id, campus: null, teams: [u.name ?? ''] });
  }
  return createPortal(
    <>
      <button type="button" aria-label="Close" className="fixed inset-0 z-[69] cursor-default" onClick={onClose} />
      <div role="dialog" aria-label={`Where ${row.name ?? 'they'} belongs`}
        style={{ position: 'fixed', left, width: W, ...(below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }) }}
        className="z-[70] overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
        <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-800">
          <span className="min-w-0 flex-1 truncate text-[13px] font-black text-slate-900 dark:text-slate-100">{row.name ?? 'Placement'}</span>
          <span className="shrink-0 rounded-full bg-slate-100 px-2 text-[11px] font-black tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{units.length}</span>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-6 w-6 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"><X size={13} /></button>
        </div>
        <div className="max-h-64 space-y-3 overflow-y-auto p-3.5">
          {groups.map((g) => (
            <div key={g.key}>
              {g.campus !== null && (
                <div className="flex items-center gap-1.5 text-[12.5px] font-black text-slate-900 dark:text-slate-100"><Building2 size={13} className="text-brand-600 dark:text-brand-300" aria-hidden />{g.campus}</div>
              )}
              {g.teams.length > 0 ? (
                <ul className={cn('mt-1 space-y-0.5', g.campus !== null && 'ml-1.5 border-l-2 border-slate-100 pl-3 dark:border-slate-800')}>
                  {g.teams.map((t, i) => <li key={t + i} className="flex items-center gap-1.5 py-0.5 text-[12.5px] text-slate-600 dark:text-slate-300"><Layers size={11} className="shrink-0 text-slate-400" aria-hidden />{t}</li>)}
                </ul>
              ) : <div className="ml-5 mt-0.5 text-[11px] text-slate-400">Whole {labels.campus.toLowerCase()}, no {labels.department.toLowerCase()}</div>}
            </div>
          ))}
        </div>
      </div>
    </>,
    document.body,
  );
}

// The player directory (PG-21).
//
// One row per person, not per team. The Teams page already answers "who is in this
// squad"; this answers "who do we have", which is a different question and the one
// an administrator asks when somebody has to be found, verified or chased.
//
// The Sportagon ID is on every row deliberately. It is what makes this person the
// same person at their next institution, and an administrator who never sees it
// has no way to understand why a transfer keeps their record.
//
// Verification is selectable in bulk because that is the shape of the job: a roll
// import lands hundreds of pending rows at once and confirming them one at a time
// is not a workflow. The server has always taken a list; this screen was the only
// thing insisting on sending one id at a time.

interface Person {
  id: string;
  user_id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  status: string;
  member_code: string | null;
  verification: string;
  /** Every campus and department this person belongs to - placement is a set. */
  units: Array<{ id: string; name: string | null; type: string | null }>;
  org_unit_names: string | null;
  sportagon_id: string | null;
  sports: number;
  /** Which sports they have played for this institution - the sport filter reads this. */
  sport_names: string[];
  events: number;
}

/** What an empty verification tab says when nothing was searched or filtered. */
const EMPTY_TAB = {
  all: { title: 'Nobody here', description: 'People appear here once they join or are added.' },
  pending: { title: 'Nobody is awaiting verification', description: 'Join requests and people you have not verified yet appear here.' },
  verified: { title: 'Nobody verified yet', description: 'People you verify appear here.' },
  removed: { title: 'Nobody removed', description: 'People you remove appear here, so you can re-add them later.' },
} as const;

const FILTERS = [
  { key: 'all', label: 'Everyone' },
  { key: 'pending', label: 'Awaiting verification' },
  { key: 'verified', label: 'Verified' },
  // Removed, not Rejected: a turned-away request is not worth a tab, but someone taken
  // out of the organisation may need bringing back.
  { key: 'removed', label: 'Removed' },
] as const;

/** Removed from the organisation - kept so they can be re-added. */
const isRemoved = (p: { status: string }) => p.status === 'past';
/** On the roll: members and open join requests. Removed people and turned-away requests are not. */
const isOnRoll = (p: { status: string }) => p.status === 'active' || p.status === 'pending';

export function PlayersPage() {
  const { ctx } = useAuth();
  const navigate = useNavigate();
  const { orgId: routeOrgId } = useParams();
  const orgId = routeOrgId ?? ctx?.organization?.id ?? ctx?.user.organization_id ?? '';
  // PER ACTION, not one `canManage`.
  //
  // This screen used to gate everything on `canManageOrg` - `org.manage` - which a
  // Sports Admin does not hold, so the whole of Players was read-only for the role
  // whose description is "runs sport day to day ... people, teams, events". The nav
  // offered it and every control on it was hidden. The catalogue already splits these
  // three, and they are genuinely different risks: `people.import` is a file that can
  // create hundreds against a duplicate-matching rule, `people.verify` decides who is
  // a real member of the institution, and `people.edit` is one row at a time.
  // The page's title lives in the top bar (instead of the workspace name).
  usePageTitle('People');
  const perms = usePermissions();
  const canEditPeople = perms.hasOrgPermission('people.edit', orgId);
  const canImport = perms.hasOrgPermission('people.import', orgId);
  const canVerify = perms.hasOrgPermission('people.verify', orgId);
  // Removing someone is deciding who belongs - the same permission as approving a join
  // request, which a Sports Admin deliberately does not hold.
  const canRemove = perms.hasOrgPermission('org.member.manage', orgId);
  // Selection exists to drive the bulk bar, so the checkbox column and the Actions
  // column appear when there is at least one bulk action behind them. Without this a
  // reader gets two empty columns and a table that reflows for nothing.
  const canSelect = canVerify || canEditPeople || canRemove;
  const ws = useWorkspace();
  // Archived: the roll can be read, not changed - nobody added, verified or rejected.
  // The server refuses each of these too; the buttons say so before anyone tries.
  const archived = !!ws.contexts.find((c) => c.id === orgId)?.archived;
  const archivedTitle = archived ? ORG_ARCHIVED_READ_ONLY_MESSAGE : undefined;

  const { data: people = [], isLoading, isError, error, refetch } = useApi<Person[]>(orgId ? `/organizations/${orgId}/people` : null);
  const { flat: unitOptions, labels: unitLabels } = useOrgUnits(orgId);
  const [placing, setPlacing] = useState<Person | null>(null);
  // Rows whose full unit list is expanded from "+N".
  // The person whose full placement is open in the floating panel, and where it was opened from.
  const [unitPop, setUnitPop] = useState<{ row: Person; rect: DOMRect } | null>(null);
  // FILTERS THAT MATCH THE QUESTION THIS SCREEN ANSWERS.
  //
  // There was a third dropdown here, "All sports", and it was the wrong axis. This
  // is the people directory - it answers "who belongs to this institution, and
  // where do they sit in it", which is the question asked when somebody has to be
  // found, verified, chased or picked. Sport is a fact about PARTICIPATION, it
  // belongs to the records surfaces, and as a filter here it competed for width
  // with the two axes that do matter. Sport names are still searchable, so nothing
  // became unreachable - it stopped being a dropdown.
  //
  // Campus and batch are the two, and they are in the URL rather than in useState:
  // opening a player and pressing Back returned you to an unfiltered list at page
  // one, which on a 200-person roll means finding your place again by hand.
  const [filter, setFilter] = useUrlState<string>('status', 'all');
  const [campusId, setCampusId] = useUrlState<string>('campus', '');
  const [deptId, setDeptId] = useUrlState<string>('batch', '');
  const [placed, setPlaced] = useUrlState<string>('placed', '');
  const unplacedOnly = placed === 'none';
  // Cards read as a directory; the list suits bulk work. Kept in the URL like the filters.
  const [view, setView] = useUrlState<string>('view', 'cards');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const campuses = useMemo(() => unitOptions.filter((u) => u.type === 'campus'), [unitOptions]);
  // Departments narrow to the chosen campus, so the second dropdown never offers a
  // batch that would return nobody once the first one is set.
  const departments = useMemo(
    () => unitOptions.filter((u) => u.type === 'department' && (!campusId || u.parent?.id === campusId)),
    [unitOptions, campusId],
  );

  // A person placed in a batch is in its campus whether or not somebody also ticked
  // the campus itself - placement is entered per unit, and a campus filter that
  // missed the batches under it would report an empty campus that is full.
  const campusOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of unitOptions) m.set(u.id, u.type === 'campus' ? u.id : (u.parent?.id ?? u.id));
    return m;
  }, [unitOptions]);

  // Everything except the verification chips, so the chip counts describe the list
  // the chips are sitting on rather than the whole roll.
  const scoped = useMemo(() => people.filter((p) => {
    if (campusId && !p.units.some((u) => campusOf.get(u.id) === campusId)) return false;
    if (deptId && !p.units.some((u) => u.id === deptId)) return false;
    // Members only, matching the banner count: a pending join request is not a member yet.
    if (unplacedOnly && (p.units.length > 0 || p.status !== 'active')) return false;
    return true;
  }), [people, campusId, deptId, campusOf, unplacedOnly]);

  // Unplaced members can't be picked for intra squads, so they're worth a nudge.
  const unplacedCount = useMemo(() => people.filter((p) => p.status === 'active' && p.units.length === 0).length, [people]);

  // Counted on the Clear button so it's never a mystery, and cleared in one place.
  const activeFilters = (campusId ? 1 : 0) + (deptId ? 1 : 0) + (unplacedOnly ? 1 : 0);
  const clearFilters = () => { setCampusId(''); setDeptId(''); setPlaced(''); setSelected(new Set()); };

  // Everyone / Awaiting / Verified describe the roll; Removed is its own list.
  // A join request is awaiting even when its verification already reads "verified"
  // (verified by default), so it counts under Awaiting and never under Verified.
  const matchesTab = (p: Person, tab: string) => {
    if (tab === 'removed') return isRemoved(p);
    if (!isOnRoll(p)) return false;
    if (tab === 'pending') return p.status === 'pending' || p.verification === 'pending';
    if (tab === 'verified') return p.status === 'active' && p.verification === 'verified';
    return true;
  };
  const counts = useMemo(() => ({
    all: scoped.filter((p) => matchesTab(p, 'all')).length,
    pending: scoped.filter((p) => matchesTab(p, 'pending')).length,
    verified: scoped.filter((p) => matchesTab(p, 'verified')).length,
    removed: scoped.filter((p) => matchesTab(p, 'removed')).length,
  }), [scoped]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hero summary: across the whole roll, not the filtered view.
  const rollStats = useMemo(() => {
    const members = people.filter((p) => p.status === 'active');
    const verified = members.filter((p) => p.verification === 'verified').length;
    return {
      members: members.length,
      verifiedPct: members.length ? Math.round((verified / members.length) * 100) : 0,
      unplaced: members.filter((p) => p.units.length === 0).length,
      requests: people.filter((p) => p.status === 'pending').length,
    };
  }, [people]);

  const rows = useMemo(
    () => scoped.filter((p) => matchesTab(p, filter)),
    [scoped, filter], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const tc = useTableControls(rows, {
    search: (p) => [p.name, p.email, p.phone, p.member_code, p.sportagon_id, p.org_unit_names, (p.sport_names ?? []).join(' ')]
      .filter(Boolean).join(' '),
    sorts: { name: (a, b) => (a.name ?? '').localeCompare(b.name ?? '') },
    initialSort: 'name',
    pageSize: 20,
  });

  // A batch belongs to one campus, so a campus change can leave the second dropdown
  // holding a batch that is no longer on offer - and a filter pair that cannot match
  // anything reads as "nobody here" rather than as a stale control.
  useEffect(() => {
    if (deptId && !departments.some((d) => d.id === deptId)) setDeptId('');
  }, [departments, deptId]);

  // A selection has to mean the rows it was made on. After a refetch - or after
  // somebody is verified out of the filter they were selected under - an id that
  // no longer exists here would silently ride along into the next bulk action.
  useEffect(() => {
    setSelected((s) => {
      if (s.size === 0) return s;
      const live = new Set(people.map((p) => p.id));
      const next = new Set([...s].filter((id) => live.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [people]);

  // The header checkbox means EVERY row this filter and search match, not the
  // twenty of them this page happens to show. It used to mean the page, with a
  // "select all 50" link beside it - and the first person to use it read the 50,
  // believed it, and verified the page. A count on screen that is not the count
  // the button acts on is not a nicety to get wrong.
  const allIds = tc.all.map((p) => p.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const pageSelected = tc.view.length > 0 && tc.view.every((p) => selected.has(p.id));

  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(allIds));
  const selectPage = () => setSelected(new Set(tc.view.map((p) => p.id)));

  /**
   * One call whether it is one person or four hundred: the endpoint has always
   * taken a list, audits each transition separately, and reports how many it
   * actually changed rather than how many were asked for.
   */
  async function review(ids: string[], verification: 'verified' | 'rejected', subject: string) {
    const ok = await confirmDialog({
      title: verification === 'verified' ? `Verify ${subject}?` : `Reject ${subject}?`,
      message: verification === 'verified'
        ? `${subject} will be confirmed as belonging to your organisation. Every verification is recorded against your name.`
        : `The request to join from ${subject} will be declined. They keep their account and their record, and can ask again later.`,
      confirmLabel: verification === 'verified' ? 'Verify' : 'Reject',
      tone: verification === 'verified' ? 'primary' : 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api<{ requested: number; matched: number; changed: number; already: number }>(
        'POST', `/organizations/${orgId}/people/verify`, { member_ids: ids, verification },
      );
      // Said plainly rather than folded into the count: somebody who selected 50
      // and changed 19 must be told what happened to the other 31, and an id the
      // server could not match at all is a bug worth surfacing, not swallowing.
      const missed = ids.length - res.matched;
      toast.success(
        verification === 'verified'
          ? `${res.changed} of ${ids.length} ${ids.length === 1 ? 'person' : 'people'} verified`
          : `${res.changed} of ${ids.length} ${ids.length === 1 ? 'request' : 'requests'} declined`,
        [
          res.already ? `${res.already} ${res.already === 1 ? 'was' : 'were'} already ${verification}.` : null,
          missed > 0 ? `${missed} could not be found in this organisation.` : null,
        ].filter(Boolean).join(' ') || undefined,
      );
      setSelected(new Set());
      await refetch();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Out of the organisation altogether. Their own record (certificates, stats, medals)
  // is theirs and stays; what goes is this organisation's hold on them.
  async function removePeople(ids: string[], subject: string) {
    const ok = await confirmDialog({
      title: `Remove ${subject} from the organisation?`,
      message: `${subject} will leave this organisation: their campus placement and any role here are removed, and they come off its squads. Their certificates, career stats and medals stay on their own profile. They move to the Removed tab, where you can re-add them.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api<{ removed: number }>('POST', `/organizations/${orgId}/members/remove`, { member_ids: ids });
      toast.success(`${res.removed} ${res.removed === 1 ? 'person' : 'people'} removed`);
      setSelected(new Set());
      await refetch();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Back from the Removed tab: members again, and told so.
  async function restorePeople(ids: string[], subject: string) {
    const ok = await confirmDialog({
      title: `Re-add ${subject} to the organisation?`,
      message: `${subject} become members again and are notified. Campus placement, roles and squad places are not restored - give them again as needed.`,
      confirmLabel: 'Re-add',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api<{ restored: number }>('POST', `/organizations/${orgId}/members/restore`, { member_ids: ids });
      toast.success(`${res.restored} ${res.restored === 1 ? 'person' : 'people'} re-added`);
      setSelected(new Set());
      await refetch();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Named in the confirmation so the number being acted on - only the people that
  // action applies to - is stated once more.
  const countLabel = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

  // ONE JOB EACH. Reject declines a JOIN REQUEST - nothing else; Remove takes an existing
  // MEMBER out. Everyone the organisation brings in starts verified, so a member is never
  // rejected. Answering a request (accept or decline) is deciding who belongs, which a
  // Sports Admin deliberately does not hold.
  const selectedPeople = people.filter((p) => selected.has(p.id));
  const isRequest = (p: Person) => p.status === 'pending';
  const rejectableIds = canRemove ? selectedPeople.filter(isRequest).map((p) => p.id) : [];
  // Removed people: the only thing to do with them is bring them back.
  const restorableIds = selectedPeople.filter(isRemoved).map((p) => p.id);
  // Verify: accepting a request (deciders only), or vouching for a member left unverified.
  const verifiableIds = selectedPeople
    .filter((p) => isOnRoll(p) && p.verification !== 'verified' && (isRequest(p) ? canRemove : true))
    .map((p) => p.id);
  // Anyone in or asking to be in, except owners (handed over, never removed). For an
  // open join request, removing simply closes it.
  const removableIds = selectedPeople.filter((p) => (p.status === 'active' || p.status === 'pending') && p.role !== 'owner').map((p) => p.id);

  // A page-wide `<Spinner/>` for a screen whose shape is entirely known, and no
  // branch at all for a failed request - `people` fell through to [] and the
  // honest-looking "Nobody here yet" was rendered over a roll of two hundred.
  if (isLoading || isError) {
    return (
      <div>
        <QueryState query={{ isLoading, isError, error, refetch }} errorTitle="Could not load the directory"
          skeleton={<PeopleSkeleton />}>
          <span />
        </QueryState>
      </div>
    );
  }

  // What a row can do, shared by the desktop list and the phone card. A removed person
  // can only be re-added; a join request is accepted or declined (by whoever may decide);
  // a member left unverified can be vouched for; anyone else needs nothing.
  const rowActions = (row: Person) => {
    const who = `“${row.name ?? 'this person'}”`;
    if (isRemoved(row)) return canRemove ? <RowBtn onClick={() => restorePeople([row.id], who)} disabled={busy || archived} title={archivedTitle ?? 'Make them a member again'}>Re-add</RowBtn> : null;
    if (row.status === 'pending') return canRemove ? (
      <>
        <RowBtn primary onClick={() => review([row.id], 'verified', who)} disabled={busy || archived} title={archivedTitle}>Verify</RowBtn>
        <RowBtn onClick={() => review([row.id], 'rejected', who)} disabled={busy || archived} title={archivedTitle}>Reject</RowBtn>
      </>
    ) : null;
    if (canVerify && row.verification !== 'verified') return <RowBtn primary onClick={() => review([row.id], 'verified', who)} disabled={busy || archived} title={archivedTitle}>Verify</RowBtn>;
    return null;
  };
  const hasActions = canVerify || canRemove;
  // Room for Verify/Reject only when a row on this page has them; otherwise just the open arrow.
  const anyRowActions = hasActions && tc.view.some((r) => rowActions(r) != null);
  // One grid for the header and every row, so the columns line up.
  const grid = { gridTemplateColumns: [canSelect && '1.75rem', 'minmax(0,2.2fr)', '7.5rem', 'minmax(0,2.6fr)', '7.5rem', anyRowActions ? '9.5rem' : '2rem'].filter(Boolean).join(' ') };
  // List rows keep placement to one line: up to two units, then "+N" with the rest in the tooltip.
  // Edit placement (amber "Place" when unplaced). Current members only.
  const editBtn = (row: Person) => (canEditPeople && row.status === 'active' ? (
          <button type="button" data-row-action disabled={busy || archived} onClick={(e) => { e.stopPropagation(); setPlacing(row); }}
            aria-label={`Edit ${row.name}'s units`} title={archivedTitle ?? 'Edit units'}
            className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 transition disabled:opacity-50', row.units.length ? 'bg-brand-50 text-brand-700 ring-brand-200 hover:bg-brand-600 hover:text-white hover:ring-brand-600 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30' : 'bg-amber-500 text-white ring-amber-500 hover:bg-amber-600')}>
            <Pencil size={11} aria-hidden />{row.units.length ? 'Edit' : 'Place'}
          </button>
  ) : null);
  const unitLine = (row: Person, max = 2, withEdit = true) => {
    // Campus first: it's the placement that decides who can be picked.
    const units = [...row.units].sort((a, b) => Number(b.type === 'campus') - Number(a.type === 'campus'));
    // Up to three show; past that, `max` show and "+N more" opens the full list in a floating
    // panel, so the card never grows and its neighbours in the row are not stretched.
    const folds = units.length > 3;
    const shown = folds ? units.slice(0, max) : units;
    const rest = folds ? units.slice(max) : [];
    const firstUnit = shown[0];
    const openPop = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      setUnitPop((p) => (p?.row.id === row.id ? null : { row, rect }));
    };
    return (
      <span className={cn('group/units flex min-w-0 items-center gap-1', !folds && 'flex-wrap')}>
        {!firstUnit ? (!withEdit ? (
          // Cards: a placeholder so an unplaced person's card doesn't read as blank.
          <span className="flex min-w-0 items-center gap-1.5 text-[11px] italic text-slate-400 dark:text-slate-500">
            <MapPinOff size={12} className="shrink-0 text-amber-500/80" aria-hidden />
            <span className="truncate">Not in any {unitLabels.campus.toLowerCase()} or {unitLabels.department.toLowerCase()} yet</span>
          </span>
        ) : !(canEditPeople && row.status === 'active') && <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">Not placed</span>) : (
          <>
            {shown.map((u) => (
              <span key={u.id} className="inline-flex min-w-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300" title={u.name ?? undefined}>
                {u.type === 'campus' ? <Building2 size={11} className="shrink-0 text-slate-400" aria-hidden /> : <Layers size={11} className="shrink-0 text-slate-400" aria-hidden />}
                <span className="truncate">{u.name}</span>
              </span>
            ))}
            {rest.length > 0 && (
              <button type="button" data-row-action onClick={openPop} aria-expanded={unitPop?.row.id === row.id} aria-haspopup="dialog" title={`Also in: ${rest.map((u) => u.name).join(', ')}`}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-600 hover:text-white hover:ring-brand-600 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30">View all {units.length}<Maximize2 size={10} strokeWidth={2.75} aria-hidden /></button>
            )}
          </>
        )}
        {withEdit && editBtn(row)}
      </span>
    );
  };
  return (
    <div className="space-y-4">
      {unitPop && <UnitsPanel row={unitPop.row} rect={unitPop.rect} labels={unitLabels} onClose={() => setUnitPop(null)} />}
      {/* ---- hero: the actions, the four views of the roll, and how complete it is ---- */}
      <PeopleHero
        filter={filter} counts={counts} rollSize={rollStats.members} verifiedPct={rollStats.verifiedPct} unplaced={rollStats.unplaced} requests={rollStats.requests}
        onFilter={(k) => { setFilter(k); setSelected(new Set()); }}
        actions={(
          <>
            {canEditPeople && (
              <button type="button" disabled={archived} title={archivedTitle} onClick={() => setAdding(true)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 py-2 text-[13px] font-bold text-brand-800 shadow-lg shadow-black/20 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50">
                <UserPlus size={15} aria-hidden />Add person
              </button>
            )}
            {canImport && (
              <button type="button" disabled={archived} title={archivedTitle} onClick={() => navigate(`/organizations/${orgId}/students/import`)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white/10 px-3.5 py-2 text-[13px] font-semibold text-white ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50">
                <Upload size={14} aria-hidden />Bulk upload
              </button>
            )}
          </>
        )}
      />

      {people.length === 0 ? (
        <EmptyState
          icon={<Users size={24} />}
          title="Nobody here yet"
          description="Import a roll, or add people one at a time. Anyone signing up on your email domain lands here too."
          action={canEditPeople || canImport ? (
            <div className="flex flex-wrap justify-center gap-2">
              {canEditPeople && <Button disabled={archived} title={archivedTitle} onClick={() => setAdding(true)}>Add a player</Button>}
              {canImport && (
                <Button variant="outline" disabled={archived} title={archivedTitle} onClick={() => navigate(`/organizations/${orgId}/students/import`)}>Import a roll</Button>
              )}
            </div>
          ) : undefined}
        />
      ) : (
        <>
          {/* Search and the org's own nouns ("Batch" for a college, "Department" for a
              company), each offered only when the structure has that level. */}
          <div id="people-list" className="flex scroll-mt-4 flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-64"><SearchInput pill value={tc.query} onChange={tc.setQuery} placeholder="Search name, ID, email, sport..." className="w-full" /></div>
            {campuses.length > 0 && (
              <PickList className={cn(PILL_PICK, "min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-48 sm:flex-none sm:basis-auto")} ariaLabel={`Filter by ${unitLabels.campus.toLowerCase()}`} value={campusId}
                onChange={(v) => { setCampusId(v); setSelected(new Set()); }}
                options={[{ value: '', label: `All ${pluralise(unitLabels.campus).toLowerCase()}` }, ...campuses.map((u) => ({ value: u.id, label: u.name }))]} />
            )}
            {departments.length > 0 && (
              <PickList className={cn(PILL_PICK, "min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-48 sm:flex-none sm:basis-auto")} ariaLabel={`Filter by ${unitLabels.department.toLowerCase()}`} value={deptId}
                onChange={(v) => { setDeptId(v); setSelected(new Set()); }}
                options={[{ value: '', label: `All ${pluralise(unitLabels.department).toLowerCase()}` }, ...departments.map((u) => ({ value: u.id, label: u.name }))]} />
            )}
            {activeFilters > 0 && (
              <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-bold text-slate-500 ring-1 ring-slate-200 hover:text-slate-800 dark:ring-slate-700 dark:hover:text-slate-200">
                <X size={13} aria-hidden />Clear {activeFilters}
              </button>
            )}
            <div className="max-sm:hidden">
              <ViewTabs size="sm" value={view === 'list' ? 'list' : 'cards'} onChange={setView}
                options={[{ value: 'cards', label: 'Cards', icon: LayoutGrid }, { value: 'list', label: 'List', icon: List }]} />
            </div>
          </div>

          {/* Placement nudge: an unplaced member can't be picked for any intra squad. */}
          {unplacedCount > 0 && filter !== 'removed' && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 dark:border-amber-500/30 dark:bg-amber-500/10">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" aria-hidden><MapPinOff size={15} /></span>
              <p className="min-w-0 flex-1 text-sm text-amber-900 dark:text-amber-200">
                <b>{unplacedCount} {unplacedCount === 1 ? 'member is' : 'members are'} not placed</b> in a {unitLabels.campus.toLowerCase()} yet, so they can't be picked for internal squads.
              </p>
              <button type="button" onClick={() => {
                // The count covers everyone, so showing them leaves whichever tab was open.
                if (!unplacedOnly) setFilter('all');
                setPlaced(unplacedOnly ? '' : 'none'); setSelected(new Set());
              }}
                className="shrink-0 rounded-full bg-amber-500 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-amber-600">
                {unplacedOnly ? 'Show everyone' : 'Show them'}
              </button>
            </div>
          )}

          {/* No match: said BELOW the search and filters, which stay put so they can be changed. */}
          {tc.total === 0 ? (
            tc.query.trim() || activeFilters > 0 ? (
              <EmptyState icon={<Users size={24} />} title="Nobody matches" description="Try another filter, or a different search."
                action={<Button variant="outline" onClick={() => { tc.setQuery(''); clearFilters(); }}>Clear search and filters</Button>} />
            ) : (
              <EmptyState icon={<Users size={24} />} {...EMPTY_TAB[filter as keyof typeof EMPTY_TAB] ?? EMPTY_TAB.all} />
            )
          ) : (
          <>

          {/* Selection actions, in place above the list while anything is picked. */}
          {canSelect && selected.size > 0 && (
            <div>
              <div role="toolbar" aria-label="Selected people" className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-brand-200 bg-brand-50/70 p-1.5 pl-2 dark:border-brand-500/30 dark:bg-brand-500/10">
              <span className="flex items-center gap-2 pr-1">
                <span className="grid h-7 min-w-7 place-items-center rounded-full bg-brand-600 px-1.5 text-xs font-black tabular-nums text-white">{selected.size}</span>
                <span className="text-[13px] font-bold text-brand-900 dark:text-brand-100">selected</span>
              </span>
              <span className="mx-1 h-5 w-px bg-brand-200 dark:bg-brand-500/30" aria-hidden />
              {/* Both narrowings are ACTIONS, never a bare number mistakable for the selection. */}
              {!allSelected && <button type="button" className={BAR_GHOST} onClick={() => setSelected(new Set(allIds))}>Select all {tc.total}</button>}
              {!pageSelected && tc.pageCount > 1 && <button type="button" className={BAR_GHOST} onClick={selectPage}>Just this page</button>}
              {canVerify && verifiableIds.length > 0 && (
                <button type="button" className={cn(BAR_BTN, 'bg-emerald-600 text-white hover:bg-emerald-700')} disabled={busy || archived} title={archivedTitle ?? 'Vouch for people not verified yet'}
                  onClick={() => review(verifiableIds, 'verified', countLabel(verifiableIds.length))}><BadgeCheck size={14} aria-hidden />Verify {verifiableIds.length}</button>
              )}
              {canVerify && rejectableIds.length > 0 && (
                <button type="button" className={cn(BAR_BTN, 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700')} disabled={busy || archived} title={archivedTitle ?? 'Decline the selected join requests'}
                  onClick={() => review(rejectableIds, 'rejected', countLabel(rejectableIds.length))}><X size={14} aria-hidden />Reject {rejectableIds.length}</button>
              )}
              {canRemove && restorableIds.length > 0 && (
                <button type="button" className={cn(BAR_BTN, 'bg-brand-600 text-white hover:bg-brand-700')} disabled={busy || archived} title={archivedTitle ?? 'Make them members of the organisation again'}
                  onClick={() => restorePeople(restorableIds, countLabel(restorableIds.length))}><UserPlus size={14} aria-hidden />Re-add {restorableIds.length}</button>
              )}
              {canRemove && removableIds.length > 0 && (
                <button type="button" className={cn(BAR_BTN, 'bg-rose-600 text-white hover:bg-rose-700')} disabled={busy || archived} title={archivedTitle ?? 'Take existing members out of the organisation'}
                  onClick={() => removePeople(removableIds, countLabel(removableIds.length))}><UserMinus size={14} aria-hidden />Remove {removableIds.length}</button>
              )}
              <button type="button" onClick={() => setSelected(new Set())} aria-label="Clear selection" title="Clear selection"
                className="ml-auto grid h-8 w-8 place-items-center rounded-full text-slate-500 transition hover:bg-white hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"><X size={16} /></button>
              </div>
            </div>
          )}

          {canSelect && selected.size === 0 && (
            <p className="-mb-2 text-center text-[11px] font-semibold text-slate-400 sm:hidden">Long-press a card to select people</p>
          )}
          {/* ---- cards: an A-Z directory of member cards (phones always get these) ---- */}
          <div className={cn('space-y-5', view === 'list' && 'sm:hidden')}>
            {groupByLetter(tc.view).map(([letter, group]) => (
              <section key={letter} aria-label={letter}>
                <div className="mb-2.5 flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-900 text-sm font-black text-white" aria-hidden>{letter}</span>
                  <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden />
                  <span className="text-[11px] font-bold tabular-nums text-slate-400">{group.length}</span>
                </div>
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {group.map((row) => (
                    <MemberCard key={row.id} row={row} to={`/organizations/${orgId}/people/${row.user_id}`}
                      selectable={canSelect} selecting={canSelect && selected.size > 0} selected={selected.has(row.id)} onSelect={() => toggle(row.id)}
                      units={unitLine(row, 1, false)} edit={editBtn(row)} actions={rowActions(row)} />
                  ))}
                </ul>
              </section>
            ))}
          </div>

          {/* ---- list: compact rows for bulk work ---- */}
          {view === 'list' && <section className={cn(ORG_CARD, 'max-sm:hidden')} aria-label="People in this organisation">
            <div className="grid items-center gap-x-3 border-b border-slate-100 bg-slate-50/70 py-2 pl-5 pr-4 text-[10px] font-black uppercase tracking-[0.12em] text-slate-400 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-500" style={grid}>
              {canSelect && <Checkbox checked={allSelected} indeterminate={selected.size > 0} onChange={toggleAll} />}
              <span>Person</span><span>Status</span><span className="truncate">{unitLabels.campus} & {unitLabels.department}</span>
              <span>Record</span><span />
            </div>
            <ul className="divide-y divide-slate-200 dark:divide-slate-700/70 [&>li:nth-child(even)]:bg-slate-50/50 dark:[&>li:nth-child(even)]:bg-slate-800/20">
              {tc.view.map((row) => {
                const isSel = selected.has(row.id);
                const selecting = canSelect && selected.size > 0;
                const acts = rowActions(row);
                return (
                  // Selecting: the whole row toggles, like the cards; actions and checkboxes still act.
                  <li key={row.id} style={grid}
                    onClickCapture={selecting ? (e) => {
                      const el = e.target as HTMLElement;
                      if (el.closest('[data-row-action]') || el.closest('input,[role=checkbox]')) return;
                      e.preventDefault(); e.stopPropagation(); toggle(row.id);
                    } : undefined}
                    className={cn('group/row relative grid items-center gap-x-3 py-3.5 pl-5 pr-4 transition',
                      selecting && 'cursor-pointer select-none',
                      isSel ? 'bg-brand-50/70 dark:bg-brand-500/10' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/30')}>
                    <span className={cn('absolute inset-y-2 left-0 w-[3px] rounded-r-full', stripeOf(row))} aria-hidden />
                    {canSelect && <Checkbox checked={isSel} onChange={() => toggle(row.id)} />}
                    <PersonCell row={row} to={`/organizations/${orgId}/people/${row.user_id}`} />
                    <span><StatusPill row={row} /></span>
                    {unitLine(row)}
                    <span className="inline-flex w-fit items-center divide-x divide-slate-200 rounded-full bg-slate-50 text-[11px] text-slate-500 ring-1 ring-slate-200 dark:divide-slate-700 dark:bg-slate-800/60 dark:text-slate-400 dark:ring-slate-700">
                      <span className="px-2 py-0.5"><b className="tabular-nums text-slate-800 dark:text-slate-100">{row.sports}</b> sports</span>
                      <span className="px-2 py-0.5"><b className="tabular-nums text-slate-800 dark:text-slate-100">{row.events}</b> events</span>
                    </span>
                    <span data-row-action className="flex items-center justify-end gap-1.5">
                      {acts ?? (
                        <Link to={`/organizations/${orgId}/people/${row.user_id}`} aria-label={`Open ${row.name ?? 'profile'}`}
                          className="grid h-7 w-7 place-items-center rounded-full text-slate-300 transition hover:bg-brand-50 hover:text-brand-700 group-hover/row:text-slate-500 dark:hover:bg-brand-500/15">
                          <ChevronRight size={16} />
                        </Link>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>}

          <PillPagination page={tc.page} pageCount={tc.pageCount} total={tc.total} pageSize={tc.pageSize} onPage={tc.setPage} noun="person" plural="people" />
          </>
          )}
        </>
      )}

      {placing && (
        <PlacementModal
          orgId={orgId}
          person={placing}
          units={unitOptions}
          labels={unitLabels}
          onClose={() => setPlacing(null)}
          onSaved={() => { setPlacing(null); refetch(); }}
        />
      )}

      {adding && (
        <AddPlayersModal
          orgId={orgId}
          // Not judged until the entitlement snapshot has actually arrived - a
          // capability note shown while it loads accuses a plan of lacking
          // something it may well have.
          canBulk={ws.loading || ws.granted.has('bulk_player_upload')}
          // Already on this roll - the picker shouldn't offer linking them again.
          existingUserIds={new Set(people.map((p) => p.user_id))}
          onClose={() => setAdding(false)}
          onAdded={() => { refetch(); }}
        />
      )}
    </div>
  );
}

/** Each status tab's icon and tint. */
const TAB_LOOK: Record<string, { icon: typeof Users; tile: string; hover: string; active: string; label: string }> = {
  all: { icon: Users, tile: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200', hover: 'hover:bg-brand-50/50 hover:ring-brand-300 dark:hover:bg-brand-500/10 dark:hover:ring-brand-500/50', active: 'bg-brand-50 ring-brand-500 dark:bg-brand-500/15 dark:ring-brand-400', label: 'text-brand-700 dark:text-brand-200' },
  pending: { icon: Clock, tile: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300', hover: 'hover:bg-amber-50/50 hover:ring-amber-300 dark:hover:bg-amber-500/10 dark:hover:ring-amber-500/50', active: 'bg-amber-50 ring-amber-400 dark:bg-amber-500/15 dark:ring-amber-400', label: 'text-amber-700 dark:text-amber-300' },
  verified: { icon: BadgeCheck, tile: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300', hover: 'hover:bg-emerald-50/50 hover:ring-emerald-300 dark:hover:bg-emerald-500/10 dark:hover:ring-emerald-500/50', active: 'bg-emerald-50 ring-emerald-500 dark:bg-emerald-500/15 dark:ring-emerald-400', label: 'text-emerald-700 dark:text-emerald-300' },
  removed: { icon: UserMinus, tile: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400', hover: 'hover:bg-slate-50 hover:ring-slate-300 dark:hover:bg-slate-800/60 dark:hover:ring-slate-600', active: 'bg-slate-50 ring-slate-400 dark:bg-slate-800 dark:ring-slate-500', label: 'text-slate-700 dark:text-slate-200' },
};

const STATUS_PILL: Record<string, [string, string]> = {
  verified: ['Verified', 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30'],
  pending: ['Awaiting', 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'],
  rejected: ['Rejected', 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30'],
  request: ['Join request', 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30'],
  removed: ['Removed', 'bg-slate-100 text-slate-500 ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700'],
};

/** A join request shows only that - a "Verified" beside it read as nothing left to do. */
function StatusPill({ row }: { row: Person }) {
  const key = isRemoved(row) ? 'removed' : row.status === 'pending' ? 'request' : row.verification;
  const [label, cls] = STATUS_PILL[key] ?? [titleCase(row.verification), STATUS_PILL.removed[1]];
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', cls)}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden />{label}
    </span>
  );
}

function PersonCell({ row, to }: { row: Person; to: string }) {
  const initials = (row.name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-100 to-brand-200 text-xs font-black text-brand-800 dark:from-brand-500/25 dark:to-brand-500/10 dark:text-brand-100" aria-hidden>{initials}</span>
      <span className="min-w-0">
        <Link to={to} className="block truncate text-sm font-bold text-slate-900 hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-300">{row.name ?? 'Unnamed'}</Link>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          {row.sportagon_id && <span className="shrink-0 font-mono text-[10px] font-bold text-slate-400">{row.sportagon_id}</span>}
          <span className="truncate">{row.member_code ? `${row.member_code} · ` : ''}{row.email ?? row.phone ?? 'No contact'}</span>
        </span>
      </span>
    </span>
  );
}

/** A-Z sections for the card directory, in the list's own (name-sorted) order. */
function groupByLetter(rows: Person[]): Array<[string, Person[]]> {
  const out: Array<[string, Person[]]> = [];
  for (const r of rows) {
    const c = (r.name ?? '').trim().charAt(0).toUpperCase();
    const letter = /[A-Z]/.test(c) ? c : '#';
    const last = out[out.length - 1];
    if (last && last[0] === letter) last[1].push(r); else out.push([letter, [r]]);
  }
  return out;
}

/** Stripe colour says the state at a glance: org colour for members, amber for requests and unverified, grey once removed. */
const stripeOf = (row: Person) => (isRemoved(row) ? 'bg-slate-300 dark:bg-slate-600'
  : row.status === 'pending' || row.verification !== 'verified' ? 'bg-amber-400' : 'bg-brand-600');

/** A compact member badge: status stripe, avatar, name, placement and one line of record. */
function MemberCard({ row, to, selectable, selecting, selected, onSelect, units, edit, actions }: {
  row: Person; to: string; selectable: boolean; selecting: boolean; selected: boolean; onSelect: () => void; units: React.ReactNode; edit: React.ReactNode; actions: React.ReactNode;
}) {
  const initials = (row.name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  // Phones have no hover, so a long-press starts selecting; after that a tap toggles.
  const press = useRef<number | null>(null);
  const pressed = useRef(false);
  const startPress = () => {
    // A fresh touch clears any leftover long-press, so the next tap always counts.
    pressed.current = false;
    if (!selectable || selecting) return;
    press.current = window.setTimeout(() => { pressed.current = true; navigator.vibrate?.(15); onSelect(); }, 450);
  };
  const cancelPress = () => { if (press.current) window.clearTimeout(press.current); press.current = null; };
  return (
    // Selecting: the whole card is the toggle, and links inside stop navigating so a
    // stray click on a name never leaves the page mid-selection. Row actions still work.
    <li onTouchStart={startPress} onTouchEnd={cancelPress} onTouchMove={cancelPress} onTouchCancel={cancelPress}
      onContextMenu={(e) => { if (pressed.current) e.preventDefault(); }}
      // Read the refs at tap time: a handler chosen at render kept swallowing taps after a long-press.
      onClickCapture={(e) => {
        if (pressed.current) { e.preventDefault(); e.stopPropagation(); pressed.current = false; return; }
        if (!selecting) return;
        const el = e.target as HTMLElement;
        if (el.closest('[data-row-action]') || el.closest('input,[role=checkbox]')) return;
        e.preventDefault(); e.stopPropagation(); onSelect();
      }}
      className={cn(ORG_CARD, 'group relative flex flex-col transition hover:shadow-md', selecting && 'cursor-pointer select-none', selecting && !selected && 'hover:border-brand-200', selected && '!border-brand-300 !bg-brand-50/70 shadow-md shadow-brand-900/5 dark:!border-brand-500/40 dark:!bg-brand-500/10')}>
      <span className={cn('absolute inset-y-0 left-0 transition-all', selected ? 'w-1.5 bg-brand-600' : cn('w-1', stripeOf(row)))} aria-hidden />
      <div className="flex flex-1 gap-3 p-3 pl-4">
      {/* Select sits on the avatar's corner (hover, or once picked), never over the initials. */}
      <span className="relative h-10 w-10 shrink-0">
        <span className={cn('grid h-10 w-10 place-items-center rounded-xl text-xs font-black transition',
          selected ? 'bg-brand-600 text-white ring-2 ring-brand-200 ring-offset-2 ring-offset-brand-50 dark:ring-brand-500/40 dark:ring-offset-slate-900'
            : 'bg-gradient-to-br from-brand-100 to-brand-200 text-brand-800 dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white')} aria-hidden>{initials}</span>
        {selectable && (
          <span className={cn('absolute -left-2 -top-2 grid place-items-center rounded-md bg-white p-0.5 shadow-sm ring-1 ring-slate-200 transition dark:bg-slate-900 dark:ring-slate-700',
            selected || selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 max-sm:hidden')}>
            <Checkbox checked={selected} onChange={onSelect} />
          </span>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <Link to={to} className="block truncate text-sm font-bold text-slate-900 hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-300">{row.name ?? 'Unnamed'}</Link>
            <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{row.member_code ? `${row.member_code} · ` : ''}{row.email ?? row.phone ?? 'No contact'}</span>
          </span>
          <StatusPill row={row} />
        </div>
        <div className="mt-2">{units}</div>
        {actions && <div data-row-action className="mt-2.5 flex gap-2 [&>button]:flex-1">{actions}</div>}
      </div>
      </div>
      {/* Footer: pinned to the bottom so cards in a row line up whatever their content. */}
      <div className={cn('flex items-center gap-3 border-t py-2 pl-4 pr-3 text-[11px] text-slate-500 transition dark:text-slate-400',
        selected ? 'border-brand-200 bg-brand-100/60 dark:border-brand-500/30 dark:bg-brand-500/15' : 'border-slate-100 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-800/30')}>
        {row.sportagon_id && <span className="truncate font-mono font-semibold text-slate-400">{row.sportagon_id}</span>}
        <span className="ml-auto shrink-0"><b className="tabular-nums text-slate-800 dark:text-slate-100">{row.sports}</b> sports</span>
        <span className="shrink-0"><b className="tabular-nums text-slate-800 dark:text-slate-100">{row.events}</b> events</span>
        {edit}
      </div>
    </li>
  );
}

function RowBtn({ primary, children, ...rest }: { primary?: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" {...rest}
      className={cn('inline-flex items-center justify-center rounded-full px-3 py-1 text-xs font-bold transition disabled:opacity-50',
        primary ? 'bg-brand-600 text-white hover:bg-brand-700' : 'text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800')}>
      {children}
    </button>
  );
}

/** Selection bar buttons: solid pills for actions; ghost for the narrowing options. */
const BAR_BTN = 'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition disabled:opacity-50';
const BAR_GHOST = 'inline-flex h-8 items-center rounded-full px-3 text-xs font-bold text-brand-700 transition hover:bg-white dark:text-brand-200 dark:hover:bg-slate-800';

/** The People hero: org-colour band with the actions, the four views as a switch, and a summary. */
function PeopleHero({ filter, counts, rollSize, verifiedPct, unplaced, requests, onFilter, actions }: {
  filter: string; counts: Record<string, number>; rollSize: number; verifiedPct: number; unplaced: number; requests: number;
  onFilter: (k: string) => void; actions: React.ReactNode;
}) {
  return (
    <section className="relative overflow-hidden rounded-3xl bg-brand-900 text-white shadow-lg shadow-brand-900/20">
      <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
      <div className="absolute -left-16 -bottom-28 h-72 w-72 rounded-full bg-brand-500/30 blur-3xl" aria-hidden />
      <Users className="absolute -right-10 -top-6 h-40 w-40 text-white/[0.05] lg:-right-8 lg:top-1/2 lg:h-60 lg:w-60 lg:-translate-y-1/2" strokeWidth={1} aria-hidden />
      <div className="relative grid gap-3.5 p-4 sm:gap-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/20 backdrop-blur-sm sm:hidden" aria-hidden><Users size={20} /></span>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-brand-200 sm:text-[11px]">People</div>
              <h1 className="text-2xl font-black tracking-tight sm:mt-1 sm:text-3xl">Directory</h1>
              <p className="mt-0.5 text-[13px] text-brand-100/85 max-sm:line-clamp-1 sm:text-sm">Everyone who belongs to this organisation, and what they have played.</p>
            </div>
          </div>
          {/* The four views of the roll; phones get two rows of two. */}
          <div className="mt-3.5 grid grid-cols-2 gap-1.5 rounded-2xl bg-white/10 p-1 sm:mt-4 ring-1 ring-white/15 backdrop-blur-sm sm:inline-grid sm:auto-cols-max sm:grid-flow-col sm:grid-cols-none" role="tablist" aria-label="Who to show">
            {FILTERS.map((t) => {
              const on = filter === t.key;
              const Icon = TAB_LOOK[t.key].icon;
              const n = counts[t.key] ?? 0;
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => onFilter(t.key)}
                  className={cn('inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-[12px] font-bold transition sm:gap-2 sm:px-3 sm:text-[13px]',
                    on ? 'bg-white text-brand-900 shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white')}>
                  <Icon size={14} className="shrink-0" aria-hidden /><span className="min-w-0 truncate">{t.key === 'pending' ? 'Awaiting' : t.label}</span>
                  <span className={cn('shrink-0 rounded-full px-1.5 text-[11px] font-black tabular-nums',
                    on ? 'bg-brand-100 text-brand-800' : t.key === 'pending' && n > 0 ? 'bg-amber-400 text-amber-950' : 'bg-white/15 text-white')}>{n}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-3.5 flex gap-2 sm:mt-4 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center">{actions}</div>
        </div>

        {/* How complete the roll is. */}
        <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
          <OrgHeroStat icon={Users} tone="glass" value={String(rollSize)} label="Members" />
          <OrgHeroStat icon={BadgeCheck} tone="green" value={`${verifiedPct}%`} label="Verified" />
          <OrgHeroStat icon={MapPinOff} tone={unplaced > 0 ? 'amber' : 'glass'} value={String(unplaced)} label="Not placed" />
          <OrgHeroStat icon={Clock} tone={requests > 0 ? 'sky' : 'glass'} value={String(requests)} label="Join requests"
            action={requests > 0 ? (
              // Opens the Awaiting view, where each request can be approved or declined.
              <button type="button" onClick={() => { onFilter('pending'); requestAnimationFrame(() => document.getElementById('people-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }} title="Review join requests"
                className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-sky-200 hover:text-white">Review<ArrowRight size={12} aria-hidden /></button>
            ) : undefined} />
        </div>
      </div>
    </section>
  );
}

/** Loading stand-in shaped like the page: hero band, filter row and a grid of member cards. */
function PeopleSkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="space-y-4" aria-label="Loading the directory">
      <div className="relative overflow-hidden rounded-3xl bg-brand-900 p-5 sm:p-6">
        <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
        <div className="relative grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center">
          <div className="space-y-3">
            <span className="block h-3 w-16 animate-pulse rounded bg-white/15" />
            <span className="block h-8 w-44 animate-pulse rounded-lg bg-white/15" />
            <span className="block h-3 w-72 max-w-full animate-pulse rounded bg-white/10" />
            <span className="block h-11 w-full max-w-md animate-pulse rounded-2xl bg-white/10" />
            <div className="flex gap-2"><span className="h-9 w-32 animate-pulse rounded-full bg-white/20" /><span className="h-9 w-28 animate-pulse rounded-full bg-white/10" /></div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <span key={i} className="h-[74px] animate-pulse rounded-2xl bg-white/10" />)}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <span className="h-9 min-w-0 flex-1 basis-64 animate-pulse rounded-full bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />
        <span className="h-9 w-48 animate-pulse rounded-full bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className={cn(ORG_CARD, 'relative')}>
            <span className="absolute inset-y-0 left-0 w-1 bg-slate-200 dark:bg-slate-700" />
            <div className="flex gap-3 p-3 pl-4">
              <span className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
              <span className="flex-1 space-y-2"><span className={cn('block h-3.5 w-2/3', bar)} /><span className={cn('block h-2.5 w-1/2', bar)} /><span className={cn('block h-5 w-28 rounded-full', bar)} /></span>
            </div>
            <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/30"><span className={cn('block h-2.5 w-2/5', bar)} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
