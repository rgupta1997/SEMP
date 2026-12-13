import { titleCase } from './format';

/** How each championship lifecycle status reads: a solid pill in its own colour. */
export const EVENT_STATUS_LOOK: Record<string, { label: string; dot: string; solid: string }> = {
  draft: { label: 'Draft', dot: 'bg-amber-900/60', solid: 'bg-amber-400 text-amber-950 shadow-amber-900/20' },
  registration_open: { label: 'Registration open', dot: 'bg-sky-900/60', solid: 'bg-sky-300 text-sky-950 shadow-sky-900/20' },
  ongoing: { label: 'Live', dot: 'bg-white', solid: 'bg-rose-500 text-white shadow-rose-900/30' },
  completed: { label: 'Completed', dot: 'bg-emerald-950/60', solid: 'bg-emerald-400 text-emerald-950 shadow-emerald-900/20' },
};

export const eventStatusLook = (status: string) =>
  EVENT_STATUS_LOOK[status] ?? { label: status, dot: 'bg-slate-500', solid: 'bg-white text-slate-800' };

// What a status change does, said before it happens. Forward moves reuse the go-live copy.
export const FORWARD_COPY: Record<string, string> = {
  registration_open: 'The event becomes visible and organisations can start applying to enter. Check the setup is ready first.',
  ongoing: 'Registration closes and the championship goes live: scoring opens and schedules and results become public.',
  completed: 'The championship ends and the final standings are saved. You can reopen it from Settings if something needs correcting.',
};
const ROLLBACK_COPY: Record<string, string> = {
  draft: 'The event goes back to draft. Organisations can no longer apply and matches cannot be scored, including saving results for matches that have finished but are not locked yet.',
  registration_open: 'Registration opens again so organisations can apply. Matches cannot be scored until you start the championship again, including saving results for matches that have finished but are not locked yet.',
  ongoing: 'The event reopens. Matches can be scored and corrected again, and the standings update with each result.',
};

/** The confirm shown before an organiser moves the event to `to`. */
export function statusChangeCopy(from: string, to: string, rollback: boolean): { title: string; message: string; confirmLabel: string } {
  const label = titleCase(to); // the same words the Lifecycle track shows
  const message = rollback
    ? `${ROLLBACK_COPY[to] ?? ''} Results already recorded stay as they are, and nobody is notified about this change.`
    : FORWARD_COPY[to] ?? '';
  return { title: `Move to ${label}?`, message: message.trim(), confirmLabel: `Move to ${label}` };
}
