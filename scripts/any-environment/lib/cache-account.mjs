// What a run's model calls read from the provider's prompt cache and wrote to it, from what the run itself recorded.
//
// Every call of a task's model after the first should read back what the call before it wrote: its tools, its system
// prompt, its constant head and the evidence it shares are the same bytes (t1147). The live runs of 2026-12-04 did not:
// the second decision read nothing and wrote the whole prefix again, and the account of calls said only what each cost.
// So each call's line in `calls.jsonl` carries `cache: { read, written }`, read from what the engine recorded of that
// call: the read from the reply's own usage, the write from the call's step (`steps/NNNN-<kind>/meta.json`), the one
// place a provider's cache write is kept. A call whose provider says nothing of a cache (the simulated model) has none.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * What one call read from the cache and wrote to it, in tokens: the read as its reply's usage says, the write as the step
 * the engine recorded for the same request says (the newest such step, so a call sent again is read as it last went).
 * `undefined` when neither says anything.
 */
export function recordedCache(directory, requestId, usage) {
  const read = count(usage?.cacheHitInputTokens);
  const step = typeof requestId === "string" ? stepUsage(path.join(directory, "steps"), requestId) : undefined;
  const written = count(step?.cacheWriteInputTokens);
  const readBack = read ?? count(step?.cacheHitInputTokens);
  if (readBack === undefined && written === undefined) return undefined;
  return { read: readBack ?? null, written: written ?? null };
}

/**
 * Where a run's decisions did not read back what the decision before them wrote: one sentence for each. A decision is
 * compared with the decision before it in the same run; a judge, or the run's reading of its instructions, asks
 * something else and is not.
 */
export function cacheMisses(calls) {
  const misses = [];
  let before;
  for (const call of calls) {
    if (call.kind !== "decision" || call.error !== undefined) continue;
    if (before?.cache?.written > 0 && call.cache && call.cache.read === 0) {
      misses.push(`Model call ${call.n} read nothing from the prompt cache, though call ${before.n} before it wrote ${before.cache.written} tokens to it${call.cache.written ? `; it wrote ${call.cache.written} again` : ""}.`);
    }
    before = call;
  }
  return misses;
}

/** The calls' cache figures as one line, `n: read/written` each, or `undefined` when no call has any. */
export function cacheLine(calls) {
  const known = calls.filter((call) => call.cache);
  if (known.length === 0) return undefined;
  return known.map((call) => `${call.n}${call.kind === "decision" ? "" : ` (${call.kind})`}: ${figure(call.cache.read)}/${figure(call.cache.written)}`).join(", ");
}

/** The usage the engine recorded in the newest step of `requestId`, or `undefined`. */
function stepUsage(steps, requestId) {
  if (!existsSync(steps)) return undefined;
  const folders = readdirSync(steps, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse();
  for (const folder of folders) {
    const file = path.join(steps, folder, "meta.json");
    if (!existsSync(file)) continue;
    let meta;
    try {
      meta = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (meta?.requestId === requestId) return meta.usage ?? undefined;
  }
  return undefined;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function figure(value) {
  return value === null || value === undefined ? "?" : String(value);
}
