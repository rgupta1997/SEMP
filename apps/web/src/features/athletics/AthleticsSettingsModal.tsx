// Event-wide athletics settings: lanes, timing, wind, jump-off and points.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ATHLETICS_POINTS_PRESETS, type AthleticsSettings } from '@semp/shared';
import { api } from '../../lib/api';
import { useApi, useApiMutation } from '../../lib/hooks';
import { Button, Field, FieldError, Input, Modal, Segmented, Spinner, Toggle, toast } from '../../components/ui';

const tableText = (t: readonly number[]) => t.join(', ');
const parseTable = (s: string): number[] | null => {
  const parts = s.split(/[,\s]+/).filter(Boolean).map(Number);
  return parts.length && parts.length <= 20 && parts.every((n) => Number.isFinite(n) && n >= 0) ? parts : null;
};

export function AthleticsSettingsModal({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const path = `/championships/${eventId}/athletics-settings`;
  const qc = useQueryClient();
  const { data } = useApi<AthleticsSettings>(path);
  const [s, setS] = useState<AthleticsSettings | null>(null);
  const [points, setPoints] = useState('');
  const [pointsError, setPointsError] = useState<string | null>(null);
  useEffect(() => { if (data && !s) { setS(data); setPoints(tableText(data.points.table)); } }, [data, s]);
  const save = useApiMutation((body: AthleticsSettings) => api('PUT', path, body), [path], () => {
    // Lanes change every event's suggested rounds, not just the one open.
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').endsWith('/athletics') });
  });

  const submit = () => {
    if (!s) return;
    const table = parseTable(points);
    if (!table) { setPointsError('Points per place, like 5, 3, 1'); return; }
    save.mutate({ ...s, points: { ...s.points, table } }, {
      onSuccess: () => { toast.success('Athletics settings saved'); onClose(); },
      onError: (e: any) => toast.error(e.message),
    });
  };
  const set = (patch: Partial<AthleticsSettings>) => setS((x) => (x ? { ...x, ...patch } : x));

  return (
    <Modal title="Athletics settings" onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={submit} disabled={!s || save.isPending}>{save.isPending ? 'Saving...' : 'Save'}</Button>
      </>
    }>
      {!s ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <div>
          <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">These apply to every athletics event in this championship.</p>
          <Field label="Lanes on the track">
            <Input type="number" min={4} max={10} className="w-24" value={s.lanes} onChange={(e) => set({ lanes: Math.min(10, Math.max(4, Number(e.target.value) || 8)) })} />
          </Field>
          <Field label="Timing" hint="Hand timing shows tenths; fully automatic shows hundredths.">
            <Segmented size="sm" value={s.timing} onChange={(timing) => set({ timing })}
              options={[{ value: 'hand', label: 'Hand' }, { value: 'fully_automatic', label: 'Fully automatic' }]} />
          </Field>
          <ToggleRow label="Break ties to the thousandth" hint="Otherwise athletes with the same shown time share the place." checked={s.thousandths} onChange={(thousandths) => set({ thousandths })} />
          <ToggleRow label="Record wind" hint="For sprints, hurdles, long jump and triple jump." checked={s.windEnabled} onChange={(windEnabled) => set({ windEnabled })} />
          <ToggleRow label="Jump-off for 1st" hint="High jump and pole vault, when two athletes tie for 1st." checked={s.jumpOff} onChange={(jumpOff) => set({ jumpOff })} />
          <Field label="Points per place">
            <div className="flex flex-wrap items-center gap-2">
              <Input className="w-40 font-mono" value={points} onChange={(e) => { setPoints(e.target.value); setPointsError(null); }} />
              {Object.entries(ATHLETICS_POINTS_PRESETS).map(([name, t]) => (
                <Button key={name} size="sm" variant="ghost" onClick={() => { setPoints(tableText(t)); setPointsError(null); }}>{name}</Button>
              ))}
            </div>
            <FieldError>{pointsError}</FieldError>
          </Field>
          <Field label="Tied places" hint="Split: two athletes tied 2nd share the points for 2nd and 3rd.">
            <Segmented size="sm" value={s.points.sharedPlaces} onChange={(sharedPlaces) => set({ points: { ...s.points, sharedPlaces } })}
              options={[{ value: 'split', label: 'Split the points' }, { value: 'full', label: 'Each gets full points' }]} />
          </Field>
          <Field label="Relay points multiplier" hint="Relays score the place points times this.">
            <Input type="number" min={0} max={10} step={0.5} className="w-24" value={s.points.relayMultiplier}
              onChange={(e) => set({ points: { ...s.points, relayMultiplier: Math.min(10, Math.max(0, Number(e.target.value) || 0)) } })} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-4">
      <div>
        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">{label}</div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{hint}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  );
}
