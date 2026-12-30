// One athletics event's official results in a dialog, for lists that show races as rows.
import type { AthleticsDrawView } from '@semp/shared';
import { useApi } from '../../lib/hooks';
import { Modal, Spinner } from '../../components/ui';
import { AthleticsRaceResults, AthleticsResultsTab } from './AthleticsResultsTab';

/** Signed in: the draw's own view. The public share page passes its token-scoped base. */
export const athleticsResultsPath = (tdId: string, publicBase?: string) =>
  publicBase ? `${publicBase}/athletics/${tdId}` : `/tournament-disciplines/${tdId}/athletics`;

/** One race's results, loaded when shown: the public schedule expands it under the race row. */
export function AthleticsInlineResults({ path, fixtureId }: { path: string; fixtureId: string }) {
  const { data, isLoading, error } = useApi<AthleticsDrawView>(path);
  if (isLoading) return <div className="flex justify-center py-4"><Spinner /></div>;
  if (error || !data?.event) return <p className="text-sm text-slate-500">{(error as Error)?.message ?? 'No results for this race yet.'}</p>;
  return <AthleticsRaceResults view={data} fixtureId={fixtureId} />;
}

export function AthleticsResultsModal({ title, path, onClose }: { title: string; path: string; onClose: () => void }) {
  const { data, isLoading, error } = useApi<AthleticsDrawView>(path);
  return (
    <Modal title={title} onClose={onClose} size="3xl">
      {isLoading ? <div className="flex justify-center py-6"><Spinner /></div>
        : error || !data?.event ? <p className="text-sm text-slate-500">{(error as Error)?.message ?? 'No results for this event yet.'}</p>
          : <AthleticsResultsTab view={data} event={data.event} />}
    </Modal>
  );
}
