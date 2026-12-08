import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { setVenueContext } from "../middleware/venue-context.js";

export type VenueTransactionClient = Pick<PrismaClient, "$transaction">;

export interface VenueTransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWait?: number;
  timeout?: number;
}

/**
 * Opens an interactive transaction that is venue-scoped (ADR-026 §4) before
 * `work` sees it: `setVenueContext` is the first statement, so a caller cannot
 * forget it or put a query ahead of it. A `null`/`undefined` venue id keeps
 * `setVenueContext`'s default-deny behaviour. `options` reach `$transaction`
 * unchanged.
 *
 * `client` is explicit so a store's injected client is never swapped for the
 * `prisma` singleton.
 */
export function inVenueTransaction<T>(
  client: VenueTransactionClient,
  venueId: string | null | undefined,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: VenueTransactionOptions
): Promise<T> {
  // Keep this callback inline: `transaction-venue-context.test.ts` reads it to
  // prove the context is set first.
  return client.$transaction(async (tx) => {
    await setVenueContext(tx, venueId);
    return work(tx);
  }, options);
}
