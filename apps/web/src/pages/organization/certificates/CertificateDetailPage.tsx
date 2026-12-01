import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Award, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Fingerprint, History,
  Image as ImageIcon, LayoutTemplate, RefreshCw, ScanLine, Share2, ShieldAlert, ShieldCheck, ShieldOff, Trophy, User, Users,
} from 'lucide-react';
import { useApi, useApiMutation } from '../../../lib/hooks';
import { api } from '../../../lib/api';
import { usePageTitle } from '../../../lib/pageTitle';
import { Skeleton, cn, confirmDialog, toast } from '../../../components/ui';
import { ORG_CARD, ORG_ICON_TILE, OrgCardHead } from '../../../features/organization/OrgParts';
import { useSportIcon } from '../../../features/personal/SportFilter';
import { CertStatus, FitPreview, downloadCertificate, shortDate, whenish, type Cert } from './shared';
import { openPublic } from '../../../lib/native';

// One certificate, end to end: what it says, what happened to it, and what can be done
// about it. The audit trail is the reason this screen exists - "is this real?" is
// answered by the verifier, but "what happened here?" is only answerable from history.

interface Detail extends Cert {
  organization_id: string;
  organizations: { id: string; name: string } | null;
  team: { id: string; name: string } | null;
  issued_by_name: string | null;
  verify_url: string;
  signature: string;
  lock_version: number | null;
  trail: Array<{ at: string; label: string; detail: string; tone?: string }>;
}

/** One fact: small icon, label, value. */
function Fact({ icon: Icon, label, children, wide }: { icon: typeof User; label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('flex min-w-0 gap-2.5', wide && 'col-span-2')}>
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" aria-hidden><Icon size={13} /></span>
      <div className="min-w-0">
        <div className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">{label}</div>
        <div className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">{children}</div>
      </div>
    </div>
  );
}

const copy = async (text: string, what: string) => {
  try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`); } catch { toast.error(`Could not copy the ${what.toLowerCase()}`, text); }
};

export function CertificateDetailPage() {
  const { orgId, certId } = useParams();
  const path = certId ? `/certificates/${certId}` : null;
  const { data: c, isLoading } = useApi<Detail>(path);
  const iconOf = useSportIcon();
  usePageTitle(c ? `${c.recipient_name} - certificate` : 'Certificate');

  const revoke = useApiMutation(
    (body: { reason: string }) => api('POST', `/certificates/${certId}/revoke`, body),
    [path, orgId ? `/organizations/${orgId}/certificates` : null],
  );

  const onRevoke = async () => {
    if (!c) return;
    const ok = await confirmDialog({
      title: `Withdraw ${c.serial}?`,
      // The consequence, stated plainly - this is the point of the confirmation.
      message: 'It will stop verifying immediately for anyone who scans it. The record of it being issued is kept, so the register stays complete.',
      confirmLabel: 'Withdraw',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await revoke.mutateAsync({ reason: 'Withdrawn from the certificates register' });
      toast.success(`${c.serial} withdrawn`);
    } catch (e: any) { toast.error('Could not withdraw it', e?.message); }
  };

  // The public verify link, not a link into the admin area: sharing a certificate
  // means letting somebody else check it, and they will not have an account.
  const onShare = async () => {
    if (!c) return;
    try {
      await navigator.clipboard.writeText(c.verify_url);
      toast.success('Verification link copied', 'Anyone can open it - no account needed.');
    } catch { toast.error('Could not copy the link', c.verify_url); }
  };

  if (isLoading) return <Skeleton className="h-96" />;
  if (!c) return null;

  const dead = c.status === 'withdrawn' || c.status === 'superseded';
  const register = `/organizations/${orgId}/certificates/register`;
  const pdf = () => downloadCertificate(`/certificates/${c.id}/render`, c.serial, 'pdf');

  return (
    <div className="space-y-4 pb-16">
      {/* Slim header: back, who it is for, status, serial; downloads on the right. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link to={register} aria-label="Back to register" title="Back to register"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
          <ChevronLeft size={17} aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">{c.recipient_name}</h1>
            <CertStatus status={c.status} />
          </div>
          <button type="button" onClick={() => copy(c.serial, 'Serial')} title="Copy serial"
            className="mt-0.5 inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-px font-mono text-[11px] font-semibold text-slate-600 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300">
            {c.serial}<Copy size={10} aria-hidden />
          </button>
        </div>
        <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&>*]:justify-center">
          <button type="button" onClick={onShare}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
            <Share2 size={14} aria-hidden />Share link
          </button>
          <button type="button" onClick={pdf}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700">
            <Download size={14} aria-hidden />Download PDF
          </button>
        </div>
      </div>

      {/* What a scan says right now, in one line - the question this page answers first. */}
      <div className={cn('flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3',
        dead ? 'border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10' : 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10')}>
        <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white shadow-sm', dead ? 'bg-rose-500' : 'bg-emerald-500')} aria-hidden>
          {dead ? <ShieldAlert size={19} /> : <ShieldCheck size={19} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn('text-sm font-black', dead ? 'text-rose-900 dark:text-rose-100' : 'text-emerald-900 dark:text-emerald-100')}>
            {c.status === 'superseded' ? 'Replaced by a newer certificate' : dead ? 'Withdrawn - scans show it as no longer valid' : 'Valid - anyone who scans it sees it is genuine'}
          </p>
          <p className={cn('text-xs', dead ? 'text-rose-800/80 dark:text-rose-200/80' : 'text-emerald-800/80 dark:text-emerald-200/80')}>
            {c.revoked_reason ? `${c.revoked_reason}. ` : ''}Scanned {c.scans} {c.scans === 1 ? 'time' : 'times'} so far.
          </p>
        </div>
        <button type="button" onClick={() => openPublic(`/verify/${c.token}`)}
          className={cn('inline-flex h-8 items-center gap-1 rounded-full bg-white px-3 text-xs font-bold shadow-sm ring-1 transition max-sm:w-full max-sm:justify-center dark:bg-slate-900',
            dead ? 'text-rose-700 ring-rose-200 hover:bg-rose-100 dark:text-rose-300 dark:ring-rose-500/30' : 'text-emerald-700 ring-emerald-200 hover:bg-emerald-100 dark:text-emerald-300 dark:ring-emerald-500/30')}>
          See what a scan shows<ExternalLink size={12} aria-hidden />
        </button>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          {/* The certificate itself, as issued. */}
          <section className={cn(ORG_CARD, 'relative')}>
            <FitPreview path={`/certificates/${c.id}/render`} pad="p-4 sm:p-8" />
            {dead && (
              <span className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-12 rounded-xl border-4 border-rose-500/70 px-4 py-1 text-2xl font-black uppercase tracking-widest text-rose-500/70 sm:text-4xl" aria-hidden>
                {c.status === 'superseded' ? 'Replaced' : 'Withdrawn'}
              </span>
            )}
          </section>

          {/* What happened to it, oldest first. */}
          <section className={ORG_CARD}>
            <OrgCardHead icon={History} title="History" sub="Every step since it was generated" />
            <ol className="relative px-4 py-3 sm:px-5">
              <span className="absolute bottom-6 left-[2.15rem] top-6 w-px bg-slate-200 sm:left-[2.4rem] dark:bg-slate-800" aria-hidden />
              {c.trail.map((t, i) => {
                const warn = t.tone === 'warning';
                const first = i === 0;
                const Icon = warn ? ShieldOff : first ? Award : ScanLine;
                return (
                  <li key={i} className="relative flex gap-3 py-2">
                    <span className={cn('relative grid h-9 w-9 shrink-0 place-items-center rounded-full ring-4 ring-white dark:ring-slate-900',
                      warn ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300' : first ? 'bg-brand-600 text-white' : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300')} aria-hidden>
                      <Icon size={15} />
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <p className={cn('text-[13px] font-bold', warn ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-slate-100')}>{t.label}</p>
                        <span className="text-[11px] tabular-nums text-slate-400" title={new Date(t.at).toLocaleString()}>{whenish(t.at)}</span>
                      </div>
                      {t.detail && <p className="text-xs text-slate-500 dark:text-slate-400">{t.detail}</p>}
                      <p className="text-[11px] tabular-nums text-slate-400">{new Date(t.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>

        <div className="space-y-4">
          {/* The facts, grouped the way a person reads a certificate. */}
          <section className={ORG_CARD}>
            <OrgCardHead icon={Award} title="Details" sub="Frozen from the locked result" />
            <div className="grid grid-cols-2 gap-x-3 gap-y-3.5 p-4 sm:p-5">
              <Fact icon={Trophy} label="Achievement" wide>{c.title ?? '-'}</Fact>
              <Fact icon={CalendarClock} label="Event" wide>
                {c.championships
                  ? <Link to={`/championships/${c.championships.id}`} className="text-brand-700 hover:underline dark:text-brand-300">{c.championships.name}</Link>
                  : '-'}
              </Fact>
              <Fact icon={Award} label="Sport">{c.sport ? <>{iconOf(c.sport)} {c.sport}</> : 'Event role'}</Fact>
              <Fact icon={Users} label="Team">{c.team?.name ?? '-'}</Fact>
              <Fact icon={CalendarDays} label="Issued">{shortDate(c.issued_at)}</Fact>
              <Fact icon={User} label="Issued by">{c.issued_by_name ?? 'System'}</Fact>
              <Fact icon={LayoutTemplate} label="Template" wide>{c.certificate_templates?.name ?? 'Default'}</Fact>
            </div>
            {/* The signature prefix, so two copies of the same document can be compared at a glance. */}
            <button type="button" onClick={() => copy(c.signature, 'Signature')} title="Copy the full signature"
              className="flex w-full items-center gap-2.5 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-left transition hover:bg-slate-100 sm:px-5 dark:border-slate-800 dark:bg-slate-800/20 dark:hover:bg-slate-800/50">
              <Fingerprint size={14} className="shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Signature</span>
                <span className="block truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">{c.signature.slice(0, 24)}…</span>
              </span>
              <Copy size={13} className="shrink-0 text-slate-400" aria-hidden />
            </button>
          </section>

          <section className={ORG_CARD}>
            <OrgCardHead icon={Download} title="Actions" />
            <div className="grid grid-cols-2 gap-2 p-3">
              {[
                { label: 'PDF', sub: 'For printing', Icon: Download, onClick: pdf },
                { label: 'PNG', sub: 'For sharing', Icon: ImageIcon, onClick: () => downloadCertificate(`/certificates/${c.id}/render`, c.serial, 'png') },
              ].map((a) => (
                <button key={a.label} type="button" onClick={a.onClick}
                  className="flex items-center gap-2.5 rounded-xl p-2.5 text-left ring-1 ring-slate-200 transition hover:bg-brand-50 hover:ring-brand-300 dark:ring-slate-700 dark:hover:bg-brand-500/10">
                  <span className={cn(ORG_ICON_TILE, 'h-8 w-8')} aria-hidden><a.Icon size={15} /></span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-bold text-slate-900 dark:text-slate-100">{a.label}</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">{a.sub}</span>
                  </span>
                </button>
              ))}
            </div>
            <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {c.championships && (
                <li>
                  <Link to={`/championships/${c.championships.id}`} className="group flex items-center gap-3 px-4 py-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <CalendarClock size={15} className="shrink-0 text-slate-400" aria-hidden />
                    <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-800 dark:text-slate-200">Open the event</span>
                    <ChevronRight size={15} className="shrink-0 text-slate-300 group-hover:text-brand-600" aria-hidden />
                  </Link>
                </li>
              )}
              {/* There is deliberately no "edit": a corrected result gets a fresh certificate. */}
              <li>
                <Link to={register} className="group flex items-center gap-3 px-4 py-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <RefreshCw size={15} className="shrink-0 text-slate-400" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-slate-800 dark:text-slate-200">Regenerate from the result</span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">Withdraw this one first, then generate again</span>
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-slate-300 group-hover:text-brand-600" aria-hidden />
                </Link>
              </li>
            </ul>
            {/* Danger zone, set apart. */}
            <div className="border-t border-rose-100 bg-rose-50/50 p-3 dark:border-rose-500/20 dark:bg-rose-500/5">
              <button type="button" onClick={onRevoke} disabled={dead || revoke.isPending}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-white text-[13px] font-bold text-rose-600 ring-1 ring-rose-200 transition hover:bg-rose-600 hover:text-white hover:ring-rose-600 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white disabled:hover:text-rose-600 dark:bg-slate-900 dark:text-rose-300 dark:ring-rose-500/30">
                <ShieldOff size={14} aria-hidden />{dead ? 'Already withdrawn' : revoke.isPending ? 'Withdrawing...' : 'Withdraw certificate'}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
