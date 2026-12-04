import type { ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayOutboxLoss } from "./loss/index.ts";

/**
 * What a queued message belongs to, fixed when it is queued.
 *
 * - `session`: the client's trust lineage, not the wire `sessionId`. Core mints
 *   a new `sessionId` for every socket, while a reconnect that resumes by token
 *   keeps the same trusted client, which is what Core files recordings under.
 *   One lineage id is kept while each new socket resumes by token and replaced
 *   whenever a socket had to pair (see `clientGatewayLineageAfterReady`).
 * - `projectId`: the client's current project when queued, `null` when none.
 * - `recordingId`: the recording the payload names, else the recording in
 *   progress when queued, else `null` (see `clientGatewayOutboxBinding`).
 */
export type ClientGatewayOutboxBinding = {
  session: string;
  projectId: string | null;
  recordingId: string | null;
};

/**
 * One queued client message with the binding it was queued under. `bytes` is
 * its size as the outbox measured it when queued; an entry read without it is
 * measured when the outbox next counts it.
 */
export type ClientGatewayOutboxEntry = {
  binding: ClientGatewayOutboxBinding;
  message: ClientGatewayClientMessage;
  bytes?: number;
};

/** A stored entry with the number it is stored under. Numbers rise in queue order and are never used twice. */
export type ClientGatewayOutboxNumbered = {
  sequence: number;
  entry: ClientGatewayOutboxEntry;
};

/**
 * What the outbox knows of the entries it holds without reading them: nothing
 * it holds is stored under a number below `first`, the next entry is stored
 * under `next`, and there are `count` of them taking `bytes` together. Numbers
 * between the two may be empty (an entry removed from the middle).
 */
export type ClientGatewayOutboxHeld = {
  first: number;
  next: number;
  count: number;
  bytes: number;
};

/**
 * The outbox's small record, stored beside its entries and rewritten with each
 * change: the current lineage, if one was set, the loss not yet reported to the
 * gateway, if any, and the count of what is held. A head read without `held`
 * is one whose count is not known; the outbox counts the stored entries again.
 */
export type ClientGatewayOutboxHead = {
  lineage?: string;
  lost?: ClientGatewayOutboxLoss;
  held?: ClientGatewayOutboxHeld;
};

/**
 * Where an outbox keeps its head and its entries, each entry on its own under
 * its number, so adding one entry writes that entry and the head and reads no
 * other. The host chooses the lifetime: a browser keeps it for the browser
 * session, never longer, so queued page data does not outlive the session that
 * recorded it.
 *
 * - `head`: the head as stored, `{}` when nothing was.
 * - `entry`: the entry under one number, or `undefined`.
 * - `entries`: every stored entry, in queue order.
 * - `write`: stores the head and, in the same write, `added` when given. It
 *   throws when the storage refuses, and then has stored neither.
 * - `remove`: removes the entries under the numbers given; a number that holds
 *   nothing is ignored.
 */
export type ClientGatewayOutboxStore = {
  head(): Promise<ClientGatewayOutboxHead>;
  entry(sequence: number): Promise<ClientGatewayOutboxEntry | undefined>;
  entries(): Promise<ClientGatewayOutboxNumbered[]>;
  write(head: ClientGatewayOutboxHead, added?: ClientGatewayOutboxNumbered): Promise<void>;
  remove(sequences: readonly number[]): Promise<void>;
};

/** What the client is working in when it queues a message. */
export type ClientGatewayOutboxContext = {
  projectId: string | null;
  recordingId: string | null;
};
