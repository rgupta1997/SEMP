import { useEffect, useState } from 'react';
import { JERSEY_NUMBER_MAX, JERSEY_NUMBER_MIN, TEAM_MEMBER_ROLE, type TeamMemberRole } from '@semp/shared';
import { Check, Search, UserPlus } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useApiMutation } from '../lib/hooks';
import { titleCase } from '../lib/format';
import { Avatar, Input, MODAL_BTN_GHOST, MODAL_BTN_PRIMARY, MODAL_FIELD_PILL, Modal, PILL_PICK, cn, toast } from './ui';
import { PickList } from './PickList';
import { MODAL_LABEL } from '../features/organization/ModalParts';

interface FoundPlayer {
  id: string; name: string; sportagon_id: string | null; avatar_url: string | null;
  phone: string; email: string; in_event: Array<{ id: string; name: string }>;
}
interface SearchResponse { results: FoundPlayer[]; hint?: string }

// Waits this long after the last keystroke before searching.
const SEARCH_DELAY_MS = 300;

/** Find someone already on Sportagon and put them on this squad, even on a locked roster. */
export function AddEventPlayerModal({ eventId, team, refresh, onAdded, onClose }: {
  eventId: string; team: { team_id: string; team_name: string };
  /** Lists to reload once the player is on the squad. */
  refresh: string[];
  onAdded?: (userId: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const t = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS); return () => clearTimeout(t); }, [text]);
  const { data, isFetching } = useApi<SearchResponse>(query ? `/championships/${eventId}/player-search?q=${encodeURIComponent(query)}` : null);

  const [picked, setPicked] = useState<FoundPlayer | null>(null);
  const [role, setRole] = useState<TeamMemberRole>('player');
  const [jersey, setJersey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const jerseyNum = jersey.trim() === '' ? undefined : Number(jersey);
  const jerseyBad = jerseyNum !== undefined && !(Number.isInteger(jerseyNum) && jerseyNum >= JERSEY_NUMBER_MIN && jerseyNum <= JERSEY_NUMBER_MAX);

  const add = useApiMutation(
    () => api('POST', `/championships/${eventId}/teams/${team.team_id}/players`, { user_id: picked!.id, role, jersey_number: jerseyNum }),
    refresh,
    (res: { roster_locked: boolean }) => {
      toast.success(`${picked!.name} added to ${team.team_name}`, res.roster_locked ? 'The roster stays locked.' : undefined);
      onAdded?.(picked!.id);
      onClose();
    },
  );
  const submit = () => { setError(null); add.mutate(undefined, { onError: (e: any) => setError(e.message) }); };

  // Results only for what is typed now, so a quick tap can't pick someone from the last search.
  const current = query === text.trim() && !isFetching;
  const results = current ? data?.results ?? [] : [];
  const onTeam = (p: FoundPlayer) => p.in_event.some((t) => t.id === team.team_id);

  return (
    <Modal title={`Add a player to ${team.team_name}`} onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={MODAL_BTN_GHOST} onClick={onClose}>Cancel</button>
          <button type="button" className={MODAL_BTN_PRIMARY} data-qa="add-player-submit"
            disabled={!picked || onTeam(picked) || jerseyBad || add.isPending} onClick={submit}>
            <UserPlus size={14} aria-hidden />{add.isPending ? 'Adding…' : 'Add to squad'}
          </button>
        </div>
      }>
      <div className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Find someone already on Sportagon by their phone number, email or name. This works even when the roster is locked.
        </p>
        <label className="relative block">
          <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input autoFocus value={text} onChange={(e) => { setText(e.target.value); setPicked(null); setError(null); }}
            placeholder="Phone, email or name" aria-label="Find a player" data-qa="add-player-search" className={cn(MODAL_FIELD_PILL, '!pl-9')} />
        </label>

        {query && (
          <div aria-live="polite">
            {!current ? <p className="px-1 text-xs text-slate-400">Searching…</p>
              : data?.hint ? <p className="px-1 text-xs text-slate-500 dark:text-slate-400">{data.hint}</p>
              : results.length === 0 ? <p className="px-1 text-xs text-slate-500 dark:text-slate-400">Nobody on Sportagon matches "{query}".</p>
              : (
                <ul className="max-h-64 space-y-1.5 overflow-y-auto overscroll-contain" data-qa="add-player-results">
                  {results.map((p) => {
                    const here = onTeam(p);
                    const chosen = picked?.id === p.id;
                    return (
                      <li key={p.id}>
                        <button type="button" disabled={here} aria-pressed={chosen} onClick={() => { setPicked(p); setError(null); }}
                          className={cn('flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60',
                            chosen ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-slate-200 hover:border-brand-300 dark:border-slate-800')}>
                          <Avatar name={p.name} size={30} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{p.name}</span>
                            <span className="block truncate text-xs text-slate-400">{[p.sportagon_id, p.phone, p.email].filter(Boolean).join(' · ')}</span>
                            {p.in_event.length > 0 && (
                              <span className="mt-0.5 block truncate text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                {here ? 'Already on this squad' : `Already on ${p.in_event.map((t) => t.name).join(', ')}`}
                              </span>
                            )}
                          </span>
                          {chosen && <Check size={16} className="shrink-0 text-brand-600" aria-hidden />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
          </div>
        )}

        {picked && !onTeam(picked) && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className={MODAL_LABEL}>Role</span>
              <PickList value={role} onChange={(v) => setRole(v as TeamMemberRole)} ariaLabel="Role" className={PILL_PICK}
                options={TEAM_MEMBER_ROLE.map((r) => ({ value: r, label: titleCase(r) }))} />
            </div>
            <label className="block">
              <span className={MODAL_LABEL}>Jersey (optional)</span>
              <Input type="number" inputMode="numeric" min={JERSEY_NUMBER_MIN} max={JERSEY_NUMBER_MAX} value={jersey}
                onChange={(e) => setJersey(e.target.value)} aria-invalid={jerseyBad} className={MODAL_FIELD_PILL} />
            </label>
          </div>
        )}
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:bg-rose-500/15 dark:text-rose-300" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
