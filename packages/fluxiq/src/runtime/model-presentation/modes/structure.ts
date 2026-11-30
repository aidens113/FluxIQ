import { automationStudioRecordJsonOwnData as ownData } from "@fluxiq/contracts/records";
import { modelPresentationBudget } from "../budget.ts";
import type { ModelPresentationNode } from "../types.ts";
import type { ModelPresentationPage, ModelPresentationPageInput } from "./types.ts";

const utf8 = modelPresentationBudget.utf8;

function summary(node: ModelPresentationNode): string {
  return `"type":${JSON.stringify(node.type)}${node.count === undefined ? "" : `,"count":${node.count}`},"canonicalBytes":${node.canonicalBytes}`;
}

/**
 * A page of the node's children in canonical order: each child's key or index,
 * type, member count and canonical size; no values. A key too large to show
 * with its entry is reported by ordinal and size (`keyShown: false`); the json
 * mode at the same pointer carries it exactly.
 */
export async function modelPresentationStructurePage(input: ModelPresentationPageInput): Promise<ModelPresentationPage> {
  const value = input.value;
  if (typeof value !== "object" || value === null) return { kind: "page", payload: "[]", coverage: { unit: "children", startIndex: 0, endIndexExclusive: 0, total: 0 }, complete: true, next: undefined };
  const opened = ownData.open(value, true);
  const count = opened.array ? opened.length : opened.keys.length;
  let ordinal = input.position?.mode === "structure" ? input.position.ordinal : 0;
  const entries: string[] = [];
  let used = 0;
  while (ordinal < count) {
    const comma = entries.length ? 1 : 0;
    const room = input.room - used - comma;
    const key = opened.array ? undefined : opened.keys[ordinal]!;
    const child = ownData.get(value, opened.array ? ordinal : key!);
    const body = summary(await input.sizes.node(child, input.tick));
    let entry = `{"index":${ordinal},${body}}`;
    if (key !== undefined) {
      const keyBytes = await input.sizes.canonicalBytes(key, input.tick);
      const shown = keyBytes + utf8(`{"key":,${body}}`) <= room;
      entry = shown ? `{"key":${JSON.stringify(key)},${body}}` : `{"ordinal":${ordinal},"keyShown":false,"keyBytes":${keyBytes},${body}}`;
      if (!shown && entries.length) break;
    }
    const bytes = utf8(entry);
    if (bytes > room) {
      if (entries.length) break;
      return { kind: "overflow", minimumBytes: bytes };
    }
    entries.push(entry);
    used += comma + bytes;
    ordinal += 1;
  }
  const complete = ordinal >= count;
  return {
    kind: "page",
    payload: `[${entries.join(",")}]`,
    coverage: { unit: "children", startIndex: input.startIndex, endIndexExclusive: ordinal, total: count },
    complete,
    next: complete ? undefined : { mode: "structure", ordinal }
  };
}
