import { describe, expect, it, vi } from 'vitest';
import { GROWTH_FILL_KEYS } from '@semp/shared';
import { countGrowthMonth, isConnectionDrop } from './growth-fill.service.js';

const row = Object.fromEntries(GROWTH_FILL_KEYS.map((k) => [k, 1]));
const drop = Object.assign(new Error('Server has closed the connection.'), { code: 'P1017' });

describe('Fill from EOS: dropped connections', () => {
  it('spots the connection-drop codes only', () => {
    expect(isConnectionDrop(drop)).toBe(true);
    expect(isConnectionDrop({ errorCode: 'P1001' })).toBe(true);
    expect(isConnectionDrop({ code: 'P2002' })).toBe(false);
    expect(isConnectionDrop(new Error('boom'))).toBe(false);
    // Unreachable server: no code, only the error type.
    const unreachable = Object.assign(new Error("Can't reach database server"), { name: 'PrismaClientInitializationError', errorCode: undefined });
    expect(isConnectionDrop(unreachable)).toBe(true);
  });

  it('tries once more after a dropped connection', async () => {
    const $queryRaw = vi.fn().mockRejectedValueOnce(drop).mockResolvedValueOnce([row]);
    const counts = await countGrowthMonth({ $queryRaw } as never, '2026-11');
    expect($queryRaw).toHaveBeenCalledTimes(2);
    expect(counts.mau).toBe(1);
  });

  it('gives up after the second drop', async () => {
    const $queryRaw = vi.fn().mockRejectedValue(drop);
    await expect(countGrowthMonth({ $queryRaw } as never, '2026-11')).rejects.toBe(drop);
    expect($queryRaw).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors', async () => {
    const bad = Object.assign(new Error('syntax'), { code: 'P2010' });
    const $queryRaw = vi.fn().mockRejectedValue(bad);
    await expect(countGrowthMonth({ $queryRaw } as never, '2026-11')).rejects.toBe(bad);
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });
});
