// Athletics settings: one tab for every event, one for the event it was opened from.
import { Info } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ATHLETICS_DEFAULTS, ATHLETICS_POINTS_PRESETS, ATHLETICS_RELAY, type AthleticsDrawView, type AthleticsEventOwnSettings, type AthleticsEventSettingKey, type AthleticsSettings } from '@semp/shared';
import { api } from '../../lib/api';
import { useApi, useApiMutation } from '../../lib/hooks';
import { Button, cn, FieldError, Modal, PILL_FIELD, Spinner, Toggle, toast } from '../../components/ui';
import { ViewTabs } from '../schedule/ScheduleParts';
import { CountField } from './CountField';

const tableText = (t: readonly number[]) => t.join(', ');
const parseTable = (s: string): number[] | null => {
  const parts = s.split(/[,\s]+/).filter(Boolean).map(Number);
  return parts.length && parts.length <= 20 && parts.every((n) => Number.isFinite(n) && n >= 0) ? parts : null;
};

type EventForm = { counts: boolean; ownPoints: boolean; text: string; different: boolean; vals: AthleticsEventOwnSettings };
const eventForm = (v: AthleticsDrawView): EventForm => {
  const es = v.event_settings;
  return {
    counts: v.event_points.counts, ownPoints: !!v.event_points.table,
    text: tableText(v.event_points.table ?? v.settings.points.table),
    different: Object.keys(es.own).length > 0,
    vals: Object.fromEntries(es.keys.map((k) => [k, es.own[k] ?? es.championship[k]])),
  };
};

/** What "same as all events" pays this event: relays follow the relay setting. */
const relayDefault = (v: AthleticsDrawView) => {
  const p = v.settings.points;
  if (v.event?.scoringType !== 'TIME_ASC_TEAM') return p.table.join(', ');
  if (p.relayTable) return p.relayTable.join(', ');
  return p.relayMultiplier === 1 ? p.table.join(', ') : `${p.table.join(', ')} × ${p.relayMultiplier}`;
};

const SETTING_TEXT: Record<AthleticsEventSettingKey, (s: AthleticsDrawView['event_settings']['championship']) => string> = {
  timing: (s) => (s.timing === 'hand' ? 'hand timing' : 'fully automatic'),
  windEnabled: (s) => (s.windEnabled ? 'wind on' : 'wind off'),
  jumpOff: (s) => (s.jumpOff ? 'jump-off on' : 'jump-off off'),
  fieldAttempts: (s) => `${s.fieldAttempts} attempts`,
  fieldFinalists: (s) => `top ${s.fieldFinalists} get more`,
};

/** `draw`: the event it was opened from, which gets its own tab. */
export function AthleticsSettingsModal({ eventId, onClose, draw }: { eventId: string; onClose: () => void; draw?: { view: AthleticsDrawView; path: string } }) {
  const path = `/championships/${eventId}/athletics-settings`;
  const qc = useQueryClient();
  const [tab, setTab] = useState<'all' | 'event'>('all');
  const [ef, setEf] = useState<EventForm | null>(draw ? eventForm(draw.view) : null);
  const [efError, setEfError] = useState<string | null>(null);
  const saveEvent = useApiMutation((body: unknown) => api('PUT', `${draw!.path}/event-settings`, body), [], (res: any) => {
    if (res?.rounds && draw) qc.setQueryData([draw.path], res);
  });
  const eventName = draw?.view.event?.name ?? 'This event';
  const { data } = useApi<AthleticsSettings>(path);
  const [s, setS] = useState<AthleticsSettings | null>(null);
  const [points, setPoints] = useState('');
  const [pointsError, setPointsError] = useState<string | null>(null);
  // Relays: null = place points times the multiplier, text = their own table.
  const [relayText, setRelayText] = useState<string | null>(null);
  const [relayError, setRelayError] = useState<string | null>(null);
  useEffect(() => {
    if (data && !s) { setS(data); setPoints(tableText(data.points.table)); setRelayText(data.points.relayTable ? tableText(data.points.relayTable) : null); }
  }, [data, s]);
  const save = useApiMutation((body: AthleticsSettings) => api('PUT', path, body), [path], () => {
    // Lanes change every event's suggested rounds, not just the one open.
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').endsWith('/athletics') });
  });

  const submitEvent = () => {
    if (!ef || !draw) return;
    const table = ef.ownPoints ? parseTable(ef.text) : null;
    if (ef.ownPoints && !table) { setEfError('Points per place, like 10, 7, 5'); return; }
    saveEvent.mutate({ counts: ef.counts, table, settings: ef.different ? ef.vals : {} }, {
      onSuccess: () => { toast.success(`${eventName} settings saved`); onClose(); },
      onError: (e: any) => toast.error(e.message),
    });
  };
  const submit = () => {
    if (tab === 'event') return submitEvent();
    if (!s) return;
    const table = parseTable(points);
    if (!table) { setPointsError('Points per place, like 5, 3, 1'); return; }
    const relayTable = relayText == null ? null : parseTable(relayText);
    if (relayText != null && !relayTable) { setRelayError('Relay points per place, like 10, 6, 2'); return; }
    const { events: _events, ...rest } = s;
    save.mutate({ ...rest, points: { ...s.points, table, relayTable } } as AthleticsSettings, {
      onSuccess: () => { toast.success('Athletics settings saved'); onClose(); },
      onError: (e: any) => toast.error(e.message),
    });
  };
  const set = (patch: Partial<AthleticsSettings>) => setS((x) => (x ? { ...x, ...patch } : x));

  return (
    <Modal title="Athletics settings" onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={submit} disabled={tab === 'all' ? !s || save.isPending : saveEvent.isPending}>
          {save.isPending || saveEvent.isPending ? 'Saving...' : tab === 'all' ? 'Save for all events' : `Save for ${eventName}`}
        </Button>
      </>
    }>
      {draw && (
        <div className="mb-4 overflow-x-auto">
          <ViewTabs value={tab} onChange={setTab} options={[{ value: 'all', label: 'All events' }, { value: 'event', label: `${eventName} only` }]} />
        </div>
      )}
      {tab === 'event' && draw && ef ? (
        <EventTab view={draw.view} name={eventName} f={ef} setF={(patch) => { setEf((x) => (x ? { ...x, ...patch } : x)); setEfError(null); }} error={efError} />
      ) : !s ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <div className="space-y-5">
          <Callout><span className="font-bold">These apply to every athletics event</span> in this championship.{draw ? ` To change only ${eventName}, use the "${eventName} only" tab.` : ''}</Callout>

          <Section title="Track and timing">
            <Row label="Lanes on the track" hint="Used to suggest heats and seed lanes.">
              <CountField hideLabel label="Lanes on the track" value={s.lanes} min={4} max={10} onChange={(lanes) => set({ lanes })} />
            </Row>
            <Row label="Timing" hint="Hand timing shows tenths; fully automatic shows hundredths.">
              <ViewTabs size="sm" value={s.timing} onChange={(timing) => set({ timing })}
                options={[{ value: 'hand', label: 'Hand' }, { value: 'fully_automatic', label: 'Fully automatic' }]} />
            </Row>
            <Row label="Break ties to the thousandth" hint="Otherwise athletes with the same shown time share the place.">
              <Toggle label="Break ties to the thousandth" checked={s.thousandths} onChange={(thousandths) => set({ thousandths })} />
            </Row>
            <Row label="Record wind" hint="For sprints, hurdles, long jump and triple jump.">
              <Toggle label="Record wind" checked={s.windEnabled} onChange={(windEnabled) => set({ windEnabled })} />
            </Row>
            <Row label="Relay reserves" hint={s.relayReserves ? `Each relay team can name ${s.relayReserves} reserve${s.relayReserves === 1 ? '' : 's'} besides its 4 runners.` : 'Teams name only their 4 runners.'}>
              <CountField hideLabel label="Relay reserves" value={s.relayReserves} min={0} max={ATHLETICS_RELAY.maxReserves} onChange={(relayReserves) => set({ relayReserves })} />
            </Row>
          </Section>

          <Section title="Jumps and throws">
            <Row label="Jump-off for 1st" hint="High jump and pole vault, when two athletes tie for 1st.">
              <Toggle label="Jump-off for 1st" checked={s.jumpOff} onChange={(jumpOff) => set({ jumpOff })} />
            </Row>
            <Row label="Attempts in a final" hint={s.fieldAttempts <= 3 ? `Everyone gets ${s.fieldAttempts}, no cut. Qualifying rounds have 3.` : `Everyone gets 3, then the top ${s.fieldFinalists} get ${s.fieldAttempts - 3} more. Qualifying rounds have 3.`}>
              <CountField hideLabel label="Attempts in a final" value={s.fieldAttempts} min={1} max={ATHLETICS_DEFAULTS.attemptsMax} onChange={(fieldAttempts) => set({ fieldAttempts })} />
            </Row>
            {s.fieldAttempts > 3 && (
              <Row label="Athletes who get the extra attempts" hint="The top places after round 3; anyone tied for the last place goes on too.">
                <CountField hideLabel label="Athletes who get the extra attempts" value={s.fieldFinalists} min={2} max={16} onChange={(fieldFinalists) => set({ fieldFinalists })} />
              </Row>
            )}
          </Section>

          <Section title="College points">
            <div className="py-3">
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">Points per place</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">For 1st, 2nd, 3rd and so on, separated by commas. Places after the last number get 0.</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input aria-label="Points per place" className={cn(PILL_FIELD, 'w-44 px-4 font-mono')} value={points} onChange={(e) => { setPoints(e.target.value); setPointsError(null); }} />
                {Object.entries(ATHLETICS_POINTS_PRESETS).map(([name, t]) => {
                  const on = points.replace(/\s/g, '') === t.join(',');
                  return (
                    <button key={name} type="button" aria-pressed={on} onClick={() => { setPoints(tableText(t)); setPointsError(null); }}
                      className={cn('h-9 rounded-full border px-3.5 text-xs font-bold transition',
                        on ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300')}>
                      {name}
                    </button>
                  );
                })}
              </div>
              <FieldError>{pointsError}</FieldError>
            </div>
            <Row label="Tied places" hint="Split: two athletes tied 2nd share the points for 2nd and 3rd.">
              <ViewTabs size="sm" value={s.points.sharedPlaces} onChange={(sharedPlaces) => set({ points: { ...s.points, sharedPlaces } })}
                options={[{ value: 'split', label: 'Split' }, { value: 'full', label: 'Full to each' }]} />
            </Row>
            <div className="py-3">
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">Relay points</div>
              <div className="mt-2 overflow-x-auto">
                <ViewTabs size="sm" value={relayText == null ? 'times' : 'own'} onChange={(x) => {
                  setRelayError(null);
                  setRelayText(x === 'own' ? (relayText ?? tableText((parseTable(points) ?? s.points.table).map((n) => n * 2))) : null);
                }} options={[{ value: 'times', label: 'Place points times a number' }, { value: 'own', label: 'Own table' }]} />
              </div>
              {relayText == null ? (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <CountField hideLabel label="Relay points multiplier" value={s.points.relayMultiplier} min={0} max={10} step={0.5}
                    onChange={(relayMultiplier) => set({ points: { ...s.points, relayMultiplier } })} />
                  <span className="text-xs text-slate-500 dark:text-slate-400">Relays score the place points times this.</span>
                </div>
              ) : (
                <div className="mt-2">
                  <input aria-label="Relay points per place" className={cn(PILL_FIELD, 'w-44 px-4 font-mono')} placeholder="10, 6, 2" value={relayText}
                    onChange={(e) => { setRelayText(e.target.value); setRelayError(null); }} />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Every relay pays these for 1st, 2nd, 3rd and so on.</p>
                </div>
              )}
              <FieldError>{relayError}</FieldError>
            </div>
          </Section>
        </div>
      )}
    </Modal>
  );
}

function Callout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5 dark:border-brand-500/30 dark:bg-brand-500/10">
      <Info size={16} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
      <p className="text-sm text-brand-900 dark:text-brand-100">{children}</p>
    </div>
  );
}

/** One event's own points and settings; anything left "Same as all events" follows the other tab. */
function EventTab({ view, name, f, setF, error }: { view: AthleticsDrawView; name: string; f: EventForm; setF: (p: Partial<EventForm>) => void; error: string | null }) {
  const { keys, championship } = view.event_settings;
  const v = f.vals;
  const set = (patch: AthleticsEventOwnSettings) => setF({ vals: { ...v, ...patch } });
  const summary = keys.filter((k) => k !== 'fieldFinalists' || championship.fieldAttempts > 3).map((k) => SETTING_TEXT[k](championship)).join(', ');
  const finalOfficial = view.rounds.some((r) => r.round_type === 'final' && r.heats.some((h) => h.scorecard_status === 'locked'));
  return (
    <div className="space-y-5">
      <Callout><span className="font-bold">Only {name}.</span> Anything left on "Same as all events" follows the All events tab.</Callout>
      <Section title="College points">
        <Row label="Add to the college standings" hint="Turn off for a fun or exhibition event. Medals still go on athletes' profiles.">
          <Toggle label={`Add ${name} to the college standings`} checked={f.counts} onChange={(counts) => setF({ counts })} />
        </Row>
        {f.counts && (
          <div className="py-3">
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">Points per place</div>
            <div className="mt-2 overflow-x-auto">
              <ViewTabs size="sm" value={f.ownPoints ? 'own' : 'default'} onChange={(x) => setF({ ownPoints: x === 'own' })} options={[
                { value: 'default', label: `Same as all events (${relayDefault(view)})` },
                { value: 'own', label: 'Different' },
              ]} />
            </div>
            {f.ownPoints && (
              <div className="mt-2">
                <input aria-label={`Points per place for ${name}`} className={cn(PILL_FIELD, 'w-52 px-4 font-mono')} placeholder="10, 7, 5, 3, 1" value={f.text} onChange={(e) => setF({ text: e.target.value })} />
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">For 1st, 2nd, 3rd and so on, separated by commas. Places after the last number get 0.</p>
              </div>
            )}
            <FieldError>{error}</FieldError>
          </div>
        )}
      </Section>
      {keys.length > 0 && (
        <Section title="Event settings">
          <div className="overflow-x-auto py-3">
            <ViewTabs size="sm" value={f.different ? 'own' : 'default'} onChange={(x) => setF({ different: x === 'own' })} options={[
              { value: 'default', label: `Same as all events (${summary})` },
              { value: 'own', label: 'Different' },
            ]} />
          </div>
          {f.different && keys.includes('timing') && (
            <Row label="Timing" hint="Hand timing shows tenths; fully automatic shows hundredths.">
              <ViewTabs size="sm" value={v.timing ?? championship.timing} onChange={(timing) => set({ timing })}
                options={[{ value: 'hand', label: 'Hand' }, { value: 'fully_automatic', label: 'Fully automatic' }]} />
            </Row>
          )}
          {f.different && keys.includes('windEnabled') && (
            <Row label="Record wind" hint="A wind reading per race or attempt.">
              <Toggle label={`Record wind for ${name}`} checked={!!v.windEnabled} onChange={(windEnabled) => set({ windEnabled })} />
            </Row>
          )}
          {f.different && keys.includes('jumpOff') && (
            <Row label="Jump-off for 1st" hint="When two athletes tie for 1st in the final.">
              <Toggle label={`Jump-off for 1st in ${name}`} checked={!!v.jumpOff} onChange={(jumpOff) => set({ jumpOff })} />
            </Row>
          )}
          {f.different && keys.includes('fieldAttempts') && (
            <Row label="Attempts in the final" hint={(v.fieldAttempts ?? 6) <= 3 ? `Everyone gets ${v.fieldAttempts}, no cut.` : `Everyone gets 3, then the top ${v.fieldFinalists} get ${(v.fieldAttempts ?? 6) - 3} more.`}>
              <CountField hideLabel label="Attempts in the final" value={v.fieldAttempts ?? championship.fieldAttempts} min={1} max={ATHLETICS_DEFAULTS.attemptsMax} onChange={(fieldAttempts) => set({ fieldAttempts })} />
            </Row>
          )}
          {f.different && keys.includes('fieldFinalists') && (v.fieldAttempts ?? 0) > 3 && (
            <Row label="Athletes who get the extra attempts" hint="The top places after round 3; anyone tied for the last place goes on too.">
              <CountField hideLabel label="Athletes who get the extra attempts" value={v.fieldFinalists ?? championship.fieldFinalists} min={2} max={16} onChange={(fieldFinalists) => set({ fieldFinalists })} />
            </Row>
          )}
        </Section>
      )}
      {finalOfficial && <p className="text-xs text-amber-700 dark:text-amber-300">This final is already official, so its places and points are re-checked when you save. Other events stay as they are.</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="text-[11px] font-black uppercase tracking-wider text-slate-400">{title}</h3>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">{children}</div>
    </section>
  );
}

/** A setting on the left, its control on the right; stacks on a narrow screen. */
function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{label}</div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{hint}</div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
