import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { ChevronRight, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { PillButton } from '../../../features/schedule/ScheduleParts';
import { GROUND_TYPE } from '@semp/shared';
import { useApi, useApiMutation } from '../../../lib/hooks';
import { Badge, cn, confirmDialog, EmptyState, Input, Modal, PILL_PICK, Spinner, toast, Toggle } from '../../../components/ui';
import { PickList } from '../../../components/PickList';
import { titleCase } from '../../../lib/format';
import { MODAL_BTN_DELETE, MODAL_BTN_GHOST, MODAL_BTN_ICON, MODAL_BTN_PRIMARY, MODAL_FIELD, MODAL_HINT, MODAL_LABEL, MODAL_TEXTAREA } from '../../../features/organization/ModalParts';
import { CityPicker, cityValueOf, type CityValue } from '../../../components/CityPicker';

// Venues for a championship - name + address + city - and the grounds / courts
// inside each. A fixture stores only its ground (the venue is the grouping the
// Schedule picker narrows by), so a venue needs at least one ground before its
// fixtures can be placed on it. Each tab shows saved venues as read-only cards
// with their grounds; click a card to manage grounds or view/edit/delete the
// venue, or "+ Add venue" to create another.

// Every ground in the championship in one list - the same key the Schedule page
// reads, so a ground added here shows up in its fixture picker without a reload.
const groundsPath = (eventId: string) => `/championships/${eventId}/grounds`;
// What a ground write invalidates: the championship list above, the generic
// /venue-grounds lists, and the fixtures (they carry the ground's name).
const groundKeys = (eventId: string) => [groundsPath(eventId), '/venue-grounds', `/championships/${eventId}/fixtures`];

const BULK_MAX = 100; // the /venue-grounds/bulk cap

// One ground per line: "Name, type" - type optional (defaults to field), and an
// unrecognised type falls back to field rather than rejecting the line.
function parseGroundLines(text: string) {
  const types = new Set<string>(GROUND_TYPE);
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const parts = line.split(/[,\t;]/).map((p) => p.trim()).filter(Boolean);
    const rawType = parts[1]?.toLowerCase();
    return { name: parts[0], ground_type: rawType && types.has(rawType) ? rawType : 'field' };
  }).filter((g) => g.name);
}

const typeOptions = GROUND_TYPE.map((t) => ({ value: t as string, label: titleCase(t) }));

// One ground: name + type, an on/off switch (off = hidden from the fixture picker
// but kept, along with any fixtures already on it), inline rename and delete.
function GroundRow({ eventId, ground }: { eventId: string; ground: any }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(ground.name);
  const [type, setType] = useState(ground.ground_type ?? 'field');
  // Optimistic, so the switch moves on tap rather than after the refetch.
  const [active, setActive] = useState(ground.is_active !== false);
  useEffect(() => { setActive(ground.is_active !== false); }, [ground.is_active]);

  const keys = groundKeys(eventId);
  const update = useApiMutation((body: any) => api('PATCH', `/venue-grounds/${ground.id}`, body), keys);
  const remove = useApiMutation(() => api('DELETE', `/venue-grounds/${ground.id}`), keys);

  const save = () => {
    if (!name.trim()) return;
    update.mutate({ name: name.trim(), ground_type: type }, {
      onSuccess: () => setEditing(false),
      onError: (e: any) => toast.error('Could not save ground', e.message),
    });
  };

  const toggle = (v: boolean) => {
    setActive(v);
    update.mutate({ is_active: v }, {
      onError: (e: any) => { setActive(!v); toast.error('Could not update ground', e.message); },
    });
  };

  if (editing) {
    return (
      <li className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center">
        <Input className={cn(MODAL_FIELD, 'sm:min-w-0 sm:flex-1')} value={name} onChange={(e) => setName(e.target.value)} aria-label="Ground name" autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 sm:w-32 sm:flex-none"><PickList value={type} onChange={setType} ariaLabel="Ground type" className={PILL_PICK} options={typeOptions} /></div>
          <button type="button" className={MODAL_BTN_GHOST} onClick={() => { setName(ground.name); setType(ground.ground_type ?? 'field'); setEditing(false); }}>Cancel</button>
          <button type="button" className={MODAL_BTN_PRIMARY} disabled={!name.trim() || update.isPending} onClick={save}>{update.isPending ? 'Saving…' : 'Save'}</button>
        </div>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 py-2">
      <div className="min-w-0 flex-1">
        <div className={`truncate text-sm font-medium ${active ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400 line-through dark:text-slate-500'}`}>{ground.name}</div>
        <div className="text-xs capitalize text-slate-400 dark:text-slate-500">{ground.ground_type ?? 'ground'}{active ? '' : ' · switched off'}</div>
      </div>
      <span title={active ? 'In use - switch off to hide it from the fixture picker' : 'Switched off - switch on to schedule fixtures here'}>
        <Toggle label={`${ground.name} in use`} checked={active} onChange={toggle} />
      </span>
      <button type="button" className={MODAL_BTN_ICON} onClick={() => setEditing(true)} aria-label={`Edit ${ground.name}`} title="Rename / change type">
        <Pencil size={14} />
      </button>
      <button type="button" className={MODAL_BTN_DELETE} disabled={remove.isPending} aria-label={`Delete ${ground.name}`} title="Delete ground"
        onClick={async () => {
          if (!(await confirmDialog({ title: 'Delete ground', confirmLabel: 'Delete', message: `Delete “${ground.name}”? This cannot be undone.` }))) return;
          remove.mutate(undefined, {
            // fixtures.venue_ground_id has no cascade, so a 400 here is a ground
            // that fixtures are still scheduled on - say that, not "depends on
            // something that no longer exists".
            onError: (e: any) => toast.error(`Could not delete ${ground.name}`, e.status === 400
              ? 'Fixtures are scheduled on it. Move them to another ground first, or switch this one off instead.'
              : e.message),
          });
        }}>
        <Trash2 size={14} />
      </button>
    </li>
  );
}

// The grounds list inside a venue, plus add - one at a time (Enter to add the next),
// or a pasted list of "Name, type" lines in one go.
function GroundsSection({ eventId, venueId, grounds }: { eventId: string; venueId: string; grounds: any[] }) {
  const [many, setMany] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState('field');
  const [paste, setPaste] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Input isn't a forwardRef, so focus is put back through the row around it.
  const addRowRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => parseGroundLines(paste), [paste]);
  // New grounds go after the existing ones. Sent explicitly: the create schema
  // defaults display_order to 0, so the bulk route's own index fallback never runs.
  const nextOrder = grounds.reduce((m, g) => Math.max(m, (g.display_order ?? 0) + 1), 0);

  const keys = groundKeys(eventId);
  const addOne = useApiMutation((body: any) => api('POST', '/venue-grounds', body), keys, () => {
    setName('');
    addRowRef.current?.querySelector('input')?.focus(); // ready for the next one
  });
  const addMany = useApiMutation((body: any) => api('POST', '/venue-grounds/bulk', body), keys, () => {
    setPaste('');
    setMany(false);
  });
  const pending = addOne.isPending || addMany.isPending;

  const submitOne = () => {
    setError(null);
    if (!name.trim() || pending) return;
    addOne.mutate({ venue_id: venueId, name: name.trim(), ground_type: type, display_order: nextOrder }, { onError: (e: any) => setError(e.message) });
  };

  const submitMany = () => {
    setError(null);
    if (parsed.length === 0) { setError('Add at least one ground'); return; }
    if (parsed.length > BULK_MAX) { setError(`Up to ${BULK_MAX} grounds at a time`); return; }
    addMany.mutate({
      grounds: parsed.map((g, i) => ({ venue_id: venueId, name: g.name, ground_type: g.ground_type, display_order: nextOrder + i })),
    }, { onError: (e: any) => setError(e.message) });
  };

  return (
    <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Grounds / courts{grounds.length > 0 ? ` (${grounds.length})` : ''}</h4>
      <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">Fixtures are scheduled on a ground. Switch one off to hide it from the fixture picker without deleting it.</p>

      {grounds.length === 0 ? (
        <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">No grounds yet - add at least one so fixtures can be placed at this venue.</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
          {grounds.map((g) => <GroundRow key={g.id} eventId={eventId} ground={g} />)}
        </ul>
      )}

      {many ? (
        <div className="mt-3">
          <label className="mb-3 block">
            <span className={MODAL_LABEL}>Paste a list</span>
            <textarea rows={6} className={MODAL_TEXTAREA} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Football Ground 1\nFootball Ground 2\nCourt A, court'} autoFocus />
            <span className={cn(MODAL_HINT, 'block')}>One ground per line - Name, type. Type is optional (field if left out): court, field, pool, track, ring, table.</span>
          </label>
          {parsed.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {parsed.slice(0, 12).map((g, i) => <Badge key={i} tone="slate">{g.name} · {g.ground_type}</Badge>)}
              {parsed.length > 12 && <Badge tone="slate">+{parsed.length - 12} more</Badge>}
            </div>
          )}
          {error && <p className="mb-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={MODAL_BTN_GHOST} onClick={() => { setMany(false); setError(null); }}>Cancel</button>
            <button type="button" className={MODAL_BTN_PRIMARY} disabled={parsed.length === 0 || pending} onClick={submitMany}>
              {addMany.isPending ? 'Adding…' : `Add ${parsed.length || ''} ground${parsed.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          {/* Name on its own line on a phone, type + Add under it; one row from sm up. */}
          <div ref={addRowRef} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input className={cn(MODAL_FIELD, 'sm:min-w-0 sm:flex-1')} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Football Ground 1" aria-label="New ground name"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitOne(); } }} />
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 sm:w-32 sm:flex-none"><PickList value={type} onChange={setType} ariaLabel="New ground type" className={PILL_PICK} options={typeOptions} /></div>
              <button type="button" className={MODAL_BTN_PRIMARY} disabled={!name.trim() || pending} onClick={submitOne}><Plus size={14} aria-hidden />{addOne.isPending ? 'Adding…' : 'Add'}</button>
            </div>
          </div>
          {error && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <button type="button" className="mt-2 text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={() => { setMany(true); setError(null); }}>
            Paste several at once
          </button>
        </div>
      )}
    </div>
  );
}

function VenueModal({ eventId, path, venue, onClose }: { eventId: string; path: string; venue: any | null; onClose: () => void }) {
  // The venue that was opened, or null for a new one - which becomes the created
  // venue once saved, so its grounds can be added straight away.
  const [current, setCurrent] = useState<any | null>(venue);
  const isNew = !current;
  const [editing, setEditing] = useState(isNew);
  const [name, setName] = useState(venue?.name ?? '');
  const [address, setAddress] = useState(venue?.address ?? '');
  const [city, setCity] = useState<CityValue | null>(cityValueOf(venue?.city, venue?.city_id));
  const [error, setError] = useState<string | null>(null);
  const { data: allGrounds = [] } = useApi<any[]>(groundsPath(eventId));
  const grounds = current ? allGrounds.filter((g) => g.venue_id === current.id) : [];

  // A venue change re-derives the championship's host cities, so its header and the
  // event lists refresh too - not just this tab.
  const keys = [path, `/championships/${eventId}`, '/championships', '/championships/mine'];
  const create = useApiMutation((body: any) => api('POST', '/venues', body), keys, (created: any) => { setCurrent(created); setEditing(false); });
  const update = useApiMutation((body: any) => api('PATCH', `/venues/${current?.id}`, body), keys, () => onClose());
  const remove = useApiMutation(() => api('DELETE', `/venues/${current?.id}`), keys, () => onClose());
  const pending = create.isPending || update.isPending;

  const save = () => {
    setError(null);
    if (!name.trim()) { setError('Venue name is required'); return; }
    // A picked city sends its id (the server names it); an old typed one is left as it is; cleared sends none.
    const cityPart = city?.id ? { city: city.name, city_id: city.id } : !city && current?.city ? { city: '', city_id: null } : {};
    const body = { name: name.trim(), address: address.trim() || undefined, ...cityPart };
    const opts = { onError: (e: any) => setError(e.message) };
    if (current) update.mutate(body, opts);
    else create.mutate({ championship_id: eventId, ...body }, opts);
  };

  const deleteVenue = async () => {
    setError(null);
    // venue_grounds has no cascade, so a venue with grounds can't be deleted -
    // say so up front rather than surface a foreign-key error.
    if (grounds.length > 0) { setError(`Delete its ${grounds.length} ground${grounds.length === 1 ? '' : 's'} first.`); return; }
    if (!(await confirmDialog({ title: 'Delete venue', confirmLabel: 'Delete', message: `Delete “${current.name}”? This cannot be undone.` }))) return;
    remove.mutate(undefined, {
      onError: (e: any) => setError(e.status === 400 ? 'A discipline still uses this venue - move it to another venue first.' : e.message),
    });
  };

  // View mode can run long with a venue's grounds listed, so its actions are
  // pinned in the modal footer rather than scrolling away below them.
  return (
    <Modal
      title={isNew ? 'New venue' : editing ? 'Edit venue' : current.name}
      onClose={onClose}
      banner={isNew ? (
        <span className="text-lg font-bold text-white">New venue</span>
      ) : editing ? (
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-300">Edit venue</div>
          <div className="mt-1 truncate text-lg font-bold text-white">{current.name}</div>
        </div>
      ) : (
        <span className="truncate text-lg font-bold text-white">{current.name}</span>
      )}
      footer={!editing && current ? (
        <>
          {error && <p className="mb-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex items-center gap-2">
            <button type="button" className={cn(MODAL_BTN_DELETE, 'mr-auto')} onClick={deleteVenue} disabled={remove.isPending}
              aria-label="Delete venue" title={remove.isPending ? 'Deleting…' : 'Delete venue'}>
              <Trash2 size={15} aria-hidden />
            </button>
            <button type="button" className={MODAL_BTN_GHOST} onClick={onClose}>Close</button>
            <button type="button" className={MODAL_BTN_PRIMARY} onClick={() => setEditing(true)}><Pencil size={14} aria-hidden />Edit</button>
          </div>
        </>
      ) : undefined}
    >
      {editing ? (
        <>
          <div className="mb-4 space-y-3">
            <label className="block"><span className={MODAL_LABEL}>Venue name</span><Input className={MODAL_FIELD} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main Sports Complex" /></label>
            <label className="block"><span className={MODAL_LABEL}>Address</span><Input className={MODAL_FIELD} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" /></label>
            <div><span className={MODAL_LABEL}>City</span><CityPicker value={city} onChange={setCity} placeholder="Search for a city (optional)" qa="venue-city" /></div>
          </div>
          {isNew && <p className="mb-4 text-xs text-slate-400 dark:text-slate-500">Saving takes you straight to adding its grounds / courts.</p>}
          {error && <p className="mb-2 text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={MODAL_BTN_GHOST} onClick={isNew ? onClose : () => setEditing(false)}>Cancel</button>
            <button type="button" className={MODAL_BTN_PRIMARY} disabled={!name.trim() || pending} onClick={save}>{pending ? 'Saving…' : isNew ? 'Add venue' : 'Save changes'}</button>
          </div>
        </>
      ) : (
        <>
          <dl className="space-y-2 text-sm">
            <div><dt className={MODAL_LABEL}>Address</dt><dd className="text-slate-700 dark:text-slate-200">{current.address || '-'}</dd></div>
            <div><dt className={MODAL_LABEL}>City</dt><dd className="text-slate-700 dark:text-slate-200">{current.city || '-'}</dd></div>
          </dl>
          <GroundsSection eventId={eventId} venueId={current.id} grounds={grounds} />
        </>
      )}
    </Modal>
  );
}

export function VenuesTab({ eventId }: { eventId: string }) {
  const path = `/venues?championship_id=${eventId}`;
  const { data: venues = [], isLoading } = useApi<any[]>(path);
  const { data: grounds = [] } = useApi<any[]>(groundsPath(eventId));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<any | null>(null);

  if (isLoading) return <div className="grid h-24 place-items-center"><Spinner /></div>;

  return (
    <div>
      {/* Same toolbar as the other setup steps: counts left, add right. */}
      <div className="mb-4 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-400">{`${venues.length} venue${venues.length === 1 ? '' : 's'}`} · {`${grounds.length} ground${grounds.length === 1 ? '' : 's'}`}</span>
        <PillButton icon={Plus} tone="primary" onClick={() => setOpen(true)}>Add venue</PillButton>
      </div>

      {venues.length === 0 ? (
        <EmptyState icon={<MapPin size={24} />} title="No venues" description="Add the venue(s) where this championship is played, then the grounds or courts inside each."
          action={<PillButton icon={Plus} tone="primary" onClick={() => setOpen(true)}>Add venue</PillButton>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {venues.map((v) => {
            const vg = grounds.filter((g) => g.venue_id === v.id);
            return (
              <button key={v.id} type="button" onClick={() => setActive(v)} title="Manage grounds, or edit / remove the venue"
                className="group flex w-full items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-300 hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-500/50">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300"><MapPin size={20} aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-black text-slate-900 group-hover:text-brand-700 dark:text-slate-100 dark:group-hover:text-brand-300">{v.name}</span>
                  {(v.address || v.city) && <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{[v.address, v.city].filter(Boolean).join(', ')}</span>}
                  {vg.length === 0 ? (
                    <span className="mt-2 block text-xs font-semibold text-amber-600 dark:text-amber-400">No grounds yet - tap to add them</span>
                  ) : (
                    <span className="mt-2 flex flex-wrap gap-1.5">
                      {vg.slice(0, 8).map((g) => (
                        <Badge key={g.id} tone={g.is_active === false ? 'slate' : 'brand'} className={g.is_active === false ? 'line-through opacity-60' : ''}>{g.name}</Badge>
                      ))}
                      {vg.length > 8 && <Badge tone="slate">+{vg.length - 8} more</Badge>}
                    </span>
                  )}
                </span>
                <ChevronRight size={16} className="mt-3 shrink-0 text-slate-300 group-hover:text-brand-500 dark:text-slate-600" aria-hidden />
              </button>
            );
          })}
        </div>
      )}

      {open && <VenueModal eventId={eventId} path={path} venue={null} onClose={() => setOpen(false)} />}
      {active && <VenueModal eventId={eventId} path={path} venue={active} onClose={() => setActive(null)} />}
    </div>
  );
}
