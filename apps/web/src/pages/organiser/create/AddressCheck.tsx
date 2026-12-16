import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react';
import { useApi } from '../../../lib/hooks';
import { useDebounced } from '../../../lib/useDebounced';
import { eventStatusLook } from '../../../lib/eventStatus';

// Wait this long after the last keystroke before asking the server.
const CHECK_AFTER_MS = 400;

export interface AddressCheck {
  slug: string; available: boolean; suggestion: string;
  same_name: Array<{ id: string; name: string; status: string; start_date: string | null }>;
}

/** Live answer for "is this web address free?" for the slug being typed. */
export function useAddressCheck(slug: string, name: string, eventId: string | null) {
  const qs = slug ? `slug=${encodeURIComponent(slug)}&name=${encodeURIComponent(name.trim())}${eventId ? `&exclude=${eventId}` : ''}` : '';
  const settled = useDebounced(qs, CHECK_AFTER_MS);
  const { data } = useApi<AddressCheck>(settled ? `/championships/address-check?${settled}` : null);
  // Only trust an answer about the address as it is right now.
  const fresh = !!data && settled === qs && data.slug === slug ? data : null;
  return { check: fresh, checking: !!qs && !fresh };
}

/** The line under the name box: free, taken (with a free one to use), or still checking. */
export function AddressLine({ slug, check, checking, onChange, onUse, hideAddress }: {
  slug: string; check: AddressCheck | null; checking: boolean; onChange: () => void; onUse: (slug: string) => void;
  /** The address is being edited in a box above: show only its status. */
  hideAddress?: boolean;
}) {
  const address = <b className="font-semibold text-slate-700 dark:text-slate-200">sportagon.app/{slug || 'your-event'}</b>;
  const change = hideAddress ? null : <button type="button" onClick={onChange} className="font-semibold text-brand-700 hover:underline dark:text-brand-300">Change</button>;
  return (
    <div className="mt-2 space-y-1.5 text-[13px] text-slate-500 dark:text-slate-400" data-qa="address-line" aria-live="polite">
      {!slug ? <div>Its web page: {address}</div>
        : checking ? <div className="flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" aria-hidden />Checking {address}</div>
        : check?.available ? (
          <div className="flex flex-wrap items-center gap-1.5" data-qa="address-free"><CheckCircle2 size={14} className="text-emerald-600" aria-hidden />{address} is free{change && <> · {change}</>}</div>
        ) : check ? (
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" data-qa="address-taken">
            <div className="flex items-start gap-1.5"><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span><b>sportagon.app/{slug}</b> is taken by another event.</span></div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-5">
              <button type="button" onClick={() => onUse(check.suggestion)} data-qa="address-use"
                className="rounded-lg bg-white px-2.5 py-1 font-semibold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50 dark:bg-slate-900 dark:text-brand-300 dark:ring-brand-500/30">
                Use sportagon.app/{check.suggestion}</button>
              {change && <span>or {change}</span>}
            </div>
          </div>
        ) : <div>Its web page: {address} {change}</div>}
      {/* Same name is allowed; this is only a heads-up in case it is a duplicate by mistake. */}
      {check?.same_name.length ? (
        <div className="flex items-start gap-1.5" data-qa="same-name">
          <Info size={14} className="mt-0.5 shrink-0 text-sky-600" aria-hidden />
          <span>You already have {check.same_name.length === 1 ? 'an event' : `${check.same_name.length} events`} called "{check.same_name[0].name}"
            {check.same_name.length === 1 ? ` (${eventStatusLook(check.same_name[0].status).label.toLowerCase()})` : ''}. That's fine if this is a new one.</span>
        </div>
      ) : null}
    </div>
  );
}
