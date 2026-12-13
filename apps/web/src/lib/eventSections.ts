import { isHideableSection } from '@semp/shared';
import { api } from './api';
import { useAuth } from './auth';
import { useApi, useApiMutation } from './hooks';

// Event sections a super admin has hidden for now. Shares the event's own fetch
// (same query key as EventLayout), so it costs no extra request.
export function useEventSections(eventId: string | null | undefined) {
  const { ctx } = useAuth();
  const path = eventId ? `/championships/${eventId}` : null;
  const { data } = useApi<{ hidden_sections?: string[] }>(path, !!eventId);
  const hidden = new Set(data?.hidden_sections ?? []);
  const isSuper = !!ctx?.user.is_super_admin;
  const save = useApiMutation(
    (b: { section: string; hidden: boolean }) => api('PATCH', `/championships/${eventId}/hidden-sections`, b),
    [path],
  );
  return {
    hidden,
    /** Only a super admin can hide or show, and only they still see a hidden section. */
    canToggle: isSuper && !!eventId,
    /** Whether this person may see a section: everyone but the super admin loses hidden ones. */
    // Until the event loads, a hideable section stays out of the menu so a hidden one never flashes in.
    visible: (key: string) => isSuper || !isHideableSection(key) || (!!data && !hidden.has(key)),
    toggle: (key: string) => { if (isHideableSection(key)) save.mutate({ section: key, hidden: !hidden.has(key) }); },
    pending: save.isPending,
  };
}
