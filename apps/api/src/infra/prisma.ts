import { PrismaClient } from '@prisma/client';

/** A whole number of milliseconds from the environment, or the fallback. */
const msFromEnv = (name: string, fallback: number): number => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : fallback;
};

/**
 * Transaction budgets, raisable for a slow link (a laptop far from the database).
 * Deployed defaults stay short: Lambda ends a request at 15 s, so a longer budget there
 * turns an honest "not saved" into a bare gateway error. Only raise them locally.
 */
export const TX_TIMEOUT_MS = msFromEnv('PRISMA_TX_TIMEOUT_MS', 5_000);
export const LOCK_TX_TIMEOUT_MS = msFromEnv('LOCK_TX_TIMEOUT_MS', 12_000);

// Single PrismaClient, created here and shared with every persistence adapter
// via the composition root. The domain/application layers never import this.
export const prisma = new PrismaClient({
  // Applies to transactions that don't set their own budget.
  // Unraised, maxWait stays Prisma's own 2 s default.
  transactionOptions: { timeout: TX_TIMEOUT_MS, maxWait: TX_TIMEOUT_MS > 5_000 ? Math.min(TX_TIMEOUT_MS, 10_000) : 2_000 },
});

export type Prisma = typeof prisma;

// What a function needs to read and write: the models, but none of the connection
// controls. A `prisma.$transaction(async (tx) => …)` callback receives a client that
// has the models and NOT `$transaction`/`$connect`/`$on`, so anything that must be
// able to run inside a transaction takes `Db` rather than `Prisma`.
//
// This matters more than it looks: a helper typed as `Prisma` cannot accept a tx
// client, so the tempting fix is to pass the global client instead - which compiles,
// runs, and quietly performs its writes OUTSIDE the transaction. That produces code
// that looks atomic and isn't, which is the worst kind of bug because it passes review.
export type Db = Omit<Prisma, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;
