// A recording's calls by what a walk asks of them, so a command is asked only of the calls it
// could be: those of its kind and group (`callGroup`), in the order they were recorded; the
// reads of an action; and where the recording stood until its next successful move or act.

import { clientGatewayTraceOperationDifferences, type ClientGatewayTraceOperation } from "../trace-matcher/index.ts";
import type { ClientGatewayTraceStateCommand, ClientGatewayTraceStateDomain, ClientGatewayTraceStateEntry, ClientGatewayTraceStateNearest, ClientGatewayTraceStateRecording } from "./types.ts";

type Kind = ClientGatewayTraceStateEntry["kind"];
type Compared = { readonly entry: number; readonly operation: ClientGatewayTraceOperation };

export class ClientGatewayTraceStatePlacedEntries {
  private readonly groups = new Map<string, ClientGatewayTraceStateEntry[]>();
  private readonly reads = new Map<string, ClientGatewayTraceStateEntry[]>();
  private readonly nodes = new Map<string, number[]>();
  private readonly landedSiblings = new Set<string>();
  /** Each act's place among the recording's `acts`. */
  private readonly ranks: ReadonlyMap<number, number>;
  /** For each place, the next successful move or act from there; the number of entries when there is none. */
  private readonly ends: readonly number[];
  /** The recorded calls of a kind and action, as a difference is named, each different one once. */
  private readonly compared = new Map<string, readonly Compared[]>();

  constructor(private readonly recording: ClientGatewayTraceStateRecording, private readonly domain: ClientGatewayTraceStateDomain) {
    for (const entry of recording.entries) {
      listed(this.groups, grouped(entry.kind, entry.group)).push(entry);
      listed(this.nodes, entry.node).push(entry.index);
      if (entry.kind === "read") listed(this.reads, entry.call.operation.actionType).push(entry);
      if (entry.kind === "act" && entry.reading.outcome === "succeeded") this.landedSiblings.add(entry.siblingKey);
    }
    this.ranks = new Map(recording.acts.map((act, rank) => [act, rank]));
    const ends = new Array<number>(recording.entries.length + 1).fill(recording.entries.length);
    for (let index = recording.entries.length - 1; index >= 0; index -= 1) {
      const entry = recording.entries[index]!;
      ends[index] = entry.kind !== "read" && entry.reading.outcome === "succeeded" ? index : ends[index + 1]!;
    }
    this.ends = ends;
  }

  /** The recorded calls of this kind that this command could be. */
  of(kind: Kind, command: ClientGatewayTraceStateCommand): readonly ClientGatewayTraceStateEntry[] {
    const { domain } = this;
    const group = domain.sameCall === undefined ? domain.canonicalKey(command.operation, command.sight) : domain.callGroup?.(command) ?? "";
    return this.groups.get(grouped(kind, group)) ?? [];
  }

  readsOfAction(actionType: string): readonly ClientGatewayTraceStateEntry[] {
    return this.reads.get(actionType) ?? [];
  }

  /** Whether the recording holds a landed act on another row of this sibling key's list. */
  hasLandedSibling(siblingKey: string): boolean {
    return this.landedSiblings.has(siblingKey);
  }

  rankOf(act: number): number | undefined {
    return this.ranks.get(act);
  }

  /** The next successful move or act after `cursor`; the number of entries when there is none. */
  endAfter(cursor: number): number {
    return this.ends[cursor + 1]!;
  }

  /** Whether the recording stood at `node` after `cursor`, up to and with the next successful move or act. */
  standsAt(node: string, cursor: number): boolean {
    const places = this.nodes.get(node) ?? [];
    let low = 0;
    let high = places.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (places[middle]! > cursor) high = middle;
      else low = middle + 1;
    }
    return low < places.length && places[low]! <= this.endAfter(cursor);
  }

  /** The recorded call of this kind and action nearest this command, by how few fields differ. */
  nearest(command: ClientGatewayTraceStateCommand, kind: Kind): ClientGatewayTraceStateNearest | null {
    const own = this.canonical(command.operation, this.domain.canonicalKey(command.operation, command.sight));
    let best: ClientGatewayTraceStateNearest | null = null;
    for (const { entry, operation } of this.comparedOf(kind, command.operation.actionType)) {
      const fields = clientGatewayTraceOperationDifferences(own, operation);
      if (best === null || fields.length < best.fields.length) best = { entry, fields };
    }
    return best;
  }

  private comparedOf(kind: Kind, actionType: string): readonly Compared[] {
    const key = grouped(kind, actionType);
    const held = this.compared.get(key);
    if (held !== undefined) return held;
    const distinct = new Map<string, Compared>();
    for (const entry of this.recording.entries) {
      const { operation, before } = entry.call;
      if (entry.kind !== kind || operation.actionType !== actionType) continue;
      const text = this.domain.canonicalKey(operation, before ?? null);
      if (!distinct.has(text)) distinct.set(text, { entry: entry.index, operation: this.canonical(operation, text) });
    }
    const compared = [...distinct.values()];
    this.compared.set(key, compared);
    return compared;
  }

  /** An operation as the rule compares it, so a difference a normalisation removed is not named as one. */
  private canonical(operation: ClientGatewayTraceOperation, key: string): ClientGatewayTraceOperation {
    return { ...operation, compared: JSON.parse(key) as ClientGatewayTraceOperation["compared"] };
  }
}

function grouped(kind: Kind, group: string): string {
  return `${kind}\n${group}`;
}

function listed<T>(lists: Map<string, T[]>, key: string): T[] {
  const held = lists.get(key);
  if (held !== undefined) return held;
  const made: T[] = [];
  lists.set(key, made);
  return made;
}
