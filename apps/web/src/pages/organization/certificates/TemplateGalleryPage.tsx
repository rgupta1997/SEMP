import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight, BadgeCheck, Check, ChevronLeft, Lock, Palette, PenLine, Plus, Sparkles, Stamp,
} from 'lucide-react';
import { useApi, useApiMutation } from '../../../lib/hooks';
import { api } from '../../../lib/api';
import { usePageTitle } from '../../../lib/pageTitle';
import { cn, toast } from '../../../components/ui';
import { ORG_CARD, ORG_PINSTRIPE } from '../../../features/organization/OrgParts';
import { FitPreview, type Preset, type Template } from './shared';
import { useOrgArchived } from '../../../lib/useOrgArchived';

// The Template Gallery.
//
// Every preview is a live render of the design at print geometry, not a screenshot -
// so a template cannot look one way here and another way on the page somebody signs.
// The page also has to teach the idea: a design is copied into a template you own,
// and certificates are frozen from that template the moment they are generated.

/** The three-step idea, said once at the top. */
const STEPS = [
  { Icon: Palette, title: 'Pick a design', text: 'Start from a ready layout in the library below.' },
  { Icon: PenLine, title: 'Make it yours', text: 'Your copy becomes a template: set the wording and colour.' },
  { Icon: Stamp, title: 'Generate', text: 'Certificates are made from locked results and never change after.' },
] as const;

export function TemplateGalleryPage() {
  usePageTitle('Certificate templates');
  const { orgId } = useParams();
  const nav = useNavigate();
  const [category, setCategory] = useState('');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const { archived, title: archivedTitle } = useOrgArchived(orgId);

  const templatesPath = orgId ? `/organizations/${orgId}/certificate-templates` : null;
  const templates = useApi<{ rows: Template[] }>(templatesPath);
  const presets = useApi<{ rows: Preset[] }>(orgId ? `/organizations/${orgId}/certificate-presets` : null);

  const adopt = useApiMutation(
    (body: { preset_id: string }) => api('POST', `${templatesPath}/from-preset`, body),
    [templatesPath],
  );

  const allPresets = presets.data?.rows ?? [];
  const mine = templates.data?.rows ?? [];
  const catOf = (t: Template) => allPresets.find((p) => p.id === t.design?.layout)?.category ?? 'Custom';
  const presetName = (t: Template) => allPresets.find((p) => p.id === t.design?.layout)?.name;
  // Your copy of a design, if you have one: the library offers to open it instead of adding again.
  const copyOf = (p: Preset) => mine.find((t) => t.design?.layout === p.id);

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of allPresets) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [allPresets]);
  const shown = allPresets.filter((p) => !category || p.category === category);
  const picked = shown.find((p) => p.id === pickedId) ?? shown.find((p) => !p.in_use) ?? shown[0];

  const featured = mine.find((t) => t.is_default) ?? mine[0];
  const others = mine.filter((t) => t !== featured);
  const base = `/organizations/${orgId}/certificates/templates`;

  const onAdopt = async (p: Preset) => {
    try {
      const row = await adopt.mutateAsync({ preset_id: p.id }) as Template;
      toast.success(`${p.name} added`, 'Edit the wording and colour from its preview.');
      nav(`${base}/${row.id}`);
    } catch (e: any) { toast.error('Could not add the design', e?.message); }
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Slim header: an inner page of Certificates. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link to={`/organizations/${orgId}/certificates`} aria-label="Back to Certificates" title="Back to Certificates"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
          <ChevronLeft size={17} aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">Certificate templates</h1>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">What a certificate says and how it looks. Every preview here is the real render.</p>
        </div>
      </div>

      {/* ---- how it works: design -> template -> certificate ---- */}
      <ol className="grid grid-cols-3 gap-2" aria-label="How templates work">
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 max-sm:flex-col max-sm:items-center max-sm:gap-1.5 max-sm:p-2.5 max-sm:text-center dark:border-slate-800 dark:bg-slate-900">
            <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200" aria-hidden>
              <s.Icon size={18} />
              <span className="absolute -left-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-brand-600 text-[10px] font-black text-white ring-2 ring-white dark:ring-slate-900">{i + 1}</span>
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-black text-slate-900 max-sm:text-[11px] max-sm:leading-tight dark:text-slate-100">{s.title}</span>
              <span className="block text-xs leading-snug text-slate-500 max-sm:hidden dark:text-slate-400">{s.text}</span>
            </span>
            {i < STEPS.length - 1 && (
              <span className="absolute -right-[13px] top-1/2 z-10 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full bg-white text-brand-600 shadow-sm ring-1 ring-slate-200 max-sm:-right-[11px] max-sm:h-5 max-sm:w-5 dark:bg-slate-900 dark:ring-slate-700" aria-hidden>
                <ArrowRight size={12} strokeWidth={2.75} />
              </span>
            )}
          </li>
        ))}
      </ol>

      {/* ---- your templates: the default as a showcase, the rest beside it ---- */}
      <section className="space-y-3">
        <Heading eyebrow="Ready to use" title="Your templates" sub="These are what you pick from when generating certificates." count={templates.data ? mine.length : null} />
        {templates.isLoading ? <div className={cn(ORG_CARD, 'h-72 animate-pulse')} /> : !featured ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white/60 px-4 py-10 text-center dark:border-slate-700 dark:bg-slate-900/40">
            <Palette size={26} className="text-slate-300 dark:text-slate-600" aria-hidden />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">No templates yet</p>
            <p className="max-w-sm text-xs text-slate-500 dark:text-slate-400">Choose a design from the library below. It is copied here as your own template.</p>
          </div>
        ) : (
          <div className={cn(ORG_CARD, 'grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]')}>
            <Link to={`${base}/${featured.id}`} className="group block" aria-label={`Open ${featured.name}`}>
              <FitPreview path={`/certificate-templates/${featured.id}/preview?bare=1`} pad="p-5 sm:p-8" className="h-full transition group-hover:from-brand-50 group-hover:to-white dark:group-hover:from-brand-500/10" />
            </Link>
            <div className="flex flex-col border-slate-100 max-lg:border-t lg:border-l dark:border-slate-800">
              <div className="space-y-3 p-5">
                <div className="flex flex-wrap items-center gap-2">
                  {featured.is_default && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <BadgeCheck size={11} aria-hidden />Default
                    </span>
                  )}
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">{catOf(featured)}</span>
                </div>
                <div>
                  <h3 className="text-xl font-black tracking-tight text-slate-900 dark:text-slate-100">{featured.name}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {presetName(featured) ? `From the ${presetName(featured)} design · ` : ''}used for {featured.used_count} {featured.used_count === 1 ? 'certificate' : 'certificates'}
                  </p>
                </div>
                <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <li className="flex gap-2"><PenLine size={13} className="mt-px shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />Change the wording and colour any time.</li>
                  <li className="flex gap-2"><Lock size={13} className="mt-px shrink-0 text-amber-500" aria-hidden />Certificates already generated keep the look they were made with.</li>
                </ul>
                <Link to={`${base}/${featured.id}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700">
                  <PenLine size={14} aria-hidden />Edit this template
                </Link>
              </div>
              {others.length > 0 && (
                <div className="mt-auto border-t border-slate-100 dark:border-slate-800">
                  <div className="px-5 pb-1 pt-3 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Also yours</div>
                  <ul className="max-h-64 overflow-y-auto pb-2">
                    {others.map((t) => (
                      <li key={t.id}>
                        <Link to={`${base}/${t.id}`} className="group flex items-center gap-3 px-5 py-2 transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <span className="w-20 shrink-0 overflow-hidden rounded-md"><FitPreview path={`/certificate-templates/${t.id}/preview?bare=1`} pad="p-0" /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">{t.name}</span>
                            <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{catOf(t)} · used {t.used_count}×</span>
                          </span>
                          <ArrowRight size={14} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ---- the design library: one big stage, a strip to choose from ---- */}
      <section id="designs" className="scroll-mt-4 space-y-3">
        <Heading eyebrow="Start something new" title="Design library" sub="Copied into your templates when you use one, so editing it never changes an issued certificate." count={presets.data ? allPresets.length : null} />

        {categories.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]" role="group" aria-label="Design category">
            {[['', allPresets.length] as const, ...categories].map(([c, n]) => {
              const on = category === c;
              return (
                <button key={c || 'all'} type="button" aria-pressed={on} onClick={() => { setCategory(c); setPickedId(null); }}
                  className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold ring-1 transition',
                    on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-200 hover:ring-brand-300 hover:text-brand-700 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}>
                  {c || 'All designs'}<span className={cn('rounded-full px-1.5 text-[10px] tabular-nums', on ? 'bg-white/20' : 'bg-slate-100 dark:bg-slate-800')}>{n}</span>
                </button>
              );
            })}
          </div>
        )}

        {presets.isLoading ? <div className={cn(ORG_CARD, 'h-80 animate-pulse')} /> : !picked ? null : (
          <div className="relative overflow-hidden rounded-3xl bg-brand-900 text-white shadow-lg shadow-brand-900/20">
            <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
            <div className="relative grid grid-cols-[minmax(0,1fr)] gap-5 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-center">
              <div className="rounded-2xl bg-white/10 p-3 ring-1 ring-white/15 sm:p-5">
                <FitPreview key={picked.id} path={`/organizations/${orgId}/certificate-presets/${picked.id}/preview?bare=1`} pad="p-0" className="!bg-none" />
              </div>
              <div className="space-y-3">
                <span className="inline-block rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-brand-100">{picked.category}</span>
                <h3 className="text-2xl font-black tracking-tight">{picked.name}</h3>
                <p className="text-sm text-brand-100/85">{picked.blurb}</p>
                {copyOf(picked) ? (
                  <div className="space-y-2">
                    <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-200"><Check size={14} aria-hidden />Already in your templates as "{copyOf(picked)!.name}"</p>
                    <div><Link to={`${base}/${copyOf(picked)!.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] font-bold text-white ring-1 ring-white/20 transition hover:bg-white/20">Open your copy<ArrowRight size={14} aria-hidden /></Link></div>
                  </div>
                ) : (
                  <button type="button" onClick={() => onAdopt(picked)} disabled={adopt.isPending || archived} title={archivedTitle}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-5 text-sm font-bold text-brand-800 shadow-lg shadow-black/20 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50 max-sm:w-full max-sm:justify-center">
                    {adopt.isPending ? <Sparkles size={15} className="animate-pulse" aria-hidden /> : <Plus size={15} strokeWidth={2.75} aria-hidden />}Use this design
                  </button>
                )}
              </div>
            </div>

            {/* The strip: every design in the category; the picked one is lit. */}
            <div className="relative flex gap-3 overflow-x-auto border-t border-white/10 bg-black/15 p-3 [scrollbar-width:thin] sm:px-6">
              {shown.map((p) => {
                const on = p.id === picked.id;
                return (
                  <button key={p.id} type="button" onClick={() => setPickedId(p.id)} aria-pressed={on} title={p.name}
                    className={cn('group relative w-36 shrink-0 rounded-xl p-1.5 text-left transition', on ? 'bg-white/15 ring-2 ring-white' : 'ring-1 ring-white/10 hover:bg-white/10 hover:ring-white/30')}>
                    <span className="block overflow-hidden rounded-lg"><FitPreview path={`/organizations/${orgId}/certificate-presets/${p.id}/preview?bare=1`} pad="p-0" /></span>
                    <span className="mt-1.5 flex items-center gap-1 px-0.5">
                      <span className="min-w-0 flex-1 truncate text-[11px] font-bold text-white">{p.name}</span>
                      {copyOf(p) && <span className="shrink-0 rounded-full bg-emerald-400/25 px-1.5 text-[9px] font-black uppercase text-emerald-200">Added</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Heading({ eyebrow, title, sub, count }: { eyebrow: string; title: string; sub: string; count: number | null }) {
  return (
    <div>
      <div className="text-[10px] font-black uppercase tracking-[0.16em] text-brand-600 dark:text-brand-300">{eyebrow}</div>
      <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">
        {title}{count !== null && <span className="rounded-full bg-slate-100 px-2 text-[11px] font-black tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{count}</span>}
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">{sub}</p>
    </div>
  );
}
