import { useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, MapPin, Search, Send, Undo2 } from 'lucide-react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { useApi } from '../../../lib/hooks';
import { useDebounced } from '../../../lib/useDebounced';
import { INVITATION_STATUS } from '../../../lib/inviteStatus';
import { InvitePanel } from '../../../components/InvitePanel';
import { Spinner, cn } from '../../../components/ui';
import { TeamAvatar } from '../../../features/schedule/ScheduleParts';
import { QnaInput } from './WizardParts';
import { useQueuedToggle } from './useQueuedToggle';

// Cards shown per page, and badges in the "invited so far" stack before "+N".
const PAGE = 8;
const STACK_SHOWN = 5;

interface Org { id: string; name: string; short_name?: string | null; city?: string | null }
interface Invitation { id: string; status: string; org_name: string; organizations?: Org | null }

/**
 * The create flow's invite step: organisations as cards, one tap sends the request.
 * An internal event invites its own campuses instead, so it keeps the usual panel.
 */
export function QuickInvite({ eventId, hostOrgId }: { eventId: string; hostOrgId?: string }) {
  const { data: invitable, isLoading } = useApi<{ intra: boolean }>(`/championships/${eventId}/invitable`);
  if (isLoading) return <Spinner />;
  if (invitable?.intra) return <InvitePanel eventId={eventId} intro={false} />;
  return <OrgCards eventId={eventId} hostOrgId={hostOrgId} />;
}

function OrgCards({ eventId, hostOrgId }: { eventId: string; hostOrgId?: string }) {
  const qc = useQueryClient();
  const path = `/championships/${eventId}/invitations`;
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const q = useDebounced(query.trim(), 250);
  // One extra row tells us whether "Show more" has anything to show.
  const orgsPath = `/organizations?limit=${limit + 2}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  // Keep the current cards on screen while the next page or search loads.
  const { data: orgs = [], isFetching } = useQuery<Org[]>({ queryKey: [orgsPath], queryFn: () => api('GET', orgsPath), placeholderData: keepPreviousData });
  const { data: invites = [] } = useApi<Invitation[]>(path);
  const live = invites.filter((i) => i.status === INVITATION_STATUS.PENDING || i.status === INVITATION_STATUS.ACCEPTED);
  const inviteOf = (orgId: string) => live.find((i) => i.organizations?.id === orgId);
  // Taps show at once and save in order per organisation, so an Undo tapped while the
  // invite is still sending withdraws it as soon as it lands.
  const created = useRef<Record<string, string>>({});
  const invite = useQueuedToggle({
    serverOn: (orgId) => !!inviteOf(orgId),
    errorText: 'Could not update the invitation',
    onIdle: () => qc.invalidateQueries({ queryKey: [path] }),
    apply: async (orgId, on) => {
      if (on) { const row: any = await api('POST', path, { organization_id: orgId }); created.current[orgId] = row.id; return; }
      const id = inviteOf(orgId)?.id ?? created.current[orgId];
      if (id) await api('DELETE', `${path}/${id}`);
      delete created.current[orgId];
    },
  });
  const isInvited = invite.isOn;
  const shown = orgs.filter((o) => o.id !== hostOrgId);
  const more = shown.length > limit;
  const toggle = (o: Org) => {
    if (inviteOf(o.id)?.status === INVITATION_STATUS.ACCEPTED) return; // accepted: can't undo here
    invite.toggle(o.id);
  };

  // Server list plus taps still saving, minus ones being undone.
  const known = new Map<string, Org>(live.map((i) => [i.organizations?.id ?? i.id, i.organizations ?? { id: i.id, name: i.org_name }]));
  for (const o of shown) if (!known.has(o.id)) known.set(o.id, o);
  const invitedList = [...known.values()].filter((o) => isInvited(o.id));

  return (
    <div className="space-y-4" data-qa="quick-invite">
      {/* The guest list so far: overlapping badges, so progress is visible at a glance. */}
      <div className="flex items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40" data-qa="invited-strip">
        {invitedList.length ? (
          <>
            <div className="flex -space-x-2">
              {invitedList.slice(0, STACK_SHOWN).map((o) => (
                <span key={o.id} className="rounded-full ring-2 ring-white dark:ring-slate-900"><TeamAvatar name={o.name} short={o.short_name} /></span>
              ))}
              {invitedList.length > STACK_SHOWN && (
                <span className="grid h-9 w-9 place-items-center rounded-full bg-slate-200 text-[11px] font-bold text-slate-600 ring-2 ring-white dark:bg-slate-700 dark:text-slate-200 dark:ring-slate-900">+{invitedList.length - STACK_SHOWN}</span>
              )}
            </div>
            <div className="min-w-0 text-sm">
              <div className="font-bold text-slate-900 dark:text-white">{invitedList.length} invited</div>
              <div className="truncate text-[12px] text-slate-500 dark:text-slate-400">They get a request, confirm, then add their own teams.</div>
            </div>
          </>
        ) : (
          <>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-dashed border-slate-300 text-slate-400 dark:border-slate-600" aria-hidden><Send size={15} /></span>
            <div className="text-sm text-slate-500 dark:text-slate-400"><b className="text-slate-700 dark:text-slate-200">No one invited yet.</b> Tap Invite on any organisation below.</div>
          </>
        )}
      </div>

      <QnaInput icon={<Search size={18} />} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PAGE); }} placeholder="Search by name, short name or city" type="search" />

      <div>
        <div className="mb-2 flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {q ? `Matches for "${q}"` : 'Organisations on Sportagon'}
          {isFetching && <Loader2 size={12} className="animate-spin" aria-hidden />}
        </div>
        {!shown.length && !isFetching ? (
          <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 dark:border-slate-700">
            {q ? `No organisation matches "${q}". They may not be on Sportagon yet.` : 'No organisations to invite yet.'}
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2" data-qa="org-cards">
            {shown.slice(0, limit).map((o) => {
              const on = isInvited(o.id);
              const accepted = inviteOf(o.id)?.status === INVITATION_STATUS.ACCEPTED;
              return (
                <li key={o.id} className={cn('flex items-center gap-3 rounded-xl border px-3 py-2.5 transition',
                  on ? 'border-brand-300 bg-brand-50/70 dark:border-brand-500/40 dark:bg-brand-500/10' : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900')} data-qa="org-card">
                  <TeamAvatar name={o.name} short={o.short_name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-slate-900 dark:text-white">{o.name}</span>
                    <span className="flex items-center gap-1 truncate text-[12px] text-slate-500 dark:text-slate-400">
                      {o.short_name && <span className="rounded bg-slate-100 px-1 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{o.short_name}</span>}
                      {o.city && <><MapPin size={11} className="shrink-0" aria-hidden />{o.city}</>}
                    </span>
                  </span>
                  {on ? (
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-brand-600 px-2.5 py-1 text-[12px] font-bold text-white">
                        <Check size={12} strokeWidth={3} aria-hidden />{accepted ? 'Accepted' : 'Invited'}
                      </span>
                      {!accepted && (
                        <button type="button" onClick={() => toggle(o)} data-qa="org-undo" aria-label={`Undo the invitation to ${o.name}`}
                          className="inline-flex items-center gap-0.5 rounded-md px-1 py-1 text-[12px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200">
                          <Undo2 size={12} aria-hidden />Undo
                        </button>
                      )}
                    </span>
                  ) : (
                    <button type="button" onClick={() => toggle(o)} data-qa="org-invite"
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand-300 bg-white px-3 py-1.5 text-[12px] font-bold text-brand-700 transition hover:bg-brand-50 dark:border-brand-500/40 dark:bg-slate-900 dark:text-brand-300">
                      <Send size={12} aria-hidden />Invite
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {more && (
          <button type="button" onClick={() => setLimit((n) => n + PAGE)} data-qa="org-more"
            className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 py-2 text-[13px] font-semibold text-slate-600 hover:border-brand-400 hover:text-brand-700 dark:border-slate-600 dark:text-slate-300">
            Show more<ChevronDown size={14} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
