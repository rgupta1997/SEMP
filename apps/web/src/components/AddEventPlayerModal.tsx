import { useEffect, useState } from 'react';
import { JERSEY_NUMBER_MAX, JERSEY_NUMBER_MIN, TEAM_MEMBER_ROLE, newEventPlayerSchema, type TeamMemberRole } from '@semp/shared';
import { ArrowLeft, Check, Copy, KeyRound, Search, UserPlus, UserRoundPlus } from 'lucide-react';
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
interface Credential { name: string; email: string; phone: string; password: string }
interface NewPlayer { name: string; email: string; phone: string }

const BLANK: NewPlayer = { name: '', email: '', phone: '' };
// Carries what was typed into the search over to the new-player form.
const prefill = (q: string): NewPlayer =>
  q.includes('@') ? { ...BLANK, email: q } : /^[+\d\s-]+$/.test(q) ? { ...BLANK, phone: q } : { ...BLANK, name: q };

// Waits this long after the last keystroke before searching.
const SEARCH_DELAY_MS = 300;

/** Put someone on this squad, even on a locked roster: found on Sportagon, or created here if they are not on it. */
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

  // Creating a new account instead of picking one.
  const [creating, setCreating] = useState(false);
  const [person, setPerson] = useState<NewPlayer>(BLANK);
  const [credential, setCredential] = useState<Credential | null>(null);
  const checked = newEventPlayerSchema.safeParse(person);
  const fieldError = (k: keyof NewPlayer) =>
    person[k] && !checked.success ? checked.error.issues.find((i) => i.path[0] === k)?.message : undefined;

  const add = useApiMutation(
    () => api('POST', `/championships/${eventId}/teams/${team.team_id}/players`, {
      ...(creating ? { new_player: checked.data } : { user_id: picked!.id }), role, jersey_number: jerseyNum,
    }),
    refresh,
    (res: { roster_locked: boolean; member: { user_id: string; name: string }; credential: Credential | null }) => {
      toast.success(`${res.member.name} added to ${team.team_name}`, res.roster_locked ? 'The roster stays locked.' : undefined);
      onAdded?.(res.member.user_id);
      // A new account's password is shown once, so keep the modal open for it.
      if (res.credential) setCredential(res.credential);
      else onClose();
    },
  );
  const submit = () => { setError(null); add.mutate(undefined, { onError: (e: any) => setError(e.message) }); };
  const startCreating = () => { setCreating(true); setPerson(prefill(text.trim())); setPicked(null); setError(null); };

  // Results only for what is typed now, so a quick tap can't pick someone from the last search.
  const current = query === text.trim() && !isFetching;
  const results = current ? data?.results ?? [] : [];
  const onTeam = (p: FoundPlayer) => p.in_event.some((t) => t.id === team.team_id);

  if (credential) return <SignInDetails credential={credential} teamName={team.team_name} onClose={onClose} />;

  const canSubmit = creating ? checked.success : !!picked && !onTeam(picked);
  return (
    <Modal title={`Add a player to ${team.team_name}`} onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={MODAL_BTN_GHOST} onClick={onClose}>Cancel</button>
          <button type="button" className={MODAL_BTN_PRIMARY} data-qa="add-player-submit"
            disabled={!canSubmit || jerseyBad || add.isPending} onClick={submit}>
            <UserPlus size={14} aria-hidden />{add.isPending ? 'Adding…' : creating ? 'Create and add' : 'Add to squad'}
          </button>
        </div>
      }>
      <div className="space-y-4">
        {creating ? (
          <>
            <button type="button" onClick={() => { setCreating(false); setError(null); }} data-qa="add-player-back"
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300">
              <ArrowLeft size={13} aria-hidden />Back to search
            </button>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Not on Sportagon yet? Create their account here. They join {team.team_name}'s organisation and get a temporary password to sign in with.
            </p>
            {([['name', 'Full name', 'text'], ['email', 'Email', 'email'], ['phone', 'Phone number', 'tel']] as const).map(([k, label, type]) => (
              <label key={k} className="block">
                <span className={MODAL_LABEL}>{label}</span>
                <Input type={type} value={person[k]} autoFocus={!person[k] && k === firstEmpty(person)} data-qa={`new-player-${k}`}
                  onChange={(e) => { setPerson((p) => ({ ...p, [k]: e.target.value })); setError(null); }}
                  aria-invalid={!!fieldError(k)} className={MODAL_FIELD_PILL} />
                {fieldError(k) && <span className="mt-1 block px-1 text-[11px] text-rose-600 dark:text-rose-300">{fieldError(k)}</span>}
              </label>
            ))}
          </>
        ) : (<>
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

        <button type="button" onClick={startCreating} data-qa="add-player-create"
          className="flex w-full items-center gap-2.5 rounded-xl border border-dashed border-slate-300 px-3 py-2 text-left text-sm font-semibold text-slate-600 transition hover:border-brand-400 hover:text-brand-700 dark:border-slate-700 dark:text-slate-300">
          <UserRoundPlus size={16} className="shrink-0" aria-hidden />Not on Sportagon? Create their account
        </button>
        </>)}

        {(creating || (picked && !onTeam(picked))) && (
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

const firstEmpty = (p: NewPlayer) => (['name', 'email', 'phone'] as const).find((k) => !p[k]);

/** The new account's sign-in, shown once: the password is not stored in readable form. */
function SignInDetails({ credential: c, teamName, onClose }: { credential: Credential; teamName: string; onClose: () => void }) {
  const text = `Sportagon sign-in for ${c.name}\nEmail: ${c.email}\nPhone: ${c.phone}\nTemporary password: ${c.password}`;
  const copy = () => navigator.clipboard.writeText(text).then(() => toast.success('Sign-in details copied'), () => toast.error('Could not copy'));
  return (
    <Modal title={`${c.name} is on ${teamName}`} onClose={onClose} dismissible={false}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className={MODAL_BTN_GHOST} onClick={copy}><Copy size={14} aria-hidden />Copy details</button>
          <button type="button" className={MODAL_BTN_PRIMARY} onClick={onClose} data-qa="new-player-done">Done</button>
        </div>
      }>
      <div className="space-y-3">
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <KeyRound size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>Share these with the player now. The password is shown only once; they choose their own the first time they sign in.</span>
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm" data-qa="new-player-credential">
          <dt className="text-slate-500">Email</dt><dd className="min-w-0 break-all font-mono text-xs leading-5">{c.email}</dd>
          <dt className="text-slate-500">Phone</dt><dd className="font-mono text-xs leading-5">{c.phone}</dd>
          <dt className="text-slate-500">Password</dt><dd className="font-mono text-xs font-semibold leading-5">{c.password}</dd>
        </dl>
      </div>
    </Modal>
  );
}
