import { useMemo, type ReactNode } from 'react';
import { ORG_ARCHIVED_READ_ONLY_MESSAGE } from '@semp/shared';
import { useParams, useSearchParams } from 'react-router-dom';
import type { CapabilityKey } from '@semp/entitlements';
import { useAuth } from '../../lib/auth';
import { useWorkspace } from '../../lib/useWorkspace';
import { PageHeader, Spinner, cn } from '../../components/ui';
import { Building2, ChevronLeft, ChevronRight, CreditCard, History, Lock, Palette, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { CapabilityLock } from '../../components/CapabilityLock';
import { MembersPanel } from './admin/MembersPanel';
import { RolesPanel } from './admin/RolesPanel';
import { OrgProfilePanel } from './admin/OrgProfilePanel';
import { AppearancePanel } from './admin/AppearancePanel';
import { AuditLogPanel } from './admin/AuditLogPanel';
import { PolicyPanel } from './admin/PolicyPanel';
import { BillingPanel } from './admin/BillingPanel';

// Administration (PG-28).
//
// A tab rail, not a row of pills: there are seven of them and they are settings
// rather than views, so a vertical list that can grow is the right shape.
//
// Which tabs appear is decided twice, exactly as the nav is. ROLE_ADMIN says whether
// the tab exists for this role at all - a Billing Admin has no business seeing that
// Campuses & Units is a thing. The capability gate then decides whether the tab
// OPENS, and a gated tab is shown carrying a PLAN chip rather than hidden.
//
// Note the prototype implements seven tabs; the page map lists ten. SSO, Integrations
// and Data & Privacy appear in ROLE_ADMIN and in no tab list, so they are not built
// here either - a tab that renders nothing is worse than one that is honestly absent.

interface Tab {
  key: string;
  label: string;
  needs?: CapabilityKey;
}

/** Per section: icon, its own colour, a one-line purpose and the things you set there (as chips). */
const TAB_META: Record<string, { Icon: LucideIcon; tone: string; hint: string; sets: string[] }> = {
  profile: { Icon: Building2, tone: 'bg-brand-600', hint: 'Who you are, and the verification tick', sets: ['Name & city', 'Verification', 'Archive'] },
  appearance: { Icon: Palette, tone: 'bg-violet-500', hint: 'How your workspace looks', sets: ['Brand colour', 'Live preview'] },
  members: { Icon: Users, tone: 'bg-sky-500', hint: 'Who helps run the organisation', sets: ['Give roles', 'Suspend', 'Remove'] },
  roles: { Icon: ShieldCheck, tone: 'bg-emerald-500', hint: 'What each role is allowed to do', sets: ['Permissions', 'Scope', 'Customise'] },
  billing: { Icon: CreditCard, tone: 'bg-amber-500', hint: 'Your plan and payments', sets: ['Plan', 'Invoices'] },
  security: { Icon: Lock, tone: 'bg-slate-600', hint: 'Sign-in rules', sets: ['2FA', 'Sessions'] },
  audit: { Icon: History, tone: 'bg-rose-500', hint: 'Every change, with who made it', sets: ['Who changed what', 'Search'] },
};

const TABS: Tab[] = [
  { key: 'profile', label: 'Organization Profile' },
  { key: 'appearance', label: 'Appearance' },
  { key: 'members', label: 'Members' },
  { key: 'roles', label: 'Roles & Permissions' },
  { key: 'billing', label: 'Billing & Subscription' },
  // Hidden until its policies are enforced - the panel itself says they are not yet.
  // Restore this line to bring the tab back; the panel code below is untouched.
  // { key: 'security', label: 'Security' },
  { key: 'audit', label: 'Audit Logs', needs: 'audit_logs' },
];

/** Which tabs each role may reach. `null` means all of them. */
const ROLE_ADMIN: Record<string, string[] | null> = {
  owner: null,
  super_admin: null,
  // Security is the Owner's alone: it is org-wide policy (2FA enforcement, IP
  // allowlist, session length), so an administrator who can be appointed - and
  // removed - by the Owner should not be able to relax the rules that bind them.
  org_admin: ['profile', 'appearance', 'members', 'roles', 'audit'],
  // NOT 'members'. A Sports Admin holds neither `org.member.manage` nor
  // `role.manage`, so that tab opened a screen whose every control - approve a join
  // request, give a role, suspend one - returned a 403. Deciding who belongs to the
  // institution and who administers it are the two things this role is deliberately
  // outside of; the people it DOES work with are on Players, which it reaches.
  sports_admin: ['profile', 'audit'],
  billing_admin: ['profile', 'billing'],
  reporting_admin: ['profile'],
  viewer: [],
};

// Written with theme tokens rather than the inline hex this file used to carry.
// The rail was `background: '#fff'` and `color: 'var(--ink-3)'`, which meant that in dark
// mode the whole of Administration - profile, campuses, members, roles, billing,
// security, audit - rendered as a white card on a near-black canvas. Every screen in
// this section sits behind this rail, so it was the single highest-leverage place to
// fix the theme.

/** Every control inside disabled while the organisation is archived. */
function Frozen({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <fieldset disabled={on} title={on ? ORG_ARCHIVED_READ_ONLY_MESSAGE : undefined} className="m-0 min-w-0 border-0 p-0">
      {children}
    </fieldset>
  );
}

export function AdminPage() {
  const { orgId = '' } = useParams();
  const { ctx } = useAuth();
  const ws = useWorkspace();
  const [params, setParams] = useSearchParams();

  const org = ws.contexts.find((c) => c.id === orgId);
  const orgRow = useApi<{ verified: boolean; city: string | null; kind: string }>(orgId ? `/organizations/${orgId}` : null);
  const roleCodes = org?.roleCodes ?? [];

  const visible = useMemo(() => {
    const codes = roleCodes.filter((c) => c in ROLE_ADMIN);
    if (codes.length === 0) return [];
    // Billing only exists while plans are enforced - a super admin switches it
    // platform-wide, and switching it back brings the tab back with it.
    const tabs = ws.plansEnforced ? TABS : TABS.filter((t) => t.key !== 'billing');
    // Union across every role held, and an unrestricted role opens all of them.
    if (codes.some((c) => ROLE_ADMIN[c] === null)) return tabs;
    const allowed = new Set(codes.flatMap((c) => ROLE_ADMIN[c] ?? []));
    return tabs.filter((t) => allowed.has(t.key));
  }, [roleCodes.join(','), ws.plansEnforced]);

  if (ws.loading) return <Spinner />;

  if (visible.length === 0) {
    return (
      <>
        <PageHeader inTopBar title="Administration" />
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Your role in this organisation does not include any administration areas.
        </p>
      </>
    );
  }

  const wanted = params.get('tab');
  // No tab chosen: the settings home. A chosen tab opens that section.
  const active = visible.find((t) => t.key === wanted) ?? null;
  const locked = !!active?.needs && !ws.granted.has(active.needs);

  // Profile keeps its own Retrieve; Members and Roles lock their own write controls.
  const archived = !!org?.archived;
  const orgName = ctx?.organizations?.find((m: any) => m.organization_id === orgId)?.organization?.name ?? 'Organisation';
  const initials = orgName.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 2).map((w: string) => w[0].toUpperCase()).join('');
  const isLocked = (t: Tab) => !!t.needs && !ws.granted.has(t.needs);

  // Live state shown on each tile, so the home answers "what is set" before anything is opened.
  const status: Record<string, ReactNode> = {
    profile: orgRow.data
      ? (orgRow.data.verified ? <span className="text-emerald-600 dark:text-emerald-400">Verified</span> : <span className="text-amber-600 dark:text-amber-400">Not verified yet</span>)
      : null,
    appearance: <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-brand-600 ring-2 ring-white dark:ring-slate-900" />Current colour</span>,
    audit: 'Kept for every change',
  };

  return (
    <div className="space-y-4 pb-16">
      {/* ---- header: whose settings, and where you are in them ---- */}
      <div className="flex items-center gap-3">
        {/* In a section: a back button to the settings home. On the home: the org crest. */}
        {active ? (
          <button type="button" onClick={() => setParams({})} aria-label="Back to settings" title="Back to settings"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
            <ChevronLeft size={18} aria-hidden />
          </button>
        ) : (
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl rounded-b-[1.2rem] bg-brand-900 text-sm font-black text-white shadow-sm" aria-hidden>{initials}</span>
        )}
        <div className="min-w-0 flex-1">
          <nav className="flex items-center gap-1 text-[11px] font-black uppercase tracking-[0.14em]" aria-label="Breadcrumb">
            <span className="text-brand-600 dark:text-brand-300">Settings</span>
            {active && <><ChevronRight size={12} className="text-slate-300" aria-hidden /><span className="truncate text-slate-500 dark:text-slate-400">{active.label}</span></>}
          </nav>
          <h1 className="truncate text-xl font-black tracking-tight text-slate-900 sm:text-2xl dark:text-slate-100">{active ? active.label : orgName}</h1>
        </div>
        {archived && <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-amber-700 ring-1 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30">Archived</span>}
      </div>

      {!active ? (
        <>
          <p className="-mt-1 text-sm text-slate-500 dark:text-slate-400">Pick what you want to change. Each card says what lives there.</p>
          {/* ---- settings home: one tile per section ---- */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((t) => {
              const m = TAB_META[t.key] ?? TAB_META.profile;
              return (
                <button key={t.key} type="button" onClick={() => setParams({ tab: t.key })}
                  className="group flex flex-col rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-start gap-3">
                    <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-sm', m.tone)} aria-hidden><m.Icon size={20} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[15px] font-black text-slate-900 dark:text-slate-100">{t.label}</span>
                        {isLocked(t) && <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[9px] font-black uppercase text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">Plan</span>}
                      </div>
                      <span className="block text-[13px] text-slate-500 dark:text-slate-400">{m.hint}</span>
                    </div>
                    <ChevronRight size={18} className="mt-1 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {m.sets.map((x) => <span key={x} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{x}</span>)}
                  </div>
                  {status[t.key] && <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs font-bold text-slate-600 dark:border-slate-800 dark:text-slate-300">{status[t.key]}</div>}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          {/* ---- the section tabs: the page's main navigation, so they get real size ---- */}
          <nav aria-label="Settings sections" className="grid gap-1 rounded-2xl bg-white p-1.5 shadow-sm ring-1 ring-slate-200 sm:flex sm:flex-wrap dark:bg-slate-900 dark:ring-slate-800"
            style={{ gridTemplateColumns: `repeat(${visible.length}, minmax(0, 1fr))` }}>
            {visible.map((t) => {
              const on = t.key === active.key;
              const m = TAB_META[t.key] ?? TAB_META.profile;
              return (
                <button key={t.key} type="button" onClick={() => setParams({ tab: t.key })} aria-current={on ? 'page' : undefined} title={t.label}
                  className={cn('group flex min-w-0 flex-col items-center gap-1 rounded-xl px-1.5 py-2 text-center transition sm:flex-1 sm:flex-row sm:justify-center sm:gap-2.5 sm:px-3 sm:py-2.5 sm:text-left',
                    on ? 'bg-brand-600 text-white shadow-md shadow-brand-900/20 dark:bg-white dark:text-brand-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60')}>
                  <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg transition',
                    on ? 'bg-white/20 dark:bg-brand-600 dark:text-white' : cn(m.tone, 'text-white opacity-90 group-hover:opacity-100'))} aria-hidden><m.Icon size={15} /></span>
                  <span className="w-full truncate text-[10px] font-bold sm:w-auto sm:text-sm">{t.label}</span>
                  {isLocked(t) && <span className="rounded-full bg-amber-100 px-1.5 text-[9px] font-black uppercase text-amber-800 max-sm:hidden">Plan</span>}
                </button>
              );
            })}
          </nav>
          <div className="flex min-w-0 flex-col gap-4">
            {locked ? <CapabilityLock capability={active.needs!} title={active.label} /> : (
              <>
                {active.key === 'profile' && <OrgProfilePanel orgId={orgId} />}
                {active.key === 'appearance' && <Frozen on={archived}><AppearancePanel orgId={orgId} /></Frozen>}
                {active.key === 'members' && <MembersPanel orgId={orgId} />}
                {active.key === 'roles' && <RolesPanel orgId={orgId} />}
                {active.key === 'billing' && <BillingPanel orgId={orgId} />}
                {active.key === 'security' && <Frozen on={archived}><PolicyPanel kind="security" orgId={orgId} /></Frozen>}
                {active.key === 'audit' && <AuditLogPanel orgId={orgId} />}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
