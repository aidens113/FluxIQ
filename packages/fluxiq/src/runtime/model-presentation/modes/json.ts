import { modelPresentationCanonicalSlice } from "./slice.ts";
import type { ModelPresentationPage, ModelPresentationPageInput } from "./types.ts";

/** The next run of the node's exact canonical JSON bytes, as one JSON string; the chain's slices concatenate to the whole. */
export async function modelPresentationJsonPage(input: ModelPresentationPageInput): Promise<ModelPresentationPage> {
  const from = input.position?.mode === "json" ? input.position.slice : undefined;
  const slice = await modelPresentationCanonicalSlice(input.value, from, input.room, input.tick);
  if (slice.rawBytes === 0 && slice.next) return { kind: "overflow", minimumBytes: slice.nextEscapedBytes };
  return {
    kind: "page",
    payload: JSON.stringify(slice.text),
    coverage: { unit: "bytes", startIndex: input.startIndex, endIndexExclusive: input.startIndex + slice.rawBytes, total: input.total },
    complete: slice.next === undefined,
    next: slice.next && { mode: "json", slice: slice.next }
  };
}
