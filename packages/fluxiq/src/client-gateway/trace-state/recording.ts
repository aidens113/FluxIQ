// One exploration's calls placed in states: the study's "state = page position +
// acts done". Pure. Each call gets the node it was made at, the node it left, and
// the recorded acts that had succeeded before it.
//
// **Position comes from recorded answers alone, never from a Flow's live run.**
//
// - A read's own answer says where the page is now, so a page that moved by itself,
//   or went on after an earlier call failed, is seen where it was seen.
// - A successful move or act settles at the first position a later read reports, up
//   to the next successful move or act, because a press that navigates reports its
//   answer before the page has gone. With no such read, at its own answer's position.
// - A node is a position plus how many relative moves have gone from it: a list that
//   pages without changing its address has one position and several nodes. An absolute
//   move returns the count to zero, and so does any change of position.
// - A failed or no-effect call starts no new state.
// - Where the domain reads sights, they say more than answers do, and they win: a call was
//   made where the client was when it was sent, whatever it answers, and led to where the
//   client was by the next command. A call sent where the client came back, before it had
//   shown anything there, was made nowhere the recording can say.
//
// A successful act enters every later call's `actsBefore`, unless it holds a receipt:
// a receipt says it changed nothing that a later read could show. `layerActsAreReceipted`
// gives one to every act marked as closing a layer, to measure how far that goes; it
// also means a Flow may drop such an act unseen, which is why it is asked for by name.
//
// **The result is the rows the task asked for** (`asksRows`): the last read that returned rows. A task that asked
// for none, only acts, has no result read, whatever the recording read on the way (a read made only to look before
// an act): it ends after its last act, else where the recording ended.

import type { ClientGatewayTraceRecordedPayload } from "../trace-matcher/index.ts";
import { clientGatewayTraceStateCallKeys } from "./call-keys.ts";
import type {
  ClientGatewayTraceStateAnswerReading,
  ClientGatewayTraceStateDomain,
  ClientGatewayTraceStateEntry,
  ClientGatewayTraceStateReceipt,
  ClientGatewayTraceStateRecordedCall,
  ClientGatewayTraceStateRecording
} from "./types.ts";

const UNKNOWN_POSITION = "?";

/** The node of a position and the relative moves made from it. */
function nodeOf(position: string | null, depth: number): string {
  return `${position ?? UNKNOWN_POSITION}#${depth}`;
}

export function clientGatewayTraceStateRecording(input: {
  calls: readonly ClientGatewayTraceStateRecordedCall[];
  domain: ClientGatewayTraceStateDomain;
  /** Receipts by the call's ordinal among `calls`. */
  receipts?: ReadonlyMap<number, ClientGatewayTraceStateReceipt>;
  layerActsAreReceipted?: boolean;
  /** Whether the task asked for rows (header). Absent, it did. */
  asksRows?: boolean;
}): ClientGatewayTraceStateRecording {
  const { domain } = input;
  const handles = domain.handleScope();
  const calls = input.calls.map((call) => ({ ...call, operation: handles(call.operation) }));
  const readings = calls.map((call) => domain.readAnswer(call.answer, call));
  const kinds = calls.map((call) => domain.labelCall(call.operation, call.before));
  const keys = clientGatewayTraceStateCallKeys(calls, kinds, domain);
  const entries: ClientGatewayTraceStateEntry[] = [];
  const acts: number[] = [];
  const actsOfSibling = new Map<string, number>();
  const settledAt = settledPositions(kinds, readings);
  const receipts = new Map<number, ClientGatewayTraceStateReceipt>();
  let position = calls[0]?.before?.position ?? startPosition(kinds, readings);
  let depth = 0;
  let readBefore: ClientGatewayTraceRecordedPayload | null = null;
  const startNode = nodeOf(position, depth);
  for (const [index, call] of calls.entries()) {
    const reading = readings[index]!;
    const kind = kinds[index]!;
    const shown = call.before?.position;
    if (call.unseen === true) {
      // Nothing says where a client that came back was: not where it was before it left.
      position = null;
      depth = 0;
    } else if (shown !== undefined) {
      if (shown !== position) depth = 0;
      position = shown;
    } else if (kind === "read" && reading.outcome !== "failed" && reading.position !== null && reading.position !== position) {
      position = reading.position;
      depth = 0;
    }
    const node = nodeOf(position, depth);
    const form = kind === "page_move" ? domain.pageMoveForm(call.operation, call.before) : null;
    const siblingKey = domain.siblingKey(call.operation, call.before);
    const actsBefore = acts.length;
    const siblingsBefore = actsOfSibling.get(siblingKey) ?? 0;
    const started = kind !== "read" && reading.outcome === "succeeded";
    const oneTimeLayer = kind === "act" && reading.outcome === "succeeded" && domain.isOneTimeLayerAct(call.operation, readBefore, call);
    if (started) {
      const settled = call.after?.position ?? settledAt[index] ?? position;
      depth = kind === "page_move" && form === "relative" && settled === position ? depth + 1 : kind === "act" && settled === position ? depth : 0;
      position = settled;
      const receipt = input.receipts?.get(index) ?? (oneTimeLayer && input.layerActsAreReceipted === true ? "one_time_layer" : undefined);
      if (kind === "act") {
        if (receipt === undefined) {
          acts.push(index);
          actsOfSibling.set(siblingKey, siblingsBefore + 1);
        } else receipts.set(index, receipt);
      }
    }
    entries.push(Object.freeze({
      index, call, kind,
      ...keys[index]!,
      siblingKey,
      form, reading, node,
      nodeAfter: nodeOf(position, depth),
      actsBefore,
      siblingsBefore,
      oneTimeLayer
    }));
    if (kind === "read" && call.answer !== null) readBefore = call.answer;
  }
  const endNode = nodeOf(position, depth);
  const asksRows = input.asksRows !== false;
  const resultEntry = asksRows ? lastRows(entries) : null;
  const lastAct = lastSuccessfulAct(entries);
  // A task that ends in an act ends after it, whatever it read on the way.
  const resultNode = lastAct !== null && (resultEntry === null || lastAct > resultEntry) ? entries[lastAct]!.nodeAfter : resultEntry === null ? endNode : entries[resultEntry]!.node;
  const resultRows = resultEntry === null ? [] : rowsOfKey(entries, entries[resultEntry]!.key);
  return Object.freeze({ entries: Object.freeze(entries), acts: Object.freeze(acts), startNode, endNode, asksRows, resultEntry, resultRows, resultNode, receipts });
}

/** Where the recording began: what a read before its first move or act saw. A recording that begins by moving began nowhere it can say. */
function startPosition(kinds: readonly string[], readings: readonly ClientGatewayTraceStateAnswerReading[]): string | null {
  for (const [index, reading] of readings.entries()) {
    if (kinds[index] !== "read") {
      if (reading.outcome === "succeeded") return null;
      continue;
    }
    if (reading.outcome !== "failed" && reading.position !== null) return reading.position;
  }
  return null;
}

/** Where a successful move or act at each place settled: the next read's position, up to the next move or act that succeeded; else its own answer's. */
function settledPositions(kinds: readonly string[], readings: readonly ClientGatewayTraceStateAnswerReading[]): readonly (string | null)[] {
  const out = new Array<string | null>(readings.length).fill(null);
  let nextRead: string | null = null;
  for (let index = readings.length - 1; index >= 0; index -= 1) {
    const reading = readings[index]!;
    out[index] = nextRead ?? reading.position;
    if (kinds[index] !== "read") {
      if (reading.outcome === "succeeded") nextRead = null;
    } else if (reading.outcome !== "failed" && reading.position !== null) nextRead = reading.position;
  }
  return out;
}

function lastRows(entries: readonly ClientGatewayTraceStateEntry[]): number | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === "read" && entry.reading.outcome === "succeeded" && entry.reading.rows !== null && entry.reading.rows.length > 0) return index;
  }
  return null;
}

/** Every row the successful reads of one input returned: one read per page of a list, or the same read again. */
function rowsOfKey(entries: readonly ClientGatewayTraceStateEntry[], key: string): readonly string[] {
  const rows = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== "read" || entry.key !== key || entry.reading.outcome !== "succeeded") continue;
    for (const row of entry.reading.rows ?? []) rows.add(row);
  }
  return [...rows];
}

function lastSuccessfulAct(entries: readonly ClientGatewayTraceStateEntry[]): number | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === "act" && entry.reading.outcome === "succeeded") return index;
  }
  return null;
}
