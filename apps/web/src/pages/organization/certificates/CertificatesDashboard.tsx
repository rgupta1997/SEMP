import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowRight, Award, Ban, CalendarCheck, ChevronRight, FileText, Fingerprint, History, Hourglass, LayoutTemplate,
  QrCode, ScanLine, ShieldAlert, ShieldCheck, Sparkles, TrendingDown, TrendingUp, Upload,
} from 'lucide-react';
import { useApi } from '../../../lib/hooks';
import { usePageTitle } from '../../../lib/pageTitle';
import { EmptyState, cn } from '../../../components/ui';
import { useWorkspace } from '../../../lib/useWorkspace';
import { useOrgArchived } from '../../../lib/useOrgArchived';
import { ORG_CARD, ORG_HERO_GHOST, ORG_HERO_PRIMARY, ORG_ICON_TILE, OrgCardHead, OrgHero, OrgHeroStat } from '../../../features/organization/OrgParts';
import { GenerateModal } from './GenerateModal';
import { whenish, type Delta, type Template } from './shared';
import { openPublic } from '../../../lib/native';

// The Certificates Manager landing screen.
//
// It answers one question on arrival - "is there anything I need to do?" - and then
// gets out of the way. The register, the gallery and each certificate are their own
// screens, because they are their own jobs.

// Hidden, not removed: the /verify page and its route are untouched, just not
// linked from here. Flip back to true to bring the entry points back.
const SHOW_QR_VERIFIER = false;
// Hidden, not removed: the Players import screen is untouched, just not linked
// from here.
const SHOW_UPLOAD_PARTICIPANTS = false;

interface Overview {
  kpis: { issued: Delta; pending_generation: Delta; this_month: Delta; verification_scans: Delta };
  revoked: number;
  activity: Array<{ id: string; at: string; kind: string; title: string; detail: string | null; tone: string }>;
}
type Activity = Overview['activity'][number];

/** What one activity row is, how it looks, and which filter it falls under. */
type ActKind = 'scan' | 'flagged' | 'withdrawn' | 'issued' | 'template';
const ACT: Record<ActKind, { Icon: typeof Award; tile: string; tag: string; tagCls: string; filter: string }> = {
  scan: { Icon: ShieldCheck, tile: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300', tag: 'Genuine', tagCls: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30', filter: 'scans' },
  flagged: { Icon: ShieldAlert, tile: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300', tag: 'Flagged', tagCls: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30', filter: 'scans' },
  withdrawn: { Icon: Ban, tile: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300', tag: 'Withdrawn', tagCls: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30', filter: 'issued' },
  issued: { Icon: Sparkles, tile: 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-200', tag: 'Generated', tagCls: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30', filter: 'issued' },
  template: { Icon: LayoutTemplate, tile: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300', tag: 'Template', tagCls: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-500/30', filter: 'templates' },
};
const ACT_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'scans', label: 'Scans' },
  { key: 'issued', label: 'Issued & withdrawn' },
  { key: 'templates', label: 'Templates' },
] as const;

function kindOf(a: Activity): ActKind {
  if (a.kind === 'certificate.verified') return a.tone === 'warning' ? 'flagged' : 'scan';
  if (a.kind === 'certificate.revoked') return 'withdrawn';
  if (a.kind.startsWith('certificate.template')) return 'template';
  return 'issued';
}
/** One plain sentence and its small print, from the raw feed row. */
function describe(a: Activity, k: ActKind) {
  if (k === 'scan' || k === 'flagged') {
    const [name, outcome = ''] = a.title.split("'s certificate was ");
    const serial = a.detail?.split('·').pop()?.trim() ?? null;
    const whose = `${name}${name.endsWith('s') ? "'" : "'s"} certificate`;
    // Say what the person scanning was told, not just that a scan happened.
    const why = outcome === 'revoked' ? 'it had been withdrawn' : outcome === 'superseded' ? 'a newer version had replaced it' : 'it did not check out';
    return { text: k === 'scan' ? `${whose} was scanned and shown as genuine` : `${whose} was scanned, but ${why}`, serial, by: null };
  }
  // Audit rows carry "Name (email)"; the name is enough here.
  return { text: a.title, serial: null, by: a.detail?.replace(/\s*\(.*\)\s*$/, '') ?? null };
}
/** Day heading for a group of rows. */
function dayLabel(iso: string) {
  const d = new Date(iso); const t = new Date();
  const days = Math.round((new Date(t.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
}

/** Month-on-month change, small, for a hero figure's footer. */
function DeltaNote({ kpi }: { kpi?: Delta }) {
  const d = kpi?.delta_pct;
  if (d === null || d === undefined) return null;
  const up = d >= 0;
  const Arrow = up ? TrendingUp : TrendingDown;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold', up ? 'text-emerald-200' : 'text-rose-200')} title="Versus last month">
      <Arrow size={12} aria-hidden />{up ? '+' : ''}{d}%
    </span>
  );
}

export function CertificatesDashboard() {
  usePageTitle('Certificates');
  const { orgId } = useParams();
  const ws = useWorkspace();
  const [gen, setGen] = useState(false);
  // Archived: the register stays readable; nothing new is issued.
  const { archived, title: archivedTitle } = useOrgArchived(orgId);

  const overviewPath = orgId ? `/organizations/${orgId}/certificates/overview` : null;
  const templatesPath = orgId ? `/organizations/${orgId}/certificate-templates` : null;
  const overview = useApi<Overview>(overviewPath);
  const templates = useApi<{ rows: Template[] }>(templatesPath);

  const k = overview.data?.kpis;
  const loading = overview.isLoading || !k;
  const pending = k?.pending_generation.value ?? 0;
  const revoked = overview.data?.revoked ?? 0;
  const activity = overview.data?.activity ?? [];
  // The audit trail is a max-tier capability, so the link to it only appears when
  // it would open. A link that 403s is worse than no link.
  const canAudit = ws.granted.has('audit_logs');
  const base = `/organizations/${orgId}/certificates`;

  const links = [
    { to: `${base}/register`, icon: FileText, label: 'Issued register', hint: `${k?.issued.value ?? 0} issued${revoked ? ` · ${revoked} withdrawn` : ''}` },
    { to: `${base}/templates`, icon: LayoutTemplate, label: 'Certificate templates', hint: `${templates.data?.rows.length ?? 0} in use` },
    ...(SHOW_UPLOAD_PARTICIPANTS ? [{ to: `/organizations/${orgId}/students/import`, icon: Upload, label: 'Upload participants', hint: 'Import a roll on the People page' }] : []),
    ...(SHOW_QR_VERIFIER ? [{ to: '/verify', icon: QrCode, label: 'QR verifier', hint: 'Check a certificate is real' }] : []),
  ];

  return (
    <div className="space-y-4 pb-16">
      <OrgHero icon={Award} eyebrow="Credentials" title="Certificates"
        subtitle="Issue, withdraw and verify - every one carries a signature a stranger can check."
        stats={(
          <>
            <OrgHeroStat icon={Award} tone="glass" value={loading ? null : k?.issued.value ?? 0} label="Issued" action={<DeltaNote kpi={k?.issued} />} />
            <OrgHeroStat icon={Hourglass} tone={pending > 0 ? 'amber' : 'glass'} value={loading ? null : pending} label="Pending"
              action={pending > 0 && !archived ? (
                <button type="button" onClick={() => setGen(true)} className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-amber-200 hover:text-white">Generate<ArrowRight size={12} aria-hidden /></button>
              ) : undefined} />
            <OrgHeroStat icon={CalendarCheck} tone="green" value={loading ? null : k?.this_month.value ?? 0} label="This month" action={<DeltaNote kpi={k?.this_month} />} />
            <OrgHeroStat icon={ScanLine} tone="sky" value={loading ? null : k?.verification_scans.value ?? 0} label="Scans" action={<DeltaNote kpi={k?.verification_scans} />} />
          </>
        )}>
        <div className="mt-4 flex flex-wrap gap-2 max-sm:[&>*]:flex-1 max-sm:[&>*]:justify-center">
          <button type="button" className={ORG_HERO_PRIMARY} disabled={archived} title={archivedTitle} onClick={() => setGen(true)}>
            <Sparkles size={15} aria-hidden />Generate certificates
          </button>
          <Link to={`${base}/register`} className={ORG_HERO_GHOST}><FileText size={14} aria-hidden />Register</Link>
          {SHOW_QR_VERIFIER && (
            <button type="button" className={ORG_HERO_GHOST} onClick={() => openPublic('/verify')}><ScanLine size={14} aria-hidden />QR verifier</button>
          )}
        </div>
      </OrgHero>

      {/* Phones: the Manage links up front as tiles, since that card sits far down the page. */}
      <nav className="grid grid-cols-2 gap-2 lg:hidden" aria-label="Manage">
        {links.map((a) => (
          <Link key={a.label} to={a.to} className={cn(ORG_CARD, 'group flex items-center gap-2.5 p-3 transition active:scale-[0.98]')}>
            <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><a.icon size={16} /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-bold text-slate-900 dark:text-slate-100">{a.label.replace('Certificate templates', 'Templates')}</span>
              <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{a.hint}</span>
            </span>
          </Link>
        ))}
      </nav>

      {/* What's waiting, said in a sentence with the one action that clears it. */}
      {pending > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-500/30 dark:bg-amber-500/10">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" aria-hidden><Hourglass size={17} /></span>
          <p className="min-w-0 flex-1 text-sm text-amber-900 dark:text-amber-100">
            <b className="tabular-nums">{pending}</b> {pending === 1 ? 'certificate is' : 'certificates are'} ready to generate from locked results.
          </p>
          <button type="button" disabled={archived} title={archivedTitle} onClick={() => setGen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-amber-600 disabled:opacity-50 max-sm:w-full max-sm:justify-center">
            <Sparkles size={13} aria-hidden />Generate now
          </button>
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className={ORG_CARD}>
          <OrgCardHead icon={History} title="Recent activity" sub="Batches, withdrawals and QR scans as they happen"
            to={canAudit ? `/organizations/${orgId}/admin?tab=audit` : undefined} action={canAudit ? 'Full audit log' : undefined} />
          {loading ? <ActivitySkeleton /> : activity.length === 0 ? (
            <EmptyState bare icon={<Award size={26} />} title="Nothing has happened yet"
              description="Generated batches, withdrawals and QR scans all show up here as they occur." />
          ) : <ActivityFeed activity={activity} />}
        </section>

        <div className="space-y-4">
          <section className={cn(ORG_CARD, 'max-lg:hidden')}>
            <OrgCardHead icon={LayoutTemplate} title="Manage" sub="The register and your designs" />
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {links.map((a) => (
                <li key={a.label}>
                  <Link to={a.to} className="group flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 sm:px-5 dark:hover:bg-slate-800/40">
                    <span className={cn(ORG_ICON_TILE, 'h-9 w-9')} aria-hidden><a.icon size={16} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-slate-900 dark:text-slate-100">{a.label}</span>
                      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{a.hint}</span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          {/* Why a certificate here is worth something: anyone can check it. Told as three steps. */}
          <section className={cn(ORG_CARD, 'p-4 sm:p-5')}>
            <div className="flex items-center gap-2 text-sm font-black text-slate-900 dark:text-slate-100">
              <Fingerprint size={16} className="text-brand-600 dark:text-brand-300" aria-hidden />How verification works
            </div>
            <ol className="relative mt-4 space-y-4">
              <span className="absolute bottom-3 left-[13px] top-3 w-px bg-gradient-to-b from-emerald-300 via-sky-300 to-rose-300 dark:from-emerald-500/40 dark:via-sky-500/40 dark:to-rose-500/40" aria-hidden />
              {[
                { Icon: QrCode, tone: 'bg-emerald-500', title: 'Signed with a QR', text: 'Every certificate carries a signed QR code and its serial.' },
                { Icon: ScanLine, tone: 'bg-sky-500', title: 'Anyone can scan', text: 'The scanner sees at once whether it is genuine. No login.' },
                { Icon: Ban, tone: 'bg-rose-500', title: 'Withdraw any time', text: 'Every later scan then shows it as no longer valid.' },
              ].map((st) => (
                <li key={st.title} className="relative flex gap-3">
                  <span className={cn('relative grid h-7 w-7 shrink-0 place-items-center rounded-full text-white ring-4 ring-white dark:ring-slate-900', st.tone)} aria-hidden><st.Icon size={13} /></span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-bold text-slate-900 dark:text-slate-100">{st.title}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{st.text}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>

      {gen && orgId && (
        <GenerateModal
          orgId={orgId} templates={templates.data?.rows ?? []} templatesLoading={!templates.data}
          onClose={() => setGen(false)} invalidate={[overviewPath, templatesPath]}
        />
      )}
    </div>
  );
}

/** The activity feed: filter chips with counts, rows grouped by day, each a plain sentence. */
function ActivityFeed({ activity }: { activity: Activity[] }) {
  const [filter, setFilter] = useState<string>('all');
  const rows = activity.map((a) => ({ a, k: kindOf(a) }));
  const count = (key: string) => (key === 'all' ? rows.length : rows.filter((r) => ACT[r.k].filter === key).length);
  const shown = rows.filter((r) => filter === 'all' || ACT[r.k].filter === filter);
  const groups: Array<{ day: string; rows: typeof rows }> = [];
  for (const r of shown) {
    const day = dayLabel(r.a.at);
    if (groups[groups.length - 1]?.day === day) groups[groups.length - 1].rows.push(r); else groups.push({ day, rows: [r] });
  }
  return (
    <>
      <div className="flex gap-1.5 overflow-x-auto border-b border-slate-100 px-4 py-2.5 [scrollbar-width:none] sm:px-5 dark:border-slate-800" role="group" aria-label="Show">
        {ACT_FILTERS.filter((x) => x.key === 'all' || count(x.key) > 0).map((x) => {
          const on = filter === x.key;
          return (
            <button key={x.key} type="button" aria-pressed={on} onClick={() => setFilter(x.key)}
              className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ring-1 transition',
                on ? 'bg-brand-600 text-white ring-brand-600 dark:bg-white dark:text-brand-900 dark:ring-white' : 'bg-white text-slate-600 ring-slate-200 hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>
              {x.label}<span className={cn('rounded-full px-1.5 text-[10px] tabular-nums', on ? 'bg-white/20 dark:bg-brand-100' : 'bg-slate-100 dark:bg-slate-800')}>{count(x.key)}</span>
            </button>
          );
        })}
      </div>
      <div className="max-h-[32rem] overflow-y-auto">
        {groups.map((g) => (
          <div key={g.day}>
            <div className="sticky top-0 z-10 bg-white/95 px-4 pb-1 pt-3 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 backdrop-blur sm:px-5 dark:bg-slate-900/95">{g.day}</div>
            <ul className="px-2 pb-1 sm:px-3">
              {g.rows.map(({ a, k }) => {
                const look = ACT[k];
                const d = describe(a, k);
                return (
                  <li key={a.id} className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', look.tile)} aria-hidden><look.Icon size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-slate-900 dark:text-slate-100" title={a.title}>{d.text}</p>
                      <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {d.serial && <span className="truncate rounded-md bg-slate-100 px-1.5 py-px font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{d.serial}</span>}
                        {d.by && <span className="truncate">by {d.by}</span>}
                        <span className="shrink-0 text-slate-400">· {whenish(a.at)}</span>
                      </p>
                    </div>
                    <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ring-1', look.tagCls)}>{look.tag}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}

function ActivitySkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="space-y-1 px-5 py-3" aria-label="Loading activity">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-2">
          <span className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-slate-100 dark:bg-slate-800" />
          <span className="flex-1 space-y-2"><span className={cn('block h-3.5 w-2/3', bar)} /><span className={cn('block h-2.5 w-1/3', bar)} /></span>
        </div>
      ))}
    </div>
  );
}
