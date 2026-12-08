// @fluxiq-test-group real-sql
// A resume's secret inputs given again (t1130), through the real `@fluxiq/sdk` client over loopback HTTP to the real
// FluxNode API handler and runner. A run Core restarted under, whose record never held its secret
// (`../../../framework/automation-service/service/fluxnode/tests/restart/tests/secret-lane.ts`), is refused a resume without
// it in the words it waits with, and carried on to its result with it; a run Core still holds is refused one. The
// secret reaches no file. Provider-free.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { defineFluxNode, FluxIQ, secret, z } from "@fluxiq/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../framework/automation-service/service/answer-first/tests/fake-library.ts";
import type { FluxNodeService } from "../../../framework/automation-service/service/fluxnode/index.ts";
import { FLUXNODE_SECRETS_NEEDED } from "../../../framework/automation-service/service/fluxnode/secrets/index.ts";
import { secretRunCoreWentDownUnder } from "../../../framework/automation-service/service/fluxnode/tests/restart/tests/secret-lane.ts";
import { fluxNodeApiHandler } from "../api-handler.ts";
import { callApi } from "./call-api.ts";
import { bindServerSettings, boundServerSettings } from "../../../platform/server-settings/index.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const codedNode = () => defineFluxNode({
  name: "library.renew-card-coded", runtime: "library", goal: "Renew my library card, noting {note}.", start: "library://account",
  inputs: z.object({ note: z.string(), code: secret() }), scope: { acts: ["change"] }, options: { judge: "off" }
});

/** The FluxNode API over `nodes` on loopback, and an SDK client connected to it in open mode. */
async function served(nodes: FluxNodeService): Promise<FluxIQ> {
  const server = createServer(fluxNodeApiHandler(nodes));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const home = await mkdtemp(path.join(os.tmpdir(), "fluxiq-sdk-home-"));
  cleanups.unshift(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await rm(home, { recursive: true, force: true });
  });
  return await FluxIQ.connect({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, env: { FLUXIQ_CONFIG_DIR: home }, cwd: home });
}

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

/** Where the run's step files are written. */
async function stepLog(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fluxiq-secret-steps-"));
  const before = boundServerSettings();
  bindServerSettings({ values: { ...before.values, "server.llmStepLogDir": directory }, from: "sdk-restart-secret-inputs.test" });
  cleanups.push(async () => {
    bindServerSettings(before);
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });
  return directory;
}

/** Every line logged from now on. */
function logLines(): string[] {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...parts: unknown[]) => {
      lines.push(parts.map((part) => (part instanceof Error ? `${part.stack}` : typeof part === "string" ? part : JSON.stringify(part))).join(" "));
    });
  }
  return lines;
}

describe("a resume's secret inputs, through the SDK and the HTTP API", () => {
  it("are asked for in the run's own words, then carry the run Core restarted under on to its result", async () => {
    const steps = await stepLog();
    const logged = logLines();
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: false });
    const { lane, handle } = down;
    const fluxiq = await served(lane.fluxNodes);
    const waiting = await lane.fluxNodes.get({ principal: "owner", policy: "FluxNodeRunner", via: "open_mode" }, down.runId);
    expect(waiting).toMatchObject({ ok: true, value: { result: { status: "waiting_for_person", resumeHandle: handle, waitingFor: FLUXNODE_SECRETS_NEEDED } } });

    await expect(fluxiq.resume(codedNode(), handle)).rejects.toMatchObject({ name: "FluxNodeApiError", apiCode: "invalid_request", message: FLUXNODE_SECRETS_NEEDED });
    lane.arm({ taskProcessing: null, script: [down.pressCard("again"), complete("Renewed the card.")] });
    const resumed = await fluxiq.resume(codedNode(), handle, { secretInputs: { code: down.secret } });
    expect(resumed).toMatchObject({ status: "achieved" });
    expect(lane.library.renewals.card).toBe(1);
    expect(lane.engineCards).toEqual([]);
    // No answer, refusal, step file, log line or stored file tells the secret.
    const refused = [
      await fluxiq.resume(codedNode(), handle, { secretInputs: { code: down.secret, pin: down.secret } }).catch((error: unknown) => error),
      await fluxiq.resume(codedNode(), handle, { secretInputs: { code: [down.secret] } }).catch((error: unknown) => error)
    ];
    for (const error of refused) expect(error).toBeInstanceOf(Error);
    const told = refused.map((error) => JSON.stringify([String(error), error]));
    // The route's own refusal of a body it cannot take, which the SDK never sends.
    const bad = await callApi({ port: Number(new URL(fluxiq.url).port), method: "POST", path: "/api/fluxnode/v1/runs", body: JSON.stringify({ resumeHandle: handle, secretInputs: down.secret }) });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain("/secretInputs");
    told.push(bad.text);
    told.push(JSON.stringify([resumed, await fluxiq.getRun(resumed.runId), await fluxiq.getRunEvidence(resumed.runId), await fluxiq.listRuns()]));
    expect(told.filter((text) => text.includes(down.secret))).toEqual([]);
    expect(logged.filter((line) => line.includes(down.secret))).toEqual([]);
    await lane.fluxNodes.close?.();
    expect(await filesHolding(lane.dataDir, down.secret)).toEqual([]);
    expect((await readdir(steps)).length).toBeGreaterThan(0);
    expect(await filesHolding(steps, down.secret)).toEqual([]);
  });

  it("are refused for a run the engine still holds, which keeps what it was given", async () => {
    const down = await secretRunCoreWentDownUnder(cleanups, { endingWritten: true });
    const { lane } = down;
    const fluxiq = await served(lane.fluxNodes);
    lane.arm({ taskProcessing: null, script: [down.pressCard()] });
    const spent = await fluxiq.run(codedNode(), { note: "new address", code: down.secret }, { overrides: { budgetUsd: 0.001 } });
    expect(spent).toMatchObject({ status: "budget_out", resumeHandle: expect.any(String) });
    await expect(fluxiq.resume(codedNode(), spent.resumeHandle as string, { secretInputs: { code: down.secret } })).rejects.toMatchObject({ name: "FluxNodeApiError", apiCode: "invalid_request", issues: [expect.objectContaining({ path: "/secretInputs", code: "resume.secret_inputs_kept" })] });
  });
});
