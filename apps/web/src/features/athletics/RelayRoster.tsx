// A relay team's roster on the start list: its 4 runners and named reserves.
// Organisers name them while the start lists are a draft; once published it's fixed.
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { ATHLETICS_RELAY, isReserveSlot, type AthleticsDrawView, type AthleticsSlotView } from '@semp/shared';
import { api } from '../../lib/api';
import { useApiMutation } from '../../lib/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '../../components/ui';
import { CardAction } from '../../components/CardAction';
import { PickList } from '../../components/PickList';

type Leg = NonNullable<AthleticsSlotView['legs']>[number];

/** "1 Aarav  2 Diya ..." then the reserves, or nothing when no one is named. */
export function RosterSummary({ legs, empty }: { legs: Leg[]; empty?: string }) {
  const runners = legs.filter((l) => !isReserveSlot(l.leg_no));
  const reserves = legs.filter((l) => isReserveSlot(l.leg_no));
  if (!legs.length) return empty ? <span className="block text-xs text-slate-400">{empty}</span> : null;
  return (
    <span className="mt-1 block space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
      {runners.length > 0 && (
        <span className="flex flex-wrap gap-x-3 gap-y-0.5">
          {runners.map((l) => <span key={l.leg_no} className="whitespace-nowrap"><span className="mr-1 font-mono text-[11px] font-bold text-slate-400">{l.leg_no}</span>{l.name}</span>)}
        </span>
      )}
      {reserves.length > 0 && (
        <span className="block text-slate-500 dark:text-slate-400">
          <span className="font-semibold">Reserve{reserves.length === 1 ? '' : 's'}:</span> {reserves.map((l) => l.name).join(', ')}
        </span>
      )}
    </span>
  );
}

/** Names a team's runners and reserves. Every pick saves the whole roster. */
export function RelayRosterEditor({ slot, squad, reserves, roundId, path, team }: {
  slot: AthleticsSlotView; squad: Array<{ user_id: string; name: string }>; reserves: number;
  roundId: string; path: string; team: string;
}) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const save = useApiMutation((legs: Array<{ leg_no: number; user_id: string }>) => api('PUT', `/athletics/rounds/${roundId}/roster`, { result_id: slot.result_id, legs }), [], (view: AthleticsDrawView) => {
    if (view?.rounds) qc.setQueryData([path], view);
  });
  const legs = slot.legs ?? [];
  const slots = ATHLETICS_RELAY.legs + reserves;
  const userAt = (n: number) => legs.find((l) => l.leg_no === n)?.user_id ?? '';
  // Picking someone already named elsewhere moves them here.
  const set = (n: number, userId: string) => {
    const next = Array.from({ length: slots }, (_, i) => i + 1)
      .map((leg) => ({ leg_no: leg, user_id: leg === n ? userId : userAt(leg) === userId ? '' : userAt(leg) }))
      .filter((l) => l.user_id);
    save.mutate(next, { onError: (e: any) => toast.error(e.message) });
  };
  const options = [{ value: '', label: 'Nobody yet' }, ...squad.map((m) => ({ value: m.user_id, label: m.name }))];
  const label = (n: number) => (isReserveSlot(n) ? `Reserve ${n - ATHLETICS_RELAY.legs}` : `Leg ${n}`);

  return (
    <div className="px-3 pb-2.5 pl-[3.75rem]">
      <div className="flex items-start justify-between gap-2">
        <RosterSummary legs={legs} empty="No runners named yet" />
        <CardAction label={open ? `Done naming runners for ${team}` : `Name runners for ${team}`} short={open ? 'Done' : 'Runners'} onClick={() => setOpen((o) => !o)}>
          <Pencil size={14} />
        </CardAction>
      </div>
      {open && (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2" aria-busy={save.isPending}>
          {Array.from({ length: slots }, (_, i) => i + 1).map((n) => (
            <label key={n} className="flex min-w-0 items-center gap-2">
              <span className="w-20 shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">{label(n)}</span>
              <span className="min-w-0 flex-1">
                <PickList value={userAt(n)} options={options} disabled={save.isPending} ariaLabel={`${label(n)} for ${team}`} searchPlaceholder="Find a runner" onChange={(v) => set(n, v)} />
              </span>
            </label>
          ))}
          {!squad.length && <p className="text-xs text-amber-700 dark:text-amber-300 sm:col-span-2">This squad has no members yet.</p>}
        </div>
      )}
    </div>
  );
}
