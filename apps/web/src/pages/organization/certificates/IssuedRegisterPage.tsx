import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Award, BadgeCheck, CalendarDays, ChevronLeft, ChevronRight, Download, ExternalLink, FileText, ScanLine, ShieldCheck, Sparkles, Trophy, User, X } from 'lucide-react';
import { useApi } from '../../../lib/hooks';
import { usePageTitle } from '../../../lib/pageTitle';
import { Button, EmptyState, PILL_PICK, PillPagination, SearchInput, cn } from '../../../components/ui';
import { PickList } from '../../../components/PickList';
import { useSportIcon } from '../../../features/personal/SportFilter';
import { ORG_CARD } from '../../../features/organization/OrgParts';
import { GenerateModal } from './GenerateModal';
import { useOrgArchived } from '../../../lib/useOrgArchived';
import { CertStatus, openDoc, shortDate, whenish, type Cert, type Template } from './shared';

// The Issued Register: the answer to "did we issue this, and is it still good?".

interface Champ { id: string; name: string }
interface RegisterResponse {
  rows: Cert[];
  page: { page: number; page_size: number; matching: number; pages: number };
  summary: { total: number; live: number; revoked: number; verification_scans: number };
  /** Every sport in the register, not just this page. Older servers omit it. */
  sports?: string[];
}

const PAGE_SIZE = 25;
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'live', label: 'Live' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'superseded', label: 'Superseded' },
];
/** Row stripe and seal tint by status, so a withdrawn one stands out in a long list. */
const STATUS_TONE: Record<string, { stripe: string; seal: string }> = {
  verified: { stripe: 'bg-emerald-500', seal: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300' },
  issued: { stripe: 'bg-sky-500', seal: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300' },
  withdrawn: { stripe: 'bg-rose-500', seal: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300' },
  superseded: { stripe: 'bg-amber-400', seal: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300' },
};
const COLS = 'lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_7.5rem_8.5rem_5.5rem]';
const HEAD = [
  { label: 'Recipient', Icon: User },
  { label: 'Event', Icon: Trophy },
  { label: 'Issued', Icon: CalendarDays },
  { label: 'Status', Icon: ShieldCheck },
  { label: 'Open', Icon: ExternalLink, right: true },
];
const initialsOf = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

export function IssuedRegisterPage() {
  usePageTitle('Issued register');
  const { orgId } = useParams();
  const iconOf = useSportIcon();
  const [q, setQ] = useState('');
  const [sport, setSport] = useState('');
  const [champ, setChamp] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [gen, setGen] = useState(false);
  const { archived, title: archivedTitle } = useOrgArchived(orgId);

  // One query string for the table and the export, so the CSV is exactly what is on
  // screen. An Export button that quietly ignores the filters is a trap.
  const filters = useMemo(() => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (sport) p.set('sport', sport);
    if (champ) p.set('championship_id', champ);
    if (status) p.set('status', status);
    return p;
  }, [q, sport, champ, status]);

  const listParams = new URLSearchParams(filters);
  listParams.set('page', String(page + 1));
  listParams.set('page_size', String(PAGE_SIZE));

  const registerPath = orgId ? `/organizations/${orgId}/certificates?${listParams}` : null;
  const register = useApi<RegisterResponse>(registerPath);
  const templates = useApi<{ rows: Template[] }>(orgId ? `/organizations/${orgId}/certificate-templates` : null);
  const champs = useApi<Champ[]>('/championships/mine');

  // The sport list comes from what has actually been issued, not the global catalogue -
  // a filter offering forty sports that return nothing is not a filter. The server sends
  // the whole register's list; the page's own rows are only a fallback for older servers.
  const sports = useMemo(
    () => register.data?.sports ?? [...new Set((register.data?.rows ?? []).map((r) => r.sport).filter(Boolean) as string[])].sort(),
    [register.data],
  );

  const reset = (fn: () => void) => { fn(); setPage(0); };
  const clearAll = () => reset(() => { setQ(''); setSport(''); setChamp(''); setStatus(''); });
  const filtered = filters.toString() !== '';
  const p = register.data?.page;
  const s = register.data?.summary;
  const rows = register.data?.rows ?? [];
  const exportCsv = () => openDoc(
    `/organizations/${orgId}/certificates/export?${filters}`,
    { download: `certificates-${new Date().toISOString().slice(0, 10)}.csv` },
  );

  return (
    <div className="space-y-4 pb-16">
      {/* An inner page of Certificates: a slim header (back, title, actions), no hero. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link to={`/organizations/${orgId}/certificates`} aria-label="Back to Certificates" title="Back to Certificates"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
          <ChevronLeft size={17} aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">Issued register</h1>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            {s ? `${s.total} issued · ${s.live} valid · ${s.revoked} withdrawn` : 'Every certificate ever issued, including withdrawn ones'}
          </p>
        </div>
        <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&>*]:justify-center">
          {/* Pills, to match the search and pickers below. */}
          <button type="button" onClick={exportCsv} title="Download what is on screen as a CSV"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
            <Download size={14} aria-hidden />Export
          </button>
          <button type="button" disabled={archived} title={archivedTitle} onClick={() => setGen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">
            <Sparkles size={14} aria-hidden />Generate
          </button>
        </div>
      </div>

      {/* Filters: pill search plus styled pickers; two pickers to a row on phones. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-64"><SearchInput pill value={q} onChange={(v) => reset(() => setQ(v))} placeholder="Search name or serial..." className="w-full" /></div>
        <PickList className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-40 sm:flex-none sm:basis-auto')} ariaLabel="Filter by sport" value={sport}
          onChange={(v) => reset(() => setSport(v))} options={[{ value: '', label: 'All sports' }, ...sports.map((x) => ({ value: x, label: x }))]} />
        <PickList className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-48 sm:flex-none sm:basis-auto')} ariaLabel="Filter by event" value={champ}
          onChange={(v) => reset(() => setChamp(v))} options={[{ value: '', label: 'All events' }, ...(champs.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <PickList className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-40 sm:flex-none sm:basis-auto')} ariaLabel="Filter by status" value={status}
          onChange={(v) => reset(() => setStatus(v))} options={STATUS_OPTIONS} />
        {filtered && (
          <button type="button" onClick={clearAll}
            className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700 max-sm:flex-1 max-sm:justify-center">
            <X size={12} strokeWidth={2.75} aria-hidden />Clear
          </button>
        )}
      </div>

      <section className={ORG_CARD}>
        {register.isLoading ? <RegisterSkeleton /> : rows.length === 0 ? (
          <EmptyState bare
            icon={<FileText size={26} />}
            title={filtered ? 'Nothing matches those filters' : 'Nothing issued yet'}
            description={filtered ? 'Clear a filter to widen the search.' : 'Certificates are generated from locked results - never typed in by hand.'}
            action={filtered
              ? <Button variant="ghost" onClick={clearAll}>Clear filters</Button>
              : <Button disabled={archived} title={archivedTitle} onClick={() => setGen(true)}><Sparkles size={15} aria-hidden />Generate certificates</Button>}
          />
        ) : (
          <>
            {/* Column header: icon + label, on a soft org tint. */}
            <div className={cn('grid items-center gap-x-4 border-b border-brand-100 bg-gradient-to-r from-brand-50/80 to-white py-3 pl-5 pr-4 max-lg:hidden dark:border-brand-500/20 dark:from-brand-500/10 dark:to-slate-900', COLS)}>
              {HEAD.map((h) => (
                <span key={h.label} className={cn('inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.12em] text-brand-700/80 dark:text-brand-200/80', h.right && 'justify-end')}>
                  <h.Icon size={12} aria-hidden />{h.label}
                </span>
              ))}
            </div>
            {/* Phones: a thick band between rows so each certificate reads as its own block. */}
            <ul className="divide-y divide-slate-200 max-lg:divide-y-[6px] max-lg:divide-slate-100 dark:divide-slate-800 max-lg:dark:divide-slate-950">
              {rows.map((c, i) => {
                const tone = STATUS_TONE[c.status] ?? STATUS_TONE.issued;
                const to = `/organizations/${orgId}/certificates/${c.id}`;
                const d = new Date(c.issued_at);
                return (
                  <li key={c.id} className={cn('group relative grid items-center gap-x-4 gap-y-2.5 py-3.5 pl-5 pr-4 transition max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:gap-x-2 hover:bg-brand-50/50 dark:hover:bg-brand-500/5', COLS, i % 2 === 1 && 'lg:bg-slate-50/50 lg:dark:bg-slate-800/10')}>
                    <span className={cn('absolute inset-y-2 left-0 w-[3px] rounded-r-full transition-all group-hover:w-1', tone.stripe)} aria-hidden />
                    {/* Recipient: initials on a status-tinted tile with a seal badge, serial as a chip. */}
                    <Link to={to} className="flex min-w-0 items-center gap-3 max-lg:col-span-2 max-lg:pr-24">
                      <span className="relative shrink-0">
                        <span className={cn('grid h-10 w-10 place-items-center rounded-xl text-xs font-black', tone.seal)} aria-hidden>{initialsOf(c.recipient_name)}</span>
                        <span className={cn('absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full text-white ring-2 ring-white dark:ring-slate-900', tone.stripe)} aria-hidden><Award size={11} /></span>
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">{c.recipient_name}</span>
                        <span className="mt-0.5 inline-block max-w-full truncate rounded-md bg-slate-100 px-1.5 py-px font-mono text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{c.serial}</span>
                      </span>
                    </Link>
                    {/* Event, with the sport as a chip. */}
                    <span className="min-w-0 max-lg:pl-[3.25rem]">
                      <span className="block truncate text-[13px] font-bold text-slate-800 dark:text-slate-100" title={c.championships?.name ?? undefined}>{c.championships?.name ?? '-'}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1.5">
                        {c.sport
                          ? <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"><span aria-hidden>{iconOf(c.sport)}</span>{c.sport}</span>
                          // No sport: an event role (organising, officiating), so name the role, not 'All sports'.
                          : <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-200 dark:ring-violet-500/30" title="Not tied to one sport"><BadgeCheck size={11} className="shrink-0" aria-hidden />{c.title ?? 'Event role'}</span>}
                        <span className="text-[11px] text-slate-400 lg:hidden">{shortDate(c.issued_at)}</span>
                      </span>
                    </span>
                    {/* Date block: day and month bold, then year and how long ago. */}
                    <span className="max-lg:hidden">
                      <span className="block text-[13px] font-bold tabular-nums text-slate-800 dark:text-slate-100">{d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                      <span className="block text-[11px] tabular-nums text-slate-400">{d.getFullYear()} · {whenish(c.issued_at)}</span>
                    </span>
                    {/* Status, with how often it has been checked. */}
                    <span className="max-lg:absolute max-lg:right-4 max-lg:top-3.5 lg:space-y-1">
                      <CertStatus status={c.status} />
                      <span className="flex items-center gap-1 text-[11px] text-slate-400 max-lg:hidden">
                        <ScanLine size={11} aria-hidden />{c.scans ? `Scanned ${c.scans}×` : 'Not scanned yet'}
                      </span>
                    </span>
                    {/* Open and Details joined into one pill. */}
                    <span className="flex items-center justify-end max-lg:self-end">
                      <span className="inline-flex overflow-hidden rounded-full bg-white shadow-sm ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                        <button type="button" onClick={() => openDoc(`/certificates/${c.id}/render`)} title="Open the certificate" aria-label={`Open ${c.serial}`}
                          className="inline-flex h-8 items-center gap-1 px-2.5 text-xs font-bold text-brand-700 transition hover:bg-brand-600 hover:text-white dark:text-brand-200">
                          <ExternalLink size={13} aria-hidden /><span className="sr-only">Open</span>
                        </button>
                        <span className="w-px bg-slate-200 dark:bg-slate-700" aria-hidden />
                        <Link to={to} title="Details" aria-label={`Details for ${c.serial}`}
                          className="inline-flex h-8 items-center gap-0.5 px-2.5 text-xs font-bold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white">
                          <span className="sr-only">Details</span><ChevronRight size={15} aria-hidden />
                        </Link>
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>
      {p && p.pages > 1 && <PillPagination page={page} pageCount={p.pages} total={p.matching} pageSize={p.page_size} onPage={setPage} noun="certificate" />}

      {gen && orgId && (
        <GenerateModal orgId={orgId} templates={templates.data?.rows ?? []} templatesLoading={!templates.data} onClose={() => setGen(false)} invalidate={[registerPath]} />
      )}
    </div>
  );
}

function RegisterSkeleton() {
  const bar = 'animate-pulse rounded bg-slate-100 dark:bg-slate-800';
  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800" aria-label="Loading the register">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-5 py-3">
          <span className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
          <span className="flex-1 space-y-2"><span className={cn('block h-3.5 w-1/3', bar)} /><span className={cn('block h-2.5 w-1/4', bar)} /></span>
          <span className={cn('h-5 w-20 rounded-full', bar)} />
        </div>
      ))}
    </div>
  );
}
