// @fluxiq-test-group real-sql
// A pipeline run that Core restarted under while a call it made was working, its records giving that call a secret input
// (t1130). No record of it holds the secret at any moment, from the first one written. Read back it waits for its person,
// asking for what was withheld: the input its secrets were read from. Given that input again, the same in everything but
// its secret values, it carries on in the same act scope: the call's act is not pressed again. Provider-free.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseFluxNodeRunRequest, type FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgramJsonStore } from "../../../../../../persistence/program-state/storage.ts";
import { complete, RENEW_CARD, runNode } from "../../../../answer-first/tests/fake-library.ts";
import { FLUXNODE_SECRETS_NEEDED } from "../../../secrets/index.ts";
import { fluxNodeLane, OWNER } from "../../library-lane.ts";
import { actScopes, coreWentDownUnder } from "./secret-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const SECRET = "card-code-5521";
const SAVE = "library.renew-card-for-row";
const press = (callId = "save") => runNode(callId, RENEW_CARD, {}, ["modify_existing"], { add: true });
const saveSpec = (): FluxNodeSpecInput => ({
  name: SAVE, runtime: "library", goal: "Renew my library card.", start: "library://account",
  inputs: { type: "object", properties: { code: { type: "string", format: "secret" } }, required: ["code"] }, scope: { acts: ["change"] }, hasCheck: false, options: { judge: "off" }
});
const request = () => ({
  pipeline: { name: "library.renew-rows", source: { kind: "input", field: "rows" }, steps: [{ id: "save", kind: "map", target: { fluxNode: SAVE }, inputs: { code: { field: "code" } }, concurrency: 1, as: "saved" }] },
  inputs: { rows: [{ user: "ann", code: SECRET }], label: "weekly" }
});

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

describe("a pipeline run with a mapped secret input, after Core restarts under it", () => {
  it("asks for the input its secrets were read from, and carries on with it in the same act scope", async () => {
    const lane = await fluxNodeLane(cleanups);
    const registered = await lane.fluxNodes.register(OWNER, { spec: saveSpec() } as Parameters<typeof lane.fluxNodes.register>[1]);
    expect(registered).toMatchObject({ ok: true });
    const written: string[] = [];
    const write = ProgramJsonStore.prototype.write;
    vi.spyOn(ProgramJsonStore.prototype, "write").mockImplementation(async function (this: ProgramJsonStore, data) {
      written.push(JSON.stringify(data));
      return await write.call(this, data);
    });
    const down = await coreWentDownUnder(lane, request(), { decisions: [press()], endingWritten: false });
    expect(written.some((text) => text.includes("library.renew-rows") && text.includes("fluxnode_run"))).toBe(true);
    // Not one record of it, the first included, held the secret.
    expect(written.filter((text) => text.includes(SECRET))).toEqual([]);
    expect(down.recordWhileWorking).toMatchObject({ pipeline: true, secretsWithheld: true, carried: { inputs: { rows: [{ user: "ann", code: "[withheld]" }], label: "weekly" } } });
    expect(lane.library.renewals.card).toBe(1);

    const handle = `resume.${down.runId}`;
    expect(await lane.fluxNodes.get(OWNER, down.runId)).toMatchObject({ ok: true, value: { state: "waiting_for_person", result: { resumeHandle: handle, waitingFor: FLUXNODE_SECRETS_NEEDED } } });
    const start = async (secretInputs?: unknown) => {
      const parsed = parseFluxNodeRunRequest({ resumeHandle: handle, ...(secretInputs === undefined ? {} : { secretInputs }) });
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
      return await lane.fluxNodes.start(OWNER, parsed.value);
    };
    expect(await start()).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: FLUXNODE_SECRETS_NEEDED } });
    expect(await start({ rows: [{ user: "ann", code: SECRET }], label: "weekly" })).toMatchObject({ ok: false, refusal: { issues: [{ path: "/secretInputs/label", code: "resume.secret_input_unknown" }] } });
    // The same rows, only their secret values given again: another row, or another person's, is another task.
    for (const rows of [[], [{ user: "bob", code: SECRET }], [{ user: "ann", code: SECRET }, { user: "bob", code: SECRET }]]) {
      expect(await start({ rows })).toMatchObject({ ok: false, refusal: { issues: [{ path: "/secretInputs/rows", code: "resume.secret_input_changed" }] } });
    }

    const resumed = await lane.run({ resumeHandle: handle, secretInputs: { rows: [{ user: "ann", code: SECRET }] } }, { taskProcessing: null, script: [press("again"), complete("Renewed the card.")] });
    expect(resumed.result).toMatchObject({ status: "achieved" });
    expect(lane.library.renewals.card).toBe(1);
    expect(Object.keys(await actScopes(lane)).sort()).toEqual(Object.keys(down.scopesBefore).sort());
    expect(written.filter((text) => text.includes(SECRET))).toEqual([]);
    await lane.fluxNodes.close?.();
    expect(await filesHolding(lane.dataDir, SECRET)).toEqual([]);
  });
});
