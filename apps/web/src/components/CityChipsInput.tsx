import { useState } from 'react';
import { MapPin, X } from 'lucide-react';
import { HOST_CITIES_MAX, normaliseCities } from '@semp/shared';

// 'lg' is the roomy look of the create-event questions; 'md' is the usual form field.
const BOX = {
  md: 'min-h-[38px] rounded border border-slate-200 bg-white px-2 py-1.5 shadow-sm focus-within:ring-[3px] focus-within:ring-brand-500/20',
  lg: 'group min-h-14 rounded-xl border border-slate-200 bg-slate-50 py-2 pl-4 pr-3 focus-within:bg-white focus-within:ring-4 focus-within:ring-brand-500/15 dark:focus-within:bg-slate-900',
};

/**
 * Host cities as chips. Enter or a comma adds what is typed; × or Backspace on an
 * empty box removes. Text still in the box is added on blur, so a city typed and
 * then followed straight by "Save" is not lost.
 */
export function CityChipsInput({ value, onChange, placeholder = 'Mumbai', size = 'md' }: {
  value: string[];
  onChange: (cities: string[]) => void;
  placeholder?: string;
  size?: keyof typeof BOX;
}) {
  const [draft, setDraft] = useState('');
  const full = value.length >= HOST_CITIES_MAX;

  const commit = () => {
    if (!draft.trim()) return;
    onChange(normaliseCities([...value, ...draft.split(',')]).slice(0, HOST_CITIES_MAX));
    setDraft('');
  };

  return (
    <div className={`flex flex-wrap items-center gap-1.5 transition focus-within:border-brand-500 dark:border-slate-700 dark:bg-slate-800 ${BOX[size]}`}>
      {size === 'lg' && <MapPin size={18} className="mr-1 shrink-0 text-slate-400 transition group-focus-within:text-brand-600" aria-hidden />}
      {value.map((city) => (
        <span key={city} className={`flex items-center gap-1 rounded-full bg-brand-50 pr-1 font-medium ${size === 'lg' ? 'py-1 pl-3 text-[15px]' : 'py-0.5 pl-2.5 text-sm'} text-brand-700 dark:bg-brand-500/15 dark:text-brand-300`}>
          {city}
          {/* A span, not a <button>: inside a <label> (Field) a click anywhere on the label
              activates its first button - which would silently remove the first city. */}
          <span role="button" tabIndex={0} aria-label={`Remove ${city}`}
            onClick={(e) => { e.preventDefault(); onChange(value.filter((c) => c !== city)); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(value.filter((c) => c !== city)); }
            }}
            className="grid h-5 w-5 cursor-pointer place-items-center rounded-full hover:bg-brand-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:hover:bg-brand-500/25">
            <X size={12} />
          </span>
        </span>
      ))}
      {!full && (
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
            else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={commit}
          placeholder={value.length ? 'Add another city' : placeholder}
          aria-label="Add a host city"
          className={`min-w-[8rem] flex-1 border-0 bg-transparent px-1 py-0.5 text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500 ${size === 'lg' ? 'text-base font-semibold placeholder:font-normal' : 'text-sm'}`}
        />
      )}
    </div>
  );
}
