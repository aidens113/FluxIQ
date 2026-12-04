import { createHash } from "node:crypto";
import { jsonText } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentNodeAttributeValue, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes } from "../../../runtime/environment-nodes/index.ts";
import { environmentViewWithoutSecrets } from "./without-secrets.ts";

/**
 * A digest of what a view holds, secret values left out, so Core can tell a changed state from an unchanged one. It reads
 * what a view is declared to hold, in an order of its own, so a view reads the same as its client wrote it and as Core keeps it.
 */
export function environmentViewDigest(view: EnvironmentView): string {
  const held = environmentViewWithoutSecrets(view);
  // Every node, each before what is beneath it, with how many are directly beneath it: the whole tree in one list.
  const nodes = [...environmentViewNodes(held)].map((node: EnvironmentNode) => [
    node.ref, members(node.attributes).map(([name, value]) => [name, readValue(value)]), node.secret ?? [], node.actions ?? [], node.hidden === true, node.children?.length ?? 0
  ]);
  return createHash("sha256").update(jsonText([held.settled, members(held.context ?? {}), nodes])).digest("hex").slice(0, 32);
}

/** A record's members by name, in the names' order. */
function members<Value>(record: Readonly<Record<string, Value>>): [string, Value][] {
  return Object.entries(record).sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0));
}

/** An attribute's value apart from the order its members were written in; a record never reads as a list. */
function readValue(value: EnvironmentNodeAttributeValue): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { members: members(value as Readonly<Record<string, unknown>>) } : value;
}
