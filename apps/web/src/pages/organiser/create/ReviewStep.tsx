import type { ReactNode } from 'react';
import { CheckCircle2, Circle, CircleDashed } from 'lucide-react';
import { useApi } from '../../../lib/hooks';
import { cn } from '../../../components/ui';
import { SaveAsTemplate } from '../SaveAsTemplate';
import { useEventSports } from './SportsStep';

// 'todo' is unfinished but fine for a draft: shown as a next step, never as an error.
type Tone = 'done' | 'todo' | 'optional';

/** The last step: what is set, what is missing and where to fix it. Nothing here blocks saving a draft. */
export function ReviewStep({ eventId, name, basics, who, onGo }: {
  eventId: string; name: string; basics: string; who: string; onGo: (target: 'about' | 'sports' | 'setup' | 'invite') => void;
}) {
  const { rows } = useEventSports(eventId);
  const { data: invites = [] } = useApi<any[]>(`/championships/${eventId}/invitations`);
  const empty = rows.filter((r) => r.draws.length === 0);
  const categories = rows.reduce((n, r) => n + r.draws.length, 0);

  return (
    <div className="space-y-5">
      <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700" data-qa="review-checklist">
        <Item tone="done" title="About the event" detail={basics} extra={<span className="block text-[13px] text-slate-500 dark:text-slate-400">{who}</span>} onFix={() => onGo('about')} fix="Edit" />
        <Item
          tone={rows.length && !empty.length ? 'done' : 'todo'}
          title="Sports"
          detail={rows.length
            ? `${rows.length} sport${rows.length === 1 ? '' : 's'}, ${categories} categor${categories === 1 ? 'y' : 'ies'}`
            : 'No sports yet. Add at least one so teams have something to enter.'}
          extra={empty.length > 0 && (
            <span className="mt-1 block text-[12px] text-slate-500 dark:text-slate-400">
              No category yet: {empty.map((r) => r.sport.name).join(', ')}. You can add them later in Setup.
            </span>
          )}
          onFix={() => onGo(rows.length ? 'setup' : 'sports')} fix={!rows.length ? 'Add sports' : empty.length ? 'Add categories' : 'Edit'}
        />
        <Item tone={invites.length ? 'done' : 'optional'} title="Invitations"
          detail={invites.length ? `${invites.length} sent` : 'None yet. Optional: you can invite later from the event.'}
          onFix={() => onGo('invite')} fix={invites.length ? 'Edit' : 'Invite'} />
      </ul>

      <p className="rounded-xl bg-slate-50 px-4 py-3 text-[13px] text-slate-600 dark:bg-slate-800/50 dark:text-slate-300">
        <b>Open registration</b> makes the event visible so invited organisations can enter. <b>Save as draft</b> keeps it private while you set up venues, rules and schedule in the event's Setup tab.
      </p>

      {/* Optional and rarely needed on the first run, so it opens from its own header. */}
      <SaveAsTemplate eventId={eventId} championshipName={name} />
    </div>
  );
}

const ICON: Record<Tone, ReactNode> = {
  done: <CheckCircle2 size={20} className="text-emerald-600 dark:text-emerald-400" aria-hidden />,
  todo: <CircleDashed size={20} className="text-brand-500 dark:text-brand-400" aria-hidden />,
  optional: <Circle size={20} className="text-slate-300 dark:text-slate-600" aria-hidden />,
};

function Item({ tone, title, detail, extra, onFix, fix }: { tone: Tone; title: string; detail: string; extra?: ReactNode; onFix: () => void; fix: string }) {
  return (
    <li className="flex items-start gap-3 bg-white px-4 py-3.5 dark:bg-slate-900" data-qa={`review-${tone}`}>
      <span className="mt-0.5 shrink-0">{ICON[tone]}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-slate-900 dark:text-white">{title}</span>
        <span className="block text-[13px] text-slate-500 dark:text-slate-400">{detail}</span>
        {extra}
      </span>
      <button type="button" onClick={onFix}
        className={cn('shrink-0 rounded-lg px-2.5 py-1 text-[13px] font-semibold', tone === 'todo'
          ? 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-300'
          : 'text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10')}>{fix}</button>
    </li>
  );
}
