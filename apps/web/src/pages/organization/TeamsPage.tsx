import { useMemo, useState, useEffect } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Building2, CheckCircle2, ChevronDown, Clock, Layers, Plus, Shield, Trophy, Users, X } from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { suggestShort, titleCase } from '../../lib/format';
import { usePermissions } from '../../lib/permissions';
import { api } from '../../lib/api';
import { useFilterBar, usePageFilters } from '../../lib/filters';
import { useApi, useApiMutation, useTableControls } from '../../lib/hooks';
import { pluralise } from '@semp/shared';
import { useOrgUnits, unitPath } from '../../lib/units';
import { useOrgArchived } from '../../lib/useOrgArchived';
import { newTeamIds as newTeamIdsStorage } from '../../lib/browserStorage';
import { Badge, Button, Card, Checkbox, cn, EmptyState, Field, Input, Modal, PILL_PICK, PillPagination, SearchableSelect, SearchInput, Select, Skeleton, Spinner, INSET } from '../../components/ui';
import { PickList } from '../../components/PickList';
import { usePageTitle } from '../../lib/pageTitle';
import { ORG_CARD, ORG_PINSTRIPE, OrgHeroStat, OrgSportFilter } from '../../features/organization/OrgParts';


/** A toolbar Select that fills its grid cell on a phone (Select's own wrapper never stretches). */
const PHONE_FILL = 'min-w-0 max-sm:[&>div]:w-full max-sm:[&_select]:w-full';

// A roster can be entered into several championships; these read its team_entries.
function teamEntries(team: any): any[] { return team.team_entries ?? []; }
function teamChampIds(team: any): string[] { return teamEntries(team).map((e: any) => e.championship_id); }
function teamChampNames(team: any): string { return teamEntries(team).map((e: any) => e.championships?.name).filter(Boolean).join(' '); }

// Which existing teams `reuseTeam` already picked for another SELECTED discipline
// in this same batch - so the same team can't be reused twice in one bulk entry.
function takenElsewhereInBatch(reuseTeam: Record<string, string>, selected: Set<string>): Set<string> {
  return new Set(
    Object.entries(reuseTeam).filter(([drawId, teamId]) => teamId && selected.has(drawId)).map(([, teamId]) => teamId),
  );
}
// Enter an existing team into one discipline of this championship, reusing its
// roster instead of creating a fresh team for it.
function enterExistingTeam(teamId: string, championshipOrganizationId: string, tournamentDisciplineId: string) {
  return api('POST', `/teams/${teamId}/entries`, {
    entries: [{ championship_organization_id: championshipOrganizationId, tournament_discipline_id: tournamentDisciplineId }],
  });
}

function teamTournaments(team: any): { id: string; name: string }[] {
  const map = new Map<string, string>();
  for (const e of teamEntries(team)) {
    const t = e.tournament_disciplines?.tournament_sports?.tournaments;
    if (t?.id && t?.name) map.set(t.id, t.name);
  }
  return [...map.entries()].map(([id, name]) => ({ id, name }));
}

function drawLabel(d: any): string {
  const tournament = d.tournament_sports?.tournaments?.name;
  const sport = d.tournament_sports?.sports?.name ?? 'Sport';
  const disc = d.disciplines?.name;
  const sportDisc = disc ? `${sport} · ${disc}` : sport;
  return tournament ? `${tournament} · ${sportDisc}` : sportDisc;
}

// Discipline meta shown in team-entry pickers: squad range + (effective) format.
function squadText(d: any): string {
  const min = d.squad_min ?? d.disciplines?.squad_min ?? 1;
  const max = d.squad_max ?? d.disciplines?.squad_max ?? 15;
  return `squad ${min}–${max}`;
}
function drawFormatName(d: any, formats: any[]): string | null {
  const id = d.format_id ?? d.tournament_sports?.format_id;
  return formats.find((f) => f.id === id)?.name ?? null;
}

// Enter one team for every selected discipline in a single action.
function BulkCreateTeamsModal({ approved, organization, kind, defaultEnrollmentId, onClose, markNewTeams }:
  {
    approved: any[];
    organization: any;
    /** Decided by the tab this was opened from, never asked. */
    kind: 'organization' | 'campus' | 'department';
    defaultEnrollmentId?: string;
    onClose: () => void;
    /** Flags freshly-created team ids so the list can badge them "New". */
    markNewTeams?: (ids: string[]) => void;
  }) {
  const [enrollmentId, setEnrollmentId] = useState(defaultEnrollmentId ?? approved[0]?.id ?? '');
  const enrollment = approved.find((e) => e.id === enrollmentId);
  const eventId = enrollment?.championship_id;
  const { data: draws = [], isLoading } = useApi<any[]>(eventId ? `/championships/${eventId}/draws` : null);
  const { data: formats = [] } = useApi<any[]>('/tournament-formats');
  const { data: existing = [] } = useApi<any[]>(organization?.id ? `/teams?organization_id=${organization.id}` : null);

  // Don't offer draws this CONTINGENT has already entered for this championship.
  //
  // Keyed on the entry's campus as well as the championship. Keyed on the
  // championship alone - as it read before intra events - the moment Bangalore
  // entered Cricket, Cricket disappeared from Mumbai's picker too, because both
  // entries belong to the same organisation.
  // Which unit these squads play for. On the Organisation tab there is none; on a
  // campus or batch tab the tab has fixed the KIND, so all that remains is WHICH -
  // and when the organisation has only one, not even that.
  const { units: campusTree, labels: unitLabels, flat: allUnits } = useOrgUnits(organization?.id);
  // Only units in use: a SETUP or ARCHIVED unit cannot enter a championship (the server refuses it).
  const pickable = useMemo(
    () => (kind === 'organization' ? []
      : allUnits.filter((u) => u.type === kind && u.status === 'ACTIVE')),
    [allUnits, kind],
  );
  const [bulkUnitId, setBulkUnitId] = useState('');
  useEffect(() => {
    if (kind !== 'organization' && pickable.length === 1) setBulkUnitId(pickable[0].id);
  }, [kind, pickable.length]);

  const unitNoun = kind === 'campus' ? unitLabels.campus : unitLabels.department;
  const entryUnitId = kind === 'organization' ? null : (bulkUnitId || null);
  const takenDrawIds = useMemo(
    () => new Set(
      existing
        .flatMap((t: any) => (t.team_entries ?? []) as any[])
        .filter((e) => e.championship_id === eventId && (e.org_unit_id ?? null) === entryUnitId)
        .map((e) => e.tournament_discipline_id)
        .filter(Boolean),
    ),
    [existing, eventId, entryUnitId],
  );
  const available = useMemo(() => draws.filter((d) => !takenDrawIds.has(d.id)), [draws, takenDrawIds]);
  const tournamentNames = useMemo(
    () => [...new Set(draws.map((d) => d.tournament_sports?.tournaments?.name).filter(Boolean))],
    [draws],
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // discipline id -> id of an existing team to enter instead of creating a new one.
  // Absent (or '') means "create a new team", same as before this feature existed.
  const [reuseTeam, setReuseTeam] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  // A pre-existing roster this discipline COULD reuse instead of a fresh team:
  // right sport, right unit (a campus squad can't suddenly play for another
  // campus), and not already carrying an entry into THIS championship - a team
  // enters a championship once, never twice under two disciplines.
  const reuseCandidates = useMemo(() => {
    const taken = takenElsewhereInBatch(reuseTeam, selected);
    const byDraw = new Map<string, any[]>();
    for (const d of available) {
      const sportId = d.tournament_sports?.sport_id;
      const picked = reuseTeam[d.id];
      const options = existing.filter((t: any) =>
        t.sport_id === sportId
        && (t.org_unit_id ?? null) === entryUnitId
        && !teamChampIds(t).includes(eventId)
        && (t.id === picked || !taken.has(t.id)));
      byDraw.set(d.id, options);
    }
    return byDraw;
  }, [available, existing, entryUnitId, eventId, reuseTeam, selected]);
  // A campus team is named after the CAMPUS, not the institution. Every campus in an
  // intra championship shares one organisation, so "NIT Cricket" twice tells nobody
  // which side is which - on the team list, the fixture card or the scoreboard.
  // A campus squad is named after the CAMPUS. Every squad in an internal
  // championship shares one organisation, so the institution's name distinguishes
  // nothing on a team list, a fixture card or a scoreboard.
  const short = (entryUnitId ? pickable.find((u) => u.id === entryUnitId)?.name : null)
    || organization?.short_name || organization?.name || 'Team';
  // Every team here is named automatically: "<who> Sport Discipline". `short` is
  // always in front, campus/department tab or not - an open championship holds
  // OTHER organisations' entries too, and "Cricket Whole sport" from two
  // different institutions would be exactly as indistinguishable on the bracket,
  // the standings and the scoreboard as two campuses' squads sharing a name is
  // on an internal one. Nothing asks for a name here - whoever opens the team
  // afterwards to add its real players can rename it there, same as any other team.
  const autoName = (d: any) => {
    const sport = d.tournament_sports?.sports?.name ?? 'Team';
    const disc = d.disciplines?.name;
    const base = disc ? `${sport} ${disc}` : sport;
    return `${short} ${base}`.replace(/\s+/g, ' ').trim();
  };

  const qc = useQueryClient();
  const [submitting, setSubmitting] = useState(false);

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allChecked = available.length > 0 && selected.size === available.length;
  const reuseCount = [...selected].filter((id) => reuseTeam[id]).length;

  // Two different requests, one per discipline: a fresh team is a single batched
  // POST (as before), but entering an EXISTING team is the same one-team-at-a-time
  // route its own page uses to enter a championship - it already carries all the
  // "may this team actually play here" rules (sport, unit, one entry per
  // championship), and this wizard has no reason to duplicate them.
  const submit = async () => {
    setError(null);
    if (!enrollment || selected.size === 0) { setError('Select at least one discipline'); return; }
    if (kind !== 'organization' && !bulkUnitId) { setError(`Pick which ${unitNoun.toLowerCase()} these squads play for`); return; }
    const rows = available.filter((d) => selected.has(d.id));
    const freshRows = rows.filter((d) => !reuseTeam[d.id]);
    const reuseRows = rows.filter((d) => reuseTeam[d.id]);

    const teams = freshRows.map((d) => {
      const name = autoName(d);
      return {
        championship_id: enrollment.championship_id,
        organization_id: organization.id,
        championship_organization_id: enrollment.id,
        org_unit_id: entryUnitId,
        sport_id: d.tournament_sports.sport_id,
        tournament_discipline_id: d.id,
        name,
        // The API requires an abbreviation too (the scoreboard short name); this
        // form has no field for one, so it's derived from the same auto name -
        // it's just an initialism, not something worth a decision of its own,
        // and it can be edited from the team's own page same as the name can.
        short_name: suggestShort(name),
      };
    });

    setSubmitting(true);
    try {
      const created: any[] = teams.length
        ? (await api<{ created: number; teams: any[] }>('POST', '/teams/bulk', { teams })).teams ?? []
        : [];

      const entered = await Promise.allSettled(reuseRows.map((d) => enterExistingTeam(reuseTeam[d.id], enrollment.id, d.id)));
      const failed = entered
        .map((r, i) => ({ r, d: reuseRows[i] }))
        .filter((x) => x.r.status === 'rejected') as { r: PromiseRejectedResult; d: any }[];

      await qc.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === 'string'
          && (q.queryKey[0] === '/me/teams' || q.queryKey[0].startsWith('/teams')),
      });

      if (created.length) markNewTeams?.(created.map((t) => t.id));

      if (failed.length) {
        setError(`${failed.length} existing team${failed.length === 1 ? '' : 's'} could not be entered: `
          + failed.map((f) => (f.r.reason as any)?.message ?? autoName(f.d)).join('; '));
        // Only the failed rows stay selected/pending - the rest of the batch went
        // through and shouldn't have to be redone.
        setSelected(new Set(failed.map((f) => f.d.id)));
        return;
      }

      // Always back to the list, never to one team's page - a wizard whose whole
      // point is entering several teams at once has no single "the" result to jump
      // to, even when this particular run only acted on one. The list is also
      // where the "New" badge actually shows what this action just made.
      onClose();
    } catch (e: any) {
      setError(e.message ?? 'Could not enter these teams');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      title="Enter multiple teams"
      onClose={onClose}
      wide
      footer={(
        <>
          {error && <p className="mb-2.5 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex items-center justify-between gap-3">
            <span className="t-meta">
              {selected.size} selected{reuseCount > 0 ? ` · ${reuseCount} existing, ${selected.size - reuseCount} new` : ''}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={selected.size === 0 || submitting} onClick={submit}>
                {submitting ? 'Saving…'
                  : reuseCount === 0 ? `Create ${selected.size || ''} team${selected.size === 1 ? '' : 's'}`
                    : reuseCount === selected.size ? `Enter ${selected.size} team${selected.size === 1 ? '' : 's'}`
                      : `Create ${selected.size - reuseCount} & enter ${reuseCount}`}
              </Button>
            </div>
          </div>
        </>
      )}
    >
      <div className="space-y-5">
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field label="Championship">
            <Select value={enrollmentId} onChange={(e) => { setEnrollmentId(e.target.value); setSelected(new Set()); setReuseTeam({}); }}>
              {/* `label` is the server's own "Championship · Campus", so an
                  organisation holding one entry per campus does not render the same
                  championship name three times with nothing to choose between them. */}
              {approved.map((e) => <option key={e.id} value={e.id}>{e.championships?.name ?? 'Championship'}</option>)}
            </Select>
          </Field>

          {/* WHICH one - never which kind. Hidden entirely when there is one possible
              answer, which is preselected above. */}
          {kind !== 'organization' && pickable.length > 1 && (
            <Field label={unitNoun} hint={`These squads all play for the ${unitNoun.toLowerCase()} you choose.`}>
              <Select value={bulkUnitId} onChange={(e) => { setBulkUnitId(e.target.value); setReuseTeam({}); }}>
                <option value="">- select a {unitNoun.toLowerCase()} -</option>
                {kind === 'campus'
                  ? pickable.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)
                  : campusTree.map((c) => (
                    <optgroup key={c.id} label={c.name}>
                      {(c.children ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </optgroup>
                  ))}
              </Select>
            </Field>
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="t-eyebrow">Disciplines</span>
            <div className="flex items-center gap-3">
              {eventId && tournamentNames.length > 0 && (
                <span className="t-meta truncate">
                  Season{tournamentNames.length > 1 ? 's' : ''}:{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">{tournamentNames.join(', ')}</span>
                </span>
              )}
              {available.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  className="shrink-0"
                  onClick={() => setSelected(allChecked ? new Set() : new Set(available.map((d) => d.id)))}
                >
                  {allChecked ? 'Clear all' : `Select all (${available.length})`}
                </Button>
              )}
            </div>
          </div>

          {isLoading ? (
            <div className="grid place-items-center py-8"><Spinner /></div>
          ) : available.length === 0 ? (
            <p className={`${INSET} bg-slate-50 px-4 py-6 text-center text-sm text-slate-400 dark:bg-slate-800/60 dark:text-slate-500`}>
              {draws.length === 0 ? 'No disciplines configured for this championship yet. The organiser must add draws in Setup before teams can be entered.' : 'You have already entered every available discipline.'}
            </p>
          ) : (
            <div className={`max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800 ${INSET}`}>
              {available.map((d) => {
                const candidates = reuseCandidates.get(d.id) ?? [];
                const isSelected = selected.has(d.id);
                const reused = reuseTeam[d.id];
                const reusedName = reused ? candidates.find((t: any) => t.id === reused)?.name : null;
                return (
                  <div
                    key={d.id}
                    className={`flex items-center gap-3 px-3.5 py-3 transition-colors ${isSelected ? 'bg-brand-50/60 dark:bg-brand-500/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                      <Checkbox checked={isSelected} onChange={() => toggle(d.id)} />
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-base dark:bg-brand-500/10">
                        {d.tournament_sports?.sports?.icon ?? '◇'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">{drawLabel(d)}</div>
                        <div className="truncate t-meta">
                          {d.entry_type} · {squadText(d)}{drawFormatName(d, formats) ? ` · ${drawFormatName(d, formats)}` : ''}
                          {reusedName ? (
                            <>
                              {' · '}
                              <span className="font-semibold text-brand-600 dark:text-brand-300">Existing:</span> {reusedName}
                            </>
                          ) : ` · ${autoName(d)}`}
                        </div>
                      </div>
                    </label>
                    {/* Only when this discipline is actually in the batch, and only
                        when there's a pre-existing roster of the right sport and unit
                        to reuse - most disciplines have none, and the row stays
                        exactly as it was before this existed.

                        A bespoke control, not the shared `Select` - that one is
                        styled as a full form field (solid fill, heavy border), which
                        reads as a prominent button fighting the row's own text for
                        attention. This is meant to look like a quiet, optional
                        toggle: ghost by default, only picking up real color once a
                        team is actually chosen.

                        The options are left with NO dark-mode text class, unlike
                        every other Tailwind class in this file. The open list is a
                        native browser popup with its own white background regardless
                        of the app's theme - `dark:text-slate-100` (light text) is
                        exactly right for a dark PAGE background and exactly wrong on
                        that native white one, which is what made the unselected rows
                        unreadable. A plain, unconditional dark colour is what every
                        other <option> in this codebase already relies on. */}
                    {isSelected && candidates.length > 0 && (
                      <div className="relative shrink-0">
                        <select
                          value={reused ?? ''}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setReuseTeam((m) => {
                            const n = { ...m };
                            if (e.target.value) n[d.id] = e.target.value; else delete n[d.id];
                            return n;
                          })}
                          title="Enter an existing team instead of creating a new one"
                          className={cn(
                            'w-36 appearance-none rounded-full border py-1.5 pl-3 pr-7 text-xs font-medium transition-colors focus:outline-none focus:ring-2',
                            reused
                              ? 'border-brand-300 bg-brand-50 text-brand-700 focus:ring-brand-400/30 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300'
                              : 'border-slate-300 bg-transparent text-slate-500 hover:border-slate-400 focus:ring-slate-400/20 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600',
                          )}
                        >
                          <option value="" className="text-slate-900">New team</option>
                          {candidates.map((t: any) => (
                            <option key={t.id} value={t.id} className="text-slate-900">{t.name}</option>
                          ))}
                        </select>
                        <ChevronDown
                          size={12}
                          aria-hidden
                          className={cn(
                            'pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2',
                            reused ? 'text-brand-500 dark:text-brand-300' : 'text-slate-400 dark:text-slate-500',
                          )}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

// Create a team as a standalone organization asset - just a name and sport. Rendered
// inline (not a popup) so it sits right in the Teams list. It's entered into a
// championship & discipline later from the team page.
// A team created here has no championship entry yet, so nothing else can tell us
// which campus it plays for - it has to be asked. Skipping the question was worse
// than it looked: the team silently became an ORGANISATION team, and an organisation
// team can never be entered into an internal championship. The mistake only surfaced
// later, on a screen that said "no championships left to enter" with no reason given.
function InlineCreateTeam({ institutionId, kind, onClose }: {
  institutionId: string;
  /** Decided by the tab this was opened from, never asked. */
  kind: 'organization' | 'campus' | 'department';
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { data: sports = [] } = useApi<any[]>('/sports');
  const [name, setName] = useState('');
  // Entered, never derived. A slice of the name gives "B.Tech 2023" and "B.Tech
  // 2024" the same three letters, and on a scoreboard the abbreviation IS the side -
  // two rows reading BTE is a result nobody can tell apart. Whoever creates the
  // squad knows theirs are BT23 and BT24.
  //
  // `touched` is what makes the suggestion a suggestion: it follows the name until
  // the moment somebody types here, and then it is theirs and stops moving.
  const [shortName, setShortName] = useState('');
  const [shortTouched, setShortTouched] = useState(false);
  const [sportId, setSportId] = useState('');
  const [playsFor, setPlaysFor] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { flat: allUnits, units: campusTree, labels } = useOrgUnits(institutionId);

  // Only the units of THIS kind. The tab has already decided whether this is a
  // campus squad or a batch squad, so offering the other kind - or "the whole
  // organisation" - would be offering a way to contradict the tab you are standing in.
  const units = useMemo(
    () => (kind === 'campus' ? allUnits.filter((u) => u.type === 'campus')
      : kind === 'department' ? allUnits.filter((u) => u.type === 'department')
        : []),
    [allUnits, kind],
  );
  const noun = kind === 'campus' ? labels.campus : labels.department;

  // One possible answer is not a question: a lone campus is chosen for you.
  useEffect(() => {
    if (kind !== 'organization' && units.length === 1) setPlaysFor(units[0].id);
  }, [kind, units.length]);

  const create = useApiMutation(
    (body: any) => api('POST', '/teams', body),
    ['/me/teams', `/teams?organization_id=${institutionId}`],
    (team: any) => navigate(`/organizations/${institutionId}/teams/${team.id}`),
  );

  const submit = () => {
    setError(null);
    if (!name.trim()) { setError('Team name is required'); return; }
    if (shortName.trim().length < 2) { setError('A short name of at least 2 characters is required'); return; }
    if (!sportId) { setError('Pick a sport'); return; }
    if (kind !== 'organization' && !playsFor) { setError(`Pick which ${noun.toLowerCase()} this squad plays for`); return; }
    create.mutate({
      name: name.trim(),
      short_name: shortName.trim().toUpperCase(),
      sport_id: sportId,
      organization_id: institutionId,
      // Null for an organisation squad, and the tab guarantees it.
      org_unit_id: kind === 'organization' ? null : playsFor,
    }, { onError: (e: any) => setError(e.message) });
  };

  const KindIcon = kind === 'organization' ? Shield : kind === 'campus' ? Building2 : Layers;
  const sport = sports.find((x) => x.id === sportId);
  const unitName = units.find((u) => u.id === playsFor)?.name;
  const unitOptions = kind === 'campus'
    ? units.map((u) => ({ value: u.id, label: u.name }))
    : campusTree.flatMap((c) => (c.children ?? []).map((d) => ({ value: d.id, label: d.name, group: c.name })));
  const LBL = 'mb-1 block text-[11px] font-bold text-slate-500 dark:text-slate-400';
  // Pill fields, matching the pickers beside them.
  const FIELD = '!h-9 !rounded-full !px-4 shadow-sm';
  const scope = kind === 'organization' ? 'Whole institution' : unitName ?? `One ${noun.toLowerCase()}`;
  const badgeShort = shortName || suggestShort(name) || 'ABC';
  const hasUnit = kind !== 'organization' && units.length > 1;

  return (
    <section className={cn(ORG_CARD, 'mb-4 grid grid-cols-[minmax(0,1fr)] ring-1 ring-brand-200 md:grid-cols-[11rem_minmax(0,1fr)] dark:ring-brand-500/30')}>
      {/* Live badge: bright org colour with dots, so it reads apart from the dark striped page hero. */}
      <div className="relative flex items-center gap-3 overflow-hidden bg-gradient-to-br from-brand-500 to-brand-700 p-3 text-white md:flex-col md:justify-center md:gap-1.5 md:text-center">
        <div className="pointer-events-none absolute inset-0 opacity-25 [background-image:radial-gradient(rgba(255,255,255,.55)_1px,transparent_1px)] [background-size:12px_12px]" aria-hidden />
        <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl rounded-b-[1.1rem] bg-white text-2xl text-brand-700 shadow-md shadow-brand-900/30" aria-hidden>
          {sport?.icon ?? <KindIcon size={20} />}
        </span>
        <span className="relative min-w-0 max-md:flex-1">
          <span className="block truncate font-mono text-lg font-black tracking-wider">{badgeShort}</span>
          <span className="block truncate text-[11px] text-white/80">{name || 'Your team name'}</span>
        </span>
        <span className="relative inline-flex max-w-full items-center gap-1 truncate rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold ring-1 ring-white/25"><KindIcon size={10} className="shrink-0" aria-hidden />{scope}</span>
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-3 px-4 pt-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-black leading-tight text-slate-900 dark:text-slate-100">
              {kind === 'organization' ? 'Create a team' : `Create a ${noun.toLowerCase()} squad`}
            </h3>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {kind === 'organization'
                ? `Plays other institutions, so it cannot enter a championship between your own ${pluralise(labels.campus).toLowerCase()}.`
                : `Plays championships between ${pluralise(noun).toLowerCase()}; only its own people can be picked.`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
            <X size={16} aria-hidden />
          </button>
        </div>

        {/* One row on desktop; on phones the name takes a line, then short name + sport share one. */}
        <div className={cn('grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 px-4 pt-3 sm:px-5',
          hasUnit ? 'lg:grid-cols-[minmax(0,1fr)_7.5rem_12rem_12rem]' : 'lg:grid-cols-[minmax(0,1fr)_7.5rem_13rem]')}>
          <label className="col-span-2 block min-w-0 lg:col-span-1">
            <span className={LBL}>Team name</span>
            <Input value={name} autoFocus placeholder="e.g. VJTI Titans" className={FIELD} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
              onChange={(e) => {
                setName(e.target.value);
                // A head start, not an answer: it tracks the name until somebody types their own.
                if (!shortTouched) setShortName(suggestShort(e.target.value));
              }} />
          </label>
          <label className="block" title="Shown on scoreboards and phones">
            <span className={LBL}>Short name <span className="text-rose-500">*</span></span>
            <Input value={shortName} placeholder="VJTI" maxLength={12} className={cn(FIELD, 'font-mono uppercase tracking-wide')}
              onChange={(e) => { setShortTouched(true); setShortName(e.target.value.toUpperCase().slice(0, 12)); }}
              onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
          </label>
          <div className="min-w-0">
            <span className={LBL}>Sport</span>
            {/* Portalled list: a card's clipped overflow can't cut it off. */}
            <PickList className={cn(PILL_PICK, 'w-full')} ariaLabel="Sport" value={sportId} onChange={setSportId}
              placeholder="Select a sport" searchPlaceholder="Search sports..."
              options={sports.map((x) => ({ value: x.id, label: x.name, icon: <span aria-hidden>{x.icon}</span> }))} />
          </div>
          {/* Which one - never which KIND: the tab answered that, and a lone option is preselected. */}
          {hasUnit && (
            <div className="col-span-2 min-w-0 lg:col-span-1">
              <span className={LBL}>Plays for</span>
              <PickList className={cn(PILL_PICK, 'w-full')} ariaLabel={`Which ${noun.toLowerCase()}`} value={playsFor} onChange={setPlaysFor}
                options={[{ value: '', label: `Select a ${noun.toLowerCase()}` }, ...unitOptions]} />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-3 sm:px-5">
          {error
            ? <p className="min-w-0 flex-1 text-xs font-semibold text-rose-600 dark:text-rose-400" role="alert">{error}</p>
            : <p className="min-w-0 flex-1 text-[11px] text-slate-400 max-sm:basis-full">The short name is what scoreboards show.</p>}
          <button type="button" onClick={onClose}
            className="inline-flex h-9 items-center rounded-full px-4 text-[13px] font-bold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50 max-sm:flex-1 max-sm:justify-center dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800">Cancel</button>
          <button type="button" onClick={submit} disabled={!name.trim() || !sportId || create.isPending}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-600 px-4 text-[13px] font-bold text-white shadow-sm shadow-brand-900/20 transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50 max-sm:flex-1 max-sm:justify-center">
            <Plus size={14} strokeWidth={2.75} aria-hidden />{create.isPending ? 'Creating...' : kind === 'organization' ? 'Create team' : 'Create squad'}
          </button>
        </div>
      </div>
    </section>
  );
}

export function TeamsPage() {
  const { ctx } = useAuth();
  const { can } = usePermissions();
  const canManage = can('team.manage'); // POC only; captains are read-only
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { orgId } = useParams();
  const institutionId = orgId ?? ctx?.organization?.id ?? ctx?.user.organization_id ?? '';
  // Archived: its teams can be looked at, not created or entered.
  const { archived: frozen, title: frozenTitle } = useOrgArchived(institutionId);
  // Organization staff see all their organization's teams; a captain with no
  // organization still sees the teams they captain (via /me/teams).
  // The org being viewed - NOT ctx.organization, which is the user's primary org. A POC
  // managing several orgs (IIMB A/B/C) must enter teams against the org in the URL, or the
  // entry modal reads the wrong org's existing teams (and hides every discipline as "taken").
  const { data: viewedOrg } = useApi<any>(institutionId ? `/organizations/${institutionId}` : null);
  const { data: instTeams = [], isLoading: instLoading } = useApi<any[]>(institutionId ? `/teams?organization_id=${institutionId}` : null);
  const { data: myTeams = [], isLoading: myLoading } = useApi<any[]>(institutionId ? null : '/me/teams');
  const teams = institutionId
    ? instTeams
    : myTeams.filter((t) => t.membership_role === 'captain' || t.membership_role === 'vice_captain');
  const isLoading = institutionId ? instLoading : myLoading;

  // Teams the "Enter multiple" wizard just created THIS session, so its card can
  // say "New" - the only way, short of opening it, to tell a roster the wizard
  // made from one it reused. Session-only and client-side: it's a viewing aid for
  // whoever just ran the wizard, not a fact worth persisting about the team.
  const [newTeamIds, setNewTeamIds] = useState<Set<string>>(() => newTeamIdsStorage.read(institutionId));
  const markNewTeams = (ids: string[]) => {
    if (ids.length === 0) return;
    setNewTeamIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      newTeamIdsStorage.save(institutionId, next);
      return next;
    });
  };
  // Enrollments scoped to THIS org (a user may run several) so "Enter" uses the right
  // approved enrollment - otherwise entering a team can pick another org's enrollment.
  // WHICH TAB. Declared here, above everything derived from it.
  //
  // It used to sit two hundred lines lower, and `approved` below reads it inside a
  // `.filter()` callback - which is why the type checker stayed silent: TypeScript
  // assumes a callback might run later, so it does not flag the temporal dead zone.
  // `.filter()` runs immediately, so the page threw "Cannot access 'playsFor'
  // before initialization" on first render.
  //
  // Organisation first: it is the kind that existed before internal championships,
  // and the one an institution that runs none will only ever have.
  // Kept in the URL (?tab=department) so "All teams" on a team's page comes back here.
  const tabParam = searchParams.get('tab');
  const [playsFor, setPlaysForState] = useState<string>(
    tabParam === 'campus' || tabParam === 'department' ? tabParam : 'organization');
  const setPlaysFor = (v: string) => {
    setPlaysForState(v);
    setSearchParams((p) => { const n = new URLSearchParams(p); if (v === 'organization') n.delete('tab'); else n.set('tab', v); return n; }, { replace: true });
  };

  const { data: enrollments = [] } = useApi<any[]>(institutionId ? `/me/enrollments?organization_id=${institutionId}` : '/me/enrollments');
  // Approved entries this organisation holds. Internal championships are excluded:
  // their competitors are CAMPUS squads, built for one campus and entered from that
  // squad's own page. Offering them in an organisation-level bulk create would ask
  // this modal to decide which campus a batch of squads belongs to, which is not a
  // question it should be asking.
  // Championships this tab's squads can actually enter. An organisation squad plays
  // open championships; a campus squad plays campus-level ones; a batch squad plays
  // batch-level ones. Filtering by the tab means the picker never offers a
  // championship the server would then refuse the squad from.
  const approved = enrollments.filter((e) => e.status === 'approved'
    && (e.championships?.entry_level ?? 'organization') === playsFor);

  const { eventId, setEventId } = useFilterBar();
  const [tournamentFilter, setTournamentFilter] = useState('all');
  const [creating, setCreating] = useState(false);
  const [bulkCreating, setBulkCreating] = useState(false);
  const [status, setStatus] = useState('all');

  const activeEvent = approved.find((e) => e.championship_id === eventId);
  const defaultEnrollmentId = activeEvent?.id;
  const drawsEventId = eventId || approved[0]?.championship_id || null;
  const { data: eventDraws = [] } = useApi<any[]>(drawsEventId ? `/championships/${drawsEventId}/draws` : null);
  const { data: eventTournaments = [] } = useApi<any[]>(eventId ? `/tournaments?championship_id=${eventId}` : null);
  const canEnterTeams = approved.length > 0 && (!eventId || eventDraws.length > 0);

  const tournamentOptions = useMemo(() => {
    if (eventId) {
      return eventTournaments.map((t) => ({ id: t.id, name: t.name }));
    }
    const map = new Map<string, string>();
    for (const t of teams) for (const x of teamTournaments(t)) map.set(x.id, x.name);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [eventId, eventTournaments, teams]);


  // `eventId` is shared, app-wide state - with no header dropdown on this tab to
  // show or clear it, a selection left over from another page (say, Events) must
  // not go on silently filtering this tab's teams. Drop it if it isn't one of
  // this tab's own championships; the deep-link effect below can still set a
  // fresh one straight after.
  useEffect(() => {
    if (eventId && !approved.some((e) => e.championship_id === eventId)) setEventId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, playsFor]);

  // Seed the shared championship filter from a deep link (?championship=…), e.g. "Manage teams".
  useEffect(() => {
    const ev = searchParams.get('championship');
    if (ev) setEventId(ev);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Open the create-team panel straight from a deep link (?create=1), e.g. the
  // getting-started checklist's "Create a team" step.
  useEffect(() => {
    if (searchParams.get('create') === '1' && !frozen) setCreating(true);
  }, [searchParams, frozen]);

  // Reset the tournament drill-down when the header championship changes.
  useEffect(() => { setTournamentFilter('all'); }, [eventId]);

  // Register the shared Sport filter; read back the active sport. The championship
  // filter is deliberately not published here - this tab's teams are scoped to the
  // organisation, and a header dropdown for it read as an extra, unwanted control.
  // Sports filter in the page as chips; nothing is published to the header (it drew a
  // native dropdown there). The call still clears anything another page left behind.
  usePageFilters({});
  const [sportIds, setSportIds] = useState<string[]>([]);

  const { labels, units: campusTree } = useOrgUnits(institutionId);
  const statusOptions = useMemo(() => ['all', ...new Set(teams.map((t) => t.status).filter(Boolean))], [teams]);

  // WHO A TEAM PLAYS FOR is a different question from who owns it, and on this
  // screen it is the more useful one. Every team here belongs to the same
  // organisation, so once campuses and departments are in play the owner's name
  // distinguishes nothing - "NIT Cricket" three times over is unreadable.
  //
  // Three kinds are genuinely different things and must not be mixed up:
  //
  //   organisation - represents the whole institution against OTHER institutions
  //   campus       - represents one campus against the institution's other campuses
  //   department   - represents one department, inside a campus or across the org
  //
  // A campus squad can never play in an inter-organisation event and an
  // organisation squad can never play in an internal one, so a list that showed
  // them together with no distinction invited exactly the wrong team to be picked.
  /** Which of the three a team is. The tabs, and the card chip, both read this. */
  const kindOf = (t: any): 'organization' | 'campus' | 'department' =>
    (t?.org_units?.type === 'campus' ? 'campus' : t?.org_units?.type === 'department' ? 'department' : 'organization');

  const kindCounts = useMemo(() => ({
    organization: teams.filter((t) => kindOf(t) === 'organization').length,
    campus: teams.filter((t) => kindOf(t) === 'campus').length,
    department: teams.filter((t) => kindOf(t) === 'department').length,
  }), [teams]);

  // THREE tabs, one per kind of squad. They are not variations of one another:
  //
  //   Organisation - represents the whole institution against OTHER institutions
  //   Campuses     - represents one campus against this institution's other campuses
  //   Batches      - represents one batch against the other batches
  //
  // Each plays in a different kind of championship and draws from different people.
  // The tab is also what makes the create buttons below contextual: standing in the
  // Campuses tab, "Create team" already knows the squad is a campus squad, so it
  // never has to ask whether you meant a campus, a batch or the whole organisation.
  const kindTabs = useMemo(() => ([
    { id: 'organization', label: 'Organisation', n: kindCounts.organization },
    { id: 'campus', label: pluralise(labels.campus), n: kindCounts.campus },
    { id: 'department', label: pluralise(labels.department), n: kindCounts.department },
  ]), [kindCounts, labels]);

  const filtered = useMemo(() => {
    let rows = teams;
    if (eventId) rows = rows.filter((t) => teamChampIds(t).includes(eventId));
    if (tournamentFilter !== 'all') rows = rows.filter((t) => teamTournaments(t).some((x) => x.id === tournamentFilter));
    if (sportIds.length) rows = rows.filter((t) => sportIds.includes(t.sport_id));
    if (status !== 'all') rows = rows.filter((t) => t.status === status);
    rows = rows.filter((t) => kindOf(t) === playsFor);
    return rows;
  }, [teams, eventId, tournamentFilter, sportIds, status, playsFor]);
  const tc = useTableControls(filtered, {
    // Name and sport only - matching on a team's championships too caused
    // unrelated teams to surface via shared words in championship names.
    search: (t) => `${t.name} ${t.sports?.name ?? ''}`,
    sorts: {
      name: (a, b) => String(a.name).localeCompare(String(b.name)),
      championship: (a, b) => teamChampNames(a).localeCompare(teamChampNames(b)),
    },
    initialSort: 'name',
    pageSize: 12,
  });

  usePageTitle(activeEvent ? `${activeEvent.championships?.name ?? 'Championship'} teams` : 'Teams');
  const kindNoun = playsFor === 'organization' ? 'team' : `${(playsFor === 'campus' ? labels.campus : labels.department).toLowerCase()} squad`;
  // Sports present in this tab, with how many squads each has - the chip rail reads it.
  const tabSports = useMemo(() => {
    const m = new Map<string, { id: string; name: string; icon?: string | null; live: number; total: number }>();
    for (const t of teams) {
      if (kindOf(t) !== playsFor || !t.sport_id) continue;
      const cur = m.get(t.sport_id) ?? { id: t.sport_id, name: t.sports?.name ?? 'Sport', icon: t.sports?.icon, live: 0, total: 0 };
      cur.total += 1; m.set(t.sport_id, cur);
    }
    return [...m.values()].sort((x, y) => x.name.localeCompare(y.name));
  }, [teams, playsFor]); // eslint-disable-line react-hooks/exhaustive-deps
  // Chips left over from another tab would filter to nothing.
  useEffect(() => { setSportIds([]); }, [playsFor]);
  const tabStats = useMemo(() => {
    const inTab = teams.filter((t) => kindOf(t) === playsFor);
    const entered = inTab.filter((t) => teamEntries(t).length > 0).length;
    // Distinct people across this kind's squads - one player in two squads counts once.
    const players = new Set(inTab.flatMap((t) => (t.team_members ?? []).map((m: any) => m.user_id ?? m.users?.id))).size;
    return { squads: inTab.length, entered, notEntered: inTab.length - entered, players };
  }, [teams, playsFor]); // eslint-disable-line react-hooks/exhaustive-deps
  const enterTitle = frozenTitle ?? (canEnterTeams ? undefined
    : approved.length === 0 ? 'You have no approved championship entry yet.'
      : 'This championship has no discipline draws yet - set up its sports first.');

  return (
    <div className="space-y-4 pb-12">
      {/* ---- hero: the actions, the squad kind, and how this kind is doing ---- */}
      <section className="relative overflow-hidden rounded-3xl bg-brand-900 text-white shadow-lg shadow-brand-900/20">
        <div className="absolute inset-0" style={ORG_PINSTRIPE} aria-hidden />
        <div className="absolute -left-16 -bottom-28 h-72 w-72 rounded-full bg-brand-500/30 blur-3xl" aria-hidden />
        <Shield className="absolute -right-10 -top-6 h-40 w-40 text-white/[0.05] lg:-right-8 lg:top-1/2 lg:h-60 lg:w-60 lg:-translate-y-1/2" strokeWidth={1} aria-hidden />
        <div className="relative grid gap-4 p-5 sm:gap-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/20 backdrop-blur-sm sm:hidden" aria-hidden><Shield size={20} /></span>
              <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-brand-200 sm:text-[11px]">Squads</div>
            <h1 className="text-2xl font-black tracking-tight sm:mt-1 sm:text-3xl">{activeEvent ? `${activeEvent.championships?.name ?? 'Championship'} teams` : 'Teams'}</h1>
            <p className="mt-0.5 text-[13px] text-brand-100/85 sm:text-sm">{activeEvent ? 'Teams entered for this championship.' : 'Build squads once, then enter them into your championships.'}</p>
              </div>
            </div>

            {/* Without campuses there is only one kind of squad, so no switch is drawn. */}
            {campusTree.length > 0 && (
              <div className="mt-4 grid w-full grid-cols-3 gap-1.5 rounded-2xl bg-white/10 p-1 ring-1 ring-white/15 backdrop-blur-sm sm:inline-grid sm:w-auto sm:auto-cols-max sm:grid-flow-col sm:grid-cols-none" role="tablist" aria-label="Kind of squad">
                {kindTabs.map((k) => {
                  const on = playsFor === k.id;
                  const Icon = k.id === 'organization' ? Trophy : k.id === 'campus' ? Building2 : Layers;
                  return (
                    <button key={k.id} type="button" role="tab" aria-selected={on} onClick={() => setPlaysFor(k.id)} title={k.label}
                      className={cn('relative flex min-w-0 items-center justify-center gap-1 rounded-xl px-1.5 py-2.5 text-[11.5px] font-bold tracking-tight transition sm:tracking-normal sm:gap-2 sm:px-3 sm:py-2 sm:text-[13px]',
                        on ? 'bg-white text-brand-900 shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white')}>
                      {/* Icon and name in a row; on phones the count rides the corner so the name has room. */}
                      <Icon size={15} className="shrink-0" aria-hidden /><span className="min-w-0 truncate">{k.label}</span>
                      <span className={cn('shrink-0 rounded-full px-1.5 text-[11px] font-black tabular-nums max-sm:absolute max-sm:-right-1 max-sm:-top-1.5 max-sm:ring-2 max-sm:ring-brand-900', on ? 'bg-brand-100 text-brand-800' : 'bg-white/15 text-white')}>{k.n}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {campusTree.length > 0 && (
              <p className="mt-2 text-xs text-brand-100/75 max-sm:hidden">
                {playsFor === 'organization'
                  ? 'Represent the whole institution against other institutions, in open championships.'
                  : `Each represents one ${(playsFor === 'campus' ? labels.campus : labels.department).toLowerCase()}, inside this organisation. Only people who belong to it can be picked.`}
              </p>
            )}

            {/* The kind is already chosen above, so the create form never has to ask. */}
            {canManage && (
              <div className="mt-4 flex gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:justify-center">
                <button type="button" disabled={frozen} title={frozenTitle} onClick={() => setCreating(true)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 py-2 text-[13px] font-bold text-brand-800 shadow-lg shadow-black/20 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50">
                  <Plus size={15} strokeWidth={2.75} className="shrink-0" aria-hidden /><span className="sm:hidden">Create {playsFor === 'organization' ? 'team' : 'squad'}</span><span className="max-sm:hidden">Create {kindNoun}</span>
                </button>
                <button type="button" onClick={() => setBulkCreating(true)} disabled={!canEnterTeams || frozen} title={enterTitle}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white/10 px-3.5 py-2 text-[13px] font-semibold text-white ring-1 ring-white/15 backdrop-blur-sm transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50">
                  <Layers size={14} aria-hidden />Enter multiple
                </button>
              </div>
            )}
          </div>

          {/* Live summary of the selected kind. */}
          <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
            <OrgHeroStat icon={Shield} tone="glass" value={isLoading ? null : tabStats.squads} label={tabStats.squads === 1 ? 'Squad' : 'Squads'} />
            <OrgHeroStat icon={CheckCircle2} tone="green" value={isLoading ? null : tabStats.entered} label="Entered" />
            <OrgHeroStat icon={Clock} tone={tabStats.notEntered > 0 ? 'amber' : 'glass'} value={isLoading ? null : tabStats.notEntered} label="Not entered" />
            <OrgHeroStat icon={Users} tone="sky" value={isLoading ? null : tabStats.players} label="Players" />
          </div>
        </div>
      </section>

      {/* Why squads can't be entered yet, said where it's hit. */}
      {approved.length > 0 && !canEnterTeams && (
        <Notice>This championship has no discipline draws yet, so there is nothing to enter a team into. Add its sports and disciplines under <b>Setup → Sports</b> first.</Notice>
      )}
      {/* Scoped to the tab: no internal championship is a different sentence from no open one. */}
      {approved.length === 0 && (
        <Notice>
          {playsFor === 'organization'
            ? 'You need an approved championship registration before entering teams. Apply via "Browse championships".'
            : `No championship is being contested between your ${pluralise(playsFor === 'campus' ? labels.campus : labels.department).toLowerCase()} yet. You can still build squads here - they can be entered once one exists.`}
        </Notice>
      )}
      {approved.length > 0 && eventId && eventDraws.length === 0 && (
        <Notice>No disciplines are configured for this championship yet. The organiser must add discipline draws in Setup before you can enter teams or assign players.</Notice>
      )}

      {creating && institutionId && (
        <InlineCreateTeam institutionId={institutionId} kind={playsFor as 'organization' | 'campus' | 'department'} onClose={() => setCreating(false)} />
      )}

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={cn(ORG_CARD, 'space-y-3 p-4')}>
              <div className="flex items-start gap-3"><Skeleton className="h-11 w-11" rounded="rounded-xl" /><span className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></span></div>
              <Skeleton className="h-8 w-full" rounded="rounded-lg" />
            </div>
          ))}
        </div>
      ) : teams.length === 0 && !eventId ? (
        <section className={ORG_CARD}>
          <EmptyState icon={<Shield size={24} />} title="No teams yet" description="Create a team for your organisation, then enter it into a championship."
            action={canManage ? <Button disabled={frozen} title={frozenTitle} onClick={() => setCreating(true)}>Create team</Button> : undefined} />
        </section>
      ) : (
        <>
          {/* ---- filters ---- */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-64"><SearchInput pill value={tc.query} onChange={tc.setQuery} placeholder="Search teams or sports..." className="w-full" /></div>
              {tournamentOptions.length > 0 && (
                <PickList className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-44 sm:flex-none sm:basis-auto')} ariaLabel="Season" value={tournamentFilter} onChange={setTournamentFilter}
                  options={[{ value: 'all', label: 'All seasons' }, ...tournamentOptions.map((t) => ({ value: t.id, label: t.name }))]} />
              )}
              {statusOptions.length > 2 && (
                <PickList className={cn(PILL_PICK, 'min-w-0 flex-1 basis-[calc(50%-0.25rem)] sm:w-40 sm:flex-none sm:basis-auto')} ariaLabel="Status" value={status} onChange={setStatus}
                  options={statusOptions.map((x) => ({ value: x, label: x === 'all' ? 'All statuses' : titleCase(String(x)) }))} />
              )}
            </div>
            <OrgSportFilter sports={tabSports.map((x) => ({ id: x.id, name: x.name, icon: x.icon, count: x.total }))} value={sportIds} onChange={setSportIds} />
          </div>

          {tc.total === 0 ? (
            <section className={ORG_CARD}>
              <EmptyState
                icon={<Shield size={24} />}
                title={eventId || tournamentFilter !== 'all' ? 'No teams match these filters' : 'No matching teams'}
                description={eventId ? 'Enter a team to participate in this championship, or try a different filter.' : 'Try a different search or filter.'}
                action={canManage && tournamentFilter === 'all' ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button disabled={frozen} title={frozenTitle} onClick={() => setCreating(true)}>Create team</Button>
                    {eventId && canEnterTeams && <Button variant="outline" disabled={frozen} title={frozenTitle} onClick={() => setBulkCreating(true)}>Enter multiple</Button>}
                  </div>
                ) : undefined}
              />
            </section>
          ) : (
            <>
              {/* Grouped by sport: an organisation thinks "our badminton squads", not "squad 7". */}
              <div className="space-y-5">
                {groupBySport(tc.view).map(([key, group]) => (
                  <section key={key} aria-label={group[0].sports?.name ?? 'Sport'}>
                    <div className="mb-2.5 flex items-center gap-2.5">
                      <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-900 text-base" aria-hidden>{group[0].sports?.icon ?? '🏅'}</span>
                      <span className="text-sm font-black text-slate-900 dark:text-slate-100">{group[0].sports?.name ?? 'Sport'}</span>
                      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" aria-hidden />
                      <span className="text-[11px] font-bold tabular-nums text-slate-400">{group.length}</span>
                    </div>
                    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {group.map((t) => (
                        <TeamCard key={t.id} team={t} isNew={newTeamIds.has(t.id)} labels={labels}
                          onOpen={() => navigate(`/organizations/${institutionId}/teams/${t.id}`)} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <PillPagination page={tc.page} pageCount={tc.pageCount} total={tc.total} pageSize={tc.pageSize} onPage={tc.setPage} noun="team" />
            </>
          )}
        </>
      )}

      {bulkCreating && institutionId && (
        <BulkCreateTeamsModal
          approved={approved}
          organization={viewedOrg ?? (ctx?.organization?.id === institutionId ? ctx.organization : { id: institutionId })}
          kind={playsFor as 'organization' | 'campus' | 'department'}
          defaultEnrollmentId={defaultEnrollmentId}
          onClose={() => setBulkCreating(false)}
          markNewTeams={markNewTeams}
        />
      )}
    </div>
  );
}


function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <p>{children}</p>
    </div>
  );
}

/** Sport sections in the list's own order, so sorting still applies within each. */
function groupBySport(rows: any[]): Array<[string, any[]]> {
  const order: string[] = []; const m = new Map<string, any[]>();
  for (const t of rows) {
    const k = t.sport_id ?? 'none';
    if (!m.has(k)) { m.set(k, []); order.push(k); }
    m.get(k)!.push(t);
  }
  return order.sort((x, y) => String(m.get(x)![0].sports?.name ?? '').localeCompare(String(m.get(y)![0].sports?.name ?? ''))).map((k) => [k, m.get(k)!]);
}

const TEAM_STATUS: Record<string, string> = {
  forming: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30',
  active: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-500/30',
  locked: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/30',
};

/** A squad card: sport tile, name, where it plays, a member stack and its entries. */
function TeamCard({ team: t, isNew, labels, onOpen }: { team: any; isNew: boolean; labels: { campus: string; department: string }; onOpen: () => void }) {
  const members: any[] = t.team_members ?? [];
  const entries = teamEntries(t).length;
  const initialsOf = (n?: string | null) => (n ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  return (
    <li>
      <button type="button" onClick={onOpen} className={cn(ORG_CARD, 'group flex h-full w-full flex-col text-left transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md dark:hover:border-brand-500/50')}>
        <div className="flex flex-1 items-start gap-3 p-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-xl dark:bg-brand-500/15" aria-hidden>{t.sports?.icon ?? '🏅'}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-black text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300" title={t.name}>{t.name}</span>
            <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{t.sports?.name ?? 'Sport'}</span>
            {/* Where it plays: stops two identically named squads being mistaken for each other. */}
            {t.org_units && (
              <span className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {t.org_units.type === 'campus' ? <Building2 size={11} className="shrink-0 text-slate-400" aria-hidden /> : <Layers size={11} className="shrink-0 text-slate-400" aria-hidden />}
                <span className="truncate">{t.org_units.name}</span>
                <span className="shrink-0 text-[10px] text-slate-400">· {t.org_units.type === 'campus' ? labels.campus : labels.department}</span>
              </span>
            )}
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1">
            {t.status && <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold ring-1', TEAM_STATUS[t.status] ?? 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700')}>{titleCase(String(t.status))}</span>}
            {isNew && <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">New</span>}
          </span>
        </div>
        <div className="flex items-center gap-3 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/30">
          <span className="flex -space-x-1.5" aria-hidden>
            {members.slice(0, 4).map((m, i) => (
              <span key={m.id ?? i} className="grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-brand-100 to-brand-200 text-[9px] font-black text-brand-800 ring-2 ring-white dark:from-brand-500/40 dark:to-brand-500/20 dark:text-white dark:ring-slate-900">{initialsOf(m.users?.name)}</span>
            ))}
            {members.length > 4 && <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-200 text-[9px] font-black text-slate-600 ring-2 ring-white dark:bg-slate-700 dark:text-slate-200 dark:ring-slate-900">+{members.length - 4}</span>}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400"><b className="tabular-nums text-slate-800 dark:text-slate-100">{members.length}</b> {members.length === 1 ? 'member' : 'members'}</span>
          <span className="ml-auto text-[11px] font-semibold">
            {entries === 0
              ? <span className="text-amber-600 dark:text-amber-400">Not entered yet</span>
              : <span className="text-slate-500 dark:text-slate-400">In <b className="tabular-nums text-slate-800 dark:text-slate-100">{entries}</b> {entries === 1 ? 'championship' : 'championships'}</span>}
          </span>
        </div>
      </button>
    </li>
  );
}

