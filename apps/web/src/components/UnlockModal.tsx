import { useState } from 'react';
import { Modal, MODAL_BTN_DANGER, MODAL_BTN_GHOST, MODAL_TEXTAREA } from './ui';

/**
 * Unlocking is a correction, and a correction has to say what it is correcting.
 *
 * A plain confirm would not do: the server refuses a reason under five characters
 * because the audit trail is the only reason unlocking is allowed at all, and a
 * dialog that cannot collect one would just relay a rejection the user could not act
 * on.
 */
export function UnlockModal({ label, busy, onClose, onConfirm, placeholder }: {
  label: string;
  placeholder?: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const tooShort = reason.trim().length < 5;
  return (
    <Modal
      title="Unlock this result?"
      onClose={onClose}
      banner={<span className="text-lg font-bold text-white">Unlock this result?</span>}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className={MODAL_BTN_GHOST} onClick={onClose}>Cancel</button>
          <button type="button" className={MODAL_BTN_DANGER} disabled={busy || tooShort} onClick={() => onConfirm(reason.trim())}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </div>
      )}
    >
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
        {label} is official. Unlocking takes it back to submitted, recomputes the standings, and
        supersedes the records and certificates it produced. Your reason is recorded against the result.
      </p>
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
