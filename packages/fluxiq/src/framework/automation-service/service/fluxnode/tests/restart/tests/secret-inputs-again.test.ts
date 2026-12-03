// @fluxiq-test-group real-sql
// A resume that gave a run its secret inputs again (t1130), and then what can happen to it: Core restarts a second time
// before it ends, the same resume is asked for twice, the resumed run is itself resumed, and a run whose other inputs
// held the secret's text. Provider-free, on the lending library (`./secret-lane.ts`).
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { FLUXNODE_SECRETS_NEEDED } from "../../../secrets/index.ts";
import { OWNER } from "../../library-lane.ts";
import { coreWentDownUnder, secretRunCoreWentDownUnder } from "./secret-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

function requestOf(body: unknown): FluxNodeRunRequest {
  const parsed = parseFluxNodeRunRequest(body);
  if (!parsed.ok) throw new Error(`a bad request in the test: ${JSON.stringify(parsed.issues)}`);
  return parsed.value;
}

/** Every file under `root` whose bytes hold `text`. */
async function filesHolding(root: string, text: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const bytes = await readFile(file).catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? Buffer.alloc(0) : Promise.reject(error)));
    if (bytes.includes(text)) found.push(path.relative(root, file));
  }
  return found;
}

describe("a resume that gave a run its secret inputs again", () => {
  it("is one run however often it is asked for, whatever secret a repeat gives, and after a second restart still asks for them and carries on in the same act scope", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: false });
    const { lane, handle, secret } = down;
    const resume = requestOf({ resumeHandle: handle, secretInputs: { code: secret }, idempotencyKey: "carry-on" });
    // Asked for again while it works: the same run, and its secret's value is no part of what the key names.
    const second = await coreWentDownUnder(lane, resume, {
      decisions: [], endingWritten: false,
      whileWorking: async (runId) => {
        expect(await lane.fluxNodes.start(OWNER, resume)).toMatchObject({ ok: true, value: { runId, state: "running" } });
        expect(await lane.fluxNodes.start(OWNER, requestOf({ ...resume, secretInputs: { code: "another-code-77" } }))).toMatchObject({ ok: true, value: { runId, state: "running" } });
        expect(await lane.fluxNodes.start(OWNER, requestOf({ resumeHandle: handle, idempotencyKey: "carry-on" }))).toMatchObject({ ok: false, refusal: { code: "idempotency_conflict" } });
      }
    });
    expect(second.runId).not.toBe(down.runId);
    expect(second.recordWhileWorking).toMatchObject({ secretsWithheld: true, carried: { inputs: { code: "[withheld]", note: down.note }, actScope: (down.recordWhileWorking["carried"] as { actScope: string }).actScope } });

    // Read back after the second restart: both runs wait for their secret inputs, and the key still names the second.
    for (const runId of [down.runId, second.runId]) {
      expect(await lane.fluxNodes.get(OWNER, runId)).toMatchObject({ ok: true, value: { state: "waiting_for_person", result: { resumeHandle: `resume.${runId}`, waitingFor: FLUXNODE_SECRETS_NEEDED } } });
      expect(await lane.fluxNodes.start(OWNER, requestOf({ resumeHandle: `resume.${runId}` }))).toMatchObject({ ok: false, refusal: { message: FLUXNODE_SECRETS_NEEDED } });
    }
    expect(await lane.fluxNodes.start(OWNER, resume)).toMatchObject({ ok: true, value: { runId: second.runId, state: "waiting_for_person" } });

    const ended = await lane.run({ resumeHandle: `resume.${second.runId}`, secretInputs: { code: secret } }, { taskProcessing: null, answers: down.nothingAsked, script: [down.pressCard("again"), complete("Renewed the card.")] });
    expect(ended.result).toMatchObject({ status: "achieved" });
    expect(lane.library.renewals.card).toBe(1);
    expect(lane.engineCards).toEqual([]);
    expect(Object.keys(await down.actScopes())).toEqual(Object.keys(down.scopesBefore));
    await lane.fluxNodes.close?.();
    for (const told of [secret, "another-code-77"]) expect(await filesHolding(lane.dataDir, told)).toEqual([]);
  });

  it("that a resume without them started before the restart is still that run when asked for again", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: true });
    const { lane, secret } = down;
    // A run the engine holds, its budget gone; its resume needs no secret inputs, and is repeated once Core has restarted.
    const spent = await lane.run({ name: "library.renew-card-coded", inputs: { note: "new address", code: secret }, options: { budgetUsd: 0.001 } }, { taskProcessing: null, answers: down.nothingAsked, script: [down.pressCard()] });
    expect(spent.result).toMatchObject({ status: "budget_out" });
    const resume = requestOf({ resumeHandle: spent.result.resumeHandle, addBudgetUsd: 1, idempotencyKey: "more-budget" });
    const carried = await lane.run(resume, { taskProcessing: null, answers: down.nothingAsked, script: [complete("Renewed the card.")] });
    const before = lane.fluxNodes;
    await lane.restartCore();
    await before.close?.();
    const asked = lane.arm({ script: [] });
    expect(await lane.fluxNodes.start(OWNER, resume)).toMatchObject({ ok: true, value: { runId: carried.result.runId, state: carried.result.status } });
    expect(asked.asked()).toEqual([]);
  });

  it("can itself be resumed, with nothing given again while the engine holds it", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: true });
    const { lane, secret } = down;
    const spent = await lane.run({ name: "library.renew-card-coded", inputs: { note: "new address", code: secret }, options: { budgetUsd: 0.001 } }, { taskProcessing: null, answers: down.nothingAsked, script: [down.pressCard()] });
    expect(spent.result).toMatchObject({ status: "budget_out" });
    const before = lane.fluxNodes;
    await lane.restartCore();
    await before.close?.();
    // Read back, it asks for its secret inputs; given them, and too little budget to go on, the resumed run ends as it did.
    expect(await lane.fluxNodes.start(OWNER, requestOf({ resumeHandle: spent.result.resumeHandle, addBudgetUsd: 1 }))).toMatchObject({ ok: false, refusal: { message: FLUXNODE_SECRETS_NEEDED } });
    const resumed = await lane.run({ resumeHandle: spent.result.resumeHandle, secretInputs: { code: secret }, addBudgetUsd: 0.0001 }, { taskProcessing: null, answers: down.nothingAsked, script: [down.pressCard()] });
    expect(resumed.result).toMatchObject({ status: "budget_out", attemptId: spent.result.attemptId });
    // The engine holds that one, secret inputs and all: its own resume takes none, and needs none.
    expect(await lane.fluxNodes.start(OWNER, requestOf({ resumeHandle: resumed.result.resumeHandle, secretInputs: { code: secret }, addBudgetUsd: 1 }))).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ code: "resume.secret_inputs_kept" }] } });
    const carried = await lane.run({ resumeHandle: resumed.result.resumeHandle, addBudgetUsd: 1 }, { taskProcessing: null, answers: down.nothingAsked, script: [complete("Renewed the card.")] });
    expect(carried.result).toMatchObject({ attemptId: spent.result.attemptId });
    expect(carried.result.status).not.toBe("failed");
  });

  it("asks again for another input that held the secret's text, and takes only what the run was given", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: false, note: "use card-code-5521 at the desk" });
    const { lane, handle, secret, note } = down;
    const start = (secretInputs: unknown) => lane.fluxNodes.start(OWNER, requestOf({ resumeHandle: handle, secretInputs }));
    expect(await start({ code: secret })).toMatchObject({ ok: false, refusal: { code: "invalid_inputs", issues: [{ path: "/secretInputs/note", code: "resume.secret_input_missing" }] } });
    expect(await start({ code: secret, note: "use another desk" })).toMatchObject({ ok: false, refusal: { code: "invalid_inputs", issues: [{ path: "/secretInputs/note", code: "resume.secret_input_changed" }] } });
    const resumed = await lane.run({ resumeHandle: handle, secretInputs: { code: secret, note } }, { taskProcessing: null, answers: down.nothingAsked, script: [down.pressCard("again"), complete("Renewed the card.")] });
    expect(resumed.result).toMatchObject({ status: "achieved" });
    expect(lane.library.renewals.card).toBe(1);
  });
});
