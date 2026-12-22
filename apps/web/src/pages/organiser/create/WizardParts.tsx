import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { Award, Check, ChevronLeft, ChevronRight, Globe, Lightbulb, Mail, Sparkles } from 'lucide-react';
import { cn } from '../../../components/ui';
import { nameCheer } from './nameCheer';

/** The create flow's four steps. */
export const CREATE_STEPS = [
  { key: 'about', label: 'About the event' },
  { key: 'sports', label: 'Sports' },
  { key: 'invite', label: 'Invite' },
  { key: 'review', label: 'Review' },
] as const;

/** Numbered progress along the top. Done steps can be clicked to go back. */
export function WizardProgress({ current, onGo }: { current: number; onGo: (i: number) => void }) {
  return (
    <nav aria-label="Create event steps" className="mb-6">
      <ol className="flex items-center gap-1.5 sm:gap-2">
        {CREATE_STEPS.map((s, i) => {
          const done = i < current, active = i === current;
          return (
            <li key={s.key} className={cn('flex min-w-0 items-center gap-1.5 sm:flex-1 sm:gap-2', active ? 'shrink-0' : 'flex-1')}>
              <button type="button" disabled={!done} onClick={() => onGo(i)} data-qa={`step-${s.key}`}
                className={cn('flex min-w-0 items-center gap-2 text-[13px] font-semibold transition',
                  active ? 'text-slate-900 dark:text-white' : done ? 'text-brand-700 hover:underline dark:text-brand-300' : 'cursor-default text-slate-400 dark:text-slate-500')}>
                <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs',
                  active ? 'bg-brand-600 text-white' : done ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300' : 'border border-slate-300 dark:border-slate-700')}>
                  {done ? <Check size={14} strokeWidth={3} aria-hidden /> : i + 1}
                </span>
                {/* Phone: only the current step's name, so the bar never wraps. */}
                <span className={cn('whitespace-nowrap sm:truncate', !active && 'hidden sm:inline')}>{s.label}</span>
              </button>
              {i < CREATE_STEPS.length - 1 && <span className={cn('h-px min-w-2 flex-1', done ? 'bg-brand-300 dark:bg-brand-700' : 'bg-slate-200 dark:bg-slate-800')} aria-hidden />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** One question at a time: big question, the answer, then Back / Next. Enter submits. */
export function QuestionCard({ eyebrow, question, hint, children, onBack, onNext, nextLabel = 'Next', nextDisabled, extraActions, error, qa, form = true, inlineAside }: {
  /** Below xl: shown under the answer (the live event preview); xl screens show it beside the card. */
  inlineAside?: ReactNode;
  /** false when the content has its own inputs, so their Enter does not press Next. */
  form?: boolean;
  eyebrow?: string; question: string; hint?: ReactNode; children: ReactNode;
  onBack?: () => void; onNext: () => void; nextLabel?: string; nextDisabled?: boolean; extraActions?: ReactNode; error?: string | null; qa?: string;
}) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (!nextDisabled) onNext(); };
  const Wrap = form ? 'form' : 'section';
  return (
    <Wrap onSubmit={form ? submit : undefined} className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm sm:block sm:flex-none dark:border-slate-800 dark:bg-slate-900" data-qa={qa ?? 'question'}>
      <div className="flex flex-1 flex-col px-5 pb-5 pt-5 sm:block sm:px-8 sm:pb-6 sm:pt-8">
        {eyebrow && <div className="mb-1.5 text-xs font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">{eyebrow}</div>}
        <h1 className="text-2xl font-black leading-tight tracking-tight text-slate-900 sm:text-[28px] dark:text-white">{question}</h1>
        {hint && <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">{hint}</p>}
        {error && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300" role="alert">{error}</p>}
        <div className="mt-5">{children}</div>
        {inlineAside && <div className="mt-auto pt-4 xl:hidden">{inlineAside}</div>}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 sm:px-8 dark:border-slate-800">
        {onBack
          ? <button type="button" onClick={onBack} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronLeft size={16} aria-hidden />Back</button>
          : <span />}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {extraActions}
          <button type={form ? 'submit' : 'button'} onClick={form ? undefined : onNext} disabled={nextDisabled}
            className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50">{nextLabel}</button>
        </div>
      </div>
    </Wrap>
  );
}

/** A tappable answer: icon, title, one line. Picking one only selects it; Next moves on. */
export function ChoiceCard({ selected, disabled, onClick, icon, title, body, note, compact }: {
  selected: boolean; disabled?: boolean; onClick: () => void; icon: ReactNode; title: string; body?: string; note?: string;
  /** Smaller card for long lists (e.g. many organisations). */
  compact?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={selected}
      className={cn('relative flex w-full items-center gap-3 rounded-xl border text-left transition', compact ? 'px-3 py-2.5' : 'p-4',
        selected ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500 dark:bg-brand-500/10' : 'border-slate-200 hover:border-brand-300 dark:border-slate-700 dark:hover:border-brand-500/50',
        disabled && 'cursor-not-allowed opacity-55 hover:border-slate-200')}>
      <span className={cn('grid shrink-0 place-items-center rounded-lg', compact ? 'h-9 w-9 text-[13px] font-bold' : 'h-10 w-10', selected ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')} aria-hidden>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-slate-900 dark:text-white">{title}</span>
        {body && <span className="mt-0.5 block text-[13px] leading-snug text-slate-500 dark:text-slate-400">{body}</span>}
        {note && <span className="mt-1 block text-[12px] font-semibold text-amber-700 dark:text-amber-400">{note}</span>}
      </span>
      {selected && <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-600 text-white" aria-hidden><Check size={12} strokeWidth={3} /></span>}
    </button>
  );
}

export interface PreviewRow { key: string; icon: ReactNode; label: string; value: string; onEdit?: () => void }

/** The event as it takes shape: answered rows can be tapped to change, the current one is marked. */
export function EventPreview({ name, rows, current, stacked }: {
  name: string; rows: PreviewRow[]; current: string;
  /** Side column: label above value, so long answers show in full. */
  stacked?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700" data-qa="event-preview">
      <div className="relative bg-gradient-to-br from-brand-600 to-brand-800 px-4 py-2.5 text-white">
        <span className="pointer-events-none absolute -top-1 right-1 select-none text-[44px] leading-none opacity-15" aria-hidden>🏆</span>
        <div className="text-[10px] font-bold uppercase tracking-wider text-white/70">Your event</div>
        <div className={cn('text-base font-black', stacked ? 'line-clamp-2 break-words' : 'truncate', !name && 'text-white/50')}>{name || 'Name not set yet'}</div>
      </div>
      <ul className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
        {rows.filter((r) => r.value || r.key === current).map((r) => {
          const now = r.key === current;
          const Row = r.onEdit && !now ? 'button' : 'div';
          return (
            <li key={r.key}>
              <Row {...(Row === 'button' ? { type: 'button' as const, onClick: r.onEdit } : {})}
                className={cn('flex w-full gap-2.5 px-4 text-left text-[13px]', stacked ? 'items-start py-2.5' : 'items-center py-2', now && 'bg-brand-50/70 dark:bg-brand-500/10')}>
                <span className={cn('shrink-0', stacked && 'mt-0.5', r.value ? 'text-brand-600 dark:text-brand-400' : 'text-slate-300 dark:text-slate-600')} aria-hidden>{r.icon}</span>
                <span className={cn('min-w-0 flex-1', !stacked && 'flex items-center gap-2.5')}>
                  <span className={cn('block shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-400', !stacked && 'w-24')}>{r.label}</span>
                  <span className={cn('block min-w-0 flex-1 font-semibold', stacked ? 'break-words' : 'truncate', r.value ? 'text-slate-800 dark:text-slate-100' : 'text-slate-300 dark:text-slate-600')}>
                    {r.value || (now ? 'Answering now' : 'Coming up')}
                  </span>
                </span>
                {Row === 'button' && <ChevronRight size={14} className="shrink-0 text-slate-300" aria-hidden />}
              </Row>
            </li>
          );
        })}
      </ul>
      {/* Unanswered questions fold into one line, so the preview grows as answers come in. */}
      {rows.some((r) => !r.value && r.key !== current) && (
        <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400" data-qa="preview-to-come">
          Still to come: {rows.filter((r) => !r.value && r.key !== current).map((r) => r.label).join(' · ')}
        </div>
      )}
    </div>
  );
}

/** Tap-to-use answers under a box (starter names, popular cities). */
export function IdeaChips({ title, ideas, onPick, qa }: { title: string; ideas: string[]; onPick: (v: string) => void; qa?: string }) {
  if (!ideas.length) return null;
  return (
    <div className="mt-3" data-qa={qa}>
      <div className="mb-1.5 text-[12px] font-semibold text-slate-500 dark:text-slate-400">{title}</div>
      <div className="flex flex-wrap gap-1.5">
        {ideas.map((n) => (
          <button key={n} type="button" onClick={() => onPick(n)}
            className="shrink-0 whitespace-nowrap rounded-full border border-dashed border-slate-300 px-3 py-1 text-[13px] font-medium text-slate-600 hover:border-brand-400 hover:text-brand-700 dark:border-slate-600 dark:text-slate-300">{n}</button>
        ))}
      </div>
    </div>
  );
}

/** The roomy answer box of the questions: rounded like the cards, soft fill that whitens on focus. */
export function QnaInput({ icon, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode }) {
  return (
    <div className="group relative">
      {icon && <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 transition group-focus-within:text-brand-600" aria-hidden>{icon}</span>}
      <input {...p} className={cn('h-14 w-full rounded-xl border border-slate-200 bg-slate-50 pr-4 text-base font-semibold text-slate-900 transition placeholder:font-normal placeholder:text-slate-400',
        'focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-500/15',
        'dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900', icon ? 'pl-11' : 'pl-4', className)} />
    </div>
  );
}

/** Two letters for an organisation's badge: "Aman enterprise org" -> AE. */
export const initialsOf = (name: string) => {
  const words = name.replace(/\b(org|organisation|organization)\b/gi, '').trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? name).slice(0, 2)).toUpperCase();
};

const NAME_SHOWS_ON = [
  { icon: Globe, text: 'Event page' },
  { icon: Award, text: 'Certificates' },
  { icon: Mail, text: 'Invitations' },
];
const HAS_YEAR = /\b(19|20)\d{2}\b|'\d{2}\b/;

/** Fills the space under a typed name: a cheer, where the name appears, and a tip if useful. */
export function NameFeedback({ name }: { name: string }) {
  const cheer = nameCheer(name);
  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40" data-qa="name-feedback">
      {cheer && (
        <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-800 dark:text-slate-100">
          <Sparkles size={15} className="text-amber-500" aria-hidden />{cheer}
        </div>
      )}
      <div className="text-[12px] text-slate-500 dark:text-slate-400">People will see it on the</div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {NAME_SHOWS_ON.map(({ icon: Icon, text }) => (
          <span key={text} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-semibold text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
            <Icon size={12} className="text-brand-600 dark:text-brand-400" aria-hidden />{text}
          </span>
        ))}
      </div>
      {!HAS_YEAR.test(name) && (
        <div className="mt-2.5 flex items-start gap-1.5 text-[12px] text-slate-500 dark:text-slate-400">
          <Lightbulb size={13} className="mt-0.5 shrink-0 text-amber-500" aria-hidden />
          Tip: add the year (like 2027) so next year's edition is easy to tell apart.
        </div>
      )}
    </div>
  );
}
