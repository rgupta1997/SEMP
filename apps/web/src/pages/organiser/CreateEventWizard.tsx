import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, CalendarDays, ChevronDown, ChevronLeft, ClipboardList, Clock, Globe, Landmark, Lock, MapPin, Send, Shirt, Trophy, User, Users } from 'lucide-react';
import { ENTRY_LEVEL_META, ENTRY_LEVELS, GEO_POPULAR_CITIES, HOST_CITIES_MAX, isIntraLevel, type EntryLevel } from '@semp/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useApi, useApiMutation } from '../../lib/hooks';
import { useOrgUnits } from '../../lib/units';
import { INVITATION_STATUS } from '../../lib/inviteStatus';
import { useWorkspace } from '../../lib/useWorkspace';
import { Input, Select, choiceDialog, cn, confirmDialog, toast } from '../../components/ui';
import { CityMultiPicker, type CityValue } from '../../components/CityPicker';
import { ChoiceCard, EventPreview, IdeaChips, NameFeedback, QnaInput, QuestionCard, WizardProgress, initialsOf, type PreviewRow } from './create/WizardParts';
import { SportsSetupStep, SportsStep, useSportPicker } from './create/SportsStep';
import { ReviewStep } from './create/ReviewStep';
import { DateRangeCalendar } from './create/DateRangeCalendar';
import { AddressLine, useAddressCheck } from './create/AddressCheck';
import { QuickInvite } from './create/QuickInvite';

// Phones: the page is a column the size of the screen, so the question card can fill it.
// The About step widens on large screens to fit the side preview.
const PHONE_FILL = 'mx-auto flex min-h-[calc(100dvh-var(--create-chrome))] max-w-3xl flex-col [--create-chrome:9rem] sm:block sm:min-h-0';
const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// Unit labels are tenant-configurable ("Campus", "Branch"): English plurals for the common cases.
const pluralize = (w: string) =>
  /(s|x|z|ch|sh)$/i.test(w) ? `${w}es` : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`;
const dateText = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const LEVEL_ICON: Record<EntryLevel, typeof Building2> = { organization: Building2, campus: Landmark, department: Users };
const STEP = { about: 0, sports: 1, invite: 2, review: 3 } as const;
// The Sports step asks two questions: which sports, then how each is played.
type SportsQ = 'pick' | 'setup';
const HOSTS_PER_PAGE = 6;
// Starter names offered under an empty name box.
const NAME_IDEAS = (year: number) => [`Annual Sports Day ${year}`, `Inter-College Cup ${year}`, `Corporate Games ${year}`, `Sports Fest '${String(year).slice(2)}`];
// Tap-to-add cities on the "where" question.
const CITY_IDEAS_SHOWN = 6;
// Preview row icons, by question key (the name sits in the preview's banner).
const PREVIEW_ICON: Record<string, ReactNode> = {
  dates: <CalendarDays size={14} />, where: <MapPin size={14} />, host: <Building2 size={14} />, compete: <Users size={14} />, participate: <Shirt size={14} />, visibility: <Globe size={14} />,
};
const PREVIEW_LABEL: Record<string, string> = { dates: 'When', where: 'Where', host: 'Run by', compete: 'Who competes', participate: 'Taking part', visibility: 'Who can see it' };

interface Question { key: string; question: string; hint?: ReactNode; answer: string; body: ReactNode; validate?: () => string | null }

/**
 * Create an event as a short conversation: one question on screen at a time. The answers
 * stay in the browser until the last "About" question, which creates the draft.
 */
export function CreateEventWizard() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [step, setStep] = useState<number>(STEP.about);
  const [sportsQ, setSportsQ] = useState<SportsQ>('pick');
  const [setupNow, setSetupNow] = useState<boolean | null>(null);
  const [qKey, setQKey] = useState('name');
  const [eventId, setEventId] = useState<string | null>(null);
  // Held here, not in the step: a sport still saving when you move on shows on the next step.
  const sportPicker = useSportPicker(eventId);
  const [error, setError] = useState<string | null>(null);
  const [inviteNow, setInviteNow] = useState<boolean | null>(null);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [editSlug, setEditSlug] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [cities, setCities] = useState<CityValue[]>([]);
  const cityNames = cities.map((c) => c.name);
  const effectiveSlug = slugTouched ? slug : slugify(name);

  // The host decides whose name is on certificates: asked only when there is a real choice.
  const ws = useWorkspace();
  const hostable = ws.contexts.filter((c) => c.kind === 'org' && !c.archived && c.roleCodes.some((r) => r === 'owner' || r === 'org_admin'));
  const [hostOrgId, setHostOrgId] = useState('');
  // Six organisations at a time; the picked one always shows, even past the cut.
  const [hostsShown, setHostsShown] = useState(HOSTS_PER_PAGE);
  const shownHosts = hostable.filter((o, i) => i < hostsShown || o.id === hostOrgId);
  const resolvedHostId = hostable.length > 1 ? hostOrgId : hostable[0]?.id ?? '';
  const hostName = resolvedHostId ? hostable.find((o) => o.id === resolvedHostId)?.name ?? '' : 'Just me';
  const [entryLevel, setEntryLevel] = useState<EntryLevel>('organization');
  const [scopeUnitId, setScopeUnitId] = useState('');
  const [hostParticipates, setHostParticipates] = useState(true);
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  // A new host may have no campuses or departments, so "who competes" starts over.
  const pickHost = (id: string) => { if (id === hostOrgId) return; setHostOrgId(id); setEntryLevel('organization'); setScopeUnitId(''); };
  const { data: hostEnt } = useApi<{ org: { capabilities: string[] } }>(resolvedHostId ? `/me/entitlements?organizationId=${resolvedHostId}` : null);
  const hostGranted = hostEnt?.org.capabilities;
  const { units, labels, campuses, isLoading: unitsLoading } = useOrgUnits(resolvedHostId || null);
  const activeCampuses = campuses.filter((c) => c.status === 'ACTIVE');
  const activeDepartments = units.flatMap((c) => (c.children ?? []).filter((d) => d.status === 'ACTIVE'));
  // "Who competes" only matters when the host has campuses or departments to pit against each other.
  const canRunInternal = !!resolvedHostId && (activeCampuses.length > 0 || activeDepartments.length > 0);
  const levelLabel = (lvl: EntryLevel) => (ENTRY_LEVEL_META[lvl].intra && resolvedHostId
    ? `Between ${pluralize((lvl === 'campus' ? labels.campus : labels.department).toLowerCase())}`
    : ENTRY_LEVEL_META[lvl].label);

  const create = useApiMutation((body: any) => api('POST', '/championships', body), ['/championships']);
  const update = useApiMutation((body: any) => api('PATCH', `/championships/${eventId}`, body), ['/championships']);
  const openReg = useApiMutation(
    () => api('PATCH', `/championships/${eventId}/status`, { status: 'registration_open' }),
    // The sidebar nav is derived from `mine`, so it must refresh on a status change.
    ['/championships', '/championships/mine'],
  );
  const saving = create.isPending || update.isPending;
  // Set the moment a save starts (state lags a render): a second tap must never send a second create,
  // whose duplicate-address error would hide the first one's success.
  const savingRef = useRef(false);

  const when = startDate && endDate ? (startDate === endDate ? dateText(startDate) : `${dateText(startDate)} - ${dateText(endDate)}`) : '';
  const visibilityText = isIntraLevel(entryLevel) ? 'Private' : visibility === 'public' ? 'Anyone (public)' : 'Only who I invite';

  const address = useAddressCheck(effectiveSlug, name, eventId);
  const addressTaken = !!address.check && !address.check.available;

  const questions: Question[] = [
    {
      key: 'name', question: 'What will your event be called?', answer: name,
      validate: () => (!name.trim() ? 'Type a name to continue' : !effectiveSlug ? 'The web address cannot be empty'
        : addressTaken ? 'That web address is taken. Use the free one below or change it.' : null),
      body: (
        <>
          <QnaInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Genesis Sports Fest '26" autoFocus icon={<Trophy size={18} />} className="text-lg" />
          {/* The web address follows the name and is checked live; changing it is rare. */}
          {editSlug ? (
            <label className="mt-2 flex items-center gap-2 text-[13px] text-slate-500 dark:text-slate-400"><span className="shrink-0">sportagon.app/</span>
              <Input value={effectiveSlug} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} className="h-9 min-w-0 max-w-xs rounded-lg text-sm" autoFocus />
              {/* Done closes it; an emptied box goes back to the address made from the name. */}
              <button type="button" onClick={() => { if (!slug) setSlugTouched(false); setEditSlug(false); }} data-qa="slug-done"
                className="shrink-0 rounded-lg px-2 py-1 font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">Done</button></label>
          ) : null}
          <AddressLine slug={effectiveSlug} check={address.check} checking={address.checking} hideAddress={editSlug}
            onChange={() => setEditSlug(true)} onUse={(sl) => { setSlugTouched(true); setSlug(sl); setEditSlug(false); setError(null); }} />
          {name.trim() ? <NameFeedback name={name} /> : <IdeaChips qa="name-ideas" title="Need an idea? Tap one, then make it yours." ideas={NAME_IDEAS(new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0))} onPick={setName} />}
        </>
      ),
    },
    {
      key: 'dates', question: 'When does it start and end?', hint: 'Tap the first day, then the last. One-day event? Tap the same day twice.', answer: when,
      validate: () => (!startDate ? 'Tap the day it starts' : !endDate ? 'Now tap the last day (the same day again for a one-day event)' : null),
      body: <DateRangeCalendar start={startDate} end={endDate} onChange={(s, e) => { setStartDate(s); setEndDate(e); }} />,
    },
    {
      key: 'where', question: 'Where is it being held?', hint: 'Search for a city and pick it. Add more if it runs in several.', answer: cityNames.join(', '),
      validate: () => (cities.length ? null : 'Add at least one city (search, then pick it from the list)'),
      body: (
        <>
          <CityMultiPicker value={cities} onChange={setCities} max={HOST_CITIES_MAX} size="lg" />
          <IdeaChips qa="city-ideas" title="Popular cities"
            ideas={GEO_POPULAR_CITIES.filter((c) => !cities.some((v) => v.id === c.id)).slice(0, CITY_IDEAS_SHOWN).map((c) => c.name)}
            onPick={(n) => { const c = GEO_POPULAR_CITIES.find((p) => p.name === n); if (c) setCities([...cities, c].slice(0, HOST_CITIES_MAX)); }} />
        </>
      ),
    },
    ...(hostable.length > 1 ? [{
      key: 'host', question: 'Who is running it?', hint: "Their name goes on the certificates.", answer: hostName,
      body: (
        <div>
          <div className="grid gap-2 sm:grid-cols-2" data-qa="host-cards">
            <ChoiceCard compact selected={!hostOrgId} onClick={() => pickHost('')} icon={<User size={17} />} title="Just me" body="In my own name" />
            {shownHosts.map((o) => (
              <ChoiceCard key={o.id} compact selected={hostOrgId === o.id} onClick={() => pickHost(o.id)} icon={initialsOf(o.name)} title={o.name} />
            ))}
          </div>
          {hostable.length > shownHosts.length && (
            <button type="button" onClick={() => setHostsShown((n) => n + HOSTS_PER_PAGE)} data-qa="hosts-more"
              className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 py-2 text-[13px] font-semibold text-slate-600 hover:border-brand-400 hover:text-brand-700 dark:border-slate-600 dark:text-slate-300">
              Show more ({hostable.length - shownHosts.length} left)<ChevronDown size={14} aria-hidden />
            </button>
          )}
        </div>
      ),
    }] : []),
    ...(canRunInternal || (!!resolvedHostId && unitsLoading) ? [{
      key: 'compete', question: 'Who will compete?', answer: levelLabel(entryLevel),
      body: (
        <div className="grid gap-2">
          {ENTRY_LEVELS.map((lvl) => {
            const Icon = LEVEL_ICON[lvl];
            const capNeeded = lvl === 'campus' ? 'intra_campus' : lvl === 'department' ? 'intra_department' : null;
            const noUnits = ENTRY_LEVEL_META[lvl].intra && !unitsLoading && (lvl === 'campus' ? activeCampuses.length === 0 : activeDepartments.length === 0);
            const planLocked = !!capNeeded && !!hostGranted && !hostGranted.includes(capNeeded);
            const note = planLocked ? 'Not on this organisation’s plan' : noUnits ? 'None set up yet' : unitsLoading && ENTRY_LEVEL_META[lvl].intra ? 'Checking…' : undefined;
            return (
              <ChoiceCard key={lvl} selected={entryLevel === lvl} disabled={!!note}
                onClick={() => { setEntryLevel(lvl); setScopeUnitId(''); }}
                icon={<Icon size={18} />} title={levelLabel(lvl)} body={ENTRY_LEVEL_META[lvl].description} note={note} />
            );
          })}
          {entryLevel === 'department' && activeCampuses.length > 0 && (
            <label className="mt-2 block max-w-sm"><span className="mb-1 block text-[13px] font-semibold text-slate-600 dark:text-slate-300">Only one {labels.campus.toLowerCase()}? (optional)</span>
              <Select value={scopeUnitId} onChange={(e) => setScopeUnitId(e.target.value)}>
                <option value="">Every {labels.department.toLowerCase()} in the organisation</option>
                {activeCampuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select></label>
          )}
        </div>
      ),
    }] : []),
    ...(entryLevel === 'organization' && resolvedHostId ? [{
      key: 'participate', question: 'Are you taking part too?', answer: hostParticipates ? 'Yes, we are playing' : 'No, only running it',
      body: (
        <div className="grid gap-2 sm:grid-cols-2">
          <ChoiceCard selected={hostParticipates} onClick={() => { setHostParticipates(true); }} icon={<Shirt size={18} />} title="Yes, we are playing" body={`${hostName} is entered and approved straight away.`} />
          <ChoiceCard selected={!hostParticipates} onClick={() => { setHostParticipates(false); }} icon={<ClipboardList size={18} />} title="No, only running it" body="We organise; others compete." />
        </div>
      ),
    }] : []),
    // An internal event has no outside audience, so it is always private and not asked.
    ...(!isIntraLevel(entryLevel) ? [{
      key: 'visibility', question: 'Who can see it?', answer: visibilityText,
      body: (
        <div className="grid gap-2 sm:grid-cols-2">
          <ChoiceCard selected={visibility === 'public'} onClick={() => { setVisibility('public'); }} icon={<Globe size={18} />} title="Anyone" body="Listed in Discover. Any organisation can find it and ask to join." />
          <ChoiceCard selected={visibility === 'private'} onClick={() => { setVisibility('private'); }} icon={<Lock size={18} />} title="Only who I invite" body="Hidden from Discover. Invite-only." />
        </div>
      ),
    }] : []),
  ];
  const qIndex = Math.max(0, questions.findIndex((q) => q.key === qKey));
  const q = questions[qIndex];
  // Choice questions start with a default, so only answers the user has reached count as given.
  const [furthest, setFurthest] = useState(0);
  useEffect(() => { if (qIndex > furthest) setFurthest(qIndex); }, [qIndex, furthest]);
  const previewRows: PreviewRow[] = questions.filter((x) => x.key !== 'name').map((x) => {
    const i = questions.indexOf(x);
    return { key: x.key, icon: PREVIEW_ICON[x.key], label: PREVIEW_LABEL[x.key] ?? x.question, value: i < qIndex || (i <= furthest && i !== qIndex) ? x.answer : '',
      onEdit: i <= furthest ? () => { setError(null); setQKey(x.key); } : undefined };
  });

  function go(i: number) { setError(null); setStep(i); window.scrollTo({ top: 0 }); }
  const goSports = (q: SportsQ) => { setSportsQ(q); go(STEP.sports); };
  // Next moves on only after the answer has rendered: it can add or remove the questions
  // that follow (a host brings "Are you taking part?"). Picking a card only selects it.
  const [advanceFrom, setAdvanceFrom] = useState<string | null>(null);
  function next(fromKey = q.key) { if (savingRef.current) return; setError(null); setAdvanceFrom(fromKey); }
  // Waits while the host's campuses load, since they decide whether "Who will compete?" is asked.
  const settling = !!resolvedHostId && unitsLoading;
  useEffect(() => {
    if (!advanceFrom || settling) return;
    setAdvanceFrom(null);
    const i = questions.findIndex((x) => x.key === advanceFrom);
    if (i >= 0 && i < questions.length - 1) setQKey(questions[i + 1].key);
    else saveDraft();
  });
  const submitQuestion = () => { const msg = q.validate?.(); if (msg) setError(msg); else next(); };

  // The first save creates the draft (and makes the creator its organiser); later ones edit it.
  function saveDraft() {
    if (savingRef.current) return;
    savingRef.current = true;
    const body = {
      name: name.trim(), slug: effectiveSlug, host_cities: cityNames, host_city_ids: cities.map((c) => c.id).filter(Boolean), start_date: startDate, end_date: endDate,
      visibility: isIntraLevel(entryLevel) ? 'private' : visibility,
      ...(hostable.length > 1 ? { host_organization_id: hostOrgId || null } : {}),
      entry_level: entryLevel,
      entry_scope_unit_id: entryLevel === 'department' && scopeUnitId ? scopeUnitId : null,
      host_participates: entryLevel === 'organization' ? hostParticipates : false,
    };
    const onError = (err: any) => {
      // Someone took the address after the live check: back to the question that fixes it.
      if (err?.status === 409) { setQKey('name'); setError('That web address was just taken by another event. Pick the free one below.'); return; }
      setError(err.message ?? 'Could not save the event');
    };
    const onSettled = () => { savingRef.current = false; };
    if (eventId) update.mutate(body, { onSuccess: () => go(STEP.sports), onError, onSettled });
    else create.mutate(body, { onSuccess: async (ev: any) => { setEventId(ev.id); await refresh(); go(STEP.sports); }, onError, onSettled });
  }

  // Leaving mid-flow asks first: once the draft exists, keep it or throw it away.
  const { data: invitesRaw = [] } = useApi<any[]>(eventId ? `/championships/${eventId}/invitations` : null);
  const sentInvites = invitesRaw.filter((i) => i.status === INVITATION_STATUS.PENDING || i.status === INVITATION_STATUS.ACCEPTED);
  const leave = async () => {
    const goList = () => navigate('/championships');
    if (!eventId) {
      if (!name.trim() && !startDate && !cities.length) return goList();
      const c = await choiceDialog({ title: 'Leave without saving?', message: 'Your answers so far are not saved yet. The draft is created at the end of the first step.',
        choices: [{ value: 'stay', label: 'Keep building', tone: 'ghost' }, { value: 'leave', label: 'Discard and leave', tone: 'danger' }] });
      if (c === 'leave') goList();
      return;
    }
    const c = await choiceDialog({
      title: 'Keep this event as a draft?',
      message: <>"{name.trim()}" is saved as a draft with everything so far. Keep it to finish later, or discard it for good.
        {sentInvites.length > 0 && <> Discarding also withdraws the {sentInvites.length} invitation{sentInvites.length === 1 ? '' : 's'} you sent.</>}</>,
      choices: [{ value: 'stay', label: 'Keep building', tone: 'ghost' }, { value: 'discard', label: 'Discard', tone: 'danger' }, { value: 'keep', label: 'Keep as draft', tone: 'primary' }],
    });
    if (c === 'keep') { toast.success('Saved as a draft'); goList(); }
    else if (c === 'discard') {
      try { await api('DELETE', `/championships/${eventId}`); await refresh(); toast.success('Draft discarded'); goList(); }
      catch (e: any) { toast.error(e.message ?? 'Could not discard the draft'); }
    }
  };

  const finish = async (open: boolean) => {
    if (!open) { toast.success('Saved as a draft'); navigate(`/championships/${eventId}`); return; }
    if (!(await confirmDialog({ title: 'Open registration?', message: 'The event becomes visible and organisations can start entering.', confirmLabel: 'Open registration' }))) return;
    openReg.mutate(undefined, {
      onSuccess: () => { toast.success('Registration opened'); navigate(`/championships/${eventId}`); },
      onError: (e: any) => toast.error(e.message),
    });
  };

  const isLast = qIndex === questions.length - 1;
  const preview = <EventPreview name={name.trim()} rows={previewRows} current={q.key} />;
  return (
    <div className={cn(PHONE_FILL, step === STEP.about && 'xl:max-w-5xl')}>
      <button type="button" onClick={leave} data-qa="create-back"
        className="group mb-4 inline-flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm font-semibold text-slate-600 transition hover:bg-brand-50 hover:text-brand-700 dark:text-slate-300 dark:hover:bg-brand-500/10 dark:hover:text-brand-300">
        <span className="grid h-7 w-7 place-items-center rounded-full border border-slate-200 bg-white text-slate-500 transition group-hover:border-brand-300 group-hover:text-brand-700 dark:border-slate-700 dark:bg-slate-900" aria-hidden>
          <ChevronLeft size={15} />
        </span>
        Back to championships
      </button>
      <WizardProgress current={step} onGo={(i) => (i > STEP.about && !eventId ? undefined : i === STEP.sports ? goSports('pick') : go(i))} />

      {/* Wide screens: the event so far sits beside the question, so the card never moves down. */}
      {step === STEP.about && (
        <div className="flex flex-1 flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start xl:gap-6">
          <QuestionCard key={q.key} qa={`q-${q.key}`} eyebrow={`Question ${qIndex + 1} of ${questions.length}`} question={q.question} hint={q.hint} error={error}
            onBack={qIndex > 0 ? () => { setError(null); setQKey(questions[qIndex - 1].key); } : undefined}
            onNext={submitQuestion} nextDisabled={saving} nextLabel={isLast ? (saving ? 'Saving…' : eventId ? 'Save & continue' : 'Create & continue') : 'Next'}
            inlineAside={q.key !== 'dates' && preview}>
            {/* Answers are locked while the draft saves. */}
            <fieldset disabled={saving} className="min-w-0 disabled:opacity-70">{q.body}</fieldset>
          </QuestionCard>
          <aside className="hidden xl:block" data-qa="preview-side">
            <EventPreview name={name.trim()} rows={previewRows} current={q.key} stacked />
          </aside>
        </div>
      )}

      {step === STEP.sports && eventId && sportsQ === 'pick' && (
        <QuestionCard key="q-sports" qa="q-sports" form={false} eyebrow={`Question 1 of ${sportPicker.count ? 2 : 1}`} question="What sports do you want to play?" hint="Tap each sport you want."
          onBack={() => { setQKey(questions[questions.length - 1].key); go(STEP.about); }}
          onNext={() => (sportPicker.count ? goSports('setup') : go(STEP.invite))} nextLabel="Next">
          <SportsStep picker={sportPicker} />
        </QuestionCard>
      )}

      {step === STEP.sports && eventId && sportsQ === 'setup' && (
        <QuestionCard key="q-setup" qa="q-setup" form={false} eyebrow="Question 2 of 2" question="How will each sport be played?"
          hint="Choose a format and categories for each sport now, or leave it for later."
          onBack={() => goSports('pick')} onNext={() => go(STEP.invite)} nextLabel="Continue" nextDisabled={setupNow === null}>
          <div className="grid gap-2 sm:grid-cols-2">
            <ChoiceCard selected={setupNow === true} onClick={() => setSetupNow(true)} icon={<ClipboardList size={18} />} title="Set up now" body="Pick a format and categories here." />
            <ChoiceCard selected={setupNow === false} onClick={() => setSetupNow(false)} icon={<Clock size={18} />} title="Later" body="Set up from workspace." />
          </div>
          {setupNow && <div className="mt-5"><SportsSetupStep picker={sportPicker} onAddSports={() => goSports('pick')} /></div>}
        </QuestionCard>
      )}

      {step === STEP.invite && eventId && (
        <QuestionCard qa="q-invite" form={false} eyebrow={name} question="Do you want to invite organisations now?" hint="They get a request, confirm, and add their own teams."
          onBack={() => goSports(sportPicker.count ? 'setup' : 'pick')} onNext={() => go(STEP.review)} nextLabel="Continue" nextDisabled={inviteNow === null}>
          <div className="grid gap-2 sm:grid-cols-2">
            <ChoiceCard selected={inviteNow === true} onClick={() => setInviteNow(true)} icon={<Send size={18} />} title="Yes, invite now" body="Search and send requests here." />
            <ChoiceCard selected={inviteNow === false} onClick={() => setInviteNow(false)} icon={<Clock size={18} />} title="Later" body="Invite any time from the event." />
          </div>
          {inviteNow && <div className="mt-5"><QuickInvite eventId={eventId} hostOrgId={resolvedHostId || undefined} /></div>}
        </QuestionCard>
      )}

      {step === STEP.review && eventId && (
        <QuestionCard qa="q-review" form={false} eyebrow={name} question="All set? Check and launch." onBack={() => go(STEP.invite)}
          onNext={() => finish(true)} nextDisabled={openReg.isPending} nextLabel={openReg.isPending ? 'Opening…' : 'Open registration'}
          extraActions={<button type="button" onClick={() => finish(false)} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">Save as draft</button>}>
          <ReviewStep eventId={eventId} name={name}
            basics={[name, when, cityNames.join(', ')].filter(Boolean).join(' · ')}
            who={[hostable.length ? `Run by ${hostName}` : null, levelLabel(entryLevel), entryLevel === 'organization' && resolvedHostId ? (hostParticipates ? 'playing too' : 'not playing') : null, visibilityText].filter(Boolean).join(' · ')}
            onGo={(t) => { if (t === 'about') { setQKey('name'); go(STEP.about); } else if (t === 'setup') { setSetupNow(true); goSports('setup'); } else if (t === 'sports') goSports('pick'); else go(STEP[t]); }} />
        </QuestionCard>
      )}
    </div>
  );
}
