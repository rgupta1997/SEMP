import { useMemo, useState } from 'react';
import { ArrowRight, Building2, ChevronRight, Layers, Loader2, X, Network, Pencil, Plus, ShieldCheck, Tags, Trash2, Trophy, UserCheck, UserCog, UserX, Users, Search } from 'lucide-react';
import { UNIT_LABEL_PRESETS, pluralise, type UnitLabels } from '@semp/shared';
import { api } from '../../lib/api';
import { Link, useParams } from 'react-router-dom';
import { useApi } from '../../lib/hooks';
import { useOrgUnits, type UnitNode } from '../../lib/units';
import { useAuth } from '../../lib/auth';
import { useWorkspace } from '../../lib/useWorkspace';
import { useOrgArchived } from '../../lib/useOrgArchived';
import { usePermissions } from '../../lib/permissions';
import { titleCase } from '../../lib/format';
import { CapabilityLock } from '../../components/CapabilityLock';
import { Button, EmptyState, Field, Input, Modal, PILL_PICK, confirmDialog, toast, cn } from '../../components/ui';
import { ChoiceCards, MODAL_FIELD, MODAL_HINT, MODAL_LABEL, ModalFooter, ModalPreview } from '../../features/organization/ModalParts';
import { PickList } from '../../components/PickList';
import { usePageTitle } from '../../lib/pageTitle';
import { ORG_CARD, ORG_HERO_GHOST, ORG_HERO_PRIMARY, ORG_ICON_TILE, ORG_PINSTRIPE, OrgHero, OrgHeroStat } from '../../features/organization/OrgParts';

// Campuses & Units - a first-class section of the organisation workspace.
//
// It was a tab inside Administration, which was the wrong home for it. Administration
// is settings: things you configure once and rarely reopen. This is a working screen -
// it answers "which campuses do we have, and who is in each" - and it is the screen an
// organiser has to get right before any internal championship can run at all, because
// a player can only be picked for the unit they belong to.
//
// Two jobs on one screen, and they are the same structure seen twice:
//
//   * the ADMINISTRATIVE tree - who belongs where, who runs it, what it is called
//   * the COMPETITIVE one     - the entrants of an intra-organisation championship
//
// The second is why this screen stopped being read-only. A campus here IS a
// competitor in an inter-campus meet, so "add a campus" and "archive a campus" are
// competition-shaping acts, and the panel has to say what they cost before they
// happen: a unit that has competed cannot be deleted, because its standings rows
// point at it and a medal table that loses a row is worse than a refused delete.
//
// Everything is written with Tailwind + theme tokens rather than the inline hex the
// other admin panels use, so it follows the light/dark switch in the header. A card
// that stays white on a dark canvas is not a style preference, it is a bug.

// The shape GET /organizations/:id/members actually returns. The Prisma relation is
// named `users` (plural), not `user` - reading `m.user.name` silently yielded
// undefined and every option in the administrator picker rendered as "Unnamed".
interface Member {
  user_id: string;
  status: string;
  users?: { id: string; name: string; email: string | null } | null;
}

const initials = (s: string) =>
  s.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '-';

// ---------------------------------------------------------------------------

/** Status choices with their dot colour and the one line that explains each. */
const UNIT_STATUS = [
  { value: 'ACTIVE', label: 'Active', dot: 'bg-emerald-500', hint: 'Takes part in championships.' },
  { value: 'SETUP', label: 'Setup', dot: 'bg-amber-500', hint: 'Still being built: usable as a role scope, never as an entrant.' },
  { value: 'ARCHIVED', label: 'Archived', dot: 'bg-slate-400', hint: 'Hidden from new championships; its history stays.' },
] as const;

function UnitModal({
  orgId, labels, unit, parentId, type, campuses, people, canAppoint, onClose, onSaved,
}: {
  orgId: string;
  labels: UnitLabels;
  /** Present when editing; absent when creating. */
  unit?: UnitNode & { parent?: UnitNode | null };
  parentId?: string | null;
  type: 'campus' | 'department';
  campuses: UnitNode[];
  people: Array<{ id: string; name: string }>;
  /**
   * May this person name who RUNS the unit?
   *
   * Separate from being able to edit the unit at all, because it is a different act:
   * authorisation reads `org_units.admin_user_id` (campus-admin.ts), so this field
   * delegates authority over the unit's squads. The person named as running a campus
   * may correct its name and may not hand it to somebody else - or take it off
   * themselves and leave it with nobody. The server enforces the same split
   * (`assertMayAppoint`).
   */
  canAppoint: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!unit;
  const noun = type === 'campus' ? labels.campus : labels.department;

  const [name, setName] = useState(unit?.name ?? '');
  const [code, setCode] = useState(unit?.code ?? '');
  const [status, setStatus] = useState(unit?.status ?? 'ACTIVE');
  const [adminId, setAdminId] = useState(unit?.admin?.id ?? '');
  const [parent, setParent] = useState(parentId ?? unit?.parent?.id ?? campuses[0]?.id ?? '');
  const [busy, setBusy] = useState(false);

  const canSave = name.trim().length > 0 && (type === 'campus' || !!parent);

  const save = async () => {
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        code: code.trim() || null,
        status,
        // Omitted entirely, not sent as the unchanged value: the server checks for
        // the PRESENCE of the key, because `admin_user_id: null` is a removal and is
        // the same delegation decision seen from the other side.
        ...(canAppoint ? { admin_user_id: adminId || null } : {}),
        ...(type === 'department' ? { parent_id: parent } : {}),
      };
      if (editing) await api('PATCH', `/organizations/${orgId}/units/${unit!.id}`, body);
      else await api('POST', `/organizations/${orgId}/units`, { ...body, type });
      toast.success(editing ? `${name.trim()} updated` : `${noun} added`);
      onSaved();
      onClose();
    } catch (e: any) {
      // The server refuses for real reasons - archiving a campus mid-championship,
      // a second campus without the capability - and each carries a sentence worth
      // showing verbatim rather than replacing with "Could not save".
      toast.error(e?.message ?? `Could not save that ${noun.toLowerCase()}`);
    } finally { setBusy(false); }
  };

  // The code or initials once typed; until then the unit's own icon rather than a question mark.
  const typed = (code.trim() || name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('')).slice(0, 4).toUpperCase();
  const crest = typed || (type === 'campus' ? <Building2 size={20} aria-hidden /> : <Layers size={18} aria-hidden />);
  const st = UNIT_STATUS.find((x) => x.value === status) ?? UNIT_STATUS[0];
  return (
    <Modal
      title={editing ? `Edit ${noun.toLowerCase()}` : `Add a ${noun.toLowerCase()}`}
      onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onConfirm={save} disabled={!canSave} busy={busy} confirmLabel={editing ? 'Save changes' : `Add ${noun.toLowerCase()}`} />}
    >
      {/* Live preview: how it reads on tiles and tables as you type. */}
      <ModalPreview badge={crest} title={name.trim() || `New ${noun.toLowerCase()}`}
        sub={<span className="inline-flex items-center gap-1.5"><span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} aria-hidden /><b>{st.label}</b>{type === 'department' && parent ? ` · ${campuses.find((c) => c.id === parent)?.name ?? ''}` : ''}</span>} />

      <div className="grid gap-3.5">
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2.5">
          <label className="block min-w-0">
            <span className={MODAL_LABEL}>Name</span>
            <Input className={MODAL_FIELD} value={name} onChange={(e) => setName(e.target.value)} placeholder={type === 'campus' ? 'Bangalore' : 'Engineering'} autoFocus />
          </label>
          <label className="block" title="Shown on tiles and standings tables where the full name will not fit">
            <span className={MODAL_LABEL}>Short code</span>
            <Input className={cn(MODAL_FIELD, 'font-mono uppercase')} value={code} onChange={(e) => setCode(e.target.value)} placeholder={type === 'campus' ? 'BLR' : 'ENG'} maxLength={24} />
          </label>
        </div>

        {type === 'department' && (
          <div>
            <span className={MODAL_LABEL}>{labels.campus}</span>
            <PickList className={cn(PILL_PICK, 'w-full !h-10')} value={parent} onChange={setParent} ariaLabel={labels.campus}
              options={campuses.map((c) => ({ value: c.id, label: c.name }))} />
          </div>
        )}

        <div>
          <span className={MODAL_LABEL}>Status</span>
          <ChoiceCards label="Status" value={status as (typeof UNIT_STATUS)[number]['value']} onChange={setStatus} options={UNIT_STATUS} />
        </div>

        <div>
          <span className={MODAL_LABEL}>Administrator</span>
          {canAppoint ? (
            <>
              <PickList className={cn(PILL_PICK, 'w-full !h-10')} value={adminId} onChange={setAdminId} ariaLabel="Administrator" searchPlaceholder="Search members"
                options={[{ value: '', label: 'Nobody assigned' }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />
              <p className={MODAL_HINT}>Optional. They must already be a member here.</p>
            </>
          ) : (
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[12.5px] text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">
              {unit?.admin ? `Run by ${unit.admin.name}.` : 'Nobody assigned.'}{' '}
              Changing who runs a {noun.toLowerCase()} is an owner or administrator decision.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

function LabelsModal({ orgId, labels, onClose, onSaved }: {
  orgId: string; labels: UnitLabels; onClose: () => void; onSaved: () => void;
}) {
  const [draft, setDraft] = useState<UnitLabels>(labels);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api('PATCH', `/organizations/${orgId}/unit-labels`, draft);
      toast.success('Renamed');
      onSaved();
      onClose();
    } catch (e: any) { toast.error(e?.message ?? 'Could not rename those'); }
    finally { setBusy(false); }
  };

  const presetKey = UNIT_LABEL_PRESETS.find((p) => draft.campus === p.labels.campus && draft.department === p.labels.department)?.key ?? '';
  const top = draft.campus.trim() || 'Top level';
  const below = draft.department.trim() || 'Level beneath';

  return (
    <Modal
      title="Name your levels"
      onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onConfirm={save} busy={busy} disabled={!draft.campus.trim() || !draft.department.trim()} confirmLabel="Save names" />}
    >
      {/* Live preview of the two levels. Names only: the structure never changes, so this
          is not read as a way to add a third level. */}
      <div className="mb-4 rounded-2xl bg-gradient-to-br from-brand-50 to-white p-3 ring-1 ring-brand-100 dark:from-brand-500/10 dark:to-slate-900 dark:ring-brand-500/20">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-900 text-white" aria-hidden><Building2 size={16} /></span>
          <span className="text-sm font-black text-slate-900 dark:text-slate-100">{top}</span>
          <span className="ml-auto text-[10px] font-black uppercase tracking-wide text-slate-400">Level 1</span>
        </div>
        <div className="ml-[1.1rem] mt-1 flex items-center gap-2.5 border-l-2 border-brand-200 py-1 pl-4 dark:border-brand-500/30">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white text-brand-700 ring-1 ring-brand-200 dark:bg-slate-900 dark:text-brand-200 dark:ring-brand-500/30" aria-hidden><Layers size={13} /></span>
          <span className="text-[13px] font-bold text-slate-700 dark:text-slate-200">{below}</span>
          <span className="ml-auto text-[10px] font-black uppercase tracking-wide text-slate-400">Level 2</span>
        </div>
        <p className="mt-2 text-[11.5px] text-slate-500 dark:text-slate-400">Names only - who belongs where and every result stay as they are.</p>
      </div>

      <div className="grid gap-3.5">
        <div>
          <span className={MODAL_LABEL}>Default choices</span>
          <ChoiceCards label="Default choices" columns={2} value={presetKey} onChange={(k) => { const p = UNIT_LABEL_PRESETS.find((x) => x.key === k); if (p) setDraft(p.labels); }}
            options={UNIT_LABEL_PRESETS.map((p) => ({ value: p.key, label: `${p.labels.campus} / ${p.labels.department}` }))} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Singular: it is also read as "Add team" and "one team", not only as a heading. */}
          <label className="block">
            <span className={MODAL_LABEL}>Top level</span>
            <Input className={MODAL_FIELD} value={draft.campus} onChange={(e) => setDraft((d) => ({ ...d, campus: e.target.value }))} maxLength={24} />
            <p className={MODAL_HINT}>Name one of them, e.g. <b>{draft.campus.trim() || 'Campus'}</b> (not {draft.campus.trim() ? pluralise(draft.campus.trim()) : 'Campuses'})</p>
          </label>
          <label className="block">
            <span className={MODAL_LABEL}>Level beneath it</span>
            <Input className={MODAL_FIELD} value={draft.department} onChange={(e) => setDraft((d) => ({ ...d, department: e.target.value }))} maxLength={24} />
            <p className={MODAL_HINT}>Name one of them, e.g. <b>{draft.department.trim() || 'Team'}</b> (not {draft.department.trim() ? pluralise(draft.department.trim()) : 'Teams'})</p>
          </label>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

/** One row of GET /organizations/:id/people. */
interface Person {
  id: string;
  user_id: string;
  name: string | null;
  email: string | null;
  member_code: string | null;
  units: Array<{ id: string; name: string | null; type: string | null }>;
  verification: string;
  /** active | pending (join request) | past (removed). */
  status: string;
}

/**
 * The people in one unit. EXACT membership, not roll-up: placement is explicit per
 * unit, so somebody in Sales alone is not listed under the campus above it.
 */
function peopleIn(all: Person[], unit: UnitNode): Person[] {
  return all.filter((p) => p.units.some((u) => u.id === unit.id));
}

const PILL_PRIMARY = 'inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-[13px] font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_GHOST = 'inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-bold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-800';

const STATUS_LOOK: Record<string, { label: string; cls: string; dot: string }> = {
  ACTIVE: { label: 'Active', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30', dot: 'bg-emerald-500' },
  SETUP: { label: 'Setup', cls: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30', dot: 'bg-amber-500' },
  ARCHIVED: { label: 'Archived', cls: 'bg-slate-100 text-slate-500 ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700', dot: 'bg-slate-400' },
};
const lookOf = (status: string) => STATUS_LOOK[status] ?? { label: titleCase(status), cls: STATUS_LOOK.ARCHIVED.cls, dot: STATUS_LOOK.ARCHIVED.dot };

function StatusTag({ status }: { status: string }) {
  const l = lookOf(status);
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', l.cls)}><span className={cn('h-1.5 w-1.5 rounded-full', l.dot)} aria-hidden />{l.label}</span>;
}

export function CampusesPage() {
  const { orgId = '' } = useParams();
  const ws = useWorkspace();
  // Shaping the institution is `org.structure.manage`; the server splits the routes the
  // same way. Hidden, not disabled: a permission you were never given is stated, not teased.
  const perms = usePermissions();
  const canShape = perms.hasOrgPermission('org.structure.manage', orgId);
  // The person NAMED as running a unit may correct that unit's own row (name, code,
  // status) and nothing else - the server allows it (`unitEditor`).
  const myId = useAuth().ctx?.user?.id ?? null;
  const runsUnit = (n: UnitNode) => !!myId && n.admin?.id === myId;
  const canEditUnit = (n: UnitNode) => canShape || runsUnit(n);
  const { units, labels, campuses, isLoading, refetch } = useOrgUnits(orgId);
  const members = useApi<Member[]>(`/organizations/${orgId}/members`);
  const peopleQ = useApi<Person[]>(orgId ? `/organizations/${orgId}/people` : null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Campuses start open; this holds the ones somebody folded.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  usePageTitle(`${pluralise(labels.campus)} & ${pluralise(labels.department)}`);

  const allUnits = useMemo(() => units.flatMap((c) => [c, ...(c.children ?? [])]), [units]);
  const selected = allUnits.find((u) => u.id === (selectedId ?? units[0]?.id)) ?? null;
  const parentOf = (u: UnitNode) => units.find((c) => (c.children ?? []).some((d) => d.id === u.id)) ?? null;

  // Current members only: removed people lost their placements on purpose.
  const roll = (peopleQ.data ?? []).filter((p) => p.status !== 'past');
  const active = roll.filter((p) => p.status === 'active');
  // Surfaced here rather than discovered at squad selection: an unplaced person is
  // refused from every internal team, and that refusal happens far from this screen.
  const unplaced = active.filter((p) => p.units.length === 0).length;
  const placed = active.length - unplaced;

  const [editing, setEditing] = useState<null | {
    unit?: UnitNode & { parent?: UnitNode | null }; parentId?: string | null; type: 'campus' | 'department';
  }>(null);
  const [renaming, setRenaming] = useState(false);
  // The impact lookup can take a moment; the button shows it's working meanwhile.
  const [deleting, setDeleting] = useState<string | null>(null);

  // Active members only: the server refuses to name a pending or removed member as an
  // administrator. The email tells two people with the same name apart.
  const people = useMemo(() => (members.data ?? [])
    .filter((m) => m.status === 'active' && !!m.users?.id)
    .map((m) => ({ id: m.users!.id, name: m.users!.email ? `${m.users!.name} · ${m.users!.email}` : m.users!.name }))
    .sort((a, b) => a.name.localeCompare(b.name)), [members.data]);

  // A second campus needs the capability. Locked rather than hidden, so the feature
  // is discoverable.
  const canAddCampus = campuses.length === 0 || ws.granted.has('multi_campus');
  // Archived: the structure stays readable, nothing in it changes.
  const { archived: frozen, title: frozenTitle } = useOrgArchived(orgId);

  const fold = (id: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const remove = async (node: UnitNode) => {
    if (deleting) return;
    setDeleting(node.id);
    try { await removeInner(node); } finally { setDeleting(null); }
  };
  const removeInner = async (node: UnitNode) => {
    // The impact is asked for BEFORE the question, so the dialog can say "this affects
    // 118 people" rather than "are you sure?".
    let impact: { members: number; entries: number; departments: Array<unknown> } | null = null;
    try {
      impact = await api('GET', `/organizations/${orgId}/units/${node.id}/impact`);
    } catch { /* fall through to the generic warning */ }

    const noun = node.type === 'campus' ? labels.campus.toLowerCase() : labels.department.toLowerCase();
    if (impact && impact.entries > 0) {
      // Refused by the server too - this just says so without a round trip.
      await confirmDialog({
        title: `${node.name} has competed`,
        message: `It has been entered into ${impact.entries} championship${impact.entries === 1 ? '' : 's'}, and its results point at it. Archive it instead - archiving keeps every result and simply stops it being offered as an entrant.`,
        confirmLabel: 'I understand',
      });
      return;
    }
    const lines = [
      impact?.members ? `${impact.members} ${impact.members === 1 ? 'person loses their placement' : 'people lose their placement'} (they stay members).` : null,
      impact?.departments?.length ? `${impact.departments.length} ${(impact.departments.length === 1 ? labels.department : pluralise(labels.department)).toLowerCase()} beneath it go with it.` : null,
    ].filter(Boolean).join(' ');
    const ok = await confirmDialog({ title: `Delete ${node.name}?`, message: lines || `This ${noun} will be removed.`, confirmLabel: `Delete ${noun}`, tone: 'danger' });
    if (!ok) return;
    try {
      await api('DELETE', `/organizations/${orgId}/units/${node.id}`);
      toast.success(`${node.name} removed`);
      if (selectedId === node.id) setSelectedId(null);
      refetch();
    } catch (e: any) { toast.error(e?.message ?? 'Could not remove that'); }
  };

  if (isLoading) return <CampusesSkeleton />;

  const campusWord = labels.campus.toLowerCase();
  const unitWord = labels.department.toLowerCase();
  const unitCount = allUnits.length - units.length;

  return (
    <div className="space-y-5 pb-12">
      {/* ---- hero: what this is, the actions, and how complete it is ---- */}
      <OrgHero icon={Network} eyebrow="Structure" title={`${pluralise(labels.campus)} & ${pluralise(labels.department)}`}
        subtitle="Who belongs where - and who competes for whom in championships run inside this organisation."
        stats={(
          <>
            <OrgHeroStat icon={Building2} tone="glass" value={units.length} label={units.length === 1 ? labels.campus : pluralise(labels.campus)} />
            <OrgHeroStat icon={Layers} tone="sky" value={unitCount} label={unitCount === 1 ? labels.department : pluralise(labels.department)} />
            <OrgHeroStat icon={UserCheck} tone="green" value={peopleQ.isLoading ? null : placed} label="People placed" />
            <OrgHeroStat icon={UserX} tone={!peopleQ.isLoading && unplaced > 0 ? 'amber' : 'glass'} value={peopleQ.isLoading ? null : unplaced} label="Not placed"
              action={!peopleQ.isLoading && unplaced > 0 ? <Link to={`/organizations/${orgId}/students?placed=none`} className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-amber-200 hover:text-white">Assign<ArrowRight size={12} aria-hidden /></Link> : undefined} />
          </>
        )}>
        {canShape && (
          <div className="mt-4 flex gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center">
            <button type="button" className={ORG_HERO_PRIMARY} disabled={!canAddCampus || frozen}
              title={frozenTitle ?? (canAddCampus ? undefined : 'Running more than one campus is a plan capability')}
              onClick={() => setEditing({ type: 'campus' })}><Plus size={15} strokeWidth={2.75} aria-hidden />Add {campusWord}</button>
            <button type="button" className={ORG_HERO_GHOST} disabled={frozen} title={frozenTitle} onClick={() => setRenaming(true)}><Tags size={14} aria-hidden />Rename levels</button>
          </div>
        )}
        {/* Says who can, so it reads as a boundary rather than a missing feature. */}
        {!canShape && (
          <p className="mt-3 text-xs text-brand-100/80">
            You can see the structure and who is in it{allUnits.some(runsUnit) ? ', and edit the details of what you run' : ''}. Adding, renaming or removing a {campusWord} is an owner or administrator decision.
          </p>
        )}
      </OrgHero>
      {canShape && !canAddCampus && <CapabilityLock capability="multi_campus" title={`More than one ${campusWord}`} />}

      {units.length === 0 ? (
        <section className={ORG_CARD}>
          <EmptyState
            icon={<Building2 size={24} />}
            title={`No ${campusWord} yet`}
            description="Add one and it becomes available as a role scope, a placement for your people, and an entrant in championships run inside this organisation."
            action={canShape ? <Button disabled={frozen} title={frozenTitle} onClick={() => setEditing({ type: 'campus' })}><Plus size={14} /> Add {campusWord}</Button> : undefined}
          />
        </section>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
          {/* ---- the tree ---- */}
          <aside className={cn(ORG_CARD, 'max-lg:hidden lg:sticky lg:top-4')} aria-label="Structure">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Structure</span>
              <span className="text-[11px] font-semibold text-slate-400">{allUnits.length} total</span>
            </div>
            <ul className="max-h-[70vh] space-y-1 overflow-y-auto p-2">
              {units.map((c) => {
                const open = !collapsed.has(c.id);
                const kids = c.children ?? [];
                return (
                  <li key={c.id}>
                    <div className={cn('group relative flex cursor-pointer items-center gap-2 rounded-xl py-1.5 pl-2 pr-2 transition',
                      selected?.id === c.id ? 'bg-brand-100/70 ring-1 ring-brand-200 dark:bg-brand-500/20 dark:ring-brand-500/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50')}>
                      {selected?.id === c.id && <span className="absolute inset-y-1.5 left-0 w-1 rounded-full bg-brand-600" aria-hidden />}
                      {/* The whole row is one control: it selects the campus and opens or closes its list. */}
                      <button type="button" onClick={() => { setSelectedId(c.id); if (kids.length) fold(c.id); }}
                        aria-expanded={kids.length ? open : undefined} aria-label={kids.length ? `${c.name}, ${open ? 'collapse' : 'expand'}` : c.name}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left">
                        <ChevronRight size={14} className={cn('shrink-0 text-slate-400 transition-transform', open && 'rotate-90', !kids.length && 'invisible')} aria-hidden />
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-900 text-[10px] font-black text-white" aria-hidden>{(c.code ?? initials(c.name)).slice(0, 4)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-slate-800 dark:text-slate-100">{c.name}</span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">{c.member_count} people · {kids.length} {kids.length === 1 ? unitWord : pluralise(labels.department).toLowerCase()}</span>
                        </span>
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', lookOf(c.status).dot)} title={lookOf(c.status).label} aria-hidden />
                      </button>
                    </div>
                    {open && kids.length > 0 && (
                      <ul className="ml-[22px] mt-0.5 space-y-0.5 border-l-2 border-slate-100 pl-2 dark:border-slate-800">
                        {kids.map((d) => (
                          <li key={d.id}>
                            <button type="button" onClick={() => setSelectedId(d.id)}
                              className={cn('relative flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition',
                                selected?.id === d.id ? 'bg-brand-200/60 font-bold text-brand-900 dark:bg-brand-500/25 dark:text-brand-50' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/50')}>
                              <span className="absolute -left-2 top-1/2 h-0.5 w-2 bg-slate-100 dark:bg-slate-800" aria-hidden />
                              {selected?.id === d.id && <span className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-brand-600" aria-hidden />}
                              <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', lookOf(d.status).dot)} aria-hidden />
                              <span className="min-w-0 flex-1 truncate text-[13px]">{d.name}</span>
                              <span className={cn('shrink-0 text-[11px] font-bold tabular-nums', selected?.id === d.id ? 'text-brand-700 dark:text-brand-200' : 'text-slate-400')}>{d.member_count}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* ---- the selected unit ---- */}
          {selected && (
            <div className="min-w-0 space-y-3">
            {/* Below lg the tree is too long to sit above the detail, so campuses become a
                swipeable rail right on top of it; a campus's units are cards inside the panel. */}
            <nav className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] lg:hidden" aria-label={pluralise(labels.campus)}>
              {units.map((c) => {
                const on = (selected.type === 'campus' ? selected.id : parentOf(selected)?.id) === c.id;
                const kids = (c.children ?? []).length;
                return (
                  <button key={c.id} type="button" onClick={() => setSelectedId(c.id)} aria-pressed={on}
                    className={cn('flex shrink-0 items-center gap-2 rounded-2xl py-1.5 pl-1.5 pr-3.5 text-left ring-1 transition',
                      on ? 'bg-brand-900 text-white shadow-md ring-brand-900' : 'bg-white text-slate-800 ring-slate-200 dark:bg-slate-900 dark:text-slate-100 dark:ring-slate-700')}>
                    <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[10px] font-black', on ? 'bg-white/15 text-white' : 'bg-brand-900 text-white')} aria-hidden>{(c.code ?? initials(c.name)).slice(0, 4)}</span>
                    <span className="min-w-0">
                      <span className="block max-w-[9rem] truncate text-[13px] font-bold">{c.name}</span>
                      <span className={cn('block text-[10px] font-semibold', on ? 'text-white/70' : 'text-slate-500 dark:text-slate-400')}>{c.member_count} people · {kids} {kids === 1 ? unitWord : pluralise(labels.department).toLowerCase()}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
            {/* A team is open: show where it sits, with one tap back to the whole campus. */}
            {selected.type !== 'campus' && parentOf(selected) && (
              <div className="flex items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-3 pr-1 text-xs ring-1 ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/30 lg:hidden">
                <button type="button" onClick={() => setSelectedId(parentOf(selected)!.id)} className="min-w-0 truncate font-semibold text-brand-700 hover:underline dark:text-brand-200">{parentOf(selected)!.name}</button>
                <ChevronRight size={12} className="shrink-0 text-brand-400" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-bold text-slate-900 dark:text-slate-100">{selected.name}</span>
                <button type="button" onClick={() => setSelectedId(parentOf(selected)!.id)} aria-label={`Back to ${parentOf(selected)!.name}`} title={`Back to ${parentOf(selected)!.name}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 active:scale-95 dark:bg-brand-500 dark:hover:bg-brand-400">
                  <X size={12} strokeWidth={2.75} aria-hidden />Clear
                </button>
              </div>
            )}
            <UnitDetail
              unit={selected} parent={parentOf(selected)} labels={labels} orgId={orgId}
              people={peopleIn(roll, selected)} peopleLoading={peopleQ.isLoading}
              canEdit={canEditUnit(selected)} canShape={canShape} frozen={frozen} frozenTitle={frozenTitle}
              onSelect={setSelectedId}
              onEdit={() => { const p = parentOf(selected); setEditing({ unit: p ? { ...selected, parent: p } : selected, type: selected.type === 'campus' ? 'campus' : 'department' }); }}
              onDelete={() => remove(selected)} deleting={deleting === selected.id}
              onAddUnit={() => setEditing({ type: 'department', parentId: selected.id })}
            />
            </div>
          )}
        </div>
      )}

      {/* What this structure is FOR, stated once - without it the screen reads as filing. */}
      <section className="grid gap-3 sm:grid-cols-3">
        <Purpose icon={Users} title="Placing people">A player belongs to a {unitWord}, and that is what makes them eligible for its team.</Purpose>
        <Purpose icon={Trophy} title="Internal championships">{labels.campus} against {campusWord}, or {unitWord} against {unitWord}, inside your organisation.</Purpose>
        <Purpose icon={ShieldCheck} title="Scoping roles">"Sports Admin" granted here reaches this {campusWord} and nothing else.</Purpose>
      </section>

      {editing && (
        <UnitModal
          orgId={orgId} labels={labels} unit={editing.unit} parentId={editing.parentId} type={editing.type}
          campuses={campuses} people={people} canAppoint={canShape}
          onClose={() => setEditing(null)} onSaved={refetch}
        />
      )}
      {renaming && <LabelsModal orgId={orgId} labels={labels} onClose={() => setRenaming(false)} onSaved={refetch} />}
    </div>
  );
}

/** The detail panel: hero band, figures, the units beneath a campus, and its people. */
/** Unit cards shown under a campus before "Show all", and when the finder appears. */
const UNIT_CAP = 8;
const UNIT_SEARCH_FROM = 12;

function UnitDetail({ unit, parent, labels, orgId, people, peopleLoading, canEdit, canShape, frozen, frozenTitle, onSelect, onEdit, onDelete, onAddUnit, deleting }: {
  unit: UnitNode; parent: UnitNode | null; labels: UnitLabels; orgId: string; people: Person[]; peopleLoading: boolean;
  canEdit: boolean; canShape: boolean; frozen: boolean; frozenTitle?: string;
  onSelect: (id: string) => void; onEdit: () => void; onDelete: () => void; onAddUnit: () => void; deleting: boolean;
}) {
  const isCampus = unit.type === 'campus';
  const noun = isCampus ? labels.campus : labels.department;
  const kids = unit.children ?? [];
  const [q, setQ] = useState('');
  // Units beneath a campus: capped so a big structure doesn't push the people list off screen.
  const [unitQ, setUnitQ] = useState('');
  const [allUnits, setAllUnits] = useState(false);
  const kidsMatched = unitQ.trim() ? kids.filter((d) => d.name.toLowerCase().includes(unitQ.trim().toLowerCase())) : kids;
  const kidsShown = allUnits || unitQ.trim() ? kidsMatched : kidsMatched.slice(0, UNIT_CAP);
  const shown = q.trim() ? people.filter((p) => `${p.name ?? ''} ${p.email ?? ''} ${p.member_code ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())) : people;
  // People filter on the directory: campus or batch, matching how that page reads the URL.
  const manageTo = `/organizations/${orgId}/students?${isCampus ? 'campus' : 'batch'}=${unit.id}`;

  return (
    <section className={cn(ORG_CARD, 'min-w-0')}>
      {/* Hero band in the org's colour. */}
      <div className="relative overflow-hidden bg-brand-900 p-5 text-white">
        <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
        <div className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-brand-400/25 blur-3xl" aria-hidden />
        <div className="relative flex flex-wrap items-center gap-4">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/10 text-sm font-black ring-1 ring-white/25 backdrop-blur-sm" aria-hidden>{(unit.code ?? initials(unit.name)).slice(0, 5)}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-brand-200">
              <span>{noun}</span>
              {parent && <button type="button" onClick={() => onSelect(parent.id)} className="inline-flex items-center gap-1 normal-case tracking-normal text-brand-100/90 hover:text-white"><Building2 size={11} aria-hidden />in {parent.name}</button>}
            </div>
            <h2 className="mt-0.5 truncate text-xl font-black tracking-tight sm:text-2xl">{unit.name}</h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-brand-100/85">
              <StatusTag status={unit.status} />
              <span className="inline-flex items-center gap-1"><UserCog size={12} aria-hidden />{unit.admin ? `Run by ${unit.admin.name}` : 'No administrator'}</span>
            </div>
          </div>
          {canEdit && (
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" disabled={frozen} title={frozenTitle} onClick={onEdit}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-brand-800 shadow-sm transition hover:bg-brand-50 disabled:opacity-50"><Pencil size={13} aria-hidden />Edit</button>
              {/* Deleting is never the unit administrator's - removing what you run is not correcting its name. */}
              {canShape && (
                <button type="button" disabled={frozen || deleting} aria-busy={deleting} title={frozenTitle ?? (deleting ? 'Checking what this affects...' : `Delete ${unit.name}`)} onClick={onDelete} aria-label={`Delete ${unit.name}`}
                  className="grid h-8 w-8 place-items-center rounded-full bg-white/10 text-white/80 ring-1 ring-white/20 transition hover:bg-rose-500 hover:text-white hover:ring-rose-500 disabled:opacity-70">{deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}</button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-5 p-4 sm:p-5">
        <div className={cn('grid gap-2', isCampus ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
          <Figure value={unit.member_count} label="People" />
          <Figure value={unit.team_count} label={unit.team_count === 1 ? 'Sports team' : 'Sports teams'} />
          <Figure value={unit.event_count} label="Events" />
          {isCampus && <Figure value={kids.length} label={kids.length === 1 ? labels.department : pluralise(labels.department)} />}
        </div>

        {isCampus && (
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h3 className="flex-1 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">{pluralise(labels.department)} in {unit.name} · {kids.length}</h3>
              {/* Big structures (40 batches) get a finder instead of a wall of cards. */}
              {kids.length > UNIT_SEARCH_FROM && (
                <input value={unitQ} onChange={(e) => setUnitQ(e.target.value)} placeholder={`Find a ${labels.department.toLowerCase()}`}
                  className="h-8 w-44 rounded-full border border-slate-200 bg-white px-3 text-xs placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-[3px] focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900" />
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
              {kidsShown.map((d) => (
                <button key={d.id} type="button" onClick={() => onSelect(d.id)}
                  className="group flex min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left ring-1 ring-slate-200 sm:gap-3 sm:px-3 transition hover:bg-brand-50/50 hover:ring-brand-300 dark:ring-slate-700 dark:hover:bg-brand-500/10">
                  <span className={cn('h-8 w-1 shrink-0 rounded-full', lookOf(d.status).dot)} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-slate-800 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">{d.name}</span>
                    <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{d.member_count} people<span className="max-sm:hidden"> · {d.team_count} {d.team_count === 1 ? 'sports team' : 'sports teams'}</span></span>
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600 max-sm:hidden" aria-hidden />
                </button>
              ))}
              {canShape && (
                <button type="button" disabled={frozen} title={frozenTitle} onClick={onAddUnit}
                  className="flex items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-200 px-3 py-2.5 text-[13px] font-bold text-slate-500 transition hover:border-brand-300 hover:bg-brand-50/40 hover:text-brand-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-400">
                  <Plus size={14} aria-hidden />Add {labels.department.toLowerCase()}
                </button>
              )}
              {kids.length === 0 && !canShape && <p className="text-sm text-slate-500">No {pluralise(labels.department).toLowerCase()} yet.</p>}
              {unitQ.trim() && kidsMatched.length === 0 && <p className="text-sm text-slate-500">No {labels.department.toLowerCase()} matches.</p>}
            </div>
            {kidsMatched.length > UNIT_CAP && (
              <button type="button" onClick={() => setAllUnits((v) => !v)}
                className="mt-2 inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold text-brand-700 ring-1 ring-slate-200 transition hover:bg-brand-50 hover:ring-brand-200 dark:text-brand-300 dark:ring-slate-700 dark:hover:bg-brand-500/10">
                {allUnits ? 'Show fewer' : `Show all ${kidsMatched.length}`}
                <ChevronRight size={13} className={cn('transition-transform', allUnits ? '-rotate-90' : 'rotate-90')} aria-hidden />
              </button>
            )}
          </div>
        )}

        {/* The half the structure exists for: a unit with nobody in it cannot field a team. */}
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 max-sm:basis-full">People in {unit.name} · {people.length}</h3>
            {people.length > 6 && (
              <label className="relative w-44 max-sm:min-w-0 max-sm:flex-1">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone" aria-label="Find someone"
                  className="h-8 w-full rounded-full border border-slate-300 bg-white pl-8 pr-3 text-xs shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-[3px] focus:ring-brand-500/20 dark:border-slate-600 dark:bg-slate-900" />
              </label>
            )}
            <Link to={manageTo} className="inline-flex items-center gap-0.5 text-xs font-bold text-brand-700 hover:text-brand-900 dark:text-brand-300">Manage in People<ChevronRight size={14} aria-hidden /></Link>
          </div>
          {peopleLoading ? (
            <div className="space-y-2" aria-label="Loading people">{[0, 1, 2, 3].map((i) => <div key={i} className="flex items-center gap-3 rounded-xl p-2"><span className="h-9 w-9 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" /><span className="flex-1 space-y-1.5"><span className="block h-3 w-40 animate-pulse rounded bg-slate-100 dark:bg-slate-800" /><span className="block h-2.5 w-56 max-w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800" /></span></div>)}</div>
          ) : people.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl bg-amber-50/70 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/30">
              <UserX size={18} className="shrink-0" aria-hidden />
              <span>Nobody in {unit.name} yet. A player can only be picked for the {noun.toLowerCase()} they belong to, so an empty one cannot field a team.</span>
            </div>
          ) : (
            <ul className="grid max-h-[24rem] gap-1.5 overflow-y-auto sm:grid-cols-2">
              {shown.map((p) => (
                <li key={p.id}>
                  <Link to={`/organizations/${orgId}/people/${p.user_id}`} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-slate-100 transition hover:bg-slate-50 hover:ring-slate-200 dark:ring-slate-800 dark:hover:bg-slate-800/50">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-100 to-brand-200 text-[11px] font-black text-brand-800 dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white" aria-hidden>{initials(p.name ?? '?')}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100">{p.name ?? 'Unnamed'}</span>
                      <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{p.member_code ? `${p.member_code} · ` : ''}{p.email ?? 'No email'}</span>
                    </span>
                    {(p.status === 'pending' || p.verification !== 'verified') && (
                      <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 ring-1 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">{p.status === 'pending' ? 'Request' : titleCase(p.verification)}</span>
                    )}
                  </Link>
                </li>
              ))}
              {shown.length === 0 && <li className="text-sm text-slate-500">Nobody matches.</li>}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function Figure({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/50">
      <div className="text-2xl font-black leading-none tabular-nums text-slate-900 dark:text-slate-100">{value}</div>
      <div className="mt-1 truncate text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</div>
    </div>
  );
}

function Purpose({ icon: Icon, title, children }: { icon: typeof Users; title: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><Icon size={16} /></span>
      <div className="min-w-0">
        <div className="text-sm font-black text-slate-900 dark:text-slate-100">{title}</div>
        <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{children}</p>
      </div>
    </div>
  );
}

/** Loading stand-in shaped like the page: hero band, the structure tree, and the selected unit. */
function CampusesSkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="space-y-4 pb-16" aria-label="Loading the structure">
      <div className="relative overflow-hidden rounded-3xl bg-brand-900 p-5 sm:p-6">
        <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
        <div className="relative grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center">
          <div className="space-y-3">
            <span className="block h-3 w-20 animate-pulse rounded bg-white/15" />
            <span className="block h-8 w-64 max-w-full animate-pulse rounded-lg bg-white/15" />
            <span className="block h-3 w-96 max-w-full animate-pulse rounded bg-white/10" />
            <div className="flex gap-2 pt-1"><span className="h-9 w-32 animate-pulse rounded-full bg-white/20" /><span className="h-9 w-36 animate-pulse rounded-full bg-white/10" /></div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <span key={i} className="h-[86px] animate-pulse rounded-2xl bg-white/10" />)}</div>
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className={cn(ORG_CARD, 'max-lg:hidden')}>
          <div className="flex justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800"><span className={cn('h-3 w-20', bar)} /><span className={cn('h-3 w-12', bar)} /></div>
          <div className="space-y-1 p-3">
            {[0, 1].map((c) => (
              <div key={c} className="space-y-1">
                <div className="flex items-center gap-3 rounded-xl p-2"><span className="h-10 w-10 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-700" /><span className="flex-1 space-y-1.5"><span className={cn('block h-3.5 w-32', bar)} /><span className={cn('block h-2.5 w-24', bar)} /></span></div>
                {[0, 1, 2].map((t) => <div key={t} className="ml-8 flex items-center gap-2 py-2"><span className="h-2 w-2 rounded-full bg-slate-200 dark:bg-slate-700" /><span className={cn('h-3 flex-1', bar)} /><span className={cn('h-3 w-5', bar)} /></div>)}
              </div>
            ))}
          </div>
        </div>
        <div className={cn(ORG_CARD, 'lg:hidden')}><div className="flex gap-2 overflow-hidden p-2">{[0, 1].map((i) => <span key={i} className="h-14 w-48 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />)}</div></div>
        <div className={ORG_CARD}>
          <div className="relative flex items-center gap-4 overflow-hidden bg-brand-900 p-5">
            <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
            <span className="relative h-16 w-16 animate-pulse rounded-2xl bg-white/15" />
            <span className="relative flex-1 space-y-2"><span className="block h-3 w-16 animate-pulse rounded bg-white/15" /><span className="block h-6 w-48 animate-pulse rounded bg-white/15" /><span className="block h-4 w-40 animate-pulse rounded-full bg-white/10" /></span>
          </div>
          <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <span key={i} className="h-20 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800" />)}</div>
          <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <span key={i} className="h-[70px] animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800" />)}</div>
        </div>
      </div>
    </div>
  );
}
