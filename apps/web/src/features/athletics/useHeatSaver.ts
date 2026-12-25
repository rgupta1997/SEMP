// Saves heat edits one request at a time. Edits show at once (the cached view is
// patched), queue while a save is out, and are kept for a retry if one fails.
import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { HeatRowSave, HeatSave, HeatScoringView } from '@semp/shared';
import { api } from '../../lib/api';

export type SaveState = 'saved' | 'saving' | 'error';
type Pending = { rows: Map<string, HeatRowSave>; heat?: HeatSave['heat'] };

/** The patch applied to the cached view, so the screen and the ranking update before the server answers. */
function applyLocal(view: HeatScoringView, row?: HeatRowSave, heat?: HeatSave['heat']): HeatScoringView {
  return {
    ...view,
    heat: heat ? { ...view.heat, ...(heat.wind_tenths !== undefined ? { wind_tenths: heat.wind_tenths } : {}), ...(heat.heights_cm ? { heights_cm: heat.heights_cm } : {}), ...(heat.jump_off !== undefined ? { jump_off: heat.jump_off } : {}) } : view.heat,
    rows: row ? view.rows.map((r) => (r.result_id !== row.result_id ? r : {
      ...r,
      ...(row.value !== undefined ? { value: row.value } : {}),
      ...(row.status !== undefined ? { status: row.status } : {}),
      ...(row.status_note !== undefined ? { status_note: row.status_note } : {}),
      ...(row.wind_tenths !== undefined ? { wind_tenths: row.wind_tenths } : {}),
      ...(row.attempts ? { attempts: row.attempts.map((a, i) => ({ seq: i + 1, outcome: a.outcome, cm: a.cm ?? null, height_cm: a.height_cm ?? null, wind_tenths: a.wind_tenths ?? null })) } : {}),
      ...(row.legs ? { legs: row.legs } : {}),
    })) : view.rows,
  };
}

const empty = (p: Pending) => p.rows.size === 0 && !p.heat;

export function useHeatSaver(path: string) {
  const qc = useQueryClient();
  const pending = useRef<Pending>({ rows: new Map() });
  const inflight = useRef(false);
  const [state, setState] = useState<SaveState>('saved');
  const [error, setError] = useState<string | null>(null);

  const flush = useCallback(async () => {
    if (inflight.current || empty(pending.current)) return;
    const sending = pending.current;
    pending.current = { rows: new Map() };
    inflight.current = true;
    setState('saving');
    try {
      const view = await api<HeatScoringView>('PUT', path, { heat: sending.heat, rows: [...sending.rows.values()] });
      // Newer edits are still on screen; only take the server's copy once they're in.
      if (empty(pending.current)) qc.setQueryData([path], view);
      setError(null);
      inflight.current = false;
      if (empty(pending.current)) setState('saved'); else void flush();
    } catch (e: any) {
      // Put the failed edits back under anything typed since.
      for (const [id, row] of sending.rows) pending.current.rows.set(id, { ...row, ...pending.current.rows.get(id) });
      if (sending.heat) pending.current.heat = { ...sending.heat, ...pending.current.heat };
      inflight.current = false;
      setError(e?.message ?? 'Could not save');
      setState('error');
    }
  }, [path, qc]);

  const queue = useCallback((row?: HeatRowSave, heat?: HeatSave['heat']) => {
    if (row) pending.current.rows.set(row.result_id, { ...pending.current.rows.get(row.result_id), ...row });
    if (heat) pending.current.heat = { ...pending.current.heat, ...heat };
    qc.setQueryData<HeatScoringView>([path], (old) => (old ? applyLocal(old, row, heat) : old));
    void flush();
  }, [flush, path, qc]);

  /** Drop unsaved edits and reload what the server has. */
  const discard = useCallback(() => {
    pending.current = { rows: new Map() };
    setError(null);
    setState('saved');
    void qc.invalidateQueries({ queryKey: [path] });
  }, [path, qc]);

  return { queue, state, error, retry: flush, discard };
}
