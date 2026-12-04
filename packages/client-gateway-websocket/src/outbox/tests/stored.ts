import type { ClientGatewayOutboxEntry, ClientGatewayOutboxLoss, ClientGatewayOutboxStore } from "../index.ts";

// Test-only views of an outbox store: what it holds as one value, and a way to put a queue into it.

/** The store's lineage, the entries its head still holds in queue order, and its loss record. */
export async function stored(store: ClientGatewayOutboxStore): Promise<{ lineage?: string; entries: ClientGatewayOutboxEntry[]; lost?: ClientGatewayOutboxLoss }> {
  const head = await store.head();
  const first = head.held?.first ?? Number.NEGATIVE_INFINITY;
  const entries = (await store.entries()).filter(({ sequence }) => sequence >= first).map(({ entry }) => entry);
  return { ...(head.lineage !== undefined ? { lineage: head.lineage } : {}), entries, ...(head.lost ? { lost: head.lost } : {}) };
}

/** Stores `entries` under rising numbers with a head that carries no count, as a store written by something else reads. */
export async function seed(store: ClientGatewayOutboxStore, state: { lineage?: string; entries?: ClientGatewayOutboxEntry[]; lost?: ClientGatewayOutboxLoss }): Promise<void> {
  const head = { ...(state.lineage !== undefined ? { lineage: state.lineage } : {}), ...(state.lost ? { lost: state.lost } : {}) };
  await store.write(head);
  for (const [sequence, entry] of (state.entries ?? []).entries()) await store.write(head, { sequence, entry });
}
