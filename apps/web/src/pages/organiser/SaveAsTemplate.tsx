import { useState } from 'react';
import { Bookmark, Check, ChevronDown } from 'lucide-react';
import type { TemplateShape } from '@semp/shared';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { cn, toast } from '../../components/ui';
import { QnaInput } from './create/WizardParts';

// "Keep this setup as a template."
//
// The product derives the shape - the organiser only supplies a name. That division is
// deliberate: nobody wants to describe their championship twice, and a shape captured
// from something that actually ran is more trustworthy than one typed into a form.
//
// One card that opens and closes from its own header, so it never reads as a box in a box.

const LABEL = 'mb-1.5 block text-[12px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400';

export function SaveAsTemplate({ eventId, championshipName }: { eventId: string; championshipName?: string }) {
  const { ctx } = useAuth();
  const { data: shape } = useApi<TemplateShape>(`/championships/${eventId}/template-shape`);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [orgId, setOrgId] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Only organisations this person can actually save into; anything else is theirs.
  const orgs = (ctx?.organizations ?? [])
    .filter((m) => m.status === 'active' && ['owner', 'admin'].includes(m.role))
    .map((m) => ({ id: m.organization_id, name: m.organization?.name ?? 'Organisation' }));
  const draws = shape?.draws ?? [];

  if (draws.length === 0) return null;

  const save = async () => {
    if (name.trim().length < 2) { toast.error('Give the template a name'); return; }
    setBusy(true);
    try {
      const res: any = await api('POST', `/championships/${eventId}/save-template`, {
        name: name.trim(),
        description: description.trim() || null,
        organization_id: orgId || null,
      });
      setSaved(res.name);
      setOpen(false);
      toast.success('Template saved', 'You can start from it next time.');
    } catch (e: any) {
      toast.error(e.message ?? 'Could not save the template');
    } finally { setBusy(false); }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900" data-qa="save-template">
      <button type="button" onClick={() => !saved && setOpen((v) => !v)} aria-expanded={open} disabled={!!saved}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50 disabled:cursor-default disabled:hover:bg-transparent dark:hover:bg-slate-800/40">
        <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-lg', saved ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15' : 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300')} aria-hidden>
          {saved ? <Check size={18} strokeWidth={2.5} /> : <Bookmark size={18} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold text-slate-900 dark:text-white">{saved ? `Saved as "${saved}"` : 'Save as a template'}</span>
          <span className="block text-[13px] text-slate-500 dark:text-slate-400">
            {saved ? 'It will be waiting in the ready-made setups next time.' : 'Running this again? Start your next event from this setup.'}
          </span>
        </span>
        {!saved && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-brand-700 dark:text-brand-300">
            <span className="hidden sm:inline">{open ? 'Close' : 'Optional'}</span>
            <ChevronDown size={16} className={cn('transition', open && 'rotate-180')} aria-hidden />
          </span>
        )}
      </button>

      {open && !saved && (
        <div className="space-y-4 border-t border-slate-100 px-4 py-4 dark:border-slate-800">
          {/* What is being kept, before it is named. */}
          <div>
            <span className={LABEL}>What gets kept from {championshipName || 'this event'}</span>
            <ul className="flex flex-wrap gap-1.5">
              {draws.map((d) => (
                <li key={d.sport} className="rounded-full bg-slate-100 px-2.5 py-1 text-[12px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {d.sport}{d.disciplines.length ? ` · ${d.disciplines.length} categor${d.disciplines.length === 1 ? 'y' : 'ies'}` : ''}
                </li>
              ))}
            </ul>
          </div>

          <label className="block">
            <span className={LABEL}>Template name</span>
            <QnaInput icon={<Bookmark size={17} />} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Our annual inter-batch meet" maxLength={80} />
          </label>

          {orgs.length > 0 && (
            <div>
              <span className={LABEL}>Who can use it</span>
              <div className="flex flex-wrap gap-1.5" role="radiogroup">
                {[{ id: '', name: 'Only me' }, ...orgs].map((o) => (
                  <button key={o.id || 'me'} type="button" role="radio" aria-checked={orgId === o.id} onClick={() => setOrgId(o.id)}
                    className={cn('inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition',
                      orgId === o.id ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')}>
                    {orgId === o.id && <Check size={12} strokeWidth={3} aria-hidden />}{o.name}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[12px] text-slate-500 dark:text-slate-400">An organisation's templates stay with it, even if you leave.</p>
            </div>
          )}

          <label className="block">
            <span className={LABEL}>Description <span className="font-normal normal-case tracking-normal">(optional)</span></span>
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={280}
              placeholder="Six sports over three days, scored on a medal tally."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[15px] text-slate-900 transition placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/15 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900" />
          </label>

          <div className="flex justify-end">
            <button type="button" onClick={save} disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">
              <Bookmark size={15} aria-hidden />{busy ? 'Saving…' : 'Save template'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
