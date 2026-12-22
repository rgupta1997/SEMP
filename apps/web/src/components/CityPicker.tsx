import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import {
  GEO_CREDIT, GEO_CREDIT_SHORT, GEO_CREDIT_URL, GEO_SEARCH_DEBOUNCE_MS, GEO_SEARCH_MAX_CHARS, GEO_SEARCH_MIN_CHARS, geoCityLabel, type GeoCityOption,
} from '@semp/shared';
import { api } from '../lib/api';
import { cn } from './ui';

// City fields search our city list (geo_cities); nothing typed is ever saved as a city.

/** A chosen city. `id` is missing for a city typed before the picker existed. */
export type CityValue = { name: string; id?: number | null } & Partial<Omit<GeoCityOption, 'id' | 'name'>>;

/** "Bengaluru, Karnataka", or just the name for an old typed city. */
export const cityValueLabel = (c: CityValue) => (c.country_code && c.country ? geoCityLabel({ ...c, state: c.state ?? null, country_code: c.country_code, country: c.country }) : c.name);

/** A CityValue from a row's stored city text and id. */
export const cityValueOf = (name?: string | null, id?: number | null): CityValue | null => (name ? { name, id: id ?? null } : null);

const SIZE = {
  md: 'min-h-10 rounded-lg px-3 text-sm',
  lg: 'min-h-14 rounded-xl px-4 text-base',
};

/** Search as you type: debounced, and an older answer never replaces a newer one. */
function useCitySearch(q: string) {
  const [results, setResults] = useState<GeoCityOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    const text = q.trim();
    const mine = ++seq.current;
    if (text.length < GEO_SEARCH_MIN_CHARS) { setResults([]); setLoading(false); setFailed(false); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api<GeoCityOption[]>('GET', `/geo/cities?q=${encodeURIComponent(text)}`)
        .then((r) => { if (mine === seq.current) { setResults(r); setFailed(false); } })
        .catch(() => { if (mine === seq.current) { setResults([]); setFailed(true); } })
        .finally(() => { if (mine === seq.current) setLoading(false); });
    }, GEO_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);
  return { results, loading, failed };
}

/** State and country for saved cities that only carry a name and id; display only, the value is untouched. */
function useCityDetails(values: CityValue[]): (c: CityValue) => CityValue {
  const [found, setFound] = useState<Map<number, GeoCityOption>>(new Map());
  const missing = values.filter((v) => v.id && !v.country_code && !found.has(v.id)).map((v) => v.id!).join(',');
  useEffect(() => {
    if (!missing) return;
    api<GeoCityOption[]>('GET', `/geo/cities?ids=${missing}`)
      .then((r) => setFound((m) => new Map([...m, ...r.map((c) => [c.id, c] as const)])))
      .catch(() => { /* the name alone still shows */ });
  }, [missing]);
  return (c) => (c.id && !c.country_code && found.has(c.id) ? { ...c, ...found.get(c.id)! } : c);
}

/** The results card, portalled so cards and transforms cannot clip it. */
function CityResults({ anchor, listId, q, results, loading, failed, active, setActive, onPick, exclude }: {
  anchor: HTMLElement | null; listId: string; q: string; results: GeoCityOption[]; loading: boolean; failed: boolean;
  active: number; setActive: (i: number) => void; onPick: (c: GeoCityOption) => void; exclude?: Set<number>;
}) {
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const place = useCallback(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 260 && above > below;
    const width = Math.max(r.width, 260);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    setPos(up ? { left, width, bottom: window.innerHeight - r.top + 6, maxH: Math.min(360, above) }
      : { left, width, top: r.bottom + 6, maxH: Math.min(360, below) });
  }, [anchor]);
  useLayoutEffect(() => {
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [place]);
  if (!pos) return null;

  const short = q.trim().length < GEO_SEARCH_MIN_CHARS;
  let note: ReactNode = null;
  if (short) note = `Type ${GEO_SEARCH_MIN_CHARS} or more letters of the city`;
  else if (failed) note = 'Could not search just now. Try again.';
  else if (!loading && !results.length) note = 'No city matches that. Check the spelling, or try its other name.';

  return createPortal(
    <div data-city-results className="animate-dropdown fixed z-popover flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
      style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}>
      <ul id={listId} role="listbox" aria-label="Cities" className="min-h-0 flex-1 overflow-y-auto p-1" data-qa="city-results">
        {note && <li className="px-3 py-5 text-center text-xs text-slate-400">{note}</li>}
        {!short && !failed && results.map((c, i) => {
          const taken = exclude?.has(c.id);
          return (
            <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} aria-disabled={taken || undefined}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => !taken && onPick(c)}
              data-qa="city-option"
              className={cn('flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-sm', taken ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                i === active && 'bg-slate-100 dark:bg-slate-800')}>
              <MapPin size={15} className="mt-0.5 shrink-0 text-slate-400" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-800 dark:text-slate-100">{c.name}</span>
                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                  {[c.state, c.country].filter(Boolean).join(', ')}
                  {c.matched && <> · also known as <span className="font-medium text-slate-600 dark:text-slate-300">{c.matched}</span></>}
                </span>
              </span>
              {taken && <span className="shrink-0 text-xs text-slate-400">Added</span>}
            </li>
          );
        })}
      </ul>
      {/* One line at any width: the licence credit stays, the full wording is its tooltip. */}
      <div className="flex items-center justify-between gap-2 whitespace-nowrap border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-400 dark:border-slate-800" data-qa="city-footer">
        <span>{loading && !short && <span className="inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" aria-hidden />Searching</span>}</span>
        <a href={GEO_CREDIT_URL} target="_blank" rel="noreferrer" title={GEO_CREDIT} onMouseDown={(e) => e.preventDefault()}
          className="hover:text-slate-600 hover:underline dark:hover:text-slate-300">{GEO_CREDIT_SHORT}</a>
      </div>
    </div>,
    document.body,
  );
}

/** Keyboard and outside-click handling shared by both pickers. */
function useCombo(results: GeoCityOption[], onPick: (c: GeoCityOption) => void, onClose: () => void, boxRef: React.RefObject<HTMLElement | null>) {
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [results]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const n = e.target as Element;
      if (!boxRef.current?.contains(n) && !n.closest?.('[data-city-results]')) onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [boxRef, onClose]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (results[active]) onPick(results[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'Tab') onClose();
  };
  return { active, setActive, onKey };
}

/**
 * One city. Shows the chosen city; clicking it opens a search. Leaving without picking
 * keeps the old choice, so the field never holds typed text.
 */
export function CityPicker({ value, onChange, placeholder = 'Search for a city', size = 'md', clearable = true, className, ariaLabel = 'City', qa = 'city-picker', disabled }: {
  value: CityValue | null; onChange: (c: CityValue | null) => void; placeholder?: string; size?: keyof typeof SIZE;
  clearable?: boolean; className?: string; ariaLabel?: string; qa?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { results, loading, failed } = useCitySearch(open ? q : '');
  const close = useCallback(() => { setOpen(false); setQ(''); }, []);
  const pick = (c: GeoCityOption) => { onChange(c); close(); };
  const { active, setActive, onKey } = useCombo(results, pick, close, box);
  const full = useCityDetails(value ? [value] : []);
  const shown = value && full(value);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  const legacy = value && !value.id;
  return (
    <div ref={box} className={cn('relative', className)} data-qa={qa}>
      <div className={cn('flex w-full items-center gap-2 border bg-white shadow-sm transition dark:bg-slate-800', SIZE[size],
        open ? 'border-brand-500 ring-[3px] ring-brand-500/20' : 'border-slate-200 hover:border-brand-300 dark:border-slate-700 dark:hover:border-brand-500/50',
        disabled && 'pointer-events-none opacity-60')}>
        {open ? <Search size={size === 'lg' ? 18 : 15} className="shrink-0 text-brand-600" aria-hidden />
          : <MapPin size={size === 'lg' ? 18 : 15} className={cn('shrink-0', value ? 'text-brand-600' : 'text-slate-400')} aria-hidden />}
        {open ? (
          <input ref={input} value={q} maxLength={GEO_SEARCH_MAX_CHARS} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
            role="combobox" aria-expanded aria-controls={listId} aria-autocomplete="list" aria-label={ariaLabel}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            placeholder={value ? `Change from ${value.name}` : placeholder} data-qa={`${qa}-input`}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100" />
        ) : (
          <button type="button" onClick={() => setOpen(true)} disabled={disabled} aria-label={shown ? `${ariaLabel}: ${cityValueLabel(shown)}. Change` : ariaLabel}
            data-qa={`${qa}-open`} className="min-w-0 flex-1 truncate py-1.5 text-left outline-none">
            {shown ? <span className="font-medium text-slate-800 dark:text-slate-100">{cityValueLabel(shown)}</span>
              : <span className="text-slate-400">{placeholder}</span>}
          </button>
        )}
        {!open && value && clearable && (
          <button type="button" onClick={() => onChange(null)} aria-label={`Clear ${ariaLabel.toLowerCase()}`}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700">
            <X size={14} aria-hidden />
          </button>
        )}
      </div>
      {legacy && !open && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">Typed before city search existed. Pick it from the list to confirm it.</p>}
      {open && q.trim() && <CityResults anchor={box.current} listId={listId} q={q} results={results} loading={loading} failed={failed}
        active={active} setActive={setActive} onPick={pick} />}
    </div>
  );
}

/** Several cities as chips (an event's host cities). */
export function CityMultiPicker({ value, onChange, max, placeholder = 'Search for a city', size = 'md', qa = 'city-multi' }: {
  value: CityValue[]; onChange: (c: CityValue[]) => void; max: number; placeholder?: string; size?: keyof typeof SIZE; qa?: string;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const full = value.length >= max;
  const { results, loading, failed } = useCitySearch(open ? q : '');
  const close = useCallback(() => { setOpen(false); setQ(''); }, []);
  const taken = new Set(value.map((v) => v.id).filter((id): id is number => !!id));
  const pick = (c: GeoCityOption) => {
    if (!taken.has(c.id)) onChange([...value, c].slice(0, max));
    setQ('');
    if (value.length + 1 >= max) close(); else input.current?.focus();
  };
  const { active, setActive, onKey } = useCombo(results, pick, close, box);
  const withDetails = useCityDetails(value);

  return (
    <div ref={box} data-qa={qa}>
      <div onClick={() => { if (!full) { setOpen(true); input.current?.focus(); } }}
        className={cn('flex w-full flex-wrap items-center gap-1.5 border bg-white py-1.5 shadow-sm transition dark:bg-slate-800', SIZE[size],
          open ? 'border-brand-500 ring-[3px] ring-brand-500/20' : 'border-slate-200 hover:border-brand-300 dark:border-slate-700')}>
        <MapPin size={size === 'lg' ? 18 : 15} className="mr-0.5 shrink-0 text-slate-400" aria-hidden />
        {value.map(withDetails).map((c, i) => (
          <span key={c.id ?? `t-${c.name}`} data-qa={`${qa}-chip`}
            className={cn('flex items-center gap-1 rounded-full pr-1 font-medium', size === 'lg' ? 'py-1 pl-3 text-[15px]' : 'py-0.5 pl-2.5 text-sm',
              c.id ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300')}
            title={c.id ? cityValueLabel(c) : 'Typed before city search existed. Remove it and pick it from the list.'}>
            <span>{c.name}{c.state && <span className="font-normal opacity-70">, {c.state}</span>}</span>
            {/* A span, not a <button>: inside a <label> a click anywhere would press the first button. */}
            <span role="button" tabIndex={0} aria-label={`Remove ${c.name}`}
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(value.filter((_, j) => j !== i)); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(value.filter((_, j) => j !== i)); } }}
              className="grid h-5 w-5 cursor-pointer place-items-center rounded-full hover:bg-black/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:hover:bg-white/10">
              <X size={12} aria-hidden />
            </span>
          </span>
        ))}
        {!full && (
          <input ref={input} value={q} maxLength={GEO_SEARCH_MAX_CHARS}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
            onKeyDown={(e) => { if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1)); else onKey(e); }}
            role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-label="Add a host city"
            aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
            placeholder={value.length ? 'Add another city' : placeholder} data-qa={`${qa}-input`}
            className={cn('min-w-[9rem] flex-1 bg-transparent px-1 py-0.5 text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100',
              size === 'lg' && 'font-semibold placeholder:font-normal')} />
        )}
      </div>
      {/* Only once something is typed: an empty card would cover what sits below (the popular cities). */}
      {open && !full && q.trim() && <CityResults anchor={box.current} listId={listId} q={q} results={results} loading={loading} failed={failed}
        active={active} setActive={setActive} onPick={pick} exclude={taken} />}
    </div>
  );
}
