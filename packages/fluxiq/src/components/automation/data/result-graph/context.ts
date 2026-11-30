import type { JsonObject } from "../../../../core/index.ts";
import type { ProcessingRecord } from "../processing/index.ts";

declare const contextBrand: unique symbol;
export type ResultGraphExecutionContext = Readonly<{ [contextBrand]: never }>;
type Scope = { sources: Readonly<Record<string, readonly ProcessingRecord[]>>; inputs: JsonObject; runId: string };
const held = new WeakMap<object, { scope: Scope; nodeId: string }>();

/** Only immutable preloaded values cross this context; no host/storage callbacks. */
export const resultGraphNodeContext = {
  create(scope: Scope): ResultGraphExecutionContext {
    const token = Object.freeze({});
    held.set(token, { scope, nodeId: "" });
    return token as ResultGraphExecutionContext;
  },
  bind(token: ResultGraphExecutionContext, nodeId: string): ResultGraphExecutionContext {
    const value = held.get(token);
    if (!value) throw new Error("data_graph.context_unavailable");
    const bound = Object.freeze({});
    held.set(bound, { scope: value.scope, nodeId });
    return bound as ResultGraphExecutionContext;
  },
  read(token: ResultGraphExecutionContext | undefined): { scope: Scope; nodeId: string } {
    const value = token && held.get(token);
    if (!value || !value.nodeId) throw new Error("data_graph.context_unavailable");
    return value;
  }
};
