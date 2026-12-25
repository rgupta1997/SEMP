import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { trackUserActivity } from './activity.js';

// A fake prisma that records each upsert's (userId, wrote) from the tagged-template values.
function setup(fail = false) {
  const calls: Array<{ userId: string; wrote: boolean }> = [];
  const prisma = {
    $executeRaw: vi.fn(async (_s: TemplateStringsArray, userId: string, _day: string, wrote: boolean) => {
      calls.push({ userId, wrote });
      if (fail) throw new Error('db down');
      return 1;
    }),
  };
  const mw = trackUserActivity(prisma as never);
  const hit = async (method: string, path: string, status = 200, userId: string | null = 'u1') => {
    const res = Object.assign(new EventEmitter(), { statusCode: status });
    mw({ user: userId ? { id: userId } : undefined, method, path } as never, res as never, () => {});
    res.emit('finish');
    await new Promise((r) => setImmediate(r));
  };
  return { calls, hit };
}

describe('trackUserActivity', () => {
  it('writes once for viewing, once more on the first change, then nothing', async () => {
    const { calls, hit } = setup();
    await hit('GET', '/me/identity');
    await hit('GET', '/championships');
    await hit('PATCH', '/me/identity');
    await hit('POST', '/teams');
    await hit('GET', '/me/identity');
    expect(calls).toEqual([{ userId: 'u1', wrote: false }, { userId: 'u1', wrote: true }]);
  });

  it('ignores anonymous and failed requests, and notification reads are not a change', async () => {
    const { calls, hit } = setup();
    await hit('GET', '/x', 200, null);
    await hit('PATCH', '/me/identity', 422);
    await hit('POST', '/notifications/read-all');
    expect(calls).toEqual([{ userId: 'u1', wrote: false }]);
  });

  it('a failed write is retried on the next request and never throws', async () => {
    const { calls, hit } = setup(true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await hit('GET', '/a');
    await hit('GET', '/b');
    expect(calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
