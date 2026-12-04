import type { ClientGatewayActionResult, ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import { clientGatewayOutboxDeliverable } from "./deliverable.ts";
import { clientGatewayOutboxEntryBytes } from "./entry-bytes.ts";
import { clientGatewayOutboxLossMarker, clientGatewayOutboxLossMerge, type ClientGatewayOutboxLoss, type ClientGatewayOutboxLossReason } from "./loss/index.ts";
import type {
  ClientGatewayOutboxBinding,
  ClientGatewayOutboxEntry,
  ClientGatewayOutboxHead,
  ClientGatewayOutboxHeld,
  ClientGatewayOutboxNumbered,
  ClientGatewayOutboxStore
} from "./types.ts";

/** The bytes an outbox may take unless told otherwise; past it the oldest entries are dropped and counted in the loss record. */
const DEFAULT_BYTE_BUDGET = 16 * 1024 * 1024;

/** What an outbox is given beside its store. */
export type ClientGatewayOutboxOptions = {
  /** The most entries kept; past it the oldest are dropped. Absent means no count: the byte budget bounds the queue. */
  limit?: number;
  /**
   * The most bytes the entries may take together, as `measure` counts them
   * (default 16 MiB). A host whose store has a quota passes what it can
   * spare for the queue, leaving room for the head and one entry on its way in.
   */
  byteBudget?: number;
  /** An entry's size in bytes (default `clientGatewayOutboxEntryBytes`), taken once when it is queued. */
  measure?: (entry: ClientGatewayOutboxEntry) => number;
};

/** A head whose count is known. */
type CountedHead = ClientGatewayOutboxHead & { held: ClientGatewayOutboxHeld };

/**
 * The client's offline queue: messages that could not be sent while the socket
 * was down, each bound to the trust lineage, project and recording it was
 * queued under, delivered after `server.session_ready` only where that binding
 * still holds (see `clientGatewayOutboxDeliverable`).
 *
 * Each entry is stored on its own under a rising number, beside a small head
 * that counts what is held (`ClientGatewayOutboxStore`). Queueing a message
 * reads the head and writes the head and that one entry, whatever the queue
 * already holds, so a message costs the same after a long time offline as
 * after a short one. Only a flush, a removal by event id and a lookup by
 * command id read every entry.
 *
 * The queue is bounded by a byte budget, and by a count only when the host asks for one. Whatever it has to drop,
 * oldest first, and whatever a refused store write costs, is counted in an
 * explicit loss record (`lost()`), never dropped silently, and the next flush
 * reports it to the gateway before the surviving entries.
 *
 * A change that lets entries go writes the head first and removes them after,
 * so the head is the record: an entry still stored under a number below the
 * head's `first` was already delivered or counted lost, and the next flush
 * removes it without sending it. A flush also counts what is stored again, so
 * a head that a stopped process left behind the entries is put right there.
 *
 * Every operation runs one after another on a single chain, so an enqueue that
 * arrives during a flush waits for it and is never overwritten by the flush's
 * final write. For the same reason the `send` passed to `flush` must not call
 * back into this outbox (an enqueue from inside it would wait on the flush that
 * is waiting on it).
 */
export class ClientGatewayOutbox {
  private readonly store: ClientGatewayOutboxStore;
  private readonly limit: number | undefined;
  private readonly byteBudget: number;
  private readonly measure: (entry: ClientGatewayOutboxEntry) => number;
  private chain: Promise<unknown> = Promise.resolve();
  // A loss no write has stored yet, because the store refused every write
  // since it happened; merged into the next write that succeeds.
  private held: ClientGatewayOutboxLoss | undefined;

  constructor(store: ClientGatewayOutboxStore, options: ClientGatewayOutboxOptions = {}) {
    const limit = options.limit;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) throw new Error("The outbox limit must be a positive whole number of entries.");
    const byteBudget = options.byteBudget ?? DEFAULT_BYTE_BUDGET;
    if (Number.isNaN(byteBudget) || byteBudget <= 0) throw new Error("The outbox byte budget must be a positive number of bytes.");
    this.store = store;
    this.limit = limit;
    this.byteBudget = byteBudget;
    this.measure = options.measure ?? clientGatewayOutboxEntryBytes;
  }

  /**
   * Queues `message` under `binding` and answers the queue size. It writes the
   * head and this one entry. Where the new entry would pass the count limit or
   * the byte budget, the oldest entries go first, each counted in the loss
   * record by reason (`count_limit` before `byte_budget`); an entry alone over
   * the byte budget is never stored and is counted `byte_budget`.
   *
   * It never throws for a refused write: it lets the oldest half of what is
   * queued go, counting them `write_failed`, and tries again, down to no
   * entries. When the store refuses even the head, it keeps what it had, the
   * new entry is counted lost, the loss is held until a write succeeds, and the
   * answer is the size the store still holds. The order of what is kept never
   * changes.
   */
  enqueue(message: ClientGatewayClientMessage, binding: ClientGatewayOutboxBinding): Promise<number> {
    return this.run(async () => {
      const head = await this.counted();
      const size = this.measure({ binding, message });
      const queued: ClientGatewayOutboxEntry = { binding, message, bytes: size };
      // The loss this operation writes: what is stored, and what no write has stored yet.
      let lost = clientGatewayOutboxLossMerge(head.lost, this.held);
      if (size > this.byteBudget) {
        await this.record(head.lineage, head.held, lost, lossOf("byte_budget", 1));
        return head.held.count;
      }
      // The oldest make room for the new entry: past the count, then past the bytes.
      let held = head.held;
      const dropped: number[] = [];
      const dropOldest = async (reason: ClientGatewayOutboxLossReason): Promise<boolean> => {
        const oldest = await this.oldest(held);
        if (!oldest) {
          // The head counted more than is stored: nothing is left to drop.
          held = { first: held.next, next: held.next, count: 0, bytes: 0 };
          return false;
        }
        dropped.push(oldest.sequence);
        held = { first: oldest.sequence + 1, next: held.next, count: held.count - 1, bytes: held.count > 1 ? Math.max(0, held.bytes - oldest.bytes) : 0 };
        lost = clientGatewayOutboxLossMerge(lost, lossOf(reason, 1));
        return true;
      };
      while (this.limit !== undefined && held.count + 1 > this.limit) {
        if (!await dropOldest("count_limit")) break;
      }
      while (held.count > 0 && held.bytes + size > this.byteBudget) {
        if (!await dropOldest("byte_budget")) break;
      }
      if (dropped.length > 0 && !await this.release(head.lineage, held, lost, dropped)) {
        this.held = clientGatewayOutboxLossMerge(this.held, lossOf("write_failed", 1));
        return head.held.count;
      }
      for (;;) {
        const added = { sequence: held.next, entry: queued };
        try {
          await this.persist(headOf(head.lineage, lost, { first: held.first, next: held.next + 1, count: held.count + 1, bytes: held.bytes + size }), added);
          return held.count + 1;
        } catch {
          // The store refused the entry. Half of what is queued, the new entry counted with it, goes to make room.
          const stored = (await this.store.entries()).filter(({ sequence }) => sequence >= held.first);
          const cut = stored.slice(0, Math.ceil((stored.length + 1) / 2));
          const rest = stored.slice(cut.length);
          const reduced = this.count(rest, held.next);
          if (cut.length === 0) {
            await this.record(head.lineage, reduced, lost, lossOf("write_failed", 1));
            return reduced.count;
          }
          const lostWithCut = clientGatewayOutboxLossMerge(lost, lossOf("write_failed", cut.length));
          if (!await this.release(head.lineage, reduced, lostWithCut, cut.map(({ sequence }) => sequence))) {
            this.held = clientGatewayOutboxLossMerge(this.held, lossOf("write_failed", 1));
            return stored.length;
          }
          held = reduced;
          lost = lostWithCut;
        }
      }
    });
  }

  /**
   * Delivers the entries that match `current`, in queue order, through `send`,
   * and drops the rest. The drops are written before the first send. When a
   * loss is recorded, one `client.error` marker naming it
   * (`clientGatewayOutboxLossMarker`) is sent first, and the loss is cleared
   * only once it was sent; a marker that fails to send keeps the loss and the
   * entries and rethrows. When an entry's send fails, the undelivered matching
   * tail (the failed entry first) stays queued, what was delivered is removed
   * and the failure rethrown; otherwise the queue is left empty. Answers the
   * loss it reported, if any. `send` must not call back into this outbox.
   */
  flush(
    current: ClientGatewayOutboxBinding,
    send: (message: ClientGatewayClientMessage) => Promise<unknown>
  ): Promise<{ delivered: number; dropped: number; lost: ClientGatewayOutboxLoss | undefined }> {
    return this.run(async () => {
      const head = await this.store.head();
      const stored = await this.store.entries();
      const first = head.held?.first ?? Number.NEGATIVE_INFINITY;
      const queued = stored.filter(({ sequence }) => sequence >= first);
      // Stored under a number the head has let go of: delivered or counted lost before, never sent again.
      const released = stored.filter(({ sequence }) => sequence < first).map(({ sequence }) => sequence);
      const next = Math.max(head.held?.next ?? 0, (stored.at(-1)?.sequence ?? -1) + 1);
      const numbers = new Map(queued.map(({ sequence, entry }) => [entry, sequence]));
      const numbered = (entries: readonly ClientGatewayOutboxEntry[]): ClientGatewayOutboxNumbered[] => entries.map((entry) => ({ sequence: numbers.get(entry)!, entry }));
      const split = clientGatewayOutboxDeliverable(queued.map(({ entry }) => entry), current);
      const deliver = numbered(split.deliver);
      const dropped = numbered(split.dropped).map(({ sequence }) => sequence);
      const lost = clientGatewayOutboxLossMerge(head.lost, this.held);
      const kept = this.count(deliver, next);
      if (dropped.length > 0 || released.length > 0 || !sameHeld(head.held, kept)) {
        await this.persist(headOf(head.lineage, lost, kept));
        await this.store.remove([...released, ...dropped]);
      }
      if (lost) {
        await send(clientGatewayOutboxLossMarker(lost));
        this.held = undefined;
        await this.persist(headOf(head.lineage, undefined, kept));
      }
      for (let index = 0; index < deliver.length; index += 1) {
        try {
          await send(deliver[index]!.entry.message);
        } catch (error) {
          await this.persist(headOf(head.lineage, undefined, this.count(deliver.slice(index), next)));
          await this.store.remove(deliver.slice(0, index).map(({ sequence }) => sequence));
          throw error;
        }
      }
      if (deliver.length > 0) {
        await this.persist(headOf(head.lineage, undefined, this.count([], next)));
        await this.store.remove(deliver.map(({ sequence }) => sequence));
      }
      return { delivered: deliver.length, dropped: dropped.length, lost };
    });
  }

  /** The loss not yet reported to the gateway, if any: what the next flush sends first. */
  lost(): Promise<ClientGatewayOutboxLoss | undefined> {
    return this.run(async () => clientGatewayOutboxLossMerge((await this.store.head()).lost, this.held));
  }

  /**
   * The first queued `client.action_result` for `commandId` under the lineage
   * `session`, or `undefined`, read as Core reads one that arrives. A client's
   * `interrupted` reads as `unknown`, the status Core gives a result whose effect is
   * uncertain, and its payload says the answer was lost, whatever record comes with
   * it. Its `person_needed` reads as the failure Core takes to a person, which keeps
   * what another record said of the act and nothing else of it.
   */
  actionResult(commandId: string, session: string): Promise<ClientGatewayActionResult | undefined> {
    return this.run(async () => {
      for (const { entry: { binding, message } } of await this.queued(await this.store.head())) {
        if (binding.session !== session || message.type !== "client.action_result" || message.payload.commandId !== commandId) continue;
        const { status, ...rest } = message.payload;
        if (status === "person_needed") return { ...rest, status: "failed", failure: personNeeded(rest.failure) };
        if (status === "interrupted") return { ...rest, status: "unknown", payload: { ...rest.payload, status } };
        return { ...rest, status };
      }
      return undefined;
    });
  }

  /** Removes the queued `client.recording_event` entries sent under `eventId`, and answers how many there were. */
  removeRecordingEvent(eventId: string): Promise<number> {
    return this.run(async () => {
      const head = await this.store.head();
      const queued = await this.queued(head);
      const kept: ClientGatewayOutboxNumbered[] = [];
      const removed: number[] = [];
      for (const stored of queued) {
        const { message } = stored.entry;
        if (message.type === "client.recording_event" && message.payload.eventId === eventId) removed.push(stored.sequence);
        else kept.push(stored);
      }
      if (removed.length > 0) {
        const next = Math.max(head.held?.next ?? 0, (queued.at(-1)?.sequence ?? -1) + 1);
        await this.persist(headOf(head.lineage, clientGatewayOutboxLossMerge(head.lost, this.held), this.count(kept, next)));
        await this.store.remove(removed);
      }
      return removed.length;
    });
  }

  /** How many entries are queued, whatever their binding. */
  size(): Promise<number> {
    return this.run(async () => (await this.counted()).held.count);
  }

  /** The stored trust lineage, if one was set. */
  lineage(): Promise<string | undefined> {
    return this.run(async () => (await this.store.head()).lineage);
  }

  /** Stores `id` as the current trust lineage; queued entries are untouched until the next flush judges them. */
  setLineage(id: string): Promise<void> {
    return this.run(async () => {
      const head = await this.counted();
      await this.persist(headOf(id, clientGatewayOutboxLossMerge(head.lost, this.held), head.held));
    });
  }

  // The head with its count. A head stored without one has its entries counted, and the count stored when it found any.
  private async counted(): Promise<CountedHead> {
    const head = await this.store.head();
    if (head.held) return { ...head, held: head.held };
    const stored = await this.store.entries();
    const counted: CountedHead = { ...head, held: this.count(stored, (stored.at(-1)?.sequence ?? -1) + 1) };
    if (stored.length > 0) {
      try {
        await this.store.write(counted);
      } catch {
        // best-effort: the count stands for this operation, and the next one counts the stored entries again
      }
    }
    return counted;
  }

  // The stored entries the head still holds, in queue order.
  private async queued(head: ClientGatewayOutboxHead): Promise<ClientGatewayOutboxNumbered[]> {
    const first = head.held?.first ?? Number.NEGATIVE_INFINITY;
    return (await this.store.entries()).filter(({ sequence }) => sequence >= first);
  }

  // What a head counts for `entries`, in queue order, with `next` the number the next entry takes.
  private count(entries: readonly ClientGatewayOutboxNumbered[], next: number): ClientGatewayOutboxHeld {
    let bytes = 0;
    for (const { entry } of entries) bytes += entry.bytes ?? this.measure(entry);
    return { first: entries[0]?.sequence ?? next, next, count: entries.length, bytes };
  }

  // The oldest entry `held` still holds, with its size: one entry read for each number tried.
  private async oldest(held: ClientGatewayOutboxHeld): Promise<{ sequence: number; bytes: number } | undefined> {
    for (let sequence = held.first; sequence < held.next; sequence += 1) {
      const entry = await this.store.entry(sequence);
      if (entry) return { sequence, bytes: entry.bytes ?? this.measure(entry) };
    }
    return undefined;
  }

  // Lets entries go: the head that no longer counts them is written first, then they are removed. `lost` already
  // carries the held loss. False when the store refused the head, and then nothing was removed.
  private async release(lineage: string | undefined, held: ClientGatewayOutboxHeld, lost: ClientGatewayOutboxLoss | undefined, sequences: readonly number[]): Promise<boolean> {
    try {
      await this.persist(headOf(lineage, lost, held));
    } catch {
      return false;
    }
    await this.store.remove(sequences);
    return true;
  }

  // Adds `loss` to `lost`, which already carries the held loss, and writes it; when the store refuses the write,
  // `loss` joins the held loss instead.
  private async record(lineage: string | undefined, held: ClientGatewayOutboxHeld, lost: ClientGatewayOutboxLoss | undefined, loss: ClientGatewayOutboxLoss): Promise<void> {
    try {
      await this.persist(headOf(lineage, clientGatewayOutboxLossMerge(lost, loss), held));
    } catch {
      this.held = clientGatewayOutboxLossMerge(this.held, loss);
    }
  }

  // Writes the head and, with it, one added entry. `head.lost` is written
  // exactly as given, so a caller that merged the held loss into it lets the
  // held one go once the write succeeds; one that passes less must have
  // reported the rest first.
  private async persist(head: ClientGatewayOutboxHead, added?: ClientGatewayOutboxNumbered): Promise<void> {
    await this.store.write(head, added);
    this.held = undefined;
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.chain.then(operation);
    // The next operation waits only for this one to settle; its failure reaches the caller through `result`.
    this.chain = result.then(() => undefined, () => undefined);
    return result;
  }
}

/** The failure Core takes to a person: the client's own record where it is one, else one that keeps what it said of the act. */
function personNeeded(said: ClientGatewayActionResult["failure"]): NonNullable<ClientGatewayActionResult["failure"]> {
  if (said?.category === "user_intervention_required") return said;
  return { category: "user_intervention_required", code: "client.person_needed", retryable: false, ...(said?.effect === undefined ? {} : { effect: said.effect }) };
}

function headOf(lineage: string | undefined, lost: ClientGatewayOutboxLoss | undefined, held: ClientGatewayOutboxHeld | undefined): ClientGatewayOutboxHead {
  return { ...(lineage !== undefined ? { lineage } : {}), ...(lost ? { lost } : {}), ...(held ? { held } : {}) };
}

function lossOf(reason: ClientGatewayOutboxLossReason, count: number): ClientGatewayOutboxLoss {
  return { count, byReason: { [reason]: count } };
}

function sameHeld(stored: ClientGatewayOutboxHeld | undefined, counted: ClientGatewayOutboxHeld): boolean {
  return stored !== undefined && stored.first === counted.first && stored.next === counted.next && stored.count === counted.count && stored.bytes === counted.bytes;
}
