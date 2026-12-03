// @fluxiq-test-group real-sql
// A FluxNode run with a secret input (`format: "secret"`) that Core restarted under (t1130). Its record never holds the
// secret (`../../../run-store/`), so the run read back waits for its person, with a resume handle, asking for its secret
// inputs again; it never ends failed. A resume without them leaves it waiting, told the same words. A resume with them
// is checked as a new run's inputs are, and carries the same task on in the same act scope: the press that may have
// landed when Core went down is not pressed again blind, and the run reaches its result. Nothing writes the secret down.
// Both ways Core goes down (`./secret-lane.ts`). Provider-free.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationStudioRunSecrets } from "../../../../../../../runtime/run-secrets/index.ts";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { FLUXNODE_SECRETS_NEEDED } from "../../../secrets/index.ts";
import { OWNER } from "../../library-lane.ts";
import { secretRunCoreWentDownUnder } from "./secret-lane.ts";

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
    const bytes = await readFile(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return Buffer.alloc(0);
      throw error;
    });
    if (bytes.includes(text)) found.push(path.relative(root, file));
  }
  return found;
}

describe("a FluxNode run with a secret input, after Core restarts under it", () => {
  it("whose ending was never written: waits for its secret inputs, keeps waiting without them, and carries on with them", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: false });
    const { lane, runId, handle, secret } = down;
    const nodes = lane.fluxNodes;
    expect(Object.values(down.scopesBefore)).toEqual([["may_have_landed"]]);
    expect(down.recordWhileWorking).toMatchObject({ secretsWithheld: true });
    expect(down.recordWhileWorking.result).toBeUndefined();
    expect(JSON.stringify(down.recordWhileWorking)).not.toContain(secret);

    // (a) Read back waiting for its person, with a handle, asking for the secret inputs: never failed.
    expect(await nodes.get(OWNER, runId)).toMatchObject({ ok: true, value: { state: "waiting_for_person", result: { status: "waiting_for_person", waitingReason: "person", resumeHandle: handle, waitingFor: FLUXNODE_SECRETS_NEEDED } } });

    // (c) Without them it keeps waiting, told the same words; given wrong, it is told where. Nothing runs.
    expect(await nodes.start(OWNER, requestOf({ resumeHandle: handle }))).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: FLUXNODE_SECRETS_NEEDED, issues: [{ path: "/secretInputs", code: "resume.secret_inputs_needed" }] } });
    expect(await nodes.start(OWNER, requestOf({ resumeHandle: handle, secretInputs: {} }))).toMatchObject({ ok: false, refusal: { code: "invalid_inputs", issues: [{ path: "/secretInputs/code", code: "resume.secret_input_missing" }] } });
    expect(await nodes.start(OWNER, requestOf({ resumeHandle: handle, secretInputs: { code: secret, note: "other" } }))).toMatchObject({ ok: false, refusal: { code: "invalid_inputs", issues: [{ path: "/secretInputs/note", code: "resume.secret_input_unknown" }] } });
    // Checked as a new run's inputs are: a secret shorter than a secret input takes is refused at its input.
    expect(await nodes.start(OWNER, requestOf({ resumeHandle: handle, secretInputs: { code: "abc" } }))).toMatchObject({ ok: false, refusal: { code: "invalid_inputs", issues: [{ path: "/inputs/code" }] } });
    expect(await nodes.get(OWNER, runId)).toMatchObject({ ok: true, value: { state: "waiting_for_person", result: { resumeHandle: handle, waitingFor: FLUXNODE_SECRETS_NEEDED } } });
    expect(await nodes.list(OWNER, { limit: 5 })).toMatchObject({ ok: true, value: { runs: [{ runId }] } });
    expect(lane.library.renewals.card).toBe(1);

    // (b) With them it carries the same task on in the same act scope: the press in doubt is refused until the page is looked at, and the run reaches its result.
    let secretsAtWork: Readonly<Record<string, string>> | undefined;
    const pressAgain = () => {
      secretsAtWork = automationStudioRunSecrets();
      return down.pressCard("again");
    };
    const resumed = await lane.run({ resumeHandle: handle, secretInputs: { code: secret } }, { taskProcessing: null, answers: down.nothingAsked, script: [pressAgain, complete("Renewed the card.")] });
    expect(resumed.result).toMatchObject({ status: "achieved" });
    expect(lane.library.renewals.card).toBe(1);
    expect(lane.engineCards).toEqual([]);
    expect(Object.keys(await down.actScopes())).toEqual(Object.keys(down.scopesBefore));
    // The run worked with the secret it was given, beside its inputs where a step bound to it resolves it, and tells none of it.
    expect(secretsAtWork).toEqual({ code: secret });
    expect(JSON.stringify(resumed.events)).not.toContain(secret);

    // (d) Nothing anywhere under Core's data holds the secret, the resumed run's record included.
    await nodes.close?.();
    expect((await down.storedRecord(resumed.result.runId)).record).toMatchObject({ secretsWithheld: true });
    expect(await filesHolding(lane.dataDir, secret)).toEqual([]);
    expect((await filesHolding(lane.dataDir, down.note)).length).toBeGreaterThan(0);
  });

  it("that Core closed under: its kept ending still waits, a resume without its secret inputs is told to give them, and with them carries the same attempt on", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: true });
    const { lane, runId, handle, secret } = down;
    const nodes = lane.fluxNodes;
    const back = await nodes.get(OWNER, runId);
    expect(back).toMatchObject({ ok: true, value: { state: "waiting_for_person", result: { status: "waiting_for_person", resumeHandle: handle, attemptId: expect.any(String), waitingFor: FLUXNODE_SECRETS_NEEDED } } });
    const attemptId = back.ok ? back.value.result?.attemptId : undefined;
    expect(await nodes.start(OWNER, requestOf({ resumeHandle: handle }))).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: FLUXNODE_SECRETS_NEEDED } });

    const resumed = await lane.run({ resumeHandle: handle, secretInputs: { code: secret } }, { taskProcessing: null, answers: down.nothingAsked, script: [down.pressCard("again"), complete("Renewed the card.")] });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId });
    expect(lane.library.renewals.card).toBe(1);
    expect(lane.engineCards).toEqual([]);
    await nodes.close?.();
    expect(await filesHolding(lane.dataDir, secret)).toEqual([]);
  });
});
