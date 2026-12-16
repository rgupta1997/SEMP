import { describe, it, expect, vi } from 'vitest';

vi.mock('./manage-access.js', () => ({ managedChampionshipIds: vi.fn(async () => ['mine-1', 'mine-2']) }));
const { checkEventAddress } = await import('./address-check.js');

// Web addresses are unique across all events; names are not. The create flow asks
// this live, so a taken address is fixed on question 1 instead of failing at save.
function fakeDb(slugs: string[], sameName: any[] = []) {
  const calls: any[] = [];
  const db = {
    championships: {
      findMany: vi.fn(async (args: any) => {
        calls.push(args);
        if (args.where.slug) return slugs.filter((s) => args.where.slug.in.includes(s)).map((slug) => ({ slug }));
        return sameName;
      }),
    },
  };
  return { db: db as any, calls };
}

describe('checkEventAddress', () => {
  it('says a free address is free and suggests it as is', async () => {
    const { db } = fakeDb([]);
    expect(await checkEventAddress(db, { slug: 'inter-iim-2026', userId: 'u1' }))
      .toEqual({ slug: 'inter-iim-2026', available: true, suggestion: 'inter-iim-2026', same_name: [] });
  });

  it('offers the next free numbered address when taken', async () => {
    const { db } = fakeDb(['inter-iim-2026', 'inter-iim-2026-2']);
    const r = await checkEventAddress(db, { slug: 'inter-iim-2026', userId: 'u1' });
    expect(r.available).toBe(false);
    expect(r.suggestion).toBe('inter-iim-2026-3');
  });

  it('normalises what was typed before checking', async () => {
    const { db } = fakeDb([]);
    expect((await checkEventAddress(db, { slug: 'Inter IIM 2026!', userId: 'u1' })).slug).toBe('inter-iim-2026');
  });

  it("doesn't count the draft being edited as taking its own address", async () => {
    const { db, calls } = fakeDb([]);
    await checkEventAddress(db, { slug: 'cup', userId: 'u1', excludeId: 'draft-1' });
    expect(calls[0].where.id).toEqual({ not: 'draft-1' });
  });

  it("lists the user's own same-name events, and only theirs", async () => {
    const own = [{ id: 'mine-1', name: 'Inter IIM 2026', status: 'completed', start_date: null }];
    const { db, calls } = fakeDb([], own);
    const r = await checkEventAddress(db, { slug: 'x', name: ' inter iim 2026 ', userId: 'u1' });
    expect(r.same_name).toEqual(own);
    expect(calls[1].where).toEqual({ id: { in: ['mine-1', 'mine-2'] }, name: { equals: 'inter iim 2026', mode: 'insensitive' } });
  });

  it('skips the same-name lookup when no name is given', async () => {
    const { db, calls } = fakeDb([]);
    await checkEventAddress(db, { slug: 'x', userId: 'u1' });
    expect(calls).toHaveLength(1);
  });
});
