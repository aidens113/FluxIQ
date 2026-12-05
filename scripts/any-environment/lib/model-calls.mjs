// The engine's side of the account of model calls: every call a provider answers is counted,
// written down in the run's folder and told to the harness as it happens.
//
// `calls.jsonl` in the run's folder holds one line per call: its number, kind, the tool and node it
// decided on, its cost, the cost so far, how long it took, and what it read from the provider's prompt
// cache and wrote to it, where the provider says (`./cache-account.mjs`). A simulated call also gets a folder
// of its own, `model/NNNN-<kind>/`, with the whole request and the whole reply, since the engine's
// step log writes a model's request and reply only for a real provider.
//
// The watch is two counts, kept per run: how many times the model has made the same decision on
// the same view, and how many times in a row a call failed. The harness
// decides what to do with them (`./task-run.mjs`).

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { recordedCache } from "./cache-account.mjs";
import { tell } from "./control.mjs";
import { viewOf } from "./request.mjs";

/** The counts of each run by its folder. One account for the process, however many providers a resolver builds. */
const runs = new Map();

/** What sort of request this is: `decision`, `judge`, `instruction`, or the engine's own name for any other. */
export function kindOf(request) {
  const source = request?.metadata?.source ?? request?.context?.metadata?.source;
  if (request?.taskKind === "evidence_tool_decision") return source === "instructionAuthority" ? "instruction" : "decision";
  if (request?.taskKind === "loop_verification" && source === "answerFirstJudge") return "judge";
  return String(request?.taskKind ?? "unknown");
}

/**
 * The provider with every call counted, written down and told. `folder()` answers the folder of the
 * run now going. `keepWhole` writes each request and reply to a folder of its own.
 */
export function counted(provider, { folder, keepWhole }) {
  return {
    ...provider,
    runTask: async (request, execution) => {
      const directory = folder();
      mkdirSync(directory, { recursive: true });
      // An engine started again in the middle of a run goes on counting where the run's file ends.
      const run = runs.get(directory) ?? { calls: already(directory), costUsd: 0, seen: new Map(), failed: 0 };
      runs.set(directory, run);
      run.calls += 1;
      const kind = kindOf(request);
      const entry = { n: run.calls, kind };
      const whole = keepWhole ? path.join(directory, "model", `${String(run.calls).padStart(4, "0")}-${kind}`) : undefined;
      if (whole) {
        mkdirSync(whole, { recursive: true });
        writeFileSync(path.join(whole, "request.json"), `${JSON.stringify(request, null, 2)}\n`);
      }
      const started = Date.now();
      let reply;
      try {
        reply = await provider.runTask(request, execution);
      } catch (error) {
        run.failed += 1;
        Object.assign(entry, { ms: Date.now() - started, costSoFarUsd: run.costUsd, error: error instanceof Error ? error.message : String(error), stuck: error?.name === "Stuck", failedInARow: run.failed });
        if (whole) writeFileSync(path.join(whole, "error.json"), `${JSON.stringify({ name: error?.name, message: entry.error }, null, 2)}\n`);
        note(directory, entry);
        throw error;
      }
      run.failed = 0;
      const decision = reply?.response?.decision;
      const made = fingerprint([kind, decision?.kind, decision?.callId, decision?.toolId, decision?.input, decision?.result, decision?.amendments, reply?.response?.diagnosis, viewOf(request)]);
      run.seen.set(made, (run.seen.get(made) ?? 0) + 1);
      run.costUsd += reply?.usage?.estimatedCostUsd ?? 0;
      Object.assign(entry, {
        ms: Date.now() - started,
        does: decision?.kind ?? reply?.response?.kind,
        ...(decision?.toolId ? { tool: decision.toolId } : {}),
        ...(typeof decision?.input?.node === "string" ? { node: decision.input.node } : {}),
        ...(decision?.callId ? { callId: decision.callId } : {}),
        costUsd: reply?.usage?.estimatedCostUsd ?? 0,
        costSoFarUsd: Number(run.costUsd.toFixed(6)),
        sameSoFar: run.seen.get(made)
      });
      // The engine's step for this call is written before its reply is handed back, so its cache write can be read now.
      const cache = recordedCache(directory, request?.requestId, reply?.usage);
      if (cache) entry.cache = cache;
      if (whole) writeFileSync(path.join(whole, "response.json"), `${JSON.stringify(reply, null, 2)}\n`);
      note(directory, entry);
      return reply;
    }
  };
}

/** How many calls the run's file already holds. */
function already(directory) {
  const file = path.join(directory, "calls.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).length : 0;
}

function note(directory, entry) {
  appendFileSync(path.join(directory, "calls.jsonl"), `${JSON.stringify(entry)}\n`);
  tell("model.call", { folder: directory, call: entry });
}

function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex");
}
