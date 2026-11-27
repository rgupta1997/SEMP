import { useRef, useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, CheckCircle2, Download, FileSpreadsheet, KeyRound, Loader2, RefreshCw, ShieldAlert, Upload, X,
} from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useWorkspace } from '../../lib/useWorkspace';
import { CapabilityLock } from '../../components/CapabilityLock';
import { downloadCsvTemplate, matrixToRows, readFileToMatrix, type ImportColumn } from '../../lib/import';
import { useOrgUnits } from '../../lib/units';
import { cn, toast } from '../../components/ui';
import { ORG_CARD, ORG_ICON_TILE, OrgCardHead } from '../../features/organization/OrgParts';

// Bulk-import the student roll (J1-E5).
//
// Validate first, always. The import button does not exist until a dry run has
// come back, because the whole point of the epic is that a coordinator fixes a
// 2,000-row spreadsheet BEFORE committing it rather than discovering the
// problems afterwards. The server re-validates on apply regardless - this is the
// affordance, not the guarantee.

const COLUMNS: ImportColumn[] = [
  { key: 'name', aliases: ['full name', 'student name'] },
  { key: 'email', aliases: ['email address', 'e-mail'] },
  { key: 'phone', aliases: ['mobile', 'phone number', 'contact'] },
  { key: 'programme', aliases: ['program', 'course', 'department'] },
  { key: 'batch', aliases: ['year', 'batch year', 'class'] },
  { key: 'member_code', aliases: ['roll number', 'roll no', 'student id', 'code'] },
  { key: 'gender', aliases: ['sex'] },
  { key: 'date_of_birth', aliases: ['dob', 'birth date'] },
  { key: 'scholarship', aliases: ['scholarship status', 'aided'] },
];

const TEMPLATE_HEADERS = COLUMNS.map((c) => c.key);
// Only ever shown when the org has genuinely built no structure yet - a name
// invented here would otherwise be indistinguishable from a real one, and get
// rejected the exact same way ("No campus called X exists") the moment someone
// followed the example instead of reading past it.
const PLACEHOLDER_CAMPUS = 'Computer Science';
const PLACEHOLDER_BATCH = '2024';
// A real date is often silently rewritten by spreadsheet apps into the local format
// on save, which then fails the YYYY-MM-DD check. Appending the format reminder makes
// the cell plain text, so it survives editing exactly as written.
const SAMPLE_DOB = '2005-04-03 (YYYY-MM-DD)';
// Kept for aggregate reporting only, never shown against a name (J1-E5-S4).
const SENSITIVE = new Set(['gender', 'date_of_birth', 'scholarship']);

interface RowResult {
  index: number;
  verdict: 'create' | 'match' | 'update' | 'reject';
  message: string;
  name: string | null;
  email: string | null;
  phone: string | null;
}
interface Credential { name: string; email: string; phone: string | null; password: string }

interface Report {
  rows: RowResult[];
  summary: { total: number; create: number; match: number; update: number; reject: number };
  applied?: number;
  /** Sign-ins for accounts this import created. Returned once, never stored. */
  credentials?: Credential[];
}

type Verdict = RowResult['verdict'];
/** Each outcome's label, tile tint and row stripe. */
const VERDICT: Record<Verdict, { label: string; tile: string; stripe: string; pill: string }> = {
  create: { label: 'New', tile: 'text-emerald-600 dark:text-emerald-400', stripe: 'bg-emerald-500', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30' },
  match: { label: 'Matched', tile: 'text-sky-600 dark:text-sky-400', stripe: 'bg-sky-500', pill: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30' },
  update: { label: 'Update', tile: 'text-amber-600 dark:text-amber-400', stripe: 'bg-amber-500', pill: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30' },
  reject: { label: 'Rejected', tile: 'text-rose-600 dark:text-rose-400', stripe: 'bg-rose-500', pill: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-500/30' },
};

const PILL_PRIMARY = 'inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-[13px] font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_GHOST = 'inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-bold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-800';

export function RollImportPage() {
  const { orgId } = useParams();
  const ws = useWorkspace();
  const { flat: unitsFlat } = useOrgUnits(orgId);
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [show, setShow] = useState<Verdict | 'all'>('all');

  const reset = () => { setReport(null); setApplied(false); setShow('all'); };
  const back = `/organizations/${orgId}/students`;

  // The template's own campus/department when this org has built its structure, so the
  // example names something that actually exists here.
  const sampleCampus = unitsFlat.find((u) => u.type === 'campus')?.name ?? PLACEHOLDER_CAMPUS;
  const sampleDept = unitsFlat.find((u) => u.type === 'department')?.name ?? PLACEHOLDER_BATCH;
  const templateSample = [[
    'Asha Rao', 'asha@iimb.ac.in', '9876543210', sampleCampus, sampleDept, 'CS-2024-017',
    'female', SAMPLE_DOB, 'yes',
  ]];
  const downloadTemplate = () => downloadCsvTemplate('student-roll-template.csv', TEMPLATE_HEADERS, templateSample);

  const onFile = async (file: File) => {
    try {
      const parsed = matrixToRows(await readFileToMatrix(file), COLUMNS);
      // Blank trailing lines are what a spreadsheet leaves behind; rejecting
      // them as "name required" would bury the real problems.
      const meaningful = parsed.filter((r) => Object.values(r).some((v) => v.trim()));
      setRows(meaningful);
      setFileName(file.name);
      reset();
      if (meaningful.length === 0) toast.error('That file has no data rows.');
    } catch (e: any) {
      toast.error(e?.message ?? 'Could not read that file');
    }
  };
  const clearFile = () => { setRows([]); setFileName(null); reset(); };
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDragging(false);
    const f = e.dataTransfer.files?.[0]; if (f) onFile(f);
  };

  const run = async (apply: boolean) => {
    setBusy(true);
    try {
      const path = `/organizations/${orgId}/people/import${apply ? '' : '/validate'}`;
      const res = await api<Report>('POST', path, { rows });
      setReport(res);
      if (apply) {
        setApplied(true);
        const made = res.credentials?.length ?? 0;
        toast.success(
          `Imported ${res.applied ?? 0} ${res.applied === 1 ? 'person' : 'people'}`,
          made > 0 ? `${made} new sign-in${made === 1 ? '' : 's'} to share - download them before leaving.` : undefined,
        );
      }
    } catch (e: any) {
      toast.error(e instanceof ApiError ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  const importable = report ? report.summary.total - report.summary.reject : 0;
  const credentials = report?.credentials ?? [];
  const step = applied ? 4 : report ? 3 : rows.length ? 2 : 1;
  const shownRows = report ? (show === 'all' ? report.rows : report.rows.filter((r) => r.verdict === show)) : [];

  // Same CSV writer as the template, so the file opens in the spreadsheet they started from.
  const downloadCredentials = () => downloadCsvTemplate(
    `${fileName?.replace(/\.[^.]+$/, '') || 'student-roll'}-sign-ins.csv`,
    ['name', 'email', 'phone', 'temporary_password'],
    credentials.map((c) => [c.name, c.email, c.phone ?? '', c.password]),
  );

  // The server refuses the import without this capability, so the picker is replaced
  // rather than left to fail on submit. Adding people one at a time is never gated.
  if (!ws.loading && !ws.granted.has('bulk_player_upload')) {
    return (
      <div className="space-y-5">
        <ImportHeader back={back} step={1} />
        <CapabilityLock capability="bulk_player_upload" />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12">
      <ImportHeader back={back} step={step} />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          {/* ---- 1. the file ---- */}
          <section className={ORG_CARD}>
            <OrgCardHead icon={Upload} title="1 · Upload your roll" sub="CSV or Excel. Column headers are matched by name, in any order." />
            <div className="p-4 sm:p-5">
              <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
              {fileName ? (
                <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200 dark:bg-slate-800/50 dark:ring-slate-700">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300" aria-hidden><FileSpreadsheet size={20} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-slate-900 dark:text-slate-100">{fileName}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400"><b className="tabular-nums text-slate-700 dark:text-slate-200">{rows.length}</b> {rows.length === 1 ? 'row' : 'rows'} read</span>
                  </span>
                  {!applied && (
                    <>
                      <button type="button" className={PILL_GHOST} onClick={() => fileRef.current?.click()}><RefreshCw size={14} aria-hidden />Replace</button>
                      <button type="button" onClick={clearFile} aria-label="Remove file" className="grid h-8 w-8 place-items-center rounded-full text-slate-400 transition hover:bg-white hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"><X size={16} /></button>
                    </>
                  )}
                </div>
              ) : (
                <button type="button" onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}
                  className={cn('flex w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition',
                    dragging ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-slate-200 bg-slate-50/60 hover:border-brand-300 hover:bg-brand-50/40 dark:border-slate-700 dark:bg-slate-800/30 dark:hover:border-brand-500/50')}>
                  <span className={cn(ORG_ICON_TILE, 'h-12 w-12 rounded-2xl')} aria-hidden><Upload size={22} /></span>
                  <span className="mt-3 text-sm font-black text-slate-900 dark:text-slate-100">Drop your file here, or <span className="text-brand-700 underline decoration-brand-300 underline-offset-2 dark:text-brand-300">browse</span></span>
                  <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">.csv, .xlsx or .xls - one person per row</span>
                </button>
              )}
            </div>
          </section>

          {/* ---- 2. the dry run ---- */}
          <section className={cn(ORG_CARD, step < 2 && 'opacity-60')}>
            <OrgCardHead icon={CheckCircle2} title="2 · Check what will happen" sub="A dry run. Nothing is written yet." />
            <div className="space-y-4 p-4 sm:p-5">
              {!report && (
                <button type="button" className={PILL_PRIMARY} disabled={rows.length === 0 || busy} onClick={() => run(false)}>
                  {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}
                  {busy ? 'Checking...' : rows.length ? `Check ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}` : 'Upload a file first'}
                </button>
              )}

              {report && (
                <>
                  {/* Outcome tiles double as filters for the list below. */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    <Tile label="Rows" value={report.summary.total} active={show === 'all'} onClick={() => setShow('all')} />
                    {(['create', 'match', 'update', 'reject'] as Verdict[]).map((v) => (
                      <Tile key={v} label={VERDICT[v].label} value={report.summary[v]} tone={VERDICT[v].tile} active={show === v}
                        onClick={() => setShow(show === v ? 'all' : v)} />
                    ))}
                  </div>

                  <div className="max-h-[26rem] overflow-auto rounded-xl ring-1 ring-slate-200 dark:ring-slate-700">
                    {shownRows.length === 0 ? (
                      <p className="px-4 py-6 text-center text-sm text-slate-500">No rows with this outcome.</p>
                    ) : (
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                        {shownRows.map((r) => (
                          <li key={r.index} className={cn('relative grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-2.5 pl-4 pr-3 sm:grid-cols-[3rem_minmax(0,1.2fr)_6rem_minmax(0,1.5fr)] sm:items-center', r.verdict === 'reject' && 'bg-rose-50/40 dark:bg-rose-500/5')}>
                            <span className={cn('absolute inset-y-0 left-0 w-[3px]', VERDICT[r.verdict].stripe)} aria-hidden />
                            <span className="text-[11px] font-bold tabular-nums text-slate-400">Row {r.index + 2}</span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-bold text-slate-800 dark:text-slate-100">{r.name ?? '-'}</span>
                              <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{[r.email, r.phone].filter(Boolean).join(' · ') || 'No contact'}</span>
                            </span>
                            <span className="col-start-2 sm:col-start-auto"><span className={cn('inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', VERDICT[r.verdict].pill)}>{VERDICT[r.verdict].label}</span></span>
                            <span className={cn('col-start-2 text-xs sm:col-start-auto', r.verdict === 'reject' ? 'font-semibold text-rose-700 dark:text-rose-300' : 'text-slate-500 dark:text-slate-400')}>{r.message}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </div>
          </section>

          {/* ---- 3. commit: only reachable once a dry run exists ---- */}
          {report && !applied && (
            <section className={cn(ORG_CARD, 'relative')}>
              <span className="absolute inset-x-0 top-0 h-1 bg-brand-600" aria-hidden />
              <div className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">3 · Import</h2>
                  <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
                    <b className="tabular-nums">{importable}</b> {importable === 1 ? 'row' : 'rows'} will be imported
                    {report.summary.reject > 0 && <> · <span className="font-semibold text-rose-600 dark:text-rose-400">{report.summary.reject} rejected</span> {report.summary.reject === 1 ? 'row is' : 'rows are'} skipped - fix and upload again</>}.
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Everyone imported is added as <b>verified</b>, since this is your own roll. Running the same file again changes nothing.</p>
                </div>
                <button type="button" className={cn(PILL_PRIMARY, 'px-5 py-2.5')} disabled={busy || importable === 0} onClick={() => run(true)}>
                  {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Check size={15} strokeWidth={3} aria-hidden />}
                  {busy ? 'Importing...' : `Import ${importable} ${importable === 1 ? 'person' : 'people'}`}
                </button>
              </div>
            </section>
          )}

          {applied && report && (
            <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500 text-white shadow-sm" aria-hidden><Check size={20} strokeWidth={3} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black text-emerald-900 dark:text-emerald-100">Imported {report.applied} {report.applied === 1 ? 'person' : 'people'}</p>
                {report.summary.reject > 0 && <p className="text-xs text-emerald-800/80 dark:text-emerald-200/80">{report.summary.reject} rejected {report.summary.reject === 1 ? 'row was' : 'rows were'} not imported.</p>}
              </div>
              <button type="button" className={PILL_GHOST} onClick={clearFile}><Upload size={14} aria-hidden />Import another</button>
              <Link to={back} className={PILL_PRIMARY}>Go to People</Link>
            </section>
          )}

          {/* Shown once and never again - the passwords are not stored readably. Leaving
              without downloading means resetting them one at a time, so the warning is blunt. */}
          {applied && credentials.length > 0 && (
            <section className={cn(ORG_CARD, 'relative')}>
              <span className="absolute inset-x-0 top-0 h-1 bg-amber-500" aria-hidden />
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300" aria-hidden><KeyRound size={17} /></span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Sign-ins for {credentials.length} new {credentials.length === 1 ? 'account' : 'accounts'}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Shown only now - once you leave this page they can't be retrieved, only reset.</p>
                </div>
                <button type="button" className={PILL_PRIMARY} onClick={downloadCredentials}><Download size={14} aria-hidden />Download CSV</button>
              </div>
              <div className="space-y-3 p-4 sm:p-5">
                <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                  <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
                  <span>Each person is asked to choose their own password the first time they sign in. Until they do, anyone who knows their name and phone number can work out this one - so hand them out directly rather than posting the list somewhere shared.</span>
                </p>
                <div className="max-h-80 overflow-auto rounded-xl ring-1 ring-slate-200 dark:ring-slate-700">
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {credentials.map((c) => (
                      <li key={c.email} className="grid gap-x-3 gap-y-0.5 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_9rem] sm:items-center">
                        <span className="truncate text-sm font-bold text-slate-800 dark:text-slate-100">{c.name}</span>
                        <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">{c.email}{c.phone ? ` · ${c.phone}` : ''}</span>
                        <span className="w-fit rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-100">{c.password}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* ---- the guide: template, columns and rules ---- */}
        <aside className="min-w-0 space-y-5 lg:sticky lg:top-4">
          <section className={ORG_CARD}>
            <OrgCardHead icon={FileSpreadsheet} title="Template" sub="Start from ours to get the headers right" />
            <div className="space-y-4 p-4 sm:p-5">
              <button type="button" className={cn(PILL_PRIMARY, 'w-full')} onClick={downloadTemplate}><Download size={14} aria-hidden />Download template</button>
              <div>
                <div className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">Columns</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {TEMPLATE_HEADERS.map((h) => (
                    <span key={h} className={cn('rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ring-1',
                      h === 'name' ? 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30'
                        : SENSITIVE.has(h) ? 'bg-slate-50 text-slate-400 ring-slate-200 dark:bg-slate-800/60 dark:ring-slate-700'
                        : 'bg-white text-slate-600 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>{h}</span>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400"><b className="text-brand-700 dark:text-brand-300">name</b> is required. Greyed columns are optional and private.</p>
              </div>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <Rule>Headers are matched by name, so column order doesn't matter.</Rule>
                <Rule>Programmes and batches must already exist under Structure.</Rule>
                <Rule>Dates of birth are written YYYY-MM-DD.</Rule>
                <Rule>Blank rows at the end are ignored.</Rule>
              </ul>
            </div>
          </section>

          {/* Said before they upload, not after (J1-E5-S4). */}
          <section className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/30">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white text-slate-500 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700" aria-hidden><ShieldAlert size={15} /></span>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              <b className="text-slate-800 dark:text-slate-100">Private fields.</b> Gender, date of birth and scholarship status are optional and used for aggregate reporting only - never shown against a named person, in the directory, on a profile or in any export. "Prefer not to say" is kept as its own answer.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

const STEPS = ['Upload', 'Check', 'Import'];

/** Page header: back link, title and the three-step tracker. */
function ImportHeader({ back, step }: { back: string; step: number }) {
  return (
    <section className={cn(ORG_CARD, 'p-4 sm:p-5')}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn(ORG_ICON_TILE, 'h-11 w-11')} aria-hidden><FileSpreadsheet size={20} /></span>
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">Import players</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">Upload your roll, check the dry run, then import. Nothing is written until the last step.</p>
        </div>
        <Link to={back} className={PILL_GHOST}><ArrowLeft size={14} aria-hidden />People</Link>
      </div>
      <ol className="mt-4 grid grid-cols-3 gap-2">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const done = step > n;
          const current = step === n;
          return (
            <li key={label} className="flex items-center gap-2">
              <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black',
                done ? 'bg-emerald-500 text-white' : current ? 'bg-brand-600 text-white ring-4 ring-brand-100 dark:ring-brand-500/25' : 'bg-slate-100 text-slate-400 dark:bg-slate-800')}>
                {done ? <Check size={14} strokeWidth={3} /> : n}
              </span>
              <span className={cn('truncate text-xs font-bold', current ? 'text-slate-900 dark:text-slate-100' : done ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400')}>{label}</span>
              {n < STEPS.length && <span className={cn('h-0.5 min-w-4 flex-1 rounded-full', done ? 'bg-emerald-300 dark:bg-emerald-500/50' : 'bg-slate-200 dark:bg-slate-700')} aria-hidden />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Tile({ label, value, tone, active, onClick }: { label: string; value: number; tone?: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={cn('rounded-xl px-3 py-2.5 text-left ring-1 transition-colors',
        active ? 'bg-brand-50 ring-2 ring-brand-500 dark:bg-brand-500/15 dark:ring-brand-400' : 'bg-white ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:ring-slate-700 dark:hover:bg-slate-800/60')}>
      <span className={cn('block text-xl font-black leading-none tabular-nums', value > 0 && tone ? tone : 'text-slate-900 dark:text-slate-100')}>{value}</span>
      <span className="mt-1 block text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</span>
    </button>
  );
}

function Rule({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check size={13} strokeWidth={3} className="mt-0.5 shrink-0 text-emerald-500" aria-hidden />
      <span>{children}</span>
    </li>
  );
}
