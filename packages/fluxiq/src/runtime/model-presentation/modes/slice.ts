import { automationStudioRecordJsonWalker } from "@fluxiq/contracts/records";
import { MODEL_PRESENTATION_CANONICAL } from "../canonical.ts";
import type { ModelPresentationTick } from "../pace.ts";
import { modelPresentationEscapedPrefix } from "./escaped.ts";
import type { ModelPresentationSlicePosition } from "./types.ts";

export type ModelPresentationCanonicalSlice = {
  /** The shown canonical JSON text, cut at code points. */
  text: string;
  escapedBytes: number;
  rawBytes: number;
  /** Where the next slice starts; undefined once the value's canonical JSON is complete. */
  next: ModelPresentationSlicePosition | undefined;
  /** Escaped bytes of the first code point that did not fit (0 when complete). */
  nextEscapedBytes: number;
};

/**
 * Up to `room` escaped bytes of a value's canonical JSON, from a resumable
 * position. Concatenating the slices of a cursor chain gives the canonical
 * JSON exactly; the walker resumes, so nothing already shown is re-encoded.
 */
export async function modelPresentationCanonicalSlice(value: unknown, from: ModelPresentationSlicePosition | undefined, room: number, tick: ModelPresentationTick): Promise<ModelPresentationCanonicalSlice> {
  const walker = automationStudioRecordJsonWalker(value, MODEL_PRESENTATION_CANONICAL, from?.walk);
  const parts: string[] = [];
  let skip = from?.skip ?? 0;
  let escapedBytes = 0;
  let rawBytes = 0;
  for (;;) {
    const waiting = tick();
    if (waiting) await waiting;
    const before = walker.position();
    const fragment = walker.next();
    if (fragment === undefined) return { text: parts.join(""), escapedBytes, rawBytes, next: undefined, nextEscapedBytes: 0 };
    const cut = modelPresentationEscapedPrefix(fragment, skip, Math.max(0, room - escapedBytes));
    if (cut.end > skip) parts.push(fragment.slice(skip, cut.end));
    escapedBytes += cut.escapedBytes;
    rawBytes += cut.rawBytes;
    if (cut.end < fragment.length) return { text: parts.join(""), escapedBytes, rawBytes, next: { walk: before, skip: cut.end }, nextEscapedBytes: cut.nextEscapedBytes };
    skip = 0;
  }
}
