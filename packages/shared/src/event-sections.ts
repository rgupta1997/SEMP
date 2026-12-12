// Event sections a super admin may hide for a while (and bring back in one click).
// Hidden ones leave everyone else's nav, and their URLs show a "hidden" notice.

export const HIDEABLE_EVENT_SECTIONS = ['standings', 'stats', 'communications', 'awards', 'certificates'] as const;
export type HideableEventSection = (typeof HIDEABLE_EVENT_SECTIONS)[number];

export const isHideableSection = (key: string): key is HideableEventSection =>
  (HIDEABLE_EVENT_SECTIONS as readonly string[]).includes(key);

/** Keep only known keys, once each, in the canonical order. */
export const cleanHiddenSections = (keys: readonly unknown[] | null | undefined): HideableEventSection[] =>
  HIDEABLE_EVENT_SECTIONS.filter((k) => (keys ?? []).includes(k));
