import { automationStudioRecordJsonOwnData as ownData } from "@fluxiq/contracts/records";
import { modelPresentationBudget } from "../budget.ts";
import { modelPresentationCanonicalSlice } from "./slice.ts";
import type { ModelPresentationPage, ModelPresentationPageInput, ModelPresentationPosition } from "./types.ts";
import { modelPresentationCanonicalWithin } from "./whole.ts";

type Inner = Extract<ModelPresentationPosition, { mode: "records" }>["inner"];

const utf8 = modelPresentationBudget.utf8;

/** Overhead of a fragment entry with every number at the width of the record's total, so the final entry can only be smaller. */
function fragmentOverhead(index: number, total: number): number {
  return utf8(`{"index":${index},"fragment":"","startIndex":${total},"endIndexExclusive":${total},"total":${total}}`);
}

/**
 * Whole records while they fit. A record too large for a page on its own
 * continues as exact canonical fragments on the same cursor chain, then whole
 * records resume; every page shows at least one record or one code point.
 */
export async function modelPresentationRecordsPage(input: ModelPresentationPageInput): Promise<ModelPresentationPage> {
  const array = input.value as object;
  const opened = ownData.open(array, true);
  if (!opened.array) throw new Error("model_presentation.records_mode");
  const position = input.position?.mode === "records" ? input.position : undefined;
  let index = position?.index ?? 0;
  let inner: Inner = position?.inner;
  let wholeMinimum = Number.POSITIVE_INFINITY;
  const entries: string[] = [];
  let used = 0;
  const comma = () => (entries.length ? 1 : 0);
  const push = (entry: string) => {
    used += comma() + utf8(entry);
    entries.push(entry);
  };
  for (;;) {
    if (inner) {
      const overhead = fragmentOverhead(index, inner.total);
      const room = input.room - used - comma() - overhead;
      const slice = await modelPresentationCanonicalSlice(ownData.get(array, index), inner.slice, Math.max(0, room), input.tick);
      if (slice.rawBytes === 0 && slice.next) {
        if (entries.length) break;
        return { kind: "overflow", minimumBytes: Math.min(wholeMinimum, overhead + slice.nextEscapedBytes) };
      }
      const end = inner.startIndex + slice.rawBytes;
      push(`{"index":${index},"fragment":${JSON.stringify(slice.text)},"startIndex":${inner.startIndex},"endIndexExclusive":${end},"total":${inner.total}}`);
      if (slice.next) {
        inner = { slice: slice.next, startIndex: end, total: inner.total };
        break;
      }
      inner = undefined;
      index += 1;
      continue;
    }
    if (index >= opened.length) break;
    const element = ownData.get(array, index);
    const overhead = utf8(`{"index":${index},"value":}`);
    const whole = await modelPresentationCanonicalWithin(element, input.room - used - comma() - overhead, input.tick);
    if (whole) {
      push(`{"index":${index},"value":${whole.text}}`);
      index += 1;
      continue;
    }
    if (entries.length) break;
    const total = await input.sizes.canonicalBytes(element, input.tick);
    wholeMinimum = overhead + total;
    inner = { slice: undefined, startIndex: 0, total };
  }
  const complete = index >= opened.length && !inner;
  return {
    kind: "page",
    payload: `[${entries.join(",")}]`,
    coverage: { unit: "records", startIndex: input.startIndex, endIndexExclusive: index, total: opened.length },
    complete,
    next: complete ? undefined : { mode: "records", index, inner }
  };
}
