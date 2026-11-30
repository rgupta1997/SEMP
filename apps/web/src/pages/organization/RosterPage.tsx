import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, LayoutGrid, List, Lock, Pencil, Phone, Plus, Shield, Trash2, Trophy, UserPlus, Users, X } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { TEAM_MEMBER_ROLE, pluralise } from '@semp/shared';
import { useAuth } from '../../lib/auth';
import { api } from '../../lib/api';
import { useApi, useApiMutation } from '../../lib/hooks';
import { titleCase } from '../../lib/format';
import { usePermissions } from '../../lib/permissions';
import { Avatar, BackButton, Badge, Button, Card, CardBody, CardHeader, Checkbox, confirmDialog, Field, Input, Modal, Pills, Progress, SearchInput, Select, Spinner, StatusBadge, Tabs, Textarea, toast, INSET, PILL_PICK, cn } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { ORG_CARD } from '../../features/organization/OrgParts';
import { MODAL_FIELD, MODAL_LABEL, ModalFooter, ModalPreview } from '../../features/organization/ModalParts';
import { EnterChampionshipsPanel } from '../../components/EnterChampionshipsModal';
import { useOrgUnits } from '../../lib/units';
import { useOrgArchived } from '../../lib/useOrgArchived';
import { downloadCsvTemplate } from '../../lib/import';

interface Credential { name: string; email: string; phone: string | null; password: string }
interface BulkResult { added: number; skipped: { label: string; reason: string }[]; total: number; credentials?: Credential[] }

// Rename a squad, and move it between campuses and batches.
//
// The move matters more than the rename: a squad created at the wrong level - a
// batch squad for a campus championship - cannot enter anything, and until this
// existed the only remedy was to delete it and start again, losing the roster.
//
// The server refuses a move once the squad has entered a championship, and refuses
// one that would strand players who do not belong where it is going. Both refusals
// arrive as sentences worth showing verbatim, so this does not second-guess them.
function EditTeamModal({ team, onClose }: { team: any; onClose: () => void }) {
  const path = `/teams/${team.id}`;
  const [name, setName] = useState(team.name ?? '');
  const [unitId, setUnitId] = useState<string>(team.org_unit_id ?? '');
  const [error, setError] = useState<string | null>(null);
  const { flat: units, labels } = useOrgUnits(team.organization_id);
  const entered = (team.team_entries ?? []).length > 0;

  const update = useApiMutation(
    (body: Record<string, unknown>) => api('PATCH', path, body),
    [path, `/teams?organization_id=${team.organization_id}`, '/me/teams'],
  );

  const submit = () => {
    setError(null);
    if (!name.trim()) { setError('Team name is required'); return; }
    update.mutate(
      { name: name.trim(), org_unit_id: unitId || null },
      { onSuccess: () => onClose(), onError: (e: any) => setError(e.message) },
    );
  };

  // Placement choices: the whole organisation, each campus, then its teams grouped under it.
  const unitOptions = [
    { value: '', label: 'The whole organisation' },
    ...units.filter((u) => !u.parent).flatMap((c) => [
      { value: c.id, label: `Whole ${labels.campus.toLowerCase()}`, group: c.name },
      ...units.filter((u) => u.parent?.name === c.name).map((u) => ({ value: u.id, label: u.name, group: c.name })),
    ]),
  ];
  const LBL = MODAL_LABEL;

  return (
    <Modal title="Edit team" onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onConfirm={submit} disabled={!name.trim()} busy={update.isPending} confirmLabel="Save changes" />}>
      {/* Which team this is, so the fields below read in context. */}
      <ModalPreview badge={<span className="text-2xl">{team.sports?.icon ?? '🏅'}</span>} title={team.name}
        sub={[team.sports?.name, team.org_units?.name ?? team.organizations?.name].filter(Boolean).join(' · ')} />

      <label className="mb-3 block">
        <span className={LBL}>Team name</span>
        <Input className={MODAL_FIELD} value={name} onChange={(e) => setName(e.target.value)} />
      </label>

      {units.length > 0 && (
        <div className="mb-3">
          <span className={LBL}>Plays for</span>
          {entered ? (
            <div className="flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2.5 text-[13px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <Lock size={13} aria-hidden />{(() => { const o = unitOptions.find((x) => x.value === unitId); return o && 'group' in o ? `${o.group} · ${o.label}` : 'The whole organisation'; })()}
            </div>
          ) : (
            <PickList className={cn(PILL_PICK, 'w-full !h-10')} ariaLabel="Plays for" value={unitId} onChange={setUnitId} options={unitOptions} />
          )}
          <p className={cn('mt-1.5 flex gap-1.5 rounded-xl px-3 py-2 text-[12px]', entered ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200' : 'bg-slate-50 text-slate-500 dark:bg-slate-800/40 dark:text-slate-400')}>
            {entered
              ? 'Already entered in a championship, so who it plays for is fixed. Withdraw it first to move it.'
              : `A ${labels.campus.toLowerCase()} squad plays between ${pluralise(labels.campus).toLowerCase()}; a ${labels.department.toLowerCase()} squad plays between ${pluralise(labels.department).toLowerCase()}.`}
          </p>
        </div>
      )}

      {error && <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
    </Modal>
  );
}

// Parse pasted roster lines: "Name, email@x.com, 7" (jersey optional, order-tolerant
// for email vs name). One member per non-empty line.
interface PastedRow { phone?: string; name?: string; email?: string; line: string }

// One person per line: phone, name, email (email optional). Fields are recognised
// by shape, so the order on the line does not matter.
function parsePasted(text: string): PastedRow[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const parts = line.split(/[,\t;]/).map((p) => p.trim()).filter(Boolean);
    const email = parts.find((p) => /\S+@\S+\.\S+/.test(p));
    const phone = parts.find((p) => p !== email && p.replace(/\D/g, '').length >= 10 && /^[+\d\s()-]+$/.test(p));
    const name = parts.find((p) => p !== email && p !== phone);
    return { phone, name, email, line };
  });
}

// Both are needed to create a login: the temporary password is first name @ last four phone digits.
const pastedRowIsComplete = (r: PastedRow) => !!r.phone && !!r.name;

// Inline "Add players" block (not a popup). Lists the organization's members in a
// table you tick to add, or paste a list. Shows the import result inline when done.
function AddPlayersPanel({ teamId, team, institutionId, existingUserIds, remaining, takenRoles, onClose }:
  { teamId: string; team: any; institutionId?: string; existingUserIds: Set<string>; remaining: number; takenRoles: Set<string>; onClose: () => void }) {
  const [tab, setTab] = useState('roster');
  // Only the people who may actually play for this squad.
  //
  // Asked of the SERVER, not filtered here. A campus squad may pick anyone in that
  // campus INCLUDING its batches; a batch squad may pick only that batch; and one
  // person can be in several units at once, so they appear in every picker they
  // qualify for. Rebuilding that rule in the browser would leave two answers free to
  // drift, and the one people see would be the one that is not enforced - so a name
  // would be offered, ticked, and then refused on save.
  //
  // For a whole-organisation squad this returns every member, which is what the old
  // members list returned, so nothing changes there.
  const { data: eligible = [], isLoading } = useApi<any[]>(teamId ? `/teams/${teamId}/eligible-players` : null);
  const users = eligible;
  const unitName = team?.org_units?.name ?? null;
  const candidates = useMemo(() => users.filter((u) => !existingUserIds.has(u.id)), [users, existingUserIds]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [paste, setPaste] = useState('');
  const [role, setRole] = useState('player');
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Filter the member list by name or mobile (digits-tolerant) / email.
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qd = search.replace(/\D/g, '');
    if (!q) return candidates;
    return candidates.filter((u) =>
      (u.name ?? '').toLowerCase().includes(q)
      || (u.email ?? '').toLowerCase().includes(q)
      || (qd.length >= 2 && !!u.phone && u.phone.replace(/\D/g, '').includes(qd)));
  }, [candidates, search]);

  const parsed = useMemo(() => parsePasted(paste), [paste]);
  const incomplete = parsed.filter((r) => !pastedRowIsComplete(r));

  // An empty or short list is the commonest confusion on this screen, and the cause
  // is almost always placement rather than the squad. Naming the unit turns "where
  // is everybody" into a job somebody can go and do.
  const scopeNote = unitName
    ? `Only people in ${unitName} can play for this squad. Somebody missing is not in it yet - add them on the Campuses & Units screen.`
    : null;
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allChecked = shown.length > 0 && shown.every((u) => selected.has(u.id));

  const bulk = useApiMutation<{ members: any[] }, BulkResult>(
    (body) => api('POST', `/teams/${teamId}/members/bulk`, body),
    [`/teams/${teamId}`],
  );

  const members = tab === 'roster'
    ? candidates.filter((u) => selected.has(u.id)).map((u) => ({ user_id: u.id, role }))
    : parsed.filter(pastedRowIsComplete).map(({ phone, name, email }) => ({ phone, name, email, role }));

  const submit = () => {
    setError(null);
    if (tab === 'paste' && incomplete.length) {
      setError(`${incomplete.length} line${incomplete.length === 1 ? ' needs' : 's need'} a 10-digit phone number and a name.`);
      return;
    }
    if (members.length === 0) { setError('Nothing to add'); return; }
    bulk.mutate({ members }, {
      onSuccess: (r) => { setResult(r); setSelected(new Set()); setPaste(''); },
      onError: (e: any) => setError(e.message),
    });
  };

  const roleOptions = ROLE_CHOICES.map((r) => {
    const taken = (r === 'captain' || r === 'vice_captain') && takenRoles.has(r);
    return { value: r, label: titleCase(r), hint: taken ? 'taken' : undefined, disabled: taken };
  });

  return (
    <section className={cn(ORG_CARD, 'mb-4 ring-1 ring-brand-200 dark:ring-brand-500/30')}>
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 sm:px-5 dark:border-slate-800">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-600 text-white" aria-hidden><UserPlus size={16} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Add players</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">{remaining} squad slot{remaining === 1 ? '' : 's'} left</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"><X size={16} /></button>
      </div>

      <div className="p-4 sm:p-5">
      {result ? (
        <div>
          <p className="mb-3 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200"><Check size={16} aria-hidden /><span><b>{result.added}</b> player{result.added === 1 ? '' : 's'} added · squad now {result.total}.</span></p>
          {result.skipped.length > 0 && (
            <div className="mb-3 max-h-40 overflow-auto rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
              <div className="mb-1 font-semibold text-slate-600 dark:text-slate-300">Skipped {result.skipped.length}:</div>
              {result.skipped.map((sk, i) => <div key={i} className="text-slate-500 dark:text-slate-400">{sk.label} - {sk.reason}</div>)}
            </div>
          )}
          {/* Shown once - the passwords are not stored anywhere readable. */}
          {!!result.credentials?.length && (
            <div className="mb-3 rounded-xl bg-amber-50 p-3 text-sm dark:bg-amber-500/10">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-amber-900 dark:text-amber-300">
                  Sign-ins for {result.credentials.length} new {result.credentials.length === 1 ? 'account' : 'accounts'} - shown only once
                </span>
                <button type="button" className={PILL_GHOST} onClick={() => downloadCsvTemplate(
                  'new-player-sign-ins.csv',
                  ['name', 'phone', 'email', 'temporary_password'],
                  result.credentials!.map((c) => [c.name, c.phone ?? '', c.email, c.password]),
                )}>Download CSV</button>
              </div>
              <div className="max-h-40 overflow-auto">
                {result.credentials.map((c) => (
                  <div key={c.email} className="flex flex-wrap gap-x-3 text-amber-900/90 dark:text-amber-200/90">
                    <span className="font-medium">{c.name}</span>
                    <span className="font-mono text-xs">{c.phone}</span>
                    <span className="font-mono text-xs">{c.password}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={PILL_GHOST} onClick={() => setResult(null)}>Add more</button>
            <button type="button" className={PILL_PRIMARY} onClick={onClose}>Done</button>
          </div>
        </div>
      ) : (
        <>
          {/* Source switch and the role new players join as, on one row. */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="inline-grid grid-cols-2 gap-0.5 rounded-full bg-slate-100 p-0.5 dark:bg-slate-800" role="tablist" aria-label="Add from">
              {([['roster', 'From organisation', candidates.length], ['paste', 'Paste a list', null]] as const).map(([k, label, n]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={cn('inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-bold transition',
                    tab === k ? 'bg-white text-brand-800 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200')}>
                  {label}{n ? <span className="rounded-full bg-slate-100 px-1.5 text-[10px] tabular-nums dark:bg-slate-800">{n}</span> : null}
                </button>
              ))}
            </div>
            <span className="ml-auto flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Add as</span>
              <span className="w-40"><PickList className={cn(PILL_PICK, 'w-full')} ariaLabel="Add as" value={role} onChange={setRole} options={roleOptions} /></span>
            </span>
          </div>

          {tab === 'roster' ? (
            isLoading ? <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />)}</div> : candidates.length === 0 ? (
              <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-400 dark:bg-slate-800/60 dark:text-slate-500">
                {scopeNote
                  // An empty picker on a campus squad almost never means "everyone is
                  // already on the roster" - it means nobody has been placed in that campus yet.
                  ? `Nobody left to add from ${unitName}. ${scopeNote}`
                  : 'Everyone from this organisation is already on the roster. Use "Paste a list" to add new people.'}
              </p>
            ) : (
              <>
                {scopeNote && <p className="mb-3 rounded-xl bg-brand-50 px-3 py-2 text-[12.5px] text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">{scopeNote}</p>}
                <SearchInput pill value={search} onChange={setSearch} placeholder={unitName ? `Search ${unitName} by name or mobile...` : 'Search members by name or mobile...'} className="mb-3 w-full" />
                {shown.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-400 dark:bg-slate-800/60 dark:text-slate-500">No members match your search.</p>
                ) : (
                  <div className="overflow-hidden rounded-2xl ring-1 ring-slate-200 dark:ring-slate-700">
                    <button type="button" onClick={() => setSelected(allChecked ? new Set() : new Set(shown.map((u) => u.id)))}
                      className="flex w-full items-center gap-3 border-b border-slate-100 bg-slate-50/80 px-3 py-2 text-left text-xs font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
                      <TickBox on={allChecked} partial={selected.size > 0 && !allChecked} />
                      {allChecked ? 'Clear all' : `Select all ${shown.length}`}
                      {selected.size > 0 && <span className="ml-auto rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-black text-white">{selected.size} selected</span>}
                    </button>
                    <ul className="max-h-72 divide-y divide-slate-100 overflow-auto dark:divide-slate-800">
                      {shown.map((u) => {
                        const on = selected.has(u.id);
                        return (
                          <li key={u.id}>
                            <button type="button" onClick={() => toggle(u.id)} aria-pressed={on}
                              className={cn('flex w-full items-center gap-3 px-3 py-2.5 text-left transition', on ? 'bg-brand-50/70 dark:bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40')}>
                              <TickBox on={on} />
                              <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[11px] font-black', on ? 'bg-brand-600 text-white' : 'bg-gradient-to-br from-brand-100 to-brand-200 text-brand-800 dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white')} aria-hidden>{initialsOf(u.name)}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13.5px] font-bold text-slate-900 dark:text-slate-100">{u.name}</span>
                                <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">{u.email}{u.phone ? ` · ${u.phone}` : ''}</span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </>
            )
          ) : (
            <div>
              <Textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)}
                placeholder={"One per line:\n9876543210, Aarav Mehta, aarav@vjti.local\n9876500011, Rohan Kulkarni"} />
              <p className="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
                Format: <span className="font-medium">Phone, name, email</span> - phone and name are required, email optional.
                Everyone pasted joins your organisation's People as a verified member; anyone new also gets a login (temporary password: first name @ last 4 phone digits).{' '}
                {parsed.length > 0 && <span className="text-brand-600 dark:text-brand-300">{parsed.length} row{parsed.length === 1 ? '' : 's'} detected.</span>}
              </p>
              {incomplete.length > 0 && (
                <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  Missing a phone or name: {incomplete.slice(0, 3).map((r) => `"${r.line}"`).join(', ')}{incomplete.length > 3 ? ` and ${incomplete.length - 3} more` : ''}
                </div>
              )}
            </div>
          )}

          {error && <p className="mt-3 text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-500 dark:text-slate-400">{members.length} selected</span>
            <button type="button" className={PILL_GHOST} onClick={onClose}>Cancel</button>
            <button type="button" className={PILL_PRIMARY} disabled={members.length === 0 || bulk.isPending} onClick={submit}>
              <UserPlus size={14} aria-hidden />{bulk.isPending ? 'Adding...' : `Add ${members.length || ''} player${members.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      )}
      </div>
    </section>
  );
}

function entryDrawLabel(entry: any): string {
  const disc = entry.tournament_disciplines;
  return [disc?.tournament_sports?.tournaments?.name, disc?.disciplines?.name].filter(Boolean).join(' · ');
}

// "Now that you're in, pick your discipline" - set or change the discipline draw of a
// championship entry, inline under its row. Draws are scoped to the team's sport and
// exclude those another team of the same contingent already occupies.
function ChooseDisciplinePanel({ team, entry, onClose }: { team: any; entry: any; onClose: () => void }) {
  const path = `/teams/${team.id}`;
  const eventId = entry.championship_id;
  const { data: draws = [], isLoading } = useApi<any[]>(`/championships/${eventId}/draws`);
  const { data: orgTeams = [] } = useApi<any[]>(`/teams?organization_id=${team.organization_id}`);
  const [drawId, setDrawId] = useState(entry.tournament_discipline_id ?? '');
  const [error, setError] = useState<string | null>(null);

  // Only a squad playing for the SAME campus/department (or another whole-org squad)
  // occupies a draw - Finance holding Cricket must not hide it from Computer Science.
  const taken = useMemo(
    () => new Set(
      orgTeams
        .filter((t: any) => (t.org_unit_id ?? null) === (team.org_unit_id ?? null))
        .flatMap((t: any) => (t.team_entries ?? []) as any[])
        .filter((e) => e.championship_id === eventId && e.team_id !== team.id)
        .map((e) => e.tournament_discipline_id)
        .filter(Boolean),
    ),
    [orgTeams, eventId, team.id, team.org_unit_id],
  );
  const sportDraws = useMemo(
    () => draws.filter((d) => d.tournament_sports?.sport_id === team.sport_id && !taken.has(d.id)),
    [draws, team.sport_id, taken],
  );

  const update = useApiMutation((body: any) => api('PATCH', `/teams/${team.id}/entries/${entry.id}`, body), [path], onClose);
  const submit = () => {
    setError(null);
    if (!drawId) { setError('Pick a discipline'); return; }
    update.mutate({ tournament_discipline_id: drawId }, { onError: (e: any) => setError(e.message) });
  };

  return (
    <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/40">
      <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">Pick a {team.sports?.name ?? ''} discipline for <span className="font-semibold text-slate-700 dark:text-slate-200">{entry.championships?.name ?? 'this championship'}</span>.</p>
      {isLoading ? <Spinner /> : sportDraws.length === 0 ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">No {team.sports?.name ?? ''} disciplines have been set up for this championship yet. Ask the organiser to add a draw.</p>
      ) : (
        <div className="space-y-3">
          <Pills
            ariaLabel="Discipline"
            value={drawId}
            onChange={setDrawId}
            options={sportDraws.map((d) => ({
              value: d.id,
              label: (
                <>
                  {[d.tournament_sports?.tournaments?.name, d.disciplines?.name ?? team.sports?.name].filter(Boolean).join(' · ')}
                  <span className="ml-1 font-normal opacity-70">({d.entry_type})</span>
                </>
              ),
            }))}
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={!drawId || update.isPending} onClick={submit}>{update.isPending ? 'Saving…' : 'Set discipline'}</Button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}

const PILL_PRIMARY = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
const PILL_GHOST = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700';
const PILL_DANGER = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-rose-600 shadow-sm ring-1 ring-rose-200 transition hover:bg-rose-600 hover:text-white hover:ring-rose-600 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-900 dark:text-rose-300 dark:ring-rose-500/30';
const ROLE_CHOICES = ['player', 'captain', 'vice_captain', 'substitute'] as const;
const initialsOf = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';

function TickBox({ on, partial }: { on: boolean; partial?: boolean }) {
  return (
    <span className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-md transition', on || partial ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-slate-300 dark:bg-slate-900 dark:ring-slate-600')} aria-hidden>
      {on ? <Check size={12} strokeWidth={3} /> : partial ? <span className="h-0.5 w-2.5 rounded bg-white" /> : null}
    </span>
  );
}

function Fact({ icon: Icon, label, value, wide, warn }: { icon: typeof Users; label: string; value: string; wide?: boolean; warn?: boolean }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2.5 px-4 py-3 sm:px-5 [&:not(:first-child)]:border-l [&:not(:first-child)]:border-slate-100 dark:[&:not(:first-child)]:border-slate-800', wide && 'max-sm:col-span-2 max-sm:border-l-0 max-sm:border-t')}>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" aria-hidden><Icon size={14} /></span>
      <div className="min-w-0">
        <dt className="text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">{label}</dt>
        <dd className={cn('truncate text-[13px] font-semibold', warn ? 'text-amber-600 dark:text-amber-400' : 'text-slate-800 dark:text-slate-100')} title={value}>{value}{warn ? ' · pick a discipline' : ''}</dd>
      </div>
    </div>
  );
}

const ROLE_RANK: Record<string, number> = { captain: 0, vice_captain: 1, player: 2, substitute: 3 };
const ROLE_TAG: Record<string, string> = { captain: 'C', vice_captain: 'VC' };

const BOARD_GROUPS = [
  // Captain and vice-captain stay in the squad, badged and listed first.
  { key: 'players', title: 'Squad', roles: ['captain', 'vice_captain', 'player'] },
  { key: 'subs', title: 'Substitutes', roles: ['substitute'] },
] as const;

/**
 * The squad as a board: small tiles grouped by role. Clicking a tile opens a menu to
 * change that player's role or take them off the squad.
 */
function SquadBoard({ members, editable, takenRoles, busy, onRole, onRemove }: {
  members: any[]; editable: boolean; takenRoles: Set<string>; busy: boolean;
  onRole: (m: any, role: string) => void; onRemove: (m: any) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  // Where the menu sits on screen: portalled to <body> so the card cannot clip it, flipped up near the bottom.
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const MENU_W = 176; const MENU_H = 230;
  const openFor = (id: string, el: HTMLElement) => {
    if (openId === id) { setOpenId(null); return; }
    const r = el.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - MENU_W / 2), window.innerWidth - MENU_W - 8);
    setPos(window.innerHeight - r.bottom < MENU_H + 12 ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 });
    setOpenId(id);
  };
  useEffect(() => {
    if (!openId) return;
    const close = () => setOpenId(null);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', esc); };
  }, [openId]);
  const byName = (a: any, b: any) => (a.users?.name ?? '').localeCompare(b.users?.name ?? '');
  return (
    <div className="space-y-4" onKeyDown={(e) => { if (e.key === 'Escape') setOpenId(null); }}>
      {editable && <p className="text-[12px] text-slate-500 dark:text-slate-400">Tap a player to change their role.{!takenRoles.has('captain') && <span className="ml-1 font-semibold text-amber-600 dark:text-amber-400">No captain yet.</span>}</p>}
      {BOARD_GROUPS.map((g) => {
        const list = members.filter((m) => (g.roles as readonly string[]).includes(m.role)).sort((a, b) => (ROLE_RANK[a.role] ?? 2) - (ROLE_RANK[b.role] ?? 2) || byName(a, b));
        if (!list.length) return null;
        return (
          <div key={g.key}>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">
              {g.title}<span className="rounded-full bg-slate-100 px-1.5 tabular-nums text-slate-500 dark:bg-slate-800">{list.length}</span>
            </div>
            {(
              <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8">
                {list.map((m) => {
                  const name = m.users?.name ?? 'Player';
                  const tag = ROLE_TAG[m.role];
                  const open = openId === m.id;
                  return (
                    <li key={m.id} className="relative">
                      <button type="button" disabled={!editable} aria-expanded={open} aria-haspopup="menu"
                        onClick={(e) => openFor(m.id, e.currentTarget)}
                        className={cn('flex w-full flex-col items-center gap-1.5 rounded-2xl px-1.5 py-2.5 text-center ring-1 transition',
                          open ? 'bg-brand-50 ring-brand-300 dark:bg-brand-500/15 dark:ring-brand-500/40'
                            : tag ? 'bg-amber-50/60 ring-amber-200 hover:ring-amber-300 dark:bg-amber-500/5 dark:ring-amber-500/30'
                              : 'bg-white ring-slate-200 hover:-translate-y-0.5 hover:shadow-sm hover:ring-brand-300 dark:bg-slate-900 dark:ring-slate-700',
                          !editable && 'cursor-default hover:translate-y-0 hover:shadow-none')}>
                        <span className="relative">
                          <span className={cn('grid h-11 w-11 place-items-center overflow-hidden rounded-full text-xs font-black ring-2',
                            tag ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white ring-amber-400' : 'bg-gradient-to-br from-brand-100 to-brand-200 text-brand-800 ring-white dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white dark:ring-slate-900')} aria-hidden>
                            {m.users?.avatar_url ? <img src={m.users.avatar_url} alt="" className="h-full w-full object-cover" /> : initialsOf(name)}
                          </span>
                          {tag && <span className="absolute -bottom-1 -right-1.5 rounded-full bg-amber-400 px-1 text-[9px] font-black text-amber-950 ring-2 ring-white dark:ring-slate-900">{tag}</span>}
                          {m.jersey_number != null && <span className="absolute -left-1.5 -top-1 rounded-full bg-slate-800 px-1 text-[9px] font-black text-white">#{m.jersey_number}</span>}
                        </span>
                        <span className="line-clamp-2 w-full text-[11.5px] font-bold leading-tight text-slate-800 dark:text-slate-100" title={name}>{name}</span>
                      </button>
                      {open && editable && pos && createPortal(
                        <div role="menu" style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, width: MENU_W }} className="z-[70] overflow-hidden rounded-xl bg-white p-1 shadow-xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                          <div className="truncate px-2.5 py-1.5 text-[11px] font-black text-slate-500 dark:text-slate-400">{name}</div>
                          {ROLE_CHOICES.map((r) => {
                            const taken = (r === 'captain' || r === 'vice_captain') && takenRoles.has(r) && m.role !== r;
                            const current = m.role === r;
                            return (
                              <button key={r} type="button" role="menuitem" disabled={taken || current || busy}
                                onClick={() => { setOpenId(null); onRole(m, r); }}
                                className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-semibold transition',
                                  current ? 'bg-brand-50 text-brand-800 dark:bg-brand-500/15 dark:text-white' : 'text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800')}>
                                <span className="w-4 shrink-0 text-center text-[10px] font-black text-amber-500">{ROLE_TAG[r] ?? ''}</span>
                                <span className="flex-1">{titleCase(r)}</span>
                                {current ? <Check size={13} className="text-brand-600" aria-hidden /> : taken ? <span className="text-[10px] text-slate-400">taken</span> : null}
                              </button>
                            );
                          })}
                          <div className="my-1 h-px bg-slate-100 dark:bg-slate-800" />
                          <button type="button" role="menuitem" onClick={() => { setOpenId(null); onRemove(m); }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] font-semibold text-rose-600 transition hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/10">
                            <Trash2 size={13} className="w-4 shrink-0" aria-hidden />Remove from squad
                          </button>
                        </div>,
                        document.body,
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
      {openId && createPortal(<button type="button" aria-label="Close menu" className="fixed inset-0 z-[69] cursor-default" onClick={() => setOpenId(null)} />, document.body)}
    </div>
  );
}

function TeamSkeleton() {
  return (
    <div className="space-y-4" aria-label="Loading the team">
      <div className={cn(ORG_CARD, 'h-40 animate-pulse')} />
      <div className="h-12 w-72 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-800" />
      <div className={cn(ORG_CARD, 'h-72 animate-pulse')} />
    </div>
  );
}

export function RosterPage() {
  const { teamId, orgId } = useParams();
  const navigate = useNavigate();
  const { ctx } = useAuth();
  const { can } = usePermissions();
  const path = `/teams/${teamId}`;
  const { data: team, isLoading } = useApi<any>(path);
  // The org's own names for its levels (Campus / Batch, Office / Department ...), not fixed words.
  const { labels: unitLabels } = useOrgUnits(orgId);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [entering, setEntering] = useState(false);
  const [choosingDiscipline, setChoosingDiscipline] = useState<any | null>(null);
  const [searchParams] = useSearchParams();
  // Deep links (e.g. the getting-started checklist) can open a specific tab.
  const [tab, setTab] = useState<'squad' | 'championships'>(searchParams.get('tab') === 'championships' ? 'championships' : 'squad');
  // Poster is the squad as it would be announced; Manage is where roles change.
  const [squadView, setSquadView] = useState<'board' | 'list'>('board');

  const lockEntry = useApiMutation((entryId: string) => api('POST', `/teams/${teamId}/entries/${entryId}/lock`, {}), [path]);
  const unlockEntry = useApiMutation((entryId: string) => api('POST', `/teams/${teamId}/entries/${entryId}/unlock`, {}), [path]);
  const withdraw = useApiMutation((entryId: string) => api('DELETE', `/teams/${teamId}/entries/${entryId}`), [path]);
  const removeMember = useApiMutation((memberId: string) => api('DELETE', `/teams/${teamId}/members/${memberId}`), [path]);
  // Cascade delete (the user explicitly confirmed); the server still blocks teams that
  // have completed/scored matches. Refresh the org/my team lists, then leave the page.
  const deleteTeam = useApiMutation(
    () => api('DELETE', `/teams/${teamId}?cascade=true`),
    ['/me/teams', `/teams?organization_id=${orgId}`],
  );
  const updateMember = useApiMutation(
    ({ memberId, role }: { memberId: string; role: string }) => api('PATCH', `/teams/${teamId}/members/${memberId}`, { role }),
    [path],
  );
  // Archived organisation: the team can be read, nothing on it changed.
  const { archived: frozen, title: frozenTitle } = useOrgArchived(team?.organization_id);

  if (isLoading || !team) return <TeamSkeleton />;
  const members = team.team_members ?? [];
  const entries: any[] = team.team_entries ?? [];
  // A team's own captain / vice-captain may edit it; so may the organization POC.
  const isMyCaptain = members.some((m: any) => m.user_id === ctx?.user.id && (m.role === 'captain' || m.role === 'vice_captain'));
  const canManage = can('roster.manage') || isMyCaptain;
  // Deleting the whole team is an org-management action - POC only, not captains.
  const canDeleteTeam = can('team.manage');
  // The roster is frozen only once every championship entry it has is locked.
  const allLocked = entries.length > 0 && entries.every((e) => e.status === 'roster_locked');
  const rules = team.entry_rules ?? { entry_type: 'team', squad_min: 1, squad_max: 15 };
  const activeCount = members.filter((m: any) => m.is_active !== false).length;
  const belowMin = activeCount < rules.squad_min;
  const atMax = activeCount >= rules.squad_max;
  const existingUserIds = new Set<string>(members.map((m: any) => m.user_id).filter(Boolean));
  const takenRoles = new Set<string>(members.map((m: any) => m.role));
  const remaining = Math.max(0, rules.squad_max - activeCount);
  const pocs = (team.organizations?.organization_members ?? []).map((m: any) => m.users).filter(Boolean);
  // Back to the tab this team lives on: a department squad returns to Departments.
  const unitTab = team.org_units?.type === 'campus' || team.org_units?.type === 'department' ? team.org_units.type : null;
  const teamsHref = `/organizations/${orgId ?? ''}/teams${unitTab ? `?tab=${unitTab}` : ''}`;

  const onDeleteTeam = async () => {
    const hasHistory = entries.length > 0;
    const ok = await confirmDialog({
      title: 'Delete team',
      tone: 'danger',
      confirmLabel: 'Delete team',
      message: hasHistory ? (
        <div className="space-y-2">
          <p>Delete <b>{team.name}</b>? It’s entered in {entries.length} championship{entries.length === 1 ? '' : 's'}:</p>
          <ul className="list-disc pl-5 text-slate-500 dark:text-slate-400">
            {entries.map((e) => <li key={e.id}>{e.championships?.name ?? 'Championship'}</li>)}
          </ul>
          <p>This permanently removes the team, its squad, those entries and any unplayed fixtures. A team with completed or scored matches can’t be deleted.</p>
        </div>
      ) : (
        <p>Delete <b>{team.name}</b>? This removes the team and its squad. This cannot be undone.</p>
      ),
    });
    if (!ok) return;
    deleteTeam.mutate(undefined, {
      onSuccess: () => { toast.success('Team deleted'); navigate(teamsHref); },
      onError: (e: any) => toast.error(e.message),
    });
  };

  const kind = team.org_units?.type === 'campus' ? `${unitLabels.campus} squad` : team.org_units?.type === 'department' ? `${unitLabels.department} squad` : 'Organisation team';
  const fillPct = Math.min(100, Math.round((activeCount / Math.max(1, rules.squad_max)) * 100));
  const minPct = Math.min(100, Math.round((rules.squad_min / Math.max(1, rules.squad_max)) * 100));
  const needsDiscipline = entries.some((e) => !e.tournament_discipline_id);

  return (
    <div className="space-y-4 pb-16">
      {/* ---- identity: what this team is, and the actions on it ---- */}
      <section className={ORG_CARD}>
        <div className="flex flex-wrap items-center gap-3 p-4 sm:p-5">
          <button type="button" onClick={() => navigate(teamsHref)} aria-label="All teams" title="All teams"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-slate-600 shadow-sm ring-1 ring-slate-200 transition hover:text-brand-700 hover:ring-brand-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
            <ChevronLeft size={17} aria-hidden />
          </button>
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand-50 to-brand-100 text-3xl ring-1 ring-brand-200 dark:from-brand-500/20 dark:to-brand-500/5 dark:ring-brand-500/30" aria-hidden>{team.sports?.icon ?? '🏅'}</span>
          <div className="min-w-0 flex-1 basis-48">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-black tracking-tight text-slate-900 sm:text-2xl dark:text-slate-100">{team.name}</h1>
              {allLocked && <span title="The roster is locked for every championship it is entered in" className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 py-1 pl-1 pr-2.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30"><span className="grid h-5 w-5 place-items-center rounded-full bg-amber-500 text-white" aria-hidden><Lock size={11} strokeWidth={2.5} /></span>Roster locked</span>}
            </div>
            {/* The unit replaces the organisation here: on a campus squad it is the only part that differs. */}
            <div className="mt-1 flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-200"><Shield size={11} aria-hidden />{kind}</span>
              {team.sports?.name && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{team.sports.name}</span>}
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{team.org_units?.name ?? team.organizations?.name}</span>
            </div>
          </div>
          <div className="flex gap-2 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&>*]:justify-center">
            {!allLocked && canManage && <button type="button" className={PILL_GHOST} disabled={frozen} title={frozenTitle} onClick={() => setEditing(true)}><Pencil size={13} aria-hidden />Edit team</button>}
            {canDeleteTeam && <button type="button" className={PILL_DANGER} disabled={deleteTeam.isPending || frozen} title={frozenTitle} onClick={onDeleteTeam}><Trash2 size={13} aria-hidden />{deleteTeam.isPending ? 'Deleting...' : 'Delete'}</button>}
          </div>
        </div>
        {/* Quick facts strip. */}
        <dl className="grid grid-cols-2 border-t border-slate-100 sm:grid-cols-3 dark:border-slate-800">
          <Fact icon={Users} label="Players" value={`${activeCount} of ${rules.squad_max}`} />
          <Fact icon={Trophy} label="Championships" value={entries.length ? String(entries.length) : 'None yet'} warn={needsDiscipline} />
          <Fact icon={Phone} label="Point of contact" wide value={pocs.length ? pocs.map((u: any) => `${u.name}${u.phone ? ` (${u.phone})` : ''}`).join(', ') : '-'} />
        </dl>
      </section>

      {/* ---- the two views of a team ---- */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white p-1.5 shadow-sm ring-1 ring-slate-200 sm:inline-flex sm:w-fit dark:bg-slate-900 dark:ring-slate-800" role="tablist" aria-label="Team">
        {([['squad', 'Squad', Users, activeCount, false], ['championships', 'Championships', Trophy, entries.length, needsDiscipline]] as const).map(([k, label, Icon, n, warn]) => {
          const on = tab === k;
          return (
            <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setTab(k)}
              className={cn('inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-[13px] font-bold transition',
                on ? 'bg-brand-600 text-white shadow-sm dark:bg-white dark:text-brand-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800')}>
              <Icon size={15} aria-hidden />{label}
              <span className={cn('rounded-full px-1.5 text-[11px] font-black tabular-nums', on ? 'bg-white/20 dark:bg-brand-100' : warn ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 dark:bg-slate-800')}>{n}</span>
            </button>
          );
        })}
      </div>


      <fieldset disabled={frozen} title={frozenTitle} className="m-0 min-w-0 border-0 p-0">
      {tab === 'championships' && (
        <>
          {entries.length === 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <Trophy size={18} className="shrink-0" aria-hidden />
              <p className="min-w-0 flex-1">Not in a championship yet. Build the squad, then enter it when you're ready to compete.</p>
              {canManage && <button type="button" className={PILL_PRIMARY} onClick={() => setEntering(true)}><Plus size={14} aria-hidden />Enter championship</button>}
            </div>
          )}

          {entering && <EnterChampionshipsPanel team={team} onClose={() => setEntering(false)} />}

          {/* Championship entries */}
          <section className={ORG_CARD}>
            <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200" aria-hidden><Trophy size={16} /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Championships</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">{entries.length === 0 ? 'Enter this team into a championship and discipline to compete.' : `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`}</p>
              </div>
              {!allLocked && canManage && <button type="button" className={PILL_GHOST} onClick={() => setEntering(true)}><Plus size={13} aria-hidden />Enter</button>}
            </div>
            <div className="p-3 sm:p-4">
              {entries.length === 0 ? (
                <p className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-4 py-6 text-center text-sm text-slate-400 dark:text-slate-500">No championship entries yet.</p>
              ) : (
                <div className="space-y-2">
                  {entries.map((e) => {
                    const er = e.entry_rules ?? rules;
                    const eLocked = e.status === 'roster_locked';
                    const belowMinE = activeCount < (er.squad_min ?? 1);
                    const hasDiscipline = !!e.tournament_discipline_id;
                    const choosing = choosingDiscipline?.id === e.id;
                    return (
                      <div key={e.id} className={cn('overflow-hidden rounded-2xl ring-1', eLocked ? 'bg-slate-50 ring-slate-200 dark:bg-slate-800/40 dark:ring-slate-700' : hasDiscipline ? 'bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700' : 'bg-amber-50/50 ring-amber-200 dark:bg-amber-500/5 dark:ring-amber-500/30')}>
                        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0 flex-1 basis-56">
                            <div className="truncate text-sm font-semibold text-slate-800 dark:text-slate-200">{e.championships?.name ?? 'Championship'}</div>
                            <div className={`truncate text-xs ${hasDiscipline ? 'text-slate-500 dark:text-slate-400' : 'text-amber-600 dark:text-amber-400'}`}>
                              {hasDiscipline ? `${entryDrawLabel(e)} · squad ${er.squad_min}–${er.squad_max}` : 'Discipline not chosen yet - pick one to lock & get fixtures'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusBadge status={e.status} />
                            {!eLocked && canManage && (
                              <>
                                {!hasDiscipline && (
                                  <Button size="sm" variant={choosing ? 'outline' : 'subtle'} onClick={() => setChoosingDiscipline(choosing ? null : e)}>Choose discipline</Button>
                                )}
                                <Button size="sm" variant="ghost" disabled={lockEntry.isPending || belowMinE || !hasDiscipline}
                                  title={!hasDiscipline ? 'Choose a discipline first' : belowMinE ? `Need at least ${er.squad_min} players` : undefined}
                                  onClick={async () => {
                                    if (await confirmDialog({
                                      title: 'Lock roster',
                                      confirmLabel: 'Lock roster',
                                      message: `Lock this squad for ${e.championships?.name ?? 'this championship'}? You won’t be able to add or change players for this entry until you unlock it. Any other championships this team is in stay editable.`,
                                    })) lockEntry.mutate(e.id, { onSuccess: () => toast.success('Entry locked'), onError: (err: any) => toast.error(err.message) });
                                  }}>
                                  Lock
                                </Button>
                                {hasDiscipline && (
                                  <button className="text-xs text-slate-500 hover:underline dark:text-slate-400" onClick={() => setChoosingDiscipline(choosing ? null : e)}>Change</button>
                                )}
                                <button className="text-sm text-rose-500 hover:underline"
                                  onClick={async () => { if (await confirmDialog({ title: 'Withdraw team', message: `Withdraw this team from ${e.championships?.name ?? 'the championship'}?`, confirmLabel: 'Withdraw' })) withdraw.mutate(e.id, { onSuccess: () => toast.success('Withdrawn'), onError: (err: any) => toast.error(err.message) }); }}>
                                  Withdraw
                                </button>
                              </>
                            )}
                            {eLocked && canManage && (
                              <Button size="sm" variant="outline" disabled={unlockEntry.isPending}
                                onClick={async () => {
                                  if (await confirmDialog({
                                    title: 'Unlock roster',
                                    confirmLabel: 'Unlock',
                                    message: `Unlock this team’s roster for ${e.championships?.name ?? 'this championship'} so you can add or change players? You can lock it again afterwards.`,
                                  })) unlockEntry.mutate(e.id, { onSuccess: () => toast.success('Roster unlocked'), onError: (err: any) => toast.error(err.message) });
                                }}>
                                Unlock
                              </Button>
                            )}
                          </div>
                        </div>
                        {choosing && <ChooseDisciplinePanel team={team} entry={e} onClose={() => setChoosingDiscipline(null)} />}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {tab === 'squad' && (
        <section className={ORG_CARD}>
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5 dark:border-slate-800">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200" aria-hidden><Users size={16} /></span>
            <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3rem)]">
              <h2 className="text-[15px] font-black text-slate-900 dark:text-slate-100">Squad <span className="tabular-nums text-slate-400">{activeCount}/{rules.squad_max}</span></h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{allLocked ? 'Locked. Unlock an entry under Championships to edit.' : entries.length === 0 ? 'Squad limits apply per championship once entered' : belowMin ? `Add at least ${rules.squad_min - activeCount} more to lock` : 'Add players to complete your squad'}</p>
            </div>
            {members.length > 0 && (
              <div className="inline-grid grid-cols-2 gap-0.5 rounded-full bg-slate-100 p-0.5 dark:bg-slate-800" role="tablist" aria-label="Squad view">
                {([['board', 'Board', LayoutGrid], ['list', 'List', List]] as const).map(([k, label, Icon]) => (
                  <button key={k} type="button" role="tab" aria-selected={squadView === k} onClick={() => setSquadView(k)}
                    className={cn('inline-flex items-center justify-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold transition',
                      squadView === k ? 'bg-white text-brand-800 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200')}>
                    <Icon size={13} aria-hidden />{label}
                  </button>
                ))}
              </div>
            )}
            {!allLocked && canManage && <button type="button" className={cn(PILL_PRIMARY, 'max-sm:flex-1 max-sm:justify-center')} disabled={atMax} title={atMax ? 'Squad is full' : undefined} onClick={() => setAdding(true)}><UserPlus size={14} aria-hidden />Add players</button>}
          </div>
          <div className="p-4 sm:p-5">
            {adding && canManage && <AddPlayersPanel teamId={teamId!} team={team} institutionId={team.organizations?.id ?? team.organization_id} existingUserIds={existingUserIds} remaining={remaining} takenRoles={takenRoles} onClose={() => setAdding(false)} />}
            {/* Fill meter with the minimum marked: green once it is met, amber below it. */}
            <div className="mb-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                <span>Squad fill · minimum {rules.squad_min}</span>
                <span className={cn('tabular-nums', belowMin ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400')}>{atMax ? 'Full' : belowMin ? `${rules.squad_min - activeCount} short` : `${remaining} slot${remaining === 1 ? '' : 's'} left`}</span>
              </div>
              <div className="relative h-2.5 overflow-visible rounded-full bg-slate-100 dark:bg-slate-800">
                <span className={cn('block h-full rounded-full transition-all', belowMin ? 'bg-amber-400' : 'bg-emerald-500')} style={{ width: `${fillPct}%` }} />
                <span className="absolute -top-1 h-4.5 w-0.5 rounded bg-slate-400 dark:bg-slate-500" style={{ left: `${minPct}%` }} title={`Minimum ${rules.squad_min}`} aria-hidden />
              </div>
            </div>
            {members.length === 0 ? (
              <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-400 dark:bg-slate-800/60 dark:text-slate-500">No players yet. Add members to get started.</p>
            ) : squadView === 'board' ? (
              <SquadBoard members={members.filter((m: any) => m.is_active !== false)} editable={!allLocked && canManage} takenRoles={takenRoles}
                busy={updateMember.isPending}
                onRole={(m, role) => updateMember.mutate({ memberId: m.id, role }, { onSuccess: () => toast.success(`${m.users?.name ?? 'Player'} is now ${titleCase(role).toLowerCase()}`), onError: (err: any) => toast.error(err.message) })}
                onRemove={async (m) => { if (await confirmDialog({ title: 'Remove member', message: `Remove ${m.users?.name ?? 'this member'} from the squad?`, confirmLabel: 'Remove' })) removeMember.mutate(m.id, { onError: (err: any) => toast.error(err.message) }); }} />
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
                {members.map((m: any) => {
                  const lead = m.role === 'captain' || m.role === 'vice_captain';
                  return (
                    <div key={m.id} className={cn('flex min-w-0 items-center gap-3 rounded-2xl p-3 ring-1', lead ? 'bg-amber-50/50 ring-amber-200 dark:bg-amber-500/5 dark:ring-amber-500/30' : 'bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700')}>
                      <span className="relative shrink-0">
                        <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-brand-100 to-brand-200 text-xs font-black text-brand-800 dark:from-brand-500/35 dark:to-brand-500/15 dark:text-white" aria-hidden>{initialsOf(m.users?.name ?? '?')}</span>
                        {lead && <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-amber-400 text-[9px] font-black text-amber-950 ring-2 ring-white dark:ring-slate-900" title={titleCase(m.role)}>{m.role === 'captain' ? 'C' : 'VC'}</span>}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-bold text-slate-900 dark:text-slate-100">{m.users?.name}{m.jersey_number != null && <span className="ml-1.5 font-mono text-xs text-slate-400">#{m.jersey_number}</span>}</div>
                        <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{m.users?.email}{m.users?.phone ? ` · ${m.users.phone}` : ''}</div>
                      </div>
                      {!allLocked && canManage ? (
                        <span className="w-28 shrink-0 sm:w-32">
                          <PickList className={cn(PILL_PICK, 'w-full !h-8 text-xs')} ariaLabel="Member role" value={m.role}
                            onChange={(v) => updateMember.mutate({ memberId: m.id, role: v }, { onError: (err: any) => toast.error(err.message) })}
                            options={TEAM_MEMBER_ROLE.map((r) => {
                              const taken = (r === 'captain' || r === 'vice_captain') && takenRoles.has(r) && m.role !== r;
                              return { value: r, label: titleCase(r), hint: taken ? 'taken' : undefined, disabled: taken };
                            })} />
                        </span>
                      ) : (
                        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold', lead ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')}>{titleCase(m.role)}</span>
                      )}
                      {!allLocked && canManage && (
                        <button
                          onClick={async () => { if (await confirmDialog({ title: 'Remove member', message: `Remove ${m.users?.name ?? 'this member'} from the squad?`, confirmLabel: 'Remove' })) removeMember.mutate(m.id, { onError: (err: any) => toast.error(err.message) }); }}
                          aria-label={`Remove ${m.users?.name ?? 'this member'}`} title="Remove from squad"
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      </fieldset>

      {editing && <EditTeamModal team={team} onClose={() => setEditing(false)} />}
    </div>
  );
}
