import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Award, Check, FileText, ListChecks, Users } from 'lucide-react';
import {
  AWARD_LEVEL, CERTIFICATE_ISSUE_TRIGGER_LABEL, DEFAULT_TEMPLATE_LABEL, isEventWideCategory, RECIPIENT_CATEGORY,
  type AwardLevel, type CertificateIssueTrigger, type RecipientCategory,
} from '@semp/shared';
import { useApi, useApiMutation } from '../../../lib/hooks';
import { api } from '../../../lib/api';
import { Badge, Checkbox, Modal, PILL_PICK, Skeleton, cn, toast } from '../../../components/ui';
import type { BadgeTone } from '../../../components/ui';
import { PickList } from '../../../components/PickList';
import { ChoiceCards, MODAL_HINT, MODAL_LABEL, ModalFooter, ModalPreview } from '../../../features/organization/ModalParts';
import type { Template } from './shared';

// The Recipients -> Templates -> Review wizard (replacing the old one-shot "pick a
// championship, pick kinds, Generate" flow).
//
// Recipients is not just achievements any more: Winners & medals and Special awards
// still come from locked results, but Participation, Organising team & volunteers,
// Officials & referees and Coaches & mentors are read straight from the roster/role
// tables the rest of the product already has. Each category is its own generate
// call, because each has its own template and its own issuing rule - there is no
// single "kinds" array any more, per-category is the unit of everything here.
//
// RecipientCategory and isEventWide come from @semp/shared - same source recipients.ts
// reads - instead of this file retyping its own copy.

type Trigger = CertificateIssueTrigger;

interface Champ { id: string; name: string }
interface GenerateResult { issued: number; skipped: number; note?: string; results?: Array<{ ok: boolean; serial?: string; reason?: string }> }

const CATEGORY_META: Record<RecipientCategory, { label: string; desc: string; source: string; tone: BadgeTone }> = {
  winners: { label: 'Winners & medals', desc: 'Gold, silver and bronze per game and discipline', source: 'From locked results', tone: 'amber' },
  awards: { label: 'Special awards', desc: 'Match awards, plus sport, tournament and event awards - team awards certify every member', source: 'From locked matches and the Awards tab', tone: 'brand' },
  participation: { label: 'Participation', desc: 'Everyone on a locked roster who played - no win required', source: 'From confirmed roster', tone: 'slate' },
  organising: { label: 'Organising team & volunteers', desc: "Members added to this event's organising team", source: 'From the event organising team', tone: 'teal' },
  officials: { label: 'Officials & referees', desc: 'Umpires, referees and technical officials', source: 'From officials assigned to this event', tone: 'teal' },
  coaches: { label: 'Coaches & mentors', desc: 'One certificate per coach, however many teams they coach', source: 'From team rosters', tone: 'teal' },
};

const CATEGORIES = [...RECIPIENT_CATEGORY];

/** Organising team & volunteers and Officials & referees have no sport, discipline or
 *  team column at all - they are event-wide by construction, not by choice. */
const isEventWide = isEventWideCategory;

// on_lock and on_complete aren't wired to anything yet - queueCertificates
// (fixtures/downstream.ts) is a TODO stub and there is no championship-completion
// hook either, so picking either one would silently drop that category from every
// run with no automatic issuance ever happening. Manual only until that lands.
const TRIGGER_OPTIONS: Array<{ value: Trigger; label: string }> = [
  { value: 'manual', label: CERTIFICATE_ISSUE_TRIGGER_LABEL.manual },
];

interface Filters { sportId: string; tournamentDisciplineId: string; teamId: string; awardLevel: '' | AwardLevel }

/** One category's candidate pool, as the footer needs it. */
interface CategoryCount { total: number; already: number }

const candidatesPath = (orgId: string, championshipId: string, category: RecipientCategory, filters: Filters) =>
  `/organizations/${orgId}/certificates/candidates?championship_id=${championshipId}&category=${category}`
  + (!isEventWide(category) && filters.sportId ? `&sport_id=${filters.sportId}` : '')
  + (!isEventWide(category) && filters.tournamentDisciplineId ? `&tournament_discipline_id=${filters.tournamentDisciplineId}` : '')
  + (!isEventWide(category) && filters.teamId ? `&team_id=${filters.teamId}` : '')
  + (category === 'awards' && filters.awardLevel ? `&award_level=${filters.awardLevel}` : '');

/** One candidate as the Review step lists it. `key` is per certificate - one person
 *  can be several rows (Player of the Match and Best Raider are two certificates). */
interface CandidateRow {
  key: string; user_id: string; name: string; title: string; sport: string | null;
  scope: string | null; team: string | null; already_issued: boolean;
}

const AWARD_LEVEL_LABEL: Record<AwardLevel, string> = {
  match: 'Match awards', tournament_sport: 'Sport awards', tournament: 'Tournament awards', championship: 'Event awards',
};

/* ----------------------------- Shared styling ----------------------------- */

const MODAL_TITLE = 'Generate certificates';
const PICK = cn(PILL_PICK, 'w-full !h-10');
const CARD = 'rounded-2xl ring-1 ring-slate-200 dark:ring-slate-800';
/** Same look as ModalFooter's pills, for the Back and Done buttons it does not offer. */
const PILL_GHOST = 'inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-3.5 text-[13px] font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800';
const PILL_PRIMARY = 'inline-flex h-9 items-center rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700';
const NOTICE = {
  amber: { box: 'rounded-2xl bg-amber-50 p-3.5 ring-1 ring-amber-100 dark:bg-amber-500/10 dark:ring-amber-500/20', title: 'font-semibold text-amber-900 dark:text-amber-300', body: 'mt-0.5 text-sm text-amber-800/80 dark:text-amber-300/70' },
  sky: { box: 'rounded-2xl bg-sky-50 p-3.5 ring-1 ring-sky-100 dark:bg-sky-500/10 dark:ring-sky-500/20', title: 'font-semibold text-sky-900 dark:text-sky-300', body: 'mt-0.5 text-sm text-sky-800/80 dark:text-sky-300/70' },
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/* ----------------------------- Wizard chrome ----------------------------- */

const STEP_LABELS = [
  { label: 'Recipients', desc: 'Scope and categories', icon: <Users size={15} /> },
  { label: 'Templates', desc: 'Artwork and rules', icon: <FileText size={15} /> },
  { label: 'Review', desc: 'Confirm the list', icon: <ListChecks size={15} /> },
];

function WizardStepper({ current }: { current: number }) {
  return (
    <ol className="relative flex justify-between">
      {/* One continuous line behind the circles, instead of a separate divider per gap. */}
      <div className="absolute left-4 right-4 top-4 -z-10 h-px bg-slate-200 dark:bg-slate-700" />
      {STEP_LABELS.map((s, i) => {
        const done = i < current, active = i === current;
        // The last step's circle needs to sit at ITS column's right edge, not left -
        // that edge is what justify-between pins to the line's right end, so this is
        // what keeps the last circle the same distance from the edge as the first.
        const isLast = i === STEP_LABELS.length - 1;
        const isFirst = i === 0;
        const align = isFirst ? 'items-start' : isLast ? 'items-end text-right' : 'items-center text-center';
        return (
          <li key={s.label} className={cn('flex flex-none flex-col gap-1', align)}>
            {/* A fixed navy for "current", not a tenant's derived brand colour - some
                tenants' brand hue lands close to the teal used for "done", and the two
                states have to read as different at a glance regardless of theme. */}
            <span className={cn(
              'grid h-8 w-8 place-items-center rounded-full text-xs font-bold',
              done ? 'bg-teal-400 text-white' : active ? 'bg-blue-950 text-white' : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500',
            )}>
              {done ? <Check className="h-4 w-4" strokeWidth={3} /> : String(i + 1).padStart(2, '0')}
            </span>
            <span className={cn('whitespace-nowrap text-sm font-bold', active || done ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500')}>{s.label}</span>
            {/* Hidden on phones so three columns fit 412px without scrolling sideways. */}
            <span className="hidden whitespace-nowrap text-xs text-slate-400 sm:block dark:text-slate-500">{s.desc}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A labelled block of the wizard: uppercase label, optional action, optional hint below. */
function Section({ title, action, hint, children }: { title: string; action?: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <span className={MODAL_LABEL}>{title}</span>
        {action}
      </div>
      {children}
      {hint && <p className={MODAL_HINT}>{hint}</p>}
    </section>
  );
}

/** A PickList with its field label; `locked` greys it out until the parent filter is set. */
function Field({ label, locked, children }: { label: string; locked?: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span className={MODAL_LABEL}>{label}</span>
      <div className={cn(locked && 'pointer-events-none opacity-50')} aria-disabled={locked || undefined}>{children}</div>
    </div>
  );
}

/* ----------------------------- Recipients step ----------------------------- */

/** A category's live recipient count - a compact pill label, its own fetch so a
 *  slow or empty category never blocks the others from showing theirs. */
function CategoryCountPill({ orgId, championshipId, category, filters, tone, onCount }: {
  orgId: string; championshipId: string; category: RecipientCategory; filters: Filters; tone: BadgeTone;
  onCount: (count: CategoryCount) => void;
}) {
  // The candidate pool includes people who already hold this certificate - Generate
  // skips them as duplicates, so the pill has to say how many are actually NEW, or
  // "5 recipients" reads as "5 will be issued" when the true number might be zero.
  const { data, isLoading } = useApi<{ rows: Array<{ already_issued: boolean }> }>(candidatesPath(orgId, championshipId, category, filters));
  const rows = data?.rows ?? [];
  const already = rows.filter((r) => r.already_issued).length;
  const fresh = rows.length - already;
  // Reported up so the footer can total the run before Review, not only on it.
  useEffect(() => { if (data?.rows) onCount({ total: rows.length, already }); }, [data]);
  if (isLoading) return <Skeleton className="h-5 w-14" rounded="rounded-full" />;
  return (
    <span className="flex shrink-0 flex-wrap items-center gap-1.5">
      <Badge tone={fresh > 0 ? tone : 'slate'} className="uppercase tracking-wide">{fresh} new</Badge>
      {already > 0 && (
        <span className="text-[11px] text-slate-400 dark:text-slate-500">{already} already certified</span>
      )}
    </span>
  );
}

function RecipientsStep({ orgId, championship, filters, setFilter, enabled, onToggleCategory, onSelectAll, onCount, categories, sportScope }: {
  orgId: string; championship: Champ; filters: Filters; setFilter: (p: Partial<Filters>) => void;
  enabled: Record<RecipientCategory, boolean>; onToggleCategory: (c: RecipientCategory) => void; onSelectAll: () => void;
  onCount: (c: RecipientCategory, count: CategoryCount) => void;
  categories: RecipientCategory[]; sportScope?: string[];
}) {
  const { data: tournaments = [] } = useApi<any[]>(`/tournaments?championship_id=${championship.id}`);
  const tournamentId = tournaments[0]?.id;
  const { data: tsports = [] } = useApi<any[]>(tournamentId ? `/tournament-sports?tournament_id=${tournamentId}` : null);
  const { data: allSports = [] } = useApi<any[]>('/sports');
  const sportName = new Map((allSports as any[]).map((s) => [s.id, s.name]));
  // A sport organiser picks one of their own sports; there is no "All games" for them.
  const sportOptions = [...new Map(tsports.map((ts: any) => [ts.sport_id, ts])).values()]
    .filter((ts: any) => !sportScope || sportScope.includes(ts.sport_id));

  const activeTournamentSport = tsports.find((ts: any) => ts.sport_id === filters.sportId);
  const { data: disciplineRows = [] } = useApi<any[]>(activeTournamentSport ? `/tournament-disciplines?tournament_sport_id=${activeTournamentSport.id}` : null);
  const { data: teamRows = [] } = useApi<any[]>(filters.tournamentDisciplineId ? `/teams?tournament_discipline_id=${filters.tournamentDisciplineId}` : null);

  const allSelected = categories.every((c) => enabled[c]);

  return (
    <div className="grid gap-5">
      <Section title="Scope this run" hint="Team only narrows Winners, Awards, Participation and Coaches - Organising team and Officials are event-wide.">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Field label="Game">
            <PickList className={PICK} ariaLabel="Game" searchPlaceholder="Search games" value={filters.sportId}
              onChange={(v) => setFilter({ sportId: v, tournamentDisciplineId: '', teamId: '' })}
              options={[
                ...(!sportScope ? [{ value: '', label: 'All games' }] : []),
                ...sportOptions.map((ts: any) => ({ value: ts.sport_id, label: sportName.get(ts.sport_id) ?? '-' })),
              ]} />
          </Field>
          <Field label="Discipline" locked={!filters.sportId}>
            <PickList className={PICK} ariaLabel="Discipline" searchPlaceholder="Search disciplines" value={filters.tournamentDisciplineId}
              onChange={(v) => setFilter({ tournamentDisciplineId: v, teamId: '' })}
              options={[{ value: '', label: 'All disciplines' }, ...disciplineRows.map((d: any) => ({ value: d.id, label: d.disciplines?.name ?? 'Discipline' }))]} />
          </Field>
          <Field label="Team" locked={!filters.tournamentDisciplineId}>
            <PickList className={PICK} ariaLabel="Team" searchPlaceholder="Search teams" value={filters.teamId}
              onChange={(v) => setFilter({ teamId: v })}
              options={[{ value: '', label: 'All teams' }, ...teamRows.map((t: any) => ({ value: t.id, label: t.name }))]} />
          </Field>
        </div>
      </Section>

      <Section title="Who gets certified" action={
        <button type="button" onClick={onSelectAll} className="rounded-full px-2 py-0.5 text-xs font-bold text-brand-600 hover:bg-brand-50 hover:text-brand-700 dark:text-brand-400 dark:hover:bg-brand-500/10">
          {allSelected ? 'Clear all' : 'Select all'}
        </button>
      }>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {categories.map((c) => {
            const meta = CATEGORY_META[c];
            return (
              <label key={c} className={cn(
                'grid min-w-0 cursor-pointer gap-1 rounded-2xl p-3.5 ring-1 transition',
                enabled[c] ? 'bg-brand-50/50 ring-brand-300 dark:bg-brand-500/10 dark:ring-brand-500/40' : 'bg-white ring-slate-200 hover:ring-slate-300 dark:bg-slate-900 dark:ring-slate-800',
              )}>
                <div className="flex items-start gap-2.5">
                  <Checkbox checked={enabled[c]} onChange={() => onToggleCategory(c)} />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{meta.label}</span>
                    <CategoryCountPill
                      orgId={orgId} championshipId={championship.id} category={c} filters={filters} tone={meta.tone}
                      onCount={(count) => onCount(c, count)}
                    />
                  </span>
                </div>
                <p className="pl-6 text-[13px] text-slate-500 dark:text-slate-400">{meta.desc}</p>
                <p className="pl-6 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">{meta.source}</p>
                {/* The level filter belongs to Special awards alone, so it lives in that card, shown once it is ticked. */}
                {c === 'awards' && enabled.awards && (
                  <div data-qa="award-level-filter" className="mt-1.5 flex items-center gap-2 pl-6" onClick={(e) => e.preventDefault()}>
                    <span className="text-[12px] font-bold text-slate-500 dark:text-slate-400">Include</span>
                    <span className="w-48">
                      <PickList className={cn(PILL_PICK, 'w-full !h-8 text-[13px]')} ariaLabel="Which special awards" value={filters.awardLevel}
                        onChange={(v) => setFilter({ awardLevel: v as Filters['awardLevel'] })}
                        options={[{ value: '', label: 'All levels' }, ...AWARD_LEVEL.map((l) => ({ value: l, label: AWARD_LEVEL_LABEL[l] }))]} />
                    </span>
                  </div>
                )}
              </label>
            );
          })}
        </div>
      </Section>
    </div>
  );
}

/* ----------------------------- Templates step ----------------------------- */

function TemplatesStep({ orgId, enabledCategories, templates, hasDefault, missingTemplate, templateId, setTemplateId, trigger, setTrigger, hasDeferred }: {
  orgId: string; enabledCategories: RecipientCategory[]; templates: Template[];
  hasDefault: boolean; missingTemplate: RecipientCategory[];
  templateId: Record<RecipientCategory, string>; setTemplateId: (c: RecipientCategory, v: string) => void;
  trigger: Record<RecipientCategory, Trigger>; setTrigger: (c: RecipientCategory, v: Trigger) => void;
  hasDeferred: boolean;
}) {
  // With no default, '' stays unpicked and the placeholder asks for a choice.
  const templateOptions = [
    ...(hasDefault ? [{ value: '', label: DEFAULT_TEMPLATE_LABEL }] : []),
    ...templates.map((t) => ({ value: t.id, label: t.name, hint: t.is_default ? 'Default' : undefined })),
  ];
  return (
    <div className="grid gap-4">
      {/* Said here, before Generate - otherwise the run "succeeds" with 0 issued and
          the reason only appears afterwards, once per category. */}
      {missingTemplate.length > 0 && (
        <div className={NOTICE.amber.box}>
          <div className={NOTICE.amber.title}>
            {templates.length ? 'No default template set' : 'No certificate template yet'}
          </div>
          <p className={NOTICE.amber.body}>
            {templates.length
              ? `Pick a template for ${missingTemplate.map((c) => CATEGORY_META[c].label).join(', ')}, or mark one as the default.`
              : 'There is nothing to issue from. Create one from a starter design, then come back to generate.'}
          </p>
          <Link
            to={`/organizations/${orgId}/certificates/templates`}
            className="mt-2 inline-block text-sm font-semibold text-amber-900 underline dark:text-amber-300"
          >
            Go to certificate templates
          </Link>
        </div>
      )}
      <Section title="Template and rule per category" hint="One template and one issuing rule per category, for this event only.">
        <div className="grid gap-2.5">
          {enabledCategories.map((c) => {
            const meta = CATEGORY_META[c];
            return (
              <div key={c} className={cn(CARD, 'grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,380px)] sm:items-end')}>
                <div className="min-w-0 sm:pb-2.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{meta.label}</div>
                  <div className="truncate text-[12px] text-slate-500 dark:text-slate-400">{meta.source}</div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Template">
                    <PickList className={PICK} ariaLabel={`${meta.label} template`} searchPlaceholder="Search templates"
                      placeholder="Choose a template" value={templateId[c] ?? ''} onChange={(v) => setTemplateId(c, v)}
                      options={templateOptions} />
                  </Field>
                  <Field label="Issuing rule">
                    <PickList className={PICK} ariaLabel={`${meta.label} issuing rule`} value={trigger[c]}
                      onChange={(v) => setTrigger(c, v as Trigger)} options={TRIGGER_OPTIONS} />
                  </Field>
                </div>
              </div>
            );
          })}
        </div>
      </Section>
      {hasDeferred && (
        <div className={NOTICE.sky.box}>
          <div className={NOTICE.sky.title}>Automated rules aren't wired up yet</div>
          <p className={NOTICE.sky.body}>
            A category set to a rule other than "Manual run only" will be skipped when you click Generate, rather than
            issue on its own - set it back to manual to include it in this run.
          </p>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Review step ----------------------------- */

/** One category's recipient list, with an include/exclude toggle per person and a
 *  gray header bar naming the template/rule this run will use for it. Already-
 *  certified people default to excluded. */
function CategoryReview({ orgId, championshipId, category, filters, templateName, triggerLabel, excluded, onToggle, onSeed }: {
  orgId: string; championshipId: string; category: RecipientCategory; filters: Filters;
  templateName: string; triggerLabel: string;
  excluded: Set<string>; onToggle: (key: string, alreadyIssued: boolean) => void;
  onSeed: (rows: CandidateRow[]) => void;
}) {
  const { data, isLoading } = useApi<{ rows: CandidateRow[] }>(
    candidatesPath(orgId, championshipId, category, filters),
  );
  const meta = CATEGORY_META[category];
  const rows = data?.rows ?? [];
  useEffect(() => { if (data?.rows) onSeed(data.rows); }, [data]);

  if (isLoading) {
    return (
      <div className={cn(CARD, 'grid gap-2.5 p-3.5')} aria-label={`Loading ${meta.label.toLowerCase()}`}>
        <Skeleton className="h-3 w-40" />
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-4 w-full" />)}
      </div>
    );
  }
  if (!rows.length) return null;
  const included = rows.filter((r) => !excluded.has(r.key)).length;

  return (
    <div className={cn(CARD, 'overflow-hidden')}>
      <div className="flex items-center justify-between gap-3 bg-slate-50 px-3.5 py-2 dark:bg-slate-800/60">
        <span className="shrink-0 text-[11px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-slate-400">
          {meta.label} <span className="font-normal normal-case text-slate-400">{included} of {rows.length}</span>
        </span>
        <span className="min-w-0 truncate text-xs text-slate-400 dark:text-slate-500">{templateName} · {triggerLabel}</span>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((r) => {
          const isExcluded = excluded.has(r.key);
          return (
            <label key={r.key} data-qa="review-row" className={cn('flex cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm hover:bg-slate-50/60 dark:hover:bg-slate-800/30', isExcluded && 'opacity-45')}>
              <Checkbox checked={!isExcluded} onChange={() => onToggle(r.key, r.already_issued)} />
              <span className="w-28 shrink-0 truncate font-semibold text-slate-800 sm:w-40 dark:text-slate-200">{r.name}</span>
              <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-400">
                {r.title}
                {r.scope && <span className="text-slate-400 dark:text-slate-500"> · {r.scope}{r.team ? ` · ${r.team}` : ''}</span>}
              </span>
              <span className="max-w-[30%] shrink-0 truncate text-xs text-slate-400 dark:text-slate-500">
                {r.already_issued ? 'already certified' : r.sport ?? ''}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/* ----------------------------- Wizard ----------------------------- */

function Wizard({ orgId, championship, templates, templatesLoading, onClose, invalidate, sportScope }: {
  orgId: string; championship: Champ; templates: Template[]; templatesLoading: boolean;
  onClose: () => void; invalidate: (string | null)[]; sportScope?: string[];
}) {
  const [step, setStep] = useState(0);
  // A sport organiser issues only sport categories, for one of their sports.
  const categories = sportScope ? CATEGORIES.filter((c) => !isEventWide(c)) : CATEGORIES;
  const [filters, setFilters] = useState<Filters>({ sportId: sportScope?.[0] ?? '', tournamentDisciplineId: '', teamId: '', awardLevel: '' });
  const [enabled, setEnabled] = useState<Record<RecipientCategory, boolean>>({
    winners: true, awards: true, participation: true, organising: false, officials: false, coaches: false,
  });
  const [templateId, setTemplateIdState] = useState<Record<RecipientCategory, string>>({} as any);
  const [trigger, setTriggerState] = useState<Record<RecipientCategory, Trigger>>(
    Object.fromEntries(CATEGORIES.map((c) => [c, 'manual'])) as any,
  );
  // category -> excluded candidate keys, seeded the first time that category is reviewed
  // (already-certified people start excluded, everyone else starts included).
  const [excluded, setExcluded] = useState<Record<string, Set<string>>>({});
  const [seeded, setSeeded] = useState<Set<string>>(new Set());
  const [outcome, setOutcome] = useState<Record<string, GenerateResult> | null>(null);
  const [running, setRunning] = useState(false);

  const generate = useApiMutation((body: any) => api('POST', `/organizations/${orgId}/certificates/generate`, body), invalidate);

  const setFilter = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const toggleCategory = (c: RecipientCategory) => setEnabled((e) => ({ ...e, [c]: !e[c] }));
  const selectAll = () => {
    const allOn = categories.every((c) => enabled[c]);
    setEnabled((e) => ({ ...e, ...Object.fromEntries(categories.map((c) => [c, !allOn])) }));
  };
  const setTemplateId = (c: RecipientCategory, v: string) => setTemplateIdState((t) => ({ ...t, [c]: v }));
  const setTrigger = (c: RecipientCategory, v: Trigger) => setTriggerState((t) => ({ ...t, [c]: v }));

  const enabledCategories = categories.filter((c) => enabled[c]);
  const enabledManualCategories = enabledCategories.filter((c) => trigger[c] === 'manual');
  const enabledDeferredCategories = enabledCategories.filter((c) => trigger[c] !== 'manual');

  const excludedFor = (category: RecipientCategory) => excluded[category] ?? new Set<string>();
  const totalExcluded = enabledManualCategories.reduce((n, c) => n + excludedFor(c).size, 0);
  const onToggleRecipient = (category: RecipientCategory, key: string) => {
    setExcluded((cur) => {
      const set = new Set(cur[category] ?? new Set<string>());
      if (set.has(key)) set.delete(key); else set.add(key);
      return { ...cur, [category]: set };
    });
  };
  const seedIfNeeded = (category: RecipientCategory, rows: CandidateRow[]) => {
    if (seeded.has(category)) return;
    setSeeded((s) => new Set(s).add(category));
    const already = rows.filter((r) => r.already_issued).map((r) => r.key);
    if (already.length) setExcluded((cur) => ({ ...cur, [category]: new Set(already) }));
  };

  const onGenerate = async () => {
    setRunning(true);
    const combined: Record<string, GenerateResult> = {};
    try {
      for (const category of enabledManualCategories) {
        try {
          const r = await generate.mutateAsync({
            championship_id: championship.id,
            category,
            ...(templateId[category] ? { template_id: templateId[category] } : {}),
            filters: isEventWide(category) ? {} : {
              ...(filters.sportId ? { sport_id: filters.sportId } : {}),
              ...(filters.tournamentDisciplineId ? { tournament_discipline_id: filters.tournamentDisciplineId } : {}),
              ...(filters.teamId ? { team_id: filters.teamId } : {}),
              ...(category === 'awards' && filters.awardLevel ? { award_level: filters.awardLevel } : {}),
            },
            excluded_keys: [...excludedFor(category)],
          }) as GenerateResult;
          combined[category] = r;
        } catch (e: any) {
          combined[category] = { issued: 0, skipped: 0, note: e?.message ?? 'Could not generate this category.' };
        }
      }
      setOutcome(combined);
      const totalIssued = Object.values(combined).reduce((n, r) => n + r.issued, 0);
      if (totalIssued > 0) toast.success(`${totalIssued} issued`);
    } finally {
      setRunning(false);
    }
  };

  const totalIssued = outcome ? Object.values(outcome).reduce((n, r) => n + r.issued, 0) : 0;
  const totalSkipped = outcome ? Object.values(outcome).reduce((n, r) => n + r.skipped, 0) : 0;

  // The footer's running "N certificates in this run" count. Once a category has been
  // reviewed it is included-minus-excluded; before that, its new (not yet certified) total.
  const [counts, setCounts] = useState<Record<string, CategoryCount>>({});
  const setCount = (c: RecipientCategory, count: CategoryCount) => setCounts((cur) => ({ ...cur, [c]: count }));
  const scopeTotal = enabledManualCategories.reduce((n, c) => {
    const count = counts[c];
    if (!count) return n;
    return n + count.total - (seeded.has(c) ? excludedFor(c).size : count.already);
  }, 0);
  const runTotal = Math.max(scopeTotal, 0);

  // "Default template" only issues if the organisation has one. Unknown while loading,
  // so nothing is flagged until the list has arrived.
  const hasDefault = templates.some((t) => t.is_default);
  const missingTemplate = templatesLoading || hasDefault
    ? []
    : enabledManualCategories.filter((c) => !templateId[c]);

  const footerLine2 = outcome
    ? 'Serials are QR-verifiable at sportagon.in/verify'
    : step === 0
      ? (enabledCategories.length ? 'Pick a game, discipline or team to narrow it further' : 'Pick at least one category')
      : step === 1
        ? 'Templates and rules apply to this event'
        : `${totalExcluded} excluded from this run`;

  // Back sits in the note slot, so the footer keeps ModalFooter's Cancel + primary pills.
  const note = (
    <span className="flex min-w-0 items-center gap-2.5">
      {step > 0 && (
        <button type="button" onClick={() => setStep((s) => s - 1)} disabled={running} className={cn(PILL_GHOST, 'disabled:opacity-50')}>
          <ArrowLeft size={14} aria-hidden />Back
        </button>
      )}
      <span className="min-w-0">
        <span className="block font-bold text-slate-900 dark:text-slate-100">
          {step === 2 ? `Generates ${plural(runTotal, 'certificate')}` : `${plural(runTotal, 'certificate')} in this run`}
        </span>
        <span className="block truncate font-normal text-slate-400 dark:text-slate-500">{footerLine2}</span>
      </span>
    </span>
  );

  const footer = outcome ? (
    <div className="flex w-full flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-xs text-slate-500 dark:text-slate-400">{footerLine2}</span>
      <button type="button" onClick={onClose} className={PILL_PRIMARY}>Done</button>
    </div>
  ) : step === 0 ? (
    <ModalFooter onCancel={onClose} onConfirm={() => setStep(1)} disabled={!enabledCategories.length} confirmLabel="Continue" note={note} />
  ) : step === 1 ? (
    <ModalFooter onCancel={onClose} onConfirm={() => setStep(2)} disabled={missingTemplate.length > 0} confirmLabel="Continue" note={note} />
  ) : (
    <ModalFooter onCancel={onClose} onConfirm={onGenerate} disabled={!enabledManualCategories.length} busy={running}
      busyLabel="Generating..." confirmLabel={`Generate ${runTotal}`} icon={<Award size={14} aria-hidden />} note={note} />
  );

  return (
    <Modal title={MODAL_TITLE} onClose={onClose} size="3xl" dismissible={false} footer={footer}>
      <ModalPreview badge={<Award size={20} aria-hidden />} title={championship.name}
        sub={outcome ? `${plural(totalIssued, 'certificate')} issued` : `Step ${step + 1} of ${STEP_LABELS.length} - ${STEP_LABELS[step].desc.toLowerCase()}`} />

      {!outcome && <div className="mb-5"><WizardStepper current={step} /></div>}

      {outcome ? (
        <div className="grid gap-1 py-4 text-center">
          <div className="mx-auto mb-2 grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <Check size={26} />
          </div>
          <h3 className="text-2xl font-bold text-slate-900 dark:text-slate-100">{totalIssued} certificates issued</h3>
          <p className="mx-auto max-w-md text-sm text-slate-500 dark:text-slate-400">
            Serials assigned and QR verification is live.{totalSkipped ? ` ${totalSkipped} recipients were skipped because they already hold the same honour.` : ''}
          </p>
          <div className={cn(CARD, 'mt-4 divide-y divide-slate-100 overflow-hidden text-left dark:divide-slate-800')}>
            {Object.entries(outcome).map(([category, r]) => (
              <div key={category} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3.5 py-2.5 text-sm">
                <span className="font-semibold text-slate-700 dark:text-slate-300">{CATEGORY_META[category as RecipientCategory].label}</span>
                <span className="min-w-0 text-slate-500 dark:text-slate-400">{r.issued} issued{r.skipped ? `, ${r.skipped} skipped` : ''}{r.note ? ` - ${r.note}` : ''}</span>
              </div>
            ))}
          </div>
        </div>
      ) : step === 0 ? (
        <RecipientsStep
          orgId={orgId} championship={championship} filters={filters} setFilter={setFilter}
          enabled={enabled} onToggleCategory={toggleCategory} onSelectAll={selectAll}
          onCount={setCount} categories={categories} sportScope={sportScope}
        />
      ) : step === 1 ? (
        <TemplatesStep
          orgId={orgId} enabledCategories={enabledCategories} templates={templates}
          hasDefault={hasDefault} missingTemplate={missingTemplate}
          templateId={templateId} setTemplateId={setTemplateId}
          trigger={trigger} setTrigger={setTrigger}
          hasDeferred={enabledDeferredCategories.length > 0}
        />
      ) : (
        <Section title="Review the list" action={<span className="shrink-0 text-xs text-slate-400">{totalExcluded} excluded</span>}>
          <div className="grid gap-3">
            <p className="text-[13px] text-slate-500 dark:text-slate-400">Uncheck anyone who should not receive a certificate in this run.</p>
            {enabledDeferredCategories.length > 0 && (
              <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-500/10 dark:text-sky-300/80">
                {enabledDeferredCategories.map((c) => CATEGORY_META[c].label).join(', ')} - set to an automatic issuing rule, so not included in this manual run.
              </p>
            )}
            {enabledManualCategories.map((c) => (
              <CategoryReview
                key={c} category={c} orgId={orgId} championshipId={championship.id} filters={filters}
                templateName={templates.find((t) => t.id === templateId[c])?.name ?? DEFAULT_TEMPLATE_LABEL}
                triggerLabel={TRIGGER_OPTIONS.find((o) => o.value === trigger[c])!.label}
                excluded={excludedFor(c)}
                onToggle={(key) => onToggleRecipient(c, key)}
                onSeed={(rows) => {
                  seedIfNeeded(c, rows);
                  setCount(c, { total: rows.length, already: rows.filter((r) => r.already_issued).length });
                }}
              />
            ))}
          </div>
        </Section>
      )}
    </Modal>
  );
}

/* ----------------------------- Event picker ----------------------------- */

export function GenerateModal({ orgId, championship, templates, templatesLoading = false, onClose, invalidate, sportScope }: {
  orgId: string; championship?: Champ; templates: Template[]; templatesLoading?: boolean;
  onClose: () => void; invalidate: (string | null)[];
  /** A sport organiser's sports: the run is limited to them (and to sport categories). */
  sportScope?: string[];
}) {
  const [champId, setChampId] = useState('');
  const [started, setStarted] = useState(false);
  const champs = useApi<{ rows: Array<{ id: string; name: string; pending: number }> }>(
    championship ? null : `/organizations/${orgId}/certificates/pending-by-event`,
  );

  // Opened from a specific event's own Certificates tab, `championship` is already
  // known. Opened from the org-wide Certificates Manager, ask which event first -
  // every category and filter downstream is scoped to one event at a time.
  if (!championship) {
    // Nothing pending across all six categories means nothing this picker can start -
    // an event with a flat 0 is noise, not a choice.
    const withPending = (champs.data?.rows ?? []).filter((c) => c.pending > 0);
    const picked = withPending.find((c) => c.id === champId);
    if (picked && started) return <Wizard orgId={orgId} championship={picked} templates={templates} templatesLoading={templatesLoading} onClose={onClose} invalidate={invalidate} />;
    return (
      <Modal title={MODAL_TITLE} onClose={onClose}
        footer={<ModalFooter onCancel={onClose} onConfirm={() => setStarted(true)} disabled={!picked} confirmLabel="Continue"
          note={picked ? `${picked.pending} waiting in this event` : undefined} />}>
        <div className="grid gap-4">
          <div>
            <span className={MODAL_LABEL}>Championship</span>
            {champs.isLoading ? (
              <Skeleton className="h-10 w-full" rounded="rounded-full" />
            ) : withPending.length ? (
              <PickList className={PICK} ariaLabel="Championship" placeholder="Choose a championship..." searchPlaceholder="Search events"
                value={champId} onChange={setChampId}
                options={withPending.map((c) => ({ value: c.id, label: c.name, hint: `${c.pending} waiting` }))} />
            ) : (
              <p className="rounded-full bg-slate-50 px-4 py-2.5 text-[13px] text-slate-500 dark:bg-slate-800/40 dark:text-slate-400">No event has certificates waiting right now.</p>
            )}
          </div>

          {picked ? (
            <Section title="What happens next">
              <ol className="grid gap-2">
                {STEP_LABELS.map((s, i) => (
                  <li key={s.label} className={cn(CARD, 'flex items-center gap-3 p-3')}>
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300" aria-hidden>{s.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-slate-900 dark:text-slate-100">{i + 1}. {s.label}</span>
                      <span className="block text-[12px] text-slate-500 dark:text-slate-400">{s.desc}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </Section>
          ) : !champs.isLoading && (
            <div className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-200 p-4 dark:border-slate-700">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300" aria-hidden><Award size={18} /></span>
              <p className="text-[13px] text-slate-500 dark:text-slate-400">
                {withPending.length
                  ? 'Pick an event to start. You choose who gets certificates and the template for each, then review the list before anything is issued.'
                  : 'Certificates show up here once an event has results, rosters or staff to certify.'}
              </p>
            </div>
          )}
        </div>
      </Modal>
    );
  }

  return <Wizard orgId={orgId} championship={championship} templates={templates} templatesLoading={templatesLoading} onClose={onClose} invalidate={invalidate} sportScope={sportScope} />;
}
