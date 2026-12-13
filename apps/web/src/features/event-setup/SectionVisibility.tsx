import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { HIDEABLE_EVENT_SECTIONS } from '@semp/shared';
import { NAV } from '../../lib/workspace';
import { useEventSections } from '../../lib/eventSections';
import { cn } from '../../components/ui';

const labelOf = (key: string) => NAV.event.find((i) => i.key === key)?.label ?? key;

/** Super admin only: hide an event section from everyone else, or bring it back, in one click. */
export function SectionVisibility({ eventId }: { eventId: string }) {
  const sections = useEventSections(eventId);
  if (!sections.canToggle) return null;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-2 text-sm font-black text-slate-900 dark:text-slate-100">
        <ShieldCheck size={16} className="text-brand-600 dark:text-brand-300" aria-hidden />Sections shown to everyone
      </div>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Super admin only. A hidden section leaves the menu and its page for organisers, officials, players and the public page. You still see it.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {HIDEABLE_EVENT_SECTIONS.map((key) => {
          const hidden = sections.hidden.has(key);
          const label = labelOf(key);
          return (
            <button key={key} type="button" onClick={() => sections.toggle(key)} disabled={sections.pending} aria-pressed={!hidden}
              title={hidden ? `Hidden. Click to show ${label} to everyone` : `Shown. Click to hide ${label} from everyone`}
              className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition disabled:opacity-60',
                hidden
                  ? 'border-slate-200 bg-slate-50 text-slate-400 line-through dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-500'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300')}>
              {hidden ? <EyeOff size={13} aria-hidden /> : <Eye size={13} aria-hidden />}{label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
