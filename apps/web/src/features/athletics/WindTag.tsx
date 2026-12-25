// A wind reading beside a mark: grey when legal, amber with "w" when wind-assisted (over +2.0).
import { Wind } from 'lucide-react';
import { formatWind, isWindAssisted } from '@semp/shared';
import { cn } from '../../components/ui';

export function WindTag({ tenths, className }: { tenths: number | null; className?: string }) {
  if (tenths == null) return null;
  const assisted = isWindAssisted(tenths);
  return (
    <span title={assisted ? 'Wind-assisted: over +2.0 m/s, so it cannot count for records' : 'Wind for this mark (m/s)'}
      aria-label={`Wind ${formatWind(tenths)} metres per second${assisted ? ', wind-assisted' : ''}`}
      className={cn('inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold', assisted ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400', className)}>
      {/* A small wind mark says what the number is; the letter "w" keeps its athletics meaning, wind-assisted. */}
      <Wind size={10} aria-hidden className="shrink-0" />{formatWind(tenths)}{assisted ? ' w' : ''}
    </span>
  );
}
