import type { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";

/**
 * What `SQLiteCommerceHoldings` is built from.
 *
 * - `rootDir`: where its database lives (`global.sqlite` under it); it may be
 *   the commerce ledger's own root, whose table it shares under its own keys;
 * - `listHeld`: the targets the allocating engine records as held by the
 *   account now (for dedicated environments, the environment store's records
 *   not being deleted). It is read inside the claim's write transaction, so
 *   it must read another database file than `rootDir`'s, never this one;
 * - `connections`: a pool to use instead of the holdings' own (its owner closes it).
 */
export type CommerceHoldingsOptions = {
  rootDir: string;
  listHeld(accountId: string): Promise<readonly string[]>;
  now?: () => number;
  connections?: SQLiteConnectionPool;
};

/** A claim not settled yet: a target admitted whose allocation has not been recorded or refused. */
export type CommerceHoldingClaim = {
  accountId: string;
  targetId: string;
  claimedAtMs: number;
};
