import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BadgeCheck, Check, ChevronLeft, Lock, Medal, Paintbrush, Save, Signature, Trash2, Type, Upload, Users, X } from 'lucide-react';
import { CERTIFICATE_LAYOUT, CERTIFICATE_LAYOUT_LABEL, type RecipientCategory } from '@semp/shared';
import { useApi, useApiMutation } from '../../../lib/hooks';
import { api } from '../../../lib/api';
import { usePageTitle } from '../../../lib/pageTitle';
import { Input, Skeleton, Textarea, cn, confirmDialog, toast } from '../../../components/ui';
import { ORG_CARD } from '../../../features/organization/OrgParts';
import { FitPreview, type Template } from './shared';
import { useOrgArchived } from '../../../lib/useOrgArchived';

// A certificate template needs no upload infrastructure of its own: these are small,
// occasional images (a logo, a signature) so they're kept as data URIs right inside
// the design JSON, the same way the QR code already rides along in the rendered HTML.
const MAX_IMAGE_BYTES = 800 * 1024;

function readAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Small image picker: a thumbnail tile, then Upload/Replace and Remove pills. */
function ImageField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Please choose an image file'); return; }
    if (file.size > MAX_IMAGE_BYTES) { toast.error('That image is too large', 'Keep it under 800KB.'); return; }
    try { onChange(await readAsDataUri(file)); } catch { toast.error('Could not read that image'); }
  };
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
      {value
        ? <img src={value} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 bg-white object-contain dark:border-slate-700" />
        : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-dashed border-slate-300 text-slate-400 dark:border-slate-700" aria-hidden><Upload size={16} /></span>}
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-slate-800 dark:text-slate-200">{label}</div>
        <div className="truncate text-[11px] text-slate-500 dark:text-slate-400" title={hint}>{hint}</div>
      </div>
      <div className="flex shrink-0 gap-1">
        <button type="button" onClick={() => inputRef.current?.click()} className={PILL_SOFT}><Upload size={12} aria-hidden />{value ? 'Replace' : 'Upload'}</button>
        {value && <button type="button" onClick={() => onChange('')} aria-label={`Remove ${label.toLowerCase()}`} className={cn(PILL_SOFT, 'px-2')}><X size={12} aria-hidden /></button>}
      </div>
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={onPick} />
    </div>
  );
}

// Template preview and edit.
//
// The preview is the live render, refreshed after each save rather than after each
// keystroke: an institution is approving a document, and a preview that flickers as
// you type is a worse basis for approval than one that settles.

// Ids/names come from @semp/shared - same list presets.ts builds CERTIFICATE_PRESETS
// from, so a layout added there shows up here too.
const LAYOUTS = CERTIFICATE_LAYOUT.map((id) => ({ id, name: CERTIFICATE_LAYOUT_LABEL[id] }));
/** Quick accent picks; any colour still works through the picker and hex box. */
const SWATCHES = ['#0C5A63', '#8A6D2F', '#1E3A8A', '#9F1239', '#166534', '#6D28D9', '#C2410C', '#0F172A'];
const TABS = [
  { key: 'look', label: 'Look', Icon: Paintbrush },
  { key: 'wording', label: 'Wording', Icon: Type },
  { key: 'signature', label: 'Signature', Icon: Signature },
] as const;
type Tab = typeof TABS[number]['key'];
type Audience = Extract<RecipientCategory, 'winners' | 'participation'>;

const PILL_SOFT = 'inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold text-brand-700 ring-1 ring-brand-200 transition hover:bg-brand-50 dark:text-brand-200 dark:ring-brand-500/30 dark:hover:bg-brand-500/15';
const LABEL = 'text-[11px] font-black uppercase tracking-[0.12em] text-slate-400';

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1.5">
      <span className={LABEL}>{label}</span>
      {children}
      {hint && <span className="text-[11px] text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

export function TemplatePreviewPage() {
  const { orgId, templateId } = useParams();
  const nav = useNavigate();
  const templatesPath = orgId ? `/organizations/${orgId}/certificate-templates` : null;
  const { data, isLoading } = useApi<{ rows: Template[] }>(templatesPath);
  const tpl = data?.rows.find((t) => t.id === templateId);
  usePageTitle(tpl?.name ?? 'Template');

  const [form, setForm] = useState<{ name: string; design: Record<string, any> } | null>(null);
  // Bumped on save so the iframe refetches; without it the browser serves the render
  // it already has and the preview silently lies about what was just saved.
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState<Tab>('look');
  // Winners/awards render heading/body; every other category renders
  // generic_heading/generic_body. The wording tab and the preview share this switch,
  // so editing a wording shows that wording.
  const [audience, setAudience] = useState<Audience>('winners');

  useEffect(() => {
    if (tpl && !form) setForm({ name: tpl.name, design: { ...tpl.design } });
  }, [tpl, form]);

  const save = useApiMutation(
    (body: any) => api('PATCH', `/certificate-templates/${templateId}`, body),
    [templatesPath],
  );
  const remove = useApiMutation(
    () => api('DELETE', `/certificate-templates/${templateId}`),
    [templatesPath],
  );
  const { archived, title: archivedTitle } = useOrgArchived(orgId);

  if (isLoading || (tpl && !form)) return <Skeleton className="h-96" />;
  if (!tpl || !form) return null;

  const set = (k: string, v: string) => setForm((f) => ({ ...f!, design: { ...f!.design, [k]: v } }));
  const dirty = form.name !== tpl.name || JSON.stringify(form.design) !== JSON.stringify(tpl.design);
  const accent = form.design.accent ?? '#0C5A63';
  const generic = audience === 'participation';

  const onSave = async (extra: Record<string, unknown> = {}) => {
    try {
      await save.mutateAsync({ name: form.name, design: form.design, ...extra });
      setVersion((v) => v + 1);
      toast.success('Template saved');
    } catch (e: any) { toast.error('Could not save it', e?.message); }
  };

  const onDelete = async () => {
    const ok = await confirmDialog({
      title: `Archive ${tpl.name}?`,
      // Certificates already issued from it keep their own frozen copy of the facts,
      // so archiving a template never disturbs a document somebody is holding.
      message: tpl.used_count > 0
        ? `${tpl.used_count} certificate${tpl.used_count === 1 ? '' : 's'} were issued from it. Those are unaffected - they keep the wording they were issued with. You just cannot issue new ones from this template.`
        : 'It has not been used yet, so nothing is affected.',
      confirmLabel: 'Archive',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await remove.mutateAsync(undefined as any);
      toast.success(`${tpl.name} archived`);
      nav(`/organizations/${orgId}/certificates/templates`);
    } catch (e: any) { toast.error('Could not archive it', e?.message); }
  };

  return (
    <div className="space-y-4 pb-16">
      {/* Slim header: back, name, status, then the actions as pills. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link to={`/organizations/${orgId}/certificates/templates`} aria-label="Back to templates" title="Back to templates"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
          <ChevronLeft size={17} aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-lg font-black tracking-tight text-slate-900 dark:text-slate-100">{tpl.name}</h1>
            {tpl.is_default && <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"><BadgeCheck size={11} aria-hidden />Default</span>}
            {dirty && <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">Unsaved</span>}
          </div>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{tpl.used_count} certificate{tpl.used_count === 1 ? '' : 's'} issued from this template</p>
        </div>
        <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&>*]:justify-center">
          <button type="button" disabled={archived} title={archivedTitle ?? 'Archive this template'} onClick={onDelete}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-bold text-rose-600 shadow-sm ring-1 ring-slate-200 transition hover:bg-rose-50 hover:ring-rose-200 disabled:opacity-50 dark:bg-slate-900 dark:ring-slate-700">
            <Trash2 size={14} aria-hidden />Archive
          </button>
          {!tpl.is_default && (
            <button type="button" disabled={archived} title={archivedTitle} onClick={() => onSave({ is_default: true })}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
              <BadgeCheck size={14} aria-hidden />Make default
            </button>
          )}
          <button type="button" onClick={() => onSave()} disabled={save.isPending || archived} title={archivedTitle}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">
            <Save size={14} aria-hidden />{save.isPending ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        {/* ---- the preview: stays in view while the panel is edited ---- */}
        <section className={cn(ORG_CARD, 'lg:sticky lg:top-4')}>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <span className={LABEL}>Preview as</span>
            <AudienceSwitch value={audience} onChange={setAudience} />
            <span className="ml-auto text-[11px] text-slate-400 max-sm:hidden">{dirty ? 'Save to see your changes' : 'Showing the saved version'}</span>
          </div>
          <FitPreview key={`${version}-${audience}`} path={`/certificate-templates/${templateId}/preview?v=${version}&category=${audience}`} pad="p-4 sm:p-8" />
        </section>

        {/* ---- the editor: three short tabs instead of one long form ---- */}
        <section className={ORG_CARD}>
          <div className="grid grid-cols-3 gap-1 border-b border-slate-100 p-1.5 dark:border-slate-800" role="tablist" aria-label="Edit">
            {TABS.map((t) => {
              const on = tab === t.key;
              return (
                <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => setTab(t.key)}
                  className={cn('inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-[13px] font-bold transition',
                    on ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:hover:bg-slate-800/50 dark:hover:text-slate-200')}>
                  <t.Icon size={14} aria-hidden />{t.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-4 p-4">
            {tab === 'look' && (
              <>
                <Field label="Template name">
                  <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </Field>
                <div className="grid gap-1.5">
                  <span className={LABEL}>Layout</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {LAYOUTS.map((l) => {
                      const on = form.design.layout === l.id;
                      return (
                        <button key={l.id} type="button" onClick={() => set('layout', l.id)} aria-pressed={on}
                          className={cn('flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-left text-xs font-bold ring-1 transition',
                            on ? 'bg-brand-50 text-brand-800 ring-2 ring-brand-500 dark:bg-brand-500/15 dark:text-brand-200' : 'text-slate-600 ring-slate-200 hover:ring-slate-300 dark:text-slate-300 dark:ring-slate-700')}>
                          <span className={cn('grid h-4 w-4 shrink-0 place-items-center rounded-full', on ? 'bg-brand-600 text-white' : 'ring-1 ring-slate-300 dark:ring-slate-600')} aria-hidden>{on && <Check size={10} strokeWidth={3} />}</span>
                          <span className="truncate">{l.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <span className={LABEL}>Accent colour</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SWATCHES.map((c) => (
                      <button key={c} type="button" onClick={() => set('accent', c)} aria-label={`Use ${c}`} title={c}
                        className={cn('h-7 w-7 rounded-full ring-offset-2 transition dark:ring-offset-slate-900', accent.toLowerCase() === c.toLowerCase() ? 'ring-2 ring-slate-900 dark:ring-white' : 'hover:scale-110')}
                        style={{ background: c }} />
                    ))}
                    <label className="relative grid h-7 w-7 cursor-pointer place-items-center rounded-full bg-gradient-to-br from-rose-400 via-amber-300 to-sky-400 ring-1 ring-slate-200" title="Any colour">
                      <input type="color" value={accent} onChange={(e) => set('accent', e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Pick any colour" />
                      <Paintbrush size={12} className="text-white drop-shadow" aria-hidden />
                    </label>
                    <Input value={accent} onChange={(e) => set('accent', e.target.value)} className="!h-8 w-24 font-mono text-xs" aria-label="Accent colour hex" />
                  </div>
                </div>
                <ImageField label="Logo" hint="Shown at the top, if your institution has one." value={form.design.logo_url ?? ''} onChange={(v) => set('logo_url', v)} />
              </>
            )}

            {tab === 'wording' && (
              <>
                {/* Two wordings: one for results, one for everyone else. */}
                <div className="grid gap-1.5">
                  <span className={LABEL}>Wording for</span>
                  <AudienceSwitch value={audience} onChange={setAudience} full />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {generic
                      ? 'Participation, organising, officials and coaches. Leave blank to reuse the winners wording - but a participation certificate should not say "Champion".'
                      : 'Medal winners and award holders.'}
                  </p>
                </div>
                <Field label="Heading">
                  <Input value={form.design[generic ? 'generic_heading' : 'heading'] ?? ''} onChange={(e) => set(generic ? 'generic_heading' : 'heading', e.target.value)}
                    placeholder={generic ? form.design.heading || 'Same as the winners heading' : 'Certificate of Achievement'} />
                </Field>
                <Field label="Body">
                  <Textarea rows={4} value={form.design[generic ? 'generic_body' : 'body'] ?? ''} onChange={(e) => set(generic ? 'generic_body' : 'body', e.target.value)}
                    placeholder={generic ? 'Same as the winners body' : 'is hereby recognised for the achievement below...'} />
                </Field>
              </>
            )}

            {tab === 'signature' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Signed by">
                    <Input value={form.design.signatory_name ?? ''} onChange={(e) => set('signatory_name', e.target.value)} placeholder="Institution's name" />
                  </Field>
                  <Field label="Their title">
                    <Input value={form.design.signatory_title ?? ''} onChange={(e) => set('signatory_title', e.target.value)} placeholder="Director of Sport" />
                  </Field>
                </div>
                <ImageField label="Signature or stamp" hint="Replaces the blank signature line." value={form.design.signature_image_url ?? ''} onChange={(v) => set('signature_image_url', v)} />
              </>
            )}

            {/* Said once, at the foot of every tab. */}
            <p className="flex gap-2 rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">
              <Lock size={13} className="mt-px shrink-0 text-amber-500" aria-hidden />
              The recipient, achievement, serial and QR code come from the locked result and cannot be edited. A certificate whose facts can be typed over would not be worth verifying.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

/** Winners vs everyone else: shared by the preview and the wording tab. */
function AudienceSwitch({ value, onChange, full }: { value: Audience; onChange: (v: Audience) => void; full?: boolean }) {
  const opts = [
    { key: 'winners' as const, label: 'Winners', Icon: Medal },
    { key: 'participation' as const, label: 'Everyone else', Icon: Users },
  ];
  return (
    <div className={cn('grid grid-cols-2 gap-0.5 rounded-full bg-slate-100 p-0.5 dark:bg-slate-800', !full && 'inline-grid')} role="group" aria-label="Who the certificate is for">
      {opts.map((o) => {
        const on = value === o.key;
        return (
          <button key={o.key} type="button" aria-pressed={on} onClick={() => onChange(o.key)}
            className={cn('inline-flex items-center justify-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold transition',
              on ? 'bg-white text-brand-800 shadow-sm dark:bg-slate-900 dark:text-brand-200' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200')}>
            <o.Icon size={12} aria-hidden />{o.label}
          </button>
        );
      })}
    </div>
  );
}
