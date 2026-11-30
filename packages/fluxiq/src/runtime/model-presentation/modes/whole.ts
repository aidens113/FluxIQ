import { automationStudioRecordJsonWalker } from "@fluxiq/contracts/records";
import { modelPresentationBudget } from "../budget.ts";
import { MODEL_PRESENTATION_CANONICAL } from "../canonical.ts";
import type { ModelPresentationTick } from "../pace.ts";

/** A value's whole canonical JSON when it fits `room` UTF-8 bytes; stops encoding as soon as it cannot. */
export async function modelPresentationCanonicalWithin(value: unknown, room: number, tick: ModelPresentationTick): Promise<{ text: string; bytes: number } | undefined> {
  const walker = automationStudioRecordJsonWalker(value, MODEL_PRESENTATION_CANONICAL);
  const parts: string[] = [];
  let bytes = 0;
  for (let fragment = walker.next(); fragment !== undefined; fragment = walker.next()) {
    bytes += modelPresentationBudget.utf8(fragment);
    if (bytes > room) return undefined;
    parts.push(fragment);
    const waiting = tick();
    if (waiting) await waiting;
  }
  return { text: parts.join(""), bytes };
}
