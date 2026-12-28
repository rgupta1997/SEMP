import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { Checkbox, Modal, MODAL_BTN_DANGER, MODAL_BTN_GHOST, MODAL_TEXTAREA } from './ui';

/**
 * Unlocking is a correction, and a correction has to say what it is correcting.
 *
 * A plain confirm would not do: the server refuses a reason under five characters
 * because the audit trail is the only reason unlocking is allowed at all, and a
 * dialog that cannot collect one would just relay a rejection the user could not act
 * on.
 */
export function UnlockModal({ label, busy, onClose, onConfirm, placeholder, fixtureId }: {
  label: string;
  placeholder?: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string, revokeCertificates: boolean) => void;
  /** Checks for certificates issued from this result, to warn before reopening. */
  fixtureId?: string;
}) {
  const [reason, setReason] = useState('');
  const [revoke, setRevoke] = useState(true);
  const { data: certs } = useApi<{ count: number; can_revoke: boolean }>(fixtureId ? `/fixtures/${fixtureId}/issued-certificates` : null);
  const issued = certs?.count ?? 0;
  const tooShort = reason.trim().length < 5;
  const plural = issued === 1 ? 'certificate was' : 'certificates were';
  return (
    <Modal
      title="Unlock this result?"
      onClose={onClose}
      banner={<span className="text-lg font-bold text-white">Unlock this result?</span>}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={MODAL_BTN_GHOST} onClick={onClose}>Cancel</button>
          <button type="button" className={MODAL_BTN_DANGER} disabled={busy || tooShort} onClick={() => onConfirm(reason.trim(), issued > 0 && !!certs?.can_revoke && revoke)}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </div>
      )}
    >
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
        {label} is official. Unlocking takes it back to submitted, recomputes the standings, and
        withdraws the medals and records it produced. Your reason is recorded against the result.
      </p>
      {issued > 0 && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 dark:border-amber-500/30 dark:bg-amber-500/10">
          <p className="flex items-start gap-2 text-sm text-amber-900 dark:text-amber-100">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span><span className="font-bold">{issued} {plural} issued from this result.</span> They stay valid unless revoked.</span>
          </p>
          {certs?.can_revoke ? (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-100">
              <Checkbox checked={revoke} onChange={setRevoke} aria-label={`Revoke the ${issued} certificate${issued === 1 ? '' : 's'}`} />
              Revoke {issued === 1 ? 'it' : `all ${issued}`}, with this reason
            </label>
          ) : (
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Only the institution's certificate issuers can revoke them, from Certificates.</p>
          )}
        </div>
      )}
      <textarea
        autoFocus
        rows={3}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-label="Reason"
        className={MODAL_TEXTAREA}
        placeholder={placeholder ?? 'e.g. Away score was entered against the wrong side'}
      />
      {tooShort && <p className="mt-2 text-xs text-slate-400">Give at least a few words - this goes on the record.</p>}
    </Modal>
  );
}
