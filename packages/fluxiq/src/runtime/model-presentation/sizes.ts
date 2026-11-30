import { automationStudioRecordJsonOwnData as ownData, automationStudioRecordJsonWalker } from "@fluxiq/contracts/records";
import { modelPresentationBudget } from "./budget.ts";
import { MODEL_PRESENTATION_CANONICAL } from "./canonical.ts";
import type { ModelPresentationTick } from "./pace.ts";
import type { ModelPresentationNode, ModelPresentationNodeType } from "./types.ts";

export type ModelPresentationSizes = {
  /** The node's type, member count and canonical size. */
  node(value: unknown, tick: ModelPresentationTick): Promise<ModelPresentationNode>;
  /** Exact UTF-8 bytes of the node's canonical JSON, in one bounded-memory pass. */
  canonicalBytes(value: unknown, tick: ModelPresentationTick): Promise<number>;
};

function typeOf(value: unknown): ModelPresentationNodeType {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "object") return "object";
  if (typeof value === "string" || typeof value === "boolean") return typeof value as "string" | "boolean";
  if (typeof value === "number" && Number.isFinite(value)) return "number";
  throw new Error("records.invalid_json");
}

/** Canonical sizes, memoized per frozen container for the presenter's lifetime (frozen means they cannot change). */
export function createModelPresentationSizes(): ModelPresentationSizes {
  const memo = new WeakMap<object, number>();
  const canonicalBytes = async (value: unknown, tick: ModelPresentationTick): Promise<number> => {
    const container = typeof value === "object" && value !== null;
    if (container && memo.has(value)) return memo.get(value)!;
    typeOf(value);
    const walker = automationStudioRecordJsonWalker(value, MODEL_PRESENTATION_CANONICAL);
    let bytes = 0;
    for (let fragment = walker.next(); fragment !== undefined; fragment = walker.next()) {
      bytes += modelPresentationBudget.utf8(fragment);
      const waiting = tick();
      if (waiting) await waiting;
    }
    if (container) memo.set(value, bytes);
    return bytes;
  };
  return {
    canonicalBytes,
    async node(value, tick) {
      const type = typeOf(value);
      const bytes = await canonicalBytes(value, tick);
      if (type !== "array" && type !== "object") return { type, canonicalBytes: bytes };
      const opened = ownData.open(value as object, true);
      return { type, count: opened.array ? opened.length : opened.keys.length, canonicalBytes: bytes };
    }
  };
}
