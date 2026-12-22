import { useRef, useState } from 'react';
import { toast } from '../../../components/ui';

type Flags = Record<string, boolean>;
const without = (m: Flags, k: string) => { const { [k]: _gone, ...rest } = m; return rest; };

/**
 * On/off taps that show at once and save in the background, one at a time per key.
 * Tapping again mid-save just changes the target (last tap wins); a failure reverts it.
 * `onIdle` reloads the saved list once a key's queue is empty.
 */
export function useQueuedToggle({ serverOn, apply, onIdle, errorText }: {
  serverOn: (key: string) => boolean;
  apply: (key: string, on: boolean) => Promise<void>;
  onIdle: () => Promise<unknown>;
  errorText: string;
}) {
  const [wanted, setWanted] = useState<Flags>({});
  const wantedRef = useRef<Flags>({});
  const known = useRef<Flags>({});
  const queue = useRef<Record<string, Promise<void>>>({});
  const depth = useRef<Record<string, number>>({});
  const live = useRef({ serverOn, apply, onIdle });
  live.current = { serverOn, apply, onIdle };

  const saved = (k: string) => known.current[k] ?? live.current.serverOn(k);
  const isOn = (k: string) => wanted[k] ?? saved(k);
  const setWant = (k: string, v: boolean | undefined) => {
    wantedRef.current = v === undefined ? without(wantedRef.current, k) : { ...wantedRef.current, [k]: v };
    setWanted(wantedRef.current);
  };

  const toggle = (k: string) => {
    setWant(k, !(wantedRef.current[k] ?? saved(k)));
    depth.current[k] = (depth.current[k] ?? 0) + 1;
    queue.current[k] = (queue.current[k] ?? Promise.resolve())
      .then(async () => {
        const want = wantedRef.current[k];
        if (want === undefined || want === saved(k)) return;
        try { await live.current.apply(k, want); known.current[k] = want; }
        catch (e: any) { toast.error(e?.message ?? errorText); setWant(k, undefined); }
      })
      .then(async () => {
        depth.current[k] -= 1;
        if (depth.current[k] > 0) return;
        // Queue empty: reload, then let the saved list speak for itself again.
        await live.current.onIdle().catch(() => undefined);
        if (depth.current[k] > 0) return;
        delete known.current[k];
        setWant(k, undefined);
      });
  };

  return { isOn, toggle, busy: (k: string) => (depth.current[k] ?? 0) > 0 };
}
