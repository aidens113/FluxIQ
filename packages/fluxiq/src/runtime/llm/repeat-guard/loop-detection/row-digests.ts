// The rows an answer kept, as digests: enough to say whether a repeated read
// brought new rows or a new row identity, and nothing that could show a row.
//
// Read from the call's whole result by the one reader the loop's row checks
// share (`../../kept-rows/kept-rows.ts`): the captured selected rows, else, for
// an answer recorded before the capture, Core's `readRows.rows` or the list
// under the bound domain's declared `holder.member` (`readRowsKey`). Never
// words, so a call whose result names no rows simply has none.
//
// **A handle a read minted is no part of a row.** One reload renumbers it, so with it in the digest
// the same rows read again would look new, and a read between two repeats would clear the ladder
// every time: the very read a refusal asks for (`../../../answer-first/act-record/gate/act-gate.ts`, t870).
// A row holding nothing else keeps it: a list of people's handles is a list, and each is new.

import type { JsonValue } from "../../../../core/index.ts";
import { automationStudioLlmKeptRows, type AutomationStudioLlmKeptRowsSource } from "../../kept-rows/index.ts";
import { automationStudioLlmLoopDigest } from "./meaningful-input.ts";

/** What a read mints per read, as the act record reads it (`../../../answer-first/act-record/row-ties.ts`). */
const MINTED = /^\$|handle|evidence/iu;

const isObject = (value: unknown): value is Record<string, JsonValue> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A digest per row the answer kept; nothing when it names no rows. */
export function automationStudioLlmLoopRowDigests(execution: AutomationStudioLlmKeptRowsSource, readRowsKey?: string): string[] | undefined {
  return automationStudioLlmKeptRows(execution, readRowsKey)?.map(rowDigest);
}

function rowDigest(row: JsonValue): string {
  if (!isObject(row)) return automationStudioLlmLoopDigest(row);
  const own = Object.entries(row).filter(([key]) => !MINTED.test(key));
  return automationStudioLlmLoopDigest(own.length > 0 ? Object.fromEntries(own) : row);
}
