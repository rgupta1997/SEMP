/** The first of `base`, `base-2`, `base-3`… not in `taken` (compared case-insensitively). */
export function firstFree(base: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`.toLowerCase())) return `${base}-${n}`;
}

/** `base` and its next numbered variants, to look up in one query. */
export const freeNameCandidates = (base: string, n = 40) => [base, ...Array.from({ length: n }, (_, i) => `${base}-${i + 2}`)];

export const slugOf = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'event';
