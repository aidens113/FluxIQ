// The key-value storage a client keeps its session-long ledgers in: in a
// browser, its session storage, which survives the background worker that
// wrote it and is forgotten when the browser closes; anywhere else, whatever
// keeps values for the life of the client. The ledgers that use it
// (`../reconcile/`, `../host-lease/`) and the offline queue's store keep one
// key per entry under their own prefix, so two entries are never read and
// rewritten together.

/**
 * A key-value area: every item or the items under named keys, set some items,
 * remove one key or several. `get` with keys answers only what is stored under
 * them, so reading one entry costs that entry, never the whole area; a caller
 * takes what it asked for by key and ignores anything else in the answer.
 * Nothing says how long the area lasts: a ledger reaches back exactly as far as
 * what the area holds, so an area that was emptied, or is new, never vouches
 * for the past.
 */
export type ClientGatewayStorageArea = {
  get(keys: null | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
};
