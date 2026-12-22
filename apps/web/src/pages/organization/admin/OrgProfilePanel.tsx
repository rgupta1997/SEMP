import { useState, type ReactNode } from 'react';
import { AlertTriangle, Archive, ArchiveRestore, Award, BadgeCheck, Building2, Check, Clock, Compass, Hash, ListChecks, Mail, MapPin, Pencil, ShieldCheck, Sparkles, Tags, Trash2, XCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { OrgSegment, OrgVerificationStatus } from '@semp/shared';
import { fmtDate, useApi } from '../../../lib/hooks';
import { useAuth } from '../../../lib/auth';
import { usePermissions } from '../../../lib/permissions';
import { api } from '../../../lib/api';
import { InstitutionFormModal, type InstitutionFormBody } from '../../../components/InstitutionFormModal';
import { useOrgArchived } from '../../../lib/useOrgArchived';
import {
  Button, Field, Input, Modal, Textarea, cn, confirmDialog, toast,
} from '../../../components/ui';
import { titleCase } from '../../../lib/format';
import { ORG_CARD, OrgCardHead } from '../../../features/organization/OrgParts';
import { MODAL_FIELD, MODAL_HINT, MODAL_LABEL, ModalFooter, ModalPreview } from '../../../features/organization/ModalParts';

// Admin > Organization Profile (PG-28a).
//
// Verification is a TRUST SIGNAL, not an access gate. An unverified organisation
// runs events, enters championships and issues certificates exactly as a verified
// one does - what it does not carry is the tick. Saying so on this screen matters,
// because the alternative reading (that you are locked out until Sportagon replies)
// is the one people assume.
//
// Editing and deletion live here rather than in a strip above every page. Deleting
// an organisation is the single most destructive thing in this workspace, and a
// button for it does not belong on the screen somebody opens to check a fixture.

const PILL_PRIMARY = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_GHOST = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700';
const PILL_DANGER = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-rose-600 shadow-sm ring-1 ring-rose-200 transition hover:bg-rose-600 hover:text-white hover:ring-rose-600 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-rose-300 dark:ring-rose-500/30';

interface Org {
  id: string; name: string; kind: string; verified: boolean;
  city: string | null; city_id?: number | null; code: string | null;
  short_name?: string | null; country?: string | null; logo_url?: string | null; segment?: OrgSegment | null;
}

/** The form takes optional strings; the API returns nullable ones. Bridge, don't cast. */
const asFormInitial = (o: Org) => ({
  name: o.name,
  short_name: o.short_name ?? undefined,
  code: o.code ?? undefined,
  city: o.city ?? undefined,
  city_id: o.city_id ?? null,
  country: o.country ?? undefined,
  segment: o.segment ?? undefined,
  logo_url: o.logo_url ?? undefined,
});

const STEPS = [
  ['Organisation details', 'Name, kind and city are on file.'],
  ['Authorised contact', 'Someone Sportagon can reach about this account.'],
  ['Domain ownership', 'At least one verified email domain.'],
  ['Sportagon review', 'Our team confirms the organisation is what it says it is.'],
] as const;

/** One icon per benefit, in the same order. */
const BENEFIT_ICONS = [BadgeCheck, Compass, Mail, Award];
const BENEFITS = [
  'A verification tick beside your name everywhere it appears',
  'Priority in Discover listings',
  'Invitations from other verified organisations',
  'Certificates that carry the verified issuer mark',
];

interface VerificationRequest {
  id: string;
  status: OrgVerificationStatus;
  created_at: string;
  reviewed_at: string | null;
  review_note: string | null;
  contact_name: string;
  contact_role: string | null;
  contact_email: string;
  contact_phone: string | null;
  registered_name: string | null;
  registration_id: string | null;
  website: string | null;
  address: string | null;
  document_url: string | null;
  note: string | null;
}

interface VerificationState {
  verified: boolean;
  request: VerificationRequest | null;
}

/**
 * The request form.
 *
 * Two required fields and seven optional ones, and that split is the whole design.
 * A reviewer cannot proceed without somebody to reach and a name to check the
 * registration against; everything else helps and nothing else blocks. A form that
 * demands a UDISE number from a sports club is a form that does not get submitted,
 * and an unsubmitted request is indistinguishable from the dead end this replaces.
 */
function VerificationRequestModal({ orgId, orgName, onClose, onDone }: {
  orgId: string; orgName: string; onClose: () => void; onDone: () => void;
}) {
  const { ctx } = useAuth();
  // Prefilled from the person asking, because in practice they are the contact. Every
  // field stays editable - the authorised contact is often not whoever has the laptop.
  const [form, setForm] = useState({
    contact_name: ctx?.user?.name ?? '',
    contact_role: '',
    contact_email: ctx?.user?.email ?? '',
    contact_phone: '',
    registered_name: orgName,
    registration_id: '',
    website: '',
    address: '',
    document_url: '',
    note: '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const ready = form.contact_name.trim() && /.+@.+\..+/.test(form.contact_email.trim());

  async function submit() {
    setSaving(true);
    try {
      // Blanks are stripped rather than sent as empty strings: the columns are
      // nullable and "" would render as a filled-in field showing nothing on the
      // reviewer's screen.
      const body = Object.fromEntries(
        Object.entries(form).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v !== ''),
      );
      await api('POST', `/organizations/${orgId}/verification-request`, body);
      toast.success('Verification request sent');
      onDone();
      onClose();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  }

  // One labelled field: uppercase label, pill input, optional hint.
  const field = (label: string, k: keyof typeof form, opts: { placeholder?: string; hint?: string; type?: string; required?: boolean; wide?: boolean } = {}) => (
    <label className={cn('block min-w-0', opts.wide && 'sm:col-span-2')}>
      <span className={MODAL_LABEL}>{label}{opts.required && <span className="text-rose-500"> *</span>}</span>
      <Input className={MODAL_FIELD} type={opts.type} value={form[k]} onChange={set(k)} placeholder={opts.placeholder} />
      {opts.hint && <p className={MODAL_HINT}>{opts.hint}</p>}
    </label>
  );
  const SECTION = 'rounded-2xl p-3.5 ring-1 ring-slate-200 dark:ring-slate-700';
  const SECTION_HEAD = 'mb-3 flex items-center gap-2 text-[13px] font-black text-slate-900 dark:text-slate-100';

  return (
    <Modal
      title="Request verification"
      onClose={onClose}
      wide
      footer={<ModalFooter onCancel={onClose} onConfirm={submit} disabled={!ready} busy={saving} busyLabel="Sending..." confirmLabel="Send request"
        icon={<ShieldCheck size={14} aria-hidden />} note="Reviewed by hand. Nothing in your workspace changes while you wait." />}
    >
      <ModalPreview badge={<ShieldCheck size={20} aria-hidden />} title={`Verifying ${orgName}`}
        sub="We check one thing: that it is the institution it says it is." />

      <div className="grid gap-3">
        {/* Required: someone to reach. */}
        <section className={SECTION}>
          <div className={SECTION_HEAD}><Mail size={14} className="text-brand-600 dark:text-brand-300" aria-hidden />Who we can contact <span className="rounded-full bg-rose-50 px-1.5 text-[10px] font-black uppercase text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">Required</span></div>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('Authorised contact', 'contact_name', { placeholder: 'Full name', required: true })}
            {field('Their designation', 'contact_role', { placeholder: 'Sports Director, Registrar...' })}
            {field('Contact email', 'contact_email', { type: 'email', required: true, hint: "Ideally on the institution's own domain." })}
            {field('Contact phone', 'contact_phone')}
          </div>
        </section>

        {/* Optional: anything that makes confirming quicker. */}
        <section className={SECTION}>
          <div className={SECTION_HEAD}><Building2 size={14} className="text-brand-600 dark:text-brand-300" aria-hidden />Help us confirm it <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-black uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-400">Optional</span></div>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('Registered name', 'registered_name', { hint: 'If different from the workspace name.' })}
            {field('Registration / affiliation no.', 'registration_id', { placeholder: 'UDISE, AICTE, society reg. no.' })}
            {field('Website', 'website', { placeholder: 'https://' })}
            {field('Link to a document', 'document_url', { placeholder: 'https://', hint: 'Anything public. We do not store uploads.' })}
            <label className="block sm:col-span-2">
              <span className={MODAL_LABEL}>Address</span>
              <Textarea rows={2} className="!rounded-2xl" value={form.address} onChange={set('address')} />
            </label>
            <label className="block sm:col-span-2">
              <span className={MODAL_LABEL}>Anything else we should know</span>
              <Textarea rows={2} className="!rounded-2xl" value={form.note} onChange={set('note')} />
            </label>
          </div>
        </section>
      </div>
    </Modal>
  );
}

export function OrgProfilePanel({ orgId }: { orgId: string }) {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const perms = usePermissions();
  const canManage = perms.canManageOrg(orgId);
  const canDelete = perms.isOrgOwner(orgId);
  const { data: org, isLoading, refetch } = useApi<Org>(`/organizations/${orgId}`);
  // Only asked for by somebody who could act on it - the endpoint is `org.manage`,
  // and a Viewer opening this tab would otherwise get a 403 in the console for a
  // panel they are not shown.
  const verification = useApi<VerificationState>(`/organizations/${orgId}/verification-request`, canManage);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [requesting, setRequesting] = useState(false);
  // Archived: only Retrieve (in the danger zone) still acts.
  const { archived, title: archivedTitle } = useOrgArchived(orgId);

  // The API protects completed and scored matches and cascades the rest;
  // ?cascade=true is the explicit confirmation it requires.
  async function handleDelete() {
    const ok = await confirmDialog({
      title: 'Delete this organization?',
      message: `“${org?.name ?? 'This organization'}” will be permanently removed, straight away, with its members and campuses. It has never taken part in an event, so nothing else is affected. This can’t be undone.`,
      confirmLabel: 'Delete organization',
      tone: 'danger',
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api('DELETE', `/organizations/${orgId}?cascade=true`);
      await refresh();
      toast.success('Organization deleted');
      navigate('/organizations');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setDeleting(false);
    }
  }

  async function withdrawRequest() {
    const ok = await confirmDialog({
      title: 'Withdraw the request?',
      message: 'Sportagon will stop reviewing it. You can send a new one whenever you like.',
      confirmLabel: 'Withdraw request',
    });
    if (!ok) return;
    try {
      await api('DELETE', `/organizations/${orgId}/verification-request`);
      toast.success('Request withdrawn');
      await verification.refetch();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  if (isLoading) return <ProfileSkeleton />;
  if (!org) return null;

  // The organisation row is the authority on whether the tick is held; the request
  // row says what is happening about it. Read from the request endpoint where it has
  // answered, so approving in another tab is reflected without a full context refresh.
  const verified = !!(verification.data?.verified ?? org.verified);
  const request = verification.data?.request ?? null;
  const pending = request?.status === 'pending';
  const refused = request?.status === 'rejected';
  // Step states for the checklist: details on file, a contact sent, review under way.
  const stepDone = [!!(org.name && org.kind && org.city), !!request, false, verified];
  const stepNow = pending ? 3 : !request ? (stepDone[0] ? 1 : 0) : -1;
  const done = verified ? STEPS.length : stepDone.filter(Boolean).length;
  const tone = verified ? 'ok' : pending ? 'wait' : 'idle';

  return (
    <>
      {/* ---- where verification stands, with the one action that moves it ---- */}
      <section className={cn('relative overflow-hidden rounded-2xl border p-4 sm:p-5',
        tone === 'ok' ? 'border-emerald-200 bg-gradient-to-br from-emerald-50 to-white dark:border-emerald-500/30 dark:from-emerald-500/10 dark:to-slate-900'
          : tone === 'wait' ? 'border-amber-200 bg-gradient-to-br from-amber-50 to-white dark:border-amber-500/30 dark:from-amber-500/10 dark:to-slate-900'
            : 'border-brand-200 bg-gradient-to-br from-brand-50 to-white dark:border-brand-500/30 dark:from-brand-500/10 dark:to-slate-900')}>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 sm:flex sm:flex-wrap sm:gap-4">
          <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white shadow-sm sm:h-12 sm:w-12 sm:rounded-2xl',
            tone === 'ok' ? 'bg-emerald-500' : tone === 'wait' ? 'bg-amber-500' : 'bg-brand-600')} aria-hidden>
            {verified ? <BadgeCheck size={22} /> : pending ? <Clock size={22} /> : <ShieldCheck size={22} />}
          </span>
          <div className="min-w-0 sm:flex-1">
            <h3 className="text-base font-black tracking-tight text-slate-900 sm:text-lg dark:text-slate-100">
              {verified ? 'Verified organisation' : pending ? 'Verification under review' : 'Not yet verified'}
            </h3>
            <p className="text-[13px] text-slate-600 dark:text-slate-300">
              {verified
                ? 'Your organisation carries the tick wherever it appears.'
                : pending
                  ? `Sent ${fmtDate(request!.created_at)}. Everything keeps working while Sportagon reviews it.`
                  : 'Everything still works. Verification adds trust signals, it does not unlock features.'}
            </p>
          </div>
          {/* The action lives on the banner, so the status and what to do about it sit together. */}
          {!verified && canManage && (
            pending
              ? <button type="button" disabled={archived} title={archivedTitle} onClick={withdrawRequest} className={cn(PILL_GHOST, 'justify-center max-sm:col-span-2')}>Withdraw request</button>
              : <button type="button" disabled={archived} title={archivedTitle} onClick={() => setRequesting(true)} className={cn(PILL_PRIMARY, 'justify-center max-sm:col-span-2')}><ShieldCheck size={14} aria-hidden />{refused ? 'Send a new request' : 'Request verification'}</button>
          )}
        </div>
        {!verified && (
          <div className="mt-4">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400"><span>Progress</span><span className="tabular-nums">{done} of {STEPS.length}</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
              <span className={cn('block h-full rounded-full', tone === 'wait' ? 'bg-amber-500' : 'bg-brand-600')} style={{ width: `${(done / STEPS.length) * 100}%` }} />
            </div>
          </div>
        )}
        {!canManage && !verified && <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">An owner or administrator of this organisation can request verification.</p>}
        {/* The reason is shown rather than summarised: a refusal with no reason is a support ticket. */}
        {refused && request?.review_note && (
          <div className="mt-3 flex gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-900/50 dark:bg-rose-950/30">
            <XCircle size={16} className="mt-0.5 shrink-0 text-rose-500" aria-hidden />
            <div>
              <div className="text-[13px] font-semibold text-rose-700 dark:text-rose-300">Your last request was not approved</div>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-rose-700/90 dark:text-rose-300/90">{request.review_note}</p>
            </div>
          </div>
        )}
      </section>

      {/* ---- the organisation itself ---- */}
      <section className={ORG_CARD}>
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
          <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-2xl rounded-b-[1.2rem] bg-brand-900 text-sm font-black text-white" aria-hidden>
            {org.logo_url ? <img src={org.logo_url} alt="" className="h-full w-full bg-white object-contain p-1" /> : org.name.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[15px] font-black text-slate-900 dark:text-slate-100">{org.name}</h3>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{[org.short_name, org.city, org.country].filter(Boolean).join(' · ') || 'Organisation details'}</p>
          </div>
          {canManage && <button type="button" disabled={archived} title={archivedTitle} onClick={() => setEditing(true)} className={PILL_GHOST}><Pencil size={13} aria-hidden />Edit details</button>}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 p-4 sm:grid-cols-4 sm:p-5">
          {([
            [Building2, 'Name', org.name],
            [Tags, 'Kind', org.kind ? titleCase(org.kind) : null],
            [MapPin, 'City', org.city],
            [Hash, 'Code', org.code],
          ] as const).map(([Icon, k, v]) => (
            <div key={k} className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" aria-hidden><Icon size={14} /></span>
              <div className="min-w-0">
                <dt className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">{k}</dt>
                <dd className={cn('truncate text-[13px] font-semibold', v ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400')}>{v || 'Not set'}</dd>
              </div>
            </div>
          ))}
        </dl>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- what verification asks for, as a checklist ---- */}
        <section className={ORG_CARD}>
          <OrgCardHead icon={ListChecks} title="What verification asks for" sub="Four steps, reviewed by hand" />
          <ol className="relative space-y-1 p-3 sm:px-4">
            <span className="absolute bottom-7 left-[1.85rem] top-7 w-px bg-slate-200 sm:left-[2.1rem] dark:bg-slate-700" aria-hidden />
            {STEPS.map(([title, note], i) => {
              const ok = verified || stepDone[i];
              const now = !verified && i === stepNow;
              return (
                <li key={title} className={cn('relative flex gap-3 rounded-xl px-2 py-2', now && 'bg-brand-50/70 dark:bg-brand-500/10')}>
                  <span className={cn('relative grid h-7 w-7 shrink-0 place-items-center rounded-full text-[11px] font-black ring-4 ring-white dark:ring-slate-900',
                    ok ? 'bg-emerald-500 text-white' : now ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400')} aria-hidden>
                    {ok ? <Check size={13} strokeWidth={3} /> : i + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-bold text-slate-900 dark:text-slate-100">{title}{now && <span className="rounded-full bg-brand-600 px-1.5 text-[9px] font-black uppercase tracking-wide text-white">Next</span>}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{note}</div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        {/* ---- what the tick gets you ---- */}
        <section className={ORG_CARD}>
          <OrgCardHead icon={Sparkles} title="What the tick gets you" sub={verified ? 'All of these are on' : 'Unlocked once you are verified'} />
          <ul className="grid gap-2 p-3 sm:grid-cols-2 sm:px-4">
            {BENEFITS.map((b, i) => {
              const Icon = BENEFIT_ICONS[i] ?? Check;
              return (
                <li key={b} className={cn('flex gap-2.5 rounded-xl p-3 ring-1', verified ? 'bg-emerald-50/60 ring-emerald-200 dark:bg-emerald-500/10 dark:ring-emerald-500/30' : 'bg-slate-50/60 ring-slate-200 dark:bg-slate-800/30 dark:ring-slate-700')}>
                  <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg', verified ? 'bg-emerald-500 text-white' : 'bg-white text-slate-400 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700')} aria-hidden><Icon size={13} /></span>
                  <span className="text-[12.5px] leading-snug text-slate-700 dark:text-slate-200">{b}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {canDelete && <OrgDangerZone orgId={orgId} orgName={org.name} onDelete={handleDelete} deleting={deleting} />}

      {requesting && (
        <VerificationRequestModal
          orgId={orgId}
          orgName={org.name}
          onClose={() => setRequesting(false)}
          onDone={() => verification.refetch()}
        />
      )}

      {editing && (
        <InstitutionFormModal
          mode="edit"
          initial={asFormInitial(org)}
          onClose={() => setEditing(false)}
          onSubmit={async (body: InstitutionFormBody) => {
            const updated = await api('PATCH', `/organizations/${orgId}`, body);
            toast.success('Organization updated');
            await refetch();
            return updated;
          }}
        />
      )}
    </>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-4" aria-label="Loading the profile">
      <div className="h-28 animate-pulse rounded-2xl bg-brand-50 dark:bg-brand-500/10" />
      <div className={cn(ORG_CARD, 'h-36 animate-pulse')} />
      <div className="grid gap-4 lg:grid-cols-2"><div className={cn(ORG_CARD, 'h-60 animate-pulse')} /><div className={cn(ORG_CARD, 'h-60 animate-pulse')} /></div>
    </div>
  );
}

interface OrgRemoval {
  mode: 'delete' | 'archive';
  reasons: string[];
  blockers: string[];
  archived_at: string | null;
}

// Delete OR archive, never both. With any footprint in any event - hosted, entered,
// certificates issued, players' career stats - it can only be archived, and archiving
// waits until nothing it is part of is still running.
function OrgDangerZone({ orgId, orgName, onDelete, deleting }: {
  orgId: string; orgName: string; onDelete: () => void; deleting: boolean;
}) {
  const { refresh } = useAuth();
  const removalPath = `/organizations/${orgId}/removal`;
  const { data, refetch } = useApi<OrgRemoval>(removalPath);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  if (!data) return null;

  const run = async (path: string, done: string) => {
    setBusy(true);
    try {
      await api('POST', path);
      await Promise.all([refetch(), refresh()]);
      toast.success(done);
      setConfirming(false);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  // One shell for all three states: a tinted card, an icon, the words, the action.
  const zone = (kind: 'archived' | 'danger', icon: ReactNode, title: string, body: ReactNode, action: ReactNode) => (
    <section className={cn('rounded-2xl border p-4 sm:p-5', kind === 'archived' ? 'border-amber-200 bg-amber-50/60 dark:border-amber-500/30 dark:bg-amber-500/10' : 'border-rose-200 bg-rose-50/40 dark:border-rose-500/30 dark:bg-rose-500/5')}>
      <div className="mb-3 text-[10px] font-black uppercase tracking-[0.16em] text-rose-600 dark:text-rose-300">{kind === 'archived' ? 'Archived' : 'Danger zone'}</div>
      <div className="flex flex-wrap items-start gap-3">
        <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white', kind === 'archived' ? 'bg-amber-500' : 'bg-rose-500')} aria-hidden>{icon}</span>
        <div className="min-w-0 flex-1 basis-60">
          <h3 className={cn('text-[15px] font-black', kind === 'archived' ? 'text-amber-900 dark:text-amber-100' : 'text-rose-800 dark:text-rose-200')}>{title}</h3>
          <div className="mt-1 text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">{body}</div>
        </div>
        <div className="shrink-0 max-sm:w-full">{action}</div>
      </div>
    </section>
  );

  if (data.archived_at) {
    return zone('archived', <ArchiveRestore size={18} />, 'This organisation is archived',
      <>Archived on {fmtDate(data.archived_at)}. It's hidden, and its hosted events are archived with it. It stays like this until you retrieve it - nothing is deleted.</>,
      <button type="button" disabled={busy} onClick={() => run(`/organizations/${orgId}/retrieve`, 'Organisation retrieved')} className={cn(PILL_PRIMARY, 'max-sm:w-full max-sm:justify-center')}>
        <ArchiveRestore size={14} aria-hidden />{busy ? 'Retrieving...' : 'Retrieve'}
      </button>);
  }

  if (data.mode === 'delete') {
    return zone('danger', <Trash2 size={18} />, 'Delete this organisation',
      'It has never taken part in an event and has issued nothing, so it can be deleted outright.',
      <button type="button" onClick={onDelete} disabled={deleting} className={cn(PILL_DANGER, 'max-sm:w-full max-sm:justify-center')}><Trash2 size={14} aria-hidden />Delete organisation</button>);
  }

  const blocked = data.blockers.length > 0;
  return (
    <>
      {zone('danger', <Archive size={18} />, 'Archive this organisation',
        <>
          It can't be deleted because {data.reasons.join(', ')} - deleting would take its certificates, its players' career stats and other hosts' results with it.
          Archiving hides it and archives the events it hosts, and you can retrieve it any time.
          {blocked && (
            <ul className="mt-2 space-y-1">
              {data.blockers.map((b) => <li key={b} className="flex gap-1.5 text-amber-800 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />{b}</li>)}
            </ul>
          )}
        </>,
        <button type="button" disabled={blocked || busy} title={blocked ? 'Deal with the items listed first' : undefined}
          onClick={() => { setTyped(''); setConfirming(true); }} className={cn(PILL_DANGER, 'max-sm:w-full max-sm:justify-center')}>
          <Archive size={14} aria-hidden />Archive organisation
        </button>)}
      {confirming && (
        <Modal title="Archive this organisation?" onClose={() => setConfirming(false)}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
            "{orgName}" will be hidden from every list and search, and the events it hosts will be archived with it.
            Its results in other hosts' events stay as they are. Nothing is deleted, and you can retrieve it later.
          </p>
          <Field label={`Type ${orgName} to confirm`}>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="danger" disabled={busy || typed.trim() !== orgName.trim()}
              onClick={() => run(`/organizations/${orgId}/archive`, 'Organisation archived')}>
              {busy ? 'Archiving...' : 'Archive organisation'}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
