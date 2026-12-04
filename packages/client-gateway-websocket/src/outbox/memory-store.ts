import type { ClientGatewayOutboxEntry, ClientGatewayOutboxHead, ClientGatewayOutboxStore } from "./types.ts";

/**
 * An outbox store that lives as long as the process holding it. The head is
 * copied on write and on read, so neither the writer nor a reader can change
 * what is kept behind the outbox's back. Entries themselves are shared: a
 * queued message is never changed in place.
 */
export function clientGatewayMemoryOutboxStore(): ClientGatewayOutboxStore {
  let head: ClientGatewayOutboxHead = {};
  const entries = new Map<number, ClientGatewayOutboxEntry>();
  return {
    async head() {
      return copy(head);
    },
    async entry(sequence) {
      return entries.get(sequence);
    },
    async entries() {
      return [...entries].sort(([left], [right]) => left - right).map(([sequence, entry]) => ({ sequence, entry }));
    },
    async write(next, added) {
      head = copy(next);
      if (added) entries.set(added.sequence, added.entry);
    },
    async remove(sequences) {
      for (const sequence of sequences) entries.delete(sequence);
    }
  };
}

function copy(head: ClientGatewayOutboxHead): ClientGatewayOutboxHead {
  return { ...head, ...(head.held ? { held: { ...head.held } } : {}), ...(head.lost ? { lost: { ...head.lost, byReason: { ...head.lost.byReason } } } : {}) };
}
