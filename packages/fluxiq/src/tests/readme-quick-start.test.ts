// @fluxiq-test-group real-sql
// The README's quick start is true: its blocks are the files in `docs/fluxnodes/quick-start/`, every JavaScript and
// TypeScript block in the README type-checks, and the quick start runs end to end as a reader runs it: the engine
// `fluxiq dev` starts (`runDev`) with the kiosk as its host module, the client and the program as processes of their
// own over the real gateway and the real HTTP API, and a scripted model that counts every call it is asked. The host
// module this test hands `fluxiq dev` re-exports the README's kiosk and binds that model, and the test approves the
// kiosk's pairing as a person does in the panel. No provider, no device, no money.

import type { ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../core/index.ts";
import type { FluxIQ } from "../framework/index.ts";
import { kioskAction, kioskComplete, shownId, type KioskDecision } from "../framework/tests/kiosk-fluxnode-lane.ts";
import type { AutomationStudioLlmProvider, AutomationStudioLlmTaskRequest } from "../runtime/llm/index.ts";
import { runDev } from "../server/cli/index.ts";
import { ended, fileOfBlock, node, QUICK_START_FILES, quickStartFile, readmeBlocks, readmeProse, saidBy, typecheck, writeProject } from "./readme-quick-start-project.ts";

vi.setConfig({ testTimeout: 300_000, hookTimeout: 60_000 });

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15, estimatedCostUsd: 0.001 };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

/** What a model decides in the one exploring run: the task asks for no data, then choose the Day pass, pay and go back. */
const EXPLORE: readonly KioskDecision[] = [
  { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } },
  (request) => kioskAction("choose", "press", { target: shownId(request, "Day pass, 12.50") }),
  (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay 12.50") }, ["move_money"]),
  (request) => kioskAction("back", "press", { target: shownId(request, "Ticket printed. Back to menu") }),
  kioskComplete("Bought one Day pass and went back to the menu.")
];

describe("the README's quick start", () => {
  it("is the files in docs/fluxnodes/quick-start", async () => {
    const blocks = await quickStartBlocks();
    for (const name of QUICK_START_FILES) expect(blocks[name], `README.md's ${name} block`).toBe(await quickStartFile(name));
  });

  it("assumes any client: a website is named once, in the list of things FluxIQ can automate", async () => {
    const named = (await readmeProse()).filter((line) => /\b(?:web\w*|pages?|sites?|tabs?|browsers?|dom|html|css|urls?|selectors?|extensions?)\b/iu.test(line));
    expect(named).toEqual(["It can automate anything your program can look at and act on: a website, a phone app, a desktop program, a kiosk."]);
  });

  it("type-checks, with every other JavaScript and TypeScript block in the README", async () => {
    const directory = await temporary("fluxiq-readme-types-");
    const files: string[] = [];
    for (const block of await readmeBlocks()) {
      const name = fileOfBlock(block) ?? (block.language === "ts" ? `line-${block.line}.ts` : undefined);
      expect(block.language === "js" && name === undefined, `the js block on line ${block.line} names its file`).toBe(false);
      if (name === undefined) continue;
      await writeFile(path.join(directory, name), block.language === "ts" ? `${block.text}export {};\n` : block.text);
      files.push(name);
    }
    expect(files).toEqual(expect.arrayContaining([...QUICK_START_FILES]));
    expect(await typecheck(directory, files)).toEqual({ code: 0, output: "" });
  });

  it("explores once, then replays with 0 model calls", async () => {
    const directory = await temporary("fluxiq-readme-run-");
    const blocks = await quickStartBlocks();
    const served: FluxIQ[] = [];
    const asked: AutomationStudioLlmTaskRequest[] = [];
    bindScriptedModel(served, asked);
    await writeProject(directory, { "kiosk.mjs": blocks["kiosk.mjs"]! });
    await writeFile(path.join(directory, "host.mjs"), [
      'export { default } from "./kiosk.mjs";',
      "export function registerFluxIQHost(fluxiq) { globalThis.fluxiqReadmeQuickStart(fluxiq); return fluxiq; }"
    ].join("\n"));
    for (const name of ["FLUXIQ_DOMAIN_ID", "FLUXIQ_HOST_DOMAIN", "FLUXIQ_PUBLIC_CLIENT_WS_URL"]) vi.stubEnv(name, "");
    vi.stubEnv("FLUXIQ_HOST_MODULE", path.join(directory, "host.mjs"));
    const dataDir = path.join(directory, "data");

    // Step 4, with the server a person sets up on (the panel, for a reader): the kiosk's client, in its own process, is
    // approved there, and that server stops.
    const setup = await runDev({ dataDir, apiPort: 0, gatewayPort: 0 }, () => undefined);
    cleanups.push(async () => { await setup.stop(); });
    await writeProject(directory, Object.fromEntries(QUICK_START_FILES.map((name) => [name, blocks[name]!])), setup.server.gatewayUrl);
    const client = node([path.join(directory, "kiosk-client.mjs")], process.env);
    const clientSaid = saidBy(client);
    cleanups.push(async () => { await stopped(client); });
    await approvePairing(served.at(-1)!, clientSaid);
    await setup.stop();

    // Step 5: the engine starts on the same data folder, and the client comes back to it by itself, still approved.
    const dev = await runDev({ dataDir, apiPort: 0, gatewayPort: Number(new URL(setup.server.gatewayUrl).port) }, () => undefined);
    cleanups.push(async () => { await dev.stop(); });
    await untilConnected(served.at(-1)!, clientSaid);
    const env = { ...process.env, FLUXIQ_ENDPOINT: dev.server.apiUrl, FLUXIQ_CONFIG_DIR: path.join(directory, "config") };

    // The README's check of the kiosk, with no engine and no client.
    expect(await ended(node([path.join(directory, "check-kiosk.mjs")], env))).toEqual({ code: 0, output: "The kiosk environment works.\n" });

    // Run it.
    const first = await ended(node([path.join(directory, "run.mjs")], env));
    expect(first).toEqual({ code: 0, output: `achieved explored ${EXPLORE.length}\n` });
    // Every call the model was asked is one of the exploration's decisions: none came from the offline engine, and the program's check needed no judge.
    expect(asked).toHaveLength(EXPLORE.length);
    const [run] = (await (await fluxNodeGet(dev.server.apiUrl, "runs?limit=5")).json() as { runs: { runId: string }[] }).runs;
    expect(offlinePasses(await runEvents(dev.server.apiUrl, run!.runId))).toEqual([
      { phase: "started", scope: "after_draft" },
      { phase: "ended", scope: "after_draft", outcome: { passed: 1, failed: 0, notCovered: 0, verdict: "passed" } }
    ]);

    // Run it again.
    const second = await ended(node([path.join(directory, "run.mjs")], env));
    expect(second).toEqual({ code: 0, output: "achieved replayed 0\n" });
    expect(asked).toHaveLength(EXPLORE.length);

    // The kiosk was used twice, the same way: the offline engine touched nothing.
    const acts = clientSaid.join("").split("\n").filter((line) => /^(?:press|pay) /u.test(line));
    expect(acts).toEqual(["press day", "pay pay", "press back", "press day", "pay pay", "press back"]);
    // It was asked to be approved once, before the first run, and never again.
    expect(clientSaid.join("").match(/Waiting for approval./gu)).toHaveLength(1);
  });
});

/** The README's blocks that are files, by the name each opens with. */
async function quickStartBlocks(): Promise<Record<string, string>> {
  return Object.fromEntries((await readmeBlocks()).flatMap((block) => {
    const name = fileOfBlock(block);
    return name === undefined ? [] : [[name, block.text]];
  }));
}

/** Has every instance the host module is given answered by the scripted model, and keeps the instances. */
function bindScriptedModel(served: FluxIQ[], asked: AutomationStudioLlmTaskRequest[]): void {
  let decided = 0;
  const provider: AutomationStudioLlmProvider = {
    metadata: { provider: "scripted", model: "scripted-kiosk" },
    estimateCostUsd: () => USAGE.estimatedCostUsd,
    runTask: async (request: AutomationStudioLlmTaskRequest) => {
      asked.push(request);
      const next = EXPLORE[decided];
      if (next === undefined || request.taskKind !== "evidence_tool_decision") throw new Error(`the scripted model was asked for more than the exploration: ${request.taskKind}`);
      decided += 1;
      return { response: { kind: "evidence_tool_decision", summary: "Scripted.", decision: typeof next === "function" ? next(request) : next }, usage: USAGE };
    }
  };
  const bridge = globalThis as { fluxiqReadmeQuickStart?: (fluxiq: FluxIQ) => void };
  bridge.fluxiqReadmeQuickStart = (fluxiq) => {
    served.push(fluxiq);
    fluxiq.programs.automationStudio.bindLlmExecutionProvider(() => ({ provider }));
  };
  cleanups.push(() => { delete bridge.fluxiqReadmeQuickStart; });
}

/** Approves the kiosk's pairing once its client has printed the code a person compares, and waits until the kiosk is connected. */
async function approvePairing(fluxiq: FluxIQ, said: readonly string[]): Promise<void> {
  const gateway = fluxiq.programs.clientGateway;
  const pairing = await until("the kiosk asked to be paired", said, () => said.join("").includes("Waiting for approval.") ? gateway.snapshot().pairings[0] : undefined);
  await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "kiosk.owner" });
  await untilConnected(fluxiq, said);
}

async function untilConnected(fluxiq: FluxIQ, said: readonly string[]): Promise<void> {
  await until("the kiosk connected", said, () => fluxiq.programs.clientGateway.snapshot().sessions.find((each) => each.status === "ready"));
}

async function until<T>(what: string, said: readonly string[], read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    const value = read();
    if (value !== undefined) return value;
    await delay(100);
  }
  throw new Error(`gave up waiting until ${what}; the client said: ${said.join("")}`);
}

async function fluxNodeGet(apiUrl: string, route: string): Promise<Response> {
  const response = await fetch(`${apiUrl}/api/fluxnode/v1/${route}`, { headers: { "FluxIQ-Client": "readme-test" } });
  expect(response.status).toBe(200);
  return response;
}

/** Every event of a run that has ended, read from its stream. */
async function runEvents(apiUrl: string, runId: string): Promise<FluxNodeRunEvent[]> {
  const body = await (await fluxNodeGet(apiUrl, `runs/${runId}/events`)).text();
  return body.split("\n").filter((line) => line.startsWith("data:")).map((line) => JSON.parse(line.slice("data:".length)) as FluxNodeRunEvent);
}

function offlinePasses(events: readonly FluxNodeRunEvent[]): JsonObject[] {
  return events.filter((event) => event.type === "offline").map((event) => {
    const { phase, scope, outcome } = event as unknown as JsonObject;
    return { phase, scope, ...(outcome === undefined ? {} : { outcome }) } as JsonObject;
  });
}

async function stopped(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.kill();
  await closed;
}

async function temporary(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  cleanups.push(async () => { await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  return directory;
}
