// One athletics event's official results in a dialog, for lists that show races as rows.
import type { AthleticsDrawView } from '@semp/shared';
import { useApi } from '../../lib/hooks';
import { Modal, Spinner } from '../../components/ui';
import { AthleticsResultsTab } from './AthleticsResultsTab';

/** Signed in: the draw's own view. The public share page passes its token-scoped base. */
export const athleticsResultsPath = (tdId: string, publicBase?: string) =>
  publicBase ? `${publicBase}/athletics/${tdId}` : `/tournament-disciplines/${tdId}/athletics`;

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
